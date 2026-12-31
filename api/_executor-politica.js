'use strict';
// ============================================================
// GLR Consultoria — Política do cliente para os agentes executores
// ------------------------------------------------------------
// Fonte única: tabela glr_cliente_politica (supabase-executor.sql). Diz se o
// cliente está no executor, se é simulação, quais agentes agem e até onde.
// Ativação exclusivamente manual, cliente a cliente (27/12/2026).
// Cliente novo ou reingresso entra em simulação; ADS legado segue sua própria política.
// Puro, menos ler(). Arquivo com "_" na frente: não vira rota na Vercel.
// ============================================================
const LIBERA_EM = null; // compatibilidade com o painel antigo: não há bloqueio por data

// tipo: 'age' propõe e executa; 'espelho' mostra o que outro agente já faz; 'avisa' só leva para uma pessoa
const AGENTES = [
  { id: 'ads_shopee', nome: 'ADS Shopee', tipo: 'espelho', texto: 'Mostra aqui cada mudança do agente de ADS da Shopee, com desfazer.' },
  { id: 'ads_ml', nome: 'ADS Mercado Livre', tipo: 'age', texto: 'Ajusta ROAS e verba, pausa o que gasta sem vender e dá verba para campanha vencedora, pela Adman.' },
  { id: 'preco', nome: 'Preço e margem', tipo: 'age', texto: 'Sobe preço que vende abaixo da margem mínima e baixa quando há folga e a venda cai.' },
  { id: 'promocao', nome: 'Promoções', tipo: 'age', texto: 'Entra em desconto próprio e campanha oficial só quando a margem mínima continua de pé.' },
  { id: 'estoque', nome: 'Estoque e ruptura', tipo: 'age', texto: 'Corta a verba do produto que está acabando, pausa o zerado e volta quando o estoque chega.' },
  { id: 'anuncio', nome: 'Anúncios', tipo: 'age', texto: 'Melhora título, descrição e ficha com informação que já está no anúncio, sem inventar.' },
  { id: 'prevenda', nome: 'Pré-venda', tipo: 'age', texto: 'Responde dúvida simples no Mercado Livre. Assunto sensível fica com uma pessoa.' },
  { id: 'catalogo', nome: 'Catálogo e Buy Box', tipo: 'age', texto: 'No Mercado Livre, baixa o preço até o que ganha a Buy Box quando a margem depois do Ads aguenta, e coloca no catálogo o anúncio que pode entrar.' },
  { id: 'fotos', nome: 'Fotos de capa', tipo: 'age', texto: 'Na Shopee, dá nota para a capa de cada anúncio, faz uma capa nova a partir das fotos reais e um conferente reprova qualquer mudança no produto. A troca sempre passa por uma pessoa.' },
  { id: 'expansao', nome: 'Expansão de canais', tipo: 'age', texto: 'Manda para a Fábrica o produto que vende em um canal e falta em outro.' },
  { id: 'cancelamento', nome: 'Cancelamento pela loja', tipo: 'avisa', texto: 'Na Shopee, separa o cancelamento que é culpa da loja (não enviou no prazo, sem estoque) do que é do comprador ou falta de pagamento, e leva o da loja para uma pessoa.' },
  { id: 'financeiro', nome: 'Repasse', tipo: 'avisa', texto: 'Aponta repasse fora do padrão da loja. Nunca abre disputa.' },
];
const IDS = AGENTES.map(a => a.id);
const LIMITES = {
  margem_ideal_pct: { min: 0, max: 80, nulo: true, nome: 'Margem ideal' },
  margem_minima_pct: { min: 0, max: 80, nome: 'Margem mínima' },
  verba_ads_mes_max: { min: 1, max: 10000000, nulo: true, nome: 'Teto de verba de ADS no mês' },
  tacos_max_pct: { min: 0.5, max: 100, nulo: true, nome: 'Teto de TACOS' },
  variacao_preco_max_pct: { min: 1, max: 30, nome: 'Variação máxima de preço' },
  desconto_max_pct: { min: 1, max: 50, nome: 'Desconto máximo' },
  variacao_ads_max_pct: { min: 1, max: 50, nome: 'Variação máxima de verba' },
  acoes_dia_max: { min: 1, max: 100, nome: 'Ações por dia' },
};
const num = v => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
// margem ideal que um gestor preencheu (a linha pode vir de ler(), já com a automática somada)
const manualDe = p => num(p && 'margem_ideal_manual_pct' in p ? p.margem_ideal_manual_pct : p?.margem_ideal_pct);
// Política que os agentes usam: a margem ideal do gestor; sem ela, a automática (nunca abaixo da mínima).
// margem_ideal_manual_pct guarda o que o gestor preencheu; margem_ideal_origem diz de onde veio.
function efetiva(p) {
  if (!p || 'margem_ideal_manual_pct' in p) return p;
  const manual = num(p.margem_ideal_pct), auto = num(p.margem_ideal_auto_pct), min = num(p.margem_minima_pct) ?? 8;
  const ideal = manual ?? (auto != null ? Math.max(auto, min) : null);
  return { ...p, margem_ideal_manual_pct: manual, margem_ideal_pct: ideal, margem_ideal_origem: manual != null ? 'gestor' : ideal != null ? 'automatica' : null };
}
const pct = v => String(Math.round(v * 10) / 10).replace('.', ',') + '%';
const travado = () => false;

