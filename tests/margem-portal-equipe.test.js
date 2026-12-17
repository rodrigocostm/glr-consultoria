const {test}=require('node:test'), assert=require('node:assert/strict');
const {mapear}=require('../js/pedido-base');
const vm=require('node:vm'), fs=require('node:fs');
const window={GLRProductCost:require('../js/product-cost-resolver'),BaseDados:{custoProdutosPedido:()=>999}};
vm.runInNewContext(fs.readFileSync('js/margem-lucro.js','utf8'),{window,BaseDados:window.BaseDados});
function calcular(mkt,cat,conta='1',itens=[{nome:'Mesa',item_id:'11',variacao_id:'22',qtd:2}]){
 const p=mapear(mkt,{itens,criado_em:'2026-12-16',valor_bruto:400,liquido:350,taxas:{}},conta);
 return window.GLR_Margem.calcularLucroPedido(p,{clienteId:'14',catalogoCusto:cat});
}
for(const mkt of ['shopee','tiktok']){
 test(mkt+' usa o mesmo custo da variação apesar do título no painel',()=>{
   const interno=calcular(mkt,{Mesa:300,11:120,'11#22':107});
   const portal=calcular(mkt,{11:120,'11#22':107});
   assert.equal(interno.custo,214);assert.equal(interno.lucro,portal.lucro);
 });
 test(mkt+' não usa título global ou custo de outra loja',()=>{
   const cat={Mesa:300,['pv:14:'+mkt+':1:11']:110};
   assert.equal(calcular(mkt,cat).custo,220);
   assert.equal(calcular(mkt,cat,'2').custoCompleto,false);
 });
}
