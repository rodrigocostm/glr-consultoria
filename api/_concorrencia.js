// ============================================================
// GLR Consultoria — Radar de concorrência no Mercado Livre (Growth Engine, Fase 3)
// ------------------------------------------------------------
// Toda conta ML analisada há mais de 7 dias entra na fila (de madrugada, 4h,
// cada passada até o tempo acabar). Para os produtos curva A da conta (até 5,
// pelos sinais do agente de Estoque e Margem) lê no Tiops, só leitura:
//  • o próprio anúncio (get_item: preço, categoria, produto de catálogo);
//  • os 20 mais vendidos da categoria (ml_highlights) e o preço da Buy Box dos
//    líderes de catálogo (/products/{id}, até 12 por categoria);
//  • os termos em alta da categoria (ml_trends; categoria vazia sobe um nível).
// A análise é a de js/radar-concorrencia.js. Cada achado cita a fonte e a data.
// Até 2 achados por conta viram sugestão informativa na Caixa de decisões
// (acao 'concorrencia', nada é aplicado). Achado igual não repete por 21 dias.
// Estado: glr_sync_estado ml / <conta> / concorrencia.
// ============================================================
const radar = require('../js/radar-concorrencia');

const corpo = r => r?.data && !Array.isArray(r.data) && typeof r.data === 'object' ? r.data : r;
const LIDERES_COM_PRECO = 12, SEMANA = 7 * 864e5;

async function lerCategoria(t, conta, cat) {
  const out = { categoria: { id: cat, nome: null }, destaques: [], trends: null, usada: null };
  let pai = null;
  try { const c = corpo(await t('raw_read', { meliUserId: conta, path: `/categories/${cat}` })); out.categoria.nome = c.name || null; pai = (c.path_from_root || []).slice(-2, -1)[0] || null; } catch (e) {}
  try {
    const h = corpo(await t('ml_highlights', { meliUserId: conta, category: cat }));
    const itens = (h.content || []).slice(0, 20);
    let lidos = 0;
    out.destaques = await Promise.all(itens.map(async x => {
      const d = { pos: x.position, id: String(x.id), tipo: x.type, preco: null };
      if (x.type !== 'PRODUCT' || lidos >= LIDERES_COM_PRECO) return d;
      lidos++;
      try { const p = corpo(await t('raw_read', { meliUserId: conta, path: `/products/${x.id}` })); d.preco = parseFloat(p.buy_box_winner?.price) || null; d.nome = p.name || null; } catch (e) {}
      return d;
    }));
  } catch (e) { out.erro_destaques = String(e.message || e).slice(0, 200); }
  const vazio = d => !['maior_crescimento_de_buscas', 'maior_crescimento_de_receita', 'mais_buscados'].some(k => Array.isArray(d?.[k]) && d[k].length);
  const norm = a => (a || []).slice(0, 20).map(x => ({ termo: x.keyword || '', link: x.url || null })).filter(x => x.termo);
  for (const c of [cat, pai?.id].filter(Boolean)) {
    try {
      const d = corpo(await t('ml_trends', { meliUserId: conta, category: c }));
      if (vazio(d)) continue;
      out.trends = { crescendo: norm(d.maior_crescimento_de_buscas), receita: norm(d.maior_crescimento_de_receita) };
      if (c !== cat) out.usada = { id: c, nome: pai?.name || null };
      break;
    } catch (e) { out.erro_trends = String(e.message || e).slice(0, 200); break; }
  }
  return out;
}

