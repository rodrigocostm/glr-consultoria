// Projeção (dez/2026): lucro de cada conta nos cards "Por conta", com a mesma regra de Vendas e
// do Financeiro, e escondido junto com o ADS pelo botão Ocultar Ads.
const { test } = require('node:test'); const assert = require('node:assert/strict');
const fs = require('node:fs'); const vm = require('node:vm');
const { mapear } = require('../js/pedido-base.js');
test('pedido da base vira o mesmo pedido de Vendas (módulo único)', () => {
  const ml = mapear('ml', { pedido_id: '1', conta_id: '9', criado_em: '2026-12-10T12:00:00Z', valor_bruto: 100, liquido: null, taxas: { tarifa_venda: 12 }, itens: [{ item_id: 'MLB1', qtd: 1, nome: 'X' }] }, '9');
  assert.equal(ml.taxas.liquido, 88); assert.equal(ml.taxas.estimado, true);
  const tt = mapear('tiktok', { pedido_id: '2', conta_id: 't', criado_em: '2026-12-10T12:00:00Z', valor_bruto: 200, liquido: null, taxas: null, itens: [{ nome: 'Painel', qtd: 1 }] }, 't');
  assert.equal(tt.taxas, null); assert.equal(tt.taxasPendente, true);
  const vendas = fs.readFileSync('js/pages-vendas.js', 'utf8');
  assert.match(vendas, /return window\.GLRPedidoBase\.mapear\(mkt, r, contaId, thumbs\)/);
});
test('lucro da conta = lucro dos pedidos (taxa média quando falta) menos o ADS da conta', () => {
  const ctx = { window: {}, console }; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync('js/margem-lucro.js', 'utf8'), ctx);
  const tt = mapear('tiktok', { pedido_id: '2', conta_id: 't', criado_em: '2026-12-10T12:00:00Z', valor_bruto: 200, liquido: null, taxas: null, itens: [{ nome: 'Painel', qtd: 1 }] }, 't');
  const r = ctx.window.GLR_Margem.calcularLucroPedido(tt, { taxaMedia: { t: 0.1 } });
  assert.equal(r.liquido, 180); assert.equal(r.lucro, 180);
  const js = fs.readFileSync('js/pages-avancados.js', 'utf8');
  assert.match(js, /const lucro = c\.lucro - \(l\.ads \|\| 0\)/);
});
test('Ocultar Ads esconde o lucro junto e não calcula', () => {
  const js = fs.readFileSync('js/pages-avancados.js', 'utf8');
  assert.match(js, /\$\{ocultarAds \? '' : celulaLucro\(l\)\}/);
  assert.match(js, /if \(!ocultarAds\) carregarLucroContas\(/);
  assert.match(fs.readFileSync('index.html', 'utf8'), /js\/pedido-base\.js\?v=/);
});
