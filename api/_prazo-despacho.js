// ============================================================
// GLR Consultoria — Prazo de despacho em lote (recesso, falta de estoque, fabricação)
// ------------------------------------------------------------
// Ações glr_prazo_ler e glr_prazo_aplicar do /api/mcp (só equipe). Os gestores
// mudavam o prazo anúncio por anúncio ("PRAZO GLADIO RECESSO DE 23 A 04",
// "Apolos - Prazos no Meli de 23 dias", "Tirar prazos MHF").
//   • Mercado Livre: sale_terms MANUFACTURING_TIME ("N dias") do anúncio.
//     Anúncio no Full não aceita prazo e fica de fora.
//     PUT /items/{id} { sale_terms: [...os que já existem, MANUFACTURING_TIME] }
//   • Shopee: pre_order { is_pre_order, days_to_ship } do anúncio.
//     POST /api/v2/product/update_item { item_id, pre_order }
// Depois de gravar, relê cada anúncio e só diz "aplicado" se o canal mostrar o
// prazo novo. A tela guarda o prazo anterior para voltar depois do recesso.
// ============================================================
const dado = r => r?.data ?? r;
const ID_ML = /^MLB\d{6,14}$/;
const LOTE_ML = 20, LOTE_SHOPEE = 50, MAX_APLICAR = 10; // 3 chamadas por anúncio: cabe no limite de 60 s do /api/mcp

const diasDe = txt => { const n = parseInt(String(txt ?? '').replace(/[^0-9]/g, ''), 10); return Number.isFinite(n) && n > 0 ? n : null; };
const prazoML = corpo => diasDe((corpo?.sale_terms || []).find(s => s.id === 'MANUFACTURING_TIME')?.value_name);
const prazoShopee = item => item?.pre_order?.is_pre_order ? (Number(item.pre_order.days_to_ship) || null) : null;
const erroDe = r => {
  const d = dado(r);
  if (typeof r?.error === 'string' && r.error.trim()) return r.error;
  if (d && typeof d.error === 'string' && d.error.trim()) return `${d.error}${d.message ? `: ${d.message}` : ''}`;
  if (d && (d.status >= 400) && d.message) return d.message;
  return null;
};

// ── Leitura: anúncios ativos da conta com o prazo atual ──
async function lerML(t, conta, offset) {
  const busca = dado(await t('raw_read', { method: 'GET', path: `/users/${conta}/items/search?status=active&limit=100&offset=${offset}`, meliUserId: conta }));
  const ids = (busca?.results || []).filter(id => ID_ML.test(id));
  const itens = [];
  for (let i = 0; i < ids.length; i += LOTE_ML) {
    const r = dado(await t('raw_read', { method: 'GET', path: `/items?ids=${ids.slice(i, i + LOTE_ML).join(',')}&attributes=id,title,status,sale_terms,shipping`, meliUserId: conta }));
    for (const x of (r?.items || (Array.isArray(r) ? r : []))) {
      const b = x?.body; if (!b?.id) continue;
      itens.push({ id: b.id, titulo: b.title || '', prazo: prazoML(b), full: b.shipping?.logistic_type === 'fulfillment' });
    }
  }
  const total = Number(busca?.paging?.total) || 0, prox = offset + 100;
  return { itens, total, proximo: prox < total && prox <= 1000 ? prox : null };
}
async function lerShopee(t, conta, offset) {
  const lista = dado(await t('raw_read', { method: 'GET', path: `/api/v2/product/get_item_list?offset=${offset}&page_size=100&item_status=NORMAL`, marketplace: 'shopee', shopId: conta }));
  const resp = lista?.response || {};
  const ids = (resp.item || []).map(x => x.item_id).filter(Boolean);
  const itens = [];
  for (let i = 0; i < ids.length; i += LOTE_SHOPEE) {
    const r = dado(await t('raw_read', { method: 'GET', path: `/api/v2/product/get_item_base_info?item_id_list=${ids.slice(i, i + LOTE_SHOPEE).join(',')}`, marketplace: 'shopee', shopId: conta }));
    for (const b of (r?.response?.item_list || [])) itens.push({ id: String(b.item_id), titulo: b.item_name || '', prazo: prazoShopee(b), full: !!b.is_fulfillment_by_shopee });
  }
  return { itens, total: Number(resp.total_count) || itens.length, proximo: resp.has_next_page ? Number(resp.next_offset) : null };
}
async function ler(t, p) {
  const mkt = p?.mkt === 'shopee' ? 'shopee' : p?.mkt === 'ml' ? 'ml' : null;
  const conta = String(p?.conta || '').replace(/[^0-9]/g, '');
  if (!mkt || !conta) throw new Error('Informe a conta do Mercado Livre ou da Shopee.');
  const offset = Math.max(0, parseInt(p?.offset, 10) || 0);
  return mkt === 'ml' ? lerML(t, conta, offset) : lerShopee(t, conta, offset);
}

