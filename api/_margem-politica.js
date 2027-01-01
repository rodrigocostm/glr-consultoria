'use strict';
// ============================================================
// GLR Consultoria — Margem mínima das Regras do cliente
// ------------------------------------------------------------
// Um piso só para promoção e desconto: a margem mínima que a pessoa grava em
// "Regras deste cliente" (glr_cliente_politica.margem_minima_pct). Vale para o
// agente de Promoções, para o Tim no chat e para o executor. A Zion mantém o
// piso do piloto como mínimo, igual à trava de execução (_executor-promo-trava).
// Cliente sem regras gravadas: cada um segue o piso que já usava.
// Arquivo com "_" na frente: não vira rota na Vercel.
// ============================================================
const { noEscopo, PISO } = require('./_gestor-ia-margem-zion');
const { contasAtivas } = require('./_central-rentabilidade');

const num = v => { if (v == null || v === '') return null; const x = Number(v); return Number.isFinite(x) ? x : null; };

// null = cliente sem margem mínima nas regras
function pisoDaPolitica(mkt, conta, clienteId, margemMinimaPct) {
  const m = num(margemMinimaPct);
  if (m == null) return null;
  return Math.max(noEscopo(mkt, conta) || String(clienteId) === '11' ? PISO : 0, m);
}

// "mkt:conta" -> piso, para as lojas de clientes com regras ativas. Guardado 10 min por instância.
let _cache = null;
async function regrasPorLoja(h, agora = Date.now()) { // h: { sbSelect, lerStorage } -> "mkt:conta" -> { piso, descontoMax }
  if (_cache && agora - _cache.em < 10 * 60e3) return _cache.mapa;
  const [pols, clientes, vinc, inativas] = await Promise.all([
    h.sbSelect('glr_cliente_politica', 'ativo=eq.true&select=cliente_id,margem_minima_pct,desconto_max_pct,margem_ideal_pct,margem_ideal_auto_pct'),
    h.lerStorage('glr_clientes'), h.lerStorage('glr_mc_vinculos'), h.lerStorage('glr_contas_inativas'),
  ]);
  if (!Array.isArray(pols) || !Array.isArray(clientes) || !vinc) throw new Error('Regras dos clientes indisponíveis.');
  const porCliente = new Map(pols.map(p => [String(p.cliente_id), p]));
  const mapa = new Map();
  for (const x of contasAtivas(clientes, vinc, inativas || {}).values()) {
    const cid = String(x.cliente.id);
    if (!porCliente.has(cid)) continue;
    const pol = porCliente.get(cid), piso = pisoDaPolitica(x.mp, x.id, cid, pol.margem_minima_pct);
    if (piso != null) mapa.set(`${x.mp}:${x.id}`, { piso, descontoMax: num(pol.desconto_max_pct), ideal: num(require('./_executor-politica').efetiva(pol).margem_ideal_pct) });
  }
  _cache = { em: agora, mapa };
  return mapa;
}
// "mkt:conta" -> piso
async function pisosPorLoja(h, agora = Date.now()) {
  return new Map([...(await regrasPorLoja(h, agora))].map(([k, v]) => [k, v.piso]));
}

module.exports = { pisoDaPolitica, pisosPorLoja, regrasPorLoja };
