const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const C = require('../api/_central');

const clientes = [
  { id: 11, nome: 'Zion', status: 'ativo', gestorId: 1 },
  { id: 52, nome: 'CASA D', status: 'ativo', gestorId: 2 },
  { id: 9, nome: 'Elator', status: 'inativo', gestorId: 3 },
];
const gestores = [{ id: 1, nome: 'Mateus Tancini' }, { id: 2, nome: 'Suzane' }];
const vinc = { 11: [{ external_id: 's1', marketplace: 'shopee', param_to_use: { shopId: 's1' } }], 52: [{ external_id: 'm1', marketplace: 'ml', param_to_use: { meliUserId: 'm1' } }], 9: [{ external_id: 'x', marketplace: 'shopee' }] };
const dias = (base, ads) => { const o = {}; for (let d = 1; d <= 14; d++) o[`2026-12-${String(d).padStart(2, '0')}`] = { faturamento: base, ads, pedidos: 2 }; for (let d = 1; d <= 14; d++) o[`2026-11-${String(d).padStart(2, '0')}`] = { faturamento: base / 2, ads: 0, pedidos: 1 }; return o; };

test('tarefa sem clienteId cai no cliente pelo nome no título', () => {
  const ativos = clientes.filter(c => c.status !== 'inativo');
  assert.strictEqual(C.clienteDaTarefa({ titulo: 'Zion - Estratégia para reduzir o ADS' }, ativos), '11');
  assert.strictEqual(C.clienteDaTarefa({ titulo: 'CATALAGO CASAD CRIAR' }, ativos), '52');
  assert.strictEqual(C.clienteDaTarefa({ titulo: 'Conferindo custos' }, ativos), null);
  assert.strictEqual(C.clienteDaTarefa({ titulo: 'qualquer', clienteId: 52 }, ativos), '52');
});

test('modo do agente de Ads: contrato fixo vale, senão a autonomia automática', () => {
  assert.deepStrictEqual(C.modoAdsShopee(undefined, undefined), { modo: 'executa', fixo: false });
  const suger = { ajuste: 'sugerir', pausar: 'sugerir', desfazer: 'sugerir' };
  assert.strictEqual(C.modoAdsShopee({ fixo: true, autonomia: suger }, { ajuste: { nivel: 'executar' } }).modo, 'avisa');
  assert.strictEqual(C.modoAdsShopee({ fixo: false, autonomia: suger }, { ajuste: { nivel: 'executar' }, pausar: { nivel: 'executar' }, desfazer: { nivel: 'executar' } }).modo, 'executa');
});

test('carteira: faturamento, projeção, lucro depois do Ads, alertas e risco', () => {
  const r = C.montarCarteira({
    clientes, gestores, vinc, metas: { 11: 350000, 52: 250000 }, tetos: { 11: 5, 52: 5.5 },
    resumos: [{ conta_id: 's1', dias: dias(10000, 800) }, { conta_id: 'm1', dias: dias(3000, 100) }],
    margens: [{ conta_id: 's1', marketplace: 'shopee', bruto: 140000, coberto: 130000, lucro: 14300, sem_custo: 8000, sem_custo_itens: 3, sem_liquido: 0, top_sem_custo: [{ item_id: '1', nome: 'Sapateira', valor: 6290 }] }],
    sinais: [{ conta_id: 's1', marketplace: 'shopee', itens: { 22: { n: 'Armário 6 portas', ne: 'critico', e: 1, d: 0.3, u14: 42 }, 23: { n: 'Painel', ne: 'ok', u14: 9 } } }],
    logs: [{ conta_id: 's1', titulo: 'Orçamento ajustado — Sapateira', dados: { medicao: { aplicado_dia: '2026-12-07', antes: { vendasDia: 2641.3, gastoDia: 133.7 }, depois: { vendasDia: 1971.6, gastoDia: 157.1 } } } },
      { conta_id: 's1', titulo: 'Aprovado manualmente — Reduzir orçamento — X', dados: { medicao: { aplicado_dia: '2026-12-05', lucro: 300 } } }],
    tarefas: [{ id: 1, titulo: 'Zion - Estratégia para reduzir o ADS', status: 'em_andamento', prazo: '2026-12-11' }, { id: 2, titulo: 'Zion feito', status: 'concluida' }],
    contratos: {}, autonomia: {}, pilotoDoc: { clientes: { 11: { etapas: { medicao: true, ads: true }, modo_inicial: 'avisa' } } }, pilotoEstados: {}, hoje: '2026-12-15',
  });
  assert.strictEqual(r.periodo.de, '2026-12-01'); assert.strictEqual(r.periodo.ate, '2026-12-14'); assert.strictEqual(r.periodo.dias, 14);
  assert.strictEqual(r.clientes.length, 2, 'cliente inativo fica de fora');
  const z = r.clientes.find(c => c.id === '11');
  assert.strictEqual(z.g, 'Mateus'); assert.strictEqual(z.fat, 140000); assert.strictEqual(z.ads, 11200); assert.strictEqual(z.proj, 310000);
  assert.strictEqual(z.vsAnt, 100); assert.strictEqual(z.pm, 89); assert.strictEqual(z.adsPct, 8);
  assert.strictEqual(z.mg, 11); assert.strictEqual(z.lucro, Math.round(0.11 * 140000 - 11200));
  assert.strictEqual(z.est.length, 1); assert.strictEqual(z.est[0].item, '22');
  assert.strictEqual(z.ag.n, 2); assert.strictEqual(z.ag.neq, 1); assert.strictEqual(z.ag.eq, 300);
  assert.strictEqual(z.ag.soz, Math.round(((1971.6 * 0.11 - 157.1) - (2641.3 * 0.11 - 133.7)) * 7));
  assert.strictEqual(z.modos.piloto, 'avisa');
  assert.strictEqual(z.tar.length, 1); assert.ok(z.tar[0].atr);
  assert.deepStrictEqual(z.al.map(a => a.k).sort(), ['ads', 'agente', 'custo', 'estoque', 'tarefa']);
  assert.strictEqual(z.risco, false);
  const d = r.clientes.find(c => c.id === '52');
  assert.strictEqual(d.lucro, null, 'sem custo cadastrado não inventa lucro');
  assert.strictEqual(d.pm, 37); assert.ok(d.al.some(a => a.k === 'meta')); assert.strictEqual(d.risco, true);
});

test('Central: no menu Hoje, com rota e retrato montado na rodada completa', () => {
  const nav = fs.readFileSync(path.join(__dirname, '../js/nav.js'), 'utf8'), idx = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
  const cron = fs.readFileSync(path.join(__dirname, '../api/agente-cron.js'), 'utf8');
  assert.match(nav, /paginas: \['central', 'dashboard'/);
  assert.match(idx, /data-page="central"/); assert.match(idx, /js\/pages-central\.js/);
  assert.match(cron, /atualizarCentral\(\)\.catch/); assert.match(cron, /rodada === 'central'/);
  assert.match(cron, /rpc\/glr_central_margens/);
});
