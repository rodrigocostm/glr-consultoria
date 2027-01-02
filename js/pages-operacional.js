// ============================================================
// GLR Consultoria — Tarefas, Calendário, Timeline
// ============================================================

// ---- Persistência ----
function salvarTarefas() {
  localStorage.setItem('glr_tarefas', JSON.stringify(GLR.tarefas));
}

// Gestor ligado ao login atual (e-mail do login = email ou loginEmail do gestor).
// Sem correspondência devolve '' para não cair no primeiro gestor da lista.
async function gestorDoLogin() {
  try {
    const { data } = await _sb.auth.getSession();
    const email = String(data?.session?.user?.email || '').trim().toLowerCase();
    if (!email) return '';
    const g = (GLR.gestores || []).find(x => [x.email, x.loginEmail].some(e => e && String(e).trim().toLowerCase() === email));
    return g ? g.nome : '';
  } catch (e) { return ''; }
}

function hojeISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}

const TAREFA_STATUS = {
  pendente:     { label: 'Não iniciado', bg: 'var(--bg-card)',   cor: 'var(--text-secondary)' },
  em_andamento: { label: 'Em andamento', bg: 'var(--orange-bg)', cor: 'var(--orange)' },
  parado:       { label: 'Parado',       bg: 'var(--red-bg)',    cor: 'var(--red)' },
  atrasada:     { label: 'Atrasada',     bg: 'var(--red-bg)',    cor: 'var(--red)' },
  concluida:    { label: 'Concluída',    bg: 'var(--green-bg)',  cor: 'var(--green)' },
};

const TAREFA_PRIORIDADE = {
  urgente: { label: 'Urgente', cor: 'var(--red)',    bg: 'var(--red-bg)' },
  alta:    { label: 'Alta',    cor: 'var(--orange)', bg: 'var(--orange-bg)' },
  media:   { label: 'Média',   cor: 'var(--yellow)', bg: 'var(--yellow-bg)' },
  baixa:   { label: 'Baixa',   cor: 'var(--green)',  bg: 'var(--green-bg)' },
};

