const {test}=require('node:test'), assert=require('node:assert/strict'), fs=require('node:fs'), vm=require('node:vm');
const server=fs.readFileSync('api/mcp.js','utf8');
function salvarCom(tiops, writes){
 const n=server.split('async function salvarCustoPortal(')[1].split('\n}')[0];
 return vm.runInNewContext('(async function('+n+'\n})',{tiops,require:()=>({
  fundirCatalogo:async ch=>writes.push(Object.fromEntries(ch)),
  fundirColecao:async(id,ch)=>writes.push({id,ch:Object.fromEntries(ch)}),
 }), Set, Date, Number, encodeURIComponent});
}
for(const [mkt,campo,id,rest] of [
 ['ml','meliUserId','MLB123',(_a,q)=>({data:[{id:'MLB123',seller_id:q.meliUserId,variations:[{id:'44'}]}]})],
 ['shopee','shopId','123',(a)=>a==='shopee_get_models'?{response:{item_id:123,model:[{model_id:44}]}}:{response:{item_list:[{item_id:123,shop_id:101}]}}],
 ['tiktok','open_id','123',()=>({data:{products:[{id:'123',skus:[{id:'44'}]}]}})],
])test(mkt+': confirma variação e grava custo sem alterar o do produto',async()=>{
 const writes=[];
 const res=await salvarCom(async(_key,a,q)=>rest(a,q),writes)('teste',{[campo]:'101',itens:[{id,variacaoId:'44',valor: 33.45}]},'A',new Set(['101']));
 const k='pv:A:'+mkt+':101:'+id+'#44';
 assert.equal(res.chaves[k],33.45);
 assert.equal(Object.keys(res.chaves).length,1);
 assert.equal(writes[1].id,'A');
 assert.equal(writes[1].ch[k],33.45);
});
test('pendências das vendas olham só as variações vendidas sem custo',()=>{
 const ui=fs.readFileSync('js/pages-produtos.js','utf8');
 const at=ui.indexOf('  function vendidosDaLinha(');
 const fn=ui.slice(at,ui.indexOf('\n  }',at)+4);
 const animal={mkt:'ml',conta:'101',id:'MLB123'},k=JSON.stringify(['ml','101','MLB123']);
 const st={vendas90:new Map([[k,5]]),vendasVariacoesPortal:new Map([[k,[{id:'44',unidades:3},{id:'45',unidades:2}]]])};
 const vendidos=vm.runInNewContext(fn+';vendidosDaLinha',{portal:true,st,chaveVendaPortal:a=>JSON.stringify([a.mkt,a.conta,a.id]),resolverVariacaoVendida:(_a,v)=>v.id,custoVariacaoPortal:(_r,_a,id)=>id==='44'?33.45:0});
 assert.equal(vendidos({anuncios:[animal]},true),2);
 assert.equal(vendidos({anuncios:[animal]},false),5);
 assert.equal(vendidos({anuncios:[animal],custoBasePortal:true},true),0);
});
test('SQL mantém o escopo do portal e usa identificador da variação nas vendas',()=>{
 const sql=fs.readFileSync('supabase-portal-variacoes-vendidas.sql','utf8');
 assert.match(sql,/security invoker/i);assert.match(sql,/glr_portal_ativo/);assert.match(sql,/p\.conta_id=a\.conta_id/);assert.match(sql,/item->>'variacao_id'/);
});
test('Mercado Livre confirma o formato de lista encapsulada sem perder a verificação do vendedor',async()=>{
 const writes=[];
 const res=await salvarCom(async(_key,_acao,p)=>{
  assert.match(p.attributes,/seller_id/);
  return {data:{items:[{body:{id:'MLB123',seller_id:'101',variations:[{id:'44'}]}}]}};
 },writes)('fake',{meliUserId:'101',itens:[{id:'MLB123',variacaoId:'44',valor:23.5}]},'A',new Set(['101']));
 assert.equal(res.chaves['pv:A:ml:101:MLB123#44'],23.5);
 assert.equal(writes.length,2);
});

test('registra custo para anúncio inativo com confirmação da venda exata do portal',async()=>{
 const writes=[];
 const res=await salvarCom(async()=>({data:[]}),writes)('fake',{meliUserId:'101',itens:[
  {id:'MLB123',valor:23.5},{id:'MLB123',variacaoId:'44',valor:19.25}
 ]},'A',new Set(['101']),async()=>[
  {marketplace:'ml',conta_id:'101',id:'MLB123',unidades:1,variacoes:[{id:'44',unidades:1}]}
 ]);
 assert.equal(res.chaves['pv:A:ml:101:MLB123'],23.5);
 assert.equal(res.chaves['pv:A:ml:101:MLB123#44'],19.25);
 assert.equal(writes[1].id,'A');
});

test('histórico sem a correspondência exata não autoriza gravar o custo',async()=>{
 const base={marketplace:'ml',conta_id:'101',id:'MLB123',unidades:1,variacoes:[{id:'44',unidades:1}]};
 for(const dif of [
  {marketplace:'shopee'}, {conta_id:'102'}, {id:'MLB735'}, {unidades:0},
  {variacoes:[{id:'45',sku:'ABC',unidades:1}]}, {variacoes:[{id:'44',unidades:0}]}
 ]){
  const writes=[];
  await assert.rejects(salvarCom(async()=>({data:[]}),writes)('fake',{
   meliUserId:'101',itens:[{id:'MLB123',variacaoId:'44',valor:23.5}]
  },'A',new Set(['101']),async()=>[{...base,...dif}]),/Nenhum custo deste lote foi alterado/);
  assert.equal(writes.length,0);
 }
});

test('quando o marketplace identifica outro dono, não substitui a verificação pelo histórico',async()=>{
 const writes=[];
 let consultou=false;
 await assert.rejects(salvarCom(async()=>({data:[{id:'MLB123',seller_id:'102'}]}),writes)('fake',{
  meliUserId:'101',itens:[{id:'MLB123',valor:23.5}]
 },'A',new Set(['101']),async()=>{consultou=true;return [];}),/Nenhum custo deste lote foi alterado/);
 assert.equal(consultou,false);
 assert.equal(writes.length,0);
});

test('sem fonte de validação disponível, devolve erro para tentar de novo e não grava',async()=>{
 const writes=[];
 const indisponivel=async()=>{throw Error('upstream');};
 await assert.rejects(salvarCom(indisponivel,writes)('fake',{
  shopId:'101',itens:[{id:'123',valor:23.5}]
 },'A',new Set(['101']),indisponivel),/Tente novamente/);
 assert.equal(writes.length,0);
});
