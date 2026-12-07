const slider = document.getElementById('margem');
const format = new Intl.NumberFormat('pt-BR',{maximumFractionDigits:2});
slider.addEventListener('input',() => {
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
  const offer = document.querySelector('.offer-card');
  new IntersectionObserver(([item]) => {
    bar.classList.toggle('at-offer',item.isIntersecting);
    bar.inert = item.isIntersecting;
  },{threshold:0.22}).observe(offer);
}
