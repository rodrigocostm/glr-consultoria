// ============================================================
// GLR Consultoria — Produto que vendeu sem custo cadastrado
// ------------------------------------------------------------
// De hora em hora (api/agente-cron.js ?rodada=custos) olha as vendas das últimas
// horas e separa os produtos sem custo no GLR. Produto novo nessa situação vira
// aviso para a equipe e para o cliente no portal (api/push-cron.js entrega), com
// o caminho para preencher em Produtos. Sai da lista sozinho quando o custo entra.
// Mesma regra de custo de Vendas com prejuízo (custoDoItem). Só lê o banco.
// Estado: glr_sync_estado sistema / sem_custo / todas.
// ============================================================
const { custoDoItem } = require('./_vendas-prejuizo');
const { carteira } = require('./_push-audience');
const contasInativas = require('../js/contas-inativas');
const { clienteNosTotais } = require('../js/data');
const H = 3600e3, VALIDADE = 90 * 24 * H; // mesma janela da tela Produtos
const NOME = { ml: 'Mercado Livre', shopee: 'Shopee', tiktok: 'TikTok Shop', amazon: 'Amazon', magalu: 'Magalu', shein: 'Shein' };

// loja ("mkt:conta") → cliente, só de cliente ativo e loja ligada
function donosDasLojas(vinc, clientes, inativas) {
  const dono = new Map();
  for (const c of clientes || []) {
    if (!clienteNosTotais(c)) continue;
    for (const [k, l] of carteira({ [c.id]: vinc?.[c.id] || [] }, [c])) if (!contasInativas.inativa(inativas, l.mkt, l.id)) dono.set(k, c);
  }
  return dono;
}
const chaveDoItem = (p, i) => `${p.marketplace}:${p.conta_id}:${p.marketplace === 'magalu' ? String(i.nome || '').trim() : i.item_id}${i.variacao_id ? '#' + i.variacao_id : ''}`;

// Puro. anterior: { itens }, pedidos da janela, ctx de custos → novo estado e o que entrou agora
function apurar({ anterior, pedidos, ctx, donos, agora }) {
  const itens = {}, novos = [];
  for (const [k, x] of Object.entries(anterior?.itens || {})) { // continua pendente? (custo entrou, loja saiu ou venceu → sai)
    const dono = donos.get(`${x.mkt}:${x.conta}`);
    if (!dono || agora - x.ultima > VALIDADE) continue;
    if (custoDoItem({ marketplace: x.mkt, conta_id: x.conta, criado_em: new Date(x.ultima).toISOString() }, { item_id: x.id, nome: x.nome, sku: x.sku, variacao_id: x.var }, ctx) != null) continue;
    itens[k] = { ...x, cliente: String(dono.id) };
  }
  const resolvidos = Object.keys(anterior?.itens || {}).length - Object.keys(itens).length;
  const ate = anterior?.ate || 0; // pedido já contado não soma de novo
  for (const p of pedidos) {
    const dono = donos.get(`${p.marketplace}:${p.conta_id}`), em = Date.parse(p.criado_em);
    if (!dono || p.situacao !== 'valido') continue;
    for (const i of Array.isArray(p.itens) ? p.itens : []) {
      if ((!i?.item_id && !i?.nome) || custoDoItem(p, i, ctx) != null) continue;
      const k = chaveDoItem(p, i), q = Number(i.qtd) > 0 ? Number(i.qtd) : 1, v = q * (Number(i.preco) || 0);
      if (!itens[k]) {
        itens[k] = { mkt: p.marketplace, conta: String(p.conta_id), cliente: String(dono.id), id: i.item_id == null ? null : String(i.item_id), var: i.variacao_id == null ? null : String(i.variacao_id),
          nome: String(i.nome || i.item_id).slice(0, 120), sku: i.sku ? String(i.sku).slice(0, 60) : null, un: 0, rs: 0, desde: em, ultima: em };
        novos.push(k);
      } else if (em <= ate) continue;
      const x = itens[k]; x.un += q; x.rs = Math.round((x.rs + v) * 100) / 100; x.ultima = Math.max(x.ultima, em); x.desde = Math.min(x.desde, em);
    }
  }
  return { itens, novos, resolvidos: Math.max(0, resolvidos) };
}

