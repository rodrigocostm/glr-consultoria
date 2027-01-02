'use strict';
// ============================================================
// GLR Consultoria — Rodada dos agentes executores (de hora em hora)
// ------------------------------------------------------------
// Para cada cliente ativo em glr_cliente_politica: lê o que o sistema já sincronizou, pede as
// propostas de cada agente ligado (api/_executor-agentes.js), confere os limites
// (api/_executor-politica.js), grava na fila e executa o que ficou 'pendente'.
// Em simulação a proposta é gravada e nada é enviado. Um agente que falha não derruba os outros:
// o motivo fica em glr_executor_rodada e aparece no painel.
// ============================================================
const P = require('./_executor-politica');
const MI = require('./_margem-ideal-auto');
const A = require('./_executor-agentes');
const X = require('./_executor-aplicar');
const PT = require('./_agente-preco-titulo');
const IA = require('./_executor-ia');
const placar = require('./_executor-placar');
const { contasAtivas } = require('./_central-rentabilidade');
const EM = require('./_estoque-margem');
const PR = require('./_promocoes');
const MP = require('./_margem-politica');
const PN = require('./_produto-novo');

const DIA = 864e5, HORA = 36e5, enc = encodeURIComponent;
// de = primeira hora do dia (Brasília); cada = horas entre leituras (24 = uma vez por dia)
const AGENDA = { ads_shopee: { de: 0, cada: 1 }, ads_ml: { de: 7, cada: 24 }, preco: { de: 8, cada: 24 }, promocao: { de: 8, cada: 24 }, estoque: { de: 6, cada: 3 }, anuncio: { de: 9, cada: 24 }, prevenda: { de: 8, cada: 1 }, expansao: { de: 9, cada: 24 }, financeiro: { de: 9, cada: 24 }, catalogo: { de: 10, cada: 24 }, cancelamento: { de: 9, cada: 24 }, fotos: { de: 2, cada: 6 } };
const ESPERA = { preco: 3, promocao: 7, anuncio: 21, catalogo: 7, fotos: 30 }; // dias sem repetir o mesmo tipo de ação no mesmo anúncio
const PERGUNTAS = 6, TENTATIVAS = 3;
const brt = ms => new Date(ms - 3 * HORA), diaDe = ms => brt(ms).toISOString().slice(0, 10), limpo = e => String(e?.message || e).slice(0, 300);
const dado = r => r?.data ?? r;

// feito = { em, ok, n } da última vez hoje
function deveRodar(agente, agora, feito) {
  const g = AGENDA[agente], hora = brt(agora).getUTCHours();
  if (!g || hora < g.de || (agente === 'prevenda' && hora > 21)) return false;
  if (!feito) return true;
  if (feito.ok === false) return (feito.n || 1) < TENTATIVAS && agora - Date.parse(feito.em) >= 0.8 * HORA;
  return g.cada < 24 && agora - Date.parse(feito.em) >= (g.cada - 0.3) * HORA;
}
// mesmo anúncio, mesmo assunto, há poucos dias: não propõe de novo (vale também para o que foi só simulado)
function emEspera(a, passadas, agora) {
  const dias = a.tipo === 'desconto_entrada' ? PN.NOVO.esperaDias : ESPERA[a.agente]; if (!dias || !a.item_id) return false;
  const familia = t => /preco/.test(t) ? 'preco' : /desconto|campanha/.test(t) ? 'promo' : t;
  return passadas.some(x => x.agente === a.agente && String(x.item_id) === String(a.item_id) && familia(x.tipo) === familia(a.tipo) && x.status !== 'expirada'
    && (x.resultado?.confirmacao_pendente || agora - Date.parse(x.criado_em) < (x.status === 'erro' ? 1 : x.parecer === 'errado' ? 30 : dias) * DIA));
}

async function campanhasShopee(t, conta) {
  const lista = r => r?.data?.response?.campaign_list || r?.response?.campaign_list || [];
  const ids = lista(await t('shopee_ads_campaigns', { shopId: conta })).map(c => c.campaign_id), out = [];
  for (let i = 0; i < ids.length; i += 20) for (const c of lista(await t('shopee_ads_campaign_settings', { shopId: conta, campaign_id_list: ids.slice(i, i + 20).join(',') }))) {
    const ci = c.common_info || {};
    out.push({ id: String(c.campaign_id), nome: ci.ad_name, status: String(ci.campaign_status || '').toLowerCase(), orcamento: Number(ci.campaign_budget) || 0, roas: Number(c.auto_bidding_info?.roas_target) || 0, itens: ci.item_id_list || [] });
  }
  return out;
}

// Rodar agora: refaz a lista de promoções das lojas do cliente antes de avaliar, com o custo
// salvo em Produtos agora (leitura ao vivo) e a margem mínima das Regras. A rodada diária faz
// a lista às 06:00; sem isto, o clique avaliava a lista da manhã. Mural de sinais: só em memória.
async function refazerPromocoes(c) {
  const custos = await EM.lerCustosAoVivo(c.h.sbSelect).catch(() => null), falhas = [];
  for (const ct of lojas(c, 'ml', 'shopee').filter(x => fresco(c, x, 'sinais', 12))) {
    if (c.acabou()) break;
    const k = `${ct.mkt}:${ct.id}`, linha = c.estado.get(`${k}:sinais`);
    const sinais = custos ? EM.completarCustos(linha.cursor, custos, ct.mkt, ct.id) : linha.cursor;
    if (sinais !== linha.cursor) c.estado.set(`${k}:sinais`, { ...linha, cursor: sinais });
    try {
      const folga = Math.max(0, c.prazoMs() - 60000);
      const anuncios = ct.mkt === 'shopee' ? await PN.anunciosDaLoja(c.h, ct.mkt, ct.id).catch(() => null) : null;
      const tacos = await PR.tacosDaLoja((t, q) => c.h.sbSelect(t, q), ct.mkt, ct.id, c.h.agora()).catch(() => null);
      const cur = await PR.calcularPromocoes({ mcpCall: (_chave, acao, q) => c.h.t(acao, q), apiKey: null, prazo: Date.now() + Math.min(40000, folga) }, ct.mkt, ct.id, sinais,
        { margemMin: MP.pisoDaPolitica(ct.mkt, ct.id, c.cli.id, c.p.margem_minima_pct), descontoMax: P.num(c.p.desconto_max_pct), folgaAds: tacos, margemIdeal: P.num(c.p.margem_ideal_pct), novos: anuncios ? { anuncios, descontoMax: c.p.desconto_max_pct } : null });
      const iso = new Date(c.h.agora()).toISOString();
      await c.h.sbUpsert('glr_sync_estado', [{ marketplace: ct.mkt, conta_id: ct.id, recurso: 'promocoes', ultima_tentativa: iso, ultimo_sucesso: iso, ultimo_erro: null, registros: cur.resumo.sugeridas, cursor: cur }], 'marketplace,conta_id,recurso');
      c.estado.set(`${k}:promocoes`, { marketplace: ct.mkt, conta_id: ct.id, recurso: 'promocoes', ultimo_sucesso: iso, cursor: cur });
    } catch (e) { falhas.push(limpo(e)); }
  }
  if (falhas.length) c.avisos.promocao = `Não consegui refazer a lista de promoções agora: ${[...new Set(falhas)].join(' ')}`;
}

