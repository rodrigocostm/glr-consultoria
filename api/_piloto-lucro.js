// ============================================================
// GLR Consultoria — Piloto em R$ de lucro (por cliente; começa na Zion)
// ------------------------------------------------------------
// Um placar só: lucro em R$. Cada mudança dos agentes vale o lucro que ela
// gerou ou tirou, e um agente que perde dinheiro volta a só avisar sozinho.
//
//  • margem antes do ADS por produto = (líquido do marketplace − custo − imposto)
//    ÷ faturamento, dos pedidos do mês (custo do catálogo de Produtos; produto
//    sem custo usa a margem média da loja);
//  • lucro da campanha por dia = vendas pelo ADS × margem − gasto de ADS;
//  • valor de uma mudança = (lucro/dia nos N dias depois − lucro/dia nos N dias
//    antes × fator da loja) × 7 (efeito numa semana, para somar mudanças
//    medidas com janelas diferentes), onde o fator é quanto o faturamento da
//    loja subiu ou caiu entre as duas janelas (desconta a sazonalidade). No
//    piloto N = 3 dias (pedido do usuário em 16/12); fora dele a medição segue 7;
//  • placar do agente = soma em R$ das mudanças medidas nos últimos 14 dias.
//    Negativo (com pelo menos 3 medidas) → o agente só avisa. Enquanto só avisa,
//    as sugestões dele que a equipe aprovar são executadas e medidas do mesmo
//    jeito; saldo delas positivo em 14 dias → volta a executar sozinho. (Uma
//    sugestão não aplicada não tem lucro medível: não dá para saber o que teria
//    acontecido.)
//
// Liga e desliga por cliente e por etapa em glr_storage 'glr_piloto_lucro':
//   { clientes: { '11': { meta_lucro: 9400, etapas: { medicao: false, ads: false,
//     preco: false, promocoes: false, estoque: false, relatorio: false },
//     carencia_dias: 3, janela_medicao_dias: 3, orcamento_subida_max: 0.2, margem_minima: 8 } } }
// Sem essa chave (ou com a etapa false) nada muda no comportamento dos agentes.
// Arquivo com "_" na frente: não vira rota na Vercel. Funções puras + testes.
// ============================================================

const r2 = v => Math.round(v * 100) / 100;
const num = v => v != null && v !== '' && Number.isFinite(+v) ? +v : null;

const PADRAO = { carencia_dias: 3, janela_medicao_dias: 3, orcamento_subida_max: 0.2, margem_minima: 8, minimo_medidas: 3, janela_placar_dias: 14 };

// Configuração do piloto de um cliente (null = cliente fora do piloto)
function configCliente(doc, clienteId) {
  const c = doc?.clientes?.[String(clienteId)];
  if (!c) return null;
  return { ...PADRAO, ...c, etapas: { medicao: false, ads: false, preco: false, promocoes: false, estoque: false, relatorio: false, ...(c.etapas || {}) } };
}
const etapaLigada = (cfg, etapa) => !!(cfg && cfg.etapas && cfg.etapas[etapa] === true);
// dias antes × dias depois de cada mudança (a carência acompanha: não mede duas mudanças juntas)
const janelaMedicao = cfg => Math.max(1, Math.round(num(cfg?.janela_medicao_dias) ?? num(cfg?.carencia_dias) ?? PADRAO.janela_medicao_dias));

// Custo unitário do catálogo: variação primeiro, depois o anúncio
function custoDe(catalogo, itemId, variacaoId) {
  if (!catalogo || itemId == null) return null;
  return num(variacaoId != null ? catalogo[`${itemId}:${variacaoId}`] : null) ?? num(catalogo[String(itemId)]);
}

