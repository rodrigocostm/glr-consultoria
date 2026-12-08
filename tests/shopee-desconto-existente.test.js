const {test}=require('node:test');
const assert=require('node:assert/strict');
const {adicionarExistente}=require('../api/_shopee-discount-create');
const agora=1796752000;
const p={shopId:'10',discount_id:'20',item_id:'30',model_id:'40',nome:'Campanha RC',ini:agora-300,fim:agora+86000,preco_centavos:19900,preco_cheio_centavos:22999,limite:2,confirmado:true};
const response=response=>({data:{response}});
const semEspera=async()=>{};
const schema={properties:{discount_id:{},item_list:{items:{properties:{item_id:{},purchase_limit:{},model_list:{items:{properties:{model_id:{},model_promotion_price:{}}}}}}}}};
function sim({status='ongoing',segunda=false,ja=false,valor=199,outraVariacao=false,invalida=false,outraLoja=false,recusa=false,recusaTopo=false,
  falhaResposta=false,semReleitura=false,semSchema=false,campoMuda=false,vazia=false,cheio=229.99,atraso=0,embrulhado=false,precoSimples=false}={}) {
 const calls=[],outro={item_id:31,item_promotion_price:120},escolhido={item_id:30,purchase_limit:2,item_name:'Produto Novo',...(precoSimples?{promotion_price:valor}:{model_list:[{model_id:outraVariacao?41:40,model_promotion_price:valor}]})};
 let adicionou=false;
 const t=async(a,q)=>{
   calls.push([a,q]);
   if (a==='shopee_get_discount') {
     if(semReleitura&&adicionou) throw Error('timeout na releitura');
     const ret={discount_id:outraLoja?21:20,discount_name:p.nome,start_time:p.ini,end_time:campoMuda?p.fim+900:p.fim,status};
     if(invalida)return response(ret);
     if(segunda&&q.page_no===1)return response({...ret,more:'true',item_list:[outro]});
     if(ja||(adicionou&&atraso--<=0))return response({...ret,more:false,item_list:[outro,escolhido]});
     return response(vazia?{...ret,more:false,total_count:0}:{...ret,more:false,item_list:[outro]});
   }
   if (a==='shopee_get_items_batch')return response({item_list:[{item_id:30,item_status:'NORMAL',...(precoSimples?{price_info:[{original_price:cheio}]}:{models:[{model_id:40,price_info:[{original_price:cheio}]},{model_id:41,price_info:[{original_price:200}]}]})}]});
   if (a==='describe_action') {
      const spec=precoSimples?{properties:{discount_id:{},item_list:{items:{properties:{item_id:{},purchase_limit:{},item_promotion_price:{}}}}}}:schema;
      return semSchema?{}:{data:embrulhado?{inputSchema:spec}:spec};
   }
   if (a==='shopee_add_discount_item') {
     if(recusaTopo)return {data:{error:'discount.closed',message:'Inclusão recusada.'}};
     if(recusa)return response({failure_list:[{fail_message:'Limite da campanha atingido.'}]});
     adicionou=true;
     if(falhaResposta)throw Error('queda após envio');
     return response({discount_id:20,count:1});
   }
   throw Error('ação não simulada: '+a);
 };
 const escritas=()=>calls.filter(([a])=>/^shopee_(add|update)_/.test(a));
 return {t,calls,escritas};
}
test('inclui uma variação em campanha em andamento e nunca cria ou atualiza campanha',async()=>{
 const a=sim();const r=await adicionarExistente(a.t,p,()=>agora);
 assert.equal(r.ok,true);assert.equal(r.discount_id,20);
 assert.equal(r.item.item_id,30);assert.equal(r.item.model_list[0].model_promotion_price,199);
 assert.deepEqual(a.escritas(),[['shopee_add_discount_item',{shopId:'10',discount_id:20,item_list:[{item_id:30,purchase_limit:2,model_list:[{model_id:40,model_promotion_price:199}]}]}]]);
 assert.deepEqual(a.calls.filter(([a])=>a==='describe_action').map(([,q])=>q.action_name),['shopee_add_discount_item']);
 assert.equal(a.calls.at(-1)[0],'shopee_get_discount');
});
test('reaproveita campanha programada vazia e não exige 1h de antecedência',async()=>{
 const a=sim({status:'upcoming',vazia:true});
 // A janela para criar campanha não se aplica à inclusão em uma existente.
 const t=async(a1,q)=>{const r=await a.t(a1,q);if(a1==='shopee_get_discount')r.data.response.start_time=agora+600;return r};
 assert.equal((await adicionarExistente(t,{...p,ini:agora+600},()=>agora)).ok,true);
 assert.equal(a.escritas().length,1);
});
test('não envia sem confirmação ou campanha válida',async()=>{
 for(const muda of [{confirmado:false},{discount_id:'0'},{shopId:'10a'},{fim:agora},{preco_cheio_centavos:19900}]){
  const a=sim();await assert.rejects(()=>adicionarExistente(a.t,{...p,...muda},()=>agora));assert.equal(a.calls.length,0);
 }
});
test('não envia se a campanha mudou, pertence a outra conta, está encerrada ou não pode ser lida',async()=>{
 for(const opts of [{outraLoja:true},{campoMuda:true},{status:'expired'},{invalida:true},{cheio:230},{semSchema:true}]){
  const a=sim(opts);await assert.rejects(()=>adicionarExistente(a.t,p,()=>agora));assert.equal(a.escritas().length,0);
 }
});
test('não duplica anúncio de outra página; nunca sobrescreve preço ou outra variação',async()=>{
 const a=sim({segunda:true,ja:true});
 const r=await adicionarExistente(a.t,p,()=>agora);assert.equal(r.ok,true);assert.equal(r.ja_incluso,true);
 assert.equal(a.escritas().length,0);
 for(const opts of [{valor:195},{outraVariacao:true}]){
   const b=sim({ja:true,segunda:true,...opts});
   await assert.rejects(()=>adicionarExistente(b.t,p,()=>agora),/já está/);
   assert.equal(b.escritas().length,0);
 }
});
test('só confirma depois da releitura; não reenvia se o retorno se perdeu',async()=>{
 const a=sim({falhaResposta:true});assert.equal((await adicionarExistente(a.t,p,()=>agora)).ok,true);
 const b=sim({semReleitura:true}),r=await adicionarExistente(b.t,p,()=>agora,semEspera);
 assert.equal(r.incerto,true);assert.equal(b.escritas().length,1);
});
test('apresenta a recusa da Shopee sem criar campanha substituta',async()=>{
 for (const opts of [{recusa:true},{recusaTopo:true}]){
  const a=sim(opts),r=await adicionarExistente(a.t,p,()=>agora,semEspera);
  assert.equal(r.ok,false);assert.match(r.mensagem,/Limite da campanha atingido|Inclusão recusada/);assert.equal(a.escritas().length,1);
 }
});
test('campanha que encerra entre validação e envio não recebe o produto',async()=>{
 const a=sim();let chamadas=0;
 await assert.rejects(()=>adicionarExistente(a.t,p,()=>++chamadas<3?agora:p.fim),/encerrou|terminou/);
 assert.equal(a.escritas().length,0);
});

test('aceita schema envelopado e inclui anúncio simples com o campo descrito pelo provedor',async()=>{
 const a=sim({embrulhado:true,precoSimples:true});const r=await adicionarExistente(a.t,{...p,model_id:'0'},()=>agora);
 assert.equal(r.ok,true);assert.equal(r.item.item_name,'Produto Novo');assert.equal(r.item.item_promotion_price,199);
 assert.deepEqual(a.escritas(),[['shopee_add_discount_item',{shopId:'10',discount_id:20,item_list:[{item_id:30,purchase_limit:2,item_promotion_price:199}]}]]);
});
test('aguarda o anúncio aparecer na campanha sem repetir a inclusão',async()=>{
 const a=sim({atraso:2}), pausas=[];
 const r=await adicionarExistente(a.t,p,()=>agora,async ms=>pausas.push(ms));
 assert.equal(r.ok,true);assert.equal(a.escritas().length,1);
 assert.deepEqual(pausas,[1000,2500]);
 assert.equal(a.calls.filter(([a])=>a==='shopee_get_discount').length,4);
});