// ── Leitura e proposta de cada agente. c = { cli, p, contas, estado, passadas, agora, dia, h } ──
// GMV Max da loja: desempenho por produto nos últimos dias (a Shopee pede DD-MM-AAAA)
async function gmvMaxLoja(c, ct) {
  const d = ms => { const x = brt(ms).toISOString().slice(0, 10).split('-'); return `${x[2]}-${x[1]}-${x[0]}`; };
  const per = { start_date: d(c.agora - A.GMS.dias * DIA), end_date: d(c.agora - DIA) };
  // a Tiops recebe os campos soltos (como no sync-dados); params vai junto para o caso de ler de lá
  const r0 = dado(await c.h.t('shopee_ads_gms_performance', { shopId: ct.id, ...per, params: per }));
  const camp = r0?.response?.campaign_id;
  if (!camp) { if (r0?.error || r0?.message) c.avisos.ads_shopee = `GMV Max: ${limpo(r0.message || r0.error)}`; return []; }
  const itens = [];
  for (let off = 0; off < 500; off += 100) {
    const q = { ...per, campaign_id: camp, limit: 100, offset: off };
    const r = dado(await c.h.t('shopee_ads_gms_items', { shopId: ct.id, ...q, params: q }))?.response;
    for (const x of r?.result_list || []) itens.push({ item_id: String(x.item_id), gasto: Number(x.report?.expense) || 0, cliques: Number(x.report?.clicks) || 0, pedidos: Number(x.report?.broad_order) || 0 });
    if (!r?.has_next_page) break;
  }
  const nomes = Object.fromEntries(Object.entries(est(c, ct, 'precos').itens || {}).map(([id, x]) => [id, x.t]));
  const tacos = await PR.tacosDaLoja((t, q) => c.h.sbSelect(t, q), 'shopee', ct.id, c.h.agora()).catch(() => null);
  return A.gmvMax({ conta: ct.id, dia: c.dia, campanha: camp, itens, nomes, tacos });
}
// anúncios da loja que não aparecem nos sinais (sem venda em 30 dias), com as visitas da Shopee: 1 chamada a cada 50
async function semVendaShopee(c, ct) {
  const ja = est(c, ct, 'sinais').itens || {}, todos = est(c, ct, 'precos').itens || {};
  const ids = Object.keys(todos).filter(id => !ja[id] && todos[id]?.t).slice(0, 100);
  if (!ids.length) return [];
  const vis = {};
  for (let i = 0; i < ids.length; i += 50) {
    if (c.acabou()) break;
    const r = await c.h.t('shopee_get_extra_info', { shopId: ct.id, item_id_list: ids.slice(i, i + 50).join(',') }).catch(() => null);
    for (const x of ((r?.data || r)?.response?.item_list || [])) vis[String(x.item_id)] = { visitas: parseInt(x.views) || 0, vendas: parseInt(x.sale) || 0 };
  }
  // sem leitura de visitas não dá para escolher: fica de fora
  return ids.filter(id => vis[id]).map(id => ({ id, n: todos[id].t, ...vis[id] }));
}
const est = (c, ct, r) => c.estado.get(`${ct.mkt}:${ct.id}:${r}`)?.cursor || {};
const fresco = (c, ct, r, horas) => c.agora - Date.parse(c.estado.get(`${ct.mkt}:${ct.id}:${r}`)?.ultimo_sucesso || 0) < horas * HORA;
const lojas = (c, ...m) => c.contas.filter(x => m.includes(x.mkt));
const logsDe = (c, conta, origens) => c.h.sbSelect('glr_agente_log', `conta_id=eq.${enc(conta)}&origem=in.(${origens})&tipo=eq.decisao&resultado=in.(executado,simulado)&criado_em=gte.${enc(new Date(c.agora - 3 * DIA).toISOString())}&select=id,origem,titulo,explicacao,resultado,dados,criado_em&order=criado_em.desc&limit=200`);

