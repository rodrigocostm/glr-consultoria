// 18/12/2026: no celular o Dashboard de Vendas calculava todas as vendas como sem custo porque o catálogo
// de custos e o cadastro de produtos não estavam certos no navegador. Vendas lê os dois do banco e essa
// cópia passa a valer na aba.
const { test } = require('node:test'); const assert = require('node:assert/strict'); const fs = require('node:fs');
test('Vendas lê custos e produtos do banco e essa cópia vale na aba', () => {
  const v = fs.readFileSync('js/pages-vendas.js', 'utf8'), s = fs.readFileSync('js/supabase-init.js', 'utf8');
  assert.match(v, /if \(!portal && window\.glrGarantirCustos\) window\.glrGarantirCustos\(\)\.then\(ok => \{ if \(ok && vigente\(\)\) renderLista\(\); \}\);/);
  assert.match(s, /const chaves = \['glr_vendas_custo_catalogo', 'glr_produtos'\];/);
  assert.match(s, /if \(Object\.prototype\.hasOwnProperty\.call\(_reservaCustos, k\)\) return _reservaCustos\[k\];/);
  assert.match(s, /if \(Object\.prototype\.hasOwnProperty\.call\(_reservaCustos, k\)\) _reservaCustos\[k\] = String\(v\);/);
});
