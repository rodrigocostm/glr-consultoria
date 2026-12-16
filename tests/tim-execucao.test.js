'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const tim = require('../api/_tim-execucao');
require('../api/_prazo-despacho')._esperas([0, 1, 1, 1]);

const carteira = [{ id: '11', nome: 'Zion', lojas: [{ marketplace: 'shopee', conta_id: '1784778033', nome: 'Zion Shopee' }, { marketplace: 'ml', conta_id: '3295870160', nome: 'Zion ML' }] },
  { id: '12', nome: 'Outro', lojas: [{ marketplace: 'ml', conta_id: '999', nome: 'Outro ML' }] }];

function banco(sinais = {}) {
  const linhas = new Map();
  return {
    linhas,
    sbSelect: async (tabela, qs) => {
      if (/recurso=eq\.sinais/.test(qs)) return [{ cursor: { itens: sinais } }];
      const k = decodeURIComponent(qs.match(/conta_id=eq\.([^&]+)/)[1]);
      return linhas.has(k) ? [{ cursor: linhas.get(k) }] : [];
    },
    sbUpsert: async (tabela, rows) => { for (const r of rows) linhas.set(r.conta_id, JSON.parse(JSON.stringify(r.cursor))); },
    sbPatch: async (tabela, qs, body) => {
      const k = decodeURIComponent(qs.match(/conta_id=eq\.([^&]+)/)[1]);
      if (linhas.get(k)?.status !== 'pendente') return [];
      linhas.set(k, body.cursor); return [body.cursor];
    },
  };
}
const itemML = { id: 'MLB1234567890', seller_id: 3295870160, price: 100, status: 'active', available_quantity: 5, title: 'Mesa' };

test('ML: prepara desconto próprio sem chamar escrita e executa só no confirmar', async () => {
  const chamadas = [];
  let promos = [];
  const t = async (a, q) => {
    chamadas.push(a);
    if (a === 'get_item') return { data: itemML };
    if (a === 'ml_item_promotions') return { data: promos };
    if (a === 'ml_add_promotion_items') { promos = [{ type: 'PRICE_DISCOUNT', status: 'started', price: q.deal_price }]; return { results: [{ id: 'MLB1234567890' }] }; }
    throw new Error('inesperado ' + a);
  };
  const db = banco({ MLB1234567890: { p: 100, c: 50, m: 30 } });
  const S = { carteira, foco: carteira[0], tiops: t, uid: 'u1', usuario: 'a@glr', ...db };
  const r = await tim.EXEC.preparar_promocao(S, { conta_id: '3295870160', item_id: 'MLB1234567890', promotion_type: 'PRICE_DISCOUNT', desconto_pct: 10 });
  assert.equal(r.ok, true);
  assert.ok(!chamadas.includes('ml_add_promotion_items'));
  assert.equal(S.execucoes.length, 1);
  const id = S.execucoes[0].id;
  assert.match(S.execucoes[0].linhas.join(' '), /R\$ 100,00 → R\$ 90,00/);
  const reg = [];
  const out = await tim.executar({ t, ...db, registrar: async x => reg.push(tim.logDe(x)) }, 'u1', id);
  assert.equal(out.ok, true, out.texto);
  assert.equal(reg.length, 1);
  assert.equal(reg[0].resultado, 'executado');
  // segundo clique não executa de novo
  const de_novo = await tim.executar({ t, ...db }, 'u1', id);
  assert.equal(de_novo.status, 409);
  assert.equal(chamadas.filter(a => a === 'ml_add_promotion_items').length, 1);
});

test('bloqueia desconto que derruba a margem abaixo do piso', async () => {
  const t = async a => a === 'get_item' ? { data: itemML } : { data: [] };
  const db = banco({ MLB1234567890: { p: 100, c: 70, m: 12 } });
  const S = { carteira, foco: carteira[0], tiops: t, uid: 'u1', ...db };
  await assert.rejects(tim.EXEC.preparar_promocao(S, { conta_id: '3295870160', item_id: 'MLB1234567890', desconto_pct: 10 }), /piso de 8%/);
});

test('recusa loja de outro cliente e execução de outra pessoa', async () => {
  const db = banco();
  const S = { carteira, foco: carteira[0], tiops: async () => ({}), uid: 'u1', ...db };
  await assert.rejects(tim.EXEC.preparar_promocao(S, { conta_id: '999', item_id: 'MLB1234567890', desconto_pct: 5 }), /não é do cliente/);
  const t = async a => a === 'get_item' ? { data: itemML } : { data: [] };
  const S2 = { carteira, foco: carteira[0], tiops: t, uid: 'u1', ...db };
  await tim.EXEC.preparar_promocao(S2, { conta_id: '3295870160', item_id: 'MLB1234567890', desconto_pct: 5 });
  const out = await tim.executar({ t, ...db }, 'u2', S2.execucoes[0].id);
  assert.equal(out.status, 404);
});

test('margemApos: lucro cai pelo que o preço caiu', () => {
  assert.equal(tim.margemApos({ preco: 100, custo: 50, margem: 30 }, 100, 90), 22.2);
  assert.equal(tim.margemApos({ preco: 100, custo: 0, margem: 30 }, 100, 90), null);
});

