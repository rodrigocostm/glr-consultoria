const { test } = require('node:test');
const assert = require('node:assert/strict');
const L = require('../js/promocoes-ml-lote');

const pd = { type: 'PRICE_DISCOUNT', status: 'candidate', min_discounted_price: 50, max_discounted_price: 95 };
const natal = { type: 'DEAL', id: 'P-NATAL', name: 'Natal', status: 'candidate', finish_date: '2026-12-24T00:00:00-03:00' };
const doze = { type: 'DEAL', id: 'P-1212', name: '12.12', status: 'candidate', finish_date: '2026-12-13T00:00:00-03:00' };
const raio = { type: 'LIGHTNING', id: 'LGH', status: 'candidate' };
const op = (promo, preco, margem) => ({ promo, preco, margem, bate: margem != null && margem >= 15 - 0.01 });

test('alvos: escolhida primeiro, campanhas pelo nome e data, relâmpago fora', () => {
  const a = L.alvos([{ promos: [pd, natal, doze, raio] }, { promos: [pd, natal] }]);
  assert.equal(a[0].chave, 'escolhida');
  assert.deepEqual(a.slice(1).map(x => x.chave), ['P-NATAL', 'PRICE_DISCOUNT', 'P-1212']);
  assert.match(a.find(x => x.chave === 'P-NATAL').rot, /Natal \(até 24\/12\)/);
  assert.equal(a.find(x => x.chave === 'PRICE_DISCOUNT').pct, true);
  assert.ok(!a.some(x => x.chave === 'LGH'));
});

test('opcaoDoAlvo: a que bate com menor preço; sem nenhuma, a de maior margem', () => {
  const it = { opcoes: [op(natal, 90, 16), op(natal, 85, 15.5), op(pd, 80, 10)] };
  assert.equal(L.opcaoDoAlvo(it, 'P-NATAL').preco, 85);
  assert.equal(L.opcaoDoAlvo(it, 'PRICE_DISCOUNT').preco, 80);
  assert.equal(L.opcaoDoAlvo(it, 'P-1212'), null);
  assert.equal(L.opcaoDoAlvo(it, 'escolhida', 2).preco, 80);
});

test('precoComDesconto: arredonda e respeita a faixa do ML', () => {
  assert.deepEqual(L.precoComDesconto(100, 10, { min: 50, max: 95 }), { preco: 90 });
  assert.match(L.precoComDesconto(100, 3, { min: 50, max: 95 }).erro, /aceita de R\$ 50,00 a R\$ 95,00/);
  assert.ok(L.precoComDesconto(100, 0).erro);
});

test('conferencia: só vai quem bate a margem; cada um que fica de fora tem motivo', () => {
  const its = [
    { id: 'A', titulo: 'a', promos: [natal], opcoes: [op(natal, 90, 20)] },
    { id: 'B', titulo: 'b', promos: [natal], opcoes: [op(natal, 90, 9)] },
    { id: 'C', titulo: 'c', promos: [natal], opcoes: [op(natal, 90, null)] },
    { id: 'D', titulo: 'd', promos: [{ ...natal, status: 'started', price: 88 }], opcoes: [] },
    { id: 'E', titulo: 'e', promos: [pd], opcoes: [op(pd, 80, 30)] },
    { id: 'F', titulo: 'f', promos: [natal], opcoes: [op(natal, 90, 30)], ativa: { promo: pd, preco: 80 } },
    { id: 'G', titulo: 'g', promos: [], opcoes: [], erroPromo: 'x' },
  ];
  const { vai, fora } = L.conferencia(its, 'P-NATAL', it => L.opcaoDoAlvo(it, 'P-NATAL'), 15);
  assert.deepEqual(vai.map(v => v.it.id), ['A']);
  const motivo = Object.fromEntries(fora.map(f => [f.it.id, f.tipo]));
  assert.deepEqual(motivo, { B: 'margem', C: 'custo', D: 'vigor', E: 'indisponivel', F: 'vigor', G: 'erro' });
  assert.match(fora.find(f => f.it.id === 'B').txt, /9,0%.*15,0%/);
  assert.equal(L.resumoFora(fora)[0].tipo, 'vigor');
});

test('conferencia na escolhida: relâmpago fica de fora', () => {
  const it = { id: 'R', titulo: 'r', promos: [raio], opcoes: [op(raio, 50, 40)] };
  const { vai, fora } = L.conferencia([it], 'escolhida', x => L.opcaoDoAlvo(x, 'escolhida', 0), 15);
  assert.equal(vai.length, 0); assert.equal(fora[0].tipo, 'relampago');
});

test('rodar: um por vez, com pausa, separa aplicado, aviso e falha', async () => {
  const pausas = [], ordem = [];
  const lista = ['a', 'b', 'c'].map(id => ({ it: { id } }));
  const r = await L.rodar(lista, async ({ it }) => { ordem.push(it.id); return it.id === 'b' ? { ok: false, txt: 'recusado' } : it.id === 'c' ? { ok: true, aviso: true, txt: 'ainda não aparece' } : { ok: true, txt: 'ok' }; }, { dormir: async ms => pausas.push(ms), pausaMs: 1200 });
  assert.deepEqual(ordem, ['a', 'b', 'c']);
  assert.deepEqual(pausas, [1200, 1200]);
  assert.deepEqual([r.aplicados.length, r.avisos.length, r.falhas.length], [1, 1, 1]);
  assert.equal(r.falhas[0].txt, 'recusado');
  assert.equal(r.parouPor, null);
});

test('rodar: para sozinho depois de 5 falhas seguidas e no botão Parar', async () => {
  const lista = Array.from({ length: 9 }, (_, i) => ({ it: { id: String(i) } }));
  const r = await L.rodar(lista, async () => { throw new Error('429 too many requests'); }, { dormir: async () => {} });
  assert.equal(r.falhas.length, 5); assert.equal(r.pendentes.length, 4); assert.equal(r.parouPor, 'falhas');
  let n = 0;
  const r2 = await L.rodar(lista, async () => { n++; return { ok: true }; }, { dormir: async () => {}, parar: () => n >= 2 });
  assert.equal(r2.aplicados.length, 2); assert.equal(r2.pendentes.length, 7); assert.equal(r2.parouPor, 'voce');
});
