'use strict';
// Gravação linha a linha (Bloco 5): o navegador manda só o que mudou e o banco aplica com a linha travada
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const fonte = fs.readFileSync(require.resolve('../js/supabase-init.js'), 'utf8');
const sql = fs.readFileSync(require.resolve('../supabase-base-relacional.sql'), 'utf8');
const plano = x => JSON.parse(JSON.stringify(x));

function carregar(rpc = async () => ({ data: [] })) {
  const local = {};
  const c = { window: {}, console: { warn() {} }, _sb: { rpc }, _guardarLocal: (k, v) => { local[k] = v; }, _tentarGravar: async (k, fn) => { const r = await fn(); if (r?.error) throw r.error; }, local };
  vm.runInNewContext(fonte.slice(fonte.indexOf('const CHAVES_POR_ITEM'), fonte.indexOf("try { localStorage.removeItem('glr_mc_apikey')")) + ';Object.assign(globalThis,{_mudancasLista,_mudancasMapa,_salvarMesclando,_salvarMapaMesclando,_filaSync,_baseSync,CHAVES_POR_ITEM,CHAVES_POR_CHAVE,CHAVES_POR_SUBCHAVE})', c);
  return c;
}

test('lista: manda só o editado, o novo e o apagado nesta aba', () => {
  const { _mudancasLista } = carregar();
  const antes = [{ id: 1, t: 'a' }, { id: 2, t: 'b' }, { id: 3, t: 'c' }];
  const r = plano(_mudancasLista([{ id: 1, t: 'a' }, { id: 2, t: 'B' }, { id: 4, t: 'd' }], antes, [...antes, { id: 9, t: 'do colega' }]));
  assert.deepEqual(r.mudancas, [{ id: '2', dados: { id: 2, t: 'B' } }, { id: '4', dados: { id: 4, t: 'd' } }]);
  assert.deepEqual(r.remover, ['3']); // o 9, que esta aba nem conhecia, não é apagado
});

test('lista: aba atrasada não ressuscita o que outro apagou, e sem cópia anterior só acrescenta', () => {
  const { _mudancasLista } = carregar();
  const base = [{ id: 1 }, { id: 2 }];
  assert.deepEqual(plano(_mudancasLista([{ id: 1 }, { id: 2 }], [{ id: 1 }], base).mudancas), [{ id: '2', dados: { id: 2 }, existente: true }]);
  const semCopia = plano(_mudancasLista([{ id: 1, velho: true }, { id: 5 }], null, base));
  assert.deepEqual(semCopia, { mudancas: [{ id: '5', dados: { id: 5 }, novo: true }], remover: [], soltos: [] });
});

test('mapa: metas por mês vão cliente a cliente, com zero e apagado preservados', () => {
  const { _mudancasMapa } = carregar();
  const antes = { '2026-12': { 1: 10, 2: 20, 3: 30 } };
  const r = plano(_mudancasMapa({ '2026-12': { 1: 10, 2: 0 }, '2027-01': { 1: 5 } }, antes, antes, true));
  assert.deepEqual(r.mudancas, [{ id: '2026-12', sub: '2', dados: 0 }, { id: '2026-12', sub: '3', tirar: true }, { id: '2027-01', sub: '1', dados: 5 }]);
  assert.deepEqual(plano(_mudancasMapa({ a: 1, b: 3 }, { a: 1, b: 2, c: 4 }, { a: 1, b: 2, c: 4, d: 5 })), { mudancas: [{ id: 'b', dados: 3 }], remover: ['c'], soltos: [] });
});

test('grava pela função do banco e a tela fica com o que o banco devolveu', async () => {
  const pedidos = [];
  const c = carregar(async (nome, p) => { pedidos.push([nome, plano(p)]); return { data: [{ id: 1, t: 'x' }, { id: 7, t: 'do colega' }] }; });
  c._baseSync.glr_tarefas = [{ id: 1, t: 'a' }];
  await c._salvarMesclando('glr_tarefas', [{ id: 1, t: 'x' }], [{ id: 1, t: 'a' }]);
  assert.deepEqual(pedidos, [['glr_gravar_linhas', { p_chave: 'glr_tarefas', p_mudancas: [{ id: '1', dados: { id: 1, t: 'x' } }], p_remover: [], p_soltos: [] }]]);
  assert.equal(JSON.parse(c.local.glr_tarefas).length, 2);
});

test('toda coleção gravada por linha no navegador é aceita pela função do banco', () => {
  const c = carregar();
  for (const k of [...c.CHAVES_POR_ITEM.filter(x => x !== 'glr_acoes'), ...c.CHAVES_POR_CHAVE]) assert.ok(sql.slice(sql.indexOf('function public.glr_gravar_linhas')).includes(`'${k}'`), k);
  for (const k of c.CHAVES_POR_SUBCHAVE) assert.ok(c.CHAVES_POR_CHAVE.includes(k), k);
});

test('banco: só acrescenta, trava a linha, respeita o acesso e o portal não lê as tabelas', () => {
  assert.doesNotMatch(sql, /drop |truncate|alter table (?!public\.glr_(rel_|linha_hist))/i);
  assert.match(sql, /where chave = p_chave for update/);
  assert.match(sql, /function public\.glr_gravar_linhas[\s\S]*?security invoker/);
  for (const t of ['clientes', 'tarefas', 'acoes', 'custos']) {
    assert.match(sql, new RegExp(`alter table public\\.glr_rel_${t} enable row level security`));
    assert.match(sql, new RegExp(`on public\\.glr_rel_${t} for select to authenticated using \\(\\(select public\\.glr_eh_equipe\\(\\)\\)\\)`));
  }
});

test('servidor: tarefas automáticas acrescentam sem regravar a lista', () => {
  const s = fs.readFileSync(require.resolve('../api/_tarefas-auto.js'), 'utf8');
  assert.match(s, /gravarLinhas\('glr_tarefas'/);
  assert.doesNotMatch(s, /sbUpsert/);
});
