// Magalu: a lista de pedidos pela Tiops também trazia pedidos de outros vendedores
// (Carrefour, loja de porcelana etc. na Expresso, 31/12/2026). Só entra o pedido com
// uma entrega cujo seller.id é a própria conta.
const { test } = require('node:test');
const assert = require('node:assert/strict');
process.env.SUPABASE_SERVICE_ROLE_KEY = 'mock'; process.env.MCP_API_KEY = 'mock';
const { _teste: S } = require('../api/sync-dados');

const conta = 'GENPUB.ee9caf2e';
const item = (nome, cent) => ({ quantity: 1, unit_price: { value: cent, normalizer: 100 }, info: { id: nome, sku: nome, name: nome } });
const pedido = (code, dels) => ({ code, purchased_at: '2026-12-20T10:00:00Z', status: 'approved', amounts: {}, deliveries: dels });

test('pedido de outro vendedor não é da conta', () => {
  const o = pedido('1', [{ seller: { id: 'GENPUB.outro', name: 'carrefouroficial' }, items: [item('TV', 300000)] }]);
  assert.equal(S.pedidoDaConta(conta, o), false);
});

test('pedido da própria conta entra', () => {
  const o = pedido('2', [{ seller: { id: conta, name: 'expressomoveis' }, items: [item('Painel', 30000)] }]);
  assert.equal(S.pedidoDaConta(conta, o), true);
  assert.equal(S.mapearPedidoMagalu(conta, o).valor_bruto, 300);
});

test('pedido com entregas de dois vendedores conta só a da própria loja', () => {
  const o = pedido('3', [
    { seller: { id: conta }, items: [item('Painel', 30000)] },
    { seller: { id: 'GENPUB.outro' }, items: [item('Panela', 99900)] },
  ]);
  assert.equal(S.pedidoDaConta(conta, o), true);
  const l = S.mapearPedidoMagalu(conta, o);
  assert.equal(l.itens.length, 1); assert.equal(l.valor_itens, 300);
});

test('resposta sem seller continua entrando', () => {
  const o = pedido('4', [{ items: [item('Painel', 30000)] }]);
  assert.equal(S.pedidoDaConta(conta, o), true);
});
