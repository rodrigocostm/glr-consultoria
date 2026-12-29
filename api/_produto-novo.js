'use strict';
// ============================================================
// GLR Consultoria — Produto novo (validação)
// ------------------------------------------------------------
// Produto que acabou de subir não tem venda, então os agentes não o viam
// (o mural só lista o que vendeu) e a trava da Shopee pedia dois repasses
// pagos no preço com desconto, que ele nunca tem. Regra aprovada em 29/12:
//  1. Novo = anúncio Shopee ativo, sem variações, criado há até 60 dias, com
//     custo, com estoque e com menos de 3 vendas em 30 dias.
//  2. Ação = desconto de entrada de 14 dias, de 5% até o desconto máximo das
//     Regras, parando onde a margem estimada fica na mínima + 3 pontos (Ads).
//  3. Taxa = tabela da Shopee 2026 (js/promocoes-shopee.js), só neste caso.
//  4. Um desconto por anúncio a cada 30 dias; até 5 por loja por dia; o preço
//     do produto novo não muda.
//  5. Depois dos 14 dias: com 3 vendas sai da regra; sem venda, aviso na Fila.
//  6. Ads de validação: só sugestão na Fila quando o cliente está com Ads zerado.
// Arquivo com "_" na frente: não vira rota na Vercel.
// ============================================================
const calc = require('../js/promocoes-shopee.js');
const C = require('./_preco-trava');
const EM = require('./_estoque-margem');

const NOVO = Object.freeze({ dias: 60, maxVendas30: 3, descontoMin: 5, duracaoDias: 14, esperaDias: 30, porLojaDia: 5, folgaAds: 3 });
const DIA = 864e5;
const r1 = v => Math.round(v * 10) / 10, r2 = v => Math.round(v * 100) / 100;
const num = v => { if (v == null || v === '') return null; const x = Number(v); return Number.isFinite(x) ? x : null; };

// margem (%) num preço, com a taxa da tabela da Shopee 2026, custo e imposto
function margemTabela(preco, custo, aliqPct = 0) {
  const tx = calc.taxaShopee(preco, null);
  if (!tx || !(custo > 0) || !(preco > 0)) return null;
  return r1((preco - tx.valor - custo - preco * aliqPct / 100) / preco * 100);
}
// maior desconto inteiro (5% até o máximo) que deixa a margem estimada >= alvo
function descontoEntrada({ preco, custo, aliq = 0, margemMin, descontoMax }) {
  const max = Math.floor(Math.min(num(descontoMax) ?? 0, 50)), alvo = num(margemMin);
  if (!(preco > 0) || !(custo > 0) || alvo == null || max < NOVO.descontoMin) return null;
  for (let k = max; k >= NOVO.descontoMin; k--) {
    const para = Math.ceil(preco * 100 * (1 - k / 100) - 1e-7) / 100, m = margemTabela(para, custo, aliq); // mesmo arredondamento do envio
    if (m != null && m >= alvo + NOVO.folgaAds) return { desconto: k, preco: para, m };
  }
  return null;
}
// item da Shopee (get_item_base_info) é novo? vendas30 = vendas do anúncio em 30 dias
function ehNovo(d, vendas30, agora = Date.now()) {
  if (!d || d.item_status !== 'NORMAL' || ![false, 0, 'false'].includes(d.has_model)) return false;
  const criado = Number(d.create_time) * 1000;
  if (!(criado > 0) || agora - criado > NOVO.dias * DIA || agora < criado - DIA) return false;
  const est = d.stock_info_v2?.summary_info?.total_available_stock ?? d.total_stock;
  return Number(est) > 0 && (Number(vendas30) || 0) < NOVO.maxVendas30;
}

// Anúncios da loja cadastrados em Produtos, com o custo de hoje. Guardado 10 min.
let _prod = null;
async function anunciosDaLoja(h, mkt, conta, agora = Date.now()) { // h: { lerStorage, sbSelect }
  if (!_prod || agora - _prod.em > 10 * 60e3) {
    const [produtos, custos] = await Promise.all([h.lerStorage('glr_produtos'), EM.lerCustosAoVivo(h.sbSelect, agora)]);
    if (!Array.isArray(produtos) || !custos) throw new Error('Cadastro de produtos indisponível.');
    _prod = { em: agora, produtos, custos };
  }
  const out = new Map();
  for (const p of _prod.produtos) for (const a of Array.isArray(p?.anuncios) ? p.anuncios : []) {
    if (a?.mkt !== mkt || String(a.conta) !== String(conta) || !a.id) continue;
    const c = EM.custoDoProduto(_prod.custos, mkt, String(conta), String(a.id), a.nome || p.nome, null, agora);
    if (c > 0) out.set(String(a.id), { custo: c, nome: a.nome || p.nome || String(a.id) });
  }
  return out;
}

// Trava de execução do desconto de entrada: anúncio ainda novo, custo exato,
// e margem com a tabela, comissão GLR, imposto e despesas >= piso + 3.
function margemExecucao(d, { conta, item, para, cliente, agora }) {
  const custo = C.custoExato(d, cliente.id, 'shopee', String(conta), String(item), null, agora);
  const aliq = num(d.glr_aliquotas?.[conta]), extras = d.glr_vendas_linhas;
  if (!(custo > 0) || aliq == null || aliq < 0 || aliq > 100 || !(para > 0) || !C.extrasValidos(extras)) return null;
  const glr = C.comissaoUnidade(d, cliente, String(conta), para);
  if (!Number.isFinite(glr) || glr < 0) return null;
  const tx = calc.taxaShopee(para, null).valor;
  const desp = extras.reduce((t, e) => t + (e.tipo === 'pct' ? para * Number(e.valor) / 100 : Number(e.valor)), 0);
  return r1((para - tx - custo - glr - para * aliq / 100 - desp) / para * 100);
}

module.exports = { NOVO, margemTabela, descontoEntrada, ehNovo, anunciosDaLoja, margemExecucao };
