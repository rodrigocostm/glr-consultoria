const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const ctx = { window: {}, console };
for (const file of ['base-dados', 'pedido-base', 'margem-lucro']) {
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../js/' + file + '.js'), 'utf8'), ctx);
}
ctx.window.BaseDados.custoProdutosPedido = () => 135;
function margem(liquido, itens = 189.90) {
  const pedido = ctx.window.GLRPedidoBase.mapear('tiktok', {
    pedido_id:'exemplo', valor_bruto:170.91, valor_itens:itens, liquido,
    situacao:'valido', itens:[], criado_em:'2026-12-16'
  }, 'loja');
  return ctx.window.GLR_Margem.calcularLucroPedido(pedido, {aliquotas:{loja:2}});
}
test('TikTok: crédito na base da taxa, sem mudar faturamento e imposto', () => {
  const r = margem(null);
  assert.equal(r.receita, 170.91);
  assert.equal(r.liquido, 161.46);
  assert.equal(r.lucro.toFixed(2), '23.04');
  assert.equal(r.impVal.toFixed(2), '3.42');
});
test('TikTok: repasse confirmado não ganha o crédito novamente', () => {
  assert.equal(margem(150).liquido, 150);
  assert.equal(margem(null, 170.91).liquido, 145.32);
  assert.equal(margem(null, null).liquido, 145.32);
  assert.equal(ctx.window.BaseDados.estimarRepasse('shopee', 100, .2, 30), 80);
});