// Confere o que veio da tela. atual = linha de hoje; devolve { patch } ou { erro }.
function validar(entrada, atual = {}, agora = Date.now()) {
  const patch = {};
  if (!entrada || typeof entrada !== 'object') return { erro: 'Dados inválidos.' };
  for (const [k, v] of Object.entries(entrada)) {
    if (['ativo', 'dry_run', 'kill_switch'].includes(k)) {
      if (typeof v !== 'boolean') return { erro: 'Valor inválido.' };
      patch[k] = v;
    } else if (k === 'agentes') {
      if (!Array.isArray(v) || v.some(a => !IDS.includes(a))) return { erro: 'Agente desconhecido.' };
      patch[k] = IDS.filter(a => v.includes(a));
    } else if (k === 'ads_atual') {
      if (!['atual', 'simulacao'].includes(v)) return { erro: 'Valor inválido para o ADS atual.' };
      patch[k] = v;
    } else if (k === 'piloto_inicio') {
      if (v && !(/^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(v)))) return { erro: 'Data de início inválida.' };
      patch[k] = v || null;
    } else if (LIMITES[k]) {
      const L = LIMITES[k], n = num(v);
      if (n == null) { if (!L.nulo) return { erro: `Preencha: ${L.nome}.` }; patch[k] = null; continue; }
      if (n < L.min || n > L.max) return { erro: `${L.nome} vai de ${L.min} a ${L.max}.` };
      patch[k] = k === 'acoes_dia_max' ? Math.round(n) : n;
    } else return { erro: `Campo desconhecido: ${k}.` };
  }
  // Entrar/reentrar nunca liga o modo real implicitamente. Só a troca explícita
  // em cliente já ativo pode fazê-lo; lote/modelo não enviam esse comando.
  if (patch.ativo === true && !atual.ativo) {
    if (patch.dry_run === false) return { erro: 'Coloque o cliente em simulação antes de ligar o automático.' };
    patch.dry_run = true;
  }
  if (patch.ativo === false) patch.dry_run = true;
  const p = { dry_run: true, margem_minima_pct: 8, ...atual, ...patch }, ideal = 'margem_ideal_pct' in patch ? num(patch.margem_ideal_pct) : manualDe(atual);
  if (ideal != null && ideal < num(p.margem_minima_pct)) return { erro: 'A margem ideal não pode ser menor que a mínima.' };
  if (p.dry_run === false) {
    if (!p.ativo) return { erro: 'Coloque o cliente em simulação antes de ligar o automático.' };
    // a margem automática (calculada pelo histórico do cliente) também libera o automático
    if (ideal == null && num(atual?.margem_ideal_auto_pct) == null) return { erro: 'Preencha a margem ideal ou espere o cálculo automático dela antes de ligar o automático.' };
  }
  return { patch };
}

// Modelo de regras da ativação em lote (editável no Painel Executivo). Não guarda modo, emergência nem a
// margem ideal, que é combinada cliente a cliente.
const PADRAO = { margem_minima_pct: 8, verba_ads_mes_max: null, tacos_max_pct: null, variacao_preco_max_pct: 8, desconto_max_pct: 15, variacao_ads_max_pct: 20, acoes_dia_max: 25, agentes: IDS };
const modelo = salvo => Object.fromEntries(Object.keys(PADRAO).map(k => [k, salvo?.[k] === undefined ? PADRAO[k] : salvo[k]]));
function validarModelo(entrada) {
  if (!entrada || typeof entrada !== 'object') return { erro: 'Dados inválidos.' };
  const fora = Object.keys(entrada).find(k => !(k in PADRAO)); if (fora) return { erro: `Campo desconhecido: ${fora}.` };
  const v = validar(modelo(entrada)); if (v.erro) return v;
  return v.patch.agentes.length ? { modelo: v.patch } : { erro: 'Escolha pelo menos um agente.' };
}
// O que o lote grava num cliente. Quem já está no automático continua nele; o que foi combinado com o cliente
// (teto de verba e de TACOS) não é trocado pelo modelo. Cliente novo entra em simulação.
function patchDoLote(m, atual) {
  const patch = { ...m, ativo: true, ...(atual ? {} : { dry_run: true }) };
  if (atual && !atual.ativo) patch.dry_run = true;
  for (const k of ['verba_ads_mes_max', 'tacos_max_pct']) if (num(atual?.[k]) != null) delete patch[k];
  const ideal = manualDe(atual); // a mínima do modelo nunca passa da ideal já combinada
  if (ideal != null && patch.margem_minima_pct > ideal) patch.margem_minima_pct = num(atual.margem_minima_pct);
  return patch;
}

