const test = require('node:test');
const a = require('node:assert/strict');
const F = require('../api/_fila-unica');
const C = require('../api/_central');
const S = require('../js/score-contas.js');

const AGORA = Date.parse('2026-12-22T12:00:00Z');
const cli = (o = {}) => ({ id: '11', nome: 'Zion', g: 'Mateus', gestorId: 1, fat: 100000, mg: null, contas: [{ id: 's1', mp: 'shopee' }, { id: 'm1', mp: 'ml' }], al: [], nEst: 0, est: [], ...o });
const montar = (c, extra = {}) => F.montar({ carteira: { clientes: [].concat(c) }, gestores: [{ id: 1, nome: 'Mateus Tancini' }], agora: AGORA, ...extra });
const log = (id, dados, titulo = 'Sugestão de subir ROAS', conta = 's1') => ({ id, conta_id: conta, titulo, dados });

test('queda e meta viram uma exceção só, em lucro por mês', () => {
  const [i, ...resto] = montar(cli({ al: [{ k: 'queda', v: 20000, semana: -30 }, { k: 'meta', v: 30000, pm: 70 }] }));
  a.equal(resto.length, 0);
  a.equal(i.chave, 'vendas:11'); a.equal(i.setor, 'tecnico'); a.equal(i.gestor_nome, 'Mateus Tancini');
  a.equal(i.impacto, 8600); // 20.000 × 4,3 semanas × 10%
  a.equal(montar(cli({ mg: 20, al: [{ k: 'queda', v: 20000, semana: -30 }] }))[0].impacto, 17200); // margem apurada do cliente
});

test('sugestões do cliente viram uma linha; as que têm ação ficam separadas das manuais', () => {
  const is = montar(cli(), { logs: [log('a', { campaign_id: 1, roas_sugerido: 8, impacto: 100 }), log('b', { campaign_id: 2, pausar: true, impacto: 300 }), log('c', { acao: 'mover_produto', marketplace: 'ml', impacto: 50 }, 'Mover produto', 'm1'), log('d', { acao: 'informativa' }), log('x', { campaign_id: 1, roas_sugerido: 8 }, 't', 'outra')] });
  const ap = is.find(i => i.tipo === 'aprovar'), aj = is.find(i => i.tipo === 'ajuste');
  a.deepEqual(ap.dados.log_ids, ['b', 'a']); a.equal(ap.impacto, 1720);
  a.deepEqual(aj.dados.log_ids, ['c']);
});

test('o que depende do cliente vai para o Comercial e conexão para o Operacional', () => {
  const is = montar(cli({ al: [{ k: 'custo', v: 5000, n: 3 }] }), { logs: [log('s', { acao: 'saldo_ads', nivel: 'zerado' }), log('r', { acao: 'retencao', cliente_id: '11', score: 77, motivos: ['x'] })],
    conexoes: { a: { mkt: 'shopee', id: 's1', nome: 'Loja', status: 'erro', acao: 'Reconecte.' }, b: { mkt: 'ml', id: 'm1', status: 'ok' } } });
  const setor = t => is.find(i => i.tipo === t).setor;
  a.deepEqual(['custo', 'saldo', 'retencao', 'conexao'].map(setor), ['comercial', 'comercial', 'comercial', 'operacional']);
  a.equal(is.find(i => i.tipo === 'conexao').topo, true);
  a.equal(is.find(i => i.tipo === 'saldo').impacto, null); // sem valor calculado não inventa R$
});

test('reclamação com prazo é sempre de uma pessoa e sobe quando vence em 24 h', () => {
  const r = (prazo, acao = 'refund') => montar(cli(), { reclamacoes: [{ marketplace: 'ml', conta_id: 'm1', itens: [{ pedido: '1', produto: 'P', acao, prazo }] }] })[0];
  const i = r('2026-12-22T20:00:00Z');
  a.equal(i.humano, true); a.equal(i.topo, true); a.match(i.titulo, /22\/12 às 17h00/);
  a.equal(r('2026-12-24T20:00:00Z').topo, false);
  a.equal(r('2027-01-10T20:00:00Z'), undefined); a.equal(r('2026-12-22T20:00:00Z', null), undefined);
});

test('score abaixo de 50 ou queda brusca vai para o topo da fila', () => {
  const ids = S.CRITERIOS.map(c => c.id), linha = o => ids.map(i => o[i] ?? null);
  const reg = lojas => ({ v: 2, ids, lojas });
  const bom = linha({ qualidade: 80, reputacao: 100, margem: 90 }), ruim = linha({ qualidade: 30, reputacao: 50, margem: 60 });
  const n = F.notas({ '2026-12-14': reg({ 'shopee:s1': bom, 'ml:m1': bom }), '2026-12-21': reg({ 'shopee:s1': ruim, 'ml:m1': bom }) }, null);
  a.equal(n['shopee:s1'].antes, 100); a.ok(n['shopee:s1'].score < 50);
  const is = montar(cli({ al: [{ k: 'queda', v: 90000, semana: -30 }] }), { scores: n });
  a.equal(is[0].tipo, 'score'); a.equal(is[0].topo, true); a.equal(is[0].dados.lojas.length, 1);
});

