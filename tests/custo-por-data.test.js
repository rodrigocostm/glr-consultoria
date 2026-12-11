// Custo do produto a partir de uma data: cada venda usa o custo do dia em que foi feita.
const {test}=require('node:test'), assert=require('node:assert/strict'), fs=require('node:fs'), vm=require('node:vm');
const arquivo=p=>fs.readFileSync(p,'utf8');
const H=require('../js/custo-historico.js');
const ts=s=>Date.parse(s); // horário com fuso explícito
const json=x=>JSON.parse(JSON.stringify(x));

test('dia da venda no horário de Brasília', ()=>{
 assert.equal(H.dia(ts('2026-12-15T02:30:00Z')),'2026-12-14'); // 23h30 do dia 14 em Brasília
 assert.equal(H.dia(ts('2026-12-15T03:00:00Z')),'2026-12-15');
 assert.equal(H.dia(NaN),'');
});

test('registrar guarda o custo de antes e ordena por data; valor pela data da venda', ()=>{
 const hist={};
 H.registrar(hist,'MLB1','2026-12-15',226,200);
 assert.deepEqual(json(hist.MLB1),[['',200],['2026-12-15',226]]);
 H.registrar(hist,'MLB1','2026-12-01',210,999); // o anterior só conta na primeira mudança
 assert.deepEqual(json(hist.MLB1),[['',200],['2026-12-01',210],['2026-12-15',226]]);
 H.registrar(hist,'MLB1','2026-12-15',230,0); // mesma data: troca
 assert.deepEqual(json(hist.MLB1).at(-1),['2026-12-15',230]);
 assert.equal(H.valorNaData(hist,'MLB1',ts('2026-11-30T15:00:00-03:00')),200);
 assert.equal(H.valorNaData(hist,'MLB1',ts('2026-12-10T15:00:00-03:00')),210);
 assert.equal(H.valorNaData(hist,'MLB1',ts('2026-12-15T00:10:00-03:00')),230);
 assert.equal(H.valorNaData(hist,'OUTRO',Date.now()),undefined);
 assert.equal(H.valorNaData(hist,'MLB1',undefined),undefined,'venda sem data segue o catálogo');
 assert.throws(()=>H.registrar(hist,'X','15/12/2026',1,0),/Data inválida/);
});

function baseDados(cat,hist,produtos=[]){
 const ls={glr_produtos:JSON.stringify(produtos),glr_vendas_custo_historico:JSON.stringify(hist)};
 const ctx={window:{GLRCustoHist:H},GLRCustoHist:H,localStorage:{getItem:k=>ls[k]??null},console,setTimeout,_sb:{channel:()=>({on(){return this},subscribe(){}})}};
 vm.createContext(ctx);
 vm.runInContext(arquivo('js/base-dados.js').replace('BaseDados.iniciarTempoReal();',''),ctx);
 return (itens,dataTs,mkt='outro')=>ctx.window.BaseDados.custoProdutosPedido(mkt,itens,0,cat,'p1',dataTs);
}

test('Financeiro/DRE/portal: venda antes da data usa o custo anterior; depois, o novo', ()=>{
 const hist={}; H.registrar(hist,'111','2026-12-15',226,200); H.registrar(hist,'Mesa','2026-12-15',226,200);
 const custo=baseDados({'111':226,'Mesa':226},hist);
 const item=[{item_id:'111',nome:'Mesa',qtd:2}];
 assert.equal(custo(item,ts('2026-12-10T12:00:00-03:00')),400);
 assert.equal(custo(item,ts('2026-12-16T12:00:00-03:00')),452);
 assert.equal(custo(item),452,'sem data: custo de hoje (catálogo)');
});

test('sem custo antes da data: a venda antiga fica sem custo, não pega o custo novo pelo nome', ()=>{
 const hist={}; H.registrar(hist,'111','2026-12-15',226,0);
 const custo=baseDados({'111':226,'Mesa':226},hist);
 assert.equal(custo([{item_id:'111',nome:'Mesa',qtd:1}],ts('2026-12-01T12:00:00-03:00'),'ml'),0);
});

test('variação com custo próprio continua valendo; a do produto muda pela data', ()=>{
 const hist={}; H.registrar(hist,'111','2026-12-15',226,200);
 const custo=baseDados({'111':226,'111#9':300},hist);
 assert.equal(custo([{item_id:'111',variacao_id:'9',nome:'Mesa',qtd:1}],ts('2026-12-01T12:00:00-03:00'),'ml'),300);
 assert.equal(custo([{item_id:'111',variacao_id:'8',nome:'Mesa',qtd:1}],ts('2026-12-01T12:00:00-03:00'),'ml'),200);
});

test('Vendas (resolver): histórico vale antes do cadastro, pela data da venda', ()=>{
 const {resolve}=require('../js/product-cost-resolver.js');
 const hist={}; H.registrar(hist,'111','2026-12-15',226,200);
 const produtos=[{clienteId:'1',custo:226,custoExtra:0,anuncios:[{mkt:'ml',conta:'9',id:'111'}]}];
 const r=d=>resolve({itens:[{item_id:'111',nome:'Mesa',qtd:1}],catalogo:{'111':226},produtos,clienteId:'1',mkt:'ml',contaId:'9',dataTs:d,historico:hist}).total;
 assert.equal(r(ts('2026-12-10T12:00:00-03:00')),200);
 assert.equal(r(ts('2026-12-20T12:00:00-03:00')),226);
 assert.equal(resolve({itens:[{item_id:'111',nome:'Mesa',qtd:1}],catalogo:{},produtos,clienteId:'1',mkt:'ml',contaId:'9'}).total,226,'sem data: igual a antes');
});

