// Custo digitado pelo cliente no portal (chave "pv:<cliente>:<mkt>:<conta>:<id>[#var]") entra
// nas telas da equipe (Financeiro, Vendas, DRE, aviso de prejuízo) quando a equipe não tem custo.
// Lojas MM dez/2026: 2.446 vendas "sem custo" no Financeiro com o custo visível em Produtos.
const { test } = require('node:test'); const assert = require('node:assert/strict');
const fs = require('node:fs'); const vm = require('node:vm');
function baseDados(storage = {}) {
  const ctx = { window: {}, localStorage: { getItem: k => storage[k] ?? null }, console };
  ctx.window.localStorage = ctx.localStorage;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync('js/base-dados.js', 'utf8') + '\nwindow.BaseDados = typeof BaseDados !== "undefined" ? BaseDados : window.BaseDados;', ctx);
  return ctx.window.BaseDados;
}
const cat = {
  ['pv:65:magalu:GENPUB.abc:' + encodeURIComponent('Mesa Itália: Off') + '#SKU1']: 60,
  'pv:65:shopee:426019460:2233445566': 80,
  'pv:65:shopee:426019460:2233445566#998': 95,
  '7788': 50, // custo lançado pela equipe
  'pv:65:tiktok:Om50:7788': 99,
};
test('custo do portal preenche a venda sem custo da equipe', () => {
  const B = baseDados();
  assert.equal(B.custoProdutosPedido('outro', [{ item_id: '2233445566', nome: 'Kit 2 Mesas', qtd: 2 }], 0, cat), 160);
  assert.equal(B.custoProdutosPedido('outro', [{ item_id: '2233445566', variacao_id: '998', nome: 'Kit 2 Mesas', qtd: 1 }], 0, cat), 95);
  assert.equal(B.custoProdutosPedido('outro', [{ item_id: 'uuid-linha', nome: 'Mesa Itália: Off', sku: 'SKU1', qtd: 1 }], 0, cat), 60);
});
test('custo que a equipe lançou continua valendo', () => {
  const B = baseDados();
  assert.equal(B.custoProdutosPedido('outro', [{ item_id: '7788', nome: 'Painel', qtd: 1 }], 0, cat), 50);
});
test('aviso de prejuízo do servidor também lê o custo do portal, pela loja do pedido', () => {
  const { calcularPedido } = require('../api/_vendas-prejuizo');
  const p = { marketplace: 'shopee', conta_id: '426019460', pedido_id: '1', situacao: 'valido', status_original: 'COMPLETED', criado_em: '2026-12-10T12:00:00Z', valor_bruto: 200, liquido: 150, itens: [{ item_id: '2233445566', nome: 'Kit', qtd: 1 }] };
  assert.equal(calcularPedido(p, { catalogo: cat }).custo, 80);
  assert.equal(calcularPedido({ ...p, conta_id: 'outra' }, { catalogo: cat }).custo, null); // outra loja não herda
});