const LER = {
  async ads_shopee(c) {
    const out = [];
    for (const ct of lojas(c, 'shopee')) out.push(...A.espelho({ agente: 'ads_shopee', mkt: 'shopee', conta: ct.id, logs: (await logsDe(c, ct.id, 'cron,executor')).filter(l => l.origem === 'cron' || ['ads', 'pausas'].includes(l.dados?.frente)) }));
    // GMV Max: 1x por dia, na rodada das 7h (2 chamadas por loja)
    if (brt(c.agora).getUTCHours() === 7) for (const ct of lojas(c, 'shopee')) { if (c.acabou()) break; out.push(...await gmvMaxLoja(c, ct).catch(e => { c.avisos.ads_shopee = `GMV Max: ${limpo(e)}`; return []; })); }
    return out;
  },
  async ads_ml(c) {
    const cts = lojas(c, 'ml'); if (!cts.length) return [];
    const cfgs = await c.h.sbSelect('glr_ads_autonomo', `conta_id=in.(${enc(cts.map(x => `"${x.id}"`).join(','))})&select=*`), out = [], falhas = [];
    const ad = await c.h.adman(), M = require('./_agente-ml-adman'), teto = P.num(c.p.verba_ads_mes_max), v = P.num(c.p.variacao_ads_max_pct);
    for (const ct of cts) {
      const cfg = cfgs.find(x => String(x.conta_id) === ct.id);
      if (cfg?.ligado) { out.push(...A.espelho({ agente: 'ads_ml', mkt: 'ml', conta: ct.id, logs: await logsDe(c, ct.id, 'adman') })); continue; } // já tem agente: só espelha
      if (!ad) { falhas.push('A Adman não está conectada.'); continue; }
      try {
        const lim = { orcamento_var_max_pct: v, roas_subir_max_pct: v, ...(teto ? { orcamento_teto_conta: teto / 30 } : {}) }, L = M.limitesDe({ limites: lim });
        const dados = await M.coletar(ad, cfg?.adman_cust_id || ct.id, c.dia, L);
        const hist = c.passadas.filter(x => x.agente === 'ads_ml' && x.conta_id === ct.id && ['executada', 'dry_run'].includes(x.status)).map(x => ({ entidade: x.antes?.entidade, criado_em: x.criado_em, resultado: 'executado', pausa: /^pausar/.test(x.tipo) }));
        out.push(...M.decidir({ ...dados, metaAcos: P.num(c.p.tacos_max_pct) || cfg?.meta_acos }, { limites: lim }, hist).acoes.map(a => A.deAdman(ct.id, c.dia, a)));
      } catch (e) { falhas.push(M.semPlano(e) ? 'A assinatura da Adman está vencida.' : limpo(e)); }
    }
    if (falhas.length) c.avisos.ads_ml = [...new Set(falhas)].join(' ');
    return out;
  },
  async preco(c) {
    const out = [];
    for (const ct of lojas(c, 'ml', 'shopee').filter(x => fresco(c, x, 'sinais', 12))) {
      // margem ideal depois do ADS: o TACOS da loja nos últimos 30 dias (sem gasto ou sem leitura, só a regra de antes)
      const tacos = P.num(c.p.margem_ideal_pct) != null ? await PR.tacosDaLoja((t, q) => c.h.sbSelect(t, q), ct.mkt, ct.id, c.h.agora()).catch(() => null) : null;
      // preço que o agente de Catálogo baixou para ganhar a Buy Box não volta a subir por aqui nos 14 dias seguintes
      const buybox = new Set(c.passadas.filter(a => a.agente === 'catalogo' && a.tipo === 'baixar_preco_buybox' && a.conta_id === ct.id && !['expirada', 'erro', 'desfeita'].includes(a.status) && c.agora - Date.parse(a.criado_em) < 14 * DIA).map(a => String(a.item_id)));
      out.push(...A.preco({ mkt: ct.mkt, conta: ct.id, dia: c.dia, itens: est(c, ct, 'sinais').itens, promos: est(c, ct, 'promocoes').itens, p: c.p, tacos }).filter(a => !buybox.has(String(a.item_id))));
    }
    return out;
  },
  async promocao(c) {
    const out = [];
    for (const ct of lojas(c, 'ml', 'shopee').filter(x => fresco(c, x, 'promocoes', 36))) {
      const itens = est(c, ct, 'sinais').itens, minhas = c.passadas.filter(a => a.agente === 'promocao' && a.conta_id === ct.id && a.tipo === 'desconto_entrada');
      const novosHoje = minhas.filter(a => diaDe(Date.parse(a.criado_em)) === c.dia && a.status !== 'expirada').length;
      const espera = id => emEspera({ agente: 'promocao', tipo: 'desconto_entrada', item_id: id }, c.passadas, c.agora);
      const acoes = A.promocao({ mkt: ct.mkt, conta: ct.id, dia: c.dia, itens, promos: est(c, ct, 'promocoes').itens, p: c.p, novosHoje, emEspera: espera });
      out.push(...acoes, ...A.novosSemVenda({ mkt: ct.mkt, conta: ct.id, itens, entradas: minhas.filter(a => a.status === 'executada'), agora: c.agora }));
      const novos = acoes.filter(a => a.tipo === 'desconto_entrada');
      if (novos.length && !(Number(c.gastoAds) > 0)) out.push(...A.adsValidacao({ cliente: c.cli.id, mkt: ct.mkt, conta: ct.id, dia: c.dia, novos }));
    }
    return out;
  },
  async estoque(c) {
    const out = [];
    for (const ct of lojas(c, 'ml', 'shopee').filter(x => fresco(c, x, 'sinais', 12))) {
      const itens = est(c, ct, 'sinais').itens || {}, minhas = c.passadas.filter(a => a.agente === 'estoque' && a.conta_id === ct.id && ['executada', 'dry_run'].includes(a.status));
      const voltas = new Set(minhas.map(a => a.chave.match(/^est-volta:(\d+)$/)?.[1]).filter(Boolean)), abertas = minhas.filter(a => ['pausar_ads', 'baixar_orcamento', 'subir_roas'].includes(a.tipo) && !voltas.has(String(a.id)));
      const alvo = Object.entries(itens).filter(([, s]) => s.ne === 'zerado' || (ct.mkt === 'shopee' && s.ne === 'critico')).map(([id]) => id);
      if (!alvo.length && !abertas.length) continue;
      let campanhas = [], grupos = [];
      if (alvo.length && ct.mkt === 'shopee') campanhas = await campanhasShopee(c.h.t, ct.id);
      if (alvo.length && ct.mkt === 'ml') {
        const ad = await c.h.adman();
        // o grupo pode juntar variações: só entra se todos os anúncios ativos dele estiverem zerados
        const ativos = g => (g.listings || []).filter(l => String(l.status).toLowerCase() === 'active').map(l => String(l.listingId));
        try { if (ad) grupos = ((await ad.chamar('get_adgroups', { marketplace: 'meli', custId: ct.id, listingIds: alvo.slice(0, 40).join(','), page: 1 })).adgroups || [])
          .filter(g => ativos(g).length && ativos(g).every(i => alvo.includes(i))).map(g => ({ id: g.adgroupId, item_id: ativos(g)[0], status: String(g.status || 'active').toLowerCase() })); }
        catch (e) { c.avisos.estoque = require('./_agente-ml-adman').semPlano(e) ? 'No Mercado Livre o corte de ADS depende da Adman, que está com a assinatura vencida.' : limpo(e); }
      }
      out.push(...A.estoque({ mkt: ct.mkt, conta: ct.id, dia: c.dia, itens, campanhas, grupos, abertas, p: c.p }));
    }
    return out;
  },
  async anuncio(c) {
    const out = [], extra = { cliente_id: c.cli.id }, livre = (tipo, id) => !emEspera({ agente: 'anuncio', tipo, item_id: id }, c.passadas, c.agora);
    for (const ct of lojas(c, 'shopee')) for (const x of PT.candidatosTitulo(est(c, ct, 'sinais').itens, est(c, ct, 'funil'), { semVenda: await semVendaShopee(c, ct) })) {
      if (out.length >= PT.CFG.titulo.por_cliente_dia || c.acabou()) break;
      if (!livre('titulo', x.id)) continue;
      const n = await PT.tituloNovo(c.h, 'shopee', ct.id, x.id, extra); if (!n) continue;
      out.push({ agente: 'anuncio', tipo: 'titulo', marketplace: 'shopee', conta_id: ct.id, item_id: x.id, rotulo: String(x.s.n).slice(0, 90), chave: `titulo:${ct.id}:${x.id}:${c.dia}`,
        motivo: `${x.motivo} O título não tem as buscas ${n.buscas.slice(0, 3).map(b => `"${b.original}"`).join(', ')}.`, antes: { texto: n.atual.titulo, custo: x.s.c, rz: x.s.rz }, depois: { texto: n.novo }, payload: { k: 'titulo', para: n.novo }, rollback: { k: 'titulo', para: n.atual.titulo } });
    }
    for (const ct of lojas(c, 'ml')) {
      const cand = Object.entries(est(c, ct, 'qualidade').itens || {}).filter(([, q]) => ['ruim', 'melhorar'].includes(q.nivel)).sort((a, b) => (b[1].nivel === 'ruim') - (a[1].nivel === 'ruim') || (b[1].u30 || 0) - (a[1].u30 || 0)).filter(([id]) => livre('ficha', id) && livre('descricao', id)).slice(0, 2);
      for (const [id, q] of cand) { if (c.acabou()) break; out.push(...await melhorarML(c, ct.id, id, q)); }
    }
    return out;
  },
  async prevenda(c) {
    const out = [], cts = lojas(c, 'ml'); if (!cts.length) return out;
    const AI = require('./_atendimento-ia'), ja = await AI.contasLiberadas(c.h.lerStorage); let n = 0;
    for (const ct of cts) {
      if (ja.has(ct.id)) continue; // o atendimento do portal já cuida desta loja
      const r = await c.h.t('ml_list_questions', { meliUserId: ct.id, status: 'UNANSWERED', limit: 30, sort_fields: 'date_created', sort_types: 'ASC' }), vistas = new Set(c.passadas.filter(x => x.agente === 'prevenda').map(x => x.chave));
      for (const q of r?.questions || r?.data?.questions || []) {
        if (vistas.has(`pv:${q.id}`) || n >= PERGUNTAS || c.acabou()) continue;
        n++;
        let an = null, g = null;
        if (!A.SENSIVEL.test(q.text || '')) {
          an = await require('./_reputacao').dadosDoAnuncio((_, acao, q2) => c.h.t(acao, q2), null, ct.id, q.item_id);
          if (!an || !c.h.anthropicKey) continue;
          g = await (c.h.gerarResposta || AI.gerar)(c.h.anthropicKey, { canal: 'Pergunta no anúncio do Mercado Livre', limite: 800, dados: an.texto, conversa: `Comprador: ${String(q.text).slice(0, 800)}`, conta: ct.id });
          if (g.acao === 'responder' && A.SENSIVEL.test(g.texto)) g = { acao: 'humano', texto: g.texto, motivo: 'a resposta tocou em assunto que só uma pessoa trata' };
        }
        const a = A.prevenda({ conta: ct.id, q, produto: an?.titulo, g }); if (a) out.push(a);
      }
    }
    return out;
  },
  async catalogo(c) {
    const out = [];
    // conversao: lista do agente de Conversão (Buy Box e elegíveis), refeita 1x por dia de madrugada
    for (const ct of lojas(c, 'ml').filter(x => fresco(c, x, 'conversao', 36) && fresco(c, x, 'sinais', 12))) {
      const tacos = await PR.tacosDaLoja((t, q) => c.h.sbSelect(t, q), ct.mkt, ct.id, c.h.agora()).catch(() => null);
      out.push(...A.catalogo({ conta: ct.id, dia: c.dia, conv: est(c, ct, 'conversao'), itens: est(c, ct, 'sinais').itens, p: c.p, tacos }));
    }
    return out;
  },
  async cancelamento(c) {
    // cancelados dos últimos 7 dias na base; o motivo vem da Shopee em lotes de 50
    const out = [], de = enc(new Date(c.agora - 7 * DIA).toISOString());
    for (const ct of lojas(c, 'shopee')) {
      if (c.acabou()) break;
      const pedidos = await c.h.paginar('glr_pedidos', `marketplace=eq.shopee&conta_id=eq.${enc(ct.id)}&situacao=eq.cancelado&criado_em=gte.${de}&select=pedido_id,valor_bruto,itens&order=pedido_id`);
      const detalhes = [];
      for (let i = 0; i < Math.min(pedidos.length, 300); i += 50) {
        const r = await c.h.t('shopee_get_order_detail', { shopId: ct.id, order_sn: pedidos.slice(i, i + 50).map(p => p.pedido_id).join(','), response_optional_fields: 'cancel_by,cancel_reason,pay_time' });
        detalhes.push(...(dado(r)?.response?.order_list || dado(r)?.order_list || []));
      }
      out.push(...A.cancelamento({ conta: ct.id, dia: c.dia, detalhes, pedidos }));
    }
    return out;
  },
  async fotos(c) {
    // capa ruim na Shopee: capa nova feita das fotos reais, aprovada pelo conferente (api/_agente-fotos-capa.js)
    const F = require('./_agente-fotos-capa'), out = [];
    for (const ct of lojas(c, 'shopee')) { if (c.acabou()) break; out.push(...await F.propor(c, ct)); }
    return out;
  },
  async expansao(c) {
    const e = (await c.h.sbSelect('glr_sync_estado', `marketplace=eq.sistema&conta_id=eq.${enc(`cliente:${c.cli.id}`)}&recurso=eq.expansao&select=cursor`))[0]?.cursor; if (!e) return [];
    const usadas = new Set(c.passadas.map(x => x.chave)), sinais = Object.fromEntries(c.contas.map(ct => [ct.id, est(c, ct, 'sinais').itens || {}]));
    return A.expansao({ oportunidades: (e.oportunidades || []).filter(o => !usadas.has(`exp:${o.alvo}:${o.fonte?.conta}:${o.fonte?.item_id}`)), sinais, contas: c.contas });
  },
  async financeiro(c) {
    const out = [], de = enc(new Date(c.agora - 30 * DIA).toISOString());
    for (const ct of lojas(c, 'ml', 'shopee')) out.push(...A.financeiro({ mkt: ct.mkt, conta: ct.id, dia: c.dia, pedidos: await c.h.paginar('glr_pedidos', `marketplace=eq.${ct.mkt}&conta_id=eq.${enc(ct.id)}&situacao=eq.valido&liquido=not.is.null&criado_em=gte.${de}&select=pedido_id,criado_em,valor_bruto,liquido,taxas&order=pedido_id`) }));
    return out;
  },
};