test('vendas com prejuízo (servidor) usam o custo do dia da venda', ()=>{
 const {calcularPedido}=require('../api/_vendas-prejuizo.js');
 const hist={}; H.registrar(hist,'111','2026-12-15',226,200);
 const pedido=d=>({situacao:'valido',status_original:'paid',marketplace:'ml',pedido_id:'1',conta_id:'9',valor_bruto:500,liquido:400,criado_em:d,itens:[{item_id:'111',nome:'Mesa',qtd:1}],taxas:{}});
 assert.equal(calcularPedido(pedido('2026-12-10T15:00:00Z'),{catalogo:{'111':226},historico:hist}).custo,200);
 assert.equal(calcularPedido(pedido('2026-12-16T15:00:00Z'),{catalogo:{'111':226},historico:hist}).custo,226);
});

function servidor(){
 const api=arquivo('api/mcp.js').split('async function salvarCustoPortal(')[1].split('\n}')[0];
 const gravado={catalogo:[],colecao:[],historico:[],colecaoHist:[]};
 const colecoes={custo_catalogo:{'pv:15:ml:101:MLB1':200},custo_historico:{}};
 const custosCliente={
  fundirCatalogo:async(pares,ch='glr_vendas_custo_catalogo')=>gravado[ch==='glr_vendas_custo_catalogo'?'catalogo':'historico'].push(json(pares)),
  fundirColecao:async(cli,pares,c='custo_catalogo')=>gravado[c==='custo_catalogo'?'colecao':'colecaoHist'].push(json(pares)),
  lerColecao:async(cli,c)=>json(colecoes[c]||{}),
 };
 const salvar=vm.runInNewContext('(async function('+api+'\n})',{
  tiops:async(_k,_a,p)=>({data:[{id:'MLB1',seller_id:p.meliUserId,variations:[{id:7}]}]}),
  require:m=>m.includes('custo-historico')?H:custosCliente,Set,Date,encodeURIComponent});
 return {gravado,colecoes,salvar:async(p)=>json(await salvar('k',p,'15',new Set(['101'])))};
}

test('portal: custo a partir de uma data passada guarda o anterior e muda o custo de hoje', async()=>{
 const s=servidor();
 const r=await s.salvar({meliUserId:'101',aPartirDe:'2026-12-01',itens:[{id:'MLB1',valor:226}]});
 assert.deepEqual(r.historico,{'pv:15:ml:101:MLB1':[['',200],['2026-12-01',226]]});
 assert.deepEqual(r.chaves,{'pv:15:ml:101:MLB1':226});
 assert.equal(s.gravado.historico.length,1);assert.equal(s.gravado.colecaoHist.length,1);assert.equal(s.gravado.catalogo.length,1);
});

test('portal: variação usa o custo do produto como anterior; data futura não muda o custo de hoje', async()=>{
 const s=servidor();
 const dia=H.dia(Date.now()+10*864e5);
 const r=await s.salvar({meliUserId:'101',aPartirDe:dia,itens:[{id:'MLB1',variacaoId:'7',valor:250}]});
 assert.equal(r.futuro,true);assert.deepEqual(r.chaves,{});
 assert.deepEqual(r.historico['pv:15:ml:101:MLB1#7'],[['',200],[dia,250]]);
 assert.equal(s.gravado.catalogo.length,0);
 await assert.rejects(s.salvar({meliUserId:'101',aPartirDe:'15/12/2026',itens:[{id:'MLB1',valor:1}]}),/data válida/);
 await assert.rejects(s.salvar({meliUserId:'101',aPartirDe:'2019-12-31',itens:[{id:'MLB1',valor:1}]}),/data válida/);
});

test('portal lê o histórico só das próprias lojas, com o id do anúncio', async()=>{
 const js=arquivo('js/pages-portal.js').split('async function _portalSincronizarCustos()')[1].split('\nfunction _portalCustos')[0];
 const escritos=[];
 const atualizar=vm.runInNewContext('(async function()'+js.trim()+')',{window:{_portalConfig:{clienteId:'15',contaIds:['101']}},
  _sb:{from:()=>({select:()=>({eq:async()=>({data:[{colecao:'custo_historico',dados:{'pv:15:ml:101:MLB1':[['',200],['2026-12-01',226]],'pv:15:ml:999:MLB2':[['',1]]}}]})})})},
  localStorage:{setItem:(k,v)=>escritos.push([k,v])}});
 await atualizar();
 const h=JSON.parse(escritos.find(([k])=>k==='glr_vendas_custo_historico')[1]);
 assert.deepEqual(h.MLB1,[['',200],['2026-12-01',226]]);
 assert.equal(h['pv:15:ml:999:MLB2'],undefined);
});

test('tela Produtos: opção "a partir de uma data" no produto e na variação; histórico sincroniza', ()=>{
 const prod=arquivo('js/pages-produtos.js'), init=arquivo('js/supabase-init.js'), sql=arquivo('supabase-custo-historico.sql');
 assert.match(prod,/notaHistorico\(r,null\)\+botaoCustoData\(st\.rows\.indexOf\(r\),-1\)/);
 assert.match(prod,/\$\{notaHistorico\(r, v\)\}\$\{botaoCustoData\(idx, pos\)\}/);
 assert.match(init,/'glr_vendas_custo_historico', \/\/ custo a partir de uma data/);
 assert.match(init,/CHAVES_POR_CHAVE = \[[^\]]*'glr_vendas_custo_historico'/);
 assert.match(arquivo('index.html'),/custo-historico\.js[^\n]*\n<script src="js\/base-dados\.js/);
 assert.match(sql,/'custo_historico'/);assert.match(sql,/'glr_vendas_custo_historico'/);
});
