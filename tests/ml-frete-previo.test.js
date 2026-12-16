const test = require('node:test');
const assert = require('node:assert/strict');
const { freteHistoricoML, freteDoEnvioML } = require('../api/_ml-frete');
const { mapear, valoresML } = require('../js/pedido-base');
const p = { conta_id: '12', pedido_id: '23', valor_bruto: 579.90, criado_em: '2026-12-16T10:00Z', itens: [{ item_id: 'MLB1', qtd: 1 }], taxas: { ml_envio_id: '34', tarifa_venda: 66.69 } };
test('Custo do vendedor, zero explícito e carrinho compartilhado', async () => {
  const consulta = async () => ({ data: { senders: [{ user_id: 12, cost: 107.85 }], receiver: { cost: 19 } } });
  assert.equal(await freteDoEnvioML(p, consulta), 107.85);
  assert.equal(await freteDoEnvioML({ ...p, conta_id: '33' }, consulta), null);
  assert.equal(await freteDoEnvioML(p, async () => ({ senders: [{ user_id: 12, cost: 0 }] })), 0);
  assert.equal(await freteDoEnvioML({ ...p, taxas: { ...p.taxas, pack_id: '55' } }, async () => ({ orders: [{id:23},{id:24}] })), null);
});
test('Referência unânime por loja, produto e quantidade', () => {
  const h = [1,2,3].map(id => ({ ...p, pedido_id: String(id), frete: 107.85, liquido: 405.36 }));
  assert.equal(freteHistoricoML(p, h), 107.85);
  assert.equal(freteHistoricoML(p, h.slice(1)), null);
  assert.equal(freteHistoricoML(p, [...h, {...h[0], frete: 99}]), null);
  assert.equal(freteHistoricoML({...p, conta_id: '13'}, h), null);
  assert.equal(freteHistoricoML({...p, itens: [{item_id:'MLB1',qtd:2}]}, h), null);
});
test('Repasse substitui a prévia sem segundo desconto', () => {
  const r = { ...p, taxas: { ...p.taxas, ml_frete_previo: { valor: 107.85, fonte: 'historico' } } };
  const tx = mapear('ml',r,'12').taxas;
  assert.equal(tx.liquido,405.36);
  assert.equal(tx.freteHistorico,true);
  assert.equal(valoresML({...r, frete:0}).liquido,513.21);
  assert.equal(valoresML({...r, frete:110, liquido:403.21}).liquido,403.21);
  assert.equal(valoresML(p).fretePendente,true);
});