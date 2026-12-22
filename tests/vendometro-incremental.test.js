// Vendômetro, Dashboard e letreiro: o dia é lido uma vez e depois só o que a sincronização gravou de novo.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const source = fs.readFileSync('js/pages-vendometro.js', 'utf8');
function setup(base) {
  const consultas = [];
  class DiaFixo extends Date { constructor(...a) { super(...(a.length ? a : [INI + 12 * 36e5])); } static now() { return INI + 12 * 36e5; } }
  const ctx = { Date: DiaFixo, console, Map, Set, localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, Router: { register() {} },
    _sb: { from() { const f = [], usados = []; const q = {
      select() { return q; }, order() { return q; },
      gte(k, v) { usados.push(k); f.push(r => r[k] >= v); return q; }, lt(k, v) { usados.push(k); f.push(r => r[k] < v); return q; },
      range(a, b) { consultas.push(usados.slice()); return Promise.resolve({ data: base.filter(r => f.every(fn => fn(r))).slice(a, b + 1) }); } }; return q; } } };
  ctx.window = ctx; vm.createContext(ctx); vm.runInContext(source, ctx);
  return { V: ctx.GLRVendometro, consultas };
}
const INI = Date.parse('2026-12-14T00:00:00-03:00');
const ped = (id, sinc, extra = {}) => ({ marketplace: 'ml', conta_id: 'A', pedido_id: id, criado_em: '2026-12-14T10:00:00Z', situacao: 'valido', status_original: 'paid', valor_bruto: 100, sincronizado_em: sinc, ...extra });
test('primeira leitura traz o dia todo; a seguinte pede só o que mudou e junta sem repetir', async () => {
  const base = [ped('1', '2026-12-14T10:00:00Z'), ped('2', '2026-12-14T10:05:00Z')];
  const { V, consultas } = setup(base);
  const a = await V.diaIncremental(INI);
  assert.equal(a.length, 2);
  assert.ok(!consultas[0].includes('sincronizado_em'));
  base[0] = ped('1', '2026-12-14T10:20:00Z', { situacao: 'cancelado', status_original: 'cancelled' });
  base.push(ped('3', '2026-12-14T10:20:00Z'));
  const b = await V.diaIncremental(INI);
  assert.ok(consultas.at(-1).includes('sincronizado_em'));
  assert.equal(b.length, 3);
  assert.equal(b.find(p => p.pedido_id === '1').situacao, 'cancelado');
});
test('leituras ao mesmo tempo usam uma consulta só', async () => {
  const { V, consultas } = setup([ped('1', '2026-12-14T10:00:00Z')]);
  await Promise.all([V.diaIncremental(INI), V.diaIncremental(INI)]);
  assert.equal(consultas.length, 1);
});
