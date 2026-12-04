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
