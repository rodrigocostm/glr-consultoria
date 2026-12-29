// ============================================================
// GLR Consultoria — Agentes de Estoque e de Margem por produto
// ------------------------------------------------------------
// Rodam dentro do sincronizador (a cada 3 h e sempre antes da revisão das
// 07:00) e publicam o "mural de avisos" que os agentes de ADS leem antes de
// decidir: glr_sync_estado, recurso 'sinais', um registro por loja.
//
// Estoque — produtos que venderam nos últimos 30 dias:
//   venda/dia (últimos 14 dias; com pouca venda, 30 dias) × estoque atual do
//   anúncio (ML: get_items; Shopee: get_item_base_info) = dias de cobertura.
//   zerado (sem estoque) · critico (≤ 7 dias) · baixo (≤ 15 dias) · ok.
// Margem — mesma base de pedidos:
//   preço médio × (líquido/bruto do marketplace) − custo do cadastro − imposto
//   da conta = margem antes do ADS. Ela é o ACOS de equilíbrio (gastar mais que
//   isso em ADS dá prejuízo); o ACOS alvo deixa uma margem mínima de lucro.
//   Líquido/bruto: do próprio produto quando há pedidos com repasse; senão a
//   média da conta; senão (ML) a tarifa de venda do pedido (sem frete).
// Arquivo com "_" na frente: não vira rota na Vercel.
// ============================================================

const MARGEM_MINIMA_PADRAO = 5; // % de lucro que o ADS deve preservar (ACOS alvo = margem − isto)
const MAX_PRODUTOS = 200;       // os que mais vendem; o resto não muda decisão de ADS

const { custoDoItem } = require('./_vendas-prejuizo'); // mesma regra de custo de Vendas e Produtos

const r1 = v => Math.round(v * 10) / 10;
const r2 = v => Math.round(v * 100) / 100;

async function lerPedidos(sbSelect, mkt, conta, desdeIso) {
  const rows = [];
  for (let off = 0; off < 10000; off += 1000) {
    const lote = await sbSelect('glr_pedidos', `marketplace=eq.${mkt}&conta_id=eq.${encodeURIComponent(conta)}&situacao=eq.valido&criado_em=gte.${encodeURIComponent(desdeIso)}&select=criado_em,valor_bruto,liquido,taxas,itens,status_original&order=criado_em.desc,pedido_id.desc&limit=1000&offset=${off}`).catch(() => []);
    rows.push(...lote);
    if (lote.length < 1000) break;
  }
  return rows;
}

// Estoque atual dos anúncios (lotes de 20 no ML, 50 na Shopee)
async function lerEstoque(mcpCall, apiKey, mkt, conta, ids, prazo) {
  const out = {};
  if (mkt === 'ml') {
    for (let i = 0; i < ids.length && Date.now() < prazo; i += 20) {
      const r = await mcpCall(apiKey, 'get_items', { meliUserId: conta, ids: ids.slice(i, i + 20), attributes: 'id,title,price,available_quantity,status,variations' }).catch(() => null);
      const lista = r?.data?.items || r?.items || (Array.isArray(r?.data) ? r.data : []) || [];
      for (const x of lista) {
        const b = x?.body || x; if (!b?.id) continue;
        const vars = Array.isArray(b.variations) ? b.variations : [];
        out[String(b.id)] = { e: parseInt(b.available_quantity) || 0, st: b.status || '', vz: vars.filter(v => !(parseInt(v.available_quantity) > 0)).length, vt: vars.length };
      }
    }
  } else if (mkt === 'shopee') {
    for (let i = 0; i < ids.length && Date.now() < prazo; i += 50) {
      const r = await mcpCall(apiKey, 'shopee_get_items_batch', { shopId: conta, item_id_list: ids.slice(i, i + 50).map(Number) }).catch(() => null);
      for (const d of (r?.data?.response?.item_list || r?.response?.item_list || [])) {
        const modelos = Array.isArray(d.models) ? d.models : [];
        const estModelo = m => parseInt(m?.stock_info_v2?.summary_info?.total_available_stock) || 0;
        const e = d.total_stock != null ? parseInt(d.total_stock) || 0
          : d.stock_info_v2?.summary_info ? parseInt(d.stock_info_v2.summary_info.total_available_stock) || 0
          : modelos.reduce((s, m) => s + estModelo(m), 0);
        out[String(d.item_id)] = { e, st: d.item_status || '', vz: modelos.filter(m => estModelo(m) <= 0).length, vt: modelos.length };
      }
    }
  }
  return out;
}