// Motivo para NÃO executar sozinho, ou null. ctx: { gastoMes, tacos }
const SOBE_ADS = new Set(['subir_orcamento', 'baixar_roas', 'voltar_verba']);
function trava(p, a, ctx = {}) {
  const de = num(a.antes?.valor), para = num(a.depois?.valor), m = num(a.depois?.margem), min = num(p.margem_minima_pct) ?? 8;
  const varia = de > 0 && para != null ? Math.abs(para - de) / de * 100 : null;
  if (a.bloqueio) return a.bloqueio;
  if (a.agente === 'preco') {
    if (varia == null) return 'Preço atual ou novo sem valor válido.';
    if (varia > num(p.variacao_preco_max_pct) + 0.05) return `Muda o preço em ${pct(varia)}, acima do limite de ${pct(p.variacao_preco_max_pct)}.`;
    if (m == null) return 'Sem custo cadastrado para confirmar a margem.';
    if (m < min) return `Mesmo com o reajuste a margem ficaria em ${pct(m)}, abaixo da mínima de ${pct(min)}.`;
  }
  if (a.agente === 'catalogo' && a.tipo === 'baixar_preco_buybox') {
    if (varia == null) return 'Preço atual ou novo sem valor válido.';
    if (varia > num(p.variacao_preco_max_pct) + 0.05) return `Baixa o preço em ${pct(varia)}, acima do limite de ${pct(p.variacao_preco_max_pct)}.`;
    if (m == null) return 'Sem custo cadastrado para confirmar a margem.';
    if (m < min) return `No preço que ganha a Buy Box a margem ficaria em ${pct(m)}, abaixo da mínima de ${pct(min)}.`;
  }
  if (a.agente === 'promocao') {
    if (num(a.depois?.desconto) == null || a.depois.desconto > num(p.desconto_max_pct) + 0.05) return `Desconto acima do limite de ${pct(p.desconto_max_pct)}.`;
    if (m == null) return 'Sem custo cadastrado para confirmar a margem.';
    if (m < min) return `A margem ficaria em ${pct(m)}, abaixo da mínima de ${pct(min)}.`;
  }
  if (/orcamento/.test(a.tipo) && (varia == null || varia > num(p.variacao_ads_max_pct) + 0.05)) return `Muda a verba em mais de ${pct(p.variacao_ads_max_pct)} de uma vez.`;
  if (SOBE_ADS.has(a.tipo)) {
    const teto = num(p.verba_ads_mes_max), tMax = num(p.tacos_max_pct);
    if (teto != null && num(ctx.gastoMes) != null && ctx.gastoMes >= teto) return 'O gasto de ADS do mês já chegou no teto combinado.';
    if (tMax != null && num(ctx.tacos) != null && ctx.tacos > tMax) return `O TACOS está em ${pct(ctx.tacos)}, acima do teto de ${pct(tMax)}.`;
  }
  return null;
}

// Destino de uma ação proposta: null (não entra) ou { status, trava }
function classificar(p, a, ctx = {}) {
  if (!p?.ativo || p.kill_switch || ctx.killGlobal || !(p.agentes || []).includes(a.agente)) return null;
  // agente ainda em teste: registra só como simulação, mesmo no cliente que está no automático
  if (a.so_simular) return { status: 'dry_run', trava: a.trava || 'Só simulação por enquanto.' };
  if (a.escalar) return { status: 'escalada', trava: a.trava || null };
  const t = trava(p, a, ctx);
  if (p.dry_run !== false || num(p.margem_ideal_pct) == null) return { status: 'dry_run', trava: t };
  if (t) return { status: 'escalada', trava: t };
  return { status: 'pendente', trava: null };
}

async function ler(sbSelect, clienteId) {
  const r = await sbSelect('glr_cliente_politica', `${clienteId == null ? '' : `cliente_id=eq.${encodeURIComponent(clienteId)}&`}select=*&order=cliente_nome`);
  if (!Array.isArray(r)) throw new Error('Política dos agentes indisponível.');
  return r.map(efetiva);
}

module.exports = { AGENTES, IDS, LIMITES, LIBERA_EM, travado, validar, efetiva, manualDe, modelo, validarModelo, patchDoLote, trava, classificar, ler, num, pct };
