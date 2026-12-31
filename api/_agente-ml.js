// ============================================================
// GLR Consultoria — Agente do Mercado Livre (modo COPILOTO)
// Desde 29/11/2026 só sugere (ML_SO_SUGERIR): não tenta aplicar sozinho, por decisão do dono.
// ------------------------------------------------------------
// Separado do agente da Shopee (pedido do analista). Escrita em Product Ads:
// o agente TENTA aplicar sozinho, igual à Shopee (ROAS objetivo, orçamento,
// pausar campanha, tirar produto), respeitando contrato e limite de variação.
// O ML ainda recusava escrita por integração (14/10/2026: 401 "User does not
// have permission to write"): quando recusa, a ação fica como sugestão no card
// da aba "Agente Mercado Livre", o analista aplica no painel e marca "Já
// apliquei" — no dia em que o ML liberar, passa a executar sem mexer em código.
// Mover/colocar produto em campanha não tem escrita na API: sempre sugestão.
// Dados: API do Tiops + base sincronizada.
//
// Como o analista otimiza ADS no ML (e o agente segue):
//  • Campanha = vários produtos. Otimiza-se a campanha (ROAS objetivo e
//    orçamento) E os produtos dentro dela (tirar, colocar, trocar de campanha).
//  • Produto é analisado por FAMÍLIA (variações de cor/tamanho do mesmo
//    produto somadas — family_id do ML), numa janela maior (≥14 dias), porque
//    produto isolado tem pouca venda por semana.
//  • Ordem de decisão: primeiro os produtos (tirar o que gasta sem retorno,
//    mandar o que puxa o ACOS pra uma campanha mais conservadora), depois a
//    campanha com o que sobra — assim não se aperta a campanha inteira por
//    causa de 1 produto ruim.
//  • TACOS do MÊS (faturamento sem cancelados) decide se há folga pra acelerar;
//    ACOS sempre SEM cancelados; pausar campanha é último recurso.
//  • Produto que vende bem na loja (base) e não está em nenhuma campanha ativa
//    → sugerir colocar numa campanha que está dentro da meta e tem verba.
//
// Arquivo com "_" na frente: não vira rota na Vercel; usado por agente-cron.js.
// ============================================================

const ML_SO_SUGERIR = true; // ML sem autonomia: nunca executa sozinho (decisão do dono, 29/11/2026)
const MAX_SUGESTOES = 40; // o planejador limita a 3 ações por campanha
const motorEscala = require('./_ml-crescimento');
const curvaABC = require('./_curva-abc');
const medicaoAds = require('./_medicao-ads');
const estoqueMargem = require('./_estoque-margem');
const especialista = require('./_especialista-ml');

async function listarCampanhasML(mcpCall, apiKey, meliUserId, de, ate) {
  const todas = [];
  for (let offset = 0; offset < 500; offset += 50) {
    const r = await mcpCall(apiKey, 'ml_ads_campaigns', { meliUserId, date_from: de, date_to: ate, limit: 50, offset, status: 'ALL' });
    const d = r.data || r;
    const res = d.results || [];
    todas.push(...res);
    const total = parseInt(d.paging?.total) || 0;
    if (res.length < 50 || (total && offset + 50 >= total)) break;
  }
  return todas;
}

async function listarAnunciosML(mcpCall, apiKey, meliUserId, campaignId, de, ate) {
  const todos = [];
  for (let offset = 0; offset < 1000; offset += 100) {
    const r = await mcpCall(apiKey, 'ml_ads_items', { meliUserId, campaign_id: String(campaignId), date_from: de, date_to: ate, limit: 100, offset });
    const d = r.data || r;
    const res = d.results || [];
    todos.push(...res);
    const total = parseInt(d.paging?.total) || 0;
    if (res.length < 100 || (total && offset + 100 >= total)) break;
  }
  return normalizarAnuncios(todos, campaignId);
}

// O ML continua listando na campanha antiga o anúncio que foi movido — às vezes
// duas vezes: um "deleted" da campanha antiga e um "idle" já com o campaign_id
// novo, os dois com o mesmo gasto. Fica 1 registro por anúncio (o da própria
// campanha quando existir, gasto contado uma vez) e quem foi para outra campanha
// vem com status 'moved' e movido_para.
function normalizarAnuncios(lista, campaignId) {
  const cid = String(campaignId), por = new Map();
  const daqui = a => a.campaign_id == null || String(a.campaign_id) === cid;
  const peso = a => (daqui(a) ? 2 : 0) + (a.status === 'active' ? 1 : 0);
  for (const a of lista) {
    const k = String(a.item_id), o = por.get(k);
    por.set(k, { a: !o || peso(a) > peso(o.a) ? a : o.a, fora: daqui(a) ? o?.fora : String(a.campaign_id) });
  }
  return [...por.values()].map(({ a, fora }) => a.status === 'active' && daqui(a) ? a : fora ? { ...a, status: 'moved', movido_para: fora } : a);
}

// Soma os anúncios por família (variações do mesmo produto)
function agruparFamilias(anuncios, taxaCancel) {
  const fam = new Map();
  for (const a of anuncios) {
    const k = String(a.family_id || a.item_id);
    const f = fam.get(k) || { chave: k, nome: a.family_name || a.title || a.item_id, itens: [], ativos: [], gasto: 0, vendas: 0, unidades: 0, cliques: 0, impressoes: 0, precoSoma: 0, recomendado: false, semBuybox: false, parados: 0, organico: 0 };
    const m = a.metrics || {};
    f.itens.push(a.item_id);
    if (a.status === 'active') f.ativos.push(a.item_id);
    f.gasto += parseFloat(m.cost) || 0;
    f.vendas += parseFloat(m.total_amount) || 0;
    f.unidades += parseInt(m.units_quantity) || 0;
    f.cliques += parseInt(m.clicks) || 0;
    f.impressoes += parseInt(m.prints) || 0;
    f.precoSoma += parseFloat(a.price) || 0;
    f.recomendado = f.recomendado || !!a.recommended;
    if (a.status === 'active' && a.catalog_listing && a.buy_box_winner === false) f.semBuybox = true; // catálogo sem buy box: perde exposição
    if (a.status === 'idle') f.parados++;
    f.organico += parseInt(m.organic_units_quantity) || 0;
    fam.set(k, f);
  }
  for (const f of fam.values()) {
    f.preco = f.itens.length ? f.precoSoma / f.itens.length : 0;
    f.vendasAj = f.vendas * (1 - taxaCancel);
    f.acos = f.vendasAj > 0 ? f.gasto / f.vendasAj * 100 : (f.gasto > 0 ? Infinity : null);
  }
  return [...fam.values()];
}

// Vendas por anúncio na loja inteira (base, pedidos válidos) — orgânico + ADS
async function vendasPorItem(sbSelect, contaId, desdeIso) {
  const mapa = new Map();
  for (let off = 0; off < 20000; off += 1000) {
    const rows = await sbSelect('glr_pedidos', `marketplace=eq.ml&conta_id=eq.${encodeURIComponent(contaId)}&situacao=eq.valido&criado_em=gte.${encodeURIComponent(desdeIso)}&select=itens&limit=1000&offset=${off}`).catch(() => []);
    for (const p of rows) for (const i of (p.itens || [])) {
      if (!i.item_id) continue;
      const v = mapa.get(i.item_id) || { item_id: i.item_id, nome: i.nome || i.item_id, unidades: 0, receita: 0 };
      const q = parseInt(i.qtd) || 1;
      v.unidades += q; v.receita += (parseFloat(i.preco) || 0) * q;
      mapa.set(i.item_id, v);
    }
    if (rows.length < 1000) break;
  }
  return mapa;
}

// Revisão de 3 dias: venda de cada anúncio nos últimos 3 dias (b) × os 3 anteriores (a)
async function vendas3x3(sbSelect, contaId, ontem, isoMenos) {
  const d3 = isoMenos(ontem, 2), d6 = isoMenos(ontem, 5), mapa = new Map();
  for (let off = 0; off < 20000; off += 1000) {
    const rows = await sbSelect('glr_pedidos', `marketplace=eq.ml&conta_id=eq.${encodeURIComponent(contaId)}&situacao=eq.valido&criado_em=gte.${encodeURIComponent(new Date(`${d6}T03:00:00Z`).toISOString())}&select=criado_em,itens&limit=1000&offset=${off}`).catch(() => []);
    for (const p of rows) {
      const dia = new Date(Date.parse(p.criado_em) - 3 * 3600e3).toISOString().slice(0, 10);
      if (dia > ontem) continue;
      for (const i of (p.itens || [])) {
        if (!i.item_id) continue;
        const v = mapa.get(String(i.item_id)) || { a: 0, b: 0 };
        v[dia >= d3 ? 'b' : 'a'] += (parseFloat(i.preco) || 0) * (parseInt(i.qtd) || 1);
        mapa.set(String(i.item_id), v);
      }
    }
    if (rows.length < 1000) break;
  }
  return mapa;
}

// Escrita no Mercado Ads de uma ação do agente (igual à Shopee): ROAS objetivo e
// orçamento seguem o contrato ("ajuste") e o limite de variação — baixar o ROAS
// (lance mais agressivo) é sempre automático; pausar campanha e tirar produto seguem
// o contrato ("pausar"). Mover/colocar produto e as informativas não têm escrita.
// Devolve { ok } | { ok:false, motivo } | { ok:false, bloqueado:true } (ML recusou por permissão).
// ── Escrita pela Adman (conta em modo execução na glr_ads_autonomo) ──
// A Adman usa código próprio de campanha: acha pelo NOME (igual ao do ML); anúncio pelo MLB → grupo.
const ACOES_APLICAVEIS = ['roas_target', 'orcamento', 'pausar', 'retirar_produto', 'mover_produto', 'criar_campanha', 'adicionar_produto'];
const normNomeCamp = t => String(t || '').trim().toLowerCase().replace(/\s+/g, ' ');
async function aplicarPelaAdman(d, A) {
  const b = { marketplace: 'meli', custId: String(A.cust) };
  const campId = async (mlId, nome) => {
    if (!A.camps) { const r = await A.cli.chamar('get_campaigns', b); A.camps = r.campaigns || []; }
    const alvo = normNomeCamp(A.nomeDe(mlId) || nome);
    const m = A.camps.filter(c => normNomeCamp(c.name) === alvo && String(c.status).toLowerCase() !== 'deleted');
    return m.length === 1 ? m[0].campaignId : null;
  };
  const gruposDe = async ids => (await A.cli.chamar('get_adgroups', { ...b, listingIds: ids.join(','), page: 1 })).adgroups || [];
  const roasOk = v => Math.min(35, Math.max(1, Math.round((+v || 0) * 10) / 10));
  // campanha conservadora nova (no máx. 1 por dia por conta); reaproveita a que o agente já criou com o mesmo ROAS
  const campanhaNova = async (nome, roas, orc) => {
    if (!A.camps) { const r = await A.cli.chamar('get_campaigns', b); A.camps = r.campaigns || []; }
    const igual = A.camps.find(c => String(c.status).toLowerCase() === 'active' && normNomeCamp(c.name) === normNomeCamp(nome));
    if (igual) return igual.campaignId;
    if ((A.criadasHoje || 0) >= 1) throw new Error('já criei 1 campanha hoje nesta conta (limite diário)');
    const r = await A.cli.chamar('create_campaign', { ...b, body: { name: nome, budget: Math.max(10, Math.min(100, Math.round(+orc || 10))), roas_target: roasOk(roas) } });
    const id = r?.campaignId || r?.campaign?.campaignId || r?.id;
    if (!id) throw new Error('a Adman não devolveu o código da campanha criada');
    A.criadasHoje = (A.criadasHoje || 0) + 1; A.camps = null;
    return id;
  };
  const moverGrupos = async (ids, dest) => {
    const grupos = await gruposDe(ids);
    if (!grupos.length) throw new Error('a Adman não achou o grupo de anúncios destes itens');
    const fora = grupos.filter(g => (g.listings || []).some(l => String(l.status).toLowerCase() === 'active' && !ids.includes(String(l.listingId))));
    if (fora.length) throw new Error('o grupo de anúncios tem outros produtos junto; mover afetaria os outros');
    for (const g of grupos) if (String(g.campaignId) !== String(dest)) await A.cli.chamar('move_adgroup', { ...b, adgroupId: String(g.adgroupId), body: { destinationCampaignId: dest } });
  };
  try {
    if (['roas_target', 'orcamento', 'pausar'].includes(d.acao)) {
      const id = await campId(d.campaign_id, d.campanha);
      if (!id) return { ok: false, motivo: `Não achei a campanha "${d.campanha}" na Adman pelo nome.` };
      if (d.acao === 'roas_target') await A.cli.chamar('update_campaign_roas', { ...b, campaignId: id, limitRoas: +d.para });
      else if (d.acao === 'orcamento') await A.cli.chamar('update_campaign_budget', { ...b, campaignId: id, body: { budget: +d.para } });
      else await A.cli.chamar('update_campaign_status', { ...b, campaignId: id, body: { status: 'paused' } });
      return { ok: true, via: 'adman' };
    }
    if (d.acao === 'retirar_produto' || d.acao === 'mover_produto') {
      const ids = (d.item_ids || []).map(String); if (!ids.length) return { ok: false };
      const grupos = await gruposDe(ids);
      if (!grupos.length) return { ok: false, motivo: 'A Adman não achou o grupo de anúncios destes itens.' };
      // grupo com OUTROS anúncios ativos além destes: pausar/mover afetaria produto que não foi analisado
      const fora = grupos.filter(g => (g.listings || []).some(l => String(l.status).toLowerCase() === 'active' && !ids.includes(String(l.listingId))));
      if (fora.length) return { ok: false, motivo: 'O grupo de anúncios na Adman tem outros produtos junto: aplicar à mão para não afetar os outros.' };
      let dest = null;
      if (d.acao === 'mover_produto') {
        if (d.destino_id != null || d.destino) { dest = await campId(d.destino_id, d.destino); if (!dest) return { ok: false, motivo: `Não achei a campanha de destino "${d.destino || ''}" na Adman pelo nome.` }; }
        else { // "campanha nova mais conservadora": cria (ou reaproveita) e move
          const roas = roasOk(d.para);
          const gastoDia = (+d.gasto || 0) / (+d.janela_dias || 14);
          dest = await campanhaNova(`GLR Conservadora ROAS ${String(roas).replace('.', ',')}`, roas, Math.min(50, Math.max(10, gastoDia * 1.5)));
        }
      }
      for (const g of grupos) {
        if (d.acao === 'retirar_produto') await A.cli.chamar('update_adgroup_status', { ...b, adgroupId: String(g.adgroupId), body: { status: 'paused' } });
        else if (String(g.campaignId) !== String(dest)) await A.cli.chamar('move_adgroup', { ...b, adgroupId: String(g.adgroupId), body: { destinationCampaignId: dest } });
      }
      return { ok: true, via: 'adman' };
    }
    if (d.acao === 'criar_campanha') {
      const ids = (d.item_ids || []).map(String); if (!ids.length) return { ok: false };
      const dest = await campanhaNova(d.nome_sugerido || `GLR ${ids.length} produtos`, d.roas_objetivo, d.orcamento_dia);
      await moverGrupos(ids, dest);
      return { ok: true, via: 'adman' };
    }
    if (d.acao === 'adicionar_produto') { // produto fora do ADS → entra na campanha indicada
      const dest = await campId(d.destino_id || d.campaign_id, d.destino || d.campanha);
      if (!dest) return { ok: false, motivo: `Não achei a campanha "${d.destino || d.campanha || ''}" na Adman pelo nome.` };
      for (const i of (d.item_ids || []).map(String)) await A.cli.chamar('move_adgroup', { ...b, adgroupId: i, body: { destinationCampaignId: dest } });
      return { ok: true, via: 'adman' };
    }
    return { ok: false };
  } catch (e) {
    return { ok: false, motivo: `A Adman recusou: ${String(e.message || e).slice(0, 160)}.` };
  }
}

