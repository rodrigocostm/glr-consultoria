// ============================================================
// GLR Consultoria — Aviso no celular (push) para problemas do sistema
// ------------------------------------------------------------
// Mesmo canal do aviso de venda (push-cron.js): web-push para os aparelhos em
// push_subscriptions. Usado quando algo para a operação — ex.: a cota diária
// da Tiops estourou e a sincronização de pedidos/ADS parou até 21h.
// Sem VAPID configurada não envia nada (e não quebra quem chamou).
// Arquivo com "_" na frente: não vira rota na Vercel.
// ============================================================
const { vapid, assinaturasEquipe } = require('./_push-db');

// Só a equipe GLR recebe: o texto cita clientes e lojas de toda a carteira.
async function avisar(sbSelect, titulo, corpo, tag, url, listar = assinaturasEquipe) {
  let webpush;
  try { webpush = vapid(); } catch { return 0; }
  const subs = await listar().catch(() => []);
  let n = 0;
  for (const s of subs) {
    const payload = JSON.stringify({ recipient: s.user_id, title: titulo, body: corpo, url: url || '/index.html', tag: tag || 'sistema' });
    try { await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload); n++; } catch (e) { /* aparelho que saiu: o push-cron limpa */ }
  }
  return n;
}

module.exports = { avisar };
