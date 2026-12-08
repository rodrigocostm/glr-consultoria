// Vendas por estado (Analítico): a sincronização grava o estado de destino de cada pedido
// (no próprio pedido para Shopee/TikTok/Magalu; aos poucos para ML e Amazon) e o Analítico
// mostra mapa + ranking por estado, com o que ainda falta identificar.
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
process.env.SUPABASE_SERVICE_ROLE_KEY = 'mock'; process.env.MCP_API_KEY = 'mock';
const { ufBR, ufShopee, ufTikTok, ufMagalu, ufAmazon, ufEnvioML } = require('../api/_uf');
const { _teste: S } = require('../api/sync-dados');
const orig = global.fetch; afterEach(() => { global.fetch = orig; });
const ok = d => ({ ok: true, status: 200, json: async () => d, text: async () => JSON.stringify(d) });

test('estado vem como sigla, código ISO ou nome com/sem acento', () => {
  assert.equal(ufBR('SP'), 'SP'); assert.equal(ufBR('br-rj'), 'RJ'); assert.equal(ufBR('São Paulo'), 'SP');
  assert.equal(ufBR('SAO PAULO'), 'SP'); assert.equal(ufBR('Pará'), 'PA'); assert.equal(ufBR('Paraná'), 'PR');
  assert.equal(ufBR('Mato Grosso do Sul'), 'MS'); assert.equal(ufBR('Distrito Federal'), 'DF'); assert.equal(ufBR('Estado de Sergipe'), 'SE');
  assert.equal(ufBR(''), null); assert.equal(ufBR(null), null); assert.equal(ufBR('Texas'), null); assert.equal(ufBR('XX'), null);
});

test('cada marketplace: onde fica o estado no pedido', () => {
  assert.equal(ufShopee({ recipient_address: { state: 'Sergipe', full_address: 'Av******' } }), 'SE');
  assert.equal(ufTikTok({ recipient_address: { district_info: [{ address_level: 'L0', address_name: 'Brasil', iso_code: 'BR' }, { address_level: 'L1', address_level_name: 'state', address_name: 'SP', iso_code: 'SP' }] } }), 'SP');
  assert.equal(ufMagalu({ deliveries: [{ shipping: { recipient: { address: { state: 'RS' } } } }] }), 'RS');
  assert.equal(ufAmazon({ ShippingAddress: { StateOrRegion: 'MG', City: 'Belo Horizonte' } }), 'MG');
  assert.equal(ufEnvioML({ sender_address: { state: { id: 'BR-SP' } }, receiver_address: { state: { id: 'BR-RJ', name: 'Rio de Janeiro' } } }), 'RJ', 'destino, nunca a origem');
});

test('mapeadores gravam uf; Shopee pede o endereço e releitura sem estado não apaga o gravado', async () => {
  const sh = S.mapearPedidoShopee('9', { order_sn: 'A1', order_status: 'COMPLETED', create_time: 1796741995, total_amount: 10, item_list: [], recipient_address: { state: 'Bahia' } });
  assert.equal(sh.uf, 'BA');
  const tk = S.mapearPedidoTikTok('t', { id: '5', create_time: 1796741995, status: 'DELIVERED', payment: {}, line_items: [], recipient_address: { district_info: [{ address_level: 'L1', iso_code: 'PE' }] } });
  assert.equal(tk.uf, 'PE');
  const mg = S.mapearPedidoMagalu('m', { code: '7', purchased_at: '2026-12-08T13:56:08Z', status: 'approved', amounts: {}, deliveries: [{ items: [], shipping: { recipient: { address: { state: 'GO' } } } }] });
  assert.equal(mg.uf, 'GO');
  let pedidoCampos = '', gravado = null;
  global.fetch = async (url, init = {}) => {
    if (url.includes('mcp.tiops.com.br')) {
      pedidoCampos = JSON.parse(init.body).params.response_optional_fields;
      return ok({ data: { response: { order_list: [{ order_sn: 'S1', order_status: 'COMPLETED', create_time: 1796741995, total_amount: 50, item_list: [] }] } } });
    }
    if (url.includes('/rest/v1/glr_pedidos') && (init.method || 'GET') === 'GET') return ok([{ pedido_id: 'S1', situacao: 'valido', uf: 'SC' }]);
    if (url.includes('/rest/v1/glr_pedidos') && init.method === 'POST') { gravado = JSON.parse(init.body); return ok(null); }
    return ok([]);
  };
  await S.gravarPedidos('k', '9', ['S1']);
  assert.match(pedidoCampos, /recipient_address/);
  assert.equal(gravado[0].uf, 'SC');
});