async function melhorarML(c, conta, id, q) {
  const { t } = c.h, out = [], it = dado(await t('raw_read', { method: 'GET', path: `/items/${id}?attributes=id,title,status,category_id,attributes`, meliUserId: conta }));
  if (it?.id !== id || it.status !== 'active') return out;
  const desc = String(dado(await t('get_description', { meliUserId: conta, item_id: id }).catch(() => null))?.plain_text || ''), texto = `${it.title}\n${desc}`;
  const base = { agente: 'anuncio', marketplace: 'ml', conta_id: conta, item_id: id, rotulo: String(it.title).slice(0, 90) }, porque = (q.pend || []).length ? `O Mercado Livre pede: ${q.pend.slice(0, 2).join('; ')}.` : 'A qualidade do anúncio está baixa no Mercado Livre.';
  const r = dado(await t('category_attributes', { categoryId: it.category_id, meliUserId: conta })), ficha = A.fichaDoTexto(Array.isArray(r) ? r : r?.items || [], it.attributes, texto);
  if (ficha.length) out.push({ ...base, tipo: 'ficha', chave: `ficha:${conta}:${id}:${c.dia}`, motivo: `${porque} Preencho só o que já está escrito no anúncio: ${ficha.map(f => `${f.nome}: ${f.value_name}`).join('; ')}.`,
    antes: { texto: 'em branco' }, depois: { texto: ficha.map(f => `${f.nome}: ${f.value_name}`).join('; ') }, payload: { k: 'ficha', attributes: ficha.map(f => ({ id: f.id, value_id: f.value_id })) }, rollback: { k: 'ficha', attributes: ficha.map(f => ({ id: f.id, value_id: null, value_name: null })) } });
  if (desc.length >= 200 && (desc.length < 900 || (q.pend || []).some(p => /descri/i.test(p))) && c.h.anthropicKey) {
    const attrs = (it.attributes || []).filter(a => a.value_name).map(a => `${a.name}: ${a.value_name}`).join('\n'), fonte = `${texto}\n${attrs}`;
    const nova = A.validarDescricao(await (c.h.gerarDescricao || gerarDescricao)(c.h.anthropicKey, { fonte, conta, cliente_id: c.cli.id }).catch(() => null), fonte, desc);
    if (nova) out.push({ ...base, tipo: 'descricao', chave: `descricao:${conta}:${id}:${c.dia}`, motivo: `${porque} Reorganizo a descrição com o que já está no anúncio e na ficha, sem acrescentar medida, material ou promessa.`, antes: { texto: desc }, depois: { texto: nova }, payload: { k: 'descricao', texto: nova }, rollback: { k: 'descricao', texto: desc } });
  }
  return out;
}
async function gerarDescricao(chave, { fonte, conta, cliente_id }) {
  const sdk = require('@anthropic-ai/sdk'), Anthropic = sdk.default || sdk;
  const r = await require('./_ia-uso').medir(new Anthropic({ apiKey: chave }), 'agente-descricao', { conta_id: conta, cliente_id }).messages.create({ model: 'claude-haiku-5-5', max_tokens: 2500,
    system: 'Você reescreve a descrição de um anúncio brasileiro do Mercado Livre em texto simples, sem HTML, sem emoji e sem caixa alta. Use somente os fatos recebidos: não invente medida, cor, material, quantidade, garantia, prazo, compatibilidade nem promessa. Não tire nenhum fato. Organize assim: uma frase dizendo o que é e para quem serve, depois os benefícios que os fatos sustentam, depois as medidas e características em linhas curtas, depois o que vem na embalagem se isso estiver nos fatos. Sem telefone, link, preço ou pedido de contato. Responda só com a descrição.',
    messages: [{ role: 'user', content: `FATOS DO ANÚNCIO:\n${fonte.slice(0, 8000)}` }] });
  return r.stop_reason === 'max_tokens' ? null : (r.content || []).map(b => b.text || '').join('').trim();
}

