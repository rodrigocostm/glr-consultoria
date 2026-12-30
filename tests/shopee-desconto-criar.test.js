const {test}=require('node:test');
const assert=require('node:assert/strict');
const {criar}=require('../api/_shopee-discount-create');
const agora=1796752000;
const p={shopId:'10',item_id:'30',model_id:'0',nome:'Desconto Dezembro',ini:agora+7200,fim:agora+86400,preco_centavos:8700,preco_cheio_centavos:10000,confirmado:true,limite:2};
const wrap=response=>({status:200,data:{error:'',response}});
const obj=properties=>({properties:Object.fromEntries(properties.map(k=>[k,{}]))});
function ambiente({modelo=false, existente=false, cheio=100, semSchema=false, rejeita=false, semVerificacao=false, ocupado=false, aceitaMasCai=false, campo='promotion_price', perdeId=false, generico=false, recusa=false}={}) {
 let criou=existente, enviado=ocupado, valor=ocupado?99:0;
 const calls=[],x={discount_id:20,discount_name:p.nome,start_time:p.ini,end_time:p.fim,status:'upcoming'};
 const t=async (a,q)=>{
   calls.push([a,q]);
   if (a==='describe_action') {
     if(semSchema)return {status:200,data:{}};
     const simples=q.action_name==='shopee_add_discount';
     const out=simples?(generico?{action:'shopee_add_discount',required:[],properties:{params:{type:'object',additionalProperties:true},shopId:{type:'string'}}}:obj(['discount_name','start_time','end_time'])):{properties:{discount_id:{},item_list:{items:{properties:{item_id:{},purchase_limit:{},[campo]:{},model_list:{items:obj(['model_id','model_promotion_price'])}}}}}};
     return {status:200,data:out};
   }
   if(a==='shopee_get_items_batch')return wrap({item_list:[{item_id:30,item_status:'NORMAL',price_info:[{original_price:cheio}],models:modelo?[{model_id:40,price_info:[{original_price:cheio}]},{model_id:41,price_info:[{original_price:120}]}]:[]}]});
   if(a==='shopee_get_discount_list')return wrap(criou?{discount_list:[x],more:false}:{more:false});
   if(a==='shopee_add_discount') {
     // a Shopee lê o corpo do nível de cima: sem discount_name ali, recusa e não cria
     if(recusa||q.discount_name==null)return {status:200,data:{error:'error_param',message:'Wrong parameters, detail: discount_name: This field is required.'}};
     criou=true;if(perdeId)throw Error('timeout externo');return wrap({discount_id:20});}
   if(a==='shopee_add_discount_item'){
     if(rejeita)return wrap({error_list:[{fail_message:'Reprovado'}]});
     enviado=true; valor=q.item_list[0].model_list?.[0]?.model_promotion_price??q.item_list[0][campo];
     if(aceitaMasCai)throw Error('timeout externo');
     return wrap({count:1,discount_id:20});
   }
   if(a==='shopee_get_discount') {
     if(semVerificacao&&enviado)throw Error('timeout na leitura');
     return wrap({...x,more:false,item_list:enviado?[modelo?{item_id:30,model_list:[{model_id:40,model_promotion_price:valor}]}:{item_id:30,item_promotion_price:valor}]:[]});
   }
   throw Error('ação não simulada');
 };
 return {t,calls,escritas:()=>calls.filter(([a])=>/add_discount/.test(a))};
}
test('popula e verifica um desconto comum novo sem alteração no preço cheio',async()=>{
 const a=ambiente();assert.deepEqual(await criar(a.t,p,agora),{ok:true,discount_id:20});
 assert.deepEqual(a.escritas(),[
  ['shopee_add_discount',{shopId:'10',discount_name:p.nome,start_time:p.ini,end_time:p.fim}],
  ['shopee_add_discount_item',{shopId:'10',discount_id:20,item_list:[{item_id:30,purchase_limit:2,promotion_price:87,item_promotion_price:87}]}]
 ]);
 assert.equal(a.calls.at(-1)[0],'shopee_get_discount');
});
test('aceita a chave de preço que o conector anuncia e envia uma só variação',async()=>{
 const a=ambiente({campo:'item_promotion_price'});await criar(a.t,p,agora);
 assert.equal(a.escritas()[1][1].item_list[0].item_promotion_price,87);
 const b=ambiente({modelo:true});await criar(b.t,{...p,model_id:'40'},agora);
 assert.deepEqual(b.escritas()[1][1].item_list[0],{item_id:30,purchase_limit:2,model_list:[{model_id:40,model_promotion_price:87}]});
});
test('não envia sem confirmação, com data inválida, conta ausente, ou preço acima do cheio',async()=>{
 for(const extras of [{confirmado:false},{ini:agora+10},{fim:p.ini+30},{shopId:null},{preco_centavos:10001}]){
  const a=ambiente();
  await assert.rejects(()=>criar(a.t,{...p,...extras},agora));
  assert.equal(a.calls.length,0);
 }
});
test('não abre campanha sem contrato reconhecido, preço atual e variação da loja',async()=>{
 for(const [opts,extras] of [[{semSchema:true},{}],[{cheio:99},{}],[{modelo:true},{model_id:'99'}]]){
  const a=ambiente(opts);
  await assert.rejects(()=>criar(a.t,{...p,...extras},agora));
  assert.equal(a.escritas().length,0);
 }
});
test('nova tentativa numa campanha vazia exige confirmação para retomar e nunca duplica',async()=>{
 const a=ambiente({existente:true});
 const primeira=await criar(a.t,p,agora);
 assert.equal(primeira.retomar_id,20);assert.equal(a.escritas().length,0);
 assert.equal((await criar(a.t,{...p,retomar_id:20},agora)).ok,true);
 assert.deepEqual(a.escritas().map(([a])=>a),['shopee_add_discount_item']);
 assert.equal((await criar(a.t,p,agora)).reaproveitada,true);
 assert.equal(a.escritas().length,1);
});
test('uma campanha existente com outro preço não é alterada',async()=>{
 const a=ambiente({existente:true,ocupado:true});
 await assert.rejects(()=>criar(a.t,{...p,retomar_id:20},agora),/contém produtos/);
 assert.equal(a.escritas().length,0);
});
test('recusa do produto separa campanha criada, sem informar promoção ativa',async()=>{
 const a=ambiente({rejeita:true}), r=await criar(a.t,p,agora);
 assert.equal(r.ok,false);assert.equal(r.retomar_id,20);assert.match(r.mensagem,/Reprovado/);
});
test('se a confirmação de leitura falha, não repete o envio',async()=>{
 const a=ambiente({semVerificacao:true}),r=await criar(a.t,p,agora);
 assert.equal(r.ok,false);assert.equal(r.incerto,true);assert.equal(a.escritas().length,2);
 const b=ambiente({aceitaMasCai:true});assert.equal((await criar(b.t,p,agora)).ok,true);
});
test('timeout ao criar, sem ID, não adiciona produto nem tenta criar outra vez',async()=>{
 const a=ambiente({perdeId:true}), r=await criar(a.t,p,agora);
 assert.equal(r.incerto,true);
 assert.deepEqual(a.escritas().map(([a])=>a),['shopee_add_discount']);
});

