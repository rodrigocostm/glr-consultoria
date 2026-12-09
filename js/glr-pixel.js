// Pixel da Meta (mesmo do /metodo-glr) para as páginas públicas de leads.
// Usa o pixel de imagem (facebook.com/tr): a CSP do site não libera o
// fbevents.js e assim nenhum JavaScript de terceiros roda no domínio do portal.
// Só envia depois que a pessoa aceita no aviso "Medição de anúncios".
// Uso: <script src="/js/glr-pixel.js" data-pagina="/shopee.html" defer></script>
// e, no envio do formulário, window.glrMarketing?.lead().
(() => {
  const PIXEL_ID = '441794228714622';
  const ORIGEM = 'https://consultoriaglr.com.br';
  const script = document.currentScript;
  const pagina = script?.dataset.pagina;
  if (!pagina) return;
  const key = 'glr-marketing-v1:' + pagina;
  const sixMonths = 180*24*60*60*1000;
  const sentEvents = new Set();
  let leadPending = false;
  let reopened = false;

  const style = document.createElement('style');
  style.textContent = `
    .marketing-consent[hidden],.marketing-settings[hidden]{display:none}
    .marketing-consent{position:fixed;left:16px;right:16px;bottom:16px;z-index:9999;display:flex;align-items:center;justify-content:space-between;gap:14px 24px;max-width:960px;margin:0 auto;padding:14px 18px;background:#fff;border:1px solid #E3E7EF;border-radius:12px;box-shadow:0 20px 50px rgba(10,10,10,.18);font:13px/1.45 system-ui,-apple-system,'Segoe UI',sans-serif;color:#4B5468;text-align:left}
    .marketing-consent h2{font-size:15px;color:#0D1322;margin:0 0 4px;letter-spacing:0}
    .marketing-consent p{margin:0}
    .marketing-consent a{display:inline-block;margin-top:5px;color:var(--glr-pixel-cor,#0B4FE0);font-weight:600}
    .marketing-actions{display:flex;gap:8px;flex:none}
    .marketing-actions button{min-height:44px;padding:8px 14px;border-radius:8px;font:inherit;font-weight:700;cursor:pointer;border:1px solid #E3E7EF;background:#F4F6FA;color:#0D1322}
    .marketing-actions #marketing-accept{background:var(--glr-pixel-cor,#0B4FE0);border-color:var(--glr-pixel-cor,#0B4FE0);color:#fff}
    .marketing-settings{border:0;padding:0;background:transparent;color:inherit;font:inherit;text-decoration:underline;cursor:pointer}
    .marketing-pixel{display:none}
    @media(max-width:640px){.marketing-consent{display:block;left:10px;right:10px;bottom:10px}.marketing-actions{margin-top:10px}.marketing-actions button{flex:1}}`;
  document.head.append(style);

  const panel = document.createElement('section');
  panel.className = 'marketing-consent';
  panel.id = 'marketing-consent';
  panel.hidden = true;
  panel.setAttribute('aria-labelledby','marketing-consent-title');
  panel.innerHTML = `<div>
      <h2 id="marketing-consent-title">Medição de anúncios</h2>
      <p>Se você aceitar, enviaremos à Meta uma visualização desta página e o aviso de que você enviou o formulário, para medir nossos anúncios. Não enviamos seu nome nem seu WhatsApp. A Meta pode receber dados técnicos do navegador e o identificador do clique no anúncio, quando presente. Sua escolha é lembrada neste navegador por até seis meses. Você pode alterá-la no rodapé.</p>
      <a href="https://www.facebook.com/policies/cookies/" target="_blank" rel="noopener noreferrer">Como a Meta usa cookies <span aria-label="(abre em outra aba)">↗</span></a>
    </div>
    <div class="marketing-actions">
      <button id="marketing-reject" type="button">Rejeitar marketing</button>
      <button id="marketing-accept" type="button">Aceitar marketing</button>
    </div>`;
  document.body.append(panel);
  const settings = document.getElementById('marketing-settings');

  function readChoice() {
    try {
      const value = JSON.parse(localStorage.getItem(key));
      const age = Date.now()-value?.at;
      if (age>=0 && age<sixMonths && ['accepted','rejected'].includes(value?.choice)) return value.choice;
    } catch (_) { /* Sem storage, o marketing fica desligado. */ }
    return null;
  }

  function naPagina() {
    if (location.origin !== ORIGEM) return false;
    const semHtml = pagina.replace(/\.html$/,'');
    return location.pathname === pagina || location.pathname === semHtml;
  }

  function send(ev) {
    if (sentEvents.has(ev) || readChoice() !== 'accepted' || !naPagina()) return;
    sentEvents.add(ev);
    const landing = new URL(ORIGEM + pagina);
    const clickId = new URLSearchParams(location.search).get('fbclid');
    // Mantém a atribuição do clique no anúncio sem mandar outros parâmetros da URL.
    if (clickId && /^[a-zA-Z0-9._-]{1,512}$/.test(clickId)) landing.searchParams.set('fbclid',clickId);
    const url = new URL('https://www.facebook.com/tr');
    url.search = new URLSearchParams({ id:PIXEL_ID, ev, dl:landing.href, ts:String(Date.now()) });
    const pixel = document.createElement('img');
    pixel.hidden = true;
    pixel.className = 'marketing-pixel';
    pixel.alt = '';
    pixel.width = 1;
    pixel.height = 1;
    pixel.referrerPolicy = 'no-referrer';
    pixel.src = url.href;
    document.body.append(pixel);
  }

  function display(visible) {
    panel.hidden = !visible;
    settings?.setAttribute('aria-expanded',String(visible));
  }

  function choose(choice) {
    try { localStorage.setItem(key,JSON.stringify({ choice, at:Date.now() })); } catch (_) {}
    display(false);
    if (reopened) settings?.focus();
    reopened = false;
    if (choice === 'accepted') { send('PageView'); if (leadPending) send('Lead'); }
  }

  document.getElementById('marketing-reject').addEventListener('click',() => choose('rejected'));
  document.getElementById('marketing-accept').addEventListener('click',() => choose('accepted'));
  if (settings) {
    settings.setAttribute('aria-controls','marketing-consent');
    settings.addEventListener('click',() => { reopened = true; display(true); document.getElementById('marketing-reject').focus(); });
    settings.hidden = false;
  }
  const choice = readChoice();
  display(choice === null);
  if (choice === 'accepted') send('PageView');

  window.glrMarketing = { lead() { leadPending = true; send('Lead'); } };
})();