// Exclui estornos só da referência de precificação. O histórico de pedidos é preservado.
const componentes = ['comissao','taxaServico','frete','afiliado','cupomVendedor','imposto','taxaCartao'];
function amostraShopee(p, total) {
  const t = p.taxas, liq = Number(p.liquido);
  if (!t || !(total > 0 && liq > 0 && liq <= total) || !(Number(p.valor_bruto)>0)) return null;
  if (Object.entries(t.detalhes || {}).some(([k,v]) => /refund|return|chargeback/i.test(k) && Number(v))) return null;
  const valores = componentes.map(k => Number(t[k] || 0));
  if (!valores.every(Number.isFinite) || !(valores[0]+valores[1]>0)) return null;
  const ajuste = total - liq - valores.reduce((a,b)=>a+b,0);
  // Um desconto não explicado pelo detalhamento pode ser um estorno parcial.
  if (Math.abs(ajuste) > 0.02 + 1e-8) return null;
  return { total, liq, valores, estimada: !!t.estimado || p.status_original !== 'COMPLETED' };
}
function acumularTaxa(grupo, amostra, peso, porProduto) {
  if (!amostra || !(peso > 0)) return;
  // Primeiro os concluídos. Para simular a oferta sem cupom, prefira vendas sem cupom do vendedor.
  const prioridade = (amostra.estimada ? 0 : 2) + (porProduto && !amostra.valores[4] ? 1 : 0);
  if (!grupo.ref || prioridade > grupo.ref.prioridade)
    grupo.ref = { prioridade, n:0, total:0, liq:0, estimada:amostra.estimada, valores:componentes.map(()=>0) };
  const r = grupo.ref;
  if (r.prioridade !== prioridade) return;
  r.n++;
  r.total += amostra.total*peso;
  r.liq += amostra.liq*peso;
  amostra.valores.forEach((v,i)=>{ r.valores[i] += v*peso; });
}
function detalheTaxa(r) {
  const partes = {};
  componentes.forEach((k,i)=>{ if (r.valores[i]) partes[k] = r.valores[i]/r.total; });
  return { n:r.n, estimada:r.estimada, partes };
}

