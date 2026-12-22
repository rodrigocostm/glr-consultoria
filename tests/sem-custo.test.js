const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('../api/_sem-custo');
const agora = Date.parse('2026-12-22T12:00:00Z');
const donos = new Map([['shopee:10', { id: 1, nome: 'Loja A' }], ['ml:20', { id: 2, nome: 'Loja B' }]]);
const ped = (mkt, conta, itens, min = 30) => ({ marketplace: mkt, conta_id: conta, situacao: 'valido', criado_em: new Date(agora - min * 60000).toISOString(), itens });
const item = (item_id, nome, x = {}) => ({ item_id, nome, qtd: 1, preco: 50, ...x });

test('produto que vende sem custo entra uma vez e gera um aviso por cliente', () => {
  const ctx = { catalogo: { 'Com custo': 10 } };
  const r = S.apurar({ anterior: null, pedidos: [ped('shopee', '10', [item('1', 'Mesa'), item('2', 'Com custo')]), ped('shopee', '10', [item('1', 'Mesa', { qtd: 2 })]), ped('ml', '20', [item('MLB3', 'Rack')])], ctx, donos, agora });
  assert.deepEqual(Object.values(r.itens).map(x => [x.nome, x.un]), [['Mesa', 3], ['Rack', 1]]);
  const ev = S.montarEventos(r.itens, r.novos, donos, agora);
  assert.equal(ev.length, 2); assert.deepEqual(ev[0].contas, ['10']); assert.match(ev[0].titulo, /Loja A/);
});

test('segunda passada não avisa de novo nem conta o mesmo pedido duas vezes; custo lançado tira da lista', () => {
  const p = [ped('shopee', '10', [item('1', 'Mesa')])];
  const a = S.apurar({ anterior: null, pedidos: p, ctx: { catalogo: { x: 1 } }, donos, agora });
  const b = S.apurar({ anterior: { itens: a.itens, ate: agora }, pedidos: p, ctx: { catalogo: { x: 1 } }, donos, agora: agora + 3600e3 });
  assert.equal(b.novos.length, 0); assert.equal(Object.values(b.itens)[0].un, 1);
  const c = S.apurar({ anterior: { itens: b.itens, ate: agora }, pedidos: p, ctx: { catalogo: { 'pv:1:shopee:10:1': 22 } }, donos, agora });
  assert.equal(Object.keys(c.itens).length, 0); assert.equal(c.resolvidos, 1);
});

test('loja sem cliente ativo fica fora', () => {
  assert.equal(S.apurar({ anterior: null, pedidos: [ped('shopee', '99', [item('1', 'Mesa')])], ctx: { catalogo: {} }, donos, agora }).novos.length, 0);
});

test('sem ler o cadastro de custos a rodada falha em vez de acusar todo mundo', async () => {
  await assert.rejects(S.rodada({ sbSelect: async () => [], lerStorage: async () => undefined, sbUpsert: async () => {} }), /cadastro de custos/);
});

test('aviso de custo só chega ao portal dono da loja', () => {
  const { autorizado, preferencias } = require('../api/_push-audience');
  const ev = { chave: 'semcusto:1:1', categoria: 'custos', contas: ['10'] };
  assert.ok(autorizado({ tipo: 'portal', contas: ['10'] }, preferencias({}, 'portal'), ev));
  assert.ok(!autorizado({ tipo: 'portal', contas: ['20'] }, preferencias({}, 'portal'), ev));
});
