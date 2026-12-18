// 18/12/2026: no celular as telas calculavam todas as vendas como sem custo porque o catálogo de custos
// e o cadastro de produtos não estavam no navegador. Vendas confere e busca os dois direto no banco.
const { test } = require('node:test'); const assert = require('node:assert/strict'); const fs = require('node:fs');
test('Vendas confere se custos e produtos estão carregados antes de calcular', () => {
  const v = fs.readFileSync('js/pages-vendas.js', 'utf8'), s = fs.readFileSync('js/supabase-init.js', 'utf8');
  assert.match(v, /if \(!portal && window\.glrGarantirCustos\) window\.glrGarantirCustos\(\)\.then\(ok => \{ if \(ok && vigente\(\)\) renderLista\(\); \}\);/);
  assert.match(s, /const faltam = \['glr_vendas_custo_catalogo', 'glr_produtos'\]\.filter\(vazio\);/);
  assert.match(s, /return faltam\.every\(k => !vazio\(k\)\);/);
});
