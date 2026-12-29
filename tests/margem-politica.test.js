'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const MP = require('../api/_margem-politica');
const PR = require('../api/_promocoes');
const tim = require('../api/_tim-execucao');
const R = require('../api/_executor-rodada');

test('piso: margem mínima das regras; Zion mantém o piso do piloto; sem regra = null', () => {
  assert.equal(MP.pisoDaPolitica('shopee', '254140367', '68', '3.00'), 3);
  assert.equal(MP.pisoDaPolitica('shopee', '1784778033', '11', 3), 8);
  assert.equal(MP.pisoDaPolitica('shopee', '1', '12', 10), 10);
  assert.equal(MP.pisoDaPolitica('shopee', '1', '12', null), null);
  assert.equal(MP.pisoDaPolitica('shopee', '1', '12', ''), null);
});

test('pisos por loja: só lojas de clientes com regras ativas', async () => {
  const h = {
    sbSelect: async () => [{ cliente_id: '68', margem_minima_pct: '3.00' }],
    lerStorage: async k => ({ glr_clientes: [{ id: 68, nome: 'Encanto' }, { id: 70, nome: 'Outro' }],
      glr_mc_vinculos: { 68: [{ marketplace: 'shopee', param_to_use: { shopId: '254140367' } }], 70: [{ marketplace: 'shopee', param_to_use: { shopId: '5' } }] },
      glr_contas_inativas: {} })[k],
  };
  const m = await MP.pisosPorLoja(h, 1);
  assert.equal(m.get('shopee:254140367'), 3);
  assert.equal(m.has('shopee:5'), false);
});

test('promoções: a margem mínima das regras substitui o piso de 5%', async () => {
  const sinais = { aliquota: 0, margem_minima: 5, itens: {} };
  const mcpCall = async () => ({ response: { item_list: [] } });
  assert.equal((await PR.calcularPromocoes({ mcpCall, prazo: Date.now() + 5000 }, 'shopee', '254140367', sinais)).margem_minima, 5);
  assert.equal((await PR.calcularPromocoes({ mcpCall, prazo: Date.now() + 5000 }, 'shopee', '254140367', sinais, { margemMin: 3 })).margem_minima, 3);
});

test('Tim: piso da loja vem das regras do cliente', async () => {
  const carteira = [{ id: '68', nome: 'Encanto 3D', lojas: [{ marketplace: 'ml', conta_id: '777', nome: 'Encanto ML' }] }];
  const item = { id: 'MLB1234567890', seller_id: 777, price: 100, status: 'active', available_quantity: 5, title: 'Mesa' };
  const linhas = new Map();
  const S = { carteira, foco: carteira[0], uid: 'u1', tiops: async a => a === 'get_item' ? { data: item } : { data: [] },
    sbSelect: async (tabela, qs) => tabela === 'glr_cliente_politica' ? [{ margem_minima_pct: '3.00' }] : /recurso=eq\.sinais/.test(qs) ? [{ cursor: { itens: { MLB1234567890: { p: 100, c: 70, m: 12 } } } }] : [],
    sbUpsert: async (t, rows) => { for (const r of rows) linhas.set(r.conta_id, r.cursor); } };
  const lido = await tim.EXEC.promocoes_disponiveis(S, { conta_id: '777', item_id: 'MLB1234567890' });
  assert.equal(lido.piso_margem_pct, 3);
  // 10% de desconto deixa ~2,2%: abaixo de 3%
  await assert.rejects(tim.EXEC.preparar_promocao(S, { conta_id: '777', item_id: 'MLB1234567890', desconto_pct: 10 }), /piso de 3%/);
  // 8% deixa ~4,3%: passa no piso de 3% (com 8% fixo seria barrado)
  const ok = await tim.EXEC.preparar_promocao(S, { conta_id: '777', item_id: 'MLB1234567890', desconto_pct: 8 });
  assert.ok(ok);
});

test('Rodar agora: refaz a lista de promoções com custo ao vivo e a margem das regras', async () => {
  const gravados = [];
  const agora = Date.now();
  const sinais = { em: agora, aliquota: 0, margem_minima: 5, itens: { 9: { n: 'Item', p: 100, rz: 0.8, d: 90, e: 30, vd: 0.3, fr: 'produto', taxaRef: { n: 3, estimada: false, partes: {} }, c: null, m: null } } };
  const estado = new Map([['shopee:254140367:sinais', { ultimo_sucesso: new Date(agora).toISOString(), cursor: sinais }]]);
  const h = {
    agora: () => agora,
    sbSelect: async (t, qs) => t === 'glr_storage' ? [{ chave: 'glr_vendas_custo_catalogo', dados: { 9: 60 } }] : [],
    sbUpsert: async (t, rows) => { gravados.push(...rows); },
    t: async () => ({ response: { item_list: [{ item_id: 9, item_status: 'NORMAL', has_model: false, price_info: [{ current_price: 100, original_price: 100 }] }] } }),
  };
  const c = { h, cli: { id: '68' }, p: { margem_minima_pct: '3.00' }, contas: [{ mkt: 'shopee', id: '254140367' }], estado, agora, avisos: {}, acabou: () => false, prazoMs: () => Infinity };
  await R.refazerPromocoes(c);
  assert.equal(gravados.length, 1);
  assert.equal(gravados[0].recurso, 'promocoes');
  const cur = gravados[0].cursor;
  assert.equal(cur.margem_minima, 3);
  assert.equal(cur.itens['9'].melhor.tipo, 'SHOPEE_DISCOUNT');
  assert.equal(c.estado.get('shopee:254140367:sinais').cursor.itens['9'].c, 60);
  assert.equal(c.estado.get('shopee:254140367:promocoes').cursor, cur);
});
