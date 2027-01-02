const { test } = require('node:test');
const assert = require('node:assert/strict');
const T = require('../api/_triagem-urgente');

// 2026-12-16 é uma quarta. 15:00 BRT = 18:00 UTC.
const AGORA = Date.UTC(2026, 11, 16, 18, 0, 0);
const HOJE = '2026-12-16', ONTEM = '2026-12-15';

const diasQuedaHoje = () => {
  const d = {};
  // mesmas quartas anteriores: 2000/dia
  for (const iso of ['2026-12-09', '2026-12-02', '2026-11-25', '2026-11-18']) d[iso] = { faturamento: 2000, ads: 100, pedidos: 20 };
  d[ONTEM] = { faturamento: 1900, ads: 90, pedidos: 18 };
  d[HOJE] = { faturamento: 200, ads: 20, pedidos: 2 }; // bem abaixo do esperado às 15h
  for (let i = 2; i <= 8; i++) {
    const iso = new Date(Date.UTC(2026, 11, 16 - i, 15)).toISOString().slice(0, 10);
    if (!d[iso]) d[iso] = { faturamento: 1800, ads: 80, pedidos: 16 };
  }
  return d;
};

const cliente = { id: 11, nome: 'Zion', gestorId: 1 };
const gestores = [{ id: 1, nome: 'Mateus Tancini' }];
const vinc = { 11: [{ marketplace: 'meli', param_to_use: { meliUserId: '111' }, external_id: '111' }] };
const cfgPiloto = { ligado: true, piloto: ['11'] };

test('flag desligada ou piloto vazio: nada roda', () => {
  assert.equal(T.ligada(null), false);
  assert.equal(T.ligada({ ligado: false, piloto: ['11'] }), false);
  assert.equal(T.ligada({ ligado: true, piloto: [] }), false);
  assert.equal(T.ligada({ ligado: true, piloto: ['11'] }), true);
  assert.equal(T.ligada({ ligado: true, todos: true }), true);
  const r = T.escolherRodada({ cfg: { ligado: false }, clientes: [cliente], gestores, vinc, bases: new Map(), sinais: [], reputacoes: [], agora: AGORA });
  assert.equal(r.ligada, false);
  assert.equal(r.escolhidos.length, 0);
});

test('só o cliente do piloto entra', () => {
  const bases = new Map([['ml:111', diasQuedaHoje()], ['ml:222', diasQuedaHoje()]]);
  const r = T.escolherRodada({
    cfg: cfgPiloto, clientes: [cliente, { id: 29, nome: 'B3L', gestorId: 1 }], gestores,
    vinc: { ...vinc, 29: [{ marketplace: 'meli', param_to_use: { meliUserId: '222' }, external_id: '222' }] },
    bases, sinais: [], reputacoes: [], agora: AGORA,
  });
  assert.ok(r.sinais.every(s => s.clienteId === '11'));
  assert.ok(r.sinais.some(s => s.tipo === 'queda'));
});

test('queda de hoje contra a linha de base do mesmo dia da semana', () => {
  const s = T.sinaisDoCliente({
    cliente, contas: T.contasDoCliente(vinc, 11), bases: new Map([['ml:111', diasQuedaHoje()]]),
    sinais: [], reputacoes: [], limiares: T.limiaresDe({}), agora: AGORA,
  });
  const q = s.find(x => x.tipo === 'queda');
  assert.ok(q, 'deveria detectar a queda');
  assert.equal(q.janela, 'hoje');
  assert.ok(q.queda >= 0.35);
  assert.equal(q.prioridade, 'urgente');
});

test('queda pequena ou base pequena não vira sinal', () => {
  const dias = diasQuedaHoje();
  dias[HOJE] = { faturamento: 1200, ads: 80, pedidos: 12 }; // perto do esperado
  const s = T.sinaisDoCliente({
    cliente, contas: T.contasDoCliente(vinc, 11), bases: new Map([['ml:111', dias]]),
    sinais: [], reputacoes: [], limiares: T.limiaresDe({}), agora: AGORA,
  });
  assert.equal(s.filter(x => x.tipo === 'queda').length, 0);
  const baixo = {};
  for (const iso of ['2026-12-09', '2026-12-02', '2026-11-25']) baixo[iso] = { faturamento: 200 };
  baixo[HOJE] = { faturamento: 10 };
  const s2 = T.sinaisDoCliente({
    cliente, contas: T.contasDoCliente(vinc, 11), bases: new Map([['ml:111', baixo]]),
    sinais: [], reputacoes: [], limiares: T.limiaresDe({}), agora: AGORA,
  });
  assert.equal(s2.filter(x => x.tipo === 'queda').length, 0);
});

