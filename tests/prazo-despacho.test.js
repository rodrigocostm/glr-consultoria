const { test } = require('node:test');
const assert = require('node:assert/strict');
require('../js/pages-prazo-despacho.js');
const { planejar, guardarAnteriores } = globalThis.GLRPrazo;
const mod = require('../api/_prazo-despacho');
mod._esperas([0, 1, 1, 1]); // sem esperar segundos nos testes

const itens = [
  { id: 'A', titulo: 'a', prazo: null },
  { id: 'B', titulo: 'b', prazo: 3 },
  { id: 'C', titulo: 'c', prazo: 10 },
  { id: 'F', titulo: 'full', prazo: null, full: true },
];

test('pôr prazo pula o Full e o que já está no prazo', () => {
  assert.deepEqual(planejar(itens, 'por', 10).map(x => [x.id, x.de, x.dias]), [['A', null, 10], ['B', 3, 10]]);
});
test('tirar prazo só mexe em quem tem prazo', () => {
  assert.deepEqual(planejar(itens, 'tirar').map(x => x.id), ['B', 'C']);
});
test('voltar usa o prazo guardado e ignora anúncio sem registro', () => {
  const g = { A: null, B: 3 };
  const agora = [{ id: 'A', prazo: 10 }, { id: 'B', prazo: 10 }, { id: 'Z', prazo: 10 }];
  assert.deepEqual(planejar(agora, 'voltar', null, g).map(x => [x.id, x.dias]), [['A', null], ['B', 3]]);
  assert.deepEqual(planejar(agora, 'voltar', null, null), []);
});
test('guardar não troca o prazo original na segunda aplicação', () => {
  const g1 = guardarAnteriores({}, planejar(itens, 'por', 10));
  assert.deepEqual(g1, { A: null, B: 3 });
  const depois = [{ id: 'A', prazo: 10 }, { id: 'B', prazo: 10 }];
  const g2 = guardarAnteriores(g1, planejar(depois, 'por', 15));
  assert.deepEqual(g2, { A: null, B: 3 });
});
test('leitura do prazo no ML e na Shopee', () => {
  assert.equal(mod.prazoML({ sale_terms: [{ id: 'WARRANTY_TIME', value_name: '3 meses' }, { id: 'MANUFACTURING_TIME', value_name: '15 dias' }] }), 15);
  assert.equal(mod.prazoML({ sale_terms: [] }), null);
  assert.equal(mod.prazoShopee({ pre_order: { is_pre_order: false, days_to_ship: 2 } }), null);
  assert.equal(mod.prazoShopee({ pre_order: { is_pre_order: true, days_to_ship: 7 } }), 7);
});
test('limites de dias', () => {
  assert.throws(() => mod.validarDias('ml', 46));
  assert.throws(() => mod.validarDias('shopee', 0));
  assert.equal(mod.validarDias('ml', null), null);
});
test('aplicar no ML mantém os outros termos e confere depois', async () => {
  const chamadas = [];
  let prazo = null;
  const t = async (a, q) => {
    chamadas.push([a, q]);
    if (a === 'raw_read') return { id: 'MLB1234567', sale_terms: [{ id: 'WARRANTY_TYPE', value_id: '2230279', value_name: 'Garantia de fábrica' }, ...(prazo ? [{ id: 'MANUFACTURING_TIME', value_name: `${prazo} dias` }] : [])], shipping: { logistic_type: 'xd_drop_off' } };
    if (a === 'raw_write') { prazo = 8; return { id: 'MLB1234567' }; }
  };
  const r = await mod.aplicar(t, { mkt: 'ml', conta: '123', itens: [{ id: 'MLB1234567', dias: 8 }] });
  assert.deepEqual(r.resultados, [{ id: 'MLB1234567', ok: true, prazo: 8 }]);
  const corpo = chamadas.find(c => c[0] === 'raw_write')[1].body;
  assert.deepEqual(corpo.sale_terms, [{ id: 'WARRANTY_TYPE', value_id: '2230279' }, { id: 'MANUFACTURING_TIME', value_name: '8 dias' }]);
});
test('aplicar diz erro quando o canal não mostra o prazo novo', async () => {
  const t = async (a) => a === 'shopee_get_items_batch' ? { response: { item_list: [{ item_id: 123456, pre_order: { is_pre_order: false, days_to_ship: 2 } }] } } : { response: {} };
  const r = await mod.aplicar(t, { mkt: 'shopee', conta: '999', itens: [{ id: '123456', dias: 7 }] });
  assert.match(r.resultados[0].erro, /não mostrou o prazo novo/);
});

