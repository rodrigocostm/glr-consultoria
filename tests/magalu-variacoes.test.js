// Magalu: cada cor é um SKU; o custo da variação fica em "nome#SKU" (o id do item muda a cada pedido).
const {test}=require('node:test'), assert=require('node:assert/strict'), fs=require('node:fs'), vm=require('node:vm');
const arquivo=p=>fs.readFileSync(p,'utf8'), prod=arquivo('js/pages-produtos.js');

function baseDados(cat,produtos=[]){
 const ctx={window:{},localStorage:{getItem:k=>k==='glr_produtos'?JSON.stringify(produtos):null},console,setTimeout,_sb:{channel:()=>({on(){return this},subscribe(){}})}};
 vm.createContext(ctx);
 vm.runInContext(arquivo('js/base-dados.js').replace('BaseDados.iniciarTempoReal();',''),ctx);
 return (itens)=>ctx.window.BaseDados.custoProdutosPedido('outro',itens,0,cat,'p1');
}

test('Financeiro/DRE/portal: cor da Magalu usa o custo próprio; sem ele, o do produto',()=>{
 const custo=baseDados({'Buffet Ryzen#SKUPRETO':300,'Buffet Ryzen':250});
 assert.equal(custo([{item_id:'uuid-1',nome:'Buffet Ryzen',sku:'SKUPRETO',qtd:2}]),600);
 assert.equal(custo([{item_id:'uuid-2',nome:'Buffet Ryzen',sku:'SKUBRANCO',qtd:1}]),250);
 assert.equal(custo([{item_id:'uuid-3',nome:'Buffet Ryzen',qtd:1}]),250);
});

test('cadastro de Produtos: variação da Magalu entra pela chave nome#SKU',()=>{
 const custo=baseDados({},[{custo:0,custoExtra:5,anuncios:[{mkt:'magalu',conta:'G.1',id:'Buffet Ryzen'}],custosVariacao:{'Buffet Ryzen#SKUPRETO':300}}]);
 assert.equal(custo([{item_id:'uuid-9',nome:'Buffet Ryzen',sku:'SKUPRETO',qtd:1}]),305);
});

test('Vendas (resolver): Magalu acha o produto pelo nome e a cor pelo SKU',()=>{
 const {resolve}=require('../js/product-cost-resolver.js');
 const produtos=[{clienteId:'15',custo:250,custoExtra:0,anuncios:[{mkt:'magalu',conta:'G.1',id:'Buffet Ryzen'}],custosVariacao:{'Buffet Ryzen#SKUPRETO':300}}];
 const r=resolve({itens:[{item_id:'uuid',nome:'Buffet Ryzen',sku:'SKUPRETO',qtd:1},{item_id:'uuid2',nome:'Buffet Ryzen',sku:'OUTRA',qtd:1}],catalogo:{},produtos,clienteId:'15',mkt:'magalu',contaId:'G.1'});
 assert.equal(r.total,550);assert.equal(r.completo,true);
 const s=resolve({itens:[{item_id:'7',nome:'X',sku:'A',qtd:1}],catalogo:{'X#A':9,'X':1},produtos:[],mkt:'shopee'});
 assert.equal(s.total,1,'só a Magalu usa nome#SKU');
});

test('servidor: variação da Magalu (SKU vendido na loja) é aceita; SKU não vendido e variação na Amazon não',async()=>{
 const api=arquivo('api/mcp.js').split('async function salvarCustoPortal(')[1].split('\n}')[0];
 const db=[];
 const salvar=vm.runInNewContext('(async function('+api+'\n})',{tiops:async()=>{throw Error('não consulta')},
  require:()=>({fundirCatalogo:async ch=>db.push(ch),fundirColecao:async()=>{}}),Set,Date,encodeURIComponent});
 const conta='GENPUB.ab-12', vendidos=async()=>[{marketplace:'magalu',conta_id:conta,id:'Buffet Ryzen',unidades:3,variacoes:[{id:'SKUPRETO',unidades:2},{id:'SKUBRANCO',unidades:1}]}];
 const r=JSON.parse(JSON.stringify(await salvar('k',{magalu_account_id:conta,itens:[{id:'Buffet Ryzen',variacaoId:'SKUPRETO',valor:300}]},'15',new Set([conta]),vendidos)));
 assert.deepEqual(r.chaves,{['pv:15:magalu:'+conta+':Buffet%20Ryzen#SKUPRETO']:300});
 await assert.rejects(salvar('k',{magalu_account_id:conta,itens:[{id:'Buffet Ryzen',variacaoId:'SKUAZUL',valor:3}]},'15',new Set([conta]),vendidos),/variação/);
 await assert.rejects(salvar('k',{magalu_account_id:conta,itens:[{id:'Buffet Ryzen',variacaoId:'a#b',valor:3}]},'15',new Set([conta]),vendidos),/Variação inválida/);
 await assert.rejects(salvar('k',{amazon_account_id:'A1',itens:[{id:'B0G3Y8W66P',variacaoId:'5',valor:3}]},'15',new Set(['A1']),async()=>[]),/Variação inválida/);
 assert.match(arquivo('api/mcp.js'),/'magalu_get_sku', \/\/ Produtos/);
});

