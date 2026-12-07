const {test} = require('node:test');
const assert = require('node:assert/strict');
const ads = require('../js/promocoes-ads');
const data = new Date('2026-12-01T01:00:00Z'); // em São Paulo ainda é 30/11
const base = dados => ({ carregar: async () => dados, chave:(m,id)=>m+':'+id, cobre:i=>i.vendas,
  cobreAds:i=>i.adsCompleto, somar:(i,ini,fim)=>{assert.equal(ini,'2026-11-01');assert.equal(fim,'2026-11-30');return i;} });
test('lê o mês de Brasília e transforma gasto real em TACOS para cada loja',async()=>{
  const bd=base({'ml:1':{ads:620,faturamento:10000,vendas:true,adsCompleto:true},'shopee:1':{ads:900,faturamento:30000,vendas:true,adsCompleto:true}});
  assert.deepEqual(await ads.lerMes(bd,'ml',['1'],data),{pct:6.2,valor:620});
  assert.deepEqual(await ads.lerMes(bd,'shopee',['1'],data),{pct:3,valor:900});
});
test('dados incompletos não viram gasto zero e não pegam saldo de outra conta',async()=>{
  const bd=base({'ml:1':{ads:0,faturamento:10000,vendas:true,adsCompleto:false},'shopee:1':{ads:140,faturamento:3000,vendas:true,adsCompleto:true}});
  assert.equal(await ads.lerMes(bd,'ml',['1'],data),null);
  assert.deepEqual(ads.selecionar(null,null),{pct:null,fonte:'indisponivel'});
  const bd0=base({'ml:1':{ads:0,faturamento:10000,vendas:true,adsCompleto:true}});
  assert.deepEqual(ads.selecionar(null,await ads.lerMes(bd0,'ml',['1'],data)),{pct:0,valor:0,fonte:'tacos'});
});
test('ajuste manual inclusive zero não some; apagar restaura automático só naquela loja',()=>{
  let valor='{"1":5}';
  const storage={getItem:()=>valor,setItem:(k,v)=>valor=v};
  assert.equal(ads.obterManual(storage,'ml','1'),5);
  assert.equal(ads.salvarManual(storage,'ml','1','0'),true);
  assert.deepEqual(ads.selecionar(ads.obterManual(storage,'ml','1'),{pct:2,valor:200}),{pct:0,fonte:'manual'});
  assert.equal(ads.salvarManual(storage,'ml','1',''),true);
  assert.deepEqual(ads.selecionar(ads.obterManual(storage,'ml','1'),{pct:2,valor:200}),{pct:2,valor:200,fonte:'tacos'});
  assert.equal(ads.obterManual(storage,'shopee','1'),5);
  assert.equal(ads.salvarManual(storage,'shopee','1','-2'),false);
});
