// ============================================================
// GLR Consultoria — Registro das rodadas automáticas (tabela glr_rodadas)
// ------------------------------------------------------------
// Uma linha por rodada. Serve para duas coisas:
//   • trava: a chave primária (slot) garante que o mesmo horário não roda duas
//     vezes, mesmo com várias rodadas começando no mesmo segundo;
//   • saúde: guarda se terminou bem, com erro, ou se ficou no meio do caminho.
//     Quem lê é o monitor (api/_saude-sistema.js) e o Painel de Saúde.
// ============================================================
const { AsyncLocalStorage } = require('node:async_hooks');
const URL_REST = 'https://rrodqlejqyaoomutriiw.supabase.co/rest/v1/glr_rodadas';
const contexto = new AsyncLocalStorage();

function cab(prefer) {
  const k = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return { 'Content-Type': 'application/json', apikey: k, Authorization: `Bearer ${k}`, Prefer: prefer };
}
// "2026-12-21-08h-saldo" → saldo; "2026-12-21-16h" → acompanhamento; "2026-12-21-completa" → completa
function rodadaDoSlot(slot) {
  const resto = String(slot).replace(/^\d{4}-\d{2}-\d{2}-?/, '').replace(/^\d{2}h(\d{2})?-?/, '');
  return resto || 'acompanhamento';
}

// true = este processo ficou com a rodada; false = já foi feita. Falha do banco sobe como erro.
async function reservar(slot) {
  const r = await fetch(`${URL_REST}?on_conflict=slot`, { method: 'POST', headers: cab('resolution=ignore-duplicates,return=representation'),
    body: JSON.stringify({ slot, rodada: rodadaDoSlot(slot) }) });
  if (!r.ok) throw new Error(`Não reservei a rodada ${slot}: HTTP ${r.status}`);
  const nova = (await r.json()).length > 0, ctx = contexto.getStore();
  if (nova && ctx) ctx.slot = slot;
  return nova;
}
async function terminar(slot, erro) {
  const r = await fetch(`${URL_REST}?slot=eq.${encodeURIComponent(slot)}`, { method: 'PATCH', headers: cab('return=minimal'),
    body: JSON.stringify({ terminada_em: new Date().toISOString(), status: erro ? 'erro' : 'ok', erro: erro ? String(erro.message || erro).slice(0, 500) : null }) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
}

// Trabalho em segundo plano da rodada: a linha só fecha quando todos terminam.
function emFundo(waitUntil, promessa) {
  const ctx = contexto.getStore();
  if (ctx) ctx.pendentes.push(promessa);
  return waitUntil(promessa);
}
// Erro que a rodada tratou sozinha (não derruba a resposta), mas precisa aparecer na saúde.
function falhou(rotulo, erro) {
  console.error(`[${rotulo}] falhou`, erro);
  const ctx = contexto.getStore();
  if (ctx) ctx.erro = ctx.erro || erro || new Error('falhou');
}
// Envolve um handler: se ele reservar uma rodada, fecha a linha no fim (ok ou erro).
// O waitUntil entra antes de começar: o Vercel congela a função assim que a resposta sai, e o que o
// handler ainda faz depois dela (gravar consumo, fechar a linha) ficaria no meio do caminho.
function acompanhar(handler, waitUntil) {
  return (req, res) => contexto.run({ slot: null, erro: null, pendentes: [] }, async () => {
    const ctx = contexto.getStore();
    let acabou; waitUntil(new Promise(ok => { acabou = ok; }));
    try { return await handler(req, res); }
    catch (e) { ctx.erro = e; throw e; }
    finally {
      const respostaRuim = res.statusCode >= 500;
      const fechar = ctx.slot ? Promise.allSettled(ctx.pendentes).then(rs => {
        const ruim = rs.find(x => x.status === 'rejected');
        return terminar(ctx.slot, ctx.erro || ruim?.reason || (respostaRuim ? `resposta HTTP ${res.statusCode}` : null));
      }).catch(e => console.warn('[rodadas] não fechei', ctx.slot, e.message)) : Promise.resolve();
      fechar.then(acabou);
    }
  });
}
module.exports = { reservar, terminar, emFundo, falhou, acompanhar, rodadaDoSlot };