test('conciliar: atualiza a viva, fecha a que sumiu e respeita o que a equipe resolveu', () => {
  const i = (chave, prioridade, log_ids) => ({ chave, prioridade, dados: log_ids ? { log_ids } : {} });
  const viva = (id, chave, o = {}) => ({ id, chave, status: 'aberta', ...o });
  const f = (chave, prioridade, dias, o = {}) => ({ chave, prioridade, status: 'resolvida', dados: {}, fechada_em: new Date(AGORA - dias * 864e5).toISOString(), ...o });
  const r = F.conciliar([i('a', 1), i('b', 100), i('c', 100), i('d', 100), i('e', 1, ['1', '2']), i('g', 1, ['1']), i('h', 5)],
    [viva('A', 'a'), viva('Z', 'z'), viva('H', 'h', { status: 'adiada', adiada_ate: '2026-12-22T09:00:00Z' })],
    [f('b', 90, 1), f('c', 50, 1), f('d', 100, 8), f('e', 1, 1, { dados: { log_ids: ['1'] } }), f('g', 1, 1, { dados: { log_ids: ['1'] } })], AGORA);
  a.deepEqual(r.novas.map(x => x.chave), ['c', 'd', 'e']); // piorou, passou de 7 dias, chegou sugestão nova
  a.deepEqual(r.atualizar.map(x => x.id), ['A', 'H']);
  a.deepEqual(r.normalizadas, ['Z']); a.deepEqual(r.voltam, ['H']);
  a.ok(r.atualizar.every(x => !('status' in x))); // não apaga a decisão tomada no meio da rodada
});

test('sem o retrato da carteira a rodada para e não fecha nada', async () => {
  const gravou = [];
  const h = { sbSelect: async () => [], lerStorage: async () => null, sbInsert: async () => gravou.push(1), sbUpdate: async () => gravou.push(1), sbUpsert: async () => gravou.push(1) };
  await a.rejects(F.rodar(h, { agora: AGORA }), /retrato da carteira/);
  a.equal(gravou.length, 0);
});

test('tela: até 15 por gestor por dia, contando o que ele já resolveu', () => {
  global.window = global.window || {};
  const T = require('../js/fila-unica.js');
  const itens = Array.from({ length: 40 }, (_, i) => ({ id: i, setor: 'tecnico', gestor_nome: i % 2 ? 'Suzane' : 'Mateus Tancini' }));
  const feitas = [{ setor: 'tecnico', gestor_nome: 'Suzane', status: 'resolvida' }, { setor: 'tecnico', gestor_nome: 'Suzane', status: 'adiada' }];
  a.equal(T.separar(itens, feitas, { gestor: 'Mateus' }).hoje.length, 15);
  const s = T.separar(itens, feitas, { gestor: 'Suzane' });
  a.deepEqual([s.hoje.length, s.depois.length, s.feitasHoje], [14, 6, 1]);
  a.equal(T.separar(itens, feitas, {}).hoje.length, 29);
});

test('score dos canais novos: critérios próprios, sem mudar o de ML e Shopee', () => {
  const [x, ...r] = C.sinaisDosCanais({ hoje: '2026-12-22', margens: [{ marketplace: 'tiktok', conta_id: 't1', bruto: 1000, coberto: 800, lucro: 80, sem_custo: 200 }, { marketplace: 'shopee', conta_id: 's1', bruto: 1 }],
    resumos: [{ marketplace: 'tiktok', conta_id: 't1', dias: { '2026-12-22': { faturamento: 999 }, '2026-12-20': { faturamento: 50 }, '2026-12-10': { faturamento: 100 } } }, { marketplace: 'tiktok', conta_id: 'inativa', dias: { '2026-12-20': { faturamento: 5 } } }],
    situacao: [{ marketplace: 'tiktok', conta_id: 't1', situacao: 'valido', n: 80 }, { marketplace: 'tiktok', conta_id: 't1', situacao: 'cancelado', n: 20 }, { marketplace: 'tiktok', conta_id: 't1', situacao: 'em_aberto', n: 9 }] });
  a.equal(r.length, 0);
  const m = S.metricas({ mkt: 'tiktok', canal: x.resumo });
  a.deepEqual([m.cancelamento, m.ritmo, m.margemCanal, m.custoCadastro], [20, -50, 10, 80]);
  const s = S.deMetricas(m); a.equal(s.total, 4); a.ok(s.score > 0);
  a.equal(S.deMetricas({ qualidade: 80, reputacao: 100, margem: 90 }).total, 8);
  a.equal(S.metricas({ mkt: 'ml', canal: x.resumo }).ritmo, null);
});

test('exceções dos agentes executores viram uma linha por cliente e voltam só com novidade', () => {
  const carteira = { clientes: [{ id: '11', nome: 'Zion', g: 'Ana', gestorId: 7, contas: [{ id: '900', mp: 'shopee' }], fat: 50000, mg: 10, al: [] }] };
  const acoes = [{ id: 5, cliente_id: '11', agente: 'financeiro', rotulo: '3 pedidos com repasse abaixo do normal', motivo: 'm', impacto: 120, payload: null }, { id: 6, cliente_id: '11', agente: 'preco', rotulo: 'Mesa', motivo: 'm', impacto: 300, payload: { k: 'preco' } }, { id: 7, cliente_id: '99', agente: 'preco', rotulo: 'fora', motivo: 'm' }];
  const F = require('../api/_fila-unica'), [x] = F.montar({ carteira, acoes }).filter(i => i.tipo === 'executor');
  a.deepEqual([x.chave, x.impacto, x.humano, x.setor, x.dados.acao_ids], ['executor:11', 420, false, 'tecnico', [6, 5]]);
  const fechada = { chave: x.chave, status: 'resolvida', fechada_em: new Date().toISOString(), prioridade: x.prioridade, dados: x.dados };
  a.equal(F.conciliar([x], [], [fechada]).novas.length, 0);
  a.equal(F.conciliar([{ ...x, dados: { acao_ids: [6, 5, 8] } }], [], [fechada]).novas.length, 1);
});
