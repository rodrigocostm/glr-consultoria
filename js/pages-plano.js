// ============================================================
// GLR Consultoria — Plano de ação (Gerente de Conta)
// ------------------------------------------------------------
// Tela interna do agente central (api/_gerente.js, todo dia às 08:00): por
// cliente, o semáforo, o diagnóstico, até 7 ações priorizadas (hoje / esta
// semana / pedir ao cliente) e a pauta do dia para conversar com o cliente.
// Nada vira tarefa sozinho: "Virar tarefa" cria na Gestão de Tarefas para o
// gestor do cliente; "Feito" e "Descartar" ficam guardados por ação
// (glr_plano_status, sincronizado) e a ação não volta no dia seguinte.
// ============================================================
Router.register('plano-acao', (params, el) => {
  // embed: o Perfil do cliente monta o plano dele aqui dentro (sem a lista de clientes)
  const embed = !!params?.embed, cliEmbed = embed ? String(params.clienteId) : null;
  const h = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const R$ = v => v == null ? '—' : 'R$ ' + (parseFloat(v) || 0).toLocaleString('pt-BR', { maximumFractionDigits: 0 });
  const pct = v => v == null ? '—' : `${String(Math.round(v * 10) / 10).replace('.', ',')}%`;
  const lerJSON = (k, d) => { try { return JSON.parse(localStorage.getItem(k) || '') ?? d; } catch (e) { return d; } };
  const hojeISO = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const maisDias = n => { const d = new Date(Date.now() + n * 864e5); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

  const st = {
    planos: [], aberto: (() => { try { return localStorage.getItem('glr_plano_cliente') || ''; } catch (e) { return ''; } })(),
    filtro: (() => { try { return localStorage.getItem('glr_plano_filtro') || 'todos'; } catch (e) { return 'todos'; } })(),
    gestor: (() => { try { return localStorage.getItem('glr_plano_gestor') || 'todos'; } catch (e) { return 'todos'; } })(),
    meuGestor: null, carregando: true, erro: null, gerando: false, copiado: false,
    aba: (() => { try { return localStorage.getItem('glr_plano_aba2') || 'acoes'; } catch (e) { return 'oportunidades'; } })(),
    contaOportunidade: '', acaoAberta: null, secFechadas: new Set(['verde']), opAberta: null, opLimite: 10, p90: {}, metaEd: null, diagAberto: false, rxTodos: false, pautaEd: {},
  };
  const status = () => lerJSON('glr_plano_status', {});
  const salvarStatus = (id, v) => { const s = status(); if (v) s[id] = v; else delete s[id]; localStorage.setItem('glr_plano_status', JSON.stringify(s)); };

  async function carregar() {
    st.carregando = true; render();
    try {
      const { data, error } = await _sb.from('glr_sync_estado').select('conta_id,ultimo_sucesso,cursor').eq('marketplace', 'sistema').eq('recurso', 'plano');
      if (error) throw error;
      // só clientes que existem e ainda têm conta vinculada (cliente excluído ou sem contas deixava o plano antigo parado)
      const vinc = lerJSON('glr_mc_vinculos', {}), ids = new Set((GLR.clientes || []).map(c => String(c.id)));
      st.planos = (data || []).map(r => r.cursor).filter(p => p?.cliente && (!ids.size || ids.has(String(p.cliente.id))) && (vinc[String(p.cliente.id)] || []).length);
      try {
        const { data: { user } } = await _sb.auth.getUser();
        const email = String(user?.email || '').toLowerCase();
        const g = ((typeof GLR !== 'undefined' && GLR.gestores) || []).find(x => [x.email, x.loginEmail].some(e => e && String(e).toLowerCase() === email));
        st.meuGestor = g ? g.id : null;
      } catch (e) {}
      if (embed) st.aberto = cliEmbed;
      else if (GLR.ctx) { const foco = GLR.ctx.cliente(); st.aberto = foco && st.planos.some(p => String(p.cliente.id) === foco) ? foco : foco ? st.aberto : ''; } // cliente em foco
      if (st.aberto && !st.planos.some(p => String(p.cliente.id) === st.aberto)) st.aberto = '';
      st.erro = null;
    } catch (e) { st.erro = e.message || String(e); }
    st.carregando = false; render();
  }

  const SEM = { vermelho: ['Precisa de atenção hoje', 'var(--red)', 0], amarelo: ['Atenção', 'var(--yellow)', 1], verde: ['Em dia', 'var(--green)', 2] };
  const QUEM = { analista: 'Analista', cliente: 'Cliente', agente: 'Agente' };
  const pendentesDe = p => (p.acoes || []).filter(a => !status()[a.id]?.st);

  function lista() {
    let ps = st.planos.slice();
    if (st.filtro === 'meus' && st.meuGestor != null) ps = ps.filter(p => String(p.cliente.gestorId) === String(st.meuGestor));
    if (st.gestor !== 'todos') ps = ps.filter(p => String(gestorDe(p).id) === st.gestor);
    const perda = p => p.raioX?.caiu?.[0]?.perdaSem || 0;
    return ps.sort((a, b) => SEM[a.semaforo][2] - SEM[b.semaforo][2] || perda(b) - perda(a) || a.cliente.nome.localeCompare(b.cliente.nome));
  }

  // gestor do cliente pelo cadastro atual (o plano guarda o do dia em que foi gerado)
  function gestorDe(p) {
    const cli = (GLR.clientes || []).find(c => String(c.id) === String(p.cliente.id));
    const gid = cli?.gestorId ?? p.cliente.gestorId;
    const g = (GLR.gestores || []).find(x => String(x.id) === String(gid));
    return { id: g ? String(g.id) : 'sem', nome: g?.nome || p.cliente.gestor || 'Sem gestor' };
  }
  function renderLista() {
    const ps = lista();
    const cont = k => ps.filter(p => p.semaforo === k).length;
    const gestores = [...new Map(st.planos.map(p => { const g = gestorDe(p); return [g.id, g]; })).values()].sort((a, b) => a.nome.localeCompare(b.nome));
    return `
      <div class="pl-topo">
        <div class="pl-chips">
          <button class="${st.filtro === 'todos' ? 'on' : ''}" onclick="window._plFiltro('todos')">Todos os clientes <b>${st.planos.length}</b></button>
          <button class="${st.filtro === 'meus' ? 'on' : ''}" ${st.meuGestor == null ? 'disabled title="Seu e-mail não está no cadastro de gestores"' : ''} onclick="window._plFiltro('meus')">Meus clientes</button>
        </div>
        <select class="form-control pl-gestor" aria-label="Gestor" onchange="window._plGestor(this.value)"><option value="todos">Todos os gestores</option>${gestores.map(g => `<option value="${h(g.id)}" ${st.gestor === g.id ? 'selected' : ''}>${h(g.nome)}</option>`).join('')}</select>
        <span class="pl-sub"><b style="color:var(--red)">${cont('vermelho')}</b> precisam de atenção hoje · <b style="color:var(--yellow)">${cont('amarelo')}</b> em atenção · <b style="color:var(--green)">${cont('verde')}</b> em dia</span>
      </div>
      ${ps.length ? ['vermelho', 'amarelo', 'verde'].map(k => { const doGrupo = ps.filter(p => p.semaforo === k); if (!doGrupo.length) return '';
        const fechado = st.secFechadas.has(k), [tit, cor] = { vermelho: ['Agir hoje', 'var(--red)'], amarelo: ['Atenção', 'var(--yellow)'], verde: ['Em dia', 'var(--green)'] }[k];
        return `<section class="pl-sec ${fechado ? 'fechada' : ''}" style="--c:${cor}">
          <button type="button" class="pl-sec-cab" aria-expanded="${!fechado}" onclick="window._plSec('${k}')"><span class="pl-sec-seta">›</span><i></i><b>${tit}</b><span>${doGrupo.length}</span></button>
          ${fechado ? '' : `<div class="pl-tab" role="table">
            <div class="pl-tr pl-th" role="row"><span>Cliente</span><span>Projeção do mês</span><span>Última semana</span><span>TACOS</span><span>Maior queda</span><span>Ações</span></div>
            ${doGrupo.map(linhaCliente).join('')}</div>`}
        </section>`; }).join('') : '<div class="card pl-sub" style="padding:20px">Nenhum cliente neste filtro.</div>'}`;
  }
  function linhaCliente(p) {
    const pend = pendentesDe(p), hoje = pend.filter(a => a.quando === 'hoje').length, m = p.metricas || {}, rx = p.raioX, q = rx?.caiu?.[0];
    const tacosAlto = m.metaTacos && m.tacos > m.metaTacos, pm = m.pctMeta != null ? Math.min(100, m.pctMeta) : null;
    return `<button type="button" class="pl-tr" role="row" onclick="window._plAbrir('${h(p.cliente.id)}')">
      <span class="pl-td-cli"><b>${h(p.cliente.nome)}</b><small>${h(gestorDe(p).nome)}</small></span>
      <span class="pl-td-proj"><b>${R$(m.projecao)}</b>${pm != null ? `<span class="pl-mini-bar"><i style="width:${pm}%;background:${corPct(m.pctMeta)}"></i></span><small style="color:${corPct(m.pctMeta)}">${pct(m.pctMeta)} da meta</small>` : '<small>sem meta</small>'}</span>
      <span>${rx ? `<b>${R$(rx.semanaAgora)}</b><small style="color:${rx.var >= 0 ? 'var(--green)' : 'var(--red)'}">${rx.var >= 0 ? '▲ +' : '▼ '}${pct(rx.var)}</small>` : '<b>—</b>'}</span>
      <span><b style="color:${tacosAlto ? 'var(--red)' : 'inherit'}">${pct(m.tacos)}</b><small>${m.metaTacos ? `meta ${pct(m.metaTacos)}` : ''}</small></span>
      <span class="pl-td-queda">${q ? `<span class="pl-td-q-nome">${h(q.nome)}</span><small><b style="color:var(--red)">−${R$(q.perdaSem)}/sem</b>${q.causas?.[0] ? ` · ${h(q.causas[0].t)}` : ''}</small>` : '<small>—</small>'}</span>
      <span class="pl-td-ac">${hoje ? `<b class="pl-pill">${hoje} hoje</b>` : ''}<small>${pend.length} aberta(s)</small></span>
    </button>`;
  }

  // Ação numa linha: quem, o quê e o impacto; o porquê abre ao clicar
  const tirarMeta = t => String(t || '').replace(/^Meta:\s*/, '');
  function renderAcao(p, a) {
    const s = status()[a.id]?.st ? status()[a.id] : null, ab = st.acaoAberta === a.id, ehMeta = /^Meta:/.test(a.titulo || '');
    const cid = h(p.cliente.id), id = h(a.id);
    const tarefa = `<button class="btn btn-${a.tela ? 'secondary' : 'primary'} btn-sm" onclick="window._plTarefa('${cid}','${id}')">Virar tarefa</button>`;
    const principal = s ? `<span class="pl-sub">${s.st === 'feito' ? 'Feito' : s.st === 'tarefa' ? 'Virou tarefa' : 'Descartada'}${s.motivo ? ` — ${h(s.motivo)}` : ''}</span><button class="pl-x" title="Reabrir" onclick="window._plReabrir('${id}')">↺</button>`
      : a.tela ? `<button class="btn btn-primary btn-sm" onclick="window._plIr('${h(a.tela)}')">Fazer agora</button>` : `<button class="btn btn-secondary btn-sm" onclick="window._plFeito('${id}')">Feito</button>`;
    // o resto (virar tarefa, feito, descartar) fica no detalhe — a linha mostra só a ação principal
    const outras = s ? '' : `<button class="btn btn-secondary btn-sm" onclick="window._plFeito('${id}')">Marcar como feito</button><button class="btn btn-secondary btn-sm" onclick="window._plDescartar('${id}')">Descartar</button>`;
    return `<div class="pl-acao ${s ? 'resolvida' : ''} ${ab ? 'aberta' : ''}" style="--q:${a.quem === 'cliente' ? 'var(--purple)' : 'var(--accent)'}">
      <button type="button" class="pl-acao-main" aria-expanded="${ab}" title="${ab ? 'Fechar' : 'Ver o porquê e mais opções'}" onclick="window._plAcaoTog('${id}')">
        <span class="pl-quem">${QUEM[a.quem] || h(a.quem)}</span>
        <span class="pl-acao-tit">${ehMeta ? '<span class="pl-tag">meta</span>' : ''}${h(tirarMeta(a.titulo))}</span>
        ${a.impacto ? `<span class="pl-imp">${h(a.impacto)}</span>` : ''}
        <span class="pl-seta" aria-hidden="true">${ab ? '▴' : '▾'}</span>
      </button>
      <div class="pl-acao-bt">${principal}</div>
      ${ab ? `<div class="pl-acao-det">${h(a.porque || '')}${a.loja ? `<div class="pl-sub">${h(a.loja)}</div>` : ''}${outras ? `<div class="pl-acao-mais">${outras}</div>` : ''}</div>` : ''}
    </div>`;
  }

  // Meta do mês + o caminho que o Gerente montou até ela
  const numBR = v => { const x = parseFloat(String(v ?? '').replace(/[^\d,.-]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.')); return isNaN(x) ? null : x; };
  const metasDe = cid => ({ fat: lerJSON('glr_metas', {})[cid], ped: lerJSON('glr_metas_pedidos', {})[cid], tac: lerJSON('glr_metas_tacos', {})[cid] });
  const CONF = { alta: 'var(--green)', 'média': 'var(--yellow)', baixa: 'var(--text-muted)' };
  const N = v => Math.round(v || 0).toLocaleString('pt-BR');
  const corPct = v => v == null ? 'var(--text-muted)' : v >= 100 ? 'var(--green)' : v >= 85 ? 'var(--yellow)' : 'var(--red)';
  function formMeta(p) {
    const m = p.metricas || {}, cid = String(p.cliente.id), salvas = metasDe(cid);
    const vFat = salvas.fat ?? m.meta, vPed = salvas.ped ?? m.metaPedidos, vTac = salvas.tac ?? m.tetoTacos;
    return `<div class="pl-meta-form">
      <label>Faturamento do mês <span class="pl-in">R$ <input id="pl-meta-fat" class="form-control" inputmode="decimal" placeholder="ex.: 300.000" value="${vFat ? Number(vFat).toLocaleString('pt-BR') : ''}"></span></label>
      <label>Pedidos do mês <span class="pl-in"><input id="pl-meta-ped" class="form-control" inputmode="numeric" placeholder="ex.: 2.000" value="${vPed ? Number(vPed).toLocaleString('pt-BR') : ''}"></span></label>
      <label title="Quanto do faturamento pode ir para ADS. Acima disso os agentes não aceleram campanhas.">Teto de ADS (TACOS) <span class="pl-in"><input id="pl-meta-tac" class="form-control pl-in-curto" inputmode="decimal" placeholder="ex.: 8" value="${vTac ? String(vTac).replace('.', ',') : ''}"> %</span></label>
      <button class="btn btn-primary btn-sm" ${st.gerando ? 'disabled' : ''} onclick="window._plSalvarMeta('${h(cid)}')">${st.gerando ? 'Calculando o caminho…' : 'Salvar e calcular o caminho'}</button>
      <button class="pl-link" onclick="window._plMetaEd()">Cancelar</button>
    </div>`;
  }

  // Topo: semáforo, a meta numa barra só, quanto falta por dia e os números do mês
  function renderHero(p) {
    const s = SEM[p.semaforo], m = p.metricas || {}, c = p.caminho, cid = String(p.cliente.id);
    const quando = p.em ? new Date(p.em).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—';
    const meta = m.meta, prox = !!c?.proximo, proj = c ? c.proj : m.projecao;
    const pP = meta && proj != null ? proj / meta * 100 : null, pF = meta && !prox ? (m.faturamento || 0) / meta * 100 : null;
    const falta = !meta ? '' : c?.atinge || (!c && pP >= 100) ? '<span style="color:var(--green);font-weight:600">No ritmo de hoje a meta é batida.</span>'
      : c ? `Faltam <b>${R$(c.falta)}</b> · precisa de <b>${R$(c.precisaDia)}/dia</b> ${prox ? `em ${h(c.mesAlvo)}` : 'até o fim do mês'} — hoje faz ${R$(c.ritmoDia)}/dia${c.alavancas?.length ? ` <button class="pl-link" onclick="window._plAba('caminho')">ver o caminho (cobre ${c.cobertura}%) →</button>` : ''}`
      : `Faltam <b>${R$(meta - proj)}</b> na projeção.`;
    const diag = String(p.diagnostico || ''), corte = diag.search(/\.\s/), lead = corte > 0 ? diag.slice(0, corte + 1) : diag, resto = corte > 0 ? diag.slice(corte + 2) : '';
    const tacosAlto = m.metaTacos && m.tacos > m.metaTacos;
    return `<div class="card pl-hero" style="--c:${s[1]};--m:${corPct(pP)}">
      <div class="pl-hero-top">
        <span class="pl-sem"><i></i>${s[0]}</span>
        ${embed ? '' : `<span class="pl-sub">${h(p.cliente.gestor || '')}</span>`}
        <span class="pl-sub pl-hero-em">plano de ${quando}${p.fonteTexto === 'ia' ? ' · texto com IA' : ''}</span>
        ${st.metaEd === cid ? '' : `<button class="pl-link" onclick="window._plMetaEd('${h(cid)}')">${meta ? 'Editar meta' : 'Definir meta'}</button>`}
        <button class="btn btn-secondary btn-sm" ${st.gerando ? 'disabled' : ''} onclick="window._plGerar('${h(cid)}')">${st.gerando ? 'Gerando…' : 'Atualizar plano'}</button>
      </div>
      ${st.metaEd === cid ? formMeta(p) : ''}
      ${meta ? `<div class="pl-hero-meta">
        <div class="pl-hero-rot">${prox ? `Meta de ${h(c.mesAlvo)}` : 'Meta do mês'}</div>
        <div class="pl-hero-num"><b>${R$(proj)}</b><span>${prox ? 'no ritmo de hoje' : 'projetados'} de ${R$(meta)}</span><em>${Math.round(pP)}%</em></div>
        <div class="pl-hbar" title="${pF != null ? `faturado ${Math.round(pF)}% · projeção ${Math.round(pP)}%` : `${Math.round(pP)}% no ritmo de hoje`}">${pF != null ? `<i class="f" style="width:${Math.min(100, pF)}%"></i>` : ''}<i class="p" style="width:${Math.min(100, pP)}%"></i></div>
        ${pF != null ? `<div class="pl-hbar-leg"><span><i class="f"></i>faturado ${R$(m.faturamento)}</span><span><i class="p"></i>projeção até o fim do mês</span></div>` : ''}
        <div class="pl-hero-falta">${falta}</div>
      </div>` : st.metaEd === cid ? '' : `<div class="pl-hero-meta"><div class="pl-hero-rot">Sem meta para este cliente</div><div class="pl-sub">Defina a meta de faturamento e pedidos: os agentes passam a mirar nela e o Gerente monta o caminho.</div></div>`}
      <div class="pl-stats">
        ${prox || !meta ? `<div><span>Faturado no mês</span><b>${R$(m.faturamento)}</b><small>até ontem · dia ${m.dia}/${m.diasMes}</small></div><div><span>Fecha o mês em</span><b>${R$(m.projecao)}</b><small>projeção</small></div>` : ''}
        ${m.metaPedidos ? `<div><span>Pedidos</span><b>${N(c?.projPedidos ?? m.projPedidos)}</b><small>de ${N(m.metaPedidos)} na meta</small></div>` : ''}
        <div><span>TACOS do mês</span><b style="color:${tacosAlto ? 'var(--red)' : 'inherit'}">${pct(m.tacos)}</b><small>${m.tetoTacos ? `teto ${pct(m.tetoTacos)}` : m.metaTacos ? `meta ${pct(m.metaTacos)}` : 'sem teto'}</small></div>
        <div><span>Contra o mês passado</span><b style="color:${m.varMes == null ? 'inherit' : m.varMes >= 0 ? 'var(--green)' : 'var(--red)'}">${m.varMes == null ? '—' : `${m.varMes >= 0 ? '+' : ''}${pct(m.varMes)}`}</b><small>mesmo período</small></div>
      </div>
      ${diag ? `<div class="pl-hero-diag">${h(lead)}${resto ? (st.diagAberto ? ` ${h(resto)} <button class="pl-link" onclick="window._plDiag()">resumir</button>` : ` <button class="pl-link" onclick="window._plDiag()">ler a análise completa</button>`) : ''}</div>` : ''}
    </div>`;
  }

  function renderCaminho(p) {
    const c = p.caminho;
    if (!c) return `<div class="pl-vazio">Este cliente ainda não tem meta. <button class="pl-link" onclick="window._plMetaEd('${h(p.cliente.id)}')">Definir meta</button> — o Gerente monta o caminho até ela.</div>`;
    if (c.atinge) return '<div class="pl-meta-ok">No ritmo de hoje a meta é batida. Siga "O que fazer" para proteger o resultado.</div>';
    return `<div class="pl-cam-res">
        <div>Faltam <b>${R$(c.falta)}</b>${c.faltaPedidos ? ` (≈ ${N(c.faltaPedidos)} pedidos a ${R$(c.ticket)})` : ''}. As alavancas abaixo somam <b>~${R$(c.soma)}</b> até o fim de ${h(c.mesAlvo)}.</div>
        <div class="pl-cob"><i style="width:${Math.min(100, c.cobertura)}%"></i></div><small>cobrem ${c.cobertura}% do que falta</small>
      </div>
      ${c.alavancas.length ? `<div class="pl-alav">${c.alavancas.map(a => `<div class="pl-alav-i">
        <div class="pl-alav-txt"><b>${h(a.titulo)}</b>${a.porque ? `<div class="pl-sub">${h(a.porque)}</div>` : ''}</div>
        <div class="pl-alav-v"><b>+${R$(a.valor)}</b><small style="color:${CONF[a.conf] || 'inherit'}">confiança ${h(a.conf)}</small></div>
        ${a.tela ? `<button class="btn btn-secondary btn-sm" onclick="window._plIr('${h(a.tela)}')">Fazer</button>` : '<span></span>'}
      </div>`).join('')}</div>` : '<div class="pl-sub">Os agentes não acharam alavancas nos dados deste cliente agora.</div>'}
      ${(c.promosMeta || []).length ? `<div class="pl-meta-agentes"><b>Promoções preparadas pela meta:</b> ${c.promosMeta.length} nos últimos 7 dias, que cabem na margem — ${c.promosMeta.slice(0, 3).map(x => `${h(x.produto)} (${h(x.promo || '')}, margem ${String(x.margem ?? '—').replace('.', ',')}%)`).join('; ')}. Esperam a sua aprovação na <button class="pl-link" onclick="window._plIr('decisoes')">Caixa de decisões</button>.</div>` : ''}
      ${c.tetoTacos ? (c.folgaAds > 0 ? `<div class="pl-meta-agentes"><b>Teto de ADS ${pct(c.tetoTacos)}:</b> na meta, cabem até ${R$(c.tetoTacos / 100 * (p.metricas?.meta || 0))} de ADS no mês; no ritmo de hoje vão ${R$(c.adsMes)} — ainda há <b>~${R$(c.folgaAds)}</b> para os agentes acelerar.</div>`
        : `<div class="pl-meta-resto"><b>ADS no limite do teto (${pct(c.tetoTacos)}):</b> no ritmo de hoje vão ${R$(c.adsMes)} de ADS no mês, acima do que o teto permite na meta. Os agentes não aceleram campanhas até o TACOS voltar ao teto — o caminho precisa vir de conversão, estoque e promoção.</div>`) : ''}
      ${c.resto > 0 ? `<div class="pl-meta-resto"><b>Ainda faltariam ~${R$(c.resto)}.</b> Isso pede ação comercial: lançar produtos ou variações, entrar numa data/campanha relâmpago do marketplace${c.adsExtra ? (c.tetoTacos && c.adsExtra > (c.folgaAds || 0) ? `. Investir os ~${R$(c.adsExtra)} de ADS que isso pediria passaria do teto de ${pct(c.tetoTacos)}` : `, ou investir <b>~${R$(c.adsExtra)}</b> a mais de ADS no mês mantendo o TACOS de hoje`) : ''}.</div>` : ''}`;
  }

  // Contrato do cliente: perfil e o que o agente pode fazer sozinho (o agente lê glr_contratos no servidor)
  const PERFIS = [['crescer', 'Crescer', 'aceita ACOS até 15% acima da meta para ganhar volume; acelera antes; freio de volume age com queda de 15%'],
    ['equilibrio', 'Equilíbrio', 'o comportamento padrão: contém acima da meta, acelera com ACOS 30% abaixo dela; freio com queda de 25%'],
    ['lucrar', 'Lucrar', 'protege a margem: acelera só com ACOS 40% abaixo da meta; freio só com queda de 35%']];
  const AUTON = [['ajuste', 'Ajustar ROAS e orçamento (ADS Shopee)'], ['pausar', 'Pausar campanha (ADS Shopee)'], ['desfazer', 'Desfazer sozinho um aperto que derrubou a venda']];
  const contratoDe = cid => { const c = lerJSON('glr_contratos', {})[cid] || {}; return { perfil: c.perfil || 'equilibrio', fixo: !!c.fixo, travar: c.travar || {}, autonomia: { ajuste: 'executar', pausar: 'executar', desfazer: 'executar', ...(c.autonomia || {}) }, em: c.em }; };
  // nível que o resultado medido decidiu (servidor grava glr_autonomia_auto; a sincronização traz)
  const autoDe = cid => lerJSON('glr_autonomia_auto', {})[cid] || {};
  const efetivo = (c, a, k) => (!(c.fixo || c.travar[k]) && a[k]?.nivel) || c.autonomia[k];
  function resumoContrato(cid) {
    const c = contratoDe(cid), a = autoDe(cid);
    return `${PERFIS.find(x => x[0] === c.perfil)[1]} · ${AUTON.filter(([k]) => efetivo(c, a, k) === 'executar').length} de ${AUTON.length} ações no automático${AUTON.some(([k]) => !(c.fixo || c.travar[k]) && a[k]?.nivel && a[k].nivel !== c.autonomia[k]) ? ' · ajustado pelo resultado' : ''}`;
  }
  function renderContrato(p) {
    const cid = String(p.cliente.id), c = contratoDe(cid), a = autoDe(cid), r = p.resultados || {};
    return `<div class="pl-sub" style="margin-bottom:10px">${h(resumoContrato(cid))}${r.medidas ? ` · ${r.medidas} resultado(s) medido(s) em 7 dias, ${r.melhoraram || 0} melhoraram` : ''}</div>
      <div class="pl-ctr-g">
        <div><div class="pl-ctr-t">Perfil do cliente</div>
          ${PERFIS.map(([k, t, d]) => `<label class="pl-ctr-op"><input type="radio" name="pl-perfil" value="${k}" ${c.perfil === k ? 'checked' : ''}><span><b>${t}</b><small>${d}</small></span></label>`).join('')}</div>
        <div><div class="pl-ctr-t">O que o agente faz sozinho</div>
          ${AUTON.map(([k, t]) => { const x = a[k], mudou = !(c.fixo || c.travar[k]) && x?.nivel && x.nivel !== c.autonomia[k];
            return `<div class="pl-ctr-a"><span>${t}${x?.n ? `<small class="pl-ctr-res">${x.n} medido(s): <b style="color:var(--green)">${x.melhorou} certo(s)</b> · <b style="color:var(--red)">${x.piorou} errado(s)</b></small>` : '<small class="pl-ctr-res">ainda sem casos medidos</small>'}${c.travar[k] && !c.fixo ? '<small class="pl-ctr-mud">travado à mão: não muda sozinho pelo resultado</small>' : ''}${x?.sombra ? `<small class="pl-ctr-res" title="Sugestões que não foram aplicadas, medidas 7 dias depois">modo sombra: ${x.sombra.certo} de ${x.sombra.n} sugestões não aplicadas estavam certas${x.sombra.custo ? ` · não aplicar custou ~R$ ${Number(x.sombra.custo).toLocaleString('pt-BR')}` : ''}</small>` : ''}${mudou ? `<small class="pl-ctr-mud">agora em <b>${x.nivel === 'executar' ? 'Executar' : 'Só sugerir'}</b> pelo resultado (${h(x.motivo || '')})</small>` : ''}</span><select id="pl-aut-${k}" class="form-control"><option value="executar" ${c.autonomia[k] === 'executar' ? 'selected' : ''}>Executar</option><option value="sugerir" ${c.autonomia[k] === 'sugerir' ? 'selected' : ''}>Só sugerir</option></select></div>`; }).join('')}
          <label class="pl-ctr-fixo"><input type="checkbox" id="pl-aut-fixo" ${c.fixo ? 'checked' : ''}> Fixo — não mudar o nível sozinho pelo resultado</label>
          <div class="pl-sub pl-ctr-reg">Promoção nunca é automática: o agente prepara (com custo e lucro por venda) e espera a sua aprovação na Caixa de decisões.</div>
          <div class="ajuda pl-sub">Contam as ações aplicadas e, no modo sombra, as sugestões não aplicadas (medidas 7 dias depois: o agente estava certo?). Sem "Fixo", o nível sobe ou desce sozinho: rebaixa para "Só sugerir" se metade ou mais de 10+ casos medidos piorou; promove para "Executar" com 30+ casos, 70% melhorando e até 15% piorando. "Só sugerir" manda a ação para a Caixa de decisões. Os limites de cada conta continuam valendo.</div>
        </div>
      </div>
      <div style="display:flex;gap:10px;align-items:center;margin-top:12px"><button class="btn btn-primary btn-sm" onclick="window._plSalvarContrato('${h(cid)}')">Salvar</button>${st.ctrSalvo === cid ? '<span class="pl-sub" style="color:var(--green)">Salvo — vale a partir da próxima revisão do agente</span>' : ''}</div>`;
  }

  // Funil da conta: faturamento = visitas × conversão × preço médio (o que mudou entre as 2 semanas)
  const pc = v => v == null ? '—' : `${String(Math.round(v * 100) / 100).replace('.', ',')}%`;
  const varF = (a, b) => a > 0 && b != null ? (b / a - 1) * 100 : null;
  const chipVar = v => v == null ? '' : `<small style="color:${v >= 0 ? 'var(--green)' : 'var(--red)'}">${v >= 0 ? '+' : '−'}${pct(Math.abs(v))}</small>`;
  function renderFunil(rx) {
    const f = rx.funil;
    if (!f) return '<div class="pl-funil pl-funil-vazio">Funil (visitas × conversão × preço): começa a aparecer depois da sincronização da manhã. No ML a comparação já sai completa; na Shopee leva ~15 dias de histórico de visitas.</div>';
    return `<div class="pl-funil">
      <div class="pl-funil-t">Funil da conta <span class="pl-sub">por semana${f.cobertura ? ` · ${h(f.cobertura)}` : ''}</span></div>
      <div class="pl-funil-g">
        <div><span>Visitas</span><b>${N(f.visitas.a)} → ${N(f.visitas.b)}</b>${chipVar(varF(f.visitas.a, f.visitas.b))}</div>
        <div><span>Conversão</span><b>${pc(f.conversao.a)} → ${pc(f.conversao.b)}</b>${chipVar(varF(f.conversao.a, f.conversao.b))}</div>
        <div><span>Preço médio</span><b>${R$(f.precoMedio.a)} → ${R$(f.precoMedio.b)}</b>${chipVar(varF(f.precoMedio.a, f.precoMedio.b))}</div>
      </div>
      ${f.explica ? `<div class="pl-funil-x">${h(f.explica)}</div>` : ''}
    </div>`;
  }
  function renderOportunidades(rx) {
    const o = rx.oportunidades || {}, sc = o.semConversao || [], pv = o.poucaVisita || [];
    if (!sc.length && !pv.length) return '';
    const item = (x, txt) => `<div class="pl-rx-l"><div class="pl-rx-n"><b>${h(x.nome)}</b><span class="pl-sub">${h(x.loja)} · ${txt}</span></div><div class="pl-rx-v" style="color:var(--green)">+${R$(x.potencial)}<small>/sem</small></div></div>`;
    return `<div class="pl-rx-t">Oportunidades do funil <span class="pl-sub" style="font-weight:500">últimos 7 dias</span></div>
      ${sc.map(x => item(x, `${N(x.v7)} visitas, conversão ${pc(x.conv)} contra ${pc(x.convLoja)} da loja — visita que não vira venda (preço, frete, fotos, avaliações${x.nota && x.nota < 4.5 ? `; nota ${String(x.nota).replace('.', ',')}` : ''})`)).join('')}
      ${pv.map(x => item(x, `converte ${pc(x.conv)} (${String(x.vezes).replace('.', ',')}x a loja) com só ${N(x.v7)} visitas — ${x.foraAds ? 'fora do ADS: colocar numa campanha' : 'subir o lance no ADS'}`)).join('')}`;
  }

  // Raio-X do faturamento: o que puxou e o que derrubou nas últimas 2 semanas
  function renderRaioX(rx, m) {
    if (!rx) return '<div class="pl-vazio">Sem pedidos suficientes na base para comparar as últimas 2 semanas.</div>';
    const sinal = v => v == null ? '' : `<span style="color:${v >= 0 ? 'var(--green)' : 'var(--red)'};font-weight:650">${v >= 0 ? '+' : ''}${pct(v)}</span>`;
    const chips = cs => { const vis = cs.slice(0, 2).map(c => `<span class="pl-causa pl-c-${h(c.tipo)}">${h(c.t)}</span>`).join(''); return vis + (cs.length > 2 ? `<span class="pl-causa" title="${h(cs.slice(2).map(c => c.t).join(' · '))}">+${cs.length - 2}</span>` : ''); };
    const linha = (x, neg) => `<div class="pl-rx-l">
      <div class="pl-rx-n"><b>${h(x.nome)}</b><span class="pl-sub">${h(x.loja)} · ${R$(x.antes)} → ${R$(x.agora)} por semana${x.fn && x.fn.va != null && x.fn.vb != null ? ` · visitas ${N(x.fn.va / 2)} → ${N(x.fn.vb / 2)}/sem · conversão ${pc(x.fn.ca)} → ${pc(x.fn.cb)}` : ''}${x.precoAntes && x.precoAgora && Math.abs(x.precoAgora / x.precoAntes - 1) >= 0.03 ? ` · preço ${R$(x.precoAntes)} → ${R$(x.precoAgora)}` : ''}</span>
        ${neg ? `<div class="pl-rx-c">${x.causas.length ? chips(x.causas) : '<span class="pl-sub">sem causa clara nos dados — conferir concorrência, posição e avaliações</span>'}</div>`
          : (x.novo || x.alerta ? `<div class="pl-rx-c">${x.novo ? '<span class="pl-causa">começou a vender agora</span>' : ''}${x.alerta ? `<span class="pl-causa pl-c-estoque">${h(x.alerta)}</span>` : ''}</div>` : '')}</div>
      <div class="pl-rx-v" style="color:${neg ? 'var(--red)' : 'var(--green)'}">${neg ? '−' : '+'}${R$(neg ? x.perdaSem : x.ganhoSem)}<small>/sem</small></div>
    </div>`;
    const LIM = 5, caiu = st.rxTodos ? rx.caiu : rx.caiu.slice(0, LIM);
    return `<div class="pl-sub" style="margin-bottom:8px">${h(rx.periodo.agora)} × ${h(rx.periodo.antes)} · pedidos válidos, por semana</div>
      <div class="pl-stats pl-stats-box">
        <div><span>Faturamento por semana</span><b>${R$(rx.semanaAgora)}</b><small>antes ${R$(rx.semanaAntes)} ${sinal(rx.var)}</small></div>
        <div><span>Concentração</span><b>${pct(rx.concentracaoTop5)}</b><small>do faturamento em 5 produtos</small></div>
        <div><span>Produtos que pararam</span><b>${rx.produtosQueZeraram}</b><small>vendiam (3+ un.) e zeraram</small></div>
      </div>
      ${rx.lojas.length > 1 ? `<div class="pl-lojas">${rx.lojas.map(l => `<span>${h(l.loja)}: ${R$(l.agora)}/sem ${sinal(l.var)}</span>`).join('')}</div>` : ''}
      ${renderFunil(rx)}
      <div class="pl-rx-t">O que derrubou</div>
      ${rx.caiu.length ? caiu.map(x => linha(x, true)).join('') + (rx.caiu.length > LIM ? `<button class="pl-link" style="margin-top:6px" onclick="window._plRxTodos()">${st.rxTodos ? 'mostrar menos' : `ver os ${rx.caiu.length} produtos`}</button>` : '') : '<div class="pl-sub">Nenhum produto com queda relevante.</div>'}
      ${rx.subiu.length ? `<div class="pl-rx-t">O que puxou</div>${rx.subiu.slice(0, LIM).map(x => linha(x, false)).join('')}` : ''}
      ${renderOportunidades(rx)}`;
  }

  function renderAcoes(p) {
    const grupos = [['Fazer hoje', a => a.quando === 'hoje' && a.quem !== 'cliente'], ['Esta semana', a => a.quando !== 'hoje' && a.quem !== 'cliente'], ['Pedir ao cliente', a => a.quem === 'cliente']];
    const ordem = as => [...as.filter(a => !status()[a.id]?.st), ...as.filter(a => status()[a.id]?.st)]; // resolvidas vão para o fim
    return grupos.map(([t, fn]) => { const as = ordem((p.acoes || []).filter(fn)); if (!as.length) return '';
      const ab = as.filter(a => !status()[a.id]?.st).length;
      return `<div class="pl-grupo"><div class="pl-grupo-t">${t}<span class="pl-sub">${ab ? `${ab} aberta(s)` : 'tudo resolvido'}</span></div>${as.map(a => renderAcao(p, a)).join('')}</div>`; }).join('')
      || '<div class="pl-vazio">Nenhuma ação hoje — os agentes não encontraram nada urgente.</div>';
  }

  const oportunidadesDe = p => window.GLRPlanoOportunidades.build(p);
  const planoAtual = () => st.planos.find(p => String(p.cliente.id) === String(st.aberto));
  function renderOportunidades(p) {
    const all = oportunidadesDe(p), contas = [...new Map(all.filter(a => a.conta != null).map(a => [String(a.conta), a.loja || String(a.conta)])).entries()];
    const conta = contas.some(([id]) => id === st.contaOportunidade) ? st.contaOportunidade : '';
    const filtradas = all.filter(a => !conta || String(a.conta) === conta);
    const ordered = [...filtradas.filter(a => !status()[a.id]?.st), ...filtradas.filter(a => status()[a.id]?.st)];
    const resultado = p.resultados || {};
    return `<div class="pl-op-intro"><h3>Oportunidades para vender com lucro</h3>
      <p class="pl-sub">Ordenadas por urgência e peso dos sinais do plano. Estimativas podem se sobrepor e não devem ser somadas. Confira estoque e margem antes de aumentar Ads.</p>
      <label>Conta <select class="form-control" onchange="window._plOpConta(this.value)"><option value="">Todas as contas + ações consolidadas</option>${(sfx => contas.map(([id,nome]) => `<option value="${h(id)}" ${conta === id ? 'selected' : ''}>${h(nome)}${h(sfx([id,nome]))}</option>`).join(''))(window.glrSufixoIdRepetido ? glrSufixoIdRepetido(contas, ([, nome]) => nome, ([id]) => id) : () => '')}</select></label>
      <div class="pl-sub">${ordered.length} oportunidade(s) · plano atualizado em ${p.em ? h(new Date(p.em).toLocaleString('pt-BR')) : 'data não informada'}${!p.oportunidades ? ' · Atualize o plano para incluir todos os sinais dos agentes.' : ''}</div></div>
      <div class="pl-ops">${ordered.slice(0, st.opLimite).map(a => {
        const idx = all.findIndex(x => x.id === a.id), saved = status()[a.id], ab = st.opAberta === a.id;
        const estado = saved?.st ? ({ feito: 'Feita', tarefa: 'Virou tarefa', descartado: 'Descartada' })[saved.st] || saved.st : '';
        return `<article class="pl-op ${ab ? 'aberta' : ''} ${saved?.st ? 'resolvida' : ''}">
          <div class="pl-op-linha">
            <button type="button" class="pl-op-main" aria-expanded="${ab}" onclick="window._plOpTog('${h(a.id)}')">
              <span class="pl-op-tit">${h(a.titulo)}</span>
              <span class="pl-op-meta"><span class="${a.quando === 'hoje' ? 'pl-op-hoje' : ''}">${a.quando === 'hoje' ? 'Agir hoje' : 'Esta semana'}</span> · ${h(a.loja || 'Cliente consolidado')} · confiança ${h(a.confianca)}${estado ? ` · <b>${h(estado)}</b>` : ''}</span>
            </button>
            <span class="pl-op-imp">${a.impacto ? h(a.impacto) : ''}</span>
            <span class="pl-op-bt">${saved?.st ? `<button class="pl-ic" title="Reabrir" aria-label="Reabrir" onclick="window._plOpAcao(${idx},'reabrir')">↺</button>`
              : `${a.tela ? `<button class="btn btn-primary btn-sm" onclick="window._plOpAcao(${idx},'ir')">Abrir</button>` : ''}<button class="pl-ic pl-ic-ok" title="Concluir" aria-label="Concluir" onclick="window._plOpAcao(${idx},'feito')">✓</button><button class="pl-ic pl-ic-x" title="Descartar" aria-label="Descartar" onclick="window._plOpAcao(${idx},'descartar')">✕</button>`}</span>
          </div>
          ${ab ? `<div class="pl-op-det">
            <dl><dt>Sinal</dt><dd>${h(a.evidencia)}</dd><dt>Hipótese</dt><dd>${h(a.hipotese)}</dd>
            <dt>Conferir antes</dt><dd>${h(a.faltantes.join(' · ') || 'Conferir a atualidade do sinal.')}</dd>
            <dt>Responsável</dt><dd>${h(saved?.responsavel || a.responsavel)} <button class="pl-link" onclick="window._plOpAcao(${idx},'responsavel')">trocar</button></dd></dl>
            ${a.impactoNatureza ? `<div class="pl-sub">${h(a.impactoNatureza)}</div>` : ''}
            ${saved?.resultado ? `<div class="pl-sub"><b>Resultado observado:</b> ${h(saved.resultado)}</div>` : ''}
            ${saved?.st ? `<button class="pl-link" onclick="window._plOpAcao(${idx},'resultado')">Registrar resultado</button>` : ''}
          </div>` : ''}
        </article>`;
      }).join('') || '<div class="pl-vazio">Nenhuma oportunidade para esta conta no plano atual.</div>'}</div>
      ${ordered.length > st.opLimite ? `<button type="button" class="pl-op-mais" onclick="window._plOpMais()">Mostrar mais ${Math.min(10, ordered.length - st.opLimite)} de ${ordered.length - st.opLimite}</button>` : ''}
      <div class="pl-op-card"><h4>Medições dos agentes · últimos 7 dias · cliente consolidado</h4><p>${Number(resultado.medidas)||0} ajuste(s) medido(s) · ${Number(resultado.melhoraram)||0} melhoraram.</p>${(resultado.exemplos || []).map(t => `<p class="pl-sub">${h(t)}</p>`).join('')}<p class="pl-sub">Comparações antes/depois não isolam sazonalidade, preço, estoque ou outras alterações.</p></div>`;
  }

  function renderPauta(p) {
    const cid = String(p.cliente.id), txt = st.pautaEd[cid] ?? p.pauta;
    return `<div class="pl-sub" style="margin-bottom:8px">Interna — revise antes de enviar ao cliente.</div>
      <textarea id="pl-pauta" class="form-control" rows="16" oninput="window._plPautaEd('${h(cid)}', this.value)">${h(txt)}</textarea>
      <button class="btn btn-primary btn-sm" style="margin-top:8px" onclick="window._plCopiar()">${st.copiado ? 'Copiado' : 'Copiar pauta'}</button>`;
  }

  // ── Plano de 90 dias (Growth Engine, Fase 2: js/plano-90.js, gravado pelo Gerente em recurso 'plano90') ──
  async function carregar90(cid) {
    if (st.p90[cid]) return;
    st.p90[cid] = { carregando: true };
    const { data, error } = await _sb.from('glr_sync_estado').select('cursor').eq('marketplace', 'sistema').eq('recurso', 'plano90').eq('conta_id', `cliente:${cid}`).maybeSingle();
    st.p90[cid] = error ? { erro: error.message } : { p: data?.cursor || null };
    render();
  }
  function render90(p) {
    const cid = String(p.cliente.id), x = st.p90[cid];
    if (!x) { carregar90(cid); return '<div class="pl-sub">Carregando o plano de 90 dias…</div>'; }
    if (x.carregando) return '<div class="pl-sub">Carregando o plano de 90 dias…</div>';
    if (x.erro) return `<div class="pl-sub" style="color:var(--red)">${h(x.erro)}</div>`;
    const q = x.p;
    if (!q) return '<div class="pl-sub">O plano de 90 dias sai no próximo plano diário do Gerente de Conta (ou ao clicar em Atualizar o plano).</div>';
    const R = v => v == null ? '<span class="pl-sub">sem dados</span>' : R$(v);
    const dt = t => new Date(t).toLocaleDateString('pt-BR');
    const QUEM = { glr: 'GLR', cliente: 'Cliente' };
    const SIT = { no_ritmo: 'No ritmo', perto: 'Perto', abaixo: 'Abaixo', sem_dados: 'Sem dados' };
    const lista = (arr, vazio) => arr.length ? `<ul class="p90-ul">${arr.map(t => `<li>${h(t)}</li>`).join('')}</ul>` : `<p class="pl-sub">${vazio}</p>`;
    const prods = (arr) => arr.length ? `<ul class="p90-ul">${arr.map(z => `<li>${h(z.nome)} <span class="pl-sub">· ${R$(z.rec30)} em 30 dias${z.loja ? ' · ' + h(z.loja) : ''}</span></li>`).join('')}</ul>` : '<p class="pl-sub">Nenhum.</p>';
    return `<div class="p90">
      <div class="p90-topo"><div><b>Ciclo ${q.ciclo} · dia ${q.dia} de 90</b><div class="pl-sub">${dt(q.inicio)} a ${dt(q.fim)} · etapa ${q.etapa_atual} em andamento · refeito todo dia, revisão toda semana</div></div>
        <div class="p90-barra" aria-label="Dia ${q.dia} de 90"><span style="width:${Math.round(q.dia / 90 * 100)}%"></span></div></div>
      <p>${h(q.diagnostico)}</p>
      <div class="p90-grade">
        <div><span>Faturamento 30 dias (início)</span><b>${R(q.base?.faturamento_30d)}</b></div>
        <div><span>Faturamento 30 dias (hoje)</span><b>${R(q.faturamento_atual_30d)}</b></div>
        <div><span>Projeção do mês</span><b>${R(q.projecao_mes)}</b></div>
        <div><span>Meta mensal</span><b>${q.meta?.oficial != null ? R$(q.meta.oficial) : '<span class="pl-sub">não cadastrada</span>'}</b>${q.meta?.oficial == null && q.meta?.referencia != null ? `<small title="${h(q.meta.referencia_txt)}">referência ${R$(q.meta.referencia)}</small>` : ''}</div>
        <div><span>Teto de TACOS</span><b>${q.rentabilidade?.teto_tacos != null ? String(q.rentabilidade.teto_tacos).replace('.', ',') + '%' : '<span class="pl-sub">não definido</span>'}</b><small>hoje ${q.rentabilidade?.tacos_atual != null ? String(q.rentabilidade.tacos_atual).replace('.', ',') + '%' : '—'}</small></div>
        <div><span>Lucro potencial/mês</span><b>${R(q.rentabilidade?.lucro_potencial_mes)}</b>${q.rentabilidade?.sem_custo ? `<small>${q.rentabilidade.sem_custo} produto(s) sem custo</small>` : ''}</div>
      </div>
      ${q.intermediarias?.length ? `<h4>Metas intermediárias (faturamento de 30 dias)</h4><div class="p90-marcos">${q.intermediarias.map(m => `<div><span>Dia ${m.dia}</span><b>${R$(m.faturamento_30d)}</b></div>`).join('')}</div>` : ''}
      ${q.metas_por_marketplace?.length ? `<h4>Metas por marketplace e conta</h4><p class="pl-sub">Meta dividida pela participação atual de cada loja.</p><table class="p90-tab"><tr><th>Loja</th><th>Hoje (30 dias)</th><th>Meta (30 dias)</th><th>Participação</th></tr>${q.metas_por_conta.map(c => `<tr><td>${h(c.nome)}</td><td>${R$(c.atual_30d)}</td><td>${R$(c.meta_30d)}</td><td>${String(c.participacao).replace('.', ',')}%</td></tr>`).join('')}</table>` : ''}
      <h4>Principais gargalos (pelo R$ em jogo)</h4>${q.gargalos?.length ? `<ol class="p90-ul">${q.gargalos.map(g => `<li><b>${h(g.titulo)}</b>${g.lucro ? ` · lucro ${R$(g.lucro)}` : g.faturamento ? ` · faturamento ${R$(g.faturamento)}` : ''}${g.n > 1 ? ` · ${g.n} produto(s)` : ''}${g.exemplos?.length ? `<div class="pl-sub">${g.exemplos.map(h).join(' · ')}</div>` : ''}</li>`).join('')}</ol>` : '<p class="pl-sub">Nenhum apontado pelos dados.</p>'}
      <div class="p90-cols"><div><h4>Acelerar</h4>${prods(q.prioritarios?.acelerar || [])}</div><div><h4>Recuperar</h4>${prods(q.prioritarios?.recuperar || [])}</div><div><h4>Corrigir</h4>${prods(q.prioritarios?.corrigir || [])}</div></div>
      <div class="p90-cols"><div><h4>Estratégia de ADS</h4>${lista(q.estrategias?.ads || [], 'Sem sinal nos dados.')}</div><div><h4>Conversão</h4>${lista(q.estrategias?.conversao || [], 'Sem sinal nos dados.')}</div><div><h4>Catálogo e expansão</h4>${lista(q.estrategias?.catalogo || [], 'Sem sinal nos dados.')}</div><div><h4>Funcionou na carteira</h4>${lista(q.estrategias?.carteira || [], 'Nenhuma estratégia validada se aplica ainda.')}</div></div>
      ${(q.etapas || []).map(e => `<div class="p90-etapa${e.n === q.etapa_atual ? ' atual' : ''}"><div class="p90-et-cab"><b>Dias ${e.dias} · ${h(e.titulo)}</b>${e.investimento?.conhecido ? `<span class="pl-sub">investimento estimado ${R$(e.investimento.conhecido)}${e.investimento.sem_dados ? ` + ${e.investimento.sem_dados} sem dados` : ''}</span>` : ''}</div>
        ${e.acoes?.length ? `<ul class="p90-ul">${e.acoes.map(a => `<li>${h(a.titulo)} <span class="pl-sub">· ${QUEM[a.quem] || 'GLR'}${a.lucro ? ` · lucro ${R$(a.lucro)}` : a.faturamento ? ` · faturamento ${R$(a.faturamento)}` : ''}</span></li>`).join('')}</ul>` : '<p class="pl-sub">Nenhuma ação dos dados para esta etapa.</p>'}</div>`).join('')}
      <div class="p90-cols"><div><h4>Responsabilidades da GLR</h4>${lista(q.responsabilidades?.glr || [], '—')}</div><div><h4>Responsabilidades do cliente</h4>${lista(q.responsabilidades?.cliente || [], '—')}</div></div>
      <h4>Execução e revisões semanais</h4>
      <p class="pl-sub">Na Central de oportunidades: ${q.execucao?.aprovadas || 0} aprovada(s) ou em execução · ${q.execucao?.executadas || 0} executada(s) · ${q.execucao?.comprovadas || 0} com resultado comprovado.</p>
      ${q.revisoes?.length ? `<table class="p90-tab"><tr><th>Semana</th><th>Data</th><th>Faturamento 30 dias</th><th>Esperado</th><th>Situação</th><th>Executadas</th></tr>${q.revisoes.slice().reverse().map(r => `<tr><td>${r.semana}</td><td>${h(r.em.split('-').reverse().join('/'))}</td><td>${R(r.faturamento_30d)}</td><td>${R(r.esperado_30d)}</td><td>${SIT[r.situacao] || r.situacao}</td><td>${r.executadas || 0}</td></tr>`).join('')}</table>` : '<p class="pl-sub">A primeira revisão semanal sai no 8º dia do ciclo.</p>'}
      <p class="pl-sub">Plano montado por regra com os dados dos agentes, sem IA. Valores são estimativas, não promessa de ganho. <button class="pl-link" onclick="Router.navigate('oportunidades')">Abrir a Central de oportunidades →</button></p>
    </div>
    <style>
      .p90 h4{margin:18px 0 6px;font-size:14px} .p90 p{margin:6px 0;font-size:13px;line-height:1.5}
      .p90-topo{display:flex;justify-content:space-between;gap:16px;flex-wrap:wrap;align-items:center}
      .p90-barra{width:220px;max-width:100%;height:6px;border-radius:99px;background:var(--border);overflow:hidden} .p90-barra span{display:block;height:100%;background:var(--accent)}
      .p90-grade,.p90-marcos{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px;margin:10px 0}
      .p90-grade div,.p90-marcos div{display:flex;flex-direction:column;gap:2px;padding:8px 10px;border:1px solid var(--border);border-radius:10px}
      .p90-grade span,.p90-marcos span{font-size:11.5px;color:var(--text-muted)} .p90-grade b,.p90-marcos b{font-size:15px;font-variant-numeric:tabular-nums} .p90-grade small{font-size:11.5px;color:var(--text-muted)}
      .p90-ul{margin:4px 0;padding-left:18px;font-size:13px;line-height:1.6}
      .p90-cols{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:14px}
      .p90-etapa{border:1px solid var(--border);border-radius:12px;padding:10px 14px;margin:10px 0} .p90-etapa.atual{border-color:var(--accent);background:color-mix(in srgb,var(--accent) 5%,transparent)}
      .p90-et-cab{display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;font-size:13.5px}
      .p90-tab{width:100%;border-collapse:collapse;font-size:12.5px;font-variant-numeric:tabular-nums} .p90-tab th{text-align:left;font-weight:600;color:var(--text-secondary);padding:6px 8px;border-bottom:1px solid var(--border)} .p90-tab td{padding:6px 8px;border-bottom:1px solid var(--border)}
    </style>`;
  }

  function renderGestorIA(p) {
    const g = p.gestorIA;
    if (window._portalConfig) return '';
    if (!g || g.modo !== 'sombra') return String(p.cliente.id) === '11'
      ? '<div class="card pl-painel" style="margin:12px 0"><b>Gestor IA · Zion</b><p class="pl-sub">O primeiro plano em sombra aparece na próxima rodada do Gerente, ou com Gerar plano agora.</p></div>' : '';
    const n = g.numeros || {};
    const sts = { leitura_disponivel: 'Base disponível', parcial: 'Base parcial', sem_base: 'Sem base atual', fora_da_cobertura: 'Não monitorado' };
    const tipos = { acao_do_cliente: 'Depende da loja', validar_dados: 'Validar dados', revisao_humana: 'Revisar com a equipe', nao_avancar: 'Segurar' };
    const stamp = new Intl.DateTimeFormat('pt-BR',{dateStyle:'short',timeStyle:'short',timeZone:'America/Sao_Paulo'}).format(new Date(g.em));
    const labels = [['Faturamento',R$(n.faturamento)],['Projeção de vendas',R$(n.projecao)],['TACOS',pct(n.tacos)],['Lucro em R$',n.lucro == null?'Sem base completa':R$(n.lucro)]];
    return `<section class="card pl-painel" style="margin:12px 0" aria-label="Gestor IA Zion">
      <h2 style="margin:0 0 4px">Gestor IA · Zion</h2><p class="pl-sub">Modo sombra · Shopee e Mercado Livre · ${h(stamp)} (Brasília). Dados até ${h(g.ate || '—')}. Nada deste plano é aplicado automaticamente.</p>
      <div style="display:flex;flex-wrap:wrap;gap:8px 20px;margin:12px 0">
        ${labels.map(([k,v])=>`<div><div class="pl-sub">${h(k)}</div><strong>${h(v)}</strong></div>`).join('')}
      </div>
      <h3>O que eu priorizaria</h3>
      ${g.decisoes?.length ? `<ol style="padding-left:20px">${g.decisoes.slice(0,4).map(a=>`<li style="margin:7px 0"><b>${h(a.acao)}</b> <small>· ${h(tipos[a.natureza] || 'Revisar')}</small><div class="pl-sub">${h(a.motivo)} ${a.loja ? `· ${h(a.loja)}` : ''}</div></li>`).join('')}</ol>` : '<p class="pl-sub">Nenhuma decisão priorizada com a base disponível.</p>'}
      <details><summary>Ver cobertura dos agentes e demais decisões</summary>
        <ul style="padding-left:20px">${(g.setores || []).map(a=>`<li>${h(a.nome)}: <b>${h(sts[a.status] || 'Sem base')}</b></li>`).join('')}</ul>
        ${(g.decisoes || []).slice(4).map(a=>`<p><b>${h(a.acao)}</b> · ${h(tipos[a.natureza] || 'Revisar')}<br><span class="pl-sub">${h(a.motivo)}</span></p>`).join('')}
      </details>
    </section>`;
  }

  function renderPlano(p) {
    const abertas = pendentesDe(p).length, c = p.caminho;
    const ABAS = [['acoes', `O que fazer${abertas ? ` <b>${abertas}</b>` : ''}`], ['oportunidades', 'Oportunidades'], ['caminho', `Caminho da meta${c && !c.atinge && c.cobertura != null ? ` <small>${c.cobertura}%</small>` : ''}`], ['plano90', `90 dias${p.plano90 ? ` <small>dia ${p.plano90.dia}</small>` : ''}`],
      ['raiox', 'Por que mudou'], ['pauta', 'Pauta do cliente'], ['ajustes', 'Autonomia']];
    const aba = ABAS.some(x => x[0] === st.aba) ? st.aba : 'acoes';
    const corpo = { oportunidades: () => renderOportunidades(p), acoes: () => renderAcoes(p), caminho: () => renderCaminho(p), plano90: () => render90(p), raiox: () => renderRaioX(p.raioX, p.metricas || {}), pauta: () => renderPauta(p), ajustes: () => renderContrato(p) }[aba]();
    return `
      ${embed ? '' : `<div class="pl-head">
        <button class="btn btn-secondary btn-sm" onclick="window._plAbrir('')">← Todos</button>
        <select class="form-control" style="max-width:280px" onchange="window._plAbrir(this.value)">${lista().map(x => `<option value="${h(x.cliente.id)}" ${String(x.cliente.id) === String(p.cliente.id) ? 'selected' : ''}>${h(x.cliente.nome)}</option>`).join('')}</select>
      </div>`}
      ${renderHero(p)}
      ${renderGestorIA(p)}
      <div class="pl-seg" role="tablist">${ABAS.map(([k, t]) => `<button role="tab" aria-selected="${k === aba}" class="${k === aba ? 'on' : ''}" onclick="window._plAba('${k}')">${t}</button>`).join('')}</div>
      <div class="card pl-painel">${corpo}</div>`;
  }

  function render() {
    const root = document.getElementById('pl-root'); if (!root) return;
    if (st.carregando && !st.planos.length) { root.innerHTML = '<div class="pl-sub" style="padding:30px">Carregando…</div>'; return; }
    if (!st.planos.length) { root.innerHTML = `<div class="card" style="padding:22px"><b>O Gerente de Conta ainda não montou planos.</b><div class="pl-sub" style="margin-top:6px">Ele roda todo dia às 08:00, depois da revisão dos agentes de ADS, para cada cliente com lojas na sincronização automática.</div>${st.erro ? `<div class="pl-sub" style="color:var(--red)">${h(st.erro)}</div>` : ''}</div>`; return; }
    const p = st.aberto && st.planos.find(x => String(x.cliente.id) === st.aberto);
    if (embed && !p) { root.innerHTML = `<div class="card" style="padding:20px"><b>Ainda não há plano para este cliente.</b><div class="pl-sub" style="margin:6px 0 10px">O Gerente monta os planos todo dia às 08:00 para os clientes com lojas na sincronização automática.</div><button class="btn btn-primary btn-sm" ${st.gerando ? 'disabled' : ''} onclick="window._plGerar('${h(cliEmbed)}')">${st.gerando ? 'Gerando…' : 'Gerar plano agora'}</button></div>`; return; }
    root.innerHTML = p ? renderPlano(p) : renderLista();
  }

  window._plSec = k => { st.secFechadas.has(k) ? st.secFechadas.delete(k) : st.secFechadas.add(k); render(); };
  window._plOpTog = id => { st.opAberta = st.opAberta === id ? null : id; render(); };
  window._plOpMais = () => { st.opLimite += 10; render(); };
  window._plGestor = g => { st.gestor = g; try { localStorage.setItem('glr_plano_gestor', g); } catch (e) {} render(); };
  window._plFiltro = k => { st.filtro = k; try { localStorage.setItem('glr_plano_filtro', k); } catch (e) {} render(); };
  window._plAbrir = id => { st.aberto = String(id || ''); GLR.ctx?.definir(st.aberto, true); st.copiado = false; st.acaoAberta = null; st.metaEd = null; st.diagAberto = false; st.rxTodos = false; try { localStorage.setItem('glr_plano_cliente', st.aberto); } catch (e) {} render(); window.scrollTo?.(0, 0); };
  window._plIr = tela => Router.navigate(tela);
  window._plFeito = id => {
    const p = planoAtual(), old = status()[id] || {};
    salvarStatus(id, { ...old, st: 'feito', em: Date.now(), baseline: { tacos: p?.metricas?.tacos ?? null, projecao: p?.metricas?.projecao ?? null, planoEm: p?.em ?? null } }); render();
  };
  window._plOpConta = conta => { st.contaOportunidade = conta; render(); };
  window._plOpAcao = async (idx, action) => {
    const p = planoAtual(), a = p && oportunidadesDe(p)[idx]; if (!a) return;
    if (action === 'ir' && a.tela) return window._plIr(a.tela);
    if (action === 'tarefa') return window._plTarefa(p.cliente.id, a.id);
    if (action === 'feito') return window._plFeito(a.id);
    if (action === 'descartar') return window._plDescartar(a.id);
    if (action === 'reabrir') return window._plReabrir(a.id);
    if (action === 'responsavel') {
      const value = (await GLR.perguntar('Responsável por esta oportunidade:', { valor: status()[a.id]?.responsavel || a.responsavel }));
      if (value?.trim()) { salvarStatus(a.id, { ...(status()[a.id] || {}), responsavel: value.trim().slice(0,120) }); render(); }
    }
    if (action === 'resultado') {
      const value = (await GLR.perguntar('Resultado observado (informe período, vendas, Ads ou margem; não atribua causalidade sem evidência):', { valor: status()[a.id]?.resultado || '' }));
      if (value?.trim()) { salvarStatus(a.id, { ...(status()[a.id] || {}), resultado: value.trim().slice(0,2000), resultadoEm: Date.now() }); render(); }
    }
  };
  window._plReabrir = id => { const { st: anterior, em, ...dados } = status()[id] || {}; salvarStatus(id, Object.keys(dados).length ? dados : null); render(); };
  window._plDescartar = async id => { const motivo = (await GLR.perguntar('Por que descartar esta ação? (opcional)')); if (motivo === null) return; salvarStatus(id, { ...(status()[id] || {}), st: 'descartado', em: Date.now(), motivo: motivo.slice(0, 140) }); render(); };
  window._plTarefa = (cid, id) => {
    const p = st.planos.find(x => String(x.cliente.id) === String(cid)), a = p && oportunidadesDe(p).find(x => x.id === id); if (!a) return;
    if (status()[id]?.tarefaId && GLR.tarefas.some(t => t.id === status()[id].tarefaId)) return;
    const cli = ((typeof GLR !== 'undefined' && GLR.clientes) || []).find(c => String(c.id) === String(cid));
    const resp = status()[id]?.responsavel || ((typeof GLR !== 'undefined' && GLR.gestores) || []).find(g => g.id === (cli?.gestorId ?? p.cliente.gestorId))?.nome || p.cliente.gestor || '';
    const tarefa = { id: GLR.nextId(GLR.tarefas), titulo: a.quem === 'cliente' ? `Pedir ao cliente: ${a.titulo}` : a.titulo, cliente: p.cliente.nome, clienteId: cli ? cli.id : p.cliente.id,
      responsavel: resp, status: 'pendente', prioridade: a.quando === 'hoje' ? 'alta' : 'media', prazo: a.quando === 'hoje' ? hojeISO() : maisDias(7),
      categoria: 'Plano de ação', notas: `${a.porque}${a.impacto ? ` · Impacto: ${a.impacto}` : ''} · ${a.loja || ''} (Gerente de Conta, ${new Date(p.em).toLocaleDateString('pt-BR')})` };
    GLR.tarefas.push(tarefa);
    localStorage.setItem('glr_tarefas', JSON.stringify(GLR.tarefas)); // sincroniza (supabase-init)
    salvarStatus(id, { ...(status()[id] || {}), st: 'tarefa', em: Date.now(), tarefaId: tarefa.id });
    render();
  };
  window._plCopiar = () => { const t = document.getElementById('pl-pauta')?.value || ''; navigator.clipboard?.writeText(t).then(() => { st.copiado = true; render(); }, () => GLR.avisar('Não consegui copiar — selecione o texto e copie.', 'erro')); };
  window._plAba = k => { st.aba = k; st.copiado = false; try { localStorage.setItem('glr_plano_aba2', k); } catch (e) {} render(); };
  window._plAcaoTog = id => { st.acaoAberta = st.acaoAberta === id ? null : id; render(); };
  window._plMetaEd = cid => { st.metaEd = cid ? String(cid) : null; render(); if (cid) document.getElementById('pl-meta-fat')?.focus(); };
  window._plDiag = () => { st.diagAberto = !st.diagAberto; render(); };
  window._plRxTodos = () => { st.rxTodos = !st.rxTodos; render(); };
  window._plPautaEd = (cid, v) => { st.pautaEd[cid] = v; };
  window._plSalvarContrato = cid => {
    const perfil = document.querySelector('input[name="pl-perfil"]:checked')?.value || 'equilibrio';
    const autonomia = Object.fromEntries(AUTON.map(([k]) => [k, document.getElementById(`pl-aut-${k}`)?.value === 'sugerir' ? 'sugerir' : 'executar']));
    const fixo = !!document.getElementById('pl-aut-fixo')?.checked;
    const todos = lerJSON('glr_contratos', {}); todos[cid] = { ...(todos[cid] || {}), perfil, autonomia, fixo, em: Date.now() }; // mantém "travar" (trava manual de uma ação)
    localStorage.setItem('glr_contratos', JSON.stringify(todos)); // sincroniza (supabase-init) — o agente lê no servidor
    st.ctrSalvo = cid; render();
  };
  window._plSalvarMeta = async cid => {
    const fat = numBR(document.getElementById('pl-meta-fat')?.value), ped = numBR(document.getElementById('pl-meta-ped')?.value), tac = numBR(document.getElementById('pl-meta-tac')?.value);
    if (tac != null && (tac <= 0 || tac > 60)) { GLR.avisar('O teto de ADS é um percentual do faturamento — use um valor entre 0,5 e 60 (ex.: 8 para 8%).', 'info'); return; }
    GLR.metasMes?.congelar(cid, GLR.metasMes.mesDe(new Date())); // meses passados guardam a meta que tinham (Gestores)
    const mf = lerJSON('glr_metas', {}), mp = lerJSON('glr_metas_pedidos', {}), mt = lerJSON('glr_metas_tacos', {});
    if (fat > 0) mf[cid] = fat; else delete mf[cid];
    if (ped > 0) mp[cid] = Math.round(ped); else delete mp[cid];
    if (tac > 0) mt[cid] = Math.round(tac * 10) / 10; else delete mt[cid];
    localStorage.setItem('glr_metas_tacos', JSON.stringify(mt)); // sincroniza — os agentes de ADS leem no servidor
    localStorage.setItem('glr_metas', JSON.stringify(mf)); localStorage.setItem('glr_metas_pedidos', JSON.stringify(mp)); // sincronizam (supabase-init)
    st.gerando = true; st.metaEd = null; render();
    try {
      const q = `&meta=${encodeURIComponent(fat > 0 ? fat : '')}&meta_pedidos=${encodeURIComponent(ped > 0 ? Math.round(ped) : '')}&meta_tacos=${encodeURIComponent(tac > 0 ? Math.round(tac * 10) / 10 : '')}`;
      const r = await window.glrApiFetch(`/api/agente-cron?rodada=gerente&cliente_id=${encodeURIComponent(cid)}${q}`);
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
    } catch (e) { GLR.avisar('Meta salva, mas não consegui recalcular o caminho agora: ' + (e.message || e), 'erro'); }
    st.gerando = false; await carregar();
  };
  window._plGerar = async cid => {
    st.gerando = true; render();
    try {
      const r = await window.glrApiFetch(`/api/agente-cron?rodada=gerente&cliente_id=${encodeURIComponent(cid)}`);
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
    } catch (e) { GLR.avisar('Não consegui gerar o plano agora: ' + (e.message || e), 'erro'); }
    st.gerando = false; await carregar();
  };

  el.innerHTML = `<div class="${embed ? 'pl-embed' : 'page'}">
    <div id="pl-root"></div>
  </div>
  <style>
    .pl-sub{font-size:12px;color:var(--text-muted)}
    .pl-sec{margin-bottom:14px}
    .pl-sec-cab{all:unset;box-sizing:border-box;cursor:pointer;display:flex;align-items:center;gap:8px;padding:6px 4px;font-size:13px;color:var(--text-secondary)}
    .pl-sec-cab i{width:9px;height:9px;border-radius:50%;background:var(--c)} .pl-sec-cab b{color:var(--text-primary);font-size:14px} .pl-sec-cab span:last-child{font-variant-numeric:tabular-nums;color:var(--text-muted)}
    .pl-sec-seta{display:inline-block;transition:transform .15s;transform:rotate(90deg);color:var(--text-muted)} .pl-sec.fechada .pl-sec-seta{transform:none}
    .pl-sec-cab:focus-visible{outline:2px solid var(--accent);border-radius:6px}
    .pl-tab{background:var(--bg-card);border:1px solid var(--border);border-radius:14px;overflow:hidden;margin-top:6px;box-shadow:inset 3px 0 0 var(--c)}
    .pl-tr{all:unset;box-sizing:border-box;display:grid;grid-template-columns:minmax(150px,1.3fr) minmax(170px,1.2fr) 120px 90px minmax(200px,2fr) 100px;gap:14px;align-items:center;width:100%;padding:11px 16px;border-bottom:1px solid var(--border);cursor:pointer;font-size:13px}
    .pl-tr:last-child{border-bottom:0} button.pl-tr:hover{background:var(--bg-subtle)} button.pl-tr:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}
    .pl-tr>span{display:flex;flex-direction:column;min-width:0;gap:2px} .pl-tr b{font-weight:650;font-variant-numeric:tabular-nums;color:var(--text-primary)} .pl-tr small{font-size:11.5px;color:var(--text-muted)}
    .pl-th{cursor:default;padding:8px 16px;font-size:11px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:var(--text-muted);background:var(--bg-subtle)}
    .pl-td-cli b{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .pl-mini-bar{display:block;height:4px;border-radius:99px;background:var(--bg-subtle);overflow:hidden;max-width:160px} .pl-mini-bar i{display:block;height:100%;border-radius:99px}
    .pl-td-q-nome{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--text-secondary)}
    .pl-td-ac{align-items:flex-start} .pl-pill{font-size:11.5px;color:var(--red) !important;background:color-mix(in srgb,var(--red) 10%,transparent);border-radius:99px;padding:1px 8px}
    @media (max-width:1100px){.pl-tr{grid-template-columns:minmax(140px,1fr) minmax(150px,1fr) 110px 80px 90px}.pl-tr>.pl-td-queda{display:none}}
    @media (max-width:700px){.pl-th{display:none}.pl-tr{grid-template-columns:1fr 1fr}.pl-tr>span:nth-child(n+3){display:none}}
    .pl-ops{display:flex;flex-direction:column;border:1px solid var(--border);border-radius:12px;overflow:hidden;margin-top:10px}
    .pl-op{border-bottom:1px solid var(--border)} .pl-op:last-child{border-bottom:0} .pl-op.resolvida{opacity:.55}
    .pl-op-linha{display:grid;grid-template-columns:minmax(0,1fr) auto auto;gap:12px;align-items:center;padding:10px 14px}
    .pl-op:hover{background:var(--bg-subtle)}
    .pl-op-main{all:unset;cursor:pointer;display:flex;flex-direction:column;gap:2px;min-width:0}
    .pl-op-main:focus-visible{outline:2px solid var(--accent);border-radius:4px}
    .pl-op-tit{font-size:13.5px;font-weight:600;color:var(--text-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap} .pl-op.aberta .pl-op-tit{white-space:normal}
    .pl-op-meta{font-size:12px;color:var(--text-muted)} .pl-op-hoje{color:var(--red);font-weight:650}
    .pl-op-imp{font-size:13px;font-weight:650;font-variant-numeric:tabular-nums;white-space:nowrap;color:var(--text-primary)}
    .pl-op-bt{display:flex;gap:4px;align-items:center}
    .pl-ic{border:0;background:none;color:var(--text-muted);cursor:pointer;font-size:14px;width:30px;height:30px;border-radius:8px} .pl-ic:hover{background:var(--bg-card-hover);color:var(--text-primary)} .pl-ic-ok:hover{color:var(--green)} .pl-ic-x:hover{color:var(--red)}
    .pl-op-det{padding:0 14px 12px;font-size:12.5px;color:var(--text-secondary)}
    .pl-op-det dl{display:grid;grid-template-columns:120px 1fr;gap:4px 12px;margin:0 0 6px} .pl-op-det dt{color:var(--text-muted);font-weight:600} .pl-op-det dd{margin:0}
    .pl-op-mais{display:block;width:100%;margin-top:8px;border:0;background:none;padding:10px;font-size:13px;font-weight:600;color:var(--accent);cursor:pointer;font-family:inherit}
    .pl-topo{display:flex;justify-content:space-between;gap:12px;align-items:center;flex-wrap:wrap;margin-bottom:12px}
    .pl-gestor{width:auto;max-width:220px}
    .pl-grade{display:grid;grid-template-columns:repeat(auto-fill,minmax(290px,1fr));gap:12px}
    .pl-card{all:unset;box-sizing:border-box;cursor:pointer;display:flex;flex-direction:column;gap:10px;padding:14px 16px;border-radius:14px;background:var(--bg-card);border:1px solid var(--border);box-shadow:inset 4px 0 0 var(--c)}
    .pl-card:hover{border-color:color-mix(in srgb,var(--c) 45%,var(--border))} .pl-card:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
    .pl-card-top{display:flex;justify-content:space-between;gap:10px;align-items:flex-start} .pl-card-top>div{display:flex;flex-direction:column;min-width:0} .pl-card-top b{font-size:14.5px;font-weight:650;color:var(--text-primary)}
    .pl-card-proj{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap} .pl-card-proj b{font-size:20px;font-weight:700;font-variant-numeric:tabular-nums;color:var(--text-primary)}
    .pl-card-bar{height:6px;border-radius:99px;background:var(--bg-subtle);overflow:hidden;margin-top:-4px} .pl-card-bar i{display:block;height:100%;background:var(--c);border-radius:99px}
    .pl-card-nums{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;padding-top:10px;border-top:1px solid var(--border)}
    .pl-card-nums>div{display:flex;flex-direction:column} .pl-card-nums span{font-size:11px;color:var(--text-muted)} .pl-card-nums b{font-size:14px;font-weight:650;font-variant-numeric:tabular-nums;color:var(--text-primary)} .pl-card-nums small{font-size:11px;color:var(--text-muted);font-weight:600}
    .pl-card-queda{font-size:12.5px;color:var(--text-secondary);line-height:1.45} .pl-card-queda span{display:block;font-size:11px;color:var(--text-muted)} .pl-card-queda b{color:var(--red)} .pl-card-queda small{display:block;font-size:11.5px;color:var(--text-muted)}
    .pl-chips{display:flex;gap:6px} .pl-chips button{border:1px solid var(--border);background:var(--bg-card);color:var(--text-secondary);border-radius:99px;padding:5px 12px;font-size:12.5px;cursor:pointer;font-family:inherit}
    .pl-chips button.on{background:var(--text-primary);border-color:var(--text-primary);color:var(--bg-card)} .pl-chips button:disabled{opacity:.5;cursor:default}
    .pl-sem{display:inline-flex;align-items:center;gap:5px;font-size:11.5px;font-weight:600;color:var(--c);white-space:nowrap} .pl-sem i{width:8px;height:8px;border-radius:50%;background:var(--c)}
    .pl-head{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:12px}
    .pl-link{all:unset;cursor:pointer;color:var(--accent);font-size:12.5px;font-weight:600} .pl-link:hover{text-decoration:underline} .pl-link:focus-visible{outline:2px solid var(--accent);outline-offset:2px;border-radius:4px}
    .pl-hero{padding:16px 18px;margin-bottom:14px;box-shadow:inset 4px 0 0 var(--c)}
    .pl-hero-top{display:flex;gap:12px;align-items:center;flex-wrap:wrap} .pl-hero-em{flex:1;text-align:right}
    .pl-hero-meta{margin-top:14px}
    .pl-hero-rot{font-size:12px;font-weight:650;letter-spacing:.04em;text-transform:uppercase;color:var(--text-muted)}
    .pl-hero-num{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap;margin-top:2px} .pl-hero-num b{font-size:28px;font-weight:700;letter-spacing:-.01em;font-variant-numeric:tabular-nums}
    .pl-hero-num span{font-size:13.5px;color:var(--text-secondary)} .pl-hero-num em{font-style:normal;font-weight:700;font-size:13px;color:var(--m);background:color-mix(in srgb,var(--m) 13%,transparent);padding:2px 8px;border-radius:99px}
    .pl-hbar{position:relative;height:10px;border-radius:99px;background:var(--bg-subtle);overflow:hidden;margin:10px 0 6px}
    .pl-hbar i{position:absolute;left:0;top:0;bottom:0;border-radius:99px} .pl-hbar i.p{background:color-mix(in srgb,var(--m) 35%,transparent)} .pl-hbar i.f{background:var(--m);z-index:1}
    .pl-hbar-leg{display:flex;gap:16px;font-size:11.5px;color:var(--text-muted)} .pl-hbar-leg i{display:inline-block;width:8px;height:8px;border-radius:2px;margin-right:5px;vertical-align:0} .pl-hbar-leg i.f{background:var(--m)} .pl-hbar-leg i.p{background:color-mix(in srgb,var(--m) 35%,transparent)}
    .pl-hero-falta{font-size:13.5px;color:var(--text-secondary);margin-top:8px;line-height:1.5} .pl-hero-falta b{color:var(--text-primary)}
    .pl-stats{display:flex;flex-wrap:wrap;gap:10px 28px;margin-top:14px;padding-top:12px;border-top:1px solid var(--border)}
    .pl-stats>div{display:flex;flex-direction:column;gap:1px;min-width:120px} .pl-stats span{font-size:11.5px;color:var(--text-muted)} .pl-stats b{font-size:16px;font-weight:650;font-variant-numeric:tabular-nums} .pl-stats small{font-size:11px;color:var(--text-muted)}
    .pl-stats-box{margin-top:0;padding-top:0;border-top:0}
    .pl-hero-diag{font-size:13px;line-height:1.55;color:var(--text-secondary);margin-top:12px;max-width:880px}
    .pl-seg{display:flex;gap:4px;flex-wrap:wrap;margin:0 0 10px;padding:4px;background:var(--bg-subtle);border-radius:11px;width:fit-content;max-width:100%}
    .pl-op-intro h3{margin:0 0 8px}.pl-op-intro label{display:block;max-width:420px;margin:12px 0}.pl-op-card{border-top:1px solid var(--border);padding:16px 0}.pl-op-card h4{margin:6px 0 10px;font-size:15px}.pl-op-impact{display:flex;gap:8px;flex-wrap:wrap}.pl-op-card dl{display:grid;grid-template-columns:170px 1fr;gap:7px 16px;font-size:13px}.pl-op-card dt{font-weight:600}.pl-op-card dd{margin:0;overflow-wrap:anywhere}.pl-op-card p{overflow-wrap:anywhere}@media(max-width:760px){.pl-op-card dl{grid-template-columns:1fr}.pl-op-card dt{margin-top:6px}}
    .pl-seg button{all:unset;cursor:pointer;padding:6px 12px;border-radius:8px;font-size:13px;font-weight:600;color:var(--text-secondary);display:inline-flex;gap:6px;align-items:center}
    .pl-seg button:hover{color:var(--text-primary)} .pl-seg button:focus-visible{outline:2px solid var(--accent)}
    .pl-seg button.on{background:var(--bg-card);color:var(--text-primary);box-shadow:var(--shadow-xs)}
    .pl-seg button b{font-size:11px;background:var(--accent);color:#fff;border-radius:99px;padding:1px 7px} .pl-seg button small{font-size:11px;color:var(--text-muted);font-weight:600}
    .pl-painel{padding:14px 16px;margin-bottom:14px}
    .pl-vazio{font-size:13px;color:var(--text-secondary);padding:6px 0}
    .pl-grupo+.pl-grupo{margin-top:16px} .pl-grupo-t{display:flex;gap:8px;align-items:baseline;font-weight:650;font-size:13px;margin-bottom:2px}
    .pl-acao{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:4px 12px;align-items:center;padding:7px 0;border-top:1px solid var(--border)}
    .pl-acao.resolvida{opacity:.55}
    .pl-acao-main{all:unset;cursor:pointer;display:grid;grid-template-columns:62px minmax(0,1fr) auto auto;gap:10px;align-items:center;min-width:0;padding:3px 0;border-radius:6px}
    .pl-acao-main:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
    .pl-quem{font-size:11px;font-weight:650;color:var(--q)}
    .pl-acao-tit{font-size:13px;font-weight:600;color:var(--text-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .pl-acao.aberta .pl-acao-tit{white-space:normal}
    .pl-tag{font-size:10.5px;font-weight:700;color:var(--accent);background:var(--accent-glow);border-radius:5px;padding:1px 6px;margin-right:6px;vertical-align:1px}
    .pl-imp{font-size:12px;color:var(--text-secondary);white-space:nowrap;font-variant-numeric:tabular-nums}
    .pl-acao-bt{display:flex;gap:6px;align-items:center;justify-content:flex-end}
    .pl-seta{font-size:10px;color:var(--text-muted);width:10px} .pl-acao-mais{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}
    .pl-acao-det{grid-column:1/-1;font-size:12.5px;line-height:1.5;color:var(--text-secondary);padding:2px 0 6px 72px}
    @media (max-width:760px){.pl-acao{grid-template-columns:1fr}.pl-acao-main{grid-template-columns:auto minmax(0,1fr) auto}.pl-imp{grid-column:2}.pl-acao-bt{justify-content:flex-start;flex-wrap:wrap}.pl-acao-det{padding-left:0}.pl-hero-em{text-align:left;flex-basis:100%}}
    .pl-cam-res{font-size:13.5px;color:var(--text-secondary);margin-bottom:12px} .pl-cam-res b{color:var(--text-primary)} .pl-cam-res small{font-size:11.5px;color:var(--text-muted)}
    .pl-cob{height:6px;border-radius:99px;background:var(--bg-subtle);overflow:hidden;margin:8px 0 3px;max-width:420px} .pl-cob i{display:block;height:100%;background:var(--green);border-radius:99px}
    .pl-alav-txt .pl-sub{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;line-height:1.45}
    .pl-rx-t{font-weight:650;font-size:13px;margin:16px 0 2px} .pl-lojas{display:flex;flex-wrap:wrap;gap:6px 18px;font-size:12px;margin-top:10px;color:var(--text-secondary)}
    .pl-rx-l{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:12px;align-items:start;padding:9px 0;border-top:1px solid var(--border)}
    .pl-rx-n{display:flex;flex-direction:column;gap:2px;min-width:0} .pl-rx-n b{font-size:13px;font-weight:600} .pl-rx-c{display:flex;flex-wrap:wrap;gap:4px;margin-top:3px}
    .pl-rx-v{font-weight:700;font-size:13.5px;white-space:nowrap;font-variant-numeric:tabular-nums} .pl-rx-v small{font-weight:500;font-size:11px;color:var(--text-muted)}
    .pl-ctr-reg{margin-top:10px}
    .pl-funil{margin-top:14px;padding:12px 14px;border:1px solid var(--border);border-radius:10px;background:var(--bg-subtle)} .pl-funil-vazio{font-size:12.5px;color:var(--text-secondary)}
    .pl-funil-t{font-weight:650;font-size:13px;margin-bottom:8px;display:flex;gap:8px;align-items:baseline}
    .pl-funil-g{display:flex;flex-wrap:wrap;gap:10px 32px} .pl-funil-g>div{display:flex;flex-direction:column;gap:1px} .pl-funil-g span{font-size:11.5px;color:var(--text-muted)} .pl-funil-g b{font-size:15px;font-weight:650;font-variant-numeric:tabular-nums} .pl-funil-g small{font-size:11.5px;font-weight:600}
    .pl-funil-x{font-size:13px;color:var(--text-primary);margin-top:8px}
    #pl-pauta{font-size:13px;line-height:1.5;resize:vertical}
    .pl-causa{display:inline-block;font-size:11.5px;padding:2px 7px;border-radius:6px;background:var(--bg-subtle);margin:1px 0} .pl-c-estoque{background:color-mix(in srgb,var(--orange) 15%,transparent)} .pl-c-ads{background:color-mix(in srgb,var(--accent) 14%,transparent)} .pl-c-preco{background:color-mix(in srgb,var(--purple) 14%,transparent)} .pl-c-anuncio,.pl-c-qualidade{background:color-mix(in srgb,var(--red) 12%,transparent)}
    .pl-meta-form{display:flex;flex-wrap:wrap;gap:10px 16px;align-items:flex-end;margin-bottom:12px} .pl-meta-form label{display:flex;flex-direction:column;gap:4px;font-size:12px;color:var(--text-secondary)}
    .pl-in{display:flex;align-items:center;gap:6px;font-size:13px;color:var(--text-muted)} .pl-in input{width:150px} .pl-in input.pl-in-curto{width:80px}
    .pl-meta-ls{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:14px;margin-bottom:10px}
    .pl-meta-top{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap;font-size:12.5px;color:var(--text-secondary)} .pl-meta-top b{font-size:16px;color:var(--text-primary);font-variant-numeric:tabular-nums} .pl-meta-top b small{font-size:12px;color:var(--text-muted);font-weight:500}
    .pl-barra{height:8px;border-radius:99px;background:var(--bg-subtle);overflow:hidden;margin:6px 0 4px} .pl-barra i{display:block;height:100%;border-radius:99px}
    .pl-meta-falta{font-size:13px;margin:6px 0 10px;color:var(--text-secondary)} .pl-meta-falta b{color:var(--text-primary)}
    .pl-meta-ok{font-size:13px;color:var(--green);font-weight:600;margin-top:4px}
    .pl-alav{display:flex;flex-direction:column;border:1px solid var(--border);border-radius:10px;overflow:hidden}
    .pl-alav-i{display:grid;grid-template-columns:minmax(0,1fr) auto auto;gap:12px;align-items:center;padding:9px 12px;border-top:1px solid var(--border)} .pl-alav-i:first-child{border-top:0}
    .pl-alav-txt b{font-size:13px;font-weight:600} .pl-alav-v{text-align:right;display:flex;flex-direction:column} .pl-alav-v b{font-size:14px;color:var(--green);font-variant-numeric:tabular-nums} .pl-alav-v small{font-size:11px}
    .pl-meta-agentes{font-size:12.5px;color:var(--text-secondary);background:color-mix(in srgb,var(--accent) 7%,var(--bg-surface));border-radius:10px;padding:9px 12px;margin-top:10px;line-height:1.5}
    .pl-meta-resto{font-size:12.5px;color:var(--text-secondary);background:var(--bg-subtle);border-radius:10px;padding:9px 12px;margin-top:10px;line-height:1.5}
    .pl-ctr-g{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:18px}
    .pl-ctr-t{font-size:12px;font-weight:650;color:var(--text-secondary);margin-bottom:6px}
    .pl-ctr-op{display:flex;gap:8px;align-items:flex-start;padding:7px 9px;border:1px solid var(--border);border-radius:9px;margin-bottom:6px;cursor:pointer} .pl-ctr-op:has(input:checked){border-color:var(--accent);background:var(--accent-glow)}
    .pl-ctr-op span{display:flex;flex-direction:column} .pl-ctr-op b{font-size:13px} .pl-ctr-op small{font-size:11.5px;color:var(--text-muted);line-height:1.45}
    .pl-ctr-a{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:6px 0;border-bottom:1px solid var(--border);font-size:13px} .pl-ctr-a select{width:140px;flex-shrink:0}
    .pl-ctr-a>span{display:flex;flex-direction:column;gap:1px} .pl-ctr-res{font-size:11.5px;color:var(--text-muted)} .pl-ctr-mud{font-size:11.5px;color:var(--accent)}
    .pl-ctr-fixo{display:flex;gap:7px;align-items:center;font-size:12.5px;margin-top:8px;cursor:pointer}
    .pl-bloco{padding:12px 14px;margin-bottom:12px} .pl-bloco-t{font-weight:650;font-size:14px;margin-bottom:8px;display:flex;gap:8px;align-items:baseline}
    .pl-x{border:1px solid var(--border);background:none;border-radius:8px;width:28px;height:28px;cursor:pointer;color:var(--text-muted)}
  </style>`;
  carregar();
});