// Um aviso por cliente em cada passada, com os produtos novos dele
function montarEventos(itens, novos, donos, agora) {
  const por = new Map();
  for (const k of novos) { const x = itens[k]; if (!por.has(x.cliente)) por.set(x.cliente, []); por.get(x.cliente).push(x); }
  const nomeDe = new Map([...donos.values()].map(c => [String(c.id), c.nome]));
  return [...por].map(([cliente, xs]) => {
    xs.sort((a, b) => b.rs - a.rs);
    const n = xs.length;
    return { chave: `semcusto:${cliente}:${Math.floor(agora / H)}`, categoria: 'custos', cliente, contas: [...new Set(xs.map(x => x.conta))], em: new Date(agora).toISOString(),
      titulo: `${nomeDe.get(cliente) || 'Cliente'}: ${n === 1 ? 'produto vendeu sem custo' : `${n} produtos venderam sem custo`}`,
      texto: `${xs.slice(0, 3).map(x => `${x.nome.slice(0, 70)} (${NOME[x.mkt] || x.mkt})`).join('; ')}${n > 3 ? ` e mais ${n - 3}` : ''}. Preencha o custo em Produtos para a margem ficar certa.` };
  });
}

// h: { sbSelect, sbUpsert, lerStorage }
async function rodada(h, { agora = Date.now(), simular = false } = {}) {
  const est = (await h.sbSelect('glr_sync_estado', 'marketplace=eq.sistema&conta_id=eq.sem_custo&recurso=eq.todas&select=cursor'))[0]?.cursor || null;
  const [catalogo, historico, vinc, clientes, inativas] = await Promise.all(['glr_vendas_custo_catalogo', 'glr_vendas_custo_historico', 'glr_mc_vinculos', 'glr_clientes', 'glr_contas_inativas'].map(k => h.lerStorage(k)));
  // Sem o cadastro de custos tudo pareceria "sem custo": melhor falhar e aparecer no Painel de Saúde.
  if (!catalogo || !Object.keys(catalogo).length || !Array.isArray(clientes) || !vinc) throw new Error('Não li o cadastro de custos; nada foi conferido.');
  const donos = donosDasLojas(vinc, clientes, inativas);
  // primeira vez: 3 dias; depois, desde a última passada com 3 h de folga (pedido que demora a sincronizar)
  const desde = est?.ate ? Math.max(est.ate - 3 * H, agora - 72 * H) : agora - 72 * H, pedidos = [];
  for (let off = 0; off < 40000; off += 1000) {
    const r = await h.sbSelect('glr_pedidos', `situacao=eq.valido&criado_em=gte.${new Date(desde).toISOString()}&select=marketplace,conta_id,criado_em,situacao,itens&order=criado_em.desc,marketplace,conta_id,pedido_id&limit=1000&offset=${off}`);
    pedidos.push(...r); if (r.length < 1000) break;
  }
  const { itens, novos, resolvidos } = apurar({ anterior: est, pedidos, ctx: { catalogo, historico }, donos, agora });
  const eventos = [...montarEventos(itens, novos, donos, agora), ...(est?.eventos || []).filter(e => agora - Date.parse(e.em) < 48 * H)];
  const resumo = { pedidos: pedidos.length, pendentes: Object.keys(itens).length, novos: novos.length, resolvidos };
  if (simular) return { simulacao: true, ...resumo, eventos };
  const iso = new Date(agora).toISOString();
  await h.sbUpsert('glr_sync_estado', { marketplace: 'sistema', conta_id: 'sem_custo', recurso: 'todas', ultima_tentativa: iso, ultimo_sucesso: iso, cursor: { em: agora, ate: agora, itens, eventos } }, 'marketplace,conta_id,recurso');
  return resumo;
}
module.exports = { apurar, montarEventos, donosDasLojas, rodada };