// ---- Gestão de Tarefas ----
Router.register('tarefas', (params, el) => {
  let filtroResp   = '';
  let filtroStatus = '';
  let filtroCliente = '';
  let filtroTipo   = '';
  let semanaOffset = 0;
  let recemCriada = null; // tarefa criada agora fica no topo até sair da página
  const hoje = hojeISO();
  const clientesOrdenados = [...(GLR.clientes || [])].sort((a, b) => String(a.nome).localeCompare(String(b.nome), 'pt-BR'));

  function semanaRange(offset) {
    const d = new Date();
    const dow = (d.getDay() + 6) % 7; // 0 = segunda
    const seg = new Date(d); seg.setDate(d.getDate() - dow + offset * 7);
    const dom = new Date(seg); dom.setDate(seg.getDate() + 6);
    const iso = x => `${x.getFullYear()}-${String(x.getMonth()+1).padStart(2,'0')}-${String(x.getDate()).padStart(2,'0')}`;
    const fmtCurto = x => x.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' }).replace('.', '');
    return { de: iso(seg), ate: iso(dom), label: `${fmtCurto(seg)} – ${fmtCurto(dom)}` };
  }

  function tarefasFiltradas() {
    return GLR.tarefas.filter(t => {
      if (filtroResp   && t.responsavel !== filtroResp) return false;
      if (filtroStatus && (t.status || 'pendente') !== filtroStatus) return false;
      if (filtroCliente && String(t.clienteId ?? '') !== filtroCliente) return false;
      if (filtroTipo && (t.categoria || 'Interno') !== filtroTipo) return false;
      return true;
    }).sort((a, b) => {
      if (a.id === recemCriada || b.id === recemCriada) return a.id === recemCriada ? -1 : 1;
      const ac = a.status === 'concluida', bc = b.status === 'concluida';
      if (ac !== bc) return ac ? 1 : -1;
      return (a.prazo || '9999-99-99').localeCompare(b.prazo || '9999-99-99');
    });
  }

  function avatarCell(t) {
    const g   = GLR.gestores.find(g => g.nome === t.responsavel);
    const cor = g?.cor || 'var(--accent)';
    return `
      <select onchange="_tarefaSetCampo(${t.id},'responsavel',this.value)" title="${t.responsavel || 'Sem responsável'}"
        style="width:30px;height:30px;border:none;border-radius:50%;text-align:center;text-align-last:center;background:color-mix(in srgb,${cor} 13%,transparent);color:${cor};font-weight:700;font-size:10px;cursor:pointer;appearance:none;-webkit-appearance:none;">
        ${!t.responsavel ? `<option value="">—</option>` : ''}
        ${GLR.gestores.map(g2 => `<option value="${g2.nome}" ${t.responsavel===g2.nome?'selected':''}>${g2.avatar || g2.nome}</option>`).join('')}
      </select>`;
  }

  function inseridaCell(t) {
    const i = GLR.tarefaInserida(t);
    if (!i) return `<span title="Tarefa antiga, sem data de inserção" style="color:var(--text-muted);font-size:12px;">—</span>`;
    return `<div title="Inserida em ${i.data} às ${i.hora}" style="line-height:1.25;">
        <div style="font-size:12px;font-weight:500;color:var(--text-secondary);">${i.data}</div>
        <div style="font-size:10.5px;color:var(--text-muted);">${i.quando}</div>
      </div>`;
  }

  function renderLinha(t) {
    const st  = TAREFA_STATUS[t.status] || TAREFA_STATUS.pendente;
    const pr  = TAREFA_PRIORIDADE[t.prioridade] || TAREFA_PRIORIDADE.media;
    const atrasada = t.status !== 'concluida' && t.prazo && t.prazo < hoje;
    const concluida = t.status === 'concluida';
    return `
    <tr data-id="${t.id}">
      <td style="width:34px;padding:8px 4px 8px 14px;">
        <input type="checkbox" ${concluida ? 'checked' : ''} onchange="_tarefaToggleConcluida(${t.id}, this.checked)"
          style="width:15px;height:15px;cursor:pointer;accent-color:var(--accent);">
      </td>
      <td style="padding:8px 10px;min-width:220px;">
        <input value="${(t.titulo || '').replace(/"/g,'&quot;')}" onblur="_tarefaSetCampo(${t.id},'titulo',this.value)"
          style="width:100%;background:transparent;border:none;color:${concluida?'var(--text-muted)':'var(--text-primary)'};font-size:13px;font-weight:600;padding:4px 2px;${concluida?'text-decoration:line-through;':''}">
        <div style="display:flex;align-items:center;gap:6px;margin:0 0 0 2px;">
          <select onchange="_tarefaSetCliente(${t.id},this.value)" title="Cliente da tarefa"
            style="max-width:170px;background:transparent;border:none;color:${t.clienteId ? 'var(--text-secondary)' : 'var(--text-muted)'};font-size:10.5px;padding:0;cursor:pointer;">
            <option value="">${t.clienteId ? 'Interno' : 'Sem cliente'}</option>
            ${clientesOrdenados.map(c => `<option value="${c.id}" ${String(t.clienteId) === String(c.id) ? 'selected' : ''}>${c.nome}</option>`).join('')}
          </select>
          ${t.auto && String(t.auto).startsWith('triagem:') ? `<span title="Criada pela triagem urgente, com a causa já investigada" style="font-size:10px;font-weight:700;color:var(--red);">triagem urgente</span>` : t.auto ? `<span title="Criada pelo sistema com os dados da semana" style="font-size:10px;font-weight:700;color:var(--accent-light);">automática</span>` : ''}
          ${t.categoria && t.categoria !== 'Interno' ? `<span style="font-size:10px;font-weight:600;color:var(--text-muted);background:var(--bg-base);border:1px solid var(--border);border-radius:99px;padding:0 7px;">${t.categoria}</span>` : ''}
        </div>
      </td>
      <td style="padding:8px 6px;text-align:center;">${avatarCell(t)}</td>
      <td style="padding:8px 6px;min-width:130px;">
        <select onchange="_tarefaSetCampo(${t.id},'status',this.value)"
          style="width:100%;text-align:center;text-align-last:center;border:none;border-radius:6px;padding:6px 4px;font-size:11.5px;font-weight:700;background:${st.bg};color:${st.cor};cursor:pointer;appearance:none;-webkit-appearance:none;">
          ${Object.entries(TAREFA_STATUS).map(([k,v]) => `<option value="${k}" ${(t.status||'pendente')===k?'selected':''}>${v.label}</option>`).join('')}
        </select>
      </td>
      <td style="padding:8px 10px;white-space:nowrap;">${inseridaCell(t)}</td>
      <td style="padding:8px 10px;white-space:nowrap;">
        <div style="display:flex;align-items:center;gap:5px;">
          <span style="color:${atrasada?'var(--red)':'var(--text-muted)'};font-size:12px;">${atrasada ? '⏰' : '📅'}</span>
          <input type="date" value="${t.prazo || ''}" onchange="_tarefaSetCampo(${t.id},'prazo',this.value)"
            style="background:transparent;border:none;color:${atrasada?'var(--red)':'var(--text-secondary)'};font-size:12px;font-weight:${atrasada?'700':'500'};cursor:pointer;">
        </div>
      </td>
      <td style="padding:8px 6px;min-width:110px;">
        <select onchange="_tarefaSetCampo(${t.id},'prioridade',this.value)"
          style="width:100%;text-align:center;text-align-last:center;border:none;border-radius:6px;padding:6px 4px;font-size:11.5px;font-weight:700;background:${pr.bg};color:${pr.cor};cursor:pointer;appearance:none;-webkit-appearance:none;">
          ${Object.entries(TAREFA_PRIORIDADE).map(([k,v]) => `<option value="${k}" ${t.prioridade===k?'selected':''}>${v.label}</option>`).join('')}
        </select>
      </td>
      <td style="padding:8px 10px;min-width:160px;">
        <input value="${(t.notas || '').replace(/"/g,'&quot;')}" placeholder="—" onblur="_tarefaSetCampo(${t.id},'notas',this.value)"
          style="width:100%;background:transparent;border:none;color:var(--text-secondary);font-size:12.5px;padding:4px 2px;">
      </td>
      <td style="padding:8px 14px 8px 4px;width:28px;">
        <button onclick="_tarefaExcluir(${t.id})" title="Excluir tarefa"
          style="background:none;border:none;color:var(--text-muted);cursor:pointer;font-size:14px;opacity:.55;">✕</button>
      </td>
    </tr>`;
  }

  function renderSemanaBar() {
    const range = semanaRange(semanaOffset);
    const abertas = GLR.tarefas.filter(t => t.status !== 'concluida' && t.prazo >= range.de && t.prazo <= range.ate);
    const contagem = {};
    abertas.forEach(t => { const p = t.prioridade || 'media'; contagem[p] = (contagem[p] || 0) + 1; });
    const total = abertas.length;
    const ordem = ['urgente', 'alta', 'media', 'baixa'];
    const segmentos = total
      ? ordem.filter(k => contagem[k]).map(k => `<div title="${TAREFA_PRIORIDADE[k].label}: ${contagem[k]}" style="width:${(contagem[k]/total*100)}%;background:${TAREFA_PRIORIDADE[k].cor};height:100%;"></div>`).join('')
      : '';

    return `
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;flex-wrap:wrap;gap:10px;">
        <div style="font-size:12px;font-weight:700;color:var(--text-secondary);text-transform:none;letter-spacing:0;">Prioridades da semana ${total ? `(${total} aberta${total!==1?'s':''})` : ''}</div>
        <div style="display:flex;align-items:center;gap:8px;">
          <button class="btn btn-ghost btn-sm" onclick="_tarefaSemana(-1)" style="padding:4px 10px;">‹</button>
          <span style="font-size:12.5px;font-weight:600;background:var(--bg-base);border:1px solid var(--border);border-radius:99px;padding:4px 14px;">${range.label}</span>
          <button class="btn btn-ghost btn-sm" onclick="_tarefaSemana(1)" style="padding:4px 10px;">›</button>
        </div>
      </div>
      <div style="display:flex;height:12px;border-radius:99px;overflow:hidden;background:var(--bg-base);border:1px solid var(--border);">
        ${segmentos}
      </div>
      <div style="display:flex;gap:14px;margin-top:10px;flex-wrap:wrap;">
        ${ordem.map(k => `<div style="display:flex;align-items:center;gap:5px;font-size:11px;color:var(--text-secondary);">
          <div style="width:8px;height:8px;border-radius:2px;background:${TAREFA_PRIORIDADE[k].cor};"></div>${TAREFA_PRIORIDADE[k].label} (${contagem[k]||0})
        </div>`).join('')}
      </div>`;
  }

  // Tarefas antigas com o cliente só no título: o sistema reconhece e o gestor confirma.
  function aCompletar() {
    return GLR.tarefas.filter(t => GLR.completarTarefa({ ...t }));
  }
  function renderAviso() {
    const n = aCompletar().length;
    const box = document.getElementById('tarefas-aviso-cliente');
    if (!box) return;
    box.style.display = n ? '' : 'none';
    box.innerHTML = n ? `<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
        <div style="font-size:12.5px;color:var(--text-secondary);">${n} tarefa${n !== 1 ? 's têm' : ' tem'} o cliente ou o tipo só no título. Preenchendo, dá para filtrar e medir por cliente.</div>
        <button class="btn btn-sm btn-primary" onclick="_tarefaCompletarTodas()">Preencher cliente e tipo</button>
      </div>` : '';
  }

  function renderTudo() {
    const lista = tarefasFiltradas();
    renderAviso();
    document.getElementById('tarefas-tbody').innerHTML = lista.map(renderLinha).join('') + `
      <tr>
        <td colspan="9" style="padding:10px 14px;">
          <button onclick="_tarefaAdicionar()" style="background:none;border:none;color:var(--accent-light);font-size:12.5px;font-weight:600;cursor:pointer;display:flex;align-items:center;gap:6px;padding:6px 0;">
            <svg width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.5" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>
            Adicionar tarefa
          </button>
        </td>
      </tr>`;
    document.getElementById('tarefas-semana-bar').innerHTML = renderSemanaBar();
    document.getElementById('tarefas-stats').textContent =
      `${GLR.tarefas.filter(t=>t.status!=='concluida').length} tarefas ativas · ${GLR.tarefas.filter(t=>t.status==='atrasada' || (t.status!=='concluida' && t.prazo && t.prazo<hoje)).length} atrasadas`;
  }

  el.innerHTML = `<div class="page">
    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:16px;flex-wrap:wrap;gap:12px;">
      <div id="tarefas-stats" style="font-size:13px;color:var(--text-muted);"></div>
      <button class="btn btn-primary" onclick="_tarefaAdicionar()">
        <svg width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>
        Nova Tarefa
      </button>
    </div>

    <div class="card" style="padding:16px 20px;margin-bottom:16px;" id="tarefas-semana-bar"></div>
    <div class="card" style="padding:12px 20px;margin-bottom:16px;display:none;" id="tarefas-aviso-cliente"></div>

    <div class="filters">
      <select class="filter-select" id="tf-filter-resp" onchange="_tarefaFiltrar()">
        <option value="">Todos os responsáveis</option>
        ${GLR.gestores.map(g => `<option value="${g.nome}">${g.nome}</option>`).join('')}
      </select>
      <select class="filter-select" id="tf-filter-status" onchange="_tarefaFiltrar()">
        <option value="">Todos os status</option>
        ${Object.entries(TAREFA_STATUS).map(([k,v]) => `<option value="${k}">${v.label}</option>`).join('')}
      </select>
      <select class="filter-select" id="tf-filter-cliente" onchange="_tarefaFiltrar()">
        <option value="">Todos os clientes</option>
        ${clientesOrdenados.map(c => `<option value="${c.id}">${c.nome}</option>`).join('')}
      </select>
      <select class="filter-select" id="tf-filter-tipo" onchange="_tarefaFiltrar()">
        <option value="">Todos os tipos</option>
        ${[...GLR.TIPOS_TAREFA.map(x => x[0]), 'Interno'].map(k => `<option value="${k}">${k === 'Interno' ? 'Sem tipo' : k}</option>`).join('')}
      </select>
    </div>

    <div class="card" style="padding:0;overflow:hidden;">
      <div class="table-wrapper">
        <table>
          <thead>
            <tr>
              <th></th>
              <th>Tarefa</th>
              <th style="text-align:center;">Responsável</th>
              <th>Status</th>
              <th>Inserida</th>
              <th>Prazo</th>
              <th>Prioridade</th>
              <th>Notas</th>
              <th></th>
            </tr>
          </thead>
          <tbody id="tarefas-tbody"></tbody>
        </table>
      </div>
    </div>
  </div>`;

  window._tarefaSetCampo = (id, campo, valor) => {
    const t = GLR.tarefas.find(x => x.id === id);
    if (!t) return;
    if (t[campo] === valor) return;
    t[campo] = valor;
    if (campo === 'titulo') GLR.completarTarefa(t);
    salvarTarefas();
    renderTudo();
  };
  window._tarefaSetCliente = (id, cid) => {
    const t = GLR.tarefas.find(x => x.id === id);
    if (!t) return;
    const c = GLR.clientes.find(x => String(x.id) === String(cid));
    t.cliente = c ? c.nome : 'Interno';
    t.clienteId = c ? c.id : null;
    salvarTarefas();
    renderTudo();
  };
  window._tarefaCompletarTodas = () => {
    let n = 0;
    GLR.tarefas.forEach(t => { if (GLR.completarTarefa(t)) n++; });
    if (n) salvarTarefas();
    renderTudo();
    if (n && GLR.avisar) GLR.avisar(`${n} tarefa${n !== 1 ? 's' : ''} com cliente e tipo preenchidos. Confira e troque no seletor se algum estiver errado.`, 'sucesso');
  };
  window._tarefaToggleConcluida = (id, marcado) => {
    window._tarefaSetCampo(id, 'status', marcado ? 'concluida' : 'pendente');
  };
  window._tarefaExcluir = async (id) => {
    if (!(await GLR.confirmar('Excluir esta tarefa?', { perigo: true }))) return;
    GLR.tarefas = GLR.tarefas.filter(x => x.id !== id);
    salvarTarefas();
    renderTudo();
  };
  window._tarefaAdicionar = async () => {
    const id = GLR.nextId(GLR.tarefas);
    GLR.tarefas.push({
      id,
      titulo: 'Nova tarefa', cliente: 'Interno', clienteId: null,
      responsavel: (await gestorDoLogin()) || filtroResp || '',
      status: 'pendente', prioridade: 'media',
      prazo: hoje, categoria: 'Interno', notas: '',
    });
    recemCriada = id;
    salvarTarefas();
    renderTudo();
    const campo = document.querySelector(`#tarefas-tbody tr[data-id="${id}"] input:not([type])`);
    if (campo) { campo.focus(); campo.select(); }
  };
  window._tarefaSemana = (delta) => { semanaOffset += delta; renderTudo(); };
  window._tarefaFiltrar = () => {
    filtroResp   = document.getElementById('tf-filter-resp').value;
    filtroStatus = document.getElementById('tf-filter-status').value;
    filtroCliente = document.getElementById('tf-filter-cliente').value;
    filtroTipo   = document.getElementById('tf-filter-tipo').value;
    renderTudo();
  };

  renderTudo();
});

