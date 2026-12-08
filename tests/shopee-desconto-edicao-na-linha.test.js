const {test}=require('node:test');
const assert=require('node:assert/strict');
const {editar}=require('../api/_shopee-discount-edit');
const p={shopId:'10',discount_id:'20',item_id:'30',confirmado:true,precos:[
 {model_id:41,preco_atual_centavos:13500,preco_novo_centavos:13190},
 {model_id:42,preco_atual_centavos:13500,preco_novo_centavos:14000},
]};
function ambiente({aplica=2,edicaoParcial=false,invalida=false,expirado=false,semReleitura=false,precoMuda=false}={}){
 const calls=[], itens=[40,41,42].map(id=>({model_id:id,model_original_price:168,model_promotion_price:id===42&&precoMuda?134:135}));
 let escritas=0;
 const t=async(a,q)=>{
   calls.push([a,q]);
   if(a==='shopee_get_discount') {
     if(semReleitura&&escritas)throw Error('timeout na releitura');
     return {response:{discount_id:invalida?99:20,end_time:Date.now()/1000+(expirado?-3600:3600),item_list:[{item_id:30,model_list:itens}]}};
   }
   if(a==='shopee_update_discount_item'){
     escritas++;
     for(const m of q.item_list[0].model_list.slice(0,aplica))itens.find(x=>x.model_id===m.model_id).model_promotion_price=m.model_promotion_price;
     if(edicaoParcial)return {response:{error_list:[{fail_message:'Preço não aceito'}]}};
     return {response:{count:1,discount_id:20}};
   }
   throw Error('ação inesperada: '+a);
 };
 return {calls,itens,t,escritas:()=>escritas};
}
test('edita apenas as duas variações alteradas juntas e confirma os dois preços na leitura',async()=>{
 const a=ambiente();
 assert.deepEqual(await editar(a.t,p),{ok:true,precos:[{model_id:41,preco_centavos:13190},{model_id:42,preco_centavos:14000}]});
 assert.deepEqual(a.calls[1],['shopee_update_discount_item',{shopId:'10',discount_id:20,item_list:[{
   item_id:30,model_list:[{model_id:41,model_promotion_price:131.9},{model_id:42,model_promotion_price:140}]
 }]}]);
 assert.equal(a.itens[0].model_promotion_price,135);
 assert.equal(a.escritas(),1);
});
test('qualquer preço desatualizado ou inválido impede todos os envios',async()=>{
 const extras=[{},{precos:[p.precos[0],{...p.precos[1],preco_novo_centavos:16800}]},{precos:[p.precos[0],{...p.precos[1],model_id:47}]}];
 for(const [i,extra] of extras.entries()){
  const a=ambiente({precoMuda:i===0});await assert.rejects(()=>editar(a.t,{...p,...extra}));
  assert.equal(a.escritas(),0);
 }
 for(const op of [{expirado:true},{invalida:true}]){
  const a=ambiente(op);await assert.rejects(()=>editar(a.t,p));assert.equal(a.escritas(),0);
 }
});
test('sem confirmação do lote ou IDs únicos não chama o conector',async()=>{
 for(const extra of [{confirmado:false},{precos:[p.precos[0],p.precos[0]]},{precos:[{...p.precos[0],model_id:0}]}]){
  const a=ambiente();await assert.rejects(()=>editar(a.t,{...p,...extra}));assert.equal(a.calls.length,0);
 }
});
test('aceite parcial ou leitura indisponível não vira sucesso e não repete o envio',async()=>{
 const a=ambiente({aplica:1,edicaoParcial:true}), r=await editar(a.t,p);
 assert.equal(r.ok,false);assert.match(r.mensagem,/1 de 2.*Preço não aceito/);
 assert.equal(a.escritas(),1);
 const b=ambiente({semReleitura:true});
 assert.equal((await editar(b.t,p)).pendente,true);assert.equal(b.escritas(),1);
});
