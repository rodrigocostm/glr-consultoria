const { test } = require('node:test');
const assert = require('node:assert/strict');
const { sugerir, novasTarefas } = require('../api/_tarefas-auto');

const diasCom = (fatSemana, fatAnterior, adsSemana = 0, adsAnterior = 0) => {
  const d = {};
  for (let i = 0; i < 7; i++) d[`2026-12-${String(9 + i).padStart(2, '0')}`] = { faturamento: fatSemana / 7, ads: adsSemana / 7 };
  for (let i = 0; i < 7; i++) d[`2026-12-${String(2 + i).padStart(2, '0')}`] = { faturamento: fatAnterior / 7, ads: adsAnterior / 7 };
  return d;
};
const base = (dias, extra = {}) => ({
  clientes: [{ id: 29, nome: 'B3L', gestor: 'Mateus Tancini', responsavel: 'Contato' }],
  vinc: { 29: [{ marketplace: 'meli', param_to_use: { meliUserId: '111' }, external_id: '111' }] },
  bases: new Map([['ml:111', dias]]), alertas: [], conex: {}, saldo: {}, metasTacos: {}, agentes: [], ontem: '2026-12-15', ...extra,
});

test('queda com motivo: produto que vendia e zerou o estoque', () => {
  const s = sugerir(base(diasCom(3000, 10000), { alertas: [{ mkt: 'ml', conta: '111', t: 'ruptura', ne: 'zerado', n: 'Gabinete Perseu', rd: 300 }] }));
  assert.equal(s.length, 1);
  assert.equal(s[0].titulo, 'B3L - Queda de 70% no Mercado Livre');
  assert.equal(s[0].responsavel, 'Mateus Tancini');
  assert.equal(s[0].prioridade, 'alta');
  assert.match(s[0].notas, /sem estoque: Gabinete Perseu/);
});
test('queda pequena ou base pequena não vira tarefa', () => {
  assert.equal(sugerir(base(diasCom(8000, 10000))).length, 0);
  assert.equal(sugerir(base(diasCom(100, 1000))).length, 0);
});
test('ADS acima da meta diz se o agente está ligado', () => {
  const s = sugerir(base(diasCom(10000, 10000, 1500, 800), { metasTacos: { 29: 10 }, agentes: [{ marketplace: 'ml', conta_id: '111', ativo: true }] }));
  assert.equal(s.length, 1);
  assert.match(s[0].titulo, /ADS Mercado Livre acima da meta \(TACOS 15% × meta 10%\)/);
  assert.match(s[0].notas, /agente de ADS está ligado/);
});
test('não repete a mesma tarefa por 7 dias e corta em 15 por dia', () => {
  const agora = Date.UTC(2026, 11, 16, 11);
  const sug = [{ chave: 'queda:29:ml', titulo: 'x', prioridade: 'alta', categoria: 'Queda de vendas' }];
  assert.equal(novasTarefas(sug, [{ id: (agora - 2 * 864e5) * 100, auto: 'queda:29:ml', status: 'concluida' }], agora).length, 0);
  assert.equal(novasTarefas(sug, [{ id: (agora - 9 * 864e5) * 100, auto: 'queda:29:ml', status: 'concluida' }], agora).length, 1);
  assert.equal(novasTarefas(sug, [{ id: (agora - 30 * 864e5) * 100, auto: 'queda:29:ml', status: 'pendente' }], agora).length, 0);
  const muitas = Array.from({ length: 30 }, (_, i) => ({ chave: `k${i}`, titulo: 't' }));
  const n = novasTarefas(muitas, [], agora);
  assert.equal(n.length, 15);
  assert.equal(n[0].status, 'pendente');
  assert.equal(n[0].prazo, '2026-12-17');
});

test('dono da tarefa vem do gestorId do cadastro (o formulário não grava c.gestor)', () => {
  const gestores = [{ id: 1, nome: 'Mateus Tancini' }, { id: 7, nome: 'Gabriel' }];
  const s = sugerir(base(diasCom(3000, 10000), { gestores, clientes: [{ id: 29, nome: 'B3L', gestorId: 1 }] }));
  assert.equal(s[0].responsavel, 'Mateus Tancini');
  assert.equal(s[0].aviso, '');
});
test('cliente sem gestor ou só no financeiro sai sem dono e com o aviso na nota', () => {
  const gestores = [{ id: 7, nome: 'Gabriel' }];
  const gab = sugerir(base(diasCom(3000, 10000), { gestores, clientes: [{ id: 29, nome: 'B3L', gestorId: 7, gestor: 'Gabriel' }] }));
  assert.equal(gab[0].responsavel, '');
  const nova = novasTarefas(gab, [], Date.UTC(2026, 11, 16, 11))[0];
  assert.equal(nova.responsavel, '');
  assert.match(nova.notas, /cuida só do financeiro/);
  const sem = sugerir(base(diasCom(3000, 10000), { gestores, clientes: [{ id: 29, nome: 'B3L' }] }));
  assert.equal(sem[0].responsavel, '');
  assert.match(novasTarefas(sem, [], Date.UTC(2026, 11, 16, 11))[0].notas, /sem gestor no cadastro/);
});
