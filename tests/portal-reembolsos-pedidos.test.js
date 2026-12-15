const {test}=require('node:test'), assert=require('node:assert/strict'), fs=require('node:fs');
globalThis.GLRStatusPedido=require('../js/status-pedido.js');
const R=require('../js/reembolsos-portal.js');
const linhas=[
 {marketplace:'ml',conta_id:'1',pedido_id:'2000001',criado_em:'2026-12-01T12:00:00Z',status_original:'refunded',situacao:'reembolsado',valor_bruto:100,itens:[{item_id:'MLB1',nome:'Rack',qtd:1,preco:100}]},
 {marketplace:'ml',conta_id:'1',pedido_id:'2000002',criado_em:'2026-12-05T12:00:00Z',status_original:'paid',situacao:'devolvido',valor_bruto:300,itens:[{item_id:'MLB1',nome:'Rack',qtd:1,preco:100},{item_id:'MLB2',nome:'Mesa',qtd:1,preco:200}]},
 {marketplace:'ml',conta_id:'1',pedido_id:'2000003',criado_em:'2026-12-06T12:00:00Z',status_original:'paid',situacao:'valido',valor_bruto:100,itens:[{item_id:'MLB1',nome:'Rack',qtd:1,preco:100}]},
 {marketplace:'shopee',conta_id:'9',pedido_id:'2512ABC',criado_em:'2026-12-07T12:00:00Z',status_original:'TO_RETURN',situacao:'reembolsado',valor_bruto:50,itens:[]},
];
test('cada produto devolvido guarda o ID dos pedidos devolvidos, mais novo primeiro',()=>{
 const d=R.agrupar(linhas,{'1':{mkt:'ml'},'9':{mkt:'shopee'}});
 assert.equal(d.pedTot,4); assert.equal(d.pedDev,3); assert.equal(d.valDev,450);
 const rack=d.lista.find(x=>x.chave==='1:MLB1');
 assert.deepEqual(rack.pedidos.map(p=>p.id),['2000002','2000001']);
 assert.equal(rack.vendidas,3); assert.equal(rack.reemb,2);
 assert.equal(rack.pedidos[1].status,'Reembolsado');
 assert.equal(rack.pedidos[0].status,'Devolvido');
 assert.equal(rack.pedidos[0].valor,100);
 const mesa=d.lista.find(x=>x.chave==='1:MLB2');
 assert.deepEqual(mesa.pedidos.map(p=>p.id),['2000002']); assert.equal(mesa.pedidos[0].valor,200);
 const sem=d.lista.find(x=>x.chave==='9:?');
 assert.equal(sem.pedidos[0].id,'2512ABC'); assert.match(sem.pedidos[0].status,/Devolução\/reembolso em andamento/);
 assert.ok(!d.lista.some(x=>x.pedidos.some(p=>p.id==='2000003')),'pedido válido não aparece como devolvido');
});
test('a busca acha o produto pelo ID do pedido devolvido',()=>{
 const d=R.agrupar(linhas,{});
 assert.deepEqual(R.filtrar(d.lista,'2000001').map(x=>x.chave),['1:MLB1']);
 assert.deepEqual(R.filtrar(d.lista,'2000003'),[]);
 assert.deepEqual(R.filtrar(d.lista,'mesa').map(x=>x.chave),['1:MLB2']);
 assert.equal(R.filtrar(d.lista,'').length,d.lista.length);
});
test('a tela do portal lê o ID do pedido e abre o campo com os IDs',()=>{
 const src=fs.readFileSync('js/pages-portal-extra.js','utf8'), html=fs.readFileSync('index.html','utf8');
 assert.match(src,/select\('marketplace,conta_id,pedido_id,criado_em,status_original,situacao,valor_bruto,itens'\)/);
 assert.match(src,/GLRReembolsos\.agrupar\(linhas, lojaDe\)/);
 assert.match(src,/ID do pedido/);
 assert.match(src,/data-id="\$\{h\(p\.id\)\}"/);
 assert.ok(html.indexOf('js/reembolsos-portal.js')>0 && html.indexOf('js/reembolsos-portal.js')<html.indexOf('js/pages-portal-extra.js'));
 assert.ok(html.indexOf('js/status-pedido.js')<html.indexOf('js/reembolsos-portal.js'));
});