// Custo de hoje do produto, pela mesma regra de Vendas (catálogo, custo a partir
// de uma data e custo por variação lançado no portal). Produto com variações de
// custo diferente: média pelo que vendeu de cada uma. Falta custo de alguma
// variação vendida: null (margem desconhecida, nunca chutada).
function custoDoProduto(ctx, mkt, conta, id, nome, vendidos, agora = Date.now()) {
  const p = { marketplace: mkt, conta_id: conta, criado_em: new Date(agora).toISOString() };
  const direto = custoDoItem(p, { item_id: id, nome }, ctx);
  if (direto != null) return direto;
  let soma = 0, qtd = 0;
  for (const { i, q } of vendidos || []) {
    const c = custoDoItem(p, { ...i, item_id: id, nome: i.nome || nome }, ctx);
    if (c == null) return null;
    soma += c * q; qtd += q;
  }
  return qtd > 0 ? r2(soma / qtd) : null;
}
function margemDe(preco, razao, custo, aliq, margemMin) {
  if (!(custo > 0) || razao == null || !(preco > 0)) return { m: null, ac: null, aa: null, nm: null };
  const m = r1(((preco * razao) - custo - preco * aliq / 100) / preco * 100);
  const aa = Math.max(0, r1(m - margemMin));      // ACOS alvo (preserva a margem mínima)
  return { m, ac: Math.max(0, m), aa, nm: m <= 0 ? 'negativa' : aa < 3 ? 'apertada' : 'ok' }; // ac: ACOS de equilíbrio
}
// Leitura ao vivo: o mural é refeito a cada 3 h, mas o custo salvo em Produtos
// vale na hora. Item do mural sem custo que já tem custo no cadastro sai com
// custo e margem recalculados (mesma conta do agente, com o repasse e o imposto
// guardados no mural). Não grava nada; o próximo ciclo grava.
function completarCustos(sinais, ctx, mkt, conta) {
  const itens = sinais?.itens || {}, out = {};
  let completados = 0;
  for (const [id, x] of Object.entries(itens)) {
    if (x.c > 0) { out[id] = x; continue; }
    const c = custoDoProduto(ctx, mkt, conta, id, x.n, null);
    if (!(c > 0)) { out[id] = x; continue; }
    out[id] = { ...x, c, ...margemDe(x.p, x.rz, c, parseFloat(sinais.aliquota) || 0, parseFloat(sinais.margem_minima) || MARGEM_MINIMA_PADRAO), cAoVivo: true };
    completados++;
  }
  return completados ? { ...sinais, itens: out, custos_ao_vivo: completados } : sinais;
}

// Cadastro de custos para a leitura ao vivo (guardado 60 s para várias
// ferramentas da mesma conversa não lerem de novo). null = não leu.
let _custos = null;
async function lerCustosAoVivo(sbSelect, agora = Date.now()) {
  if (_custos && agora - _custos.em < 60e3) return _custos.ctx;
  const rows = await sbSelect('glr_storage', 'chave=in.(glr_vendas_custo_catalogo,glr_vendas_custo_historico)&select=chave,dados');
  const d = Object.fromEntries((rows || []).map(r => [r.chave, r.dados]));
  if (!d.glr_vendas_custo_catalogo || typeof d.glr_vendas_custo_catalogo !== 'object') return null;
  const ctx = { catalogo: d.glr_vendas_custo_catalogo, historico: d.glr_vendas_custo_historico || null };
  _custos = { em: agora, ctx };
  return ctx;
}

