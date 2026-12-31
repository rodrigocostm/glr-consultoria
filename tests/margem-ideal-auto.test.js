// Margem ideal automática: cálculo pelo histórico, política efetiva e ligação do automático.
const test = require('node:test'), assert = require('node:assert/strict');
const MI = require('../api/_margem-ideal-auto'), P = require('../api/_executor-politica');

const loja = itens => ({ itens });
const pol = (x = {}) => ({ cliente_id: '11', cliente_nome: 'Zion', ativo: true, dry_run: true, kill_switch: false, margem_ideal_pct: null, margem_minima_pct: 8, variacao_preco_max_pct: 8, desconto_max_pct: 15, variacao_ads_max_pct: 20, acoes_dia_max: 25, agentes: P.IDS, ...x });

test('calcular: margem antes do ADS ponderada pela venda menos o ADS, entre a mínima e 15%', () => {
  // venda 100×10=1000 com m 20 e 50×20=1000 com m 10 → antes 15; ADS 50/1000 = 5 → depois 10
  const itens = [loja({ a: { c: 40, m: 20, p: 100, u30: 10 }, b: { c: 30, m: 10, p: 50, u30: 20 } })];
  const r = MI.calcular({ itensPorLoja: itens, gasto: 50, venda: 1000, margemMin: 8 });
  assert.equal(r.ideal, 10); assert.equal(r.base.margem_antes, 15); assert.equal(r.base.tacos, 5); assert.equal(r.base.margem_pos, 10); assert.equal(r.base.cobertura, 100);
  assert.equal(MI.calcular({ itensPorLoja: itens, gasto: 200, venda: 1000, margemMin: 8 }).ideal, 8, 'abaixo da mínima fica na mínima');
  assert.equal(MI.calcular({ itensPorLoja: itens, gasto: 0, venda: 1000, margemMin: 3 }).ideal, 15, 'teto de 15%');
  assert.equal(MI.calcular({ itensPorLoja: itens, gasto: 0, venda: 1000, margemMin: 20 }).ideal, 20, 'mínima acima do teto vence');
});

test('calcular: sem custo, pouca cobertura ou ADS sem venda não inventa margem', () => {
  assert.equal(MI.calcular({ itensPorLoja: [loja({ a: { c: 0, m: 20, p: 100, u30: 10 } })], gasto: 0, venda: 1000 }).ideal, null);
  const pouca = MI.calcular({ itensPorLoja: [loja({ a: { c: 40, m: 20, p: 100, u30: 1 }, b: { p: 100, u30: 9 } })], gasto: 0, venda: 1000 });
  assert.equal(pouca.ideal, null); assert.match(pouca.motivo, /10% da venda/);
  assert.equal(MI.calcular({ itensPorLoja: [loja({ a: { c: 40, m: 20, p: 100, u30: 10 } })], gasto: 50, venda: 0 }).ideal, null);
});

test('efetiva: a do gestor vale primeiro; sem ela, a automática, nunca abaixo da mínima', () => {
  assert.equal(P.efetiva(pol({ margem_ideal_pct: 7, margem_ideal_auto_pct: 12 })).margem_ideal_pct, 7);
  assert.equal(P.efetiva(pol({ margem_ideal_pct: 7, margem_ideal_auto_pct: 12 })).margem_ideal_origem, 'gestor');
  const a = P.efetiva(pol({ margem_ideal_auto_pct: 12 }));
  assert.equal(a.margem_ideal_pct, 12); assert.equal(a.margem_ideal_origem, 'automatica'); assert.equal(a.margem_ideal_manual_pct, null);
  assert.equal(P.efetiva(pol({ margem_ideal_auto_pct: 6, margem_minima_pct: 9 })).margem_ideal_pct, 9);
  assert.equal(P.efetiva(pol()).margem_ideal_pct, null);
  assert.equal(P.efetiva(a), a, 'não soma duas vezes');
});

test('validar: automática libera o automático, mas não entra na conta de ideal menor que a mínima', () => {
  const comAuto = P.efetiva(pol({ margem_ideal_auto_pct: 10 }));
  assert.deepEqual(P.validar({ dry_run: false }, comAuto).patch, { dry_run: false });
  assert.match(P.validar({ dry_run: false }, P.efetiva(pol())).erro, /cálculo automático/);
  assert.deepEqual(P.validar({ margem_minima_pct: 12 }, comAuto).patch, { margem_minima_pct: 12 }, 'mínima acima da automática não dá erro');
  assert.match(P.validar({ margem_ideal_pct: 5 }, comAuto).erro, /menor que a mínima/);
  assert.equal(P.patchDoLote(P.modelo(), P.efetiva(pol({ margem_ideal_auto_pct: 5, margem_minima_pct: 3 }))).margem_minima_pct, 8, 'lote não trata a automática como combinada');
});

test('classificar: cliente no automático com só a margem automática executa', () => {
  const a = { agente: 'preco', tipo: 'subir_preco', antes: { valor: 100 }, depois: { valor: 105, margem: 12 } };
  assert.equal(P.classificar(P.efetiva(pol({ dry_run: false, margem_ideal_auto_pct: 10 })), a).status, 'pendente');
  assert.equal(P.classificar(P.efetiva(pol({ dry_run: true, margem_ideal_auto_pct: 10 })), a).status, 'dry_run');
});

test('atualizar: grava só a automática dos vencidos e nunca a do gestor', async () => {
  const agora = Date.parse('2026-12-31T12:00:00Z'), gravados = [];
  const tabelas = {
    glr_sync_estado: [{ marketplace: 'shopee', conta_id: '1', cursor: { itens: { a: { c: 40, m: 20, p: 100, u30: 10 } } } }],
    glr_ads_diario: [{ gasto: 50 }], glr_pedidos: [{ valor_bruto: 1000 }],
  };
  const h = { agora: () => agora, sbSelect: async t => tabelas[t] || [], mudar: async (t, f, patch) => { gravados.push({ t, f, patch }); return [patch]; } };
  const base = { de: id => ({ contas: [{ mkt: 'shopee', id: '1' }, { mkt: 'tiktok', id: 'x' }] }) };
  const pols = [pol({ cliente_id: '11' }), pol({ cliente_id: '12', margem_ideal_pct: 7, margem_ideal_auto_em: new Date(agora - 864e5).toISOString() })];
  const r = await MI.atualizar(h, pols, base);
  assert.deepEqual(r.map(x => [x.cliente_id, x.ideal]), [['11', 15]]);
  assert.equal(gravados.length, 1); assert.equal(gravados[0].t, 'glr_cliente_politica');
  assert.deepEqual(Object.keys(gravados[0].patch).sort(), ['margem_ideal_auto_base', 'margem_ideal_auto_em', 'margem_ideal_auto_pct']);
  assert.ok(!MI.vencida(pols[0], agora)); assert.ok(MI.vencida(pols[0], agora + 8 * 864e5));
});
