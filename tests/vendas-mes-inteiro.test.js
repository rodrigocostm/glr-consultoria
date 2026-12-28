// Mês inteiro travava a tela (28/12/2026): cada pedido varria todo o catálogo e todo o cadastro de produtos.
const { test } = require('node:test'), a = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm');
const ler = f => fs.readFileSync(`${__dirname}/../js/${f}.js`, 'utf8');
const { resolve } = require('../js/product-cost-resolver');

function base() {
  const ls = {}, leituras = {};
  const ctx = { console, Intl, Date, setTimeout, localStorage: { getItem: k => { leituras[k] = (leituras[k] || 0) + 1; return ls[k] ?? null; } } };
  ctx.window = ctx; vm.createContext(ctx); vm.runInContext(ler('base-dados'), ctx);
  return { B: ctx.window.BaseDados, ls, leituras };
}

test('nome parecido é procurado no catálogo uma vez por produto, não uma vez por pedido', () => {
  const { B, leituras } = base();
  let varreduras = 0;
  const cat = new Proxy({ 'Mesa Gamer Preta Grande': 90, 'A1#1': 10, 'A1#2': 20 }, { ownKeys: t => { varreduras++; return Reflect.ownKeys(t); } });
  for (let i = 0; i < 500; i++) {
    a.equal(B.custoProdutosPedido('outro', [{ item_id: 'x', nome: 'Mesa Gamer Preta Grande Luxo', qtd: 2 }], 0, cat, 'p' + i, 1), 180);
    a.equal(B.custoProdutosPedido('outro', [{ item_id: 'A1', nome: 'Outro', qtd: 1 }], 0, cat, 'q' + i, 1), 15);
  }
  a.ok(varreduras <= 4, `varreu ${varreduras} vezes`);
  a.equal(leituras.glr_produtos, 1);
});

test('custo alterado no cadastro vale no cálculo seguinte', async () => {
  const { B, ls } = base();
  const custo = () => B.custoProdutosPedido('ml', [{ item_id: 'MLB1', qtd: 1 }], 0, {}, 'p');
  ls.glr_produtos = JSON.stringify([{ custo: 10, anuncios: [{ id: 'MLB1' }] }]);
  a.equal(custo(), 10);
  ls.glr_produtos = JSON.stringify([{ custo: 25, anuncios: [{ id: 'MLB1' }] }]);
  await null;
  a.equal(custo(), 25);
});

test('resolvedor percorre o cadastro uma vez e respeita cliente, conta e SKU', () => {
  let leituras = 0;
  const produtos = Array.from({ length: 300 }, (_, i) => ({ clienteId: i % 2, custo: i + 1, sku: 'S' + i, get anuncios() { leituras++; return [{ mkt: 'shopee', conta: 'c' + (i % 2), id: 'A' + i }]; } }));
  const r = (id, extra = {}) => resolve({ itens: [{ item_id: id, qtd: 1, ...extra }], produtos, clienteId: '1', mkt: 'shopee', contaId: 'c1' }).total;
  for (let i = 0; i < 100; i++) a.equal(r('A7'), 8);
  a.ok(leituras <= 600, `leu ${leituras} vezes`);
  a.equal(r('A8'), 0); // outro cliente
  a.equal(r('novo', { sku: 's9' }), 10); // pelo SKU
  produtos.push({ clienteId: 1, custo: 77, anuncios: [{ mkt: 'shopee', conta: 'c1', id: 'NOVO' }] });
  a.equal(r('NOVO'), 77); // produto criado depois entra
});

test('trechos da leitura cobrem o mês sem buraco nem repetição', () => {
  const src = ler('pages-vendas'), i = src.indexOf('  function _trechosDaConta'), f = src.indexOf('  let _lendoBase');
  const trechos = vm.runInNewContext(`(${src.slice(i, f).trim()})`, { Date, parseFloat });
  const ini = '2026-12-01T03:00:00.000Z', fim = '2027-01-01T03:00:00.000Z';
  const dias = {}; for (let d = 1; d <= 31; d++) dias[`2026-12-${String(d).padStart(2, '0')}`] = { pedidos: 150, cancelados: 10 };
  const t = trechos({ dias }, ini, fim);
  a.ok(t.length > 5 && t.length < 9, String(t.length));
  a.equal(t[0][0], ini); a.equal(t.at(-1)[1], fim);
  for (let k = 1; k < t.length; k++) a.equal(t[k][0], t[k - 1][1]);
  a.equal(trechos(undefined, ini, fim).length, 1); // sem resumo: uma leitura só, paginada
});
