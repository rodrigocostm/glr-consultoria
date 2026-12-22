const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const ler = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
function nav() {
  const ctx = { console, setTimeout: () => 0, clearTimeout() {}, Router: {}, localStorage: { getItem: () => null, setItem() {} },
    document: { readyState: 'loading', addEventListener() {}, querySelectorAll: () => [], getElementById: () => null, querySelector: () => null } };
  ctx.window = ctx; ctx.window.addEventListener = () => {};
  vm.runInNewContext(ler('js/nav.js'), ctx);
  return ctx.window.GLRNav;
}
const N = nav();
const paginas = [...new Set([...ler('index.html').matchAll(/class="nav-item[^"]*" data-page="([^"]+)"/g)].map(m => m[1]))];

test('o menu do dia a dia tem 18 telas', () => {
  assert.equal(paginas.filter(p => N.noMenu(p, null, false)).length, 18);
});
test('toda tela do index está no menu, numa família ou escondida de propósito', () => {
  const cobertas = new Set([...N.FAMILIAS.flatMap(f => [f.principal, ...f.irmas]), ...N.ESCONDIDAS]);
  assert.deepEqual(paginas.filter(p => !cobertas.has(p)), []);
});
test('"Ver todas as telas" devolve tudo, menos os módulos sem uso', () => {
  assert.equal(paginas.filter(p => N.noMenu(p, 'criador', true)).length, paginas.length - N.ESCONDIDAS.length);
});
test('cargos do cadastro caem no perfil certo', () => {
  for (const [t, k] of [['Dono', 'dono'], ['Gestor Operacional', 'operacional'], ['Gestor Técnico', 'tecnico'], ['Gestor de Contas', 'tecnico'], ['Criador de Anúncios', 'criador'], ['Comercial e CS', 'comercial'], ['', null]]) assert.equal(N.cargoDe(t), k, t);
});
test('cada cargo só lista telas que existem no menu', () => {
  const pr = new Set(N.FAMILIAS.flatMap(f => [f.principal, ...f.irmas]));
  for (const c of Object.values(N.CARGOS)) for (const t of c.telas) assert.ok(pr.has(t), t);
});
test('arquivos pesados de ADS e anúncios não são baixados na abertura', () => {
  assert.doesNotMatch(ler('index.html'), /pages-(ads|anuncios)\.js/);
  assert.match(ler('js/data.js'), /js\/pages-ads\.js/);
});
