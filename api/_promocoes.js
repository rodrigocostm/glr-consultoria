// ============================================================
// GLR Consultoria — Agente de Promoções
// ------------------------------------------------------------
// Roda 1x por dia por loja (sincronizador, depois das 06:00), em cima do mural
// de Estoque e Margem (recurso 'sinais'), e grava o seu resultado em
// glr_sync_estado, recurso 'promocoes':
//  • Mercado Livre: para os produtos que mais vendem (com custo cadastrado),
//    lê as promoções em que o anúncio pode entrar (ml_item_promotions) e
//    escolhe a de menor preço que ainda deixa a margem mínima de lucro. Em
//    campanha co-participada (SMART etc.) o vendedor recebe o preço + a parte
//    que o ML banca — é sobre esse valor que a margem é calculada.
//  • Shopee: identifica quem já está com desconto (margem no preço atual) e
//    sugere desconto para estoque parado (mais de 60 dias) com margem de sobra.
// Colaboração: não sugere promoção para produto que acaba em até 10 dias
// (agente de Estoque), dá prioridade a estoque parado, e publica o ACOS alvo no
// preço da promoção — os agentes de ADS usam esse teto enquanto ela durar.
// A margem é ESTIMADA com o repasse médio do produto (o agente de Margem); o
// valor exato (tarifa e frete do preço novo) aparece na Central de Promoções.
// Arquivo com "_" na frente: não vira rota na Vercel.
// ============================================================

const {piso}=require('./_gestor-ia-margem-zion');
const PN=require('./_produto-novo');
const MAX_ITENS_ML = 60;
const ESTOQUE_PARADO_DIAS = 60;
const DESCONTO_MAX_SUGERIDO = 15; // Shopee: desconto sugerido para girar estoque parado
const FOLGA_ADS = 3;              // a promoção precisa deixar pelo menos 3 pontos de ACOS para o ADS (senão o ADS para)
const FOLGA_ADS_MAX = 40;         // teto da reserva de ADS (loja que gasta e quase não vende)
// Reserva de ADS da promoção: o ADS real da loja (TACOS dos últimos 30 dias) quando o
// cliente tem regras dos agentes; sem isso, os 3 pontos de sempre.
// Cliente com margem ideal (do gestor ou automática): a promoção não desce a margem abaixo dela + ADS,
// para não desfazer o que o agente de preço sobe. Sem ela, vale a mínima das Regras.
const baseDe = (sinais, mMin) => Math.max(mMin, Number.isFinite(Number(sinais?.margem_alvo)) && sinais?.margem_alvo != null ? Number(sinais.margem_alvo) : mMin);
const folgaDe = sinais => Math.max(FOLGA_ADS, Math.min(FOLGA_ADS_MAX, Number(sinais?.folga_ads) || 0));
// Teto de desconto das Regras do cliente (null = sem teto)
const tetoDe = sinais => { const v = Number(sinais?.desconto_max); return sinais?.desconto_max != null && Number.isFinite(v) && v > 0 ? v : null; };
const r1 = v => Math.round(v * 10) / 10, r2 = v => Math.round(v * 100) / 100;
// promoção que o comprador paga: com duas em vigor (ex.: campanha do ML e desconto
// próprio) o ML cobra a de menor preço
function emVigor(promos) { return promos.filter(p => p.status === 'started' && parseFloat(p.price) > 0).sort((a, b) => parseFloat(a.price) - parseFloat(b.price))[0] || null; }
const TIPO = { LIGHTNING: 'Relâmpago', SMART_LIGHTNING: 'Relâmpago', PRICE_DISCOUNT: 'Desconto próprio', DEAL: 'Campanha do ML', SELLER_CAMPAIGN: 'Campanha própria', SMART: 'Campanha co-participada', PRICE_MATCHING: 'Preço competitivo', DOD: 'Oferta do dia', MARKETPLACE_CAMPAIGN: 'Campanha do ML', UNHEALTHY_STOCK: 'Estoque parado', VOLUME: 'Desconto por volume', PRE_NEGOTIATED: 'Pré-negociada' };
const PRECO_FIXO = new Set(['SMART', 'SMART_LIGHTNING', 'PRICE_MATCHING', 'PRE_NEGOTIATED', 'UNHEALTHY_STOCK']); // preço definido pelo ML

