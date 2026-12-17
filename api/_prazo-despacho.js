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
//     ação shopee_update_item { item_id, pre_order } (relê com shopee_get_items_batch)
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
// Shopee pelas ações próprias da Tiops: o raw_read/raw_write pela chave do servidor
// cai no Mercado Livre ("Falha ao renovar token Meli") mesmo com marketplace 'shopee'.
let ESPERAS = [0, 2000, 4000, 6000];
const dormir = ms => new Promise(r => setTimeout(r, ms));
const resp = r => { const d = dado(r); return d?.response ?? d; };
async function baseShopee(t, conta, ids) {
  return resp(await t('shopee_get_items_batch', { shopId: conta, item_id_list: ids.map(Number) }))?.item_list || [];
}
async function lerShopee(t, conta, offset) {
  const lista = resp(await t('shopee_list_items', { shopId: conta, item_status: 'NORMAL', offset, page_size: 100 })) || {};
  const ids = (lista.item || []).map(x => x.item_id).filter(Boolean);
  const itens = [];
  for (let i = 0; i < ids.length; i += LOTE_SHOPEE) {
    for (const b of await baseShopee(t, conta, ids.slice(i, i + LOTE_SHOPEE))) itens.push({ id: String(b.item_id), titulo: b.item_name || '', prazo: prazoShopee(b), full: !!b.is_fulfillment_by_shopee });
  }
  return { itens, total: Number(lista.total_count) || itens.length, proximo: lista.has_next_page ? Number(lista.next_offset) : null };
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
const comPrecondicao = x => Object.hasOwn(x, 'esperado');
const divergente = 'o prazo mudou desde o lote ou desde a leitura; confira o anúncio antes de restaurar';
function leituraML(item, id) {
  return String(item?.id) === id && Array.isArray(item.sale_terms);
}
function leituraShopee(item) {
  const pre = item?.pre_order;
  return pre?.is_pre_order === false || (pre?.is_pre_order === true && prazoShopee(item) != null);
}
async function aplicarML(t, conta, x) {
  const { id, dias } = x;
  const atual = dado(await t('raw_read', { method: 'GET', path: `/items/${id}?attributes=id,sale_terms,shipping,status,seller_id`, meliUserId: conta }));
  if (!leituraML(atual, id) || (atual.seller_id != null && String(atual.seller_id) !== conta)) return { id, erro: 'não consegui confirmar o anúncio nesta conta' };
  if (atual?.shipping?.logistic_type === 'fulfillment') return { id, erro: 'anúncio no Full não aceita prazo' };
  if (comPrecondicao(x)) {
    if (atual.status !== 'active') return { id, erro: 'anúncio não está ativo; o prazo original continua guardado' };
    const anterior = prazoML(atual);
    if (anterior === dias) return { id, ok: true, ja: true, prazo: anterior };
    if (anterior !== x.esperado) return { id, erro: divergente };
  }
  const outros = (atual?.sale_terms || []).filter(s => s.id !== 'MANUFACTURING_TIME')
    .map(s => (s.value_id ? { id: s.id, value_id: s.value_id } : { id: s.id, value_name: s.value_name }));
  const termo = dias == null ? { id: 'MANUFACTURING_TIME', value_id: null, value_name: null } : { id: 'MANUFACTURING_TIME', value_name: `${dias} dias` };
  const r = await t('raw_write', { method: 'PUT', path: `/items/${id}`, meliUserId: conta, body: { sale_terms: [...outros, termo] } });
  const erro = erroDe(r); if (erro) return { id, erro };
  const lido = dado(await t('raw_read', { method: 'GET', path: `/items/${id}?attributes=id,sale_terms`, meliUserId: conta }));
  if (!leituraML(lido, id)) return { id, erro: 'o Mercado Livre não confirmou o prazo deste anúncio' };
  const depois = prazoML(lido);
  return depois === dias ? { id, ok: true, prazo: depois } : { id, erro: `o Mercado Livre não mostrou o prazo novo (está ${depois ? `${depois} dias` : 'sem prazo'})` };
}
// Grava todos primeiro e confere depois numa leitura só por rodada: a Shopee leva
// alguns segundos para mostrar o prazo novo (16/12/2026, Pestilio: a 1ª releitura
// veio "sem prazo" e o anúncio já estava com 9 dias). Esperas somam 12 s no máximo.
// Faixa de pré-venda da categoria (16/12/2026): shopee_get_item_limit só traz
// dts_limit.days_to_ship_limit quando recebe category_id (cat. 101173 = 3 a 15 dias).
// Sem resposta, fica a regra geral de validarDias (1 a 30).
async function faixaShopee(t, conta, categoria, cache = new Map()) {
  const k = String(categoria || '');
  if (!k || k === '0') return null;
  if (!cache.has(k)) {
    const lim = await t('shopee_get_item_limit', { shopId: conta, category_id: Number(k) }).then(r => resp(r)?.dts_limit).catch(() => null);
    const f = lim?.days_to_ship_limit;
    cache.set(k, lim ? { aceita: lim.support_pre_order !== false, min: Number(f?.min_limit) || null, max: Number(f?.max_limit) || null } : null);
  }
  return cache.get(k);
}
function foraDaFaixa(f, dias) {
  if (!f || dias == null) return null;
  if (!f.aceita) return 'a Shopee não aceita pré-venda na categoria deste anúncio';
  if ((f.min && dias < f.min) || (f.max && dias > f.max)) return `na categoria deste anúncio a Shopee aceita pré-venda de ${f.min || 1} a ${f.max || 30} dias`;
  return null;
}
async function aplicarShopeeLote(t, conta, itens, normal) {
  const res = new Map(), pend = [], cache = new Map();
  const paraLer = itens.filter(x => x.dias != null || comPrecondicao(x));
  const antes = new Map();
  if (paraLer.length) for (const b of await baseShopee(t, conta, paraLer.map(x => x.id)).catch(() => [])) antes.set(String(b?.item_id), b);
  for (const x of itens) {
    try {
      const b = antes.get(x.id);
      if (comPrecondicao(x)) {
        if (!leituraShopee(b) || b.item_status !== 'NORMAL' || b.is_fulfillment_by_shopee || (b.shop_id != null && String(b.shop_id) !== conta)) {
          res.set(x.id, { id: x.id, erro: 'anúncio não confirmado como ativo e elegível; o prazo original continua guardado' }); continue;
        }
        const anterior = prazoShopee(b);
        if (anterior === x.dias) { res.set(x.id, { id: x.id, ok: true, ja: true, prazo: anterior }); continue; }
        if (anterior !== x.esperado) { res.set(x.id, { id: x.id, erro: divergente }); continue; }
      }
      const fora = foraDaFaixa(await faixaShopee(t, conta, b?.category_id, cache), x.dias);
      if (fora) { res.set(x.id, { id: x.id, erro: fora }); continue; }
      const pre = x.dias == null ? { is_pre_order: false, days_to_ship: normal } : { is_pre_order: true, days_to_ship: x.dias };
      const erro = erroDe(await t('shopee_update_item', { shopId: conta, item_id: Number(x.id), pre_order: pre }));
      if (erro) res.set(x.id, { id: x.id, erro }); else pend.push(x);
    } catch (e) { res.set(x.id, { id: x.id, erro: e.message || String(e) }); }
  }
  const visto = new Map();
  for (const ms of ESPERAS) {
    const falta = pend.filter(x => !res.has(x.id));
    if (!falta.length) break;
    if (ms) await dormir(ms);
    const lidos = await baseShopee(t, conta, falta.map(x => x.id)).catch(() => []);
    for (const x of falta) {
      const b = lidos.find(y => String(y?.item_id) === x.id); if (!leituraShopee(b)) continue;
      const depois = prazoShopee(b); visto.set(x.id, depois);
      if (depois === x.dias) res.set(x.id, { id: x.id, ok: true, prazo: depois });
    }
  }
  for (const x of pend) if (!res.has(x.id)) { const d = visto.get(x.id); res.set(x.id, { id: x.id, erro: `a Shopee não mostrou o prazo novo (está ${d ? `${d} dias` : 'sem prazo'})` }); }
  return itens.map(x => res.get(x.id));
}
async function aplicar(t, p) {
  const mkt = p?.mkt === 'shopee' ? 'shopee' : p?.mkt === 'ml' ? 'ml' : null;
  const conta = String(p?.conta || '').replace(/[^0-9]/g, '');
  if (!mkt || !conta) throw new Error('Informe a conta do Mercado Livre ou da Shopee.');
  const itens = (Array.isArray(p?.itens) ? p.itens : []).slice(0, MAX_APLICAR)
    .map(x => ({ id: String(x?.id || '').trim(), dias: validarDias(mkt, x?.dias ?? null), ...(x && comPrecondicao(x) ? { esperado: validarDias(mkt, x.esperado) } : {}) }))
    .filter(x => mkt === 'ml' ? ID_ML.test(x.id) : /^\d{5,15}$/.test(x.id));
  if (!itens.length) throw new Error('Nenhum anúncio válido para mudar o prazo.');
  let normal = 2;
  if (mkt === 'shopee' && itens.some(x => x.dias == null)) {
    const lim = dado(await t('shopee_get_item_limit', { shopId: conta }).catch(() => null));
    normal = Number(lim?.response?.dts_limit?.non_pre_order_days_to_ship) || 2;
  }
  if (mkt === 'shopee') return { resultados: await aplicarShopeeLote(t, conta, itens, normal) };
  const resultados = [];
  for (const x of itens) {
    try { resultados.push(await aplicarML(t, conta, x)); }
    catch (e) { resultados.push({ id: x.id, erro: e.message || String(e) }); }
  }
  return { resultados };
}

module.exports = { ler, aplicar, baseShopee, faixaShopee, foraDaFaixa, _esperas: v => { ESPERAS = v; }, prazoML, prazoShopee, validarDias, MAX_APLICAR };
