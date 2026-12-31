'use strict';
// ============================================================
// GLR Consultoria — Margem ideal automática de cada cliente
// ------------------------------------------------------------
// Sem a margem ideal nas Regras, o agente de preço só olha o piso. Aqui o sistema
// calcula uma margem ideal pelo histórico do próprio cliente, toda semana:
//   margem antes do ADS dos últimos 30 dias (mural 'sinais', ponderada pela venda
//   de cada anúncio com custo) − ADS sobre a venda nos últimos 30 dias (ML + Shopee)
//   = margem depois do ADS que o cliente já faz. Arredondada, nunca abaixo da
//   margem mínima das Regras e no máximo TETO (15%).
// Grava só glr_cliente_politica.margem_ideal_auto_pct (+ data e base). A margem
// ideal que um gestor preencheu (margem_ideal_pct) nunca é tocada e sempre vale antes.
// Arquivo com "_" na frente: não vira rota na Vercel.
// ============================================================
const TETO = 15;               // % depois do ADS
const COBERTURA_MIN = 0.3;     // pelo menos 30% da venda do mural com custo cadastrado
const VALIDADE_DIAS = 7;       // recalcula uma vez por semana
const DIAS = 30;
const r1 = v => Math.round(v * 10) / 10;
const num = v => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const enc = encodeURIComponent;

// Puro. itensPorLoja: [{ itens: { id: { c, m, p, u30 } } }]; gasto e venda: R$ dos últimos 30 dias.
// Devolve { ideal, base } ou { ideal: null, motivo, base }.
function calcular({ itensPorLoja = [], gasto = 0, venda = 0, margemMin = 8, teto = TETO } = {}) {
  let peso = 0, soma = 0, total = 0;
  for (const loja of itensPorLoja) for (const s of Object.values(loja?.itens || {})) {
    const p = num(s?.p), u = num(s?.u30) || 0, m = num(s?.m), fat = p > 0 ? p * u : 0;
    total += fat;
    if (num(s?.c) > 0 && m != null && fat > 0) { peso += fat; soma += m * fat; }
  }
  const cobertura = total > 0 ? peso / total : 0;
  const tacos = gasto > 0 ? (venda > 0 ? gasto / venda * 100 : null) : 0;
  const base = { margem_antes: peso > 0 ? r1(soma / peso) : null, tacos: tacos == null ? null : r1(tacos), cobertura: Math.round(cobertura * 100), venda30: Math.round(venda), ads30: Math.round(gasto) };
  if (!(peso > 0)) return { ideal: null, motivo: 'Nenhum anúncio com venda e custo cadastrado nos últimos 30 dias.', base };
  if (cobertura < COBERTURA_MIN) return { ideal: null, motivo: `Só ${base.cobertura}% da venda tem custo cadastrado.`, base };
  if (tacos == null) return { ideal: null, motivo: 'Gasto de ADS sem venda registrada no período.', base };
  base.margem_pos = r1(soma / peso - tacos);
  const min = num(margemMin) ?? 8;
  return { ideal: Math.min(Math.max(teto, min), Math.max(min, Math.round(base.margem_pos))), base };
}

// Precisa recalcular? (sem valor ou valor com mais de uma semana)
const vencida = (p, agora = Date.now()) => !p?.margem_ideal_auto_em || agora - Date.parse(p.margem_ideal_auto_em) >= VALIDADE_DIAS * 864e5 - 3600e3;

async function vendaDaLoja(sbSelect, mkt, conta, de) {
  let venda = 0;
  for (let off = 0; off < 100000; off += 1000) {
    const pg = await sbSelect('glr_pedidos', `marketplace=eq.${mkt}&conta_id=eq.${enc(conta)}&situacao=eq.valido&criado_em=gte.${de}T03:00:00Z&select=valor_bruto&order=pedido_id&limit=1000&offset=${off}`);
    venda += (pg || []).reduce((t, x) => t + (Number(x.valor_bruto) || 0), 0);
    if (!pg || pg.length < 1000) break;
  }
  return venda;
}

// Lê o histórico de um cliente e calcula. contas: [{ mkt, id }] (só ML e Shopee entram).
async function doCliente(sbSelect, contas, margemMin, agora = Date.now()) {
  const lojas = (contas || []).filter(c => c.mkt === 'ml' || c.mkt === 'shopee');
  if (!lojas.length) return { ideal: null, motivo: 'Cliente sem conta no Mercado Livre ou na Shopee.', base: null };
  const de = new Date(agora - 3 * 3600e3 - DIAS * 864e5).toISOString().slice(0, 10);
  const lista = `(${lojas.map(c => `"${c.id}"`).join(',')})`;
  const sinais = await sbSelect('glr_sync_estado', `recurso=eq.sinais&conta_id=in.${enc(lista)}&select=marketplace,conta_id,cursor`);
  const itensPorLoja = (sinais || []).filter(r => lojas.some(c => c.mkt === r.marketplace && String(c.id) === String(r.conta_id))).map(r => ({ itens: r.cursor?.itens || {} }));
  let gasto = 0, venda = 0;
  for (const c of lojas) {
    const ads = await sbSelect('glr_ads_diario', `marketplace=eq.${c.mkt}&conta_id=eq.${enc(c.id)}&data=gte.${de}&select=gasto&limit=1000`);
    gasto += (ads || []).reduce((t, x) => t + (Number(x.gasto) || 0), 0);
    venda += await vendaDaLoja(sbSelect, c.mkt, c.id, de);
  }
  return calcular({ itensPorLoja, gasto, venda, margemMin });
}

// Recalcula a margem automática dos clientes com regras cuja conta venceu.
// h: ambiente do executor; pols: linhas de glr_cliente_politica; base: preparar() do executor.
// Devolve [{ cliente_id, ideal, motivo }]; nunca derruba a rodada.
async function atualizar(h, pols, base, { limite = 10, prazo = Infinity } = {}) {
  const out = [], agora = h.agora();
  for (const p of (pols || []).filter(x => vencida(x, agora)).slice(0, limite)) {
    if (h.agora() > prazo) break;
    const alvo = base.de(p.cliente_id); if (!alvo) continue;
    try {
      const r = await doCliente(h.sbSelect, alvo.contas, p.margem_minima_pct, agora), em = new Date(agora).toISOString();
      await h.mudar('glr_cliente_politica', `cliente_id=eq.${enc(p.cliente_id)}`, { margem_ideal_auto_pct: r.ideal, margem_ideal_auto_em: em, margem_ideal_auto_base: { ...(r.base || {}), motivo: r.motivo || null } });
      Object.assign(p, { margem_ideal_auto_pct: r.ideal, margem_ideal_auto_em: em, margem_ideal_auto_base: r.base });
      out.push({ cliente_id: p.cliente_id, ideal: r.ideal, motivo: r.motivo || null });
    } catch (e) { out.push({ cliente_id: p.cliente_id, ideal: null, erro: String(e?.message || e).slice(0, 200) }); }
  }
  return out;
}

module.exports = { calcular, doCliente, atualizar, vencida, TETO, COBERTURA_MIN, VALIDADE_DIAS };
