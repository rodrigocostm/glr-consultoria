// Leitura mínima para Produtos no portal: uma loja, um anúncio, só modelos.
const erro = (status, message) => Object.assign(new Error(message), { status });
const idShopee = v => {
  if (typeof v !== 'string' && typeof v !== 'number') return '';
  const s = String(v);
  return /^[1-9]\d{0,15}$/.test(s) && Number.isSafeInteger(Number(s)) ? s : '';
};
const shopee = m => String(m || '').trim().toLowerCase() === 'shopee';
const resposta = r => {
  const falha = x => !!(x && typeof x === 'object' && (x.error || (x.status && Number(x.status) !== 200)));
  const dados = r?.data?.response ?? r?.response ?? r?.data ?? r;
  if (falha(r) || falha(r?.data) || falha(dados)) throw erro(502, 'Não foi possível consultar a Shopee agora.');
  return dados;
};
const rotulo = (s, max) => typeof s === 'string' ? s.trim().slice(0, max) : '';

async function carregar({ portal, params, consultar, vinculosDoCliente }) {
  const shopId = idShopee(params?.shopId), item = idShopee(params?.item_id);
  if (!shopId || !item) throw erro(400, 'Informe uma loja e um anúncio Shopee válidos.');
  if (!portal?.clienteId || !Array.isArray(portal.contaIds) || !portal.contaIds.some(x => String(x) === shopId)) {
    throw erro(403, 'Loja não vinculada ao seu acesso.');
  }
  // Configurações antigas podem não ter plataforma no próprio acesso. Nesse
  // caso use o vínculo da consultoria para este cliente, nunca o tipo da requisição.
  const plataformas = (Array.isArray(portal.contas) ? portal.contas : [])
    .filter(c => String(c?.id) === shopId && c?.mkt).map(c => c.mkt);
  let vinculada = plataformas.some(shopee);
  if (!plataformas.length) {
    const vinculos = await vinculosDoCliente(String(portal.clienteId));
    vinculada = (Array.isArray(vinculos) ? vinculos : []).some(c => shopee(c?.marketplace) &&
      [c.external_id, c.param_to_use?.shopId].some(id => String(id) === shopId));
  }
  if (!vinculada) throw erro(403, 'Loja Shopee não vinculada ao seu acesso.');

  const item_id = Number(item);
  const base = resposta(await consultar('shopee_get_items_batch', { shopId, item_id_list: [item_id] }));
  if (!Array.isArray(base?.item_list)) throw erro(502, 'A Shopee não confirmou os dados do anúncio.');
  const registros = base.item_list.filter(x => idShopee(x?.item_id) === item);
  if (!registros.length || registros.some(x => x.shop_id != null && idShopee(x.shop_id) !== shopId)) {
    throw erro(404, 'Não foi possível confirmar este anúncio na sua loja.');
  }
  // Parâmetros são reconstituídos: sem aliases ou corpo repassado do navegador.
  const d = resposta(await consultar('shopee_get_models', { shopId, item_id }));
  if (!d || (d.item_id != null && idShopee(d.item_id) !== item) || (d.shop_id != null && idShopee(d.shop_id) !== shopId) || !Array.isArray(d.model)) {
    throw erro(502, 'A Shopee não confirmou as variações deste anúncio.');
  }
  const tiers = Array.isArray(d.tier_variation) ? d.tier_variation : [];
  const itens = new Map();
  for (const m of d.model) {
    const id = idShopee(m?.model_id);
    if (!id || m.model_status === 'MODEL_DELETED' || itens.has(id)) continue;
    const indices = Array.isArray(m.tier_index) ? m.tier_index : [];
    const nome = rotulo(m.model_name, 180) || rotulo(indices.map((t, j) => {
      if (!Number.isInteger(t) || t < 0) return '';
      return rotulo(tiers[j]?.option_list?.[t]?.option, 90);
    }).filter(Boolean).join(' / '), 180);
    itens.set(id, { model_id: id, model_name: nome || 'Variação ' + id, model_sku: rotulo(m.model_sku, 100) });
  }
  return { data: { response: { item_id, model: [...itens.values()] } } };
}
module.exports = { carregar };
