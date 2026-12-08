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
