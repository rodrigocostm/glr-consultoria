const {test,afterEach}=require('node:test'),assert=require('node:assert/strict');
const handler=require('../api/mcp');
const original=global.fetch;
afterEach(()=>{global.fetch=original});
process.env.MCP_API_KEY='fixture';
process.env.SUPABASE_SERVICE_ROLE_KEY='fixture';
const loja='101', item=23800000001;
const acesso={role:'portal',portal:{clienteId:'p1',contaIds:[loja],contas:[{id:loja,mkt:'shopee'}]}};
const ok = d => ({ok:true,status:200,json:async()=>d});
const res = () => ({code:200,headers:{},status(n){this.code=n;return this;},setHeader(k,v){this.headers[k]=v},json(b){this.body=b;return this;}});
const make = (role=acesso,{dono=null,fora=false,retorno,autorizar=true,vinculos={},itemResposta,shopResposta,baseMalformada=false}={})=>{
 const reqs=[];
 global.fetch=async(url,init)=>{
  if(url.endsWith('/auth/v1/user'))return autorizar ? ok({id:'x',email:'x@exemplo.test'}) : {ok:false};
  if(url.endsWith('/rpc/glr_acesso'))return ok(role);
  if(url.includes('glr_storage?chave=eq.glr_mc_vinculos'))return ok([{dados:vinculos}]);
  if(url==='https://mcp.tiops.com.br'){
   const j=JSON.parse(init.body);reqs.push(j);
   if(j.action==='shopee_get_items_batch')return ok({data:{response:baseMalformada?{}:{item_list:fora?[]:[{item_id:item,...(dono==null?{}:{shop_id:dono})}]}}});
   if(j.action==='shopee_get_models'){
    if(retorno)return ok(retorno);
    return ok({data:{response:{item_id:itemResposta??item,shop_id:shopResposta??loja,'extra':'sigilo',model:[
     {model_id:41,model_name:'Branco',model_sku:'A1',price_info:[{current_price:99}]},
     {model_id:42,model_sku:'A2',tier_index:[0,1]}, {model_id:43,model_name:'Apagada',model_status:'MODEL_DELETED'},
    ],tier_variation:[{option_list:[{option:'Preto'}]},{option_list:[{option:'M'},{option:'G'}]}]}}});
   }
  }
  throw Error('Consulta inesperada');
 };
 return reqs;
};
async function read(params={shopId:loja,item_id:item},token='token'){
 const r=res();
 await handler({method:'POST',headers:token?{authorization:'Bearer '+token}:{},body:{action:'shopee_get_models',params}},r);
 return r;
}
test('portal lê só a identificação das variações do anúncio confirmado',async()=>{
 const reqs=make();const r=await read({shopId:loja,item_id:item,shop_id:'899',params:{shopId:'899'},item_id_list:[899]});
 assert.equal(r.code,200);assert.equal(r.headers['Cache-Control'],'private, no-store');
 assert.deepEqual(reqs,[{action:'shopee_get_items_batch',params:{shopId:loja,item_id_list:[item]}},{action:'shopee_get_models',params:{shopId:loja,item_id:item}}]);
 assert.deepEqual(r.body,{data:{response:{item_id:item,model:[{model_id:'41',model_name:'Branco',model_sku:'A1'},{model_id:'42',model_name:'Preto / G',model_sku:'A2'}]}}});
});
test('sem sessão, acesso suspenso ou loja diferente jamais alcançam a Shopee',async()=>{
 let chamadas=make();assert.equal((await read(undefined,null)).code,401);assert.equal(chamadas.length,0);
 chamadas=make({role:'denied'});assert.equal((await read()).code,403);assert.equal(chamadas.length,0);
 chamadas=make();assert.equal((await read({shopId:'102',item_id:item})).code,403);assert.equal(chamadas.length,0);
 chamadas=make();assert.equal((await read({shopId:loja,item_id:'1e14'})).code,400);assert.equal(chamadas.length,0);
});
test('mesmo ID de outra plataforma nunca vira uma loja Shopee do portal',async()=>{
 const chamadas=make({role:'portal',portal:{...acesso.portal,contas:[{id:loja,mkt:'ml'}]}});
 assert.equal((await read()).code,403);assert.equal(chamadas.length,0);
});
test('cadastro antigo precisa de vínculo Shopee do próprio cliente',async()=>{
 const antigo={role:'portal',portal:{clienteId:'p1',contaIds:[loja]}};
 const outro={marketplace:'shopee',external_id:loja};
 let chamadas=make(antigo,{vinculos:{p2:[outro]}});
 assert.equal((await read()).code,403);assert.equal(chamadas.length,0);
 chamadas=make(antigo,{vinculos:{p1:[outro]}});
 assert.equal((await read()).code,200);assert.equal(chamadas.length,2);
});
test('anúncio ausente ou com dono incompatível não expõe modelos',async()=>{
 for(const opt of [{dono:'102'},{fora:true}]){
  const reqs=make(acesso,opt);const r=await read();assert.equal(r.code,404);
  assert.equal(reqs.length,1);
 }
 const reqs=make(acesso,{baseMalformada:true});assert.equal((await read()).code,502);assert.equal(reqs.length,1);
});
test('modelos de outro anúncio, loja ou erro do provedor não viram lista válida',async()=>{
 for(const opt of [{itemResposta:item+1},{shopResposta:'102'},{retorno:{data:{error:'mensagem interna'}}},{retorno:{response:{}}}]){
  const reqs=make(acesso,opt);const r=await read();assert.equal(r.code,502);assert.equal(reqs.length,2);
  assert.equal(JSON.stringify(r.body).includes('mensagem interna'),false);
 }
 make(acesso,{retorno:{response:{model:[]}}});
 assert.deepEqual((await read()).body.data.response.model,[]);
});
test('equipe continua com o contrato anterior',async()=>{
 const chamadas=make({role:'staff'});const r=await read();
 assert.equal(r.code,200);assert.equal(chamadas.length,1);
 assert.equal(r.body.data.response.model[0].price_info[0].current_price,99);
});

