// ============================================================
// GLR Consultoria — Vendômetro
// ------------------------------------------------------------
// Vendas por data da carteira inteira, ao vivo (no estilo do monitor da
// Shopee), com a marca GLR em destaque para print:
//  • total vendido hoje e comparação com ontem até a mesma hora;
//  • métricas: pedidos, unidades, ticket, ADS investido, TACOS, visitas (ML);
//  • tendência por hora (hoje × ontem);
//  • ranking de clientes com pedidos, ADS, visitas e plataformas.
// Fonte: base automática (glr_pedidos / glr_ads_diario, sincroniza a cada
// 15 min) — só contas vinculadas a clientes (glr_mc_vinculos); na carteira inteira, só os clientes
// com a comissão do mês lançada no Financeiro dos sócios (a mesma lista da Receita GLR do Adviser). Faturamento sem
// cancelados, reembolsados/devolvidos e em aberto (js/status-pedido.js). Visitas: API do Mercado Livre (a Shopee não
// fornece visitas pela API).
// ============================================================
// Contas vinculadas a clientes ("ml:123" → cliente) e o faturamento de hoje com a
// mesma regra do Vendômetro: o Dashboard Executivo usa isto para mostrar o mesmo
// número do destaque (todas as plataformas, sem filtro de gestor).
window.GLRVendometro = (() => {
  const HORA = 3600e3, DIA = 24 * HORA;
  const isoDia = t => new Date(t - 3 * HORA).toISOString().slice(0, 10);
  function contasVinculadas(gestor = '', { todas = false, clienteId = '' } = {}) {
    let vinc = {}; try { vinc = JSON.parse(localStorage.getItem('glr_mc_vinculos') || '{}') || {}; } catch (e) {}
    const clientes = new Map((GLR.clientes || []).map(c => [String(c.id), c]));
    const mapa = new Map();
    for (const [cid, contas] of Object.entries(vinc)) {
      const cli = clientes.get(String(cid)); if (!cli || (!todas && !GLR.clienteNosTotais(cli, clienteId))) continue;
      if (gestor && String(cli.gestorId || '') !== gestor) continue; // filtro por gestor: só a carteira dele
      for (const ct of contas || []) {
        const mkt = BaseDados.mktDe(ct.marketplace); if (!mkt) continue;
        const id = String(ct.param_to_use?.shopId || ct.param_to_use?.meliUserId || ct.contaId || ct.external_id);
        mapa.set(`${mkt}:${id}`, { cli, mkt, id, nome: ct.tags?.[0]?.name || ct.nickname || id });
      }
    }
    return mapa;
  }
  // Pedidos de um dia inteiro, lidos uma vez e depois SÓ o que mudou: a cada nova leitura vêm
  // apenas os pedidos gravados pela sincronização desde a última (sincronizado_em). Antes cada
  // usuário baixava de novo todos os pedidos de hoje e de ontem da carteira, de 1.000 em 1.000,
  // a cada 1–2 minutos (Vendômetro, Dashboard e letreiro).
  const dias = new Map(); // `${escopo}|${inicio}|${itens}` → { rows: Map, marca, p }
  const FOLGA_MS = 2 * 60e3; // relê um pouco antes da marca: gravações que terminam fora de ordem
  const chavePed = p => `${p.marketplace}:${p.conta_id}:${p.pedido_id}`;
  async function lerPaginas(q) {
    const out = [];
    for (let off = 0; off < 30000; off += 1000) {
      const { data, error } = await q().range(off, off + 999);
      if (error) throw new Error(error.message);
      out.push(...(data || []));
      if (!data || data.length < 1000) break;
    }
    return out;
  }
  function diaIncremental(inicio, incluirItens = false) {
    const escopo = window._portalConfig ? 'portal:' + window._portalConfig.clienteId : 'equipe';
    const k = `${escopo}|${inicio}|${incluirItens ? 1 : 0}`;
    let c = dias.get(k);
    if (!c) { c = { rows: new Map(), marca: null, p: null }; dias.set(k, c); }
    if (c.p) return c.p; // leitura em andamento: todos esperam a mesma
    const campos = 'marketplace,conta_id,pedido_id,criado_em,situacao,status_original,valor_bruto,sincronizado_em' + (incluirItens ? ',itens' : '');
    const desde = c.marca ? new Date(Date.parse(c.marca) - FOLGA_MS).toISOString() : null;
    c.p = lerPaginas(() => {
      let q = _sb.from('glr_pedidos').select(campos)
        .gte('criado_em', new Date(inicio).toISOString()).lt('criado_em', new Date(inicio + DIA).toISOString());
      if (desde) q = q.gte('sincronizado_em', desde);
      return q.order('criado_em').order('pedido_id');
    }).then(novos => {
      for (const p of novos) {
        c.rows.set(chavePed(p), p);
        if (p.sincronizado_em && (!c.marca || p.sincronizado_em > c.marca)) c.marca = p.sincronizado_em;
      }
      return [...c.rows.values()];
    }).finally(() => { c.p = null; });
    // limpa dias velhos (mais de 3 dias atrás) para a memória não crescer
    for (const key of dias.keys()) { const ini = Number(key.split('|')[1]); if (ini < Date.now() - 3 * DIA) dias.delete(key); }
    return c.p;
  }
  // Pedidos de hoje e de ontem até esta hora: uma leitura serve o Dashboard e o
  // letreiro do topo; relê no máximo a cada minuto (pedidos em curso são compartilhados).
  let base = null;
  function lerBase() {
    const agora = Date.now(), dia = isoDia(agora);
    if (base && base.dia === dia && agora - base.em < 60e3) return base.p;
    const ini = new Date(`${dia}T00:00:00-03:00`).getTime();
    const limiteOntem = agora - DIA + 1;
    const p = Promise.all([diaIncremental(ini), diaIncremental(ini - DIA)])
      .then(([rh, ontem]) => ({ dia, em: agora, rh, ro: ontem.filter(x => Date.parse(x.criado_em) < limiteOntem) }));
    base = { dia, em: agora, p };
    p.catch(() => { if (base && base.p === p) base = null; });
    return p;
  }
  // Clientes com a comissão do mês lançada no Financeiro dos sócios (/api/adviser, receita.lancadas: a
  // mesma lista da Receita GLR). Na carteira inteira, Vendômetro, card do Dashboard e letreiro somam só
  // esses. Sem lançamento no mês, no portal ou sem resposta: null, e somam a carteira toda. Cache de 30 min.
  let lancCache = null;
  function lancados() {
    if (typeof window === 'undefined' || window._portalConfig || !window.glrApiFetch) return Promise.resolve(null);
    if (lancCache && Date.now() - lancCache.em < 30 * 60e3) return lancCache.p;
    const p = (async () => {
      try {
        const mes = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit' }).format(new Date());
        const r = await window.glrApiFetch(`/api/adviser?mes=${mes}`); if (!r.ok) throw new Error('HTTP ' + r.status);
        const l = (await r.json())?.receita?.lancadas;
        return l && !l.semLancamento && Array.isArray(l.ids) ? new Set(l.ids.map(String)) : null;
      } catch (e) { if (lancCache?.p === p) lancCache = null; return null; }
    })();
    lancCache = { em: Date.now(), p };
    return p;
  }
  const soLancados = (contas, ids) => { if (ids) for (const [k, c] of contas) if (!ids.has(String(c.cli.id))) contas.delete(k); return contas; };
  // Hoje (até agora) × ontem até a mesma hora, só pedidos válidos das contas vinculadas.
  async function hoje(clienteId = '') {
    const [{ dia, em, rh, ro }, ids] = await Promise.all([lerBase(), clienteId ? null : lancados()]);
    const contas = soLancados(contasVinculadas('', { clienteId }), ids);
    const soma = rows => rows.reduce((t, p) => {
      const ct = contas.get(`${p.marketplace}:${p.conta_id}`);
      if (!ct || (clienteId && String(ct.cli.id) !== String(clienteId)) || !window.GLRStatusPedido.valido(p)) return t;
      t.fat += Number(p.valor_bruto) || 0; t.ped++; return t;
    }, { fat: 0, ped: 0 });
    const h = soma(rh), o = soma(ro);
    return { dia, fat: h.fat, ped: h.ped, fatOntemAgora: o.fat, em, lancados: ids ? ids.size : null };
  }
  // Mesma soma de hoje(), aberta por cliente (letreiro do topo): total + clientes com venda, maior primeiro.
  async function hojePorCliente() {
    const [{ dia, em, rh }, ids] = await Promise.all([lerBase(), lancados()]);
    const contas = soLancados(contasVinculadas(), ids), por = new Map();
    let fat = 0, ped = 0;
    for (const p of rh) {
      const ct = contas.get(`${p.marketplace}:${p.conta_id}`);
      if (!ct || !window.GLRStatusPedido.valido(p)) continue;
      const v = Number(p.valor_bruto) || 0, id = String(ct.cli.id);
      const c = por.get(id) || { id, nome: ct.cli.nome || ct.cli.empresa || id, fat: 0, ped: 0 };
      c.fat += v; c.ped++; por.set(id, c); fat += v; ped++;
    }
    return { dia, em, fat, ped, contas: contas.size, clientes: [...por.values()].filter(c => c.fat > 0).sort((a, b) => b.fat - a.fat) };
  }
  // Produtos mais vendidos: soma item a item dos pedidos já filtrados (válidos, do cliente).
  // O valor do pedido (valor_bruto, a mesma base do total do Vendômetro) é repartido entre os
  // itens pelo peso de cada um (preço × quantidade), então a soma dos produtos fecha com o total.
  // Pedidos sem itens identificados (ex.: Amazon ainda sem detalhe) ficam de fora e são contados.
  function produtosMaisVendidos(pedidos) {
    const por = new Map(); let semItens = 0;
    const qtd = i => Math.max(1, Math.round(Number(i.qtd) || 1));
    for (const p of pedidos || []) {
      const itens = (Array.isArray(p.itens) ? p.itens : []).filter(i => i && (String(i.item_id || '').trim() || String(i.nome || '').trim()));
      if (!itens.length) { semItens++; continue; }
      const peso = itens.map(i => Math.max(0, Number(i.preco) || 0) * qtd(i));
      const somaPeso = peso.reduce((s, x) => s + x, 0), somaUn = itens.reduce((s, i) => s + qtd(i), 0);
      const total = Number(p.valor_bruto) || 0, vistos = new Set();
      itens.forEach((i, n) => {
        const id = String(i.item_id || '').trim(), nome = String(i.nome || '').trim();
        const k = `${p.marketplace}:${id || 'nome:' + nome.toLowerCase()}`;
        const x = por.get(k) || { chave: k, mkt: p.marketplace, id, nome: '', un: 0, fat: 0, ped: 0 };
        if (!x.nome && nome) x.nome = nome;
        x.un += qtd(i);
        x.fat += somaPeso > 0 ? total * peso[n] / somaPeso : total * qtd(i) / somaUn;
        if (!vistos.has(k)) { x.ped++; vistos.add(k); }
        por.set(k, x);
      });
    }
    const lista = [...por.values()].map(x => ({ ...x, nome: x.nome || (x.id ? `Anúncio ${x.id}` : 'Produto sem nome') }));
    return { lista, semItens };
  }
  return { contasVinculadas, hoje, hojePorCliente, produtosMaisVendidos, diaIncremental, lancados };
})();

