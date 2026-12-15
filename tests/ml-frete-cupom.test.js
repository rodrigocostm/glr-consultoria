// Pedido 2000020226622412 (Expresso, 14/12/2026): o ML tira do recebimento o envio inteiro
// (comprador 79,99 + vendedor 70,95) e o cupom do vendedor (13,83). Sem o cupom a conta
// não fechava, o frete ficava 164,77 e o repasse 87,68 (lucro -51,68). Certo: repasse 167,67.
const { test } = require('node:test'); const assert = require('node:assert/strict');
const { abaterFreteComprador, cupomVendedor } = require('../api/_ml-frete');
const pedido = { pedido_id: '2000020226622412', conta_id: '802228249', liquido: 87.68, frete: 164.77, taxas: { pack_id: 2000016664298173 } };
const custos = [{ receiver: { cost: 79.99 }, senders: [{ user_id: 802228249, cost: 70.95 }] }];
const descontos = { details: [
  { type: 'coupon', items: [{ amounts: { seller: 13.83, total: 13.83 } }] },
  { type: 'discount', items: [{ amounts: { seller: 19.97, total: 23.46 } }], supplier: { funding_mode: 'sale_fee' } },
] };
test('cupom do vendedor: só o tipo cupom conta (desconto de campanha já está no preço)', () => {
  assert.equal(cupomVendedor(descontos), 13.83);
  assert.equal(cupomVendedor({ data: descontos }), 13.83);
  assert.equal(cupomVendedor({}), 0);
});
test('sem o cupom a conta não fecha; com ele o repasse fica igual ao do Mercado Livre', () => {
  assert.equal(abaterFreteComprador([pedido], custos, '802228249').status, 'nao_fechou');
  const r = abaterFreteComprador([pedido], custos, '802228249', 13.83);
  assert.equal(r.status, 'corrigido');
  assert.equal(r.linhas[0].liquido, 167.67);
  assert.equal(r.linhas[0].frete, 70.95);
  assert.equal(r.linhas[0].taxas.ml_cupom_vendedor, 13.83);
});
test('sync relê os que não fecharam, confere o cupom e não insiste depois', () => {
  const js = require('node:fs').readFileSync('api/sync-dados.js', 'utf8');
  assert.match(js, /taxas->>ml_custos\.eq\.nao_fechou/);
  assert.match(js, /'\/orders\/' \+ p\.pedido_id \+ '\/discounts'/);
  assert.match(js, /ml_custos = 'nao_fechou2'/);
});