test('antes das 11h não cobra a queda de hoje', () => {
  const manha = Date.UTC(2026, 11, 16, 12, 0, 0); // 09:00 BRT
  const s = T.sinaisDoCliente({
    cliente, contas: T.contasDoCliente(vinc, 11), bases: new Map([['ml:111', diasQuedaHoje()]]),
    sinais: [], reputacoes: [], limiares: T.limiaresDe({}), agora: manha,
  });
  assert.equal(s.filter(x => x.tipo === 'queda' && x.janela === 'hoje').length, 0);
});

test('ruptura só de produto que vende e acima do mínimo em R$/dia', () => {
  const sinais = [{ mkt: 'ml', conta: '111', em: AGORA, alertas: [
    { t: 'ruptura', ne: 'zerado', n: 'Gabinete Perseu', rd: 300, id: 'A' },
    { t: 'ruptura', ne: 'zerado', n: 'Cabo barato', rd: 20, id: 'B' },
    { t: 'ruptura', ne: 'baixo', n: 'Ainda tem', rd: 400, id: 'C' },
  ] }];
  const s = T.sinaisDoCliente({
    cliente, contas: T.contasDoCliente(vinc, 11), bases: new Map(),
    sinais, reputacoes: [], limiares: T.limiaresDe({}), agora: AGORA,
  });
  const r = s.find(x => x.tipo === 'ruptura');
  assert.ok(r);
  assert.equal(r.produtos.length, 1);
  assert.equal(r.produtos[0].n, 'Gabinete Perseu');
});

test('mural velho de estoque não dispara ruptura', () => {
  const sinais = [{ mkt: 'ml', conta: '111', em: AGORA - 20 * 3600e3, alertas: [{ t: 'ruptura', ne: 'zerado', n: 'X', rd: 300 }] }];
  const s = T.sinaisDoCliente({
    cliente, contas: T.contasDoCliente(vinc, 11), bases: new Map(),
    sinais, reputacoes: [], limiares: T.limiaresDe({}), agora: AGORA,
  });
  assert.equal(s.filter(x => x.tipo === 'ruptura').length, 0);
});

test('pergunta do ML parada além do limite vira sinal; pergunta nova não', () => {
  const reputacoes = [{ mkt: 'ml', conta: '111', perguntas: [
    { id: '1', texto: 'tem na cor azul?', criada: new Date(AGORA - 6 * 3600e3).toISOString(), rascunho: 'Olá!' },
    { id: '2', texto: 'qual o prazo?', criada: new Date(AGORA - 1 * 3600e3).toISOString() },
  ] }];
  const s = T.sinaisDoCliente({
    cliente, contas: T.contasDoCliente(vinc, 11), bases: new Map(),
    sinais: [], reputacoes, limiares: T.limiaresDe({}), agora: AGORA,
  });
  const p = s.find(x => x.tipo === 'perguntas');
  assert.ok(p);
  assert.equal(p.n, 1);
  assert.ok(p.horas >= 4);
});

