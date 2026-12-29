const test = require('node:test');
const assert = require('node:assert');
const { custoDoProduto, completarCustos, lerCustosAoVivo } = require('../api/_estoque-margem');

test('custo do produto: cadastro pelo id ou pelo nome, como em Vendas', () => {
  const ctx = { catalogo: { '111': 50, 'Mesa Azul': 70 } };
  assert.strictEqual(custoDoProduto(ctx, 'shopee', '9', '111', 'Outro nome', []), 50);
  assert.strictEqual(custoDoProduto(ctx, 'shopee', '9', '222', 'Mesa Azul', []), 70);
  assert.strictEqual(custoDoProduto(ctx, 'shopee', '9', '333', 'Nada', []), null);
});

test('custo a partir de uma data vale no dia de hoje', () => {
  const ctx = { catalogo: { '111': 50 }, historico: { '111': [['', 40], ['2026-12-01', 50], ['2099-01-01', 99]] } };
  assert.strictEqual(custoDoProduto(ctx, 'shopee', '9', '111', 'x', [], Date.parse('2026-12-28T12:00:00Z')), 50);
});

test('custo por variação do portal: média pelo que vendeu de cada variação', () => {
  const ctx = { catalogo: { 'pv:12:shopee:9:555#1': 4, 'pv:12:shopee:9:555#2': 10 } };
  const vendidos = [{ i: { item_id: '555', variacao_id: '1', nome: 'Bandeja' }, q: 3 }, { i: { item_id: '555', variacao_id: '2', nome: 'Bandeja' }, q: 1 }];
  assert.strictEqual(custoDoProduto(ctx, 'shopee', '9', '555', 'Bandeja', vendidos), 5.5);
  // outra loja não empresta custo
  assert.strictEqual(custoDoProduto(ctx, 'shopee', '8', '555', 'Bandeja', vendidos), null);
  // variação vendida sem custo: margem desconhecida, nada de chute
  assert.strictEqual(custoDoProduto(ctx, 'shopee', '9', '555', 'Bandeja', [...vendidos, { i: { item_id: '555', variacao_id: '3' }, q: 1 }]), null);
});

test('leitura ao vivo completa custo e margem salvos depois da rodada do agente', () => {
  const sinais = { aliquota: 0, margem_minima: 5, itens: {
    '58276234889': { n: 'Patinete', p: 138.36, rz: 0.7154524429025729, c: null, m: null, aa: null, nm: null },
    '1': { n: 'Já tinha', p: 100, rz: 0.8, c: 60, m: 20, aa: 15, nm: 'ok' },
    '2': { n: 'Sem custo', p: 100, rz: 0.8, c: null, m: null },
  } };
  const r = completarCustos(sinais, { catalogo: { '58276234889': 88.99 } }, 'shopee', '254140367');
  assert.strictEqual(r.custos_ao_vivo, 1);
  assert.deepStrictEqual([r.itens['58276234889'].c, r.itens['58276234889'].m, r.itens['58276234889'].aa, r.itens['58276234889'].nm], [88.99, 7.2, 2.2, 'apertada']);
  assert.strictEqual(r.itens['1'], sinais.itens['1']);
  assert.strictEqual(r.itens['2'].c, null);
  // sem nada novo, devolve o mesmo mural
  assert.strictEqual(completarCustos(sinais, { catalogo: {} }, 'shopee', '254140367'), sinais);
});

test('leitura ao vivo do cadastro: sem catálogo não completa nada', async () => {
  const nada = await lerCustosAoVivo(async () => [], 1);
  assert.strictEqual(nada, null);
  const ctx = await lerCustosAoVivo(async () => [{ chave: 'glr_vendas_custo_catalogo', dados: { a: 1 } }], 2);
  assert.deepStrictEqual(ctx.catalogo, { a: 1 });
});
