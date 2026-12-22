// Cron dos agentes executores: de hora em hora, separado do agente-cron.
// Só entra cliente ativo em glr_cliente_politica; em simulação nada é enviado ao marketplace.
const rodadas = require('./_rodadas');
const { waitUntil } = require('@vercel/functions');

async function handler(req, res) {
  if (!require('./_auth').cronAuthorized(req)) return res.status(401).json({ error: 'unauthorized' });
  const agora = new Date(Date.now() - 3 * 3600e3).toISOString(), slot = `${agora.slice(0, 10)}-${agora.slice(11, 13)}h-executor`;
  if (!(await rodadas.reservar(slot))) return res.status(200).json({ ok: true, skip: `rodada ${slot} já executada` });
  const h = require('./_executor-ambiente').criar();
  try {
    const r = await require('./_executor-rodada').rodar(h);
    // falha de um cliente inteiro aparece no Painel de Saúde; falha de um agente fica no painel do cliente
    const ruim = r.feitos.find(x => x.erro && x.propostas === undefined); if (ruim) rodadas.falhou('executor', new Error(`${ruim.cliente}: ${ruim.erro}`));
    console.log('[executor]', JSON.stringify(r).slice(0, 3000));
    return res.status(200).json({ ok: true, ...r });
  } finally { await h.gravarConsumo(); }
}
module.exports = rodadas.acompanhar(handler, waitUntil);