Router.register('vendometro', (params, el) => {
  const R$ = (v, c = 2) => 'R$ ' + (v || 0).toLocaleString('pt-BR', { minimumFractionDigits: c, maximumFractionDigits: c });
  const N = v => Math.round(v || 0).toLocaleString('pt-BR');
  const h = t => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const MKT = { ml: { sigla: 'ML', nome: 'Mercado Livre', cor: '#d9a400' }, shopee: { sigla: 'SH', nome: 'Shopee', cor: '#eb6834' }, amazon: { sigla: 'AMZ', nome: 'Amazon', cor: '#8b95a7' }, tiktok: { sigla: 'TT', nome: 'TikTok Shop', cor: '#1fb8b4' }, magalu: { sigla: 'MGL', nome: 'Magalu', cor: '#0a84ff' }, shein: { sigla: 'SHN', nome: 'Shein', cor: '#9aa0aa' } };
  const HORA = 3600e3, DIA = 24 * HORA;
  const horaBRT = t => new Date(t - 3 * HORA).getUTCHours();
  const isoDia = t => new Date(t - 3 * HORA).toISOString().slice(0, 10);

  const st = {
    filtroDia: '', compararDia: '', baseInfo: {}, historico: new Map(), historicoAtivo: false, historicoProg: '', geracao: 0, pendentes: [],
    mkt: (() => { try { return localStorage.getItem('glr_vm_mkt') || 'todos'; } catch (e) { return 'todos'; } })(),
    hoje: [], ontem: [], ads: [], dia: null, visitas: {}, visitasEm: 0, visitasProg: '',
    carregando: false, erro: null, atualizadoEm: 0, valorMostrado: 0, todos: false, grafico: null,
    prodTodos: false, prodOrdem: (() => { try { return localStorage.getItem('glr_vm_prod_ordem') === 'fat' ? 'fat' : 'un'; } catch (e) { return 'un'; } })(),
    ...(() => { try { const v = JSON.parse(localStorage.getItem('glr_vm_sel') || '{}'); return { cliente: v.cliente || '', conta: v.conta || '', gestor: v.gestor || '' }; } catch (e) { return { cliente: '', conta: '', gestor: '' }; } })(),
    contasPortal: null,
    // Modo foto: esconde nomes e números sensíveis para prints (Instagram)
    foto: (() => { try { return { on: false, nomes: true, linha: true, valores: false, painel: false, ...JSON.parse(localStorage.getItem('glr_vm_foto') || '{}') }; } catch (e) { return { on: false, nomes: true, linha: true, valores: false, painel: false }; } })(),
  };
  const oculta = k => st.foto.on && st.foto[k];
  // Portal do cliente: só as contas dele (o banco e o /api/mcp já garantem), sem escolher cliente
  window._vmSt = st; // só a instância mais nova desenha (a antiga para os timers)
  const cfgPortal = window._portalConfig || null;
  if (cfgPortal) { st.cliente = String(cfgPortal.clienteId); if (st.conta && !st.conta.includes(':')) st.conta = ''; }
  else if (typeof GLR !== 'undefined' && GLR.ctx && GLR.ctx.cliente() !== st.cliente) { st.cliente = GLR.ctx.cliente(); st.conta = ''; } // cliente em foco

  const inicioDia = dia => new Date(`${dia}T00:00:00-03:00`).getTime();
  const diaAnterior = dia => isoDia(inicioDia(dia) - DIA);
  const dataValida = dia => /^\d{4}-\d{2}-\d{2}$/.test(dia) && Number.isFinite(inicioDia(dia)) && isoDia(inicioDia(dia)) === dia && dia <= isoDia(Date.now());
  const dataCurta = dia => dia.split('-').reverse().join('/');
  function periodo() {
    const dia = st.filtroDia || isoDia(Date.now());
    const comparar = st.compararDia || diaAnterior(dia);
    return { dia, comparar, aoVivo: dia === isoDia(Date.now()), inicio: inicioDia(dia), inicioComparar: inicioDia(comparar) };
  }
  const rotuloDia = dia => dia === isoDia(Date.now()) ? 'Hoje' : dia === diaAnterior(isoDia(Date.now())) ? 'Ontem' : dataCurta(dia);

  // ── Contas da carteira: "ml:123" → cliente ──
  function contasCarteira(todas = false) {
    if (cfgPortal) {
      const cli = { id: String(cfgPortal.clienteId), nome: cfgPortal.clienteNome || 'Minha loja' };
      return new Map((st.contasPortal || []).map(c => [`${c.mkt}:${c.id}`, { cli, ...c }]));
    }
    const mapa = window.GLRVendometro.contasVinculadas(st.gestor, { todas, clienteId: st.cliente });
    // Carteira inteira: só os clientes com a comissão do mês lançada no Financeiro dos sócios (a mesma
    // lista da Receita GLR do Adviser). Um cliente escolhido no seletor aparece mesmo fora da lista.
    if (!todas && !st.cliente && st.lancados) for (const [k, c] of mapa) if (!st.lancados.has(String(c.cli.id))) mapa.delete(k);
    return mapa;
  }
  // clientes com a comissão do mês lançada (/api/adviser, receita.lancadas). Sem lançamento no mês ou
  // sem resposta: null, e o Vendômetro soma a carteira inteira, como antes. Relê a cada 30 min.
  async function carregarLancados() {
    if (cfgPortal) return;
    st.lancados = await window.GLRVendometro.lancados();
  }


  // Cache local de datas encerradas, isolado por usuário/portal.
  // TTL de 24h permite correções tardias de pedidos sem recarregar a cada 2 minutos.
  const cacheScope = cfgPortal ? 'portal:' + cfgPortal.clienteId : 'gestor:' + (GLR?.usuario?.id || GLR?.user?.id || 'local');
  const cachePrefix = 'glr_vm_dia_v4:' + cacheScope + ':';
  function lerCacheDia(dia) {
    if (dia >= isoDia(Date.now())) return null;
    try {
      const item = JSON.parse(localStorage.getItem(cachePrefix + dia) || 'null');
      if (!item || !Array.isArray(item.rows) || Date.now() - item.em > 24 * HORA) return null;
      return item.rows;
    } catch (e) { return null; }
  }
  // Cache vencido (mais de 24 h) não serve mais: apaga, de qualquer usuário/escopo. Sem isso os
  // dias antigos acumulavam (2,5 MB num dia só) e enchiam o armazenamento do navegador inteiro.
  function limparCacheDias(manter = 3) {
    try {
      const itens = Object.keys(localStorage).filter(k => /^glr_vm_dia_v\d+:/.test(k)).map(k => {
        let em = 0; try { em = JSON.parse(localStorage.getItem(k) || 'null')?.em || 0; } catch (e) {}
        return { k, em };
      });
      const velho = x => Date.now() - x.em > 24 * HORA || !x.k.startsWith('glr_vm_dia_v4:'); // versão antiga: sem status do pedido (v1), com cupom Shopee no bruto (v2) ou com cupom TikTok/moedas no bruto (v3)
      const vivos = itens.filter(x => !velho(x)).sort((a, b) => b.em - a.em);
      for (const x of itens) if (velho(x)) localStorage.removeItem(x.k);
      for (const x of vivos.slice(manter)) localStorage.removeItem(x.k);
    } catch (e) {}
  }
  limparCacheDias();
  function salvarCacheDia(dia, rows) {
    if (dia >= isoDia(Date.now()) || !Array.isArray(rows)) return;
    const valor = JSON.stringify({ em: Date.now(), rows });
    try { localStorage.setItem(cachePrefix + dia, valor); }
    catch (e) { // sem espaço: tira os outros dias e tenta uma vez; se ainda não couber, segue consultando normalmente
      limparCacheDias(0);
      try { localStorage.setItem(cachePrefix + dia, valor); } catch (e2) {}
    }
  }
  async function pedidosDaData(dia, inicio, incluirItens = false) {
    // Hoje (e qualquer dia ainda aberto): lê uma vez e depois só o que mudou
    if (dia >= isoDia(Date.now())) return window.GLRVendometro.diaIncremental(inicio, incluirItens);
    const cached = lerCacheDia(dia);
    if (cached && (!incluirItens || !cached.length || cached.some(p => Array.isArray(p.itens)))) return cached;
    const campos = 'marketplace,conta_id,pedido_id,criado_em,situacao,status_original,valor_bruto' + (incluirItens ? ',itens' : '');
    const rows = await paginar(() => _sb.from('glr_pedidos').select(campos)
      .gte('criado_em', new Date(inicio).toISOString())
      .lt('criado_em', new Date(inicio + DIA).toISOString()).order('criado_em'));
    salvarCacheDia(dia, rows);
    return rows;
  }

  // ── Leitura da base ──
  async function paginar(q) {
    const out = [];
    for (let off = 0; off < 30000; off += 1000) {
      const { data, error } = await q().range(off, off + 999);
      if (error) throw new Error(error.message);
      out.push(...(data || []));
      if (!data || data.length < 1000) break;
    }
    return out;
  }
  async function carregar() {
    if (st.historicoAtivo) return;
    if (st.carregando || typeof _sb === 'undefined') return;
    st.carregando = true; st.erro = null; render();
    try {
      if (cfgPortal && !st.contasPortal) {
        const ids = new Set((cfgPortal.contaIds || []).map(String));
        st.contasPortal = (await MarketplaceAPI.listAccounts() || []).filter(c => ids.has(String(c.external_id))).map(c => ({
          mkt: BaseDados.mktDe(c.marketplace), id: String(c.param_to_use?.shopId || c.param_to_use?.meliUserId || c.param_to_use?.amazon_account_id || c.param_to_use?.magalu_account_id || c.param_to_use?.shein_supplier_id || c.external_id), nome: c.tags?.find?.(t => t?.name)?.name || c.nickname || c.external_id,
        })).filter(c => c.mkt);
      }
      await carregarLancados();
      const { dia: hoje, inicio: iniHoje, inicioComparar: iniOntem } = periodo();
      const comparar = periodo().comparar;
      const [rh, ro, ra, base] = await Promise.all([
        pedidosDaData(hoje, iniHoje, true),
        pedidosDaData(comparar, iniOntem),
        _sb.from('glr_ads_diario').select('marketplace,conta_id,gasto').eq('data', hoje),
        BaseDados.carregar ? BaseDados.carregar() : Promise.resolve({}),
      ]);
      if (ra.error) throw new Error(ra.error.message);
      if (st.dia && st.dia !== hoje) { st.visitas = {}; st.visitasEm = 0; st.valorMostrado = 0; } // virou o dia
      st.baseInfo = base;
      st.hoje = rh; st.ontem = ro; st.ads = ra.data || []; st.dia = hoje; st.atualizadoEm = Date.now();
    } catch (e) { st.erro = e.message; }
    finally { st.carregando = false; render(); }
    if (!st.erro) { carregarVisitas(); carregarHistorico(); }
  }

  // A base automática cobre uma janela móvel, não qualquer data do calendário.
  // Busca só contas com lacuna e mantém o resultado na instância atual da tela.
  function contasFiltradas() {
    return [...contasCarteira().entries()].filter(([k, c]) => (st.mkt === 'todos' || c.mkt === st.mkt) && (!st.cliente || String(c.cli.id) === st.cliente) && (!st.conta || k === st.conta));
  }
  function cobertura(k, dia) {
    if (BaseDados.cobre?.(st.baseInfo[k], dia)) return true;
    return st.historico.get(`${dia}|${k}`)?.ok === true;
  }
  function lacunas() {
    const P = periodo();
    return [...new Set([P.dia, P.comparar])].flatMap(dia => contasFiltradas().filter(([k]) => !cobertura(k, dia)).map(([k, conta]) => ({ dia, k, conta })));
  }
  async function carregarHistorico() {
    if (st.carregando || st.historicoAtivo || st.erro || !st.dia || window._vmSt !== st) return;
    const fila = lacunas().filter(({dia, k}) => !st.historico.has(`${dia}|${k}`));
    if (!fila.length) { render(); return; }
    st.historicoAtivo = true; const geracao = st.geracao, total = fila.length; let feitas = 0;
    const ativo = () => geracao === st.geracao && window._vmSt === st;
    const trabalhador = async () => {
      while (fila.length && ativo()) {
        const {dia, k, conta} = fila.shift(), chave = `${dia}|${k}`;
        try {
          const pedidos = await VendometroHistorico.buscar((acao, params) => MarketplaceAPI._callPortal(acao, params), conta, dia, ativo);
          if (!ativo()) return;
          st.historico.set(chave, { ok: true, pedidos });
        } catch (e) {
          if (!ativo()) return;
          st.historico.set(chave, { ok: false, erro: (/refresh_token|token.*expired/i.test(String(e.message)) ? 'Há contas com conexão expirada. Reconecte-as em Integrações.' : String(e.message || 'Histórico indisponível.')) });
        }
        feitas++; st.historicoProg = `Buscando histórico no conector: ${feitas}/${total} contas/datas`; render();
      }
    };
    try { await Promise.all(Array.from({length: 3}, trabalhador)); }
    finally { if (ativo()) { st.historicoAtivo = false; st.historicoProg = ''; render(); if (!st.carregando) carregarHistorico(); } }
  }
  function pedidosDia(rows, dia) {
    const map = new Map(rows.map(p => [`${p.marketplace}:${p.conta_id}:${p.pedido_id}`, p]));
    for (const [k] of contasFiltradas()) {
      const hist = st.historico.get(`${dia}|${k}`);
      if (!hist?.ok) continue;
      // Substitui a conta incompleta inteira, nunca soma por cima da base parcial.
      for (const [id, p] of map) if (`${p.marketplace}:${p.conta_id}` === k) map.delete(id);
      for (const p of hist.pedidos) map.set(`${p.marketplace}:${p.conta_id}:${p.pedido_id}`, p);
    }
    return [...map.values()];
  }

  // Visitas da data selecionada das contas do Mercado Livre (a cada 10 min)
  let buscandoVisitas = false;
  async function carregarVisitas() {
    if (buscandoVisitas || Date.now() - st.visitasEm < 10 * 60e3) return;
    const ml = [...contasCarteira().values()].filter(c => c.mkt === 'ml');
    if (!ml.length) return;
    buscandoVisitas = true;
    const hoje = st.dia, instancia = window._vmSt; let feitas = 0;
    if (!hoje) { buscandoVisitas = false; return; }
    const fila = [...ml];
    const trabalhador = async () => {
      while (fila.length && st.dia === hoje && window._vmSt === instancia) {
        const c = fila.shift();
        try {
          const r = await MarketplaceAPI.call('ml_visits_user', { meliUserId: c.id, date_from: hoje, date_to: hoje });
          const v = r?.total_visits ?? r?.data?.total_visits;
          if (st.dia !== hoje || window._vmSt !== instancia) return;
          if (v != null) st.visitas[`ml:${c.id}`] = Number(v) || 0;
        } catch (e) {}
        feitas++; st.visitasProg = `visitas ${feitas}/${ml.length}`;
        if (feitas % 5 === 0) render();
      }
    };
    try { await Promise.all(Array.from({ length: 5 }, trabalhador)); if (st.dia === hoje) st.visitasEm = Date.now(); }
    finally { buscandoVisitas = false; st.visitasProg = ''; render(); if (st.dia && st.dia !== hoje && !st.carregando) carregarVisitas(); }
  }

  // ── Cálculo ──
  function calcular() {
    const contas = contasCarteira();
    // filtros: plataforma + cliente + conta. Com um cliente escolhido o ranking vira de CONTAS
    const passa = k => { const ct = contas.get(k); return (st.mkt === 'todos' || k.startsWith(st.mkt + ':')) && (!st.cliente || String(ct?.cli.id) === st.cliente) && (!st.conta || k === st.conta); };
    const porConta = !!st.cliente;
    const clientes = new Map();
    const linha = ct => { const id = porConta ? `${ct.mkt}:${ct.id}` : ct.cli.id; if (!clientes.has(id)) clientes.set(id, { nome: String(porConta ? ct.nome : ct.cli.nome || ''), fat: 0, ped: 0, un: 0, ads: 0, vis: 0, temML: false, mkts: new Set() }); return clientes.get(id); };
    for (const [k, ct] of contas) if (passa(k)) { const c = linha(ct); c.mkts.add(ct.mkt); if (ct.mkt === 'ml') c.temML = true; }
    const T = { fat: 0, ped: 0, un: 0, ads: 0, vis: 0, pedML: 0, fatOntem: 0, fatOntemAgora: 0, hoje: Array(24).fill(0), ontem: Array(24).fill(0) };
    const P = periodo();
    const limOntem = P.aoVivo ? P.inicioComparar + (Date.now() - P.inicio) : P.inicioComparar + DIA - 1;
    const doCliente = []; // pedidos válidos do cliente escolhido (ou do portal): base dos produtos mais vendidos
    for (const p of pedidosDia(st.hoje, P.dia)) {
      const k = `${p.marketplace}:${p.conta_id}`, ct = contas.get(k);
      if (!window.GLRStatusPedido.valido(p) || !ct || !passa(k)) continue; // só válidos: sem cancelado, reembolsado ou em aberto
      const v = Number(p.valor_bruto) || 0, t = new Date(p.criado_em).getTime();
      const u = (Array.isArray(p.itens) ? p.itens : []).reduce((s, i) => s + (Number(i.qtd) || 1), 0) || 1;
      T.fat += v; T.ped++; T.un += u; T.hoje[horaBRT(t)] += v; if (ct.mkt === 'ml') T.pedML++;
      const c = linha(ct); c.fat += v; c.ped++; c.un += u;
      if (porConta) doCliente.push(p);
    }
    for (const p of pedidosDia(st.ontem, P.comparar)) {
      const k = `${p.marketplace}:${p.conta_id}`;
      if (!window.GLRStatusPedido.valido(p) || !contas.has(k) || !passa(k)) continue;
      const v = Number(p.valor_bruto) || 0, t = new Date(p.criado_em).getTime();
      T.fatOntem += v; T.ontem[horaBRT(t)] += v; if (t <= limOntem) T.fatOntemAgora += v;
    }
    for (const a of st.ads) {
      const k = `${BaseDados.mktDe(a.marketplace)}:${a.conta_id}`, ct = contas.get(k);
      if (!ct || !passa(k)) continue;
      const g = Number(a.gasto) || 0; T.ads += g; linha(ct).ads += g;
    }
    for (const [k, v] of Object.entries(st.visitas)) {
      const ct = contas.get(k); if (!ct || !passa(k)) continue;
      T.vis += v; linha(ct).vis += v;
    }
    T.clientes = [...clientes.values()].sort((a, b) => b.fat - a.fat || b.ped - a.ped || a.nome.localeCompare(b.nome));
    T.vendendo = T.clientes.filter(c => c.ped > 0).length;
    if (porConta) {
      const r = window.GLRVendometro.produtosMaisVendidos(doCliente);
      T.produtos = r.lista.sort(st.prodOrdem === 'fat' ? (a, b) => b.fat - a.fat || b.un - a.un : (a, b) => b.un - a.un || b.fat - a.fat);
      T.semItens = r.semItens;
    }
    return T;
  }

  // ── Tela ──
  function contarAte(el, alvo) {
    const de = st.valorMostrado, ini = performance.now(), dur = de === alvo ? 0 : 900;
    st.valorMostrado = alvo;
    const passo = agora => {
      const p = dur ? Math.min(1, (agora - ini) / dur) : 1, e = 1 - Math.pow(1 - p, 3);
      el.textContent = (de + (alvo - de) * e).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      if (p < 1) requestAnimationFrame(passo);
    };
    requestAnimationFrame(passo);
  }

  function render() {
    if (window._vmSt !== st) return parar();
    const root = document.getElementById('vm-root'); if (!root) return;
    montarSeletores();
    const P = periodo();
    for (const id of ['vm-data', 'vm-comparar']) { const e = document.getElementById(id); if (e) { e.disabled = st.carregando; e.max = id === 'vm-comparar' ? P.dia : isoDia(Date.now()); } }
    const dataInput = document.getElementById('vm-data'); if (dataInput) dataInput.value = P.dia;
    const compararInput = document.getElementById('vm-comparar'); if (compararInput) compararInput.value = P.comparar;
    const hojeBtn = document.getElementById('vm-voltar-hoje'); if (hojeBtn) hojeBtn.disabled = st.carregando;
    const T = calcular();
    const faltam = lacunas();
    const varPct = T.fatOntemAgora > 0 ? (T.fat / T.fatOntemAgora - 1) * 100 : null;
    const tacos = T.fat > 0 ? T.ads / T.fat * 100 : 0;
    const conv = T.vis > 0 ? T.pedML / T.vis * 100 : null;
    const temVisitas = Object.keys(st.visitas).length > 0;
    const visTxt = st.mkt !== 'todos' && st.mkt !== 'ml' ? '—' : (temVisitas ? N(T.vis) : '…');

    const big = document.getElementById('vm-total');
    if (big) contarAte(big, T.fat);
    const setTxt = (id, html) => { const e = document.getElementById(id); if (e) e.innerHTML = html; };
    // Comparativo compacto no destaque, mesmo quando o histórico ainda é parcial.
    const comparacao = `vs ${h(rotuloDia(P.comparar).toLowerCase())}${P.aoVivo ? ' até esta hora' : ' · dia completo'}: ${R$(T.fatOntemAgora, 0)}`;
    setTxt('vm-var', varPct == null
      ? `${comparacao} · ${faltam.length ? 'histórico parcial, sem base para percentual' : 'sem base para percentual'}`
      : `<b class="${varPct >= 0 ? 'vm-up' : 'vm-down'}">${varPct >= 0 ? '▲' : '▼'} ${Math.abs(varPct).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%</b> ${comparacao}${faltam.length ? ' <small>(variação parcial)</small>' : ''}`);

    const met = (rot, val, sub = '') => `<div class="vm-met"><span>${rot}</span><b>${val}</b>${sub ? `<small>${sub}</small>` : ''}</div>`;
    setTxt('vm-metricas',
      met('Pedidos', N(T.ped)) + met('Unidades', N(T.un)) +
      met('Ticket médio', R$(T.ped ? T.fat / T.ped : 0)) + met(st.cliente ? 'Contas vendendo' : 'Clientes vendendo', `${T.vendendo}<i>/${T.clientes.length}</i>`) +
      met('ADS investido', R$(T.ads, 0), rotuloDia(P.dia)) + met('TACOS', T.fat > 0 ? tacos.toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + '%' : '—', 'ADS ÷ vendas') +
      met('Visitas', visTxt, st.mkt !== 'todos' && st.mkt !== 'ml' ? 'só Mercado Livre informa' : 'Mercado Livre') + met('Conversão', conv == null ? '—' : conv.toLocaleString('pt-BR', { maximumFractionDigits: 2 }) + '%', 'pedidos ML ÷ visitas'));

    setTxt('vm-graf-periodo', `por hora · ${h(rotuloDia(P.dia))} × ${h(rotuloDia(P.comparar))}`);
    setTxt('vm-rank-periodo', `vendas de ${h(rotuloDia(P.dia).toLowerCase())}`);

    setTxt('vm-historico-status', st.historicoProg ? h(st.historicoProg) : faltam.length ? `Vendas encontradas em ${h(dataCurta(P.comparar))}${P.aoVivo ? ' até esta hora' : ''}: ${R$(T.fatOntemAgora)} (parcial). Histórico não carregado em ${faltam.length} contas/datas. Os valores disponíveis são parciais; isso não significa zero vendas. ${[...new Set(faltam.map(({dia,k}) => st.historico.get(`${dia}|${k}`)?.erro).filter(Boolean))].slice(0,2).map(h).join(' · ')} <button class="btn btn-secondary" onclick="window._vmRepetirHistorico()">Tentar novamente</button>` : '');

    const lista = st.todos ? T.clientes : T.clientes.slice(0, 10);
    const nomeVis = (c, i) => oculta('nomes') ? `${st.cliente ? 'Conta' : 'Cliente'} ${i + 1}` : c.nome;
    document.getElementById('vm-root')?.classList.toggle('vm-sem-painel', oculta('painel'));
    setTxt('vm-ranking', lista.map((c, i) => `
      <div class="vm-cli">
        <span class="vm-pos ${i < 3 && c.fat > 0 ? 'p' + (i + 1) : ''}">${i + 1}</span>
        <div class="vm-cli-n">
          <div class="vm-cli-t"><b title="${h(nomeVis(c, i))}">${h(nomeVis(c, i))}</b>${[...c.mkts].map(m => `<span class="vm-tag" style="--c:${MKT[m].cor}" title="${MKT[m].nome}">${MKT[m].sigla}</span>`).join('')}</div>
          ${oculta('linha') ? '' : `<div class="vm-cli-s"><span>${N(c.ped)} ped.</span><span>ADS ${R$(c.ads, 0)}</span><span>${c.temML ? (temVisitas ? N(c.vis) : '…') : '—'} visitas</span></div>`}
        </div>
        <div class="vm-cli-v">${oculta('valores') ? '<span class="vm-oculto">R$ ••••</span>' : R$(c.fat)}</div>
      </div>`).join('') || `<div class="vm-vazio">Nenhuma conta ${st.cliente ? 'deste cliente ' : 'vinculada '}nesta plataforma.</div>`);
    setTxt('vm-ver-todos', T.clientes.length > 10 ? `<button onclick="window._vmTodos()">${st.todos ? 'Mostrar top 10' : `Ver todos os ${T.clientes.length} ${st.cliente ? 'contas' : 'clientes'}`}</button>` : '');

    desenharProdutos(T, P);

    setTxt('vm-status', st.erro ? `<span style="color:var(--red)">⚠ ${h(st.erro)}</span>`
      : `${st.carregando ? '⏳ atualizando…' : `atualizado às ${new Date(st.atualizadoEm || Date.now()).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`} · base sincroniza a cada 15 min${st.lancados && !st.cliente ? ` · só os ${st.lancados.size} clientes com a comissão do mês lançada` : ''}${st.visitasProg ? ' · ' + st.visitasProg : ''}`);

    desenharGrafico(T);
  }

  // Produtos mais vendidos: só com um cliente escolhido (ou no portal, que já é de um cliente)
  function desenharProdutos(T, P) {
    const card = document.getElementById('vm-prod-card'); if (!card) return;
    card.hidden = !T.produtos;
    if (!T.produtos) return;
    setTxt2('vm-prod-periodo', `${st.prodOrdem === 'fat' ? 'por faturamento' : 'por unidades'} · vendas de ${h(rotuloDia(P.dia).toLowerCase())}`);
    for (const b of document.querySelectorAll('.vm-prod-ordem button')) b.classList.toggle('on', b.dataset.v === st.prodOrdem);
    const lista = st.prodTodos ? T.produtos : T.produtos.slice(0, 10);
    const topo = Math.max(...lista.map(x => st.prodOrdem === 'fat' ? x.fat : x.un), 0) || 1;
    const pct = x => T.fat > 0 ? x.fat / T.fat * 100 : 0;
    const num = v => v.toLocaleString('pt-BR', { maximumFractionDigits: v < 10 ? 1 : 0 });
    setTxt2('vm-produtos', lista.map((x, i) => `
      <div class="vm-prod">
        <span class="vm-pos ${i < 3 ? 'p' + (i + 1) : ''}">${i + 1}</span>
        <div class="vm-cli-n">
          <div class="vm-cli-t"><b title="${h(x.nome)}">${h(x.nome)}</b>${MKT[x.mkt] ? `<span class="vm-tag" style="--c:${MKT[x.mkt].cor}" title="${MKT[x.mkt].nome}">${MKT[x.mkt].sigla}</span>` : ''}</div>
          ${oculta('linha') ? '' : `<div class="vm-cli-s">${st.prodOrdem === 'fat' ? `<span>${N(x.un)} un.</span>` : ''}<span>${N(x.ped)} ped.</span>${oculta('valores') ? '' : `<span>${num(pct(x))}% das vendas</span>`}</div>`}
          <div class="vm-prod-barra"><i style="width:${Math.max(2, (st.prodOrdem === 'fat' ? x.fat : x.un) / topo * 100).toFixed(1)}%"></i></div>
        </div>
        <div class="vm-cli-v">${st.prodOrdem === 'un' ? `<span>${N(x.un)} un.</span>` : ''}<span class="${st.prodOrdem === 'un' ? 'vm-prod-sub' : ''}">${oculta('valores') ? '<span class="vm-oculto">R$ ••••</span>' : R$(x.fat)}</span></div>
      </div>`).join('') || `<div class="vm-vazio">${st.carregando ? 'Carregando…' : `Nenhum produto vendido ${P.aoVivo ? 'hoje' : 'em ' + h(dataCurta(P.dia))}${st.mkt !== 'todos' ? ' nesta plataforma' : ''}.`}</div>`);
    setTxt2('vm-prod-todos', (T.produtos.length > 10 ? `<button onclick="window._vmProdTodos()">${st.prodTodos ? 'Mostrar top 10' : `Ver todos os ${T.produtos.length} produtos`}</button>` : '')
      + (T.semItens ? `<div class="vm-prod-nota">${N(T.semItens)} ${T.semItens === 1 ? 'pedido ainda sem' : 'pedidos ainda sem'} detalhe dos produtos (entram no total, não na lista).</div>` : ''));
  }
  function setTxt2(id, html) { const e = document.getElementById(id); if (e) e.innerHTML = html; }

  function desenharGrafico(T) {
    const cv = document.getElementById('vm-grafico'); if (!cv || typeof Chart === 'undefined') return;
    const P = periodo();
    const hAgora = P.aoVivo ? horaBRT(Date.now()) : 23;
    const faltam = lacunas();
    const serie = (dia, valores) => {
      const parcial = faltam.some(x => x.dia === dia);
      const disponivel = !parcial || valores.some(v => v > 0) || contasFiltradas().some(([k]) => cobertura(k, dia));
      return { label: rotuloDia(dia) + (parcial ? ' (parcial)' : ''), data: disponivel ? valores : Array(24).fill(null) };
    };
    const atual = serie(P.dia, T.hoje), comparacao = serie(P.comparar, T.ontem);
    const hoje = atual.data.map((v, i) => (i <= hAgora ? v : null));
    if (st.grafico && st.grafico.canvas === cv) {
      st.grafico.data.datasets[0].label = atual.label;
      st.grafico.data.datasets[1].label = comparacao.label;
      st.grafico.data.datasets[0].data = hoje;
      st.grafico.data.datasets[0].pointRadius = hoje.map((v, i) => (i === hAgora ? 5 : 0));
      st.grafico.data.datasets[1].data = comparacao.data;
      st.grafico.stop(); st.grafico.update(); return; // 'none' durante a animação inicial deixava as linhas no zero
    }
    const css = getComputedStyle(document.documentElement);
    const v = (n, d) => (css.getPropertyValue(n) || '').trim() || d;
    const cor = { texto: v('--text-muted', '#8a8ba3'), fundo: v('--bg-card', '#16161f'), borda: v('--border', 'rgba(255,255,255,.08)'), titulo: v('--text-primary', '#f1f1f8') };
    const grad = ctx => { const { chartArea: a } = ctx.chart; if (!a) return '#6d6ff5'; const g = ctx.chart.ctx.createLinearGradient(0, a.top, 0, a.bottom); g.addColorStop(0, '#6d6ff566'); g.addColorStop(1, '#6d6ff500'); return g; };
    const curto = x => x >= 1e6 ? (x / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + 'M' : x >= 1e3 ? (x / 1e3).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + 'k' : String(x);
    st.grafico = new Chart(cv, {
      type: 'line',
      data: {
        labels: Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0') + 'h'),
        datasets: [
          { label: atual.label, data: hoje, borderColor: '#6d6ff5', backgroundColor: grad, fill: 'origin', borderWidth: 2.5, tension: 0.35, cubicInterpolationMode: 'monotone',
            pointRadius: hoje.map((v, i) => (i === hAgora ? 5 : 0)), pointBackgroundColor: '#6d6ff5', pointBorderColor: '#fff', pointBorderWidth: 2, pointHoverRadius: 5 },
          { label: comparacao.label, data: comparacao.data, borderColor: '#1baf7a', borderDash: [5, 4], borderWidth: 1.8, tension: 0.35, cubicInterpolationMode: 'monotone', pointRadius: 0, pointHoverRadius: 4, fill: false },
        ],
      },
      options: {
        responsive: true, maintainAspectRatio: false, animation: { duration: 400 },
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: { align: 'end', labels: { color: cor.texto, usePointStyle: true, pointStyle: 'circle', boxWidth: 7, boxHeight: 7, font: { size: 11 } } },
          tooltip: { backgroundColor: cor.fundo, titleColor: cor.titulo, bodyColor: cor.texto, borderColor: cor.borda, borderWidth: 1, padding: 10, cornerRadius: 10, usePointStyle: true,
            callbacks: { title: it => `das ${it[0].label.replace('h', '')}:00 às ${it[0].label.replace('h', '')}:59`, label: c => ` ${c.dataset.label}: ${c.raw == null ? '—' : R$(c.raw)}` } },
        },
        scales: {
          x: { grid: { display: false }, border: { display: false }, ticks: { color: cor.texto, font: { size: 10 }, maxRotation: 0, autoSkipPadding: 10 } },
          y: { beginAtZero: true, grid: { color: 'rgba(140,140,170,.12)' }, border: { display: false }, ticks: { color: cor.texto, font: { size: 10 }, maxTicksLimit: 6, callback: x => 'R$ ' + curto(x) } },
        },
      },
    });
  }

  // relógio do topo
  function relogio() {
    const e = document.getElementById('vm-relogio'); if (!e) return false;
    const d = new Date();
    e.textContent = `${d.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })} ${d.toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo' })} (Brasília)`;
    return true;
  }

  // ── Ações ──
  window._vmData = (campo, valor) => {
    if (st.carregando) return;
    if (campo !== 'hoje' && !dataValida(valor)) { render(); return; }
    if (campo === 'hoje') { st.filtroDia = ''; st.compararDia = ''; }
    else if (campo === 'data') { st.filtroDia = valor; st.compararDia = ''; }
    else if (campo === 'comparar') { if (valor > periodo().dia) { render(); return; } st.compararDia = valor; }
    else return;
    st.geracao++; st.historicoAtivo = false; st.historicoProg = '';
    st.hoje = []; st.ontem = []; st.ads = []; st.visitas = {}; st.visitasEm = 0; st.visitasProg = ''; st.dia = null; st.valorMostrado = 0;
    carregar();
  };
  window._vmRepetirHistorico = () => { if (st.historicoAtivo) return; for (const [k, v] of st.historico) if (!v.ok) st.historico.delete(k); carregarHistorico(); };
  function salvarSel() { try { localStorage.setItem('glr_vm_sel', JSON.stringify({ cliente: st.cliente, conta: st.conta, gestor: st.gestor })); } catch (e) {} }
  window._vmCliente = v => { st.cliente = v; GLR.ctx?.definir(v, true); st.conta = ''; st.todos = false; st.prodTodos = false; salvarSel(); render(); carregarHistorico(); };
  window._vmGestor = v => { st.gestor = v; st.cliente = ''; st.conta = ''; st.todos = false; GLR.ctx?.definir('', true); salvarSel(); render(); carregarHistorico(); };
  window._vmConta = v => { st.conta = v; salvarSel(); render(); carregarHistorico(); };
  // listas de cliente e conta (só clientes com conta vinculada)
  // reescrever as opções fecha a lista aberta (o Vendômetro redesenha várias vezes enquanto as contas chegam):
  // só troca quando as opções mudaram e nunca com a lista em uso
  const porOpcoes = (sel, html) => { if (!sel || document.activeElement === sel || sel._vmHtml === html) return; sel.innerHTML = html; sel._vmHtml = html; };
  function montarSeletores() {
    const contas = [...contasCarteira(true).entries()];
    const clientes = new Map(); for (const [, ct] of contas) clientes.set(String(ct.cli.id), ct.cli.nome);
    if (st.cliente && clientes.size && !clientes.has(st.cliente) && !cfgPortal) { st.cliente = ''; st.conta = ''; } // antes das contas carregarem não zera a escolha
    const doCli = contas.filter(([, ct]) => String(ct.cli.id) === st.cliente);
    if (st.conta && !doCli.some(([k]) => k === st.conta)) st.conta = '';
    const sc = document.getElementById('vm-sel-cliente'), sk = document.getElementById('vm-sel-conta');
    const sg = document.getElementById('vm-sel-gestor');
    if (sg) {
      sg.hidden = !!cfgPortal;
      const gs = (GLR.gestores || []).slice().sort((x, y) => String(x.nome).localeCompare(String(y.nome), 'pt-BR'));
      if (st.gestor && gs.length && !gs.some(g => String(g.id) === st.gestor)) st.gestor = '';
      if (!cfgPortal) porOpcoes(sg, `<option value="">Todos os gestores</option>` + gs.map(g => `<option value="${h(String(g.id))}" ${String(g.id) === st.gestor ? 'selected' : ''}>${h(g.nome)}</option>`).join(''));
    }
    if (sc) sc.hidden = !!cfgPortal || oculta('nomes');
    if (sc && !cfgPortal) porOpcoes(sc, `<option value="">Todos os clientes</option>` + [...clientes].sort((a, b) => String(a[1]).localeCompare(String(b[1]))).map(([id, n]) => `<option value="${h(id)}" ${id === st.cliente ? 'selected' : ''}>${h(n)}</option>`).join(''));
    if (sc && !cfgPortal && !oculta('nomes')) GLR.ctx?.ajustarSeletor?.(sc, { cliente: true, semTodas: true, disparar: false }); // cliente em foco: o seletor de cliente vira o nome dele
    if (sk) { sk.hidden = doCli.length < 2 || oculta('nomes'); porOpcoes(sk, `<option value="">Todas as contas</option>` + doCli.map(([k, ct]) => `<option value="${h(k)}" ${k === st.conta ? 'selected' : ''}>${MKT[ct.mkt].sigla} · ${h(ct.nome)}</option>`).join('')); }
    const nomeCli = clientes.get(st.cliente), conta = doCli.find(([k]) => k === st.conta)?.[1];
    const t = document.getElementById('vm-hoje'); if (t) t.textContent = `Vendas ${rotuloDia(periodo().dia).toLowerCase()} · ${nomeCli ? (oculta('nomes') ? (conta ? `${MKT[conta.mkt].sigla} · conta selecionada` : 'cliente selecionado') : nomeCli + (conta ? ` · ${MKT[conta.mkt].sigla} ${conta.nome}` : '')) : (st.gestor ? `carteira de ${(GLR.gestores || []).find(g => String(g.id) === st.gestor)?.nome || 'gestor'}` : 'carteira GLR')}`;
    const r = document.getElementById('vm-rank-t'); if (r) r.textContent = st.cliente ? 'Ranking das contas' : 'Ranking de clientes';
  }
  window._vmMkt = v => { st.mkt = v; try { localStorage.setItem('glr_vm_mkt', v); } catch (e) {} document.querySelectorAll('.vm-filtro button').forEach(b => b.classList.toggle('on', b.dataset.v === v)); render(); carregarHistorico(); };
  // Modo foto
  function pintarFoto() {
    const b = document.getElementById('vm-foto-btn'); if (b) b.classList.toggle('on', st.foto.on);
    const m = document.getElementById('vm-foto-menu'); if (!m) return;
    const op = (k, t) => `<label class="vm-foto-op ${st.foto.on ? '' : 'off'}"><input type="checkbox" id="vm-foto-${k}" ${st.foto[k] ? 'checked' : ''} ${st.foto.on ? '' : 'disabled'} onchange="window._vmFotoOp('${k}', this.checked)"> ${t}</label>`;
    m.innerHTML = `<label class="vm-foto-on"><input type="checkbox" id="vm-foto-on" ${st.foto.on ? 'checked' : ''} onchange="window._vmFotoOp('on', this.checked)"> <b>Modo foto</b></label>
      <div class="vm-foto-dica">Esconde dados para tirar print e postar.</div>
      ${op('nomes', 'Ocultar nomes das lojas')}${op('linha', 'Ocultar pedidos, ADS e visitas do ranking')}${op('valores', 'Ocultar valor de cada loja')}${op('painel', 'Ocultar painel de métricas principais')}`;
  }
  window._vmFotoOp = (k, v) => { st.foto[k] = v; try { localStorage.setItem('glr_vm_foto', JSON.stringify(st.foto)); } catch (e) {} pintarFoto(); render(); };
  window._vmFotoMenu = ev => {
    ev?.stopPropagation();
    const m = document.getElementById('vm-foto-menu'); if (!m) return;
    m.hidden = !m.hidden; if (!m.hidden) pintarFoto();
  };
  if (!window._vmFotoFora) { window._vmFotoFora = true; document.addEventListener('click', ev => { const m = document.getElementById('vm-foto-menu'); if (m && !m.hidden && !ev.target.closest('.vm-foto')) m.hidden = true; }); }
  window._vmTodos = () => { st.todos = !st.todos; render(); };
  window._vmProdTodos = () => { st.prodTodos = !st.prodTodos; render(); };
  window._vmProdOrdem = v => { st.prodOrdem = v === 'fat' ? 'fat' : 'un'; try { localStorage.setItem('glr_vm_prod_ordem', st.prodOrdem); } catch (e) {} render(); };
  window._vmTelaCheia = () => { const e = document.querySelector('.vm'); if (!document.fullscreenElement) e?.requestFullscreen?.(); else document.exitFullscreen?.(); };

  const filtro = [['todos', 'Todas'], ['ml', 'Mercado Livre'], ['shopee', 'Shopee'], ['amazon', 'Amazon'], ['tiktok', 'TikTok'], ['magalu', 'Magalu'], ['shein', 'Shein']];
  el.innerHTML = `<div class="vm">
    <div class="vm-hero">
      <img class="vm-marca-agua" src="logo.png" alt="">
      <div class="vm-topo">
        <div class="vm-marca"><img src="logo.png" alt="GLR"><div><b>GLR Consultoria</b><span>Gestão de marketplaces</span></div></div>
        <div class="vm-titulo"><i></i><span>Vendômetro</span><i></i></div>
        <div class="vm-acoes vm-acoes-dir"></div>
      </div>
      <div class="vm-barra">
        <div class="vm-acoes">
          <select class="vm-sel" id="vm-sel-gestor" onchange="window._vmGestor(this.value)" aria-label="Gestor"></select>
          <select class="vm-sel" id="vm-sel-cliente" onchange="window._vmCliente(this.value)" aria-label="Cliente"></select>
          <select class="vm-sel" id="vm-sel-conta" onchange="window._vmConta(this.value)" hidden></select>
          <div class="vm-filtro">${filtro.map(([v, t]) => `<button data-v="${v}" class="${st.mkt === v ? 'on' : ''}" onclick="window._vmMkt('${v}')">${t}</button>`).join('')}</div>
          <div class="vm-foto"><button class="vm-cheia ${st.foto.on ? 'on' : ''}" id="vm-foto-btn" title="Modo foto: ocultar nomes e números para print" onclick="window._vmFotoMenu(event)"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg></button><div class="vm-foto-menu" id="vm-foto-menu" hidden></div></div>
          <button class="vm-cheia" title="Tela cheia" onclick="window._vmTelaCheia()">⛶</button>
        </div>
      </div>
      <div class="vm-datas">
        <label>Data das vendas<input class="vm-sel" type="date" id="vm-data" onchange="window._vmData('data', this.value)"></label>
        <label>Comparar com<input class="vm-sel" type="date" id="vm-comparar" onchange="window._vmData('comparar', this.value)"></label>
        <button class="vm-sel" id="vm-voltar-hoje" onclick="window._vmData('hoje')">Voltar para hoje</button>
      </div>
      <div class="vm-hoje" id="vm-hoje">Vendas hoje · carteira GLR</div>
      <div class="vm-relogio" id="vm-relogio"></div>
      <div><div class="vm-total"><span class="vm-rs">R$</span><span id="vm-total">0,00</span></div></div>
      <div class="vm-var" id="vm-var"></div>
    </div>
    <div class="vm-grid" id="vm-root">
      <div class="vm-card"><div class="vm-card-t">Métricas principais</div><div class="vm-mets" id="vm-metricas"></div></div>
      <div class="vm-card"><div class="vm-card-t">Tendência de vendas <small id="vm-graf-periodo">por hora · hoje × ontem</small></div><div class="vm-graf"><canvas id="vm-grafico"></canvas></div></div>
      <div class="vm-card"><div class="vm-card-t"><span id="vm-rank-t">Ranking de clientes</span> <small id="vm-rank-periodo">vendas de hoje</small></div><div class="vm-rank" id="vm-ranking"></div><div class="vm-todos" id="vm-ver-todos"></div></div>
      <div class="vm-card vm-prod-card" id="vm-prod-card" hidden>
        <div class="vm-card-t vm-prod-t"><span>Produtos mais vendidos <small id="vm-prod-periodo"></small></span>
          <div class="vm-prod-ordem" role="group" aria-label="Ordenar produtos"><button data-v="un" onclick="window._vmProdOrdem('un')">Unidades</button><button data-v="fat" onclick="window._vmProdOrdem('fat')">Faturamento</button></div></div>
        <div class="vm-prods" id="vm-produtos"></div><div class="vm-todos" id="vm-prod-todos"></div>
      </div>
    </div>
    <div class="vm-historico-aviso" id="vm-historico-status" role="status" aria-live="polite"></div>
    <div class="vm-rodape"><img src="logo.png" alt=""><span>GLR Consultoria · consultoriaglr.com.br</span><span class="vm-status" id="vm-status"></span></div>
  </div>
  <style>
    .vm{--vm-ind:#6d6ff5;padding:0 0 18px}
    .vm:fullscreen{overflow:auto;padding:16px;background:var(--bg-base,#0d0d14)}
    .vm-hero{position:relative;overflow:hidden;border-radius:18px;padding:18px 28px 30px;text-align:center;color:#fff;
      background:radial-gradient(1200px 400px at 85% -20%,#4b48d8 0%,transparent 60%),linear-gradient(135deg,#07070f 0%,#141634 55%,#262a7a 100%)}
    .vm-historico-aviso{font-size:12px;line-height:1.5;color:var(--text-muted,#9295a6);margin:16px 8px 8px;text-align:center;overflow-wrap:anywhere}\n    .vm-datas{position:relative;display:flex;justify-content:center;align-items:flex-end;gap:12px;flex-wrap:wrap;margin-top:20px}
    .vm-datas label{display:flex;flex-direction:column;gap:5px;text-align:left;font-size:12px;color:rgba(255,255,255,.8)}
    .vm-datas input{color-scheme:dark;min-height:34px}.vm-datas button{min-height:34px;cursor:pointer}.vm-datas :disabled{opacity:.55;cursor:wait}
    .vm-marca-agua{position:absolute;right:-60px;top:50%;transform:translateY(-50%) rotate(-8deg);width:420px;height:420px;object-fit:contain;mix-blend-mode:screen;opacity:.09;pointer-events:none}
    .vm-topo{position:relative;display:grid;grid-template-columns:1fr auto 1fr;align-items:center;gap:12px}
    .vm-marca{display:flex;align-items:center;gap:10px;text-align:left}
    .vm-marca img{width:58px;height:58px;object-fit:contain;mix-blend-mode:screen}
    .vm-marca b{display:block;font-size:14px;letter-spacing:.02em}.vm-marca span{font-size:11px;opacity:.6}
    .vm-titulo{display:flex;align-items:center;gap:14px;font-size:24px;font-weight:800;letter-spacing:.06em;text-transform:uppercase}
    .vm-titulo i{width:70px;height:1px;background:rgba(255,255,255,.45)}
    .vm-acoes{display:flex;justify-content:flex-end;gap:8px;align-items:center}
    .vm-barra{position:relative;display:flex;justify-content:center;margin-top:12px}
    .vm-barra .vm-acoes{justify-content:center;flex-wrap:wrap}
    .vm-filtro{display:flex;border:1px solid rgba(255,255,255,.25);border-radius:9px;overflow:hidden}
    .vm-filtro button{white-space:nowrap;background:none;border:0;color:rgba(255,255,255,.75);font-size:12px;padding:6px 10px;cursor:pointer}
    .vm-filtro button.on{background:rgba(255,255,255,.95);color:#141634;font-weight:700}
    .vm-sel{background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.25);border-radius:9px;color:#fff;font-size:12px;padding:6px 8px;max-width:190px}
    .vm-sel option{color:#141634}
    .vm-cheia{background:none;border:1px solid rgba(255,255,255,.25);border-radius:9px;color:#fff;width:32px;height:30px;cursor:pointer;font-size:15px}
    .vm-hoje{position:relative;margin-top:14px;font-size:26px;font-weight:800}
    .vm-relogio{position:relative;display:inline-block;margin-top:8px;background:rgba(109,111,245,.9);padding:4px 14px;border-radius:6px;font-size:14px;font-weight:600;font-variant-numeric:tabular-nums}
    .vm-total{position:relative;display:inline-flex;align-items:baseline;gap:14px;margin-top:16px;background:#fff;color:#141634;border-radius:14px;padding:10px 44px 14px;box-shadow:0 18px 50px rgba(0,0,0,.35);font-variant-numeric:tabular-nums}
    .vm-rs{font-size:40px;font-weight:800;color:var(--vm-ind)}
    #vm-total{font-size:84px;font-weight:900;letter-spacing:-.02em;line-height:1}
    .vm-var{position:relative;margin-top:12px;font-size:13px;color:rgba(255,255,255,.75)}
    .vm-up{color:#4ade80}.vm-down{color:#f87171}
    .vm-foto{position:relative}.vm-cheia{display:inline-grid;place-items:center}.vm-cheia.on{background:#fff;color:#262a7a;border-color:#fff}
    .vm-foto-menu{position:absolute;right:0;top:38px;z-index:20;width:290px;background:var(--bg-card);color:var(--text-primary);border:1px solid var(--border);border-radius:12px;box-shadow:var(--shadow);padding:12px;display:flex;flex-direction:column;gap:8px;text-align:left}
    .vm-foto-menu[hidden]{display:none}
    .vm-foto-menu label{display:flex;align-items:center;gap:8px;font-size:13px;cursor:pointer}.vm-foto-menu input{accent-color:var(--accent);width:15px;height:15px}
    .vm-foto-op.off{opacity:.45;cursor:default}.vm-foto-dica{font-size:11.5px;color:var(--text-muted);margin:-4px 0 4px 23px}
    .vm-foto-on{padding-bottom:2px}.vm-oculto{color:var(--text-muted);letter-spacing:1px}
    .vm-grid.vm-sem-painel{grid-template-columns:minmax(0,1.5fr) minmax(320px,1fr)}.vm-grid.vm-sem-painel>.vm-card:first-child{display:none}
    @media (max-width:1180px){.vm-grid.vm-sem-painel{grid-template-columns:1fr}}
    .vm-grid{display:grid;grid-template-columns:minmax(260px,320px) minmax(0,1.3fr) minmax(320px,1fr);gap:16px;margin-top:18px}
    @media (max-width:1180px){.vm-grid{grid-template-columns:1fr 1fr}.vm-grid>.vm-card:nth-child(2){grid-column:1/-1;order:-1}}
    @media (max-width:1100px){.vm-topo{grid-template-columns:1fr}.vm-acoes,.vm-marca{justify-content:center;flex-wrap:wrap}}
    @media (max-width:720px){.vm-grid{grid-template-columns:1fr}.vm-topo{grid-template-columns:1fr}.vm-acoes,.vm-marca{justify-content:center}#vm-total{font-size:48px}.vm-rs{font-size:24px}.vm-total{padding:8px 20px}.vm-titulo i{display:none}}
    .vm-card{background:var(--bg-card);border:1px solid var(--border);border-radius:14px;padding:16px 18px;min-width:0;display:flex;flex-direction:column}
    .vm-card-t{font-size:15px;font-weight:700;color:var(--text-primary);margin-bottom:12px}.vm-card-t small{font-weight:400;font-size:11px;color:var(--text-muted);margin-left:6px}
    .vm-mets{display:grid;grid-template-columns:1fr 1fr;border-top:1px solid var(--border);border-left:1px solid var(--border);flex:1}
    .vm-met{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;padding:14px 6px;border-right:1px solid var(--border);border-bottom:1px solid var(--border);text-align:center}
    .vm-met span{font-size:12px;color:var(--vm-ind);font-weight:600}
    .vm-met b{font-size:20px;color:var(--text-primary);font-variant-numeric:tabular-nums}.vm-met b i{font-style:normal;font-size:13px;color:var(--text-muted)}
    .vm-met small{font-size:10px;color:var(--text-muted)}
    .vm-graf{position:relative;flex:1;min-height:340px}
    .vm-rank{display:flex;flex-direction:column;gap:6px;max-height:420px;overflow:auto;padding-right:2px}
    .vm-cli{display:grid;grid-template-columns:26px minmax(0,1fr) auto;gap:10px;align-items:center;padding:9px 10px;border-radius:10px;background:var(--bg-card-hover)}
    .vm-pos{width:24px;height:24px;border-radius:50%;display:grid;place-items:center;font-size:12px;font-weight:800;color:var(--text-muted)}
    .vm-pos.p1{background:#f5c542;color:#3a2a00}.vm-pos.p2{background:#cfd4dc;color:#2a2f38}.vm-pos.p3{background:#d99a62;color:#3a1f08}
    .vm-cli-t{display:flex;align-items:center;gap:5px;min-width:0}
    .vm-cli-t b{font-size:13px;color:var(--text-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .vm-tag{flex:none;font-size:9.5px;font-weight:800;color:var(--c);background:color-mix(in srgb,var(--c) 16%,transparent);padding:1px 5px;border-radius:4px}
    .vm-cli-s{display:flex;flex-wrap:wrap;gap:4px 10px;font-size:11px;color:var(--text-muted);margin-top:2px;font-variant-numeric:tabular-nums}
    .vm-cli-v{font-size:14px;font-weight:800;color:var(--vm-ind);white-space:nowrap;font-variant-numeric:tabular-nums}
    .vm-todos button{margin-top:10px;width:100%;background:none;border:1px dashed var(--border);border-radius:9px;padding:7px;color:var(--text-secondary);cursor:pointer;font-size:12px}
    .vm-prod-card{grid-column:1/-1}.vm-prod-card[hidden]{display:none}
    .vm-prod-t{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
    .vm-prod-ordem{display:flex;border:1px solid var(--border);border-radius:9px;overflow:hidden}
    .vm-prod-ordem button{background:none;border:0;color:var(--text-secondary);font-size:12px;padding:5px 11px;cursor:pointer}
    .vm-prod-ordem button.on{background:var(--vm-ind);color:#fff;font-weight:700}
    .vm-prods{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px 12px}
    @media (max-width:900px){.vm-prods{grid-template-columns:1fr}}
    .vm-prod{display:grid;grid-template-columns:26px minmax(0,1fr) auto;gap:10px;align-items:center;padding:9px 10px;border-radius:10px;background:var(--bg-card-hover)}
    .vm-prod-barra{height:4px;border-radius:99px;background:var(--border);margin-top:6px;overflow:hidden}.vm-prod-barra i{display:block;height:100%;border-radius:99px;background:var(--vm-ind)}
    .vm-prod .vm-cli-v{display:flex;flex-direction:column;align-items:flex-end;gap:2px}.vm-prod-sub{font-size:11px;font-weight:600;color:var(--text-muted)}
    .vm-prod-nota{margin-top:8px;font-size:11px;color:var(--text-muted);text-align:center}
    .vm-vazio{padding:20px;text-align:center;color:var(--text-muted);font-size:13px}
    .vm-rodape{display:flex;align-items:center;gap:8px;margin-top:14px;font-size:11px;color:var(--text-muted);flex-wrap:wrap}
    .vm-rodape img{width:22px;height:22px;object-fit:contain;background:#000;border-radius:5px}
    .vm-status{margin-left:auto}
  </style>`;

  render();
  relogio();
  carregar();

  // Ao vivo: relógio a cada segundo, base a cada 2 min e quando a sincronização termina
  const tRel = setInterval(() => { if (window._vmSt !== st || !relogio()) parar(); }, 1000);
  const tBase = setInterval(() => { if (window._vmSt !== st || !document.getElementById('vm-root')) return parar(); carregar(); }, 2 * 60e3);
  const aoAtualizar = () => { if (document.getElementById('vm-root')) carregar(); };
  window.addEventListener('glr-base-atualizada', aoAtualizar);
  function parar() { clearInterval(tRel); clearInterval(tBase); window.removeEventListener('glr-base-atualizada', aoAtualizar); if (st.grafico) { st.grafico.destroy(); st.grafico = null; } }
});
