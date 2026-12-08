// Produtos mais vendidos no Vendômetro: aparece com um cliente escolhido (ou no portal),
// soma item a item, reparte o valor do pedido entre os itens e respeita filtros e modo foto.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const source = fs.readFileSync('js/pages-vendometro.js', 'utf8');
const NOW = Date.parse('2026-11-11T14:20:00Z');
const ped = (id, conta, mkt, valor, itens, extra = {}) => ({ pedido_id: id, marketplace: mkt, conta_id: conta, criado_em: '2026-11-11T12:00:00Z', situacao: 'valido', status_original: 'paid', valor_bruto: valor, itens, ...extra });
const pedidos = [
  ped('1', 'A', 'ml', 300, [{ item_id: 'MLB1', nome: 'Rack Sala', qtd: 1, preco: 200 }, { item_id: 'MLB2', nome: 'Mesa Lateral', qtd: 2, preco: 50 }]),
  ped('2', 'A', 'ml', 100, [{ item_id: 'MLB2', nome: 'Mesa Lateral', qtd: 2, preco: 50 }]),
  ped('3', 'S', 'shopee', 90, [{ item_id: '77', nome: 'Painel TV', qtd: 1, preco: 90 }]),
  ped('4', 'A', 'ml', 999, [{ item_id: 'MLB1', nome: 'Rack Sala', qtd: 5, preco: 200 }], { situacao: 'cancelado', status_original: 'cancelled' }),
  ped('5', 'B', 'ml', 500, [{ item_id: 'MLB9', nome: 'Outro cliente', qtd: 9, preco: 500 }]),
  ped('6', 'A', 'ml', 40, []),
];
async function setup({ cliente = '', portal = false, foto = null } = {}) {
  const nodes = new Map(), store = new Map();
  const node = id => { if (!nodes.has(id)) nodes.set(id, { innerHTML: '', textContent: '', hidden: false, classList: { toggle() {} }, value: '', canvas: id }); return nodes.get(id); };
  class FixedDate extends Date { constructor(...a) { super(...(a.length ? a : [NOW])); } static now() { return NOW; } }
  let handler;
  store.set('glr_mc_vinculos', JSON.stringify({ 1: [{ marketplace: 'ml', external_id: 'A', nickname: 'Loja A', param_to_use: { meliUserId: 'A' } }, { marketplace: 'shopee', external_id: 'S', nickname: 'Loja S', param_to_use: { shopId: 'S' } }], 2: [{ marketplace: 'ml', external_id: 'B', nickname: 'Loja B', param_to_use: { meliUserId: 'B' } }] }));
  store.set('glr_vm_sel', JSON.stringify({ cliente }));
  if (foto) store.set('glr_vm_foto', JSON.stringify(foto));
  const ctx = {
    Date: FixedDate, console, Map, Set, performance: { now: () => 0 }, requestAnimationFrame: cb => cb(Infinity), setInterval: () => 1, clearInterval() {}, getComputedStyle: () => ({ getPropertyValue: () => '' }),
    document: { getElementById: node, querySelectorAll: () => [], addEventListener() {}, activeElement: null },
    localStorage: { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) },
    VendometroHistorico: { buscar: async () => [] },
    GLRStatusPedido: require('../js/status-pedido'),
    GLR: { clientes: [{ id: 1, nome: 'Cliente A' }, { id: 2, nome: 'Cliente B' }], ctx: { cliente: () => cliente, definir() {} } },
    BaseDados: { mktDe: m => m, carregar: async () => ({}), cobre: () => true },
    Router: { register: (_, fn) => handler = fn },
    MarketplaceAPI: { call: async () => ({ total_visits: 0 }), listAccounts: async () => [{ marketplace: 'ml', external_id: 'A', nickname: 'Loja A', param_to_use: { meliUserId: 'A' } }, { marketplace: 'shopee', external_id: 'S', param_to_use: { shopId: 'S' } }] },
    Chart: class { constructor(c, cfg) { this.canvas = c; this.data = cfg.data; } stop() {} update() {} destroy() {} },
    _sb: { from(table) { const f = []; const q = { select() { return q; }, gte(k, v) { f.push(r => r[k] >= v); return q; }, lt(k, v) { f.push(r => r[k] < v); return q; }, eq() { return q; }, order() { return q; },
      range(a, b) { return Promise.resolve({ data: table === 'glr_pedidos' ? pedidos.filter(r => f.every(fn => fn(r))).slice(a, b + 1) : [] }); },
      then(res, rej) { return Promise.resolve({ data: [] }).then(res, rej); } }; return q; } },
    addEventListener() {}, removeEventListener() {},
  };
  if (portal) ctx._portalConfig = { clienteId: 1, clienteNome: 'Cliente A', contaIds: ['A', 'S'] };
  ctx.window = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync('js/data.js', 'utf8') + ';globalThis.GLR = Object.assign(GLR, globalThis.GLR);', ctx);
  vm.runInContext(source, ctx); handler({}, { innerHTML: '' });
  const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
  await flush();
  return { ctx, nodes, flush };
}

