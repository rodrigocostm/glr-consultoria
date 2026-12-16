'use strict';
// Cron próprio do executor. Não faz parte do agente-cron de 300 s.
const { cronAuthorized } = require('./_auth');

module.exports = async function handler(req, res) {
  if (!cronAuthorized(req)) return res.status(401).json({ error: 'unauthorized' });
  try {
    const out = await require('./_executor-rodada').rodarTodos();
    return res.status(200).json(out);
  } catch (e) {
    if (e.semTabela) return res.status(200).json({ ok: false, aviso: 'Tabelas do executor ainda não existem. Rode supabase-executor-zion.sql no Supabase antes de publicar.' });
    console.error('[executor-cron]', e.message);
    return res.status(500).json({ error: 'Falha na rodada do executor.' });
  }
};