// título, subida de preço ou preço da Buy Box executados há mais de 7 dias: compara o lucro do anúncio e volta o anterior se piorou
async function medirTitulos(c) {
  const n = PT.CFG.titulo.medir_dias, alvo = c.passadas.filter(a => ['titulo', 'subir_preco', 'baixar_preco_buybox'].includes(a.tipo) && a.status === 'executada' && !a.resultado?.medicao && c.agora - Date.parse(a.executado_em) >= (n + 1) * DIA).slice(0, 5);
  for (const a of alvo) {
    const d0 = diaDe(Date.parse(a.executado_em)), m = (d, k) => new Date(Date.parse(`${d}T12:00:00Z`) + k * DIA).toISOString().slice(0, 10);
    const peds = await c.h.paginar('glr_pedidos', `marketplace=eq.${a.marketplace}&conta_id=eq.${enc(a.conta_id)}&situacao=eq.valido&criado_em=gte.${m(d0, -n - 1)}&criado_em=lt.${m(d0, n + 2)}&select=criado_em,liquido,itens&order=criado_em,pedido_id`);
    const s = { c: a.antes?.custo, rz: a.antes?.rz }, al = Number(c.aliquotas?.[a.conta_id]) || 0;
    const antes = PT.lucroDiaItem(peds, a.item_id, s, m(d0, -n), m(d0, -1), al), depois = PT.lucroDiaItem(peds, a.item_id, s, m(d0, 1), m(d0, n), al), lucro = Math.round((depois.lucroDia - antes.lucroDia) * n * 100) / 100;
    await c.h.mudar('glr_acao_fila', `id=eq.${a.id}`, { resultado: { ...a.resultado, medicao: { antes, depois, lucro } } });
    if (lucro < 0 && !c.p.dry_run && !c.killGlobal) await X.desfazer(c.h, {...a,cliente_id:String(c.cli.id)}, 'agente (o lucro do anúncio caiu)');
  }
}

const COLUNAS = ['cliente_id', 'cliente_nome', 'marketplace', 'conta_id', 'agente', 'tipo', 'status', 'chave', 'item_id', 'rotulo', 'motivo', 'trava', 'impacto', 'antes', 'depois', 'payload', 'rollback', 'log_id', 'criado_em', 'executado_em'];
// todas as linhas do lote precisam das mesmas colunas para o PostgREST
const linhaDe = (c, a, status, trava) => { const x = { ...a, cliente_id: String(c.cli.id), cliente_nome: c.cli.nome, status, trava: trava || null, criado_em: a.criado_em || new Date(c.agora).toISOString(), executado_em: a.espelho === 'executada' ? a.criado_em : null, antes: a.antes || {}, depois: a.depois || {} }; return Object.fromEntries(COLUNAS.map(k => [k, x[k] ?? null])); };

