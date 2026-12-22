// ============================================================
// GLR Consultoria — Navegação
// ------------------------------------------------------------
// O menu tinha 36 telas em 7 seções sempre abertas. Aqui ele é remontado nas
// mesmas 8 seções do menu do topo (Hoje, Vendas, ADS e preços…), que abrem uma
// de cada vez (fica aberta a da tela atual), e ganha a busca rápida ⌘K / Ctrl+K
// para pular para qualquer tela ou cliente. Os botões originais do index.html
// são reaproveitados (ícone, badge, onclick) — só mudam de lugar.
// O portal do cliente monta o próprio menu (pages-portal.js) e não passa por aqui.
// Versão interna no computador: os mesmos grupos viram um menu no topo, no estilo
// UpSeller (abas curtas que abrem um painel com colunas = grupos). O menu lateral
// continua no HTML (celular, busca ⌘K, breadcrumb) e volta sozinho no portal.
// ============================================================
(function () {
  // Agrupado por tipo de trabalho, grupos curtos (2–8 telas). No menu lateral
  // (celular) cada grupo vira um subtítulo dentro da sua seção do TOPO.
  const GRUPOS = [
    { id: 'hoje', titulo: 'Hoje', paginas: ['central', 'dashboard', 'torre-controle', 'painel-executivo', 'decisoes', 'oportunidades', 'laboratorio', 'vendometro', 'score-operacao', 'plano-acao', 'tarefas', 'chamados'] },
    { id: 'vendas', titulo: 'Vendas e metas', paginas: ['vendas', 'meu-analitico', 'projecao', 'meta-diaria', 'data-combinada', 'datas-especiais'] },
    { id: 'ads', titulo: 'ADS e promoções', paginas: ['agente', 'painel-agentes', 'agente-ml', 'promocoes', 'afiliados'] },
    { id: 'precos', titulo: 'Preço e concorrência', paginas: ['precos', 'calculadora', 'preco-lote', 'concorrencia', 'conversao-ml', 'anuncios-amazon', 'mercado-tiops'] },
    { id: 'anuncios', titulo: 'Anúncios e produtos', paginas: ['anuncios', 'copiar-anuncios', 'prazo-despacho', 'produtos', 'fotos', 'agente-fotos', 'expansao', 'fabrica-lote', 'fabrica'] },
    { id: 'saude', titulo: 'Saúde das contas', paginas: ['estoque-margem', 'atendimento', 'qualidade-anuncios', 'rastreamento'] },
    { id: 'clientes', titulo: 'Clientes', paginas: ['clientes', 'dossie', 'gestores', 'onboarding', 'retencao', 'rentabilidade', 'portal-admin'] },
    { id: 'relatorios', titulo: 'Relatórios', paginas: ['relatorios', 'relatorio-semanal', 'timeline'] },
    { id: 'financeiro', titulo: 'Financeiro', paginas: ['financeiro', 'vendas-prejuizo', 'dre', 'conciliacao'] },
    { id: 'comercial', titulo: 'Comercial', paginas: ['leads', 'blog'] },
    { id: 'sistema', titulo: 'Sistema', paginas: ['sistema'] },
  ];
  // Menu do topo (só equipe, telas largas): cada aba junta 1–2 grupos acima, e cada
  // grupo vira uma coluna do painel. Uma tela nova sem grupo cai em "Mais" (Sistema).
  const TOPO = [
    { id: 'hoje', titulo: 'Hoje', grupos: ['hoje'] },
    { id: 'vendas', titulo: 'Vendas', grupos: ['vendas', 'relatorios'] },
    { id: 'ads', titulo: 'ADS e preços', grupos: ['ads', 'precos'] },
    { id: 'anuncios', titulo: 'Anúncios', grupos: ['anuncios', 'saude'] },
    { id: 'clientes', titulo: 'Clientes', grupos: ['clientes', 'comercial'] },
    { id: 'financeiro', titulo: 'Financeiro', grupos: ['financeiro'] },
    { id: 'mais', titulo: 'Mais', grupos: ['sistema'] },
  ];
  // ── Menu do dia a dia: 18 telas ──
  // As outras não sumiram: ficam como abas de família no topo da tela principal, na busca ⌘K,
  // no endereço de sempre e em "Ver todas as telas". ESCONDIDAS são módulos ainda sem uso.
  const FAMILIAS = [
    { principal: 'central', irmas: ['torre-controle', 'score-operacao', 'oportunidades'] },
    { principal: 'dashboard', irmas: ['painel-executivo', 'vendometro'] },
    { principal: 'decisoes', irmas: [] },
    { principal: 'tarefas', irmas: ['chamados', 'plano-acao'] },
    { principal: 'vendas', irmas: ['meu-analitico', 'projecao', 'meta-diaria', 'data-combinada', 'datas-especiais'] },
    { principal: 'agente', irmas: ['painel-agentes', 'agente-ml'] },
    { principal: 'promocoes', irmas: ['afiliados'] },
    { principal: 'precos', irmas: ['calculadora', 'preco-lote', 'concorrencia', 'conversao-ml', 'anuncios-amazon', 'mercado-tiops'] },
    { principal: 'anuncios', irmas: ['copiar-anuncios', 'prazo-despacho', 'qualidade-anuncios', 'expansao', 'rastreamento'] },
    { principal: 'produtos', irmas: [] },
    { principal: 'fabrica-lote', irmas: ['fabrica', 'fotos', 'agente-fotos'] },
    { principal: 'estoque-margem', irmas: [] },
    { principal: 'atendimento', irmas: [] },
    { principal: 'clientes', irmas: ['dossie', 'gestores', 'onboarding', 'retencao', 'rentabilidade', 'portal-admin'] },
    { principal: 'relatorio-semanal', irmas: ['relatorios', 'timeline'] },
    { principal: 'financeiro', irmas: ['vendas-prejuizo', 'dre', 'conciliacao', 'financeiro-socios'] },
    { principal: 'leads', irmas: ['blog'] },
    { principal: 'sistema', irmas: [] },
  ];
  const ESCONDIDAS = ['laboratorio', 'playbook-glr'];
  // O que cada cargo vê no menu (o cargo vem da tela Gestores). Sem cargo reconhecido: as 18.
  // É só organização do menu: não muda permissão, e a busca ⌘K continua achando tudo.
  const CARGOS = {
    dono: { nome: 'Dono', testa: /\b(dono|dona|s[óo]ci[oa]|diretor|diretora|propriet[áa]ri[oa]|ceo)\b/i, telas: ['painel-executivo', 'dashboard', 'torre-controle', 'central', 'decisoes', 'tarefas', 'vendas', 'agente', 'clientes', 'relatorio-semanal', 'financeiro', 'leads', 'sistema'] },
    operacional: { nome: 'Gestor Operacional', testa: /operacional|opera[çc][õo]es|coordena/i, telas: ['torre-controle', 'central', 'chamados', 'decisoes', 'tarefas', 'dashboard', 'vendas', 'agente', 'estoque-margem', 'atendimento', 'clientes', 'relatorio-semanal', 'sistema'] },
    criador: { nome: 'Criador de Anúncios', testa: /criador|cria[çc][ãa]o|an[úu]ncio|designer|cadastro/i, telas: ['tarefas', 'fabrica-lote', 'anuncios', 'produtos', 'precos'] },
    comercial: { nome: 'Comercial e CS', testa: /comercial|\bcs\b|sucesso|vendedor|relacionamento|atendimento/i, telas: ['dossie', 'chamados', 'clientes', 'relatorio-semanal', 'leads', 'tarefas', 'vendas', 'dashboard'] },
    tecnico: { nome: 'Gestor Técnico', testa: /t[ée]cnic|gestora?\b|analista/i, telas: ['central', 'chamados', 'decisoes', 'tarefas', 'vendas', 'agente', 'promocoes', 'precos', 'anuncios', 'produtos', 'estoque-margem', 'atendimento', 'clientes'] },
  };
  const CHAVE_COMPLETO = 'glr_menu_completo';
  const cargoDe = texto => Object.keys(CARGOS).find(k => CARGOS[k].testa.test(String(texto || ''))) || null;
  function meuCargo() {
    const email = String(window._glrEmailEquipe || '').trim().toLowerCase();
    if (!email || typeof GLR === 'undefined') return null;
    const eu = (GLR.gestores || []).filter(g => [g.email, g.loginEmail].some(e => String(e || '').trim().toLowerCase() === email));
    return eu.length === 1 ? cargoDe(eu[0].cargo) : null;
  }
  const menuCompleto = () => { try { return localStorage.getItem(CHAVE_COMPLETO) === '1'; } catch (e) { return false; } };
  const familiaDe = p => FAMILIAS.find(f => f.principal === p || f.irmas.includes(p));
  // Fica no menu? Tela nova que ainda não entrou em família nenhuma aparece, para não sumir sem querer.
  function noMenu(p, cargo = meuCargo(), completo = menuCompleto()) {
    if (ESCONDIDAS.includes(p)) return false;
    if (completo) return true;
    const f = familiaDe(p);
    if (!f) return true;
    return cargo ? CARGOS[cargo].telas.includes(p) : f.principal === p;
  }
  const paginaAtual = () => (location.hash.replace('#', '') || 'dashboard').split('?')[0];
  const grupoDe = p => (GRUPOS.find(g => g.paginas.includes(p)) || {}).id;
  const abaDe = p => { const g = grupoDe(p); return g && (TOPO.find(t => t.grupos.includes(g)) || {}).id; };
  const ic = d => `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
  const ICONES = {
    hoje: ic('<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>'),
    vendas: ic('<path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/>'),
    ads: ic('<path d="M3 11v2a1 1 0 0 0 1 1h2l5 4V6L6 10H4a1 1 0 0 0-1 1z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.5 5.5a9 9 0 0 1 0 13"/>'),
    anuncios: ic('<path d="M21 8l-9-5-9 5 9 5 9-5z"/><path d="M3 8v8l9 5 9-5V8"/><path d="M12 13v8"/>'),
    clientes: ic('<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7"/><path d="M18 14.5a6.5 6.5 0 0 1 3.5 5.5"/>'),
    financeiro: ic('<rect x="2.5" y="5" width="19" height="14" rx="2.5"/><path d="M2.5 10h19"/><path d="M6.5 15h4"/>'),
    ia: ic('<path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/>'),
    mais: ic('<circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/>'),
  };
  const chevron = '<svg class="nav-grupo-seta" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><path d="M9 6l6 6-6 6"/></svg>';

  function montar() {
    const sidebar = document.getElementById('sidebar') || document.querySelector('.sidebar');
    if (!sidebar || sidebar.dataset.navMontado || window._portalConfig) return;
    const secoes = [...sidebar.querySelectorAll('.sidebar-section')];
    if (!secoes.length) return;
    const botoes = new Map();
    secoes.forEach(s => s.querySelectorAll('.nav-item[data-page]').forEach(b => botoes.set(b.dataset.page, b)));
    if (!botoes.size) return;
    const secs = new Map();
    for (const g of GRUPOS) {
      const itens = g.paginas.map(p => botoes.get(p)).filter(Boolean);
      if (g.id === 'sistema') for (const [p, b] of botoes) if (!GRUPOS.some(x => x.paginas.includes(p))) itens.push(b); // tela nova sem grupo
      if (!itens.length) continue;
      const sec = document.createElement('div');
      sec.className = 'sidebar-section nav-grupo aberto';
      sec.dataset.grupo = g.id;
      sec.innerHTML = `<div class="sidebar-section-title nav-grupo-tit"><span>${g.titulo}</span></div><div class="nav-grupo-itens"></div>`;
      const caixa = sec.querySelector('.nav-grupo-itens');
      itens.forEach(b => caixa.appendChild(b));
      secs.set(g.id, sec);
    }
    // As mesmas 8 abas do menu do topo viram seções que abrem uma de cada vez
    // (fica aberta a da tela atual). Dentro, os grupos aparecem como subtítulos.
    const frag = document.createDocumentFragment();
    const abaAtual = abaDe(paginaAtual()) || 'hoje';
    for (const t of TOPO) {
      const grupos = t.grupos.map(id => secs.get(id)).filter(Boolean);
      if (!grupos.length) continue;
      const aberta = t.id === abaAtual;
      const aba = document.createElement('div');
      aba.className = 'nav-aba' + (aberta ? ' aberta' : '');
      aba.dataset.topo = t.id;
      aba.innerHTML = `<button type="button" class="nav-aba-tit" aria-expanded="${aberta}"><span class="nav-aba-ico" aria-hidden="true">${ICONES[t.id] || ''}</span><span class="nav-aba-nome">${t.titulo}</span><small class="nav-aba-n"></small>${chevron}</button><div class="nav-aba-corpo"></div>`;
      const corpo = aba.querySelector('.nav-aba-corpo');
      grupos.forEach(g => corpo.appendChild(g));
      aba.querySelector('.nav-aba-tit').addEventListener('click', () => alternar(t.id));
      frag.appendChild(aba);
    }
    secoes[0].parentNode.insertBefore(frag, secoes[0]);
    secoes.forEach(s => s.remove());
    montarVidro(sidebar);
    contarAbas(sidebar);
    sidebar.dataset.navMontado = '1';
  }

  // Celular: o menu vira um painel de vidro flutuante (estilo "Barra lateral V5
  // Vidraçada"): topo com a logo, busca, rótulos pequenos (Principal / Gestão),
  // uma seção aberta por vez e o botão de recolher. O visual fica só no CSS de
  // #sidebar.nav-vidro dentro do @media (max-width: 900px); no computador nada muda.
  const ROTULOS = { hoje: 'Principal', clientes: 'Gestão' };
  function montarVidro(sb) {
    sb.classList.add('nav-vidro');
    const topo = document.createElement('div');
    topo.className = 'nav-vidro-topo';
    topo.innerHTML = '<img src="/img/brand/glr-consultoria-white.svg" alt="GLR Consultoria" width="78" height="35">'
      + '<span class="nav-vidro-ws">Centro de operações</span>'
      + '<button type="button" class="nav-vidro-fechar" aria-label="Recolher menu"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M15 6l-6 6 6 6"/></svg></button>';
    const busca = document.createElement('button');
    busca.type = 'button';
    busca.className = 'nav-vidro-busca';
    busca.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg><span>Buscar telas e clientes</span>';
    const primeira = sb.querySelector('.nav-aba');
    if (!primeira) return;
    primeira.before(topo, busca);
    for (const [id, txt] of Object.entries(ROTULOS)) {
      const r = document.createElement('div');
      r.className = 'nav-rotulo'; r.textContent = txt;
      sb.querySelector(`.nav-aba[data-topo="${id}"]`)?.before(r);
    }
    topo.querySelector('.nav-vidro-fechar').addEventListener('click', () => fecharMenuCelular(true));
    busca.addEventListener('click', () => { fecharMenuCelular(); abrirPaleta(); });
  }

  // Abre a seção (aba do topo, ou a que tem o grupo pedido) e fecha as outras.
  function alternar(id, forcar) {
    const tid = TOPO.some(t => t.id === id) ? id : (TOPO.find(t => t.grupos.includes(id)) || {}).id;
    const aba = tid && document.querySelector(`#sidebar .nav-aba[data-topo="${tid}"]`);
    if (!aba) return;
    const abrir = forcar ?? !aba.classList.contains('aberta');
    document.querySelectorAll('#sidebar .nav-aba').forEach(a => {
      const on = a === aba ? abrir : (abrir ? false : a.classList.contains('aberta'));
      a.classList.toggle('aberta', on);
      a.querySelector('.nav-aba-tit')?.setAttribute('aria-expanded', String(on));
    });
  }
  // número de telas visíveis por seção; some a seção vazia e o subtítulo quando só sobra um grupo
  function contarAbas(sb) {
    sb.querySelectorAll('.nav-aba').forEach(a => {
      const grupos = [...a.querySelectorAll('.nav-grupo')].filter(g => !g.classList.contains('so-casa'));
      const n = a.querySelectorAll('.nav-item[data-page]:not(.na-casa):not(.fora-menu)').length;
      a.classList.toggle('vazia', !n);
      a.classList.toggle('um-grupo', grupos.length <= 1);
      const el = a.querySelector('.nav-aba-n'); if (el) el.textContent = n;
    });
  }

  // ── Busca rápida ⌘K / Ctrl+K ──
  let paleta = null, selecionado = 0, opcoes = [];
  const semAcento = t => String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const esc = t => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  function todasOpcoes() {
    const telas = [...document.querySelectorAll('#sidebar .nav-item[data-page], .sidebar .nav-item[data-page]')].filter(b => !ESCONDIDAS.includes(b.dataset.page) && (getComputedStyle(b).display !== 'none' || b.closest('.nav-grupo')))
      .map(b => ({ tipo: 'Tela', nome: b.textContent.replace(/\s+/g, ' ').trim(), grupo: b.closest('.nav-grupo')?.querySelector('.nav-grupo-tit span')?.textContent || '', ir: () => Router.navigate(b.dataset.page) }));
    const G = typeof GLR !== 'undefined' ? GLR : {};
    // cliente também acha pelo responsável ou pela categoria (como a busca antiga do topo)
    const clientes = (G.clientes || []).map(c => ({ tipo: 'Cliente', nome: c.nome, extra: [c.responsavel, c.categoria, c.gestor].filter(Boolean).join(' '), grupo: [c.categoria, c.gestor].filter(Boolean).join(' · ') || 'Perfil do cliente', ir: () => Router.navigate('cliente-perfil', { id: c.id }) }));
    const tarefas = (G.tarefas || []).map(t => ({ tipo: 'Tarefa', nome: t.titulo, extra: t.cliente, grupo: [t.cliente, t.prazo && typeof formatDate === 'function' ? formatDate(t.prazo) : ''].filter(Boolean).join(' · '), ir: () => Router.navigate('tarefas') }));
    return [...telas, ...clientes, ...tarefas];
  }
  const ORDEM = { Tela: 0, Cliente: 1, Tarefa: 2 };
  function filtrar(q) {
    const t = semAcento(q).trim();
    const base = todasOpcoes();
    if (!t) return base.filter(o => o.tipo === 'Tela').slice(0, 12);
    // 0 = nome começa com o termo, 1 = nome contém, 2 = só responsável/categoria/cliente da tarefa contém
    const achados = base.map(o => { const i = semAcento(o.nome).indexOf(t); return { o, s: i === 0 ? 0 : i > 0 ? 1 : semAcento(o.extra).includes(t) ? 2 : -1 }; })
      .filter(x => x.s >= 0).sort((a, b) => a.s - b.s || ORDEM[a.o.tipo] - ORDEM[b.o.tipo]);
    let nTarefas = 0; // no máximo 4 tarefas, para não esconder telas e clientes
    return achados.filter(x => x.o.tipo !== 'Tarefa' || ++nTarefas <= 4).slice(0, 14).map(x => x.o);
  }
  function desenhar() {
    const lista = paleta.querySelector('.cmdk-lista');
    lista.innerHTML = opcoes.length ? opcoes.map((o, i) => `<button type="button" class="cmdk-op ${i === selecionado ? 'on' : ''}" data-i="${i}"><span class="cmdk-tipo">${o.tipo}</span><b>${esc(o.nome)}</b><small>${esc(o.grupo)}</small></button>`).join('')
      : '<div class="cmdk-vazio">Nada encontrado</div>';
    lista.querySelector('.cmdk-op.on')?.scrollIntoView({ block: 'nearest' });
  }
  let voltarFoco = null;
  function abrirPaleta(inicial) {
    if (window._portalConfig) return;
    voltarFoco = document.activeElement;
    if (!paleta) {
      paleta = document.createElement('div');
      paleta.className = 'cmdk';
      paleta.innerHTML = `<div class="cmdk-caixa" role="dialog" aria-modal="true" aria-label="Buscar"><input id="cmdk-input" class="cmdk-input" placeholder="Buscar tela, cliente ou tarefa…" autocomplete="off" aria-label="Buscar tela, cliente ou tarefa"><div class="cmdk-lista"></div><div class="cmdk-rodape"><span>↑↓ escolher</span><span>Enter abrir</span><span>Esc fechar</span></div></div>`;
      document.body.appendChild(paleta);
      paleta.addEventListener('mousedown', e => { if (e.target === paleta) fecharPaleta(); });
      paleta.querySelector('.cmdk-lista').addEventListener('click', e => { const b = e.target.closest('.cmdk-op'); if (b) escolher(+b.dataset.i); });
      const inp = paleta.querySelector('input');
      inp.addEventListener('input', () => { selecionado = 0; opcoes = filtrar(inp.value); desenhar(); });
      inp.addEventListener('keydown', e => {
        if (e.key === 'ArrowDown') { e.preventDefault(); selecionado = Math.min(opcoes.length - 1, selecionado + 1); desenhar(); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); selecionado = Math.max(0, selecionado - 1); desenhar(); }
        else if (e.key === 'Enter') { e.preventDefault(); escolher(selecionado); }
        else if (e.key === 'Escape') fecharPaleta();
      });
    }
    const inp = paleta.querySelector('input');
    inp.value = typeof inicial === 'string' ? inicial : ''; selecionado = 0; opcoes = filtrar(inp.value);
    paleta.classList.add('on'); desenhar();
    inp.focus(); // na hora: quem já começou a digitar no botão da busca não perde letras
    try { inp.setSelectionRange(inp.value.length, inp.value.length); } catch (e) {}
  }
  function fecharPaleta() {
    if (!paleta?.classList.contains('on')) return;
    paleta.classList.remove('on');
    try { voltarFoco?.focus?.(); } catch (e) {}
  }
  // Botão de busca do topo (aparece também no celular): abre a paleta; digitar com ele focado já começa a busca
  function ligarBotaoBusca() {
    const bt = document.getElementById('global-search');
    if (!bt || bt.dataset.ligado) return;
    bt.dataset.ligado = '1';
    const mac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || '');
    const kbd = bt.querySelector('.search-box-kbd'); if (kbd && !mac) kbd.textContent = 'Ctrl K';
    bt.addEventListener('click', () => abrirPaleta());
    bt.addEventListener('keydown', e => { if (e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey && e.key !== ' ') { e.preventDefault(); abrirPaleta(e.key); } });
    if (window._portalConfig) bt.hidden = true;
  }
  function escolher(i) { const o = opcoes[i]; if (!o) return; voltarFoco = null; fecharPaleta(); o.ir(); }
  // ── Cliente em foco (GLR.ctx, em data.js): um seletor na barra de cima ──
  function montarSeletorCliente() {
    if (document.getElementById('ctx-cliente') || window._portalConfig) return;
    const titulos = document.querySelector('.header-titulos');
    if (!titulos || typeof GLR === 'undefined' || !GLR.ctx) return;
    const box = document.createElement('label');
    box.className = 'ctx-box';
    box.title = 'Cliente em foco — as telas abrem direto nas contas dele';
    box.innerHTML = '<span class="ctx-rot">Cliente</span><select id="ctx-cliente" class="ctx-sel" aria-label="Cliente em foco"><option value="">Todos os clientes</option></select>';
    titulos.after(box);
    const sel = box.querySelector('select');
    const preencher = () => {
      if (window._portalConfig) { box.remove(); return; }
      const atual = GLR.ctx.cliente();
      const cls = (GLR.clientes || []).slice().sort((a, b) => String(a.nome).localeCompare(String(b.nome), 'pt-BR'));
      sel.innerHTML = '<option value="">Todos os clientes</option>' + cls.map(c => `<option value="${esc(c.id)}">${esc(c.nome)}</option>`).join('');
      sel.value = cls.some(c => String(c.id) === atual) ? atual : '';
      box.classList.toggle('on', !!sel.value);
    };
    sel.addEventListener('change', () => { box.classList.toggle('on', !!sel.value); GLR.ctx.definir(sel.value); });
    window.addEventListener('glr:cliente', e => { if (sel.value !== e.detail.id) { sel.value = e.detail.id; box.classList.toggle('on', !!sel.value); } });
    if (GLR.quandoClientes) GLR.quandoClientes(preencher); else preencher();
    setTimeout(preencher, 4000); // clientes podem chegar depois (sincronização)
  }

  // contador da Caixa de decisões no menu (a tela avisa quando carrega/resolve)
  window.addEventListener('glr:decisoes', e => { const b = document.getElementById('badge-decisoes'); if (!b) return; const n = e.detail?.n || 0; b.textContent = n > 99 ? '99+' : n; b.style.display = n ? '' : 'none'; desenharTopo(); });

  // ── Menu em 2 modos ──
  // Carteira (sem cliente em foco): os grupos de sempre.
  // Cliente (com foco): no topo, as seções da Casa do cliente; as telas que já
  // vivem dentro da Casa somem dos grupos, e abrir uma delas pelo endereço antigo
  // (#agente, #financeiro…) leva para a aba certa do perfil (ver Router.resolve).
  function casaDe(pagina, params) {
    // tela unida (ex.: Preços com abas ML/Shopee): vale a aba pedida, ou a primeira
    const un = typeof Router !== 'undefined' && Router.unidas?.[pagina];
    if (un) return casaDe(un.includes(params?.aba) ? params.aba : un[0]);
    const abas = window.GLR_PERFIL_ABAS || [];
    for (const a of abas) for (const s of a.subs) if (s.rota === pagina) return { aba: a.id, sub: s.id };
    return null;
  }
  function nomeCliente(id) { const c = ((typeof GLR !== 'undefined' && GLR.clientes) || []).find(x => String(x.id) === String(id)); return c ? c.nome : 'Cliente'; }
  function atualizarModo() {
    const sb = document.getElementById('sidebar');
    if (!sb || !sb.dataset.navMontado || window._portalConfig) return;
    const foco = (typeof GLR !== 'undefined' && GLR.ctx?.cliente?.()) || '';
    const abas = window.GLR_PERFIL_ABAS || [];
    sb.classList.toggle('modo-cliente', !!foco);
    let box = document.getElementById('nav-cliente');
    if (!foco || !abas.length) { box?.remove(); }
    else {
      if (!box) {
        box = document.createElement('div');
        box.id = 'nav-cliente'; box.className = 'sidebar-section nav-cliente';
        (sb.querySelector('.nav-rotulo') || sb.querySelector('.nav-aba'))?.before(box); // logo depois da busca, antes de "Principal"
      }
      const p = Router.currentPage === 'cliente-perfil' ? (Router.currentParams || {}) : {};
      const naCasa = p.id != null && String(p.id) === foco;
      box.innerHTML = `<div class="nav-cliente-topo"><span class="nav-cliente-nome" title="${esc(nomeCliente(foco))}">${esc(nomeCliente(foco))}</span><button type="button" class="nav-cliente-sair" data-sair>Carteira</button></div>`
        + abas.map(a => `<button type="button" class="nav-item nav-casa${naCasa && (p.aba || 'visao') === a.id ? ' active' : ''}" data-aba="${a.id}" data-ini="${esc(a.nome.charAt(0))}" title="${esc(a.nome)}">${esc(a.nome)}</button>`).join('');
      box.querySelector('[data-sair]').onclick = () => { GLR.ctx.definir(''); };
      box.querySelectorAll('[data-aba]').forEach(b => { b.onclick = () => Router.navigate('cliente-perfil', { id: foco, aba: b.dataset.aba }); });
    }
    // esconde dos grupos o que já está dentro da Casa (e o grupo que ficar vazio)
    const cargo = meuCargo(), completo = menuCompleto();
    sb.querySelectorAll('.nav-grupo').forEach(g => {
      const itens = [...g.querySelectorAll('.nav-item[data-page]')];
      let vis = 0;
      itens.forEach(b => { const dentro = !!foco && !!casaDe(b.dataset.page); const fora = !noMenu(b.dataset.page, cargo, completo); b.classList.toggle('na-casa', dentro); b.classList.toggle('fora-menu', fora); if (!dentro && !fora) vis++; });
      g.classList.toggle('so-casa', !vis);
    });
    contarAbas(sb);
    desenharTopo();
    desenharFamilia();
    desenharVerTodas(sb);
  }

  // Botão "Ver todas as telas" (vale para este aparelho) no fim do menu do celular e na conta, no topo
  const textoVerTodas = () => menuCompleto() ? 'Voltar ao menu enxuto' : 'Ver todas as telas';
  function alternarCompleto() {
    try { localStorage.setItem(CHAVE_COMPLETO, menuCompleto() ? '0' : '1'); } catch (e) {}
    atualizarModo();
  }
  function desenharVerTodas(sb) {
    let bt = sb.querySelector('.nav-todas');
    if (!bt) {
      const abas = sb.querySelectorAll('.nav-aba'), ultima = abas[abas.length - 1];
      if (!ultima) return;
      bt = document.createElement('button'); bt.type = 'button'; bt.className = 'nav-todas';
      bt.addEventListener('click', alternarCompleto);
      ultima.after(bt);
    }
    bt.textContent = textoVerTodas();
  }
  // Abas da família: as telas parecidas, logo acima do conteúdo da tela aberta
  function desenharFamilia() {
    const main = document.getElementById('page-content');
    if (!main) return;
    const p = (typeof Router !== 'undefined' && Router.currentPage) || paginaAtual(), f = window._portalConfig ? null : familiaDe(p);
    const nomes = new Map([...document.querySelectorAll('#sidebar .nav-item[data-page]')].filter(b => !b.hidden && b.style.display !== 'none').map(b => [b.dataset.page, textoBotao(b)]));
    const telas = f ? [f.principal, ...f.irmas].filter(x => nomes.has(x)) : [];
    let nav = document.getElementById('nav-familia');
    if (telas.length < 2) { nav?.remove(); return; }
    if (!nav) {
      nav = document.createElement('nav'); nav.id = 'nav-familia'; nav.className = 'nav-familia'; nav.setAttribute('aria-label', 'Telas relacionadas');
      nav.addEventListener('click', e => { const b = e.target.closest('[data-ir]'); if (b) Router.navigate(b.dataset.ir); });
      main.before(nav);
    }
    nav.innerHTML = telas.map(x => `<button type="button" class="nav-familia-bt${x === p ? ' on' : ''}" data-ir="${esc(x)}"${x === p ? ' aria-current="page"' : ''}>${esc(nomes.get(x))}</button>`).join('');
  }

  // ── Menu do topo (versão interna, estilo UpSeller) ──
  // Abas curtas no topo; cada uma abre um painel com colunas (um grupo por coluna).
  // Lê os mesmos botões do menu lateral (que segue no HTML, escondido no computador),
  // então permissões, telas novas, badge e o modo Cliente valem igual nos dois.
  const textoBotao = b => [...b.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join(' ').replace(/\s+/g, ' ').trim();
  let topoFechar = 0;
  function abaTopo(id, titulo, ativa, colunas, extra) {
    return `<div class="topnav-aba${ativa ? ' ativa' : ''}${extra ? ' ' + extra : ''}" data-topo="${id}"><button type="button" class="topnav-aba-bt" aria-haspopup="true" aria-expanded="false">${titulo}</button><div class="topnav-painel" role="menu">${colunas}</div></div>`;
  }
  function desenharTopo() {
    const bar = document.getElementById('topnav'), sb = document.getElementById('sidebar');
    if (!bar || !sb) return;
    const atual = (typeof Router !== 'undefined' && Router.currentPage) || paginaAtual();
    const botoes = new Map();
    sb.querySelectorAll('.nav-grupo .nav-item[data-page]').forEach(b => { if (!b.hidden && b.style.display !== 'none') botoes.set(b.dataset.page, b); });
    let html = '';
    // modo Cliente: primeira aba com as seções da Casa do cliente em foco
    const foco = (typeof GLR !== 'undefined' && GLR.ctx?.cliente?.()) || '';
    const casa = window.GLR_PERFIL_ABAS || [];
    if (foco && casa.length) {
      const p = typeof Router !== 'undefined' && Router.currentPage === 'cliente-perfil' ? (Router.currentParams || {}) : {};
      const naCasa = p.id != null && String(p.id) === foco;
      html += abaTopo('casa', `<span class="topnav-ponto"></span>${esc(nomeCliente(foco))}`, naCasa,
        `<div class="topnav-col"><div class="topnav-col-tit">Casa do cliente</div>${casa.map(a => `<button type="button" class="topnav-item${naCasa && (p.aba || 'visao') === a.id ? ' on' : ''}" data-aba="${esc(a.id)}" role="menuitem">${esc(a.nome)}</button>`).join('')}<button type="button" class="topnav-item topnav-sair" data-sair role="menuitem">Voltar para a carteira</button></div>`, 'topnav-aba-cliente');
    }
    for (const t of TOPO) {
      let temAtual = false;
      const cols = t.grupos.map(gid => {
        const g = GRUPOS.find(x => x.id === gid);
        if (!g) return '';
        const pags = [...g.paginas];
        if (gid === 'sistema') for (const pg of botoes.keys()) if (!GRUPOS.some(x => x.paginas.includes(pg))) pags.push(pg); // tela nova sem grupo
        const itens = pags.map(pg => botoes.get(pg)).filter(b => b && !b.classList.contains('na-casa') && !b.classList.contains('fora-menu'));
        if (!itens.length) return '';
        return `<div class="topnav-col"><div class="topnav-col-tit">${esc(g.titulo)}</div>${itens.map(b => {
          const on = b.dataset.page === atual; if (on) temAtual = true;
          const bd = b.querySelector('.nav-badge'); const n = bd && bd.style.display !== 'none' && bd.textContent.trim();
          return `<button type="button" class="topnav-item${on ? ' on' : ''}" data-page="${esc(b.dataset.page)}" role="menuitem">${esc(textoBotao(b))}${n && n !== '0' ? `<span class="topnav-badge">${esc(n)}</span>` : ''}</button>`;
        }).join('')}</div>`;
      }).join('');
      if (cols) html += abaTopo(t.id, esc(t.titulo), temAtual, cols);
    }
    bar.querySelector('.topnav-abas').innerHTML = html;
    atualizarContaTopo();
  }
  function atualizarContaTopo() {
    const bar = document.getElementById('topnav'); if (!bar) return;
    const sb = document.getElementById('sidebar');
    const nome = sb?.querySelector('.user-info strong')?.textContent.trim() || '';
    const cargo = sb?.querySelector('.user-info span')?.textContent.trim() || '';
    const ini = sb?.querySelector('.user-avatar')?.textContent.trim() || 'GL';
    bar.querySelector('.topnav-conta').innerHTML = abaTopo('conta', `<span class="topnav-avatar">${esc(ini)}</span>`, false,
      `<div class="topnav-col"><div class="topnav-col-tit">${esc(nome || 'Sua conta')}</div>${cargo ? `<div class="topnav-cargo">${esc(cargo)}</div>` : ''}<button type="button" class="topnav-item" data-todas role="menuitem">${textoVerTodas()}</button><button type="button" class="topnav-item topnav-sair" data-logout role="menuitem">Sair da conta</button></div>`);
    bar.querySelector('[data-topo="conta"] .topnav-aba-bt').setAttribute('aria-label', 'Sua conta');
  }
  function abrirTopo(aba) {
    clearTimeout(topoFechar);
    const bar = document.getElementById('topnav'); if (!bar) return;
    bar.querySelectorAll('.topnav-aba.aberta').forEach(a => { if (a !== aba) fecharAba(a); });
    if (!aba || aba.classList.contains('aberta')) return;
    aba.classList.add('aberta');
    aba.querySelector('.topnav-aba-bt').setAttribute('aria-expanded', 'true');
    // painel não passa da borda direita da janela
    const pn = aba.querySelector('.topnav-painel'); pn.style.left = '';
    const r = pn.getBoundingClientRect(), sobra = window.innerWidth - 16 - r.right;
    if (sobra < 0) pn.style.left = Math.max(sobra, 16 - aba.getBoundingClientRect().left) + 'px';
  }
  function fecharAba(a) { a.classList.remove('aberta'); a.querySelector('.topnav-aba-bt')?.setAttribute('aria-expanded', 'false'); }
  function fecharTopo() { clearTimeout(topoFechar); document.querySelectorAll('#topnav .topnav-aba.aberta').forEach(fecharAba); }
  function montarTopo() {
    if (window._portalConfig || document.getElementById('topnav')) return;
    const sb = document.getElementById('sidebar'), main = document.getElementById('main');
    if (!sb?.dataset.navMontado || !main) return;
    const bar = document.createElement('nav');
    bar.id = 'topnav'; bar.className = 'topnav'; bar.setAttribute('aria-label', 'Menu principal');
    bar.innerHTML = '<button type="button" class="topnav-logo" aria-label="Ir para o Dashboard"><img src="/img/brand/glr-consultoria-white.svg" alt="GLR Consultoria" width="62" height="38"></button><div class="topnav-abas"></div><div class="topnav-conta"></div>';
    main.prepend(bar);
    document.body.classList.add('nav-topo');
    bar.querySelector('.topnav-logo').addEventListener('click', () => { fecharTopo(); Router.navigate('dashboard'); });
    // passar o mouse abre (como no UpSeller); clique e teclado também abrem/fecham
    bar.addEventListener('mouseover', e => { const a = e.target.closest?.('.topnav-aba'); if (a && !a.classList.contains('aberta')) { clearTimeout(topoFechar); topoFechar = setTimeout(() => abrirTopo(a), 70); } });
    bar.addEventListener('mouseleave', () => { clearTimeout(topoFechar); topoFechar = setTimeout(fecharTopo, 180); });
    bar.addEventListener('click', e => {
      const bt = e.target.closest?.('.topnav-aba-bt');
      if (bt) { const a = bt.parentElement; a.classList.contains('aberta') ? fecharAba(a) : abrirTopo(a); return; }
      const it = e.target.closest?.('.topnav-item'); if (!it) return;
      fecharTopo();
      if (it.dataset.page) Router.navigate(it.dataset.page);
      else if (it.dataset.aba) Router.navigate('cliente-perfil', { id: GLR.ctx.cliente(), aba: it.dataset.aba });
      else if (it.hasAttribute('data-todas')) alternarCompleto();
      else if (it.hasAttribute('data-sair')) GLR.ctx.definir('');
      else if (it.hasAttribute('data-logout')) window.fazerLogout?.();
    });
    bar.addEventListener('keydown', e => { if (e.key === 'Escape') { const a = e.target.closest?.('.topnav-aba'); fecharTopo(); a?.querySelector('.topnav-aba-bt')?.focus(); } });
    document.addEventListener('mousedown', e => { if (!e.target.closest?.('#topnav')) fecharTopo(); });
    const card = sb.querySelector('.user-card');
    if (card && typeof MutationObserver !== 'undefined') new MutationObserver(atualizarContaTopo).observe(card, { childList: true, subtree: true, characterData: true });
    desenharTopo();
    window.GLRLetreiro?.montar?.(); // letreiro de faturamento logo depois da aba "Mais" (js/letreiro.js)
  }
  // Portal do cliente: some o menu do topo e volta o menu lateral de hoje
  function desligarTopo() { document.getElementById('topnav')?.remove(); document.getElementById('nav-familia')?.remove(); document.body.classList.remove('nav-topo'); document.getElementById('sidebar')?.classList.remove('nav-vidro'); }

  window.GLRNav = { abrirPaleta, fecharPaleta, alternar, filtrar, fecharMenuCelular: () => fecharMenuCelular(), casaDe, atualizarModo, desenharTopo, desligarTopo, TOPO, GRUPOS, FAMILIAS, ESCONDIDAS, CARGOS, cargoDe, noMenu };

  document.addEventListener('keydown', e => {
    if ((e.metaKey || e.ctrlKey) && String(e.key).toLowerCase() === 'k') { e.preventDefault(); paleta?.classList.contains('on') ? fecharPaleta() : abrirPaleta(); }
  });
  window.addEventListener('hashchange', () => { const t = abaDe(paginaAtual()); if (t) alternar(t, true); fecharMenuCelular(); });

  // ── Menu do celular: fecha ao navegar e com Esc; o botão diz se está aberto ──
  const celular = () => window.innerWidth <= 900;
  function fecharMenuCelular(voltarFoco) {
    const sb = document.getElementById('sidebar');
    if (!sb || !sb.classList.contains('open')) return;
    sb.classList.remove('open');
    if (voltarFoco) document.getElementById('sidebar-toggle')?.focus();
  }
  function ligarMenuCelular() {
    const sb = document.getElementById('sidebar'), bt = document.getElementById('sidebar-toggle');
    if (!sb || !bt || bt.dataset.menuLigado) return;
    bt.dataset.menuLigado = '1';
    bt.setAttribute('aria-controls', 'sidebar');
    const marcar = () => bt.setAttribute('aria-expanded', String(sb.classList.contains('open')));
    marcar();
    new MutationObserver(marcar).observe(sb, { attributes: true, attributeFilter: ['class'] });
    // tocar num item leva para a tela e já fecha o menu (mesmo se for a tela atual)
    sb.addEventListener('click', e => { if (celular() && e.target.closest?.('.nav-item')) setTimeout(() => fecharMenuCelular(), 0); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && sb.classList.contains('open') && !paleta?.classList.contains('on')) fecharMenuCelular(true); });
  }
  window.addEventListener('glr:cliente', () => atualizarModo());
  window.addEventListener('hashchange', () => setTimeout(atualizarModo, 0));
  // o cargo só é conhecido depois do login e da primeira sincronização
  for (const ms of [1500, 5000]) setTimeout(() => { if (!window._portalConfig) atualizarModo(); }, ms);
  const iniciar = () => { montar(); montarTopo(); montarSeletorCliente(); ligarBotaoBusca(); ligarMenuCelular(); atualizarModo(); if (typeof GLR !== 'undefined' && GLR.quandoClientes) GLR.quandoClientes(atualizarModo); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar); else iniciar();
})();
