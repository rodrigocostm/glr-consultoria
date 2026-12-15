// Custo único (dez/2026): o custo do portal e o da equipe são o mesmo. O portal grava também
// a chave simples ("id"/"id#var") que todas as telas leem, e o portal mostra a chave simples
// quando ela existe; quem salvou por último vale nos dois lados.
const { test } = require('node:test'); const assert = require('node:assert/strict');
const fs = require('node:fs'); const vm = require('node:vm');
const arquivo = p => fs.readFileSync(p, 'utf8');
const { chaveSimplesLivre } = require('../api/_custos-cliente');

function salvarComStub(catBase, histBase = {}) {
  const db = [];
  const api = arquivo('api/mcp.js').split('async function salvarCustoPortal(')[1].split('\n}')[0];
  const real = require('../api/_custos-cliente');
  const salvar = vm.runInNewContext('(async function(' + api + '\n})', {
    tiops: async (_k, acao, p) => acao === 'get_items' ? { data: [{ id: 'MLB123', seller_id: p.meliUserId, variations: [{ id: 55 }] }] } : {},
    require: m => m.includes('custo-historico') ? require('../js/custo-historico.js') : {
      chaveSimplesLivre: real.chaveSimplesLivre,
      lerColecao: async () => ({}),
      fundirCatalogo: async (ch, chave, ajustar) => db.push([chave || 'catalogo', [...ch, ...(ajustar ? ajustar(chave ? histBase : catBase) : [])].map(x => Array.from(x))]),
      fundirColecao: async (cli, ch, col) => db.push([cli + ':' + (col || 'custo_catalogo'), ch.map(x => Array.from(x))]),
    },
    Set, Map, Date, encodeURIComponent, Number, Math, Array, Object, String,
  });
  return { salvar, db };
}

test('custo salvo no portal grava a chave do portal e a chave simples, com o mesmo valor', async () => {
  const { salvar, db } = salvarComStub({ MLB123: 90 });
  await salvar('k', { meliUserId: '101', itens: [{ id: 'MLB123', valor: 120 }, { id: 'MLB123', variacaoId: '55', valor: 130 }] }, 'A', new Set(['101']));
  const [cat, col] = db;
  assert.deepEqual(cat, ['catalogo', [['pv:A:ml:101:MLB123', 120], ['pv:A:ml:101:MLB123#55', 130], ['MLB123', 120], ['MLB123#55', 130]]]);
  assert.deepEqual(Array.from(col[1], ([k]) => k).sort(), ['MLB123', 'MLB123#55', 'pv:A:ml:101:MLB123', 'pv:A:ml:101:MLB123#55']);
});

test('custo datado no portal entra no histórico da chave simples', async () => {
  const { salvar, db } = salvarComStub({}, {});
  await salvar('k', { meliUserId: '101', aPartirDe: '2026-12-01', itens: [{ id: 'MLB123', valor: 140 }] }, 'A', new Set(['101']));
  const hist = db.find(([c]) => c === 'glr_vendas_custo_historico')[1];
  assert.deepEqual(hist.map(([k]) => k), ['pv:A:ml:101:MLB123', 'MLB123']);
  assert.deepEqual(hist[1][1].at(-1), ['2026-12-01', 140]);
});

test('nome da Magalu de outro cliente não vira chave simples (não mexe no custo de outro cliente)', () => {
  const base = { ['pv:B:magalu:X.1:' + encodeURIComponent('Mesa Ana')]: 50 };
  assert.equal(chaveSimplesLivre(base, 'A', 'magalu', 'Mesa Ana'), false);
  assert.equal(chaveSimplesLivre(base, 'A', 'magalu', 'Mesa Bia#SKU1'), true);
  assert.equal(chaveSimplesLivre(base, 'B', 'magalu', 'Mesa Ana'), true);
  assert.equal(chaveSimplesLivre(base, 'A', 'shopee', '123'), true);
});

test('portal mostra a chave simples quando existe; a do portal só preenche o que falta', async () => {
  const js = arquivo('js/pages-portal.js').split('async function _portalSincronizarCustos()')[1].split('\nfunction _portalCustos')[0];
  const escritos = {};
  const win = { _portalConfig: { clienteId: 'A', contaIds: ['1'] } };
  const atualizar = vm.runInNewContext('(async function()' + js.trim() + ')', {
    window: win, MarketplaceAPI: { call: async () => ({}) }, console,
    _sb: { from: () => ({ select: () => ({ eq: async () => ({ data: [{ colecao: 'custo_catalogo', dados: { 'pv:A:ml:1:MLB1': 90, MLB1: 120, 'pv:A:ml:1:MLB2': 40 } }] }) }) }) },
    localStorage: { setItem: (k, v) => { escritos[k] = JSON.parse(v); } },
  });
  await atualizar();
  assert.deepEqual(escritos.glr_vendas_custo_catalogo, { 'pv:A:ml:1:MLB1': 120, MLB1: 120, 'pv:A:ml:1:MLB2': 40, MLB2: 40 });
});

test('tela Produtos da equipe mostra o custo do catálogo e lê a chave simples antes da do portal', () => {
  const js = arquivo('js/pages-produtos.js');
  assert.match(js, /custoDoAnuncio = a => \{ for \(const k of \[\.\.\.chavesCatalogo\(a\),custoChave\(a\)\]\)/);
  const fn = js.split('function custoUnicoDoCatalogo(p, cat, cats) {')[1].split('\n  }\n')[0];
  const f = vm.runInNewContext('(function(p,cat,cats){' + fn + '\n})', { num: v => parseFloat(v) || 0, custoTotal: p => (parseFloat(p.custo) || 0) + (parseFloat(p.custoExtra) || 0), Math, Object, Set });
  const p = { custo: 90, custoExtra: 0, anuncios: [{ id: 'A1' }, { id: 'A2' }], custosVariacao: { 'A1#7': 80 } };
  const out = f(p, { A1: 164, A2: 164, 'A1#7': 85 }, [164, 164]);
  assert.equal(out.custo, 164); assert.equal(out.custosVariacao['A1#7'], 85); assert.equal(p.custo, 90);
  assert.equal(f(p, { A1: 164, A2: 100 }, [164, 100]).custo, 90); // anúncios discordam: mantém e avisa
});

test('rotina que monta a coleção do cliente leva também as chaves de variação', () => {
  const sql = arquivo('supabase-custo-unico.sql');
  assert.match(sql, /split_part\(e\.key, '#', 1\) in \(/);
});
