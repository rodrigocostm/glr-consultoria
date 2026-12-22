// Revisão do portal (15/12/2026): conta alheia em consulta de catálogo, NCM com TikTok,
// espelho de estoque relendo vendas antigas e cadastro de produtos só na memória da aba.
const { test, afterEach } = require('node:test'); const assert = require('node:assert/strict');
const fs = require('node:fs'); const vm = require('node:vm');
process.env.SUPABASE_SERVICE_ROLE_KEY = 'mock'; process.env.MCP_API_KEY = 'mock';
const orig = global.fetch; afterEach(() => { global.fetch = orig; });
const ok = d => ({ ok: true, status: 200, json: async () => d, text: async () => JSON.stringify(d) });

function proxyComo(portal) {
  const auth = require.resolve('../api/_auth');
  require.cache[auth] = { id: auth, filename: auth, loaded: true, exports: { access: async () => ({ user: { id: 'u' }, role: 'portal', portal }) } };
  delete require.cache[require.resolve('../api/mcp')];
  return require('../api/mcp');
}
const chamar = async (h, action, params) => {
  let status = 0, body = null;
  const res = { status(s) { status = s; return this; }, json(b) { body = b; return this; }, setHeader() {}, end() { return this; } };
  await h({ method: 'POST', body: { action, params }, headers: { authorization: 'Bearer x' } }, res);
  return { status, body };
};

test('consulta de catálogo com a conta de outra loja é recusada; sem conta ou com a própria, passa', async () => {
  const h = proxyComo({ clienteId: '1', contaIds: ['101'] });
  const chamadas = [];
  global.fetch = async (url, init) => { chamadas.push(JSON.parse(init.body)); return ok({ ok: true }); };
  assert.equal((await chamar(h, 'ml_listing_fees', { meliUserId: '999999', price: 10 })).status, 403);
  assert.equal(chamadas.length, 0);
  assert.equal((await chamar(h, 'ml_listing_fees', { meliUserId: '101', price: 10 })).status, 200);
  assert.equal((await chamar(h, 'search_categories', { q: 'rack' })).status, 200);
});

test('NCM do portal ignora anúncio do TikTok e não perde o NCM das outras lojas', async () => {
  const h = proxyComo({ clienteId: '1', contaIds: ['101', '202', '303'] });
  const nfe = require('../api/_nfe');
  const lerNcm = nfe.lerNcm, ncmDe = nfe.ncmDe;
  nfe.lerNcm = async () => ({}); nfe.ncmDe = (cat, conta, id) => id === 'MLB1' ? '94036000' : '';
  try {
    const acoes = [];
    global.fetch = async (url, init) => {
      const { action, params } = JSON.parse(init.body); acoes.push([action, params.shopId || params.meliUserId]);
      if (action === 'get_items') return ok({ data: [{ body: { id: 'MLB1', seller_id: '101' } }] });
      return ok({ data: { response: { item_list: [] } } });
    };
    const r = await chamar(h, 'glr_portal_ncm', { itens: [{ id: 'MLB1', conta: '101', mkt: 'ml' }, { id: '55', conta: '202', mkt: 'shopee' }, { id: '77', conta: '303', mkt: 'tiktok' }] });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.ncm, { MLB1: '94036000' });
    assert.ok(!acoes.some(([, c]) => c === '303'), 'TikTok não vira consulta da Shopee');
  } finally { nfe.lerNcm = lerNcm; nfe.ncmDe = ncmDe; }
});

test('espelho de estoque não relê vendas antigas nem para em 1000 pedidos', async () => {
  const est = require('../api/_estoque');
  const urls = [];
  const estado = { ativo: true, desde: '2026-10-01T00:00:00Z', vistos: {}, produtos: { p1: { sku: 'A', estoque: 10, anuncios: [{ mkt: 'ml', conta: '101', id: 'MLB1' }] } } };
  global.fetch = async (url, init = {}) => {
    if (url.includes('glr_pedidos')) {
      urls.push(url);
      const off = Number(new URL(url).searchParams.get('offset') || 0);
      if (off === 0) return ok(Array.from({ length: 1000 }, (_, i) => ({ marketplace: 'ml', conta_id: '101', pedido_id: 'x' + i, itens: [] })));
      return ok([{ marketplace: 'ml', conta_id: '101', pedido_id: 'novo', itens: [{ item_id: 'MLB1', qtd: 1 }] }]);
    }
    if (url.includes('glr_sync_estado') && (!init.method || init.method === 'GET')) return ok([{ conta_id: 'cliente:1', ativo: true, cursor: estado }]);
    if (url.includes('mcp.tiops.com.br')) return ok({ ok: true });
    return ok([]);
  };
  await est.espelharTodos(async () => ({ ok: true })).catch(() => {});
  assert.ok(urls.length >= 2, 'lê a segunda página');
  const desde = decodeURIComponent(new URL(urls[0]).searchParams.get('criado_em').replace('gte.', ''));
  assert.ok(Date.parse(desde) > Date.now() - 3 * 864e5, 'janela menor que a memória de 3 dias');
});

test('cadastro de produtos do portal fica só na memória da aba e some na troca de login', () => {
  const js = fs.readFileSync('js/supabase-init.js', 'utf8');
  const raw = {};
  Object.defineProperties(raw, { getItem: { value: k => raw[k] ?? null, configurable: true, writable: true }, removeItem: { value: k => delete raw[k], configurable: true, writable: true }, setItem: { value: (k, v) => raw[k] = v, configurable: true, writable: true } });
  const ctx = { localStorage: raw, window: { _portalConfig: null }, Map };
  vm.createContext(ctx);
  const trecho = js.slice(js.indexOf('const _localSetItem'), js.indexOf('// Navegador sem espaço'));
  const ramo = js.split("_trocarMetodo('setItem', function(key, value) {")[1].split('\n')[1];
  vm.runInContext(trecho + '\nlocalStorage.setItem=function(key,value){' + ramo + ' _localSetItem(key,value);};\nfunction _limparReservaCustos(){}\nwindow.limpar=_limparDadosPortal;', ctx);
  ctx.window._portalConfig = { clienteId: 'A' };
  raw.setItem('glr_portal_produtos_cad', '[{"id":1}]');
  assert.equal(raw.getItem('glr_portal_produtos_cad'), '[{"id":1}]');
  assert.equal(raw.glr_portal_produtos_cad, undefined, 'não vai para o navegador nem para o banco');
  ctx.window.limpar(); ctx.window._portalConfig = { clienteId: 'B' };
  assert.equal(raw.getItem('glr_portal_produtos_cad'), null);
});
