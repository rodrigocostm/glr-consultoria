// ============================================================
// GLR Consultoria — Central de oportunidades (Growth Engine, Fase 1)
// ------------------------------------------------------------
// Onde dá para vender mais e lucrar mais em toda a carteira, ordenado pelo
// impacto esperado (lucro × confiança ÷ esforço). O cálculo é do motor
// js/growth-engine.js, que roda todo dia no plano do Gerente de Conta e grava
// glr_sync_estado recurso 'growth' por cliente (sem IA, sem chamada nova a
// marketplace). Esta tela só lê esse resultado e guarda a decisão da equipe
// (js/growth-acoes.js).
// Abas: Oportunidades (abertas) · Acompanhamento (executadas, com a medição
// antes × depois, observacional) · Produtos (motor de escala de um cliente).
// Valor sem dados aparece "sem dados": nada é inventado. Nada aqui mexe em
// anúncio, preço ou campanha.
// ============================================================
Router.register('oportunidades', (params, el) => {
  const h = t => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const R$ = v => v == null ? '<span class="op-sd">sem dados</span>' : 'R$ ' + Math.round(v).toLocaleString('pt-BR');
  const pct = v => v == null ? '—' : `${v > 0 ? '+' : ''}${String(v).replace('.', ',')}%`;
  const lerJSON = (k, d) => { try { return JSON.parse(localStorage.getItem(k) || 'null') ?? d; } catch (e) { return d; } };
  const gravar = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
  const G = GLRGrowth, A = GLRGrowthAcoes;
  const K_SEL = 'glr_op_sel';
  const sel = lerJSON(K_SEL, {});
  const st = { aba: sel.aba || 'abertas', gestor: sel.gestor || 'todos', tipo: 'todos', mkt: 'todos', cli: sel.cli || '', limite: 40,
    linhas: [], carregando: true, erro: null, abertos: new Set(), produtos: {}, prodFiltro: 'todos' };
  window._opSt = st;
  const guardar = () => gravar(K_SEL, { aba: st.aba, gestor: st.gestor, cli: st.cli });
  const CONF = { alta: 'Alta', media: 'Média', baixa: 'Baixa' };
  const DIF = { baixa: 'Baixa', media: 'Média', alta: 'Alta' };
  const TIPOS = { ...Object.fromEntries(Object.entries(G.CLASSES).map(([k, v]) => [k, v.t])), custo_curva_a: 'Liberar escala (custo)' };
  const RESP = { gestor: 'Gestor', cliente: 'Cliente' };
  const hojeISO = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
  const maisDias = n => new Date(Date.now() - 3 * 3600e3 + n * 864e5).toISOString().slice(0, 10);
  const dataBR = iso => iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '—';
  const gestorDe = cid => { const c = (GLR.clientes || []).find(x => String(x.id) === String(cid)); const g = (GLR.gestores || []).find(x => String(x.id) === String(c?.gestorId)); return { id: g ? String(g.id) : 'sem', nome: g?.nome || c?.gestor || '' }; };

  async function carregar(forcar) {
    st.carregando = true; st.erro = null; render();
    try {
      const [res] = await Promise.all([
        _sb.from('glr_sync_estado').select('conta_id,em:cursor->em,resumo:cursor->resumo,cli:cursor->cliente,ops:cursor->oportunidades,orq:cursor->orquestracao,sup:cursor->suprimidas,imp:cursor->impacto').eq('marketplace', 'sistema').eq('recurso', 'growth'),
        A.carregar(forcar),
      ]);
      if (res.error) throw res.error;
      const linhas = [], vistos = new Set();
      for (const r of res.data || []) {
        const cid = String(r.conta_id).replace(/^cliente:/, '');
        for (const o of r.ops || []) { vistos.add(o.id); linhas.push({ ...o, cliente_id: cid, calculadoEm: r.em, ativa: true }); }
      }
      // decisões de oportunidades que não aparecem mais no cálculo de hoje (o produto mudou de classe)
      for (const [id, reg] of A.estado.mapa) if (!vistos.has(id)) linhas.push({ id, cliente_id: reg.cliente_id, mkt: reg.marketplace, conta: reg.conta_id, produto_id: reg.produto_id, tipo: reg.tipo, tipoTxt: TIPOS[reg.tipo] || reg.tipo, titulo: reg.titulo, produto: reg.titulo, potencial_faturamento: reg.potencial_faturamento, potencial_lucro: reg.potencial_lucro, linha_base: reg.linha_base, prioridade: 0, ativa: false });
      st.imp = Object.fromEntries((res.data || []).filter(r => r.imp).map(r => [String(r.conta_id).replace(/^cliente:/, ''), r.imp]));
      st.orq = Object.fromEntries((res.data || []).map(r => [String(r.conta_id).replace(/^cliente:/, ''), { orq: r.orq || null, sup: r.sup || [], em: r.em }]));
      st.resumos = Object.fromEntries((res.data || []).map(r => [String(r.conta_id).replace(/^cliente:/, ''), { ...r.resumo, em: r.em }]));
      st.linhas = linhas;
    } catch (e) { st.erro = e.message || String(e); }
    st.carregando = false; render();
    if (st.aba === 'acompanhamento') carregarProdutosAcompanhados();
    if (st.aba === 'produtos' && st.cli) carregarProdutos(st.cli);
    if (st.aba === 'impacto') carregarScores();
  }
  // Growth Score de cada cliente (só a nota), para a aba Impacto
  async function carregarScores() {
    if (st.scores) return;
    st.scores = {};
    const { data } = await _sb.from('glr_sync_estado').select('conta_id,score:cursor->score,var30:cursor->var30').eq('marketplace', 'sistema').eq('recurso', 'growthscore');
    for (const r of data || []) st.scores[String(r.conta_id).replace(/^cliente:/, '')] = { score: r.score, var30: r.var30 };
    render();
  }

  async function carregarProdutos(cid) {
    if (!cid || st.produtos[cid]) return;
    st.produtos[cid] = { carregando: true }; render();
    const { data, error } = await _sb.from('glr_sync_estado').select('produtos:cursor->produtos,em:cursor->em').eq('marketplace', 'sistema').eq('recurso', 'growth').eq('conta_id', `cliente:${cid}`).maybeSingle();
    st.produtos[cid] = error ? { erro: error.message } : { lista: data?.produtos || [], em: data?.em };
    render();
  }
  const carregarProdutosAcompanhados = () => Promise.all([...new Set(linhasDoStatus(['executada', 'validada', 'sem_efeito']).map(l => l.cliente_id))].map(carregarProdutos));

  const nomeCli = cid => (GLR.clientes || []).find(c => String(c.id) === String(cid))?.nome || st.linhas.find(l => String(l.cliente_id) === String(cid))?.cliente || 'Cliente';
  const nomeLoja = l => (l.mkt && l.conta && typeof GLR.nomeConta === 'function' ? GLR.nomeConta(l.mkt, l.conta) : '') || l.loja || l.conta || '';
  const foco = () => GLR.ctx?.cliente?.() || '';
  const base = () => st.linhas.filter(l => {
    const f = foco() || st.cli;
    return (!f || String(l.cliente_id) === String(f)) && (st.gestor === 'todos' || gestorDe(l.cliente_id).id === st.gestor)
      && (st.tipo === 'todos' || l.tipo === st.tipo) && (st.mkt === 'todos' || l.mkt === st.mkt);
  });
  const linhasDoStatus = lista => base().filter(l => lista.includes(A.statusDe(l.id)));

  function totais(ls) {
    const somar = k => ls.reduce((s, l) => s + (l[k] > 0 ? l[k] : 0), 0);
    return { fat: somar('potencial_faturamento'), lucro: somar('potencial_lucro'), n: ls.length, semLucro: ls.filter(l => l.potencial_lucro == null).length,
      criticas: ls.filter(l => l.urgente).length, aguardando: ls.filter(l => ['aprovada', 'em_execucao'].includes(A.statusDe(l.id))).length };
  }

  function linhaHTML(l, i) {
    const s = A.statusDe(l.id), reg = A.estado.mapa.get(l.id), aberto = st.abertos.has(l.id);
    const gest = gestorDe(l.cliente_id).nome;
    const resp = reg?.responsavel || (l.responsavel === 'cliente' ? 'Cliente' : gest || 'Gestor');
    const prazo = reg?.prazo || (l.prazo_dias != null ? maisDias(l.prazo_dias) : null);
    const atrasada = prazo && A.ABERTOS.includes(s) && s !== 'nova' && prazo < hojeISO();
    const botoes = {
      nova: [['aprovada', 'Aprovar', 'btn-primary'], ['descartada', 'Descartar', 'btn-secondary']],
      aprovada: [['em_execucao', 'Iniciar execução', 'btn-primary'], ['executada', 'Marcar executada', 'btn-secondary'], ['descartada', 'Descartar', 'btn-secondary']],
      em_execucao: [['executada', 'Marcar executada', 'btn-primary'], ['descartada', 'Descartar', 'btn-secondary']],
      executada: [['validada', 'Resultado comprovado', 'btn-primary'], ['sem_efeito', 'Sem efeito', 'btn-secondary']],
      validada: [], sem_efeito: [], descartada: [['nova', 'Reabrir', 'btn-secondary']],
    }[s] || [];
    let medicao = '';
    if (['executada', 'validada', 'sem_efeito'].includes(s) && reg?.linha_base && l.produto_id) {
      const P = st.produtos[l.cliente_id]?.lista?.find(p => p.id === String(l.produto_id) && p.conta === String(l.conta));
      const m = P ? G.medir(reg.linha_base, P) : null;
      medicao = m ? `<div class="op-med"><b>Antes × hoje</b> (${m.dias ?? '?'} dia(s), observacional — promoções, sazonalidade e outras ações também influenciam): venda/dia ${pct(m.vd)} · preço ${pct(m.p)} · conversão ${pct(m.conv)}${m.m != null ? ` · margem ${m.m > 0 ? '+' : ''}${String(m.m).replace('.', ',')} p.p.` : ''}${m.dias != null && m.dias < 7 ? ' · <i>espere 7 dias para concluir</i>' : ''}</div>`
        : `<div class="op-med op-sd">${st.produtos[l.cliente_id]?.carregando ? 'Carregando a medição…' : 'Produto fora do monitoramento de hoje: sem medição.'}</div>`;
    }
    return `<div class="op-linha${aberto ? ' aberta' : ''}" data-id="${h(l.id)}">
      <button class="op-cab" onclick="window._opAbrir('${h(l.id)}')" aria-expanded="${aberto}">
        <span class="op-n">${i + 1}</span>
        <span class="op-tit"><b>${h(l.titulo || l.produto)}</b><small>${h(nomeCli(l.cliente_id))} · ${h(nomeLoja(l))} · ${h(l.mktTxt || l.mkt || '')}</small></span>
        <span class="op-chip op-t-${h(l.tipo)}">${h(l.tipoTxt || TIPOS[l.tipo] || l.tipo)}</span>
        <span class="op-num" title="Potencial de faturamento em 30 dias">${R$(l.potencial_faturamento)}</span>
        <span class="op-num" title="Potencial de lucro em 30 dias">${R$(l.potencial_lucro)}</span>
        <span class="op-meta">${CONF[l.confianca] || '—'}</span>
        <span class="op-st op-st-${s}${atrasada ? ' atrasada' : ''}${l.segurada && s === 'nova' ? ' op-st-segurada' : ''}">${l.segurada && s === 'nova' ? 'Segurada' : h(A.STATUS[s])}${atrasada ? ' · atrasada' : ''}</span>
      </button>
      ${aberto ? `<div class="op-det">
        ${!l.ativa ? '<p class="op-aviso">Esta oportunidade não aparece no cálculo de hoje (o produto mudou de situação). A decisão registrada continua aqui.</p>' : ''}
        ${l.segurada ? `<p class="op-aviso"><b>Segurada pela orquestração:</b> ${h(l.segurada.motivo)} Vence: ${h(l.segurada.vence)}. ${h(l.segurada.regra)}.</p>` : ''}
        ${l.aviso_teste ? `<p class="op-aviso">${h(l.aviso_teste)}</p>` : ''}
        ${l.diagnostico ? `<p><b>Diagnóstico.</b> ${h(l.diagnostico)}</p>` : ''}
        ${l.acao ? `<p><b>Ação recomendada.</b> ${h(l.acao)}</p>` : ''}
        ${(l.evidencias || []).length ? `<div class="op-ev"><b>Evidências</b><ul>${l.evidencias.map(e => `<li>${h(e)}</li>`).join('')}</ul></div>` : ''}
        ${(l.bloqueios || []).length ? `<p class="op-aviso"><b>Antes de escalar:</b> ${l.bloqueios.map(h).join(' · ')}</p>` : ''}
        <div class="op-grade">
          <div><span>Potencial de faturamento</span><b>${R$(l.potencial_faturamento)}</b></div>
          <div><span>Potencial de lucro</span><b>${R$(l.potencial_lucro)}</b></div>
          <div><span>Investimento</span><b>${R$(l.investimento)}</b></div>
          <div><span>Confiança</span><b>${CONF[l.confianca] || '—'}</b></div>
          <div><span>Dificuldade</span><b>${DIF[l.dificuldade] || '—'}</b></div>
          <div><span>Prioridade</span><b>${l.prioridade != null ? Math.round(l.prioridade).toLocaleString('pt-BR') : '—'}</b></div>
          <div><span>Responsável</span><b>${h(resp)}</b></div>
          <div><span>Prazo</span><b>${dataBR(prazo)}</b></div>
        </div>
        ${l.natureza ? `<p class="op-nat">${h(l.natureza)} Valores em 30 dias; estimativa, não promessa de ganho.</p>` : ''}
        ${medicao}
        ${(reg?.historico || []).length ? `<details class="op-hist"><summary>Histórico (${reg.historico.length})</summary><ul>${reg.historico.slice().reverse().map(x => `<li>${h(new Date(x.em).toLocaleString('pt-BR'))} · ${h(x.por || 'equipe')}: ${h(A.STATUS[x.de] || x.de)} → ${h(A.STATUS[x.para] || x.para)}${x.nota ? ` — ${h(x.nota)}` : ''}</li>`).join('')}</ul></details>` : ''}
        <div class="op-acoes">${botoes.map(([para, rot, cls]) => `<button class="btn ${cls} btn-sm" onclick="window._opStatus('${h(l.id)}','${para}')">${rot}</button>`).join('')}
          ${A.ABERTOS.includes(s) ? `<button class="btn btn-secondary btn-sm" onclick="window._opEditar('${h(l.id)}')">Responsável e prazo</button>` : ''}
          ${LAB_TIPOS.includes(l.tipo) && l.produto_id ? `<button class="btn btn-secondary btn-sm" onclick="window._opLab('${h(l.id)}')">Testar no laboratório</button>` : ''}
          <button class="btn btn-secondary btn-sm" onclick="window._opIr('${h(l.id)}')">Abrir o cliente</button></div>
      </div>` : ''}
    </div>`;
  }

  function renderProdutos() {
    const cid = foco() || st.cli;
    if (!cid) return `<div class="card op-vazio">Escolha um cliente no filtro acima para ver a classificação dos produtos.</div>`;
    const P = st.produtos[cid];
    if (!P || P.carregando) { if (!P) carregarProdutos(cid); return '<div class="card op-vazio">Carregando os produtos…</div>'; }
    if (P.erro) return `<div class="card">${GLR.estado('erro', { erro: P.erro, oque: 'os produtos' })}</div>`;
    const lista = P.lista.filter(p => (st.mkt === 'todos' || p.mkt === st.mkt) && (st.prodFiltro === 'todos' || p.classe === st.prodFiltro));
    const cont = {}; for (const p of P.lista) cont[p.classe] = (cont[p.classe] || 0) + 1;
    const ACAO = { acelerar: 'Acelerar', corrigir: 'Corrigir', recuperar: 'Recuperar', manter: 'Manter' };
    return `<div class="op-classes">${['todos', ...Object.keys(G.CLASSES)].map(k => `<button class="op-cl${st.prodFiltro === k ? ' sel' : ''}" onclick="window._opProdFiltro('${k}')">${k === 'todos' ? 'Todos' : h(G.CLASSES[k].t)} <b>${k === 'todos' ? P.lista.length : cont[k] || 0}</b></button>`).join('')}</div>
      <div class="card op-scroll"><table class="op-tab"><thead><tr><th>Produto</th><th>Classe</th><th>O que fazer</th><th>Curva</th><th>Vendas 30d</th><th>Tendência</th><th>Estoque</th><th>Margem</th><th>Conversão</th><th>Por quê</th></tr></thead><tbody>
      ${lista.slice(0, 300).map(p => `<tr><td title="${h(p.n)}"><b>${h(p.n)}</b><small>${h(nomeLoja(p))}</small></td><td><span class="op-chip op-t-${h(p.classe)}">${h(G.CLASSES[p.classe]?.t || p.classe)}</span></td>
        <td>${ACAO[G.CLASSES[p.classe]?.acao] || '—'}</td><td>${h(p.abc || '—')}</td><td>${p.u30} · ${R$(p.rec30)}</td><td>${p.tendVar != null ? pct(p.tendVar) : h({ pouco_volume: 'pouco volume', novo: 'novo' }[p.tend] || '—')}</td>
        <td>${p.e == null ? '<span class="op-sd">sem leitura</span>' : `${p.e} un.${p.d != null ? ` · ${Math.round(p.d)} d` : ''}`}</td><td>${p.m == null ? '<span class="op-sd">sem custo</span>' : String(p.m).replace('.', ',') + '%'}</td>
        <td>${p.conv == null ? '—' : String(p.conv).replace('.', ',') + '%'}</td><td class="op-pq">${h([...(p.motivos || []), ...(p.bloqueios || [])].join(' · '))}</td></tr>`).join('')}
      </tbody></table>${lista.length > 300 ? `<p class="op-sd">Mostrando 300 de ${lista.length}.</p>` : ''}</div>
      <p class="op-sub">Classificação de ${P.em ? new Date(P.em).toLocaleString('pt-BR') : '—'}. Escala só aparece com custo cadastrado, estoque lido e margem acima do mínimo. Vendas e estoque do agente de Estoque e Margem (os 200 que mais vendem por loja).</p>`;
  }

  // Orquestração (Fase 4): conflitos entre agentes, o que o aprendizado segurou e agentes com dado velho
  function renderOrquestracao() {
    const f = foco() || st.cli;
    const cids = Object.keys(st.orq || {}).filter(cid => (!f || cid === String(f)) && (st.gestor === 'todos' || gestorDe(cid).id === st.gestor)).sort((a, b) => nomeCli(a).localeCompare(nomeCli(b)));
    const dataBRt = t => t ? new Date(t).toLocaleDateString('pt-BR') : '—';
    const blocos = cids.map(cid => {
      const o = st.orq[cid] || {}, c = o.orq?.conflitos || [], sup = (o.sup || []).filter(x => st.mkt === 'todos' || x.mkt === st.mkt), ag = (o.orq?.agentes || []).filter(x => st.mkt === 'todos' || x.mkt === st.mkt);
      if (!c.length && !sup.length && !ag.length) return '';
      return `<section class="card op-orq"><b>${h(nomeCli(cid))}</b>
        ${c.length ? `<h4>Conflitos entre agentes (${c.length})</h4><ul>${c.map(x => `<li><b>${h(x.produto || x.produto_id)}</b>: vence ${h(x.vence)}; perde ${h(x.perde)}. <span class="op-sd">${h(x.regra)}. ${h(x.acao)}.</span></li>`).join('')}</ul>` : ''}
        ${sup.length ? `<h4>Não voltaram por aprendizado (${sup.length})</h4><ul>${sup.map(x => `<li><b>${h(x.produto)}</b> · ${h(x.tipoTxt)}: <span class="op-sd">${h(x.motivo)}</span></li>`).join('')}</ul>` : ''}
        ${ag.length ? `<h4>Agentes com dado velho ou sem leitura (${ag.length})</h4><ul>${ag.map(x => `<li>${h(x.agente)} · ${h(nomeLoja({ mkt: x.mkt, conta: x.conta, loja: x.loja }))}: ${x.situacao === 'sem leitura' ? 'sem leitura' : `última leitura há ${x.dias} dia(s)`}</li>`).join('')}</ul>` : ''}
      </section>`;
    }).filter(Boolean);
    return `${blocos.length ? blocos.join('') : '<div class="card op-vazio">Nenhum conflito entre agentes, nenhuma recomendação segurada pelo aprendizado e todos os agentes em dia.</div>'}
      <p class="op-sub">Calculado no plano diário do Gerente de Conta. Ordem de quem vence: corrigir prejuízo, estoque ou margem → teste em andamento no Laboratório → conter ADS → acelerar. A oportunidade que perde fica segurada e sai da Caixa; a sugestão de outro agente que perde não é alterada, só aparece aqui. Ação sem efeito na Central ou teste que piorou não volta por ${G.JANELA_APRENDIZADO || 90} dias, a não ser que o produto mude (preço, margem, vendas ou estoque). Último cálculo: ${dataBRt(Math.max(0, ...cids.map(cid => st.orq[cid]?.em || 0)))}.</p>`;
  }

  // Gestão por impacto (Fase 4): comprovado × estimado × externo, somados por gestor (cálculo por cliente em js/impacto.js)
  function renderImpacto() {
    const I = window.GLRImpacto; if (!I) return '<div class="card op-vazio">Carregando…</div>';
    const f = foco() || st.cli;
    const cids = Object.keys(st.imp || {}).filter(cid => !f || cid === String(f));
    const grupos = new Map();
    for (const cid of cids) { const g = gestorDe(cid); if (st.gestor !== 'todos' && g.id !== st.gestor) continue; const x = grupos.get(g.id) || { nome: g.nome || 'Sem gestor', cids: [] }; x.cids.push(cid); grupos.set(g.id, x); }
    if (!grupos.size) return '<div class="card op-vazio">Ainda não há impacto calculado. Sai no próximo plano diário do Gerente de Conta.</div>';
    const sinal = v => v == null ? '<span class="op-sd">sem dados</span>' : `${v > 0 ? '+' : v < 0 ? '−' : ''}R$ ${Math.abs(Math.round(v)).toLocaleString('pt-BR')}`;
    const gs = cid => st.scores?.[cid]?.score;
    const media = xs => { const v = xs.filter(x => x != null); return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : null; };
    const linhas = [...grupos.entries()].map(([gid, x]) => ({ gid, ...x, s: I.somar(x.cids.map(c => st.imp[c])), gs: media(x.cids.map(gs)) })).sort((a, b) => (b.s.comprovado.fat - a.s.comprovado.fat) || a.nome.localeCompare(b.nome));
    const linhaCli = cid => { const i = st.imp[cid]; return `<tr class="op-imp-cli"><td>${h(nomeCli(cid))}</td><td class="num">${sinal(i.comprovado?.fat)}${i.comprovado?.n ? ` <small>(${i.comprovado.n})</small>` : ''}</td><td class="num">${sinal(i.estimado?.fat)}${i.estimado?.n ? ` <small>(${i.estimado.n})</small>` : ''}</td><td class="num">${sinal(i.externo?.fat)}</td>
      <td class="num">${i.acoes?.validada || 0} / ${(i.acoes?.executada || 0) + (i.acoes?.validada || 0) + (i.acoes?.sem_efeito || 0)}</td><td class="num">${i.acoes?.no_prazo_pct == null ? '—' : i.acoes.no_prazo_pct + '%'}</td><td class="num">${gs(cid) ?? '—'}</td></tr>
      ${(i.comprovado?.itens || []).length || (i.a_revisar || []).length ? `<tr class="op-imp-det"><td colspan="7">${(i.comprovado.itens || []).map(t => `<span>✓ ${h(t.origem)}: ${h(t.titulo)} ${sinal(t.fat)}/mês</span>`).join('')}${(i.a_revisar || []).map(t => `<span class="op-sd">Revisar: ${h(t.titulo)} — ${h(t.motivo)}</span>`).join('')}</td></tr>` : ''}`; };
    return `<div class="card op-scroll"><table class="op-tab op-imp"><thead><tr><th>Gestor / cliente</th><th class="num" title="Resultado medido de ações validadas e testes que funcionaram, em ritmo mensal de faturamento">Comprovado</th><th class="num" title="Potencial das ações aprovadas, em execução ou executadas que ainda não foram validadas">Estimado</th><th class="num" title="Variação do faturamento do mês contra o mesmo período do mês passado que as ações comprovadas não explicam">Externo / não atribuído</th><th class="num" title="Validadas / executadas">Validadas</th><th class="num" title="Ações aprovadas que estão concluídas ou dentro do prazo">No prazo</th><th class="num">Growth Score</th></tr></thead><tbody>
      ${linhas.map(l => `<tr class="op-imp-g"><td><button onclick="window._opImpAbrir('${h(l.gid)}')" aria-expanded="${st.abertos.has('imp:' + l.gid)}"><b>${h(l.nome)}</b> <small>${l.s.clientes} cliente(s)</small></button></td>
        <td class="num"><b>${sinal(l.s.comprovado.fat)}</b>${l.s.comprovado.lucro != null ? `<small>lucro ${sinal(l.s.comprovado.lucro)}</small>` : ''}</td><td class="num">${sinal(l.s.estimado.fat)}<small>lucro ${sinal(l.s.estimado.lucro)}</small></td><td class="num">${sinal(l.s.externo.fat)}</td>
        <td class="num">${l.s.acoes.validada} / ${l.s.acoes.executada + l.s.acoes.validada + l.s.acoes.sem_efeito}</td><td class="num">${l.s.acoes.no_prazo_pct == null ? '—' : l.s.acoes.no_prazo_pct + '%'}</td><td class="num">${l.gs ?? '—'}</td></tr>
        ${st.abertos.has('imp:' + l.gid) ? l.cids.sort((a, b) => nomeCli(a).localeCompare(nomeCli(b))).map(linhaCli).join('') : ''}`).join('')}
      </tbody></table></div>
      <p class="op-sub">Comprovado: só o que foi medido em ações marcadas "resultado comprovado" na Central (produto hoje × linha de base, observacional) e em testes do Laboratório que funcionaram sem interferência (ajustado pela loja), em ritmo mensal. Estimado: potencial do motor para o que está em andamento; não é resultado. Externo: variação do mês contra o mesmo período do mês passado menos o comprovado no mesmo número de dias (mercado, sazonalidade, ADS automático, ações não medidas). Os três não se somam. O filtro por gestor é só de tela: o banco não separa clientes por gestor.</p>`;
  }

  function render() {
    if (window._opSt !== st) return;
    const root = el.querySelector('#op-root'); if (!root) return;
    if (st.carregando && !st.linhas.length) { root.innerHTML = '<div class="card op-vazio">Carregando as oportunidades…</div>'; return; }
    if (st.erro) { root.innerHTML = `<div class="card">${GLR.estado('erro', { erro: st.erro, oque: 'as oportunidades' })}</div>`; return; }
    const abertas = linhasDoStatus(A.ABERTOS), acomp = linhasDoStatus(['executada', 'validada', 'sem_efeito']);
    const t = totais(abertas.filter(l => l.ativa)), ta = totais(acomp);
    const lista = st.aba === 'abertas' ? abertas.filter(l => l.ativa || A.statusDe(l.id) !== 'nova') : st.aba === 'acompanhamento' ? acomp : [];
    const semDados = !st.linhas.length;
    const clientes = [...new Map(st.linhas.map(l => [String(l.cliente_id), nomeCli(l.cliente_id)])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
    const opt = (v, rot, atual) => `<option value="${h(v)}" ${String(v) === String(atual) ? 'selected' : ''}>${h(rot)}</option>`;
    const gestores = (GLR.gestores || []).slice().sort((a, b) => String(a.nome).localeCompare(String(b.nome)));
    const ranking = Object.entries(st.resumos || {}).map(([cid, r]) => ({ cid, ...r })).filter(r => (foco() ? r.cid === foco() : true) && (st.gestor === 'todos' || gestorDe(r.cid).id === st.gestor));
    root.innerHTML = `
      ${A.estado.local ? '<div class="card op-aviso">A tabela de acompanhamento ainda não foi criada no banco (supabase-growth-acoes.sql). As decisões ficam só neste navegador até lá.</div>' : ''}
      <div class="card op-resumo">
        <div><span>Potencial de faturamento</span><b>${R$(t.fat)}</b><small>30 dias, sem somar o mesmo produto 2 vezes</small></div>
        <div><span>Potencial de lucro</span><b>${R$(t.lucro)}</b><small>${t.semLucro} sem custo/ACOS para estimar</small></div>
        <div><span>Oportunidades abertas</span><b>${t.n}</b><small>${t.criticas} crítica(s)</small></div>
        <div><span>Aguardando execução</span><b>${t.aguardando}</b><small>aprovadas ou em execução</small></div>
        <div><span>Resultados comprovados</span><b>${acomp.filter(l => A.statusDe(l.id) === 'validada').length}</b><small>de ${acomp.length} executada(s)</small></div>
      </div>
      <div class="op-filtros">
        <div class="op-abas" role="tablist">${[['abertas', `Oportunidades <b>${abertas.length}</b>`], ['acompanhamento', `Acompanhamento <b>${acomp.length}</b>`], ['produtos', 'Produtos'], ['orquestracao', 'Orquestração'], ['impacto', 'Impacto por gestor']].map(([k, r]) => `<button role="tab" aria-selected="${st.aba === k}" class="${st.aba === k ? 'sel' : ''}" onclick="window._opAba('${k}')">${r}</button>`).join('')}</div>
        <div class="op-sel">
          ${foco() ? '' : `<label>Cliente<select class="form-input" onchange="window._opFiltro('cli', this.value)">${opt('', 'Todos', st.cli)}${clientes.map(([id, n]) => opt(id, n, st.cli)).join('')}</select></label>`}
          <label>Gestor<select class="form-input" onchange="window._opFiltro('gestor', this.value)">${opt('todos', 'Todos', st.gestor)}${gestores.map(g => opt(g.id, g.nome, st.gestor)).join('')}${opt('sem', 'Sem gestor', st.gestor)}</select></label>
          ${st.aba !== 'produtos' ? `<label>Tipo<select class="form-input" onchange="window._opFiltro('tipo', this.value)">${opt('todos', 'Todos', st.tipo)}${Object.entries(TIPOS).filter(([k]) => k !== 'validacao').map(([k, v]) => opt(k, v, st.tipo)).join('')}</select></label>` : ''}
          <label>Marketplace<select class="form-input" onchange="window._opFiltro('mkt', this.value)">${opt('todos', 'Todos', st.mkt)}${opt('ml', 'Mercado Livre', st.mkt)}${opt('shopee', 'Shopee', st.mkt)}</select></label>
        </div>
      </div>
      ${semDados && !['orquestracao', 'impacto'].includes(st.aba) ? '<div class="card op-vazio">Ainda não há oportunidades calculadas. Elas saem no próximo plano diário do Gerente de Conta (todo dia de manhã) ou ao atualizar o plano de um cliente no Plano de ação.</div>'
        : st.aba === 'produtos' ? renderProdutos()
        : st.aba === 'orquestracao' ? renderOrquestracao()
        : st.aba === 'impacto' ? renderImpacto()
        : `${st.aba === 'abertas' && !st.cli && !foco() && ranking.length > 1 ? `<div class="card op-rank"><b>Clientes com maior potencial</b>${ranking.sort((a, b) => (b.potencial_lucro || 0) - (a.potencial_lucro || 0) || (b.potencial_faturamento || 0) - (a.potencial_faturamento || 0)).slice(0, 6).map(r => `<button onclick="window._opFiltro('cli','${h(r.cid)}')"><span>${h(nomeCli(r.cid))}</span><small>${R$(r.potencial_faturamento)} · lucro ${R$(r.potencial_lucro)} · ${r.oportunidades} oport.</small></button>`).join('')}</div>` : ''}
          <div class="op-cols"><span>#</span><span>Oportunidade</span><span>Tipo</span><span>Faturamento</span><span>Lucro</span><span>Confiança</span><span>Status</span></div>
          <div class="card op-lista">${lista.length ? lista.slice(0, st.limite).map(linhaHTML).join('') : `<div class="op-vazio">${st.aba === 'abertas' ? 'Nenhuma oportunidade aberta com estes filtros.' : 'Nenhuma ação executada ainda. Ao marcar uma oportunidade como executada, ela vem para cá com a medição antes × depois.'}</div>`}</div>
          ${lista.length > st.limite ? `<button class="btn btn-secondary btn-sm op-mais" onclick="window._opMais()">Mostrar mais (${lista.length - st.limite})</button>` : ''}
          <p class="op-sub">Ordem: lucro esperado × confiança ÷ esforço (sem custo cadastrado, a ordem usa 5% do faturamento e o lucro fica "sem dados"). Uma oportunidade por produto. Cálculo diário do Gerente de Conta, sem IA; nada aqui altera anúncio, preço ou campanha.</p>`}`;
  }

  window._opAbrir = id => { st.abertos.has(id) ? st.abertos.delete(id) : st.abertos.add(id); render(); };
  window._opAba = k => { st.aba = k; st.limite = 40; guardar(); render(); if (k === 'acompanhamento') carregarProdutosAcompanhados(); if (k === 'impacto') carregarScores(); };
  window._opFiltro = (k, v) => { st[k] = v; st.limite = 40; if (k === 'cli') st.prodFiltro = 'todos'; guardar(); render(); };
  window._opImpAbrir = gid => { const k = 'imp:' + gid; st.abertos.has(k) ? st.abertos.delete(k) : st.abertos.add(k); render(); };
  window._opProdFiltro = k => { st.prodFiltro = k; render(); };
  window._opMais = () => { st.limite += 40; render(); };
  // Laboratório de conversão: abre o cadastro já preenchido com o anúncio da oportunidade
  const LAB_TIPOS = ['otimizacao_conversao', 'potencial_inexplorado', 'recuperacao'];
  const LAB_HIP = { otimizacao_conversao: 'Melhorar a foto principal (ou título/preço) aumenta a conversão deste anúncio, que tem visita e converte pouco.',
    potencial_inexplorado: 'Dar mais exposição a este anúncio, que já converte bem, aumenta o faturamento sem piorar a margem.',
    recuperacao: 'Corrigir o que mudou neste anúncio recupera a venda que ele tinha antes.' };
  window._opLab = id => {
    const l = st.linhas.find(x => x.id === id); if (!l) return;
    gravar('glr_lab_novo', { cliente_id: String(l.cliente_id), marketplace: l.mkt, conta_id: String(l.conta), produto_id: String(l.produto_id), produto_nome: l.produto || l.titulo || null,
      op_id: l.id, mudanca: l.tipo === 'otimizacao_conversao' ? 'foto' : l.tipo === 'potencial_inexplorado' ? 'ads' : 'outro', hipotese: LAB_HIP[l.tipo] || '', inicio: hojeISO(), dias: 14 });
    Router.navigate('laboratorio');
  };
  window._opIr = id => { const l = st.linhas.find(x => x.id === id); if (!l) return; GLR.ctx?.definir?.(String(l.cliente_id), true); Router.navigate('plano-acao'); };
  window._opStatus = async (id, para) => {
    const l = st.linhas.find(x => x.id === id); if (!l) return;
    if (para === 'descartada' && !(await GLR.confirmar('Descartar esta oportunidade? Ela sai da lista aberta e fica no histórico.'))) return;
    let extra = {};
    if (para === 'aprovada' && !A.estado.mapa.get(id)?.prazo) extra = { responsavel: l.responsavel === 'cliente' ? 'Cliente' : gestorDe(l.cliente_id).nome || 'Gestor', prazo: l.prazo_dias != null ? maisDias(l.prazo_dias) : null };
    if (para === 'sem_efeito' || para === 'validada') { const nota = await GLR.perguntar(para === 'validada' ? 'O que comprova o resultado? (opcional)' : 'Por que não teve efeito? (opcional)', { valor: '' }); if (nota === null) return; extra.nota = nota || null; }
    try { await A.salvar(l, para, extra); GLR.avisar(`Status: ${A.STATUS[para]}`, 'sucesso'); }
    catch (e) { GLR.avisar('Não consegui salvar: ' + (e.message || e), 'erro'); }
    render(); if (para === 'executada') carregarProdutos(l.cliente_id);
  };
  window._opEditar = async id => {
    const l = st.linhas.find(x => x.id === id); if (!l) return;
    const reg = A.estado.mapa.get(id);
    const resp = await GLR.perguntar('Responsável', { valor: reg?.responsavel || (l.responsavel === 'cliente' ? 'Cliente' : gestorDe(l.cliente_id).nome || '') });
    if (resp === null) return;
    const prazo = await GLR.perguntar('Prazo (AAAA-MM-DD)', { valor: reg?.prazo || (l.prazo_dias != null ? maisDias(l.prazo_dias) : hojeISO()) });
    if (prazo === null) return;
    if (prazo && !/^\d{4}-\d{2}-\d{2}$/.test(prazo)) { GLR.avisar('Prazo no formato AAAA-MM-DD', 'erro'); return; }
    try { await A.salvar(l, A.statusDe(id), { responsavel: resp || null, prazo: prazo || null, nota: 'responsável/prazo' }); } catch (e) { GLR.avisar('Não consegui salvar: ' + (e.message || e), 'erro'); }
    render();
  };

  el.innerHTML = `<div class="page op">
    <header class="op-head"><div><h1>Central de oportunidades</h1><p>Onde vender mais e lucrar mais, por cliente, conta e produto — do maior impacto para o menor.</p></div>
      <button class="btn btn-secondary btn-sm" onclick="window._opRecarregar()">Atualizar</button></header>
    <div id="op-root"></div>
  </div>
  <style>
    .op-head{display:flex;justify-content:space-between;gap:16px;flex-wrap:wrap;align-items:flex-end;margin-bottom:14px}
    .op-head h1{margin:0;font-size:22px;font-weight:650;letter-spacing:-.02em} .op-head p{margin:4px 0 0;font-size:13px;color:var(--text-secondary)}
    .op-resumo{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:4px;padding:14px 18px;margin-bottom:12px}
    .op-resumo div{display:flex;flex-direction:column;gap:3px;padding:4px 12px;border-left:1px solid var(--border)} .op-resumo div:first-child{border-left:none;padding-left:0}
    .op-resumo span{font-size:12.5px;color:var(--text-secondary)} .op-resumo b{font-size:20px;font-variant-numeric:tabular-nums} .op-resumo small{font-size:11.5px;color:var(--text-muted)}
    .op-filtros{display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:flex-end;margin-bottom:10px}
    .op-abas{display:inline-flex;gap:2px;padding:3px;border-radius:10px;background:var(--bg-secondary,rgba(0,0,0,.04))}
    .op-abas button{border:none;background:none;font:inherit;font-size:13px;padding:6px 12px;border-radius:8px;cursor:pointer;color:var(--text-secondary)}
    .op-abas button.sel{background:var(--bg-card);color:var(--text);box-shadow:0 1px 2px rgba(0,0,0,.08)} .op-abas b{font-weight:600;margin-left:4px}
    .op-sel{display:flex;gap:10px;flex-wrap:wrap} .op-sel label{display:flex;flex-direction:column;gap:4px;font-size:12px;color:var(--text-secondary)}
    .op-rank{display:flex;gap:8px;flex-wrap:wrap;align-items:center;padding:10px 14px;margin-bottom:10px;font-size:13px}
    .op-rank button{display:flex;flex-direction:column;align-items:flex-start;border:1px solid var(--border);background:none;border-radius:10px;padding:6px 10px;cursor:pointer;font:inherit;color:var(--text)}
    .op-rank small{color:var(--text-muted);font-size:11.5px}
    .op-cols,.op-cab{display:grid;grid-template-columns:28px minmax(0,1fr) 150px 110px 110px 70px 140px;gap:10px;align-items:center}
    .op-cols{padding:0 14px 6px;font-size:11.5px;font-weight:600;color:var(--text-secondary)}
    .op-lista{padding:0;overflow:hidden} .op-linha{border-bottom:1px solid var(--border)} .op-linha:last-child{border-bottom:none}
    .op-cab{width:100%;border:none;background:none;font:inherit;color:inherit;text-align:left;padding:10px 14px;cursor:pointer}
    .op-cab:hover{background:color-mix(in srgb,var(--accent) 5%,transparent)} .op-cab:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}
    .op-n{font-size:12px;color:var(--text-muted);font-variant-numeric:tabular-nums}
    .op-tit{display:flex;flex-direction:column;min-width:0} .op-tit b{font-weight:600;font-size:13.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap} .op-tit small{font-size:12px;color:var(--text-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .op-num{font-size:13px;font-variant-numeric:tabular-nums;text-align:right} .op-meta{font-size:12.5px;color:var(--text-secondary)}
    .op-sd{color:var(--text-muted);font-size:12px}
    .op-chip{display:inline-block;font-size:11.5px;padding:2px 8px;border-radius:999px;background:color-mix(in srgb,var(--accent) 10%,transparent);color:var(--text-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%}
    .op-t-operacao_prejuizo,.op-t-risco_estoque{background:color-mix(in srgb,var(--red) 12%,transparent)} .op-t-escala_agressiva,.op-t-escala_moderada{background:color-mix(in srgb,#1f9d74 14%,transparent)}
    .op-t-recuperacao,.op-t-defesa_rentabilidade{background:color-mix(in srgb,#b45309 13%,transparent)}
    .op-st{font-size:12px;color:var(--text-secondary)} .op-st-aprovada,.op-st-em_execucao{color:var(--accent);font-weight:600} .op-st-validada{color:#1f9d74;font-weight:600} .op-st.atrasada{color:var(--red)} .op-st-segurada{color:#b45309;font-weight:600}
    .op-imp .num{text-align:right} .op-imp td small{display:block;color:var(--text-muted);font-size:11.5px} .op-imp-g button{border:0;background:none;padding:0;font:inherit;color:inherit;cursor:pointer;text-align:left} .op-imp-g button small{display:inline;margin-left:4px}
    .op-imp-cli td{background:color-mix(in srgb,var(--accent) 3%,transparent)} .op-imp-cli td:first-child{padding-left:24px} .op-imp-det td{padding:2px 10px 8px 24px;font-size:12px;color:var(--text-secondary)} .op-imp-det span{display:block}
    .op-orq{padding:12px 16px;margin-bottom:10px;font-size:13px} .op-orq h4{margin:10px 0 4px;font-size:12.5px;font-weight:600;color:var(--text-secondary)} .op-orq ul{margin:0;padding-left:18px;line-height:1.6}
    .op-det{padding:2px 14px 14px 52px;font-size:13px;line-height:1.5} .op-det p{margin:6px 0}
    .op-ev ul,.op-hist ul{margin:4px 0 6px;padding-left:18px;color:var(--text-secondary)}
    .op-grade{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:8px;margin:10px 0}
    .op-grade div{display:flex;flex-direction:column;gap:2px;padding:8px 10px;border:1px solid var(--border);border-radius:10px} .op-grade span{font-size:11.5px;color:var(--text-muted)} .op-grade b{font-size:14px;font-variant-numeric:tabular-nums}
    .op-nat,.op-sub{font-size:12px;color:var(--text-muted)} .op-sub{margin:8px 0}
    .op-aviso{padding:8px 12px;border-radius:10px;background:color-mix(in srgb,#d9a400 12%,transparent);font-size:12.5px;margin-bottom:10px}
    .op-med{margin:8px 0;padding:8px 10px;border-radius:10px;background:color-mix(in srgb,var(--accent) 6%,transparent);font-size:12.5px}
    .op-acoes{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px} .op-mais{margin:6px 0}
    .op-vazio{padding:22px;text-align:center;color:var(--text-secondary);font-size:13px}
    .op-classes{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px}
    .op-cl{border:1px solid var(--border);background:none;border-radius:999px;padding:4px 10px;font:inherit;font-size:12.5px;cursor:pointer;color:var(--text-secondary)} .op-cl.sel{border-color:var(--accent);color:var(--text)} .op-cl b{margin-left:4px}
    .op-scroll{overflow-x:auto;padding:0} .op-tab{width:100%;min-width:1000px;border-collapse:collapse;font-size:12.5px}
    .op-tab th{font-size:11.5px;font-weight:600;color:var(--text-secondary);text-align:left;padding:8px 10px;border-bottom:1px solid var(--border);white-space:nowrap}
    .op-tab td{padding:7px 10px;border-bottom:1px solid var(--border);vertical-align:top;font-variant-numeric:tabular-nums}
    .op-tab td:first-child{max-width:260px} .op-tab td:first-child b{display:block;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap} .op-tab small{color:var(--text-muted)}
    .op-pq{max-width:320px;color:var(--text-secondary)}
    @media (max-width:760px){.op-cols{display:none}.op-cab{grid-template-columns:24px minmax(0,1fr) auto;row-gap:4px}.op-cab .op-chip,.op-cab .op-meta{display:none}.op-cab .op-num:nth-of-type(2){display:none}.op-det{padding-left:14px}}
  </style>`;
  window._opRecarregar = () => { st.produtos = {}; carregar(true); };
  GLR.quandoClientes(() => render());
  carregar();
});
