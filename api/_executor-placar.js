'use strict';
// ============================================================
// GLR Consultoria — Placar de retorno dos agentes, por cliente
// ------------------------------------------------------------
// Compara duas janelas do mesmo tamanho (até 28 dias): antes do início do piloto e agora.
//   lucro e margem: mesma conta da Central e de Vendas (custo, repasse, imposto e comissão),
//     só com os pedidos que têm custo cadastrado; "coberto" diz quanto da venda isso representa;
//   ROAS e gasto de ADS: glr_ads_diario;
//   gasto de IA: glr_ia_uso × preço por modelo. O que tem a conta do cliente é "direto"; o resto
//     (rodadas gerais, chat da equipe) é dividido por igual entre os clientes ativos ("rateio").
// É comparação de período, não prova de causa: estação e campanha do marketplace também mexem.
// ============================================================
const CR = require('./_central-rentabilidade');
const DIA = 864e5, JANELA = 28, MINIMO = 7;
const r2 = v => Math.round(v * 100) / 100;

// US$ por milhão de tokens: [entrada, saída, leitura de cache, escrita de cache] (tabela da Anthropic de 10/12/2026)
const PRECO = [[/haiku-5-5/, 0.1, 0.5, 0.01, 0.125], [/haiku/, 1, 5, 0.1, 1.25], [/sonnet-5/, 2, 10, 0.1, 2.5], [/sonnet/, 3, 15, 0.3, 3.75], [/opus-5-[56]/, 4, 20, 0.2, 5], [/opus/, 5, 25, 0.5, 6.25], [/fable-5-2/, 8, 40, 0.2, 10], [/fable/, 10, 50, 1, 12.5]];
function custoIA(l) {
  const p = PRECO.find(([re]) => re.test(l.modelo || '')); if (!p) return null;
  return ((l.entrada || 0) * p[1] + (l.saida || 0) * p[2] + (l.cache_leitura || 0) * p[3] + (l.cache_escrita || 0) * p[4]) / 1e6;
}
function gastoIA(linhas, contas, clienteId, clientesAtivos) {
  const minhas = new Set(contas.map(c => String(c.id))); let direto = 0, geral = 0, semPreco = 0;
  for (const l of linhas) {
    const v = custoIA(l); if (v == null) { semPreco++; continue; }
    if (minhas.has(String(l.conta_id)) || String(l.extra?.cliente_id) === String(clienteId)) direto += v; else if (!l.conta_id && !l.extra?.cliente_id) geral += v;
  }
  const rateio = clientesAtivos > 0 ? geral / clientesAtivos : 0;
  return { direto: r2(direto), rateio: r2(rateio), total: r2(direto + rateio), sem_preco: semPreco };
}

const hojeBRT = ms => new Date(ms - 3 * 36e5).toISOString().slice(0, 10);
const inicioDia = d => `${d}T00:00:00-03:00`, mais = (d, n) => new Date(Date.parse(`${d}T12:00:00Z`) + n * DIA).toISOString().slice(0, 10);
function janelas(inicio, hoje) {
  const dias = Math.max(0, Math.round((Date.parse(hoje) - Date.parse(inicio)) / DIA)), pronto = dias >= MINIMO, n = pronto ? Math.min(JANELA, dias) : JANELA;
  return { dias, pronto, n, antes: [mais(inicio, -n), inicio], depois: pronto ? [mais(hoje, -n), hoje] : null };
}

