const {test}=require('node:test');
const assert=require('node:assert/strict');
const F=require('../js/financeiro-socios');
test('valida centavos sem tratar separador decimal como milhar',()=>{
  assert.equal(F.valor('R$ 1.250,50'),125050);
  assert.equal(F.valor('0,01'),1);
  for (const v of ['0','-7','1.25','2,005','2e3','20000000,01']) assert.equal(F.valor(v),null);
});
test('competência respeita virada do ano; resultado não inclui pendentes/cancelados',()=>{
  assert.deepEqual(F.mes('2026-12'),['2026-12-01','2027-01-01']);
  assert.equal(F.mes('2026-00'),null);
  const linha=(tipo,situacao,valor_centavos)=>({tipo,situacao,valor_centavos});
  assert.deepEqual(F.totais([
    linha('entrada','realizado',1000),linha('saida','realizado',250),linha('entrada','pendente',500),
    linha('saida','pendente',100),linha('saida','cancelado',10000)
  ]),{recebidas:1000,pagas:250,receber:500,pagar:100,resultado:750,margem:0.75});
});
