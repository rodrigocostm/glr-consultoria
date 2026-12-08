// Fluxo de desconto comum: projetado para nunca criar/alterar sem pedido
// confirmado e só declarar sucesso após releitura da campanha e do preço.
const id = (v, zero = false) => {
  const s = String(v ?? ''), n = Number(s);
  return /^\d{1,16}$/.test(s) && Number.isSafeInteger(n) && n >= (zero?0:1) ? n : null;
};
const cp = v => {
  const n = Number(v); return n > 0 && Number.isFinite(n) ? Math.round(n*100) : null;
};
const clean = v => String(v || '').trim().replace(/\s+/g,' ').slice(0,160);
function dados(r) {
  for (const x of [r,r?.data,r?.response,r?.data?.response]) {
    if (x?.error && String(x.error).trim()!=='0') throw new Error(clean(x.message || x.error));
  }
  return r?.data?.response ?? r?.response ?? r?.data ?? r;
}
function entrada(p={},agora=Math.floor(Date.now()/1000)) {
  const shop = id(p.shopId), item_id=id(p.item_id), model_id=id(p.model_id,true);
  if (!shop || !item_id || model_id==null) throw new Error('Selecione uma loja, um produto e uma variação válidos.');
  if (p.confirmado!==true) throw new Error('Confirme os dados da campanha antes de enviar.');
  const nome=clean(p.nome), ini=p.ini, fim=p.fim, preco=p.preco_centavos, anterior=p.preco_cheio_centavos, limite=p.limite ?? 0;
  const retomar=p.retomar_id == null || p.retomar_id==='' ? null : id(p.retomar_id);
  if ([ini,fim,preco,anterior].some(n=>!Number.isSafeInteger(n)) || preco<1 || preco>=anterior || anterior>100000000 || nome.length<2 || nome.length>50 || p.retomar_id && !retomar) {
    throw new Error('Confira o nome da campanha e o preço, que deve ser menor que o preço cheio.');
  }
  if (!Number.isInteger(limite)||limite<0||limite>9999) throw new Error('O limite por comprador deve ser um número inteiro de 0 a 9999.');
  if (ini < agora+3600 || ini>agora+179*86400 || fim-ini<3600 || fim-ini>=180*86400) {
    throw new Error('Agende o início com pelo menos 1 hora de antecedência e duração entre 1 hora e menos de 180 dias.');
  }
  return {shopId:String(shop),item_id,model_id,nome,ini,fim,preco,anterior,limite,retomar};
}
const tem=(obj,k)=>Object.prototype.hasOwnProperty.call(obj||{},k);
function contrato(criar,adicionar,p) {
  const proj=criar?.properties, add=adicionar?.properties;
  if (!['discount_name','start_time','end_time'].every(k=>tem(proj,k)) || !['discount_id','item_list'].every(k=>tem(add,k))) {
    throw new Error('A integração não confirmou o formato para criar descontos. Nada foi alterado.');
  }
  if ((criar.required||[]).some(k=>!['shopId','discount_name','start_time','end_time'].includes(k)) || (adicionar.required||[]).some(k=>!['shopId','discount_id','item_list'].includes(k))) {
    throw new Error('A integração exige campos extras para este desconto. Nada foi alterado.');
  }
  const itemSchema=add.item_list?.items, itemProps=itemSchema?.properties;
  if (!tem(itemProps,'item_id')) throw new Error('A integração não confirmou o cadastro de produtos na campanha.');
  const item={item_id:p.item_id};
  if (tem(itemProps,'purchase_limit')) item.purchase_limit=p.limite;
  else if (p.limite) throw new Error('A integração não confirmou o limite por comprador. Nada foi alterado.');
  if (p.model_id===0) {
    const campo=['promotion_price','item_promotion_price'].find(k=>tem(itemProps,k));
    if (!campo) throw new Error('O formato de preço do produto não foi confirmado pela integração.');
    item[campo]=p.preco/100;
  } else {
    const m=itemProps.model_list?.items, mp=m?.properties;
    const campo=['model_promotion_price','promotion_price'].find(k=>tem(mp,k));
    if (!tem(mp,'model_id') || !campo) throw new Error('O formato de preço das variações não foi confirmado pela integração.');
    const modelo={model_id:p.model_id,[campo]:p.preco/100};
    if ((m.required||[]).some(k=>!tem(modelo,k))) throw new Error('A Shopee exige mais informações para incluir essa variação no desconto.');
    item.model_list=[modelo];
  }
  if ((itemSchema.required||[]).some(k=>!tem(item,k))) throw new Error('A Shopee exige mais informações para incluir esse produto no desconto.');
  return item;
}
async function conferirProduto(t,p) {
  const d=dados(await t('shopee_get_items_batch',{shopId:p.shopId,item_id_list:[p.item_id]}));
  const it=Array.isArray(d?.item_list)?d.item_list.find(x=>id(x.item_id)===p.item_id):null;
  if (!it || it.item_status && it.item_status!=='NORMAL') throw new Error('O anúncio não está ativo na loja selecionada.');
  let ms=Array.isArray(it.models)?it.models:[];
  if ((p.model_id || it.has_model===true) && !ms.length) {
    const m=dados(await t('shopee_get_models',{shopId:p.shopId,item_id:p.item_id}));
    ms=Array.isArray(m?.model)?m.model:[];
    if (!ms.length) throw new Error('Não consegui confirmar as variações deste anúncio.');
  }
  if (ms.length && p.model_id===0 || !ms.length && p.model_id!==0) throw new Error('Selecione uma variação válida do anúncio.');
  const alvo=ms.length?ms.find(m=>id(m.model_id)===p.model_id):it;
  if (!alvo) throw new Error('A variação não pertence a este anúncio da loja.');
  const cheio=cp(alvo.price_info?.[0]?.original_price ?? alvo.price_info?.[0]?.current_price);
  if (cheio!==p.anterior || p.preco>=cheio) throw new Error('O preço cheio mudou na Shopee. Atualize a tela e confira a margem antes de tentar de novo.');
}
async function acharCampanha(t,p) {
  const encontradas=[];
  for (let page_no=1;page_no<=3;page_no++) {
    const d=dados(await t('shopee_get_discount_list',{shopId:p.shopId,discount_status:'upcoming',page_no,page_size:100}));
    const a=d?.discount_list ?? (d?.more===false && !Object.keys(d).some(k=>!['more','total_count'].includes(k)) && (!d.total_count || Number(d.total_count)===0) ? [] : null);
    if (!Array.isArray(a)) throw new Error('Não consegui conferir as campanhas programadas. Nenhuma campanha nova foi enviada.');
    for (const x of a) if (x?.discount_name===p.nome && Number(x.start_time)===p.ini && Number(x.end_time)===p.fim && id(x.discount_id)) encontradas.push(id(x.discount_id));
    if (!d.more) return [...new Set(encontradas)];
  }
  throw new Error('A lista de campanhas não pôde ser conferida por completo. Nenhuma campanha nova foi enviada.');
}
async function detalhe(t,p,discount_id) {
  const d=dados(await t('shopee_get_discount',{shopId:p.shopId,discount_id,page_no:1,page_size:50}));
  if (id(d?.discount_id)!==discount_id || d?.discount_name!==p.nome || Number(d.start_time)!==p.ini || Number(d.end_time)!==p.fim) throw new Error('A Shopee não confirmou os dados desta campanha.');
  const itens=d.item_list ?? (d.more===false && (!d.total_count || Number(d.total_count)===0) ? []:null);
  if(!Array.isArray(itens)) throw new Error('A Shopee não confirmou os produtos desta campanha.');
  const it=itens.find(x=>id(x.item_id)===p.item_id);
  const m=p.model_id ? it?.model_list?.find(x=>id(x.model_id)===p.model_id) : null;
  const preco=p.model_id ? cp(m?.model_promotion_price ?? m?.promotion_price) : cp(it?.item_promotion_price ?? it?.promotion_price);
  return {confirmada:preco===p.preco,vazia:itens.length===0 && !d.more};
}
async function criar(t,params,agora) {
  const p=entrada(params,agora);
  const [criarSchema,itemSchema,campanhas]=await Promise.all([
    t('describe_action',{action_name:'shopee_add_discount'}).then(dados),
    t('describe_action',{action_name:'shopee_add_discount_item'}).then(dados),
    acharCampanha(t,p),
    conferirProduto(t,p)
  ]);
  const item=contrato(criarSchema,itemSchema,p);
  if (campanhas.length>1) throw new Error('Há mais de uma campanha com esse nome e período. Escolha outro nome ou confira a Central da Shopee.');
  let discount_id=campanhas[0]||null;
  if (discount_id) {
    const atual=await detalhe(t,p,discount_id);
    if(atual.confirmada)return {ok:true,discount_id,reaproveitada:true};
    if (!atual.vazia) throw new Error('Já há uma campanha com esse nome e período que contém produtos. Edite o desconto existente ou use outro nome.');
    if(p.retomar!==discount_id)return {ok:false,retomar_id:discount_id,mensagem:'Já existe uma campanha vazia com esse nome e período. Confira e confirme para adicionar o produto, sem criar outra.'};
  } else {
    if(p.retomar)throw new Error('Não confirmei a campanha pendente na Shopee. Atualize a tela antes de continuar.');
    try {
      const r=dados(await t('shopee_add_discount',{shopId:p.shopId,discount_name:p.nome,start_time:p.ini,end_time:p.fim}));
      discount_id=id(r?.discount_id);
    } catch(e){
      return {ok:false,incerto:true,mensagem:'Não confirmei se a campanha foi criada. Confira na Shopee antes de repetir. '+clean(e.message)};
    }
    if(!discount_id)return {ok:false,incerto:true,mensagem:'A Shopee não devolveu o número da campanha. Confira antes de enviar outro desconto.'};
  }
  let erro=null;
  try {
    const r=dados(await t('shopee_add_discount_item',{shopId:p.shopId,discount_id,item_list:[item]}));
    const e=r?.error_list?.[0] ?? r?.failure_list?.[0];
    if(e)erro=clean(e.fail_message||e.fail_error||e.message||e.error);
  } catch(e){erro=clean(e.message);}
  try {
    const v=await detalhe(t,p,discount_id);
    if(v.confirmada)return {ok:true,discount_id};
    if(v.vazia)return {ok:false,retomar_id:discount_id,mensagem:'Campanha criada, mas sem produto confirmado. '+(erro||'Confira o preço e reenvie só o produto nesta campanha.')};
  } catch(e){erro=erro||clean(e.message);}
  return {ok:false,incerto:true,discount_id,mensagem:'Campanha nº '+discount_id+' localizada, mas o preço não foi confirmado. Atualize antes de reenviar. '+(erro||'')};
}
module.exports={criar,entrada,contrato};
