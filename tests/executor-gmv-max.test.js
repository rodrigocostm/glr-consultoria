const test = require('node:test');
const assert = require('node:assert');
const A = require('../api/_executor-agentes');

const itens = [
  { item_id: '1', gasto: 44.28, cliques: 150, pedidos: 0 },  // Carro: gasta e não vende
  { item_id: '2', gasto: 10.64, cliques: 239, pedidos: 3 },  // Patinete: vende
  { item_id: '3', gasto: 6.22, cliques: 27, pedidos: 0 },    // pouco gasto: ainda não
  { item_id: '4', gasto: 20, cliques: 45, pedidos: 0 },
  { item_id: '5', gasto: 18, cliques: 60, pedidos: 0 },
];

test('GMV Max: tira o que gasta sem vender, no máximo 2 por loja, o maior gasto primeiro', () => {
  const a = A.gmvMax({ conta: '9', dia: '2027-01-02', campanha: 110834131, itens, nomes: { 1: 'Carro McLaren' }, tacos: 7.9 });
  assert.deepEqual(a.map(x => x.item_id), ['1', '4']);
  assert.equal(a[0].rotulo, 'Carro McLaren');
  assert.equal(a[0].payload.params.params.edit_action, 'delete');
  assert.equal(a[0].rollback.params.params.edit_action, 'add');
  assert.deepEqual(a[0].payload.params.item_id_list, [1]);
  assert.equal(a[0].so_simular, !A.GMS.liberado);
  assert.ok(/7,9%/.test(a[0].motivo));
});

test('GMV Max: sem campanha não propõe nada', () => {
  assert.deepEqual(A.gmvMax({ conta: '9', dia: '2027-01-02', campanha: null, itens }), []);
});

test('GMV Max em simulação fica dry_run mesmo no cliente no automático', () => {
  const P = require('../api/_executor-politica');
  const [a] = A.gmvMax({ conta: '9', dia: '2027-01-02', campanha: 1, itens });
  const pol = { ativo: true, dry_run: false, margem_ideal_pct: 7, agentes: ['ads_shopee'] };
  assert.equal(P.classificar(pol, a).status, A.GMS.liberado ? 'pendente' : 'dry_run');
});
