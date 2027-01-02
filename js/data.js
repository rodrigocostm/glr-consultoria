// ============================================================
// GLR Consultoria — Dados do Sistema (em branco para inserção)
// ============================================================

const GLR = {};

GLR.clientes     = [];
// Preferência da carteira, independente do status, dos vínculos e da sincronização.
// Um cliente fora dos totais sempre pode ser consultado no seu próprio contexto.
GLR.clienteInativo = cliente => cliente?.incluirNosTotais === false || /inativ|cancel|encerr/i.test(String(cliente?.status || ''));
GLR.clienteNosTotais = (cliente, foco = '') => foco
  ? String(cliente.id) === String(foco)
  : !GLR.clienteInativo(cliente);
// Um ID de loja pode se repetir em marketplaces diferentes. Aceita o ID
// externo e os aliases usados pela base, sempre dentro da plataforma certa.
GLR.contasClientesInativos = vinculos => {
  const keys = new Set(), ids = new Set(GLR.clientes.filter(GLR.clienteInativo).map(c => String(c.id)));
  for (const [clienteId, contas] of Object.entries(vinculos || {})) {
    if (!ids.has(clienteId)) continue;
    for (const conta of contas || []) {
      const p = conta.param_to_use || {};
      for (const id of [conta.external_id, conta.contaId, p.shopId, p.meliUserId, p.amazon_account_id, p.magalu_account_id, p.shein_supplier_id]) {
        if (id != null && id !== '') keys.add(GLR.chaveContaRelatorio(conta.marketplace, id));
      }
    }
  }
  return keys;
};
GLR.chaveContaRelatorio = (marketplace, id) => {
  const m = String(marketplace || '').toLowerCase().replace(/[\s_-]/g, '');
  return `${['meli','mercadolivre','ml'].includes(m) ? 'ml' : ['tiktok','tiktokshop'].includes(m) ? 'tiktok' : m}:${id}`;
};
GLR.chaveClientesForaDosTotais = () => JSON.stringify(GLR.clientes
  .filter(c => !GLR.clienteNosTotais(c)).map(c => String(c.id)).sort());
// Painel "Desempenho de ADS" (js/pages-ads.js, 144 KB): só baixa quando alguém abre uma conta
// em ADS Shopee ou ADS Mercado Livre, em vez de pesar na abertura do sistema.
let _adsCentral = null;
GLR.carregarAdsCentral = () => _adsCentral ||= new Promise((ok, erro) => {
  if (window.AdsCentral) return ok(window.AdsCentral);
  const s = document.createElement('script');
  s.src = 'js/pages-ads.js?v=20261222-sob-demanda';
  s.onload = () => window.AdsCentral ? ok(window.AdsCentral) : erro(new Error('painel não carregou'));
  s.onerror = () => { _adsCentral = null; s.remove(); erro(new Error('não consegui baixar o painel de ADS')); };
  document.head.appendChild(s);
});
GLR.gestores     = [];
GLR.tarefas      = [];
GLR.eventos      = [];
GLR.acoes        = [];
GLR.oportunidades = [];
GLR.alertas      = [];
GLR.projecao     = { metaAnual: 0, realizadoAcumulado: 0, crescimentoEsperado: 0, meses: [], porCliente: [] };
GLR.evolucaoCarteira = [];
GLR.kpisDiretoria = {
  receitaConsultoria: 0, mrr: 0, churnRate: 0, nps: 0,
  clientesAtivos: 0, crescimentoMedioCarteira: 0,
  tasksConcluidas: 0, tasksPendentes: 0, retencao: 0,
};

// ---- Helpers ----
GLR.formatCurrency = (v) => {
  if (!v) return 'R$ 0';
  return v >= 1000000
    ? `R$ ${(v / 1000000).toFixed(1)}M`
    : v >= 1000 ? `R$ ${(v / 1000).toFixed(0)}k` : `R$ ${Math.round(v).toLocaleString('pt-BR')}`;
};