async function periodo(h, { contas, contexto, de, ate }) {
  const ids = contas.map(c => `"${c.id}"`).join(',');
  const [margens, ads] = await Promise.all([
    CR.carregar({ desde: inicioDia(de), ate: inicioDia(ate), contexto, selecionar: (t, qs) => h.sbSelect(t, `conta_id=in.(${encodeURIComponent(ids)})&${qs}`) }),
    h.sbSelect('glr_ads_diario', `conta_id=in.(${encodeURIComponent(ids)})&data=gte.${de}&data=lt.${ate}&select=gasto,gmv_ads&limit=1000`),
  ]);
  const soma = (l, k) => l.reduce((t, x) => t + (Number(x[k]) || 0), 0), minhas = margens.filter(m => contas.some(c => c.id === m.conta_id && c.mkt === m.marketplace));
  const bruto = soma(minhas, 'bruto'), confirmado = soma(minhas, 'coberto'), lucro = soma(minhas, 'lucro') + soma(minhas, 'lucro_estimado'), semCusto = soma(minhas, 'sem_custo'), base = Math.max(0, bruto - semCusto);
  const gasto = soma(ads, 'gasto'), gmv = soma(ads, 'gmv_ads'), adsBase = bruto > 0 ? gasto * base / bruto : 0; // o ADS entra na mesma proporção da venda com custo
  return { faturamento: r2(bruto), lucro: base > 0 ? r2(lucro - adsBase) : null, margem: base > 0 ? r2((lucro - adsBase) / base * 100) : null, coberto: bruto > 0 ? Math.round(base / bruto * 100) : 0, confirmado: bruto > 0 ? Math.round(confirmado / bruto * 100) : 0,
    ads: r2(gasto), roas: gasto > 0 ? r2(gmv / gasto) : null, tacos: bruto > 0 ? r2(gasto / bruto * 100) : null };
}

const DOCS = { glr_vendas_custo_catalogo: 'catalogoCusto', glr_produtos: 'produtos', glr_vendas_custo_historico: 'historico', glr_produtos_cfg: 'cfgProdutos', glr_aliquotas: 'aliquotas', glr_vendas_custos: 'custos', glr_vendas_linhas: 'linhasExt', glr_comissao_contas: 'comissaoContas', glr_contas_inativas: 'inativas' };
async function lerContexto(h, clientes, vinc) {
  const docs = await h.sbSelect('glr_storage', `chave=in.(${Object.keys(DOCS).join(',')})&select=chave,dados`);
  return { clientes, vinc, ...Object.fromEntries(docs.map(d => [DOCS[d.chave], d.dados])) };
}
const lerIA = (h, de) => h.paginar('glr_ia_uso', `criado_em=gte.${encodeURIComponent(inicioDia(de))}&select=criado_em,modelo,entrada,saida,cache_leitura,cache_escrita,conta_id,extra&order=criado_em`, 60000);

// memo = objeto da rodada: contexto e gasto de IA são lidos uma vez para todos os clientes
async function calcular(h, { cli, p, contas, clientes, vinc, memo = {} }) {
  const hoje = hojeBRT(h.agora()), J = janelas(p.piloto_inicio || hoje, hoje);
  if (!contas.length) return null;
  memo.contexto ??= lerContexto(h, clientes, vinc); memo.ia ??= lerIA(h, mais(hoje, -JANELA));
  const [contexto, ia] = await Promise.all([memo.contexto, memo.ia]);
  const ctx = { ...contexto, clientes: clientes.filter(c => String(c.id) === String(cli.id)) };
  const antes = await periodo(h, { contas, contexto: ctx, de: J.antes[0], ate: J.antes[1] }), depois = J.depois ? await periodo(h, { contas, contexto: ctx, de: J.depois[0], ate: J.depois[1] }) : null;
  const deIA = J.depois ? J.depois[0] : p.piloto_inicio || hoje, ativos = clientes.filter(c => !/inativ|cancel/i.test(c.status || '')).length;
  return { em: new Date(h.agora()).toISOString(), inicio: p.piloto_inicio, dias: J.dias, janela: J.n, pronto: J.pronto, periodos: { antes: J.antes, depois: J.depois }, antes, depois,
    ia: { desde: deIA, ...gastoIA(ia.filter(l => l.criado_em >= new Date(inicioDia(deIA)).toISOString().slice(0, 19)), contas, cli.id, ativos) } };
}
module.exports = { calcular, custoIA, gastoIA, janelas, hojeBRT };
