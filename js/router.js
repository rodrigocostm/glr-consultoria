// ============================================================
// GLR Consultoria — SPA Router
// ============================================================

const Router = {
  routes: {},
  currentPage: null,
  currentParams: {},
  // tela embutida em outra (ex.: Financeiro dentro da Casa do cliente)
  embutida: null,
  // "estou nesta tela?" — vale também quando ela está embutida no perfil do cliente
  estaEm(p) { return this.currentPage === p || this.embutida === p; },

  register(path, handler) {
    this.routes[path] = handler;
  },

  navigate(path, params = {}) {
    this.currentParams = params;
    // o perfil guarda o cliente no endereço: recarregar a página não perde qual cliente estava aberto
    const hash = path === 'cliente-perfil' && params.id != null ? `${path}?id=${encodeURIComponent(params.id)}` : path;
    if (window.location.hash.replace('#', '') === hash) this.resolve(); // mesmo endereço não dispara hashchange
    else window.location.hash = hash;
  },

  init() {
    window.addEventListener('hashchange', () => this.resolve());
    this.resolve();
  },

  resolve() {
    if (window._glrAcessoPronto === false) return; // aguarda autenticação e sincronização inicial
    // Recarrega dados do localStorage a cada navegação
    if (typeof carregarDadosSalvos === 'function') carregarDadosSalvos();

    const hash = window.location.hash.replace('#', '') || 'dashboard';
    const [path, queryStr] = hash.split('?');

    // Parse query params
    const params = {};
    if (queryStr) {
      queryStr.split('&').forEach(p => {
        const [k, v] = p.split('=');
        params[k] = decodeURIComponent(v);
      });
    }

    // Cliente do portal só abre as telas liberadas para ele (as da equipe ficam de fora)
    if (window._portalConfig && Array.isArray(window.PORTAL_ROTAS) && !window.PORTAL_ROTAS.includes(path) && path!=='notificacoes') {
      window.location.hash = window.PORTAL_ROTAS[0];
      return;
    }
    // Endereços antigos da equipe abrem a central sem criar uma entrada no histórico.
    if (!window._portalConfig && (path === 'gestor-ia' || path === 'piloto-lucro')) {
      this.currentParams = {};
      window.location.replace('#dashboard?tim=execucao');
      return;
    }
    // Modo Cliente: tela que vive dentro da Casa do cliente abre na aba dela
    const foco = !window._portalConfig && typeof GLR !== 'undefined' && GLR.ctx?.cliente ? GLR.ctx.cliente() : '';
    const casa = foco && window.GLRNav?.casaDe ? window.GLRNav.casaDe(path, params) : null;
    if (casa) {
      window.location.replace(`#cliente-perfil?id=${encodeURIComponent(foco)}&aba=${casa.aba}&sub=${casa.sub}`);
      return;
    }
    this.currentParams = { ...this.currentParams, ...params };
    this.currentPage = path;
    this.embutida = null;

    // Marca somente a área de trabalho; menus e portal não recebem o tema.
    const content = document.getElementById('page-content');
    if (window._glrAcessoPronto === true && window._glrEmailEquipe && !window._portalConfig &&
        !document.body.classList.contains('modo-portal')) {
      content.dataset.visualEquipe = path;
    } else {
      delete content.dataset.visualEquipe;
    }

    // Update sidebar active state
    document.querySelectorAll('.nav-item').forEach(el => {
      el.classList.toggle('active', el.dataset.page === path);
    });

    // Update header title
    const titles = {
      'segundo-cerebro': 'Segundo Cérebro da operação',
      adviser: 'Adviser · Estratégia GLR',
      dashboard: 'Dashboard Executivo',
      decisoes: 'Caixa de decisões', chamados: 'Chamados', dossie: 'Dossiê de reunião', 'minha-conta': 'Minha conta', 'fabrica-lote': 'Fábrica de anúncios', 'enviar-produtos': 'Enviar produtos', 'meus-relatorios': 'Relatórios', central: 'Central de operação', oportunidades: 'Central de oportunidades', laboratorio: 'Laboratório de conversão', concorrencia: 'Radar de concorrência', fabrica: 'Fábrica de novos produtos',notificacoes:'Notificações',
      chat: 'Chat com os agentes',
      clientes: 'Gestão de Clientes',
      'cliente-perfil': 'Perfil do Cliente',
      projecao: 'Projeção de Crescimento',
      timeline: 'Timeline de Ações',
      tarefas: 'Gestão de Tarefas',
      oportunidades: 'Central de Oportunidades',
      dre: 'DRE — Demonstração do Resultado',
      ads: 'ADS Shopee',
      agente: 'ADS Shopee',
      'agente-ml': 'ADS Mercado Livre',
      'produtos': 'Produtos',
      'criar-anuncio': 'Criar anúncio',
      'anuncios-amazon': 'Buy Box Amazon',
      'vendometro': 'Vendômetro',
      'funil': 'Funil de vendas',
      'painel-agentes': 'Painel de Comando dos Agentes',
      'torre-controle': 'Torre de Controle',
      'painel-executivo': 'Painel Executivo',
      'estoque-margem': 'Estoque e margem',
      'vendas-prejuizo': 'Vendas com prejuízo',
      'atendimento': 'Reputação e atendimento',
      'qualidade-anuncios': 'Qualidade dos anúncios',
      'plano-acao': 'Plano de ação',
      'gestor-ia': 'Gestor de IA',
      'precos-ml': 'Monitor de preços ML',
      'precos-shopee': 'Monitor de preços Shopee',
      'painel-saude': 'Painel de Saúde',
      'conexoes': 'Saúde das conexões',
      'saude-api': 'Saúde da API',
      sistema: 'Sistema',
      precos: 'Monitor de preços',
      anuncios: 'Anúncios',
      'agente-fotos': 'Agente de Fotos',
      'anuncios-novos': 'Anúncios novos',
      'datas-especiais': 'Datas especiais',
      'data-combinada': 'Data combinada',
      'meta-diaria': 'Meta diária',
      'expansao': 'Expansão de canais',
      'copiar-anuncios': 'Copiar anúncios',
      'prazo-despacho': 'Prazo de despacho em lote',
      'preco-lote': 'Reajuste de preço em lote',
      'retencao': 'Retenção',
      'conversao-ml': 'Catálogo e Buy Box',
      'onboarding': 'Implantação de clientes',
      'rentabilidade': 'Rentabilidade da carteira',
      'blog': 'Blog de notícias',
      'black-friday': 'Datas especiais',
      'relatorio-semanal': 'Relatório semanal',
      'notas': 'Notas e etiquetas',
      'meu-estoque': 'Estoque',
      'meus-ads': 'ADS', 'meu-analitico': 'Analítico', 'minha-projecao': 'Projeção do mês', 'meus-reembolsos': 'Reembolsos', 'calculadora': 'Calculadora de precificação', 'meu-chat': 'Chat com IA', 'meu-dashboard': 'Dashboard', 'meus-pedidos': 'Pedidos', 'minha-curva-abc': 'Curva ABC', 'minhas-oportunidades': 'Oportunidades',
      financeiro: 'Financeiro',
      vendas: 'Vendas',
      integracoes: 'Integrações',
      relatorios: 'Relatórios',
      diretoria: 'Dashboard da Diretoria',
      ia: 'Inteligência Artificial',
    };
    // sem título na lista: usa o nome da tela no menu (Promoções, Leads, Afiliados…)
    const doMenu = document.querySelector(`.nav-item[data-page="${path}"]`)?.childNodes;
    const nomeMenu = doMenu ? [...doMenu].filter(n => n.nodeType === 3).map(n => n.textContent).join(' ').replace(/\s+/g, ' ').trim() : '';
    document.getElementById('page-title').textContent = titles[path] || nomeMenu || 'GLR Consultoria';

    // Render page
    if (this.routes[path]) {
      // Troca de tela: volta para o topo e entra com transição curta (a mesma tela
      // redesenhando — ex.: Router.resolve() depois de salvar — não anima de novo)
      const trocou = this._ultimaRenderizada !== path;
      this._ultimaRenderizada = path;
      if (!trocou) {
        // Mesma tela se redesenhando (atualização automática, volta para a aba):
        // segura a altura para a página não encolher e pular, e desenha os gráficos
        // sem a animação de "subir do zero", que fazia a tela piscar.
        content.style.minHeight = content.offsetHeight + 'px';
        clearTimeout(this._soltarAltura);
        this._soltarAltura = setTimeout(() => { content.style.minHeight = ''; }, 1500);
        if (window.Chart && Chart.defaults) {
          if (this._animGraficos === undefined) this._animGraficos = Chart.defaults.animation;
          Chart.defaults.animation = false;
          clearTimeout(this._voltarAnim);
          this._voltarAnim = setTimeout(() => { Chart.defaults.animation = this._animGraficos; this._animGraficos = undefined; }, 1500);
        }
      }
      content.innerHTML = '';
      if (trocou) {
        window.scrollTo(0, 0); content.scrollTop = 0;
        content.classList.remove('pg-entra'); void content.offsetWidth; content.classList.add('pg-entra');
      }
      this.routes[path](this.currentParams, content);
      try { window.GLRNav?.atualizarModo?.(); } catch (e) {}
    } else {
      content.innerHTML = `<div class="empty-state"><div class="empty-state-icon">🔍</div><div class="empty-state-title">Página não encontrada</div></div>`;
    }
  }
};