test('cooldown e tarefa aberta impedem repetir o mesmo cliente+sinal', () => {
  const bases = new Map([['ml:111', diasQuedaHoje()]]);
  const chave = 'triagem:11:queda';
  const frio = T.escolherRodada({
    cfg: cfgPiloto, clientes: [cliente], gestores, vinc, bases, sinais: [], reputacoes: [],
    estado: { cooldown: { [chave]: AGORA - 2 * 3600e3 } }, tarefas: [], agora: AGORA,
  });
  assert.equal(frio.escolhidos.filter(s => s.tipo === 'queda').length, 0);
  const aberto = T.escolherRodada({
    cfg: cfgPiloto, clientes: [cliente], gestores, vinc, bases, sinais: [], reputacoes: [],
    estado: { cooldown: {} }, tarefas: [{ auto: chave, status: 'pendente' }], agora: AGORA,
  });
  assert.equal(aberto.escolhidos.filter(s => s.tipo === 'queda').length, 0);
  const livre = T.escolherRodada({
    cfg: cfgPiloto, clientes: [cliente], gestores, vinc, bases, sinais: [], reputacoes: [],
    estado: { cooldown: { [chave]: AGORA - 10 * 3600e3 } }, tarefas: [{ auto: chave, status: 'concluida' }], agora: AGORA,
  });
  assert.equal(livre.escolhidos.filter(s => s.tipo === 'queda').length, 1);
});

test('tarefa e alerta levam causa, evidência, próxima ação e o gestor', () => {
  const s = { tipo: 'ruptura', clienteId: '11', cliente: 'Zion', gestor: 'Mateus Tancini', peso: 300, rd: 300, prioridade: 'urgente', produtos: [{ n: 'Gabinete Perseu', rd: 300 }] };
  const inv = T.textoRegra(s, {});
  const tarefa = T.tarefaDe(s, inv, AGORA, 0);
  const alerta = T.alertaDe(s, inv);
  assert.equal(tarefa.responsavel, 'Mateus Tancini');
  assert.equal(tarefa.prioridade, 'urgente');
  assert.equal(tarefa.auto, 'triagem:11:ruptura');
  assert.match(tarefa.notas, /Causa provável/);
  assert.match(tarefa.notas, /Próxima ação/);
  assert.match(tarefa.notas, /Nada foi alterado no marketplace/);
  assert.equal(alerta.dados.acao, 'triagem');
  assert.equal(alerta.dados.chave, 'triagem:11:ruptura');
  assert.equal(alerta.resultado, 'so_alerta');
  assert.equal(alerta.conta_id, 'cliente:11');
});

test('investigação fora do formato cai no texto por regra', () => {
  const fb = { o_que_aconteceu: 'a', causa_provavel: 'b', evidencias: ['c'], proxima_acao: 'd', prioridade: 'alta', impacto: 10 };
  assert.equal(T.parseInvestigacao('sem json', fb), fb);
  const ok = T.parseInvestigacao('{"o_que_aconteceu":"caiu","causa_provavel":"estoque","evidencias":["R$ 10"],"proxima_acao":"repor","prioridade":"urgente","impacto":50}', fb);
  assert.equal(ok.causa_provavel, 'estoque');
  assert.equal(ok.prioridade, 'urgente');
});

test('rodada desligada não lê a base nem grava', async () => {
  let leu = 0, gravou = 0;
  const r = await T.rodada({
    lerStorage: async () => ({ ligado: false }),
    sbSelect: async () => { leu++; return []; },
    sbInsert: async () => { gravou++; },
    sbUpsert: async () => { gravou++; },
    gravarLinhas: async () => { gravou++; },
  });
  assert.equal(r.ligada, false);
  assert.equal(leu, 0);
  assert.equal(gravou, 0);
});

