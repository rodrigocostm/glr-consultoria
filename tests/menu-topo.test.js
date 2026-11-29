// Menu do topo no estilo UpSeller: só na versão interna; o portal do cliente segue com o menu lateral
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const ler = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

function carregarNav() {
  const ctx = { console, setTimeout: () => 0, clearTimeout() {}, Router: { navigate() {} },
    getComputedStyle: () => ({ display: 'block' }), navigator: { platform: 'MacIntel' },
    localStorage: { getItem: () => null, setItem() {} },
    document: { readyState: 'loading', addEventListener() {}, querySelectorAll: () => [], getElementById: () => null, querySelector: () => null },
  };
  ctx.window = ctx; ctx.window.addEventListener = () => {};
  vm.runInNewContext(ler('js/nav.js'), ctx);
  return ctx.window.GLRNav;
}

test('o menu do topo usa os mesmos grupos do menu lateral, sem perder nenhum', () => {
  const { TOPO, GRUPOS } = carregarNav();
  const noTopo = TOPO.flatMap(t => Array.from(t.grupos));
  assert.equal(JSON.stringify([...noTopo].sort()), JSON.stringify(GRUPOS.map(g => g.id).sort()), 'cada grupo aparece no topo');
  assert.equal(new Set(noTopo).size, noTopo.length);
});

test('o portal do cliente desliga o menu do topo e mantém o menu lateral', () => {
  assert.match(ler('js/pages-portal.js'), /GLRNav\?\.desligarTopo\?\.\(\)/);
  const nav = ler('js/nav.js');
  assert.match(nav, /function montarTopo\(\) \{\n\s+if \(window\._portalConfig/);
  const css = ler('css/styles.css');
  const bloco = css.slice(css.indexOf('/* ── Menu do topo'));
  // tudo que o menu do topo faz com o menu lateral vale só fora do portal e só no computador
  const regras = bloco.match(/[^{}]*#(sidebar|main)[^{}]*\{/g) || [];
  assert.ok(regras.length);
  for (const r of regras) assert.match(r, /body\.nav-topo:not\(\.modo-portal\)/);
  assert.match(css, /@media \(min-width: 901px\) \{\n\s+body\.nav-topo:not\(\.modo-portal\)/);
});

test('itens do topo não usam .nav-item (o roteador procura o título por essa classe)', () => {
  const nav = ler('js/nav.js');
  const topo = nav.slice(nav.indexOf('function abaTopo'), nav.indexOf('function desligarTopo'));
  assert.doesNotMatch(topo, /class="nav-item/);
});
