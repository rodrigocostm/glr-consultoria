const test = require('node:test'), assert = require('node:assert');
const R = require('../js/radar-concorrencia');
const fs = require('fs');

test('curva A: até 80% da receita, máx. 5, só com 3+ unidades', () => {
  const itens = { A: { n: 'a', p: 100, u30: 50 }, B: { n: 'b', p: 100, u30: 30 }, C: { n: 'c', p: 100, u30: 15 }, D: { n: 'd', p: 1000, u30: 2 }, E: { n: 'e', p: 10, u30: 5 } };
  const l = R.curvaA(itens);
  assert.deepStrictEqual(l.map(x => x.id), ['A', 'B', 'C']); // A+B = 69% da receita total (D conta no total)
  assert.strictEqual(R.curvaA({}).length, 0);
});

const destaques = [1, 2, 3, 4, 5, 6].map(i => ({ pos: i, id: 'MLB' + i, tipo: 'PRODUCT', preco: 100 + i * 2 }));
const em = '2026-11-29T07:00:00.000Z';

test('preço acima da mediana dos líderes vira achado com fonte e data', () => {
  const r = R.analisar({ produto: { id: 'MLB9', titulo: 'Armário aéreo cozinha 3 portas', preco: 140 }, categoria: { id: 'MLB1', nome: 'Armários' }, destaques, consultado_em: em });
  const a = r.achados.find(x => x.tipo === 'preco_acima');
  assert.ok(a); assert.strictEqual(r.mediana_lideres, 107);
  assert.match(a.fonte, /Tiops/); assert.match(a.texto, /29\/11\/2026/); assert.strictEqual(a.consultado_em, em);
});

test('sem 5 líderes com preço, não compara preço (não inventa)', () => {
  const r = R.analisar({ produto: { id: 'X', titulo: 't', preco: 999 }, destaques: destaques.slice(0, 4), consultado_em: em });
  assert.strictEqual(r.mediana_lideres, null);
  assert.ok(!r.achados.some(a => a.tipo === 'preco_acima'));
});

test('no top 20 pelo produto de catálogo: só registra a posição, sem preço acima', () => {
  const r = R.analisar({ produto: { id: 'MLB9', catalog_product_id: 'MLB3', titulo: 't', preco: 999 }, destaques, consultado_em: em });
  assert.strictEqual(r.posicao, 3);
  assert.deepStrictEqual(r.achados.map(a => a.tipo), ['no_top']);
});

test('termo em alta: ligado ao título e com palavra nova', () => {
  const t = R.termosEmAlta('Armário Aéreo Bela 3 Portas Cozinha', { crescendo: [{ termo: 'armario aereo grande' }, { termo: 'suporte para cooktop' }, { termo: 'armario aereo cozinha' }], receita: [] });
  assert.deepStrictEqual(t.map(x => x.termo), ['armario aereo grande']);
});

test('Caixa: no máximo 2 por conta, um por produto, preço primeiro, no_top fica fora', () => {
  const p1 = R.analisar({ produto: { id: 'A', titulo: 'armario aereo cozinha', preco: 200, receita30: 10 }, destaques, trends: { crescendo: [{ termo: 'armario aereo grande' }] }, consultado_em: em });
  const p2 = R.analisar({ produto: { id: 'B', titulo: 'armario aereo cozinha', preco: 100, receita30: 50 }, destaques, trends: { crescendo: [{ termo: 'armario aereo grande' }] }, consultado_em: em });
  const p3 = R.analisar({ produto: { id: 'MLB1', titulo: 'x', preco: 1 }, destaques, consultado_em: em });
  const c = R.paraCaixa([p1, p2, p3]);
  assert.strictEqual(c.length, 2);
  assert.deepStrictEqual(c.map(x => [x.item_id, x.tipo]), [['A', 'preco_acima'], ['B', 'termo_em_alta']]);
  assert.ok(c.every(x => /Fonte:/.test(x.explicacao) && x.consultado_em === em));
});

test('servidor só lê: nenhuma ação de escrita no marketplace', () => {
  const src = fs.readFileSync(require.resolve('../api/_concorrencia.js'), 'utf8');
  const acoes = [...src.matchAll(/await t\('([a-z_]+)'/g)].map(m => m[1]);
  assert.deepStrictEqual([...new Set(acoes)].sort(), ['get_item', 'ml_highlights', 'ml_trends', 'raw_read']);
  assert.ok(!/raw_write|update_item|update_price/.test(src));
});
