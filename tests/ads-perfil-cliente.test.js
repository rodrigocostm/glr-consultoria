// ADS do Perfil do Cliente: a tela embutida mostra só as contas do cliente do
// perfil (não a última conta aberta na tela ADS, de outro cliente) e trocar de
// conta lá dentro não mexe no cliente da barra de cima.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const ler = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

const VINC = { 29: [{ marketplace: 'meli', external_id: '693508068', tags: [{ name: 'BC Moveis' }] }], 5: [{ marketplace: 'meli', external_id: '802228249', tags: [{ name: 'Expresso' }] }] };
const CONFIGS = [{ conta_id: '802228249', cliente_nome: 'Expresso ML', ativo: true }, { conta_id: '693508068', cliente_nome: 'BC Moveis', ativo: true }];

function montar(params) {
  const store = new Map([['glr_mc_vinculos', JSON.stringify(VINC)], ['glr_ctx_cliente', '29'], ['glr_aml_conta', '802228249']]);
  const telas = {};
  const consulta = dados => { const q = new Proxy({}, { get: (_, k) => k === 'then' ? (ok => ok({ data: dados, error: null })) : () => q }); return q; };
  const root = { innerHTML: '', querySelector: () => null };
  const ctx = {
    console, JSON, Promise, setTimeout: () => 0,
    CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
    localStorage: { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) },
    document: { getElementById: id => id === 'aml-root' ? root : null },
    fetch: async () => ({ ok: false }),
    MarketplaceAPI: { listAccounts: async () => [{ marketplace: 'meli', external_id: '802228249' }, { marketplace: 'meli', external_id: '693508068' }] },
    _sb: { from: t => consulta(t === 'glr_agente_config' ? CONFIGS : []), auth: { getSession: async () => ({ data: {} }) } },
    Router: { register: (n, f) => { telas[n] = f; }, resolve() {} },
  };
  ctx.window = ctx; ctx.window.addEventListener = () => {}; ctx.window.dispatchEvent = () => {};
  vm.createContext(ctx);
  vm.runInContext(ler('js/data.js') + ';this.GLR = GLR;', ctx);
  vm.runInContext(ler('js/pages-agente-ml.js'), ctx);
  const el = { innerHTML: '', querySelector: () => null };
  try { telas['agente-ml'](params, el); } catch (e) { /* desenho completo precisa do navegador; aqui basta o estado */ }
  return { ctx, store, root };
}
const espera = () => new Promise(r => setImmediate(r));

test('no perfil da B3L abre a conta ML da B3L, não a última aberta (Expresso)', async () => {
  const { ctx, root } = montar({ embed: true, clienteId: 29 });
  for (let i = 0; i < 10; i++) await espera();
  try { ctx.window._amlAba('campanhas'); } catch (e) {}
  assert.match(root.innerHTML, /value="693508068"[^>]*selected/);
  assert.doesNotMatch(root.innerHTML, /802228249/, 'conta de outro cliente não aparece no seletor');
});

test('trocar de conta dentro do perfil não muda o cliente da barra nem a conta lembrada', async () => {
  const { ctx, store } = montar({ embed: true, clienteId: 29 });
  for (let i = 0; i < 10; i++) await espera();
  try { ctx.window._amlAbrir(null); } catch (e) {}
  assert.equal(store.get('glr_ctx_cliente'), '29');
  assert.equal(store.get('glr_aml_conta'), '802228249');
});

test('fora do perfil a tela ADS ML continua com todas as contas', async () => {
  const { ctx, root, store } = montar({});
  store.delete('glr_ctx_cliente');
  for (let i = 0; i < 10; i++) await espera();
  try { ctx.window._amlAba('campanhas'); } catch (e) {}
  assert.match(root.innerHTML, /802228249/);
});
