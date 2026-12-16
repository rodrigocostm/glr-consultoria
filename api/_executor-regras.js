'use strict';
// Regras do executor. Não chama marketplace nem banco: a rodada e os testes usam isto.

const AGENTES = Object.freeze([
  { id: 'preco', campo: 'agente_preco', nome: 'Preço', texto: 'Sobe o preço quando a margem fica abaixo do mínimo e o custo é conhecido.' },
  { id: 'promocao', campo: 'agente_promo', nome: 'Promoção', texto: 'Cria desconto da própria loja quando a margem aguenta.' },
  { id: 'ads_shopee', campo: 'agente_ads_shopee', nome: 'ADS Shopee', texto: 'O agente que já executa continua. Cada ação da Zion entra nesta fila e pode ser desfeita.' },
  { id: 'ads_ml', campo: 'agente_ads_ml', nome: 'ADS Mercado Livre', texto: 'Propõe ROAS, orçamento e pausa pela Adman. No ao vivo, ainda passa pelo envelope do Gestor IA.' },
  { id: 'anuncio', campo: 'agente_anuncio', nome: 'Anúncio', texto: 'Ajusta título no Mercado Livre com palavras que já estão no anúncio. Não mexe em preço nem estoque.' },
  { id: 'sac', campo: 'agente_sac', nome: 'Perguntas', texto: 'Responde dúvida simples no Mercado Livre. Reembolso, reclamação e assunto jurídico ficam com uma pessoa.' },
  { id: 'estoque', campo: 'agente_estoque', nome: 'Estoque', texto: 'Pausa anúncio zerado e reativa quando o estoque volta. Compra não é automática.' },
  { id: 'concorrencia', campo: 'agente_concorrencia', nome: 'Concorrência e catálogo', texto: 'Baixa o preço para ganhar a Buy Box só se a margem mínima continuar de pé.' },
  { id: 'campanha', campo: 'agente_campanha', nome: 'Campanhas oficiais', texto: 'Inscreve o anúncio nas campanhas do Mercado Livre que cabem na margem.' },
  { id: 'mix', campo: 'agente_mix', nome: 'Mix', texto: 'Pausa curva C que parou de vender e marca curva A em alta para a equipe repor.' },
  { id: 'expansao', campo: 'agente_expansao', nome: 'Expansão de canais', texto: 'Lista o que falta em outro canal, dentro do teto do dia. A ficha e a publicação ficam na Central de Anúncios.' },
  { id: 'reputacao', campo: 'agente_reputacao', nome: 'Reputação e pós-venda', texto: 'Abre reclamação e devolução para uma pessoa. Reembolso acima do limite não segue sozinho.' },
  { id: 'fotos', campo: 'agente_fotos', nome: 'Fotos', texto: 'Separa foto para aprovação. Não troca a imagem que está no ar e não altera o produto.' },
  { id: 'financeiro', campo: 'agente_financeiro', nome: 'Conferência financeira', texto: 'Aponta repasse fora do esperado. Não abre disputa sozinho.' },
  { id: 'orquestrador', campo: 'agente_orquestrador', nome: 'Orquestrador', texto: 'Agenda as rodadas e grava o resumo do dia. O resumo não substitui a ação.' },
]);

const LIMITES = Object.freeze({
  margem_minima_pct: { min: 0, max: 80, padrao: 8 },
  max_variacao_preco_acao_pct: { min: 1, max: 30, padrao: 8 },
  max_variacao_preco_dia_pct: { min: 1, max: 40, padrao: 15 },
  max_desconto_promo_pct: { min: 1, max: 50, padrao: 15 },
  max_variacao_ads_dia_pct: { min: 1, max: 50, padrao: 20 },
  max_acoes_dia: { min: 1, max: 80, padrao: 25 },
  max_edicoes_anuncio_dia: { min: 0, max: 30, padrao: 8 },
  max_respostas_sac_dia: { min: 0, max: 80, padrao: 30 },
  max_pausas_estoque_dia: { min: 0, max: 40, padrao: 15 },
  max_anuncios_novos_dia: { min: 0, max: 20, padrao: 3 },
  max_deslistar_dia: { min: 0, max: 20, padrao: 3 },
  max_reembolso_auto: { min: 0, max: 500, padrao: 0 },
});

const SENSIVEL = /reembolso|estorno|devolv|troca\b|defeito|quebr|avaria|faltou|reclama|procon|processo|advogad|jur[ií]dic|golpe|chargeback|cancel|n[aã]o chegou|nao chegou|atrasad|nota fiscal|meu dinheiro|produto errado/i;
const CAMPOS_ANUNCIO = new Set(['meliUserId', 'item_id', 'title']);
const PROPRIA = new Set(['PRICE_DISCOUNT', 'SHOPEE_DISCOUNT']);

