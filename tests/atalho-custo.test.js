// Atalho do custo: em Pedidos, o custo do pedido abre Produtos no produto (e na variação) com o campo de custo em foco.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const At=require('../js/atalho-custo.js');
const prod=fs.readFileSync('js/pages-produtos.js','utf8');
const vendas=fs.readFileSync('js/pages-vendas.js','utf8');

test('pedido da Shopee vira alvo com anúncio, conta e variação (model_id)',()=>{
 const p={id:'261214TBK2UQHU',plataforma:'Shopee',shopId:'1029',contaId:'1029',produto:'Sapateira Elite',itens:[{nome:'Sapateira Elite com Baú',shopeeItemId:'22334455',variacaoId:'998877',sku:'SAP-01'}]};
 assert.deepEqual(At.alvoDoPedido(p,{mkt:'shopee'}),{mkt:'shopee',conta:'1029',id:'22334455',variacao:'998877',sku:'SAP-01',nome:'Sapateira Elite com Baú'});
});
test('Mercado Livre usa itemId e meliUserId; segundo item pelo índice',()=>{
 const p={plataforma:'Mercado Livre',meliUserId:'77',contaId:'77',itens:[{nome:'A',itemId:'MLB1'},{nome:'B',itemId:'MLB2',variacaoId:'55'}]};
 assert.equal(At.alvoDoPedido(p,{mkt:'ml'}).id,'MLB1');
 const b=At.alvoDoPedido(p,{mkt:'ml',idxItem:1});
 assert.equal(b.id,'MLB2');assert.equal(b.variacao,'55');assert.equal(b.conta,'77');
});
test('Magalu: produto é o nome e a variação é o SKU (o id do item muda a cada pedido)',()=>{
 const p={plataforma:'Magalu',contaId:'GENPUB.x',itens:[{nome:'Rack Bari',itemId:'uuid-da-linha',sku:'RK-PRETO'}]};
 const a=At.alvoDoPedido(p,{mkt:'magalu'});
 assert.equal(a.id,'Rack Bari');assert.equal(a.variacao,'RK-PRETO');
});
test('pedido sem itens usa o nome do pedido',()=>{
 const a=At.alvoDoPedido({plataforma:'Amazon',contaId:'A1',produto:'Painel TV',itens:[]},{mkt:'amazon'});
 assert.equal(a.nome,'Painel TV');assert.equal(a.id,'');
});

test('acha a linha da mesma conta primeiro e cai para outra conta',()=>{
 const rows=[{id:'r1',anuncios:[{mkt:'shopee',id:'9',conta:'OUTRA'}]},{id:'r2',anuncios:[{mkt:'shopee',id:'9',conta:'1029'}]},{id:'r3',anuncios:[{mkt:'ml',id:'9',conta:'1029'}]}];
 assert.equal(At.acharLinha(rows,{mkt:'shopee',id:'9',conta:'1029'}).id,'r2');
 assert.equal(At.acharLinha(rows,{mkt:'shopee',id:'9',conta:'NAO'}).id,'r1');
 assert.equal(At.acharLinha(rows,{mkt:'tiktok',id:'9'}),null);
 assert.equal(At.acharLinha(rows,{mkt:'shopee',id:''}),null);
});
test('acha a variação pelo id e, sem id igual, pelo SKU único',()=>{
 const a={mkt:'tiktok',id:'P1'},outro={mkt:'tiktok',id:'P2'};
 const lista=[{id:'v1',sku:'AZ',a,chave:'P1#v1'},{id:'v2',sku:'PT',a,chave:'P1#v2'},{id:'v9',sku:'PT',a:outro,chave:'P2#v9'}];
 assert.equal(At.acharVariacao(lista,{mkt:'tiktok',id:'P1',variacao:'v2'}).chave,'P1#v2');
 assert.equal(At.acharVariacao(lista,{mkt:'tiktok',id:'P1',variacao:'sku-id-tiktok',sku:'pt'}).chave,'P1#v2');
 assert.equal(At.acharVariacao(lista,{mkt:'tiktok',id:'P1',variacao:'x'}),null);
 assert.equal(At.acharVariacao(lista,{mkt:'tiktok',id:'P1'}),null,'pedido sem variação fica no produto');
});