test('usa params com os campos oficiais quando a Tiops anuncia o envelope genérico de criação',async()=>{
 const a=ambiente({generico:true});
 assert.equal((await criar(a.t,p,agora)).ok,true);
 const campos={discount_name:p.nome,start_time:p.ini,end_time:p.fim};
 assert.deepEqual(a.escritas()[0],['shopee_add_discount',{shopId:'10',...campos,params:campos}]);
});

test('recusa de parâmetro da Shopee não fica incerta: nada foi criado e o item não é enviado',async()=>{
 const a=ambiente({generico:true,recusa:true}), r=await criar(a.t,p,agora);
 assert.equal(r.ok,false);assert.equal(r.recusada,true);assert.equal(r.incerto,undefined);
 assert.match(r.mensagem,/nada foi criado/);
 assert.deepEqual(a.escritas().map(([a])=>a),['shopee_add_discount']);
});

test('anúncio sem variação leva o preço no campo oficial da Shopee (item_promotion_price)',async()=>{
 const a=ambiente({generico:true});
 assert.equal((await criar(a.t,p,agora)).ok,true);
 const [,q]=a.escritas().find(([x])=>x==='shopee_add_discount_item');
 assert.equal(q.item_list[0].item_promotion_price,87);
 assert.equal(q.item_list[0].promotion_price,87);
});
