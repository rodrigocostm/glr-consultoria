'use strict';
const { PISO, CONTAS }=require('./_gestor-ia-margem-zion');
const has=(o,k)=>o!=null&&Object.hasOwn(o,k);
function valor(v){
  if(typeof v==='number')return Number.isFinite(v)&&v>=0?v:null;
  if(typeof v==='string'&&/^\d+(\.\d+)?$/.test(v.trim())){const n=Number(v);return Number.isFinite(n)&&n>=0?n:null}
  return null;
}
function dinheiro(v,modo='centavos'){
  const n=valor(v);if(n===null||n>1e7)return null;
  return modo==='despesa'?Math.ceil(n*100-1e-7):Math.round(n*100);
}
function conta({preco,custo,taxa,frete,aliquota,extras}){
  const p=dinheiro(preco),c=dinheiro(custo,'despesa'),t=dinheiro(taxa,'despesa'),f=dinheiro(frete,'despesa'),a=valor(aliquota);
  const faltam=[];
  if(!(p>0))faltam.push('preço');if(!(c>0))faltam.push('custo individual');
  if(t==null)faltam.push('taxa');if(f==null)faltam.push('frete');if(a==null||a>100)faltam.push('impostos');
  if(!Array.isArray(extras)||extras.some(e=>!e||!['pct','fixo'].includes(e.tipo)||valor(e.valor)==null))faltam.push('despesas adicionais');
  if(faltam.length)return {estado:'sem_base',faltam};
  const imp=Math.ceil(p*a/100-1e-7);
  let adicionais=0;
  for(const e of extras)adicionais+=e.tipo==='pct'?Math.ceil(p*valor(e.valor)/100-1e-7):dinheiro(e.valor,'despesa')??Number.POSITIVE_INFINITY;
  if(!Number.isSafeInteger(adicionais))return {estado:'sem_base',faltam:['despesas adicionais']};
  const lucro=p-c-t-f-imp-adicionais;
  return {estado:lucro*100>=PISO*p?'atinge_piso':'abaixo_do_piso',preco:p/100,custo:c/100,taxa:t/100,frete:f/100,impostos:imp/100,adicionais:adicionais/100,lucro:lucro/100,margem:lucro*100/p};
}
function validarItem(it,anuncio,conta=CONTAS.ml){
  if(String(it?.seller_id)!==conta||it.id!==anuncio||!Array.isArray(it.variations)||it.variations.length>60)return null;
  const ids=it.variations.map(v=>String(v?.id??''));
  if(ids.some(id=>!/^[1-9]\d{0,18}$/.test(id))||new Set(ids).size!==ids.length)return null;
  return ids.length?ids:[null];
}
function tarifaNoPreco(res,preco){
  const d=res?.data??res;
  if(Array.isArray(d)||d?.error)return null;
  if(has(d,'sale_fee_amount'))return valor(d.sale_fee_amount);
  const t=d?.sale_fee_details, pct=valor(t?.percentage_fee),fixo=valor(t?.fixed_fee);
  return pct==null||fixo==null?null:preco*pct/100+fixo;
}
async function cotar({read,docs,anuncio,preco,conta:contaId=CONTAS.ml}){
  if(typeof anuncio!=='string'||!/^MLB[1-9]\d{5,17}$/.test(anuncio)||typeof preco!=='number'||!(dinheiro(preco)>0)||Math.abs(Math.round(preco*100)-preco*100)>1e-6)return {status:400,error:'Informe um anúncio MLB e o preço em reais, com até duas casas.'};
  const meliUserId=String(contaId);
  const r=await read('raw',{method:'GET',path:'/items/'+anuncio,meliUserId});
  const it=r?.data??r, ids=validarItem(it,anuncio,meliUserId);
  if(!ids)return {status:422,error:'Não confirmei que o anúncio e todas as variações pertencem à conta selecionada.'};
  const dados=await docs();
  const cat=it.category_id, tipo=it.listing_type_id, condicao=it.condition, log=it.shipping?.logistic_type, modo=it.shipping?.mode;
  const valida=/^MLB\d+$/.test(cat||'')&&/^[a-z_][a-z_0-9]{1,35}$/.test(tipo||'')&&/^[a-z_][a-z_0-9]{1,35}$/.test(log||'')&&/^(new|used)$/.test(condicao||'')&&modo==='me2'&&it.currency_id==='BRL';
  const query=obj=>Object.entries(obj).map(([k,v])=>k+'='+encodeURIComponent(v)).join('&');
  const total=ids.length;
  // Uma rodada audita um anúncio e no máximo oito variações; lotes maiores
  // pedem uma nova rotina, não uma amostra que pudesse dar o lote como aprovado.
  if(total>8)return {status:422,error:'Limite de variações por auditoria excedido.'};
  const base={category_id:cat,listing_type_id:tipo,currency_id:'BRL',logistic_type:log};
  const get=path=>read('raw',{method:'GET',path,meliUserId}).catch(()=>null);
  const feeReq=valida?get('/sites/MLB/listing_prices?'+query({...base,price:preco.toFixed(2),shipping_modes:modo,shipping_mode:modo})):null;
  const [rt,fretes]=await Promise.all([feeReq,Promise.all(ids.map(async id=>{
    if(!valida)return null;
    const q={...base,item_id:anuncio,item_price:preco.toFixed(2),mode:modo,condition:condicao,free_shipping:true,...(id==null?{}:{variation_id:id})};
    const rf=await get('/users/'+meliUserId+'/shipping_options/free?'+query(q));
    const raw=(rf?.data??rf)?.coverage?.all_country?.list_cost;
    const v=valor(raw);
    // Zero exige confirmação independente; não deixar contexto incompleto virar frete grátis.
    return v>0?v:null;
  }))]);
  const body=rt?.data??rt;
  const tarif=Array.isArray(body)?body.filter(x=>x?.listing_type_id===tipo&&(!x.currency_id||x.currency_id==='BRL')):body?.listing_type_id===tipo?[body]:[];
  const taxa=tarif.length===1?tarifaNoPreco(tarif[0],preco):null;
  const linhas=ids.map((id,i)=>{
    const chave=id==null?anuncio:anuncio+'#'+id;
    const custo=has(dados.custos,chave)?dados.custos[chave]:null;
    const aliquota=has(dados.aliquotas,meliUserId)?dados.aliquotas[meliUserId]:null;
    return {variacao:id,...conta({preco,custo,taxa,frete:fretes[i],aliquota,extras:dados.extras})};
  });
  return {status:200,anuncio,preco,piso:PISO,linhas,estimativa:true,todas_atingem:linhas.every(x=>x.estado==='atinge_piso'),publicado:false};
}
module.exports={conta,cotar,validarItem,tarifaNoPreco};
