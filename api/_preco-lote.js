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
// Agente: arredonda o centavo para dentro do limite (subida para baixo, descida para cima),
// para 3% sobre R$ 54,66 dar R$ 56,29 e não R$ 56,30, que passaria do limite.
const precoNoLimite = (base, pct) => { const v = base * (1 + pct / 100) * 100; return !(v > 0) ? null : (pct > 0 ? Math.floor(v + 1e-6) : Math.ceil(v - 1e-6)) / 100; };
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
  const lista = dado(await t('shopee_list_items', { shopId: conta, item_status: 'NORMAL', offset, page_size: 100 }));
  const resp = lista?.response || lista || {}, ids = (resp.item || []).map(x => x.item_id).filter(Boolean), itens = [];
  for (let i = 0; i < ids.length; i += 50) {
    const r = dado(await t('shopee_get_items_batch', { shopId: conta, item_id_list: ids.slice(i, i + 50).map(Number) }));
    for (const b of ((r?.response || r)?.item_list || [])) {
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
  const lido = dado(await t('shopee_get_items_batch', { shopId: conta, item_id_list: [Number(id)] }));
  const base = (lido?.response || lido)?.item_list?.[0];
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
// Caminho exclusivo do agente: lê o anúncio da loja, cota o payload inteiro,
// envia exatamente os centavos cotados e relê todos os preços. Não muda o lote manual.
async function aplicarGuardado(t, {mkt, conta, id, pct}, conferir) {
  const falha=erro=>({ok:false,erro});
  if (typeof conferir!=='function'||!/^\d{1,18}$/.test(conta)
      || !['shopee','ml'].includes(mkt) || !(mkt==='ml'?ID_ML.test(id):/^\d{5,15}$/.test(id))
      || !Number.isFinite(pct)||!pct||pct< -50||pct>100) return falha('Proposta de preço inválida');
  const unico=(lista, campo, valor)=>Array.isArray(lista)&&lista.length===1&&String(lista[0]?.[campo])===valor?lista[0]:null;
  const ler=async ()=>{
    if (mkt==='ml') {
      const r=await t('raw_read',{method:'GET',path:`/items/${id}?attributes=id,seller_id,status,currency_id,price,original_price,variations`,meliUserId:conta});
      const it=dado(r), p=Number(it?.price);
      if(erroDe(r)||it?.id!==id||String(it.seller_id)!==conta||it.status!=='active'||it.currency_id!=='BRL'
        || !Array.isArray(it.variations)||!(p>0)|| (it.original_price!=null&&Number(it.original_price)!==p)) return null;
      if (!it.variations.length) return [{variacao:null,de:p}];
      if (it.variations.some(v=>v?.price==null||Number(v.price)!==p)) return null;
      return it.variations.map(v=>({variacao:String(v.id??''),de:p}));
    }
    const q={shopId:conta,item_id:Number(id)};
    const r=await t('shopee_get_items_batch',{shopId:conta,item_id_list:[q.item_id]});
    const d=dado(r), it=unico((d?.response||d)?.item_list,'item_id',id);
    if(erroDe(r)||!it||it.item_status!=='NORMAL'||typeof it.has_model!=='boolean') return null;
    const de=x=>{
      if(!Array.isArray(x?.price_info)||x.price_info.length!==1) return null;
      const i=x.price_info[0],p=Number(i?.original_price);
      return p>0&&Number(i.current_price)===p&&(!i.currency||i.currency==='BRL')?p:null;
    };
    if (!it.has_model) return [{variacao:null,de:de(it)}];
    const r2=await t('shopee_get_models',q), d2=dado(r2), corpo=d2?.response||d2;
    if(erroDe(r2)||!Array.isArray(corpo?.model)||corpo.more||corpo.has_next_page) return null;
    return corpo.model.map(v=>({variacao:String(v?.model_id??''),de:de(v)}));
  };
  const valido=lista=>Array.isArray(lista)&&lista.length>0&&lista.length<=50
    &&lista.every(v=>v.de>0&&Number.isFinite(v.de)&&Math.abs(v.de*100-Math.round(v.de*100))<1e-6
      &&(v.variacao===null?lista.length===1:/^[1-9]\d{0,18}$/.test(v.variacao)&&(mkt!=='shopee'||Number.isSafeInteger(Number(v.variacao)))))
    &&new Set(lista.map(v=>v.variacao)).size===lista.length;
  const iguais=(v,a,b)=>valido(v)&&v.length===a.length&&v.every(x=>a.some(y=>y.variacao===x.variacao&&x.de===y[b]));
  let enviada=false;
  try {
    const antes=await ler();
    if(!valido(antes)) return falha('Não confirmei preços de todas as variações ou há promoção ativa');
    const linhas=antes.map(v=>({...v,para:precoNoLimite(v.de,pct)}));
    if(linhas.some(v=>!(v.para>0)||v.para===v.de)) return falha('Reajuste não altera todos os preços em centavos');
    const gate=await conferir(linhas);
    if(!gate?.ok) return falha(gate?.erro||'Margem individual não confirmada');
    if(!iguais(await ler(),linhas,'de')) return falha('Preço ou variações mudaram durante a conferência');
    const variacoes=linhas[0].variacao!==null, p=linhas[0].para;
    enviada=true;
    const r=mkt==='ml'
      ? variacoes?await t('ml_update_variations_price',{account_id:conta,item_id:id,price:p})
        :await t('update_item',{meliUserId:conta,item_id:id,price:p})
      : await t('shopee_update_price',{shopId:conta,item_id:Number(id),...(variacoes
        ?{price_list:linhas.map(v=>({model_id:Number(v.variacao),original_price:v.para}))}:{price:p})});
    if(erroDe(r)||(dado(r)?.response||dado(r))?.failure_list?.length) return {...falha('Marketplace recusou ou aplicou parcialmente; conferir antes de tentar novamente'),enviada};
    if(!iguais(await ler(),linhas,'para')) return {...falha('Marketplace ainda não confirmou todos os preços'),enviada};
    return {ok:true,de:Math.min(...linhas.map(v=>v.de)),para:Math.min(...linhas.map(v=>v.para)),linhas};
  } catch (_) { return {...falha('Marketplace não confirmou a leitura ou a atualização'),enviada}; }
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

module.exports = { precoNoLimite, ler, aplicar, aplicarGuardado, novoPreco, MAX_APLICAR };
