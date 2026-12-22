const test = require('node:test'), assert = require('node:assert/strict');
const P = require('../api/_portal-cliente.js'), A = require('../api/_push-audience.js'), { relatoriosSemanais } = require('../api/_relatorio.js');
const portais = [{ clienteId: 1, contaIds: ['10', '20'], email: 'a@x.com' }, { clienteId: 1, contaIds: ['10'], email: 'b@x.com' }, { clienteId: 2, contaIds: ['30'], ativo: false }];

test('cliente com dois acessos: só as lojas que os dois enxergam; acesso desligado não recebe nada', () => {
  const m = P.contasPorCliente(portais);
  assert.deepEqual([...m.get('1')], ['10']);
  assert.equal(m.has('2'), false);
});
test('status diz o que falta sem texto técnico nem dado interno', () => {
  const s = P.status({ contas: [{ mkt: 'shopee', id: '10', ext: '10' }, { mkt: 'ml', id: '20', ext: '20' }], conexoes: { a: { id: '10', nome: 'Loja A', status: 'erro', acao: 'desvinculada da Tiops', erro: 'Partner and shop has no linked.' }, b: { id: '20', nome: 'Loja B', status: 'ads' } },
    onboarding: { passos: [{ id: 'saldo', ok: false }, { id: 'custos', ok: false, detalhe: '40% do faturamento' }, { id: 'comissao', ok: false, detalhe: 'sem modelo' }, { id: 'gestor', ok: false }] }, semCusto: 3 });
  assert.deepEqual(s.passos.filter(p => !p.ok).map(p => p.id), ['conexao', 'ads', 'saldo', 'custos']);
  assert.equal(s.pendentes, 4);
  assert.match(s.passos.find(p => p.id === 'custos').texto, /3 produtos venderam sem custo/);
  assert.doesNotMatch(JSON.stringify(s), /tiops|linked|comiss|gestor/i);
});
test('relatórios guardam 12 semanas e a semana refeita substitui a antiga', () => {
  const ant = Array.from({ length: 12 }, (_, i) => ({ semana_de: `2026-09-${String(28 - i).padStart(2, '0')}`, texto: 'x' }));
  const l = P.juntarRelatorios(ant, { semana_de: '2026-09-28', texto: 'novo' });
  assert.equal(l.length, 12); assert.equal(l[0].texto, 'novo');
  assert.equal(P.juntarRelatorios(ant, { semana_de: '2026-10-05' }).length, 12);
});
test('aviso do relatório só vai para o acesso dono das lojas', () => {
  const agora = Date.parse('2026-12-28T12:00:00Z'), linhas = [{ cliente_id: '1', dados: [{ em: agora - 1000, semana_de: '2026-12-21', semana_ate: '2026-12-27' }] }, { cliente_id: '2', dados: [{ em: agora, semana_de: '2026-12-21', semana_ate: '2026-12-27' }] }];
  const ev = P.eventosRelatorio(linhas, portais, agora);
  assert.equal(ev.length, 1);
  const prefs = A.preferenciasPush({}, 'portal');
  assert.equal(A.autorizadoPush({ tipo: 'portal', contas: ['10'] }, prefs, ev[0]), true);
  assert.equal(A.autorizadoPush({ tipo: 'portal', contas: ['30'] }, prefs, ev[0]), false);
  assert.equal(P.eventosRelatorio(linhas, portais, agora + 72 * 3600e3).length, 0);
});
test('relatório do portal: parte das lojas recebe só a sua parte e meta só com o módulo liberado', async () => {
  const dias = {}; for (let i = 0; i < 40; i++) dias[new Date(Date.now() - i * 864e5).toISOString().slice(0, 10)] = { faturamento: 100, pedidos: 1, ads: 0 };
  const grava = [];
  const lerStorage = async k => ({ glr_clientes: [{ id: 1, nome: 'Loja' }], glr_mc_vinculos: { 1: [{ marketplace: 'shopee', external_id: '10' }, { marketplace: 'shopee', external_id: '20' }] }, glr_metas: { 1: 99999 }, glr_portal_configs: [{ clienteId: 1, contaIds: ['10'] }] })[k] || null;
  const sbSelect = async (t, q) => t === 'glr_sync_estado' && q.includes('recurso=eq.resumo') ? [{ marketplace: 'shopee', conta_id: '10', dias }, { marketplace: 'shopee', conta_id: '20', dias }] : [];
  const r = await relatoriosSemanais({ sbSelect, lerStorage, sbUpsert: async (t, row) => grava.push([t, row]) });
  assert.equal(r.no_portal, 1);
  const equipe = grava.find(g => g[0] === 'glr_sync_estado')[1].cursor, portal = grava.find(g => g[0] === 'glr_portal_publicado')[1].dados[0];
  assert.equal(equipe.numeros.total.fat, 1400); assert.equal(portal.fat, 700);
  assert.match(equipe.texto, /meta/); assert.doesNotMatch(portal.texto, /meta|Projeção/);
});
test('o banco aceita toda coleção que o servidor publica no portal', () => {
  const fs = require('node:fs'), raiz = require('node:path').join(__dirname, '..');
  const sql = fs.readFileSync(raiz + '/supabase-portal-publicado.sql', 'utf8'), codigo = fs.readFileSync(raiz + '/api/_portal-cliente.js', 'utf8');
  const aceitas = [...sql.match(/check \(colecao in \(([^)]*)\)/)[1].matchAll(/'(\w+)'/g)].map(m => m[1]).sort();
  const gravadas = [...new Set([...codigo.matchAll(/sbUpsert\('glr_portal_publicado', \{ cliente_id: cid, colecao: '(\w+)'/g)].map(m => m[1]))].sort();
  assert.deepEqual(gravadas, aceitas);
});
