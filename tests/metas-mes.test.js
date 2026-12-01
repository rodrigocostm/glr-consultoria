'use strict';
// Meta por mês (Gestores): glr_metas_mes + herança da meta vigente (glr_metas)
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');

function carregar(inicial = {}) {
  const store = { ...inicial };
  const localStorage = { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } };
  const ctx = { localStorage, GLR: {} };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(require.resolve('../js/metas-mes.js'), 'utf8'), ctx);
  return { M: ctx.GLR.metasMes, store, ler: k => JSON.parse(store[k] || 'null') };
}

test('mês sem meta própria herda a vigente a partir de nov/2026; antes fica sem meta', () => {
  const { M } = carregar({ glr_metas: JSON.stringify({ 7: 100000 }) });
  assert.equal(M.doMes('2026-11', 7), 100000);
  assert.equal(M.doMes('2026-12', 7), 100000);
  assert.equal(M.doMes('2026-10', 7), null);
  assert.equal(M.doMes('2026-11', 8), null);
});

test('lançar a meta de dezembro não muda a de novembro', () => {
  const { M, ler } = carregar({ glr_metas: JSON.stringify({ 7: 100000 }) });
  M.salvar('2026-12', 7, 150000, new Date(2026, 11, 1));
  assert.equal(M.doMes('2026-12', 7), 150000);
  assert.equal(M.doMes('2026-11', 7), 100000);
  assert.equal(ler('glr_metas')[7], 150000); // vira a vigente das outras telas
});

test('meta de mês passado não mexe na vigente', () => {
  const { M, ler } = carregar({ glr_metas: JSON.stringify({ 7: 100000 }) });
  M.salvar('2026-11', 7, 90000, new Date(2026, 11, 1));
  assert.equal(M.doMes('2026-11', 7), 90000);
  assert.equal(ler('glr_metas')[7], 100000);
  assert.equal(M.doMes('2026-12', 7), 100000);
});

test('apagar a meta do mês não volta a herdar a vigente', () => {
  const { M } = carregar({ glr_metas: JSON.stringify({ 7: 100000 }) });
  M.salvar('2026-11', 7, 0, new Date(2026, 11, 1));
  assert.equal(M.doMes('2026-11', 7), null);
});

test('congelar (outras telas mudando a vigente) guarda o valor antigo nos meses passados', () => {
  const { M, store } = carregar({ glr_metas: JSON.stringify({ 7: 100000 }) });
  M.congelar(7, '2027-01');
  store.glr_metas = JSON.stringify({ 7: 200000 });
  assert.equal(M.doMes('2026-11', 7), 100000);
  assert.equal(M.doMes('2026-12', 7), 100000);
  assert.equal(M.doMes('2027-01', 7), 200000);
});

test('Gestores lê e grava a meta pelo mês escolhido; meta-mes é sincronizada', () => {
  const g = fs.readFileSync(require.resolve('../js/pages-gestores.js'), 'utf8');
  assert.match(g, /GLR\.metasMes\.doMes\(mesSel, c\.id\)/);
  assert.match(g, /GLR\.metasMes\.salvar\(mesSel, clienteId, v, hoje\)/);
  assert.match(g, /id="gest-mes"/);
  assert.doesNotMatch(g, /localStorage\.setItem\('glr_metas'/);
  assert.match(fs.readFileSync(require.resolve('../js/supabase-init.js'), 'utf8'), /'glr_metas_mes'/);
  const idx = fs.readFileSync(require.resolve('../index.html'), 'utf8');
  assert.ok(idx.indexOf('js/metas-mes.js') > idx.indexOf('js/data.js') && idx.indexOf('js/metas-mes.js') < idx.indexOf('js/pages-gestores.js'));
});
