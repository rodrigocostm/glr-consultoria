// Edits exactly one existing promotional price, never the listing's base price.
// Shopee Open Platform: v2.discount.get_discount / update_discount_item.
const id = (v, zero = false) => {
  const s = String(v ?? '');
  const n = Number(s);
  return /^\d{1,16}$/.test(s) && Number.isSafeInteger(n) && n >= (zero ? 0 : 1) ? n : null;
};
const centavos = v => {
  if (v == null || v === '' || !Number.isFinite(Number(v))) return null;
  const c = Math.round(Number(v) * 100);
  return c >= 1 && c <= 100000000 && Math.abs(Number(v) * 100 - c) < .00001 ? c : null;
};
function resposta(r) {
  for (const d of [r, r?.data, r?.response, r?.data?.response]) {
    if (d?.error && String(d.error).trim() !== '0') throw new Error(String(d.message || d.error).slice(0, 200));
  }
  return r?.data?.response ?? r?.response ?? r?.data ?? r;
}
function lerEntrada(p = {}) {
  const shopId = id(p.shopId), discount_id = id(p.discount_id), item_id = id(p.item_id), model_id = id(p.model_id, true);
  const anterior = p.preco_atual_centavos, novo = p.preco_novo_centavos;
  if (!shopId || !discount_id || !item_id || model_id == null) throw new Error('Selecione uma loja, um desconto e um produto válidos.');
  for (const n of [anterior, novo]) if (!Number.isInteger(n) || n < 1 || n > 100000000) throw new Error('Informe um preço válido com até dois decimais.');
  if (anterior === novo) throw new Error('O novo preço é igual ao atual.');
  return {shopId:String(shopId), discount_id, item_id, model_id, anterior, novo};
}
async function acharOferta(tiops, p, leitura = true) {
  for (let page_no = 1; page_no <= 30; page_no++) {
    const r = resposta(await tiops('shopee_get_discount', {shopId: p.shopId, discount_id: p.discount_id, page_no, page_size: 100}));
    if (!r || id(r.discount_id) !== p.discount_id || !Array.isArray(r.item_list)) throw new Error('A Shopee não confirmou os dados deste desconto.');
    if (leitura && (Number(r.end_time) > 0 && r.end_time <= Date.now()/1000 || /^(expired|ended|finished|cancelled|canceled)$/i.test(r.status || r.discount_status || ''))) {
      throw new Error('Este desconto já terminou e não pode ser editado.');
    }
    const it = r.item_list.find(x => id(x.item_id) === p.item_id);
    if (it) {
      const modelos = Array.isArray(it.model_list) ? it.model_list : [];
      if (p.model_id === 0 && !modelos.length) return {preco: centavos(it.item_promotion_price), cheio: centavos(it.item_original_price), comVariacao: false};
      const m = modelos.find(x => id(x.model_id, true) === p.model_id);
      if (m) return {preco: centavos(m.model_promotion_price), cheio: centavos(m.model_original_price), comVariacao: true};
      throw new Error('A variação não está neste desconto.');
    }
    if (!(r.more === true || r.more === 'true' || r.more === 1)) break;
  }
  throw new Error('O produto não foi encontrado neste desconto da loja selecionada.');
}
async function editar(tiops, entrada) {
  const p = lerEntrada(entrada);
  const it = await acharOferta(tiops, p);
  if (it.preco !== p.anterior) throw new Error('O preço mudou desde que a tela foi aberta. Atualize antes de editar.');
  if (it.cheio == null || p.novo >= it.cheio) throw new Error('O novo preço promocional precisa ficar abaixo do preço cheio confirmado pela Shopee.');
  const item = {item_id: p.item_id};
  if (it.comVariacao) item.model_list = [{model_id: p.model_id, model_promotion_price: p.novo / 100}];
  // Contrato Tiops: promotion_price no item, model_promotion_price na variação.
  else item.promotion_price = p.novo / 100;
  let falhaTecnica = null, rejeicao = null;
  try {
    const d = resposta(await tiops('shopee_update_discount_item', {shopId: p.shopId, discount_id: p.discount_id, item_list: [item]}));
    if (Array.isArray(d?.error_list) && d.error_list.length) {
      const e = d.error_list[0];
      rejeicao = String(e?.fail_message || e?.fail_error || 'A Shopee recusou a alteração.').slice(0, 200);
    }
  } catch (e) { falhaTecnica = e; }
  // O GET confirma o preço, inclusive se a resposta do envio se perdeu.
  // Não repete a escrita caso a rede caia ou a resposta venha incompleta.
  try {
    const depois = await acharOferta(tiops, p, false);
    if (depois.preco === p.novo) return {ok: true, preco_centavos: depois.preco};
  } catch (_) {}
  if (rejeicao) throw new Error(rejeicao);
  const detalhe = falhaTecnica?.message ? ' ' + String(falhaTecnica.message).slice(0, 160) : '';
  return {ok: false, pendente: true, mensagem: 'Não deu para confirmar o novo preço na Shopee. Atualize os descontos antes de tentar de novo.' + detalhe};
}
module.exports = { editar, lerEntrada };