// pedidos: [{ liquido, itens:[{item_id, variacao_id, nome, qtd, preco}] }] (já sem cancelados/devolvidos)
// O líquido do pedido é rateado entre os itens pelo valor de cada um.
function margemProdutos(pedidos, catalogo, aliquotaPct) {
  const aliq = (num(aliquotaPct) || 0) / 100;
  const por = {};
  const loja = { bruto: 0, brutoCoberto: 0, lucroCoberto: 0, semLiquido: 0 };
  for (const p of pedidos || []) {
    const itens = (p.itens || []).map(i => ({ ...i, val: (num(i.preco) || 0) * (num(i.qtd) || 0) }));
    const tot = itens.reduce((s, i) => s + i.val, 0);
    const liq = num(p.liquido);
    for (const i of itens) {
      const id = String(i.item_id);
      const o = por[id] || (por[id] = { item_id: id, nome: i.nome || '', unidades: 0, bruto: 0, liquido: 0, custo: 0, brutoCoberto: 0, semCusto: 0 });
      o.unidades += num(i.qtd) || 0; o.bruto += i.val; loja.bruto += i.val;
      if (liq == null || tot <= 0) { loja.semLiquido += i.val; continue; }
      const liqItem = liq * i.val / tot;
      const cu = custoDe(catalogo, i.item_id, i.variacao_id);
      o.liquido += liqItem;
      if (cu == null) { o.semCusto += i.val; continue; }
      const lucro = liqItem - cu * (num(i.qtd) || 0) - i.val * aliq;
      o.custo += cu * (num(i.qtd) || 0); o.brutoCoberto += i.val; o.lucroCoberto = (o.lucroCoberto || 0) + lucro;
      loja.brutoCoberto += i.val; loja.lucroCoberto += lucro;
    }
  }
  const margemLoja = loja.brutoCoberto > 0 ? loja.lucroCoberto / loja.brutoCoberto : null;
  for (const o of Object.values(por)) {
    o.margem = o.brutoCoberto > 0 ? o.lucroCoberto / o.brutoCoberto : null; // null = sem custo: usa a da loja
    o.bruto = r2(o.bruto); o.liquido = r2(o.liquido); o.custo = r2(o.custo);
  }
  return {
    porItem: por,
    loja: { bruto: r2(loja.bruto), brutoCoberto: r2(loja.brutoCoberto), cobertura: loja.bruto > 0 ? loja.brutoCoberto / loja.bruto : 0, margem: margemLoja,
      margemAntesAds: margemLoja != null ? r2(margemLoja * loja.bruto) : null },
    semCusto: Object.values(por).filter(o => o.semCusto > 0).sort((a, b) => b.semCusto - a.semCusto).map(o => ({ item_id: o.item_id, nome: o.nome, faturamento: r2(o.semCusto), unidades: o.unidades })),
  };
}

const lucroDia = (vendasDia, gastoDia, margem) => (num(vendasDia) || 0) * margem - (num(gastoDia) || 0);

// medicao: { antes:{vendasDia,gastoDia}, depois:{vendasDia,gastoDia} } (formato de _medicao-ads)
function valorMudanca(medicao, margem, fatorLoja = 1, dias = 7) {
  const a = medicao?.antes, b = medicao?.depois;
  if (!a || !b || margem == null) return null;
  const f = num(fatorLoja) != null && fatorLoja > 0 ? fatorLoja : 1;
  return r2((lucroDia(b.vendasDia, b.gastoDia, margem) - lucroDia(a.vendasDia, a.gastoDia, margem) * f) * dias);
}

// fator da loja entre a semana antes e a semana depois do dia aplicado (resumo diário da base)
function fatorLoja(diasResumo, aplicadoIso, dias = 7) {
  const soma = (de, ate) => Object.entries(diasResumo || {}).reduce((s, [d, v]) => d >= de && d <= ate ? s + (num(v?.faturamento) || 0) : s, 0);
  const mais = (iso, n) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const antes = soma(mais(aplicadoIso, -dias), mais(aplicadoIso, -1)), depois = soma(mais(aplicadoIso, 1), mais(aplicadoIso, dias));
  return antes > 0 && depois > 0 ? depois / antes : 1;
}

// lista: [{ lucro, medido_em }] → placar dos últimos N dias
function placar(lista, agoraMs = Date.now(), dias = PADRAO.janela_placar_dias) {
  const desde = agoraMs - dias * 864e5;
  const v = (lista || []).filter(x => num(x.lucro) != null && Date.parse(x.medido_em || x.em || 0) >= desde);
  return { n: v.length, ganhou: v.filter(x => x.lucro > 0).length, perdeu: v.filter(x => x.lucro < 0).length, saldo: r2(v.reduce((s, x) => s + x.lucro, 0)) };
}

