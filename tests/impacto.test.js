const { test } = require('node:test');
const assert = require('node:assert/strict');
const I = require('../js/impacto');

const produtos = [{ conta: '1', id: 'A', vd: 3, p: 100, m: 30 }, { conta: '1', id: 'B', vd: 1, p: 50, m: null }];
const acoes = [
  { status: 'validada', conta_id: '1', produto_id: 'A', titulo: 'Escalar A', linha_base: { vd: 2, p: 100, m: 30 } },
  { status: 'validada', conta_id: '1', produto_id: 'B', titulo: 'Recuperar B', linha_base: { vd: 2, p: 50 } },
  { status: 'aprovada', potencial_faturamento: 1000, potencial_lucro: 200, prazo: '2026-11-01' },
  { status: 'executada', potencial_faturamento: 500, potencial_lucro: null },
  { status: 'descartada', potencial_faturamento: 9999 },
];

test('comprovado só conta o que foi medido e subiu; o que caiu vai para revisar', () => {
  const r = I.build({ acoes, experimentos: [], produtos, varFat: 10000, diasMes: 15, hoje: '2026-11-29' });
  assert.equal(r.comprovado.fat, 3000); // +1 venda/dia × R$100 × 30
  assert.equal(r.comprovado.lucro, 900);
  assert.equal(r.comprovado.n, 1);
  assert.equal(r.a_revisar.length, 1);
  assert.match(r.a_revisar[0].motivo, /abaixo da linha de base/);
});

test('estimado soma só o que está em andamento, sem descartadas', () => {
  const r = I.build({ acoes, produtos, hoje: '2026-11-29' });
  assert.equal(r.estimado.fat, 1500);
  assert.equal(r.estimado.lucro, 200);
  assert.equal(r.estimado.n, 2);
  assert.equal(r.acoes.atrasadas, 1);
});

test('externo = variação do mês menos o comprovado no mesmo número de dias; sem base fica sem dados', () => {
  const r = I.build({ acoes, produtos, varFat: 10000, diasMes: 15, hoje: '2026-11-29' });
  assert.equal(r.externo.fat, 10000 - 1500);
  assert.equal(I.build({ acoes, produtos, varFat: null, diasMes: 15 }).externo.fat, null);
});

test('teste do laboratório que funcionou sem interferência entra no comprovado, ajustado pela loja', () => {
  const exp = { status: 'concluido', conclusao: 'funcionou', mudanca: 'foto', medicao: { dias: 14, antes: { faturamento: 1400 }, variacao: { faturamento: 30, ajustada: 20 }, interferencias: [] } };
  const r = I.build({ acoes: [], experimentos: [exp, { ...exp, medicao: { ...exp.medicao, interferencias: ['x'] } }], produtos: [] });
  assert.equal(r.comprovado.fat, 600); // R$100/dia × 20% × 30
  assert.equal(r.comprovado.n, 1);
});

test('soma por gestor mantém lucro sem dados quando nenhum cliente tem', () => {
  const a = I.build({ acoes: [], produtos: [], varFat: 100, diasMes: 10 }), b = I.build({ acoes, produtos, varFat: 200, diasMes: 10 });
  const s = I.somar([a, b]);
  assert.equal(s.clientes, 2);
  assert.equal(s.comprovado.fat, 3000);
  assert.equal(s.externo.fat, 100 + 200 - 1000);
  assert.equal(I.somar([a]).comprovado.lucro, null);
});