test('Mercado Livre: estado vem do envio, aos poucos; só toca a coluna uf e marca "sem estado" quando o pedido não tem envio', async () => {
  const patches = [], caminhos = [];
  global.fetch = async (url, init = {}) => {
    if (url.includes('mcp.tiops.com.br')) {
      const { action, params } = JSON.parse(init.body); assert.equal(action, 'raw'); caminhos.push(params.path);
      if (params.path.includes('/3/')) return { ok: false, status: 404, json: async () => ({ status: 404, error: 'shipment not found' }) };
      const estado = params.path.includes('/1/') ? 'BR-SP' : 'BR-MG';
      return ok({ data: { id: 99, sender_address: { state: { id: 'BR-PR' } }, receiver_address: { state: { id: estado } } } });
    }
    if (url.includes('/rest/v1/glr_pedidos') && (init.method || 'GET') === 'GET') {
      const q = decodeURIComponent(url);
      assert.match(q, /uf=is\.null/); assert.match(q, /situacao=eq\.valido/); assert.match(q, /order=criado_em\.desc/);
      return ok([{ pedido_id: '1' }, { pedido_id: '2' }, { pedido_id: '3' }]);
    }
    if (init.method === 'PATCH') { patches.push({ q: decodeURIComponent(url), body: JSON.parse(init.body) }); return ok(null); }
    return ok([]);
  };
  const n = await S.preencherUf('k', 'ml', '55', Date.now() + 10000);
  assert.equal(n, 3);
  assert.deepEqual(caminhos.sort(), ['/orders/1/shipments', '/orders/2/shipments', '/orders/3/shipments']);
  const por = Object.fromEntries(patches.map(p => [p.body.uf, p.q]));
  assert.match(por.SP, /pedido_id=in\.\("1"\)/); assert.match(por.MG, /pedido_id=in\.\("2"\)/); assert.match(por[''], /pedido_id=in\.\("3"\)/);
  for (const p of patches) { assert.deepEqual(Object.keys(p.body), ['uf']); assert.match(p.q, /uf=is\.null/); assert.match(p.q, /marketplace=eq\.ml/); }
});

test('erro passageiro (limite) não marca o pedido; Shein não consulta nada', async () => {
  const patches = [];
  global.fetch = async (url, init = {}) => {
    if (url.includes('mcp.tiops.com.br')) return { ok: false, status: 429, json: async () => ({ status: 429, error: 'Too many requests' }) };
    if ((init.method || 'GET') === 'GET') return ok([{ pedido_id: '1' }]);
    if (init.method === 'PATCH') patches.push(1);
    return ok(null);
  };
  await S.preencherUf('k', 'ml', '55', Date.now() + 10000);
  assert.equal(patches.length, 0);
  global.fetch = async () => { throw new Error('não deveria chamar'); };
  assert.equal(await S.preencherUf('k', 'shein', '1', Date.now() + 10000), 0);
});

