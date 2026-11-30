// Carteira Shopee no Financeiro: o que entra/sai depois do repasse do pedido.
// Casos tirados da carteira real (nov/2026 e nov/2025).
const { test } = require('node:test'), a = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm');

function bd() {
  const c = { window: {}, console, setTimeout, clearTimeout };
  c.window.addEventListener = () => {}; c.document = { addEventListener: () => {} };
  const src = fs.readFileSync(require.resolve('../js/base-dados'), 'utf8').replace(/BaseDados\.iniciarTempoReal\(\);\s*$/, '');
  vm.runInNewContext(src + '\nthis.BD = BaseDados;', c);
  return c.BD;
}
const L = (transaction_type, amount, extra = {}) => ({ status: 'COMPLETED', transaction_type, amount, order_sn: '', ...extra });

test('Shopee Acelera (adiantamento e desconto) não é custo', () => {
  const r = bd().cobrancasCarteiraShopee([
    L('FAST_ESCROW_DISBURSE', 21510.12, { transaction_tab_type: 'quick_funds' }),
    L('FAST_ESCROW_DEDUCT', -126.05, { order_sn: '251114P7QRQ79F', transaction_tab_type: 'quick_funds' }),
    L('SPM_DEDUCT', -100), L('WITHDRAWAL_CREATED', -22000), L('ESCROW_VERIFIED_ADD', 114.57, { order_sn: 'X' }),
    L('ESCROW_VERIFIED_MINUS', -0.49, { order_sn: '2611039WBMU6Q6', transaction_tab_type: 'wallet_order_income' }),
  ], new Set());
  a.equal(r.total, 0);
});

test('débito de devolução e compensação do mesmo pedido se anulam', () => {
  const r = bd().cobrancasCarteiraShopee([
    L('ADJUSTMENT_FOR_RR_AFTER_ESCROW_VERIFIED', -115.86, { order_sn: '261106HQTG9KPV', transaction_tab_type: 'wallet_adjustment_filter' }),
    L('RETURN_COMPENSATION_SERVICE_ADD', 115.86, { order_sn: '261106HQTG9KPV', transaction_tab_type: 'wallet_adjustment_filter' }),
  ], new Set());
  a.equal(r.total, 0);
});

test('crédito por item perdido entra; em pedido cancelado entra também o custo do produto', () => {
  const lista = [
    L('ADJUSTMENT_CENTER_ADD', 131.28, { transaction_tab_type: 'wallet_adjustment_filter', reason: 'Credito por item perdido ou danificado no envio. Valor do produto descontado de taxas e comissoes (-R$ 46.62) - 2611039WBMU6Q6' }),
    L('ADJUSTMENT_CENTER_ADD', 140.73, { transaction_tab_type: 'wallet_adjustment_filter', reason: 'Credito por item perdido ou danificado no envio. (-R$ 48.17) - 261109U8F7HQ5Y' }),
    L('', 220.81, { order_sn: '261106HH4C6EUD', description: 'Reembolso por objeto perdido', transaction_tab_type: 'wallet_adjustment_filter' }),
  ];
  const perdidos = new Map([['261109U8F7HQ5Y', 90]]);
  const r = bd().cobrancasCarteiraShopee(lista, new Set(), perdidos);
  a.equal(r.total, Math.round((-131.28 - 140.73 - 220.81 + 90) * 100) / 100);
  a.equal(r.porTipo.PRODUTO_PERDIDO.valor, 90);
});

test('débito de pedido já tratado como devolvido não conta de novo', () => {
  const r = bd().cobrancasCarteiraShopee([L('ADJUSTMENT_FOR_RR_AFTER_ESCROW_VERIFIED', -50, { order_sn: 'D1' }), L('ADJUSTMENT_CENTER_DEDUCT', -12)], new Set(['D1']));
  a.equal(r.total, 12);
});

test('taxa média da conta ignora pedido com líquido ≤ 0 (devolvido depois do repasse)', () => {
  const lista = Array.from({ length: 10 }, () => ({ conta: 'c', valor: 100, liquido: 80 }));
  a.equal(Math.round(bd().taxaMediaPorConta([...lista, { conta: 'c', valor: 177.9, liquido: -0.49 }]).c * 1000) / 1000, 0.2);
});
