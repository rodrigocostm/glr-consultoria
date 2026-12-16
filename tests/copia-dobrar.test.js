const { test } = require('node:test');
const assert = require('node:assert/strict');
global.window = global;
require('../js/copia-anuncios.js');
const fs = require('fs');

test('dobrar no ML troca Clássico e Premium', () => {
  assert.equal(GLRCopia.tipoOposto('gold_special'), 'gold_pro');
  assert.equal(GLRCopia.tipoOposto('gold_pro'), 'gold_special');
  assert.equal(GLRCopia.tipoOposto(undefined), 'gold_pro');
});
test('mesma conta só é liberada no Mercado Livre', () => {
  const src = fs.readFileSync(require.resolve('../js/pages-copiar-anuncios.js'), 'utf8');
  assert.match(src, /dobra = eu && c\.mkt === 'ml', off = eu && !dobra/);
  assert.match(src, /!\(d\.mkt === o\.mkt && d\.conta === o\.id\) \|\| o\.mkt === 'ml'/);
});