// ── Gravação: dias = número (põe prazo) ou null (tira o prazo) ──
function validarDias(mkt, dias) {
  if (dias == null) return null;
  const n = Number(dias);
  if (!Number.isInteger(n) || n < 1 || n > (mkt === 'ml' ? 45 : 30)) throw new Error(mkt === 'ml' ? 'No Mercado Livre o prazo vai de 1 a 45 dias.' : 'Na Shopee o prazo vai de 1 a 30 dias.');
  return n;
}
async function aplicarML(t, conta, id, dias) {
  const atual = dado(await t('raw_read', { method: 'GET', path: `/items/${id}?attributes=id,sale_terms,shipping`, meliUserId: conta }));
  if (atual?.shipping?.logistic_type === 'fulfillment') return { id, erro: 'anúncio no Full não aceita prazo' };
  const outros = (atual?.sale_terms || []).filter(s => s.id !== 'MANUFACTURING_TIME')
    .map(s => (s.value_id ? { id: s.id, value_id: s.value_id } : { id: s.id, value_name: s.value_name }));
  const termo = dias == null ? { id: 'MANUFACTURING_TIME', value_id: null, value_name: null } : { id: 'MANUFACTURING_TIME', value_name: `${dias} dias` };
  const r = await t('raw_write', { method: 'PUT', path: `/items/${id}`, meliUserId: conta, body: { sale_terms: [...outros, termo] } });
  const erro = erroDe(r); if (erro) return { id, erro };
  const depois = prazoML(dado(await t('raw_read', { method: 'GET', path: `/items/${id}?attributes=id,sale_terms`, meliUserId: conta })));
  return depois === dias ? { id, ok: true, prazo: depois } : { id, erro: `o Mercado Livre não mostrou o prazo novo (está ${depois ? `${depois} dias` : 'sem prazo'})` };
}
async function aplicarShopee(t, conta, id, dias, normal) {
  const pre = dias == null ? { is_pre_order: false, days_to_ship: normal } : { is_pre_order: true, days_to_ship: dias };
  const r = await t('raw_write', { method: 'POST', path: '/api/v2/product/update_item', marketplace: 'shopee', shopId: conta, body: { item_id: Number(id), pre_order: pre } });
  const erro = erroDe(r); if (erro) return { id, erro };
  const lido = dado(await t('raw_read', { method: 'GET', path: `/api/v2/product/get_item_base_info?item_id_list=${id}`, marketplace: 'shopee', shopId: conta }));
  const depois = prazoShopee(lido?.response?.item_list?.[0]);
  return depois === dias ? { id, ok: true, prazo: depois } : { id, erro: `a Shopee não mostrou o prazo novo (está ${depois ? `${depois} dias` : 'sem prazo'})` };
}
async function aplicar(t, p) {
  const mkt = p?.mkt === 'shopee' ? 'shopee' : p?.mkt === 'ml' ? 'ml' : null;
  const conta = String(p?.conta || '').replace(/[^0-9]/g, '');
  if (!mkt || !conta) throw new Error('Informe a conta do Mercado Livre ou da Shopee.');
  const itens = (Array.isArray(p?.itens) ? p.itens : []).slice(0, MAX_APLICAR)
    .map(x => ({ id: String(x?.id || '').trim(), dias: validarDias(mkt, x?.dias ?? null) }))
    .filter(x => mkt === 'ml' ? ID_ML.test(x.id) : /^\d{5,15}$/.test(x.id));
  if (!itens.length) throw new Error('Nenhum anúncio válido para mudar o prazo.');
  let normal = 2;
  if (mkt === 'shopee' && itens.some(x => x.dias == null)) {
    const lim = dado(await t('shopee_get_item_limit', { shopId: conta }).catch(() => null));
    normal = Number(lim?.response?.dts_limit?.non_pre_order_days_to_ship) || 2;
  }
  const resultados = [];
  for (const x of itens) {
    try { resultados.push(mkt === 'ml' ? await aplicarML(t, conta, x.id, x.dias) : await aplicarShopee(t, conta, x.id, x.dias, normal)); }
    catch (e) { resultados.push({ id: x.id, erro: e.message || String(e) }); }
  }
  return { resultados };
}

module.exports = { ler, aplicar, prazoML, prazoShopee, validarDias, MAX_APLICAR };
