const {test} = require('node:test');
const assert = require('node:assert/strict');
const F = require('../js/comissao-faixas-glr');
const {comissao} = require('../js/data');
test('A–D respeitam os limites em centavos sem sobreposição',()=>{
  assert.deepEqual([0,1000,1000.01,2500,2500.01,4000,4000.01,null,NaN].map(F.faixa),['D','D','C','C','B','B','A',null,null]);
});
const base = {contas:2,cobertas:2,dias:30,diasMes:30,unidades:1500,pedidos:500,faturamento:480000,ticketCompleto:true,comTicket:2530.45};
const ap = (config,dados)=>F.apurar(comissao,{comissao:config},dados);
test('fixo puro independe de vendas; modelo fixo com franquia usa pedidos, não unidades',()=>{
  assert.equal(ap({modelo:'fixo',fixo:1500},null).valor,1500);
  const fixo={modelo:'fixo',fixo:1500,franquia:500,excedente:3};
  assert.equal(ap(fixo,base).valor,1500);
  assert.equal(ap(fixo,{...base,pedidos:600}).valor,1800);
});
test('misto projeta apenas o variável; ticket usa pedidos individuais',()=>{
  assert.equal(ap({modelo:'misto',fixo:2000,valor:1},{...base,dias:15}).valor,5000);
  assert.equal(ap({modelo:'ticket',faixas:[{acima:0,valor:1}]},base).valor,2530.45);
  assert.equal(ap({modelo:'venda',valor:1},base).valor,1500);
});
test('não confunde cobertura incompleta, ausência de contrato e comissão zero',()=>{
  const c={modelo:'ticket',faixas:[{acima:0,valor:1}]};
  assert.equal(ap(c,{...base,ticketCompleto:false}).motivo,'sem-base');
  assert.equal(ap(c,{...base,cobertas:1}).motivo,'sem-base');
  assert.equal(ap({modelo:'venda',valor:0},base).motivo,'sem-comissao');
  assert.equal(F.faixa(ap(c,{...base,comTicket:0}).valor),'D');
  assert.equal(ap({modelo:'venda',valor:1},{vinculadas:2,contas:0}).valor,0);
});
test('demonstrativo soma centavos e sinaliza lacunas',()=>{
  assert.deepEqual(F.resumo([{valor:4000.01},{valor:0.07},{valor:null,motivo:'sem-base'},{valor:null,motivo:'sem-comissao'}]),{
    faixas:{A:1,B:0,C:0,D:1},semBase:1,semComissao:1,total:4000.08
  });
});