async function analisarConta({ sbSelect, sbUpsert, sbInsert, t }, conta, nomeCliente) {
  const ini = Date.now(), consultado_em = new Date().toISOString();
  const sinais = (await sbSelect('glr_sync_estado', `marketplace=eq.ml&conta_id=eq.${encodeURIComponent(conta)}&recurso=eq.sinais&select=cursor`).catch(() => []))[0]?.cursor || {};
  const curva = radar.curvaA(sinais.itens);
  const cats = new Map(), produtos = [], erros = [];
  for (const x of curva) {
    let it;
    try { it = corpo(await t('get_item', { meliUserId: conta, item_id: x.id })); } catch (e) { erros.push({ item_id: x.id, erro: String(e.message || e).slice(0, 200) }); continue; }
    if (!it?.category_id || it.status !== 'active') continue;
    if (!cats.has(it.category_id)) cats.set(it.category_id, await lerCategoria(t, conta, it.category_id));
    const c = cats.get(it.category_id);
    const r = radar.analisar({ produto: { id: x.id, titulo: it.title || x.titulo, preco: parseFloat(it.price) || null, catalog_product_id: it.catalog_product_id || null, user_product_id: it.user_product_id || null, u30: x.u30, receita30: x.receita30 },
      categoria: c.categoria, destaques: c.destaques, trends: c.trends, consultado_em });
    produtos.push({ ...r, tendencias_de: c.usada, link: it.permalink || null, foto: String(it.thumbnail || '').replace(/^http:/, 'https:'),
      lideres: c.destaques.filter(d => d.preco).slice(0, 5).map(d => ({ pos: d.pos, nome: d.nome || null, preco: d.preco, link: `https://www.mercadolivre.com.br/p/${d.id}` })) });
  }

  // Caixa: até 2 por conta; o que está pendente ou saiu há menos de 21 dias não repete
  const desde = new Date(Date.now() - 21 * 864e5).toISOString();
  const recentes = new Set((await sbSelect('glr_agente_log', `conta_id=eq.${encodeURIComponent(conta)}&tipo=eq.alerta&dados->>acao=eq.concorrencia&or=(resultado.eq.so_alerta,criado_em.gte.${encodeURIComponent(`"${desde}"`)})&select=dados&limit=200`).catch(() => [])).map(l => l.dados?.chave));
  let caixa = 0;
  for (const s of radar.paraCaixa(produtos)) {
    if (recentes.has(s.chave)) continue;
    await sbInsert('glr_agente_log', { conta_id: conta, cliente_nome: nomeCliente || null, tipo: 'alerta', titulo: s.titulo, explicacao: s.explicacao,
      dados: { marketplace: 'ml', acao: 'concorrencia', ...s }, resultado: 'so_alerta', origem: 'cron' }).catch(() => {});
    caixa++;
  }
  const resumo = { curva_a: curva.length, analisados: produtos.length, no_top: produtos.filter(p => p.posicao).length,
    preco_acima: produtos.filter(p => p.achados.some(a => a.tipo === 'preco_acima')).length, termos: produtos.reduce((s, p) => s + p.achados.filter(a => a.tipo === 'termo_em_alta').length, 0) };
  const cursor = { em: consultado_em, fonte: 'Tiops / Mercado Livre', resumo, produtos, erros, caixa, ms: Date.now() - ini };
  await sbUpsert('glr_sync_estado', { marketplace: 'ml', conta_id: conta, recurso: 'concorrencia', ultima_tentativa: consultado_em, ultimo_sucesso: consultado_em, ultimo_erro: erros.length && !produtos.length ? erros[0].erro : null, registros: produtos.length, cursor }, 'marketplace,conta_id,recurso');
  return { conta, ...resumo, caixa, ms: cursor.ms };
}

// Rodada: contas ML de clientes ativos analisadas há mais de 7 dias, até o tempo acabar
async function rodada(h, { conta = null, limiteMs = 240000 } = {}) {
  const ini = Date.now();
  const [clientes, vinc, feitos, inativas] = await Promise.all([
    h.lerStorage('glr_clientes').then(x => x || []), h.lerStorage('glr_mc_vinculos').then(x => x || {}),
    h.sbSelect('glr_sync_estado', 'marketplace=eq.ml&recurso=eq.concorrencia&select=conta_id,ultimo_sucesso').catch(() => []),
    h.lerStorage('glr_contas_inativas').then(x => x || {}).catch(() => ({})),
  ]);
  const quando = new Map(feitos.map(r => [String(r.conta_id), Date.parse(r.ultimo_sucesso) || 0]));
  const contas = [];
  for (const c of clientes) for (const ct of (vinc[String(c.id)] || [])) {
    if (!['meli', 'ml', 'mercadolivre'].includes(String(ct.marketplace || '').toLowerCase())) continue;
    const id = String(ct.param_to_use?.meliUserId || ct.external_id || '');
    if (id && !inativas[`ml:${id}`] && !contas.some(x => x.id === id)) contas.push({ id, nome: c.nome });
  }
  const fila = contas.filter(x => conta ? x.id === String(conta) : Date.now() - (quando.get(x.id) || 0) > SEMANA - 3600e3)
    .sort((a, b) => (quando.get(a.id) || 0) - (quando.get(b.id) || 0));
  const out = [];
  for (const x of fila) {
    if (Date.now() - ini > limiteMs - 60000 && out.length) break;
    try { out.push(await analisarConta(h, x.id, x.nome)); } catch (e) { out.push({ conta: x.id, erro: e.message }); }
  }
  return { fila: fila.length, analisadas: out };
}

module.exports = { analisarConta, rodada, lerCategoria };
