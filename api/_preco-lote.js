// ============================================================
// GLR Consultoria — Reajuste de preço em lote (ex.: "IB Móveis - Subir 6%")
// ------------------------------------------------------------
// Ações glr_preco_ler e glr_preco_aplicar do /api/mcp (só equipe). A tela
// mostra de → para de cada anúncio e só aplica depois da confirmação.
//   • Mercado Livre: base = preço original (sem a promoção) ou o preço.
//     Sem variação: update_item { price }. Com variação: ml_update_variations_price
//     (o ML exige o mesmo preço em todas as variações).
//   • Shopee: base = original_price. Sem variação: shopee_update_price { price };
//     com variação: shopee_update_price { price_list } com cada modelo reajustado.
// Depois relê e só conta como aplicado o que o canal mostrou.
// ============================================================
const dado = r => r?.data ?? r;
const ID_ML = /^MLB\d{6,14}$/;
const MAX_APLICAR = 10;
const arred = (v, final90) => {
  if (!(v > 0)) return null;
  if (final90) return Math.round((Math.round(v + 0.1) - 0.1) * 100) / 100; // o ,90 mais perto (106 → 105,90; 105,30 → 104,90)
  return Math.round(v * 100) / 100;
};
const novoPreco = (base, pct, final90) => arred(base * (1 + pct / 100), final90);
const erroDe = r => {
  const d = dado(r);
  if (typeof r?.error === 'string' && r.error.trim()) return r.error;
  if (d && typeof d.error === 'string' && d.error.trim()) return `${d.error}${d.message ? `: ${d.message}` : ''}`;
  return null;
};
const contaDe = p => String(p?.conta || '').replace(/[^0-9]/g, '');
const mktDe = p => p?.mkt === 'shopee' ? 'shopee' : p?.mkt === 'ml' ? 'ml' : null;

async function ler(t, p) {
  const mkt = mktDe(p), conta = contaDe(p), offset = Math.max(0, parseInt(p?.offset, 10) || 0);
  if (!mkt || !conta) throw new Error('Informe a conta do Mercado Livre ou da Shopee.');
  if (mkt === 'ml') {
    const busca = dado(await t('raw_read', { method: 'GET', path: `/users/${conta}/items/search?status=active&limit=100&offset=${offset}`, meliUserId: conta }));
    const ids = (busca?.results || []).filter(id => ID_ML.test(id)), itens = [];
    for (let i = 0; i < ids.length; i += 20) {
      const r = dado(await t('raw_read', { method: 'GET', path: `/items?ids=${ids.slice(i, i + 20).join(',')}&attributes=id,title,price,original_price,variations`, meliUserId: conta }));
      for (const x of (r?.items || [])) { const b = x?.body; if (!b?.id) continue;
        itens.push({ id: b.id, titulo: b.title || '', preco: Number(b.original_price || b.price) || null, promo: !!b.original_price, variacoes: (b.variations || []).length }); }
    }
    const total = Number(busca?.paging?.total) || 0, prox = offset + 100;
    return { itens, total, proximo: prox < total && prox <= 1000 ? prox : null };
  }
  const lista = dado(await t('raw_read', { method: 'GET', path: `/api/v2/product/get_item_list?offset=${offset}&page_size=100&item_status=NORMAL`, marketplace: 'shopee', shopId: conta }));
  const resp = lista?.response || {}, ids = (resp.item || []).map(x => x.item_id).filter(Boolean), itens = [];
  for (let i = 0; i < ids.length; i += 50) {
    const r = dado(await t('raw_read', { method: 'GET', path: `/api/v2/product/get_item_base_info?item_id_list=${ids.slice(i, i + 50).join(',')}`, marketplace: 'shopee', shopId: conta }));
    for (const b of (r?.response?.item_list || [])) {
      const pi = (b.price_info || [])[0];
      itens.push({ id: String(b.item_id), titulo: b.item_name || '', preco: b.has_model ? null : (Number(pi?.original_price) || null), promo: !!(pi && pi.current_price < pi.original_price), variacoes: b.has_model ? 1 : 0 });
    }
  }
  return { itens, total: Number(resp.total_count) || itens.length, proximo: resp.has_next_page ? Number(resp.next_offset) : null };
}