// margem (%) antes do ADS num preço recebido pelo vendedor, com o repasse/custo/imposto do produto
const margemNo = (x, recebido, aliq) => recebido > 0 && x.rz != null && x.c ? r1((recebido * x.rz - x.c - recebido * aliq / 100) / recebido * 100) : null;
// menor preço que ainda deixa a margem m (%)
const precoParaMargem = (x, m, aliq) => { const den = x.rz - aliq / 100 - m / 100; return den > 0 && x.c ? Math.ceil(x.c / den * 100) / 100 : null; };

async function mapLimit(lista, lim, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(lim, lista.length) }, async () => { while (i < lista.length) { const k = i++; await fn(lista[k], k); } }));
}

async function promocoesML(ctx, conta, sinais) {
  const { mcpCall, apiKey, prazo } = ctx;
  const aliq = sinais.aliquota || 0, mMin = sinais.margem_minima ?? 5, folga = folgaDe(sinais), dMax = tetoDe(sinais);
  const mAlvo = baseDe(sinais, mMin); // margem ideal do cliente, quando houver; senão a mínima
  const base = Object.entries(sinais.itens || {}).map(([id, x]) => ({ id, ...x }))
    .filter(x => x.c && x.rz != null && x.ne !== 'zerado')
    .sort((a, b) => ((b.d ?? 0) >= ESTOQUE_PARADO_DIAS) - ((a.d ?? 0) >= ESTOQUE_PARADO_DIAS) || b.vd * b.p - a.vd * a.p)
    .slice(0, MAX_ITENS_ML);
  const itens = {}, colab = [];
  await mapLimit(base, 4, async x => {
    if (Date.now() > prazo) return;
    const r = await mcpCall(apiKey, 'ml_item_promotions', { meliUserId: conta, item_id: x.id }).catch(() => null);
    const promos = r?.data?.items || r?.items || (Array.isArray(r?.data) ? r.data : []);
    if (!Array.isArray(promos)) return;
    const parado = (x.d ?? 0) >= ESTOQUE_PARADO_DIAS;
    const acabando = x.ne === 'critico' || (x.d != null && x.d <= 10);
    const original = x.p;
    // em vigor
    const ativa = emVigor(promos);
    let emPromo = null;
    if (ativa) {
      const preco = parseFloat(ativa.price), meli = (parseFloat(ativa.meli_percentage) || 0) * (parseFloat(ativa.original_price) || original) / 100;
      const m = margemNo(x, preco + meli, aliq);
      emPromo = { tipo: TIPO[ativa.type] || ativa.type, nome: ativa.name || '', preco: r2(preco), recebido: r2(preco + meli), m, aa: m == null ? null : Math.max(0, r1(m - (sinais.margem_minima_ads ?? mMin))), fim: ativa.finish_date || null };
    }
    // candidatas que cabem na margem
    const opcoes = [];
    for (const p of promos.filter(p => p.status === 'candidate')) {
      if (/COUPON/.test(p.type)) continue; // cupom não muda o preço do anúncio
      const orig = parseFloat(p.original_price) || original;
      const meli = (parseFloat(p.meli_percentage) || 0) * orig / 100;
      let preco;
      // menor preço que o teto de desconto do cliente aceita (0 = sem teto)
      const pisoTeto = dMax != null && orig > 0 ? Math.ceil(orig * (1 - dMax / 100) * 100) / 100 : 0;
      if (PRECO_FIXO.has(p.type) && parseFloat(p.price) > 0) {
        preco = parseFloat(p.price);
        if (preco < pisoTeto - 0.01) continue;               // preço do ML passa do teto de desconto
      } else {
        const min = parseFloat(p.min_discounted_price) || 0, max = parseFloat(p.max_discounted_price) || 0;
        if (!max) continue;
        const alvo = precoParaMargem(x, mAlvo + folga, aliq);
        if (alvo == null || alvo > max) continue;            // nem o menor desconto permitido deixa a margem mínima
        if (pisoTeto > max) continue;                        // o menor desconto que o ML aceita já passa do teto
        const sug = parseFloat(p.suggested_discounted_price) || max;
        // estoque parado vai ao maior desconto que a margem e o teto deixam, em vez de ser descartado
        preco = Math.min(max, Math.max(min, alvo, pisoTeto, parado ? alvo : Math.min(sug, max)));
      }
      if (/LIGHTNING/.test(p.type) && p.stock?.min && (x.e == null || x.e < p.stock.min)) continue; // relâmpago pede estoque mínimo
      const recebido = preco + meli, m = margemNo(x, recebido, aliq);
      if (m == null || m < mAlvo + folga - 0.05) continue;
      opcoes.push({ id: p.id || null, ref: p.ref_id || null, tipo: p.type, rot: TIPO[p.type] || p.type, nome: p.name || '', preco: r2(preco), recebido: r2(recebido),
        desconto: orig > 0 ? r1((1 - preco / orig) * 100) : null, m, aa: Math.max(0, r1(m - (sinais.margem_minima_ads ?? mMin))), fim: p.finish_date || null, ini: p.start_date || null });
    }
    // a mais competitiva que ainda deixa a margem: menor preço ao comprador
    opcoes.sort((a, b) => a.preco - b.preco);
    const melhor = opcoes[0] || null;
    if (melhor && acabando) colab.push({ de: 'estoque', texto: `não sugeri promoção para "${x.n.slice(0, 50)}": acaba em ~${Math.round(x.d)} dia(s)` });
    itens[x.id] = { n: x.n, p: original, e: x.e, d: x.d, parado, emPromo, opcoes: opcoes.slice(0, 4), melhor: acabando || emPromo ? null : melhor, motivo: melhor ? (parado ? 'estoque parado' : 'cabe na margem') : null };
  });
  return { itens, colab };
}