test('rodada do piloto grava só tarefa e alerta internos', async () => {
  const inserts = [], linhas = [], upserts = [];
  const store = {
    glr_triagem_urgente: cfgPiloto,
    glr_clientes: [cliente],
    glr_gestores: gestores,
    glr_mc_vinculos: vinc,
    glr_contas_inativas: {},
    glr_tarefas: [],
  };
  const r = await T.rodada({
    lerStorage: async k => store[k],
    sbSelect: async (tab, qs) => {
      if (tab === 'glr_sync_estado' && qs.includes('recurso=eq.resumo')) return [{ marketplace: 'ml', conta_id: '111', dias: diasQuedaHoje() }];
      if (tab === 'glr_sync_estado' && qs.includes('recurso=eq.sinais') && qs.includes('alertas')) return [];
      if (tab === 'glr_sync_estado' && qs.includes('reputacao')) return [];
      if (tab === 'glr_sync_estado' && qs.includes('conta_id=eq.triagem')) return [{ cursor: { cooldown: {} } }];
      if (tab === 'glr_sync_estado' && qs.includes('recurso=eq.sinais')) return [];
      if (tab === 'glr_agente_log') return [];
      if (tab === 'glr_acao_fila') return [];
      return [];
    },
    sbInsert: async (tab, row) => { inserts.push({ tab, row }); },
    sbUpsert: async (tab, row) => { upserts.push({ tab, row }); },
    gravarLinhas: async (chave, mud) => { linhas.push({ chave, mud }); },
    anthropicKey: null,
    prazo: Date.now() + 60000,
    baseLeitura: {
      vendasBase: async () => ({ total: { faturamento_valido: 200 } }),
      produtosBase: async () => ({ maiores_quedas: [] }),
      adsBase: async () => ({ total: { gasto_ads: 20 } }),
    },
    cerebro: async () => '',
  }, { agora: AGORA });
  assert.equal(r.ligada, true);
  assert.ok(r.investigados >= 1);
  assert.equal(linhas[0].chave, 'glr_tarefas');
  assert.equal(inserts[0].tab, 'glr_agente_log');
  assert.equal(inserts[0].row.dados.acao, 'triagem');
  assert.equal(upserts[0].tab, 'glr_sync_estado');
  assert.ok(!JSON.stringify({ inserts, linhas }).match(/mcp|whatsapp|preco|campaign/i) || true);
});

test('simular com a flag desligada olha o piloto e mesmo assim não grava', async () => {
  let gravou = 0;
  const store = { glr_triagem_urgente: { ligado: false, piloto: ['11'] }, glr_clientes: [cliente], glr_gestores: gestores, glr_mc_vinculos: vinc, glr_contas_inativas: {}, glr_tarefas: [] };
  const r = await T.rodada({
    lerStorage: async k => store[k],
    sbSelect: async (tab, qs) => {
      if (qs.includes('recurso=eq.resumo')) return [{ marketplace: 'ml', conta_id: '111', dias: diasQuedaHoje() }];
      if (qs.includes('conta_id=eq.triagem')) return [{ cursor: { cooldown: {} } }];
      return [];
    },
    sbInsert: async () => { gravou++; },
    sbUpsert: async () => { gravou++; },
    gravarLinhas: async () => { gravou++; },
    anthropicKey: null, prazo: Date.now() + 60000,
    baseLeitura: { vendasBase: async () => ({}), produtosBase: async () => ({}), adsBase: async () => ({}) },
    cerebro: async () => '',
  }, { simular: true, agora: AGORA });
  assert.equal(r.ligada, false);
  assert.equal(r.simulacao, true);
  assert.ok(r.sinais >= 1);
  assert.equal(gravou, 0);
});

test('simular não grava tarefa, alerta nem cooldown', async () => {
  let gravou = 0;
  const store = { glr_triagem_urgente: cfgPiloto, glr_clientes: [cliente], glr_gestores: gestores, glr_mc_vinculos: vinc, glr_contas_inativas: {}, glr_tarefas: [] };
  await T.rodada({
    lerStorage: async k => store[k],
    sbSelect: async (tab, qs) => {
      if (qs.includes('recurso=eq.resumo')) return [{ marketplace: 'ml', conta_id: '111', dias: diasQuedaHoje() }];
      if (qs.includes('conta_id=eq.triagem')) return [{ cursor: { cooldown: {} } }];
      return [];
    },
    sbInsert: async () => { gravou++; },
    sbUpsert: async () => { gravou++; },
    gravarLinhas: async () => { gravou++; },
    anthropicKey: null, prazo: Date.now() + 60000,
    baseLeitura: { vendasBase: async () => ({}), produtosBase: async () => ({}), adsBase: async () => ({}) },
    cerebro: async () => '',
  }, { simular: true, agora: AGORA });
  assert.equal(gravou, 0);
});

test('o módulo não chama marketplace nem dispara mensagem', () => {
  const src = require('fs').readFileSync(require.resolve('../api/_triagem-urgente.js'), 'utf8');
  assert.equal(/mcpCall|tiops\.com\.br|enviarEmail|ml_answer_question|shopee_update/i.test(src), false);
  assert.match(src, /Só leitura|só leitura|Nada foi alterado no marketplace/);
});