async function aplicarAcaoML(d, { cfg, contaId, mcpCall, mcApiKey, adman }) {
  if (d?.experimento?.requer_aprovacao) return { ok:false, motivo:'Teste em piloto: aplicar e registrar pelo gestor no painel do Mercado Livre.' };
  if (!d?.acao || (d.campaign_id == null && !(adman && d.acao === 'criar_campanha'))) return { ok: false };
  const nivel = k => cfg.autonomia_ml?.[k] === 'sugerir' ? 'sugerir' : 'executar';
  const de = +d.de, para = +d.para;
  let chamadas = [];
  if (d.acao === 'roas_target' || d.acao === 'orcamento') {
    if (!(para > 0)) return { ok: false };
    const baixaRoas = d.acao === 'roas_target' && de > 0 && para < de;
    const varPct = de > 0 ? Math.abs(para - de) / de * 100 : 0;
    if (!baixaRoas && nivel('ajuste') === 'sugerir') return { ok: false, motivo: 'O contrato deste cliente pede aprovação para ajustar.' };
    if (!baixaRoas && cfg.alerta_variacao_pct && varPct > cfg.alerta_variacao_pct) return { ok: false, motivo: `Variação de ${Math.round(varPct)}% passa do limite de execução automática (${cfg.alerta_variacao_pct}%).` };
    chamadas = [['ml_ads_update_campaign', { meliUserId: contaId, campaign_id: String(d.campaign_id), ...(d.acao === 'roas_target' ? { roas_target: para } : { daily_budget: para }) }]];
  } else if (d.acao === 'pausar' || d.acao === 'retirar_produto') {
    if (nivel('pausar') === 'sugerir') return { ok: false, motivo: 'O contrato deste cliente pede aprovação para pausar.' };
    chamadas = d.acao === 'pausar'
      ? [['ml_ads_update_campaign', { meliUserId: contaId, campaign_id: String(d.campaign_id), status: 'paused' }]]
      : (d.item_ids || []).map(i => ['ml_ads_update_ad', { meliUserId: contaId, item_id: String(i), status: 'paused' }]);
  }
  if (['mover_produto', 'criar_campanha', 'adicionar_produto'].includes(d.acao) && nivel('ajuste') === 'sugerir') return { ok: false, motivo: 'O contrato deste cliente pede aprovação para ajustar.' };
  if (adman) return aplicarPelaAdman(d, adman);
  if (!chamadas.length) return { ok: false };
  let feitas = 0;
  try {
    for (const [acao, params] of chamadas) { await mcpCall(mcApiKey, acao, params); feitas++; }
    return { ok: true };
  } catch (e) {
    const m = String(e?.message || e);
    if (!feitas && (e?.status === 401 || e?.status === 403 || /401|permission|permiss|not allowed|forbidden|write/i.test(m))) return { ok: false, bloqueado: true };
    return { ok: false, motivo: `Tentei aplicar sozinho${feitas ? ` (fiz ${feitas} de ${chamadas.length})` : ''}, mas o ML respondeu: ${m.slice(0, 140)}.` };
  }
}

// Confere uma vez por rodada (10 min) se a Adman ainda aceita chamadas. Com a assinatura
// vencida ela recusa tudo; sem esta checagem o modo autônomo registrava "Não aplicado" e a
// decisão não chegava ao gestor (15/12 a 30/12/2026: 219 decisões perdidas em 7 contas).
let provaAdman = null;
async function admanRecusada(cli, agora = Date.now()) {
  if (provaAdman && agora - provaAdman.em < 10 * 60000) return provaAdman.recusada;
  let recusada = false;
  try { await cli.chamar('get_current_date', {}); }
  catch (e) { recusada = require('./_agente-ml-adman').semPlano(e); }
  provaAdman = { em: agora, recusada };
  return recusada;
}
admanRecusada._limpar = () => { provaAdman = null; };

