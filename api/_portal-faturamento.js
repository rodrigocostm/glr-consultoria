const { mes } = require('../js/portal-periodo');

// A tela restrita lê apenas a base sincronizada protegida por RLS. Não use
// proxies que devolvem valores históricos agregados, detalhes por ID, ou
// recortes definidos por contratos diferentes de cada marketplace.
const CONSULTAS_VENDAS = new Set([
  'list_orders_detail', 'shopee_list_orders', 'shopee_get_order_detail',
  'shopee_get_escrow_detail', 'shopee_get_escrow_detail_batch', 'shopee_get_escrow_list',
  'ml_ads_campaigns', 'shopee_ads_daily_performance', 'shopee_ads_campaigns',
  'shopee_ads_campaign_daily',
]);
const NUMEROS = ['pedidos','faturamento','unidades','cancelados','valor_cancelado','devolvidos','valor_devolvido','liquido','com_liquido','ads','ads_gmv'];
const safeNumber = v => typeof v === 'number' && Number.isFinite(v);
const camposData = (r, chave) => safeNumber(r.cursor?.[chave]) ? r.cursor[chave] : null;
function recortarResumo(rows, contas, agora) {
  const { de, ate } = mes(agora);
  const mapa = Object.create(null);
  for (const r of rows) {
    const id = String(r.conta_id);
    if (!contas.has(id) || !['ml','shopee','amazon','tiktok','magalu','shein'].includes(r.marketplace)) continue;
    if (!['resumo','pedidos','ads'].includes(r.recurso)) continue;
    const item = mapa[r.marketplace + ':' + id] ||= { dias: {}, historicoAte: null };
    if (r.recurso === 'pedidos') {
      item.historicoAte = camposData(r, 'historico_ate');
      item.ultimoSucesso = r.ultimo_sucesso;
    } else if (r.recurso === 'ads') {
      item.adsHistAte = r.ultimo_sucesso ? camposData(r, 'hist_ate') : null;
    } else {
      item.resumoEm = r.ultimo_sucesso;
      for (const [dia, dados] of Object.entries(r.cursor?.dias || {})) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(dia) || dia < de || dia > ate || !dados) continue;
        item.dias[dia] = Object.fromEntries(NUMEROS.filter(k => safeNumber(dados[k])).map(k => [k, dados[k]]));
      }
    }
  }
  return mapa;
}
async function buscarResumo(sbSvc, contas) {
  const ids = [...contas].filter(id => /^[A-Za-z0-9_:-]{1,150}$/.test(id));
  const rows = [];
  for (let i = 0; i < ids.length; i += 30) {
    const idsUrl = encodeURIComponent('(' + ids.slice(i, i + 30).map(x => '"' + x + '"').join(',') + ')');
    const r = await sbSvc('glr_sync_estado?recurso=in.(resumo,pedidos,ads)&conta_id=in.' + idsUrl +
      '&select=marketplace,conta_id,recurso,cursor,ultimo_sucesso', { signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw new Error('Base sincronizada indisponível.');
    const data = await r.json();
    if (!Array.isArray(data)) throw new Error('Base sincronizada indisponível.');
    rows.push(...data);
  }
  return recortarResumo(rows, contas);
}
module.exports = { CONSULTAS_VENDAS, recortarResumo, buscarResumo };
