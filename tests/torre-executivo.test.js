const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const T = require('../js/pages-torre.js'), E = require('../js/pages-executivo.js'), C = require('../js/chamados.js');
const ler = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const agora = Date.parse('2026-12-22T15:00:00Z'), ha = d => new Date(agora - d * 864e5).toISOString();
const clientes = [{ id: 1, nome: 'A', gestorId: 5 }, { id: 2, nome: 'B', gestorId: 5 }, { id: 3, nome: 'C', gestorId: 77 }, { id: 4, nome: 'D', gestorId: 7 }];

test('última ação junta agente, equipe, chamado e fila; agendamento e resolução do sistema não contam', () => {
  const u = T.ultimasAcoes({ clientes, vinculos: { 1: [{ param_to_use: { shopId: 900 } }, { external_id: '901' }] }, agora,
    agentes: [{ conta_id: '900', ultima: ha(3) }, { conta_id: '901', ultima: ha(20) }],
    acoes: [{ cliente: 'b', data: '2026-12-10' }, { clienteId: 2, data: '2026-12-30' }], chamados: [{ cliente_id: '3', status: 'resolvido', resolvido_em: ha(1) }],
    fila: [{ cliente_id: '4', status: 'resolvida', fechada_por: 'sistema', fechada_em: ha(1) }] });
  assert.deepEqual(u.map(x => [x.id, x.dias, x.semAjuste]), [['1', 3, 1], ['2', 12, 0], ['3', 1, 0], ['4', null, 0]]);
});
test('por gestor: prazo, fila, tarefas vencidas e clientes parados caem no dono certo', () => {
  const ultimas = [{ id: '1', gestorId: 5, dias: 3 }, { id: '2', gestorId: 5, dias: 12 }, { id: '3', gestorId: 77, dias: 1 }, { id: '4', gestorId: 7, dias: null }];
  const ls = T.porGestor({ gestores: [{ id: 5, nome: 'Luis Fernando' }, { id: 7, nome: 'Gabriel' }, { id: 8, nome: 'Sem Carteira' }], clientes, agora, Chamados: C, ultimas,
    chamados: [{ cliente_id: '1', status: 'aberto', prazo: ha(1) }, { cliente_id: '2', status: 'resolvido', prazo: ha(1), resolvido_em: ha(2) }],
    fila: [{ cliente_id: '1', setor: 'tecnico', status: 'aberta', topo: true }, { cliente_id: '1', setor: 'comercial', status: 'aberta' }, { cliente_id: '2', setor: 'tecnico', status: 'resolvida', fechada_por: 'a@x', fechada_em: ha(0.1) }, { cliente_id: '2', setor: 'tecnico', status: 'resolvida', fechada_por: 'a@x', fechada_em: ha(2) }],
    tarefas: [{ responsavel: 'Gabriel', clienteId: 1, status: 'pendente', prazo: '2026-12-01' }, { responsavel: '', clienteId: 1, status: 'pendente', prazo: '2026-12-01' }, { responsavel: 'Luis', status: 'concluida', prazo: '2026-12-01' }] });
  assert.deepEqual(ls.map(g => g.nome), ['Luis Fernando', 'Gabriel', 'Sem gestor']);
  const [l, g] = ls; assert.deepEqual([l.clientes, l.sla, l.abertos, l.atrasados, l.fila, l.topo, l.resolvidas, l.tarefas, l.parados], [2, 100, 1, 1, 1, 1, 1, 1, 1]);
  assert.deepEqual([g.tarefas, g.parados], [1, 1]);
});
test('execução autônoma aceita os números em texto que o banco devolve', () => {
  assert.equal(T.autonomia([{ sozinho: '60', pessoa: '20' }, { sozinho: 20, pessoa: 0 }]).pct, 80);
  assert.equal(T.autonomia([]).pct, null);
});
test('margem: apurada, estimada na parte com custo e sem número quando falta metade dos pedidos', () => {
  assert.deepEqual(E.margem({ lucro: 500, mgPos: 5 }), { pct: 5, valor: 500, tipo: 'apurada', cob: 100 });
  const e = E.margem({ lucro: null, semCusto: 200, apuracao: { bruto: 1000, ads: 100, antesAds: 150, antesAdsEstimado: 90, pedidos: 10, cobertos: 5, estimados: 3 } });
  assert.deepEqual([e.tipo, e.valor, e.pct, e.cob], ['estimada', 160, 20, 80]);
  assert.equal(E.margem({ apuracao: { bruto: 1000, pedidos: 10, cobertos: 2, estimados: 1, antesAds: 900 } }).pct, null);
  assert.equal(E.margem(undefined).tipo, 'sem');
});
test('receita usa a mesma conta da Rentabilidade e só compara loja com os dois períodos', () => {
  const ctx = { console, window: {}, setTimeout: () => 0, clearTimeout() {}, localStorage: { getItem: () => null }, GLR: { contaGeraComissao: c => !c.fora, vendasComissao: (c, u) => u, comissao: { temComissao: c => c.v > 0, estimar: (c, n) => (c.fixo || 0) + Math.round(n) * c.v } } };
  vm.runInNewContext(ler('js/base-dados.js'), ctx); const BD = ctx.window.BaseDados;
  const dia = (n) => ({ faturamento: 100, pedidos: n, unidades: n }), info = (desde, dias) => ({ historicoAte: Date.parse(desde) / 1000, resumoEm: 'x', dias });
  const base = { 'shopee:900': info('2026-01-01', { '2026-12-10': dia(10), '2026-11-05': dia(5) }), 'ml:7': info('2026-11-20', { '2026-12-10': dia(4) }), 'shopee:902': info('2026-01-01', { '2026-12-10': dia(100) }) };
  const janelas = E.janelas(agora); assert.deepEqual(JSON.parse(JSON.stringify(janelas)), { agora: ['2026-11-22', '2026-12-21'], antes: ['2026-10-23', '2026-11-21'] });
  const ct = (marketplace, id, o) => ({ marketplace, external_id: id, ...o });
  const r = E.receita({ clientes: [{ id: 1, v: 2 }, { id: 2, v: 3 }, { id: 3, v: 1, fixo: 1500 }, { id: 4, v: 0 }], vinculos: { 1: [ct('shopee', '900'), ct('shopee', '902', { fora: true })], 2: [ct('meli', '7')], 3: [ct('tiktok', '5')] }, base,
    comissao: BD.comissaoCliente, janelas, temComissao: c => c.v > 0, minimo: c => c.fixo || 0 });
  assert.equal(r.total, 20 + 12 + 1500); assert.deepEqual([r.semBase, r.semContrato, r.varAgora, r.varAntes, r.varPct], [1, 1, 20, 10, 100]);
});
test('capacidade: vazio não vira gestor e o que falta para 300', () => {
  const c = E.capacidade([{ gestorId: 5 }, { gestorId: 5 }, { gestorId: 99 }, {}], [{ id: 5, nome: 'L' }, { id: 6, nome: 'M' }]);
  assert.deepEqual([c.total, c.faltam, c.gestores.length, c.gestores[0].n, c.semGestor], [4, 296, 1, 2, 2]);
});
test('telas novas estão no menu, no título e a soma do banco é só leitura', () => {
  const sql = ler('supabase-torre.sql'); assert.match(sql, /security invoker/); assert.doesNotMatch(sql, /^\s*(insert|update|delete|drop)\b/im);
  for (const p of ['torre-controle', 'painel-executivo']) { assert.match(ler('js/router.js'), new RegExp(`'${p}':`)); assert.match(ler('index.html'), new RegExp(`data-page="${p}"`)); }
});
