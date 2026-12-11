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
  // Desconto no Pix (BANK, co-participada): o preço do anúncio não muda; quem paga no Pix
  // ganha meli_percentage + seller_percentage de desconto, e o vendedor banca o seller_percentage.
  // A adesão exige os dois percentuais do candidato (11/12, Mais Casa: o ML recusou com
  // PIX_OPTIN_PERCENTAGE_NULL_ERROR). Vai pela ação do servidor glr_ml_aderir_pix, que relê o
  // candidato no ML e manda os percentuais dele (nunca os do navegador).
  const ehPix = tipo => String(tipo || '') === 'BANK';
  const pctPix = promo => ({ meli: parseFloat(promo?.meli_percentage) || 0, vendedor: parseFloat(promo?.seller_percentage) || 0 });
  const acao = promo => ehPix(promo?.type) ? 'glr_ml_aderir_pix' : 'ml_add_promotion_items';

  // Oferta relâmpago (LIGHTNING e SMART_LIGHTNING, a co-participada) exige o estoque
  // reservado para a oferta, entre stock.min e stock.max que o ML informa no candidato.
  // Sem ele o ML recusa com bad_request (08/12: Bancada Barbearia MLB7672928000).
  // Padrão: todo o estoque disponível do anúncio, até o máximo da oferta.
  const ehRelampago = tipo => /LIGHTNING/.test(String(tipo || ''));
  function estoqueRelampago(promo, disponivel) {
    const mn = parseInt(promo?.stock?.min) || 1, mx = parseInt(promo?.stock?.max) || Infinity;
    const q = Math.min(parseInt(disponivel) || 0, mx);
    return q >= mn ? q : null;
  }

  // Faixa de preço que o ML aceita: desconto próprio usa min/max_discounted_price;
  // as co-participadas com preço flexível (SMART_LIGHTNING) usam flex_min/flex_max_price.
  // Relâmpago: o ML recusa por credibilidade preços acima do que ele mesmo propõe no
  // candidato (price), mesmo dentro da faixa e até o "sugerido" (08/12: R$ 169,15 recusado,
  // ML propunha R$ 144,68 no Rack Cantinho do Café). Então o teto do relâmpago é esse preço,
  // e a tela não oferece o que o ML não vai aceitar.
  function faixa(promo, precoCheio) {
    const min = parseFloat(promo.min_discounted_price) || parseFloat(promo.flex_min_price) || 0;
    let max = parseFloat(promo.max_discounted_price) || parseFloat(promo.flex_max_price) || precoCheio;
    const proposto = parseFloat(promo.price);
    if (ehRelampago(promo.type) && proposto > 0 && proposto >= min) max = Math.min(max, proposto);
    return { min, max };
  }

  // agora: Date; datas sem fuso no horário de Brasília (UTC−3), início 5 min à frente
  // extra.estoque: estoque disponível do anúncio (para oferta relâmpago)
  function parametros(promo, id, preco, meli, agora = new Date(), extra = {}) {
    const base = { meliUserId: meli, promotion_type: promo.type };
    if (ehRelampago(promo.type)) {
      const stock = estoqueRelampago(promo, extra.estoque);
      if (stock == null) throw new Error(`o anúncio tem ${parseInt(extra.estoque) || 0} unidade(s), abaixo do mínimo de ${promo.stock?.min} da oferta relâmpago`);
      return { ...base, promotion_id: promo.id, items: [{ id, deal_price: preco, stock, ...(promo.ref_id ? { offer_id: promo.ref_id } : {}) }] };
    }
    if (promo.type === 'PRICE_DISCOUNT') {
      const fmt = d => d.toISOString().slice(0, 19);
      const ini = new Date(agora.getTime() - 3 * 3600000 + 5 * 60000), fim = new Date(ini.getTime() + 13 * 86400000);
      return { ...base, items: [id], deal_price: preco, start_date: fmt(ini), finish_date: fmt(fim) };
    }
    if (ehCupom(promo.type)) return { ...base, promotion_id: promo.id, items: [{ id }] };
    if (ehPix(promo.type)) return { meliUserId: meli, item_id: id, promotion_id: promo.id };
    if (PRECO_FIXO.has(promo.type)) return { ...base, promotion_id: promo.id, items: [{ id, offer_id: promo.ref_id }] };
    return { ...base, promotion_id: promo.id, items: [{ id, deal_price: preco, ...(promo.ref_id ? { offer_id: promo.ref_id } : {}) }] };
  }

  // antes: promoções do anúncio antes de aplicar. Uma do mesmo tipo que já estava lá,
  // com o mesmo preço, não conta como "entrou agora".
  function entrou(promos, promo, antes) {
    if (!Array.isArray(promos)) return null;
    const ativa = x => ['started', 'pending'].includes(x.status) && x.type === promo.type
      && (ehCupom(promo.type) || ehPix(promo.type) ? (!promo.id || x.id === promo.id) : parseFloat(x.price) > 0);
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
    const id = params.item_id || (typeof params.items?.[0] === 'string' ? params.items[0] : params.items?.[0]?.id);
    const ler = () => call('ml_item_promotions', { meliUserId: params.meliUserId, item_id: id })
      .then(r => r?.items || r?.data?.items || (Array.isArray(r?.data) ? r.data : null));
    const antes = await ler().catch(() => null);
    let res = {}, erro = null;
    try {
      const r = await call(acao(promo), params);
      res = (r?.results || r?.data?.results || [])[0] || {};
      if (res.error || res.erro) erro = String(res.error || res.erro);
    } catch (e) { erro = e.message || String(e); }
    if (!erro) return res;
    const conf = await conferir(ler, promo, opcoes.esperas || [2000, 4000], opcoes.dormir, antes);
    if (conf.entrou) return { ...res, conferido: conf.entrou };
    throw new Error(erro);
  }

  // Erros do ML em português claro. ERROR_CREDIBILITY_DISCOUNTED_PRICE: o ML acha que o
  // desconto não é crível (08/12: relâmpago do Rack Cantinho do Café MLB5234471361 a
  // R$ 169,15 com o anúncio já a R$ 189,05 numa campanha). Para o relâmpago, o candidato
  // traz em price o preço que o próprio ML propõe; é o primeiro preço a tentar de novo.
  function explicarErro(msg, promo, preco, fmt = v => 'R$ ' + Number(v).toFixed(2).replace('.', ',')) {
    const texto = String(msg || '');
    if (/CREDIBILITY/i.test(texto)) {
      const proposto = parseFloat(promo?.price);
      const dica = ehRelampago(promo?.type) && proposto > 0 && proposto < preco - 0.005
        ? ` Para esta oferta o ML propõe ${fmt(proposto)}: escolha a opção com esse preço e aplique de novo.`
        : ' Tente um preço mais baixo.';
      return `o ML não aceitou ${fmt(preco)} como desconto crível para esta oferta.${dica}`;
    }
    return texto;
  }

  const api = { explicarErro, parametros, entrou, conferir, aplicarConferindo, ehCupom, ehPix, pctPix, acao, ehRelampago, estoqueRelampago, faixa, PRECO_FIXO };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GLRPromoML = api;
})(typeof window !== 'undefined' ? window : globalThis);