// ---- Timeline de Ações (Global) ----
Router.register('timeline', (params, el) => {
  let filtroCliente = '';
  let filtroCategoria = '';

  function renderTimeline() {
    let acoes = [...GLR.acoes].sort((a,b) => new Date(b.data) - new Date(a.data));
    if (filtroCliente) acoes = acoes.filter(a => a.clienteId === parseInt(filtroCliente));
    if (filtroCategoria) acoes = acoes.filter(a => a.categoria === filtroCategoria);

    return acoes.map(a => {
      const c = GLR.clientes.find(cl => cl.id === a.clienteId);
      const cor = GLR.tipoAcaoColor[a.categoria] || 'var(--accent)';
      const icons = { Reunião:'🤝', Campanha:'📣', Otimização:'⚡', Precificação:'💲', Estratégia:'♟️', Análise:'🔍', Onboarding:'🚀', Relatório:'📄', Catálogo:'📂', NPS:'⭐', Interno:'🏠' };
      return `<div class="timeline-item">
        <div class="timeline-dot" style="background:color-mix(in srgb,${cor} 13%,transparent);color:${cor};">${icons[a.categoria] || '📌'}</div>
        <div class="timeline-content">
          <div class="timeline-header">
            <div>
              <span class="badge" style="background:color-mix(in srgb,${cor} 13%,transparent);color:${cor};">${a.categoria}</span>
              ${c ? `<span style="font-size:12px;color:var(--text-muted);margin-left:8px;">${c.nome}</span>` : ''}
            </div>
            <span class="badge ${a.status === 'concluida' ? 'status-crescimento' : 'status-ativo'}">${a.status === 'concluida' ? 'Concluída' : 'Em andamento'}</span>
          </div>
          <div style="font-size:13.5px;color:var(--text-primary);margin:8px 0;">${a.descricao}</div>
          <div class="timeline-meta">
            <span>${a.responsavel}</span>
            <span>${formatDate(a.data)}</span>
          </div>
        </div>
      </div>`;
    }).join('') || `<div class="empty-state"><div class="empty-state-icon">📭</div><div class="empty-state-title">Nenhuma ação encontrada</div></div>`;
  }

  const categorias = [...new Set(GLR.acoes.map(a => a.categoria))];

  el.innerHTML = `<div class="page">
    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:20px;flex-wrap:wrap;gap:12px;">
      <div style="font-size:13px;color:var(--text-muted);">${GLR.acoes.length} ações registradas</div>
      <button class="btn btn-primary" onclick="openModalNovaAcaoGlobal()">
        <svg width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>
        Registrar Ação
      </button>
    </div>

    <div class="filters">
      <select class="filter-select" id="tl-filter-cliente" onchange="filterTimeline()">
        <option value="">Todos os clientes</option>
        ${GLR.clientes.map(c => `<option value="${c.id}">${c.nome}</option>`).join('')}
      </select>
      <select class="filter-select" id="tl-filter-cat" onchange="filterTimeline()">
        <option value="">Todas as categorias</option>
        ${categorias.map(c => `<option value="${c}">${c}</option>`).join('')}
      </select>
    </div>

    <div id="timeline-list" class="timeline">${renderTimeline()}</div>
  </div>`;

  // cliente em foco (barra de cima): a timeline já abre só nas ações dele e o filtro de cliente vira o nome
  if (GLR.ctx?.ajustarSeletor?.(document.getElementById('tl-filter-cliente'), { cliente: true, semTodas: true, disparar: false })) {
    filtroCliente = document.getElementById('tl-filter-cliente').value;
    document.getElementById('timeline-list').innerHTML = renderTimeline();
  }

  window.filterTimeline = () => {
    filtroCliente = document.getElementById('tl-filter-cliente').value;
    filtroCategoria = document.getElementById('tl-filter-cat').value;
    document.getElementById('timeline-list').innerHTML = renderTimeline();
  };

  window.openModalNovaAcaoGlobal = () => openModalNovaAcao(GLR.clientes[0].id);
});

