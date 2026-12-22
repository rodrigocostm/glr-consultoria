const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('../api/_saude-sistema');
const R = require('../api/_rodadas');
const br = t => Date.parse(t + '-03:00');
const linha = (rodada, t, status = 'ok', erro = null) => ({ rodada, iniciada_em: new Date(br(t)).toISOString(), status, erro });

test('nome da rodada sai do horário reservado', () => {
  assert.equal(R.rodadaDoSlot('2026-12-21-08h-saldo'), 'saldo');
  assert.equal(R.rodadaDoSlot('2026-12-21-16h'), 'acompanhamento');
  assert.equal(R.rodadaDoSlot('2026-12-21-completa'), 'completa');
  assert.equal(R.rodadaDoSlot('2026-12-21-05h15-conversao'), 'conversao');
  assert.equal(R.rodadaDoSlot('2026-12-21-05h-saude-api'), 'saude-api');
});

test('relatório semanal: só cobra na segunda, depois da tolerância', () => {
  const r = S.AGENDA.find(x => x.rodada === 'relatorio');
  // 21/12/2026 é segunda
  assert.equal(S.ultimoEsperado(r, br('2026-12-21T08:30:00')), br('2026-12-14T08:00:00'));
  assert.equal(S.ultimoEsperado(r, br('2026-12-21T09:20:00')), br('2026-12-21T08:00:00'));
  assert.equal(S.ultimoEsperado(r, br('2026-12-24T12:00:00')), br('2026-12-21T08:00:00'));
});

test('rodada que faltou, que deu erro e que parou no meio viram problema; a que rodou não', () => {
  const agora = br('2026-12-22T10:30:00'), inicio = br('2026-12-20T00:00:00');
  const linhas = [
    linha('completa', '2026-12-22T07:00:10'), linha('gerente', '2026-12-22T08:00:10', 'erro', 'credit balance is too low'),
    linha('resumo', '2026-12-22T08:00:12', 'rodando'), linha('retencao', '2026-12-21T07:00:05'),
  ];
  const p = Object.fromEntries(S.problemasDasRodadas(linhas, agora, inicio).map(x => [x.chave, x.titulo]));
  assert.equal(p['rodada:completa'], undefined);
  assert.match(p['rodada:gerente'], /erro/); assert.match(p['rodada:resumo'], /parou/); assert.match(p['rodada:retencao'], /não rodou/);
});

test('antes de existir registro, ninguém é acusado de não ter rodado', () => {
  assert.deepEqual(S.problemasDasRodadas([], br('2026-12-22T10:30:00'), br('2026-12-22T10:00:00')), []);
});

test('serviço: recusa vira problema, instabilidade mantém o estado, volta limpa', () => {
  const p = S.problemasDosServicos({ gemini: 'Your prepayment credits are depleted.', anthropic: null, adman: undefined }, { 'servico:adman': { chave: 'servico:adman', titulo: 'x' } });
  assert.deepEqual(p.map(x => x.chave), ['servico:gemini', 'servico:adman']);
  assert.deepEqual(S.problemasDosServicos({ gemini: null, anthropic: null, adman: null }, {}), []);
});

test('teste do Google: crédito zerado é problema; erro 503 não', async () => {
  const f = (status, message) => async () => ({ ok: status === 200, status, json: async () => ({ error: { message } }) });
  assert.match(await S.testarGemini('k', f(429, 'Your prepayment credits are depleted. Please go to AI Studio')), /depleted/);
  assert.equal(await S.testarGemini('k', f(503, 'The model is overloaded')), undefined);
  assert.equal(await S.testarGemini('k', f(200)), null);
});

test('avisa só o que mudou e guarda desde quando', async () => {
  const p = { chave: 'servico:gemini', area: 'servico', titulo: 'Sem crédito', detalhe: '', acao: '' };
  const a = S.comparar([p], {}, '2026-12-22T10:00:00Z');
  assert.equal(a.novos.length, 1);
  const b = S.comparar([p], a.itens, '2026-12-22T10:15:00Z');
  assert.equal(b.novos.length, 0); assert.equal(b.itens['servico:gemini'].desde, '2026-12-22T10:00:00Z');
  assert.equal(S.comparar([], b.itens, 'x').resolvidos.length, 1);
});

test('Adman: assinatura vencida é reconhecida', () => {
  const { semPlano } = require('../api/_agente-ml-adman');
  assert.ok(semPlano(new Error("This user's AdMan subscription has expired. To keep using the MCP tools, renew the subscription from the AdMan app.")));
});

test('vigia avisa quando o agendador para, uma vez por janela', async () => {
  const agora = br('2026-12-22T12:00:00'); let avisos = 0, livre = true;
  const h = { sbSelect: async () => [{ iniciada_em: new Date(agora - 60 * 60000).toISOString() }], reservar: async () => { const x = livre; livre = false; return x; }, avisar: async () => { avisos++; } };
  await S.vigiar(h, agora); await S.vigiar(h, agora);
  assert.equal(avisos, 1);
});

test('rodada fecha com erro quando o trabalho em segundo plano falha', async () => {
  const chamadas = [], orig = global.fetch;
  process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'teste';
  global.fetch = async (u, o) => { chamadas.push([o.method, JSON.parse(o.body)]); return { ok: true, json: async () => [{ slot: 'x' }] }; };
  const esperar = [];
  try {
    await R.acompanhar(async (req, res) => { await R.reservar('2026-12-22-blog'); R.emFundo(p => esperar.push(p), Promise.resolve().then(() => { throw new Error('caiu'); }).catch(e => R.falhou('blog', e))); res.statusCode = 202; }, p => esperar.push(p))({}, { statusCode: 200 });
    await Promise.all(esperar);
  } finally { global.fetch = orig; }
  const [, fim] = chamadas.find(c => c[0] === 'PATCH');
  assert.equal(fim.status, 'erro'); assert.equal(fim.erro, 'caiu');
});

test('rodada registra o trabalho no Vercel antes de responder, para a linha não ficar aberta', async () => {
  const orig = global.fetch, ordem = [];
  process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'teste';
  global.fetch = async (u, o) => { ordem.push(o.method); return { ok: true, json: async () => [{ slot: 'x' }] }; };
  let espera = null;
  try {
    const rodada = R.acompanhar(async (req, res) => { await R.reservar('2026-12-22-08h-executor'); ordem.push('resposta'); await new Promise(ok => setTimeout(ok, 5)); }, p => { ordem.push('waitUntil'); espera = p; })({}, { statusCode: 200 });
    await espera; await rodada;
  } finally { global.fetch = orig; }
  assert.deepEqual(ordem, ['waitUntil', 'POST', 'resposta', 'PATCH']);
});