async function promocoesShopee(ctx, conta, sinais, novos = null) {
  const { mcpCall, apiKey, prazo } = ctx;
  const aliq = sinais.aliquota || 0, mMin = sinais.margem_minima ?? 5, folga = folgaDe(sinais), dMax = tetoDe(sinais);
  const mAlvo = baseDe(sinais, mMin); // margem ideal do cliente, quando houver; senão a mínima
  const base = Object.entries(sinais.itens || {}).map(([id, x]) => ({ id, ...x })).filter(x => x.rz != null).sort((a, b) => b.vd * b.p - a.vd * a.p).slice(0, 100);
  const itens = {}, colab = [];
  for (let i = 0; i < base.length && Date.now() < prazo; i += 50) {
    const lote = base.slice(i, i + 50);
    const r = await mcpCall(apiKey, 'shopee_get_items_batch', { shopId: conta, item_id_list: lote.map(x => Number(x.id)) }).catch(() => null);
    const det = new Map((r?.data?.response?.item_list || r?.response?.item_list || []).map(d => [String(d.item_id), d]));
    for (const x of lote) {
      const d = det.get(x.id); if (!d) continue;
      const pi = d.price_info?.[0] || d.models?.[0]?.price_info?.[0] || {};
      const atual = parseFloat(pi.current_price) || 0, orig = parseFloat(pi.original_price) || atual;
      const emDesconto = d.has_promotion || (d.models || []).some(m => m.has_promotion) || (orig > 0 && atual < orig - 0.01);
      const parado = (x.d ?? 0) >= ESTOQUE_PARADO_DIAS;
      let emPromo = null, melhor = null;
      if (emDesconto && atual > 0) {
        const m = margemNo(x, atual, aliq);
        emPromo = { tipo: 'Desconto da loja', nome: '', preco: r2(atual), recebido: r2(atual), m, aa: m == null ? null : Math.max(0, r1(m - (sinais.margem_minima_ads ?? mMin))), desconto: orig > 0 ? r1((1 - atual / orig) * 100) : null };
      } else if (parado && x.c && atual > 0 && x.fr === 'produto' && x.taxaRef && !x.taxaRef.estimada) {
        const piso = precoParaMargem(x, mAlvo + folga, aliq);
        if (piso != null && piso < atual) {
          const desc = Math.min(DESCONTO_MAX_SUGERIDO, dMax ?? Infinity, Math.floor((1 - piso / atual) * 100));
          if (desc >= 5) {
            const preco = r2(atual * (1 - desc / 100)), m = margemNo(x, preco, aliq);
            melhor = { tipo: 'SHOPEE_DISCOUNT', rot: 'Desconto da loja', preco, recebido: preco, desconto: desc, m, aa: Math.max(0, r1(m - (sinais.margem_minima_ads ?? mMin))) };
          }
        }
      }
      itens[x.id] = { n: x.n, p: r2(atual || x.p), e: x.e, d: x.d, parado, emPromo, opcoes: melhor ? [melhor] : [], melhor, motivo: melhor ? 'estoque parado' : null };
    }
  }
  if (novos?.anuncios?.size) await novosShopee(ctx, conta, sinais, novos, itens);
  return { itens, colab };
}

