const {test}=require('node:test');
const assert=require('node:assert/strict');
const r=require('../js/calculadora-rebate');
const pct=valor=>({modo:'percentual',valor}), reais=valor=>({modo:'reais',valor});
const extras={cpfExtra:0,campanhaPct:0};
const perto=(v,x)=>assert.ok(Math.abs(v-x)<1e-8, `${v} != ${x}`);
test('percentual calculado sobre o preço de cada venda, não sobre a comissão',()=>{
  perto(r.rebateAplicado(200,.14,pct(5)),10);
  perto(r.rebateAplicado(250,.14,pct(5)),12.5);
  perto(r.comissaoLiquida(200,.14,pct(5)),18);
});
test('mantém opção em reais e limita os dois modos ao valor da comissão',()=>{
  perto(r.rebateAplicado(200,.14,reais(20)),20);
  perto(r.rebateAplicado(200,.14,reais(40)),28);
  perto(r.rebateAplicado(200,.14,pct(30)),28);
  perto(r.comissaoLiquida(200,0,pct(5)),0);
});
test('sem rebate e com rebate em reais, fórmula e arredondamento para cima',()=>{
  assert.equal(r.precoMinimo(100,.15,.1,reais(0)),133.34);
  assert.equal(r.precoMinimo(100,.15,.1,reais(5)),126.67);
  assert.equal(r.precoMinimo(100,.15,.1,reais(100)),117.65);
  assert.equal(r.precoMinimo(100,.15,.1,pct(5)),125);
  assert.equal(r.precoMinimo(100,.98,.04,pct(4)),5000);
  assert.equal(r.precoMinimo(100,1,.04,pct(40)),null);
});
test('preço mínimo e sugerido Shopee podem cair em faixas diferentes, inclusive com rebate',()=>{
  const min=r.resolverShopee(122.5,.12,extras,pct(5));
  const rec=r.resolverShopee(122.5,.22,extras,pct(5));
  assert.equal(min.preco,180.38); assert.equal(min.taxafixa,20);
  assert.equal(rec.preco,215.22); assert.equal(rec.taxafixa,26);
  assert.equal(r.shopeeFaixa(199.9).taxafixa,20);
  assert.equal(r.shopeeFaixa(200).taxafixa,26);
});
test('cobre o alvo com o primeiro centavo válido perto das trocas de faixa',()=>{
  const c={cpfExtra:3,campanhaPct:2.5};
  for(const custo of [2,3,5,6,36,52,60,66,74,75,126,129,137])for(const recorte of [pct(0),pct(6.75),pct(20),reais(8),reais(60)])for(const demais of [0.12,0.29]){
    const vale=p=>{
      const f=r.shopeeFaixa(p);
      return p*(1-demais)-r.comissaoLiquida(p,(f.comissao+c.campanhaPct)/100,recorte)-custo-f.taxafixa-c.cpfExtra>=-1e-7;
    };
    const preco=r.resolverShopee(custo,demais,c,recorte).preco;
    assert.ok(vale(preco));assert.ok(!vale(preco-.01));
  }
});
