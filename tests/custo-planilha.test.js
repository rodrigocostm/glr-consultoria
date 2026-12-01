const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const CP = require('../js/custo-planilha');

const alvos = [
  { id: 'v:sku:HSAGDAGDAUJ', virtual: true, sku: 'HSAGDAGDAUJ', nome: 'Mesinha Classic', custo: 0, custoExtra: 0, anuncios: [{ sku: 'HSAGDAGDAUJ', nome: 'Mesinha Classic' }] },
  { id: '1', sku: 'RUBI-SM', nome: 'Rack Rubi', custo: 180, custoExtra: 5, anuncios: [{ sku: 'Rack Rubi São Miguel', nome: 'Rack Para Tv 60 Polegadas Canela' }] },
  { id: '2', sku: 'P1', nome: 'Mesa de Centro Pandora Redonda', custo: 0, custoExtra: 0, anuncios: [] },
  { id: '3', sku: 'P2', nome: 'Mesa de Centro Pandora Redonda', custo: 0, custoExtra: 0, anuncios: [] },
  { id: '4', sku: '', nome: 'Kit Cozinha Infantil & Cia', custo: 355, custoExtra: 0, anuncios: [] },
];

test('lê o .xlsx sem biblioteca e acha as colunas do relatório do Gestor Seller', async () => {
  const linhas = await CP.lerXlsx(fs.readFileSync(path.join(__dirname, 'fixtures/custo-planilha.xlsx')));
  assert.deepEqual(linhas[0].slice(0, 3), ['SKU Interno', 'Título', 'Custo Unitário Médio']);
  assert.equal(linhas[5][1], 'Kit Cozinha Infantil & Cia');
  assert.equal(linhas[1][2], 119);
  assert.deepEqual(CP.acharColunas(linhas[0]), { sku: 0, titulo: 1, custo: 2, extra: -1, anuncio: -1, variacao: -1 }); // ignora "Custo Ads"
});

test('casa por SKU do produto ou do anúncio, cai para o título e separa os erros', async () => {
  const linhas = await CP.lerXlsx(fs.readFileSync(path.join(__dirname, 'fixtures/custo-planilha.xlsx')));
  const { linhas: res, resumo } = CP.casar(linhas, alvos);
  const por = Object.fromEntries(res.map(r => [r.linha, r]));
  assert.equal(por[2].status, 'muda'); assert.equal(por[2].alvo.id, 'v:sku:HSAGDAGDAUJ'); assert.equal(por[2].custoAntigo, 0);
  assert.equal(por[3].status, 'muda'); assert.equal(por[3].alvo.id, '1'); assert.equal(por[3].via, 'sku'); // SKU do anúncio
  assert.equal(por[4].status, 'erro'); assert.match(por[4].motivo, /2 produtos/); // título ambíguo
  assert.equal(por[5].status, 'erro');
  assert.equal(por[6].status, 'igual'); assert.equal(por[6].via, 'titulo');
  assert.equal(por[7].status, 'erro'); assert.match(por[7].motivo, /custo/);
  assert.equal(resumo.muda, 2); assert.equal(resumo.erro, 3);
});

test('duas linhas com custos diferentes para o mesmo produto ficam de fora; iguais contam uma vez', () => {
  const cab = ['sku', 'custo'];
  const r = CP.casar([cab, ['P1', '10'], ['p1', '12']], alvos).linhas;
  assert.ok(r.every(x => x.status === 'erro'));
  const r2 = CP.casar([cab, ['P1', '10'], ['p1', '10,00']], alvos).linhas;
  assert.deepEqual(r2.map(x => x.status), ['muda', 'repetida']);
});

test('CSV com ; aspas e vírgula decimal', () => {
  const l = CP.lerCsv('﻿sku;nome;custo\n"A;1";"Mesa ""X""";1.234,50\n');
  assert.deepEqual(l, [['sku', 'nome', 'custo'], ['A;1', 'Mesa "X"', '1.234,50']]);
  assert.equal(CP.num('1.234,50'), 1234.5);
  assert.equal(CP.casar([['titulo'], ['x']], alvos).erro.includes('custo'), true);
});

test('SKU repetido em contas diferentes casa pelo anúncio; variação recebe custo próprio', () => {
  const alvos = [{ id: 1, sku: 'A', nome: 'Mesa', custo: 0, anuncios: [{ id: '111', sku: 'A', nome: 'Mesa' }] },
    { id: 2, sku: 'A', nome: 'Mesa', custo: 50, anuncios: [{ id: '222', sku: 'A', nome: 'Mesa' }], custosVariacao: { '222#9': 40 } }];
  const r = CP.casar([['tipo', 'conta', 'sku', 'titulo', 'variacao', 'anuncio', 'codigo da variacao', 'custo', 'custo extra'],
    ['produto', 'Loja 1', 'A', 'Mesa', '', 'shopee:111', '', '100', ''],
    ['produto', 'Loja 2', 'A', 'Mesa', '', 'shopee:222', '', '60', ''],
    ['variacao', 'Loja 2', 'A', 'Mesa', 'Preto', 'shopee:222', '222#9', '45', ''],
    ['variacao', 'Loja 2', 'A', 'Mesa', 'Branco', 'shopee:222', '222#8', '', '']], alvos);
  assert.deepEqual(r.linhas.map(x => [x.status, x.alvo && x.alvo.id, x.chaveVar || null, x.custo]), [['muda', 1, null, 100], ['muda', 2, null, 60], ['muda', 2, '222#9', 45]]);
});
