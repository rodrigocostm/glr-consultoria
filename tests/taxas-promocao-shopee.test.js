const {test}=require('node:test');
const assert=require('node:assert/strict');
const {calcularSinais}=require('../api/_estoque-margem');
const {referenciaShopee,margemNoPreco,precoMinimo}=require('../js/promocoes-shopee');
const pedido=(id,preco,liq,c,s,extras={})=>({
  status_original:'COMPLETED',valor_bruto:preco,liquido:liq,
  itens:[{item_id:id,preco,qtd:1}],taxas:{comissao:c,taxaServico:s,...extras}
});
function calcular(rows,mkt='shopee'){
  return calcularSinais({sbSelect:async()=>rows,lerStorage:async()=>({1:105,2:225,loja:1}),prazo:0},mkt,'loja');
}
test('Mais Casa: devolução, cupom, estimativa e repasse único concluído',async()=>{
  const {itens}=await calcular([
    pedido(1,169.9,-.49,0,0,{detalhes:{seller_return_refund:-169.9}}),
    pedido(1,169.9,123.19,20.98,22.33,{cupomVendedor:3.40,estimado:true}),
    pedido(1,169.9,126.11,21.41,22.38,{estimado:true}),
    pedido(2,336.4,262.81,42.39,30.71,{frete:.49}),
    pedido(2,336.4,276.4,40,20,{estimado:true})
  ]);
  const a=margemNoPreco(169.9,105,referenciaShopee(itens[1]),{imp:1});
  assert.equal(a.taxa.toFixed(2),'43.79');assert.equal(a.lucro.toFixed(2),'19.41');
  assert.equal(a.ref.estimada,true);assert.equal(a.ref.n,1);
  const b=referenciaShopee(itens[2]);
  assert.equal(b.estimada,false);assert.equal(b.fonte,'produto');
  assert.equal(margemNoPreco(336.4,225,b,{imp:1}).taxa.toFixed(2),'73.59');
  assert.equal(precoMinimo(225,b,{imp:1},5),precoMinimo(225,b.razao,{imp:1},5));
});
test('estorno parcial e repasse sem composição não contaminam a média',async()=>{
  const rows=[pedido(1,100,70,20,10,{detalhes:{seller_return_refund:-1}}),pedido(1,100,5,10,10)];
  assert.equal(referenciaShopee((await calcular(rows)).itens[1]),null);
  const {itens}=await calcular([...rows,pedido(2,100,75,15,5,{afiliado:2,cupomVendedor:3})]);
  const r=referenciaShopee(itens[1]);
  assert.equal(r.fonte,'conta');assert.equal(r.razao,.75);assert.equal(r.partes.afiliado,.02);
  assert.equal(referenciaShopee({rz:.488,fr:'produto'}),null);
});
test('rateia uma única vez por pedido, preserva regra do ML',async()=>{
  const p=pedido(1,100,80,15,5);
  p.itens=[{item_id:1,preco:20,qtd:2},{item_id:1,preco:10},{item_id:2,preco:50}];
  const {itens}=await calcular([p]);
  assert.equal(itens[1].taxaRef.n,1);assert.equal(itens[2].rz,.8);
  assert.equal((await calcular([p],'ml')).itens[1].rz,.8);
});
