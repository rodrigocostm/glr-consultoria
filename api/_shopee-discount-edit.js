// Updates only the selected promotional prices on a single listing; never the base price.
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
  const shopId=id(p.shopId), discount_id=id(p.discount_id), item_id=id(p.item_id);
  if (!shopId || !discount_id || !item_id) throw new Error('Selecione uma loja, um desconto e um produto válidos.');
  const lote=p.precos!=null;
  const precos=lote?p.precos:[p];
  if (!Array.isArray(precos)||!precos.length||precos.length>100) throw new Error('Informe de 1 a 100 preços promocionais.');
  if (lote && p.confirmado!==true) throw new Error('Confirme os novos preços antes de salvar na Shopee.');
  const modelos=precos.map(m=>{
    const model_id=id(m?.model_id,!lote), anterior=m?.preco_atual_centavos, novo=m?.preco_novo_centavos;
    if (model_id==null) throw new Error('Selecione uma variação válida.');
    for (const n of [anterior, novo]) if (!Number.isInteger(n) || n < 1 || n > 100000000) throw new Error('Informe um preço válido com até dois decimais.');
    if (anterior===novo) throw new Error('O novo preço é igual ao atual.');
    return {model_id,anterior,novo};
  });
  if (new Set(modelos.map(m=>m.model_id)).size!==modelos.length) throw new Error('As variações não podem se repetir.');
  return {shopId:String(shopId),discount_id,item_id,lote,modelos};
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
      const modelos=Array.isArray(it.model_list)?it.model_list:[];
      const mapa=new Map(modelos.map(m=>[id(m?.model_id),m]));
      return p.modelos.map(x=>{
        if (x.model_id===0 && !modelos.length) return {id:0,preco:centavos(it.item_promotion_price ?? it.promotion_price),cheio:centavos(it.item_original_price)};
        const m=mapa.get(x.model_id);
        if (!m && leitura) throw new Error('A variação não está neste desconto.');
        return {id:x.model_id,preco:centavos(m?.model_promotion_price ?? m?.promotion_price),cheio:centavos(m?.model_original_price)};
      });
    }
    if (!(r.more === true || r.more === 'true' || r.more === 1)) break;
  }
  throw new Error('O produto não foi encontrado neste desconto da loja selecionada.');
}
async function editar(tiops, entrada) {
  const p = lerEntrada(entrada);
  const antes=await acharOferta(tiops,p);
  for (const [i,m] of p.modelos.entries()) {
    const it=antes[i];
    if (it.preco!==m.anterior) throw new Error('O preço mudou desde que a tela foi aberta. Atualize antes de editar.');
    if (it.cheio==null || m.novo>=it.cheio) throw new Error('O novo preço promocional precisa ficar abaixo do preço cheio confirmado pela Shopee.');
  }
  const item={item_id:p.item_id};
  // Os formatos da integração para o produto e a variação são distintos.
  if (p.modelos[0].model_id===0) item.promotion_price=p.modelos[0].novo/100;
  else item.model_list=p.modelos.map(m=>({model_id:m.model_id,model_promotion_price:m.novo/100}));
  let falhaTecnica = null, rejeicao = null;
  try {
    const d = resposta(await tiops('shopee_update_discount_item', {shopId: p.shopId, discount_id: p.discount_id, item_list: [item]}));
    const e=d?.error_list?.[0] ?? d?.failure_list?.[0];
    if (e) rejeicao=String(e.fail_message || e.fail_error || e.message || 'A Shopee recusou a alteração.').slice(0,200);
  } catch (e) { falhaTecnica = e; }
  // O GET confirma o preço, inclusive se a resposta do envio se perdeu.
  // Não repete a escrita caso a rede caia ou a resposta venha incompleta.
  let confirmados=[];
  try {
    const depois=await acharOferta(tiops,p,false);
    confirmados=depois.filter((m,i)=>m.preco===p.modelos[i].novo).map(m=>({model_id:m.id,preco_centavos:m.preco}));
    if (confirmados.length===p.modelos.length) return p.lote ? {ok:true,precos:confirmados} : {ok:true,preco_centavos:confirmados[0].preco_centavos};
  } catch (_) {}
  if (rejeicao && !p.lote) throw new Error(rejeicao);
  const detalhe=rejeicao || falhaTecnica?.message;
  const msg=confirmados.length
    ? `A Shopee confirmou ${confirmados.length} de ${p.modelos.length} preços. Atualize os descontos antes de tentar de novo.`
    : 'Não deu para confirmar o novo preço na Shopee. Atualize os descontos antes de tentar de novo.';
  return {ok:false,pendente:true,mensagem:msg+(detalhe?' '+String(detalhe).slice(0,160):'')};
}
module.exports = { editar, lerEntrada };
