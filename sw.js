// Mostra notificações só para o usuário vinculado neste navegador.
const GLR_PUSH_CACHE = 'glr-push-session-v1';
const GLR_PUSH_SESSION = '/__glr_push_session';
const ROTAS_PUSH = new Set(['/index.html#notificacoes', '/index.html#decisoes?aba=notificacoes', '/index.html#rastreamento', '/index.html']);

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

async function usuarioPush() {
  try {
    const cache = await caches.open(GLR_PUSH_CACHE);
    const r = await cache.match(GLR_PUSH_SESSION);
    return r ? (await r.text()) : '';
  } catch { return ''; }
}
self.addEventListener('push', event => {
  event.waitUntil((async () => {
    let aviso;
    try { aviso = event.data?.json(); } catch { return; }
    const usuario = aviso?.recipient;
    if (!usuario || usuario !== await usuarioPush()) return;
    await self.registration.showNotification(aviso.title || 'GLR Consultoria', {
      body: aviso.body || '',
      icon: '/img/brand/glr-monogram-192.png',
      badge: '/img/brand/glr-monogram-192.png',
      tag: aviso.tag || undefined,
      data: { usuario, url: aviso.url },
    });
    if (usuario !== await usuarioPush()) {
      const abertas = await self.registration.getNotifications();
      abertas.filter(n => n.data?.usuario === usuario).forEach(n => n.close());
    }
  })());
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    const { usuario, url } = event.notification.data || {};
    if (!usuario || usuario !== await usuarioPush() || !ROTAS_PUSH.has(url)) return;
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const w of windows) {
      if (new URL(w.url).origin !== self.location.origin || !('focus' in w)) continue;
      if ('navigate' in w) await w.navigate(url);
      return w.focus();
    }
    if (self.clients.openWindow) return self.clients.openWindow(url);
  })());
});
