const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const src = fs.readFileSync(require.resolve('../js/pages-vendas.js'), 'utf8');
const ini = src.indexOf('function renderDashboard()');
const fim = src.indexOf('function kpiCard(', ini);
const dash = src.slice(ini, fim);

test('cards de ADS e Lucro Depois ADS ficam antes do gráfico, logo depois dos cards de cima', () => {
  const grid = dash.indexOf('id="dash-kpi-grid"');
  const ads = dash.indexOf('id="dashboard-ads"');
  const lucro = dash.indexOf('id="dashboard-lucro-ads"');
  const grafico = dash.indexOf('id="vg-canvas"');
  for (const [nome, i] of Object.entries({ grid, ads, lucro, grafico })) assert.ok(i > 0, `${nome} não encontrado`);
  assert.ok(grid < ads && ads < lucro && lucro < grafico, 'ordem: cards de cima, ADS, Lucro Depois ADS, gráfico');
  assert.equal(dash.split('id="dashboard-ads"').length, 2, 'card de ADS aparece uma vez só');
  assert.equal(dash.split('id="dashboard-lucro-ads-pct"').length, 2, 'margem pós-ADS aparece uma vez só');
});

test('cards de ADS ficam fora do grid que atualizarKpiCards reescreve', () => {
  const abre = dash.indexOf('id="dash-kpi-grid"');
  const fecha = dash.indexOf('</div>\n\n', abre); // fim do grid de cima
  const ads = dash.indexOf('id="dashboard-ads"');
  assert.ok(fecha > abre && ads > fecha, 'ADS não pode estar dentro de #dash-kpi-grid');
  const atualizar = src.slice(src.indexOf('function atualizarKpiCards()'), src.indexOf('async function renderMarketplaceComparison'));
  assert.doesNotMatch(atualizar, /dashboard-ads|dashboard-lucro-ads/);
});

test('Visitas, Pedidos e Faturamento Total continuam depois do gráfico', () => {
  const grafico = dash.indexOf('id="vg-canvas"');
  for (const id of ['card-visitas', 'card-vendas', 'card-fat']) assert.ok(dash.indexOf(`id="${id}"`) > grafico, id);
});

test('index.html carrega a versão nova da tela de Vendas', () => {
  const idx = fs.readFileSync(require.resolve('../index.html'), 'utf8');
  // versão igual ou mais nova que a dos cards de ADS no topo (14/12/2026)
  const v = idx.match(/js\/pages-vendas\.js\?v=(\d{8})/)?.[1];
  assert.ok(v && v >= '20261214', `versão de pages-vendas.js: ${v}`);
});
