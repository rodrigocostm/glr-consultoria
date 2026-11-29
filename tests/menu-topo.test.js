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

test('no celular o menu lateral usa as mesmas seções do topo, uma aberta por vez', () => {
  const nav = ler('js/nav.js');
  const montar = nav.slice(nav.indexOf('function montar()'), nav.indexOf('function alternar('));
  assert.match(montar, /for \(const t of TOPO\)/, 'seções vêm do TOPO');
  assert.match(montar, /class(Name)? ?=? ?'nav-aba'/);
  const alt = nav.slice(nav.indexOf('function alternar('), nav.indexOf('function contarAbas('));
  assert.match(alt, /a === aba \? abrir : \(abrir \? false/, 'abrir uma fecha as outras');
  const css = ler('css/styles.css');
  assert.match(css, /\.nav-aba:not\(\.aberta\) \.nav-aba-corpo|\.nav-aba-corpo \{ display: none/);
});

test('a barra do topo mostra só a logo oficial da GLR Consultoria, sem monograma duplicado', () => {
  const nav = ler('js/nav.js');
  const m = nav.match(/class="topnav-logo"[^]*?<\/button>/);
  assert.ok(m, 'botão da logo do topo existe');
  assert.match(m[0], /glr-consultoria-white\.svg/);
  assert.doesNotMatch(m[0], /glr-monogram/);
  assert.equal((m[0].match(/<img/g) || []).length, 1);
  assert.doesNotMatch(m[0], /<span>/);
});

test('no celular o menu interno é o painel de vidro flutuante (portal e computador sem mudança)', () => {
  const nav = ler('js/nav.js');
  const vidro = nav.slice(nav.indexOf('function montarVidro('), nav.indexOf('function alternar('));
  assert.match(vidro, /classList\.add\('nav-vidro'\)/);
  assert.match(vidro, /glr-consultoria-white\.svg/, 'topo com a logo oficial');
  assert.match(vidro, /nav-vidro-busca/, 'campo de busca');
  assert.match(vidro, /fecharMenuCelular\(true\)/, 'botão de recolher fecha o menu');
  assert.match(nav, /montarVidro\(sidebar\);\n\s+contarAbas\(sidebar\);/, 'só a versão interna monta (o portal não passa por montar)');
  const css = ler('css/styles.css');
  const bloco = css.slice(css.indexOf('/* ── Menu do celular em vidro'));
  assert.match(bloco, /^\.nav-vidro-topo, \.nav-vidro-busca, \.nav-rotulo \{ display: none; \}/m, 'no computador fica escondido');
  assert.match(bloco, /@media \(max-width: 900px\) \{\n\s+body\.glr-app:not\(\.modo-portal\) #sidebar\.nav-vidro \{/);
  assert.match(bloco, /backdrop-filter: blur/);
});