// Uma passada em um cliente. simular = devolve o que faria, sem gravar nada.
async function rodarCliente(h, { cli, p, contas, clientes, vinc, carteira, killGlobal, aliquotas, memo }, { simular = false, forcar = false, prazo = Infinity, so = null, andamento = () => {} } = {}) {
  const agora = h.agora(), dia = diaDe(agora), cid = String(cli.id);
  const [linhasEst, passadas, hojeLinha] = await Promise.all([
    contas.length ? h.sbSelect('glr_sync_estado', `conta_id=in.(${enc(contas.map(x => `"${x.id}"`).join(','))})&recurso=in.(sinais,promocoes,qualidade,funil,conversao,precos)&select=marketplace,conta_id,recurso,ultimo_sucesso,cursor`) : [],
    h.paginar('glr_acao_fila', `cliente_id=eq.${enc(cid)}&criado_em=gte.${enc(new Date(agora - 45 * DIA).toISOString())}&select=id,agente,tipo,status,chave,conta_id,marketplace,item_id,antes,depois,payload,rollback,resultado,parecer,log_id,criado_em,executado_em&order=id`),
    h.sbSelect('glr_executor_rodada', `cliente_id=eq.${enc(cid)}&dia=eq.${dia}&select=*`),
  ]);
  const feitos = { ...(hojeLinha[0]?.agentes || {}) }, mercado = carteira?.clientes?.find(x => String(x.id) === cid);
  const c = { h, cli, p, contas, passadas, agora, dia, aliquotas, killGlobal, so, avisos: {}, acabou: () => h.agora() > prazo - 25000, prazoMs: () => prazo - h.agora(), gastoAds: mercado?.ads ?? null, estado: new Map(linhasEst.map(r => [`${r.marketplace}:${r.conta_id}:${r.recurso}`, r])) };
  const ctx = { killGlobal, gastoMes: mercado?.ads ?? null, tacos: mercado?.adsPct ?? null };
  const saida = [], conta = x => !x.log_id && ['dry_run', 'executada', 'pendente', 'executando', 'erro'].includes(x.status);
  let usadas = passadas.filter(x => conta(x) && diaDe(Date.parse(x.criado_em)) === dia).length;
  const parado = killGlobal || p.kill_switch;
  andamento(parado?'parado':'analisando');
  if (forcar && !parado && (p.agentes || []).includes('promocao')) await refazerPromocoes(c);
  const escolhas=[],diagnosticos=[],porFrente=new Map(),consultas=new Set();
  const erroIA=(id,reg,e)=>{reg.ok=false;reg.n=(feitos[id]?.ok===false?feitos[id].n||1:0)+1;reg.nota=limpo(e);reg.ia={estado:'indisponivel',diagnostico:'Não foi possível concluir a análise deste especialista. Nenhuma nova ação automática foi autorizada.'};console.warn('[executor] '+cli.nome+' '+id+':',e.message);};
  const pendentesPrioridade=[],diretas=[];
  const gravar=async (id,linhas)=>{
    if(!linhas.length)return [];
    const novas=simular?linhas:await h.inserirNovas('glr_acao_fila',linhas,'chave');
    saida.push(...novas);
    if(porFrente.has(id))porFrente.get(id).propostas+=novas.length;
    return novas;
  };
  // Trocas de foto prontas de uma rodada que acabou o tempo: sobem primeiro, antes de qualquer análise
  const sobras=!parado&&!simular&&p.dry_run===false?passadas.filter(x=>x.agente==='fotos'&&x.status==='pendente'&&x.payload?.k==='fotos_lista'&&agora-Date.parse(x.criado_em)<3*HORA).map(x=>({...x,cliente_id:cid})):[]; // passadas não trazem cliente_id, e o executor lê a política por ele
  for(const a of sobras){
    if(c.prazoMs()<-10000)break;
    andamento('executando',a.agente,'executando');
    const r=await X.executar(h,a).catch(e=>({ok:false,erro:String(e.message||e)}));
    andamento('executando',a.agente,r.ok?'concluida':r.pendente?'aguardando':'bloqueada');
  }
  // Fase 1: cada especialista coleta evidências, calcula opções com as
  // ferramentas atuais e usa Claude para decidir quais realmente valem a pena.
  // Nenhuma escrita de marketplace acontece nesta fase.
  if(!parado)for(const id of p.agentes||[]){
    if(c.acabou())break;
    if(so&&id!==so)continue; // Rodar só um agente (botão do painel)
    if(!forcar&&!deveRodar(id,agora,feitos[id]))continue;
    const reg={em:new Date(h.agora()).toISOString(),ok:true,propostas:0};
    porFrente.set(id,reg);
    andamento('analisando',id,'analisando');
    try{
      const props=(await LER[id](c)).filter(a=>!emEspera(a,passadas,agora));
      const obrigatorias=[],avaliaveis=[];
      for(const a of props){
        if(a.espelho){obrigatorias.push(linhaDe(c,a,a.espelho));avaliaveis.push(a);continue}
        const r=P.classificar(p,a,ctx);if(!r)continue;
        // troca conferida por código (fotos): no automático vai direto para a execução, sem passar pela escolha do modelo
        if(a.direto){
          if(r.status==='pendente'&&!simular){const [nova]=await gravar(id,[linhaDe(c,a,'pendente',null)]);if(nova)diretas.push(nova);}
          else obrigatorias.push(linhaDe(c,a,r.status,r.trava));
          continue;
        }
        // Exceções humanas nunca somem por uma decisão do modelo.
        if(r.status==='escalada'||r.trava){obrigatorias.push(linhaDe(c,a,r.status,r.trava));avaliaveis.push({...a,bloqueio:r.trava||a.bloqueio,escalar:true});continue}
        avaliaveis.push(a);
      }
      await gravar(id,obrigatorias);
      // Sobrepõe a leitura do próximo setor às chamadas ao Claude, até
      // duas análises simultâneas por cliente (seis por rodada de três lojas).
      if(consultas.size>=2)await Promise.race(consultas);
      const consulta=IA.especialista(h,c,id,avaliaveis,mercado,feitos[id]?.ia).then(ia=>{
        const {selecionadas,...resumo}=ia;reg.ia=resumo;
        diagnosticos.push({frente:id,diagnostico:ia.diagnostico});
        escolhas.push(...selecionadas.filter(x=>!x.a.espelho&&!x.a.escalar&&!x.a.bloqueio));
      }).catch(e=>erroIA(id,reg,e)).finally(()=>{consultas.delete(consulta);andamento('analisando',id,reg.ok?'concluida':'falha')});
      consultas.add(consulta);
    }catch(e){erroIA(id,reg,e);andamento('analisando',id,'falha')}
  }
  await Promise.all([...consultas]);
  for(const a of diretas){
    if(c.prazoMs()<-10000)break; // troca já conferida: usa a folga até o limite da função para subir
    andamento('executando',a.agente,'executando');
    const r=await X.executar(h,a).catch(e=>({ok:false,erro:String(e.message||e)})),reg=porFrente.get(a.agente);
    andamento('executando',a.agente,r.ok?'concluida':r.pendente?'aguardando':'bloqueada');
    if(reg)reg.execucoes={registradas:(reg.execucoes?.registradas||0)+(r.ok?1:0),confirmadas:(reg.execucoes?.confirmadas||0)+(r.confirmado?1:0),pendentes:(reg.execucoes?.pendentes||0)+(r.pendente?1:0),bloqueadas:(reg.execucoes?.bloqueadas||0)+(!r.ok&&!r.pendente?1:0)};
  }
  for(const [id,reg] of porFrente)if(c.avisos[id])reg.nota=[reg.nota,c.avisos[id]].filter(Boolean).join(' ');
  // Fase 2: Tim escolhe e ordena ações dos especialistas em conjunto.
  // A política determinística prevalece e conflitos conhecidos são suprimidos.
  if(!parado&&porFrente.size){
    andamento('coordenando');
    try{
      if(!diagnosticos.length)throw Error('Nenhum especialista concluiu a análise.');
      if(c.acabou()&&escolhas.length)throw Error('Tempo insuficiente para Tim coordenar novas ações.');
      const t=await IA.coordenar(h,c,escolhas,diagnosticos,mercado);
      feitos._tim={em:new Date(h.agora()).toISOString(),ok:true,modelo:t.modelo,diagnostico:t.diagnostico,selecionadas:t.escolhas.length,conflitos:t.bloqueadas.length};
      // Limite diário e classificação são aplicados novamente após a escolha.
      for(const x of t.escolhas){
        if(c.acabou())break;
        const a=x.a,r=P.classificar(p,a,ctx);if(!r)continue;
        const reg=porFrente.get(a.agente);
        if(r.status!=='escalada'){
          if(usadas>=p.acoes_dia_max){reg.nota=`Parou no limite de ${p.acoes_dia_max} ações por dia.`;continue}
          if(!passadas.some(v=>v.chave===a.chave))usadas++;
        }
        const anotada={...a,motivo:`${a.motivo||''} · Claude (${a.agente}): ${x.motivo} · Tim: ${x.tim}`.slice(0,1500)};
        if(r.status==='pendente'&&!simular){
          const [nova]=await gravar(a.agente,[linhaDe(c,anotada,r.status,r.trava)]);
          if(nova)pendentesPrioridade.push(nova);
        }else await gravar(a.agente,[linhaDe(c,anotada,r.status,r.trava)]);
      }
      // Fase 3: executor único; reread de política e trava do marketplace antes
      // de cada ação. Sem promessa de resultado até o canal confirmar.
      if(!simular)for(const a of pendentesPrioridade){
        if(c.acabou())break;
        andamento('executando',a.agente,'executando');
        const r=await X.executar(h,a),reg=porFrente.get(a.agente);
        andamento('executando',a.agente,r.ok?'concluida':r.pendente?'aguardando':'bloqueada');
        if(reg)reg.execucoes={registradas:(reg.execucoes?.registradas||0)+(r.ok?1:0),confirmadas:(reg.execucoes?.confirmadas||0)+(r.confirmado?1:0),pendentes:(reg.execucoes?.pendentes||0)+(r.pendente?1:0),bloqueadas:(reg.execucoes?.bloqueadas||0)+(!r.ok&&!r.pendente?1:0)};
      }
    }catch(e){
      feitos._tim={em:new Date(h.agora()).toISOString(),ok:false,diagnostico:'Tim não concluiu a coordenação. Nenhuma nova ação sem coordenação será enviada.',nota:limpo(e)};
      // Permite tentar outra vez na janela da agenda, não marcar como sucesso.
      for(const reg of porFrente.values())if(reg.ok){reg.ok=false;reg.nota=[reg.nota,'Coordenação IA indisponível.'].filter(Boolean).join(' ');reg.n=Math.max(1,reg.n||1)}
    }
    for(const [id,reg] of porFrente){reg.hoje=(feitos[id]?.hoje||0)+reg.propostas;feitos[id]=reg}
  }
  if (simular) return { cliente: cli.nome, agentes: feitos, acoes: saida };
  andamento(parado?'parado':'finalizando');
  let erro = null, pl = hojeLinha[0]?.placar || null;
  if (!parado) await medirTitulos(c).catch(e => { erro = `Medição: ${limpo(e)}`; });
  if (!pl && brt(agora).getUTCHours() >= 6 && !c.acabou()) pl = await placar.calcular(h, { cli, p, contas, clientes, vinc, memo }).catch(e => { erro = `Placar: ${limpo(e)}`; return null; });
  await h.sbUpsert('glr_executor_rodada', [{ cliente_id: cid, dia, agentes: feitos, placar: pl, erro, ultima_em: new Date(h.agora()).toISOString() }], 'cliente_id,dia');
  return { cliente: cli.nome, propostas: saida.length, erro, falhas: Object.entries(feitos).filter(([, x]) => x.ok === false).map(([k]) => k) };
}