// ---- Score GLR ----
// ── Calcula Score automaticamente a partir dos dados reais ──────
function calcularScoreCliente(c) {
  let projecoes = [];
  let dres = [];
  try { projecoes = JSON.parse(localStorage.getItem('glr_projecoes') || '[]'); } catch(e) {}
  try { dres      = JSON.parse(localStorage.getItem('glr_dre')       || '[]'); } catch(e) {}

  const proj  = projecoes.find(p => parseInt(p.chave) === c.id);
  const plats = proj?.plataformas || [];
  const dd    = proj?.diasDecorridos || 1;
  const dm    = proj?.diasNoMes || 30;
  const calcP = base => base ? (parseFloat(base)/dd)*dm : 0;

  const fatProj    = plats.reduce((s,p) => s + calcP(p.fatBase), 0);
  const adsProj    = plats.reduce((s,p) => s + calcP(p.adsBase), 0);
  const vendasProj = plats.reduce((s,p) => s + calcP(p.vendasBase), 0);

  // DRE mais recente
  const dreC   = dres.filter(d => parseInt(d.clienteId) === c.id)
                     .sort((a,b) => b.ano!==a.ano ? b.ano-a.ano : b.mes-a.mes)[0];
  const fatDRE = parseFloat(dreC?.valores?.faturamento) || 0;
  const adsDRE = parseFloat(dreC?.valores?.ads)         || 0;
  const lucro  = dreC ? (() => {
    const v = dreC.valores;
    const fat = parseFloat(v.faturamento)||0;
    const custos = ['comissaoFrete','produtos','ads','imposto','juros','custoFixo','comissaoGLR']
                   .reduce((s,k) => s+(parseFloat(v[k])||0), 0);
    return fat - custos;
  })() : 0;
  const margemDRE = fatDRE > 0 ? (lucro / fatDRE) * 100 : null;

  // Tarefas do cliente
  const tarefas     = GLR.tarefas.filter(t => t.cliente === c.nome || String(t.clienteId) === String(c.id));
  const tConc       = tarefas.filter(t => t.status === 'concluida').length;
  const tTotal      = tarefas.length;
  const pctExecucao = tTotal > 0 ? (tConc / tTotal) * 100 : null;

  // ROAS = faturamento / ADS
  const fatRef = fatDRE || fatProj;
  const adsRef = adsDRE || adsProj;
  const roas   = adsRef > 0 ? fatRef / adsRef : null;
  const pctADS = fatRef > 0 ? (adsRef / fatRef) * 100 : null;

  // Conversão: vendas reais (DRE) vs projetadas
  const vendasDRE   = parseFloat(dreC?.valores?.produtosVendidos) || 0;
  const vendasRef   = vendasDRE || vendasProj;
  const pctConversao = vendasProj > 0 ? Math.min((vendasRef / vendasProj) * 100, 100) : null;

  // Crescimento
  const cresc = parseFloat(c.crescimento) || 0;

  // Perfil do cliente completo (organização)
  const camposPreenchidos = ['nome','gestor','responsavel','categoria','valorPorVenda','status']
                            .filter(k => k === 'valorPorVenda' ? GLR.comissao.temComissao(c) : c[k]).length;
  const pctOrganizacao = (camposPreenchidos / 6) * 100;

  // ── Pontuação por critério (0-100 cada) ─────────────────────
  function pts(valor, faixas) { // faixas: [{min, pts}] decrescente
    if (valor === null) return 50; // sem dados = nota média
    for (const f of faixas) { if (valor >= f.min) return f.pts; }
    return faixas[faixas.length-1].pts;
  }

  const scores = {
    Crescimento:   pts(cresc, [{min:20,pts:100},{min:10,pts:80},{min:5,pts:60},{min:0,pts:40},{min:-5,pts:20},{min:-Infinity,pts:0}]),
    Rentabilidade: roas !== null
      ? pts(roas, [{min:15,pts:100},{min:10,pts:85},{min:7,pts:70},{min:5,pts:55},{min:3,pts:35},{min:-Infinity,pts:15}])
      : pts(pctADS, [{min:0,pts:100},{min:5,pts:85},{min:10,pts:70},{min:15,pts:50},{min:20,pts:30},{min:-Infinity,pts:10}]),
    Execução:      pts(pctExecucao, [{min:90,pts:100},{min:75,pts:80},{min:60,pts:60},{min:40,pts:40},{min:20,pts:20},{min:-Infinity,pts:0}]),
    Conversão:     pts(pctConversao, [{min:95,pts:100},{min:80,pts:80},{min:65,pts:60},{min:50,pts:40},{min:30,pts:20},{min:-Infinity,pts:0}]),
    Precificação:  margemDRE !== null
      ? pts(margemDRE, [{min:30,pts:100},{min:20,pts:80},{min:10,pts:60},{min:5,pts:40},{min:0,pts:20},{min:-Infinity,pts:0}])
      : 50,
    Organização:   Math.round(pctOrganizacao),
  };

  // Pesos
  const pesos = { Crescimento:0.20, Rentabilidade:0.20, Execução:0.15, Conversão:0.15, Precificação:0.20, Organização:0.10 };
  const total = Math.round(Object.entries(scores).reduce((s,[k,v]) => s + v * pesos[k], 0));

  return {
    total,
    detalhes: scores,
    meta: { roas, pctADS, margemDRE, pctExecucao, pctConversao, cresc },
  };
}
// Exposição global para outros módulos (ex: pages-clientes.js)
window.calcularScoreCliente = calcularScoreCliente;