// Executa ou só avisa: placar das mudanças que o agente fez sozinho e das
// sugestões dele que a equipe aprovou (as duas medidas em R$)
function modoAgente(placarSozinho, placarAprovadas, modoAtual = 'executa', minimo = PADRAO.minimo_medidas) {
  if (modoAtual !== 'avisa') return placarSozinho.n >= minimo && placarSozinho.saldo < 0 ? 'avisa' : 'executa';
  return placarAprovadas.n >= minimo && placarAprovadas.saldo > 0 ? 'executa' : 'avisa';
}

// Trava de cada mudança de ADS no piloto. tipo: 'orcamento' | 'roas' | 'pausar' | 'retomar'
// Pausar nunca é bloqueado (só corta gasto). Devolve { ok, valor, motivo }.
function travaAds({ cfg, modo, tipo, de, para, ultimaMudancaMs, agoraMs = Date.now() }) {
  if (tipo === 'pausar') return { ok: true, valor: para };
  if (modo === 'avisa') return { ok: false, motivo: 'o placar do agente de ADS em R$ ficou negativo nos últimos 14 dias; ele só avisa até voltar a dar lucro' };
  const car = (num(cfg?.carencia_dias) ?? PADRAO.carencia_dias) * 864e5;
  if (ultimaMudancaMs && agoraMs - ultimaMudancaMs < car) {
    const dias = Math.ceil((car - (agoraMs - ultimaMudancaMs)) / 864e5);
    return { ok: false, motivo: `esta campanha mudou há menos de ${cfg?.carencia_dias ?? PADRAO.carencia_dias} dias; próxima mudança em ${dias} dia(s), para medir o lucro sem misturar` };
  }
  if (tipo === 'orcamento' && num(de) > 0 && num(para) > num(de)) {
    const teto = r2(num(de) * (1 + (num(cfg?.orcamento_subida_max) ?? PADRAO.orcamento_subida_max)));
    if (para > teto) return { ok: true, valor: teto, motivo: `subida limitada a ${Math.round((num(cfg?.orcamento_subida_max) ?? PADRAO.orcamento_subida_max) * 100)}% por vez` };
  }
  return { ok: true, valor: para };
}

// ACOS máximo que ainda dá lucro num produto (margem antes do ADS, em %)
const acosLimite = margem => margem == null ? null : Math.round(margem * 1000) / 10;

// Projeção do mês no ritmo atual
function projecaoMes(valorAteHoje, diaDoMes, diasNoMes) {
  return diaDoMes > 0 ? r2(valorAteHoje / diaDoMes * diasNoMes) : null;
}

// Lucro em R$ de uma linha do registro dos agentes (medição executada)
const lucroDoLog = l => num(l?.dados?.medicao?.lucro);
const aprovadaPelaEquipe = l => /^Aprovado manualmente/i.test(String(l?.titulo || '')) || l?.dados?.origem === 'aprovacao_manual';