async function preparar(h) {
  const [clientes, vinc, inativas, doc, cart, aliquotas] = await Promise.all([h.lerStorage('glr_clientes'), h.lerStorage('glr_mc_vinculos'), h.lerStorage('glr_contas_inativas'), h.lerStorage('glr_executor'),
    h.sbSelect('glr_sync_estado', 'marketplace=eq.sistema&conta_id=eq.central&recurso=eq.carteira&select=cursor'), h.lerStorage('glr_aliquotas')]);
  if (!Array.isArray(clientes) || !vinc) throw new Error('Cadastro de clientes indisponível.');
  const mapa = [...contasAtivas(clientes, vinc, inativas || {}).values()];
  return { clientes, vinc, carteira: cart[0]?.cursor, killGlobal: !!doc?.global?.kill, aliquotas: aliquotas || {}, memo: {}, de: id => { const cli = clientes.find(x => String(x.id) === String(id) && x.status !== 'inativo'); return cli ? { cli, contas: mapa.filter(x => String(x.cliente.id) === String(id)).map(x => ({ mkt: x.mp, id: x.id })) } : null; } };
}

// Sobra de rodadas interrompidas: nada fica pendurado nem é reenviado sozinho
async function limpar(h) {
  const antes = ms => enc(new Date(h.agora() - ms).toISOString());
  const antigas=await h.sbSelect('glr_acao_fila',`status=eq.executando&executado_em=lt.${antes(20 * 6e4)}&select=*&limit=100`);
  for(const a of antigas) {
    if(a.resultado?.confirmacao_pendente) { await X.reconciliar(h,a).catch(()=>false); continue; }
    await h.mudar('glr_acao_fila',`id=eq.${a.id}&status=eq.executando`,{status:'erro',erro:'A execução foi interrompida no meio. Confira no marketplace antes de repetir.'});
  }
  await h.mudar('glr_acao_fila', `status=eq.pendente&criado_em=lt.${antes(3 * HORA)}`, { status: 'expirada' });
  await h.mudar('glr_acao_fila', `status=eq.escalada&criado_em=lt.${antes(14 * DIA)}`, { status: 'expirada' });
}