test('portal lê o custo da cor da Magalu pela chave nome#SKU',async()=>{
 const js=arquivo('js/pages-portal.js').split('async function _portalSincronizarCustos()')[1].split('\nfunction _portalCustos')[0];
 const escritos=[], conta='GENPUB.ab';
 const atualizar=vm.runInNewContext('(async function()'+js.trim()+')',{window:{_portalConfig:{clienteId:'15',contaIds:[conta]}},
  _sb:{from:()=>({select:()=>({eq:async()=>({data:[{colecao:'custo_catalogo',dados:{['pv:15:magalu:'+conta+':Buffet%20Ryzen#SKUPRETO']:300}}]})})})},
  localStorage:{setItem:(k,v)=>escritos.push([k,v])}});
 await atualizar();
 assert.equal(JSON.parse(escritos.find(([k])=>k==='glr_vendas_custo_catalogo')[1])['Buffet Ryzen#SKUPRETO'],300);
});

test('nome da cor vem do cadastro do SKU e fica guardado',async()=>{
 const fn=prod.slice(prod.indexOf('  const SKU_MAGALU'),prod.indexOf('  // Produto que VENDEU'));
 const ls={}, chamadas=[];
 const ctx={lerJSON:(k,d)=>ls[k]?JSON.parse(ls[k]):d,localStorage:{setItem:(k,v)=>ls[k]=v},Date,Promise,JSON,String,
  MarketplaceAPI:{call:async(a,p)=>{chamadas.push([a,p.sku]);if(p.sku==='ERRO')throw Error('x');return {attributes:[{name:'Color',value:'PRETO/NATURE'}]};}}};
 const nomear=vm.runInNewContext(fn+';nomearVariacoesMagalu',ctx);
 const a={conta:'G.1',variacoes:[{id:'S1',nome:''},{id:'ERRO',nome:''}]};
 await nomear([a]);
 assert.equal(a.variacoes[0].nome,'PRETO/NATURE');assert.equal(a.variacoes[1].nome,'');
 const b={conta:'G.1',variacoes:[{id:'S1',nome:''}]};
 await nomear([b]);
 assert.equal(b.variacoes[0].nome,'PRETO/NATURE');
 assert.equal(chamadas.filter(([,s])=>s==='S1').length,1,'segunda vez vem do que ficou guardado');
});

test('portal: variações da Magalu vêm pelo SKU vendido',()=>{
 const fn=prod.slice(prod.indexOf('  function resolverVariacaoVendida('),prod.indexOf('  function qtdVariacao('));
 const r=vm.runInNewContext('const SKU_MAGALU=/^[A-Za-z0-9._-]{1,100}$/;'+fn+';resolverVariacaoVendida',{});
 assert.equal(r({mkt:'magalu'},{id:'b558209ee3c4'}),'b558209ee3c4');
 assert.equal(r({mkt:'magalu'},{id:'a b'}),'');
 assert.equal(r({mkt:'shopee'},{id:'123'}),'123');
 const sql=arquivo('supabase-portal-variacoes-vendidas.sql');
 assert.equal((sql.match(/when p\.marketplace='magalu' then \(case when i\.item->>'sku' ~ '\^\[A-Za-z0-9\._-\]\{1,100\}\$' then i\.item->>'sku'/g)||[]).length,2);
});