// ---- Helpers compartilhados ----
function openModalNovaTarefa(clienteId) {
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.innerHTML = `<div class="modal">
    <div class="modal-header">
      <div class="modal-title">Nova Tarefa</div>
      <button class="btn btn-ghost btn-sm" onclick="this.closest('.modal-overlay').remove()">✕</button>
    </div>
    <div class="form-group"><label class="form-label">Título *</label><input class="form-input" id="nt-titulo" placeholder="Descreva a tarefa..."></div>
    <div class="form-group"><label class="form-label">Cliente</label>
      <select class="form-select" id="nt-cliente">
        <option value="">Interno</option>
        ${GLR.clientes.map(c => `<option value="${c.id}" ${String(c.id) === String(clienteId ?? GLR.ctx?.cliente?.() ?? '') ? 'selected' : ''}>${glrEsc(c.nome)}</option>`).join('')}
      </select>
    </div>
    <div class="grid-2" style="gap:12px;">
      <div class="form-group"><label class="form-label">Responsável</label>
        <select class="form-select" id="nt-responsavel">${GLR.gestores.map(g=>`<option>${g.nome}</option>`).join('')}</select>
      </div>
      <div class="form-group"><label class="form-label">Prazo</label><input class="form-input" id="nt-prazo" type="date" value="${hojeISO()}"></div>
    </div>
    <div class="grid-2" style="gap:12px;">
      <div class="form-group"><label class="form-label">Prioridade</label>
        <select class="form-select" id="nt-prioridade"><option value="urgente">urgente</option><option value="alta">alta</option><option value="media" selected>media</option><option value="baixa">baixa</option></select>
      </div>
      <div class="form-group"><label class="form-label">Categoria</label>
        <select class="form-select" id="nt-categoria"><option>Reunião</option><option>Análise</option><option>Campanha</option><option>Relatório</option><option>Estratégia</option><option>Onboarding</option></select>
      </div>
    </div>
    <p id="nt-erro" style="color:var(--red);font-size:12px;margin:0 0 10px;display:none;">Preencha o título da tarefa.</p>
    <div style="display:flex;gap:10px;justify-content:flex-end;">
      <button class="btn btn-secondary" onclick="this.closest('.modal-overlay').remove()">Cancelar</button>
      <button class="btn btn-primary" onclick="_tarefaCriarDoModal()">Criar Tarefa</button>
    </div>
  </div>`;
  document.body.appendChild(overlay);
  overlay.addEventListener('click', e => { if (e.target === overlay) overlay.remove(); });
  setTimeout(() => document.getElementById('nt-titulo')?.focus(), 50);
  gestorDoLogin().then(nome => { const sel = document.getElementById('nt-responsavel'); if (nome && sel) sel.value = nome; });
}

window._tarefaCriarDoModal = () => {
  const titulo = document.getElementById('nt-titulo').value.trim();
  if (!titulo) { document.getElementById('nt-erro').style.display = 'block'; return; }
  const clienteId = document.getElementById('nt-cliente').value;
  const cliente = clienteId ? GLR.clientes.find(c => c.id === parseInt(clienteId)) : null;
  GLR.tarefas.push({
    id: GLR.nextId(GLR.tarefas),
    titulo,
    cliente: cliente ? cliente.nome : 'Interno',
    clienteId: cliente ? cliente.id : null,
    responsavel: document.getElementById('nt-responsavel').value,
    prazo: document.getElementById('nt-prazo').value,
    prioridade: document.getElementById('nt-prioridade').value,
    categoria: document.getElementById('nt-categoria').value,
    status: 'pendente',
    notas: '',
  });
  salvarTarefas();
  document.querySelector('.modal-overlay')?.remove();
  Router.resolve();
};
