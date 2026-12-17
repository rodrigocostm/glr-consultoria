const test = require('node:test');
const assert = require('node:assert');
const E = require('../api/_executor');

const pol = (c = {}, extra = {}) => E.politicaCliente({ padrao: {}, clientes: { 11: c }, ...extra }, 11);

test('sem política: modo atual, agentes como sempre', () => {
  const p = E.politicaCliente(null, 11);
  assert.equal(p.modo, 'atual');
  assert.equal(E.decidir(p, { acao: 'orcamento', de: 100, para: 500 }).estado, 'legado');
});

test('botões de emergência vencem qualquer modo', () => {
  assert.equal(E.decidir(pol({ modo: 'real' }, { global: { kill: true } }), { acao: 'pausar' }).codigo, 'kill_global');
  assert.equal(E.decidir(pol({ modo: 'atual', kill: true }), { acao: 'pausar' }).codigo, 'kill_conta');
});

test('simulação registra e não executa', () => {
  const d = E.decidir(pol({ modo: 'simulacao' }), { acao: 'orcamento', de: 100, para: 110 });
  assert.equal(d.ok, false); assert.equal(d.estado, 'simulado');
});

test('modo real: dentro dos limites executa, acima vai para aprovação', () => {
  const p = pol({ modo: 'real' });
  assert.equal(E.decidir(p, { acao: 'orcamento', de: 100, para: 120 }).estado, 'executar');
  assert.equal(E.decidir(p, { acao: 'orcamento', de: 100, para: 121 }).codigo, 'subida_acima');
  assert.equal(E.decidir(p, { acao: 'orcamento', de: 100, para: 50 }).estado, 'executar');
  assert.equal(E.decidir(pol({ modo: 'real', limites: { orcamento_dia_max: 100 } }), { acao: 'orcamento', de: 90, para: 105 }).codigo, 'teto_dia');
  assert.equal(E.decidir(p, { acao: 'roas', de: 8, para: 12 }).codigo, 'roas_acima');
  assert.equal(E.decidir(p, { acao: 'roas', de: 8, para: 9 }).estado, 'executar');
  assert.equal(E.decidir(p, { acao: 'preco', de: 100, para: 95, margemDepois: 12 }).estado, 'executar');
  assert.equal(E.decidir(p, { acao: 'preco', de: 100, para: 85, margemDepois: 12 }).codigo, 'preco_acima');
  assert.equal(E.decidir(p, { acao: 'preco', de: 100, para: 95, margemDepois: 5 }).codigo, 'margem_abaixo');
  assert.equal(E.decidir(p, { acao: 'promocao_rascunho' }).codigo, 'margem_sem_base');
  assert.equal(E.decidir(p, { acao: 'estoque_espelho' }).estado, 'aprovacao');
  assert.equal(E.decidir(p, { acao: 'coisa_nova' }).estado, 'aprovacao');
});

test('frente desligada segura e escalação vai sempre para a equipe', () => {
  assert.equal(E.decidir(pol({ modo: 'real', frentes: { ads: false } }), { acao: 'pausar' }).codigo, 'frente_desligada');
  assert.equal(E.decidir(pol({ modo: 'real' }), { acao: 'mensagem_pos_venda', categoria: 'reclamacao' }).codigo, 'escalar');
});

test('sugestão sai no formato que a Caixa de decisões aprova', () => {
  const d = E.dadosSugestao({ mkt: 'shopee', acao: 'orcamento', alvo: '123', de: 100, para: 150 });
  assert.deepEqual([d.campaign_id, d.budget_atual, d.budget_sugerido], [123, 100, 150]);
});

const fakeSb = (doc, logs) => ({
  sbSelect: async (tab, qs) => {
    if (qs.includes('glr_executor')) return doc ? [{ dados: doc }] : [];
    if (qs.includes('glr_mc_vinculos')) return [{ dados: { 11: [{ external_id: 's1' }] } }];
    return [];
  },
  sbInsert: async (_t, row) => logs.push(row),
});

test('portão: sem política gravada devolve a decisão de antes', async () => {
  const logs = [];
  const p = E.criarPortao({ ...fakeSb(null, logs) });
  assert.equal((await p({ conta: 's1', acao: 'orcamento', alvo: 1, de: 10, para: 50 })).ok, true);
  assert.equal(logs.length, 0);
});

test('portão: simulação grava uma vez por dia e segura a escrita', async () => {
  const logs = [];
  const p = E.criarPortao({ ...fakeSb({ clientes: { 11: { modo: 'simulacao' } } }, logs) });
  const r = await p({ mkt: 'shopee', conta: 's1', acao: 'orcamento', alvo: 7, de: 10, para: 12, nome: 'Campanha X' });
  await p({ mkt: 'shopee', conta: 's1', acao: 'orcamento', alvo: 7, de: 10, para: 12, nome: 'Campanha X' });
  assert.equal(r.ok, false); assert.equal(r.executor, 'simulado');
  assert.equal(logs.length, 1);
  assert.equal(logs[0].resultado, 'simulado');
  assert.match(logs[0].titulo, /Simulação Ads: faria orçamento R\$ 10 → R\$ 12/);
});

test('portão: regra mais estrita de antes (Zion) continua valendo', async () => {
  const p = E.criarPortao({ ...fakeSb({ clientes: { 11: { modo: 'real' } } }, []), base: async () => ({ ok: false, motivo: 'piloto' }) });
  assert.equal((await p({ conta: 's1', acao: 'pausar' })).motivo, 'piloto');
});

test('atendimento: em simulação a resposta fica como rascunho', async () => {
  const Module = require('module'), load = Module._load; // sem node_modules aqui: o SDK não é usado (gerar é falso)
  Module._load = function (r, ...a) { try { return load.call(this, r, ...a); } catch (e) { if (r === '@anthropic-ai/sdk') return { default: function () {} }; throw e; } };
  const A = require('../api/_atendimento-ia');
  Module._load = load;
  const logs = [];
  const p = E.criarPortao({ ...fakeSb({ clientes: { 11: { modo: 'simulacao' } } }, []) });
  let enviou = 0;
  const mcpCall = async (_k, nome) => nome === 'ml_answer_question' ? (enviou++, {}) : nome === 'ml_list_questions' ? { questions: [{ id: 5, text: 'Tem em azul?', item_id: 'MLB1' }] } : null;
  const r = await A.atenderConta({ mcpCall, apiKey: 'k', sbSelect: async () => [], logar: async (...a) => logs.push(a), portao: p, anthropicKey: 'x', prazo: Date.now() + 5000,
    gerar: async () => ({ acao: 'responder', texto: 'Temos sim!', tokens: { entrada: 1, saida: 1 } }) }, 'ml', 's1');
  assert.equal(enviou, 0);
  assert.equal(r.pendentes, 1); assert.equal(r.respondidas, 0);
  assert.equal(logs[0][3], 'so_alerta'); assert.equal(logs[0][2].rascunho, 'Temos sim!');
});
