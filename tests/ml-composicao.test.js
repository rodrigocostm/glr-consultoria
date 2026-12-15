const test = require('node:test');
const assert = require('node:assert');
const { abaterFreteComprador, descontosML } = require('../api/_ml-frete');

const custos = (comprador, vendedor) => [{ receiver: { cost: comprador }, senders: [{ user_id: 1, cost: vendedor }] }];

test('cupom sem envio do comprador no repasse: sai do frete, líquido igual', () => {
  const r = abaterFreteComprador([{ pedido_id: 'a', liquido: 100, frete: 82.95, taxas: {} }], custos(20.99, 70.95), 1, 12);
  assert.equal(r.status, 'ok');
  assert.equal(r.linhas[0].liquido, 100);
  assert.equal(r.linhas[0].frete, 70.95);
  assert.equal(r.linhas[0].taxas.ml_cupom_vendedor, 12);
  assert.equal(r.linhas[0].taxas.ml_frete_conciliado.frete_comprador, 20.99);
});

test('cupom por pedido num carrinho', () => {
  const r = abaterFreteComprador([
    { pedido_id: 'a', liquido: 50, frete: 60, taxas: {} },
    { pedido_id: 'b', liquido: 50, frete: 40, taxas: {} },
  ], custos(30, 60), 1, { a: 10, b: 0 });
  assert.equal(r.status, 'corrigido');
  const [a, b] = r.linhas;
  assert.equal(a.taxas.ml_cupom_vendedor, 10);
  assert.equal(b.taxas.ml_cupom_vendedor, undefined);
  assert.equal(Math.round((a.frete + b.frete) * 100), 6000);
  assert.equal(Math.round((a.liquido + b.liquido) * 100), 13000);
});

test('sem cupom e sem comprador continua igual', () => {
  const r = abaterFreteComprador([{ pedido_id: 'a', liquido: 100, frete: 30, taxas: {} }], custos(0, 30), 1);
  assert.equal(r.status, 'ok');
  assert.equal(r.linhas[0].frete, 30);
  assert.equal(r.linhas[0].taxas.ml_frete_conciliado, undefined);
});

test('descontos: cupom do vendedor e bonificação da tarifa', () => {
  const d = descontosML({ details: [
    { type: 'coupon', items: [{ amounts: { seller: 13.83, total: 13.83 } }] },
    { type: 'discount', supplier: { funding_mode: 'sale_fee' }, items: [{ amounts: { seller: 19.97, total: 23.46 } }] },
  ] });
  assert.deepEqual(d, { cupom: 13.83, bonificacao: 3.49 });
});
