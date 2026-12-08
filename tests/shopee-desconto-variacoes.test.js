const {test}=require('node:test');
const assert=require('node:assert/strict');
const {criar,adicionarExistente}=require('../api/_shopee-discount-create');
const agora=1796752000;
const modelos=[
 {model_id:'41',preco_centavos:19790,preco_cheio_centavos:24699},
 {model_id:'40',preco_centavos:19900,preco_cheio_centavos:22999}
];
const campanha={nome:'PromoçãoGLR',ini:agora+7200,fim:agora+90000,discount_id:'20'};
const p={shopId:'10',item_id:'30',modelos,limite:0,confirmado:true,...campanha};
const schema={properties:{discount_id:{},item_list:{items:{properties:{
 item_id:{},purchase_limit:{},model_list:{items:{properties:{model_id:{},model_promotion_price:{}}}}
}}}}};
const dados=response=>({data:{response}});
function sim({nova=false,muda=[],itemId=30,shopId=10,parcial=false,ignoraSegundo=false,semBranco=false,temAnuncio=false,limiteSchema=false}={}){
 const calls=[], escritas=()=>calls.filter(([a])=>/^shopee_(add|update)/.test(a));
 const meta={discount_id:20,discount_name:p.nome,start_time:p.ini,end_time:p.fim,status:'upcoming'};
 let cadastradas=temAnuncio?[{model_id:40,model_promotion_price:191}]:[],criada=!nova;
 const baseBranco={model_id:40,price_info:[{original_price:229.99}]};
 const basePreto={model_id:41,price_info:[{original_price:246.99}]};
 const t=async(a,q)=>{
   calls.push([a,q]);
   if (a==='shopee_get_items_batch')return dados({item_list:[{item_id:30,shop_id:shopId,item_status:'NORMAL',has_model:true,models:[baseBranco]}]});
   if (a==='shopee_get_models')return dados({item_id:itemId,model:[...(semBranco?[]:[baseBranco]),basePreto,{model_id:99,model_status:'MODEL_DELETED'},...muda]});
   if (a==='shopee_get_discount_list')return dados({discount_list:criada?[meta]:[],more:false});
   if (a==='shopee_get_discount')return dados({...meta,more:false,item_list:cadastradas.length?[{item_id:30,model_list:cadastradas}]:[]});
   if (a==='describe_action') {
     if(q.action_name==='shopee_add_discount')return {data:{properties:{discount_name:{},start_time:{},end_time:{}}}};
     const s=structuredClone(schema);
     if(limiteSchema)s.properties.item_list.items.properties.model_list.maxItems=1;
     return {data:s};
   }
   if(a==='shopee_add_discount'){criada=true;return dados({discount_id:20});}
   if(a==='shopee_add_discount_item'){
     cadastradas=q.item_list[0].model_list.map(m=>({...m}));
     if(parcial)cadastradas.pop();
     if(ignoraSegundo)cadastradas.at(-1).model_promotion_price=31;
     return dados({count:1,discount_id:20});
   }
   throw Error('ação não simulada');
 };
 return {t,calls,escritas};
}
test('uma inclusão reúne todas as variações num único item, com preço individual e sem criar nova campanha',async()=>{
 const a=sim();const r=await adicionarExistente(a.t,p,()=>agora);assert.equal(r.ok,true);assert.equal(r.discount_id,20);assert.deepEqual(r.item.model_list.map(m=>m.model_promotion_price),[197.9,199]);
 assert.deepEqual(a.escritas(),[['shopee_add_discount_item',{shopId:'10',discount_id:20,item_list:[{item_id:30,purchase_limit:0,model_list:[
   {model_id:41,model_promotion_price:197.9},{model_id:40,model_promotion_price:199}
 ]}]}]]);
 assert.equal(a.calls.filter(([a])=>a==='shopee_get_models').length,1);
 assert.equal(a.calls.at(-1)[0],'shopee_get_discount');
});
test('criação de campanha também inclui e verifica ambas as variações sem chamar preço cheio',async()=>{
 const a=sim({nova:true});assert.deepEqual(await criar(a.t,p,agora),{ok:true,discount_id:20});
 assert.deepEqual(a.escritas().map(([a])=>a),['shopee_add_discount','shopee_add_discount_item']);
 assert.equal(a.escritas()[1][1].item_list[0].model_list.length,2);
});
test('a lista oficial de variações precisa ser completa, da loja e do anúncio escolhido',async()=>{
 for(const [opts,entrada] of [
  [{}, {...p,modelos:modelos.slice(0,1)}],
  [{}, {...p,modelos:[modelos[0],modelos[0]]}],
  [{semBranco:true},p],
  [{itemId:55},p],
  [{shopId:11},p],
  [{muda:[{model_id:42,price_info:[{original_price:200}]}]},p],
  [{limiteSchema:true},p]
 ]){
   const a=sim(opts);await assert.rejects(()=>adicionarExistente(a.t,entrada,()=>agora));assert.equal(a.escritas().length,0);
 }
});
test('preço cheio alterado em qualquer variação bloqueia inclusão e evita campanha vazia',async()=>{
 const a=sim({nova:true});
 await assert.rejects(()=>criar(a.t,{...p,modelos:modelos.map(m=>m.model_id==='40'?{...m,preco_cheio_centavos:23999}:m)},agora),/preço cheio mudou/);
 assert.equal(a.escritas().length,0);
});
test('preço faltando ou diferente na releitura nunca vira confirmado e a escrita não se repete',async()=>{
 for(const op of [{parcial:true},{ignoraSegundo:true}]){
  const a=sim(op);const r=await adicionarExistente(a.t,p,()=>agora,async()=>{});
  assert.equal(r.ok,false);assert.equal(r.incerto,true);assert.equal(a.escritas().length,1);
 }
});
test('anúncio já incluído com só uma variação não é sobrescrito pela inclusão em lote',async()=>{
 const a=sim({temAnuncio:true});
 await assert.rejects(()=>adicionarExistente(a.t,p,()=>agora),/já está na campanha/);
 assert.equal(a.escritas().length,0);
});
