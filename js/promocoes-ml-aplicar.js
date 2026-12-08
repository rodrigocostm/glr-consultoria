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
//    O Tiops/ML às vezes devolve erro ("... not found for item") mesmo com o
//    desconto já no anúncio (08/12: Wok MLB7189839694). Por isso, depois de um
//    erro, a tela também relê o anúncio antes de dizer que não aplicou.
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

  // antes: promoções do anúncio antes de aplicar. Uma do mesmo tipo que já estava lá,
  // com o mesmo preço, não conta como "entrou agora".
  function entrou(promos, promo, antes) {
    if (!Array.isArray(promos)) return null;
    const ativa = x => ['started', 'pending'].includes(x.status) && x.type === promo.type
      && (ehCupom(promo.type) ? (!promo.id || x.id === promo.id) : parseFloat(x.price) > 0);
    const velhas = (Array.isArray(antes) ? antes : []).filter(ativa);
    return promos.find(x => ativa(x) && !velhas.some(v => v.status === x.status && Math.abs((parseFloat(v.price) || 0) - (parseFloat(x.price) || 0)) < 0.005)) || null;
  }

  // reler(): promessa com a lista de promoções do anúncio (ou null se não deu para ler)
  // esperas em ms antes de cada releitura; total ~15 s
  async function conferir(reler, promo, esperas = [1500, 2500, 4000, 7000], dormir = ms => new Promise(r => setTimeout(r, ms)), antes = null) {
    let ultima = null;
    for (const ms of esperas) {
      await dormir(ms);
      const promos = await reler().catch(() => null);
      if (Array.isArray(promos)) ultima = promos;
      const achou = entrou(promos, promo, antes);
      if (achou) return { promos, entrou: achou };
    }
    return { promos: ultima, entrou: null };
  }

  // Para telas que não têm a releitura do servidor: aplica e, se vier erro, relê o
  // anúncio no ML antes de dar o erro. call = MarketplaceAPI.call. Devolve o resultado
  // do item (results[0]) ou { conferido: promoção } quando o erro era falso.
  async function aplicarConferindo(call, params, promo, opcoes = {}) {
    const id = typeof params.items?.[0] === 'string' ? params.items[0] : params.items?.[0]?.id;
    const ler = () => call('ml_item_promotions', { meliUserId: params.meliUserId, item_id: id })
      .then(r => r?.items || r?.data?.items || (Array.isArray(r?.data) ? r.data : null));
    const antes = await ler().catch(() => null);
    let res = {}, erro = null;
    try {
      const r = await call('ml_add_promotion_items', params);
      res = (r?.results || r?.data?.results || [])[0] || {};
      if (res.error || res.erro) erro = String(res.error || res.erro);
    } catch (e) { erro = e.message || String(e); }
    if (!erro) return res;
    const conf = await conferir(ler, promo, opcoes.esperas || [2000, 4000], opcoes.dormir, antes);
    if (conf.entrou) return { ...res, conferido: conf.entrou };
    throw new Error(erro);
  }

  const api = { parametros, entrou, conferir, aplicarConferindo, ehCupom, PRECO_FIXO };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GLRPromoML = api;
})(typeof window !== 'undefined' ? window : globalThis);