// ── Tela Produtos: resolverFoco ──
function montarFoco({portal=false,st={},variacoes=[],pendentesShopee=false}={}){
 const trecho=prod.slice(prod.indexOf('  // ── Atalho vindo de Pedidos'),prod.indexOf('  function render() {'));
 const avisos=[],lidas=[],timers=[];
 const env={portal,POR_PAGINA:25,window:{GLRAtalhoCusto:At},GLR:{avisar:(...x)=>avisos.push(x)},
  st:{abertos:new Set(),pagina:0,busca:'',prodsPortal:[],...st},
  variacoesDaLinha:()=>({lista:variacoes}),alvosVariacao:()=>pendentesShopee?[{}]:[],
  carregarVariacoesShopee:r=>lidas.push(r.id),render:()=>{},setTimeout:f=>timers.push(f),document:{}};
 vm.runInNewContext(trecho+';this.resolverFoco=resolverFoco;',env);
 return {env,avisos,lidas,timers,rodar:l=>env.resolverFoco(l)};
}
test('Produtos destaca a linha do pedido e vai para a página dela',()=>{
 const lista=Array.from({length:40},(_,i)=>({id:'r'+i,anuncios:[{mkt:'ml',id:'MLB'+i,conta:'77'}]}));
 const h=montarFoco({st:{foco:{mkt:'ml',id:'MLB31',conta:'77'}}});
 assert.equal(h.rodar(lista),true);
 assert.deepEqual({...h.env.st.destaque},{linha:'r31',var:null});
 assert.equal(h.env.st.pagina,1);assert.equal(h.env.st.foco,null);
});
test('Produtos abre a variação vendida e destaca a linha dela',()=>{
 const a={mkt:'shopee',id:'9',conta:'1029'};
 const h=montarFoco({st:{foco:{mkt:'shopee',id:'9',conta:'1029',variacao:'55'}},variacoes:[{id:'55',a,chave:'9#55'}]});
 assert.equal(h.rodar([{id:'r',anuncios:[a]}]),true);
 assert.equal(h.env.st.destaque.var,'9#55');assert.ok(h.env.st.abertos.has('r'));
});
test('variações da Shopee ainda não lidas: lê antes de focar e não cai no produto no meio da leitura',()=>{
 const a={mkt:'shopee',id:'9',conta:'1029'};
 const h=montarFoco({st:{foco:{mkt:'shopee',id:'9',variacao:'55'}},pendentesShopee:true});
 const rows=[{id:'r',anuncios:[a]}];
 assert.equal(h.rodar(rows),false);h.timers.forEach(f=>f());
 assert.deepEqual(h.lidas,['r']);
 h.env.st.carregandoVar='r';
 assert.equal(h.rodar(rows),false);assert.ok(h.env.st.foco,'continua esperando a leitura');
});
test('enquanto a tela carrega não desiste; depois de carregar busca pelo nome e avisa',()=>{
 const h=montarFoco({st:{foco:{mkt:'ml',id:'MLB9',nome:'Buffet Aparador'},carregando:true}});
 assert.equal(h.rodar([]),false);assert.ok(h.env.st.foco);
 h.env.st.carregando=false;
 assert.equal(h.rodar([]),false);assert.equal(h.env.st.foco,null);assert.equal(h.env.st.busca,'Buffet Aparador');
 h.timers.forEach(f=>f());assert.match(h.avisos[0][0],/busquei pelo nome/);
});
test('portal espera as vendas de 90 dias antes de desistir',()=>{
 const h=montarFoco({portal:true,st:{foco:{mkt:'shopee',id:'1',nome:'X'}}});
 assert.equal(h.rodar([]),false);assert.ok(h.env.st.foco);
 h.env.st.vendas90=new Map();
 assert.equal(h.rodar([]),false);assert.equal(h.env.st.foco,null);
});

test('Produtos lê o pedido no sistema e no portal e coloca a busca no anúncio',()=>{
 assert.match(prod,/if \(_abrir\?\.foco\?\.id && _abrir\.foco\.mkt && \(portal \|\| _abrir\.cliente\)\)/);
 assert.match(prod,/st\.busca = String\(_abrir\.foco\.id\)/);
 assert.match(prod,/data-pr-alvo="1"/);
 assert.match(prod,/focarCampoDestacado\(box, focarAgora, digitando\)/);
});

test('Pedidos: custo da linha, "cadastrar em Produtos" e a linha "Custo do produto" abrem o produto',()=>{
 assert.match(vendas,/l\.custoCompleto \? linkCusto\(p, `<strong>\$\{R\$\(l\.custo\)\}<\/strong>`/);
 assert.match(vendas,/linkCusto\(p, 'Custo pendente · cadastrar em Produtos'/);
 assert.match(vendas,/\/\^Custo do \[pP\]roduto\/\.test\(r\.label\) \? linkCusto\(p/);
 assert.match(vendas,/linkCusto\(porId\.get\(g\.ids\[0\]\)/);
 assert.doesNotMatch(vendas,/Router\.navigate\('produtos'\);return false;" title="O custo do produto/);
 const ini=vendas.indexOf('  function linkCusto('), fim=vendas.indexOf('\n',ini);
 const linkCusto=vm.runInNewContext('('+vendas.slice(ini,fim).trim().replace(/^function linkCusto/,'function')+')');
 const html=linkCusto({id:'26"12'},'R$ 22,00','color:red',1);
 assert.match(html,/_vdAbrirCustoProduto\(&quot;26\\&quot;12&quot;,1\)/);
 assert.match(html,/event\.stopPropagation\(\)/);
});

test('index carrega o atalho antes das telas',()=>{
 const idx=fs.readFileSync('index.html','utf8');
 const a=idx.indexOf('js/atalho-custo.js'),v=idx.indexOf('js/pages-vendas.js'),p=idx.indexOf('js/pages-produtos.js');
 assert.ok(a>0&&a<v&&a<p);
});
