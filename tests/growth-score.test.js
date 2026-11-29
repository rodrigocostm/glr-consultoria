const { test } = require('node:test');
const assert = require('node:assert/strict');
const GS = require('../js/growth-score');

const item = (o = {}) => ({ n: 'Produto', p: 100, u30: 30, e: 200, d: 60, ne: 'ok', m: 30, ...o });
const loja = itens => ({ mkt: 'ml', conta: '1', sinais: { itens, margem_minima: 5 } });
const base = (extra = {}) => ({
  hoje: '2026-11-29',
  metricas: { pctMeta: 100, meta: 100000, projecao: 100000, varMes: 15, tacos: 8, metaTacos: 10 },
  lojas: [loja({ A: item(), B: item({ p: 50 }) })],
  growth: { produtos: [{ vis: 1000, classe: 'escala_moderada' }] },
  raioX: { concentracaoTop5: 40 },
  acoes: [{ status: 'executada' }, { status: 'validada' }, { status: 'aprovada', prazo: '2026-12-10' }],
  saudeLojas: [80],
  ...extra,
});
const dim = (r, id) => r.dimensoes.find(d => d.id === id);

test('cliente bem cuidado tira nota alta com as 10 dimensões e justificativa em cada uma', () => {
  const r = GS.build(base());
  assert.equal(r.usados, 10);
  assert.ok(r.score >= 90, `score ${r.score}`);
  for (const d of r.dimensoes) { assert.ok(d.justificativa, `sem justificativa: ${d.id}`); assert.equal(d.insuficiente, null); }
  assert.equal(dim(r, 'ads').nota, 100); // TACOS abaixo do teto
});

test('dimensão sem dado fica fora da nota com o motivo, não vale zero', () => {
  const com = GS.build(base());
  const sem = GS.build(base({ metricas: { ...base().metricas, pctMeta: null, meta: null } }));
  assert.equal(dim(sem, 'meta').nota, null);
  assert.match(dim(sem, 'meta').insuficiente, /meta/i);
  assert.equal(sem.usados, 9);
  assert.ok(sem.score >= com.score - 2, 'sem meta não pode derrubar a nota');
});

test('com menos de 5 dimensões com dado não há score', () => {
  const r = GS.build({ hoje: '2026-11-29', metricas: { pctMeta: 90, varMes: 5, tacos: 9 }, lojas: [], acoes: [] });
  assert.equal(r.score, null);
  assert.equal(r.usados, 3);
});

test('margem não é calculada com pouca cobertura de custo, e a qualidade dos dados cai', () => {
  const r = GS.build(base({ lojas: [loja({ A: item({ m: null, p: 900 }), B: item({ p: 100 }) })] }));
  assert.equal(dim(r, 'margem').nota, null);
  assert.match(dim(r, 'margem').insuficiente, /custo/);
  assert.equal(dim(r, 'dados').valor, 10);
  assert.equal(dim(r, 'dados').nota, 0);
});

test('execução conta ações atrasadas; sem ADS no mês não é nota 100', () => {
  const r = GS.build(base({ acoes: [{ status: 'aprovada', prazo: '2026-11-01' }, { status: 'em_execucao', prazo: '2026-11-02' }, { status: 'executada' }], metricas: { ...base().metricas, tacos: 0 } }));
  assert.equal(Math.round(dim(r, 'execucao').valor), 33);
  assert.equal(dim(r, 'ads').nota, null);
  assert.match(dim(r, 'ads').insuficiente, /Sem investimento/);
});

test('histórico guarda um ponto por dia, sem repetir o dia, e calcula a variação de 7 dias', () => {
  const anterior = { historico: [{ d: '2026-11-22', s: 60 }, { d: '2026-11-29', s: 1 }] };
  const r = GS.build(base({ anterior }));
  assert.equal(r.historico.filter(x => x.d === '2026-11-29').length, 1);
  assert.equal(r.historico.length, 2);
  assert.equal(r.var7, r.score - 60);
  assert.equal(r.var30, null);
});

test('alavancas apontam as dimensões que mais sobem o score', () => {
  const r = GS.build(base({ raioX: { concentracaoTop5: 95 }, metricas: { ...base().metricas, pctMeta: 72 } }));
  assert.ok(r.alavancas.length >= 2);
  assert.deepEqual(r.alavancas.map(a => a.id).slice(0, 2).sort(), ['diversificacao', 'meta']);
});
