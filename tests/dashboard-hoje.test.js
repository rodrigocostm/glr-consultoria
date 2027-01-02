// Faturamento de hoje no Dashboard = mesma conta do Vendômetro (GLRVendometro.hoje):
// só pedidos válidos das contas vinculadas, do cliente em foco ou da carteira toda.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');

function montar(pedidos) {
  const store = new Map([['glr_mc_vinculos', JSON.stringify({
    1: [{ marketplace: 'shopee', external_id: 'S1', param_to_use: { shopId: 'S1' } }],
    2: [{ marketplace: 'ml', external_id: 'M2', param_to_use: { meliUserId: 'M2' } }],
  })]]);
  const consultas = [];
  const q = () => {
    const f = {};
    const o = {
      select() { return o; }, order() { return o; },
      gte(_, v) { f.de = Date.parse(v); return o; }, lt(_, v) { f.ate = Date.parse(v); return o; },
      range() { consultas.push(f); return Promise.resolve({ data: pedidos.filter(p => { const t = Date.parse(p.criado_em); return t >= f.de && t < f.ate; }), error: null }); },
    };
    return o;
  };
  const ctx = {
    console, Date, JSON, Math, Object, Array, String, Number, Promise, Set, Map,
    localStorage: { getItem: k => store.get(k) ?? null, setItem() {}, removeItem() {} },
    Router: { register() {} },
    BaseDados: { mktDe: m => m },
    GLR: { clientes: [{ id: 1, nome: 'Um' }, { id: 2, nome: 'Dois' }] },
    _sb: { from: () => q() },
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(require.resolve('../js/data.js'), 'utf8') + ';globalThis.GLR = Object.assign(GLR, globalThis.GLR);', ctx);
  vm.runInContext(fs.readFileSync(require.resolve('../js/status-pedido.js'), 'utf8'), ctx);
  vm.runInContext(fs.readFileSync(require.resolve('../js/pages-vendometro.js'), 'utf8'), ctx);
  return { ctx, consultas };
}

const agora = Date.now(), DIA = 864e5;
const ped = (id, conta, mkt, t, valor, status = 'paid', situacao = 'valido') =>
  ({ marketplace: mkt, conta_id: conta, pedido_id: id, criado_em: new Date(t).toISOString(), situacao, status_original: status, valor_bruto: valor });
const pedidos = [
  ped('a', 'S1', 'shopee', agora - 1000, 100, 'completed'),
  ped('b', 'M2', 'ml', agora - 2000, 50),
  ped('c', 'M2', 'ml', agora - 3000, 999, 'cancelled', 'cancelado'), // cancelado: fora
  ped('d', 'X9', 'ml', agora - 4000, 777),                            // conta sem cliente: fora
  ped('e', 'S1', 'shopee', agora - DIA - 5000, 80, 'completed'),       // ontem antes desta hora
  ped('f', 'S1', 'shopee', agora - DIA + 60000, 500, 'completed'),     // ontem depois desta hora: fora
];

test('carteira toda: soma válidos de todas as contas vinculadas', async () => {
  const { ctx } = montar(pedidos);
  const r = await ctx.GLRVendometro.hoje('');
  // pedidos de hoje só entram se caírem no dia de Brasília; o teste roda perto da meia-noite raramente
  const hojeBRT = new Date(agora - 3 * 3600e3).toISOString().slice(0, 10);
  if (new Date(agora - 4000 - 3 * 3600e3).toISOString().slice(0, 10) !== hojeBRT) return;
  assert.equal(r.fat, 150); assert.equal(r.ped, 2); assert.equal(r.fatOntemAgora, 80);
});

test('cliente em foco: só as contas dele', async () => {
  const { ctx } = montar(pedidos);
  const r = await ctx.GLRVendometro.hoje('2');
  const hojeBRT = new Date(agora - 3 * 3600e3).toISOString().slice(0, 10);
  if (new Date(agora - 4000 - 3 * 3600e3).toISOString().slice(0, 10) !== hojeBRT) return;
  assert.equal(r.fat, 50); assert.equal(r.ped, 1); assert.equal(r.fatOntemAgora, 0);
});

test('Vendômetro e Dashboard usam o mesmo mapa de contas', () => {
  const src = fs.readFileSync(require.resolve('../js/pages-vendometro.js'), 'utf8');
  assert.match(src, /const mapa = window\.GLRVendometro\.contasVinculadas\(st\.gestor, \{ todas, clienteId: st\.cliente \}\)/);
  assert.match(src, /st\.lancados = await window\.GLRVendometro\.lancados\(\)/); // mesma lista de clientes com comissão lançada
  const dash = fs.readFileSync(require.resolve('../js/pages-dashboard.js'), 'utf8');
  assert.match(dash, /window\.GLRVendometro\.hoje\(foco\)/);
});

