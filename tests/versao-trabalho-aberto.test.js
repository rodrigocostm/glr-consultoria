// Versão nova publicada: a aba só recarrega sozinha quando não há trabalho aberto
// (11/12/2026: a publicação do dia recarregou a aba e apagou uma oferta relâmpago montada).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const fonte = fs.readFileSync('js/supabase-init.js', 'utf8');
const ini = fonte.indexOf('(function glrVigiarVersao() {');
const trecho = fonte.slice(ini, fonte.indexOf('\n})();', ini) + 6);

function montar() {
  const timers = [], listeners = {};
  let recarregou = 0, banner = null;
  const span = { _t: '', set innerHTML(v) { this._t = v; this.seg = /glr-nv-seg/.test(v); }, get innerHTML() { return this._t; }, set textContent(v) { this._t = v; this.seg = false; }, get textContent() { return this._t; } };
  const doc = {
    activeElement: null,
    querySelectorAll: () => [{ getAttribute: () => 'js/a.js?v=1' }],
    createElement: () => ({ style: {}, setAttribute() {}, set innerHTML(v) { span.innerHTML = v.match(/<span>(.*?)<\/span>/)[1]; }, querySelector: s => s === 'span' ? span : { onclick: null } }),
    getElementById: id => id === 'glr-nv-seg' && span.seg ? { textContent: '' } : null,
    body: { appendChild: el => { banner = el; } },
    addEventListener: (k, f) => { listeners[k] = f; },
    visibilityState: 'visible',
  };
  const ctx = vm.createContext({
    window: {}, document: doc, location: { pathname: '/', reload: () => { recarregou++; } },
    fetch: async () => ({ ok: true, text: async () => '<script src="js/a.js?v=2"></script>' }),
    setInterval: (f) => { timers.push(f); return timers.length; }, clearInterval: () => {}, setTimeout: () => {},
    _filaSync: {}, _gravando: 0, Date, Promise, Object, String,
  });
  vm.runInContext(trecho, ctx);
  return { ctx, timers, span, recarregou: () => recarregou, abrir: () => listeners.visibilitychange(), banner: () => banner };
}
const tick = () => new Promise(r => setImmediate(r));

test('sem trabalho aberto: recarrega depois de 60 s', async () => {
  const t = montar();
  t.abrir(); await tick(); await tick();
  assert.ok(t.banner(), 'mostra o aviso');
  const contagem = t.timers[1];
  for (let i = 0; i < 60; i++) contagem();
  await tick();
  assert.equal(t.recarregou(), 1);
});

test('com oferta relâmpago montada: espera e diz o que está esperando', async () => {
  const t = montar();
  let aberto = 'a oferta relâmpago que está sendo montada';
  t.ctx.window.glrTrabalhoAberto.add(() => aberto);
  t.abrir(); await tick(); await tick();
  const contagem = t.timers[1];
  for (let i = 0; i < 300; i++) contagem();
  await tick();
  assert.equal(t.recarregou(), 0);
  assert.match(t.span.textContent, /Atualizo quando você terminar: a oferta relâmpago que está sendo montada/);
  aberto = null;
  for (let i = 0; i < 15; i++) contagem();
  await tick();
  assert.equal(t.recarregou(), 1, 'depois de terminar volta a contar e recarrega');
});