GLR.formatCurrencyFull = (v) =>
  `R$ ${(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

GLR.statusLabel = { crescimento: 'Crescimento', ativo: 'Ativo', queda: 'Queda', risco: 'Risco', inativo: 'Inativo' };
GLR.statusColor  = {
  crescimento: 'status-crescimento',
  ativo:       'status-ativo',
  queda:       'status-queda',
  risco:       'status-risco',
  inativo:     'status-queda',
};

GLR.prioridadeColor = {
  urgente: 'prio-urgente',
  alta:    'prio-alta',
  media:   'prio-media',
  baixa:   'prio-baixa',
};

// Comissão GLR por conta: o valor por venda só conta nas contas marcadas como "conta comissão".
// Guarda só as exceções: { id_da_conta: false } não gera comissão; { id: 'pedido' } conta por PEDIDO
// (não por unidade vendida); conta sem registro conta por unidade.
GLR.comissaoContas = () => { try { return JSON.parse(localStorage.getItem('glr_comissao_contas') || '{}'); } catch (e) { return {}; } };
GLR.contaGeraComissao = conta => {
  const m = GLR.comissaoContas();
  const ids = conta && typeof conta === 'object'
    ? [conta.external_id, conta.contaId, conta.param_to_use?.shopId, conta.param_to_use?.meliUserId, conta.param_to_use?.magalu_account_id, conta.id]
    : [conta];
  return !ids.some(i => i != null && i !== '' && m[String(i)] === false);
};
// conta que conta a comissão por pedido (1 por pedido, qualquer quantidade de unidades)
GLR.contaPorPedido = conta => {
  const m = GLR.comissaoContas();
  const ids = conta && typeof conta === 'object'
    ? [conta.external_id, conta.contaId, conta.param_to_use?.shopId, conta.param_to_use?.meliUserId, conta.param_to_use?.magalu_account_id, conta.id]
    : [conta];
  return ids.some(i => i != null && i !== '' && m[String(i)] === 'pedido');
};
// quantas "vendas" de comissão: unidades (padrão) ou pedidos (conta marcada por pedido)
GLR.vendasComissao = (conta, unidades, pedidos) => GLR.contaPorPedido(conta) ? (parseInt(pedidos) || 0) : (parseInt(unidades) || parseInt(pedidos) || 0);
// Linha da Projeção: com conta definida usa a conta; por plataforma, só fica fora se todas as contas daquela plataforma estão fora
GLR.linhaGeraComissao = (clienteId, linha) => {
  if (!linha) return true;
  if (linha.contaId) return GLR.contaGeraComissao(linha.contaId);
  const plat = x => { x = String(x || '').toLowerCase(); return /meli|mercado|^ml$/.test(x) ? 'ml' : /shopee/.test(x) ? 'shopee' : /amazon/.test(x) ? 'amazon' : /magalu/.test(x) ? 'magalu' : /tiktok/.test(x) ? 'tiktok' : /shein/.test(x) ? 'shein' : x; };
  let vinc = {}; try { vinc = JSON.parse(localStorage.getItem('glr_mc_vinculos') || '{}'); } catch (e) {}
  const alvo = plat(linha.marketplace || linha._platNome || linha.nome);
  const contas = (vinc[String(clienteId)] || []).filter(c => plat(c.marketplace) === alvo);
  return !contas.length || contas.some(c => GLR.contaGeraComissao(c));
};

// ── Comissão GLR por cliente (cliente.comissao; sem ele, vale o valorPorVenda antigo)
//  venda  → R$ por UNIDADE vendida (o modelo de sempre)
//  fixo   → R$ fixo por mês até N pedidos; passou de N, R$ por pedido sobre TODOS os
//           pedidos do mês — nunca menos que o fixo (ex.: 1.500 até 500; 600 pedidos × 3 = 1.800)
//  ticket → R$ por PEDIDO conforme o valor do pedido (faixas "a partir de R$ X → R$ Y";
//           ex.: a partir de R$ 50 → R$ 1,00; abaixo → R$ 0,30)
// Só entram as contas marcadas "Conta comissão GLR" (GLR.contaGeraComissao).
GLR.comissao = {
  modelo(c) {
    const m = c?.comissao || {};
    if (m.modelo === 'fixo') return { modelo: 'fixo', fixo: +m.fixo || 0, franquia: +m.franquia || 0, excedente: +m.excedente || 0 };
    if (m.modelo === 'misto') return { modelo: 'misto', fixo: +m.fixo || 0, valor: +m.valor || 0 }; // fixo mensal + R$ por venda
    if (m.modelo === 'ticket') return { modelo: 'ticket', faixas: (m.faixas || []).map(f => ({ acima: +f.acima || 0, valor: +f.valor || 0 })).sort((a, b) => b.acima - a.acima) };
    return { modelo: 'venda', valor: parseFloat(m.modelo === 'venda' && m.valor != null ? m.valor : c?.valorPorVenda) || 0 };
  },
  // valor de UM pedido (venda: por unidade; ticket: pela faixa; fixo: entra no total do mês)
  dePedido(c, valorPedido, unidades) {
    const m = GLR.comissao.modelo(c);
    if (m.modelo === 'venda' || m.modelo === 'misto') return (parseInt(unidades) || 1) * m.valor;
    if (m.modelo === 'ticket') { const v = parseFloat(valorPedido) || 0; return (m.faixas.find(f => v >= f.acima) || { valor: 0 }).valor; }
    return 0;
  },
  // fixo: total do mês pelo número de pedidos
  fixoDoMes(m, nPedidos) { if (m.modelo === 'misto') return m.fixo; return nPedidos > m.franquia ? Math.max(m.fixo, nPedidos * m.excedente) : m.fixo; },
  // total de um conjunto de pedidos [{valor, qtd}] do mês
  doMes(c, pedidos) {
    const m = GLR.comissao.modelo(c);
    if (m.modelo === 'fixo') return GLR.comissao.fixoDoMes(m, pedidos.length);
    if (m.modelo === 'misto') return m.fixo + pedidos.reduce((s, p) => s + GLR.comissao.dePedido(c, p.valor, p.qtd), 0);
    return pedidos.reduce((s, p) => s + GLR.comissao.dePedido(c, p.valor, p.qtd), 0);
  },
  // parte de um conjunto (ex.: uma plataforma do DRE) — o fixo é dividido pela parte dos pedidos
  daParte(c, parte, todos) {
    const m = GLR.comissao.modelo(c);
    if (m.modelo === 'misto') return (todos.length ? m.fixo * Math.min(1, parte.length / todos.length) : m.fixo) + parte.reduce((s, p) => s + GLR.comissao.dePedido(c, p.valor, p.qtd), 0);
    if (m.modelo !== 'fixo') return GLR.comissao.doMes(c, parte);
    if (!todos.length || parte.length >= todos.length) return GLR.comissao.fixoDoMes(m, todos.length);
    return GLR.comissao.fixoDoMes(m, todos.length) * parte.length / todos.length;
  },
  // ticket: soma pedido a pedido pela faixa de cada um (valores = valor_bruto dos pedidos válidos)
  dePedidos(c, valores) { return (valores || []).reduce((s, v) => s + GLR.comissao.dePedido(c, v, 1), 0); },
  // estimativa a partir de totais (Projeção, Gestores): vendas ≈ pedidos; ticket pelo ticket médio
  // (só quando não há os pedidos: com eles, use dePedidos — o ticket médio esconde as faixas)
  estimar(c, vendas, faturamento) {
    const m = GLR.comissao.modelo(c), n = Math.round(vendas || 0);
    if (m.modelo === 'fixo') return GLR.comissao.fixoDoMes(m, n);
    if (m.modelo === 'misto') return m.fixo + n * m.valor;
    if (m.modelo === 'ticket') return n > 0 ? n * GLR.comissao.dePedido(c, (faturamento || 0) / n, 1) : 0;
    return n * m.valor;
  },
  temComissao(c) { const m = GLR.comissao.modelo(c); if (m.modelo === 'misto') return m.fixo > 0 || m.valor > 0; return m.modelo === 'fixo' ? m.fixo > 0 || m.excedente > 0 : m.modelo === 'ticket' ? m.faixas.some(f => f.valor > 0) : m.valor > 0; },
  descricao(c, curta) {
    const m = GLR.comissao.modelo(c), R = v => 'R$ ' + (+v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const R0 = v => 'R$ ' + (+v || 0).toLocaleString('pt-BR', { maximumFractionDigits: 2 });
    if (m.modelo === 'misto') return curta ? `${R0(m.fixo)}/mês + ${R(m.valor)}/venda` : `${R0(m.fixo)} por mês + ${R(m.valor)} por venda`;
    if (m.modelo === 'fixo') return curta ? `${R0(m.fixo)}/mês até ${m.franquia} pedidos` : `${R0(m.fixo)} por mês até ${m.franquia} pedidos; acima disso, ${R(m.excedente)} por pedido`;
    if (m.modelo === 'ticket') { const fs = m.faixas.slice().sort((a, b) => b.acima - a.acima); return fs.map((f, i) => f.acima > 0 ? `${R(f.valor)} a partir de ${R0(f.acima)}` : `${R(f.valor)} abaixo de ${R0(fs[i - 1]?.acima || 0)}`).join(' · ') + (curta ? '' : ' por pedido'); }
    return `${R(m.valor)} ${curta ? '/ venda' : 'por venda'}`;
  },
};

// Nome de uma conta de marketplace para mostrar nas telas: "Cliente · ML Etiqueta".
// Usa o vínculo cliente ↔ conta e a etiqueta (tag) da conta conectada; o apelido
// genérico ("Mercado Livre 123…") é ignorado. Calcule na hora de mostrar — os
// clientes carregam do banco depois que a tela abre.
GLR.nomeConta = (mkt, id) => {
  id = String(id || '');
  const ler = k => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } };
  const vinc = ler('glr_mc_vinculos') || {}, contas = ler('glr_mc_contas'), nicks = ler('glr_mc_nicknames') || {};
  const ids = c => [c?.external_id, c?.param_to_use?.shopId, c?.param_to_use?.meliUserId, c?.param_to_use?.amazon_account_id, c?.param_to_use?.magalu_account_id, c?.param_to_use?.shein_supplier_id, c?.contaId].filter(Boolean).map(String);
  const generico = n => !n || /^(mercado ?livre|meli|ml|shopee|amazon|magalu|tiktok( shop)?|shein)\s*[\d-]*$/i.test(String(n).trim());
  const limpa = n => String(n || '').replace(/\s*[-–]\s*(mercado ?livre|ml|shopee|amazon|magalu|tiktok|shein)\s*$/i, '').trim();
  let cli = null, ct = null;
  for (const [cid, lista] of Object.entries(vinc)) { const x = (lista || []).find(c => ids(c).includes(id)); if (x) { ct = x; cli = (GLR.clientes || []).find(c => String(c.id) === String(cid)) || null; break; } }
  const conn = (Array.isArray(contas) ? contas : []).find(c => ids(c).includes(id));
  const m = String(mkt || ct?.marketplace || conn?.marketplace || '').toLowerCase();
  const MK = { ml: 'ML', meli: 'ML', mercadolivre: 'ML', shopee: 'Shopee', amazon: 'Amazon', magalu: 'Magalu', tiktok: 'TikTok', shein: 'Shein' }[m] || '';
  const etiqueta = [ct, conn].map(c => c?.tags?.find?.(t => t && t.name)?.name).find(Boolean);
  const apelido = [nicks[id], ct?.nickname, conn?.nickname].find(n => !generico(n));
  const conta = limpa(etiqueta || apelido || '');
  if (cli) return `${cli.nome} · ${MK}${conta && conta.toLowerCase() !== String(cli.nome).toLowerCase() ? ' ' + conta : ''}`.trim();
  return conta ? `${conta}${MK ? ' · ' + MK : ''} (sem cliente)` : `${MK || 'Conta'} ${id} (sem cliente)`;
};
// Chama fn quando a lista de clientes já carregou do banco (ou depois de 10 s)
// ── Cliente em foco: um seletor só (barra de cima) para o sistema todo ──
// Cada tela que escolhe conta abre na conta do cliente em foco; trocar a conta
// dentro da tela muda o cliente em foco (sem redesenhar). '' = todos.
GLR.ctx = (() => {
  const K = 'glr_ctx_cliente';
  const ler = () => { try { return localStorage.getItem(K) || ''; } catch (e) { return ''; } };
  const mktN = m => { m = String(m || '').toLowerCase(); return ['meli', 'ml', 'mercadolivre'].includes(m) ? 'ml' : m; };
  // Chamada para cada pedido: os vínculos só são decodificados de novo quando mudam
  let _vincRaw = null, _vinc = {}, _donos = new Map();
  function clienteDaConta(mkt, id) {
    let raw = null; try { raw = localStorage.getItem('glr_mc_vinculos'); } catch (e) {}
    if (raw !== _vincRaw) { _vincRaw = raw; _donos = new Map(); try { _vinc = JSON.parse(raw || '{}') || {}; } catch (e) { _vinc = {}; } }
    id = String(id || ''); const m = mktN(mkt);
    if (!id) return '';
    const k = m + ':' + id;
    if (!_donos.has(k)) _donos.set(k, _acharDono(_vinc, m, id));
    return _donos.get(k);
  }
  function _acharDono(vinc, m, id) {
    for (const [cid, arr] of Object.entries(vinc)) for (const c of (arr || [])) {
      const ids = [c.external_id, c.param_to_use?.shopId, c.param_to_use?.meliUserId, c.param_to_use?.amazon_account_id, c.param_to_use?.magalu_account_id, c.param_to_use?.shein_supplier_id].filter(Boolean).map(String);
      if (ids.includes(id) && (!m || !c.marketplace || mktN(c.marketplace) === m)) return String(cid);
    }
    return '';
  }
  return {
    cliente: ler,
    clienteDaConta,
    definir(id, silencioso) {
      id = String(id || '');
      if (id === ler()) return;
      try { id ? localStorage.setItem(K, id) : localStorage.removeItem(K); } catch (e) {}
      window.dispatchEvent(new CustomEvent('glr:cliente', { detail: { id } }));
      if (!silencioso && typeof Router !== 'undefined') Router.resolve(); // Router é const global (não fica em window)
    },
    definirPorConta(mkt, id) { const c = clienteDaConta(mkt, id); if (c) this.definir(c, true); },
    // entre os ids de conta da tela, o do cliente em foco (mantém o atual se já for dele; sem foco ou sem conta dele, mantém o atual)
    focarConta(mkt, ids, atual) {
      const c = ler(); if (!c) return atual;
      const meus = (ids || []).map(String).filter(id => clienteDaConta(mkt, id) === c);
      if (!meus.length) return atual;
      return meus.includes(String(atual)) ? atual : meus[0];
    },
    // Seletor local de conta (ou de cliente) de uma tela: com cliente em foco, lista só
    // as contas dele, escolhe uma dele e some quando sobra uma só — no lugar fica o nome
    // da conta, em texto. Sem cliente em foco, o seletor volta ao normal.
    //   opcoes.conta(option) → { mkt, id } da conta da opção, ou null (opção "Todas"/"Selecione")
    //                          padrão: { mkt: opcoes.mkt, id: option.value }
    //   opcoes.cliente: true → o valor da opção é o id do cliente (seletor de cliente)
    //   opcoes.disparar: false → não dispara 'change' quando troca a escolha
    //   opcoes.semTodas: true → tira também a opção "Todas"/"Selecione" (sem conta)
    //   opcoes.vazio: texto quando o cliente não tem nenhuma conta no seletor
    // Devolve { foco, n } (n = quantas contas do cliente ficaram) ou null sem foco.
    ajustarSeletor(sel, opcoes) {
      if (!sel || !sel.options) return null;
      const o = opcoes || {};
      const c = ler();
      let fixa = sel.nextElementSibling && sel.nextElementSibling.classList && sel.nextElementSibling.classList.contains('ctx-conta-fixa') ? sel.nextElementSibling : null;
      const mostrar = v => {
        if (v) { if (sel.dataset.ctxEscondido) { sel.style.display = sel.dataset.ctxDisplay || ''; delete sel.dataset.ctxEscondido; } }
        else if (!sel.dataset.ctxEscondido) { sel.dataset.ctxDisplay = sel.style.display || ''; sel.dataset.ctxEscondido = '1'; sel.style.display = 'none'; }
      };
      if (!c) { mostrar(true); if (fixa) fixa.remove(); return null; }
      const contaDe = o.conta || (op => op.value ? { mkt: o.mkt, id: op.value } : null);
      const doCliente = op => {
        if (o.cliente) return op.value ? String(op.value) === c : null;
        const x = contaDe(op);
        return x ? clienteDaConta(x.mkt, x.id) === c : null;
      };
      const reais = [];
      for (const op of [...sel.options]) {
        const d = doCliente(op);
        if (d === false || (d === null && o.semTodas)) op.remove();
        else if (d === true && !op.disabled) reais.push(op);
      }
      const antes = sel.value;
      if (reais.length && !reais.some(op => op.value === antes)) sel.value = reais[0].value;
      const fixo = reais.length <= 1; // uma conta só (ou nenhuma): não há o que escolher
      mostrar(!fixo);
      if (fixo) {
        if (!fixa) { fixa = document.createElement('span'); fixa.className = 'ctx-conta-fixa'; sel.insertAdjacentElement('afterend', fixa); }
        fixa.classList.toggle('vazia', !reais.length);
        fixa.textContent = reais.length ? reais[0].textContent.trim() : (o.vazio || 'Este cliente não tem conta aqui');
        fixa.title = reais.length ? 'Conta do cliente em foco (escolhido na barra de cima)' : 'Vincule a conta em Integrações';
      } else if (fixa) fixa.remove();
      if (sel.value !== antes && o.disparar !== false) sel.dispatchEvent(new Event('change', { bubbles: true }));
      return { foco: c, n: reais.length };
    },
    // nome do cliente em foco ('' = todos)
    nome() { const c = ler(); return c ? ((GLR.clientes || []).find(x => String(x.id) === c)?.nome || '') : ''; },
    // entre as contas da tela ({ k, mkt, id }), a do cliente em foco — mantém a atual se já for dele
    escolher(opcoes, atual) {
      const c = ler(); if (!c) return null;
      const doCli = opcoes.filter(o => clienteDaConta(o.mkt, o.id) === c);
      if (!doCli.length) return null;
      return doCli.some(o => o.k === atual) ? atual : doCli[0].k;
    },
  };
})();
GLR.quandoClientes = fn => { let n = 0; const t = () => ((GLR.clientes || []).length || ++n > 20) ? fn() : setTimeout(t, 500); t(); };

GLR.tipoAcaoColor = {
  Reunião: '#6366f1', Campanha: '#f59e0b', Otimização: '#10b981',
  Precificação: '#3b82f6', Estratégia: '#8b5cf6', Análise: '#06b6d4',
  Onboarding: '#84cc16', Relatório: '#ec4899', Catálogo: '#f97316',
  NPS: '#14b8a6', Interno: '#94a3b8',
};

GLR.alertaTipoColor = {
  risco: '#ef4444', queda: '#f97316', meta: '#f59e0b',
  atrasada: '#8b5cf6', positivo: '#10b981',
};

GLR.alertaTipoLabel = {
  risco: 'Risco', queda: 'Queda', meta: 'Meta', atrasada: 'Atrasada', positivo: 'Positivo',
};

GLR.eventoColor = {
  reuniao: '#6366f1', followup: '#f59e0b', entrega: '#10b981',
  visita: '#06b6d4', interno: '#8b5cf6',
};

// ---- Próximo ID auto-incremento ----
// Ações e tarefas são criadas por vários analistas ao mesmo tempo: "maior id + 1"
// gerava o MESMO id em dois navegadores e um registro sobrescrevia o outro.
// Para essas listas o id é único (data/hora em ms × 100 + sorteio).
GLR.nextId = (arr) => {
  const max = arr.length ? Math.max(...arr.map(x => parseInt(x.id) || 0)) : 0;
  if (arr === GLR.acoes || arr === GLR.tarefas) return Math.max(max + 1, Date.now() * 100 + Math.floor(Math.random() * 100));
  return max + 1;
};

// Quando a tarefa foi inserida. Desde 17/10/2026 o id da tarefa é a data/hora de
// criação em ms × 100 (GLR.nextId); ids antigos (pequenos) não guardam a data -> null.
GLR.tarefaCriadaEm = (t) => {
  const ms = Math.floor(Number(t && t.id) / 100);
  return ms >= Date.UTC(2020, 0, 1) && ms <= Date.now() + 864e5 ? new Date(ms) : null;
};
GLR.tarefaInserida = (t, agora = new Date()) => {
  const d = GLR.tarefaCriadaEm(t);
  if (!d) return null;
  const p = n => String(n).padStart(2, '0');
  const dia = x => new Date(x.getFullYear(), x.getMonth(), x.getDate());
  const dias = Math.round((dia(agora) - dia(d)) / 864e5);
  return {
    data: `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()}`,
    hora: `${p(d.getHours())}:${p(d.getMinutes())}`,
    dias,
    quando: dias <= 0 ? 'hoje' : dias === 1 ? 'ontem' : `há ${dias} dias`,
  };
};

// ---- Cliente e tipo da tarefa pelo título ----
// Os gestores escrevem o cliente só no título ("Otimização ADS Shopee Tridico",
// "projeçao casad", "Rc - 9 Anuncios"). Sem cliente na tarefa nada é medido por
// cliente. Aqui o sistema reconhece o cliente e o tipo pelo texto, sem inventar:
// com dois clientes empatados ou nenhum, devolve null.
const _TF_PARADA = new Set(['e', 'de', 'da', 'do', 'das', 'dos', 'a', 'o']);
const _TF_GENERICO = new Set(['moveis', 'movei', 'loja', 'shop', 'store', 'pool', 'shopee', 'agricola', 'calcado', 'decoracoe', 'decoracao', 'tapecaria', 'grupo']);
const _tfTokens = txt => String(txt || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/(\w)&(\w)/g, '$1$2').replace(/[^a-z0-9]+/g, ' ').trim().split(' ')
  .filter(w => w && !_TF_PARADA.has(w)).map(w => w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w);
// Erro de digitação de 1 letra em palavra longa ("Pestillo" = "Pestilio", "Ominimix" = "Ominimixx").
function _tfUmaLetra(a, b) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, erros = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++erros > 1) return false;
    if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
  }
  return erros + (a.length - i) + (b.length - j) <= 1;
}
const _tfIgual = (t, k) => t === k || (k.length >= 6 && t.length >= 6 && t.slice(0, 2) === k.slice(0, 2) && _tfUmaLetra(t, k));
// Palavras comuns demais para identificar um cliente sozinhas.
const _TF_COMUM = new Set(['full', 'decor', 'home', 'casa', 'compra', 'comprador', 'meu', 'toque', 'madeira', 'mai', 'doce', 'festa', 'rei', 'obra', 'lar', 'loft', 'jardim', 'mega', 'facil', 'star', 'cristal', 'espelho', 'steel', 'encanto', 'colchoe', 'agricola', 'ello', 'store', 'pool']);
function _tfContem(tt, kk) {
  for (let i = 0; i + kk.length <= tt.length; i++) if (kk.every((k, j) => _tfIgual(tt[i + j], k))) return true;
  // nome junto escrito separado ou ao contrário ("Lojas 3 B" = "Lojas 3B", "casad" = "CASA D")
  if (kk.length === 1) for (let i = 0; i < tt.length; i++) for (let n = 2; n <= 3 && i + n <= tt.length; n++) if (_tfIgual(tt.slice(i, i + n).join(''), kk[0])) return true;
  return false;
}
GLR.clienteDaTarefa = (titulo, clientes = GLR.clientes) => {
  const tt = _tfTokens(titulo);
  if (!tt.length) return null;
  const juntos = new Set(tt);
  const nomes = (clientes || []).map(c => _tfTokens(c && c.nome));
  // palavra que só um cliente tem no nome ("colina" = MHF COLINA, "rafa" = LD - Rafa)
  const usos = {};
  nomes.forEach(n => new Set(n).forEach(w => { usos[w] = (usos[w] || 0) + 1; }));
  let melhor = null, nota = 0, empate = false;
  (clientes || []).forEach((c, ci) => {
    const nome = nomes[ci];
    if (!nome.length) return;
    const red = nome.filter(w => !_TF_GENERICO.has(w));
    const chaves = [nome, red.length ? red : null, [nome.join('')], red.length ? [red.join('')] : null].filter(Boolean);
    if (nome.length > 1) nome.forEach(w => { if (w.length >= 3 && usos[w] === 1 && !_TF_GENERICO.has(w) && !_TF_COMUM.has(w) && !/^\d+$/.test(w)) chaves.push([w]); });
    let n = 0;
    for (const k of chaves) {
      const tam = k.join('').length;
      if (tam < 2 || tam <= n) continue;
      if (tam === 2 ? (k.length === 1 && juntos.has(k[0])) : _tfContem(tt, k)) n = tam;
    }
    if (!n) return;
    if (n > nota) { melhor = c; nota = n; empate = false; } else if (n === nota && melhor !== c) empate = true;
  });
  return melhor && !empate ? melhor : null;
};
GLR.TIPOS_TAREFA = [
  ['Projeção', /\bproje/],
  ['ADS', /\bads\b|campanha/],
  ['Promoção', /promo|oferta|desconto|cupom/],
  ['Anúncios', /anunci|dobrar|replicar|migr|duplicar|catalog|subir (?:os |as )?produt/],
  ['Preço e custo', /precif|custo|preco|reajust|\d+ ?%/],
  ['Estoque', /estoque/],
  ['Prazo', /\bprazo/],
  ['Reunião', /reun|reuin|treinamento/],
  ['Queda de vendas', /queda|recuperar venda|parou de vender/],
  ['Atendimento', /pergunta|atendimento/],
  ['Etiquetas', /etiqueta|\bet\b/],
  ['Chamado e conta', /chamado|vincul|acesso|cnpj|conta nova|reconect|associar|upseller|nota|\bnf|ncm|fiscal|bling/],
];
GLR.tipoDaTarefa = (titulo) => {
  const t = String(titulo || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const achado = GLR.TIPOS_TAREFA.find(([, re]) => re.test(t));
  return achado ? achado[0] : null;
};
// Preenche cliente e categoria só onde a tarefa ainda está como "Interno" (o que o
// gestor escolheu à mão nunca é trocado). Devolve true se mudou algo.
GLR.completarTarefa = (t, clientes = GLR.clientes) => {
  if (!t) return false;
  let mudou = false;
  if ((!t.cliente || t.cliente === 'Interno') && !t.clienteId) {
    const c = GLR.clienteDaTarefa(t.titulo, clientes);
    if (c) { t.cliente = c.nome; t.clienteId = c.id; mudou = true; }
  }
  if (!t.categoria || t.categoria === 'Interno') {
    const tipo = GLR.tipoDaTarefa(t.titulo);
    if (tipo) { t.categoria = tipo; mudou = true; }
  }
  return mudou;
};

// ---- Log de alterações (auditoria) ----
// Registro genérico de "quem mudou o quê" — usado hoje pela tela de
// Integrações (API key, vínculos, apelidos, alíquotas, importações), mas
// fica em data.js pra qualquer outra página poder chamar registrarLog()
// no futuro sem depender de pages-integracoes.js.
GLR.logs = [];
async function registrarLog(acao, detalhes) {
  try {
    let usuario = 'desconhecido';
    try {
      const { data } = await _sb.auth.getUser();
      usuario = data?.user?.email || usuario;
    } catch(e) {}
    let logs = [];
    try { logs = JSON.parse(localStorage.getItem('glr_logs') || '[]'); } catch(e) {}
    logs.unshift({
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
      data: new Date().toISOString(),
      usuario,
      acao,
      detalhes: detalhes || '',
    });
    if (logs.length > 500) logs = logs.slice(0, 500); // limite pra não crescer sem fim
    GLR.logs = logs;
    localStorage.setItem('glr_logs', JSON.stringify(logs));
    if (typeof window._logAtualizarTela === 'function') window._logAtualizarTela();
  } catch(e) { console.warn('[Log] erro ao registrar', e); }
}
if (typeof window !== 'undefined') window.registrarLog = registrarLog;
if (typeof module !== 'undefined' && module.exports) module.exports = GLR;
