// Custo do portal x equipe (17/12/2026, Expresso): salvar um produto na equipe regravava o custo
// antigo do cadastro em TODAS as variações e apagava o que o cliente tinha lançado pelo portal;
// o custo do portal não entrava no cadastro (Margem/Promoções liam o valor antigo); e o portal
// mostrava "faltam N var." com as variações custeadas.
const { test } = require('node:test'); const assert = require('node:assert/strict');
const fs = require('node:fs'); const vm = require('node:vm');
const { aplicarNoCadastro } = require('../api/_custos-cliente');
const resolver = require('../js/product-cost-resolver.js');
const js = fs.readFileSync('js/pages-produtos.js', 'utf8');

function sincronizador() {
  const corpo = js.split('  function sincronizarCatalogo(prod, anterior, catExterno) {')[1].split('\n  }\n')[0];
  const vars = js.split('  function custosVarCatalogo(p) {')[1].split('\n  }\n')[0];
  const num = v => { const x = parseFloat(v); return isNaN(x) ? 0 : x; };
  const ctx = { num, Math, Object, Set, _baseCusto: new WeakMap(), localStorage: { setItem() {} }, lerJSON: () => ({}) };
  ctx.custoTotal = p => num(p.custo) + num(p.custoExtra);
  ctx.chavesCatalogo = a => [String(a.id)];
  ctx.custosVarCatalogo = vm.runInNewContext('(function(p){' + vars + '\n})', ctx);
  ctx.sinc = vm.runInNewContext('(function(prod, anterior, catExterno){' + corpo + '\n})', ctx);
  return ctx;
}

test('equipe muda uma variação: as outras variações ficam com o custo que o cliente lançou', () => {
  const c = sincronizador();
  const salvo = { custo: 164, custoExtra: 0, anuncios: [{ id: 'A' }], custosVariacao: { 'A#1': 164, 'A#2': 164 } };
  const cat = { A: 164, 'A#1': 83, 'A#2': 90 }; // o cliente lançou 83 e 90 pelo portal
  const p = JSON.parse(JSON.stringify(salvo)); c._baseCusto.set(p, JSON.parse(JSON.stringify(salvo)));
  p.custosVariacao['A#1'] = 100; // equipe muda só a variação 1
  c.sinc(p, salvo, cat);
  assert.equal(cat['A#1'], 100); assert.equal(cat['A#2'], 90); assert.equal(cat.A, 164);
});

test('equipe muda o custo do produto: vai para os anúncios; variação nova sem custo no catálogo também entra', () => {
  const c = sincronizador();
  const salvo = { custo: 50, custoExtra: 0, anuncios: [{ id: 'A' }, { id: 'B' }], custosVariacao: { 'A#1': 40 } };
  const cat = { A: 50, B: 50 };
  const p = JSON.parse(JSON.stringify(salvo)); c._baseCusto.set(p, JSON.parse(JSON.stringify(salvo)));
  p.custo = 60;
  c.sinc(p, salvo, cat);
  assert.equal(cat.A, 60); assert.equal(cat.B, 60); assert.equal(cat['A#1'], 40);
});

test('produto da equipe parte do custo mais recente do catálogo (inclusive variação só do portal)', () => {
  assert.match(js, /const p = alinharComCatalogo\(salvo, lerJSON\('glr_vendas_custo_catalogo', \{\}\)\);/);
  assert.match(js, /if \(i <= 0 \|\| k\.startsWith\('pv:'\) \|\| !ids\.has\(k\.slice\(0, i\)\) \|\| k in p\.custosVariacao\) continue;/);
});

test('custo confirmado no portal entra no cadastro da variação e do produto da mesma loja', () => {
  const lista = [
    { id: 1, clienteId: '15', custo: 164, custoExtra: 0, anuncios: [{ id: 'A', mkt: 'shopee', conta: 'L1' }], custosVariacao: { 'A#1': 164 } },
    { id: 2, clienteId: '15', custo: 70, custoExtra: 10, anuncios: [{ id: 'B', mkt: 'shopee', conta: 'L1' }, { id: 'B', mkt: 'shopee', conta: 'L2' }] },
    { id: 3, clienteId: '99', custo: 5, anuncios: [{ id: 'A', mkt: 'shopee', conta: 'L1' }] },
  ];
  const { lista: out, mudou } = aplicarNoCadastro(lista, '15', 'shopee', 'L1', new Map([['A#1', 83], ['A#2', 90], ['B', 95]]), 'T');
  assert.equal(mudou, 1);
  assert.deepEqual(out[0].custosVariacao, { 'A#1': 83, 'A#2': 90 }); assert.equal(out[0].custo, 164); assert.equal(out[0].atualizadoEm, 'T');
  assert.equal(out[1], lista[1]); // produto que junta outra loja: o custo do produto não muda por uma loja só
  assert.equal(out[2], lista[2]); // outro cliente nunca muda
  const so = aplicarNoCadastro([{ clienteId: '15', custo: 70, custoExtra: 10, anuncios: [{ id: 'B', mkt: 'shopee', conta: 'L1' }] }], '15', 'shopee', 'L1', new Map([['B', 95]]), 'T');
  assert.equal(so.lista[0].custo, 85); // 95 − custo extra
});

test('Margem: variação sem custo no cadastro usa o custo do catálogo (portal), não o do produto', () => {
  const produtos = [{ clienteId: '15', custo: 164, anuncios: [{ id: 'A', mkt: 'shopee', conta: 'L1' }], custosVariacao: {} }];
  const r = resolver.resolve({ itens: [{ item_id: 'A', variacao_id: '1', qtd: 2 }], catalogo: { 'pv:15:shopee:L1:A#1': 83 }, produtos, clienteId: '15', mkt: 'shopee', contaId: 'L1' });
  assert.equal(r.total, 166);
  const sem = resolver.resolve({ itens: [{ item_id: 'A', variacao_id: '2', qtd: 1 }], catalogo: {}, produtos, clienteId: '15', mkt: 'shopee', contaId: 'L1' });
  assert.equal(sem.total, 164); // sem custo da variação em lugar nenhum: usa o do produto
});

test('portal conta as variações sem custo pelo custo que ele mostra (não pelo cadastro da equipe)', () => {
  assert.match(js, /const custoVar = v => portal \? custoVariacaoPortal\(r, v\.a, v\.id\) : num\(r\.custosVariacao\?\.\[v\.chave\]\);/);
  assert.match(js, /return lista\.filter\(v => !\(custoVar\(v\) > 0\)\)\.length;/);
});

test('salvar custo no portal atualiza o cadastro de Produtos', () => {
  const api = fs.readFileSync('api/mcp.js', 'utf8').split('async function salvarCustoPortal(')[1].split('\n}')[0];
  assert.match(api, /custosCliente\.atualizarCadastro\(clienteId,mkt,conta,valorDe\)/);
});

test('portal e equipe leem sozinhos as variações da Shopee de todos os anúncios, primeiro os que mudam o sem custo', () => {
  assert.match(js, /const todas = \(st\.rows \|\| \[\]\)\.filter\(r => alvosVariacao\(r\)\.length > 0\);/);
  assert.match(js, /const primeiro = todas\.filter\(portal \? precisaLerNoPortal : precisaLerNaEquipe\);/);
  assert.match(js, /if \(portal && \(!st\.prodsPortal \|\| !st\.vendas90 \|\| st\.carregandoVendasPortal\)\) return Promise\.resolve\(\);/);
});