// ── Tela ─────────────────────────────────────────────────────────
const source = fs.readFileSync('js/pages-portal-extra.js', 'utf8');
async function abrir({ linhas, erro, portal = true, ls = {} } = {}) {
  const handlers = {}, store = new Map(Object.entries(ls)); let rpc = null;
  const lojas = { 'ml:A': { dias: { '2026-12-01': { faturamento: 100, pedidos: 1 } } }, 'shopee:S': { dias: {} }, 'shein:H': { dias: {} } };
  const ctx = {
    console, Date, Math, JSON, Promise, Set, Map, Object, Array, String, Number, isFinite, parseInt, parseFloat,
    localStorage: { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) },
    BaseDados: { carregar: async () => lojas, cobre: () => true, somar: () => ({ faturamento: 0, pedidos: 0 }), cobreAds: () => false },
    GLR: { ctx: { cliente: () => '' } },
    Router: { register: (n, fn) => { handlers[n] = fn; } },
    _sb: { rpc: async (nome, args) => { rpc = { nome, args }; return erro ? { data: null, error: erro } : { data: linhas, error: null }; } },
  };
  ctx.window = ctx; if (portal) ctx._portalConfig = { contaIds: ['A', 'S', 'H'], contas: [] };
  vm.createContext(ctx); vm.runInContext(source, ctx);
  const nodes = {};
  const el = { innerHTML: '', querySelector(sel) {
    if (sel === '#px-root') return nodes.root || (nodes.root = { innerHTML: '' });
    if (sel === '.px-head p') return { textContent: '' };
    if (sel === '#px-uf') return nodes.root && nodes.root.innerHTML.includes('id="px-uf"') ? (nodes.uf || (nodes.uf = { innerHTML: '' })) : null;
    return null;
  } };
  await handlers['meu-analitico']({}, el);
  await new Promise(r => setTimeout(r, 5));
  return { html: () => nodes.uf?.innerHTML || '', rpc: () => rpc, ctx };
}
const L = [
  { mkt: 'ml', uf: 'SP', pedidos: 40, faturamento: 4000 }, { mkt: 'ml', uf: 'RJ', pedidos: 20, faturamento: 2000 },
  { mkt: 'shopee', uf: 'SP', pedidos: 30, faturamento: 1000 }, { mkt: 'shopee', uf: 'BA', pedidos: 10, faturamento: 1000 },
  { mkt: 'ml', uf: '?', pedidos: 10, faturamento: 1000 }, { mkt: 'shein', uf: '-', pedidos: 5, faturamento: 500 },
];

test('Analítico mostra estado líder, ranking, regiões e o que ficou sem estado', async () => {
  const t = await abrir({ linhas: L });
  const html = t.html();
  assert.equal(t.rpc().nome, 'glr_vendas_por_uf');
  assert.deepEqual([...t.rpc().args.p_contas].sort(), ['A', 'H', 'S']);
  assert.match(html, /Vendas por estado/);
  assert.match(html, /SP · 63%/, 'SP = 5000 de 8000 com estado');
  assert.match(html, /3 de 27|3 maiores/);
  assert.match(html, /Sudeste 88%/); assert.match(html, /Nordeste 13%/);
  assert.match(html, /Mercado Livre: ainda buscando o estado/);
  assert.match(html, /Shein não informa o estado/);
  assert.match(html, /aria-label="mapa do Brasil/);
  assert.equal((html.match(/<rect /g) || []).length, 27, 'um bloco por estado');
});

test('filtro de marketplace e período recalculam; sem a função no banco a tela avisa em vez de quebrar', async () => {
  const t = await abrir({ linhas: L });
  t.ctx._pxUfMkt('shopee');
  const h1 = t.html();
  assert.match(h1, /SP · 50%/); assert.doesNotMatch(h1, /Shein não informa/);
  t.ctx._pxUfPer('90'); await new Promise(r => setTimeout(r, 5));
  const dias = (Date.parse(t.rpc().args.p_ate) - Date.parse(t.rpc().args.p_de)) / 864e5;
  assert.equal(dias, 90);
  const sem = await abrir({ erro: { code: 'PGRST202', message: 'Could not find the function public.glr_vendas_por_uf' } });
  assert.match(sem.html(), /ainda está sendo preparada/);
  const vazio = await abrir({ linhas: [{ mkt: 'ml', uf: '?', pedidos: 3, faturamento: 300 }] });
  assert.match(vazio.html(), /ainda estão sendo buscados/);
});
