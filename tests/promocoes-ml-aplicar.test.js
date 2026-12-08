const { test } = require('node:test');
const assert = require('node:assert/strict');
const ML = require('../js/promocoes-ml-aplicar');

const agora = new Date('2026-12-08T20:30:00Z'); // 17:30 em Brasília
const semEspera = { esperas: [1, 1, 1, 1], dormir: async () => {} };

test('desconto próprio: preço e datas de Brasília, 13 dias, sem promotion_id', () => {
  const p = ML.parametros({ type: 'PRICE_DISCOUNT' }, 'MLB7813580182', 626.96, '3481398214', agora);
  assert.deepEqual(p, { meliUserId: '3481398214', promotion_type: 'PRICE_DISCOUNT', items: ['MLB7813580182'], deal_price: 626.96,
    start_date: '2026-12-08T17:35:00', finish_date: '2026-12-21T17:35:00' });
});

test('cupom do vendedor entra só com promotion_id, sem preço no item', () => {
  const p = ML.parametros({ type: 'SELLER_COUPON_CAMPAIGN', id: 'C-MLB6482935', price: 0 }, 'MLB7296018398', 69.92, '3481398214', agora);
  assert.deepEqual(p, { meliUserId: '3481398214', promotion_type: 'SELLER_COUPON_CAMPAIGN', promotion_id: 'C-MLB6482935', items: [{ id: 'MLB7296018398' }] });
});

test('campanhas com candidatura e de preço livre mantêm o formato de antes', () => {
  assert.deepEqual(ML.parametros({ type: 'SMART', id: 'P-1', ref_id: 'CANDIDATE-X' }, 'MLB1', 10, '9', agora).items, [{ id: 'MLB1', offer_id: 'CANDIDATE-X' }]);
  assert.deepEqual(ML.parametros({ type: 'SELLER_CAMPAIGN', id: 'P-2' }, 'MLB1', 10, '9', agora).items, [{ id: 'MLB1', deal_price: 10 }]);
});

test('desconto que demora a aparecer no ML é achado nas releituras (caso do Buffet)', async () => {
  const leituras = [
    [{ type: 'SMART', status: 'candidate', price: 576.66 }],
    [{ type: 'SMART', status: 'candidate', price: 576.66 }, { type: 'PRICE_DISCOUNT', status: 'started', price: 626.96 }],
  ];
  let n = 0;
  const r = await ML.conferir(async () => leituras[Math.min(n++, 1)], { type: 'PRICE_DISCOUNT' }, semEspera.esperas, semEspera.dormir);
  assert.equal(n, 2);
  assert.equal(r.entrou.price, 626.96);
});

test('cupom aparece com preço 0 e conta como aplicado; candidato não conta', async () => {
  const cupom = { type: 'SELLER_COUPON_CAMPAIGN', id: 'C-MLB6482935' };
  assert.equal(ML.entrou([{ type: 'SELLER_COUPON_CAMPAIGN', id: 'C-MLB6482935', status: 'candidate', price: 0 }], cupom), null);
  assert.ok(ML.entrou([{ type: 'SELLER_COUPON_CAMPAIGN', id: 'C-MLB6482935', status: 'started', price: 0 }], cupom));
  assert.equal(ML.entrou([{ type: 'SELLER_COUPON_CAMPAIGN', id: 'C-OUTRO', status: 'started', price: 0 }], cupom), null);
});

test('se nunca aparecer, devolve a última leitura e nenhum achado; erro de leitura não derruba', async () => {
  let n = 0;
  const r = await ML.conferir(async () => { n++; if (n === 2) throw new Error('rede'); return [{ type: 'PRICE_DISCOUNT', status: 'candidate', price: 0 }]; },
    { type: 'PRICE_DISCOUNT' }, semEspera.esperas, semEspera.dormir);
  assert.equal(n, 4);
  assert.equal(r.entrou, null);
  assert.equal(r.promos.length, 1);
});

test('erro do ML com o desconto já no anúncio vira aplicado (caso do Wok)', async () => {
  const lidas = [[], [{ type: 'PRICE_DISCOUNT', status: 'started', price: 156.46 }]];
  let n = 0;
  const call = async (acao) => {
    if (acao === 'ml_item_promotions') return { items: lidas[Math.min(n++, 1)] };
    throw new Error('{"message":"Offer not found for item","error":"bad_request","cause":[]}');
  };
  const p = ML.parametros({ type: 'PRICE_DISCOUNT' }, 'MLB7189839694', 156.46, '3481398214', agora);
  const res = await ML.aplicarConferindo(call, p, { type: 'PRICE_DISCOUNT' }, { esperas: [1], dormir: async () => {} });
  assert.equal(res.conferido.price, 156.46);
});