test('Shopee: prepara inclusão em desconto existente com todas as variações', async () => {
  const fim = Math.floor(Date.now() / 1000) + 86400;
  const t = async (a) => {
    if (a === 'shopee_get_items_batch') return { data: { response: { item_list: [{ item_id: 555, item_status: 'NORMAL', has_model: true, item_name: 'Cadeira' }] } } };
    if (a === 'shopee_get_models') return { data: { response: { model: [{ model_id: 1, model_name: 'Preta', price_info: [{ original_price: 200, current_price: 200 }] }, { model_id: 2, model_name: 'Branca', price_info: [{ original_price: 220, current_price: 220 }] }] } } };
    if (a === 'shopee_get_discount_list') return { data: { response: { discount_list: [{ discount_id: 77, discount_name: 'Dezembro', start_time: fim - 2 * 86400, end_time: fim }] } } };
    throw new Error(a);
  };
  const db = banco();
  const S = { carteira, foco: carteira[0], tiops: t, uid: 'u1', ...db };
  const r = await tim.EXEC.preparar_promocao(S, { conta_id: '1784778033', item_id: '555', desconto_pct: 10, discount_id: '77' });
  assert.equal(r.ok, true);
  const salvo = [...db.linhas.values()][0];
  assert.equal(salvo.tipo, 'shopee_desconto_existente');
  assert.deepEqual(salvo.exec.modelos.map(m => m.preco_centavos), [18000, 19800]);
  assert.equal(salvo.exec.discount_id, 77);
});

test('Shopee: prepara prazo de 9 dias (pré-venda) e só grava no confirmar, relendo o anúncio', async () => {
  const chamadas = [];
  let pre = { is_pre_order: false, days_to_ship: 2 };
  const t = async (a, q) => {
    chamadas.push(a);
    assert.equal(q.marketplace, undefined, 'Shopee vai pelas ações próprias, não pelo raw (que cai no ML)');
    if (a === 'shopee_get_items_batch') { assert.equal(q.shopId, '1784778033'); return { data: { response: { item_list: [{ item_id: 58224537615, item_name: 'Armário Multiuso', item_status: 'NORMAL', pre_order: pre }] } } }; }
    if (a === 'shopee_update_item') { assert.deepEqual({ item_id: q.item_id, pre_order: q.pre_order }, { item_id: 58224537615, pre_order: { is_pre_order: true, days_to_ship: 9 } }); pre = q.pre_order; return { data: { response: {} } }; }
    throw new Error('inesperado ' + a);
  };
  const db = banco();
  const S = { carteira, foco: null, tiops: t, uid: 'u1', usuario: 'a@glr', ...db };
  const r = await tim.EXEC.preparar_prazo(S, { conta_id: '1784778033', item_id: '58224537615', dias: 9 });
  assert.equal(r.ok, true);
  assert.ok(!chamadas.includes('shopee_update_item'), 'preparar não pode gravar');
  assert.match(S.execucoes[0].linhas.join(' '), /sem prazo → 9 dias/);
  const ex = await tim.executar({ t, ...db }, 'u1', S.execucoes[0].id);
  assert.equal(ex.ok, true, ex.texto);
  assert.match(ex.texto, /9 dias gravado e conferido/);
  assert.equal(tim.logDe(ex.plano).dados.dias, 9);
  const de2 = await tim.executar({ t, ...db }, 'u1', S.execucoes[0].id);
  assert.equal(de2.status, 409);
});

test('prazo: recusa fora da faixa, anúncio no Full e loja de outro cliente', async () => {
  const t = async (a, q) => ({ data: { id: 'MLB1234567890', title: 'Mesa', seller_id: 3295870160, shipping: { logistic_type: 'fulfillment' }, sale_terms: [] } });
  const S = { carteira, foco: carteira[0], tiops: t, uid: 'u1', usuario: 'a@glr', ...banco() };
  await assert.rejects(tim.EXEC.preparar_prazo(S, { conta_id: '1784778033', item_id: '123456', dias: 31 }), /1 a 30 dias/);
  await assert.rejects(tim.EXEC.preparar_prazo(S, { conta_id: '3295870160', item_id: 'MLB1234567890', dias: 10 }), /Full/);
  await assert.rejects(tim.EXEC.preparar_prazo(S, { conta_id: '999', item_id: 'MLB1234567890', dias: 10 }), /não é do cliente/);
});

