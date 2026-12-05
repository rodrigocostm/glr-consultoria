const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const root = path.join(__dirname, '..');
const script = fs.readFileSync(path.join(root, 'js/install-app.js'), 'utf8');
const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 Version/18.6 Mobile/15E148 Safari/604.1';
const chromium = 'Mozilla/5.0 (X11; Linux x86_64) Chrome/145.0.0.0 Safari/537.36';

function browser(userAgent, { pref, standalone = false, loading = false, keyboard = false } = {}) {
  const handlers = {};
  let observer, rendered = 0, removed = 0, registered;
  const element = () => ({
    setAttribute() {}, removeAttribute() {},
    addEventListener(type, cb) { this[type] = cb; },
    remove() { removed++; }
  });
  const action = element(), dismiss = element(), instructions = { hidden: true };
  const card = { ...element(), querySelector(selector) {
    return { '.glr-install-cta': action, '.glr-install-close': dismiss, '#glr-install-steps': instructions }[selector];
  } };
  const navigator = {
    userAgent, standalone, serviceWorker: { async register(url) { registered = url; } }
  };
  const window = {
    matchMedia: () => ({ matches: false }),
    addEventListener: (type, fn) => { handlers[type] = fn; },
    innerHeight: 800, visualViewport: { height: keyboard ? 490 : 800, scale: 1, addEventListener() {} }
  };
  vm.runInNewContext(script, {
    window, navigator,
    localStorage: { getItem: () => pref ?? null, setItem: (_, val) => { pref = val; } },
    document: {
      body: { appendChild: () => { rendered++; } },
      getElementById: () => loading ? {} : null,
      createElement: () => card,
    },
    MutationObserver: class {
      constructor(callback) { observer = callback; }
      observe() {}
      disconnect() { observer = null; }
    }
  });
  return {
    action, dismiss, instructions, card, handlers,
    renderCount: () => rendered, removeCount: () => removed, registered: () => registered,
    preference: () => pref,
    finishLoading: () => { loading = false; observer?.(); }
  };
}

test('manual iPhone instructions wait for the GLR login or app', () => {
  const b = browser(iphone, { loading: true });
  assert.equal(b.renderCount(), 0);
  b.finishLoading();
  assert.equal(b.renderCount(), 1);
  assert.equal(b.card.hidden, false);
  assert.match(b.action.textContent, /Adicionar à Tela de Início/);
  b.action.click();
  assert.match(b.instructions.textContent, /Compartilhar → Adicionar à Tela de Início/);
  assert.equal(b.instructions.hidden, false);
});

test('embedded iPhone browsers are directed to Safari', () => {
  const b = browser(iphone + ' Instagram');
  b.action.click();
  assert.match(b.instructions.textContent, /Abra .* no Safari/);
});

test('installed app, active mobile keyboard and recent dismissal suppress the card', () => {
  assert.equal(browser(iphone, { standalone: true }).renderCount(), 0);
  assert.equal(browser(iphone, { pref: String(Date.now() + 60_000) }).renderCount(), 0);
  assert.equal(browser(iphone, { keyboard: true }).card.hidden, true);
  const b = browser(iphone);
  b.dismiss.click();
  assert.equal(b.removeCount(), 1);
  assert.ok(Number(b.preference()) > Date.now());
});

test('desktop Chromium offers native installation only when available and only on click', async () => {
  const b = browser(chromium);
  assert.equal(b.renderCount(), 0);
  const called = [];
  b.handlers.beforeinstallprompt({
    preventDefault: () => called.push('deferred'),
    prompt: async () => { called.push('clicked'); },
    userChoice: Promise.resolve({ outcome: 'accepted' })
  });
  assert.deepEqual(called, ['deferred']);
  assert.equal(b.action.textContent, 'Instalar app da GLR');
  await b.action.click();
  assert.deepEqual(called, ['deferred', 'clicked']);
  assert.equal(b.preference(), 'installed');
  assert.equal(b.removeCount(), 1);
});

test('installation manifest opens the system login and ships both icon sizes', () => {
  const m = JSON.parse(fs.readFileSync(path.join(root, 'glr-app.webmanifest')));
  assert.equal(m.start_url, '/index.html?login=1');
  assert.equal(m.display, 'standalone');
  for (const icon of m.icons) {
    const png = fs.readFileSync(path.join(root, icon.src));
    assert.equal(icon.sizes, png.readUInt32BE(16) + 'x' + png.readUInt32BE(20));
  }
  assert.match(fs.readFileSync(path.join(root, 'index.html'), 'utf8'), /rel="manifest" href="\/glr-app.webmanifest"/);
  const b = browser(chromium);
  b.handlers.load();
  assert.equal(b.registered(), '/sw.js');
});
