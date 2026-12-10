const { test } = require('node:test');
const assert = require('node:assert/strict');
const { receitaProjecao, contasTicket } = require('../api/_adviser-revenue');
const { comissao } = require('../js/data');

const faixas = { modelo: 'ticket', faixas: [{ acima: 50, valor: 2 }, { acima: 0, valor: 0.5 }] };
const ini = Date.parse('2026-12-01T00:00:00-03:00') / 1000;
const fixture = () => ({
  clientes: [{ id: 36, nome: 'GB', comissao: faixas }],
  projecoes: [],
  vinculos: { 36: [{ marketplace: 'shopee', external_id: 'S', param_to_use: { shopId: 'S' } }, { marketplace: 'meli', external_id: 'M', param_to_use: { meliUserId: 'M' } }] },
  excecoes: { M: false },
  base: [
    { marketplace: 'shopee', conta_id: 'S', recurso: 'pedidos', cursor: { historico_ate: ini } },
    { marketplace: 'shopee', conta_id: 'S', recurso: 'resumo', ultimo_sucesso: '2026-12-10', cursor: { dias: { '2026-12-01': { pedidos: 3, unidades: 3, faturamento: 140 } } } },
  ],
});

test('dePedidos soma cada pedido pela sua faixa', () => {
  assert.equal(comissao.dePedidos({ comissao: faixas }, [120, 10, 10]), 3);
  // o ticket médio (46,67) poria os três na faixa de baixo
  assert.equal(comissao.estimar({ comissao: faixas }, 3, 140), 1.5);
});

test('contasTicket lista só as contas comissão dos clientes por faixa', () => {
  assert.deepEqual(contasTicket(fixture()), [{ marketplace: 'shopee', conta_id: 'S' }]);
});

test('com os pedidos, a projeção por ticket usa cada pedido até a data-base', () => {
  const f = fixture();
  f.pedidosTicket = [
    { marketplace: 'shopee', conta_id: 'S', criado_em: '2026-12-01T15:00:00Z', valor_bruto: 120 },
    { marketplace: 'shopee', conta_id: 'S', criado_em: '2026-12-01T16:00:00Z', valor_bruto: 10 },
    { marketplace: 'shopee', conta_id: 'S', criado_em: '2026-12-02T01:00:00Z', valor_bruto: 10 }, // 01/12 22h em Brasília
    { marketplace: 'shopee', conta_id: 'S', criado_em: '2026-12-02T15:00:00Z', valor_bruto: 900 }, // depois da data-base
    { marketplace: 'ml', conta_id: 'M', criado_em: '2026-12-01T15:00:00Z', valor_bruto: 900 }, // conta sem comissão
  ];
  const r = receitaProjecao(f, '2026-12', '2026-12-02');
  assert.equal(r.base, 3);
  assert.equal(r.projetada, 3 * 31);
});

test('sem a lista de pedidos, continua pelo ticket médio', () => {
  const r = receitaProjecao(fixture(), '2026-12', '2026-12-02');
  assert.equal(r.base, 1.5);
});
