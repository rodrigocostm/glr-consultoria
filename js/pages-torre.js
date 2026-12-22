// ============================================================
// GLR Consultoria — Torre de Controle (Gestor Operacional)
// ------------------------------------------------------------
// A operação numa tela: prazo dos chamados e fila de cada gestor técnico, clientes sem
// nenhuma ação há mais de 7 dias, lojas desconectadas e a qualidade dos agentes. Chamados
// e fila se atualizam a cada minuto; o histórico dos agentes, somado no banco por
// glr_torre_agentes (supabase-torre.sql), a cada 5 minutos. Só lê.
// ============================================================
const GLRTorre = (function () {
  const esc = v => (typeof window !== 'undefined' && window.glrEsc ? window.glrEsc(v) : String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`));
  const DIA = 864e5, PARADO_DIAS = 7, SEM_GESTOR = 'Sem gestor';
  const pl = (n, um, varios) => `${n} ${n === 1 ? um : varios}`, pct = v => (v == null ? '—' : `${Math.round(v)}%`);
  const MKT = { ml: 'Mercado Livre', shopee: 'Shopee', tiktok: 'TikTok Shop', amazon: 'Amazon', magalu: 'Magalu', shein: 'Shein' };
  const hojeBRT = agora => new Date(agora - 3 * 3600e3).toISOString().slice(0, 10);
  const primeiro = n => String(n || '').trim().split(/\s+/)[0].toLowerCase();
  const idsConta = c => [c.param_to_use?.shopId, c.param_to_use?.meliUserId, c.param_to_use?.amazon_account_id, c.param_to_use?.magalu_account_id, c.param_to_use?.shein_supplier_id, c.contaId, c.external_id].filter(v => v != null && v !== '').map(String);

  // Puro: quanto do que foi feito nas contas saiu sem ninguém apertar botão
  const autonomia = ags => { const s = ags.reduce((t, a) => t + Number(a.sozinho || 0), 0), p = ags.reduce((t, a) => t + Number(a.pessoa || 0), 0); return { sozinho: s, pessoa: p, pct: s + p ? s / (s + p) * 100 : null }; };

  // Puro: última ação de cada cliente, de qualquer origem (agente, equipe, chamado ou fila resolvida)
  function ultimasAcoes({ clientes, vinculos, agentes, acoes, chamados, fila, agora }) {
    const porConta = new Map(agentes.map(a => [String(a.conta_id), a])), ult = new Map(), porNome = new Map(clientes.map(c => [String(c.nome).toLowerCase(), String(c.id)])), hoje = hojeBRT(agora);
    const marca = (id, quando) => { const t = typeof quando === 'number' ? quando : Date.parse(quando); if (id != null && t <= agora && t > (ult.get(String(id)) || 0)) ult.set(String(id), t); };
    // registro da equipe guarda só o dia; data futura é agendamento, não ação feita
    for (const a of acoes) if (a.data && String(a.data).slice(0, 10) <= hoje) marca(a.clienteId ?? porNome.get(String(a.cliente || a.clienteNome || '').toLowerCase()), Date.parse(`${String(a.data).slice(0, 10)}T03:00:00Z`));
    for (const c of chamados) if (c.status === 'resolvido') marca(c.cliente_id, c.resolvido_em);
    for (const f of fila) if (f.status === 'resolvida' && f.fechada_por && f.fechada_por !== 'sistema') marca(f.cliente_id, f.fechada_em);
    return clientes.map(c => {
      const lojas = vinculos[String(c.id)] || []; let semAjuste = 0;
      for (const l of lojas) { const a = idsConta(l).map(i => porConta.get(i)).find(Boolean); if (a?.ultima) marca(c.id, a.ultima); if (!a?.ultima || agora - Date.parse(a.ultima) > PARADO_DIAS * DIA) semAjuste++; }
      const u = ult.get(String(c.id)) || null;
      return { id: String(c.id), nome: c.nome, gestorId: c.gestorId, ultima: u, dias: u ? Math.floor((agora - u) / DIA) : null, lojas: lojas.length, semAjuste };
    });
  }

  // Puro: uma linha por gestor com cliente na carteira, mais "Sem gestor" quando houver
  function porGestor({ gestores, clientes, chamados, fila, tarefas, ultimas, agora, Chamados }) {
    const hoje = hojeBRT(agora), ini = Date.parse(`${hoje}T03:00:00Z`), idG = c => (gestores.some(g => String(g.id) === String(c.gestorId)) ? String(c.gestorId) : ''), dono = new Map(clientes.map(c => [String(c.id), idG(c)]));
    const linhas = [...gestores.map(g => ({ id: String(g.id), nome: g.nome })), { id: '', nome: SEM_GESTOR }];
    return linhas.map(g => {
      const meus = clientes.filter(c => idG(c) === g.id), ch = chamados.filter(c => (dono.get(String(c.cliente_id)) ?? '') === g.id), r = Chamados.resumo(ch, agora);
      const fl = fila.filter(f => f.setor === 'tecnico' && (dono.get(String(f.cliente_id)) ?? '') === g.id);
      const ts = tarefas.filter(t => t.status !== 'concluida' && t.prazo && String(t.prazo).slice(0, 10) < hoje && (t.responsavel ? g.id && primeiro(t.responsavel) === primeiro(g.nome) : (dono.get(String(t.clienteId)) ?? '') === g.id));
      return { ...g, clientes: meus.length, sla: r.noPrazoPct, abertos: r.abertos, atrasados: r.atrasados, fila: fl.filter(f => f.status === 'aberta').length, topo: fl.filter(f => f.status === 'aberta' && f.topo).length,
        resolvidas: fl.filter(f => ['resolvida', 'descartada'].includes(f.status) && f.fechada_por !== 'sistema' && Date.parse(f.fechada_em) >= ini).length, tarefas: ts.length, parados: ultimas.filter(u => idG(u) === g.id && (u.dias == null || u.dias > PARADO_DIAS)).length };
    }).filter(l => l.clientes || l.atrasados || l.fila).sort((a, b) => !a.id - !b.id || b.atrasados - a.atrasados || b.clientes - a.clientes);
  }

  // ── leitura ──
  const st = { el: null, d: null, erro: null, timer: null, agEm: 0, todos: false };
  const ler = async q => { const { data, error } = await q; if (error) throw new Error(error.message); return data || []; };
  const doc = (k, d) => { try { return JSON.parse(localStorage.getItem(k) || 'null') ?? d; } catch (e) { return d; } };
  async function lerAgentes() {
    if (st.ags && Date.now() - st.agEm < 5 * 60e3) return st.ags;
    const [log, pareceres] = await Promise.all([ler(_sb.rpc('glr_torre_agentes', { p_dias: 30 })), ler(_sb.from('glr_acao_fila').select('agente,status,parecer').gte('criado_em', new Date(Date.now() - 30 * DIA).toISOString()).or('parecer.not.is.null,status.eq.erro').limit(1000))]);
    st.agEm = Date.now(); return (st.ags = { log, pareceres });
  }
  async function carregar() {
    const agora = Date.now(), d30 = new Date(agora - 30 * DIA).toISOString(), C = window.GLRChamados;
    const CF = 'cliente_id,setor,status,topo,fechada_em,fechada_por';
    const [vivos, fechados, abertas, feitas, ags, con] = await Promise.all([C.lerVivos(), ler(_sb.from('glr_chamados').select(C.CAMPOS).eq('status', 'resolvido').gte('resolvido_em', d30).limit(1000)),
      ler(_sb.from('glr_fila_excecoes').select(CF).eq('status', 'aberta').limit(1000)), ler(_sb.from('glr_fila_excecoes').select(CF).in('status', ['resolvida', 'descartada']).neq('fechada_por', 'sistema').gte('fechada_em', d30).order('fechada_em', { ascending: false }).limit(1000)),
      lerAgentes(), _sb.from('glr_sync_estado').select('cursor').eq('marketplace', 'sistema').eq('conta_id', 'conexoes').eq('recurso', 'todas').maybeSingle()]);
    if (con.error) throw new Error(con.error.message);
    const clientes = (GLR.clientes || []).filter(c => !GLR.clienteInativo(c)), vinculos = doc('glr_mc_vinculos', {}), chamados = [...vivos, ...fechados], fila = [...abertas, ...feitas];
    const ultimas = ultimasAcoes({ clientes, vinculos, agentes: ags.log, acoes: GLR.acoes || [], chamados, fila, agora });
    const donoConta = new Map(); for (const [cid, ls] of Object.entries(vinculos)) for (const l of ls || []) for (const i of idsConta(l)) donoConta.set(i, cid);
    const quedas = Object.values(con.data?.cursor?.contas || {}).filter(c => c.status && c.status !== 'ok').map(c => ({ ...c, cliente: clientes.find(x => String(x.id) === donoConta.get(String(c.id)))?.nome || null })).sort((a, b) => (a.status === 'ads') - (b.status === 'ads') || !a.cliente - !b.cliente);
    st.d = { agora, chamados, ultimas, quedas, ags, total: clientes.length, gestores: porGestor({ gestores: GLR.gestores || [], clientes, chamados, fila, tarefas: GLR.tarefas || [], ultimas, agora, Chamados: C }) };
  }

  // ── tela ──
  const kpi = (t, v, s, ruim) => `<div class="ct-kpi"><span class="ct-kpi-t">${t}</span><span class="ct-kpi-v ct-num ${ruim ? 'ct-neg' : ''}">${v}</span><span class="ct-kpi-s">${s}</span></div>`;
  const alerta = n => (n ? `<b class="ct-neg">${n}</b>` : '0');
  function html(d) {
    const r = window.GLRChamados.resumo(d.chamados, d.agora), au = autonomia(d.ags.log), parados = d.ultimas.filter(u => u.dias == null || u.dias > PARADO_DIAS).sort((a, b) => (b.dias ?? 999) - (a.dias ?? 999)), nome = id => (GLR.gestores || []).find(g => String(g.id) === String(id))?.nome || SEM_GESTOR;
    const soma = k => d.ags.log.reduce((s, a) => s + Number(a[k] || 0), 0), falhas = soma('falhas'), bom = soma('melhorou'), mau = soma('piorou'), caidas = d.quedas.filter(q => q.status !== 'ads'), certo = d.ags.pareceres.filter(p => p.parecer === 'certo').length, errado = d.ags.pareceres.filter(p => p.parecer === 'errado').length;
    const piores = d.ags.log.filter(a => Number(a.falhas) >= 5).sort((a, b) => b.falhas - a.falhas).slice(0, 5), mostra = st.todos ? parados : parados.slice(0, 12);
    return `<div class="ct tc"><div class="ct-kpis">
        ${kpi('Chamados atrasados', r.atrasados, `${pl(r.abertos, 'aberto', 'abertos')} agora`, r.atrasados)}
        ${kpi('Resolvidos no prazo', pct(r.noPrazoPct), r.resolvidos ? `de ${pl(r.resolvidos, 'chamado', 'chamados')} em 30 dias` : 'nenhum chamado resolvido em 30 dias')}
        ${kpi('Sem ação há mais de 7 dias', parados.length, `de ${pl(d.total, 'cliente ativo', 'clientes ativos')}`, parados.length)}
        ${kpi('Lojas desconectadas', caidas.length, `${pl(d.quedas.length - caidas.length, 'loja', 'lojas')} sem permissão de Ads`, caidas.length)}
        ${kpi('Execução autônoma', pct(au.pct), `${au.sozinho.toLocaleString('pt-BR')} ajustes sozinhos em 30 dias`)}
        ${kpi('Falhas dos agentes', falhas.toLocaleString('pt-BR'), 'tentativas recusadas em 30 dias')}</div>
      <section class="ct-card"><div class="ct-h"><h2>Por gestor</h2><span class="ct-sub">Atualizado às ${new Date(d.agora).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' })}, a cada minuto.</span></div>
        <div class="ag-rola"><table class="ag-tab tc-tab" data-todas-colunas><thead><tr><th scope="col">Gestor</th><th scope="col">Clientes</th><th scope="col">No prazo (30 dias)</th><th scope="col">Chamados abertos</th><th scope="col">Atrasados</th><th scope="col">Exceções na fila</th><th scope="col">Resolvidas hoje</th><th scope="col">Tarefas vencidas</th><th scope="col">Sem ação +7 dias</th></tr></thead><tbody>
        ${d.gestores.map(g => `<tr><th scope="row">${esc(g.nome)}</th><td>${g.clientes}</td><td>${pct(g.sla)}</td><td>${g.abertos}</td><td>${alerta(g.atrasados)}</td><td>${g.fila}${g.topo ? `<small>${g.topo} no topo</small>` : ''}</td><td>${g.resolvidas}</td><td>${alerta(g.tarefas)}</td><td>${alerta(g.parados)}</td></tr>`).join('')}</tbody></table></div>
        <div class="ag-bts"><button class="ct-bt" onclick="Router.navigate('chamados')">Abrir chamados</button><button class="ct-bt" onclick="Router.navigate('central')">Abrir a Fila Única</button></div></section>
      <div class="tc-duas"><section class="ct-card"><h2>Clientes sem ação há mais de 7 dias</h2><span class="ct-sub">Vale ajuste de agente, ação registrada pela equipe, chamado ou exceção resolvida.</span>
          <div class="tc-lista">${mostra.map(u => `<div class="tc-item"><span class="ch-tit"><b>${esc(u.nome)}</b><small>${esc(nome(u.gestorId))} · ${u.lojas ? pl(u.lojas, 'loja', 'lojas') : 'nenhuma loja vinculada'}</small></span><span class="ct-num">${u.dias == null ? 'nenhuma ação encontrada' : pl(u.dias, 'dia', 'dias')}</span><button class="ct-bt" onclick="GLRChamados.abrir({cliente:'${esc(u.id)}'})">Abrir chamado</button></div>`).join('') || '<div class="ct-ok">Todos os clientes tiveram ação na última semana.</div>'}</div>
          ${parados.length > 12 ? `<button class="ct-bt" onclick="GLRTorre.todos()">${st.todos ? 'Mostrar menos' : `Ver os ${parados.length}`}</button>` : ''}</section>
        <section class="ct-card"><h2>Integrações com problema</h2><div class="tc-lista">${d.quedas.map(q => `<div class="tc-item"><span class="ch-tit"><b>${esc(q.nome || q.id)}</b><small>${esc(MKT[q.mkt] || q.mkt)} · ${esc(q.cliente || 'sem cliente vinculado')}</small></span><span class="ct-chip ${q.status === 'ads' ? 'ct-c-ads' : 'ct-c-queda'}">${q.status === 'ads' ? 'Sem permissão de Ads' : 'Desconectada'}</span></div>`).join('') || '<div class="ct-ok">Todas as lojas conectadas.</div>'}</div>
          <button class="ct-bt" onclick="Router.navigate('painel-saude')">Abrir o Painel de Saúde</button></section></div>
      <section class="ct-card"><h2>Qualidade dos agentes</h2><p class="ct-sub">Dos ajustes de ADS já medidos em 30 dias, ${bom.toLocaleString('pt-BR')} melhoraram o resultado e ${mau.toLocaleString('pt-BR')} pioraram. A medição compara os dias seguintes com os anteriores e não separa o efeito da época do ano. ${certo + errado ? `Nas simulações revisadas, a equipe concordou com ${certo} de ${certo + errado}.` : 'Ninguém revisou ainda as simulações dos agentes novos.'}</p>
        ${piores.length ? `<div class="tc-lista">${piores.map(a => `<div class="tc-item"><span class="ch-tit"><b>${esc(GLR.nomeConta?.('', a.conta_id) || a.conta_id)}</b></span><span class="ct-num">${pl(Number(a.falhas), 'falha', 'falhas')}</span></div>`).join('')}</div>` : ''}
        <div class="ag-bts"><button class="ct-bt" onclick="Router.navigate('painel-agentes')">Abrir o Painel dos Agentes</button></div></section></div>`;
  }
  const vivo = () => st.el && document.body.contains(st.el);
  function render() {
    const r = vivo() && st.el.querySelector('#tc-root'); if (!r) return;
    r.innerHTML = st.erro && !st.d ? `<div class="ct-card">${GLR.estado('erro', { erro: st.erro, oque: 'a Torre de Controle' })}</div>` : st.d ? `${st.erro ? `<div class="ag-aviso">Não consegui atualizar agora. Os números são da última leitura. ${esc(st.erro)}</div>` : ''}${html(st.d)}` : '<div class="ct-card">Lendo a operação…</div>';
  }
  async function ciclo() {
    clearTimeout(st.timer); if (!vivo()) return;
    if (!document.hidden || !st.d) { try { await carregar(); st.erro = null; } catch (e) { st.erro = e.message || String(e); } render(); }
    clearTimeout(st.timer); if (vivo()) st.timer = setTimeout(ciclo, 60e3);
  }
  if (typeof Router !== 'undefined') Router.register('torre-controle', (params, el) => {
    st.el = el; el.innerHTML = '<div class="page"><header class="ch-head"><div><p>Prazo dos chamados, fila de cada gestor, clientes parados, integrações e qualidade dos agentes.</p></div></header><div id="tc-root"></div></div>';
    render(); GLR.quandoClientes(ciclo);
  });
  return { autonomia, ultimasAcoes, porGestor, todos: () => { st.todos = !st.todos; render(); } };
})();
if (typeof window !== 'undefined') window.GLRTorre = GLRTorre;
if (typeof module !== 'undefined') module.exports = GLRTorre;
