const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const P = require('../js/plano-90.js');

const DIA = 864e5, T0 = Date.UTC(2026, 10, 1, 15);
const contas = [{ mkt: 'ml', conta: '1', nome: 'Loja ML', fat30: 60000 }, { mkt: 'shopee', conta: '2', nome: 'Loja SP', fat30: 40000 }];
const growth = {
  resumo: { produtos_sem_custo: 12, classes: { escala_agressiva: 2, otimizacao_conversao: 1 } },
  oportunidades: [
    { id: 'recuperacao:ml:1:A', tipo: 'recuperacao', titulo: 'Recuperar A', produto: 'A', potencial_faturamento: 8000, potencial_lucro: null },
    { id: 'operacao_prejuizo:ml:1:B', tipo: 'operacao_prejuizo', titulo: 'Corrigir B', produto: 'B', potencial_faturamento: 1000, potencial_lucro: 900 },
    { id: 'otimizacao_conversao:shopee:2:C', tipo: 'otimizacao_conversao', titulo: 'Converter C', produto: 'C', potencial_faturamento: 3000, potencial_lucro: null, responsavel: 'cliente' },
  ],
  produtos: [{ n: 'A', classe: 'recuperacao' }, { n: 'X', classe: 'escala_agressiva' }],
};

test('plano 90: sem meta cadastrada, meta oficial vazia e referência marcada', () => {
  const p = P.build({ cliente: { id: 7 }, metricas: {}, growth, contas, agora: T0 });
  assert.strictEqual(p.meta.oficial, null);
  assert.strictEqual(p.meta.referencia, 100000 + 12000);
  assert.match(p.meta.referencia_txt, /não meta acordada/);
  assert.strictEqual(p.gargalos[0].tipo, 'meta');
  assert.match(p.responsabilidades.cliente[0], /meta/);
  assert.strictEqual(p.ciclo, 1); assert.strictEqual(p.dia, 1); assert.strictEqual(p.etapa_atual, 1);
});

test('plano 90: metas por conta somam o alvo e seguem a participação', () => {
  const p = P.build({ cliente: { id: 7 }, metricas: { meta: 150000 }, growth, contas, agora: T0 });
  assert.strictEqual(p.meta.oficial, 150000);
  assert.strictEqual(p.metas_por_conta.reduce((s, c) => s + c.meta_30d, 0), 150000);
  assert.deepStrictEqual(p.metas_por_conta.map(c => c.participacao), [60, 40]);
  assert.strictEqual(p.metas_por_marketplace.length, 2);
  assert.deepStrictEqual(p.intermediarias.map(i => i.faturamento_30d), [116667, 133333, 150000]);
});

test('plano 90: gargalos pelo R$ em jogo e ações ligadas às oportunidades', () => {
  const p = P.build({ cliente: { id: 7 }, metricas: { meta: 150000, tacos: 9 }, metaTacos: 6, growth, contas, agora: T0 });
  assert.strictEqual(p.gargalos[0].tipo, 'tacos');
  const resto = p.gargalos.slice(1).map(g => g.tipo);
  assert.deepStrictEqual(resto, ['operacao_prejuizo', 'recuperacao', 'otimizacao_conversao']); // 900 lucro > 8000*5% > 3000*5%
  assert.deepStrictEqual(p.etapas[0].acoes.map(a => a.op_id), ['recuperacao:ml:1:A', 'operacao_prejuizo:ml:1:B']);
  assert.deepStrictEqual(p.etapas[1].acoes.map(a => a.op_id), ['otimizacao_conversao:shopee:2:C']);
  assert.strictEqual(p.etapas[1].acoes[0].quem, 'cliente');
  assert.ok(p.estrategias.catalogo[0].includes('12 produto'));
});

test('plano 90: ciclo, base e meta ficam fixos; revisão semanal no dia 8', () => {
  const p1 = P.build({ cliente: { id: 7 }, metricas: { meta: 150000 }, growth, contas, agora: T0 });
  const maior = contas.map(c => ({ ...c, fat30: c.fat30 * 1.2 }));
  const p8 = P.build({ cliente: { id: 7 }, metricas: { meta: 200000 }, growth, contas: maior, anterior: p1,
    acoes: [{ cliente_id: '7', status: 'validada' }, { cliente_id: '8', status: 'validada' }], agora: T0 + 7 * DIA });
  assert.strictEqual(p8.ciclo, 1); assert.strictEqual(p8.inicio, p1.inicio); assert.strictEqual(p8.dia, 8);
  assert.deepStrictEqual(p8.base, p1.base);
  assert.strictEqual(p8.meta.oficial, 200000); // a meta oficial acompanha o cadastro
  assert.strictEqual(p8.revisoes.length, 1);
  assert.strictEqual(p8.revisoes[0].semana, 1); assert.strictEqual(p8.revisoes[0].faturamento_30d, 120000);
  assert.strictEqual(p8.revisoes[0].comprovadas, 1); // só a do próprio cliente
  const p8b = P.build({ cliente: { id: 7 }, metricas: { meta: 200000 }, growth, contas: maior, anterior: p8, agora: T0 + 7 * DIA + 3600e3 });
  assert.strictEqual(p8b.revisoes.length, 1);
  const p91 = P.build({ cliente: { id: 7 }, metricas: {}, growth, contas: maior, anterior: p8, agora: T0 + 91 * DIA });
  assert.strictEqual(p91.ciclo, 2); assert.strictEqual(p91.dia, 1); assert.strictEqual(p91.revisoes.length, 0);
});

test('plano 90: sem dados de faturamento não inventa base nem metas', () => {
  const p = P.build({ cliente: { id: 7 }, metricas: {}, growth: null, contas: [], agora: T0 });
  assert.strictEqual(p.base.faturamento_30d, null);
  assert.strictEqual(p.meta.referencia, null);
  assert.deepStrictEqual(p.intermediarias, []);
  assert.deepStrictEqual(p.metas_por_conta, []);
});

test('plano 90: ligado no Gerente e na tela do plano', () => {
  const g = fs.readFileSync(path.join(__dirname, '../api/_gerente.js'), 'utf8');
  assert.match(g, /require\(['"]\.\.\/js\/plano-90(\.js)?['"]\)/);
  assert.match(g, /recurso: 'plano90'/);
  const tela = fs.readFileSync(path.join(__dirname, '../js/pages-plano.js'), 'utf8');
  assert.match(tela, /'recurso', 'plano90'/);
  assert.match(tela, /render90/);
});
