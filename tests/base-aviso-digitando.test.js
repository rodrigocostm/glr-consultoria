// Aviso de fim de rodada: não redesenha as telas enquanto alguém digita num campo (14/12/2026:
// as regras do agente de ADS voltavam aos valores salvos no meio da edição).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
function setup() {
  let handler, timers = [], eventos = 0;
  const document = { activeElement: null };
  const ctx = { console, document, Map, Set, CustomEvent: class { constructor(t) { this.type = t; } },
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, clearTimeout() {},
    localStorage: { getItem: () => null },
    _sb: { channel: () => ({ on(_, f, cb) { handler = cb; return this; }, subscribe() {} }) } };
  ctx.window = ctx; ctx.dispatchEvent = e => { if (e.type === 'glr-base-atualizada') eventos++; };
  vm.createContext(ctx); vm.runInContext(fs.readFileSync('js/base-dados.js', 'utf8'), ctx);
  const rodar = () => { const t = timers.shift(); t.fn(); return t; };
  return { aviso: () => handler({}), rodar, timers, document, eventos: () => eventos };
}
test('sem ninguém digitando, avisa as telas logo depois da rodada', () => {
  const x = setup(); x.aviso(); x.rodar(); assert.equal(x.eventos(), 1);
});
test('com um campo em foco, espera o campo sair do foco para avisar', () => {
  const x = setup(); x.document.activeElement = { tagName: 'INPUT' };
  x.aviso(); x.rodar(); assert.equal(x.eventos(), 0); assert.equal(x.timers[0].ms, 10000);
  x.rodar(); assert.equal(x.eventos(), 0);
  x.document.activeElement = { tagName: 'BODY' }; x.rodar(); assert.equal(x.eventos(), 1);
});
test('regras do agente em edição sobrevivem ao redesenho da tela', () => {
  const src = fs.readFileSync('js/pages-agente.js', 'utf8');
  assert.match(src, /function render\(\) \{\s*const cap = capturarRegrasEmEdicao\(\);[\s\S]*?restaurarRegrasEmEdicao\(cap\);/);
  assert.match(src, /state\.regrasSujas = document\.getElementById\('ag-conta'\)/);
});
