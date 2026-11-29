// ============================================================
// GLR Consultoria — Laboratório de conversão (Growth Engine, Fase 2)
// ------------------------------------------------------------
// Cadastro e acompanhamento de experimentos de conversão: uma mudança por vez
// num anúncio (foto, título, descrição, preço, cupom, kit, frete…), com
// hipótese, responsável e janela. A medição antes × depois é do Gerente de
// Conta (js/lab-conversao.js, todo dia de manhã) e usa a loja inteira como
// controle de sazonalidade; a conclusão é do gestor. Nada aqui muda o anúncio:
// a mudança é feita pela equipe no marketplace, como sempre.
// Tabela glr_growth_experimentos (supabase-growth-experimentos.sql).
// Aba Biblioteca: estratégias validadas na carteira, anônimas (js/inteligencia-coletiva.js).
// ============================================================
Router.register('laboratorio', (params, el) => {
  const h = t => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const R$ = v => v == null ? '<span class="lb-sd">sem dados</span>' : 'R$ ' + Math.round(v).toLocaleString('pt-BR');
  const n1 = v => v == null ? '—' : String(Math.round(v * 10) / 10).replace('.', ',');
  const pct = v => v == null ? '<span class="lb-sd">—</span>' : `<span class="${v > 0 ? 'lb-pos' : v < 0 ? 'lb-neg' : ''}">${v > 0 ? '+' : ''}${String(v).replace('.', ',')}%</span>`;
  const dataBR = d => d ? String(d).slice(0, 10).split('-').reverse().join('/') : '—';
  const hojeISO = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
  const maisDias = (d, n) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
  const lerJSON = (k, d) => { try { return JSON.parse(localStorage.getItem(k) || 'null') ?? d; } catch (e) { return d; } };
  const gravar = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
  const apagar = k => { try { localStorage.removeItem(k); } catch (e) {} };
  const L = GLRLab, K_NOVO = 'glr_lab_novo', K_SEL = 'glr_lab_sel';
  const FASES = { planejado: 'Planejado', rodando: 'Rodando', pronto: 'Pronto para concluir', concluido: 'Concluído', cancelado: 'Cancelado' };
  const sel = lerJSON(K_SEL, {});
  const st = { lista: [], carregando: true, erro: null, semTabela: false, filtro: sel.filtro || 'ativos', cli: sel.cli || '', abertos: new Set(),
    novo: lerJSON(K_NOVO, null), produtos: {}, salvando: false, aba: sel.aba === 'biblioteca' ? 'biblioteca' : 'experimentos', bib: null, classes: null };
  window._lbSt = st;
  const nomeCli = cid => (GLR.clientes || []).find(c => String(c.id) === String(cid))?.nome || 'Cliente';
  const nomeLoja = e => (typeof GLR.nomeConta === 'function' ? GLR.nomeConta(e.marketplace, e.conta_id) : '') || e.conta_id;
  const MKT = { ml: 'Mercado Livre', shopee: 'Shopee' };
  const gestorDe = cid => { const c = (GLR.clientes || []).find(x => String(x.id) === String(cid)); return (GLR.gestores || []).find(x => String(x.id) === String(c?.gestorId))?.nome || ''; };
  const quem = () => st.email || 'equipe';
  try { _sb.auth.getUser().then(r => { st.email = r?.data?.user?.email || null; }).catch(() => {}); } catch (e) {}

  async function carregar() {
    st.carregando = true; st.erro = null; render();
    const { data, error } = await _sb.from('glr_growth_experimentos').select('*').order('criado_em', { ascending: false }).limit(1000);
    if (error) { if (/does not exist|schema cache|42P01/i.test(error.message || '')) st.semTabela = true; else st.erro = error.message; }
    st.lista = data || []; st.carregando = false; render();
    if (st.novo?.cliente_id) carregarProdutos(st.novo.cliente_id);
  }
  async function carregarProdutos(cid) {
    if (!cid || st.produtos[cid]) return;
    st.produtos[cid] = { carregando: true }; render();
    const { data, error } = await _sb.from('glr_sync_estado').select('produtos:cursor->produtos').eq('marketplace', 'sistema').eq('recurso', 'growth').eq('conta_id', `cliente:${cid}`).maybeSingle();
    st.produtos[cid] = error ? { erro: error.message, lista: [] } : { lista: (data?.produtos || []).filter(p => p.mkt && p.conta && p.id) };
    render();
  }

  // Biblioteca de estratégias (js/inteligencia-coletiva.js, recalculada todo dia pelo Gerente)
  async function carregarBib() {
    if (st.bib) return;
    st.bib = { carregando: true }; render();
    const [b, g] = await Promise.all([
      _sb.from('glr_sync_estado').select('cursor').eq('marketplace', 'sistema').eq('recurso', 'biblioteca').eq('conta_id', 'carteira').maybeSingle(),
      _sb.from('glr_sync_estado').select('conta_id,classes:cursor->resumo->classes').eq('marketplace', 'sistema').eq('recurso', 'growth'),
    ]);
    st.bib = b.error ? { erro: b.error.message } : { dados: b.data?.cursor || null };
    st.classes = Object.fromEntries((g.data || []).map(r => [String(r.conta_id).replace(/^cliente:/, ''), r.classes || {}]));
    render();
  }
  const STATUS_BIB = { validada: 'Validada', mista: 'Resultado misto', nao_recomendada: 'Não recomendada', em_formacao: 'Em formação' };
  const FONTE = { laboratorio: 'Laboratório', ads: 'Agentes de ADS', central: 'Central de oportunidades' };
  function renderBib() {
    if (!st.bib || st.bib.carregando) return '<div class="card lb-vazio">Carregando a biblioteca…</div>';
    if (st.bib.erro) return `<div class="card">${GLR.estado('erro', { erro: st.bib.erro, oque: 'a biblioteca' })}</div>`;
    const d = st.bib.dados;
    if (!d || !(d.estrategias || []).length) return '<div class="card lb-vazio">A biblioteca ainda está vazia. Ela se monta sozinha com os experimentos concluídos, os ajustes de ADS medidos e as ações da Central com resultado comprovado.</div>';
    const ondeTestar = s => s.status !== 'validada' ? '' : (() => {
      const l = Object.entries(st.classes || {}).map(([cid, cl]) => ({ cid, n: (s.alvo || []).reduce((t, c) => t + (cl?.[c] || 0), 0) })).filter(x => x.n > 0 && (!foco() || x.cid === String(foco()))).sort((a, b) => b.n - a.n).slice(0, 6);
      return l.length ? `<p class="lb-onde"><b>Onde testar:</b> ${l.map(x => `${h(nomeCli(x.cid))} (${x.n} produto${x.n > 1 ? 's' : ''})`).join(' · ')}</p>` : '';
    })();
    return `<p class="lb-sub lb-bib-int">Agregado anônimo da carteira: só contagens, taxas e efeito em %, sem cliente, produto, custo ou fornecedor. Os números aparecem com resultado em pelo menos ${d.min_operacoes} operações. Atualizada em ${h(new Date(d.em).toLocaleDateString('pt-BR'))}.</p>
      <div class="lb-bib">${d.estrategias.map(s => `<div class="card lb-est lb-e-${h(s.status)}">
        <div class="lb-est-t"><b>${h(s.titulo)}</b><span class="lb-chip">${h(STATUS_BIB[s.status] || s.status)}</span></div>
        <small class="lb-sub">${h(FONTE[s.fonte] || s.fonte)} · ${s.n} teste(s)${s.operacoes != null ? ` em ${s.operacoes} operações` : ''}</small>
        ${s.taxa != null ? `<div class="lb-est-n"><div><span>Funcionou</span><b>${s.taxa}%</b><small>${s.funcionou} de ${s.funcionou + s.sem_efeito + s.piorou}</small></div><div><span>Efeito típico</span><b>${s.efeito_mediano != null ? pct(s.efeito_mediano) : '—'}</b><small>mediana</small></div><div><span>Piorou</span><b>${s.piorou}</b><small>${s.sem_efeito} sem efeito</small></div></div>` : ''}
        ${s.contexto ? `<p><b>Contexto.</b> ${h(s.contexto)}</p>` : ''}
        <p><b>Execução.</b> ${h(s.execucao)}</p>
        ${(s.aprendizados || []).length ? `<div><b>Aprendizados</b><ul>${s.aprendizados.map(a => `<li>${h(a)}</li>`).join('')}</ul></div>` : ''}
        ${ondeTestar(s)}
        <details><summary>Limitações</summary><ul>${(s.limitacoes || []).map(a => `<li>${h(a)}</li>`).join('')}</ul></details>
      </div>`).join('')}</div>`;
  }

  const foco = () => GLR.ctx?.cliente?.() || '';
  const visiveis = () => st.lista.filter(e => {
    const f = foco() || st.cli, fs = L.fase(e, hojeISO());
    return (!f || String(e.cliente_id) === String(f)) && (st.filtro === 'todos' || (st.filtro === 'ativos' ? ['planejado', 'rodando', 'pronto'].includes(fs) : fs === 'concluido'));
  });

  function formHTML() {
    const n = st.novo, opt = (v, r, a) => `<option value="${h(v)}" ${String(v) === String(a) ? 'selected' : ''}>${h(r)}</option>`;
    const clientes = (GLR.clientes || []).filter(c => c.status !== 'inativo').slice().sort((a, b) => String(a.nome).localeCompare(String(b.nome)));
    const P = st.produtos[n.cliente_id];
    const prods = (P?.lista || []).slice().sort((a, b) => (b.rec30 || 0) - (a.rec30 || 0));
    const chave = n.produto_id ? `${n.marketplace}:${n.conta_id}:${n.produto_id}` : '';
    return `<div class="card lb-form">
      <div class="lb-form-t"><b>Novo experimento</b><button class="lb-x" aria-label="Fechar" onclick="window._lbNovo(false)">×</button></div>
      <p class="lb-sub">Uma mudança por vez. A medição compara o mesmo número de dias antes e depois do início e desconta o movimento da loja inteira.</p>
      <div class="lb-campos">
        <label>Cliente<select onchange="window._lbCampo('cliente_id', this.value)"><option value="">Escolha</option>${clientes.map(c => opt(c.id, c.nome, n.cliente_id)).join('')}</select></label>
        <label class="lb-largo">Anúncio${n.produto_nome && !prods.length ? `<input value="${h(n.produto_nome)}" disabled>` : `<select onchange="window._lbProduto(this.value)" ${!n.cliente_id ? 'disabled' : ''}><option value="">${!n.cliente_id ? 'Escolha o cliente' : P?.carregando ? 'Carregando…' : prods.length ? 'Escolha o anúncio' : 'Nenhum produto monitorado'}</option>${prods.map(p => opt(`${p.mkt}:${p.conta}:${p.id}`, `${String(p.n || p.id).slice(0, 70)} · ${p.loja || p.conta} · ${MKT[p.mkt] || p.mkt}`, chave)).join('')}</select>`}</label>
        <label>Mudança<select onchange="window._lbCampo('mudanca', this.value)">${Object.entries(L.MUDANCAS).map(([k, r]) => opt(k, r, n.mudanca || 'foto')).join('')}</select></label>
        <label>Início<input type="date" value="${h(n.inicio || hojeISO())}" onchange="window._lbCampo('inicio', this.value)"></label>
        <label>Duração<select onchange="window._lbCampo('dias', this.value)">${[7, 14, 21, 28].map(d => opt(d, `${d} dias`, n.dias || 14)).join('')}</select></label>
        <label>Responsável<input value="${h(n.responsavel ?? gestorDe(n.cliente_id))}" onchange="window._lbCampo('responsavel', this.value)"></label>
        <label class="lb-todo">Hipótese<textarea rows="2" placeholder="Ex.: trocar a foto principal por uma com o produto em uso aumenta a conversão." onchange="window._lbCampo('hipotese', this.value)">${h(n.hipotese || '')}</textarea></label>
      </div>
      <div class="lb-acoes"><button class="btn btn-primary btn-sm" ${st.salvando ? 'disabled' : ''} onclick="window._lbCriar()">Cadastrar experimento</button>
        <span class="lb-sub">Faça a mudança no marketplace no dia do início. Este cadastro não altera o anúncio.</span></div>
    </div>`;
  }

  function tabela(m) {
    const a = m.antes, d = m.depois || {}, v = m.variacao || {};
    const pd = (l, k) => l && l[k] != null && l.dias ? l[k] / l.dias : null;
    const linha = (rot, va, vd, vv) => `<tr><td>${rot}</td><td>${va}</td><td>${vd}</td><td>${vv}</td></tr>`;
    return `<table class="lb-tab"><thead><tr><th></th><th>Antes <small>${dataBR(a.ini)}–${dataBR(a.fim)}</small></th><th>Depois <small>${dataBR(d.ini)}–${dataBR(d.fim)}</small></th><th>Variação</th></tr></thead><tbody>
      ${linha('Visitas/dia', n1(pd(a, 'visitas')), n1(pd(d, 'visitas')), pct(v.visitas))}
      ${linha('Conversão', a.conversao != null ? n1(a.conversao) + '%' : '—', d.conversao != null ? n1(d.conversao) + '%' : '—', pct(v.conversao))}
      ${linha('Unidades/dia', n1(pd(a, 'unidades')), n1(pd(d, 'unidades')), pct(v.unidades))}
      ${linha('Faturamento/dia', R$(pd(a, 'faturamento')), R$(pd(d, 'faturamento')), pct(v.faturamento))}
      ${linha('Lucro estimado/dia', R$(pd(a, 'lucro')), R$(pd(d, 'lucro')), pct(v.lucro))}
      ${linha('Preço médio', R$(a.preco_medio), R$(d.preco_medio), pct(v.preco))}
      ${linha('Loja inteira (faturamento/dia)', R$(pd(a, 'loja_faturamento')), R$(pd(d, 'loja_faturamento')), pct(v.loja_faturamento))}
      <tr class="lb-aj"><td>Faturamento ajustado pela loja</td><td></td><td></td><td>${pct(v.ajustada)}</td></tr>
    </tbody></table>`;
  }

  function linhaHTML(e) {
    const fs = L.fase(e, hojeISO()), J = L.janelas(e), m = e.medicao, aberto = st.abertos.has(e.id);
    const diaN = fs === 'rodando' ? Math.round((Date.parse(`${hojeISO()}T12:00:00Z`) - Date.parse(`${e.inicio}T12:00:00Z`)) / 864e5) + 1 : null;
    const faseTxt = fs === 'concluido' ? `Concluído: ${L.CONCLUSOES[e.conclusao] || '—'}` : fs === 'rodando' ? `Rodando · dia ${diaN} de ${J.dias}` : FASES[fs];
    return `<div class="lb-linha${aberto ? ' aberta' : ''}">
      <button class="lb-cab" aria-expanded="${aberto}" onclick="window._lbAbrir('${h(e.id)}')">
        <span class="lb-tit"><b>${h(e.produto_nome || e.produto_id)}</b><small>${h(nomeCli(e.cliente_id))} · ${h(nomeLoja(e))} · ${h(MKT[e.marketplace] || e.marketplace)}</small></span>
        <span class="lb-chip">${h(L.MUDANCAS[e.mudanca] || e.mudanca)}</span>
        <span class="lb-num">${m?.variacao ? pct(m.metrica === 'conversao' ? m.variacao.conversao : m.variacao.ajustada ?? m.variacao.faturamento) : '<span class="lb-sd">—</span>'}</span>
        <span class="lb-fase lb-f-${fs}${e.conclusao ? ' lb-c-' + h(e.conclusao) : ''}">${h(faseTxt)}</span>
      </button>
      ${aberto ? `<div class="lb-det">
        <p><b>Hipótese.</b> ${h(e.hipotese)}</p>
        <p class="lb-sub">Responsável: ${h(e.responsavel || '—')} · ${dataBR(e.inicio)} a ${dataBR(e.fim)} (${J.dias} dias) · antes: ${dataBR(J.antes.ini)} a ${dataBR(J.antes.fim)}</p>
        ${m ? `${tabela(m)}
          ${(m.interferencias || []).length ? `<div class="lb-aviso lb-int"><b>Interferências</b><ul>${m.interferencias.map(x => `<li>${h(x)}</li>`).join('')}</ul></div>` : ''}
          ${(m.avisos || []).length ? `<div class="lb-aviso"><ul>${m.avisos.map(x => `<li>${h(x)}</li>`).join('')}</ul></div>` : ''}
          <p class="lb-sug">${m.sugestao ? `<b>Sugestão: ${h(L.CONCLUSOES[m.sugestao])}.</b> ` : ''}${h(m.motivo || '')} <span class="lb-sub">Medido em ${h(new Date(m.em).toLocaleDateString('pt-BR'))}. Comparação observacional, sem prova de causalidade.</span></p>`
        : `<p class="lb-sub">${fs === 'planejado' ? 'A medição começa no dia seguinte ao início.' : 'A medição sai na próxima rodada do Gerente de Conta (todo dia de manhã).'}</p>`}
        ${fs === 'concluido' ? `<div class="lb-concl"><p><b>Conclusão:</b> ${h(L.CONCLUSOES[e.conclusao] || '—')}</p>${e.aprendizado ? `<p><b>Aprendizado:</b> ${h(e.aprendizado)}</p>` : ''}${e.proxima_acao ? `<p><b>Próxima ação:</b> ${h(e.proxima_acao)}</p>` : ''}</div>`
        : fs !== 'cancelado' ? `<div class="lb-acoes">
            ${fs === 'pronto' || m?.completo ? `<button class="btn btn-primary btn-sm" onclick="window._lbConcluir('${h(e.id)}')">Concluir</button>` : ''}
            <button class="btn btn-secondary btn-sm" onclick="window._lbCancelar('${h(e.id)}')">Cancelar experimento</button></div>` : ''}
        ${(e.historico || []).length ? `<details class="lb-hist"><summary>Histórico (${e.historico.length})</summary><ul>${e.historico.slice().reverse().map(x => `<li>${h(new Date(x.em).toLocaleString('pt-BR'))} · ${h(x.por || 'equipe')}: ${h(x.acao)}${x.nota ? ` — ${h(x.nota)}` : ''}</li>`).join('')}</ul></details>` : ''}
      </div>` : ''}
    </div>`;
  }

  function render() {
    if (window._lbSt !== st) return;
    const root = el.querySelector('#lb-root'); if (!root) return;
    if (st.semTabela) { root.innerHTML = '<div class="card lb-aviso">A tabela do laboratório ainda não foi criada no banco (supabase-growth-experimentos.sql).</div>'; return; }
    if (st.carregando && !st.lista.length) { root.innerHTML = '<div class="card lb-vazio">Carregando os experimentos…</div>'; return; }
    if (st.erro) { root.innerHTML = `<div class="card">${GLR.estado('erro', { erro: st.erro, oque: 'os experimentos' })}</div>`; return; }
    const hoje = hojeISO(), todos = st.lista, fases = todos.map(e => L.fase(e, hoje));
    const conta = f => fases.filter(x => x === f).length, concl = todos.filter(e => e.status === 'concluido');
    const lista = visiveis();
    const clientes = [...new Map(todos.map(e => [String(e.cliente_id), nomeCli(e.cliente_id)])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
    const abas = `<div class="lb-abas lb-abas-top" role="tablist">${[['experimentos', 'Experimentos'], ['biblioteca', 'Biblioteca de estratégias']].map(([k, r]) => `<button role="tab" aria-selected="${st.aba === k}" class="${st.aba === k ? 'sel' : ''}" onclick="window._lbAba('${k}')">${r}</button>`).join('')}</div>`;
    if (st.aba === 'biblioteca') { root.innerHTML = abas + renderBib(); return; }
    root.innerHTML = `${abas}
      ${st.novo ? formHTML() : ''}
      <div class="card lb-resumo">
        <div><span>Rodando</span><b>${conta('rodando')}</b><small>${conta('planejado')} planejado(s)</small></div>
        <div><span>Prontos para concluir</span><b>${conta('pronto')}</b><small>janela fechada</small></div>
        <div><span>Concluídos</span><b>${concl.length}</b><small>${concl.filter(e => e.conclusao === 'funcionou').length} funcionaram</small></div>
      </div>
      <div class="lb-filtros">
        <div class="lb-abas" role="tablist">${[['ativos', 'Em andamento'], ['concluidos', 'Concluídos'], ['todos', 'Todos']].map(([k, r]) => `<button role="tab" aria-selected="${st.filtro === k}" class="${st.filtro === k ? 'sel' : ''}" onclick="window._lbFiltro('filtro','${k}')">${r}</button>`).join('')}</div>
        ${!foco() && clientes.length > 1 ? `<label class="lb-sel">Cliente<select onchange="window._lbFiltro('cli', this.value)"><option value="">Todos</option>${clientes.map(([id, n]) => `<option value="${h(id)}" ${id === String(st.cli) ? 'selected' : ''}>${h(n)}</option>`).join('')}</select></label>` : ''}
      </div>
      <div class="card lb-lista">${lista.length ? lista.map(linhaHTML).join('') : `<div class="lb-vazio">${todos.length ? 'Nenhum experimento com estes filtros.' : 'Nenhum experimento ainda. Cadastre o primeiro: escolha um anúncio com muita visita e pouca conversão e teste uma mudança por vez.'}</div>`}</div>`;
  }

  const salvarNovo = () => gravar(K_NOVO, st.novo);
  window._lbNovo = abrir => { st.novo = abrir ? { inicio: hojeISO(), dias: 14, mudanca: 'foto', cliente_id: foco() || st.cli || '' } : null; abrir ? salvarNovo() : apagar(K_NOVO); render(); if (st.novo?.cliente_id) carregarProdutos(st.novo.cliente_id); };
  window._lbCampo = (k, v) => { st.novo[k] = v; if (k === 'cliente_id') { Object.assign(st.novo, { produto_id: null, produto_nome: null, marketplace: null, conta_id: null, responsavel: undefined }); carregarProdutos(v); } salvarNovo(); render(); };
  window._lbProduto = v => {
    const [mkt, conta, ...resto] = String(v).split(':'), id = resto.join(':');
    const p = (st.produtos[st.novo.cliente_id]?.lista || []).find(x => x.mkt === mkt && String(x.conta) === conta && String(x.id) === id);
    Object.assign(st.novo, { marketplace: mkt || null, conta_id: conta || null, produto_id: id || null, produto_nome: p?.n || null }); salvarNovo(); render();
  };
  window._lbCriar = async () => {
    const n = st.novo;
    if (!n.cliente_id || !n.produto_id || !n.marketplace || !n.conta_id) return GLR.avisar('Escolha o cliente e o anúncio.', 'erro');
    if (!String(n.hipotese || '').trim()) return GLR.avisar('Escreva a hipótese: o que você espera que mude e por quê.', 'erro');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(n.inicio || '')) return GLR.avisar('Data de início inválida.', 'erro');
    const fim = maisDias(n.inicio, (parseInt(n.dias) || 14) - 1);
    const conflito = st.lista.find(e => e.status !== 'cancelado' && e.produto_id === String(n.produto_id) && e.conta_id === String(n.conta_id) && e.inicio <= fim && e.fim >= maisDias(n.inicio, -(parseInt(n.dias) || 14)));
    if (conflito && !(await GLR.confirmar(`Já existe um teste neste anúncio no período (${L.MUDANCAS[conflito.mudanca]}, ${dataBR(conflito.inicio)}). Os dois ficarão inconclusivos. Cadastrar mesmo assim?`))) return;
    const linha = { cliente_id: String(n.cliente_id), marketplace: n.marketplace, conta_id: String(n.conta_id), produto_id: String(n.produto_id), produto_nome: n.produto_nome || null, op_id: n.op_id || null,
      mudanca: n.mudanca || 'foto', hipotese: String(n.hipotese).trim(), responsavel: (n.responsavel ?? gestorDe(n.cliente_id)) || null, inicio: n.inicio, fim, status: 'ativo',
      historico: [{ em: new Date().toISOString(), por: quem(), acao: 'cadastrado' }] };
    st.salvando = true; render();
    const { data, error } = await _sb.from('glr_growth_experimentos').insert(linha).select('*').single();
    st.salvando = false;
    if (error) { GLR.avisar('Não consegui salvar: ' + error.message, 'erro'); render(); return; }
    st.lista.unshift(data); st.novo = null; apagar(K_NOVO); st.abertos.add(data.id); st.filtro = 'ativos';
    GLR.avisar('Experimento cadastrado.', 'sucesso'); render();
  };
  async function atualizar(e, patch, acao, nota) {
    const historico = [...(e.historico || []), { em: new Date().toISOString(), por: quem(), acao, nota: nota || null }];
    const { error } = await _sb.from('glr_growth_experimentos').update({ ...patch, historico, atualizado_em: new Date().toISOString() }).eq('id', e.id);
    if (error) { GLR.avisar('Não consegui salvar: ' + error.message, 'erro'); return false; }
    Object.assign(e, patch, { historico }); render(); return true;
  }
  window._lbConcluir = async id => {
    const e = st.lista.find(x => x.id === id); if (!e) return;
    const sug = e.medicao?.sugestao;
    const opcoes = Object.entries(L.CONCLUSOES).map(([k, r]) => `${k === 'funcionou' ? 1 : k === 'sem_efeito' ? 2 : k === 'piorou' ? 3 : 4} = ${r}`).join(', ');
    const num = { 1: 'funcionou', 2: 'sem_efeito', 3: 'piorou', 4: 'inconclusivo' };
    const atual = { funcionou: '1', sem_efeito: '2', piorou: '3', inconclusivo: '4' }[sug] || '';
    const r = await GLR.perguntar(`Conclusão (${opcoes})${sug ? ` — sugestão: ${L.CONCLUSOES[sug]}` : ''}`, { valor: atual }); if (r === null) return;
    const conclusao = num[String(r).trim()]; if (!conclusao) return GLR.avisar('Responda com 1, 2, 3 ou 4.', 'erro');
    if (conclusao !== 'inconclusivo' && (e.medicao?.interferencias || []).length && !(await GLR.confirmar('Houve interferência durante o teste. Concluir mesmo assim como resultado válido?'))) return;
    const aprendizado = await GLR.perguntar('O que aprendemos? (vai para a biblioteca de estratégias, sem nome de cliente)', { valor: '' }); if (aprendizado === null) return;
    const proxima = await GLR.perguntar('Próxima ação', { valor: conclusao === 'funcionou' ? 'Manter a mudança e testar em anúncios parecidos.' : conclusao === 'piorou' ? 'Voltar ao que era antes.' : '' }); if (proxima === null) return;
    if (await atualizar(e, { status: 'concluido', conclusao, aprendizado: aprendizado || null, proxima_acao: proxima || null }, `concluído: ${L.CONCLUSOES[conclusao]}`)) GLR.avisar('Experimento concluído.', 'sucesso');
  };
  window._lbCancelar = async id => {
    const e = st.lista.find(x => x.id === id); if (!e) return;
    if (!(await GLR.confirmar('Cancelar este experimento? Ele sai da medição e fica no histórico.'))) return;
    const nota = await GLR.perguntar('Motivo (opcional)', { valor: '' }); if (nota === null) return;
    await atualizar(e, { status: 'cancelado' }, 'cancelado', nota);
  };
  window._lbAbrir = id => { st.abertos.has(id) ? st.abertos.delete(id) : st.abertos.add(id); render(); };
  window._lbFiltro = (k, v) => { st[k] = v; gravar(K_SEL, { filtro: st.filtro, cli: st.cli, aba: st.aba }); render(); };
  window._lbAba = k => { st.aba = k; gravar(K_SEL, { filtro: st.filtro, cli: st.cli, aba: st.aba }); render(); if (k === 'biblioteca') carregarBib(); };

  el.innerHTML = `<div class="page lb">
    <header class="lb-head"><div><h1>Laboratório de conversão</h1><p>Teste uma mudança por vez no anúncio e veja o antes × depois, descontando o movimento da loja.</p></div>
      <div class="lb-head-b"><button class="btn btn-secondary btn-sm" onclick="window._lbRecarregar()">Atualizar</button><button class="btn btn-primary btn-sm" onclick="window._lbNovo(true)">Novo experimento</button></div></header>
    <div id="lb-root"></div>
  </div>
  <style>
    .lb-head{display:flex;justify-content:space-between;gap:16px;flex-wrap:wrap;align-items:flex-end;margin-bottom:14px}
    .lb-head h1{margin:0;font-size:22px;font-weight:650;letter-spacing:-.02em} .lb-head p{margin:4px 0 0;font-size:13px;color:var(--text-secondary)} .lb-head-b{display:flex;gap:8px}
    .lb-resumo{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:4px;padding:14px 18px;margin-bottom:12px}
    .lb-resumo div{display:flex;flex-direction:column;gap:3px;padding:4px 12px;border-left:1px solid var(--border)} .lb-resumo div:first-child{border-left:none;padding-left:0}
    .lb-resumo span{font-size:12.5px;color:var(--text-secondary)} .lb-resumo b{font-size:20px;font-variant-numeric:tabular-nums} .lb-resumo small{font-size:11.5px;color:var(--text-muted)}
    .lb-filtros{display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:flex-end;margin-bottom:10px}
    .lb-abas{display:inline-flex;gap:2px;padding:3px;border-radius:10px;background:var(--bg-secondary,rgba(0,0,0,.04))}
    .lb-abas button{border:none;background:none;font:inherit;font-size:13px;padding:6px 12px;border-radius:8px;cursor:pointer;color:var(--text-secondary)}
    .lb-abas button.sel{background:var(--bg-card);color:var(--text);box-shadow:0 1px 2px rgba(0,0,0,.08)}
    .lb-sel{display:flex;flex-direction:column;gap:4px;font-size:12px;color:var(--text-secondary)}
    .lb-form{padding:14px 16px;margin-bottom:12px} .lb-form-t{display:flex;justify-content:space-between;align-items:center;font-size:14px}
    .lb-x{border:1px solid var(--border);background:none;border-radius:8px;width:28px;height:28px;cursor:pointer;color:var(--text-muted)}
    .lb-campos{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px;margin:10px 0}
    .lb-campos label{display:flex;flex-direction:column;gap:4px;font-size:12px;color:var(--text-secondary)} .lb-largo{grid-column:span 2} .lb-todo{grid-column:1/-1}
    .lb-campos textarea{font:inherit;font-size:13px;padding:8px 10px;border:1px solid var(--border);border-radius:8px;background:var(--bg-card);color:var(--text);resize:vertical}
    .lb-lista{padding:0;overflow:hidden} .lb-linha{border-bottom:1px solid var(--border)} .lb-linha:last-child{border-bottom:none}
    .lb-cab{width:100%;display:grid;grid-template-columns:minmax(0,1fr) 110px 80px 190px;gap:10px;align-items:center;border:none;background:none;font:inherit;color:inherit;text-align:left;padding:10px 14px;cursor:pointer}
    .lb-cab:hover{background:color-mix(in srgb,var(--accent) 5%,transparent)} .lb-cab:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}
    .lb-tit{display:flex;flex-direction:column;min-width:0} .lb-tit b{font-weight:600;font-size:13.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap} .lb-tit small{font-size:12px;color:var(--text-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .lb-chip{font-size:11.5px;padding:2px 8px;border-radius:999px;background:color-mix(in srgb,var(--accent) 10%,transparent);color:var(--text-secondary);text-align:center}
    .lb-num{font-size:13px;text-align:right;font-variant-numeric:tabular-nums} .lb-fase{font-size:12px;color:var(--text-secondary)}
    .lb-f-rodando{color:var(--accent);font-weight:600} .lb-f-pronto{color:#b45309;font-weight:600} .lb-c-funcionou{color:#1f9d74;font-weight:600} .lb-c-piorou{color:var(--red)}
    .lb-pos{color:#1f9d74} .lb-neg{color:var(--red)} .lb-sd{color:var(--text-muted);font-size:12px}
    .lb-det{padding:2px 14px 14px;font-size:13px;line-height:1.5} .lb-det p{margin:6px 0} .lb-sub{font-size:12px;color:var(--text-muted)}
    .lb-tab{width:100%;max-width:720px;border-collapse:collapse;font-size:12.5px;margin:8px 0;font-variant-numeric:tabular-nums}
    .lb-tab th{font-size:11.5px;font-weight:600;color:var(--text-secondary);text-align:right;padding:6px 8px;border-bottom:1px solid var(--border)} .lb-tab th:first-child,.lb-tab td:first-child{text-align:left}
    .lb-tab th small{display:block;font-weight:400;color:var(--text-muted)} .lb-tab td{padding:6px 8px;border-bottom:1px solid var(--border);text-align:right} .lb-aj td{font-weight:600}
    .lb-aviso{padding:8px 12px;border-radius:10px;background:color-mix(in srgb,#d9a400 12%,transparent);font-size:12.5px;margin:8px 0} .lb-aviso ul{margin:2px 0;padding-left:18px}
    .lb-int{background:color-mix(in srgb,var(--red) 10%,transparent)}
    .lb-sug{padding:8px 10px;border-radius:10px;background:color-mix(in srgb,var(--accent) 6%,transparent)}
    .lb-acoes{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:10px} .lb-hist ul{margin:4px 0;padding-left:18px;color:var(--text-secondary)}
    .lb-abas-top{margin-bottom:12px} .lb-bib-int{margin:0 0 10px}
    .lb-bib{display:grid;grid-template-columns:repeat(auto-fill,minmax(320px,1fr));gap:12px}
    .lb-est{padding:14px 16px;font-size:13px;line-height:1.5} .lb-est p{margin:6px 0} .lb-est ul{margin:4px 0;padding-left:18px;color:var(--text-secondary)}
    .lb-est-t{display:flex;justify-content:space-between;gap:8px;align-items:flex-start} .lb-est-t b{font-size:14px}
    .lb-e-validada .lb-chip{background:color-mix(in srgb,#1f9d74 14%,transparent)} .lb-e-nao_recomendada .lb-chip{background:color-mix(in srgb,var(--red) 12%,transparent)}
    .lb-est-n{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin:10px 0} .lb-est-n div{display:flex;flex-direction:column;padding:6px 8px;border:1px solid var(--border);border-radius:10px}
    .lb-est-n span,.lb-est-n small{font-size:11.5px;color:var(--text-muted)} .lb-est-n b{font-size:15px;font-variant-numeric:tabular-nums}
    .lb-onde{padding:6px 10px;border-radius:10px;background:color-mix(in srgb,var(--accent) 6%,transparent)}
    .lb-vazio{padding:22px;text-align:center;color:var(--text-secondary);font-size:13px}
    @media (max-width:760px){.lb-cab{grid-template-columns:minmax(0,1fr) auto}.lb-cab .lb-chip,.lb-cab .lb-num{display:none}.lb-largo{grid-column:auto}}
  </style>`;
  window._lbRecarregar = () => { st.produtos = {}; st.bib = null; carregar(); if (st.aba === 'biblioteca') carregarBib(); };
  GLR.quandoClientes(() => render());
  carregar();
  if (st.aba === 'biblioteca') carregarBib();
});
