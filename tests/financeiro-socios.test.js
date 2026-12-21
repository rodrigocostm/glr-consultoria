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
test('filtro de situação separa A receber, A pagar e realizados, junto com a movimentação',()=>{
  const l=[
    {id:1,tipo:'entrada',situacao:'pendente',valor_centavos:100},
    {id:2,tipo:'saida',situacao:'pendente',valor_centavos:200},
    {id:3,tipo:'entrada',situacao:'realizado',valor_centavos:300},
    {id:4,tipo:'saida',situacao:'realizado',valor_centavos:400},
    {id:5,tipo:'saida',situacao:'cancelado',valor_centavos:500}
  ];
  const ids=(m,s)=>F.filtrar(l,m,s).map(x=>x.id);
  assert.deepEqual(ids('',''),[1,2,3,4,5]);
  assert.deepEqual(ids('','receber'),[1]);
  assert.deepEqual(ids('','pagar'),[2]);
  assert.deepEqual(ids('','recebido'),[3]);
  assert.deepEqual(ids('','pago'),[4]);
  assert.deepEqual(ids('','cancelado'),[5]);
  assert.deepEqual(ids('entrada','receber'),[1]);
  assert.deepEqual(ids('saida','receber'),[]);
  assert.deepEqual(ids('saida','cancelado'),[5]);
  const soma=s=>F.filtrar(l,'',s).reduce((a,x)=>a+x.valor_centavos,0);
  const t=F.totais(l);
  assert.equal(soma('receber'),t.receber);
  assert.equal(soma('pagar'),t.pagar);
});
test('atrasado: só A receber com data antes de hoje',()=>{
  const d='2026-12-21';
  assert.equal(F.atrasado({tipo:'entrada',situacao:'pendente',data:'2026-12-20'},d),true);
  assert.equal(F.atrasado({tipo:'entrada',situacao:'pendente',data:'2026-12-21'},d),false);
  assert.equal(F.atrasado({tipo:'entrada',situacao:'pendente',data:null},d),false);
  assert.equal(F.atrasado({tipo:'entrada',situacao:'realizado',data:'2026-12-01'},d),false);
  assert.equal(F.atrasado({tipo:'saida',situacao:'pendente',data:'2026-12-01'},d),false);
  assert.equal(F.atrasado({tipo:'entrada',situacao:'cancelado',data:'2026-12-01'},d),false);
});