// Estado do dia de um cliente do piloto (o que a tela mostra e o agente lê).
// pedidosPorConta: { contaId: [pedidos válidos do mês] }; adsMes: R$ de ADS no mês;
// logs: medições de ADS executadas do cliente (com dados.medicao.lucro).
function resumoCliente({ cfg, pedidosPorConta, catalogo, aliquotas, adsMes, logs, baseDiasPorConta = {}, agoraMs = Date.now(), modoAnterior = 'executa', avisaDesde = null, diaDoMes, diasNoMes }) {
  let bruto = 0, brutoCob = 0, lucroCob = 0;
  const margens = {}, semCusto = [], produtos = [];
  for (const [conta, peds] of Object.entries(pedidosPorConta || {})) {
    const m = margemProdutos(peds, catalogo, aliquotas?.[conta]);
    bruto += m.loja.bruto; brutoCob += m.loja.brutoCoberto; lucroCob += (m.loja.margem || 0) * m.loja.brutoCoberto;
    for (const o of Object.values(m.porItem)) {
      if (o.margem != null) margens[o.item_id] = Math.round(o.margem * 10000) / 10000;
      produtos.push({ item_id: o.item_id, nome: o.nome, conta, unidades: o.unidades, faturamento: o.bruto, margem: o.margem, acos_limite: acosLimite(o.margem) });
    }
    for (const x of m.semCusto) semCusto.push({ ...x, conta });
  }
  const margemLoja = brutoCob > 0 ? lucroCob / brutoCob : null;
  const margemAntesAds = margemLoja != null ? r2(margemLoja * bruto) : null;
  const lucro = margemAntesAds != null ? r2(margemAntesAds - (num(adsMes) || 0)) : null;
  // medição antiga (de antes do piloto) sem R$: calcula agora, com a mesma regra
  const emR$ = l => {
    const md = l?.dados?.medicao; if (!md) return null;
    if (lucroDoLog(l) != null) return lucroDoLog(l);
    const itens = [].concat(l.dados.item_ids || l.dados.item_id_list || []).map(String).map(i => margens[i]).filter(m => m != null);
    const mg = itens.length ? itens.reduce((a, b) => a + b, 0) / itens.length : margemLoja;
    return md.aplicado_dia ? valorMudanca(md, mg, fatorLoja(baseDiasPorConta[String(l.conta_id)], md.aplicado_dia, num(md.janela_dias) || 7)) : null;
  };
  const meds = (logs || []).map(l => ({ l, v: emR$(l) })).filter(x => x.v != null).map(({ l, v }) => ({ lucro: v, medido_em: l.dados.medicao.medido_em, equipe: aprovadaPelaEquipe(l), titulo: l.titulo }));
  // Só avisando: para voltar a executar, contam apenas as aprovações medidas
  // depois que ele passou a só avisar (senão o modo vira e desvira todo dia).
  const desdeAvisa = modoAnterior === 'avisa' ? Date.parse(avisaDesde || new Date(agoraMs).toISOString()) : -Infinity;
  const sozinho = placar(meds.filter(x => !x.equipe), agoraMs), aprovadas = placar(meds.filter(x => x.equipe && Date.parse(x.medido_em || 0) >= desdeAvisa), agoraMs);
  const mesInteiro = placar(meds, agoraMs, 31);
  const modo = etapaLigada(cfg, 'ads') ? modoAgente(sozinho, aprovadas, modoAnterior, cfg.minimo_medidas) : modoAnterior;
  const avisa_desde = modo !== 'avisa' ? null : modoAnterior === 'avisa' && avisaDesde ? avisaDesde : new Date(agoraMs).toISOString();
  return {
    versao: 1, em: new Date(agoraMs).toISOString(),
    faturamento: r2(bruto), cobertura_custo: bruto > 0 ? Math.round(brutoCob / bruto * 1000) / 1000 : 0,
    margem_loja: margemLoja != null ? Math.round(margemLoja * 10000) / 10000 : null, margem_antes_ads: margemAntesAds,
    ads: r2(num(adsMes) || 0), lucro, lucro_projetado: lucro != null ? projecaoMes(lucro, diaDoMes, diasNoMes) : null, meta_lucro: num(cfg?.meta_lucro),
    agentes: { ads: { modo, avisa_desde, sozinho_14d: sozinho, aprovadas_14d: aprovadas, mes: mesInteiro } },
    margens, produtos: produtos.sort((a, b) => b.faturamento - a.faturamento).slice(0, 40), sem_custo: semCusto.sort((a, b) => b.faturamento - a.faturamento),
    maiores: meds.sort((a, b) => Math.abs(b.lucro) - Math.abs(a.lucro)).slice(0, 8),
  };
}

module.exports = { janelaMedicao, resumoCliente, lucroDoLog, aprovadaPelaEquipe, PADRAO, configCliente, etapaLigada, custoDe, margemProdutos, lucroDia, valorMudanca, fatorLoja, placar, modoAgente, travaAds, acosLimite, projecaoMes };
