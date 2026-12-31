'use strict';
// O que os agentes executores usam do mundo de fora: banco, Tiops, Adman, IA e relógio.
// Os testes montam o próprio objeto com as mesmas funções.
const F = require('./_executor-fila');
const consumo = require('./_consumo');

async function chamar(chave, action, params) {
  for (let n = 0; ; n++) {
    consumo.contar(action);
    const r = await fetch('https://mcp.tiops.com.br', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-api-key': chave }, body: JSON.stringify({ action, params: params || {} }), signal: AbortSignal.timeout(45000) });
    const j = await r.json().catch(() => ({}));
    if (r.ok && !(j.status && j.status !== 200) && !(j.error && String(j.error).trim())) return j;
    const det = String(j.error || j.message || j.data?.message || j.data?.error || `Erro na ação ${action} (${j.status || r.status})`);
    // a Tiops às vezes recusa por engano dizendo que o plano não cobre; nada chegou ao marketplace, então dá para repetir
    if (n >= 2 || !/plano cobre|contas conectadas/i.test(det)) throw new Error(det);
    await new Promise(ok => setTimeout(ok, 1500 * (n + 1)));
  }
}
function criar() {
  const chave = process.env.MCP_API_KEY; let adman;
  return { ...F, agora: () => Date.now(), anthropicKey: process.env.ANTHROPIC_API_KEY, geminiKey: process.env.GEMINI_API_KEY, t: (a, p) => { if (!chave) throw new Error('MCP_API_KEY ausente'); return chamar(chave, a, p); },
    adman: () => (adman ??= (async () => { const A = require('./_adman'); return (await A.disponivel()) ? A.criarCliente() : null; })()),
    gravarConsumo: () => consumo.gravar(F.sbSelect, F.sbUpsert, 'agentes').catch(e => console.warn('[executor] consumo:', e.message)) };
}
module.exports = { criar };
