(() => {
  'use strict';

  const displayMode = window.matchMedia('(display-mode: standalone)');
  const key = 'glr.install-notice.v1';
  const dismissedFor = 7 * 24 * 60 * 60 * 1000;
  const ua = navigator.userAgent || '';
  const ios = /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const android = /Android/.test(ua);
  const embedded = /Instagram|FBAN|FBAV|Line\/|\bwv\b/.test(ua);
  const desktopSafari = !ios && /Macintosh/.test(ua) &&
    /Version\/(?:1[7-9]|[2-9]\d)\b.*Safari\//.test(ua);
  let nativePrompt, card, action, instructions, waitingForApp, closed = false;
  const standalone = () => displayMode.matches || navigator.standalone === true;

  // This browser preference stores no session or account data.
  function readPreference() {
    try { return localStorage.getItem(key); } catch { return null; }
  }
  function close(installed) {
    closed = true;
    card?.remove();
    try { localStorage.setItem(key, installed ? 'installed' : String(Date.now() + dismissedFor)); } catch {}
  }
  function suppressed() {
    const pref = readPreference();
    return closed || standalone() || pref === 'installed' || Number(pref) > Date.now();
  }

  function manualMode() {
    if (ios) return embedded ? 'ios-embedded' : 'ios';
    if (android) return embedded ? 'android-embedded' : 'android';
    if (desktopSafari) return 'mac';
    return '';
  }

  function update() {
    const mode = nativePrompt ? 'native' : manualMode();
    if (suppressed() || !mode) {
      if (card) card.hidden = true;
      return;
    }
    if (document.getElementById('glr-loading-inicial')) {
      if (!waitingForApp) {
        waitingForApp = new MutationObserver(() => {
          if (!document.getElementById('glr-loading-inicial')) {
            waitingForApp.disconnect();
            waitingForApp = null;
            update();
          }
        });
        waitingForApp.observe(document.body, { childList: true });
      }
      return;
    }
    if (!card) {
      card = document.createElement('aside');
      card.className = 'glr-install';
      card.setAttribute('aria-labelledby', 'glr-install-title');
      card.innerHTML = `
        <header>
          <img src="/img/brand/glr-monogram-192.png" alt="" width="44" height="44">
          <strong id="glr-install-title">Instale o app da GLR</strong>
          <button type="button" class="glr-install-close" aria-label="Fechar aviso de instalação"><span aria-hidden="true">×</span></button>
        </header>
        <p>Acesse a GLR como um app, sem precisar procurar a aba no navegador.</p>
        <button type="button" class="glr-install-cta" aria-controls="glr-install-steps"></button>
        <p id="glr-install-steps" role="status" hidden></p>`;
      document.body.appendChild(card);
      action = card.querySelector('.glr-install-cta');
      instructions = card.querySelector('#glr-install-steps');
      card.querySelector('.glr-install-close').addEventListener('click', () => close(false));
      action.addEventListener('click', activate);
    }
    action.textContent = mode === 'native' ? 'Instalar app da GLR' :
      mode === 'mac' ? 'Como adicionar ao Dock' :
      mode.endsWith('-embedded') ? 'Como abrir no navegador' : 'Adicionar à Tela de Início';
    if (mode === 'native') action.removeAttribute('aria-expanded');
    else action.setAttribute('aria-expanded', String(!instructions.hidden));
    // Do not cover the login/portal controls while the mobile keyboard is visible.
    const viewport = window.visualViewport;
    card.hidden = !!(viewport && viewport.scale <= 1.01 && window.innerHeight - viewport.height > 150);
  }

  async function activate() {
    const prompt = nativePrompt;
    if (prompt) {
      nativePrompt = null;
      action.disabled = true;
      try {
        await prompt.prompt();
        const { outcome } = await prompt.userChoice;
        if (outcome === 'accepted') close(true);
        else close(false);
      } catch {
        if (manualMode()) update();
        else {
          instructions.textContent = 'Procure a opção “Instalar app” no menu do navegador.';
          instructions.hidden = false;
        }
      } finally {
        action.disabled = false;
      }
      return;
    }
    const messages = {
      ios: 'No Safari, toque em Compartilhar → Adicionar à Tela de Início. Se aparecer “Abrir como App da Web”, deixe essa opção ligada e toque em Adicionar.',
      'ios-embedded': 'Abra consultoriaglr.com.br no Safari. Entre no sistema e toque em Compartilhar → Adicionar à Tela de Início.',
      android: 'Abra o menu ⋮ do navegador e toque em “Instalar app” ou “Adicionar à tela inicial”.',
      'android-embedded': 'Abra consultoriaglr.com.br no Chrome. Entre no sistema, abra o menu ⋮ e toque em “Instalar app” ou “Adicionar à tela inicial”.',
      mac: 'No Safari, abra o menu Arquivo e selecione “Adicionar ao Dock”.'
    };
    instructions.textContent = messages[manualMode()] || 'Procure a opção “Instalar app” no menu do navegador.';
    instructions.hidden = !instructions.hidden;
    action.setAttribute('aria-expanded', String(!instructions.hidden));
  }

  window.addEventListener('beforeinstallprompt', event => {
    if (suppressed()) { event.preventDefault(); return; }
    event.preventDefault();
    nativePrompt = event;
    update();
  });
  window.addEventListener('appinstalled', () => close(true));
  displayMode.addEventListener?.('change', update);
  window.visualViewport?.addEventListener('resize', () => { if (card) update(); });
  window.addEventListener('pageshow', update);
  // Reuse the existing push worker. Registration alone does not request notifications.
  window.addEventListener('load', () => {
    navigator.serviceWorker?.register('/sw.js').catch(() => {});
  }, { once: true });
  update();
})();
