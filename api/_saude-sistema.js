// ============================================================
// GLR Consultoria — Saúde do sistema (Painel de Saúde + alerta)
// ------------------------------------------------------------
// Roda a cada 15 min (api/agente-cron.js ?rodada=monitor) e junta num lugar só:
//   • contas de marketplace desconectadas (o próprio monitor de conexões);
//   • rodada automática que não rodou, deu erro ou parou no meio (glr_rodadas);
//   • sincronização de pedidos parada;
//   • serviços pagos por fora: crédito do Google AI Studio (fotos), crédito da
//     Anthropic (textos e agentes) e assinatura da Adman (ADS do Mercado Livre).
// Avisa a equipe só quando algo muda (entrou ou saiu um problema). O estado fica
// em glr_sync_estado sistema / saude_sistema / todas, que a tela lê.
// Nada aqui altera marketplace, campanha ou preço.
// ============================================================
const MIN = 60000, H = 3600e3, BRT = 3 * H;
// As linhas de antes disso vieram da agenda antiga, que se sobrescrevia e perdia rodadas:
// não servem para dizer que uma rodada faltou.
const INICIO_REGISTRO = '2026-12-22T04:15:00Z';

// Quando cada rodada deveria acontecer (hora de Brasília) e quanto pode atrasar até virar problema.
const horas = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const AGENDA = [
  { rodada: 'completa', nome: 'Revisão diária dos agentes de ADS', horas: [7], tolera: 75 },
  { rodada: 'gerente', nome: 'Gerente de Conta (plano do dia)', horas: [8], tolera: 75 },
  { rodada: 'resumo', nome: 'Resumo da manhã', horas: [8], tolera: 75 },
  { rodada: 'relatorio', nome: 'Relatório semanal dos clientes', horas: [8], diaSemana: 1, tolera: 75 },
  { rodada: 'retencao', nome: 'Agente de Retenção', horas: [7], tolera: 75 },
  { rodada: 'onboarding', nome: 'Agente de Onboarding', horas: [7], tolera: 75 },
  { rodada: 'blog', nome: 'Rascunhos do blog', horas: [6], tolera: 75 },
  { rodada: 'adman', nome: 'ADS do Mercado Livre pela Adman', horas: [9], tolera: 75 },
  { rodada: 'precos', nome: 'Rastreamento de preços', horas: [8], tolera: 90 },
  { rodada: 'score', nome: 'Registro diário do score', horas: [23], tolera: 120 },
  { rodada: 'acompanhamento', nome: 'Acompanhamento dos ADS no dia', horas: [12, 16, 20], tolera: 75 },
  { rodada: 'saldo', nome: 'Saldo de ADS da Shopee', horas: horas(6, 23), tolera: 130 },
  { rodada: 'saude-api', nome: 'Conferência de pedidos', horas: horas(0, 23), tolera: 130 },
  { rodada: 'custos', nome: 'Produtos vendidos sem custo', horas: horas(0, 23), tolera: 130 },
  { rodada: 'fila', nome: 'Fila Única de Exceções', horas: horas(6, 22), tolera: 130 },
  { rodada: 'executor', nome: 'Agentes executores', horas: horas(0, 23), tolera: 130 },
  { rodada: 'perguntas', nome: 'Perguntas do Mercado Livre', horas: horas(8, 22), tolera: 130 },
];

// Último horário em que a rodada já deveria estar registrada (ms), contando a tolerância.
function ultimoEsperado(r, agora) {
  const limite = agora - r.tolera * MIN;
  for (let d = 0; d < 8; d++) {
    const dia = new Date(limite - BRT - d * 24 * H);
    if (r.diaSemana != null && dia.getUTCDay() !== r.diaSemana) continue;
    const base = Date.UTC(dia.getUTCFullYear(), dia.getUTCMonth(), dia.getUTCDate()) + BRT;
    for (const h of [...r.horas].reverse()) if (base + h * H <= limite) return base + h * H;
  }
  return null;
}

const quando = ms => new Date(ms - BRT).toISOString().replace(/^\d{4}-(\d\d)-(\d\d)T(\d\d):(\d\d).*/, '$2/$1 às $3h$4');

