// Avisos operacionais são internos e não podem aproveitar a lista global de inscritos.
const push = require('./_push-db');
const destinosInternos = new Set(['/index.html#decisoes?aba=notificacoes', '/index.html#rastreamento']);

async function enviarAvisoEquipe({ tag = 'sistema', url } = {}, deps = push) {
  // O emissor compartilhado recusa a operação antes mesmo de ler a lista de inscritos na pausa.
  let webpush;
  try { webpush = deps.vapid(); } catch { return 0; }
  let staffRows, portais, subs;
  try {
    [staffRows, portais, subs] = await Promise.all([
      deps.db('glr_staff?ativo=eq.true&select=user_id'),
      deps.config('glr_portal_configs'),
      deps.db('push_subscriptions?select=user_id,endpoint,p256dh,auth,criado_em'),
    ]);
  } catch { return 0; }
  if (![staffRows, portais, subs].every(Array.isArray)) return 0;
  const equipe = new Set(staffRows.map(x => String(x.user_id)));
  const perfis = new Map();
  let enviados = 0;
  for (const s of subs) {
    const id = String(s.user_id || '');
    if (!(Date.parse(s.criado_em)>=push.inicioRetomada()) || !equipe.has(id) || !s.endpoint || !s.p256dh || !s.auth) continue;
    if (!perfis.has(id)) perfis.set(id, await deps.usuarioPerfil(id, portais, equipe).catch(() => null));
    if (perfis.get(id)?.tipo !== 'consultoria') continue;
    const payload = JSON.stringify({
      recipient: id, title: 'GLR Consultoria', body: 'Há novos avisos internos. Abra a GLR para conferir.',
      url: destinosInternos.has(url) ? url : '/index.html#decisoes?aba=notificacoes',
      tag: 'glr-interno-' + String(tag).replace(/[^\w-]/g,'').slice(0,70),
    });
    try {
      await webpush.sendNotification({endpoint:s.endpoint,keys:{p256dh:s.p256dh,auth:s.auth}},payload,{TTL:300});
      enviados++;
    } catch { /* um dispositivo indisponível não interrompe o histórico ou a rotina */ }
  }
  return enviados;
}
module.exports = { enviarAvisoEquipe };
