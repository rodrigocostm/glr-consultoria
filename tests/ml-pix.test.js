// Desconto no Pix do ML (BANK): adesão com os percentuais do candidato (11/12/2026, Mais Casa)
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { aderir } = require('../api/_ml-pix');
const ML = require('../js/promocoes-ml-aplicar');

const cand = { id: 'P-MLB18373094', type: 'BANK', ref_id: 'CANDIDATE-MLB3964850841-78022450456', sub_type: 'COFINANCED', status: 'candidate', meli_percentage: 1.4, seller_percentage: 12.6, original_price: 439.99 };
const deal = { id: 'P-MLB18377236', type: 'DEAL', status: 'candidate', min_discounted_price: 88, max_discounted_price: 417.99 };

function fake(itens, resposta = {}) {
  const chamadas = [];
  const t = async (a, q) => { chamadas.push([a, q]); return a === 'raw_read' ? { items: itens } : resposta; };
  return { t, chamadas };
}

test('manda ao ML os percentuais do candidato lido no servidor, não os do navegador', async () => {
  const { t, chamadas } = fake([cand, deal]);
  const r = await aderir(t, { meliUserId: '1310113316', item_id: 'MLB3964850841', promotion_id: 'P-MLB18373094', meli_percentage: 0, seller_percentage: 0 });
  assert.equal(chamadas.length, 2);
  assert.deepEqual(chamadas[0], ['raw_read', { method: 'GET', path: '/seller-promotions/items/MLB3964850841?app_version=v2', meliUserId: '1310113316' }]);
  assert.deepEqual(chamadas[1], ['raw_write', { method: 'POST', path: '/seller-promotions/items/MLB3964850841?app_version=v2', meliUserId: '1310113316',
    body: { promotion_id: 'P-MLB18373094', promotion_type: 'BANK', meli_percentage: 1.4, seller_percentage: 12.6, offer_id: 'CANDIDATE-MLB3964850841-78022450456' } }]);
  assert.deepEqual(r.results[0].aplicado, { meli_percentage: 1.4, seller_percentage: 12.6 });
});

test('sem candidato não escreve nada; já na campanha não manda de novo', async () => {
  const a = fake([deal]);
  await assert.rejects(aderir(a.t, { meliUserId: '1', item_id: 'MLB3964850841', promotion_id: 'P-MLB18373094' }), /não está mais como candidato/);
  assert.equal(a.chamadas.filter(c => c[0] === 'raw_write').length, 0);
  const b = fake([{ ...cand, status: 'started' }]);
  const r = await aderir(b.t, { meliUserId: '1', item_id: 'MLB3964850841', promotion_id: 'P-MLB18373094' });
  assert.equal(r.results[0].ja_estava, true);
  assert.equal(b.chamadas.filter(c => c[0] === 'raw_write').length, 0);
});

test('recusa do ML volta como erro do item; entrada inválida nem consulta', async () => {
  const { t } = fake([cand], { data: { status: 400, error: 'bad_request', message: 'Errors: algo' } });
  const r = await aderir(t, { meliUserId: '1', item_id: 'MLB3964850841', promotion_id: 'P-MLB18373094' });
  assert.match(r.results[0].error, /Errors: algo/);
  const c = fake([cand]);
  await assert.rejects(aderir(c.t, { meliUserId: '1', item_id: '../users/me', promotion_id: 'P-MLB18373094' }), /Informe/);
  assert.equal(c.chamadas.length, 0);
});

test('tela: Pix vai pela ação do servidor, só com anúncio e campanha, e confere pela campanha', () => {
  assert.equal(ML.acao(cand), 'glr_ml_aderir_pix');
  assert.equal(ML.acao(deal), 'ml_add_promotion_items');
  assert.deepEqual(ML.parametros(cand, 'MLB3964850841', 378.39, '1310113316'), { meliUserId: '1310113316', item_id: 'MLB3964850841', promotion_id: 'P-MLB18373094' });
  assert.ok(ML.entrou([{ ...cand, status: 'started' }], cand, [cand]));
  assert.equal(ML.entrou([cand], cand, []), null);
  assert.deepEqual(ML.pctPix(cand), { meli: 1.4, vendedor: 12.6 });
});