// Puro: linhas de glr_rodadas (mais novas primeiro) → problemas
function problemasDasRodadas(linhas, agora, inicioRegistro) {
  const saida = [];
  for (const r of AGENDA) {
    const ult = linhas.find(l => l.rodada === r.rodada), esperado = ultimoEsperado(r, agora);
    const iniciou = ult ? Date.parse(ult.iniciada_em) : 0;
    if (esperado && esperado > inicioRegistro && iniciou < esperado - 5 * MIN) {
      saida.push({ chave: `rodada:${r.rodada}`, area: 'rotina', nivel: 'critico', titulo: `${r.nome}: não rodou`,
        detalhe: `Era para ter rodado em ${quando(esperado)}.${ult ? ` Última vez: ${quando(iniciou)}.` : ''}`, acao: 'O sistema tenta de novo no próximo horário. Se repetir, abra um chamado técnico.' });
    } else if (ult?.status === 'erro') {
      saida.push({ chave: `rodada:${r.rodada}`, area: 'rotina', nivel: 'critico', titulo: `${r.nome}: terminou com erro`,
        detalhe: `${quando(iniciou)}: ${String(ult.erro || 'sem detalhe').slice(0, 240)}`, acao: 'Some sozinho quando a próxima rodada terminar bem.' });
    } else if (ult?.status === 'rodando' && agora - iniciou > 20 * MIN) {
      saida.push({ chave: `rodada:${r.rodada}`, area: 'rotina', nivel: 'atencao', titulo: `${r.nome}: parou no meio`,
        detalhe: `Começou em ${quando(iniciou)} e não registrou o fim (passou do tempo máximo).`, acao: 'Some sozinho quando a próxima rodada terminar bem.' });
    }
  }
  return saida;
}

function problemasDasConexoes(contas) {
  return Object.entries(contas || {}).filter(([, c]) => c.status === 'erro' || c.status === 'ads').map(([k, c]) => ({
    chave: `conexao:${k}`, area: 'conexao', nivel: c.status === 'erro' ? 'critico' : 'atencao', titulo: `${c.nome}: ${c.status === 'erro' ? 'desconectada' : 'sem permissão de ADS'}`,
    detalhe: c.erro || '', acao: c.acao || '', desde: c.desde || null, mkt: c.mkt, conta: c.id,
  }));
}

const SEM_CREDITO = /prepayment credits are depleted|credit balance is too low|insufficient.*(credit|quota)|exceeded your current quota|billing/i;
const ADMAN_RECUSOU = /subscription has expired|agentic pro|renew the subscription/i;