// Um coordenador por cliente por vez, inclusive clique em Rodar agora e cron.
// Lease no estado já existente, sem tabela nova; reserva atomizada pelo PK.
async function reservarCliente(h,cid){
  const filtro=`marketplace=eq.sistema&conta_id=eq.${enc('cliente:'+cid)}&recurso=eq.executor_ia_lock`;
  const fim=new Date(h.agora()+310000).toISOString();
  const cursor={versao:1,fase:'preparando',agentes:{},em:new Date(h.agora()).toISOString()};
  const nova={marketplace:'sistema',conta_id:'cliente:'+cid,recurso:'executor_ia_lock',ultima_tentativa:fim,cursor};
  const inseridas=await h.inserirNovas('glr_sync_estado',[nova],'marketplace,conta_id,recurso');
  if(inseridas.length)return {filtro,fim};
  const [atual]=await h.sbSelect('glr_sync_estado',`${filtro}&select=ultima_tentativa`);
  if(!atual||Date.parse(atual.ultima_tentativa)>h.agora())return null;
  const [res]=await h.mudar('glr_sync_estado',`${filtro}&ultima_tentativa=eq.${enc(atual.ultima_tentativa)}`,{ultima_tentativa:fim,cursor});
  return res?{filtro,fim}:null;
}
// O escritório observa; nunca participa da autorização ou da execução.
// Um envio por vez, coalescendo fases e com a mesma reserva como cerca.
function criarAndamento(h,reserva,p){
  let atual={versao:1,fase:'preparando',agentes:{},modo:p.dry_run?'simulacao':'automatico'}, pendente=null, voo=null;
  const filtro=reserva&&reserva.filtro+'&ultima_tentativa=eq.'+enc(reserva.fim);
  function enviar(){
    if(voo||!pendente||!filtro||!h.andamentoEscritorio)return;
    const snapshot=pendente;pendente=null;
    voo=Promise.resolve().then(()=>h.andamentoEscritorio(filtro,snapshot)).catch(()=>{}).finally(()=>{voo=null;enviar()});
  }
  function marcar(fase,id,estado){
    if(!filtro||!h.andamentoEscritorio)return;
    atual={...atual,fase,agentes:{...atual.agentes,...(id?{[id]:estado}:{})},em:new Date(h.agora()).toISOString()};
    pendente=atual;enviar();
  }
  async function flush(){while(voo||pendente){if(!voo){enviar();if(!voo)break}await voo}}
  return {marcar,flush};
}
async function liberarCliente(h,reserva){
  if(reserva)await h.mudar('glr_sync_estado',`${reserva.filtro}&ultima_tentativa=eq.${enc(reserva.fim)}`,{ultima_tentativa:new Date(h.agora()-1).toISOString()});
}
async function rodar(h, { clienteId = null, simular = false, forcar = false, limiteMs = 270000, so = null } = {}) {
  const prazo = h.agora() + limiteMs; if (!simular) await limpar(h);
  let [pols, base, ultimas] = await Promise.all([P.ler(h.sbSelect, clienteId), preparar(h), h.sbSelect('glr_executor_rodada', `dia=eq.${diaDe(h.agora())}&select=cliente_id,ultima_em`)]);
  // margem ideal automática: recalcula a dos clientes ativos uma vez por semana, antes de os agentes lerem
  if (!simular) {
    const mudou = await MI.atualizar(h, pols.filter(p => p.ativo), base, { prazo: prazo - 120000 }).catch(() => []);
    if (mudou.length) pols = await P.ler(h.sbSelect, clienteId);
  }
  const quando = new Map(ultimas.map(x => [x.cliente_id, x.ultima_em])), fila = pols.filter(p => p.ativo).sort((a, b) => String(quando.get(a.cliente_id) || '').localeCompare(String(quando.get(b.cliente_id) || ''))), feitos = [], total = fila.length;
  await Promise.all(Array.from({ length: 3 }, async () => {
    while (fila.length && h.agora() < prazo - 40000) {
      const p = fila.shift(), alvo = base.de(p.cliente_id); if (!alvo) continue;
      let lease, observador;
      try {
        if(!simular){lease=await reservarCliente(h,String(p.cliente_id));if(!lease){feitos.push({cliente:p.cliente_nome,skip:'Tim já está coordenando este cliente.'});continue}}
        observador=criarAndamento(h,lease,p);
        feitos.push(await rodarCliente(h,{...base,...alvo,p},{simular,forcar,prazo,so,andamento:observador.marcar}));
      } catch(e){feitos.push({cliente:p.cliente_nome,erro:limpo(e)});}
      finally{if(observador)await observador.flush().catch(()=>{});if(lease)await liberarCliente(h,lease).catch(()=>{})}
    }
  }));
  return { clientes: total, feitos, ficaram: fila.length };
}

module.exports = { refazerPromocoes, rodar, rodarCliente, preparar, deveRodar, emEspera, AGENDA, campanhasShopee, reservarCliente, liberarCliente, criarAndamento };