async function aplicarML(t, conta, id, pct, final90) {
  const lerItem = async () => dado(await t('raw_read', { method: 'GET', path: `/items/${id}?attributes=id,price,original_price,variations`, meliUserId: conta }));
  const antes = await lerItem();
  const base = Number(antes?.original_price || antes?.price);
  const alvo = novoPreco(base, pct, final90);
  if (!alvo) return { id, erro: 'não li o preço atual' };
  const r = (antes?.variations || []).length
    ? await t('ml_update_variations_price', { account_id: conta, item_id: id, price: alvo })
    : await t('update_item', { meliUserId: conta, item_id: id, price: alvo });
  const erro = erroDe(r); if (erro) return { id, de: base, para: alvo, erro };
  const depois = await lerItem(), visto = Number(depois?.original_price || depois?.price);
  return Math.abs(visto - alvo) < 0.01 ? { id, ok: true, de: base, para: alvo } : { id, de: base, para: alvo, erro: `o Mercado Livre mostra R$ ${visto}` };
}
async function aplicarShopee(t, conta, id, pct, final90) {
  const base = dado(await t('raw_read', { method: 'GET', path: `/api/v2/product/get_item_base_info?item_id_list=${id}`, marketplace: 'shopee', shopId: conta }))?.response?.item_list?.[0];
  if (!base) return { id, erro: 'não li o anúncio' };
  if (!base.has_model) {
    const de = Number(base.price_info?.[0]?.original_price), alvo = novoPreco(de, pct, final90);
    if (!alvo) return { id, erro: 'não li o preço atual' };
    const r = await t('shopee_update_price', { shopId: conta, item_id: Number(id), price: alvo });
    const erro = erroDe(r) || (dado(r)?.response?.failure_list?.[0]?.failed_reason); if (erro) return { id, de, para: alvo, erro };
    return { id, ok: true, de, para: alvo };
  }
  const mods = dado(await t('shopee_get_models', { shopId: conta, item_id: Number(id) }));
  const lista = (mods?.response?.model || mods?.model || []).map(m => ({ model_id: m.model_id, de: Number(m.price_info?.[0]?.original_price) })).filter(m => m.de > 0);
  if (!lista.length) return { id, erro: 'não li os preços das variações' };
  const price_list = lista.map(m => ({ model_id: m.model_id, original_price: novoPreco(m.de, pct, final90) }));
  let falhas = [], erro = null;
  for (let i = 0; i < price_list.length && !erro; i += 50) { // a Shopee aceita até 50 modelos por chamada
    const r = await t('shopee_update_price', { shopId: conta, item_id: Number(id), price_list: price_list.slice(i, i + 50) });
    erro = erroDe(r); falhas = falhas.concat(dado(r)?.response?.failure_list || []);
  }
  if (!erro && falhas.length) erro = `${falhas.length} variação(ões) recusada(s): ${falhas[0].failed_reason || ''}`;
  const de = Math.min(...lista.map(m => m.de)), para = Math.min(...price_list.map(m => m.original_price));
  return erro ? { id, de, para, erro } : { id, ok: true, de, para, variacoes: lista.length };
}
async function aplicar(t, p) {
  const mkt = mktDe(p), conta = contaDe(p), pct = Number(p?.pct), final90 = !!p?.final90;
  if (!mkt || !conta) throw new Error('Informe a conta do Mercado Livre ou da Shopee.');
  if (!Number.isFinite(pct) || pct === 0 || pct < -50 || pct > 100) throw new Error('O reajuste vai de −50% a +100% (e não pode ser 0).');
  const ids = (Array.isArray(p?.itens) ? p.itens : []).map(String).filter(id => mkt === 'ml' ? ID_ML.test(id) : /^\d{5,15}$/.test(id)).slice(0, MAX_APLICAR);
  if (!ids.length) throw new Error('Nenhum anúncio válido.');
  const resultados = [];
  for (const id of ids) {
    try { resultados.push(mkt === 'ml' ? await aplicarML(t, conta, id, pct, final90) : await aplicarShopee(t, conta, id, pct, final90)); }
    catch (e) { resultados.push({ id, erro: e.message || String(e) }); }
  }
  return { resultados };
}

module.exports = { ler, aplicar, novoPreco, MAX_APLICAR };
