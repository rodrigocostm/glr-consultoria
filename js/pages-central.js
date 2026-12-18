// ============================================================
// GLR Consultoria — Central de operação (tela)
// ------------------------------------------------------------
// A carteira inteira numa tela, com os agentes no centro: números da GLR,
// fila do que precisa da equipe (maiores em R$ primeiro), tabela de todos os
// clientes e o detalhe de cada um, de onde se age (modo do agente de Ads,
// meta e teto, anúncio, tarefa). Lê o retrato que o cron grava
// (glr_sync_estado sistema/central/carteira, api/_central.js). As ações gravam
// nas mesmas chaves que as telas de sempre (Plano de ação, Tarefas).
// ============================================================
(function () {
  const esc = v => (window.glrEsc ? window.glrEsc(v) : String(v ?? ''));
  const k = v => { if (v == null) return '—'; const a = Math.abs(v), s = v < 0 ? '− ' : ''; if (a >= 1e6) return s + 'R$ ' + (a / 1e6).toFixed(2).replace('.', ',') + ' mi'; if (a >= 1e4) return s + 'R$ ' + Math.round(a / 1e3) + ' mil'; if (a >= 1e3) return s + 'R$ ' + (a / 1e3).toFixed(1).replace('.', ',') + ' mil'; return s + 'R$ ' + Math.round(a); };
  const moeda = new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'});
  const valorExato = v => v == null ? '—' : moeda.format(v);
  function sessaoApuracao(c) {
    if (!c.apuracao) return 'Atualize para recalcular';
    const a = c.apuracao;
    return c.lucro == null ? (a.falta?.join(' · ') || 'Sem pedidos apurados') : f1(c.mgPos) + '% após comissão por pedido e Ads';
  }
  function ocultarApuracaoAntiga(dados) {
    if (!dados || dados.versao === 2) return dados;
    return { ...dados, clientes:(dados.clientes||[]).map(c=>({...c,lucro:null,mg:null,mgPos:null,apuracao:null,
      cob:0,sc:[],al:(c.al||[]).filter(a=>!['custo','concil'].includes(a.k))})) };
  }
  const sk = v => (v > 0 ? '+ ' : '') + k(v);
  const pc = v => v == null ? '—' : (v > 0 ? '+' : '') + String(v).replace('.', ',') + '%';
  const f1 = v => String(v ?? '').replace('.', ',');
  const ddmm = iso => iso ? iso.slice(8, 10) + '/' + iso.slice(5, 7) : 'sem prazo';
  const MP = { shopee: 'Shopee', ml: 'Mercado Livre', meli: 'Mercado Livre', tiktok: 'TikTok', shein: 'Shein', amazon: 'Amazon', magalu: 'Magalu' };
  const AL = { queda: ['Queda', 'ct-c-queda'], meta: ['Meta', 'ct-c-meta'], ads: ['Ads', 'ct-c-ads'], estoque: ['Estoque', 'ct-c-est'], custo: ['Sem custo', 'ct-c-custo'], concil: ['Conciliação', 'ct-c-concil'], agente: ['Agente', 'ct-c-ag'], tarefa: ['Tarefa', 'ct-c-tar'] };
  // texto de cada alerta e para onde ele leva (as telas de sempre, já com o cliente em foco)
  const TXT = {
    queda: a => `Vendas da semana ${a.semana}% contra a anterior`, meta: a => `Projeção em ${a.pm}% da meta`,
    ads: a => `Ads em ${f1(a.adsPct)}% do faturamento, teto de ${f1(a.teto)}%`, estoque: a => `${a.n} anúncio${a.n > 1 ? 's' : ''} vendendo com estoque crítico ou zerado`,
    custo: a => `${k(a.v)} vendidos sem custo cadastrado (${a.n} anúncio${a.n > 1 ? 's' : ''})`, concil: a => `${k(a.v)} em vendas ainda sem valor de repasse`,
    agente: a => `Mudanças do agente de Ads somam − ${k(a.v)} no mês (estimado)`, tarefa: a => `${a.n} tarefa${a.n > 1 ? 's' : ''} com prazo vencido`,
  };
  const VAL = { queda: v => '− ' + k(v) + ' na semana', meta: v => 'faltam ' + k(v) + ' no ritmo atual', ads: v => k(v) + ' acima do teto', custo: v => k(v) + ' sem custo', concil: v => k(v) + ' sem repasse', agente: v => '− ' + k(v) + ' estimado' };
  const IR = { queda: ['vendas', 'Ver vendas'], meta: ['plano-acao', 'Ver plano do mês'], ads: ['agente', 'Ver campanhas'], estoque: ['estoque-margem', 'Ver estoque'], custo: ['produtos', 'Cadastrar custos'], concil: ['conciliacao', 'Abrir conciliação'], agente: ['agente', 'Ver o agente'], tarefa: ['tarefas', 'Ver tarefas'] };
  const lerJSON = (ch, def) => { try { return JSON.parse(localStorage.getItem(ch)) ?? def; } catch (e) { return def; } };
  const numBR = v => { if (v == null || String(v).trim() === '') return null; const n = parseFloat(String(v).replace(/\./g, '').replace(',', '.')); return Number.isFinite(n) ? n : null; };
  const hoje = () => { const d = new Date(Date.now() - 3 * 3600e3); return d.toISOString().slice(0, 10); };
  const linkAnuncio = (mp, conta, item) => mp === 'shopee' ? `https://shopee.com.br/product/${encodeURIComponent(conta)}/${encodeURIComponent(item)}`
    : (mp === 'ml' || mp === 'meli') && /^MLB\d+$/.test(item) ? `https://produto.mercadolivre.com.br/MLB-${item.slice(3)}` : null;

  const st = { dados: null, erro: null, g: localStorage.getItem('glr_central_gestor') || 'Todos', busca: '', filtro: 'todos', ord: 'fat', sel: null, atualizando: false, el: null,
    ex: { doc: null, fila: [], filaAberta: false, filtroFila: 'aprovacao', mud: {}, ocupado: null } };

  // ── Agente executor (api/_executor.js): política em glr_storage 'glr_executor', fila no glr_agente_log (origem 'executor')
  const EX_LIM = { orcamento_subida_max_pct: 20, orcamento_dia_max: null, roas_variacao_max_pct: 40, preco_variacao_max_pct: 10, margem_minima_pct: 8 };
  const EX_FRENTES = [['ads', 'Ads'], ['preco', 'Preço'], ['promocoes', 'Promoções'], ['estoque', 'Estoque'], ['atendimento', 'Pré-venda'], ['anuncios', 'Anúncios']];
  const EX_MODOS = [['atual', 'Como hoje'], ['simulacao', 'Simulação'], ['real', 'Executa nos limites']];
  const EX_EST = { simulado: ['Simulação', 'ct-c-concil'], so_alerta: ['Aguarda aprovação', 'ct-c-meta'], bloqueado: ['Segurada', 'ct-c-queda'], executado: ['Aprovada', 'ct-c-ag'], descartado: ['Descartada', 'ct-c-tar'] };
  const exPol = id => { const d = st.ex.doc || {}, p = d.padrao || {}, c = (d.clientes || {})[String(id)] || {};
    return { modo: c.modo || p.modo || 'atual', kill: !!c.kill, frentes: Object.fromEntries(EX_FRENTES.map(([f]) => [f, (c.frentes || {})[f] ?? (p.frentes || {})[f] ?? true])), limites: { ...EX_LIM, ...(p.limites || {}), ...(c.limites || {}) } }; };
  const exGravar = doc => { doc.em = Date.now(); st.ex.doc = doc; localStorage.setItem('glr_executor', JSON.stringify(doc)); }; // sincroniza (supabase-init); o portão lê no servidor
  const contasDe = id => { const v = lerJSON('glr_mc_vinculos', {})[String(id)] || []; return v.map(x => ({ id: String(x.param_to_use?.shopId ?? x.param_to_use?.meliUserId ?? x.external_id), mp: x.marketplace })).filter(x => x.id && x.id !== 'undefined'); };
  async function carregarExecutor() {
    try {
      const desde = new Date(Date.now() - 7 * 864e5).toISOString();
      const [d, f] = await Promise.all([
        _sb.from('glr_storage').select('dados').eq('chave', 'glr_executor').maybeSingle(),
        _sb.from('glr_agente_log').select('id,conta_id,cliente_nome,tipo,titulo,explicacao,dados,resultado,criado_em').eq('origem', 'executor').gte('criado_em', desde).order('criado_em', { ascending: false }).limit(300),
      ]);
      st.ex.doc = d.data?.dados || lerJSON('glr_executor', null); st.ex.fila = f.data || [];
    } catch (e) { st.ex.doc = lerJSON('glr_executor', null); }
  }
  async function carregarMudancas(c) {
    const contas = contasDe(c.id).filter(x => x.mp === 'shopee').map(x => x.id); if (!contas.length) { st.ex.mud[c.id] = []; return; }
    const { data } = await _sb.from('glr_agente_log').select('id,conta_id,titulo,dados,criado_em,origem').in('conta_id', contas).eq('tipo', 'decisao').eq('resultado', 'executado')
      .gte('criado_em', new Date(Date.now() - 7 * 864e5).toISOString()).order('criado_em', { ascending: false }).limit(40);
    st.ex.mud[c.id] = (data || []).filter(l => desfazerDe(l)).slice(0, 8);
  }
  // o contrário da mudança, no formato que a Caixa de decisões executa (js/acoes-agente.js)
  function desfazerDe(l) {
    const d = l.dados || {}; if (d.desfeito_em || !Number.isFinite(Number(d.campaign_id))) return null;
    const cid = Number(d.campaign_id);
    if (d.budget_de > 0 && d.budget_para > 0) return { campaign_id: cid, budget_atual: d.budget_para, budget_sugerido: d.budget_de, txt: `orçamento volta de ${k(d.budget_para)} para ${k(d.budget_de)}` };
    if (d.roas_de > 0 && d.roas_para > 0) return { campaign_id: cid, roas_atual: d.roas_para, roas_sugerido: d.roas_de, txt: `ROAS volta de ${f1(d.roas_para)} para ${f1(d.roas_de)}` };
    if (d.pausada === true || /^Campanha pausada/.test(l.titulo || '')) return { campaign_id: cid, retomar: true, txt: 'campanha volta a rodar' };
    if (d.retomada === true || /^Campanha (reativada|retomada)/.test(l.titulo || '')) return { campaign_id: cid, pausar: true, txt: 'campanha volta a ficar pausada' };
    return null;
  }

  async function carregar() {
    try {
      const { data, error } = await _sb.from('glr_sync_estado').select('cursor,ultimo_sucesso').eq('marketplace', 'sistema').eq('conta_id', 'central').eq('recurso', 'carteira').maybeSingle();
      if (error) throw error;
      st.dados = ocultarApuracaoAntiga(data?.cursor); st.erro = null;
    } catch (e) { st.erro = e.message || String(e); }
  }

  function base() { return (st.dados?.clientes || []).filter(c => st.g === 'Todos' || c.g === st.g); }

  function kpis(cs) {
    const s = f => cs.reduce((t, c) => t + (f(c) || 0), 0);
    const fat = s(c => c.fat), proj = s(c => c.proj), ads = s(c => c.ads);
    const comL = cs.filter(c => c.lucro != null);
    const lucro = cs.length && comL.length === cs.length ? s(c => c.lucro) : null;
    const avisoLucro = st.dados.versao !== 2 ? 'Atualize para recalcular' : lucro == null
      ? `${comL.length} de ${cs.length} clientes com apuração completa` : 'Após comissão por pedido e Ads';
    const comM = cs.filter(c => c.meta), metaT = comM.reduce((t, c) => t + c.meta, 0), projM = comM.reduce((t, c) => t + c.proj, 0);
    const comA = cs.filter(c => c.fatAnt), fA = comA.reduce((t, c) => t + c.fatAnt, 0), fN = comA.reduce((t, c) => t + c.fat, 0);
    const risco = cs.filter(c => c.risco).length, agN = s(c => c.ag.n), agV = s(c => c.ag.soz + c.ag.eq);
    const p = st.dados.periodo;
    return [
      ['Faturamento da carteira', k(fat), `de ${ddmm(p.de)} a ${ddmm(p.ate)} · ${fA ? pc(Math.round((fN / fA - 1) * 100)) + ' contra o mesmo período do mês passado' : ''}`, 'ct-k1', ''],
      ['Projeção do mês', k(proj), metaT ? `${Math.round(projM / metaT * 100)}% da soma das metas (${k(metaT)})` : 'sem metas cadastradas', 'ct-k2', ''],
      ['Lucro depois do Ads', valorExato(lucro), avisoLucro, 'ct-k3', lucro == null ? 'ct-mudo' : lucro < 0 ? 'ct-neg' : 'ct-pos'],
      ['Ads', k(ads), fat ? `${f1((ads / fat * 100).toFixed(1))}% do faturamento` : '', 'ct-k4', ''],
      ['Clientes em risco', String(risco), 'meta abaixo de 85%, queda forte na semana ou lucro negativo', 'ct-k5', risco ? 'ct-neg' : ''],
      ['Resultado dos agentes', sk(agV), `${agN.toLocaleString('pt-BR')} mudanças de Ads medidas no mês (estimado)`, 'ct-k6', agV < 0 ? 'ct-neg' : 'ct-pos'],
    ].map(([t, v, sub, cor, vc]) => `<div class="ct-kpi ${cor}"><div class="ct-kpi-t">${t}</div><div class="ct-num ct-kpi-v ${vc}">${esc(v)}</div><div class="ct-kpi-s">${esc(sub)}</div></div>`).join('');
  }

  function linhas(cs) {
    const q = st.busca.trim().toLowerCase();
    let ls = cs.filter(c => !q || c.nome.toLowerCase().includes(q));
    if (st.filtro === 'risco') ls = ls.filter(c => c.risco);
    if (st.filtro === 'ads') ls = ls.filter(c => c.al.some(a => a.k === 'ads'));
    if (st.filtro === 'estoque') ls = ls.filter(c => c.nEst > 0);
    if (st.filtro === 'custo') ls = ls.filter(c => c.al.some(a => a.k === 'custo'));
    const ORD = { nome: c => c.nome, fat: c => -c.fat, pm: c => c.pm ?? 999, lucro: c => c.lucro ?? 1e12, ads: c => -((c.adsPct ?? 0) - (c.teto ?? 99)), sem: c => c.semana ?? 999, ag: c => c.ag.soz + c.ag.eq, al: c => -c.al.length };
    const o = ORD[st.ord] || ORD.fat;
    return ls.sort((a, b) => { const x = o(a), y = o(b); return typeof x === 'string' ? x.localeCompare(y, 'pt-BR') : x - y; });
  }

  function linhaHTML(c) {
    const pm = c.pm, mc = pm == null ? 'ct-bar-0' : pm >= 100 ? 'ct-bar-ok' : pm >= 85 ? 'ct-bar-at' : 'ct-bar-mal';
    const acima = c.teto && c.adsPct > c.teto, agv = c.ag.soz + c.ag.eq;
    const chips = [...new Set(c.al.map(a => a.k))].slice(0, 3).map(x => `<span class="ct-chip ${AL[x][1]}">${AL[x][0]}</span>`).join('');
    return `<div class="ct-row ${st.sel === c.id ? 'sel' : ''}" role="button" tabindex="0" onclick="_ctAbrir('${esc(c.id)}')" onkeydown="if(event.key==='Enter')_ctAbrir('${esc(c.id)}')">
      <div><div class="ct-nome"><span class="ct-dot ${c.risco ? 'mal' : 'ok'}"></span>${esc(c.nome)}</div><div class="ct-sub">${esc(c.g)} · ${(c.ped || 0).toLocaleString('pt-BR')} pedidos</div></div>
      <div><div class="ct-num ct-v">${k(c.fat)}</div><div class="ct-sub ${c.vsAnt == null ? '' : c.vsAnt >= 0 ? 'ct-pos' : 'ct-neg'}">${c.vsAnt == null ? 'sem base no mês passado' : pc(c.vsAnt) + ' contra o mês passado'}</div></div>
      <div><div class="ct-sub ct-escuro">${c.meta ? `${pm}% · ${k(c.proj)} de ${k(c.meta)}` : 'sem meta cadastrada'}</div><div class="ct-bar"><div class="${mc}" style="width:${Math.min(pm || 0, 100)}%"></div></div></div>
      <div><div class="ct-num ct-v ${c.lucro == null ? 'ct-mudo' : c.lucro < 0 ? 'ct-neg' : ''}">${valorExato(c.lucro)}</div><div class="ct-sub">${esc(sessaoApuracao(c))}</div></div>
      <div><div class="ct-num ct-v ${acima ? 'ct-neg' : ''}">${c.adsPct == null ? '—' : f1(c.adsPct) + '%'}</div><div class="ct-sub">${c.teto ? 'teto ' + f1(c.teto) + '%' : 'sem teto'}</div></div>
      <div class="ct-num ct-v ${c.semana == null ? 'ct-mudo' : c.semana <= -15 ? 'ct-neg' : c.semana < 0 ? 'ct-at' : 'ct-pos'}">${pc(c.semana)}</div>
      <div><div class="ct-num ct-v ${agv < 0 ? 'ct-neg' : agv > 0 ? 'ct-pos' : 'ct-mudo'}">${c.ag.n ? sk(agv) : '—'}</div><div class="ct-sub">${c.ag.n ? c.ag.n + ' mudanças medidas' : 'sem mudanças medidas'}</div></div>
      <div class="ct-chips">${chips}</div></div>`;
  }

  function detalheHTML(c) {
    const ads = c.modos?.adsShopee || { modo: 'executa' }, pil = c.modos?.piloto;
    const modoBt = (m, t) => `<button class="ct-seg ${ads.modo === m ? 'on' : ''}" onclick="_ctModo('${esc(c.id)}','${m}')">${t}</button>`;
    const anuncios = [
      ...c.est.map(x => ({ rot: 'Estoque', cls: 'ct-c-est', n: x.n, det: `${x.e} em estoque · ${x.d ? 'dura ' + f1(x.d) + ' dias' : 'zerado'} · vendeu ${x.u} em 14 dias · ${MP[x.mp] || x.mp}`, url: linkAnuncio(x.mp, x.conta, x.item) })),
      ...c.sc.map(x => ({ rot: 'Sem custo', cls: 'ct-c-custo', n: x.n, det: `${k(x.v)} vendidos no mês · ${MP[x.mp] || x.mp}`, url: linkAnuncio(x.mp, x.conta, x.item), custo: true })),
    ];
    const ST = { atrasada: ['Atrasada', 'ct-c-queda'], em_andamento: ['Em andamento', 'ct-c-concil'], pendente: ['Pendente', 'ct-c-tar'] };
    return `<div class="ct-gaveta-fundo" onclick="_ctFechar()"></div><aside class="ct-gaveta" role="dialog" aria-label="${esc(c.nome)}">
      <div class="ct-gaveta-topo">
        <div class="ct-gaveta-tit"><div><h2>${esc(c.nome)}</h2><div class="ct-sub-c">Gestor: ${esc(c.g)} · ${(c.ped || 0).toLocaleString('pt-BR')} pedidos no mês</div></div><button class="ct-fechar" onclick="_ctFechar()">Fechar</button></div>
        <div class="ct-nums">
          <div><span>Faturamento</span><b class="ct-num">${k(c.fat)}</b><small>${c.vsAnt == null ? 'sem base no mês passado' : pc(c.vsAnt) + ' contra o mês passado'}</small></div>
          <div><span>Projeção do mês</span><b class="ct-num">${k(c.proj)}</b><small>${c.meta ? c.pm + '% da meta de ' + k(c.meta) : 'sem meta'}</small></div>
          <div><span>Lucro depois do Ads</span><b class="ct-num">${valorExato(c.lucro)}</b><small>${esc(sessaoApuracao(c))}</small></div>
          <div><span>Ads</span><b class="ct-num">${c.adsPct == null ? '—' : f1(c.adsPct) + '%'}</b><small>${k(c.ads)}${c.teto ? ' · teto ' + f1(c.teto) + '%' : ' · sem teto'}</small></div>
        </div>
      </div>
      <div class="ct-gaveta-corpo">
        ${c.apuracao ? `<section class="ct-card"><h3>Apuração dos pedidos</h3>
          <p>${c.apuracao.cobertos} de ${c.apuracao.pedidos} pedidos com custo e repasse confirmados.</p>
          <p>Resultado desses pedidos antes do Ads: <b>${valorExato(c.apuracao.antesAds)}</b> · Comissão GLR deduzida: ${valorExato(c.apuracao.comissao)}.</p>
          ${c.apuracao.estimados ? `<p>${c.apuracao.estimados} pedidos com repasse estimado: <b>${valorExato(c.apuracao.antesAdsEstimado)}</b> antes de Ads, após ${valorExato(c.apuracao.comissaoEstimada)} de comissão GLR.</p>` : ''}
          ${c.lucro == null ? '<p>Este subtotal não é o lucro do período. Pedidos pendentes não são extrapolados.</p>' : ''}</section>` : ''}
        <section class="ct-card"><h3>Agentes deste cliente</h3>
          <div class="ct-ag"><div><b>Agente de Ads Shopee</b><small>${c.ag.n ? `${c.ag.n} mudanças medidas no mês · saldo estimado ${sk(c.ag.soz + c.ag.eq)}` : 'Ajusta ROAS e orçamento dentro do teto de Ads'}${ads.fixo ? ' · modo fixado' : ' · modo pela autonomia automática'}</small></div>
            <div class="ct-segs">${modoBt('executa', 'Executa')}${modoBt('avisa', 'Só sugere')}</div></div>
          ${pil ? `<div class="ct-ag"><div><b>Piloto em R$ de lucro</b><small>Neste cliente o agente de Ads segue as travas do piloto e hoje ${pil === 'avisa' ? 'só avisa' : 'executa'}.</small></div><button class="ct-bt" onclick="_ctIr('${esc(c.id)}','dashboard')">Ver no painel</button></div>` : ''}
          <div class="ct-ag"><div><b>Agente de Ads Mercado Livre</b><small>Sugere ajustes de campanha; a equipe aprova na Caixa de decisões.</small></div><button class="ct-bt" onclick="_ctIr('${esc(c.id)}','decisoes')">Ver sugestões</button></div>
          <div class="ct-ag"><div><b>Preço, promoções e estoque</b><small>Sugerem dentro da margem; nada muda sem a aprovação da equipe.</small></div><button class="ct-bt" onclick="_ctIr('${esc(c.id)}','oportunidades')">Ver oportunidades</button></div>
        </section>
        ${execClienteHTML(c)}
        <section class="ct-card"><h3>Limites que os agentes respeitam</h3>
          <div class="ct-lims">
            <label>Meta do mês (R$)<input id="ct-meta" inputmode="decimal" value="${c.meta ? esc(c.meta.toLocaleString('pt-BR')) : ''}"></label>
            <label>Teto de Ads (% do faturamento)<input id="ct-teto" inputmode="decimal" value="${c.teto ? esc(f1(c.teto)) : ''}"></label>
            <button class="ct-bt pri" onclick="_ctSalvarLimites('${esc(c.id)}')">Salvar limites</button>
          </div>
          <small class="ct-sub">Grava nas mesmas metas do Plano de ação; os agentes de Ads leem o teto no servidor.</small>
        </section>
        <section class="ct-card"><h3>Alertas</h3>
          ${c.al.length ? c.al.map(a => `<div class="ct-al"><span class="ct-chip ${AL[a.k][1]}">${AL[a.k][0]}</span><span>${esc(TXT[a.k](a))}</span><button class="ct-bt" onclick="_ctIr('${esc(c.id)}','${IR[a.k][0]}')">${IR[a.k][1]}</button></div>`).join('') : '<div class="ct-ok">Nenhum alerta neste cliente.</div>'}
        </section>
        <section class="ct-card"><h3>O que o agente de Ads fez (resultado em R$)</h3>
          <small class="ct-sub">${c.ag.n ? `${c.ag.n} mudanças medidas no mês: sozinho ${sk(c.ag.soz)}${c.ag.neq ? ', aprovadas pela equipe ' + sk(c.ag.eq) : ''}. Estimado pela margem do cliente, sem descontar o movimento geral da loja.` : 'Nenhuma mudança medida no mês.'}</small>
          ${c.ag.top.map(x => `<div class="ct-acao"><span class="ct-num ${x.v < 0 ? 'ct-neg' : 'ct-pos'}">${sk(x.v)}</span><span>${esc(x.t)} <em>(${esc(x.d)}${x.eq ? ', aprovada pela equipe' : ''})</em></span></div>`).join('')}
        </section>
        <section class="ct-card"><h3>Anúncios que pedem ação</h3>
          ${anuncios.length ? anuncios.map(x => `<div class="ct-anun"><span class="ct-chip ${x.cls}">${x.rot}</span><div><b>${esc(x.n)}</b><small>${esc(x.det)}</small></div>${x.url ? `<a class="ct-bt" href="${esc(x.url)}" target="_blank" rel="noopener noreferrer">Abrir anúncio</a>` : ''}${x.custo ? `<button class="ct-bt" onclick="_ctIr('${esc(c.id)}','produtos')">Cadastrar custo</button>` : ''}</div>`).join('') : '<div class="ct-ok">Nenhum anúncio com estoque crítico ou sem custo.</div>'}
        </section>
        <section class="ct-card"><h3>Tarefas e pendências</h3>
          ${c.tar.length ? c.tar.map(t => { const s = t.atr ? 'atrasada' : t.st; const [rt, cl] = ST[s] || ST.pendente; return `<div class="ct-tar"><span class="ct-chip ${cl}">${rt}</span><span>${esc(t.t)}</span><small>${esc(t.r)} · ${ddmm(t.prazo)}</small></div>`; }).join('') : '<div class="ct-sub">Nenhuma tarefa aberta ligada a este cliente.</div>'}
          <div class="ct-nova"><input id="ct-nova" placeholder="Nova tarefa para este cliente" maxlength="140" onkeydown="if(event.key==='Enter')_ctTarefa('${esc(c.id)}')"><button class="ct-bt pri" onclick="_ctTarefa('${esc(c.id)}')">Criar tarefa</button></div>
        </section>
      </div></aside>`;
  }

  function execClienteHTML(c) {
    const p = exPol(c.id), L = p.limites, id = esc(c.id), mud = st.ex.mud[c.id];
    const inp = (kk, rot, suf) => `<label>${rot}<input id="ct-ex-${kk}" inputmode="decimal" value="${L[kk] == null ? '' : esc(f1(L[kk]))}" placeholder="${suf}"></label>`;
    return `<section class="ct-card ct-exec-cli"><h3>Agente executor neste cliente</h3>
      <div class="ct-ag"><div><b>Modo</b><small>${p.modo === 'atual' ? 'Os agentes seguem como hoje, com as regras de cada um.' : p.modo === 'simulacao' ? 'Os agentes só registram o que fariam, com antes, depois e motivo. Nada muda na conta.' : 'Executa sozinho dentro dos limites abaixo; acima deles vai para aprovação.'}</small></div>
        <div class="ct-segs">${EX_MODOS.map(([m, t]) => `<button class="ct-seg ${p.modo === m ? 'on' : ''}" onclick="_ctExModo('${id}','${m}')">${t}</button>`).join('')}</div></div>
      <div class="ct-ag"><div><b>Botão de emergência</b><small>${p.kill ? 'Ligado: nenhum agente escreve nas contas deste cliente.' : 'Desligado. Ligue para parar na hora toda escrita dos agentes neste cliente.'}</small></div>
        <button class="ct-bt ${p.kill ? 'pri' : 'perigo'}" onclick="_ctExKill('${id}')">${p.kill ? 'Religar os agentes' : 'Parar tudo neste cliente'}</button></div>
      <div class="ct-frentes">${EX_FRENTES.map(([f, t]) => `<label class="ct-chk"><input type="checkbox" id="ct-ex-f-${f}" ${p.frentes[f] ? 'checked' : ''}> ${t}</label>`).join('')}</div>
      <div class="ct-lims ct-lims-ex">
        ${inp('orcamento_subida_max_pct', 'Subida máxima de orçamento por vez (%)', '20')}
        ${inp('orcamento_dia_max', 'Teto de orçamento por campanha (R$/dia)', 'sem teto')}
        ${inp('roas_variacao_max_pct', 'Mudança máxima de ROAS (%)', '40')}
        ${inp('preco_variacao_max_pct', 'Mudança máxima de preço (%)', '10')}
        ${inp('margem_minima_pct', 'Margem mínima depois da mudança (%)', '8')}
        <button class="ct-bt pri" onclick="_ctExSalvar('${id}')">Salvar regras</button>
      </div>
      <small class="ct-sub">Reclamação, mediação, devolução, reembolso, disputa e reputação ficam sempre com a equipe.</small>
      <h4 class="ct-h4">Mudanças de Ads dos últimos 7 dias</h4>
      ${mud == null ? '<small class="ct-sub">Carregando…</small>' : mud.length ? mud.map(l => { const u = desfazerDe(l);
        return `<div class="ct-acao"><span class="ct-sub">${esc(new Date(l.criado_em).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }))}</span><span>${esc(l.titulo)}</span><button class="ct-bt" ${st.ex.ocupado ? 'disabled' : ''} onclick="_ctExDesfazer('${id}',${Number(l.id)})" title="${esc(u.txt)}">Desfazer</button></div>`; }).join('') : '<small class="ct-sub">Nenhuma mudança de Ads que dê para desfazer nos últimos 7 dias.</small>'}
    </section>`;
  }

  function execBarraHTML() {
    const d = st.ex.doc || {}, cs = st.dados.clientes || [], kill = !!d.global?.kill;
    const n = { atual: 0, simulacao: 0, real: 0 }; cs.forEach(c => { n[exPol(c.id).modo]++; });
    const f = st.ex.fila, cnt = r => f.filter(l => l.resultado === r).length;
    return `<section class="ct-card ct-exec ${kill ? 'ct-exec-kill' : ''}"><div class="ct-h"><h2>Agente executor</h2>
      <span class="ct-sub">${n.real} executando · ${n.simulacao} em simulação · ${n.atual} como hoje</span>
      <span class="ct-sub">Últimos 7 dias: ${cnt('so_alerta')} aguardando aprovação · ${cnt('simulado')} simulações · ${cnt('bloqueado')} seguradas</span>
      <span style="margin-left:auto;display:flex;gap:8px"><button class="ct-bt" onclick="_ctExFila()">Ver fila do executor</button>
      <button class="ct-bt ${kill ? 'pri' : 'perigo'}" onclick="_ctExKill()">${kill ? 'Religar todos os agentes' : 'Botão de emergência geral'}</button></span></div>
      ${kill ? '<div class="ct-forte">Botão de emergência geral ligado: nenhum agente escreve em nenhuma conta.</div>' : ''}</section>`;
  }

  function filaHTML() {
    const FL = [['aprovacao', 'Aguardando aprovação', 'so_alerta'], ['simulado', 'Simulações', 'simulado'], ['bloqueado', 'Seguradas', 'bloqueado'], ['todos', 'Todas', null]];
    const r = (FL.find(x => x[0] === st.ex.filtroFila) || FL[0])[2];
    const its = st.ex.fila.filter(l => !r || l.resultado === r);
    return `<div class="ct-gaveta-fundo" onclick="_ctExFila()"></div><aside class="ct-gaveta" role="dialog" aria-label="Fila do executor">
      <div class="ct-gaveta-topo"><div class="ct-gaveta-tit"><div><h2>Fila do executor</h2><div class="ct-sub-c">Últimos 7 dias, mais recentes primeiro. Aprovar executa na conta na hora.</div></div><button class="ct-fechar" onclick="_ctExFila()">Fechar</button></div>
        <div class="ct-gs">${FL.map(([id, t]) => `<button class="ct-tab ${st.ex.filtroFila === id ? 'on' : ''}" onclick="_ctExFiltro('${id}')">${t}</button>`).join('')}</div></div>
      <div class="ct-gaveta-corpo">${its.length ? its.slice(0, 120).map(l => { const [rt, cl] = EX_EST[l.resultado] || ['Registro', 'ct-c-tar'], d = l.dados || {};
        const pode = l.resultado === 'so_alerta' && window.GLRAcoes?.tipoDe(d);
        return `<div class="ct-item"><div class="ct-item-top"><span class="ct-chip ${cl}">${rt}</span><b>${esc(l.cliente_nome || 'Conta ' + l.conta_id)}</b><small>${esc(new Date(l.criado_em).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }))}</small></div>
          <div>${esc(l.titulo)}</div><small class="ct-sub">${esc(l.explicacao || '')}</small>
          ${l.resultado === 'so_alerta' ? `<div class="ct-item-pe">${pode ? `<button class="ct-bt pri" ${st.ex.ocupado ? 'disabled' : ''} onclick="_ctExAprovar(${Number(l.id)})">Aprovar e executar</button>` : '<small class="ct-sub">Sem ação automática: resolva na tela do cliente.</small>'}<button class="ct-bt" ${st.ex.ocupado ? 'disabled' : ''} onclick="_ctExDescartar(${Number(l.id)})">Descartar</button></div>` : ''}</div>`; }).join('') : '<div class="ct-ok">Nada nesta fila.</div>'}
      </div></aside>`;
  }

  function render() {
    const el = st.el; if (!el || !document.body.contains(el)) return;
    if (st.erro) { el.innerHTML = `<div class="card" style="padding:24px">Não consegui ler a Central: ${esc(st.erro)}</div>`; return; }
    if (!st.dados) { el.innerHTML = `<div class="card" style="padding:24px;display:flex;flex-direction:column;gap:12px"><b>A Central ainda não tem o retrato da carteira.</b><span>Ele é montado toda manhã na revisão dos agentes. Dá para montar agora.</span><div><button class="btn btn-primary" onclick="_ctAtualizar()" ${st.atualizando ? 'disabled' : ''}>${st.atualizando ? 'Montando…' : 'Montar agora'}</button></div></div>`; return; }
    const cs = base(), ls = linhas(cs);
    const todos = []; cs.forEach(c => c.al.forEach(a => { if (a.v > 0) todos.push({ c, a }); })); todos.sort((x, y) => y.a.v - x.a.v);
    const GS = [...new Set((st.dados.clientes || []).map(c => c.g))].filter(Boolean).sort((a, b) => a.localeCompare(b, 'pt-BR'));
    const COLS = [['nome', 'Cliente'], ['fat', 'Faturamento'], ['pm', 'Meta'], ['lucro', 'Lucro depois do Ads'], ['ads', 'Ads × teto'], ['sem', 'Semana'], ['ag', 'Agentes'], ['al', 'Alertas']];
    const FIL = [['todos', 'Todos'], ['risco', 'Em risco'], ['ads', 'Acima do teto de Ads'], ['estoque', 'Estoque crítico'], ['custo', 'Sem custo']];
    const em = st.dados.em ? new Date(st.dados.em).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
    const sel = st.sel && (st.dados.clientes || []).find(c => c.id === st.sel);
    el.innerHTML = `<div class="ct">
      <div class="ct-topo">
        <div class="ct-gs">${['Todos', ...GS].map(g => `<button class="ct-tab ${st.g === g ? 'on' : ''}" onclick="_ctGestor('${esc(g)}')">${g === 'Todos' ? 'Toda a GLR' : esc(g)}</button>`).join('')}</div>
        <input class="ct-busca" placeholder="Buscar cliente" value="${esc(st.busca)}" oninput="_ctBusca(this.value)">
        <span class="ct-sub">Atualizado em ${esc(em)}</span><button class="ct-bt" onclick="_ctAtualizar()" ${st.atualizando ? 'disabled' : ''}>${st.atualizando ? 'Atualizando…' : 'Atualizar agora'}</button>
      </div>
      <div class="ct-kpis">${kpis(cs)}</div>
      ${execBarraHTML()}
      <div class="ct-gest">${GS.map(g => { const gc = st.dados.clientes.filter(c => c.g === g), r = gc.filter(c => c.risco).length, at = gc.reduce((t, c) => t + c.tar.filter(x => x.atr).length, 0);
        return `<button class="ct-gcard ${st.g === g ? 'on' : ''}" onclick="_ctGestor('${esc(st.g === g ? 'Todos' : g)}')"><span class="ct-ini">${esc(g[0])}</span><span><b>${esc(g)} · ${gc.length} clientes</b><small>${k(gc.reduce((t, c) => t + c.fat, 0))} no mês · <em class="${r ? 'ct-neg' : 'ct-pos'}">${r ? r + ' em risco' : 'nenhum em risco'}</em> · ${at ? at + ' tarefas vencidas' : 'tarefas em dia'}</small></span></button>`; }).join('')}</div>
      <div class="ct-corpo">
        <aside class="ct-card ct-fila"><div class="ct-h"><h2>Precisa de você</h2><span class="ct-sub">${todos.length} itens, os maiores em R$ primeiro</span></div>
          ${todos.slice(0, 12).map(({ c, a }) => `<div class="ct-item"><div class="ct-item-top"><span class="ct-chip ${AL[a.k][1]}">${AL[a.k][0]}</span><b>${esc(c.nome)}</b><small>${esc(c.g)}</small></div><div>${esc(TXT[a.k](a))}</div><div class="ct-item-pe"><span class="ct-num ct-neg">${esc(VAL[a.k] ? VAL[a.k](a.v) : '')}</span><button class="ct-bt" onclick="_ctAbrir('${esc(c.id)}')">Abrir cliente</button></div></div>`).join('') || '<div class="ct-ok">Nada pendente neste recorte.</div>'}
        </aside>
        <section class="ct-card ct-cart"><div class="ct-h"><h2>Carteira</h2>${FIL.map(([id, t]) => `<button class="ct-fl ${st.filtro === id ? 'on' : ''}" onclick="_ctFiltro('${id}')">${t}</button>`).join('')}<span class="ct-sub" style="margin-left:auto">${ls.length} clientes · clique para abrir</span></div>
          <div class="ct-row ct-cab">${COLS.map(([id, t]) => `<button class="ct-th ${st.ord === id ? 'on' : ''}" onclick="_ctOrd('${id}')">${t}</button>`).join('')}</div>
          ${ls.map(linhaHTML).join('')}
        </section>
      </div>
      ${sel ? detalheHTML(sel) : st.ex.filaAberta ? filaHTML() : ''}
    </div>`;
  }

  const cli = id => (st.dados?.clientes || []).find(c => c.id === String(id));
  window._ctAbrir = id => { st.sel = String(id); st.ex.filaAberta = false; render(); const c = cli(id); if (c) carregarMudancas(c).catch(() => { st.ex.mud[c.id] = []; }).then(render); };
  window._ctFechar = () => { st.sel = null; render(); };
  // ── Agente executor ──
  const docEx = () => JSON.parse(JSON.stringify(st.ex.doc || { padrao: { modo: 'atual' }, clientes: {}, global: { kill: false } }));
  window._ctExFila = () => { st.ex.filaAberta = !st.ex.filaAberta; st.sel = null; render(); };
  window._ctExFiltro = f => { st.ex.filtroFila = f; render(); };
  window._ctExModo = async (id, modo) => {
    const c = cli(id); if (!c || exPol(id).modo === modo) return;
    const txt = { atual: `Os agentes da ${c.nome} voltam a funcionar como hoje, sem as regras do executor.`, simulacao: `Os agentes da ${c.nome} passam a só registrar o que fariam. Nada muda na conta, nem o que o agente de Ads faz sozinho hoje.`, real: `Os agentes da ${c.nome} passam a executar sozinhos dentro dos limites; acima deles a mudança vai para aprovação.` }[modo];
    if (!(await GLR.confirmar(txt + ' Vale a partir da próxima rodada.', { ok: 'Confirmar', cancelar: 'Cancelar' }))) return;
    const d = docEx(); d.clientes = d.clientes || {}; d.clientes[c.id] = { ...(d.clientes[c.id] || {}), modo }; exGravar(d);
    GLR.avisar?.(`${c.nome}: ${EX_MODOS.find(x => x[0] === modo)[1].toLowerCase()} a partir da próxima rodada.`, 'sucesso'); render();
  };
  window._ctExKill = async id => {
    const d = docEx(), c = id ? cli(id) : null;
    const ligado = c ? !!(d.clientes?.[c.id]?.kill) : !!d.global?.kill;
    const txt = ligado ? `Os agentes ${c ? 'da ' + c.nome : 'de toda a carteira'} voltam a escrever nas contas conforme o modo de cada cliente.` : `Nenhum agente vai escrever ${c ? 'nas contas da ' + c.nome : 'em nenhuma conta da carteira'} até alguém religar.`;
    if (!(await GLR.confirmar(txt, { ok: ligado ? 'Religar' : 'Parar agora', cancelar: 'Cancelar' }))) return;
    if (c) { d.clientes = d.clientes || {}; d.clientes[c.id] = { ...(d.clientes[c.id] || {}), kill: !ligado }; } else d.global = { ...(d.global || {}), kill: !ligado };
    exGravar(d); GLR.avisar?.(ligado ? 'Agentes religados.' : 'Botão de emergência ligado.', ligado ? 'sucesso' : 'info'); render();
  };
  window._ctExSalvar = id => {
    const c = cli(id); if (!c) return;
    const lim = {}; for (const kk of Object.keys(EX_LIM)) { const v = numBR(document.getElementById('ct-ex-' + kk)?.value); if (v != null) { if (v < 0 || (kk.endsWith('_pct') && v > 100)) { GLR.avisar?.('Use percentuais entre 0 e 100.', 'info'); return; } lim[kk] = v; } }
    const frentes = Object.fromEntries(EX_FRENTES.map(([f]) => [f, !!document.getElementById('ct-ex-f-' + f)?.checked]));
    const d = docEx(); d.clientes = d.clientes || {}; d.clientes[c.id] = { ...(d.clientes[c.id] || {}), frentes, limites: lim }; exGravar(d);
    GLR.avisar?.(`Regras do executor da ${c.nome} salvas.`, 'sucesso'); render();
  };
  const atualizarFila = async () => { await carregarExecutor(); render(); };
  window._ctExAprovar = async lid => {
    const l = st.ex.fila.find(x => Number(x.id) === lid); if (!l) return;
    if (!(await GLR.confirmar(`Executar agora na conta: ${l.titulo.replace(/^Sugestão de /, '')}?`, { ok: 'Executar', cancelar: 'Cancelar' }))) return;
    st.ex.ocupado = lid; render();
    try { await GLRAcoes.executar(l, l.cliente_nome); GLR.avisar?.('Executado na conta.', 'sucesso'); }
    catch (e) { GLR.avisar?.('Não consegui executar: ' + (e.message || e), 'erro'); }
    st.ex.ocupado = null; await atualizarFila();
  };
  window._ctExDescartar = async lid => {
    const l = st.ex.fila.find(x => Number(x.id) === lid); if (!l) return;
    st.ex.ocupado = lid; render();
    try { await GLRAcoes.marcar(l, 'descartado'); } catch (e) { GLR.avisar?.('Não consegui descartar: ' + (e.message || e), 'erro'); }
    st.ex.ocupado = null; await atualizarFila();
  };
  // desfazer: grava a mudança contrária como sugestão do executor e executa pelo mesmo caminho da Caixa de decisões
  window._ctExDesfazer = async (id, lid) => {
    const c = cli(id), l = (st.ex.mud[id] || []).find(x => Number(x.id) === lid), u = l && desfazerDe(l); if (!c || !u) return;
    if (!(await GLR.confirmar(`Desfazer na conta da ${c.nome}: ${u.txt}?`, { ok: 'Desfazer', cancelar: 'Cancelar' }))) return;
    st.ex.ocupado = lid; render();
    try {
      const { txt, ...dados } = u;
      const { data: row, error } = await _sb.from('glr_agente_log').insert({ conta_id: l.conta_id, cliente_nome: c.nome, tipo: 'alerta', titulo: `Desfazer — ${l.titulo}`.slice(0, 200), explicacao: `Desfeito pela equipe na Central: ${txt}.`, dados: { ...dados, executor: true, desfaz: l.id }, resultado: 'so_alerta', origem: 'executor' }).select().single();
      if (error) throw error;
      await GLRAcoes.executar(row, c.nome);
      await _sb.from('glr_agente_log').update({ dados: { ...(l.dados || {}), desfeito_em: new Date().toISOString() } }).eq('id', l.id);
      GLR.avisar?.('Mudança desfeita na conta.', 'sucesso');
    } catch (e) { GLR.avisar?.('Não consegui desfazer: ' + (e.message || e), 'erro'); }
    st.ex.ocupado = null; await carregarMudancas(c).catch(() => {}); await carregarExecutor(); render();
  };
  window._ctGestor = g => { st.g = g; try { localStorage.setItem('glr_central_gestor', g); } catch (e) {} render(); };
  window._ctFiltro = f => { st.filtro = f; render(); };
  window._ctOrd = o => { st.ord = o; render(); };
  let tBusca; window._ctBusca = v => { st.busca = v; clearTimeout(tBusca); tBusca = setTimeout(() => { const pos = document.querySelector('.ct-busca')?.selectionStart; render(); const i = document.querySelector('.ct-busca'); if (i) { i.focus(); try { i.setSelectionRange(pos, pos); } catch (e) {} } }, 200); };
  // leva para a tela de sempre com o cliente em foco
  window._ctIr = (id, pagina) => { try { GLR.ctx?.definir?.(String(id)); } catch (e) {} st.sel = null; Router.navigate(pagina); };
  window._ctAtualizar = async () => {
    st.atualizando = true; render();
    try { const r = await window.glrApiFetch('/api/agente-cron?rodada=central'); const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`); await carregar(); }
    catch (e) { GLR.avisar?.('Não consegui atualizar a Central agora: ' + (e.message || e), 'erro'); }
    st.atualizando = false; render();
  };
  // modo do agente de Ads Shopee: mesmo contrato da tela Plano de ação (glr_contratos), fixado
  window._ctModo = async (id, modo) => {
    const c = cli(id); if (!c) return;
    const nivel = modo === 'avisa' ? 'sugerir' : 'executar';
    if ((c.modos?.adsShopee?.modo) === modo) return;
    const ok = await GLR.confirmar(`${modo === 'avisa' ? 'O agente de Ads Shopee vai só sugerir' : 'O agente de Ads Shopee vai executar sozinho'} na ${c.nome}, a partir da próxima rodada.`, { ok: 'Confirmar', cancelar: 'Cancelar' });
    if (!ok) return;
    const todos = lerJSON('glr_contratos', {}), atual = todos[c.id] || {};
    todos[c.id] = { perfil: atual.perfil || 'equilibrio', autonomia: { ajuste: nivel, pausar: nivel, desfazer: nivel }, fixo: true, em: Date.now() };
    localStorage.setItem('glr_contratos', JSON.stringify(todos)); // sincroniza (supabase-init); o agente lê no servidor
    c.modos = { ...(c.modos || {}), adsShopee: { modo, fixo: true } };
    GLR.avisar?.(`Agente de Ads Shopee da ${c.nome}: ${modo === 'avisa' ? 'só sugere' : 'executa'} a partir da próxima rodada.`, 'sucesso');
    render();
  };
  // meta e teto: as mesmas chaves do Plano de ação (glr_metas / glr_metas_tacos)
  window._ctSalvarLimites = id => {
    const c = cli(id); if (!c) return;
    const meta = numBR(document.getElementById('ct-meta')?.value), teto = numBR(document.getElementById('ct-teto')?.value);
    if (teto != null && (teto <= 0 || teto > 60)) { GLR.avisar?.('O teto de Ads é um percentual do faturamento: use um valor entre 0,5 e 60 (ex.: 8 para 8%).', 'info'); return; }
    GLR.metasMes?.congelar?.(c.id, GLR.metasMes.mesDe(new Date())); // meses passados guardam a meta que tinham
    const mf = lerJSON('glr_metas', {}), mt = lerJSON('glr_metas_tacos', {});
    if (meta > 0) mf[c.id] = meta; else delete mf[c.id];
    if (teto > 0) mt[c.id] = Math.round(teto * 10) / 10; else delete mt[c.id];
    localStorage.setItem('glr_metas_tacos', JSON.stringify(mt)); localStorage.setItem('glr_metas', JSON.stringify(mf)); // sincronizam (supabase-init)
    c.meta = meta > 0 ? meta : null; c.teto = teto > 0 ? Math.round(teto * 10) / 10 : null; c.pm = c.meta ? Math.round(c.proj / c.meta * 100) : null;
    GLR.avisar?.(`Limites da ${c.nome} salvos.`, 'sucesso'); render();
  };
  // tarefa: entra no Centro de Tarefas, ligada ao cliente e ao gestor dele
  window._ctTarefa = id => {
    const c = cli(id), t = document.getElementById('ct-nova')?.value?.trim(); if (!c || !t) return;
    const gestor = ((typeof GLR !== 'undefined' && GLR.gestores) || []).find(g => String(g.id) === String(c.gestorId));
    const nova = { id: GLR.nextId(GLR.tarefas), titulo: t.slice(0, 140), cliente: c.nome, clienteId: c.id, responsavel: gestor?.nome || c.g || '', status: 'pendente', prioridade: 'media', prazo: hoje(), categoria: 'Central de operação', notas: '' };
    GLR.tarefas.push(nova); localStorage.setItem('glr_tarefas', JSON.stringify(GLR.tarefas)); // sincroniza (supabase-init)
    c.tar = [{ id: nova.id, t: nova.titulo, r: String(nova.responsavel).split(' ')[0], prazo: nova.prazo, st: 'pendente', pr: 'media', atr: false }, ...(c.tar || [])];
    GLR.avisar?.('Tarefa criada no Centro de Tarefas.', 'sucesso'); render();
  };
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && (st.sel || st.ex.filaAberta) && st.el && document.body.contains(st.el)) { st.sel = null; st.ex.filaAberta = false; render(); } });

  Router.register('central', async (params, el) => {
    st.el = el; st.sel = params?.cliente ? String(params.cliente) : null;
    el.innerHTML = '<div class="card" style="padding:24px">Carregando a Central…</div>';
    await Promise.all([carregar(), carregarExecutor()]); render();
    if (st.sel) { const c = cli(st.sel); if (c) carregarMudancas(c).catch(() => { st.ex.mud[c.id] = []; }).then(render); }
  });
})();