test('portal confirma custo base e de variação da própria loja sem alterar anúncio ou custo alheio',async()=>{
 const chamadas=make();
 const prevFetch=global.fetch, outras={'pv:p2:shopee:102:900#41':81}, grava=[];
 global.fetch=async(url,init={})=>{
  if(url.includes('glr_vendas_custo_catalogo&select='))return ok([{dados:outras,atualizado_em:'2026-12-10T12:00:00Z'}]);
  if(url.includes('/glr_cliente_colecao?')&&url.includes('&select='))return ok([{dados:{},versao:5}]);
  if((url.includes('glr_vendas_custo_catalogo')||url.includes('/glr_cliente_colecao?'))&&init.method==='PATCH'){
   grava.push({url,dados:JSON.parse(init.body).dados});return ok([{ok:true}]);
  }
  return prevFetch(url,init);
 };
 async function salvar(params){
  const r=res();
  await handler({method:'POST',headers:{authorization:'Bearer token'},body:{action:'glr_portal_salvar_custo',params}},r);
  return r;
 }
 const pedido={shopId:loja,itens:[{id:String(item),valor:19.5},{id:String(item),valor:21.5,variacaoId:'41'}]};
 const okProprio=await salvar(pedido);
 const chaves={[`pv:p1:shopee:101:${item}`]:19.5,[`pv:p1:shopee:101:${item}#41`]:21.5};
 assert.equal(okProprio.code,200);assert.deepEqual(okProprio.body,{ok:true,chaves});
 // custo único: a chave simples ("id"/"id#var") recebe o mesmo valor, no catálogo e na coleção
 const simples={[String(item)]:19.5,[`${item}#41`]:21.5};
 assert.equal(grava.length,2);assert.deepEqual(grava[0].dados,{...outras,...chaves,...simples});
 assert.deepEqual(grava[1].dados,{...chaves,...simples});assert.match(grava[1].url,/cliente_id=eq\.p1&colecao=eq\.custo_catalogo&versao=eq\.5/);
 assert.deepEqual(chamadas.map(x=>x.action),['shopee_get_items_batch','shopee_get_models']);
 const outra=await salvar({...pedido,shopId:'102'});
 assert.notEqual(outra.code,200);assert.equal(grava.length,2);assert.equal(chamadas.length,2);
});

test('TikTok no portal permite só leitura dos produtos da própria loja',async()=>{
 make({role:'portal',portal:{clienteId:'p1',contaIds:['lojaTT']}});
 const originalFetch=global.fetch, consultas=[];
 global.fetch=async(url,init)=>{if(url!=='https://mcp.tiops.com.br')return originalFetch(url,init);
 consultas.push(JSON.parse(init.body)); return ok({data:{products:[]}});};
 for(const open_id of ['outra','lojaTT']){
  const r=res();
  await handler({method:'POST',headers:{authorization:'Bearer token'},body:{action:'tiktok_search_products',params:{open_id,shopId:'outra',page_token:'abc'}}},r);
  assert.equal(r.code,open_id==='outra'?403:200);
 }
 assert.deepEqual(consultas,[{action:'tiktok_search_products',params:{open_id:'lojaTT',status:'ACTIVATE',page_size:100,page_token:'abc'}}]);
});
