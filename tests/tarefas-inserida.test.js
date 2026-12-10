const { test } = require('node:test');
const assert = require('node:assert/strict');
const GLR = require('../js/data');

const idDe = (d, sorteio = 27) => d.getTime() * 100 + sorteio;

test('id da tarefa guarda quando ela foi inserida', () => {
  const d = new Date(2026, 10, 30, 14, 39);
  assert.equal(GLR.tarefaCriadaEm({ id: idDe(d) }).getTime(), d.getTime());
});

test('tarefas antigas (id pequeno) ficam sem data', () => {
  assert.equal(GLR.tarefaCriadaEm({ id: 3 }), null);
  assert.equal(GLR.tarefaInserida({ id: 1 }), null);
  assert.equal(GLR.tarefaInserida({}), null);
});

test('mostra data, hora e há quantos dias', () => {
  const agora = new Date(2026, 11, 10, 18, 0);
  assert.deepEqual(GLR.tarefaInserida({ id: idDe(new Date(2026, 10, 30, 14, 39)) }, agora),
    { data: '30/11/2026', hora: '14:39', dias: 10, quando: 'há 10 dias' });
  assert.equal(GLR.tarefaInserida({ id: idDe(new Date(2026, 11, 9, 23, 50)) }, agora).quando, 'ontem');
  assert.equal(GLR.tarefaInserida({ id: idDe(new Date(2026, 11, 10, 8, 5)) }, agora).quando, 'hoje');
});

test('nextId de tarefa nova devolve a data de agora', () => {
  const antes = Date.now();
  const id = GLR.nextId(GLR.tarefas);
  const d = GLR.tarefaCriadaEm({ id });
  assert.ok(d.getTime() >= antes && d.getTime() <= Date.now());
});
