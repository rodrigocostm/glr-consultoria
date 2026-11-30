// Custo por variação (tela Produtos): variação com custo próprio vale antes do
// custo do produto; variação sem custo cai no custo do produto, nunca em zero.
const { test } = require('node:test'), a = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm');
const { resolve } = require('../js/product-cost-resolver');

const prod = { clienteId: '8', sku: 'AMORA', custo: 300, custoExtra: 10, custosVariacao: { '555#11': 280 }, anuncios: [{ mkt: 'shopee', conta: '1', id: '555' }] };
const ctx = { clienteId: '8', mkt: 'shopee', contaId: '1', produtos: [prod], catalogo: {} };

test('variação com custo próprio usa o custo dela + custo extra', () => {
  a.equal(resolve({ ...ctx, itens: [{ item_id: '555', variacao_id: '11', qtd: 2 }] }).total, 580);
});
test('variação sem custo próprio usa o custo do produto', () => {
  const r = resolve({ ...ctx, itens: [{ item_id: '555', variacao_id: '12', qtd: 1 }] });
  a.equal(r.total, 310); a.equal(r.completo, true);
});
test('pedido sem id de variação (antigo) segue com o custo do produto', () => {
  a.equal(resolve({ ...ctx, itens: [{ item_id: '555', qtd: 1 }] }).total, 310);
});
test('sem cadastro: catálogo na chave da variação vale antes da chave do anúncio', () => {
  const r = resolve({ ...ctx, clienteId: 'outro', catalogo: { '555#11': 250, '555': 300 }, itens: [{ item_id: '555', variacaoId: '11', qtd: 1 }] });
  a.equal(r.total, 250);
});

function baseDados() {
  const c = { window: {}, console, setTimeout, clearTimeout };
  c.window.addEventListener = () => {}; c.document = { addEventListener: () => {} };
  const src = fs.readFileSync(require.resolve('../js/base-dados'), 'utf8').replace(/BaseDados\.iniciarTempoReal\(\);\s*$/, '');
  vm.runInNewContext(src + '\nthis.BD = BaseDados;', c);
  return c.BD;
}
test('BaseDados: custo do pedido procura a chave da variação primeiro e cai no anúncio', () => {
  const bd = baseDados(), cat = { '555#11': 290, '555': 310 };
  a.equal(bd.custoProdutosPedido('shopee', [{ item_id: '555', variacao_id: '11', nome: 'Penteadeira', qtd: 1 }], 0, cat, 'p1'), 290);
  a.equal(bd.custoProdutosPedido('shopee', [{ item_id: '555', variacao_id: '12', nome: 'Penteadeira', qtd: 2 }], 0, cat, 'p2'), 620);
  a.equal(bd.custoProdutosPedido('ml', [{ item_id: 'MLB1', variacao_id: '9', qtd: 1 }], 0, { MLB1: 50 }, 'p3'), 50);
});

test('sincronização grava o id da variação nos itens do pedido (ML e Shopee)', () => {
  const s = fs.readFileSync(require.resolve('../api/sync-dados'), 'utf8');
  a.match(s, /variacao_id: String\(it\.model_id\)/);
  a.match(s, /variacao_id: String\(i\.item\.variation_id\)/);
});