const r2 = v => Math.round(Number(v) * 100) / 100;
const campoDe = id => AGENTES.find(a => a.id === id)?.campo || null;

function partesBRT(agora = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Sao_Paulo', hour: '2-digit', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(agora);
  const get = t => parts.find(p => p.type === t)?.value || '';
  const hora = Number(get('hour'));
  return { dia: `${get('year')}-${get('month')}-${get('day')}`, hora: hora === 24 ? 0 : hora };
}

function variacaoPct(antes, depois) {
  const a = Number(antes), b = Number(depois);
  if (!(a > 0) || !Number.isFinite(b)) return null;
  return Math.round((b - a) / a * 1000) / 10;
}

function normalizarMkt(m) {
  m = String(m || '').toLowerCase();
  if (['meli', 'ml', 'mercadolivre'].includes(m)) return 'ml';
  if (m === 'shopee') return 'shopee';
  if (['tiktok', 'tiktok_shop', 'tiktokshop'].includes(m)) return 'tiktok';
  return m || null;
}

function contasDoCliente(vinc, clienteId) {
  const out = [];
  for (const ct of (vinc?.[String(clienteId)] || [])) {
    const mkt = normalizarMkt(ct.marketplace);
    const id = String(ct.param_to_use?.shopId || ct.param_to_use?.meliUserId || ct.param_to_use?.open_id || ct.external_id || '');
    if (mkt && id) out.push({ mkt, id, nome: ct.nickname || ct.nome || id });
  }
  return out;
}

function custoDe(item, custos) {
  if (Number(item?.c) > 0) return { valor: Number(item.c), fonte: 'sinais' };
  const porId = custos?.porId?.[String(item?.id || item?.item_id || '')];
  if (Number(porId) > 0) return { valor: Number(porId), fonte: 'tabela' };
  const sku = String(item?.sku || '').trim().toUpperCase();
  const porSku = sku && custos?.porSku?.[sku];
  if (Number(porSku) > 0) return { valor: Number(porSku), fonte: 'tabela' };
  return null;
}

function margemNo(item, preco, custo, aliqPct) {
  if (!(preco > 0) || !(custo > 0) || item?.rz == null) return null;
  let aliq = aliqPct == null ? null : Number(aliqPct) / 100;
  if (aliq == null && item.m != null && Number(item.c) > 0 && item.p > 0) aliq = item.rz - item.c / item.p - item.m / 100;
  if (aliq == null || !Number.isFinite(aliq)) return null;
  return Math.round((item.rz - custo / preco - aliq) * 1000) / 10;
}

function precoParaMargem(item, custo, margemPct, aliqPct) {
  if (!(custo > 0) || item?.rz == null) return null;
  let aliq = aliqPct == null ? null : Number(aliqPct) / 100;
  if (aliq == null && item.m != null && Number(item.c) > 0 && item.p > 0) aliq = item.rz - item.c / item.p - item.m / 100;
  if (aliq == null) return null;
  const den = item.rz - aliq - Number(margemPct) / 100;
  if (!(den > 0)) return null;
  return Math.ceil(custo / den * 100) / 100;
}

function chamadaPreco(mkt, conta, itemId, preco) {
  if (mkt === 'ml') return { acao: 'update_item', params: { meliUserId: conta, item_id: itemId, price: preco } };
  if (mkt === 'shopee') return { acao: 'shopee_update_price', params: { shopId: conta, item_id: Number(itemId), price: preco } };
  return null;
}

function pausaDe(mkt, conta, itemId) {
  if (mkt === 'ml') {
    return {
      payload: { acao: 'pause_item', params: { meliUserId: conta, item_id: itemId } },
      rollback: { acao: 'update_item', params: { meliUserId: conta, item_id: itemId, status: 'active' } },
    };
  }
  if (mkt === 'shopee') {
    const id = Number(itemId);
    return {
      payload: { acao: 'shopee_unlist_item', params: { shopId: conta, params: { item_list: [{ item_id: id, unlist: true }] } } },
      rollback: { acao: 'shopee_unlist_item', params: { shopId: conta, params: { item_list: [{ item_id: id, unlist: false }] } } },
    };
  }
  return null;
}

function reativaDe(mkt, conta, itemId) {
  const p = pausaDe(mkt, conta, itemId);
  if (!p) return null;
  return { payload: p.rollback, rollback: p.payload };
}

function validarAnuncio(payload) {
  const p = payload?.params || {};
  if (payload?.acao !== 'update_item') return 'só o Mercado Livre tem atualização de título neste conector';
  if (Object.keys(p).some(k => !CAMPOS_ANUNCIO.has(k))) return 'anúncio não pode alterar preço, estoque ou outro campo';
  if (!String(p.title || '').trim()) return 'sem título';
  return null;
}

