// ============================================================
// GLR Consultoria — Adesão à campanha "Desconto no Pix" do Mercado Livre (BANK)
// ------------------------------------------------------------
// Ação glr_ml_aderir_pix do /api/mcp (só equipe). Em 11/12/2026, na Mais Casa,
// o ML recusou a adesão com PIX_OPTIN_PERCENTAGE_NULL_ERROR ("Both
// meli_percentage and seller_percentage must be present and not null"): o
// sistema mandava a campanha como se fosse de preço (deal_price) e sem os
// percentuais. Aqui o servidor relê o candidato do anúncio no ML e manda os
// percentuais DELE (o navegador só diz qual anúncio e qual campanha):
//   POST /seller-promotions/items/{item}?app_version=v2
//   { promotion_id, promotion_type: 'BANK', offer_id, meli_percentage, seller_percentage }
// Devolve no mesmo formato do ml_add_promotion_items: { results: [ { id, ... } ] }.
// ============================================================
const ID_ITEM = /^MLB\d{6,14}$/;
const ID_PROMO = /^P-MLB\d{3,14}$/;

async function aderir(t, p) {
  const conta = String(p?.meliUserId || '').replace(/[^0-9]/g, '');
  const item = String(p?.item_id || '').trim(), promo = String(p?.promotion_id || '').trim();
  if (!conta || !ID_ITEM.test(item) || !ID_PROMO.test(promo)) throw new Error('Informe a conta, o anúncio e a campanha Pix.');
  const lido = await t('raw_read', { method: 'GET', path: `/seller-promotions/items/${item}?app_version=v2`, meliUserId: conta });
  const lista = lido?.items || lido?.data?.items || (Array.isArray(lido?.data) ? lido.data : Array.isArray(lido) ? lido : []);
  const cand = lista.find(x => x && x.type === 'BANK' && x.id === promo && x.status === 'candidate');
  if (!cand) {
    const ja = lista.find(x => x && x.type === 'BANK' && x.id === promo && ['started', 'pending'].includes(x.status));
    if (ja) return { results: [{ id: item, ja_estava: true }] };
    throw new Error('o anúncio não está mais como candidato a essa campanha Pix no Mercado Livre');
  }
  const meli = Number(cand.meli_percentage), vendedor = Number(cand.seller_percentage);
  if (!Number.isFinite(meli) || !Number.isFinite(vendedor)) throw new Error('o Mercado Livre não informou os percentuais desta campanha Pix para o anúncio');
  const corpo = { promotion_id: promo, promotion_type: 'BANK', meli_percentage: meli, seller_percentage: vendedor };
  if (cand.ref_id) corpo.offer_id = cand.ref_id;
  const r = await t('raw_write', { method: 'POST', path: `/seller-promotions/items/${item}?app_version=v2`, meliUserId: conta, body: corpo });
  const d = r?.data ?? r;
  const erro = (typeof r?.error === 'string' && r.error.trim()) ? r.error : (d && (d.error || d.message) && (d.status >= 400 || d.error) ? `${d.message || ''} ${d.error || ''}`.trim() : null);
  if (erro) return { results: [{ id: item, error: erro }] };
  return { results: [{ id: item, aplicado: { meli_percentage: meli, seller_percentage: vendedor } }] };
}

module.exports = { aderir };
