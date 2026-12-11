// Um único calendário para relatórios do portal e autorização no servidor.
(function () {
  const fuso = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' });
  function hoje(agora = new Date()) {
    const p = Object.fromEntries(fuso.formatToParts(agora).map(x => [x.type, x.value]));
    return [p.year, p.month, p.day].join('-');
  }
  function mes(agora) { const ate = hoje(agora); return { de: ate.slice(0, 8) + '01', ate }; }
  function restrito(cfg) { return cfg?.faturamentoSomenteMes === true; }
  function restringir(de, ate, agora) {
    const m = mes(agora);
    const valido = d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) &&
      Number.isFinite(Date.parse(d)) && new Date(d).toISOString().slice(0, 10) === d;
    const inicio = valido(de) && de > m.de ? de : m.de, fim = valido(ate) && ate < m.ate ? ate : m.ate;
    return inicio > fim ? m : { de: inicio, ate: fim };
  }
  const api = { hoje, mes, restrito, restringir };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.PortalPeriodo = api;
})();
