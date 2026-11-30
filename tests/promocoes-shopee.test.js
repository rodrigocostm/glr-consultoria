const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const calc = require('../js/promocoes-shopee.js');

const semDesp = { imp: 0, extraPct: 0, extraFixo: 0, ads: 0 };
const perto = (a, b) => assert.ok(Math.abs(a - b) < 0.01, `${a} ≠ ${b}`);

test('taxa da Shopee: medida nas vendas tem prioridade sobre a tabela 2026', () => {
  perto(calc.taxaShopee(100, 0.8).valor, 20);
  assert.equal(calc.taxaShopee(100, 0.8).fonte, 'medida');
  // tabela: R$ 50 → 20% + R$ 4; R$ 150 → 14% + R$ 20; R$ 250 → 14% + R$ 26
  perto(calc.taxaShopee(50, null).valor, 14);
  perto(calc.taxaShopee(150, null).valor, 41);
  perto(calc.taxaShopee(250, null).valor, 61);
  assert.equal(calc.taxaShopee(50, null).fonte, 'tabela');
  assert.equal(calc.taxaShopee(0, null), null);
});

test('margem sem custo fica vazia, nunca zero', () => {
  const r = calc.margemNoPreco(100, null, null, semDesp);
  assert.equal(r.margem, null);
  assert.equal(r.lucro, null);
  assert.ok(r.taxa > 0);
});

test('margem com custo, imposto, ADS e despesa fixa', () => {
  // 150 − 41 (tabela) − 60 custo − 150×(6+4)% − 2 fixo = 32 → 21,33%
  const r = calc.margemNoPreco(150, 60, null, { imp: 6, extraPct: 0, extraFixo: 2, ads: 4 });
  perto(r.lucro, 32);
  perto(r.margem, 32 / 150 * 100);
});

test('preço mínimo devolve um preço que fecha a margem mínima (tabela por faixa)', () => {
  const d = { imp: 6, extraPct: 0, extraFixo: 0, ads: 0 };
  for (const custo of [10, 40, 60, 90, 150]) {
    const p = calc.precoMinimo(custo, null, d, 15);
    assert.ok(p > 0, `custo ${custo}`);
    assert.ok(calc.margemNoPreco(p, custo, null, d).margem >= 15 - 0.01, `custo ${custo} preço ${p}`);
    // um centavo abaixo já não fecha (dentro da mesma faixa)
    const antes = calc.margemNoPreco(p - 0.02, custo, null, d).margem;
    assert.ok(antes < 15 || calc.FAIXAS.some(f => f.ate === p), `custo ${custo}: ${p - 0.02} ainda dá ${antes}`);
  }
});

test('preço mínimo com taxa medida e quando nenhum preço fecha', () => {
  const p = calc.precoMinimo(50, 0.8, semDesp, 20); // 50 / (0,8 − 0,2) = 83,34
  perto(p, 83.34);
  assert.equal(calc.precoMinimo(50, 0.3, semDesp, 40), null);
  assert.equal(calc.precoMinimo(null, 0.8, semDesp, 10), null);
});

test('custo do cupom: porcentagem com teto, valor fixo, moedas e compra mínima', () => {
  perto(calc.custoCupom({ reward_type: 2, percentage: 10, max_price: 5 }, 100), 5);
  perto(calc.custoCupom({ reward_type: 2, percentage: 10, max_price: 0 }, 100), 10);
  perto(calc.custoCupom({ reward_type: 1, discount_amount: 15 }, 100), 15);
  perto(calc.custoCupom({ reward_type: 3, percentage: 20, max_price: 0 }, 50), 10);
  assert.equal(calc.custoCupom({ reward_type: 2, percentage: 10, min_basket_price: 200 }, 100), null);
});

test('a tela de Promoções carrega a visão Shopee e o proxy libera só leituras de promoção', () => {
  const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
  assert.ok(html.indexOf('js/promocoes-shopee.js') > -1 && html.indexOf('js/promocoes-shopee.js') < html.indexOf('js/pages-promocoes.js'));
  const src = fs.readFileSync(path.join(__dirname, '../js/promocoes-shopee.js'), 'utf8');
  // primeira versão: nenhuma escrita na Shopee
  assert.equal(/shopee_(add|update|delete|end)_|flash_sale_(create|add|update|delete)|add_voucher/.test(src), false);
  const mcp = fs.readFileSync(path.join(__dirname, '../api/mcp.js'), 'utf8');
  for (const a of ['shopee_get_discount_list', 'shopee_get_discount', 'shopee_flash_sale_list', 'shopee_flash_sale_items', 'shopee_get_voucher_list']) assert.ok(mcp.includes(`'${a}'`), a);
});