// ctx: { sbSelect, mcpCall, apiKey, lerStorage, prazo }
async function calcularSinais(ctx, mkt, conta) {
  const { sbSelect, mcpCall, apiKey, lerStorage, prazo } = ctx;
  const agora = Date.now();
  const d30 = new Date(agora - 30 * 864e5).toISOString(), d14 = new Date(agora - 14 * 864e5).toISOString();
  const pedidos = await lerPedidos(sbSelect, mkt, conta, d30);

  // Vendas, receita e repasse por produto (pedido com vários itens: repasse dividido pela receita de cada um)
  const P = new Map(), contaTaxa = {}, shopee = mkt === 'shopee';
  let brutoLiq = 0, liqConta = 0;
  for (const p of pedidos) {
    const itens = (p.itens || []).filter(i => i.item_id);
    const recPed = itens.reduce((s, i) => s + (parseFloat(i.preco) || 0) * (parseInt(i.qtd) || 1), 0) || parseFloat(p.valor_bruto) || 0;
    const amostra = shopee ? amostraShopee(p,recPed) : null;
    acumularTaxa(contaTaxa, amostra, 1, false);
    const pesos = new Map();
    const temLiq = !shopee && p.liquido != null && parseFloat(p.valor_bruto) > 0;
    if (temLiq) { brutoLiq += parseFloat(p.valor_bruto); liqConta += parseFloat(p.liquido); }
    for (const i of itens) {
      const id = String(i.item_id), q = parseInt(i.qtd) || 1, rec = (parseFloat(i.preco) || 0) * q;
      const x = P.get(id) || { id, nome: i.nome || id, u30: 0, u14: 0, rec: 0, recLiq: 0, liq: 0, tarifa: 0, nPed: 0, nLiq: 0, vendidos: [] };
      x.u30 += q; x.rec += rec; x.nPed++;
      x.vendidos.push({ i, q });
      if (p.criado_em >= d14) x.u14 += q;
      if (temLiq && recPed > 0) { x.recLiq += rec; x.liq += parseFloat(p.liquido) * (rec / recPed); x.nLiq++; }
      x.tarifa += (parseFloat(i.tarifa_venda) || 0) * q;
      if (i.nome) x.nome = i.nome;
      P.set(id, x);
      if (amostra) pesos.set(id,(pesos.get(id)||0)+rec/recPed);
    }
    for (const [id,peso] of pesos) acumularTaxa(P.get(id),amostra,peso,true);
  }
  const razaoConta = contaTaxa.ref ? contaTaxa.ref.liq/contaTaxa.ref.total : brutoLiq > 0 ? liqConta / brutoLiq : null;
  const produtos = [...P.values()].sort((a, b) => b.rec - a.rec).slice(0, MAX_PRODUTOS);

  const [catalogo, historico, aliquotas, margensMin] = await Promise.all([
    lerStorage('glr_vendas_custo_catalogo').catch(() => null),
    lerStorage('glr_vendas_custo_historico').catch(() => null),
    lerStorage('glr_aliquotas').catch(() => null),
    lerStorage('glr_margem_minima').catch(() => null),
  ]);
  const aliq = parseFloat((aliquotas || {})[conta]) || 0;
  const margemMin = parseFloat((margensMin || {})[conta]) || MARGEM_MINIMA_PADRAO;
  const estoque = await lerEstoque(mcpCall, apiKey, mkt, conta, produtos.map(p => p.id), Math.min(prazo, Date.now() + 40000));

  const itens = {};
  const resumo = { produtos: produtos.length, zerados: 0, criticos: 0, baixos: 0, negativos: 0, apertados: 0, comCusto: 0, semEstoqueLido: 0 };
  for (const x of produtos) {
    const vd = x.u14 >= 2 ? x.u14 / 14 : x.u30 / 30;
    const es = estoque[x.id];
    const e = es ? es.e : null;
    const dias = e == null ? null : vd > 0 ? e / vd : null;
    const ne = e == null ? null : e <= 0 ? 'zerado' : dias != null && dias <= 7 ? 'critico' : dias != null && dias <= 15 ? 'baixo' : 'ok';
    if (e == null) resumo.semEstoqueLido++;
    else if (ne === 'zerado') resumo.zerados++; else if (ne === 'critico') resumo.criticos++; else if (ne === 'baixo') resumo.baixos++;

    const preco = x.u30 > 0 ? x.rec / x.u30 : 0;
    let razao = null, fonte = null;
    const ref = x.ref || contaTaxa.ref;
    if (shopee && ref) { razao = ref.liq/ref.total; fonte = x.ref ? 'produto' : 'conta'; }
    else if (x.nLiq >= 2 && x.recLiq >= x.rec * 0.3) { razao = x.liq / x.recLiq; fonte = 'produto'; }
    else if (razaoConta != null) { razao = razaoConta; fonte = 'conta'; }
    else if (mkt === 'ml' && x.tarifa > 0 && x.rec > 0) { razao = 1 - x.tarifa / x.rec; fonte = 'tarifa'; }
    const custo = custoDoProduto({ catalogo, historico }, mkt, conta, x.id, x.nome, x.vendidos, agora) || 0;
    const { m, ac, aa, nm } = margemDe(preco, razao, custo, aliq, margemMin);
    if (m != null) {
      resumo.comCusto++;
      if (nm === 'negativa') resumo.negativos++; else if (nm === 'apertada') resumo.apertados++;
    }
    itens[x.id] = {
      n: String(x.nome).slice(0, 90), p: r2(preco), u30: x.u30, u14: x.u14, vd: r2(vd),
      e, st: es?.st || null, vz: es?.vz || 0, vt: es?.vt || 0, d: dias == null ? null : r1(dias), ne,
      c: custo || null, ...(ref ? { taxaRef: detalheTaxa(ref) } : {}),
      rz: razao == null ? null : shopee ? razao : Math.round(razao * 1000) / 1000, fr: fonte, m, ac, aa, nm,
    };
  }
  // Destaques curtos (o Escritório lê só isto, sem baixar a lista inteira)
  const lista = Object.values(itens);
  const destaques = {
    zerados: lista.filter(i => i.ne === 'zerado').sort((a, b) => b.vd - a.vd).slice(0, 3).map(i => i.n),
    criticos: lista.filter(i => i.ne === 'critico').sort((a, b) => a.d - b.d).slice(0, 3).map(i => ({ n: i.n, d: i.d })),
    negativos: lista.filter(i => i.nm === 'negativa').sort((a, b) => a.m - b.m).slice(0, 3).map(i => ({ n: i.n, m: i.m })),
    apertados: lista.filter(i => i.nm === 'apertada').slice(0, 3).map(i => ({ n: i.n, aa: i.aa })),
  };
  return { em: agora, mkt, conta, dias: 30, aliquota: aliq, destaques, alertas: alertasDe(itens, margemMin), margem_minima: margemMin, razao_conta: razaoConta == null ? null : Math.round(razaoConta * 1000) / 1000, itens, resumo };
}

