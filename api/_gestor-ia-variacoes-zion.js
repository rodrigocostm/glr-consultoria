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
function validarItem(it,anuncio){
  if(String(it?.seller_id)!==CONTAS.ml||it.id!==anuncio||!Array.isArray(it.variations)||it.variations.length>60)return null;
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
async function cotar({read,docs,anuncio,preco}){
  if(typeof anuncio!=='string'||!/^MLB[1-9]\d{5,17}$/.test(anuncio)||typeof preco!=='number'||!(dinheiro(preco)>0)||Math.abs(Math.round(preco*100)-preco*100)>1e-6)return {status:400,error:'Informe um anúncio MLB e o preço em reais, com até duas casas.'};
  const meliUserId=CONTAS.ml;
  const r=await read('raw',{method:'GET',path:'/items/'+anuncio,meliUserId});
  const it=r?.data??r, ids=validarItem(it,anuncio);
  if(!ids)return {status:422,error:'Não confirmei que o anúncio e todas as variações pertencem à Zion.'};
  const dados=await docs();
  const cat=it.category_id, tipo=it.listing_type_id;
  const validarTaxa=/^MLB\d+$/.test(cat||'')&&/^[a-z_][a-z_0-9]{1,35}$/.test(tipo||'');
  const [rt,rf]=await Promise.all([
    validarTaxa?read('ml_listing_fees',{meliUserId,price:preco,category_id:cat,listing_type_id:tipo}).catch(()=>null):null,
    it.shipping?.mode==='me2'?read('raw',{method:'GET',path:'/users/'+meliUserId+'/shipping_options/free?item_id='+anuncio+'&item_price='+preco.toFixed(2),meliUserId}).catch(()=>null):null,
  ]);
  const taxa=tarifaNoPreco(rt,preco);
  const frete=valor((rf?.data??rf)?.coverage?.all_country?.list_cost);
  const linhas=ids.map(id=>{
    const chave=id==null?anuncio:anuncio+'#'+id;
    const custo=has(dados.custos,chave)?dados.custos[chave]:null;
    const aliquota=has(dados.aliquotas,meliUserId)?dados.aliquotas[meliUserId]:null;
    return {variacao:id,...conta({preco,custo,taxa,frete,aliquota,extras:dados.extras})};
  });
  return {status:200,anuncio,preco,piso:PISO,linhas,todas_atingem:linhas.every(x=>x.estado==='atinge_piso'),publicado:false};
}
module.exports={conta,cotar,validarItem,tarifaNoPreco};
