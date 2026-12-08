// ============================================================
// GLR Consultoria — Aplicar promoção do Mercado Livre (regras puras)
// ------------------------------------------------------------
// Usado por js/pages-promocoes.js (aba Promoções por anúncio).
//  • parametros(): o que vai para ml_add_promotion_items em cada tipo.
//    Cupom do vendedor (SELLER_COUPON_CAMPAIGN) entra só com promotion_id:
//    o desconto é dado no carrinho e o ML recusa preço no item.
//  • entrou(): a promoção já aparece no anúncio? Cupom vem com preço 0.
//  • conferir(): relê o anúncio algumas vezes. O ML aceita o desconto e
//    leva alguns segundos para mostrar (08/12/2026: Buffet MLB7813580182
//    entrou certo, mas a releitura imediata não achou e a tela disse
//    "Não aplicou").
// ============================================================
(function(root) {
  const PRECO_FIXO = new Set(['SMART', 'PRICE_MATCHING', 'PRE_NEGOTIATED', 'UNHEALTHY_STOCK']);
  const ehCupom = tipo => /COUPON/.test(String(tipo || ''));

  // agora: Date; datas sem fuso no horário de Brasília (UTC−3), início 5 min à frente
  function parametros(promo, id, preco, meli, agora = new Date()) {
    const base = { meliUserId: meli, promotion_type: promo.type };
    if (promo.type === 'PRICE_DISCOUNT') {
      const fmt = d => d.toISOString().slice(0, 19);
      const ini = new Date(agora.getTime() - 3 * 3600000 + 5 * 60000), fim = new Date(ini.getTime() + 13 * 86400000);
      return { ...base, items: [id], deal_price: preco, start_date: fmt(ini), finish_date: fmt(fim) };
    }
    if (ehCupom(promo.type)) return { ...base, promotion_id: promo.id, items: [{ id }] };
    if (PRECO_FIXO.has(promo.type)) return { ...base, promotion_id: promo.id, items: [{ id, offer_id: promo.ref_id }] };
    return { ...base, promotion_id: promo.id, items: [{ id, deal_price: preco, ...(promo.ref_id ? { offer_id: promo.ref_id } : {}) }] };
  }

  function entrou(promos, promo) {
    if (!Array.isArray(promos)) return null;
    return promos.find(x => ['started', 'pending'].includes(x.status) && x.type === promo.type
      && (ehCupom(promo.type) ? (!promo.id || x.id === promo.id) : parseFloat(x.price) > 0)) || null;
  }

  // reler(): promessa com a lista de promoções do anúncio (ou null se não deu para ler)
  // esperas em ms antes de cada releitura; total ~15 s
  async function conferir(reler, promo, esperas = [1500, 2500, 4000, 7000], dormir = ms => new Promise(r => setTimeout(r, ms))) {
    let ultima = null;
    for (const ms of esperas) {
      await dormir(ms);
      const promos = await reler().catch(() => null);
      if (Array.isArray(promos)) ultima = promos;
      const achou = entrou(promos, promo);
      if (achou) return { promos, entrou: achou };
    }
    return { promos: ultima, entrou: null };
  }

  const api = { parametros, entrou, conferir, ehCupom, PRECO_FIXO };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GLRPromoML = api;
})(typeof window !== 'undefined' ? window : globalThis);