test('erro do ML sem o desconto no anúncio continua erro, com a mensagem do ML', async () => {
  const call = async (acao) => {
    if (acao === 'ml_item_promotions') return { items: [{ type: 'PRICE_DISCOUNT', status: 'candidate', price: 0 }] };
    return { results: [{ error: 'price not allowed' }] };
  };
  const p = ML.parametros({ type: 'PRICE_DISCOUNT' }, 'MLB1', 10, '9', agora);
  await assert.rejects(ML.aplicarConferindo(call, p, { type: 'PRICE_DISCOUNT' }, { esperas: [1, 1], dormir: async () => {} }), /price not allowed/);
});

test('desconto antigo igual ao de antes não conta como aplicado agora', () => {
  const velho = [{ type: 'PRICE_DISCOUNT', status: 'started', price: 62.22 }];
  assert.equal(ML.entrou(velho, { type: 'PRICE_DISCOUNT' }, velho), null);
  assert.ok(ML.entrou([{ type: 'PRICE_DISCOUNT', status: 'started', price: 59.9 }], { type: 'PRICE_DISCOUNT' }, velho));
});

const relampago = { id: 'P-MLB18055120', type: 'SMART_LIGHTNING', ref_id: 'CANDIDATE-MLB7672928000-78030829967', price: 151.47,
  flex_min_price: 36, flex_max_price: 162.45, stock: { min: 5, max: 87 } };

test('relâmpago co-participado leva estoque, preço e candidatura (caso da Bancada Barbearia)', () => {
  const p = ML.parametros(relampago, 'MLB7672928000', 156.06, '802228249', agora, { estoque: 78 });
  assert.deepEqual(p, { meliUserId: '802228249', promotion_type: 'SMART_LIGHTNING', promotion_id: 'P-MLB18055120',
    items: [{ id: 'MLB7672928000', deal_price: 156.06, stock: 78, offer_id: 'CANDIDATE-MLB7672928000-78030829967' }] });
});

test('estoque do relâmpago: limita ao máximo da oferta e recusa abaixo do mínimo', () => {
  assert.equal(ML.estoqueRelampago(relampago, 120), 87);
  assert.equal(ML.estoqueRelampago(relampago, 3), null);
  assert.throws(() => ML.parametros(relampago, 'MLB1', 100, '9', agora, { estoque: 3 }), /abaixo do mínimo de 5/);
});

test('faixa de preço do relâmpago vem do flex; desconto próprio segue min/max', () => {
  assert.deepEqual(ML.faixa({ type: 'SMART_LIGHTNING', price: 271, flex_min_price: 242.46, flex_max_price: 271 }, 300), { min: 242.46, max: 271 });
  assert.deepEqual(ML.faixa({ type: 'PRICE_DISCOUNT', min_discounted_price: 65.34, max_discounted_price: 171 }, 180), { min: 65.34, max: 171 });
  assert.deepEqual(ML.faixa({ type: 'DEAL' }, 180), { min: 0, max: 180 });
});

test('erro de credibilidade vira explicação com o preço que o ML propõe para o relâmpago', () => {
  const lgh = { id: 'LGH-MLB1000', type: 'LIGHTNING', price: 144.68, suggested_discounted_price: 169.15, stock: { min: 5, max: 96 } };
  const erro = '{"message":"Errors: ERROR_CREDIBILITY_DISCOUNTED_PRICE - The discounted price is not credible.","error":"bad_request","status":400}';
  const t = ML.explicarErro(erro, lgh, 169.15);
  assert.match(t, /não aceitou R\$ 169,15 como desconto crível/);
  assert.match(t, /o ML propõe R\$ 144,68/);
  assert.match(ML.explicarErro(erro, { type: 'PRICE_DISCOUNT' }, 50), /Tente um preço mais baixo/);
  assert.equal(ML.explicarErro('outro erro', lgh, 169.15), 'outro erro');
});

test('relâmpago não oferece preço acima do que o ML propõe (caso do Rack Cantinho do Café)', () => {
  const lgh = { type: 'LIGHTNING', price: 144.68, min_discounted_price: 39.8, max_discounted_price: 179.1, suggested_discounted_price: 169.15 };
  assert.deepEqual(ML.faixa(lgh, 199), { min: 39.8, max: 144.68 });
  const smart = { type: 'SMART_LIGHTNING', price: 151.47, flex_min_price: 36, flex_max_price: 162.45 };
  assert.deepEqual(ML.faixa(smart, 180), { min: 36, max: 151.47 });
  // desconto próprio não muda
  assert.deepEqual(ML.faixa({ type: 'PRICE_DISCOUNT', price: 0, min_discounted_price: 58.86, max_discounted_price: 189.05 }, 199), { min: 58.86, max: 189.05 });
});