test('Shopee: espera o prazo aparecer na releitura antes de dar erro', async () => {
  mod._esperas([0, 1, 1, 1]);
  let leituras = 0, gravado = false;
  const t = async (a, q) => {
    if (a === 'shopee_update_item') { gravado = true; return { response: {} }; }
    if (a === 'shopee_get_items_batch') { if (gravado) leituras++; return { response: { item_list: [{ item_id: 123456, pre_order: gravado && leituras >= 3 ? { is_pre_order: true, days_to_ship: 9 } : { is_pre_order: false, days_to_ship: 2 } }] } }; }
    throw new Error('inesperado ' + a);
  };
  const r = await mod.aplicar(t, { mkt: 'shopee', conta: '999', itens: [{ id: '123456', dias: 9 }] });
  assert.deepEqual(r.resultados[0], { id: '123456', ok: true, prazo: 9 });
  assert.equal(leituras, 3);

});

test('Shopee: recusa prazo fora da faixa da categoria sem gravar', async () => {
  let gravou = false; const pedidos = [];
  const t = async (a, q) => {
    if (a === 'shopee_get_items_batch') return { response: { item_list: [{ item_id: 123456, category_id: 101173, pre_order: { is_pre_order: false, days_to_ship: 2 } }] } };
    if (a === 'shopee_get_item_limit') { pedidos.push(q.category_id); return { response: { dts_limit: { days_to_ship_limit: { min_limit: 3, max_limit: 15 }, non_pre_order_days_to_ship: 2, support_pre_order: true } } }; }
    if (a === 'shopee_update_item') { gravou = true; return { response: {} }; }
    throw new Error('inesperado ' + a);
  };
  const r = await mod.aplicar(t, { mkt: 'shopee', conta: '999', itens: [{ id: '123456', dias: 20 }] });
  assert.match(r.resultados[0].erro, /de 3 a 15 dias/);
  assert.equal(gravou, false);
  assert.deepEqual(pedidos, [101173]);
});
test('faixa da categoria: dentro passa, categoria sem pré-venda bloqueia', () => {
  assert.equal(mod.foraDaFaixa({ aceita: true, min: 3, max: 15 }, 9), null);
  assert.match(mod.foraDaFaixa({ aceita: true, min: 3, max: 15 }, 2), /3 a 15/);
  assert.match(mod.foraDaFaixa({ aceita: false }, 9), /não aceita/);
  assert.equal(mod.foraDaFaixa(null, 9), null);
});

test('restauração no ML: não sobrescreve mudança posterior e confirma original sem gravar', async () => {
  let dias = 7, writes = 0;
  const t = async (a) => {
    if (a === 'raw_write') { writes++; throw Error('não deveria gravar'); }
    return { id: 'MLB1234567', status: 'active', seller_id: 123, sale_terms: [{ id: 'MANUFACTURING_TIME', value_name: dias + ' dias' }] };
  };
  const p = { mkt: 'ml', conta: '123', itens: [{ id: 'MLB1234567', dias: 3, esperado: 10 }] };
  assert.match((await mod.aplicar(t, p)).resultados[0].erro, /prazo mudou/);
  dias = 3;
  assert.deepEqual((await mod.aplicar(t, p)).resultados, [{ id: 'MLB1234567', ok: true, ja: true, prazo: 3 }]);
  assert.equal(writes, 0);
});

test('restauração na Shopee: não grava se saiu da lista ativa antes da confirmação', async () => {
  const chamadas = [];
  const t = async a => {
    chamadas.push(a);
    if (a === 'shopee_get_items_batch') return { response: { item_list: [{ item_id: 123456, item_status: 'UNLIST', pre_order: { is_pre_order: true, days_to_ship: 10 } }] } };
    throw Error(a);
  };
  const r = await mod.aplicar(t, { mkt: 'shopee', conta: '999', itens: [{ id: '123456', dias: 3, esperado: 10 }] });
  assert.match(r.resultados[0].erro, /prazo original continua guardado/);
  assert.deepEqual(chamadas, ['shopee_get_items_batch']);
});

test('retirar prazo no ML: resposta de leitura sem anúncio não prova que voltou para sem prazo', async () => {
  let escrito = false;
  const t = async a => {
    if (a === 'raw_write') { escrito = true; return {}; }
    if (escrito) return {};
    return { id: 'MLB1234567', status: 'active', sale_terms: [{ id: 'MANUFACTURING_TIME', value_name: '10 dias' }] };
  };
  const r = await mod.aplicar(t, { mkt: 'ml', conta: '123', itens: [{ id: 'MLB1234567', dias: null, esperado: 10 }] });
  assert.equal(escrito, true);
  assert.match(r.resultados[0].erro, /não confirmou o prazo/);
});