// Pergunta mínima a cada serviço. null = tudo certo; texto = o motivo da recusa.
async function testarGemini(chave, f = fetch) {
  if (!chave) return 'GEMINI_API_KEY não configurada';
  const r = await f('https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:generateContent', { method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': chave }, body: JSON.stringify({ contents: [{ parts: [{ text: 'ok' }] }], generationConfig: { maxOutputTokens: 1 } }), signal: AbortSignal.timeout(20000) });
  if (r.ok) return null;
  const msg = (await r.json().catch(() => ({}))).error?.message || `HTTP ${r.status}`;
  return SEM_CREDITO.test(msg) || r.status === 401 || r.status === 403 ? msg : undefined; // instabilidade passageira não é crédito
}
async function testarAnthropic(chave, f = fetch) {
  if (!chave) return 'ANTHROPIC_API_KEY não configurada';
  const r = await f('https://api.anthropic.com/v1/messages', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-api-key': chave, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: 'claude-haiku-5-5', max_tokens: 1, messages: [{ role: 'user', content: 'ok' }] }), signal: AbortSignal.timeout(20000) });
  if (r.ok) { const j = await r.json().catch(() => ({})); require('./_ia-uso').registrar('saude-sistema', j.model, j.usage); return null; }
  const msg = (await r.json().catch(() => ({}))).error?.message || `HTTP ${r.status}`;
  return SEM_CREDITO.test(msg) || r.status === 401 || r.status === 403 ? msg : undefined;
}
async function testarAdman(adman) {
  if (!(await adman.disponivel())) return 'Adman não conectada';
  try { await adman.criarCliente().chamar('get_accounts', {}); return null; }
  catch (e) { const m = String(e.message || e); return ADMAN_RECUSOU.test(m) || /reconecte|não conectada/i.test(m) ? m : undefined; }
}
const SERVICOS = {
  gemini: { titulo: 'Google AI Studio sem crédito', acao: 'O dono precisa colocar crédito no Google AI Studio (aistudio.google.com, em Billing). As fotos com IA voltam sozinhas.', impacto: 'Análise e geração de fotos com IA paradas.' },
  anthropic: { titulo: 'Anthropic sem crédito', acao: 'O dono precisa colocar crédito em console.anthropic.com, em Billing.', impacto: 'Chat, planos, títulos e agentes com IA parados.' },
  adman: { titulo: 'Adman recusou o acesso', acao: 'O dono precisa renovar a assinatura no app da Adman. Os ajustes de ADS do Mercado Livre voltam sozinhos.', impacto: 'ADS do Mercado Livre sem ajuste automático.' },
};
// resposta: { gemini: null|texto|undefined }; undefined = não deu para saber → mantém o que estava
function problemasDosServicos(resposta, anterior) {
  const saida = [];
  for (const [k, s] of Object.entries(SERVICOS)) {
    const chave = `servico:${k}`;
    if (resposta[k] === undefined) { if (anterior?.[chave]) saida.push(anterior[chave]); continue; }
    if (resposta[k]) saida.push({ chave, area: 'servico', nivel: 'critico', titulo: s.titulo, detalhe: `${s.impacto} Resposta: ${String(resposta[k]).slice(0, 180)}`, acao: s.acao });
  }
  return saida;
}

function problemaDaSincronizacao(ultimaMs, agora) {
  if (ultimaMs && agora - ultimaMs < 60 * MIN) return [];
  return [{ chave: 'sync:pedidos', area: 'rotina', nivel: 'critico', titulo: 'Sincronização de pedidos parada', detalhe: ultimaMs ? `Nenhuma loja atualiza desde ${quando(ultimaMs)}.` : 'Nenhuma loja atualizada.', acao: 'Os números do dia ficam atrasados até voltar. Abra um chamado técnico.' }];
}

// Junta com o estado anterior: guarda desde quando e diz o que é novo e o que se resolveu.
function comparar(problemas, anterior, agoraIso) {
  const itens = {}, novos = [], resolvidos = [];
  for (const p of problemas) {
    const a = anterior?.[p.chave];
    itens[p.chave] = { ...p, desde: a?.desde || p.desde || agoraIso };
    if (!a) novos.push(itens[p.chave]);
  }
  for (const [k, a] of Object.entries(anterior || {})) if (!itens[k]) resolvidos.push(a);
  return { itens, novos, resolvidos };
}

// h: { sbSelect, sbUpsert, avisar, adman, geminiKey, anthropicKey }
async function monitorar(h, { agora = Date.now(), simular = false } = {}) {
  const agoraIso = new Date(agora).toISOString();
  const ler = (conta, campos = 'cursor') => h.sbSelect('glr_sync_estado', `marketplace=eq.sistema&conta_id=eq.${conta}&recurso=eq.todas&select=${campos}`);
  const [estado, conex, linhas, primeira, sync] = await Promise.all([
    ler('saude_sistema'), ler('conexoes'),
    h.sbSelect('glr_rodadas', `iniciada_em=gte.${new Date(agora - 8 * 24 * H).toISOString()}&rodada=neq.monitor&select=rodada,iniciada_em,terminada_em,status,erro&order=iniciada_em.desc&limit=1000`),
    h.sbSelect('glr_rodadas', `iniciada_em=gte.${INICIO_REGISTRO}&select=iniciada_em&order=iniciada_em.asc&limit=1`),
    h.sbSelect('glr_sync_estado', 'recurso=eq.pedidos&select=ultimo_sucesso&order=ultimo_sucesso.desc.nullslast&limit=1'),
  ]);
  const ant = estado[0]?.cursor || {};
  // o teste da Anthropic e da Adman é de hora em hora; o do Google, em toda passada
  const naHora = !ant.servicos_em || agora - ant.servicos_em > 55 * MIN || Object.keys(ant.itens || {}).some(k => /servico:(anthropic|adman)/.test(k));
  const quieto = p => p.catch(() => undefined);
  const [gemini, anthropic, adman] = await Promise.all([
    quieto(testarGemini(h.geminiKey)), naHora ? quieto(testarAnthropic(h.anthropicKey)) : undefined, naHora ? quieto(testarAdman(h.adman)) : undefined,
  ]);
  const problemas = [
    ...problemasDosServicos({ gemini, anthropic, adman }, ant.itens),
    ...problemaDaSincronizacao(sync[0]?.ultimo_sucesso ? Date.parse(sync[0].ultimo_sucesso) : 0, agora),
    ...problemasDasRodadas(linhas, agora, primeira[0] ? Date.parse(primeira[0].iniciada_em) : agora),
    ...problemasDasConexoes(conex[0]?.cursor?.contas),
  ];
  const { itens, novos, resolvidos } = comparar(problemas, ant.itens, agoraIso);
  const resumo = { problemas: problemas.length, novos: novos.length, resolvidos: resolvidos.length };
  if (simular) return { simulacao: true, ...resumo, itens: Object.values(itens) };
  await h.sbUpsert('glr_sync_estado', { marketplace: 'sistema', conta_id: 'saude_sistema', recurso: 'todas', ultima_tentativa: agoraIso, ultimo_sucesso: agoraIso,
    cursor: { em: agora, servicos_em: naHora ? agora : ant.servicos_em, itens, ultimos_resolvidos: [...resolvidos.map(r => ({ titulo: r.titulo, desde: r.desde, em: agoraIso })), ...(ant.ultimos_resolvidos || [])].slice(0, 20) } }, 'marketplace,conta_id,recurso');
  // conta que cai ou volta já é avisada pelo monitor de conexões; aqui só o resto
  const avisaveis = novos.filter(p => p.area !== 'conexao'), voltaram = resolvidos.filter(p => p.area !== 'conexao');
  if (avisaveis.length) await h.avisar(avisaveis.length === 1 ? avisaveis[0].titulo : `${avisaveis.length} problemas novos no sistema`, avisaveis.slice(0, 5).map(p => `${p.titulo}. ${p.detalhe} ${p.acao}`).join('\n'), 'saude-sistema');
  if (voltaram.length) await h.avisar(voltaram.length === 1 ? `Resolvido: ${voltaram[0].titulo}` : `${voltaram.length} problemas resolvidos`, voltaram.slice(0, 5).map(p => p.titulo).join('\n'), 'saude-sistema');
  return resumo;
}

// Quem vigia o vigia: chamado pelo push-cron (agendador da Vercel, independente do Supabase).
async function vigiar({ sbSelect, reservar, avisar }, agora = Date.now()) {
  const ult = (await sbSelect('glr_rodadas', 'rodada=eq.monitor&select=iniciada_em&order=iniciada_em.desc&limit=1'))[0];
  if (!ult || agora - Date.parse(ult.iniciada_em) < 45 * MIN) return { ok: true };
  const janela = new Date(agora - BRT).toISOString().slice(0, 10) + '-' + String(Math.floor(new Date(agora - BRT).getUTCHours() / 3) * 3).padStart(2, '0') + 'h-vigia';
  if (!(await reservar(janela))) return { ok: false, avisado: true };
  await avisar('O agendador do sistema parou', `As rotinas automáticas não rodam desde ${quando(Date.parse(ult.iniciada_em))}. Pedidos, ADS e avisos estão parados. Abra um chamado técnico.`, 'saude-sistema');
  return { ok: false, avisado: true };
}

module.exports = { AGENDA, ADMAN_RECUSOU, SEM_CREDITO, ultimoEsperado, problemasDasRodadas, problemasDasConexoes, problemasDosServicos, problemaDaSincronizacao, comparar, testarGemini, testarAnthropic, testarAdman, monitorar, vigiar };
