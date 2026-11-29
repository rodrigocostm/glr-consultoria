// ============================================================
// GLR Consultoria — Growth Score (Growth Engine, Fase 4)
// ------------------------------------------------------------
// Uma nota de 0 a 100 por CLIENTE, em 10 dimensões. Roda dentro do plano
// diário do Gerente de Conta (api/_gerente.js), só com o que já está em
// memória — nenhuma chamada nova a marketplace, nenhuma chamada de IA:
//   meta           projeção do mês ÷ meta (faturamento ou pedidos)
//   crescimento    mês até ontem × mesmo período do mês passado
//   margem         % do faturamento (30 dias) com custo cuja margem antes do
//                  ADS está na mínima da loja ou acima
//   ads            TACOS do mês frente ao teto do cliente (sem teto: 8%–20%)
//   saude          média do Score da operação das lojas (js/score-contas.js,
//                  os mesmos 8 critérios e os pesos salvos da equipe)
//   estoque        % do faturamento curva A com estoque lido para mais de 15 dias
//   conversao      % das visitas (30 dias) em produtos que convertem pelo
//                  menos metade da mediana da conta
//   dados          % do faturamento (30 dias) com custo cadastrado
//   execucao       ações aprovadas na Central que estão concluídas ou no prazo
//   diversificacao faturamento fora dos 5 produtos que mais vendem (Raio-X)
// Dimensão sem dado fica "dados insuficientes": sai da nota (não vale zero) e
// aparece com o motivo. Com menos de MIN_DIMENSOES dimensões com dado não há
// score. Cada dimensão traz a justificativa com os números que a geraram.
// Histórico: o Gerente guarda um ponto por dia (glr_sync_estado sistema/
// cliente:<id>/growthscore) — até HIST_MAX dias.
// ============================================================
(function (root) {
  const DIMENSOES = [
    { id: 'meta', nome: 'Meta do mês', peso: 15, zero: 70, cem: 100, ajuda: 'Projeção do mês ÷ meta cadastrada' },
    { id: 'crescimento', nome: 'Crescimento', peso: 10, zero: -20, cem: 15, ajuda: 'Faturamento do mês até ontem contra o mesmo período do mês passado' },
    { id: 'margem', nome: 'Margem', peso: 12, zero: 50, cem: 95, ajuda: '% do faturamento com custo cadastrado cuja margem antes do ADS está na mínima ou acima' },
    { id: 'ads', nome: 'Eficiência do ADS', peso: 10, zero: 150, cem: 100, ajuda: 'TACOS do mês ÷ teto de ADS do cliente (sem teto: nota 100 em 8% e 0 em 20%)' },
    { id: 'saude', nome: 'Saúde das lojas', peso: 12, zero: 0, cem: 100, ajuda: 'Média do Score da operação das lojas do cliente' },
    { id: 'estoque', nome: 'Estoque', peso: 10, zero: 50, cem: 95, ajuda: '% do faturamento curva A com estoque para mais de 15 dias' },
    { id: 'conversao', nome: 'Conversão', peso: 8, zero: 50, cem: 95, ajuda: '% das visitas em produtos que convertem pelo menos metade da mediana da conta' },
    { id: 'dados', nome: 'Qualidade dos dados', peso: 8, zero: 10, cem: 90, ajuda: '% do faturamento de 30 dias com custo cadastrado' },
    { id: 'execucao', nome: 'Execução do plano', peso: 8, zero: 40, cem: 100, ajuda: '% das ações aprovadas na Central concluídas ou dentro do prazo' },
    { id: 'diversificacao', nome: 'Diversificação', peso: 7, zero: 10, cem: 60, ajuda: '% do faturamento fora dos 5 produtos que mais vendem' },
  ];
  const MIN_DIMENSOES = 5, HIST_MAX = 180, VERSAO = 1;
  const MIN_VISITAS = 500, MIN_ACOES = 3, MIN_COBERTURA_MARGEM = 20;
  const DECIDIDAS = ['aprovada', 'em_execucao', 'executada', 'validada', 'sem_efeito'];
  const CONCLUIDAS = ['executada', 'validada', 'sem_efeito'];

  const num = v => v != null && v !== '' && Number.isFinite(+v) ? +v : null;
  const r1 = v => v == null ? null : Math.round(v * 10) / 10;
  const f1 = v => v == null ? '—' : String(r1(v)).replace('.', ',');
  const moeda = v => 'R$ ' + Math.round(v || 0).toLocaleString('pt-BR');
  const nota = (v, zero, cem) => v == null || !isFinite(v) || zero === cem ? null : Math.round(Math.max(0, Math.min(1, (v - zero) / (cem - zero))) * 100);

  // curva A da loja (mesma regra do motor de escala: até 80% do faturamento acumulado)
  function curvaA(itens) {
    const lista = Object.entries(itens || {}).map(([id, i]) => [id, (num(i.p) || 0) * (num(i.u30) || 0)]).filter(x => x[1] > 0).sort((a, b) => b[1] - a[1]);
    const total = lista.reduce((s, x) => s + x[1], 0), A = new Set();
    let acc = 0;
    for (const [id, v] of lista) { if (acc < total * 0.8) A.add(id); acc += v; }
    return A;
  }

  // valor bruto e justificativa de cada dimensão; null = dados insuficientes (com o motivo)
  // entrada: { metricas, lojas, growth, raioX, acoes, saudeLojas: [score|null], hoje }
  function medir(e) {
    const m = e.metricas || {}, out = {};
    const put = (id, valor, just, falta) => { out[id] = valor == null ? { valor: null, falta: falta || 'sem dados' } : { valor: r1(valor), just }; };

    const pm = num(m.pctMeta) ?? num(m.pctMetaPedidos);
    put('meta', pm, `Projeção em ${f1(pm)}% da meta${num(m.meta) ? ` (${moeda(m.projecao)} de ${moeda(m.meta)})` : ' de pedidos'}`, 'Sem meta cadastrada para o mês');

    const vm = num(m.varMes);
    put('crescimento', vm, `${vm > 0 ? '+' : ''}${f1(vm)}% contra o mesmo período do mês passado`, 'Sem o mesmo período do mês passado na base');

    // margem, estoque e dados: todos os produtos com venda dos sinais de Estoque e Margem
    let rec = 0, recCusto = 0, recMargemOk = 0, recA = 0, recAok = 0, temSinais = false;
    for (const L of e.lojas || []) {
      const itens = L.sinais?.itens; if (!itens || !Object.keys(itens).length) continue;
      temSinais = true;
      const mm = num(L.sinais.margem_minima) ?? 5, A = curvaA(itens);
      for (const [id, i] of Object.entries(itens)) {
        const v = (num(i.p) || 0) * (num(i.u30) || 0); if (v <= 0) continue;
        rec += v;
        const mg = num(i.m);
        if (mg != null) { recCusto += v; if (mg >= mm) recMargemOk += v; }
        if (A.has(id) && num(i.e) != null) { recA += v; if (i.ne === 'ok') recAok += v; }
      }
    }
    const cob = rec > 0 ? recCusto / rec * 100 : null;
    put('dados', cob, `${f1(cob)}% do faturamento de 30 dias (${moeda(recCusto)} de ${moeda(rec)}) tem custo cadastrado`, temSinais ? 'Sem vendas em 30 dias nos sinais de Estoque e Margem' : 'Agente de Estoque e Margem sem leitura das lojas');
    put('margem', cob != null && cob >= MIN_COBERTURA_MARGEM ? recMargemOk / recCusto * 100 : null,
      `${f1(recCusto > 0 ? recMargemOk / recCusto * 100 : null)}% do faturamento com custo está na margem mínima ou acima`,
      cob == null ? 'Sem vendas lidas pelo agente de Estoque e Margem' : `Só ${f1(cob)}% do faturamento tem custo cadastrado (mínimo ${MIN_COBERTURA_MARGEM}%)`);
    put('estoque', recA > 0 ? recAok / recA * 100 : null, `${f1(recA > 0 ? recAok / recA * 100 : null)}% do faturamento curva A com estoque para mais de 15 dias`, 'Sem leitura de estoque dos produtos curva A');

    const tacos = num(m.tacos), teto = num(m.metaTacos);
    if (tacos == null || tacos <= 0) put('ads', null, null, tacos === 0 ? 'Sem investimento em ADS no mês' : 'Sem TACOS do mês');
    else if (teto > 0) put('ads', tacos / teto * 100, `TACOS ${f1(tacos)}% com teto de ${f1(teto)}%`);
    else put('ads', 100 + (tacos - 8) / 12 * 50, `TACOS ${f1(tacos)}% sem teto cadastrado (referência 8%–20%)`);

    const sl = (e.saudeLojas || []).filter(v => v != null);
    put('saude', sl.length ? sl.reduce((s, v) => s + v, 0) / sl.length : null, `Média de ${sl.length} loja(s) no Score da operação`, 'Nenhuma loja com score de saúde (poucos dados dos agentes)');

    let vis = 0, visRuim = 0;
    for (const p of e.growth?.produtos || []) { const v = num(p.vis); if (v == null) continue; vis += v; if (p.classe === 'otimizacao_conversao') visRuim += v; }
    put('conversao', vis >= MIN_VISITAS ? (vis - visRuim) / vis * 100 : null, `${Math.round(vis - visRuim).toLocaleString('pt-BR')} de ${Math.round(vis).toLocaleString('pt-BR')} visitas em produtos com conversão saudável`, `Menos de ${MIN_VISITAS} visitas lidas em 30 dias`);

    const hoje = e.hoje || new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
    const dec = (e.acoes || []).filter(a => DECIDIDAS.includes(a.status));
    const atras = dec.filter(a => !CONCLUIDAS.includes(a.status) && a.prazo && String(a.prazo).slice(0, 10) < hoje).length;
    const concl = dec.filter(a => CONCLUIDAS.includes(a.status)).length;
    put('execucao', dec.length >= MIN_ACOES ? (dec.length - atras) / dec.length * 100 : null, `${dec.length} ação(ões) aprovada(s): ${concl} concluída(s), ${atras} atrasada(s)`, `Menos de ${MIN_ACOES} ações aprovadas na Central de oportunidades`);

    const c5 = num(e.raioX?.concentracaoTop5);
    put('diversificacao', c5 == null ? null : 100 - c5, `Os 5 produtos que mais vendem fazem ${f1(c5)}% do faturamento das últimas 2 semanas`, 'Sem o Raio-X das últimas 2 semanas');
    return out;
  }

  // nota final: média ponderada das dimensões com dado (pesos fixos de DIMENSOES)
  function deValores(vals) {
    let soma = 0, pesos = 0;
    const dimensoes = DIMENSOES.map(d => {
      const v = vals[d.id] || { valor: null, falta: 'sem dados' };
      const nt = nota(v.valor, d.zero, d.cem);
      if (nt != null) { soma += nt * d.peso; pesos += d.peso; }
      return { id: d.id, nome: d.nome, ajuda: d.ajuda, peso: d.peso, valor: v.valor, nota: nt, justificativa: v.just || null, insuficiente: nt == null ? (v.falta || 'sem dados') : null };
    });
    const usados = dimensoes.filter(d => d.nota != null).length;
    return { score: usados >= MIN_DIMENSOES && pesos > 0 ? Math.round(soma / pesos) : null, usados, total: DIMENSOES.length, dimensoes };
  }

  const diaMenos = (iso, k) => new Date(Date.parse(iso + 'T12:00:00Z') - k * 864e5).toISOString().slice(0, 10);
  // ponto do histórico mais perto de "k dias atrás" (até 3 dias de folga)
  function pontoAntes(hist, hoje, k) {
    for (let f = 0; f <= 3; f++) { const d = diaMenos(hoje, k + f); const p = hist.find(x => x.d === d); if (p && p.s != null) return p; }
    return null;
  }

  // entrada de medir() + anterior (cursor gravado ontem) → cursor de hoje
  function build(e) {
    const hoje = e.hoje || new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
    const r = deValores(medir({ ...e, hoje }));
    const ponto = { d: hoje, s: r.score, n: Object.fromEntries(r.dimensoes.map(d => [d.id, d.nota])) };
    const hist = [...((e.anterior?.historico) || []).filter(x => x && x.d && x.d !== hoje), ponto].sort((a, b) => a.d.localeCompare(b.d)).slice(-HIST_MAX);
    const var7 = pontoAntes(hist, hoje, 7), var30 = pontoAntes(hist, hoje, 30);
    // o que mais sobe o score: dimensões com nota baixa e peso alto (pontos possíveis = (100 − nota) × peso ÷ Σ pesos)
    const pesoUsado = r.dimensoes.filter(d => d.nota != null).reduce((s, d) => s + d.peso, 0) || 1;
    const alavancas = r.dimensoes.filter(d => d.nota != null && d.nota < 75)
      .map(d => ({ id: d.id, nome: d.nome, nota: d.nota, pontos: Math.round((100 - d.nota) * d.peso / pesoUsado), justificativa: d.justificativa }))
      .sort((a, b) => b.pontos - a.pontos).slice(0, 3);
    return { versao: VERSAO, em: e.agora || Date.now(), dia: hoje, cliente: e.cliente || null, score: r.score, usados: r.usados, total: r.total, minimo: MIN_DIMENSOES,
      var7: r.score != null && var7 ? r.score - var7.s : null, var30: r.score != null && var30 ? r.score - var30.s : null,
      dimensoes: r.dimensoes, alavancas, historico: hist };
  }

  const api = { DIMENSOES, MIN_DIMENSOES, HIST_MAX, medir, deValores, build, nota };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.GLRGrowthScore = api;
})(typeof window !== 'undefined' ? window : null);
