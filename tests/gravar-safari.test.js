const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync('js/supabase-init.js', 'utf8');
const trecho = source.slice(source.indexOf('const _localSetItem'), source.indexOf('const _paraLocalStorage'));

// Storage como no Safari/Firefox: atribuir uma propriedade no localStorage grava um item
// com esse nome (setter de nome); os métodos ficam no protótipo e continuam valendo.
function storageSafari() {
  class Storage {
    constructor() { this._d = new Map(); }
    getItem(k) { return this._d.has(String(k)) ? this._d.get(String(k)) : null; }
    setItem(k, v) { this._d.set(String(k), String(v)); }
    removeItem(k) { this._d.delete(String(k)); }
    key(i) { return [...this._d.keys()][i] ?? null; }
    get length() { return this._d.size; }
  }
  const alvo = new Storage();
  const ls = new Proxy(alvo, {
    set(o, p, v) { Storage.prototype.setItem.call(o, p, v); return true; },
    get(o, p) { const v = Reflect.get(o, p, o); return typeof v === 'function' ? v : v; },
    ownKeys(o) { return [...o._d.keys()]; },
    getOwnPropertyDescriptor(o, p) { return o._d.has(p) ? { value: o._d.get(p), enumerable: true, configurable: true } : undefined; },
    getPrototypeOf() { return Storage.prototype; },
  });
  return { Storage, ls, alvo };
}

function rodar(storage) {
  const upserts = [];
  const c = {
    Storage: storage.Storage, localStorage: storage.ls, window: { addEventListener() {} }, console: { warn() {} },
    GLR_KEYS: ['glr_executor'], GLR_CACHES_SYNC: [], _esquecerVersao() {}, _comPrazo: x => x, setTimeout,
    _sb: { from: () => ({ upsert: (row) => { upserts.push(row); return Promise.resolve({ error: null }); } }) },
  };
  vm.runInNewContext(trecho, c);
  return { c, upserts };
}

test('no Safari, gravar pelo localStorage sobe para o banco', () => {
  const s = storageSafari();
  s.alvo.setItem('setItem', 'function(key, value) { … }'); // item que a troca antiga deixava gravado
  const { upserts } = rodar(s);
  assert.equal(s.alvo.getItem('setItem'), null, 'limpa o item deixado pela troca antiga');
  s.ls.setItem('glr_executor', JSON.stringify({ clientes: { 11: { modo: 'real' } } }));
  assert.equal(upserts.length, 1);
  assert.equal(upserts[0].chave, 'glr_executor');
  assert.equal(upserts[0].dados.clientes[11].modo, 'real');
  assert.equal(s.ls.getItem('glr_executor'), JSON.stringify({ clientes: { 11: { modo: 'real' } } }));
});

test('a troca não mexe no sessionStorage', () => {
  const s = storageSafari();
  const { upserts } = rodar(s);
  const sessao = new s.Storage();
  sessao.setItem('glr_executor', '{}');
  assert.equal(upserts.length, 0);
  assert.equal(sessao.getItem('glr_executor'), '{}');
});
