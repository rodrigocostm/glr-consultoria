const slider = document.getElementById('margem');
const format = new Intl.NumberFormat('pt-BR',{maximumFractionDigits:2});
slider?.addEventListener('input',() => {
  const margin = Number(slider.value);
  document.getElementById('pct').textContent = format.format(margin)+'%';
  document.getElementById('roas').textContent = format.format(100/margin)+'×';
  slider.setAttribute('aria-valuetext',margin+' por cento de margem');
});
const own = new URLSearchParams(location.search);
for (const link of document.querySelectorAll('[data-checkout]')) {
  const dest = new URL(link.href);
  for (const key of ['utm_source','utm_medium','utm_campaign','utm_content','utm_term','utm_id']) {
    if (own.get(key)) dest.searchParams.set(key,own.get(key).slice(0,200));
  }
  link.href = dest.href;
}
if ('IntersectionObserver' in window) {
  const bar = document.querySelector('.mobile-cta');
  const targets = document.querySelectorAll('#compra [data-checkout], .offer-buy [data-checkout]');
  const seen = new Set();
  const io = new IntersectionObserver(entries => {
    for (const item of entries) { if (item.isIntersecting) seen.add(item.target); else seen.delete(item.target); }
    bar.classList.toggle('at-offer', seen.size > 0);
    bar.inert = seen.size > 0;
  },{threshold:0.2});
  targets.forEach(e => io.observe(e));
}

// Only the Método GLR landing page owns this opt-in. Use Meta's image Pixel
// so no third-party JavaScript can run on the authenticated portal's origin.
(() => {
  const panel = document.getElementById('marketing-consent');
  const settings = document.getElementById('marketing-settings');
  const reject = document.getElementById('marketing-reject');
  const accept = document.getElementById('marketing-accept');
  if (!panel || !settings || !reject || !accept) return;
  const key = 'glr-metodo-marketing-v2';
  const previousKey = 'glr-metodo-marketing-v1';
  const sixMonths = 180*24*60*60*1000;
  let sent = false;
  let reopened = false;

  function sendPageView() {
    if (sent || location.origin !== 'https://consultoriaglr.com.br' ||
        !/^\/metodo-glr(?:\/index\.html|\/)?$/.test(location.pathname)) return;
    sent = true;
    const landing = new URL('https://consultoriaglr.com.br/metodo-glr');
    const clickId = new URLSearchParams(location.search).get('fbclid');
    // Keep attribution for a Meta ad click without sending arbitrary query
    // strings, such as an email or a referral from another part of the site.
    if (clickId && /^[a-zA-Z0-9._-]{1,512}$/.test(clickId)) landing.searchParams.set('fbclid',clickId);
    for (const id of ['441794228714622', '2174419826382576']) {
      const url = new URL('https://www.facebook.com/tr');
      url.search = new URLSearchParams({ id, ev:'PageView', dl:landing.href, ts:String(Date.now()) });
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
  }

  function readChoice(storageKey) {
    try {
      const value = JSON.parse(localStorage.getItem(storageKey));
      const age = Date.now()-value?.at;
      if (age>=0 && age<sixMonths && ['accepted','rejected'].includes(value?.choice)) return value.choice;
    } catch (_) { /* Storage can be unavailable; opt-in is off by default. */ }
    return null;
  }

  function display(visible) {
    panel.hidden = !visible;
    settings.setAttribute('aria-expanded',String(visible));
  }

  function choose(choice) {
    try { localStorage.setItem(key,JSON.stringify({ choice, at:Date.now() })); } catch (_) {}
    display(false);
    if (reopened) settings.focus();
    reopened = false;
    if (choice === 'accepted') sendPageView();
  }

  reject.addEventListener('click',() => choose('rejected'));
  accept.addEventListener('click',() => choose('accepted'));
  settings.addEventListener('click',() => {
    reopened = true;
    display(true);
    reject.focus();
  });
  settings.hidden = false;
  // Keep a prior opt-out, but ask again before sending to the new pixel.
  const choice = readChoice(key) ?? (readChoice(previousKey) === 'rejected' ? 'rejected' : null);
  display(choice === null);
  if (choice === 'accepted') sendPageView();
})();
