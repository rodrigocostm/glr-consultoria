const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { montarHTML } = require('../js/dre-pdf.js');

const L = (nome, tipo, vs) => ({ nome, tipo, vs, tot: vs.reduce((a, b) => a + (b || 0), 0) });
function matriz() {
  const linhas = [L('Faturamento', 'receita', [1000, 500]), L('Produtos', 'custo', [600, 700]), L('Juros', 'custo', [0, null])];
  const res = [400, -200];
  linhas.push(L('Resultado', 'resultado', res));
  return { contas: ['Loja ML', 'Loja Shopee'], linhas, fat: [1000, 500], fatTot: 1500, pv: [10, 5], ads: [0, 50] };
}

test('uma página por conta e o consolidado, com logo, cliente e período', () => {
  const h = montarHTML({ cliente: 'Cliente <X>', mesNome: 'Dezembro', ano: 2026, dias: 31, M: matriz(), logoUrl: 'https://x/img/logo-glr-branco.png', geradoEm: new Date('2027-01-01T21:00:00Z') });
  assert.strictEqual((h.match(/<section class="dre">/g) || []).length, 3);
  assert.match(h, /<img src="https:\/\/x\/img\/logo-glr-branco.png"/);
  assert.match(h, /Cliente &lt;X&gt;/);
  assert.match(h, /Dezembro de 2026 · 31 dias/);
  assert.match(h, /Consolidado Geral/);
  assert.match(h, /Gerado em 01\/01\/2027 às 18:00/);
  assert.match(h, /break-before: page/);
  assert.match(h, /break-inside: avoid/);
});

test('resultado verde quando positivo e vermelho quando negativo', () => {
  const h = montarHTML({ cliente: 'C', mesNome: 'Dezembro', ano: 2026, dias: 31, M: matriz() });
  const [, c1, c2, cons] = h.split('<section class="dre">');
  assert.match(c1, /tr class="res pos"/);
  assert.match(c2, /tr class="res neg"/);
  assert.match(cons, /tr class="res pos"/); // 400 - 200
  assert.match(c1, /R\$ 400,00/);
  assert.doesNotMatch(c2, />Juros</); // linha oculta na conta (null) não aparece
});

test('layout sem flex (o Safari do iPhone cortava o Resultado na borda)', () => {
  const h = montarHTML({ cliente: 'C', mesNome: 'Dezembro', ano: 2026, dias: 31, M: matriz() });
  assert.doesNotMatch(h, /display:\s*flex/);
});

test('a tela DRE usa o gerador novo e o index carrega os dois arquivos', () => {
  const raiz = path.join(__dirname, '..');
  const dre = fs.readFileSync(path.join(raiz, 'js/pages-dre.js'), 'utf8');
  const idx = fs.readFileSync(path.join(raiz, 'index.html'), 'utf8');
  assert.match(dre, /GLRDrePdf\.montarHTML/);
  assert.match(dre, /logo-glr-branco\.png/);
  assert.ok(idx.indexOf('js/dre-pdf.js') > 0 && idx.indexOf('js/dre-pdf.js') < idx.indexOf('js/pages-dre.js'));
});