const pausaInput = { conta_id: '1784778033', item_id: '58206296481' };
function pausaFixture({ desfecho, status = 'NORMAL', vinculo = true, shopId } = {}) {
  const db = banco(), chamadas = [], log = [];
  let atual = status;
  const t = async (a, q) => {
    chamadas.push(a);
    assert.equal(q.shopId, pausaInput.conta_id);
    if (a === 'shopee_get_items_batch') {
      assert.deepEqual(q.item_id_list, [58206296481]);
      return { data: { response: { item_list: [{ item_id: 58206296481, item_name: 'Puff de teste', item_status: atual, shop_id: shopId }] } } };
    }
    assert.equal(a, 'shopee_unlist_item');
    assert.deepEqual(q.params, { item_list: [{ item_id: 58206296481, unlist: true }] });
    if (desfecho === 'rejeitado') return { data: { response: { failure_list: [{ item_id: 58206296481, fail_message: 'promoção ativa' }] } } };
    if (desfecho === 'timeout') throw new Error('timeout');
    if (desfecho !== 'pendente') atual = 'UNLIST';
    return { data: { response: { success_list: [{ item_id: 58206296481 }] } } };
  };
  const S = { ...db, carteira, foco: carteira[0], tiops: t, uid: 'u1', usuario: 'a@glr' };
  const deps = { ...db, t, esperasPausa: [0, 0], validarLojaPausa: async (cli, conta) => vinculo && cli === '11' && conta === pausaInput.conta_id, registrar: async x => log.push(tim.logDe(x)) };
  return { S, deps, chamadas, log, mudaEstado: st => { atual = st; } };
}

test('pausa Shopee: cartão com loja e item; grava só depois de confirmar e relê', async () => {
  const { S, deps, chamadas, log } = pausaFixture();
  await tim.EXEC.preparar_pausa_anuncio(S, pausaInput);
  assert.deepEqual(chamadas, ['shopee_get_items_batch']);
  const { id, tipo, linhas } = S.execucoes[0];
  assert.equal(tipo, 'shopee_pausa_anuncio');
  assert.match(linhas.join(' '), /Zion Shopee.*58206296481/);
  assert.equal((await tim.executar(deps, 'outro', id)).status, 404);
  const r = await tim.executar(deps, 'u1', id);
  assert.equal(r.ok, true);
  assert.match(r.texto, /pausado.*Conferi na Shopee/);
  assert.equal(log[0].resultado, 'executado');
  assert.deepEqual(chamadas, ['shopee_get_items_batch', 'shopee_get_items_batch', 'shopee_unlist_item', 'shopee_get_items_batch']);
  assert.equal((await tim.executar(deps, 'u1', id)).status, 409);
  assert.equal(chamadas.filter(x => x === 'shopee_unlist_item').length, 1);
});

test('pausa Shopee: recusa loja fora do escopo, loja de origem divergente e vínculo removido', async () => {
  const { S, deps, chamadas } = pausaFixture({ vinculo: false });
  await assert.rejects(tim.EXEC.preparar_pausa_anuncio(S, { ...pausaInput, conta_id: '999' }), /Confirme o cliente e a loja/);
  await assert.rejects(tim.EXEC.preparar_pausa_anuncio(S, { ...pausaInput, item_id: '9999999999999999' }), /inválido/);
  const externa = pausaFixture({ shopId: '999' });
  await assert.rejects(tim.EXEC.preparar_pausa_anuncio(externa.S, pausaInput), /nesta loja/);
  await tim.EXEC.preparar_pausa_anuncio(S, pausaInput);
  const r = await tim.executar(deps, 'u1', S.execucoes[0].id);
  assert.equal(r.ok, false);
  assert.match(r.texto, /não está mais vinculada/);
  assert.deepEqual(chamadas, ['shopee_get_items_batch']);
});

test('pausa Shopee: se já pausou externamente, não grava e não conta como execução', async () => {
  const { S, deps, chamadas, log, mudaEstado } = pausaFixture();
  await tim.EXEC.preparar_pausa_anuncio(S, pausaInput);
  mudaEstado('UNLIST');
  const r = await tim.executar(deps, 'u1', S.execucoes[0].id);
  assert.equal(r.plano.status, 'ja_pausada');
  assert.equal(chamadas.includes('shopee_unlist_item'), false);
  assert.notEqual(log[0].resultado, 'executado');
});

test('pausa Shopee: não anuncia sucesso só porque o pedido foi aceito, falhou ou não respondeu', async t => {
  for (const desfecho of ['pendente', 'timeout', 'rejeitado']) await t.test(desfecho, async () => {
    const { S, deps, chamadas, log } = pausaFixture({ desfecho });
    await tim.EXEC.preparar_pausa_anuncio(S, pausaInput);
    const r = await tim.executar(deps, 'u1', S.execucoes[0].id);
    assert.equal(r.ok, false);
    assert.equal(r.plano.status, desfecho === 'rejeitado' ? 'falhou' : 'nao_confirmada');
    if (desfecho === 'rejeitado') assert.match(r.texto, /promoção ativa/);
    assert.equal(chamadas.filter(x => x === 'shopee_unlist_item').length, 1);
    assert.equal(log[0].resultado, 'so_alerta');
  });
});

test('pausa Shopee: cancelar impede execução do cartão', async () => {
  const { S, deps, chamadas } = pausaFixture();
  await tim.EXEC.preparar_pausa_anuncio(S, pausaInput);
  const { id } = S.execucoes[0];
  assert.equal((await tim.cancelar(deps, 'u1', id)).ok, true);
  assert.equal((await tim.executar(deps, 'u1', id)).status, 409);
  assert.deepEqual(chamadas, ['shopee_get_items_batch']);
});