test('letreiro do topo: mesma soma do Vendômetro, aberta por cliente, uma leitura só', async () => {
  const { ctx, consultas } = montar(pedidos);
  const total = await ctx.GLRVendometro.hoje('');
  const r = await ctx.GLRVendometro.hojePorCliente();
  assert.equal(consultas.length, 2, 'hoje() e hojePorCliente() dividem a mesma leitura');
  assert.equal(r.fat, total.fat);
  assert.equal(r.clientes.reduce((t, c) => t + c.fat, 0), r.fat);
  const hojeBRT = new Date(agora - 3 * 3600e3).toISOString().slice(0, 10);
  if (new Date(agora - 4000 - 3 * 3600e3).toISOString().slice(0, 10) !== hojeBRT) return;
  assert.equal(JSON.stringify(r.clientes.map(c => [c.nome, c.fat])), JSON.stringify([['Um', 100], ['Dois', 50]]));
});

test('letreiro fica logo depois das abas (após "Mais") e só existe no menu do topo interno', () => {
  const src = fs.readFileSync(require.resolve('../js/letreiro.js'), 'utf8');
  assert.match(src, /window\.GLRVendometro\.hojePorCliente\(\)/);
  assert.match(src, /getElementById\('topnav'\)/);
  assert.match(src, /abas \? abas\.after\(el\)/);
  assert.match(src, /mouseenter', \(\) => \{ pausado = true/);
  const nav = fs.readFileSync(require.resolve('../js/nav.js'), 'utf8');
  assert.match(nav, /window\.GLRLetreiro\?\.montar\?\.\(\)/);
});

test('cliente fora dos totais some do agregado mas mantém a consulta individual e o vínculo', async () => {
  const { ctx } = montar(pedidos);
  ctx.GLR.clientes[1].incluirNosTotais = false;
  assert.deepEqual([...ctx.GLRVendometro.contasVinculadas().keys()], ['shopee:S1']);
  assert.deepEqual([...ctx.GLRVendometro.contasVinculadas('', { todas: true }).keys()], ['shopee:S1', 'ml:M2']);
  assert.deepEqual([...ctx.GLRVendometro.contasVinculadas('', { clienteId: '2' }).keys()], ['ml:M2']);
  const hojeBRT = new Date(agora - 3 * 3600e3).toISOString().slice(0, 10);
  if (new Date(agora - 4000 - 3 * 3600e3).toISOString().slice(0, 10) !== hojeBRT) return;
  assert.equal((await ctx.GLRVendometro.hoje()).fat, 100);
  assert.equal((await ctx.GLRVendometro.hoje('2')).fat, 50);
  assert.equal((await ctx.GLRVendometro.hojePorCliente()).fat, 100);
});

test('carteira toda: só os clientes com a comissão do mês lançada (lista do Adviser); cliente em foco não filtra', async () => {
  const { ctx } = montar(pedidos);
  ctx.glrApiFetch = async () => ({ ok: true, json: async () => ({ receita: { lancadas: { clientes: 1, ids: ['2'], fora: ['Um'], semCliente: [] } } }) });
  const hojeBRT = new Date(agora - 3 * 3600e3).toISOString().slice(0, 10);
  if (new Date(agora - 4000 - 3 * 3600e3).toISOString().slice(0, 10) !== hojeBRT) return;
  const r = await ctx.GLRVendometro.hoje('');
  assert.equal(r.fat, 50); assert.equal(r.lancados, 1);
  const l = await ctx.GLRVendometro.hojePorCliente();
  assert.equal(l.fat, 50); assert.equal(JSON.stringify(l.clientes.map(c => c.id)), '["2"]');
  assert.equal((await ctx.GLRVendometro.hoje('1')).fat, 100);
});

test('mês sem lançamento: soma a carteira toda', async () => {
  const { ctx } = montar(pedidos);
  ctx.glrApiFetch = async () => ({ ok: true, json: async () => ({ receita: { lancadas: { clientes: 0, fora: [], semCliente: [], semLancamento: true } } }) });
  const hojeBRT = new Date(agora - 3 * 3600e3).toISOString().slice(0, 10);
  if (new Date(agora - 4000 - 3 * 3600e3).toISOString().slice(0, 10) !== hojeBRT) return;
  assert.equal((await ctx.GLRVendometro.hoje('')).fat, 150);
});
