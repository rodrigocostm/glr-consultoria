const { test } = require('node:test');
const assert = require('node:assert/strict');
const mod = require('../api/_preco-lote');

test('novo preço: percentual e final ,90', () => {
  assert.equal(mod.novoPreco(100, 6), 106);
  assert.equal(mod.novoPreco(199.9, -5), 189.91);
  assert.equal(mod.novoPreco(100, 6, true), 105.9);
  assert.equal(mod.novoPreco(105.3 / 1.06, 6, true), 104.9);
});
test('ML sem variação usa o preço sem promoção e confere', async () => {
  let preco = 100; const ch = [];
  const t = async (a, q) => { ch.push([a, q]); if (a === 'raw_read') return { price: 90, original_price: preco }; if (a === 'update_item') { preco = q.price; return {}; } };
  const r = await mod.aplicar(t, { mkt: 'ml', conta: '1', pct: 6, itens: ['MLB1234567'] });
  assert.deepEqual(r.resultados[0], { id: 'MLB1234567', ok: true, de: 100, para: 106 });
  assert.equal(ch.find(c => c[0] === 'update_item')[1].price, 106);
});
test('ML com variação usa ml_update_variations_price', async () => {
  let preco = 50;
  const t = async (a, q) => { if (a === 'raw_read') return { price: preco, variations: [{ id: 1 }] }; if (a === 'ml_update_variations_price') { preco = q.price; return {}; } throw Error('não devia chamar ' + a); };
  const r = await mod.aplicar(t, { mkt: 'ml', conta: '1', pct: 10, itens: ['MLB1234567'] });
  assert.equal(r.resultados[0].ok, true);
  assert.equal(preco, 55);
});
test('Shopee com variação reajusta cada modelo', async () => {
  let lista;
  const t = async (a, q) => {
    if (a === 'shopee_get_items_batch') return { response: { item_list: [{ has_model: true }] } };
    if (a === 'shopee_get_models') return { response: { model: [{ model_id: 1, price_info: [{ original_price: 100 }] }, { model_id: 2, price_info: [{ original_price: 200 }] }] } };
    if (a === 'shopee_update_price') { lista = q.price_list; return { response: { failure_list: [] } }; }
  };
  const r = await mod.aplicar(t, { mkt: 'shopee', conta: '9', pct: 5, itens: ['123456'] });
  assert.equal(r.resultados[0].ok, true);
  assert.deepEqual(lista, [{ model_id: 1, original_price: 105 }, { model_id: 2, original_price: 210 }]);
});
test('recusa percentual fora da faixa', async () => {
  await assert.rejects(mod.aplicar(async () => ({}), { mkt: 'ml', conta: '1', pct: 0, itens: ['MLB1234567'] }));
  await assert.rejects(mod.aplicar(async () => ({}), { mkt: 'ml', conta: '1', pct: 150, itens: ['MLB1234567'] }));
});

test('preço do agente fica dentro do limite no centavo',()=>{
  const {precoNoLimite}=require('../api/_preco-lote');
  assert.equal(precoNoLimite(54.66,3),56.29);
  assert.equal(precoNoLimite(264.77,3),272.71);
  assert.equal(precoNoLimite(100,-3),97);
  assert.equal(precoNoLimite(54.66,-3),53.03);
});
