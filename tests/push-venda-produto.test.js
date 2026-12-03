const {test}=require('node:test');const assert=require('node:assert/strict');
const {eventoPedido}=require('../api/_push-core');const {montar}=require('../api/_notification-center');
test('venda na central do portal mostra o nome do produto, só para a conta do cliente',()=>{
 const e=eventoPedido({marketplace:'ml',conta_id:'1',pedido_id:'9',criado_em:'2026-12-03T19:00:00Z',valor_bruto:199.9,itens:[{nome:'Rack Aura 180cm',qtd:1},{nome:'Nicho',qtd:2}]});
 assert.equal(e.titulo,'Rack Aura 180cm + 1 produto(s)');assert.match(e.texto,/199,90 · 3 unidades · Mercado Livre/);
 const dono=montar('u',{tipo:'portal',contas:['1'],metasPermitidas:false},[e],'2026-12-01T00:00:00Z');assert.equal(dono[0].titulo,'Rack Aura 180cm + 1 produto(s)');
 assert.equal(montar('u',{tipo:'portal',contas:['2'],metasPermitidas:false},[e],'2026-12-01T00:00:00Z').length,0);
 assert.equal(eventoPedido({marketplace:'shopee',conta_id:'1',pedido_id:'8',criado_em:'x',valor_bruto:10}).titulo,'Nova venda');
});
test('push de venda do portal mostra o produto do próprio cliente',()=>{
 const {avisoVendaPortal}=require('../api/push-cron');
 const um=avisoVendaPortal([{titulo:'Rack Aura',texto:'R$ 199,90 · 1 unidade · Shopee',valor:199.9}]);
 assert.equal(um.title,'Nova venda');assert.equal(um.body,'Rack Aura\nR$ 199,90 · 1 unidade · Shopee');
 const varios=avisoVendaPortal([{titulo:'A',valor:10},{titulo:'B',valor:20}]);
 assert.match(varios.title,/^2 novas vendas · R\$ 30,00$/);assert.equal(varios.body,'A\nB');
});
