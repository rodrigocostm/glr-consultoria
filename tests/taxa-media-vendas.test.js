// Top 15 Produtos (Lojas MM, dez/2026): pedido do TikTok ainda sem taxa ficava com Líq. MP "—"
// e lucro como se não houvesse taxa (margem 22% a 37% contra 4% a 7%). Agora usa a taxa média
// da conta, a mesma regra do Financeiro.
const { test } = require('node:test'); const assert = require('node:assert/strict');
const fs = require('node:fs'); const vm = require('node:vm');
function margem() {
  const ctx = { window: {}, console }; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync('js/margem-lucro.js', 'utf8'), ctx);
  return ctx.window.GLR_Margem;
}
const pedidoTT = { id: '1', plataforma: 'TikTok Shop', contaId: 'tt1', valor: 200, qtd: 1, taxas: null, taxasPendente: true, itens: [] };
test('pedido sem taxa real usa a taxa média da conta no líquido e no lucro', () => {
  const r = margem().calcularLucroPedido(pedidoTT, { taxaMedia: { tt1: 0.126 } });
  assert.equal(r.liquido, 174.8); assert.equal(r.liquidoEstimado, true); assert.equal(Math.round(r.lucro * 100) / 100, 174.8);
});
test('sem média da conta continua sem líquido; taxa real nunca é trocada pela média', () => {
  const M = margem();
  assert.equal(M.calcularLucroPedido(pedidoTT, {}).liquido, null);
  assert.equal(M.calcularLucroPedido({ ...pedidoTT, taxas: { liquido: 150 } }, { taxaMedia: { tt1: 0.126 } }).liquido, 150);
  assert.equal(M.calcularLucroPedido({ ...pedidoTT, plataforma: 'Mercado Livre' }, { taxaMedia: { tt1: 0.1 } }).liquido, null);
});
test('Vendas e Dashboard passam a taxa média ao cálculo, com 90 dias de histórico', () => {
  const js = fs.readFileSync('js/pages-vendas.js', 'utf8');
  assert.match(js, /taxaMedia: taxaMediaVendas/);
  assert.match(js, /await atualizarTaxaMedia\(alvoBase, dataTo\)/);
  assert.match(fs.readFileSync('js/base-dados.js', 'utf8'), /async function historicoTaxas\(mkt, contaDe, fimISO\)/);
});