function palavras(s) {
  return new Set(String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').split(' ').filter(w => w.length > 2));
}

function tituloSeguro(antes, depois, fonte, limite) {
  const novo = String(depois || '').replace(/\s+/g, ' ').trim();
  const velho = String(antes || '').replace(/\s+/g, ' ').trim();
  if (!novo || novo === velho || novo.length > limite) return null;
  const base = palavras(`${velho} ${fonte || ''}`);
  const extras = [...palavras(novo)].filter(w => !base.has(w));
  return extras.length ? null : novo;
}

function triagemSac(texto) {
  if (SENSIVEL.test(String(texto || ''))) return { acao: 'escalar', motivo: 'Assunto sensível (reembolso, reclamação, atraso, cancelamento ou jurídico). Fica com uma pessoa.' };
  return { acao: 'seguir' };
}

function estourouLimite(politica, acao, ctx = {}) {
  if (acao.aprovacao_humana) return null;
  if ((ctx.acoesHoje || 0) >= Number(politica.max_acoes_dia)) return 'teto de ações no dia';
  if (acao.agente === 'preco' || acao.agente === 'concorrencia') {
    const v = Math.abs(variacaoPct(acao.antes?.preco, acao.depois?.preco) || 0);
    if (v > Number(politica.max_variacao_preco_acao_pct) + 0.05) return 'variação de preço acima do teto por ação';
  }
  if ((acao.agente === 'promocao' || acao.agente === 'campanha') && Number(acao.depois?.desconto) > Number(politica.max_desconto_promo_pct) + 0.05) return 'desconto acima do teto';
  if ((acao.agente === 'ads_ml' || acao.agente === 'ads_shopee') && /orcamento/.test(acao.tipo || '')) {
    const v = Math.abs(variacaoPct(acao.antes?.valor, acao.depois?.valor) || 0);
    if (v > Number(politica.max_variacao_ads_dia_pct) + 0.05) return 'variação de orçamento de ADS acima do teto do dia';
  }
  const caps = { anuncio: ['edicoesHoje', 'max_edicoes_anuncio_dia'], sac: ['respostasHoje', 'max_respostas_sac_dia'], estoque: ['pausasHoje', 'max_pausas_estoque_dia'], mix: ['delistHoje', 'max_deslistar_dia'], expansao: ['novosHoje', 'max_anuncios_novos_dia'] };
  const cap = caps[acao.agente];
  if (cap && (ctx[cap[0]] || 0) >= Number(politica[cap[1]])) return 'teto diário deste agente';
  return null;
}

function classificar(politica, acao, ctx) {
  if (acao.forcarStatus) return acao.forcarStatus;
  if (!politica?.ativo) return 'bloqueada';
  const campo = campoDe(acao.agente);
  if (!campo || politica[campo] !== true) return 'bloqueada';
  if (acao.escalar || acao.sem_api) return 'escalada';
  if (politica.kill_switch) return 'bloqueada';
  if (estourouLimite(politica, acao, ctx)) return 'bloqueada';
  if (politica.dry_run && !acao.aprovacao_humana) return 'dry_run';
  return 'pendente';
}

function baseAcao(extra) {
  return { origem: 'executor', antes: {}, depois: {}, payload: {}, rollback: null, sem_api: false, escalar: false, ...extra };
}

function proporPrecos({ itens, aliq, custos, politica, mkt, conta, dia, emPromo }) {
  if (politica?.agente_preco !== true) return [];
  const min = Number(politica.margem_minima_pct);
  const teto = Number(politica.max_variacao_preco_acao_pct);
  const out = [];
  for (const [id, x] of Object.entries(itens || {})) {
    if ((x.vt || 0) > 0 || emPromo?.has?.(id) || x.emPromo) continue;
    const custo = custoDe({ ...x, id }, custos);
    if (!custo || !(x.p > 0) || x.rz == null) continue;
    const margem = x.m != null && Number(x.c) > 0 ? Number(x.m) : margemNo(x, x.p, custo.valor, aliq);
    if (margem == null || margem >= min - 0.05) continue;
    const alvo = precoParaMargem({ ...x, c: custo.valor, m: margem }, custo.valor, min, aliq);
    if (alvo == null || alvo <= x.p + 0.01) continue;
    const novo = r2(Math.min(alvo, x.p * (1 + teto / 100)));
    if (novo <= x.p + 0.5) continue;
    const call = chamadaPreco(mkt, conta, id, novo);
    if (!call) continue;
    out.push(baseAcao({
      agente: 'preco', tipo: 'ajustar_preco', marketplace: mkt, conta_id: conta, item_id: id, rotulo: x.n || id,
      chave: `preco:${conta}:${id}:${dia}`,
      motivo: `Margem ${String(margem).replace('.', ',')}% abaixo da mínima de ${String(min).replace('.', ',')}%. Subo de R$ ${r2(x.p)} para R$ ${novo}, no máximo ${teto}% nesta ação. Custo conhecido (${custo.fonte}).`,
      antes: { preco: r2(x.p), margem, custo: r2(custo.valor) }, depois: { preco: novo, margem_minima: min },
      payload: call, rollback: chamadaPreco(mkt, conta, id, r2(x.p)),
    }));
  }
  return out.sort((a, b) => a.antes.margem - b.antes.margem).slice(0, 8);
}

function ofertaMl(conta, id, op) {
  if (op.tipo === 'PRICE_DISCOUNT') return { acao: 'ml_add_promotion_items', params: { meliUserId: conta, promotion_type: op.tipo, items: [id], deal_price: op.preco, dias: 13 } };
  if (['SMART', 'PRICE_MATCHING', 'PRE_NEGOTIATED', 'UNHEALTHY_STOCK'].includes(op.tipo)) return { acao: 'ml_add_promotion_items', params: { meliUserId: conta, promotion_type: op.tipo, promotion_id: op.id, items: [{ id, offer_id: op.ref }] } };
  return { acao: 'ml_add_promotion_items', params: { meliUserId: conta, promotion_type: op.tipo, promotion_id: op.id, items: [{ id, deal_price: op.preco, ...(op.ref ? { offer_id: op.ref } : {}) }] } };
}

function proporOfertas({ cursor, sinais, custos, politica, mkt, conta, dia }) {
  const promo = [], campanha = [];
  const min = Number(politica.margem_minima_pct), maxD = Number(politica.max_desconto_promo_pct);
  for (const [id, x] of Object.entries(cursor?.itens || {})) {
    const op = x.melhor;
    if (!op || op.m == null) continue;
    const s = sinais?.itens?.[id] || {};
    if ((s.vt || 0) > 0) continue;
    const custo = custoDe({ ...s, id }, custos);
    if (!custo || Number(op.m) < min - 0.05) continue;
    if (op.desconto != null && Number(op.desconto) > maxD + 0.05) continue;
    const propria = PROPRIA.has(op.tipo);
    if (propria && politica.agente_promo !== true) continue;
    if (!propria && politica.agente_campanha !== true) continue;
    if (!propria && mkt !== 'ml') continue;
    const payload = propria && mkt === 'shopee'
      ? { acao: 'shopee_desconto', params: { shopId: conta, item_id: id, preco: op.preco, preco_cheio: x.p, nome: `GLR ${dia} ${id}`.slice(0, 32) } }
      : mkt === 'ml' ? ofertaMl(conta, id, op) : null;
    if (!payload) continue;
    const acao = baseAcao({
      agente: propria ? 'promocao' : 'campanha', tipo: propria ? 'desconto_proprio' : 'campanha_oficial',
      marketplace: mkt, conta_id: conta, item_id: id, rotulo: x.n || id,
      chave: `${propria ? 'promo' : 'camp'}:${conta}:${id}:${dia}`,
      motivo: `${op.rot || op.tipo} a R$ ${op.preco}${op.desconto != null ? ` (−${op.desconto}%)` : ''}. Margem ${String(op.m).replace('.', ',')}% com custo conhecido (${custo.fonte}). Mínima ${min}%.`,
      antes: { preco: x.p, custo: r2(custo.valor) }, depois: { preco: op.preco, desconto: op.desconto ?? null, margem: op.m }, payload,
    });
    (propria ? promo : campanha).push(acao);
  }
  return { promo: promo.slice(0, 5), campanha: campanha.slice(0, 5) };
}

function proporConcorrencia({ lista, custos, politica, conta, dia }) {
  if (politica?.agente_concorrencia !== true) return [];
  const min = Number(politica.margem_minima_pct), teto = Number(politica.max_variacao_preco_acao_pct);
  const out = [];
  for (const x of lista || []) {
    if (!x.cabe || x.promo || x.tem_variacao) continue;
    const custo = custoDe({ id: x.item_id, c: x.custo }, custos);
    if (!custo || !(x.preco > 0) || !(x.preco_ganhar > 0) || x.preco_ganhar >= x.preco) continue;
    if (x.margem_nova == null || Number(x.margem_nova) < min - 0.05) continue;
    if (Math.abs(variacaoPct(x.preco, x.preco_ganhar)) > teto + 0.05) continue;
    const novo = r2(x.preco_ganhar);
    out.push(baseAcao({
      agente: 'concorrencia', tipo: 'buybox', marketplace: 'ml', conta_id: conta, item_id: x.item_id, rotulo: x.titulo || x.item_id,
      chave: `bb:${conta}:${x.item_id}:${dia}`,
      motivo: `Perde a Buy Box: R$ ${r2(x.preco)} → R$ ${novo}. A margem fica em ${String(x.margem_nova).replace('.', ',')}%, acima da mínima de ${min}%.`,
      antes: { preco: r2(x.preco), margem: x.margem ?? null, custo: r2(custo.valor) }, depois: { preco: novo, margem: x.margem_nova },
      payload: chamadaPreco('ml', conta, x.item_id, novo), rollback: chamadaPreco('ml', conta, x.item_id, r2(x.preco)),
    }));
  }
  return out.slice(0, 3);
}

function proporEstoque({ itens, politica, mkt, conta, dia, pausados }) {
  if (politica?.agente_estoque !== true) return [];
  const out = [];
  for (const [id, x] of Object.entries(itens || {})) {
    const jaPausado = /unlist|paused|inactive|closed/i.test(String(x.st || ''));
    if ((x.e === 0 || x.ne === 'zerado') && !jaPausado && (x.u30 || 0) >= 1) {
      const call = pausaDe(mkt, conta, id);
      if (!call) continue;
      out.push(baseAcao({ agente: 'estoque', tipo: 'pausar_anuncio', marketplace: mkt, conta_id: conta, item_id: id, rotulo: x.n || id, chave: `est:pausar:${conta}:${id}:${dia}`, motivo: `Estoque zerado e o anúncio ainda está no ar. Pauso para não vender o que não tem.`, ...call }));
    } else if (pausados?.has?.(id) && Number(x.e) > 0) {
      const call = reativaDe(mkt, conta, id);
      if (!call) continue;
      out.push(baseAcao({ agente: 'estoque', tipo: 'reativar_anuncio', marketplace: mkt, conta_id: conta, item_id: id, rotulo: x.n || id, chave: `est:reativar:${conta}:${id}:${dia}`, motivo: `O estoque voltou (${x.e} un.). Reativo o anúncio que este executor tinha pausado.`, ...call }));
    } else if (Number(x.e) > 0 && (x.ne === 'critico' || (x.d != null && x.d <= 7)) && (x.u30 || 0) >= 2) {
      out.push(baseAcao({ agente: 'estoque', tipo: 'comprar', escalar: true, sem_api: true, marketplace: mkt, conta_id: conta, item_id: id, rotulo: x.n || id, chave: `est:comprar:${conta}:${id}:${dia}`, motivo: `Acaba em cerca de ${x.d == null ? 'poucos' : Math.round(x.d)} dia(s). A compra fica com uma pessoa; o executor não faz pedido a fornecedor.`, antes: { estoque: x.e, dias: x.d ?? null } }));
    }
  }
  return out.slice(0, 12);
}

function proporMix(produtos, politica, mkt, dia) {
  if (politica?.agente_mix !== true) return [];
  const out = [];
  let delist = 0;
  for (const x of produtos || []) {
    if (x.classe === 'C' && (x.tend === 'parou' || (x.tend === 'baixo' && x.ult === 0)) && x.item_id && delist < Number(politica.max_deslistar_dia)) {
      const call = pausaDe(mkt, x.conta_id, x.item_id);
      delist++;
      out.push(baseAcao({ agente: 'mix', tipo: 'deslistar', marketplace: mkt, conta_id: x.conta_id, item_id: x.item_id, rotulo: x.nome, chave: `mix:off:${x.conta_id}:${x.item_id}:${dia}`, motivo: 'Curva C que parou de vender. Pauso o anúncio; não apago o cadastro.', ...(call || { escalar: true, sem_api: true, motivo: 'Curva C parada, mas este canal não tem ação de pausar no conector.' }) }));
    } else if (x.classe === 'A' && (x.tend === 'alta' || x.tend === 'alta_forte')) {
      out.push(baseAcao({ agente: 'mix', tipo: 'escalar', escalar: true, sem_api: true, marketplace: mkt, conta_id: x.conta_id, item_id: x.item_id, rotulo: x.nome, chave: `mix:on:${x.conta_id}:${x.item_id}:${dia}`, motivo: 'Curva A em alta. Vale repor e dar exposição. A compra não é automática.' }));
    }
  }
  return out.filter(a => a.tipo !== 'escalar').slice(0, Number(politica.max_deslistar_dia)).concat(out.filter(a => a.tipo === 'escalar').slice(0, 5));
}

function proporExpansao(oportunidades, politica) {
  if (politica?.agente_expansao !== true) return [];
  return (oportunidades || []).filter(o => ['ml', 'shopee', 'tiktok'].includes(o.alvo) && o.temConta && o.fonte?.item_id).slice(0, Number(politica.max_anuncios_novos_dia)).map(o => baseAcao({
    agente: 'expansao', tipo: 'publicar', escalar: true, sem_api: true, marketplace: o.alvo, conta_id: String(o.fonte.conta || ''), item_id: String(o.fonte.item_id), rotulo: o.nome,
    chave: `exp:${o.alvo}:${o.fonte.item_id}`,
    motivo: `Vende em outro canal e não aparece em ${o.alvo}. Estimativa de ${o.unid_est} un./mês. A publicação fica na Central de Anúncios: o executor não inventa categoria nem ficha.`,
    antes: { canais: o.canais || null }, depois: { alvo: o.alvo, preco: o.fonte.preco ?? null },
  }));
}

function proporReputacao(cursor, politica, mkt, conta) {
  if (politica?.agente_reputacao !== true || !cursor) return [];
  const limite = Number(politica.max_reembolso_auto);
  const out = [];
  for (const a of cursor.alertas || []) {
    const valor = a.valor == null ? null : Number(a.valor);
    const acima = valor != null && valor > limite;
    out.push(baseAcao({ agente: 'reputacao', tipo: a.t || 'caso', escalar: true, sem_api: true, marketplace: mkt, conta_id: conta, chave: `rep:${conta}:${a.chave || a.id || a.t}`, rotulo: a.produto || a.nome || a.t, motivo: acima ? `Valor de R$ ${r2(valor)} acima do limite de reembolso automático (R$ ${r2(limite)}). Fica com uma pessoa.` : `Caso de pós-venda (${a.t || 'alerta'}). A integração não responde reclamação nem devolução sozinha.`, depois: { valor } }));
  }
  for (const c of (cursor.reclamacoes || []).slice(0, 8)) out.push(baseAcao({ agente: 'reputacao', tipo: 'reclamacao', escalar: true, sem_api: true, marketplace: mkt, conta_id: conta, item_id: c.item || null, chave: `rep:claim:${c.id}`, rotulo: c.produto || c.id, motivo: `Reclamação ${c.id} aberta${c.prazo ? `, prazo ${String(c.prazo).slice(0, 16)}` : ''}. Não há resposta automática.` }));
  return out.slice(0, 12);
}

function proporFotos(itens, politica, mkt, conta) {
  if (politica?.agente_fotos !== true) return [];
  const out = [];
  for (const [id, x] of Object.entries(itens || {})) {
    const txt = [x.qa, ...(x.pend || [])].filter(Boolean).join(' · ');
    if (!/foto|imagem|image|v[ií]deo|video/i.test(txt)) continue;
    out.push(baseAcao({ agente: 'fotos', tipo: 'aprovar_foto', escalar: true, sem_api: true, marketplace: mkt, conta_id: conta, item_id: id, rotulo: x.n || id, chave: `foto:${conta}:${id}`, motivo: 'A foto precisa de melhoria. Nada é gerado nem publicado sem aprovação, e a foto do ar não é trocada por este conector. Use a foto real do produto; não altere o produto.', antes: { pendencia: txt.slice(0, 180) } }));
  }
  return out.slice(0, 8);
}

function proporFinanceiro(pedidos, politica, dia) {
  if (politica?.agente_financeiro !== true) return [];
  const bons = (pedidos || []).filter(p => p.valor_bruto > 0 && p.liquido != null && p.liquido <= p.valor_bruto + 0.05);
  const taxas = bons.map(p => (p.valor_bruto - p.liquido) / p.valor_bruto).sort((a, b) => a - b);
  const mediana = taxas.length >= 6 ? taxas[Math.floor(taxas.length / 2)] : null;
  const out = [];
  const agora = Date.now();
  for (const p of pedidos || []) {
    if (!(p.valor_bruto > 0) || !p.pedido_id) continue;
    const idade = p.criado_em ? (agora - Date.parse(p.criado_em)) / 864e5 : 0;
    let motivo = null;
    if (p.liquido != null && p.liquido > p.valor_bruto + 1) motivo = `Repasse de R$ ${r2(p.liquido)} maior que a venda de R$ ${r2(p.valor_bruto)}.`;
    else if (p.liquido == null && idade >= 7) motivo = 'Pedido com mais de 7 dias ainda sem repasse registrado.';
    else if (mediana != null && p.liquido != null && p.valor_bruto >= 80) {
      const t = (p.valor_bruto - p.liquido) / p.valor_bruto;
      if (Math.abs(t - mediana) >= 0.15) motivo = `Taxa de ${Math.round(t * 100)}% contra a mediana de ${Math.round(mediana * 100)}% desta amostra.`;
    }
    if (!motivo) continue;
    out.push(baseAcao({ agente: 'financeiro', tipo: 'conferir_repasse', escalar: true, sem_api: true, marketplace: p.marketplace, conta_id: p.conta_id, chave: `fin:${p.pedido_id}`, rotulo: p.pedido_id, motivo: `${motivo} Não abro disputa sozinho.`, antes: { bruto: r2(p.valor_bruto), liquido: p.liquido == null ? null : r2(p.liquido) } }));
  }
  return out.slice(0, 8);
}

function proporSac(item, politica) {
  if (politica?.agente_sac !== true) return null;
  const tri = triagemSac(item.pergunta);
  const base = { agente: 'sac', marketplace: item.marketplace || 'ml', conta_id: item.conta, item_id: item.item_id || null, rotulo: item.produto || 'Pergunta', chave: `sac:${item.ref}`, antes: { pergunta: String(item.pergunta || '').slice(0, 500) } };
  if (tri.acao === 'escalar' || item.acaoIa === 'humano') return baseAcao({ ...base, tipo: 'escalar_sac', escalar: true, sem_api: true, motivo: item.motivoIa || tri.motivo, depois: { rascunho: item.rascunho || null } });
  if (item.acaoIa !== 'responder' || !item.texto) return null;
  return baseAcao({ ...base, tipo: 'responder', motivo: 'Dúvida simples, respondida só com os dados do anúncio.', depois: { texto: item.texto }, payload: { acao: item.envio?.tipo === 'ml_mensagem' ? 'ml_messages_send' : 'ml_answer_question', params: item.envio?.tipo === 'ml_mensagem' ? { meliUserId: item.conta, pack_id: item.envio.pack_id, buyer_id: item.envio.buyer_id, text: item.texto } : { meliUserId: item.conta, question_id: item.envio.question_id, text: item.texto } } });
}

function deAdman(a, conta, dia, extra = {}) {
  return baseAcao({
    agente: 'ads_ml', tipo: a.acao, marketplace: 'ml', conta_id: conta, rotulo: a.campanha || a.nome || a.entidade,
    chave: `adsml:${conta}:${a.entidade}:${a.acao}:${dia}`, motivo: a.motivo,
    antes: { valor: a.antes }, depois: { valor: a.depois },
    payload: { acao: 'adman', adman: { acao: a.acao, campaign_id: a.campaign_id, adgroup_id: a.adgroup_id || null, antes: a.antes, depois: a.depois }, itens: extra.itens || [], tacos: extra.tacos ?? null, teto: extra.teto ?? null },
    rollback: { acao: 'adman', adman: { acao: a.acao, campaign_id: a.campaign_id, adgroup_id: a.adgroup_id || null, antes: a.depois, depois: a.antes, desfazer: true } },
  });
}

function rollbackShopee(conta, titulo, dados) {
  const id = Number(dados?.campaign_id);
  if (!Number.isFinite(id)) return null;
  const t = String(titulo || '');
  if (dados?.roas_de != null && dados?.roas_para != null) return { acao: 'shopee_ads_roi_target', params: { shopId: conta, campaign_id: id, roas_target: Number(dados.roas_de) } };
  if (dados?.budget_de != null && dados?.budget_para != null) return { acao: 'shopee_ads_edit_campaign', params: { edit_action: 'change_budget', budget: Number(dados.budget_de), shopId: conta, campaign_id: id, params: { campaign_id: id, budget: Number(dados.budget_de), edit_action: 'change_budget', reference_id: `glr-desfazer-${id}` } } };
  if (/pausad/i.test(t)) return { acao: 'shopee_ads_resume_campaign', params: { shopId: conta, campaign_id: id } };
  if (/retomad/i.test(t)) return { acao: 'shopee_ads_pause_campaign', params: { shopId: conta, campaign_id: id } };
  return null;
}

function espelhoShopee({ conta, clienteId, clienteNome, titulo, dados, dia }) {
  const rollback = rollbackShopee(conta, titulo, dados);
  const tipo = dados?.roas_para != null ? 'roas' : dados?.budget_para != null ? 'orcamento' : /pausad/i.test(titulo) ? 'pausar' : /retomad/i.test(titulo) ? 'retomar' : 'ads';
  return baseAcao({
    agente: 'ads_shopee', tipo, marketplace: 'shopee', conta_id: String(conta), cliente_id: clienteId, cliente_nome: clienteNome,
    rotulo: String(titulo || '').replace(/^Campanha |^Orçamento ajustado — |^Meta de ROAS ajustada — /, '').slice(0, 120),
    chave: `adssh:${conta}:${dados.campaign_id}:${tipo}:${dia}:${dados.roas_para ?? ''}:${dados.budget_para ?? ''}`,
    motivo: 'Executada pelo agente de ADS Shopee que já opera. Registrada aqui para consulta e desfazer.',
    antes: { valor: dados.roas_de ?? dados.budget_de ?? null }, depois: { valor: dados.roas_para ?? dados.budget_para ?? null },
    payload: { acao: 'espelho' }, rollback, forcarStatus: 'executada', origem: 'espelho_ads',
  });
}

function deveRodar(agente, hora, feito) {
  if (agente === 'estoque') return true;
  if (agente === 'sac') return hora >= 8 && hora <= 22;
  if (feito) return false;
  if (agente === 'ads_ml') return hora >= 9;
  if (agente === 'resumo') return hora >= 18;
  return true;
}

function textoResumo(acoes, dia) {
  const n = st => acoes.filter(a => a.status === st && a.tipo !== 'resumo').length;
  return `Resumo de ${dia}: ${n('executada')} executadas, ${n('dry_run')} em simulação, ${n('escalada')} com uma pessoa, ${n('erro')} com erro e ${n('bloqueada')} bloqueadas. Isto registra o dia; não substitui as ações.`;
}

function estimarUsdIa(u = {}) {
  const usd = (Number(u.entrada || 0) * 3 + Number(u.saida || 0) * 15 + Number(u.cache_leitura || 0) * 0.3 + Number(u.cache_escrita || 0) * 3.75) / 1e6;
  return Math.round(usd * 100) / 100;
}

function calcularRoi({ baseline, atual, ia }) {
  const roas = (g, v) => g > 0 && v != null ? Math.round(v / g * 100) / 100 : null;
  const delta = (a, b) => a > 0 && b != null ? Math.round((b - a) / a * 1000) / 10 : null;
  return {
    vendas_var_pct: delta(baseline?.vendas, atual?.vendas),
    vendas_base: baseline?.vendas ?? null, vendas_atual: atual?.vendas ?? null,
    repasse_base: baseline?.repasse ?? null, repasse_atual: atual?.repasse ?? null,
    margem_base: baseline?.margem ?? null, margem_atual: atual?.margem ?? null,
    cobertura_margem: atual?.cobertura ?? null,
    roas_base: roas(baseline?.gasto_ads, baseline?.gmv_ads), roas_atual: roas(atual?.gasto_ads, atual?.gmv_ads),
    ia_tokens: Number(ia?.tokens || 0), ia_usd_estimado: estimarUsdIa(ia),
  };
}

function normalizarCustos(linhas) {
  const out = [], vistos = new Set();
  for (const l of linhas || []) {
    const custo = typeof l.custo === 'number' ? l.custo : Number.NaN;
    if (!(custo >= 0) || custo > 1e7) continue;
    const sku = String(l.sku || '').trim().slice(0, 80);
    const item_id = String(l.item_id || '').trim().slice(0, 40);
    if (!sku && !item_id) continue;
    const k = `${item_id}|${sku.toUpperCase()}`;
    if (vistos.has(k)) continue;
    vistos.add(k);
    out.push({ sku, item_id, titulo: String(l.titulo || '').trim().slice(0, 180), custo: Math.round(custo * 10000) / 10000, marketplace: String(l.marketplace || '').slice(0, 20) });
  }
  return out.slice(0, 2000);
}

function validarPatch(patch) {
  const out = {};
  if (!patch || typeof patch !== 'object') return { ok: false, erro: 'Dados inválidos.' };
  for (const [k, v] of Object.entries(patch)) {
    if (k === 'piloto_inicio') {
      if (v == null || v === '') { out[k] = null; continue; }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v))) return { ok: false, erro: 'Data do piloto inválida.' };
      out[k] = String(v); continue;
    }
    if (['ativo', 'dry_run', 'kill_switch', ...AGENTES.map(a => a.campo)].includes(k)) {
      if (typeof v !== 'boolean') return { ok: false, erro: `Valor inválido em ${k}.` };
      out[k] = v; continue;
    }
    const lim = LIMITES[k];
    if (!lim) return { ok: false, erro: `Campo não editável: ${k}.` };
    const n = Number(v);
    if (!Number.isFinite(n) || n < lim.min || n > lim.max) return { ok: false, erro: `${k} precisa ficar entre ${lim.min} e ${lim.max}.` };
    out[k] = n;
  }
  return { ok: true, patch: out };
}

function pausadosAbertos(acoes) {
  const map = new Set();
  for (const a of [...(acoes || [])].sort((x, y) => String(x.criado_em).localeCompare(String(y.criado_em)))) {
    if (a.tipo === 'pausar_anuncio' && a.status === 'executada' && a.item_id) map.add(String(a.item_id));
    if ((a.tipo === 'reativar_anuncio' && a.status === 'executada') || (a.tipo === 'pausar_anuncio' && a.status === 'desfeita')) map.delete(String(a.item_id));
  }
  return map;
}

module.exports = {
  AGENTES, LIMITES, SENSIVEL, partesBRT, variacaoPct, normalizarMkt, contasDoCliente, custoDe, margemNo, precoParaMargem,
  chamadaPreco, pausaDe, validarAnuncio, tituloSeguro, triagemSac, classificar, estourouLimite, proporPrecos, proporOfertas,
  proporConcorrencia, proporEstoque, proporMix, proporExpansao, proporReputacao, proporFotos, proporFinanceiro, proporSac,
  deAdman, rollbackShopee, espelhoShopee, deveRodar, textoResumo, estimarUsdIa, calcularRoi, normalizarCustos, validarPatch, pausadosAbertos,
};
