(function(root) {
  const chave = (mkt, id) => mkt + ':' + id;
  function ler(storage) {
    try {
      const obj = JSON.parse(storage.getItem('glr_promo_ads_pct') || '{}');
      return obj && typeof obj === 'object' && !Array.isArray(obj) ? obj : {};
    } catch { return {}; }
  }
  function obterManual(storage, mkt, id) {
    const mapa = ler(storage), k = chave(mkt, id);
    const raw = Object.hasOwn(mapa, k) ? mapa[k] : mapa[id];
    if (raw == null || raw === '') return null;
    const n = Number(raw);
    return Number.isFinite(n) && n >= 0 ? n : null;
  }
  function salvarManual(storage, mkt, id, valor) {
    const mapa = ler(storage), texto = String(valor ?? '').trim().replace(',', '.');
    const n = Number(texto);
    if (texto && (!Number.isFinite(n) || n < 0)) return false;
    // null na chave nova significa automático, mesmo se restou um ajuste legado.
    mapa[chave(mkt, id)] = texto ? n : null;
    storage.setItem('glr_promo_ads_pct', JSON.stringify(mapa));
    return true;
  }
  async function lerMes(base, mkt, ids, agora = new Date()) {
    if (!base || !['ml','shopee'].includes(mkt)) return null;
    try {
      const hoje = agora.toLocaleDateString('sv-SE', { timeZone:'America/Sao_Paulo' });
      const ini = hoje.slice(0, 7) + '-01';
      const dados = await base.carregar();
      for (const id of new Set(ids.filter(Boolean).map(String))) {
        const info = dados?.[base.chave(mkt,id)];
        if (!info || !base.cobre(info,ini) || !base.cobreAds(info,ini)) continue;
        const {faturamento, ads} = base.somar(info,ini,hoje);
        if (faturamento > 0 && Number.isFinite(ads) && ads >= 0) return {pct:ads/faturamento*100, valor:ads};
      }
    } catch {}
    return null;
  }
  const selecionar = (manual, mes) => manual != null ? {pct:manual, fonte:'manual'} : mes ? {...mes, fonte:'tacos'} : {pct:null, fonte:'indisponivel'};
  const api = { lerMes, obterManual, salvarManual, selecionar };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GLRPromoAds = api;
})(typeof window !== 'undefined' ? window : globalThis);
