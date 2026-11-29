// ============================================================
// GLR Consultoria — Growth Engine, Fase 1 (motor puro, sem rede e sem IA)
// ------------------------------------------------------------
// Roda no fim do plano diário do Gerente de Conta (api/_gerente.js), sobre os
// dados que os agentes já gravaram por loja — nenhuma chamada nova a
// marketplace ou a modelo de IA:
//  • sinais (Estoque e Margem): preço, vendas 14/30 dias, estoque, dias de
//    cobertura, margem antes do ADS (só com custo cadastrado), ACOS alvo;
//  • qualidade / funil: visitas e conversão por anúncio (mediana da conta);
//  • oportunidades: produtos que vendem e estão fora do ADS;
//  • crescimento (ML): famílias de anúncio com gasto, faturamento e limite de ACOS;
//  • Raio-X do Gerente: produtos que caíram (com a causa) e que subiram.
//
// 1) Motor de escala: cada produto ganha UMA classe (a primeira regra que
//    vale, na ordem de CLASSES) e os motivos/bloqueios.
// 2) Central de oportunidades: no máximo uma oportunidade por produto (a da
//    classe dele), mais oportunidades agregadas por loja (custo faltando). Assim
//    o potencial nunca soma o mesmo produto duas vezes.
// Regras do dono (29/11/2026): sem dado suficiente o valor fica null e a tela
// diz "sem dados"; nenhuma escala sem margem conhecida e estoque lido; lucro só
// com custo cadastrado. Estimativas são hipóteses, não promessa de ganho.
// ============================================================
(function (root) {
  const CLASSES = {
    operacao_prejuizo: { t: 'Operação com prejuízo', acao: 'corrigir' },
    risco_estoque: { t: 'Risco de estoque', acao: 'corrigir' },
    recuperacao: { t: 'Recuperação de vendas', acao: 'recuperar' },
    defesa_rentabilidade: { t: 'Defesa de rentabilidade', acao: 'corrigir' },
    otimizacao_conversao: { t: 'Otimização de conversão', acao: 'corrigir' },
    escala_agressiva: { t: 'Escala agressiva', acao: 'acelerar' },
    escala_moderada: { t: 'Escala moderada', acao: 'acelerar' },
    potencial_inexplorado: { t: 'Potencial inexplorado', acao: 'acelerar' },
    validacao: { t: 'Produto em validação', acao: 'manter' },
  };
  const CONF_PESO = { alta: 1, media: 0.6, baixa: 0.3 };
  const ESFORCO = { baixa: 1, media: 1.5, alta: 2.5 };
  const PESO_SEM_MARGEM = 0.05; // só para ORDENAR quando não há custo; nunca é exibido como lucro
  const MAX_OPORTUNIDADES = 25, MAX_PRODUTOS = 300;

  const num = v => v != null && v !== '' && Number.isFinite(+v) ? +v : null;
  const r0 = v => v == null ? null : Math.round(v);
  const r1 = v => v == null ? null : Math.round(v * 10) / 10;
  const r2 = v => v == null ? null : Math.round(v * 100) / 100;
  const f1 = v => v == null ? '—' : String(r1(v)).replace('.', ',');
  const f2 = v => v == null ? '—' : String(r2(v)).replace('.', ',');
  const fv = v => v == null ? '—' : `${v > 0 ? '+' : ''}${f1(v)}`;
  const moeda = v => v == null ? 'sem dados' : 'R$ ' + Math.round(v).toLocaleString('pt-BR');
  const corta = (t, n) => { t = String(t || '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };
  const NOME_MKT = { ml: 'Mercado Livre', shopee: 'Shopee' };

  // Curva ABC da loja pelo faturamento de 30 dias (A até 80% do acumulado, B até 95%)
  function curvaABC(itens) {
    const lista = Object.entries(itens || {}).map(([id, i]) => [id, (num(i.p) || 0) * (num(i.u30) || 0)]).filter(x => x[1] > 0).sort((a, b) => b[1] - a[1]);
    const total = lista.reduce((s, x) => s + x[1], 0), out = {};
    let acc = 0;
    for (const [id, v] of lista) { acc += v; out[id] = acc - v < total * 0.8 ? 'A' : acc - v < total * 0.95 ? 'B' : 'C'; }
    return out;
  }

  // Tendência: ritmo dos últimos 14 dias × ritmo dos 16 anteriores
  function tendencia(i) {
    const u30 = num(i.u30) || 0, u14 = num(i.u14) || 0, ant = Math.max(0, u30 - u14);
    if (u30 < 4) return { t: 'pouco_volume', r14: u14 / 14, rAnt: ant / 16 };
    const r14 = u14 / 14, rAnt = ant / 16;
    if (ant < 3 && u14 >= 3) return { t: 'novo', r14, rAnt };
    const v = rAnt > 0 ? r14 / rAnt : null;
    return { t: v == null ? 'estavel' : v >= 1.25 ? 'alta' : v <= 0.7 ? 'queda' : 'estavel', var: v == null ? null : r1((v - 1) * 100), r14, rAnt };
  }

  // Visitas e conversão de 30 dias: agente de Qualidade (ML) e, sem ele, o Funil (ML, visitas por dia)
  function funilDe(L, id, u30) {
    const q = L.qualidade?.itens?.[id];
    if (q && num(q.vis) != null) return { vis: num(q.vis), conv: num(q.conv), med: num(L.qualidade?.mediana_conversao) };
    const f = L.funil?.itens?.[id];
    if (f?.v) {
      const dias = Object.keys(f.v).sort().slice(-30), vis = dias.reduce((s, d) => s + (num(f.v[d]) || 0), 0);
      return vis > 0 ? { vis, conv: r2(u30 / vis * 100), med: num(L.qualidade?.mediana_conversao) } : null;
    }
    return null;
  }

  function familiaDe(L, id) {
    for (const f of L.crescimento?.familias || []) if ((f.item_ids || []).some(x => String(x) === String(id))) return f;
    return null;
  }

  // ── 1) Motor de escala: classe de um produto ──
  function classificar(ctx) {
    const { i, abc, tend, fn, fam, foraAds, caiu, margemMin } = ctx;
    const u30 = num(i.u30) || 0, m = num(i.m), aa = num(i.aa), e = num(i.e), d = num(i.d);
    const motivos = [], bloqueios = [];
    const estoqueLido = e != null;
    if (!estoqueLido) bloqueios.push('Estoque sem leitura');
    if (m == null) bloqueios.push('Custo não cadastrado (margem desconhecida)');
    const acos = fam && num(fam.faturamento_ads) > 0 ? num(fam.gasto) / num(fam.faturamento_ads) * 100 : null;
    const limAcos = fam ? num(fam.limite_acos) : null;
    const convBaixa = fn && fn.conv != null && fn.med > 0 && fn.vis >= 100 && fn.conv < fn.med * 0.5;
    const convAlta = fn && fn.conv != null && fn.med > 0 && fn.conv >= fn.med * 1.3;
    let classe;
    if (m != null && m <= 0 && u30 >= 2) { classe = 'operacao_prejuizo'; motivos.push(`Margem antes do ADS de ${f1(m)}%: cada venda perde dinheiro`); }
    else if (estoqueLido && (i.ne === 'zerado' ? (num(i.u14) || 0) >= 2 : i.ne === 'critico' || (i.ne === 'baixo' && abc === 'A'))) {
      classe = 'risco_estoque'; motivos.push(i.ne === 'zerado' ? 'Sem estoque e vendia nas últimas 2 semanas' : `Estoque para ~${f1(d)} dia(s)${abc === 'A' ? ' em produto curva A' : ''}`);
    }
    else if (caiu || (tend.t === 'queda' && u30 - (num(i.u14) || 0) >= 6 && (tend.rAnt - tend.r14) * (num(i.p) || 0) * 30 >= 150)) {
      classe = 'recuperacao'; motivos.push(caiu ? `Faturamento caiu de ${moeda(caiu.antes)} para ${moeda(caiu.agora)} por semana` : `Ritmo de venda ${f1(tend.var)}% contra as 2 semanas anteriores`);
    }
    else if ((m != null && m < margemMin && u30 >= 3) || (acos != null && limAcos != null && acos > limAcos && num(fam.unidades) >= 3)) {
      classe = 'defesa_rentabilidade';
      if (m != null && m < margemMin) motivos.push(`Margem antes do ADS ${f1(m)}%, abaixo do mínimo de ${f1(margemMin)}%`);
      if (acos != null && limAcos != null && acos > limAcos) motivos.push(`ACOS ${f1(acos)}% acima do limite de ${f1(limAcos)}% do motor de ADS`);
    }
    else if (convBaixa) { classe = 'otimizacao_conversao'; motivos.push(`${fn.vis} visitas em 30 dias e conversão de ${f2(fn.conv)}% (mediana da conta ${f2(fn.med)}%)`); }
    else if (u30 < 5 || tend.t === 'pouco_volume') { classe = 'validacao'; motivos.push(`Só ${u30} venda(s) em 30 dias: pouco histórico para decidir`); }
    else {
      const prontoEscala = m != null && aa != null && aa >= 3 && estoqueLido && i.ne === 'ok' && (acos == null || limAcos == null || acos <= limAcos);
      const agressiva = prontoEscala && (abc === 'A' || abc === 'B') && ['alta', 'novo', 'estavel'].includes(tend.t) && aa >= 8 && u30 >= 10 && (d == null || d >= 30) && (acos == null || limAcos == null || acos <= limAcos * 0.7) && !(fn && fn.conv != null && fn.med > 0 && fn.conv < fn.med);
      if (agressiva) { classe = 'escala_agressiva'; motivos.push(`Curva ${abc}, ${tend.t === 'alta' ? `vendas em alta (${fv(tend.var)}%)` : 'vendas firmes'}, margem antes do ADS ${f1(m)}% e estoque para ${d == null ? 'mais de 30' : r0(d)} dias`); }
      else if (prontoEscala) { classe = 'escala_moderada'; motivos.push(`Margem antes do ADS ${f1(m)}% e estoque ok; escalar em passos pequenos`); }
      else if (convAlta || foraAds) {
        classe = 'potencial_inexplorado';
        if (convAlta) motivos.push(`Converte ${f2(fn.conv)}% (mediana da conta ${f2(fn.med)}%) com ${fn.vis} visitas`);
        if (foraAds) motivos.push('Vende e está fora do ADS');
      }
      else { classe = 'validacao'; motivos.push(m == null ? 'Sem custo cadastrado: não dá para recomendar escala' : !estoqueLido ? 'Estoque sem leitura: não dá para recomendar escala' : 'Sinais insuficientes para escalar'); }
    }
    return { classe, motivos, bloqueios, acos: r1(acos), limAcos: r1(limAcos) };
  }

  const confiancaDe = (u30, temMargem, temEstoque, extra) => {
    if (u30 >= 30 && temMargem && temEstoque && extra !== false) return 'alta';
    if (u30 >= 10 && (temMargem || temEstoque)) return 'media';
    return 'baixa';
  };

  // ── 2) Oportunidade de um produto (a da classe dele) ──
  function oportunidadeDe(p, L, cfg) {
    const i = p.i, u30 = num(i.u30) || 0, preco = num(i.p) || 0, rec30 = preco * u30, m = num(i.m), e = num(i.e), vd = num(i.vd) || 0;
    const temMargem = m != null, temEstoque = e != null;
    const acosRef = p.acos != null ? p.acos : num(cfg.tetoTacos);
    const lucroDe = (fat, inv) => fat == null || !temMargem ? null : fat * m / 100 - (inv || 0);
    let o = null;
    const evid = [`Preço médio ${moeda(preco)}`, `${u30} vendas em 30 dias (${moeda(rec30)})`, `Curva ${p.abc || '—'}`,
      e == null ? 'Estoque sem leitura' : `Estoque ${e} un.${num(i.d) != null ? ` (~${f1(num(i.d))} dias)` : ''}`,
      temMargem ? `Margem antes do ADS ${f1(m)}%` : 'Margem sem custo cadastrado',
      p.fn ? `${p.fn.vis} visitas/30 dias, conversão ${p.fn.conv == null ? 'sem dados' : f2(p.fn.conv) + '%'}` : null,
      p.acos != null ? `ACOS ${f1(p.acos)}%${p.limAcos != null ? ` (limite ${f1(p.limAcos)}%)` : ''}` : null,
      p.tend.var != null ? `Tendência ${fv(p.tend.var)}% (14 dias × anteriores)` : null].filter(Boolean);
    switch (p.classe) {
      case 'escala_agressiva': case 'escala_moderada': {
        const fator = p.classe === 'escala_agressiva' ? 0.3 : 0.15;
        let extraUn = u30 * fator;
        if (e != null) extraUn = Math.min(extraUn, Math.max(0, e - vd * 30)); // não vende o que não tem
        const fat = extraUn * preco, inv = acosRef != null ? fat * acosRef / 100 : null;
        o = { titulo: `${p.classe === 'escala_agressiva' ? 'Acelerar' : 'Escalar com cautela'}: ${p.n}`, acao: p.classe === 'escala_agressiva'
          ? `Aumentar exposição (ADS e promoções) em passos de até 20%, dentro do ACOS limite${p.limAcos != null ? ` de ${f1(p.limAcos)}%` : ''} e do teto de TACOS; medir em 7 dias.`
          : 'Teste de exposição em passo de 10%, conferindo margem e estoque antes de cada aumento; medir em 7 dias.',
          fat, inv, lucro: inv == null ? null : lucroDe(fat, inv), dificuldade: 'baixa', confianca: confiancaDe(u30, temMargem, temEstoque, acosRef != null), responsavel: 'gestor', prazo: 3,
          natureza: `Hipótese: +${Math.round(fator * 100)}% das vendas de 30 dias${e != null ? ', limitada ao estoque' : ''}; investimento pelo ACOS ${p.acos != null ? 'atual do produto' : 'teto de TACOS do cliente'}.` + (inv == null ? ' Sem ACOS de referência: investimento e lucro sem dados.' : '') };
        break;
      }
      case 'potencial_inexplorado': {
        const fat = rec30 * 0.25, inv = acosRef != null ? fat * acosRef / 100 : null;
        o = { titulo: `Dar exposição: ${p.n}`, acao: `${p.foraAds ? 'Colocar no ADS' : 'Aumentar a exposição (ADS, promoção ou catálogo)'} mantendo o preço; ${temMargem ? 'conferir o ACOS limite pela margem' : 'cadastrar o custo antes de investir'}.`,
          fat, inv, lucro: inv == null ? null : lucroDe(fat, inv), dificuldade: 'baixa', confianca: confiancaDe(u30, temMargem, temEstoque, false), responsavel: 'gestor', prazo: 7,
          natureza: 'Hipótese: +25% das vendas de 30 dias com mais visitas na mesma conversão.' + (temMargem ? '' : ' Sem custo: lucro sem dados.') };
        break;
      }
      case 'otimizacao_conversao': {
        const alvo = p.fn.med * 0.7, fat = p.fn.vis * Math.max(0, alvo - p.fn.conv) / 100 * preco;
        o = { titulo: `Melhorar conversão: ${p.n}`, acao: 'Revisar foto principal, título, preço frente aos concorrentes, frete e avaliações; uma mudança por vez para medir.',
          fat, inv: 0, lucro: lucroDe(fat, 0), dificuldade: 'media', confianca: p.fn.vis >= 500 ? 'media' : 'baixa', responsavel: 'gestor', prazo: 7,
          natureza: `Hipótese: chegar a 70% da conversão mediana da conta (${f2(alvo)}%) com as mesmas visitas.` + (temMargem ? '' : ' Sem custo: lucro sem dados.') };
        break;
      }
      case 'recuperacao': {
        const perdaMes = p.caiu ? p.caiu.perdaSem * 30 / 7 : Math.max(0, (p.tend.rAnt - p.tend.r14)) * preco * 30;
        const fat = perdaMes * 0.5, causa = p.caiu?.causas?.[0]?.t;
        o = { titulo: `Recuperar vendas: ${p.n}`, acao: causa ? `Atacar a causa apontada: ${causa}.` : 'Investigar o que mudou (preço, estoque, ADS, posição, concorrente) e corrigir a causa antes de investir mais.',
          fat, inv: null, lucro: lucroDe(fat, 0), dificuldade: causa ? 'media' : 'alta', confianca: p.caiu ? 'media' : 'baixa', responsavel: 'gestor', prazo: 3,
          natureza: 'Hipótese: recuperar metade da perda mensal observada; recuperação não garantida.', naCaixa: !!p.caiu };
        break;
      }
      case 'risco_estoque': {
        const d = num(i.d), diasSem = i.ne === 'zerado' ? 30 : Math.max(0, 30 - (d || 0));
        const fat = vd * preco * diasSem * 0.8, unRepor = Math.ceil(vd * 30), c = num(i.c);
        o = { titulo: `Repor estoque: ${p.n}`, acao: `Repor ~${unRepor} un. (30 dias de venda) e segurar a aceleração até chegar.`,
          fat, inv: c ? unRepor * c : null, lucro: lucroDe(fat, 0), dificuldade: 'media', confianca: vd > 0 ? 'media' : 'baixa', responsavel: 'cliente', prazo: 2,
          natureza: 'Venda que deixa de acontecer sem estoque nos próximos 30 dias (80% do ritmo atual).' + (c ? ' Investimento = reposição a custo cadastrado.' : ' Sem custo: investimento sem dados.'), naCaixa: true, urgente: i.ne === 'zerado' || (d != null && d <= 3) };
        break;
      }
      case 'operacao_prejuizo': {
        const perda = -m / 100 * rec30;
        o = { titulo: `Parar o prejuízo: ${p.n}`, acao: 'Rever preço, custo cadastrado e taxas; se o custo estiver certo, subir o preço ou pausar o ADS do produto.',
          fat: 0, inv: 0, lucro: perda, dificuldade: 'baixa', confianca: u30 >= 10 ? 'alta' : 'media', responsavel: 'gestor', prazo: 2,
          natureza: 'Prejuízo dos últimos 30 dias antes do ADS, que deixa de acontecer ao corrigir.', naCaixa: true, urgente: true };
        break;
      }
      case 'defesa_rentabilidade': {
        const mm = cfg.margemMin;
        const lucro = temMargem && m < mm ? rec30 * (mm - m) / 100 : null;
        const excAds = p.acos != null && p.limAcos != null && p.acos > p.limAcos ? num(p.fam.gasto) - num(p.fam.faturamento_ads) * p.limAcos / 100 : null;
        o = { titulo: `Proteger a margem: ${p.n}`, acao: lucro != null ? `Ajustar preço para a margem mínima de ${f1(mm)}% (≈ ${moeda(preco * (1 + (mm - m) / 100))}) e conferir o custo.` : 'Apertar o ROAS/ACOS do produto até o limite da margem, sem cortar o volume que dá lucro.',
          fat: 0, inv: 0, lucro, dificuldade: 'baixa', confianca: lucro != null ? 'media' : 'baixa', responsavel: 'gestor', prazo: 7,
          natureza: (lucro != null ? 'Hipótese: mesma venda com a margem mínima.' : 'Sem custo cadastrado: lucro sem dados.') + (excAds != null ? ` Gasto de ADS acima do limite no período do agente: ${moeda(excAds)}.` : ''),
          naCaixa: lucro != null || excAds != null, extraOrdem: excAds };
        break;
      }
      default: return null;
    }
    return { ...o, evidencias: evid };
  }

  // ── Aprendizado contínuo (Fase 4): o que já foi tentado e não deu resultado ──
  // Ação da Central marcada "sem efeito" e experimento do Laboratório que piorou ou
  // não teve efeito ficam JANELA_APRENDIZADO dias sem voltar para o mesmo produto e
  // o mesmo tipo, a não ser que o produto tenha mudado (justificativa nova).
  const JANELA_APRENDIZADO = 90;
  function falhasDe(acoes, experimentos, agora = Date.now()) {
    const mapa = new Map(), limite = agora - JANELA_APRENDIZADO * 864e5;
    const put = (k, reg) => { const a = mapa.get(k); if (!a || reg.em > a.em) mapa.set(k, reg); };
    for (const a of acoes || []) {
      if (a.status !== 'sem_efeito' || !a.produto_id) continue;
      const h = (a.historico || []).filter(x => x.para === 'sem_efeito').pop();
      const em = Date.parse(h?.em || a.atualizado_em || '') || null;
      if (!em || em < limite) continue;
      put(`${a.marketplace}:${a.conta_id}:${a.produto_id}:${a.tipo}`, { em, origem: 'Central de oportunidades', resultado: 'sem efeito', base: a.linha_base || null });
    }
    for (const e of experimentos || []) {
      if (e.status !== 'concluido' || !['piorou', 'sem_efeito'].includes(e.conclusao) || !e.produto_id) continue;
      const em = Date.parse(e.atualizado_em || e.fim || '') || null;
      if (!em || em < limite) continue;
      const tipo = e.op_id ? String(e.op_id).split(':')[0] : 'otimizacao_conversao';
      put(`${e.marketplace}:${e.conta_id}:${e.produto_id}:${tipo}`, { em, origem: 'Laboratório de conversão', resultado: e.conclusao === 'piorou' ? 'piorou' : 'sem efeito', base: null });
    }
    return mapa;
  }
  // o produto mudou desde a tentativa? (preço, margem, ritmo de venda ou estoque)
  function justificativaNova(base, i) {
    if (!base) return null;
    const v = (a, b) => num(a) > 0 && num(b) != null ? (num(b) - num(a)) / num(a) * 100 : null;
    const dp = v(base.p, i.p), du = v(base.u30, i.u30);
    if (dp != null && Math.abs(dp) >= 10) return `preço mudou ${fv(dp)}% desde a tentativa`;
    if (num(base.m) != null && num(i.m) != null && Math.abs(num(i.m) - num(base.m)) >= 3) return `margem mudou ${fv(num(i.m) - num(base.m))} p.p. desde a tentativa`;
    if (du != null && Math.abs(du) >= 30) return `vendas de 30 dias mudaram ${fv(du)}% desde a tentativa`;
    if (num(base.e) != null && num(base.e) <= 0 && num(i.e) > 0) return 'o estoque voltou desde a tentativa';
    return null;
  }

  // ── Para cada cliente: produtos classificados + oportunidades priorizadas ──
  // entrada: { cliente:{id,nome,gestor}, lojas:[{mkt,conta,nome,sinais,qualidade,funil,oportunidades,crescimento}], raioX, tetoTacos, agora }
  function build(entrada) {
    const { cliente = {}, lojas = [], raioX = null, tetoTacos = null, agora = Date.now(), falhas = null } = entrada || {};
    const suprimidas = [];
    const caiuPor = new Map((raioX?.caiu || []).map(x => [`${x.mkt}:${x.conta}:${x.id}`, x]));
    const produtos = [], ops = [], contagem = Object.fromEntries(Object.keys(CLASSES).map(k => [k, 0]));
    const lojasSemDados = [];
    for (const L of lojas) {
      const itens = L.sinais?.itens;
      if (!itens || !Object.keys(itens).length) { lojasSemDados.push(L.nome || L.conta); continue; }
      const abc = curvaABC(itens), margemMin = num(L.sinais.margem_minima) ?? 5;
      const fora = new Set((L.oportunidades?.candidatos || []).map(c => String(c.item_id)));
      const cfg = { tetoTacos, margemMin };
      const semCustoA = [];
      for (const [id, i] of Object.entries(itens)) {
        if (/delete|closed|inactive|banned/i.test(String(i.st || ''))) continue;
        const u30 = num(i.u30) || 0;
        if (u30 <= 0 && i.ne !== 'zerado') continue;
        const fam = L.mkt === 'ml' ? familiaDe(L, id) : null;
        const tend = tendencia(i), fn = funilDe(L, id, u30), caiu = caiuPor.get(`${L.mkt}:${L.conta}:${id}`) || null;
        const cl = classificar({ i, abc: abc[id], tend, fn, fam, foraAds: fora.has(id), caiu, margemMin });
        const p = { id, n: corta(i.n || id, 80), i, abc: abc[id] || null, tend, fn, fam, foraAds: fora.has(id), caiu, ...cl };
        contagem[cl.classe]++;
        if (num(i.m) == null && abc[id] === 'A') semCustoA.push(p);
        produtos.push({ k: `${L.mkt}:${L.conta}:${id}`, mkt: L.mkt, conta: String(L.conta), loja: L.nome || '', id, n: p.n, classe: cl.classe, abc: p.abc, tend: tend.t, tendVar: tend.var ?? null,
          p: r2(num(i.p)), u30, vd: r2(num(i.vd)), e: num(i.e), d: num(i.d), m: num(i.m), aa: num(i.aa), vis: fn?.vis ?? null, conv: fn?.conv ?? null, acos: cl.acos, motivos: cl.motivos, bloqueios: cl.bloqueios, rec30: r0((num(i.p) || 0) * u30) });
        const o = oportunidadeDe(p, L, cfg);
        if (!o) continue;
        // aprendizado contínuo: já tentado sem resultado → só volta com justificativa nova
        const dataBR = t => new Date(t - 3 * 3600e3).toISOString().slice(0, 10).split('-').reverse().join('/');
        const falha = falhas && !['operacao_prejuizo', 'risco_estoque'].includes(p.classe) ? falhas.get(`${L.mkt}:${L.conta}:${id}:${p.classe}`) : null;
        let reincidente = null;
        if (falha) {
          const nova = justificativaNova(falha.base, i);
          if (!nova) { suprimidas.push({ id: `${p.classe}:${L.mkt}:${L.conta}:${id}`, tipo: p.classe, tipoTxt: CLASSES[p.classe].t, mkt: L.mkt, conta: String(L.conta), produto_id: id, produto: p.n, em: falha.em, origem: falha.origem, resultado: falha.resultado,
            motivo: `${falha.origem}: ${falha.resultado} em ${dataBR(falha.em)}. Não volta antes de ${dataBR(falha.em + JANELA_APRENDIZADO * 864e5)} sem mudança no produto (preço, margem, vendas ou estoque).` }); continue; }
          reincidente = { em: falha.em, origem: falha.origem, resultado: falha.resultado, motivo: nova };
        }
        ops.push({ id: `${p.classe}:${L.mkt}:${L.conta}:${id}`, tipo: p.classe, tipoTxt: CLASSES[p.classe].t, cliente_id: String(cliente.id ?? ''), cliente: cliente.nome || '', gestor: cliente.gestor || '',
          mkt: L.mkt, mktTxt: NOME_MKT[L.mkt] || L.mkt, conta: String(L.conta), loja: L.nome || '', produto_id: id, produto: p.n,
          diagnostico: (reincidente ? `Já tentado (${reincidente.origem}, ${reincidente.resultado} em ${dataBR(reincidente.em)}); volta porque ${reincidente.motivo}. ` : '') + cl.motivos.join('; '), evidencias: o.evidencias, reincidente, bloqueios: cl.bloqueios, acao: o.acao,
          potencial_faturamento: o.fat == null ? null : r0(o.fat), potencial_lucro: o.lucro == null ? null : r0(o.lucro), investimento: o.inv == null ? null : r0(o.inv),
          confianca: o.confianca, dificuldade: o.dificuldade, responsavel: o.responsavel, prazo_dias: o.prazo, natureza: o.natureza,
          naCaixa: !!o.naCaixa, urgente: !!o.urgente, _ordem: o.lucro != null ? o.lucro : o.extraOrdem != null ? o.extraOrdem : (o.fat || 0) * PESO_SEM_MARGEM,
          linha_base: { em: agora, p: r2(num(i.p)), u30, vd: r2(num(i.vd)), e: num(i.e), m: num(i.m), conv: fn?.conv ?? null, vis: fn?.vis ?? null } });
      }
      // Agregada por loja: curva A sem custo trava escala e lucro de vários produtos ao mesmo tempo
      if (semCustoA.length) {
        const rec = semCustoA.reduce((s, p) => s + (num(p.i.p) || 0) * (num(p.i.u30) || 0), 0);
        ops.push({ id: `custo_curva_a:${L.mkt}:${L.conta}`, tipo: 'custo_curva_a', tipoTxt: 'Liberar escala', cliente_id: String(cliente.id ?? ''), cliente: cliente.nome || '', gestor: cliente.gestor || '',
          mkt: L.mkt, mktTxt: NOME_MKT[L.mkt] || L.mkt, conta: String(L.conta), loja: L.nome || '', produto_id: null, produto: `${semCustoA.length} produto(s) curva A`,
          diagnostico: `${semCustoA.length} produto(s) da curva A sem custo cadastrado (${moeda(rec)} em 30 dias). Sem custo o sistema não calcula margem nem libera recomendação de escala.`,
          evidencias: semCustoA.slice(0, 6).map(p => `${corta(p.n, 60)}: ${moeda((num(p.i.p) || 0) * (num(p.i.u30) || 0))} em 30 dias`), bloqueios: [],
          acao: 'Pedir ao cliente o custo desses produtos e cadastrar em Produtos.', potencial_faturamento: null, potencial_lucro: null, investimento: 0,
          confianca: 'alta', dificuldade: 'baixa', responsavel: 'cliente', prazo_dias: 7, natureza: 'Não gera venda sozinho: libera margem, lucro e escala desses produtos.',
          naCaixa: false, urgente: false, _ordem: rec * PESO_SEM_MARGEM, linha_base: { em: agora, produtos: semCustoA.length, rec30: r0(rec) } });
      }
    }
    // prioridade = impacto esperado × confiança ÷ esforço (+30% para o que é urgente)
    for (const o of ops) o.prioridade = r1(Math.max(0, o._ordem) * CONF_PESO[o.confianca] / ESFORCO[o.dificuldade] * (o.urgente ? 1.3 : 1));
    ops.sort((a, b) => b.prioridade - a.prioridade || a.id.localeCompare(b.id));
    ops.forEach(o => delete o._ordem);
    const soma = k => ops.reduce((s, o) => s + (o[k] > 0 ? o[k] : 0), 0);
    const resumo = {
      oportunidades: ops.length, produtos: produtos.length, classes: contagem,
      potencial_faturamento: r0(soma('potencial_faturamento')), potencial_lucro: r0(soma('potencial_lucro')),
      sem_estimativa_lucro: ops.filter(o => o.potencial_lucro == null).length,
      produtos_sem_custo: produtos.filter(p => p.m == null).length, lojas_sem_dados: lojasSemDados,
      suprimidas: suprimidas.length,
    };
    const ordemProd = p => (p.classe === 'validacao' ? 0 : 1e9) + (p.rec30 || 0);
    return { versao: 1, em: agora, cliente: { id: cliente.id ?? null, nome: cliente.nome || '', gestor: cliente.gestor || '' }, resumo,
      oportunidades: ops.slice(0, MAX_OPORTUNIDADES), suprimidas: suprimidas.slice(0, 50), produtos: produtos.sort((a, b) => ordemProd(b) - ordemProd(a)).slice(0, MAX_PRODUTOS) };
  }

  // Medição observacional de uma oportunidade executada: linha de base × produto hoje
  function medir(base, atual) {
    if (!base || !atual) return null;
    const v = (a, b) => num(a) > 0 && num(b) != null ? r1((num(b) - num(a)) / num(a) * 100) : null;
    return { vd: v(base.vd, atual.vd), p: v(base.p, atual.p), conv: v(base.conv, atual.conv), m: num(base.m) != null && num(atual.m) != null ? r1(num(atual.m) - num(base.m)) : null,
      dias: base.em ? Math.floor((Date.now() - base.em) / 864e5) : null, observacional: true };
  }

  const api = { CLASSES, JANELA_APRENDIZADO, build, classificar, curvaABC, tendencia, medir, falhasDe, justificativaNova };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.GLRGrowth = api;
})(typeof window !== 'undefined' ? window : null);
