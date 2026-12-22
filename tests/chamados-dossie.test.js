const test = require('node:test'), assert = require('node:assert/strict');
const C = require('../js/chamados.js'), D = require('../js/pages-dossie.js'), { vigiar } = require('../api/_chamados.js');
const agora = Date.parse('2026-12-22T15:00:00Z');
const ch = x => ({ id: 'a', numero: 7, titulo: 'Baixar preço', cliente_id: '1', cliente_nome: 'Loja', gestor_nome: 'Ana Lima', status: 'aberto', prioridade: 'normal', prazo: '2026-12-22T20:00:00Z', aberto_em: '2026-12-22T12:00:00Z', ...x });

test('prazo: atrasado, perto, esperando o Comercial e resolvido no prazo', () => {
  assert.equal(C.prazo(ch({ prazo: '2026-12-22T12:00:00Z' }), agora).texto, 'Atrasado há 3h');
  assert.equal(C.prazo(ch({ prazo: '2026-12-22T17:00:00Z' }), agora).id, 'perto');
  assert.equal(C.prazo(ch({ prazo: '2026-12-20T17:00:00Z', status: 'aguardando_comercial' }), agora).id, 'espera');
  assert.equal(C.prazo(ch({ status: 'resolvido', resolvido_em: '2026-12-22T14:00:00Z' }), agora).id, 'ok');
  assert.equal(C.prazo(ch({ status: 'resolvido', resolvido_em: '2026-12-23T14:00:00Z' }), agora).id, 'fora');
});
test('resumo do atendimento', () => {
  const r = C.resumo([ch({}), ch({ prazo: '2026-12-21T12:00:00Z' }), ch({ status: 'resolvido', resolvido_em: '2026-12-22T14:00:00Z' }), ch({ status: 'resolvido', resolvido_em: '2026-12-24T14:00:00Z' }), ch({ status: 'cancelado', resolvido_em: '2026-12-24T14:00:00Z' })], agora);
  assert.deepEqual(r, { abertos: 2, atrasados: 1, resolvidos: 2, noPrazoPct: 50 });
});
test('chamado vai para a fila do técnico; esperando o cliente volta para o Comercial', () => {
  assert.equal(C.naFila(ch({}), agora).setor, 'tecnico');
  assert.equal(C.naFila(ch({}), agora).topo, false);
  assert.equal(C.naFila(ch({ prazo: '2026-12-21T12:00:00Z' }), agora).topo, true);
  assert.equal(C.naFila(ch({ status: 'aguardando_comercial' }), agora).setor, 'comercial');
});
test('vigia avisa uma vez e marca antes de avisar', async () => {
  const passos = [];
  const r = await vigiar({ sbSelect: async (t, q) => (q.includes('urgente') ? [ch({})] : [ch({}), ch({ id: 'b', numero: 8 })]), sbUpdate: async (t, q, p) => passos.push(Object.keys(p)[0]), avisar: async t => passos.push(t) });
  assert.deepEqual(r, { urgentes: 1, vencidos: 2 });
  assert.deepEqual(passos, ['avisado_em', 'Chamado urgente', 'atraso_avisado_em', '2 chamados fora do prazo']);
});
test('semanas fecham em 7 dias até ontem e semana sem base não vira zero', () => {
  const s = D.semanas([{ '2026-12-21': { faturamento: 10, pedidos: 1 }, '2026-12-15': { faturamento: 5, pedidos: 1 }, '2026-12-14': { faturamento: 7, pedidos: 2 } }], '2026-12-21', 3);
  assert.deepEqual(s.map(x => x.fat), [null, 7, 15]);
  assert.equal(s[2].de, '2026-12-15');
});
test('ações dos agentes: só o que foi medido entra no resultado', () => {
  const a = D.acoes([{ titulo: 'Acompanhamento das 20h' }, { titulo: 'x' }, { titulo: 'y', medicao: { veredito: 'melhorou', lucro: 9 } }, { titulo: 'z', medicao: { veredito: 'piorou', lucro: -2 } }]);
  assert.deepEqual([a.total, a.medidas, a.melhorou, a.piorou, a.top.length], [3, 2, 1, 1, 1]);
});
test('dossiê separa o que é do cliente e não inventa lucro', () => {
  const cli = { fat: 100000, vsAnt: 12, proj: 150000, meta: 200000, pm: 75, lucro: null, apuracao: { pedidos: 10, cobertos: 4, falta: ['Custos pendentes'] } };
  const m = D.montar({ cli, sem: [{ fat: 100 }, { fat: 80 }], notas: [{ nome: 'Shopee', score: 41 }], fila: [{ setor: 'comercial', titulo: 'Sem saldo', recomendacao: 'Peça a recarga.' }, { setor: 'tecnico', titulo: 'Queda' }], chamados: [ch({ status: 'aguardando_comercial' })], tarefas: [], ac: { total: 0 } });
  assert.deepEqual(m.pontos.map(p => p.quem), ['Cliente', 'GLR', 'Cliente']);
  assert.match(m.abertura.join(' '), /75% da meta/);
  assert.match(m.abertura.join(' '), /-20%/);
  assert.match(D.margemTxt(cli), /ainda não apurado: 4 de 10 pedidos/);
});