// ── Alertas para a Caixa de decisões (lista curta; a Caixa não baixa todos os itens) ──
// ruptura: produto que vende e zera em até 15 dias (vale para todos, não só os do ADS)
// prejuizo: margem antes do ADS ≤ 0 (cada venda perde dinheiro)
// margem_baixa: margem positiva, mas abaixo da margem mínima da conta
const MIN_VENDAS_RUPTURA = 3, MIN_VENDAS_PREJUIZO = 2, MIN_VENDAS_MARGEM = 5;
function alertasDe(itens, margemMin) {
  const L = Object.entries(itens || {}).map(([id, i]) => ({ id, ...i }));
  const morto = st => /delete|closed|inactive|banned/i.test(String(st || ''));
  const ruptura = L.filter(i => i.ne && i.ne !== 'ok' && i.u30 >= MIN_VENDAS_RUPTURA && !morto(i.st)
      && (i.ne !== 'zerado' || i.u14 >= 2)                 // zerado que não vende há 2 semanas: produto descontinuado
      && (i.ne !== 'baixo' || (i.vd || 0) * (i.p || 0) >= 30)) // 8–15 dias: só o que pesa no faturamento
    .map(i => ({ t: 'ruptura', id: i.id, n: i.n, e: i.e, d: i.d, ne: i.ne, vd: i.vd, rd: r2((i.vd || 0) * (i.p || 0)) }))
    .sort((a, b) => b.rd - a.rd).slice(0, 8);
  const prejuizo = L.filter(i => i.nm === 'negativa' && i.u30 >= MIN_VENDAS_PREJUIZO)
    .map(i => ({ t: 'prejuizo', id: i.id, n: i.n, m: i.m, p: i.p, u30: i.u30, c: i.c, perda: r2(-(i.m / 100) * i.p * i.u30) }))
    .sort((a, b) => b.perda - a.perda).slice(0, 6);
  const baixa = L.filter(i => i.m != null && i.m > 0 && i.m < margemMin && i.u30 >= MIN_VENDAS_MARGEM)
    .map(i => ({ t: 'margem_baixa', id: i.id, n: i.n, m: i.m, mm: margemMin, p: i.p, u30: i.u30, rec: r2(i.p * i.u30) }))
    .sort((a, b) => b.rec - a.rec).slice(0, 4);
  return [...ruptura, ...prejuizo, ...baixa];
}

