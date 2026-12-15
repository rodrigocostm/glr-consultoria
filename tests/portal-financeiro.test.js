// Financeiro liberado no portal (dez/2026): a tela chamava consultas que o portal não tem
// (busca direta no marketplace, afiliados de todas as lojas, dados bancários e carteira),
// e quebrava. Agora usa só a base, a carteira só da própria loja e nada de afiliados/payout.
const { test } = require('node:test'); const assert = require('node:assert/strict');
const fs = require('node:fs');
const fin = fs.readFileSync('js/pages-financeiro.js', 'utf8');
test('portal lê só a base e avisa a loja que ainda carrega', () => {
  assert.match(fin, /if \(window\._portalConfig\) contasParaBuscar = \[\];/);
  assert.match(fin, /ainda carregando o histórico/);
});
test('portal não busca afiliados (relatório de todas as lojas) nem dados bancários', () => {
  assert.match(fin, /if \(!window\._portalConfig\) try \{\s*console\.log\('\[Afiliados\]/);
  assert.match(fin, /for \(const conta of \(window\._portalConfig \? \[\] : contasSelecionadas\)\)/);
});
test('carteira Shopee liberada ao portal só para a loja dele', async () => {
  const api = fs.readFileSync('api/mcp.js', 'utf8');
  assert.match(api, /'shopee_get_wallet_transactions', \/\/ Financeiro do portal/);
  // a conta da consulta continua conferida para toda ação do portal
  assert.match(api, /if \(contas\.some\(c => !contasPermitidas\.has\(c\)\)\) return res\.status\(403\)/);
});
