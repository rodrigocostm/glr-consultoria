const { test } = require('node:test');
const assert = require('node:assert/strict');
const PR = require('../api/_promocoes');
const A = require('../api/_executor-agentes');

// Rack da MR Móveis em 30/12: R$ 239,80, custo R$ 105, repasse 64,5%, imposto 4%, estoque parado
const sinais = { aliquota: 4, margem_minima: 3, itens: { MLB1: { n: 'Rack Suspenso Nara', p: 239.8, c: 105, rz: 0.645, m: 16.7, d: 2910, e: 97, vd: 0.03, u30: 1 } } };
const promos = [{ type: 'PRICE_DISCOUNT', status: 'candidate', original_price: 239.8, min_discounted_price: 100, max_discounted_price: 227.81 }];
const ctx = { mcpCall: async () => ({ data: { items: promos } }), apiKey: null, prazo: Date.now() + 10000 };

test('sem teto, estoque parado vai ao desconto mais fundo (como hoje)', async () => {
  const cur = await PR.calcularPromocoes(ctx, 'ml', '1', sinais, { margemMin: 3 });
  assert.ok(cur.itens.MLB1.melhor.desconto > 15, String(cur.itens.MLB1.melhor.desconto));
  assert.equal(cur.folga_ads, 3);
});

test('com teto de 15%, a promoção fica no teto em vez de sumir, e o executor a propõe', async () => {
  const cur = await PR.calcularPromocoes(ctx, 'ml', '1', sinais, { margemMin: 3, descontoMax: 15 });
  const op = cur.itens.MLB1.melhor;
  assert.equal(op.desconto, 15);
  assert.ok(op.m >= 6, `margem ${op.m}`);
  const acoes = A.promocao({ mkt: 'ml', conta: '1', dia: '2026-12-31', itens: sinais.itens, promos: cur.itens, p: { margem_minima_pct: 3, desconto_max_pct: 15 } });
  assert.equal(acoes.length, 1);
  assert.equal(acoes[0].depois.desconto, 15);
});

test('ADS real de 15% bloqueia a promoção que daria prejuízo depois do ADS', async () => {
  const cur = await PR.calcularPromocoes(ctx, 'ml', '1', sinais, { margemMin: 3, descontoMax: 15, folgaAds: 15 });
  assert.equal(cur.itens.MLB1?.melhor ?? null, null);
  assert.equal(cur.folga_ads, 15);
});

test('ADS baixo volta à reserva mínima de 3 pontos; o teto da reserva é 40', () => {
  assert.equal(PR.folgaDe({ folga_ads: 1.2 }), 3);
  assert.equal(PR.folgaDe({ folga_ads: 90 }), 40);
  assert.equal(PR.folgaDe({}), 3);
});

test('o menor desconto que o ML aceita acima do teto: fica de fora', async () => {
  const c2 = { ...ctx, mcpCall: async () => ({ data: { items: [{ ...promos[0], max_discounted_price: 190 }] } }) };
  const cur = await PR.calcularPromocoes(c2, 'ml', '1', sinais, { margemMin: 3, descontoMax: 15 });
  assert.equal(cur.itens.MLB1?.melhor ?? null, null);
});

test('TACOS da loja: gasto de 30 dias sobre a venda válida, em páginas', async () => {
  const chamadas = [];
  const ler = async (t, q) => { chamadas.push(t); if (t === 'glr_ads_diario') return [{ gasto: '30' }, { gasto: '20' }];
    return /offset=0/.test(q) ? Array.from({ length: 1000 }, () => ({ valor_bruto: '0.2' })) : [{ valor_bruto: '300' }]; };
  assert.equal(await PR.tacosDaLoja(ler, 'ml', '1', Date.parse('2026-12-31T03:00:00Z')), 10);
  assert.deepEqual(chamadas, ['glr_ads_diario', 'glr_pedidos', 'glr_pedidos']);
  assert.equal(await PR.tacosDaLoja(async t => t === 'glr_ads_diario' ? [] : [], 'ml', '1'), null);
  assert.equal(await PR.tacosDaLoja(async t => t === 'glr_ads_diario' ? [{ gasto: 5 }] : [], 'ml', '1'), 40);
});

test('com margem ideal, a promoção para na ideal + ADS e não desfaz a subida do agente de preço', async () => {
  // MR em 01/01: TACOS 11,3%, mínima 3%, ideal 7%. Pela mínima, o Rack desce a 14,3%; pela ideal, precisa de 18,3%.
  const pelaMinima = await PR.calcularPromocoes(ctx, 'ml', '1', sinais, { margemMin: 3, descontoMax: 15, folgaAds: 11.3 });
  assert.ok(pelaMinima.itens.MLB1.melhor.m >= 14.25 && pelaMinima.itens.MLB1.melhor.m < 16.7);
  const pelaIdeal = await PR.calcularPromocoes(ctx, 'ml', '1', sinais, { margemMin: 3, descontoMax: 15, folgaAds: 11.3, margemIdeal: 7 });
  assert.equal(pelaIdeal.itens.MLB1?.melhor ?? null, null);
  assert.equal(PR.baseDe({ margem_alvo: 2 }, 3), 3); // ideal nunca fica abaixo da mínima
  assert.equal(PR.baseDe({}, 3), 3);
});