// Produto novo (api/_produto-novo.js): anúncios cadastrados em Produtos, com custo,
// que o mural não lista ou que venderam menos de 3 em 30 dias. Desconto de entrada
// estimado pela tabela da Shopee 2026. Só sem variação e sem desconto em vigor.
async function novosShopee(ctx, conta, sinais, novos, itens) {
  const { mcpCall, apiKey, prazo } = ctx, aliq = sinais.aliquota || 0, mMin = sinais.margem_minima ?? 5, agora = Date.now();
  const ids = [...novos.anuncios.keys()].filter(id => !itens[id]?.melhor && !(itens[id]?.emPromo?.desconto > 0) && (sinais.itens?.[id]?.u30 || 0) < PN.NOVO.maxVendas30).slice(0, 100);
  for (let i = 0; i < ids.length && Date.now() < prazo; i += 50) {
    const r = await mcpCall(apiKey, 'shopee_get_items_batch', { shopId: conta, item_id_list: ids.slice(i, i + 50).map(Number) }).catch(() => null);
    for (const d of (r?.data?.response?.item_list || r?.response?.item_list || [])) {
      const id = String(d.item_id), a = novos.anuncios.get(id), s = sinais.itens?.[id], u30 = s?.u30 || 0;
      if (!a || !PN.ehNovo(d, u30, agora)) continue;
      const pi = d.price_info?.[0] || {}, atual = parseFloat(pi.current_price) || 0, orig = parseFloat(pi.original_price) || atual;
      if (!(atual > 0) || atual < orig - 0.01) continue; // já com desconto de verdade
      const op = PN.descontoEntrada({ preco: atual, custo: a.custo, aliq, margemMin: mMin, descontoMax: novos.descontoMax });
      const melhor = op ? { tipo: 'SHOPEE_DISCOUNT', rot: 'Desconto de entrada', preco: op.preco, recebido: op.preco, desconto: op.desconto, m: op.m, novo: true, taxa: 'tabela', aa: Math.max(0, r1(op.m - (sinais.margem_minima_ads ?? mMin))) } : null;
      itens[id] = { n: String(d.item_name || a.nome).slice(0, 90), p: r2(atual), e: Number(d.stock_info_v2?.summary_info?.total_available_stock) || 0, d: s?.d ?? null, parado: false,
        novo: true, c: a.custo, u30, criado: Number(d.create_time) * 1000, m: PN.margemTabela(atual, a.custo, aliq), emPromo: null, opcoes: melhor ? [melhor] : [], melhor,
        motivo: melhor ? 'produto novo' : 'produto novo sem folga de margem para desconto' };
    }
  }
}

