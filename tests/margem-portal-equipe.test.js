const {test}=require('node:test'), assert=require('node:assert/strict');
const {mapear}=require('../js/pedido-base');
const vm=require('node:vm'), fs=require('node:fs');
const window={GLRProductCost:require('../js/product-cost-resolver'),BaseDados:{custoProdutosPedido:()=>999}};
vm.runInNewContext(fs.readFileSync('js/margem-lucro.js','utf8'),{window,BaseDados:window.BaseDados});
function calcular(mkt,cat,conta='1',itens=[{nome:'Mesa',item_id:'11',variacao_id:'22',qtd:2}]){
 const p=mapear(mkt,{itens,criado_em:'2026-12-16',valor_bruto:400,liquido:350,taxas:{}},conta);
 return window.GLR_Margem.calcularLucroPedido(p,{clienteId:'14',catalogoCusto:cat});
}
for(const mkt of ['shopee','tiktok','ml','amazon','shein']){
 test(mkt+' usa o mesmo custo da variação apesar do título no painel',()=>{
   const interno=calcular(mkt,{Mesa:300,11:120,'11#22':107});
   const portal=calcular(mkt,{11:120,'11#22':107});
   assert.equal(interno.custo,214);assert.equal(interno.lucro,portal.lucro);
 });
 test(mkt+' usa o custo da loja antes do título; o título só vale quando nada mais tem custo',()=>{
   const cat={Mesa:300,['pv:14:'+mkt+':1:11']:110};
   assert.equal(calcular(mkt,cat).custo,220); // custo da própria loja vence o título
   const outra=calcular(mkt,cat,'2'); // outra loja: não usa o custo da loja 1; usa o título (17/12: vendas com custo pelo nome ficaram sem custo)
   assert.notEqual(outra.custo,220); assert.equal(outra.custoCompleto,true);
 });
}

test('Magalu usa nome e SKU da cor com id variável',()=>{
 const itens=[{nome:'Mesa Azul',sku:'AZ',item_id:'pedido-1',qtd:2}];
 const a=calcular('magalu',{'Mesa Azul':150,'Mesa Azul#AZ':110},'1',itens);
 const b=calcular('magalu',{'pv:14:magalu:1:Mesa%20Azul#AZ':110},'1',[{...itens[0],item_id:'pedido-2'}]);
 assert.equal(a.custo,220); assert.equal(b.custo,a.custo);
});
test('configuração por conta impede usar SKU da outra loja tanto no painel quanto no portal',()=>{
 const produto={clienteId:14,sku:'AZ',custo:80,anuncios:[{mkt:'ml',conta:'2',id:'MLB2'}]};
 const base={clienteId:14,mkt:'ml',contaId:'1',itens:[{item_id:'MLB1',sku:'AZ'}]};
 for(const args of [{produtos:[produto],porConta:true},{produtos:[{...produto,porConta:true}]}]){
  assert.equal(window.GLRProductCost.resolve({...base,...args}).completo,false);
  assert.equal(window.GLRProductCost.resolve({...base,...args,contaId:'2'}).total,80);
 }
});