// ── Leitura pelos agentes de ADS ──
// sinais: cursor salvo. Devolve o aviso consolidado de uma lista de anúncios
// (campanha da Shopee ou família/variações do ML).
function avisosDe(sinais, ids) {
  const its = (ids || []).map(i => sinais?.itens?.[String(i)]).filter(Boolean);
  if (!its.length) return null;
  const ordem = { zerado: 0, critico: 1, baixo: 2, ok: 3 };
  const comEst = its.filter(i => i.ne);
  // estoque do conjunto: pior caso entre os que vendem mais (o que puxa a campanha)
  const principal = its.slice().sort((a, b) => (b.vd || 0) - (a.vd || 0))[0];
  const todosZerados = comEst.length && comEst.every(i => i.ne === 'zerado');
  const ne = todosZerados ? 'zerado' : principal?.ne || (comEst.sort((a, b) => ordem[a.ne] - ordem[b.ne])[0]?.ne ?? null);
  const comMargem = its.filter(i => i.aa != null);
  const aa = comMargem.length ? Math.min(...comMargem.map(i => i.aa)) : null;
  const m = comMargem.length ? Math.min(...comMargem.map(i => i.m)) : null;
  return { ne, dias: principal?.d ?? null, nome: principal?.n || its[0].n, estoque: principal?.e ?? null, aa, m, promo: its.find(i => i.pr)?.pr || null, rp: its.find(i => i.rp)?.rp || null, qa: its.find(i => i.qa)?.qa || null, nm: m == null ? null : m <= 0 ? 'negativa' : aa < 3 ? 'apertada' : 'ok' };
}


// Antes de pausar por estoque no piloto Zion, confirme o lote inteiro na Shopee.
// Não converte ausência, formato inesperado ou saldo contraditório em zero.
async function confirmarZeradosShopee(mcpCall, apiKey, shopId, itemIds) {
  const ids = Array.isArray(itemIds) ? [...new Set(itemIds.map(String))] : [];
  const falha = motivo => ({ ok: false, motivo, produtos: ids.length });
  if (!ids.length || ids.length > 50 || !ids.every(id => /^\d+$/.test(id) && Number.isSafeInteger(Number(id)) && Number(id) > 0))
    return falha('lista de produtos da campanha incompleta ou indisponível');
  const q = v => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v
    : typeof v === 'string' && /^\d+$/.test(v) && Number.isSafeInteger(Number(v)) ? Number(v) : null;
  let result;
  try { result = await mcpCall(apiKey, 'shopee_get_items_batch', { shopId, item_id_list: ids.map(Number) }); }
  catch (_) { return falha('não foi possível conferir o estoque na Shopee'); }
  if (result?.error || result?.data?.error) return falha('não foi possível conferir o estoque na Shopee');
  const items = result?.data?.response?.item_list ?? result?.response?.item_list;
  if (!Array.isArray(items)) return falha('a Shopee não retornou o estoque dos produtos');
  for (const id of ids) {
    const rows = items.filter(it => String(it?.item_id) === id);
    if (rows.length !== 1) return falha('faltou confirmar o estoque de pelo menos um produto');
    const row = rows[0];
    const totais = [q(row.total_stock), q(row.stock_info_v2?.summary_info?.total_available_stock)].filter(n => n != null);
    const modelos = Array.isArray(row.models) ? row.models.map(m => q(m?.stock_info_v2?.summary_info?.total_available_stock)) : [];
    if (totais.some(n => n > 0) || modelos.some(n => n > 0)) return falha('há produto ou variação com estoque disponível');
    if (modelos.some(n => n == null) || (!totais.length && !modelos.length)) return falha('a leitura de estoque está incompleta');
  }
  return { ok: true, produtos: ids.length };
}

module.exports = { calcularSinais, custoDoProduto, margemDe, completarCustos, lerCustosAoVivo, avisosDe, confirmarZeradosShopee, alertasDe, MARGEM_MINIMA_PADRAO };