// ctx: { mcpCall, apiKey, prazo }; sinais: cursor do agente de Estoque/Margem
// opcoes.margemMin: margem mínima das Regras do cliente (_margem-politica); sem ela, o piso de antes
// opcoes.novos: { anuncios: Map(id -> { custo, nome }), descontoMax } para a regra de produto novo (Shopee)
// opcoes.descontoMax: teto de desconto das Regras do cliente; a promoção fica no teto em vez de ser descartada
// opcoes.margemIdeal: margem ideal do cliente; a promoção para nela + ADS em vez da mínima + ADS
// opcoes.folgaAds: TACOS real da loja (%), reservado para o ADS acima da margem mínima (mínimo 3 pontos)
async function calcularPromocoes(ctx, mkt, conta, sinais, opcoes = {}) {
  const regra = opcoes.margemMin != null && Number.isFinite(Number(opcoes.margemMin)) ? Number(opcoes.margemMin) : null;
  sinais={...sinais,margem_minima_ads:sinais?.margem_minima??5,margem_minima:regra??piso(mkt,conta,sinais?.margem_minima),desconto_max:opcoes.descontoMax??null,folga_ads:opcoes.folgaAds??null,margem_alvo:opcoes.margemIdeal??null};
  const { itens, colab } = mkt === 'ml' ? await promocoesML(ctx, conta, sinais) : await promocoesShopee(ctx, conta, sinais, opcoes.novos || null);
  const lista = Object.entries(itens).map(([id, x]) => ({ id, ...x }));
  const mMin = sinais.margem_minima ?? 5;
  const sugeridas = lista.filter(x => x.melhor).sort((a, b) => (b.parado - a.parado) || (b.melhor.m - a.melhor.m));
  const resumo = {
    analisados: lista.length, sugeridas: sugeridas.length, emPromo: lista.filter(x => x.emPromo).length, novos: lista.filter(x => x.novo).length,
    parados: sugeridas.filter(x => x.parado).length, promoApertada: lista.filter(x => x.emPromo && x.emPromo.m != null && x.emPromo.m < mMin).length,
  };
  const destaques = {
    sugeridas: sugeridas.slice(0, 3).map(x => ({ n: x.n, rot: x.melhor.rot, desconto: x.melhor.desconto, m: x.melhor.m })),
    apertadas: lista.filter(x => x.emPromo?.m != null && x.emPromo.m < mMin).slice(0, 3).map(x => ({ n: x.n, m: x.emPromo.m })),
  };
  return { em: Date.now(), dia: new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10), mkt, conta, margem_minima: mMin, folga_ads: folgaDe(sinais), desconto_max: tetoDe(sinais), itens, resumo, destaques, colab };
}

// TACOS (%) da loja nos últimos `dias`: gasto de ADS (glr_ads_diario) ÷ venda válida (glr_pedidos).
// ler(tabela, qs) devolve as linhas; a venda é lida em páginas de 1000. Sem gasto: null.
async function tacosDaLoja(ler, mkt, conta, agora = Date.now(), dias = 30) {
  const de = new Date(agora - 3 * 3600e3 - dias * 864e5).toISOString().slice(0, 10), c = encodeURIComponent(conta);
  const ads = await ler('glr_ads_diario', `marketplace=eq.${mkt}&conta_id=eq.${c}&data=gte.${de}&select=gasto&limit=1000`);
  const gasto = (ads || []).reduce((t, x) => t + (Number(x.gasto) || 0), 0);
  if (!(gasto > 0)) return null;
  let venda = 0;
  for (let off = 0; off < 50000; off += 1000) {
    const pg = await ler('glr_pedidos', `marketplace=eq.${mkt}&conta_id=eq.${c}&situacao=eq.valido&criado_em=gte.${de}T03:00:00Z&select=valor_bruto&order=pedido_id&limit=1000&offset=${off}`);
    venda += (pg || []).reduce((t, x) => t + (Number(x.valor_bruto) || 0), 0);
    if (!pg || pg.length < 1000) break;
  }
  return venda > 0 ? r1(gasto / venda * 100) : FOLGA_ADS_MAX;
}

module.exports = { calcularPromocoes, tacosDaLoja, folgaDe, baseDe, TIPO, PRECO_FIXO, FOLGA_ADS, FOLGA_ADS_MAX };
