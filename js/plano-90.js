// ============================================================
// GLR Consultoria — Plano individual de crescimento de 90 dias (Growth Engine, Fase 2)
// ------------------------------------------------------------
// Motor puro (sem rede, sem IA). Roda no plano diário do Gerente de Conta
// (api/_gerente.js) logo depois do Growth Engine da Fase 1 e grava
// glr_sync_estado recurso 'plano90' por cliente. O ciclo de 90 dias começa no
// primeiro cálculo e fica fixo (base, meta, início) até terminar; o conteúdo é
// refeito todo dia com os dados novos e, uma vez por semana, entra uma revisão
// (ritmo real × meta intermediária e ações executadas).
// Fontes: métricas do mês do Gerente (faturamento, projeção, meta glr_metas,
// teto de TACOS), oportunidades e classes do Growth Engine, Agente de
// Expansão de canais e o acompanhamento glr_growth_acoes.
// Nada inventado: sem meta cadastrada, a meta oficial fica vazia e o plano
// mostra só a referência "base + potencial identificado", marcada como tal.
// ============================================================
(function (root) {
  const DIA = 864e5, CICLO = 90;
  const num = v => v != null && v !== '' && Number.isFinite(+v) ? +v : null;
  const r0 = v => v == null ? null : Math.round(v);
  const moeda = v => v == null ? 'sem dados' : 'R$ ' + Math.round(v).toLocaleString('pt-BR');
  const diaISO = t => new Date(t - 3 * 3600e3).toISOString().slice(0, 10);
  const NOME_MKT = { ml: 'Mercado Livre', shopee: 'Shopee', amazon: 'Amazon', tiktok: 'TikTok Shop', magalu: 'Magalu', shein: 'Shein' };

  // tipo de oportunidade → etapa do plano (1: corrigir e escalar vencedores; 2: conversão, exposição e catálogo)
  const ETAPA_DO_TIPO = {
    operacao_prejuizo: 1, risco_estoque: 1, recuperacao: 1, defesa_rentabilidade: 1, custo_curva_a: 1, escala_agressiva: 1,
    otimizacao_conversao: 2, potencial_inexplorado: 2, escala_moderada: 2,
  };
  const GARGALO = {
    operacao_prejuizo: 'Produtos vendendo com prejuízo', risco_estoque: 'Ruptura de estoque em produtos que vendem',
    recuperacao: 'Produtos perdendo venda', defesa_rentabilidade: 'Margem abaixo do mínimo ou ADS acima do limite',
    custo_curva_a: 'Curva A sem custo cadastrado (trava margem e escala)', otimizacao_conversao: 'Anúncios com visita e pouca conversão',
  };

  // entrada: { cliente, metricas, metaTacos, growth, contas:[{mkt,conta,nome,fat30}], expansao, acoes:[glr_growth_acoes], anterior, carteira:[paraCliente], agora }
  function build(e) {
    const { cliente = {}, metricas = {}, metaTacos = null, growth = null, contas = [], expansao = null, acoes = [], anterior = null, carteira = [], agora = Date.now() } = e || {};
    const fatBase30 = contas.reduce((s, c) => s + (num(c.fat30) || 0), 0);
    const ativo = anterior && num(anterior.inicio) && agora - anterior.inicio < CICLO * DIA;
    const inicio = ativo ? anterior.inicio : agora;
    const ciclo = ativo ? anterior.ciclo || 1 : (num(anterior?.ciclo) || 0) + 1;
    const dia = Math.min(CICLO, Math.floor((agora - inicio) / DIA) + 1);
    const ops = growth?.oportunidades || [];
    const potencialFat = ops.reduce((s, o) => s + (o.potencial_faturamento > 0 ? o.potencial_faturamento : 0), 0);
    const potencialLucro = ops.reduce((s, o) => s + (o.potencial_lucro > 0 ? o.potencial_lucro : 0), 0);

    // base e meta ficam congeladas no ciclo (comparar sempre com o mesmo ponto de partida)
    const base = ativo && anterior.base ? anterior.base : { faturamento_30d: r0(fatBase30) || null, tacos: num(metricas.tacos), em: diaISO(agora) };
    const metaOficial = num(metricas.meta);
    const meta = ativo && anterior.meta ? { ...anterior.meta, oficial: metaOficial ?? anterior.meta.oficial } : {
      oficial: metaOficial, referencia: base.faturamento_30d != null ? r0(base.faturamento_30d + potencialFat) : null,
      referencia_txt: 'Base dos últimos 30 dias + potencial identificado pelo Growth Engine. É referência, não meta acordada.',
    };
    const alvo = meta.oficial ?? meta.referencia;
    const rentabilidade = { teto_tacos: num(metaTacos), tacos_atual: num(metricas.tacos), lucro_potencial_mes: r0(potencialLucro) || null,
      sem_custo: growth?.resumo?.produtos_sem_custo ?? null };
    // metas intermediárias: rampa linear da base até o alvo, no fim de cada etapa (faturamento de 30 dias)
    const intermediarias = base.faturamento_30d != null && alvo != null ? [30, 60, 90].map(d => ({ dia: d, faturamento_30d: r0(base.faturamento_30d + (alvo - base.faturamento_30d) * d / 90) })) : [];
    // metas por conta e marketplace: o alvo dividido pela participação atual de cada loja (regra explícita)
    const porConta = fatBase30 > 0 && alvo != null ? contas.filter(c => num(c.fat30) > 0).map(c => ({ mkt: c.mkt, mktTxt: NOME_MKT[c.mkt] || c.mkt, conta: String(c.conta), nome: c.nome || '',
      atual_30d: r0(c.fat30), meta_30d: r0(alvo * c.fat30 / fatBase30), participacao: Math.round(c.fat30 / fatBase30 * 1000) / 10 })) : [];
    const porMkt = Object.values(porConta.reduce((m, c) => { const x = m[c.mkt] = m[c.mkt] || { mkt: c.mkt, mktTxt: c.mktTxt, atual_30d: 0, meta_30d: 0 }; x.atual_30d += c.atual_30d; x.meta_30d += c.meta_30d; return m; }, {}));

    // gargalos: pelo R$ em jogo (lucro quando há, senão faturamento), não pela quantidade
    const porTipo = {};
    for (const o of ops) {
      if (!GARGALO[o.tipo]) continue;
      const g = porTipo[o.tipo] = porTipo[o.tipo] || { tipo: o.tipo, titulo: GARGALO[o.tipo], n: 0, faturamento: 0, lucro: 0, exemplos: [] };
      g.n++; g.faturamento += o.potencial_faturamento > 0 ? o.potencial_faturamento : 0; g.lucro += o.potencial_lucro > 0 ? o.potencial_lucro : 0;
      if (g.exemplos.length < 3) g.exemplos.push(o.produto);
    }
    const gargalos = Object.values(porTipo).map(g => ({ ...g, faturamento: r0(g.faturamento), lucro: r0(g.lucro), peso: g.lucro || g.faturamento * 0.05 }));
    if (metaOficial == null) gargalos.push({ tipo: 'meta', titulo: 'Meta de faturamento não cadastrada', n: 1, faturamento: null, lucro: null, exemplos: [], peso: 1e9 });
    if (rentabilidade.teto_tacos != null && rentabilidade.tacos_atual != null && rentabilidade.tacos_atual > rentabilidade.teto_tacos)
      gargalos.push({ tipo: 'tacos', titulo: `TACOS ${String(rentabilidade.tacos_atual).replace('.', ',')}% acima do teto de ${String(rentabilidade.teto_tacos).replace('.', ',')}%`, n: 1, faturamento: null, lucro: null, exemplos: [], peso: 5e8 });
    gargalos.sort((a, b) => b.peso - a.peso); gargalos.forEach(g => delete g.peso);

    const prod = growth?.produtos || [];
    const prioritarios = {
      acelerar: prod.filter(p => ['escala_agressiva', 'escala_moderada', 'potencial_inexplorado'].includes(p.classe)).slice(0, 5).map(p => ({ nome: p.n, classe: p.classe, rec30: p.rec30, loja: p.loja })),
      recuperar: prod.filter(p => ['recuperacao', 'risco_estoque'].includes(p.classe)).slice(0, 5).map(p => ({ nome: p.n, classe: p.classe, rec30: p.rec30, loja: p.loja })),
      corrigir: prod.filter(p => ['operacao_prejuizo', 'defesa_rentabilidade', 'otimizacao_conversao'].includes(p.classe)).slice(0, 5).map(p => ({ nome: p.n, classe: p.classe, rec30: p.rec30, loja: p.loja })),
    };
    const cls = growth?.resumo?.classes || {};
    const estrategias = {
      ads: [
        rentabilidade.teto_tacos == null ? 'Definir com o cliente o teto de TACOS antes de aumentar investimento.' : null,
        rentabilidade.teto_tacos != null && rentabilidade.tacos_atual != null && rentabilidade.tacos_atual > rentabilidade.teto_tacos ? 'Trazer o TACOS para o teto cortando gasto dos produtos em defesa, sem tirar verba dos que escalam.' : null,
        cls.escala_agressiva ? `Escalar em passos de até 20% os ${cls.escala_agressiva} produto(s) em escala agressiva, medindo em 7 dias.` : null,
        cls.defesa_rentabilidade ? `Apertar ROAS/ACOS dos ${cls.defesa_rentabilidade} produto(s) em defesa de rentabilidade.` : null,
        cls.potencial_inexplorado ? `Testar ADS nos ${cls.potencial_inexplorado} produto(s) com potencial inexplorado (converte e tem pouca exposição).` : null,
      ].filter(Boolean),
      conversao: cls.otimizacao_conversao ? [`Revisar foto, título, preço e frete dos ${cls.otimizacao_conversao} anúncio(s) com muita visita e pouca conversão, uma mudança por vez (Laboratório de conversão).`] : [],
      catalogo: [],
      // o que funcionou em outras operações da carteira (biblioteca anônima, js/inteligencia-coletiva.js)
      carteira: (carteira || []).map(x => x.texto),
    };
    const exp = (expansao?.oportunidades || []).filter(x => x && x.alvo).sort((a, b) => (b.temConta ? 1 : 0) - (a.temConta ? 1 : 0) || (b.unid30 || 0) - (a.unid30 || 0)).slice(0, 5);
    if (rentabilidade.sem_custo) estrategias.catalogo.push(`Cadastrar o custo de ${rentabilidade.sem_custo} produto(s) monitorado(s) para liberar margem e escala.`);
    for (const x of exp) estrategias.catalogo.push(`Levar "${String(x.nome || '').slice(0, 60)}" para ${NOME_MKT[x.alvo] || x.alvo}${x.temConta ? ' (o cliente já tem conta lá)' : ' (precisa abrir a conta)'}; vende ${x.unid30 || 0} un./30 dias nos canais atuais.`);

    // etapas com as ações (ligadas às oportunidades da Central)
    const acao = o => ({ op_id: o.id, titulo: o.titulo, tipo: o.tipo, quem: o.responsavel === 'cliente' ? 'cliente' : 'glr', faturamento: o.potencial_faturamento, lucro: o.potencial_lucro, investimento: o.investimento });
    const et1 = ops.filter(o => ETAPA_DO_TIPO[o.tipo] === 1).slice(0, 10).map(acao), et2 = ops.filter(o => ETAPA_DO_TIPO[o.tipo] === 2).slice(0, 10).map(acao);
    for (const x of exp.slice(0, 3)) et2.push({ op_id: null, titulo: `Expandir para ${NOME_MKT[x.alvo] || x.alvo}: ${String(x.nome || '').slice(0, 60)}`, tipo: 'expansao', quem: x.temConta ? 'glr' : 'cliente', faturamento: null, lucro: null, investimento: null });
    const inv = l => ({ conhecido: r0(l.reduce((s, a) => s + (a.investimento > 0 ? a.investimento : 0), 0)), sem_dados: l.filter(a => a.investimento == null).length });
    const etapas = [
      { n: 1, dias: '1–30', titulo: 'Corrigir gargalos, recuperar vendas e escalar vencedores', acoes: et1, investimento: inv(et1) },
      { n: 2, dias: '31–60', titulo: 'Conversão, exposição e expansão de catálogo', acoes: et2, investimento: inv(et2) },
      { n: 3, dias: '61–90', titulo: 'Consolidar resultados e abrir novas oportunidades', investimento: { conhecido: 0, sem_dados: 0 },
        acoes: [{ op_id: null, titulo: 'Validar o resultado das ações executadas (Acompanhamento da Central) e manter só o que funcionou', tipo: 'consolidacao', quem: 'glr' },
          { op_id: null, titulo: 'Revisar metas do próximo ciclo com o cliente a partir do ritmo real', tipo: 'consolidacao', quem: 'glr' },
          { op_id: null, titulo: 'Escolher as novas oportunidades do Growth Engine para o próximo ciclo', tipo: 'consolidacao', quem: 'glr' }] },
    ];
    const etapaAtual = dia <= 30 ? 1 : dia <= 60 ? 2 : 3;
    const todas = [...et1, ...et2];
    const responsabilidades = { glr: todas.filter(a => a.quem === 'glr').map(a => a.titulo).slice(0, 8), cliente: todas.filter(a => a.quem === 'cliente').map(a => a.titulo).slice(0, 8) };
    if (metaOficial == null) responsabilidades.cliente.unshift('Combinar com a GLR a meta de faturamento do ciclo');

    // execução: decisões registradas na Central para este cliente
    const minhas = acoes.filter(a => String(a.cliente_id) === String(cliente.id));
    const execucao = { aprovadas: minhas.filter(a => ['aprovada', 'em_execucao'].includes(a.status)).length, executadas: minhas.filter(a => ['executada', 'validada', 'sem_efeito'].includes(a.status)).length,
      comprovadas: minhas.filter(a => a.status === 'validada').length, sem_efeito: minhas.filter(a => a.status === 'sem_efeito').length };

    // revisão semanal: uma por semana do ciclo, com o ritmo real contra a rampa
    const revisoes = ativo ? [...(anterior.revisoes || [])] : [];
    const semana = Math.floor((dia - 1) / 7); // revisão da semana N no 1º cálculo do dia 7N+1
    if (semana >= 1 && !revisoes.some(r => r.semana === semana)) {
      const esperado = base.faturamento_30d != null && alvo != null ? r0(base.faturamento_30d + (alvo - base.faturamento_30d) * dia / 90) : null;
      const real = r0(fatBase30) || null;
      revisoes.push({ semana, em: diaISO(agora), dia, faturamento_30d: real, esperado_30d: esperado,
        situacao: real == null || esperado == null ? 'sem_dados' : real >= esperado ? 'no_ritmo' : real >= esperado * 0.9 ? 'perto' : 'abaixo', ...execucao });
    }
    const diagnostico = [
      base.faturamento_30d != null ? `Faturamento dos últimos 30 dias no início do ciclo: ${moeda(base.faturamento_30d)}.` : 'Sem faturamento sincronizado para a base.',
      metaOficial != null ? `Meta mensal cadastrada: ${moeda(metaOficial)}.` : `Sem meta cadastrada; referência pelo potencial identificado: ${moeda(meta.referencia)}.`,
      gargalos[0] ? `Maior gargalo: ${gargalos[0].titulo.toLowerCase()}${gargalos[0].lucro ? ` (${moeda(gargalos[0].lucro)} de lucro em jogo)` : gargalos[0].faturamento ? ` (${moeda(gargalos[0].faturamento)} de faturamento em jogo)` : ''}.` : 'Nenhum gargalo apontado pelos dados.',
      `${ops.length} oportunidade(s) no Growth Engine; ${growth?.resumo?.produtos_sem_custo ?? 0} produto(s) sem custo cadastrado.`,
    ].join(' ');

    return { versao: 1, em: agora, cliente: { id: cliente.id ?? null, nome: cliente.nome || '' }, ciclo, inicio, fim: inicio + CICLO * DIA, dia, etapa_atual: etapaAtual,
      diagnostico, base, faturamento_atual_30d: r0(fatBase30) || null, projecao_mes: num(metricas.projecao), meta, rentabilidade, intermediarias,
      metas_por_conta: porConta, metas_por_marketplace: porMkt, gargalos: gargalos.slice(0, 6), prioritarios, estrategias, etapas, responsabilidades, execucao, revisoes: revisoes.slice(-13) };
  }

  const api = { build, CICLO };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.GLRPlano90 = api;
})(typeof window !== 'undefined' ? window : null);