test('agregação: soma por anúncio e reparte o valor do pedido pelos itens', () => {
  const ctx = { localStorage: { getItem: () => null }, Router: { register() {} }, console };
  ctx.window = ctx; vm.createContext(ctx); vm.runInContext(source, ctx);
  const { lista, semItens } = ctx.GLRVendometro.produtosMaisVendidos(pedidos.slice(0, 3).concat(pedidos[5]));
  const por = Object.fromEntries(lista.map(x => [x.id, x]));
  assert.equal(semItens, 1);
  assert.equal(por.MLB1.un, 1); assert.equal(por.MLB1.fat, 200);
  assert.equal(por.MLB2.un, 4); assert.equal(por.MLB2.fat, 200); assert.equal(por.MLB2.ped, 2);
  assert.equal(por['77'].fat, 90);
  assert.equal(lista.reduce((s, x) => s + x.fat, 0), 490); // fecha com o total dos pedidos com itens
});

test('carteira sem cliente escolhido: bloco de produtos escondido', async () => {
  const x = await setup();
  assert.equal(x.nodes.get('vm-prod-card').hidden, true);
});

test('cliente escolhido: lista por unidades, só pedidos válidos dele, com aviso de pedido sem itens', async () => {
  const x = await setup({ cliente: '1' });
  const card = x.nodes.get('vm-prod-card'), html = x.nodes.get('vm-produtos').innerHTML;
  assert.equal(card.hidden, false);
  assert.ok(html.indexOf('Mesa Lateral') < html.indexOf('Rack Sala'), 'mais unidades primeiro');
  assert.doesNotMatch(html, /Outro cliente/);
  assert.match(html, /4 un\./);
  assert.match(x.nodes.get('vm-prod-todos').innerHTML, /1 pedido ainda sem detalhe/);
  x.ctx._vmProdOrdem('fat');
  const fat = x.nodes.get('vm-produtos').innerHTML;
  assert.ok(fat.indexOf('Rack Sala') < fat.indexOf('Painel TV'));
  x.ctx._vmMkt('shopee');
  assert.doesNotMatch(x.nodes.get('vm-produtos').innerHTML, /Rack Sala/);
  assert.match(x.nodes.get('vm-produtos').innerHTML, /Painel TV/);
});

test('portal do cliente: mostra os produtos das contas dele', async () => {
  const x = await setup({ portal: true });
  assert.equal(x.nodes.get('vm-prod-card').hidden, false);
  assert.match(x.nodes.get('vm-produtos').innerHTML, /Mesa Lateral/);
  assert.doesNotMatch(x.nodes.get('vm-produtos').innerHTML, /Outro cliente/);
});

test('modo foto com valores ocultos esconde o faturamento de cada produto', async () => {
  const x = await setup({ cliente: '1', foto: { on: true, nomes: false, linha: false, valores: true, painel: false } });
  const html = x.nodes.get('vm-produtos').innerHTML;
  assert.doesNotMatch(html, /R\$ 200/);
  assert.match(html, /R\$ ••••/);
});
