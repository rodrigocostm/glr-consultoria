const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync('js/supabase-init.js', 'utf8');
const vendas = fs.readFileSync('js/pages-vendas.js', 'utf8');
const k = 'glr_vendas_custo_catalogo', p = 'glr_produtos';
function setup(read) {
  const window = { _glrAcessoPronto: true };
  // Simula dispositivo com cota esgotada: ler custos não pode gravar em disco.
  const c = { window, localStorage: { setItem() { throw Error('QuotaExceededError'); } }, console: {warn(){}},
    _reservaCustos: {}, _baseSync: {}, _filaSync: {}, _seqSync: {},
    _lerVersoes: () => ({}), _paraLocalStorage: JSON.stringify,
    _ehMapa: x => x && typeof x === 'object' && !Array.isArray(x),
    _comPrazo: x => x,
    _sb: { from: () => ({ select: () => ({ eq: (_, key) => read(key) }) }) } };
  vm.runInNewContext(source.slice(source.indexOf('const _chavesReservaCustos'), source.indexOf('let _cachesPendentes')), c);
  return c;
}
const row = key => ({data: [{chave: key, dados: key === k ? { item: 83 } : [{clienteId: 11}]}]});
test('duas leituras válidas substituem o cache velho sem gravação no navegador', async () => {
  let calls = 0;
  const c = setup(async key => { calls++; return row(key); });
  c._reservaCustos[k] = '{"item":1}';
  assert.equal(c.window.glrCustosVendas(), null);
  assert.equal(await c.window.glrGarantirCustos(), true);
  assert.equal(c.window.glrCustosVendas().catalogo.item, 83);
  assert.equal(c.window.glrCustosVendas().produtos[0].clienteId, 11);
  assert.equal(await c.window.glrGarantirCustos(), true);
  assert.equal(calls, 2);
  c.window._portalConfig = {};
  assert.equal(c.window.glrCustosVendas(), null);
  assert.equal(await c.window.glrGarantirCustos(), false);
  assert.equal(calls, 2);
});
test('falha em uma coleção não publica lucro parcial e permite nova tentativa', async () => {
  let falha = true;
  const c = setup(async key => falha && key === p ? {data:[]} : row(key));
  assert.equal(await c.window.glrGarantirCustos(), false);
  assert.equal(c.window.glrCustosVendas(), null);
  falha = false;
  assert.equal(await c.window.glrGarantirCustos(), true);
  assert.equal(c.window.glrCustosVendas().catalogo.item, 83);
});
test('resposta de sessão anterior não volta após logout', async () => {
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  const c = setup(async key => { await pending; return row(key); });
  const result = c.window.glrGarantirCustos();
  vm.runInNewContext('_limparReservaCustos()', c);
  release();
  assert.equal(await result, false);
  assert.equal(c.window.glrCustosVendas(), null);
});
test('Dashboard e Pedidos aguardam custos; abrir Vendas não dispara migração no catálogo interno', () => {
  for (const name of ['renderDashboard', 'renderPedidos', 'renderLista']) {
    const handler = vendas.slice(vendas.indexOf('function ' + name + '('));
    assert.match(handler.split('\n').slice(0, 3).join('\n'), /!custosDisponiveis\(\)\) return;/);
  }
  assert.match(vendas, /if \(portal\) _backfillCatalogoCusto\(\);/);
  assert.match(vendas, /Tentar novamente/);
});