async function processarContaML(cfg, mcApiKey, h, opc = {}) {
  const { sbSelect, sbInsert, sbUpdate, sbUpsert, lerBase, baseCobre, baseCobreAds, somarBase, isoMenos, dataBRT, R$, mcpCall } = h;
  const contaId = String(cfg.conta_id);
  const sugestoes = [];
  let crescimento, contextoCrescimento = () => null, resumoCrescimento = {};
  async function logar(tipo, titulo, explicacao, dados, resultado) {
    try {
      await sbInsert('glr_agente_log', { conta_id: contaId, cliente_nome: cfg.cliente_nome || null, tipo, titulo, explicacao, dados: { marketplace: 'ml', ...(dados || {}) }, resultado: resultado || 'executado', origem: 'cron' });
      return true;
    } catch (e) { return false; }
  }
  const instrucao = ' Aplique no painel do Mercado Livre (Publicidade → Product Ads) e marque "Já apliquei" aqui — o ML não libera essa alteração por integração.';
  // Escrita no Mercado Ads: null = ainda não tentou nesta rodada; true = ML aceitou;
  // false = ML recusou por permissão (401) — não tenta de novo até a próxima rodada.
  let escritaML = null;
  let admanA = null;
  let admanVencida = false; // Adman recusou por assinatura vencida: as decisões viram sugestão para o gestor
  const naoAplicadas = []; // escrita pela Adman: só conta com modo autônomo em execução (glr_ads_autonomo)
  const aplicadas = [];
  async function tentarAplicar(d) {
    if (opc.somenteSugestoes) return { ok: false };
    // Decisão do dono (29/11/2026): no Mercado Livre o agente só sugere. Não tenta aplicar sozinho,
    // mesmo que o ML libere a escrita por integração; quem aplica é a equipe, no painel.
    // Exceção (01/12/2026): conta com o modo autônomo da Adman em EXECUÇÃO aplica as próprias recomendações pela Adman.
    if (ML_SO_SUGERIR && !admanA) return { ok: false };
    if (d.experimento?.requer_aprovacao) return { ok: false, motivo: 'Piloto de escala: revisão e aplicação pelo gestor.' };
    if (opc.simular || (!admanA && escritaML === false)) return { ok: false };
    if (admanA && admanA.feitasHoje >= admanA.maxDia) return { ok: false, motivo: `Já apliquei ${admanA.maxDia} ações hoje nesta conta (limite diário).` };
    if (h.decidirGestorIA) {
      const acao = ({roas_target:'roas', orcamento:'orcamento', pausar:'pausar', retirar_produto:'pausar'})[d.acao] || d.acao;
      const v = await h.decidirGestorIA({ mkt:'ml',conta:contaId,acao,alvo:d.campaign_id||d.item_ids?.[0],
        de:d.de,para:d.para,itens:d.item_ids,teto:cfg.teto_tacos||cfg.meta_acos });
      if(!v.ok)return { ok:false,motivo:'Gestor IA: '+v.motivo };
    }
    const r = await aplicarAcaoML(d, { cfg, contaId, mcpCall, mcApiKey, adman: admanA });
    if (r.ok && admanA) admanA.feitasHoje++;
    if (r.ok) escritaML = true; else if (r.bloqueado) escritaML = false;
    return r;
  }

  const r1 = v => Math.round(v * 10) / 10;
  const pctTxt = v => v == null ? '—' : v === Infinity ? '∞' : `${r1(v)}%`;
  const roasTxt = v => v ? `${r1(v)}x` : '—';

  try {
    const ontem = dataBRT(1).iso;
    const dias = Math.max(3, cfg.regra_pausa_dias || 7);
    const inicio = isoMenos(ontem, dias - 1);
    const diasProd = Math.max(14, dias);
    const inicioProd = isoMenos(ontem, diasProd - 1);
    const plano = (await sbSelect('glr_storage', `chave=eq.${encodeURIComponent('glr_ml_crescimento_' + contaId)}&select=dados`))[0]?.dados || {};
    crescimento = motorEscala.configurar(plano, cfg);
    const meta = crescimento.meta_acos;
    const roasMeta = meta ? 100 / meta : null; // ROAS equivalente à meta de ACOS

    // Base sincronizada (ML): taxa de cancelamento, ticket médio e TACOS do mês
    const base = await lerBase('ml', contaId);
    let taxaCancel = 0, ticketRef = null, tacosMes = null;
    if (baseCobre(base, inicioProd)) {
      const t = somarBase(base, inicioProd, ontem);
      const b = t.faturamento + t.valor_cancelado + t.valor_devolvido;
      taxaCancel = b > 0 ? Math.min(0.6, (t.valor_cancelado + t.valor_devolvido) / b) : 0;
    }
    const de30 = isoMenos(ontem, 29);
    if (baseCobre(base, de30)) { const t30 = somarBase(base, de30, ontem); if (t30.pedidos > 0) ticketRef = t30.faturamento / t30.pedidos; }
    const mesIni = ontem.slice(0, 8) + '01';
    if (baseCobre(base, mesIni) && baseCobreAds(base, mesIni)) { const sm = somarBase(base, mesIni, ontem); if (sm.faturamento > 0) tacosMes = sm.ads / sm.faturamento * 100; }
    // ACOS e TACOS são limites independentes; ausência de TACOS não libera escala.
    const tacosOk = crescimento.teto_tacos != null && tacosMes != null && tacosMes < crescimento.teto_tacos;
    const mensal = baseCobre(base, mesIni) ? somarBase(base, mesIni, ontem) : null;
    resumoCrescimento = { tacos: tacosMes, cobertura: !!(mensal && baseCobreAds(base, mesIni)), projecao: mensal ? mensal.faturamento / +ontem.slice(8) * new Date(+ontem.slice(0,4), +ontem.slice(5,7), 0).getDate() : null };
    // Mural dos agentes de Estoque e de Margem (calculado pelo sincronizador)
    const sinais = h.lerSinais ? await h.lerSinais('ml', contaId).catch(() => null) : null;
    const avisoDe = ids => sinais ? estoqueMargem.avisosDe(sinais, ids) : null;
    const seguraEstoque = a => a && (a.ne === 'zerado' || a.ne === 'critico' || (a.dias != null && a.dias <= 10));
    const estoqueTxt = a => a.ne === 'zerado' ? 'está sem estoque' : `acaba em ~${Math.round(a.dias)} dia(s)`;
    const colaboracoes = [];
    // Agente de Reputação: conta em risco / produto com reclamações repetidas não acelera
    const repConta = sinais?.reputacao?.risco === 'alto' ? `a reputação da conta está em risco (${sinais.reputacao.motivo})` : null;
    const repTxt = a => repConta || (a?.rp ? `${String(a.nome).slice(0, 40)} tem ${a.rp}` : null);
    // Agente de Qualidade: anúncio que não converte não recebe mais verba — conserta o anúncio antes
    const qaTxt = a => a?.qa ? `o anúncio precisa de conserto antes (${a.qa})` : null;
    const limitePausa = Math.round(Math.max(50, ticketRef && meta ? ticketRef * (meta / 100) * 3 : 0) * 100) / 100;

    // Sugestões dos últimos 45 dias: pendentes (conferir se já foram aplicadas),
    // aplicadas (medir o resultado) e as recentes (não repetir)
    const logs = await sbSelect('glr_agente_log', `conta_id=eq.${encodeURIComponent(contaId)}&tipo=eq.alerta&criado_em=gte.${encodeURIComponent(new Date(Date.now() - 45 * 86400000).toISOString())}&select=id,titulo,resultado,criado_em,dados&order=criado_em.desc&limit=800`).catch(() => []);
    // Modo autônomo da Adman em EXECUÇÃO nesta conta → o agente aplica as próprias recomendações pela Adman
    if (!opc.somenteSugestoes && !opc.simular && !opc.soMomento) {
      const auto = (await sbSelect('glr_ads_autonomo', `conta_id=eq.${encodeURIComponent(contaId)}&ligado=eq.true&modo=eq.execucao&select=*`).catch(() => []))[0];
      if (auto && process.env.ADS_AUTONOMO_DESLIGADO !== '1') {
        try {
          const ad = require('./_adman');
          if (await ad.disponivel()) {
            const cliA = ad.criarCliente();
            if (await admanRecusada(cliA)) admanVencida = true; // assinatura vencida: volta a sugerir para o gestor
            else {
            const hojeA = dataBRT(0).iso;
            admanA = { cli: cliA, cust: auto.adman_cust_id || contaId, camps: null, maxDia: +(auto.limites?.max_acoes_dia) || 6,
              feitasHoje: logs.filter(l => l.dados?.aplicado_por === 'agente' && (l.dados?.aplicado_dia === hojeA)).length,
              nomeDe: id => { const c = campanhas.find(x => String(x.id) === String(id)); return c ? c.name : null; } };
            }
          }
        } catch (e) { console.warn('[ML] Adman indisponível:', e.message); }
      }
    }
    const ocupadas = new Set();
    const descanso = new Set(); let descansando = 0; // sugestões ignoradas 2 vezes (preenchido mais abaixo)
    const livre = chave => !ocupadas.has(chave) && sugestoes.length < MAX_SUGESTOES;
    // Prioridade: primeiro estancar gasto (economia/semana), depois ganhar venda
    // (vendas/semana em jogo valem ~10% — margem aproximada do que voltaria)
    // Nas regras de produto e de campanha (1 e 2), sugerir só PROPÕE (candidatos); o especialista
    // escolhe o pacote do dia e só as escolhidas vão para a Caixa de decisões.
    const candidatos = [];
    const campanhasEmTeste = new Set(logs.filter(l => l.resultado === 'executado' && l.dados?.experimento && !l.dados.medicao && Date.parse(l.dados.aplicado_em || l.criado_em) > Date.now()-28*864e5).map(l=>String(l.dados.campaign_id)));
    const campanhasNestaRodada = new Set();
    let coletando = false;
    async function sugerir(chave, titulo, explicacao, dados) {
      if (descanso.has(chave) && !['pausar', 'estoque_minimo'].includes(dados?.acao)) { descanso.delete(chave); descansando++; return false; }
      if (dados && !dados.crescimento) {
        const proposta = motorEscala.experimento(dados, contextoCrescimento(dados), crescimento, resumoCrescimento);
        if (proposta.bloqueado) return false;
        dados = proposta.dados;
      }
      if (dados?.experimento && campanhasEmTeste.has(String(dados.campaign_id))) return false;
      if (dados && dados.impacto != null) {
        dados.impacto = Math.max(0, Math.round(dados.impacto));
        if (!dados.crescimento) dados.prioridade = Math.round(dados.impacto * (dados.impacto_tipo === 'economia' ? 1 : 0.1));
      }
      if (coletando) {
        if ((ocupadas.has(chave) && !opc.simular) || candidatos.some(c => c.chave === chave)) return false; // simulação: considera também o que já está pendente
        candidatos.push({ id: chave, chave, titulo, explicacao, dados });
        return true;
      }
      if (!livre(chave)) return false;
      if (dados.experimento && dados.campaign_id != null) {
        if (campanhasNestaRodada.has(String(dados.campaign_id))) return false;
        campanhasNestaRodada.add(String(dados.campaign_id));
      }
      if (dados.experimento && dados.de != null && dados.para != null) {
        titulo = `Teste controlado: ${titulo.replace(/^Sugestão:\s*/, '')}`;
        dados.justificativa_original = explicacao;
        explicacao = `Hipótese: ${dados.experimento.hipotese}. Ajuste proposto: ${dados.de} → ${dados.para}. ACOS observado: ${pctTxt(dados.acos)}; limite do teste: ${pctTxt(dados.experimento.meta_acos)}; teto de TACOS: ${pctTxt(dados.experimento.teto_tacos)}. ${dados.crescimento?.motivo || ''}. ${dados.experimento.criterio_recuo} Comparar 7 dias antes e 7 depois, com mais 14 dias para maturação. Não é promessa de resultado.`;
      }
      ocupadas.add(chave);
      const exec = await tentarAplicar(dados);
      if (exec.ok) {
        // gravada como aplicada: entra no acompanhamento e na medição de 7×7 dias como as do analista
        await logar('alerta', titulo.replace(/^Sugestão:\s*/, 'Aplicado: '), `${explicacao} Aplicado pelo agente no Mercado Ads${exec.via === 'adman' ? ' (pela Adman, modo autônomo)' : ''}.`,
          { chave, ...dados, aplicado_em: new Date().toISOString(), aplicado_dia: dataBRT(0).iso, aplicado_por: 'agente', ...(exec.via ? { aplicado_via: exec.via } : {}) }, 'executado');
        aplicadas.push(titulo);
        return true;
      }
      if (admanA) { // modo automático: nada vira recomendação
        if (ACOES_APLICAVEIS.includes(dados?.acao)) {
          await logar('alerta', `Não aplicado: ${titulo.replace(/^Sugestão:\s*/, '')}`, `${explicacao} Não consegui aplicar pela Adman${exec.motivo ? `: ${exec.motivo}` : '.'} Tento de novo na próxima análise.`, { chave, ...dados, nao_aplicado_em: new Date().toISOString() }, 'nao_aplicado');
          naoAplicadas.push(titulo);
        } else await logar('alerta', `Aviso: ${titulo.replace(/^Sugestão:\s*/, '')}`, explicacao, { chave, ...dados, informativo: true }, 'informativo'); // não pede ação (fica no registro)
        return true;
      }
      // Não anuncie uma sugestão se o banco recusou salvá-la para o gestor.
      if (!await logar('alerta', titulo, explicacao + (exec.motivo ? ` ${exec.motivo}` : '') + instrucao, { chave, ...dados }, 'so_alerta')) {
        throw new Error('Não foi possível salvar todas as sugestões desta análise. Tente novamente em alguns instantes.');
      }
      sugestoes.push(titulo);
      return true;
    }

    // Campanhas (janela da campanha) + anúncios de cada campanha ativa (janela de produto)
    const hojeMom = dataBRT(0).iso;
    const estMom = (await sbSelect('glr_sync_estado', `marketplace=eq.sistema&conta_id=eq.${encodeURIComponent(`momento:${contaId}`)}&recurso=eq.momento&select=cursor`).catch(() => []))[0]?.cursor;
    const momentoHoje = !!opc.soMomento || !estMom?.dia || (Date.parse(`${hojeMom}T12:00:00Z`) - Date.parse(`${estMom.dia}T12:00:00Z`)) / 864e5 >= 3;
    const mom = { aceleradas: [], recuperadas: [], seguradas: [], motivos: {} };
    async function registrarMomento() {
      const lista = (t, xs) => xs.length ? `${t}: ${xs.slice(0, 6).join(', ')}${xs.length > 6 ? ` e mais ${xs.length - 6}` : ''}.` : '';
      await logar('sistema', `Revisão de 3 dias — ${mom.aceleradas.length + mom.recuperadas.length} sugestão(ões) de acelerar`,
        `Comparei a venda dos anúncios de cada campanha nos últimos 3 dias com os 3 anteriores. ${[lista('Subindo, sugeri acelerar', mom.aceleradas), lista('Caindo, sugeri reforçar a exposição', mom.recuperadas), lista('Subindo mas segurada por limite', mom.seguradas), mom.seguradas.length ? `Por que seguradas: ${Object.entries(mom.motivos).sort((a, b) => b[1] - a[1]).map(([m, n]) => `${n} por ${m}`).join(', ')}.` : ''].filter(Boolean).join(' ') || 'Nenhuma campanha com variação relevante (±20% e R$ 100).'} Próxima revisão em 3 dias.`,
        { momento: true, aceleradas: mom.aceleradas.length, recuperadas: mom.recuperadas.length, seguradas: mom.seguradas.length, motivos: mom.motivos }, 'executado');
      if (sbUpsert) await sbUpsert('glr_sync_estado', { marketplace: 'sistema', conta_id: `momento:${contaId}`, recurso: 'momento', ultima_tentativa: new Date().toISOString(), ultimo_sucesso: new Date().toISOString(), cursor: { dia: hojeMom, aceleradas: mom.aceleradas.length, recuperadas: mom.recuperadas.length } }, 'marketplace,conta_id,recurso').catch(() => {});
    
    }
    const [campanhas, vendasLoja, v3] = await Promise.all([
      listarCampanhasML(mcpCall, mcApiKey, contaId, inicio, ontem),
      vendasPorItem(sbSelect, contaId, new Date(`${de30}T00:00:00-03:00`).toISOString()),
      momentoHoje ? vendas3x3(sbSelect, contaId, ontem, isoMenos) : Promise.resolve(new Map()),
    ]);
    const ativas = campanhas.filter(c => String(c.status || '').toLowerCase() === 'active');
    const anunciosPor = await Promise.all(ativas.map(c => listarAnunciosML(mcpCall, mcApiKey, contaId, c.id, inicioProd, ontem).catch(() => [])));

    const agora = Date.now();
    const C = ativas.map((c, i) => {
      const m = c.metrics || {};
      const gasto = parseFloat(m.cost) || 0, vendas = parseFloat(m.total_amount) || 0;
      const vendasAj = vendas * (1 - taxaCancel);
      const budget = parseFloat(c.budget) || 0;
      const roasAlvo = parseFloat(c.roas_target) || (parseFloat(c.acos_target) ? 100 / parseFloat(c.acos_target) : 0);
      return {
        c, id: Number(c.id), nome: String(c.name || `Campanha ${c.id}`).trim().slice(0, 70),
        gasto, vendas, vendasAj, unidades: parseInt(m.units_quantity) || 0,
        acos: vendasAj > 0 ? gasto / vendasAj * 100 : (gasto > 0 ? Infinity : null),
        budget, gastoDia: gasto / dias, roasAlvo,
        rentab: String(c.strategy || '').toUpperCase() === 'PROFITABILITY',
        madura: (c.date_created ? (agora - new Date(c.date_created).getTime()) / 86400000 : Infinity) >= (cfg.dias_maturacao_campanha ?? 7),
        familias: agruparFamilias(anunciosPor[i] || [], taxaCancel),
        anuncios: anunciosPor[i] || [],
      };
    });
    const anunciados = new Set(C.flatMap(x => x.anuncios.filter(a => a.status === 'active').map(a => a.item_id)));
    // Diagnóstico de escala do Mercado Ads (detalhe de cada campanha): quanto das impressões possíveis
    // ganha e por que perde o resto — orçamento × classificação — mais o ACOS de referência da categoria.
    // Aprendizado: o Mercado Ads recomenda 30 dias sem mexer; mudança recente espera o efeito (atribuição de 14 dias).
    const DIAS_APRENDIZADO = 30, DIAS_DESDE_MUDANCA = 10;
    const comGasto = C.filter(x => x.gasto > 0).slice(0, 30);
    for (let i = 0; i < comGasto.length; i += 5) {
      await Promise.all(comGasto.slice(i, i + 5).map(async x => {
        try {
          // + ACOS e TACOS da campanha em 30 dias, como o painel do ML mostra (TACOS = ADS ÷ venda pelo ADS + orgânica dos mesmos anúncios)
          const [r, r30] = await Promise.all([
            mcpCall(mcApiKey, 'raw', { method: 'GET', meliUserId: contaId, path: `/advertising/MLB/product_ads/campaigns/${x.id}?date_from=${inicio}&date_to=${ontem}&metrics=impression_share,top_impression_share,lost_impression_share_by_budget,lost_impression_share_by_ad_rank,acos_benchmark` }),
            mcpCall(mcApiKey, 'raw', { method: 'GET', meliUserId: contaId, path: `/advertising/MLB/product_ads/campaigns/${x.id}?date_from=${de30}&date_to=${ontem}&metrics=cost,total_amount,organic_units_amount,acos,tacos` }).catch(() => null),
          ]);
          const m = (r.data || r)?.metrics || {};
          if (m.impression_share != null) x.share = { ganha: +m.impression_share || 0, topo: +m.top_impression_share || 0, orcamento: +m.lost_impression_share_by_budget || 0, classificacao: +m.lost_impression_share_by_ad_rank || 0, benchmark: m.acos_benchmark != null ? +m.acos_benchmark : null };
          const m30 = (r30?.data || r30)?.metrics || {};
          const custo30 = parseFloat(m30.cost) || 0, total30 = (parseFloat(m30.total_amount) || 0) + (parseFloat(m30.organic_units_amount) || 0);
          if (m30.tacos != null || total30 > 0) x.tacos30 = m30.tacos != null ? +m30.tacos : custo30 / total30 * 100;
          if (m30.acos != null) x.acos30 = +m30.acos;
        } catch (e) { /* sem o detalhe, a campanha segue só pelas regras de ACOS */ }
      }));
    }
    // "última alteração" do ML muda sozinha todo dia (rotinas do próprio ML) — a mudança que conta é a
    // que o analista aplicou a partir de uma recomendação (marcada ou detectada pela leitura das campanhas)
    const ultimaMudanca = new Map();
    for (const l of logs) {
      const d = l.dados || {};
      if (l.resultado !== 'executado' || d.campaign_id == null || !['roas_target', 'orcamento', 'pausar', 'acos_target'].includes(d.acao)) continue;
      const t = Date.parse(d.aplicado_em || l.criado_em), k = String(d.campaign_id);
      if (t && (!ultimaMudanca.has(k) || t > ultimaMudanca.get(k))) ultimaMudanca.set(k, t);
    }
    // mudanças do agente de regras da Adman (código de campanha próprio): casa pelo nome da campanha
    const logsAdman = await sbSelect('glr_agente_log', `conta_id=eq.${encodeURIComponent(contaId)}&origem=eq.adman&resultado=eq.executado&criado_em=gte.${encodeURIComponent(new Date(Date.now() - 14 * 864e5).toISOString())}&select=criado_em,dados&limit=300`).catch(() => []);
    for (const l of logsAdman) {
      const x = C.find(o => normNomeCamp(o.c.name) === normNomeCamp(l.dados?.campanha)); if (!x) continue;
      const t = Date.parse(l.criado_em), k = String(x.id);
      if (t && (!ultimaMudanca.has(k) || t > ultimaMudanca.get(k))) ultimaMudanca.set(k, t);
    }
    for (const x of C) {
      x.idadeDias = x.c.date_created ? (agora - new Date(x.c.date_created).getTime()) / 864e5 : Infinity;
      x.mudouHa = ultimaMudanca.has(String(x.id)) ? (agora - ultimaMudanca.get(String(x.id))) / 864e5 : Infinity;
      x.aprendendo = x.idadeDias < DIAS_APRENDIZADO;
      x.recente = x.mudouHa < DIAS_DESDE_MUDANCA;
    }
    const pc = v => `${Math.round((v || 0) * 100)}%`;

    // ── 0) ACOMPANHAMENTO — o ML não deixa a integração aplicar, mas deixa LER:
    //  • confere sozinho o que o analista já aplicou no painel (sem precisar marcar "Feito");
    //  • sugestão pendente há mais de 7 dias vence (números velhos) e é refeita se ainda valer;
    //  • 7 dias depois de aplicada, compara a campanha 7 dias antes × 7 dias depois.
    const hojeIso = dataBRT(0).iso;
    const diaBRT = iso => new Date(new Date(iso).getTime() - 3 * 3600e3).toISOString().slice(0, 10);
    const campPorId = new Map(campanhas.map(c => [String(c.id), c]));
    const xPorId = new Map(C.map(x => [String(x.id), x]));
    const roasDe = c => parseFloat(c?.roas_target) || (parseFloat(c?.acos_target) ? 100 / parseFloat(c.acos_target) : 0);
    const ativa = c => String(c?.status || '').toLowerCase() === 'active';
    // anúncios ativos de uma campanha (null = não consegui ler → não conclui nada)
    const ativosEm = id => { const x = xPorId.get(String(id)); return x && x.anuncios.length ? new Set(x.anuncios.filter(a => a.status === 'active').map(a => String(a.item_id))) : null; };
    const anunciadosStr = new Set([...anunciados].map(String));
    // valor andou pelo menos metade do caminho sugerido (ou chegou no sugerido)
    const andou = (atual, de, para) => atual > 0 && de > 0 && para > 0 && (Math.abs(atual - para) <= Math.max(0.15, para * 0.03) || ((atual - de) * (para - de) > 0 && Math.abs(atual - de) >= Math.abs(para - de) * 0.5));
    function conferir(d) {
      const camp = campPorId.get(String(d.campaign_id));
      const ids = (d.item_ids || []).map(String);
      switch (d.acao) {
        case 'pausar': return camp && !ativa(camp) ? 'campanha pausada' : null;
        case 'roas_target': return camp && andou(roasDe(camp), +d.de, +d.para) ? `ROAS objetivo agora ${r1(roasDe(camp))}x` : null;
        case 'orcamento': return camp && andou(parseFloat(camp.budget) || 0, +d.de, +d.para) ? `orçamento agora ${R$(camp.budget)}/dia` : null;
        case 'retirar_produto': {
          if (!ids.length || !camp) return null;
          if (!ativa(camp)) return 'campanha pausada';
          const at = ativosEm(d.campaign_id);
          return at && ids.every(i => !at.has(i)) ? 'anúncio fora da campanha' : null;
        }
        case 'mover_produto': {
          if (!ids.length || !camp) return null;
          const at = ativa(camp) ? ativosEm(d.campaign_id) : new Set();
          if (!at || ids.some(i => at.has(i))) return null;
          const dest = d.destino_id ? ativosEm(d.destino_id) : anunciadosStr;
          return dest && ids.some(i => dest.has(i)) ? (d.destino_id ? 'anúncio na campanha de destino' : 'anúncio em outra campanha') : null;
        }
        case 'adicionar_produto': return ids.length && ids.some(i => anunciadosStr.has(i)) ? 'anúncio em campanha ativa' : null;
      }
      return null;
    }
    let detectadas = 0, expiradas = 0, medidas = 0;
    for (const l of logs) {
      if (l.resultado !== 'so_alerta' || !l.id) continue;
      const d = l.dados || {};
      const obs = d.acao && d.acao !== 'abc_queda' ? conferir(d) : null;
      try {
        if (obs) {
          // aplicado entre a sugestão e esta leitura — a análise roda 1x por dia, então "ontem"
          const dados = { ...d, aplicado_em: new Date().toISOString(), aplicado_dia: diaBRT(l.criado_em) < ontem ? ontem : hojeIso, aplicado_por: 'detectado', deteccao: obs };
          await sbUpdate('glr_agente_log', `id=eq.${l.id}`, { resultado: 'executado', dados });
          l.resultado = 'executado'; l.dados = dados; detectadas++;
        } else if (Date.now() - new Date(l.criado_em).getTime() > 7 * 86400000 || admanA) { // modo automático: nenhuma recomendação fica pendente (as de ADS são refeitas e aplicadas)
          const dados = { ...d, expirado_em: new Date().toISOString() };
          await sbUpdate('glr_agente_log', `id=eq.${l.id}`, { resultado: 'expirado', dados });
          l.resultado = 'expirado'; l.dados = dados; expiradas++;
        }
      } catch (e) { /* segue: tenta de novo na próxima análise */ }
    }

    // Medição: campanha 7 dias antes × 7 dias depois do dia aplicado
    const CONTER = d => ['pausar', 'retirar_produto', 'mover_produto'].includes(d.acao) || (d.acao === 'roas_target' && +d.para > +d.de) || (d.acao === 'orcamento' && +d.para < +d.de);
    const aMedir = logs.filter(l => {
      const d = l.dados || {};
      if (l.resultado !== 'executado' || d.medicao || !d.acao || d.acao === 'abc_queda') return false;
      const ap = d.aplicado_dia || (d.aplicado_em ? diaBRT(d.aplicado_em) : null);
      return ap && isoMenos(ap, -(d.experimento?.medir_apos_dias || 7)) <= ontem;
    });
    const porDia = new Map();
    for (const l of aMedir) { const d = l.dados; const ap = d.aplicado_dia || diaBRT(d.aplicado_em); (porDia.get(ap) || porDia.set(ap, []).get(ap)).push(l); }
    for (const ap of [...porDia.keys()].sort().slice(0, 4)) {
      try {
        const [antes, depois] = await Promise.all([
          listarCampanhasML(mcpCall, mcApiKey, contaId, isoMenos(ap, 7), isoMenos(ap, 1)),
          listarCampanhasML(mcpCall, mcApiKey, contaId, isoMenos(ap, -1), isoMenos(ap, -7)),
        ]);
        const met = (lista, id) => {
          const c = lista.find(x => String(x.id) === String(id)); if (!c) return null;
          const m = c.metrics || {};
          return medicaoAds.metricas(parseFloat(m.cost) || 0, (parseFloat(m.total_amount) || 0) * (1 - taxaCancel));
        };
        for (const l of porDia.get(ap)) {
          const d = l.dados;
          const alvo = d.acao === 'adicionar_produto' ? (d.destino_id || d.campaign_id) : d.campaign_id;
          const a = met(antes, alvo), b = met(depois, alvo);
          let resultado = medicaoAds.avaliar(d.acao === 'pausar' ? 'pausar' : CONTER(d) ? 'conter' : 'acelerar', a, b, meta, R$);
          if (d.experimento) {
            const total = async (lista,de,ate) => {
              let m = lista.find(c => String(c.id) === String(alvo))?.metrics;
              if (m?.organic_units_amount == null) {
                const r=await mcpCall(mcApiKey,'raw',{method:'GET',meliUserId:contaId,path:`/advertising/MLB/product_ads/campaigns/${alvo}?date_from=${de}&date_to=${ate}&metrics=cost,total_amount,organic_units_amount`}).catch(()=>null);
                m=(r?.data || r)?.metrics;
              }
              return m && m.organic_units_amount != null && m.total_amount != null && m.cost != null ? { total:(+m.total_amount + +m.organic_units_amount)*(1-taxaCancel),ads:+m.cost } : null;
            };
            const [totalAntes,totalDepois]=await Promise.all([total(antes,isoMenos(ap,7),isoMenos(ap,1)),total(depois,isoMenos(ap,-1),isoMenos(ap,-7))]);
            const sobreposta = logs.some(o => o.id !== l.id && o.resultado === 'executado' && String(o.dados?.campaign_id) === String(alvo) && (o.dados?.aplicado_em || o.criado_em) >= isoMenos(ap, 7) && (o.dados?.aplicado_em || o.criado_em).slice(0,10) <= isoMenos(ap,-7));
            resultado = motorEscala.medir(totalAntes, totalDepois, d.experimento, d.eventos_contexto || [], sobreposta);
          }
          const dados = { ...d, medicao: { campaign_id: alvo, aplicado_dia: ap, antes: a, depois: b, ...resultado, medido_em: new Date().toISOString() } };
          try { await sbUpdate('glr_agente_log', `id=eq.${l.id}`, { dados }); l.dados = dados; medidas++; } catch (e) {}
        }
      } catch (e) { /* medição é bônus — tenta de novo amanhã */ }
    }

    // O que está pendente / foi aplicado nos últimos 3 dias não é sugerido de novo
    const desde3d = new Date(Date.now() - 3 * 86400000).toISOString();
    logs.filter(l => l.resultado === 'so_alerta' || (l.resultado === 'executado' && (l.dados?.aplicado_em || l.criado_em) >= desde3d) || (['nao_aplicado', 'informativo'].includes(l.resultado) && Date.now() - Date.parse(l.criado_em) < 20 * 3600e3))
      .forEach(l => { const k = l.dados?.chave || (l.dados?.campaign_id != null ? `c:${l.dados.campaign_id}` : null); if (k) ocupadas.add(k); });
    // Ignoradas: sugestão que venceu 2 vezes sem ser aplicada nos últimos 45 dias descansa até a
    // primeira sair da janela (a fila do ML teve 1.428 vencidas × 64 aplicadas nos 30 dias até
    // 29/11/2026: repetir o que ninguém aplica só esconde o que importa). Pausar e estoque não descansam.
    const vencidas = new Map();
    for (const l of logs) {
      const k = l.dados?.chave;
      if (k && l.resultado === 'expirado' && !l.dados.motivo_expirado) vencidas.set(k, (vencidas.get(k) || 0) + 1);
    }
    if (!opc.simular) for (const [k, n] of vencidas) if (n >= 2 && !ocupadas.has(k) && !/^est:/.test(k)) descanso.add(k);
    // Avisos da curva ABC: um por produto a cada 7 dias (mesmo se descartado)
    const desde7d = new Date(Date.now() - 6.5 * 86400000).toISOString();
    logs.filter(l => String(l.dados?.chave || '').startsWith('abc:') && l.criado_em >= desde7d).forEach(l => ocupadas.add(l.dados.chave));
    // Estoque acabando: um aviso por produto a cada 5 dias (mesmo se marcado ou descartado)
    const desde5d = new Date(Date.now() - 5 * 86400000).toISOString();
    logs.filter(l => String(l.dados?.chave || '').startsWith('est:') && l.criado_em >= desde5d).forEach(l => ocupadas.add(l.dados.chave));

    const naLoja = item => vendasLoja.get(item) || null;
    const lojaFam = f => f.itens.reduce((s, it) => { const v = naLoja(it); return v ? { un: s.un + v.unidades, rec: s.rec + v.receita } : s; }, { un: 0, rec: 0 });
    const comFolga = x => x.budget > 0 && x.gastoDia < x.budget * 0.7;
    const dentroMeta = x => meta && x.acos != null && x.acos !== Infinity && x.acos <= meta;

    const excluido = new Map(); // campanha → gasto/vendas de produtos já tratados
    const tiradas = new Set(); // famílias já sugeridas para sair da campanha
    const tirar = (x, f) => { tiradas.add(f.chave); const e = excluido.get(x.id) || { gasto: 0, vendasAj: 0 }; e.gasto += f.gasto; e.vendasAj += f.vendasAj; excluido.set(x.id, e); };

    // Pausar anúncio só com prova: a conversão do ADS da conta (vendas ÷ cliques) diz quantas vendas os cliques
    // do produto deveriam ter trazido. Sem venda onde o normal seriam 3+ (4+ com o TACOS no teto) é sinal; menos
    // que isso é sorte/azar. Produto que vende na loja não é pausado (o ADS ajuda o orgânico) — baixa o lance.
    const convConta = (() => { let cl = 0, un = 0; for (const x of C) for (const f of x.familias) { cl += f.cliques; un += f.unidades; } return cl >= 200 && un > 0 ? Math.min(0.1, Math.max(0.005, un / cl)) : 0.02; })();
    const esperadoMin = tacosOk ? 4 : 3;
    const MAX_PAUSAS = 3; let pausas = 0;
    const pausaValida = new Set(); // famílias que ainda merecem pausa — as pendentes fora daqui vencem
    const analisadas = new Set();

    const avisoCrescimento = f => {
      const a=avisoDe(f.itens); if (!a) return null;
      const itens=f.itens.map(id=>sinais?.itens?.[String(id)]);
      if (itens.some(i=>i?.aa == null)) a.aa=null;
      if (itens.some(i=>!i?.ne)) { a.ne=null; a.dias=null; a.estoque=null; }
      else if (itens.some(i=>i.ne==='zerado' || i.ne==='critico' || (i.d!=null && i.d<=10))) { a.ne='critico'; a.dias=Math.min(...itens.filter(i=>i.d!=null).map(i=>i.d)); }
      return a;
    };
    const familiasCrescimento = C.flatMap(x => x.familias.map(f => ({ ...motorEscala.classificar(f, avisoCrescimento(f), crescimento), familia: f.chave, nome: f.nome, campanha_id: x.id, campanha: x.nome, item_ids: f.itens, unidades: f.unidades, cliques: f.cliques, gasto: f.gasto, faturamento_ads: f.vendasAj })));
    contextoCrescimento = d => {
      const lista = familiasCrescimento.filter(f => d.familia ? String(f.familia) === String(d.familia) : d.item_ids?.length ? d.item_ids.some(id => f.item_ids.some(i=>String(i)===String(id))) : String(f.campanha_id) === String(d.campaign_id));
      if (!lista.length) return null;
      const principal = [...lista].sort((a,b) => b.faturamento_ads - a.faturamento_ads)[0];
      const todasEscalam = lista.every(f => f.grupo === 'escalar');
      const peso = lista.reduce((s,f) => s + f.faturamento_ads, 0);
      return { ...principal, grupo: todasEscalam ? 'escalar' : principal.grupo === 'escalar' ? 'desenvolver' : principal.grupo,
        limite_acos: lista.every(f => f.limite_acos != null) ? Math.min(...lista.map(f=>f.limite_acos)) : null,
        margem_antes_ads: lista.every(f => f.margem_antes_ads != null) && peso > 0 ? lista.reduce((s,f)=>s+f.faturamento_ads*f.margem_antes_ads,0)/peso : null,
        confianca: lista.some(f=>f.confianca==='baixa') ? 'baixa' : lista.every(f=>f.confianca==='alta') ? 'alta' : 'media',
        bloqueios: [...new Set(lista.flatMap(f=>f.bloqueios))] };
    };
    if (!opc.simular && sbUpsert) await sbUpsert('glr_sync_estado', { marketplace:'ml', conta_id:contaId, recurso:'crescimento', cursor:{ versao:1, em:new Date().toISOString(), config:crescimento, mensal:resumoCrescimento, familias:familiasCrescimento }, ultimo_sucesso:new Date().toISOString() }, 'marketplace,conta_id,recurso').catch(e=>console.warn('[ML crescimento] snapshot:',e.message));
    coletando = !opc.soMomento;
    // ── 1) PRODUTOS dentro das campanhas ── (fora da rodada só da revisão de 3 dias)
    // em ordem de gasto na conta inteira, para as poucas pausas irem para o maior desperdício
    const pares = (opc.soMomento ? [] : C).filter(x => x.madura).flatMap(x => x.familias.map(f => ({ x, f }))).sort((a, b) => b.f.gasto - a.f.gasto);
    {
      for (const { x, f } of pares) {
        analisadas.add(f.chave);
        if (!f.ativos.length || f.gasto <= 0) continue;
        const chave = `p:${f.chave}`;
        const aviso = avisoDe(f.itens);
        const metaMargem = aviso?.aa != null && meta && aviso.aa < meta ? Math.max(0.5, aviso.aa) : null;
        const contextoFam = contextoCrescimento({ familia: f.chave });
        const metaFam = contextoFam?.limite_acos != null ? Math.min(metaMargem ?? meta ?? Infinity, contextoFam.limite_acos) : metaMargem ?? meta;
        // 1-0) Sem estoque e ainda gastando → tirar da campanha até repor
        if (aviso?.ne === 'zerado') {
          pausaValida.add(f.chave);
          const ok = await sugerir(chave, `Sugestão: tirar produto sem estoque da campanha — ${f.nome.slice(0, 50)}`,
            `O agente de Estoque avisou que "${f.nome.slice(0, 70)}" está sem estoque, mas o anúncio segue na campanha "${x.nome}" e gastou ${R$(f.gasto)} em ${diasProd} dias. Tirar da campanha até repor — clique pago em anúncio sem estoque não vira venda.`,
            { campaign_id: x.id, campanha: x.nome, familia: f.chave, produto: f.nome.slice(0, 90), item_ids: f.ativos, gasto: r1(f.gasto), unidades: f.unidades, janela_dias: diasProd, acao: 'retirar_produto', voltar_quando: 'repor o estoque — reative o anúncio nesta mesma campanha', participacao_campanha_pct: x.vendasAj > 0 ? Math.round(f.vendasAj / x.vendasAj * 100) : 0, impacto: f.gasto / diasProd * 7, impacto_tipo: 'economia', colaboracao: { de: 'estoque' } });
          if (ok || ocupadas.has(chave)) tirar(x, f); if (ok) { colaboracoes.push({ de: 'estoque', texto: `sugeri tirar "${f.nome.slice(0, 50)}" de "${x.nome}": está sem estoque` }); }
          continue;
        }
        // 1-0b) Estoque acabando (≤ 7 dias) num produto que a campanha está empurrando → aviso para repor (fora do limite de sugestões)
        if (aviso?.ne === 'critico' && !opc.simular && !ocupadas.has(`est:${f.chave}`)) {
          ocupadas.add(`est:${f.chave}`);
          const diasE = aviso.dias != null ? Math.max(0, r1(aviso.dias)) : null;
          await logar('alerta', `Estoque acabando — ${f.nome.slice(0, 60)}`,
            `"${f.nome.slice(0, 70)}" tem ${aviso.estoque ?? '?'} un.${diasE != null ? `, que acabam em ~${String(diasE).replace('.', ',')} dia(s) no ritmo de venda atual` : ''}, e está na campanha "${x.nome}" (gastou ${R$(f.gasto)} em ${diasProd} dias). Repor agora evita o anúncio parar e perder posição.`,
            { chave: `est:${f.chave}`, acao: 'estoque_minimo', campaign_id: x.id, campanha: x.nome, produto: f.nome.slice(0, 90), item_ids: f.ativos, estoque: aviso.estoque, dias: diasE, gasto_dia: r1(f.gasto / diasProd), colaboracao: { de: 'estoque' } }, 'so_alerta');
        }
        const custoVenda = f.preco * ((metaFam || 10) / 100); // ADS aceitável por venda deste produto (limitado pela margem)
        const limProd = Math.max(15, custoVenda * 2);
        const esperadas = f.cliques * convConta; // vendas que os cliques deveriam ter trazido na conversão normal da conta
        const limPausa = Math.max(30, custoVenda * esperadoMin); // gasto de 3–4 vendas aceitáveis antes de pausar
        const loja = lojaFam(f);
        const lojaVende = loja.un >= 3 || f.organico > 0; // vende fora do ADS: pausar pode derrubar o orgânico
        const provaTxt = `${f.cliques} cliques — na conversão do ADS da conta (${r1(convConta * 100)}%) o normal seriam ~${r1(esperadas)} venda(s), e veio nenhuma`;
        // 1-cat) Catálogo sem buy box: o clique pago leva para a oferta de outro vendedor
        if (f.semBuybox && f.unidades === 0 && f.gasto >= limProd && f.cliques >= 20) {
          pausaValida.add(f.chave);
          const ok = pausas < MAX_PAUSAS && await sugerir(chave, `Sugestão: pausar anúncio de catálogo sem buy box — ${f.nome.slice(0, 50)}`,
            `"${f.nome.slice(0, 70)}" é anúncio de catálogo e não está ganhando o buy box; gastou ${R$(f.gasto)} em ${diasProd} dias na campanha "${x.nome}" com ${f.cliques} cliques e nenhuma venda pelo ADS. Pausar este anúncio até ganhar o buy box (preço, frete, reputação) — sem buy box o clique leva para a oferta de outro vendedor.`,
            { campaign_id: x.id, campanha: x.nome, familia: f.chave, produto: f.nome.slice(0, 90), item_ids: f.ativos, gasto: r1(f.gasto), unidades: f.unidades, cliques: f.cliques, janela_dias: diasProd, acao: 'retirar_produto', impacto: f.gasto / diasProd * 7, impacto_tipo: 'economia' });
          if (ok) pausas++; if (ok || ocupadas.has(chave)) tirar(x, f);
          continue;
        }
        const base0 = { campaign_id: x.id, campanha: x.nome, familia: f.chave, produto: f.nome.slice(0, 90), item_ids: f.ativos, gasto: r1(f.gasto), vendas_sem_cancelados: r1(f.vendasAj), unidades: f.unidades, cliques: f.cliques, vendas_esperadas: r1(esperadas), conversao_conta: r1(convConta * 100), unidades_loja_30d: loja.un, acos: f.acos === Infinity ? null : f.acos && r1(f.acos), janela_dias: diasProd };

        // 1a) Tirar da campanha — só com prova: muitos cliques, nenhuma venda pelo ADS e não vende na loja.
        //     Quem vende pelo ADS com ACOS alto não pausa (vai para campanha mais conservadora, regra 1b).
        const semRetorno = f.unidades === 0 && f.gasto >= limPausa && esperadas >= esperadoMin;
        if (semRetorno && !lojaVende) {
          pausaValida.add(f.chave);
          const ok = pausas < MAX_PAUSAS && await sugerir(chave, `Sugestão: tirar produto da campanha — ${f.nome.slice(0, 60)}`,
            `Na campanha "${x.nome}", ${f.itens.length > 1 ? `as ${f.ativos.length} variações ativas deste produto gastaram` : 'este anúncio gastou'} ${R$(f.gasto)} em ${diasProd} dias com ${provaTxt}. Também não vende fora do ADS (${loja.un} un. na loja em 30 dias), então pausar não tira venda orgânica. Tirar da campanha (pausar o anúncio) e revisar preço, fotos e ficha antes de voltar — o orçamento vai para quem converte.`,
            { ...base0, acao: 'retirar_produto', impacto: f.gasto / diasProd * 7, impacto_tipo: 'economia' });
          if (ok) pausas++; if (ok || ocupadas.has(chave)) tirar(x, f);
          continue;
        }
        // 1a') Mesmo caso, mas o produto vende na loja: baixar o lance em vez de pausar (só se existe campanha mais conservadora)
        if (semRetorno && lojaVende) {
          const destino = C.filter(o => o.id !== x.id && o.roasAlvo >= x.roasAlvo * 1.2 && o.rentab).sort((a, b) => a.roasAlvo - b.roasAlvo)[0];
          if (destino) {
            const ok = await sugerir(chave, `Sugestão: baixar o lance de produto que não converte no ADS — ${f.nome.slice(0, 50)}`,
              `"${f.nome.slice(0, 70)}" gastou ${R$(f.gasto)} em ${diasProd} dias na campanha "${x.nome}" com ${provaTxt}. Mas vende na loja (${loja.un} un. em 30 dias${f.organico ? `, ${f.organico} orgânicas vindas do anúncio` : ''}) — pausar pode derrubar essa venda. Mover para "${destino.nome}" (ROAS objetivo ${roasTxt(destino.roasAlvo)}, lance mais conservador) e manter a exposição.`,
              { ...base0, acao: 'mover_produto', destino_id: destino.id, destino: destino.nome, de: x.roasAlvo, para: destino.roasAlvo, impacto: f.gasto / diasProd * 7 * 0.4, impacto_tipo: 'economia' });
            if (ok || ocupadas.has(chave)) tirar(x, f); // pendente ou recém-aplicada também conta: a campanha espera o efeito
          }
          continue;
        }
        if (!meta || f.acos == null || f.acos === Infinity) continue;
        const roasMetaFam = 100 / metaFam;

        // 1b) Produto que puxa o ACOS da campanha → campanha mais conservadora
        const gastoCampProd = x.familias.reduce((t, o) => t + o.gasto, 0) || f.gasto; // gasto da campanha na mesma janela do produto
        const pesado = f.gasto >= Math.max(limProd, gastoCampProd * 0.3);
        const limiteMover = metaMargem != null ? Math.max(metaFam * 1.2, 1) : Math.max(meta * 1.5, cfg.regra_pausa_acos || 0);
        if (pesado && f.acos > limiteMover && f.unidades > 0) {
          if (metaMargem != null && f.acos <= Math.max(meta * 1.5, cfg.regra_pausa_acos || 0)) colaboracoes.push({ de: aviso.promo ? 'promocoes' : 'margem', texto: `"${f.nome.slice(0, 50)}" tem ACOS de ${pctTxt(f.acos)}: cabe na meta da conta, mas passa do que a margem aguenta (${metaFam}%)` });
          // destino precisa ser pelo menos 20% mais conservador — 12,5x → 12,9x não muda o lance;
          // sem campanha assim, a sugestão é criar uma nova só para o produto
          const destino = C.filter(o => o.id !== x.id && o.roasAlvo >= x.roasAlvo * 1.2 && o.rentab).sort((a, b) => a.roasAlvo - b.roasAlvo)[0];
          const roasNova = r1(Math.max(roasMetaFam, x.roasAlvo * 1.25)); // campanha nova: sempre mais conservadora que a atual (e dentro da margem)
          const ok = await sugerir(chave, `Sugestão: mover produto para campanha mais conservadora — ${f.nome.slice(0, 50)}`,
            `"${f.nome.slice(0, 70)}" vende, mas com ACOS de ${pctTxt(f.acos)} (sem cancelados) em ${diasProd} dias — bem acima da ${metaMargem != null ? `meta do produto (${metaFam}%, limite da margem de ${aviso.m}%${aviso.promo ? ' no preço da promoção — agente de Promoções' : ' calculada pelo agente de Margem'})` : `meta (${meta}%)`} — e responde por ${Math.round(f.gasto / gastoCampProd * 100)}% do gasto da campanha "${x.nome}" (ROAS objetivo ${roasTxt(x.roasAlvo)}). Em vez de apertar a campanha inteira, ${destino ? `mover este produto para "${destino.nome}" (ROAS objetivo ${roasTxt(destino.roasAlvo)}, lance mais conservador)` : `criar uma campanha só para ele com ROAS objetivo de ${roasTxt(roasNova)} (lance mais conservador)`}. Não pausar: o produto vende.`,
            { ...base0, acao: 'mover_produto', destino_id: destino?.id || null, destino: destino?.nome || null, de: x.roasAlvo, para: destino ? destino.roasAlvo : roasNova, impacto: Math.max(0, f.gasto - f.vendasAj * meta / 100) / diasProd * 7, impacto_tipo: 'economia' });
          if (ok || ocupadas.has(chave)) tirar(x, f); // pendente ou recém-aplicada também conta: a campanha espera o efeito
          continue;
        }

        // 1c) Produto campeão travado por verba → campanha com folga
        const travada = x.budget > 0 && x.gastoDia >= x.budget * 0.85;
        const semComoSubir = cfg.orcamento_max && x.budget >= cfg.orcamento_max;
        if (tacosOk && travada && semComoSubir && f.unidades >= 3 && f.acos <= metaFam * 0.6) {
          if (seguraEstoque(aviso)) { colaboracoes.push({ de: 'estoque', texto: `não sugeri dar mais verba a "${f.nome.slice(0, 50)}": ${estoqueTxt(aviso)}` }); continue; }
          if (repTxt(aviso)) { colaboracoes.push({ de: 'reputacao', texto: `não sugeri dar mais verba a "${f.nome.slice(0, 50)}": ${repTxt(aviso)}` }); continue; }
          if (qaTxt(aviso)) { colaboracoes.push({ de: 'qualidade', texto: `não sugeri dar mais verba a "${f.nome.slice(0, 50)}": ${qaTxt(aviso)}` }); continue; }
          const destino = C.filter(o => o.id !== x.id && comFolga(o) && (dentroMeta(o) || !o.gasto) && o.roasAlvo <= x.roasAlvo).sort((a, b) => (b.budget - b.gastoDia) - (a.budget - a.gastoDia))[0];
          if (destino) {
            const ok = await sugerir(chave, `Sugestão: mover produto campeão para campanha com verba — ${f.nome.slice(0, 50)}`,
              `"${f.nome.slice(0, 70)}" vendeu ${f.unidades} un. pelo ADS com ACOS de ${pctTxt(f.acos)} em ${diasProd} dias, mas "${x.nome}" já gasta todo o orçamento (${R$(x.gastoDia)}/dia de ${R$(x.budget)}, no teto configurado). Mover para "${destino.nome}", que usa só ${R$(destino.gastoDia)}/dia de ${R$(destino.budget)}.`,
              { ...base0, acao: 'mover_produto', destino_id: destino.id, destino: destino.nome, de: x.roasAlvo, para: destino.roasAlvo, impacto: f.vendasAj / diasProd * 7, impacto_tipo: 'ganho' });
            if (ok || ocupadas.has(chave)) tirar(x, f); // pendente ou recém-aplicada também conta: a campanha espera o efeito
          }
        }
      }
    }

    // Pausas pendentes que não passam mais no critério (poucos cliques, vende na loja, já vendeu) vencem —
    // não ficam na fila tirando venda
    if (!opc.soMomento && !opc.simular) {
      for (const l of logs) {
        const d = l.dados || {};
        if (l.resultado !== 'so_alerta' || d.acao !== 'retirar_produto' || !d.familia || !analisadas.has(String(d.familia)) || pausaValida.has(String(d.familia))) continue;
        await sbUpdate('glr_agente_log', `id=eq.${l.id}`, { resultado: 'expirado', dados: { ...d, expirado_em: new Date().toISOString(), motivo_expirado: 'pausa sem prova: poucos cliques para a conversão da conta, ou o produto vende na loja' } }).catch(() => {});
        l.resultado = 'expirado'; expiradas++;
      }
    }

    // ── 2) CAMPANHAS (descontando os produtos já tratados acima) ──
    for (const x of C) {
      if (x.gasto <= 0) continue;
      const chave = `c:${x.id}`;
      const ex = excluido.get(x.id) || { gasto: 0, vendasAj: 0 };
      const gasto = Math.max(0, x.gasto - ex.gasto * (dias / diasProd));
      const vendasAj = Math.max(0, x.vendasAj - ex.vendasAj * (dias / diasProd));
      const acos = vendasAj > 0 ? gasto / vendasAj * 100 : (gasto > 0 ? Infinity : null);
      const painelTxt = x.acos30 != null || x.tacos30 != null ? `; no painel do ML, últimos 30 dias: ACOS ${pctTxt(x.acos30)} e TACOS da campanha ${pctTxt(x.tacos30)}` : '';
      const acosTxt = `${pctTxt(acos)} nos últimos ${dias} dias${taxaCancel > 0.005 && x.vendas > 0 ? ` (sem cancelados; ${r1(x.gasto / x.vendas * 100)}% no ML)` : ''}${ex.gasto > 0 ? ', sem contar os produtos já sugeridos acima' : ''}${painelTxt}`;
      const base0 = { campaign_id: x.id, campanha: x.nome, gasto: r1(x.gasto), vendas: r1(x.vendas), vendas_sem_cancelados: r1(x.vendasAj), acos: acos === Infinity ? null : acos && r1(acos), janela_dias: dias, acos_30d: x.acos30 != null ? r1(x.acos30) : null, tacos_campanha: x.tacos30 != null ? r1(x.tacos30) : null, roas_objetivo: x.roasAlvo ? r1(x.roasAlvo) : null, estrategia: x.c.strategy || null };

      // 2a) Pausar campanha — último recurso: gasto alto sem retorno
      if (!opc.soMomento && x.madura && gasto >= limitePausa && (x.unidades === 0 || vendasAj < gasto) && !ex.gasto) {
        await sugerir(chave, `Sugestão: pausar campanha — ${x.nome}`,
          x.unidades === 0
            ? `Gastou ${R$(x.gasto)} nos últimos ${dias} dias sem nenhuma venda atribuída — acima do limite de ${R$(limitePausa)} (ADS de ~3 vendas no ticket médio${ticketRef ? ` de ${R$(ticketRef)}` : ''}). Gasta muito sem retorno.`
            : `Gastou ${R$(x.gasto)} e vendeu só ${R$(x.vendasAj)} sem cancelados nos últimos ${dias} dias — gasta mais do que vende, acima do limite de ${R$(limitePausa)}.`,
          { ...base0, acao: 'pausar', impacto: x.gasto / dias * 7, impacto_tipo: 'economia' });
        continue;
      }
      if (!meta || acos == null || acos === Infinity) continue;

      // 2b) Conter — ACOS acima da meta com venda: subir ROAS objetivo (ou cortar orçamento)
      if (!opc.soMomento && x.madura && acos > meta) {
        const forte = !!cfg.regra_pausa_acos && acos > cfg.regra_pausa_acos;
        // produto que pesa metade ou mais do gasto já vai sair/mudar de campanha hoje: espera o efeito antes de mexer na campanha
        const gastoCampProd = x.familias.reduce((t, o) => t + o.gasto, 0);
        if (gastoCampProd > 0 && ex.gasto / gastoCampProd >= 0.5) { colaboracoes.push({ de: 'faturamento', texto: `não sugeri apertar "${x.nome}": o produto que pesa ${Math.round(ex.gasto / gastoCampProd * 100)}% do gasto dela já vai mudar de campanha — esperar o efeito antes de mexer no ROAS` });
          for (const l of logs) { const d = l.dados || {}; if (l.resultado === 'so_alerta' && String(d.campaign_id) === String(x.id) && ((d.acao === 'roas_target' && +d.para > +d.de) || (d.acao === 'orcamento' && +d.para < +d.de))) { await sbUpdate('glr_agente_log', `id=eq.${l.id}`, { resultado: 'expirado', dados: { ...d, expirado_em: new Date().toISOString(), motivo_expirado: 'o produto principal já vai mudar de campanha' } }).catch(() => {}); l.resultado = 'expirado'; expiradas++; } }
          continue; }
        // campanha aprendendo ou mexida há pouco espera (Mercado Ads: 30 dias; efeito de uma mudança leva 1–2 semanas)
        if (!forte && (x.aprendendo || x.recente)) { colaboracoes.push({ de: 'faturamento', texto: `não sugeri apertar "${x.nome}" (ACOS ${acosTxt}): ${x.aprendendo ? `campanha com ${Math.floor(x.idadeDias)} dia(s) — o Mercado Ads recomenda 30 dias de aprendizado sem mexer` : `alterada há ${Math.floor(x.mudouHa)} dia(s) — esperar o efeito da mudança`}` }); continue; }
        // Quem governa é o TACOS: com ele dentro do limite, apertar campanha acima da meta tira venda
        // da conta à toa. Só otimiza a campanha que está MUITO acima — mais que o dobro da meta, acima
        // do que a margem do produto principal aguenta (vende no prejuízo) ou na contenção forte.
        const princ0 = x.familias.filter(f => !tiradas.has(f.chave)).sort((a, b) => b.vendasAj - a.vendasAj)[0];
        const av0 = princ0 ? avisoDe(princ0.itens) : null;
        const limMargem = av0?.aa != null ? Math.max(0.5, av0.aa) : null;
        const prejuizo = limMargem != null && acos > limMargem, muitoAcima = acos > meta * 2;
        // O TACOS da própria campanha manda: dentro do teto, não aperta (só se vende no prejuízo da margem).
        // Sem ele, vale o TACOS do mês; sem nenhum TACOS, não aperta sem prova (dobro da meta ou contenção forte).
        const tetoCamp = crescimento.teto_tacos;
        const segura = prejuizo ? null
          : x.tacos30 != null && tetoCamp != null ? (x.tacos30 <= tetoCamp ? `o TACOS da campanha (${r1(x.tacos30)}% em 30 dias) está dentro do teto de TACOS (${crescimento.teto_tacos ?? 'não definido'}%)` : null)
          : !forte && !muitoAcima && (tacosMes == null || tacosOk) ? (tacosMes == null ? 'sem o TACOS da campanha e do mês não há prova de que apertar compensa' : `o TACOS do mês (${r1(tacosMes)}%) está dentro do teto de TACOS (${crescimento.teto_tacos ?? 'não definido'}%) e a campanha não passa do dobro da meta`)
          : null;
        if (segura) {
          colaboracoes.push({ de: 'faturamento', texto: `não sugeri apertar "${x.nome}" (ACOS ${acosTxt}): ${segura}${limMargem != null ? ` e o ACOS não passa do limite da margem (${r1(limMargem)}%)` : ''} — apertar só tiraria venda` });
          // sugestão antiga de apertar esta campanha deixa de valer
          for (const l of logs) { const d = l.dados || {}; if (l.resultado === 'so_alerta' && String(d.campaign_id) === String(x.id) && ((d.acao === 'roas_target' && +d.para > +d.de) || (d.acao === 'orcamento' && +d.para < +d.de))) { await sbUpdate('glr_agente_log', `id=eq.${l.id}`, { resultado: 'expirado', dados: { ...d, expirado_em: new Date().toISOString(), motivo_expirado: 'TACOS dentro do limite' } }).catch(() => {}); l.resultado = 'expirado'; expiradas++; } }
          continue;
        }
        const motivoTacos = prejuizo ? ` A campanha passa do que a margem do produto principal aguenta (${r1(limMargem)}%) — vende no prejuízo, por isso vale apertar.`
          : x.tacos30 != null ? ` O TACOS da campanha (${r1(x.tacos30)}% em 30 dias) passa do teto de TACOS (${crescimento.teto_tacos ?? 'não definido'}%) — por isso vale apertar.`
          : tacosMes != null ? ` O TACOS do mês (${r1(tacosMes)}%) ${tacosOk ? 'está dentro do limite, mas a campanha está a mais que o dobro da meta' : 'está acima do limite'} — por isso vale apertar.` : '';
        const passo = forte ? 0.25 : 0.15;
        if (x.rentab && x.roasAlvo > 0) {
          const novo = r1(x.roasAlvo / (1 - passo));
          await sugerir(chave, `Sugestão: subir ROAS objetivo — ${x.nome}`,
            `ACOS de ${acosTxt}, acima da meta (${meta}%, equivale a ROAS ${roasTxt(roasMeta)})${forte ? ` e da contenção forte (${cfg.regra_pausa_acos}%)` : ''}, mas a campanha vende — conter em vez de pausar.${motivoTacos} Subir o ROAS objetivo de ${roasTxt(x.roasAlvo)} para ${roasTxt(novo)} (lance mais conservador).`,
            { ...base0, acao: 'roas_target', de: r1(x.roasAlvo), para: novo, impacto: Math.max(0, gasto - vendasAj * meta / 100) / dias * 7, impacto_tipo: 'economia' });
        } else if (x.budget > (cfg.orcamento_min || 0)) {
          const novo = Math.max(cfg.orcamento_min || 0, Math.round(x.budget * (1 - passo) * 100) / 100);
          if (novo < x.budget) await sugerir(chave, `Sugestão: reduzir orçamento — ${x.nome}`,
            `ACOS de ${acosTxt}, acima da meta (${meta}%), mas a campanha vende — conter em vez de pausar.${motivoTacos} Reduzir o orçamento diário de ${R$(x.budget)} para ${R$(novo)}.`,
            { ...base0, acao: 'orcamento', de: x.budget, para: novo, impacto: Math.max(0, gasto - vendasAj * meta / 100) / dias * 7, impacto_tipo: 'economia' });
        }
        continue;
      }

      // 2c) Acelerar — ACOS bem abaixo da meta e TACOS do mês com folga
      //     (não acelera campanha cujo produto principal está acabando — agente de Estoque)
      const principal = x.familias.filter(f => !tiradas.has(f.chave)).sort((a, b) => b.vendasAj - a.vendasAj)[0];
      const avisoCamp = principal ? avisoDe(principal.itens) : null;
      const podeMexer = !x.aprendendo && !x.recente;
      if (!podeMexer && !opc.soMomento && acos <= meta) colaboracoes.push({ de: 'faturamento', texto: `não sugeri mexer em "${x.nome}": ${x.aprendendo ? `campanha com ${Math.floor(x.idadeDias)} dia(s), em aprendizado (Mercado Ads: 30 dias)` : `alterada há ${Math.floor(x.mudouHa)} dia(s) — esperar o efeito`}` });

      // 2d) Escala (Mercado Ads): perde impressão por ORÇAMENTO → subir orçamento; por CLASSIFICAÇÃO →
      //     baixar o ROAS objetivo se a margem deixa, senão melhorar o anúncio (lance não resolve)
      const limiteCamp = avisoCamp?.aa != null && avisoCamp.aa < meta ? Math.max(0.5, avisoCamp.aa) : meta;
      const roasPiso = 100 / limiteCamp;
      if (x.share && podeMexer && !opc.soMomento) {
        const sh = x.share;
        const shTxt = `ganha ${pc(sh.ganha)} das impressões possíveis e perde ${pc(sh.orcamento)} por orçamento e ${pc(sh.classificacao)} por classificação${sh.benchmark ? ` (ACOS de referência da categoria no ML: ${r1(sh.benchmark)}%)` : ''}`;
        const bloqEsc = seguraEstoque(avisoCamp) ? `o principal produto ${estoqueTxt(avisoCamp)}` : repTxt(avisoCamp) || qaTxt(avisoCamp) || (!tacosOk ? `o TACOS do mês (${r1(tacosMes)}%) está acima do limite` : null);
        const baseEsc = { ...base0, share: sh, limite_acos: r1(limiteCamp) };
        let feitoEsc = false;
        if (acos <= limiteCamp && !bloqEsc) {
          if (sh.orcamento >= 0.15 && x.budget > 0 && (!cfg.orcamento_max || x.budget < cfg.orcamento_max)) {
            const novo = Math.round(Math.min(cfg.orcamento_max || Infinity, x.budget * 1.25) * 100) / 100;
            feitoEsc = await sugerir(chave, `Sugestão: aumentar orçamento — ${x.nome} (perde impressões por orçamento)`,
              `A campanha ${shTxt}, com ACOS de ${acosTxt} dentro do limite (${r1(limiteCamp)}%). O Mercado Ads recomenda não deixar o orçamento limitar a campanha: aumentar o orçamento diário de ${R$(x.budget)} para ${R$(novo)}.`,
              { ...baseEsc, acao: 'orcamento', de: x.budget, para: novo, impacto: vendasAj / dias * 7 * Math.min(1, sh.orcamento / Math.max(0.05, sh.ganha)), impacto_tipo: 'ganho' });
          } else if (sh.classificacao >= 0.5 && sh.ganha < 0.4 && x.roasAlvo > roasPiso * 1.05) {
            const novo = r1(Math.max(roasPiso, x.roasAlvo * 0.85));
            if (novo < x.roasAlvo) feitoEsc = await sugerir(chave, `Sugestão: baixar ROAS objetivo — ${x.nome} (perde impressões por classificação)`,
              `A campanha ${shTxt}, com ACOS de ${acosTxt} abaixo do limite (${r1(limiteCamp)}%): o ROAS objetivo de ${roasTxt(x.roasAlvo)} deixa o lance fraco no leilão. Baixar para ${roasTxt(novo)} (sem passar de ${roasTxt(roasPiso)}, o ROAS que o limite de ACOS aguenta).`,
              { ...baseEsc, acao: 'roas_target', de: r1(x.roasAlvo), para: novo, impacto: vendasAj / dias * 7 * 0.3, impacto_tipo: 'ganho' });
          }
        }
        if (!feitoEsc && sh.classificacao >= 0.6 && acos > limiteCamp * 0.9) {
          const fracos = x.familias.filter(f => f.ativos.length && (f.semBuybox || f.parados)).slice(0, 3).map(f => `"${f.nome.slice(0, 40)}"${f.semBuybox ? ' (catálogo sem buy box)' : ' (anúncio sem impressão)'}`);
          await sugerir(`q:${x.id}`, `Melhorar os anúncios — ${x.nome} (perde ${pc(sh.classificacao)} das impressões por classificação)`,
            `A campanha ${shTxt}, e o ACOS (${acosTxt}) já está perto do limite que a margem aguenta (${r1(limiteCamp)}%): baixar o ROAS não cabe. O Mercado Ads indica melhorar o anúncio — fotos, título, ficha técnica, envio/frete e, no catálogo, ganhar o buy box.${fracos.length ? ` Comece por ${fracos.join(', ')}.` : ''}`,
            { ...baseEsc, acao: 'informativa', impacto: vendasAj / dias * 7 * 0.2, impacto_tipo: 'ganho' });
        }
        if (feitoEsc) continue;
      }

      // Revisão de 3 dias: venda dos anúncios da campanha (orgânico + ADS) nos últimos 3 dias × 3 anteriores.
      // Subindo (ou caindo) com ACOS dentro da meta e TACOS com folga → sugere acelerar dentro dos limites.
      if (momentoHoje && x.madura && podeMexer) {
        let a3 = 0, b3 = 0;
        for (const an of x.anuncios) if (an.status === 'active') { const v = v3.get(String(an.item_id)); if (v) { a3 += v.a; b3 += v.b; } }
        const subindo = a3 + b3 >= 200 && b3 >= a3 * 1.2 && b3 - a3 >= 100, caindo = a3 + b3 >= 200 && b3 <= a3 * 0.8 && a3 - b3 >= 100;
        const bloq = seguraEstoque(avisoCamp) ? `o principal produto ${estoqueTxt(avisoCamp)}` : repTxt(avisoCamp) || qaTxt(avisoCamp) || (!tacosOk ? `o TACOS do mês (${r1(tacosMes)}%) está acima do teto de TACOS (${crescimento.teto_tacos ?? 'não definido'}%)` : null);
        if ((subindo || caindo) && acos <= meta && !bloq) {
          const moTxt = `a venda dos anúncios da campanha (orgânico + ADS) foi de ${R$(a3)} nos 3 dias anteriores para ${R$(b3)} nos últimos 3 (${b3 >= a3 ? '+' : '−'}${Math.abs(a3 > 0 ? (b3 / a3 - 1) * 100 : 100).toFixed(0)}%)`;
          const porque = subindo ? `${moTxt}, com ACOS de ${acosTxt} dentro da meta (${meta}%) e TACOS com folga — acelerar para vender mais` : `${moTxt}, com ACOS de ${acosTxt} dentro da meta (${meta}%) — reforçar a exposição antes que a queda continue`;
          let ok = false;
          if (x.budget > 0 && x.gastoDia >= x.budget * 0.8 && (!cfg.orcamento_max || x.budget < cfg.orcamento_max)) {
            const novo = Math.round(Math.min(cfg.orcamento_max || Infinity, x.budget * 1.15) * 100) / 100;
            ok = await sugerir(chave, `Sugestão: aumentar orçamento — ${x.nome} (revisão de 3 dias)`, `Revisão de 3 dias: ${porque}. O orçamento está quase todo consumido (média de ${R$(x.gastoDia)}/dia de ${R$(x.budget)}): aumentar para ${R$(novo)}.`,
              { ...base0, acao: 'orcamento', de: x.budget, para: novo, momento: { a: Math.round(a3), b: Math.round(b3) }, impacto: Math.max(0, b3 - a3) / 3 * 7, impacto_tipo: 'ganho' });
          } else if (x.rentab && x.roasAlvo > roasMeta * 1.02) {
            const novo = r1(Math.max(roasMeta, x.roasAlvo * 0.9));
            if (novo < x.roasAlvo) ok = await sugerir(chave, `Sugestão: baixar ROAS objetivo — ${x.nome} (revisão de 3 dias)`, `Revisão de 3 dias: ${porque}. Baixar o ROAS objetivo de ${roasTxt(x.roasAlvo)} para ${roasTxt(novo)} (sem passar do ROAS ${roasTxt(roasMeta)} da meta).`,
              { ...base0, acao: 'roas_target', de: r1(x.roasAlvo), para: novo, momento: { a: Math.round(a3), b: Math.round(b3) }, impacto: Math.max(0, b3 - a3) / 3 * 7, impacto_tipo: 'ganho' });
          }
          if (ok) { (subindo ? mom.aceleradas : mom.recuperadas).push(x.nome); continue; }
        } else if (subindo) {
          mom.seguradas.push(x.nome);
          const mot = !bloq ? 'ACOS acima da meta' : seguraEstoque(avisoCamp) ? 'estoque' : repTxt(avisoCamp) ? 'reputação' : qaTxt(avisoCamp) ? 'anúncio a consertar' : 'TACOS acima do limite';
          mom.motivos[mot] = (mom.motivos[mot] || 0) + 1;
          colaboracoes.push({ de: 'faturamento', texto: `revisão de 3 dias: "${x.nome}" está subindo, mas não sugeri acelerar — ${bloq || `ACOS de ${acosTxt} acima da meta (${meta}%)`}` });
        }
      }
      if (opc.soMomento || !podeMexer) continue; // rodada só da revisão de 3 dias / campanha que precisa esperar
      if (acos <= meta * 0.7 && tacosOk && seguraEstoque(avisoCamp)) {
        colaboracoes.push({ de: 'estoque', texto: `segurei a aceleração de "${x.nome}": o principal produto dela, "${String(principal.nome).slice(0, 40)}", ${estoqueTxt(avisoCamp)}` });
      } else if (acos <= meta * 0.7 && tacosOk && repTxt(avisoCamp)) {
        colaboracoes.push({ de: 'reputacao', texto: `segurei a aceleração de "${x.nome}": ${repTxt(avisoCamp)}` });
      } else if (acos <= meta * 0.7 && tacosOk && qaTxt(avisoCamp)) {
        colaboracoes.push({ de: 'qualidade', texto: `segurei a aceleração de "${x.nome}": ${qaTxt(avisoCamp)}` });
      } else if (acos <= meta * 0.7 && tacosOk) {
        if (x.budget > 0 && x.gastoDia >= x.budget * 0.8 && (!cfg.orcamento_max || x.budget < cfg.orcamento_max)) {
          const novo = Math.round(Math.min(cfg.orcamento_max || Infinity, x.budget * 1.2) * 100) / 100;
          await sugerir(chave, `Sugestão: aumentar orçamento — ${x.nome}`,
            `ACOS de ${acosTxt}, bem abaixo da meta (${meta}%)${tacosMes != null ? `, TACOS do mês em ${r1(tacosMes)}%` : ''}, e o orçamento está quase todo consumido (média de ${R$(x.gastoDia)}/dia de ${R$(x.budget)}). Aumentar o orçamento diário para ${R$(novo)}.`,
            { ...base0, acao: 'orcamento', de: x.budget, para: novo, impacto: vendasAj / dias * 7, impacto_tipo: 'ganho' });
        } else if (x.rentab && x.roasAlvo > roasMeta * 1.02) {
          const novo = r1(Math.max(roasMeta, x.roasAlvo / 1.15));
          if (novo < x.roasAlvo) await sugerir(chave, `Sugestão: baixar ROAS objetivo — ${x.nome}`,
            `ACOS de ${acosTxt}, bem abaixo da meta (${meta}%)${tacosMes != null ? ` e TACOS do mês em ${r1(tacosMes)}%` : ''}. Baixar o ROAS objetivo de ${roasTxt(x.roasAlvo)} para ${roasTxt(novo)} para o ML disputar mais leilões e trazer volume (sem passar do ROAS ${roasTxt(roasMeta)} da meta).`,
            { ...base0, acao: 'roas_target', de: r1(x.roasAlvo), para: novo, impacto: vendasAj / dias * 7, impacto_tipo: 'ganho' });
        }
      }
    }

    if (opc.soMomento) {
      await registrarMomento();
      return { conta_id: contaId, marketplace: 'ml', momento: { aceleradas: mom.aceleradas.length, recuperadas: mom.recuperadas.length, seguradas: mom.seguradas.length } };
    }

    // ── 3) CURVA ABC semana a semana (mesma regra da aba Vendas) ──
    //  • curva A em queda/parou → alerta com a situação no ADS (o analista decide junto);
    //  • B/C subindo fora de campanha → colocar numa campanha dentro da meta;
    //    dentro de campanha travada por verba → reforço já sai pela regra da campanha.
    try {
      if (baseCobre(base, isoMenos(ontem, curvaABC.NSEM * 7 - 1))) {
        const curva = curvaABC.curvaSemanal(await curvaABC.lerPedidosCurva(sbSelect, 'ml', contaId, ontem), ontem);
        const campDoItem = {};
        for (const x of C) for (const a of x.anuncios) if (a.status === 'active') campDoItem[a.item_id] = x;
        const linhaSemana = p => `${p.ult} un. na última semana contra média de ${curvaABC.n1(p.media)} nas 3 anteriores (${curvaABC.varTxt(p.var)}; ${R$(p.ultRs)} vs ${R$(p.mediaRs)})`;
        const base1 = p => ({ produto: p.nome, item_ids: p.item_id ? [p.item_id] : [], classe: p.classe, tendencia: p.tend, unidades_ultima: p.ult, media_3_semanas: r1(p.media), variacao_pct: p.var == null ? null : Math.round(p.var) });
        for (const p of curva.aCaindo.slice(0, 4)) {
          const camp = campDoItem[p.item_id];
          const ads = camp ? `Está na campanha "${camp.nome}" (ROAS objetivo ${roasTxt(camp.roasAlvo)}, ACOS da campanha ${pctTxt(camp.acos)}).` : 'Não está em nenhuma campanha ativa de Product Ads.';
          await sugerir(`abc:${p.chave}`, `Curva A ${p.tend === 'parou' ? 'parou de vender' : 'em queda'} — ${p.nome.slice(0, 60)}`,
            `Produto curva A (${curvaABC.n1(p.part)}% do faturamento das últimas 4 semanas): ${linhaSemana(p)}. ${ads} Vale revisar juntos: estoque, preço/concorrência, anúncio e ADS${camp ? '' : ' — se o resto estiver ok, colocar numa campanha ajuda a recuperar'}.`,
            { ...base1(p), acao: 'abc_queda', ...(camp ? { campaign_id: camp.id, campanha: camp.nome } : {}), impacto: Math.max(0, (p.mediaRs || 0) - (p.ultRs || 0)), impacto_tipo: 'risco' });
        }
        if (tacosOk && meta) {
          const destino = C.filter(o => comFolga(o) && dentroMeta(o)).sort((a, b) => a.acos - b.acos)[0] || C.filter(o => dentroMeta(o)).sort((a, b) => a.acos - b.acos)[0];
          for (const p of curva.sobeBC.slice(0, 4)) {
            if (campDoItem[p.item_id] || !destino || !p.item_id) continue;
            const av = avisoDe([p.item_id]);
            if (seguraEstoque(av) || av?.nm === 'negativa') { colaboracoes.push({ de: av?.nm === 'negativa' ? 'margem' : 'estoque', texto: `não sugeri colocar "${String(p.nome).slice(0, 50)}" no ADS: ${av?.nm === 'negativa' ? `margem negativa (${av.m}%)` : estoqueTxt(av)}` }); continue; }
            if (repTxt(av) || qaTxt(av)) { colaboracoes.push({ de: repTxt(av) ? 'reputacao' : 'qualidade', texto: `não sugeri colocar "${String(p.nome).slice(0, 50)}" no ADS: ${repTxt(av) || qaTxt(av)}` }); continue; }
            const ok = await sugerir(`p:${p.item_id}`, `Curva ${p.classe} subindo — colocar em campanha: ${p.nome.slice(0, 50)}`,
              `Produto curva ${p.classe} em ${curvaABC.TEND_TXT[p.tend]}: ${linhaSemana(p)} — candidato a virar curva A e está fora de campanha. Colocar na campanha "${destino.nome}" (ACOS de ${pctTxt(destino.acos)}, dentro da meta${comFolga(destino) ? `, usando ${R$(destino.gastoDia)}/dia de ${R$(destino.budget)}` : ''}) para aproveitar a alta. Confira o estoque antes.`,
              { ...base1(p), acao: 'adicionar_produto', destino_id: destino.id, destino: destino.nome, campaign_id: destino.id, campanha: destino.nome, impacto: p.ultRs || 0, impacto_tipo: 'ganho' });
            if (ok) ocupadas.add(`abc:${p.chave}`);
          }
        }
      }
    } catch (e) { /* curva ABC é bônus — não derruba a análise */ }

    // ── 4) COLOCAR produtos que vendem na loja e não estão em campanha ativa ──
    let colocados = 0;
    if (tacosOk && meta) {
      const destino = C.filter(o => comFolga(o) && dentroMeta(o)).sort((a, b) => a.acos - b.acos)[0]
        || C.filter(o => dentroMeta(o)).sort((a, b) => a.acos - b.acos)[0];
      const candidatos = [...vendasLoja.values()].filter(v => !anunciados.has(v.item_id) && v.unidades >= 3).sort((a, b) => b.receita - a.receita);
      for (const v of candidatos) {
        if (!destino || colocados >= 5) break;
        const av = avisoDe([v.item_id]);
        if (seguraEstoque(av) || av?.nm === 'negativa') { colaboracoes.push({ de: av?.nm === 'negativa' ? 'margem' : 'estoque', texto: `não sugeri colocar "${String(v.nome).slice(0, 50)}" no ADS: ${av?.nm === 'negativa' ? `margem negativa (${av.m}%)` : estoqueTxt(av)}` }); continue; }
        if (repTxt(av) || qaTxt(av)) { colaboracoes.push({ de: repTxt(av) ? 'reputacao' : 'qualidade', texto: `não sugeri colocar "${String(v.nome).slice(0, 50)}" no ADS: ${repTxt(av) || qaTxt(av)}` }); continue; }
        const ok = await sugerir(`p:${v.item_id}`, `Sugestão: colocar produto em campanha — ${String(v.nome).slice(0, 60)}`,
          `"${String(v.nome).slice(0, 80)}" (${v.item_id}) vendeu ${v.unidades} un. (${R$(v.receita)}) na loja nos últimos 30 dias e não está em nenhuma campanha ativa de Product Ads. Colocar na campanha "${destino.nome}" (ACOS de ${pctTxt(destino.acos)}, dentro da meta${comFolga(destino) ? `, usando ${R$(destino.gastoDia)}/dia de ${R$(destino.budget)}` : ''}). Confira o estoque antes.`,
          { acao: 'adicionar_produto', item_ids: [v.item_id], produto: String(v.nome).slice(0, 90), unidades_loja_30d: v.unidades, receita_loja_30d: r1(v.receita), destino_id: destino.id, destino: destino.nome, campaign_id: destino.id, campanha: destino.nome, impacto: v.receita / 30 * 7, impacto_tipo: 'ganho' });
        if (ok) colocados++;
      }
    }

    // ── Especialista em Mercado Ads: revisa as candidatas das regras e monta o pacote do dia ──
    coletando = false;
    if (opc.simular && !candidatos.length && !C.length) return { conta_id: contaId, marketplace: 'ml', simulacao: true, candidatos: [], revisao: null, colaboracoes: colaboracoes.map(c => c.texto) };
    let revisao = null;
    // Planejador (docs/especificacao-agente-ads-ml.md): um plano coerente por campanha, a partir do dossiê da conta
    let planoIA = null;
    if (C.length) {
      const fin = v => v == null || v === Infinity ? null : r1(v);
      const familiaCresc = (x, f) => familiasCrescimento.find(z => String(z.familia) === String(f.chave) && String(z.campanha_id) === String(x.id));
      const comProdutos = new Set([...C].sort((a, b) => b.gasto - a.gasto).slice(0, 25).map(x => x.id));
      const dossie = {
        cliente: cfg.cliente_nome || null, hoje: hojeIso, janela_campanhas_dias: dias, janela_produtos_dias: diasProd,
        meta_acos_conta: meta, teto_tacos_cliente: crescimento.teto_tacos, tacos_mes: tacosMes == null ? null : r1(tacosMes), folga_tacos: tacosOk,
        meta_faturamento_conta: crescimento.meta_faturamento, projecao_mensal: resumoCrescimento.projecao == null ? null : Math.round(resumoCrescimento.projecao), taxa_cancelamento_pct: r1(taxaCancel * 100),
        campanhas: C.map(x => ({ id: x.id, nome: x.nome, estrategia: x.c.strategy || null, roas_objetivo: x.roasAlvo ? r1(x.roasAlvo) : null, orcamento_dia: x.budget, gasto_dia: r1(x.gastoDia), gasto_janela: r1(x.gasto), vendas_ads_janela: r1(x.vendasAj), acos: fin(x.acos),
          acos_30d_painel: x.acos30 != null ? r1(x.acos30) : null, tacos_campanha_30d: x.tacos30 != null ? r1(x.tacos30) : null, idade_dias: Number.isFinite(x.idadeDias) ? Math.floor(x.idadeDias) : null, alterada_ha_dias: Number.isFinite(x.mudouHa) ? Math.floor(x.mudouHa) : null,
          impressoes: x.share ? { ganha_pct: Math.round(x.share.ganha * 100), perdida_orcamento_pct: Math.round(x.share.orcamento * 100), perdida_classificacao_pct: Math.round(x.share.classificacao * 100), acos_referencia_categoria: x.share.benchmark } : null,
          produtos: !comProdutos.has(x.id) ? undefined : [...x.familias].sort((a, b) => (b.gasto + b.vendasAj) - (a.gasto + a.vendasAj)).slice(0, 12).map(f => {
            const av = avisoDe(f.itens), fc = familiaCresc(x, f);
            return { familia: f.chave, nome: String(f.nome).slice(0, 70), item_ids: f.ativos.slice(0, 6).map(String), gasto: r1(f.gasto), vendas_ads: r1(f.vendasAj), acos: fin(f.acos), cliques: f.cliques, unidades: f.unidades, organico_un: f.organico,
              participacao_pct: x.vendasAj > 0 ? Math.round(f.vendasAj / x.vendasAj * 100) : 0, sem_buybox: f.semBuybox || undefined, estoque: av?.ne || null, estoque_dias: av?.dias != null ? Math.round(av.dias) : null, margem_antes_ads_pct: av?.aa ?? null, grupo: fc?.grupo || null, limite_acos: fc?.limite_acos ?? null };
          }) })),
        fora_de_campanha: [...vendasLoja.values()].filter(v => !anunciados.has(v.item_id) && v.unidades >= 3).sort((a, b) => b.receita - a.receita).slice(0, 12)
          .map(v => ({ item_id: String(v.item_id), nome: String(v.nome).slice(0, 70), unidades_30d: v.unidades, receita_30d: r1(v.receita), estoque: avisoDe([v.item_id])?.ne || null })),
        historico: logs.filter(l => l.resultado === 'executado' && l.dados?.acao && l.dados.acao !== 'abc_queda').slice(0, 25).map(l => ({ acao: l.dados.acao, campanha: l.dados.campanha || null, produto: l.dados.produto || null, de: l.dados.de ?? null, para: l.dados.para ?? null, aplicado_dia: l.dados.aplicado_dia || String(l.dados.aplicado_em || l.criado_em).slice(0, 10), resultado: l.dados.medicao ? `${l.dados.medicao.veredito || ''} ${l.dados.medicao.resumo || ''}`.trim() : 'aguardando medição' })),
        descartadas_recentes: logs.filter(l => l.resultado === 'descartado').slice(0, 10).map(l => String(l.titulo || '').replace(/^Sugestão:\s*/, '').slice(0, 90)),
      };
      const travas = Object.fromEntries(C.map(x => [String(x.id), { aprendendo: x.aprendendo, recente: x.recente, acos_dobro: !!(meta && x.acos != null && x.acos > meta * 2) }]));
      travas._criouSemana = logs.some(l => String(l.dados?.chave || '').startsWith('cc:') && Date.now() - Date.parse(l.criado_em) < 7 * 864e5);
      planoIA = await especialista.planejar({ Anthropic: h.Anthropic, anthropicKey: h.anthropicKey, hoje: hojeIso, dossie, candidatos, travas, contaId: cfg.conta_id });
      if (opc.simular && planoIA && !planoIA.erro) return { conta_id: contaId, marketplace: 'ml', simulacao: true, candidatos: candidatos.map(c => ({ id: c.id, titulo: c.titulo })), plano: planoIA };
    }
    if (planoIA && !planoIA.erro) {
      const br = iso => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
      const fimTxt = a => [a.esperado && `Esperado: ${a.esperado.replace(/\.$/, '')}.`, `Reavaliar em ${br(a.reavaliar_em)}${a.desfazer_se ? ` — desfazer se ${a.desfazer_se.replace(/\.$/, '')}` : ''}.`, a.voltar_quando && `Voltar quando: ${a.voltar_quando.replace(/\.$/, '')}.`].filter(Boolean).join(' ');
      const extras = (a, p, ordem) => ({ motivo: a.motivo, esperado: a.esperado, reavaliar_em: a.reavaliar_em, desfazer_se: a.desfazer_se, voltar_quando: a.voltar_quando, confianca: a.confianca, plano_id: `${hojeIso}:${p ? p.campaign_id : 'conta'}`, ordem, especialista: { prioridade: ordem, fonte: 'planejador' } });
      const nomeItem = id => { for (const x of C) for (const f of x.familias) if (f.itens.some(i => String(i) === String(id))) return String(f.nome); const v = vendasLoja.get(id) || vendasLoja.get(Number(id)); return v ? String(v.nome) : String(id); };
      let escritas = 0;
      async function escrever(a, p, ordem) {
        const ex = extras(a, p, ordem);
        if (a.tipo === 'candidata') {
          const c = a.c;
          const ok = await sugerir(c.chave, c.titulo, `${a.motivo.replace(/\.$/, '')}. ${fimTxt(a)} Números: ${c.explicacao}`, { ...c.dados, ...ex, voltar_quando: a.voltar_quando || c.dados?.voltar_quando || null });
          if (ok) escritas++; return;
        }
        if (a.tipo === 'mover_produto') {
          const o = xPorId.get(a.origem_id), d = xPorId.get(a.destino_id); if (!o || !d) return;
          const fam = o.familias.find(f => f.itens.some(i => a.item_ids.includes(String(i))));
          const nome = fam ? String(fam.nome) : nomeItem(a.item_ids[0]);
          const ok = await sugerir(fam ? `p:${fam.chave}` : `mv:${a.item_ids.join(',')}`, `Mover produto de campanha — ${nome.slice(0, 55)}`,
            `${a.motivo.replace(/\.$/, '')}. Tirar de "${o.nome}" e colocar em "${d.nome}" (ROAS objetivo ${roasTxt(d.roasAlvo)}). ${fimTxt(a)}`,
            { acao: 'mover_produto', campaign_id: o.id, campanha: o.nome, destino_id: d.id, destino: d.nome, item_ids: a.item_ids, produto: nome.slice(0, 90), familia: fam?.chave || null, de: o.roasAlvo, para: d.roasAlvo, impacto: fam ? fam.vendasAj / diasProd * 7 : 0, impacto_tipo: 'ganho', crescimento: { plano: true }, ...ex });
          if (ok) escritas++; return;
        }
        if (a.tipo === 'criar_campanha') {
          const nomes = a.item_ids.map(nomeItem);
          const origens = a.origens.map(id => xPorId.get(id)).filter(Boolean).map(x => ({ id: x.id, nome: x.nome }));
          const ok = await sugerir(`cc:${[...a.item_ids].sort().join(',').slice(0, 150)}`, `Criar campanha nova — ${a.nome}`,
            `${a.motivo.replace(/\.$/, '')}. Criar a campanha "${a.nome}" (${a.estrategia === 'PROFITABILITY' ? 'rentabilidade' : a.estrategia === 'INCREASE' ? 'crescimento' : 'visibilidade'}, ROAS objetivo ${roasTxt(a.roas_objetivo)}, orçamento ${R$(a.orcamento_dia)}/dia) com ${a.item_ids.length} produtos: ${nomes.slice(0, 5).map(n => `'${n.slice(0, 40)}'`).join(', ')}${nomes.length > 5 ? ` e mais ${nomes.length - 5}` : ''}${origens.length ? ` — tirando de ${origens.map(o => `"${o.nome}"`).join(', ')}` : ''}. ${fimTxt(a)}`,
            { acao: 'criar_campanha', nome_sugerido: a.nome, estrategia: a.estrategia, roas_objetivo: a.roas_objetivo, orcamento_dia: a.orcamento_dia, para: a.roas_objetivo, item_ids: a.item_ids, produtos: nomes.map(n => n.slice(0, 80)), origens, campaign_id: origens[0]?.id ?? null, campanha: origens[0]?.nome ?? null, impacto: 0, impacto_tipo: 'ganho', crescimento: { plano: true }, ...ex });
          if (ok) escritas++;
        }
      }
      for (const p of planoIA.planos) for (const [i, a] of p.acoes.entries()) await escrever(a, p, i + 1);
      for (const [i, a] of planoIA.fora.entries()) await escrever(a, null, i + 1);
      const usadasCamp = new Set(planoIA.planos.filter(p => p.acoes.length).map(p => p.campanha));
      mom.aceleradas = mom.aceleradas.filter(n => usadasCamp.has(n)); mom.recuperadas = mom.recuperadas.filter(n => usadasCamp.has(n));
      const nMexer = planoIA.planos.filter(p => p.situacao === 'mexer').length;
      await logar('sistema', `Plano do especialista Mercado Ads — ${nMexer} campanha(s) com ação, ${planoIA.planos.length - nMexer} sem mexer`,
        [planoIA.estrategia, ...planoIA.esperar.map(x => `Esperar: ${x}`), ...planoIA.planos.filter(p => p.situacao === 'nao_mexer' && p.resumo).slice(0, 8).map(p => `${p.campanha}: não mexer até ${br(p.reavaliar_em)} — ${p.resumo}`)].filter(Boolean).join('\n'),
        { especialista: true, planejador: true, fonte: 'planejador', estrategia: planoIA.estrategia, esperar: planoIA.esperar, escritas, descartes: planoIA.descartes.slice(0, 20),
          planos: planoIA.planos.map(p => ({ campaign_id: p.campaign_id, campanha: p.campanha, situacao: p.situacao, resumo: p.resumo, reavaliar_em: p.reavaliar_em, acoes: p.acoes.map(a => a.tipo === 'candidata' ? (a.c.titulo || '').replace(/^Sugestão:\s*/, '') : a.tipo === 'criar_campanha' ? `Criar campanha ${a.nome}` : 'Mover produto') })),
          escolhidas: [] }, 'executado');
    } else if (candidatos.length) {
      if (planoIA?.erro) console.warn('[ML planejador]', contaId, planoIA.erro);
      const conta = {
        cliente: cfg.cliente_nome || null, hoje: hojeIso, janela_campanhas_dias: dias, janela_produtos_dias: diasProd,
        meta_acos_conta: meta, teto_tacos_cliente: crescimento.teto_tacos, meta_faturamento_conta: crescimento.meta_faturamento, projecao_mensal: resumoCrescimento.projecao, piloto_escala: crescimento.piloto, tacos_mes: tacosMes == null ? null : r1(tacosMes), taxa_cancelamento_pct: r1(taxaCancel * 100),
        campanhas: C.map(x => ({ id: x.id, nome: x.nome, estrategia: x.c.strategy || null, roas_objetivo: x.roasAlvo ? r1(x.roasAlvo) : null, orcamento_dia: x.budget, gasto_janela: r1(x.gasto), acos_sem_cancelados: x.acos == null || x.acos === Infinity ? null : r1(x.acos), unidades_ads: x.unidades,
          acos_30d_painel: x.acos30 != null ? r1(x.acos30) : null, tacos_campanha_30d: x.tacos30 != null ? r1(x.tacos30) : null, idade_dias: Number.isFinite(x.idadeDias) ? Math.floor(x.idadeDias) : null, alterada_ha_dias: Number.isFinite(x.mudouHa) ? Math.floor(x.mudouHa) : null, em_aprendizado: x.aprendendo, alterada_recente: x.recente,
          impressoes: x.share ? { ganha_pct: Math.round(x.share.ganha * 100), topo_pct: Math.round(x.share.topo * 100), perdida_orcamento_pct: Math.round(x.share.orcamento * 100), perdida_classificacao_pct: Math.round(x.share.classificacao * 100), acos_referencia_categoria: x.share.benchmark } : null })),
      };
      revisao = await especialista.revisar({ Anthropic: h.Anthropic, anthropicKey: h.anthropicKey, conta, candidatos, contaId: cfg.conta_id });
      // simulação (?simular=1): mostra o pacote que o especialista montaria, sem criar nada na Caixa
      if (opc.simular) return { conta_id: contaId, marketplace: 'ml', simulacao: true, candidatos: candidatos.map(c => ({ id: c.id, titulo: c.titulo, explicacao: String(c.explicacao).slice(0, 400) })), revisao };
      const porId = new Map(candidatos.map(c => [c.id, c])), usadas = new Set();
      for (const e of revisao.escolhidas) {
        const c = porId.get(e.id); if (!c) continue;
        if (await sugerir(c.chave, c.titulo, `${c.explicacao}${e.porque ? ` Leitura do especialista: ${e.porque}` : ''}`, { ...c.dados, especialista: { prioridade: e.prioridade, fonte: revisao.fonte } })) usadas.add(c.dados?.campanha);
      }
      // a revisão de 3 dias só conta o que entrou no pacote
      mom.aceleradas = mom.aceleradas.filter(n => usadas.has(n)); mom.recuperadas = mom.recuperadas.filter(n => usadas.has(n));
      const descartadas = candidatos.filter(c => !revisao.escolhidas.some(e => e.id === c.id));
      await logar('sistema', `Especialista Mercado Ads — pacote do dia com ${revisao.escolhidas.length} de ${candidatos.length} recomendação(ões)`,
        [revisao.estrategia, ...revisao.esperar.map(x => `Esperar: ${x}`), descartadas.length ? `Ficaram de fora hoje: ${descartadas.slice(0, 6).map(c => c.titulo.replace(/^Sugestão:\s*/, '')).join('; ')}${descartadas.length > 6 ? ` e mais ${descartadas.length - 6}` : ''}.` : ''].filter(Boolean).join('\n') || 'Pacote montado pela ordem das regras (especialista indisponível).',
        { especialista: true, fonte: revisao.fonte, erro: revisao.erro || null, estrategia: revisao.estrategia, esperar: revisao.esperar, escolhidas: revisao.escolhidas, descartadas: descartadas.map(c => ({ id: c.id, titulo: c.titulo })).slice(0, 30) }, 'executado');
    }

    if (momentoHoje) await registrarMomento();
    if (colaboracoes.length) {
      await logar('sistema', `Colaboração com Estoque e Margem — ${colaboracoes.length} decisão(ões)`,
        colaboracoes.slice(0, 12).map(x => `• ${x.texto}`).join('\n'), { colaboracoes: colaboracoes.slice(0, 30) }, 'executado');
    }
    const nProdutos = C.reduce((s, x) => s + x.familias.length, 0);
    await logar('sistema', `Análise ML concluída — ${aplicadas.length ? `${aplicadas.length} aplicada(s) pelo agente, ` : ''}${sugestoes.length} sugestão(ões)`,
      `${admanVencida ? 'A Adman está com a assinatura vencida, então o modo autônomo desta conta voltou a sugerir: as ações ficam para a equipe aplicar no painel. ' : ''}${admanA ? `Modo autônomo pela Adman: ${aplicadas.length} ação(ões) aplicada(s) sozinho nesta análise (limite ${admanA.maxDia}/dia)${naoAplicadas.length ? `; ${naoAplicadas.length} não deu para aplicar (motivo no Histórico)` : ''}. ` : ML_SO_SUGERIR ? 'No Mercado Livre o agente só sugere: as ações ficam para a equipe aplicar no painel. ' : escritaML === false ? 'O Mercado Livre ainda recusou a escrita em Product Ads por integração (permissão), então as ações ficaram como sugestão para aplicar no painel. ' : ''}Analisadas ${C.length} campanhas ativas e ${nProdutos} produtos dentro delas (campanhas: ${dias} dias; produtos: ${diasProd} dias; ${R$(C.reduce((s, x) => s + x.gasto, 0))} investidos na janela da campanha). ${tacosMes != null ? `TACOS do mês: ${r1(tacosMes)}% (teto ${crescimento.teto_tacos ?? '—'}%). ` : ''}${taxaCancel > 0.005 ? `ACOS sem cancelados (cancelamentos/devoluções da loja: ${r1(taxaCancel * 100)}%). ` : ''}${sugestoes.length >= MAX_SUGESTOES ? `Parou em ${MAX_SUGESTOES} sugestões para não lotar a fila — o resto vem na próxima análise. ` : ''}${detectadas ? `${detectadas} sugestão(ões) já aplicada(s) no painel detectada(s) pela leitura das campanhas. ` : ''}${medidas ? `${medidas} resultado(s) medido(s) (7 dias antes × 7 dias depois). ` : ''}${expiradas ? `${expiradas} sugestão(ões) com mais de 7 dias venceram e foram refeitas com números novos quando ainda valiam. ` : ''}${descansando ? `${descansando} sugestão(ões) que venceram 2 vezes sem ser aplicadas ficaram em descanso. ` : ''}${admanA ? '' : 'Modo copiloto: aplique no painel do ML.'}`,
      { campanhas: C.length, produtos: nProdutos, sugestoes: sugestoes.length, aplicadas: aplicadas.length, escrita_ml: escritaML === null ? 'nao_testada' : escritaML ? 'liberada' : 'bloqueada', tacos_mes: tacosMes, limite_pausa: limitePausa, taxa_cancelamento: taxaCancel, detectadas, medidas, expiradas, descansando }, 'executado');
    return { conta_id: contaId, marketplace: 'ml', campanhas: C.length, produtos: nProdutos, sugestoes: sugestoes.length, aplicadas: aplicadas.length, nao_aplicadas: naoAplicadas.length, autonomo: !!admanA, escrita_ml: escritaML, tacos_mes: tacosMes, detectadas, medidas, expiradas };
  } catch (e) {
    await logar('sistema', 'Erro na análise ML', e.message || String(e), {}, 'erro');
    return { conta_id: contaId, marketplace: 'ml', erro: e.message };
  }
}

module.exports = { processarContaML, aplicarAcaoML, aplicarPelaAdman, admanRecusada, agruparFamilias, listarAnunciosML, normalizarAnuncios };
