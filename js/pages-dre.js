// ============================================================
// GLR Consultoria — DRE (Demonstração do Resultado do Exercício)
// ============================================================

Router.register('dre', (params, el) => {
  let clientes  = [];
  let projecoes = [];
  try { clientes  = JSON.parse(localStorage.getItem('glr_clientes')  || '[]'); } catch(e) {}
  try { projecoes = JSON.parse(localStorage.getItem('glr_projecoes') || '[]'); } catch(e) {}

  const meses = ['Janeiro','Fevereiro','Março','Abril','Maio','Junho',
                 'Julho','Agosto','Setembro','Outubro','Novembro','Dezembro'];
  const hoje    = new Date();
  const mesAtual = hoje.getMonth();
  const anoAtual = hoje.getFullYear();

  // ── Helpers de dados ─────────────────────────────────────────────

  function getPlataformasDoCliente(clienteId) {
    if (!clienteId) return [];
    const proj = projecoes.find(p => parseInt(p.chave) === parseInt(clienteId));
    if (!proj?.plataformas?.length) return [];
    return proj.plataformas.map(p => p.nome).filter(Boolean);
  }

  function getValoresDaProjecao(clienteId, nomePlataforma) {
    const proj = projecoes.find(p => parseInt(p.chave) === parseInt(clienteId));
    if (!proj?.plataformas?.length) return null;
    const linha = proj.plataformas.find(p => p.nome === nomePlataforma);
    if (!linha) return null;
    const cliente       = clientes.find(c => c.id === parseInt(clienteId));
    const vendasBase    = parseFloat(linha.vendasBase) || 0;
    const fatBase       = parseFloat(linha.fatBase)    || 0;
    const adsBase       = parseFloat(linha.adsBase)    || 0;
    // Comissão pelo modelo do cliente; fixo mensal dividido pelas vendas das linhas que contam comissão
    const linhasCom = proj.plataformas.filter(l => GLR.linhaGeraComissao(clienteId, l));
    const vendasCom = linhasCom.reduce((s, l) => s + (parseFloat(l.vendasBase) || 0), 0);
    const mC = GLR.comissao.modelo(cliente);
    const comissaoGLR   = !GLR.linhaGeraComissao(clienteId, linha) ? 0
      : mC.modelo === 'fixo' ? GLR.comissao.estimar(cliente, vendasCom, 0) * (vendasCom > 0 ? vendasBase / vendasCom : 1 / Math.max(1, linhasCom.length))
      : GLR.comissao.estimar(cliente, vendasBase, fatBase);
    if (!fatBase && !adsBase && !vendasBase) return null;
    return { faturamento: fatBase, ads: adsBase, comissaoGLR, produtosVendidos: vendasBase };
  }

  // Lê o cache do Financeiro para o mês/ano indicado
  function lerCacheFinanceiro(mes, ano) {
    try {
      const c = JSON.parse(localStorage.getItem('glr_fin_cache') || 'null');
      if (!c) return null;
      const pad = n => String(n).padStart(2, '0');
      const key = `${ano}-${pad(mes + 1)}`;
      if (c.mesKey !== key) return null;
      if (c.pedidos?.some(p => p.plataforma === 'TikTok Shop' && p._liqEstimar && p.descontoPlataforma == null)) return null;
      return c;
    } catch(e) { return null; }
  }

  // Normaliza nome de plataforma para o padrão do financeiro
  function normalizaPlat(nome) {
    const n = (nome || '').toLowerCase().trim();
    if (n === 'shopee') return 'Shopee';
    if (n === 'mercado livre' || n === 'ml' || n === 'mercadolivre' || n === 'meli') return 'Mercado Livre';
    return nome; // retorna original se não reconhecer
  }

  function isReembolsado(status) {
    const s = (status || '').toLowerCase();
    return s.includes('cancel') || s.includes('refund') || s.includes('devol') ||
           s === 'invalid' || s === 'to_return' || s.includes('return');
  }

  // Extrai dados reais da API para um cliente+plataforma+mês
  function getAutoData(clienteId, platName, mes, ano) {
    const cache = lerCacheFinanceiro(mes, ano);
    if (!cache) return null;

    let vinculos = {};
    try { vinculos = JSON.parse(localStorage.getItem('glr_mc_vinculos') || '{}'); } catch(e) {}
    const contasCliente = (vinculos[String(clienteId)] || vinculos[clienteId] || []).map(c => c.external_id);
    if (!contasCliente.length) return null;

    const platFiltro = platName === 'GERAL' ? null : normalizaPlat(platName);
    const pedidos = cache.pedidos || [];

    const filtrados = pedidos.filter(p =>
      contasCliente.includes(p.contaId) &&
      (platFiltro === null || p.plataforma === platFiltro) &&
      !isReembolsado(p.status)
    );

    if (!filtrados.length) return null;

    const fat = filtrados.reduce((s, p) => s + (parseFloat(p.valor) || 0), 0);
    // Mesma regra do Financeiro: recarga de ADS volta para o líquido (já está no ADS) e pedido
    // ainda sem taxa real usa a taxa média da conta (não o valor cheio)
    const recargaDe = tx => BaseDados.recargaAdsDoRepasse(tx);
    const taxaMedia = BaseDados.taxaMediaPorConta(filtrados.filter(p => !p._liqEstimar && p.taxas?.liquido != null)
      .map(p => ({ conta: p.contaId, valor: p.valor, liquido: parseFloat(p.taxas.liquido) + recargaDe(p.taxas) })));
    const liq = filtrados.reduce((s, p) => {
      const tx = p.taxas || {}, valor = parseFloat(p.valor) || 0;
      const taxa = BaseDados.taxaFixaPorPlataforma?.(p.plataforma) ?? taxaMedia[p.contaId];
      if (p._liqEstimar && taxa != null) return s + BaseDados.estimarRepasse(p.plataforma, valor, taxa, p.descontoPlataforma);
      return s + (tx.liquido != null ? parseFloat(tx.liquido) : valor) + recargaDe(tx);
    }, 0);
    // Cobranças da carteira Shopee fora dos pedidos (devolução depois do repasse etc.) entram nas taxas
    const carteiraCli = (platFiltro === null || platFiltro === 'Shopee')
      ? Object.entries(cache.carteira || {}).filter(([id]) => contasCliente.includes(id)).reduce((s, [, c]) => s + (parseFloat(c?.total) || 0), 0) : 0;
    const comissaoFrete = Math.max(0, fat - liq) + carteiraCli;

    // Imposto por pedido
    let aliquotas = {};
    let custos = {};
    try { aliquotas = JSON.parse(localStorage.getItem('glr_aliquotas') || '{}'); } catch(e) {}
    try { custos    = JSON.parse(localStorage.getItem('glr_vendas_custos') || '{}'); } catch(e) {}
    const catalogo = lerCatalogoCusto();

    let imposto  = 0;
    let custoProd = 0;
    let qtdTotal  = 0, qtdComissao = 0;
    const pedCom = [];
    for (const p of filtrados) {
      // imposto do escrow da Shopee é taxa já descontada do líquido — o imposto é sempre a alíquota
      const c = custos[p.id] || {};
      const aliq = parseFloat(c.imposto) || parseFloat(aliquotas[p.contaId] || 0);
      imposto += (parseFloat(p.valor) || 0) * aliq / 100;
      // Custo unitário × quantidade, item a item — itensCusto vem gravado pelo Financeiro no cache (glr_fin_cache)
      custoProd += BaseDados.custoProdutosPedido(p.plataforma === 'Mercado Livre' ? 'ml' : 'outro', p.itensCusto, (custos[p.id] || {}).custo, catalogo, p.id, p.dataTs);
      qtdTotal  += parseInt(p.qtd) || 1;
      if (GLR.contaGeraComissao(p.contaId)) { const qc = GLR.contaPorPedido(p.contaId) ? 1 : (parseInt(p.qtd) || 1); qtdComissao += qc; pedCom.push({ valor: parseFloat(p.valor) || 0, qtd: qc }); }
    }

    // ADS por plataforma
    let ads = 0;
    const adsAPI = cache.adsAPI || {};
    if (platFiltro === null) {
      ads = Object.values(adsAPI).reduce((s, v) => s + (parseFloat(v) || 0), 0);
    } else {
      ads = parseFloat(adsAPI[platFiltro]) || 0;
    }

    // Comissão GLR
    const cliente       = clientes.find(c => c.id === parseInt(clienteId));
    // Comissão pelo modelo do cliente, só contas que contam comissão; fixo dividido pelos pedidos do cliente no mês
    const todosCom = pedidos.filter(p => contasCliente.includes(p.contaId) && !isReembolsado(p.status) && GLR.contaGeraComissao(p.contaId)).map(p => ({ valor: parseFloat(p.valor) || 0, qtd: GLR.contaPorPedido(p.contaId) ? 1 : (parseInt(p.qtd) || 1) }));
    const comissaoGLR   = GLR.comissao.daParte(cliente, pedCom, todosCom);

    return {
      faturamento:    fat,
      comissaoFrete,
      imposto,
      ads,
      produtos:       custoProd,
      produtosVendidos: qtdTotal,
      comissaoGLR,
      // campos manuais permanecem 0 — usuário preenche
      juros:    0,
      custoFixo: 0,
    };
  }

  // ── Base sincronizada (servidor, a cada 15 min) ───────────────────────────
  // Pedidos com taxas reais (escrow Shopee / recebimento ML), ADS por conta (Shopee
  // com GMV Max) — sem depender de sincronizar o Financeiro antes. Cada linha da
  // Projeção é uma CONTA: o DRE dela usa só os pedidos e o ADS dela. Conta que a
  // base ainda não cobre no mês inteiro segue pelo cache do Financeiro (antigo).
  let baseDRE = null;          // { chave, porConta: { externalId: { mkt, pedidos, ads } } }
  let carregandoBase = null;   // chave sendo carregada
  let editadoManual = false;   // usuário digitou algo ainda não salvo
  const pad2 = n => String(n).padStart(2, '0');
  const idNaBase = c => String(c.param_to_use?.shopId || c.param_to_use?.meliUserId || c.external_id);

  function contasDoCliente(clienteId) {
    let vinculos = {};
    try { vinculos = JSON.parse(localStorage.getItem('glr_mc_vinculos') || '{}'); } catch(e) {}
    return vinculos[String(clienteId)] || vinculos[clienteId] || [];
  }

  async function carregarBaseDRE(clienteId, mes, ano, forcar = false) {
    const chave = `${clienteId}_${mes}_${ano}`;
    if (!window.BaseDados || !clienteId || carregandoBase === chave || (!forcar && baseDRE?.chave === chave)) return;
    carregandoBase = chave;
    try {
      const base = await BaseDados.carregar(forcar);
      const ini = `${ano}-${pad2(mes + 1)}-01`;
      const fimDia = new Date(ano, mes + 1, 0).getDate();
      const fim = `${ano}-${pad2(mes + 1)}-${pad2(fimDia)}`;
      const porConta = {};
      for (const c of contasDoCliente(clienteId)) {
        const mkt = BaseDados.mktDe(c.marketplace);
        if (!mkt || !BaseDados.cobre(base[BaseDados.chave(mkt, idNaBase(c))], ini)) continue;
        const id = idNaBase(c);
        const pedidos = [];
        for (let off = 0; off < 200000; off += 1000) {
          const { data, error } = await _sb.from('glr_pedidos')
            .select('pedido_id,situacao,status_original,valor_bruto,valor_itens,frete,liquido,taxas,itens,criado_em')
            .eq('marketplace', mkt).eq('conta_id', id)
            .gte('criado_em', new Date(`${ini}T00:00:00-03:00`).toISOString())
            .lt('criado_em', new Date(new Date(`${fim}T00:00:00-03:00`).getTime() + 86400000).toISOString())
            .order('pedido_id').range(off, off + 999);
          if (error) throw error;
          pedidos.push(...(data || []));
          if (!data || data.length < 1000) break;
        }
        const { data: ads } = await _sb.from('glr_ads_diario').select('gasto').eq('marketplace', mkt).eq('conta_id', id).gte('data', ini).lte('data', fim);
        porConta[String(c.external_id)] = { mkt, pedidos, ads: (ads || []).reduce((s, a) => s + (parseFloat(a.gasto) || 0), 0) };
      }
      if (carregandoBase !== chave) return;
      baseDRE = { chave, porConta };
    } catch(e) {
      console.warn('[DRE] base indisponível, seguindo pelo cache do Financeiro:', e.message);
      baseDRE = { chave, porConta: {} };
    } finally {
      if (carregandoBase === chave) carregandoBase = null;
    }
    // Redesenha se ainda estiver no mesmo DRE e sem digitação pendente
    if (Router.estaEm('dre') && `${estado.clienteId}_${estado.mes}_${estado.ano}` === chave && !editadoManual) render();
  }

  // Quais contas uma "plataforma" do DRE representa: a linha da Projeção com esse
  // nome (uma conta), ou todas as contas da plataforma / do cliente (Geral).
  function contasDaPlataforma(clienteId, platName) {
    const contas = contasDoCliente(clienteId);
    if (platName === 'GERAL') return contas;
    const proj = projecoes.find(p => parseInt(p.chave) === parseInt(clienteId));
    const linha = proj?.plataformas?.find(p => p.nome === platName);
    if (linha?.contaId) return contas.filter(c => String(c.external_id) === String(linha.contaId));
    const plat = normalizaPlat(platName);
    return contas.filter(c => normalizaPlat(c.marketplace) === plat);
  }

  // Todos os pedidos válidos do cliente no mês (contas que contam comissão) — base do rateio do fixo
  function todosComDoMes(clienteId) {
    const out = [];
    for (const c of contasDoCliente(clienteId)) {
      const d = baseDRE?.porConta?.[String(c.external_id)]; if (!d || !GLR.contaGeraComissao(c)) continue;
      const porPed = GLR.contaPorPedido(c);
      for (const p of d.pedidos) if (GLRStatusPedido.valido(p)) out.push({ valor: parseFloat(p.valor_bruto) || 0, qtd: porPed ? 1 : ((p.itens || []).reduce((s, i) => s + (parseInt(i.qtd) || 1), 0) || 1) });
    }
    return out;
  }

  // Catálogo de custo por produto (página Vendas) — usado quando o pedido não tem custo
  // lançado um a um. Mesma regra de pages-vendas.js / pages-financeiro.js.
  function lerCatalogoCusto() {
    try { return JSON.parse(localStorage.getItem('glr_vendas_custo_catalogo') || '{}'); } catch(e) { return {}; }
  }

  function getBaseData(clienteId, platName, mes, ano) {
    if (!baseDRE || baseDRE.chave !== `${clienteId}_${mes}_${ano}`) return null;
    const contas = contasDaPlataforma(clienteId, platName);
    if (!contas.length || !contas.every(c => baseDRE.porConta[String(c.external_id)])) return null;
    let aliquotas = {}, custos = {};
    try { aliquotas = JSON.parse(localStorage.getItem('glr_aliquotas') || '{}'); } catch(e) {}
    try { custos    = JSON.parse(localStorage.getItem('glr_vendas_custos') || '{}'); } catch(e) {}
    const catalogo = lerCatalogoCusto();
    let fat = 0, liq = 0, imposto = 0, custoProd = 0, qtd = 0, qtdCom = 0, ads = 0, semTaxa = 0;
    const pedCom = [];
    const finCache = lerCacheFinanceiro(mes, ano);
    let carteiraTot = 0;
    for (const c of contas) {
      const d = baseDRE.porConta[String(c.external_id)];
      ads += d.ads;
      // Cobranças da carteira Shopee fora dos pedidos (lidas pelo Financeiro do mesmo mês)
      carteiraTot += parseFloat(finCache?.carteira?.[String(c.external_id)]?.total) || 0;
      // Taxa de referência da plataforma ou média da conta para pedidos sem acerto
      const taxaMedia = BaseDados.taxaFixaPorPlataforma?.(d.mkt) ?? BaseDados.taxaMediaPorConta(d.pedidos.filter(p => GLRStatusPedido.valido(p) && p.liquido != null)
        .map(p => ({ conta: 'c', valor: p.valor_bruto, liquido: parseFloat(p.liquido) + BaseDados.recargaAdsDoRepasse(p.taxas) }))).c;
      for (const p of d.pedidos) {
        if (!GLRStatusPedido.valido(p)) continue; // cancelado/devolvido fora (mesma regra de antes)
        const valor = parseFloat(p.valor_bruto) || 0;
        fat += valor;
        // Mesma regra do Financeiro: recarga de ADS volta (já está no ADS); sem taxa real →
        // tarifa do pedido (ML/Magalu) ou, se não houver, a taxa média da conta
        const tarifa = parseFloat(p.taxas?.tarifa_venda) || 0;
        if (p.liquido != null) liq += parseFloat(p.liquido) + BaseDados.recargaAdsDoRepasse(p.taxas);
        else if (d.mkt === 'ml' && (tarifa > 0 || p.frete != null || p.taxas?.ml_frete_previo)) { liq += window.GLRPedidoBase.valoresML(p).liquido; semTaxa++; }
        else { liq += !(tarifa > 0) && taxaMedia != null ? BaseDados.estimarRepasse(d.mkt, valor, taxaMedia, (parseFloat(p.valor_itens) || 0) - valor) : valor - tarifa; semTaxa++; }
        const cst = custos[p.pedido_id] || {};
        imposto += valor * (parseFloat(cst.imposto) || parseFloat(aliquotas[c.external_id] || 0)) / 100; // imposto do escrow Shopee já está no líquido
        custoProd += BaseDados.custoProdutosPedido(d.mkt, p.itens, cst.custo, catalogo, p.pedido_id, Date.parse(p.criado_em)); // custo unitário × quantidade, item a item
        const q = (p.itens || []).reduce((s, i) => s + (parseInt(i.qtd) || 1), 0) || 1;
        qtd += q; if (GLR.contaGeraComissao(c)) { const qc = GLR.contaPorPedido(c) ? 1 : q; qtdCom += qc; pedCom.push({ valor, qtd: qc }); }
      }
    }
    if (!fat && !ads) return null;
    const cliente = clientes.find(c => c.id === parseInt(clienteId));
    return {
      faturamento: fat, comissaoFrete: Math.max(0, fat - liq) + carteiraTot, imposto, ads,
      produtos: custoProd, produtosVendidos: qtd,
      comissaoGLR: GLR.comissao.daParte(cliente, pedCom, todosComDoMes(clienteId)), // modelo do cliente; só contas que contam comissão
      juros: 0, custoFixo: 0,
      _semTaxa: semTaxa,
    };
  }

  // GERAL via cache (quando não há DREs individuais salvos)
  function getGeralAutoData(clienteId, mes, ano) {
    const daBase = getBaseData(clienteId, 'GERAL', mes, ano);
    if (daBase) return daBase;
    const plats = getPlataformasDoCliente(clienteId);
    if (!plats.length) return null;
    let totalVals = null;
    for (const plat of plats) {
      const d = getAutoData(clienteId, plat, mes, ano);
      if (!d) continue;
      if (!totalVals) {
        totalVals = { ...d };
      } else {
        for (const k of Object.keys(d)) {
          totalVals[k] = (totalVals[k] || 0) + (d[k] || 0);
        }
      }
    }
    return totalVals;
  }

  function getDREs() {
    try { return JSON.parse(localStorage.getItem('glr_dre') || '[]'); } catch(e) { return []; }
  }
  function saveDREs(arr) { localStorage.setItem('glr_dre', JSON.stringify(arr)); }
  function dreKey(cid, plat, mes, ano) { return `${cid}_${plat}_${mes}_${ano}`; }
  function findDRE(cid, plat, mes, ano) {
    return getDREs().find(d => d.chave === dreKey(cid, plat, mes, ano)) || null;
  }
  function diasNoMes(mes, ano) { return new Date(ano, mes + 1, 0).getDate(); }

  const clienteInicial  = clientes.find(c => String(c.id) === String(GLR.ctx?.cliente?.() || '')) || clientes[0] || null; // cliente em foco (barra de cima)
  const platsIniciais   = clienteInicial ? getPlataformasDoCliente(clienteInicial.id) : [];
  let estado = {
    clienteId:  clienteInicial?.id || null,
    plataforma: platsIniciais[0] || null,
    mes: mesAtual,
    ano: anoAtual,
  };

  let linhasCustom   = [];
  let rotulosFix     = {};          // nome editado das linhas fixas { key: 'Novo nome' }
  let ocultosFix     = new Set();   // linhas fixas apagadas deste DRE (fora do cálculo)
  const rotuloDe = c => rotulosFix[c.key] || c.label;
  let nextLinhaId    = 1;
  let ocultarGLR     = false;

  const camposDRE = [
    { key: 'faturamento',   label: 'Faturamento',     tipo: 'receita' },
    { key: 'comissaoFrete', label: 'Comissão e Frete', tipo: 'custo'   },
    { key: 'produtos',      label: 'Produtos',          tipo: 'custo'   },
    { key: 'ads',           label: 'ADS',               tipo: 'custo'   },
    { key: 'imposto',       label: 'Imposto',           tipo: 'custo'   },
    { key: 'juros',         label: 'Juros',             tipo: 'custo'   },
    { key: 'custoFixo',     label: 'Custo Fixo',        tipo: 'custo'   },
    { key: 'comissaoGLR',   label: 'Comissão GLR',      tipo: 'custo'   },
  ];

  // Campos que vêm automaticamente da API
  const CAMPOS_AUTO = new Set(['faturamento','comissaoFrete','imposto','ads','comissaoGLR']);

  function parseVal(str) {
    if (!str && str !== 0) return 0;
    return parseFloat(String(str).replace(/\./g,'').replace(',','.')) || 0;
  }
  function fmt(v) {
    return new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(v||0);
  }
  function fmtN2(v) {
    return new Intl.NumberFormat('pt-BR',{minimumFractionDigits:2}).format(v||0);
  }
  function fmtPct(v) { return (v||0).toFixed(2).replace('.',',') + '%'; }

  function calcular(vals, linhas, hideGLR) {
    const fat    = parseFloat(vals.faturamento) || 0;
    let custos   = camposDRE.filter(c=>c.tipo==='custo'&&!ocultosFix.has(c.key)&&!(hideGLR&&c.key==='comissaoGLR')).reduce((s,c)=>s+(parseFloat(vals[c.key])||0),0);
    let recExtra = 0;
    (linhas||[]).forEach(l => {
      const v = parseFloat(l.valor) || 0;
      if (l.tipo === 'receita') recExtra += v;
      else custos += v;
    });
    const resultado = fat + recExtra - custos;
    const pct       = (fat + recExtra) > 0 ? (resultado/(fat + recExtra))*100 : 0;
    const pv   = parseFloat(vals.produtosVendidos) || 0;
    const dias = diasNoMes(estado.mes, estado.ano);
    return {
      fat, custos, resultado, pct,
      pv, dias,
      mediaVendaDia: dias>0 ? pv/dias : 0,
      mediaFatDia:   dias>0 ? fat/dias : 0,
      ticketMedio:   pv>0 ? fat/pv : 0,
      mediaAdsDia:   dias>0 ? (parseFloat(vals.ads)||0)/dias : 0,
    };
  }

  function getValoresGeral() {
    const dres = getDREs().filter(d =>
      parseInt(d.clienteId) === parseInt(estado.clienteId) &&
      d.mes === estado.mes && d.ano === estado.ano &&
      d.plataforma !== 'GERAL'
    );
    if (!dres.length) return null;
    const vals = {};
    camposDRE.forEach(c => {
      vals[c.key] = dres.reduce((s,d) => s + (parseFloat(d.valores?.[c.key])||0), 0);
    });
    vals.produtosVendidos = dres.reduce((s,d) => s + (parseFloat(d.valores?.produtosVendidos)||0), 0);
    return vals;
  }

  function lerInputs() {
    const vals = {};
    camposDRE.forEach(c => { vals[c.key] = parseVal(document.getElementById('inp-'+c.key)?.value); });
    vals.produtosVendidos = parseVal(document.getElementById('inp-produtosVendidos')?.value);
    linhasCustom.forEach(l => {
      const inp = document.getElementById('inp-custom-'+l.id);
      if (inp) l.valor = parseVal(inp.value);
      const lbl = document.getElementById('lbl-custom-'+l.id);
      if (lbl) l.label = lbl.value || l.label;
    });
    return vals;
  }

  // ── Render ────────────────────────────────────────────────────
  function render() {
    // Base sincronizada do cliente/mês: carrega em segundo plano e redesenha ao chegar
    editadoManual = false;
    carregarBaseDRE(estado.clienteId, estado.mes, estado.ano);
    const plats      = getPlataformasDoCliente(estado.clienteId);
    const semProj    = !plats.length;
    const clienteNome = clientes.find(c=>c.id===estado.clienteId)?.nome || '—';
    const mesLabel   = meses[estado.mes];
    const anos       = [anoAtual-1, anoAtual, anoAtual+1];
    const isGeral    = estado.plataforma === 'GERAL';

    if (plats.length && !isGeral && !plats.includes(estado.plataforma)) estado.plataforma = plats[0];

    let saved = null;
    if (!semProj && estado.plataforma) {
      saved = findDRE(estado.clienteId, estado.plataforma, estado.mes, estado.ano);
    }

    rotulosFix = { ...(saved?.rotulos || {}) };
    ocultosFix = new Set(saved?.ocultos || []);
    if (saved?.linhasCustom) {
      linhasCustom = saved.linhasCustom.map(l => ({...l}));
      nextLinhaId  = linhasCustom.reduce((m,l)=>Math.max(m,l.id+1),1);
    } else {
      linhasCustom = [];
      nextLinhaId  = 1;
    }

    let vals = {};
    let modoAuto   = false;  // preenchido da API
    let preenchidoDaProjecao = false;
    let preenchidoGeral = false;
    let autoVazio  = false;  // cache existe mas sem dados para combo cliente+plat

    if (saved) {
      vals = saved.valores;
    } else if (isGeral) {
      const vGeral = getValoresGeral();
      if (vGeral) {
        vals = vGeral; preenchidoGeral = true;
      } else {
        const autoGeral = getGeralAutoData(estado.clienteId, estado.mes, estado.ano);
        if (autoGeral) { vals = autoGeral; modoAuto = true; }
      }
    } else if (!semProj && estado.plataforma) {
      // 1ª opção: base sincronizada (por conta); 2ª: cache do Financeiro
      const autoData = getBaseData(estado.clienteId, estado.plataforma, estado.mes, estado.ano)
                    || getAutoData(estado.clienteId, estado.plataforma, estado.mes, estado.ano);
      if (autoData) {
        vals = autoData;
        modoAuto = true;
      } else {
        // Verificar se há cache mas sem dados para esta combinação
        const cache = lerCacheFinanceiro(estado.mes, estado.ano);
        autoVazio = !!cache; // cache existe mas não tem dados para este cliente/plat
        // 2ª opção: projeção manual
        const vProj = getValoresDaProjecao(estado.clienteId, estado.plataforma);
        if (vProj) { vals = vProj; preenchidoDaProjecao = true; }
      }
    }

    const calc = calcular(vals, linhasCustom, ocultarGLR);
    const temCache = !!lerCacheFinanceiro(estado.mes, estado.ano);

    el.innerHTML = `
    <div class="dre-wrap">

      <!-- Seletores -->
      <div class="card" style="margin-bottom:20px;">
        <div style="display:flex;flex-wrap:wrap;gap:16px;align-items:flex-end;">

          <div style="flex:1;min-width:160px;">
            <label class="form-label">Cliente</label>
            <select class="form-control" id="dre-cliente" onchange="dreOnCliente()">
              ${clientes.length===0
                ? `<option value="">Nenhum cliente cadastrado</option>`
                : clientes.map(c=>`<option value="${c.id}" ${c.id===estado.clienteId?'selected':''}>${c.nome}</option>`).join('')}
            </select>
          </div>

          <div style="flex:2;min-width:200px;">
            <label class="form-label">Conta / Plataforma</label>
            ${semProj
              ? `<div style="padding:8px 12px;border:1px solid var(--border);border-radius:var(--radius-sm);font-size:13px;color:var(--text-muted);">
                   Cadastre plataformas na <a href="#projecao" style="color:var(--accent);" onclick="Router.navigate('projecao')">Projeção</a> primeiro
                 </div>`
              : `<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
                  ${plats.map(p=>`
                    <button onclick="dreOnPlat('${p}')"
                      style="padding:6px 14px;border-radius:20px;font-size:13px;font-weight:600;cursor:pointer;transition:all 0.15s;
                             border:2px solid ${p===estado.plataforma?'var(--accent)':'var(--border)'};
                             background:${p===estado.plataforma?'var(--accent)':'var(--bg-surface)'};
                             color:${p===estado.plataforma?'white':'var(--text-secondary)'};">
                      ${p}
                    </button>`).join('')}
                  <button onclick="dreOnPlat('GERAL')"
                    style="padding:6px 14px;border-radius:20px;font-size:13px;font-weight:600;cursor:pointer;transition:all 0.15s;
                           border:2px solid ${isGeral?'var(--green)':'var(--border)'};
                           background:${isGeral?'var(--green)':'var(--bg-surface)'};
                           color:${isGeral?'white':'var(--text-secondary)'};">
                    Geral
                  </button>
                </div>`}
          </div>

          <div style="flex:0 0 auto;min-width:130px;">
            <label class="form-label">Mês</label>
            <select class="form-control" id="dre-mes" onchange="dreOnPeriodo()">
              ${meses.map((m,i)=>`<option value="${i}" ${i===estado.mes?'selected':''}>${m}</option>`).join('')}
            </select>
          </div>

          <div style="flex:0 0 auto;min-width:88px;">
            <label class="form-label">Ano</label>
            <select class="form-control" id="dre-ano" onchange="dreOnPeriodo()">
              ${anos.map(a=>`<option value="${a}" ${a===estado.ano?'selected':''}>${a}</option>`).join('')}
            </select>
          </div>

          <div style="display:flex;gap:8px;flex-shrink:0;align-items:center;">
            <button onclick="dreToggleGLR()" title="${ocultarGLR?'Mostrar':'Ocultar'} Comissão GLR"
              style="padding:6px 12px;border-radius:8px;font-size:12px;font-weight:600;cursor:pointer;transition:all .15s;
                     border:1px solid ${ocultarGLR?'rgba(251,191,36,.5)':'var(--border)'};
                     background:${ocultarGLR?'rgba(251,191,36,.12)':'var(--bg-surface)'};
                     color:${ocultarGLR?'var(--yellow)':'var(--text-muted)'};display:flex;align-items:center;gap:5px;">
              ${ocultarGLR
                ? `<svg width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path d="M17.94 17.94A10.07 10.07 0 0112 20c-7 0-11-8-11-8a18.45 18.45 0 015.06-5.94M9.9 4.24A9.12 9.12 0 0112 4c7 0 11 8 11 8a18.5 18.5 0 01-2.16 3.19m-6.72-1.07a3 3 0 11-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg> GLR oculta`
                : `<svg width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg> Ocultar GLR`}
            </button>
            <button class="btn btn-primary" onclick="dreSalvar()" ${semProj?'disabled':''}>
              <svg width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path d="M19 21H5a2 2 0 01-2-2V5a2 2 0 012-2h11l5 5v11a2 2 0 01-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/></svg>
              Salvar
            </button>
            <button class="btn" style="background:var(--bg-card);border:1px solid var(--border);" onclick="dreExportarPDF()" ${semProj?'disabled':''}>
              <svg width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
              PDF
            </button>
            <button class="btn" style="background:var(--bg-card);border:1px solid var(--border);" onclick="dreExportarPlanilha()" ${semProj?'disabled':''} title="Planilha com todas as contas do cliente lado a lado e o consolidado geral">
              <svg width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
              Exportar planilha
            </button>
          </div>
        </div>
      </div>

      ${semProj ? `
        <div class="card" style="text-align:center;padding:48px;">
          <div style="font-size:40px;margin-bottom:12px;">📊</div>
          <div style="font-size:16px;font-weight:700;margin-bottom:8px;">Nenhuma plataforma cadastrada</div>
          <div style="font-size:13px;color:var(--text-muted);margin-bottom:20px;">Vá até Projeção de Crescimento e adicione as plataformas do cliente para liberar o DRE.</div>
          <button class="btn btn-primary" onclick="Router.navigate('projecao')">Ir para Projeção</button>
        </div>
      ` : renderCard(clienteNome, mesLabel, vals, calc, modoAuto, preenchidoDaProjecao, preenchidoGeral, isGeral, autoVazio, temCache)}

      <!-- Histórico -->
      <div class="card" style="margin-top:20px;" id="dre-hist">
        <h3 style="font-size:14px;font-weight:700;margin:0 0 16px;">Histórico de DREs</h3>
        ${renderHistorico()}
      </div>
    </div>

    <style>
      .dre-wrap{max-width:960px;margin:0 auto;}
      .dre-tbl{width:100%;border-collapse:collapse;font-size:14px;}
      .dre-tbl th{background:var(--bg-surface);color:var(--text-muted);font-size:11px;font-weight:600;
        text-transform:none;letter-spacing:0;padding:10px 12px;border-bottom:2px solid var(--border);}
      .dre-tbl td{padding:10px 12px;border-bottom:1px solid var(--border);vertical-align:middle;}
      .dre-tbl tr:hover td{background:rgba(255,255,255,.02);}
      .dre-receita td{font-weight:600;}
      .dre-resultado td{background:var(--bg-surface)!important;border-top:2px solid var(--border);
        font-weight:700;font-size:15px;padding:14px 12px;}
      .dre-calc td{color:var(--text-muted);font-size:13px;}
      .dre-custom-row td{border-bottom:1px dashed var(--border);}
      .dre-inp{
        background:var(--bg-surface);border:1px solid var(--border);border-radius:6px;
        color:var(--text-primary);font-size:14px;padding:5px 10px;
        text-align:right;width:150px;outline:none;transition:border .15s;
      }
      .dre-inp:focus{border-color:var(--accent);}
      .dre-inp-label{
        background:transparent;border:none;border-bottom:1px dashed var(--border);
        color:var(--text-primary);font-size:13px;font-style:italic;padding:3px 4px;
        width:100%;outline:none;
      }
      .dre-inp-label:focus{border-bottom-color:var(--accent);}
      .dre-inp[readonly]{opacity:.65;cursor:default;}
      .dre-inp.auto-filled{border-color:rgba(99,102,241,0.4);background:rgba(99,102,241,0.04);}
      .dre-auto-badge{font-size:9px;color:var(--accent-light);background:rgba(99,102,241,0.12);
        border-radius:3px;padding:1px 4px;vertical-align:middle;margin-left:4px;font-weight:700;}
      /* Print */
      .dre-print-header,.dre-print-footer{display:none;}
      @media print{
        .dre-wrap{max-width:100%;}
        .card{box-shadow:none!important;border:none!important;background:white!important;}
        .dre-screen-header{display:none!important;}
        .dre-print-header{display:block;text-align:center;margin-bottom:24px;padding-bottom:16px;border-bottom:3px solid var(--bg-subtle);}
        .dre-print-logo{background:var(--bg-subtle);color:var(--text-secondary);font-size:13px;font-weight:700;padding:3px 10px;border-radius:4px;display:inline-block;margin-bottom:10px;}
        .dre-print-title{font-size:22px;font-weight:700;color:var(--bg-subtle);margin:0 0 4px;font-style:italic;}
        .dre-print-sub{font-size:15px;color:#555;margin:0;font-style:italic;}
        .dre-print-footer{display:block;text-align:center;margin-top:28px;padding-top:10px;border-top:1px solid #ccc;font-size:11px;color:#888;}
        .dre-tbl th{background:var(--bg-subtle)!important;color:var(--text-secondary)!important;-webkit-print-color-adjust:exact;print-color-adjust:exact;}
        .dre-resultado td{background:var(--bg-subtle)!important;-webkit-print-color-adjust:exact;print-color-adjust:exact;}
        .dre-tbl td,.dre-tbl th{color:#111!important;border-color:#ccc!important;}
        .dre-inp{border:none!important;background:transparent!important;color:#111!important;font-size:14px!important;}
        #dre-hist,button,.btn-add-linha,.btn-rem-linha,.dre-auto-badge{display:none!important;}
      }
    </style>`;
    // cliente em foco (barra de cima): o seletor de cliente do DRE some e fica o nome dele
    GLR.ctx?.ajustarSeletor?.(document.getElementById('dre-cliente'), { cliente: true, disparar: false });
  }

  function renderCard(clienteNome, mesLabel, vals, calc, modoAuto, preenchidoDaProjecao, preenchidoGeral, isGeral, autoVazio, temCache) {
    const dias = diasNoMes(estado.mes, estado.ano);
    const rc   = calc.resultado >= 0 ? 'var(--green)' : 'var(--red)';
    const platLabel = isGeral ? 'Consolidado Geral' : estado.plataforma;
    return `
    <div class="card" id="dre-printable">

      ${modoAuto ? `
      <div style="margin-bottom:16px;padding:10px 14px;background:rgba(16,185,129,0.08);border:1px solid rgba(16,185,129,0.3);border-radius:var(--radius-sm);display:flex;align-items:center;gap:10px;">
        <svg width="15" height="15" fill="none" stroke="var(--green)" stroke-width="2" viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"/></svg>
        <span style="font-size:13px;color:var(--green);">
          ${vals._semTaxa != null
            ? `<strong>Preenchido da base automática</strong> — pedidos com as taxas reais e ADS desta conta (Shopee com GMV Max), atualizado pelo servidor a cada 15 min.${vals._semTaxa ? ` ${vals._semTaxa} pedido${vals._semTaxa !== 1 ? 's' : ''} ainda sem taxa real (o servidor está buscando) — por ora entram com a estimativa.` : ''}`
            : `<strong>Preenchido automaticamente da API</strong> — Faturamento, Comissão+Frete, ADS, Imposto e Comissão GLR vêm dos dados sincronizados no Financeiro.`}
          Campos manuais (Juros, Custo Fixo) ficam em aberto. Salve para fixar.
        </span>
      </div>` : ''}

      ${!modoAuto && !preenchidoGeral && carregandoBase === `${estado.clienteId}_${estado.mes}_${estado.ano}` ? `
      <div style="margin-bottom:16px;padding:10px 14px;background:rgba(99,102,241,0.06);border:1px solid rgba(99,102,241,0.2);border-radius:var(--radius-sm);font-size:13px;color:var(--text-muted);">
        ⏳ Lendo a base automática…
      </div>` : ''}

      ${preenchidoDaProjecao ? `
      <div style="margin-bottom:16px;padding:10px 14px;background:rgba(99,102,241,0.08);border:1px solid rgba(99,102,241,0.25);border-radius:var(--radius-sm);display:flex;align-items:center;gap:10px;">
        <svg width="15" height="15" fill="none" stroke="var(--accent)" stroke-width="2" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
        <span style="font-size:13px;color:var(--accent-light);">
          <strong>Pré-preenchido da Projeção</strong> — Dados da Projeção de Crescimento. Sincronize o Financeiro para puxar dados reais da API.
        </span>
      </div>` : ''}

      ${preenchidoGeral ? `
      <div style="margin-bottom:16px;padding:10px 14px;background:rgba(16,185,129,0.08);border:1px solid rgba(16,185,129,0.25);border-radius:var(--radius-sm);display:flex;align-items:center;gap:10px;">
        <svg width="15" height="15" fill="none" stroke="var(--green)" stroke-width="2" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
        <span style="font-size:13px;color:var(--green);">
          <strong>DRE Geral consolidado</strong> — Soma automática de todos os DREs de plataforma salvos neste período.
        </span>
      </div>` : ''}

      ${autoVazio && !modoAuto ? `
      <div style="margin-bottom:16px;padding:10px 14px;background:rgba(245,158,11,0.08);border:1px solid rgba(245,158,11,0.25);border-radius:var(--radius-sm);font-size:13px;color:var(--yellow);">
        ⚠️ Cache do Financeiro disponível mas sem dados para este cliente/plataforma. Verifique os vínculos de conta em Integrações ou sincronize o mês correto no Financeiro.
      </div>` : ''}

      ${!temCache && !modoAuto && !preenchidoGeral && !preenchidoDaProjecao ? `
      <div style="margin-bottom:16px;padding:10px 14px;background:rgba(99,102,241,0.06);border:1px solid rgba(99,102,241,0.2);border-radius:var(--radius-sm);font-size:13px;color:var(--text-muted);">
        Sincronize <strong>${meses[estado.mes]} ${estado.ano}</strong> na página Financeiro para preencher o DRE automaticamente.
      </div>` : ''}

      ${isGeral && !preenchidoGeral && !modoAuto && !findDRE(estado.clienteId,'GERAL',estado.mes,estado.ano) ? `
      <div style="margin-bottom:16px;padding:10px 14px;background:rgba(251,191,36,0.08);border:1px solid rgba(251,191,36,0.25);border-radius:var(--radius-sm);font-size:13px;color:var(--yellow);">
        ⚠️ Nenhum DRE individual salvo e sem dados da API para este período. Sincronize o Financeiro ou salve os DREs por plataforma primeiro.
      </div>` : ''}

      <div class="dre-print-header">
        <div class="dre-print-logo">GLR</div>
        <h1 class="dre-print-title">${clienteNome}</h1>
        <h2 class="dre-print-sub">${platLabel} · ${mesLabel} ${estado.ano}</h2>
      </div>

      <div class="dre-screen-header" style="display:flex;justify-content:space-between;align-items:center;margin-bottom:20px;">
        <div>
          <h2 style="font-size:18px;font-weight:700;margin:0;">${clienteNome}</h2>
          <p style="color:var(--text-muted);margin:4px 0 0;font-size:13px;">${platLabel} · ${mesLabel} ${estado.ano} · ${dias} dias</p>
        </div>
        <div style="text-align:right;">
          <div style="font-size:11px;color:var(--text-muted);text-transform:none;letter-spacing:0;">Resultado</div>
          <div id="res-display" style="font-size:24px;font-weight:700;color:${rc};">${fmt(calc.resultado)}</div>
          <div id="res-pct-display" style="font-size:12px;color:${rc};">${fmtPct(calc.pct)} sobre faturamento</div>
        </div>
      </div>

      <table class="dre-tbl">
        <thead>
          <tr>
            <th style="width:38%;">${platLabel}</th>
            <th style="width:8%;text-align:center;">Moeda</th>
            <th style="width:30%;text-align:right;">DRE</th>
            <th style="width:24%;text-align:right;">Percentual</th>
          </tr>
        </thead>
        <tbody>
          ${camposDRE.map(campo => {
            if (ocultarGLR && campo.key === 'comissaoGLR') return '';
            if (ocultosFix.has(campo.key)) return '';
            const v   = parseFloat(vals[campo.key]) || 0;
            const pct = calc.fat > 0 ? (v/calc.fat)*100 : 0;
            const isAuto = modoAuto && CAMPOS_AUTO.has(campo.key);
            return `
            <tr class="${campo.tipo==='receita'?'dre-receita':''}" id="row-fix-${campo.key}">
              <td style="font-style:italic;">
                <div style="display:flex;align-items:center;gap:6px;">
                  <input class="dre-inp-label" id="lbl-fix-${campo.key}" type="text" value="${String(rotuloDe(campo)).replace(/"/g,'&quot;')}" title="Clique para renomear" oninput="dreRenomearFixa('${campo.key}', this.value)">
                  ${isAuto ? `<span class="dre-auto-badge">API</span>` : ''}
                  ${campo.key === 'faturamento' ? '' : `<button class="btn-rem-linha" onclick="dreOcultarFixa('${campo.key}')" style="border:none;background:none;cursor:pointer;color:var(--red);font-size:16px;line-height:1;padding:0 4px;opacity:.6;" title="Apagar esta linha do DRE">×</button>`}
                </div>
              </td>
              <td style="text-align:center;color:var(--text-muted);font-size:12px;">R$</td>
              <td style="text-align:right;">
                <input class="dre-inp${isAuto?' auto-filled':''}" id="inp-${campo.key}" type="text" inputmode="decimal"
                  value="${v>0 ? v.toFixed(2).replace('.',',') : ''}"
                  placeholder="0,00" oninput="dreCalc()" onfocus="this.select()">
              </td>
              <td style="text-align:right;font-style:italic;" id="pct-${campo.key}">${v>0?fmtPct(pct):'0,00%'}</td>
            </tr>`;
          }).join('')}

          <!-- Linhas customizadas -->
          ${linhasCustom.map(l => {
            const v   = parseFloat(l.valor) || 0;
            const pct = calc.fat > 0 ? (v/calc.fat)*100 : 0;
            const corTipo = l.tipo==='receita' ? 'var(--green)' : 'var(--text-muted)';
            return `
            <tr class="dre-custom-row">
              <td>
                <div style="display:flex;align-items:center;gap:6px;">
                  <span style="font-size:10px;color:${corTipo};font-weight:700;text-transform:none;">${l.tipo==='receita'?'↑':'↓'}</span>
                  <input class="dre-inp-label" id="lbl-custom-${l.id}" type="text"
                    value="${l.label}" placeholder="Nome da linha" oninput="dreCalc()">
                  <button class="btn-rem-linha" onclick="dreRemoverLinha(${l.id})"
                    style="border:none;background:none;cursor:pointer;color:var(--red);font-size:16px;line-height:1;padding:0 4px;opacity:.6;" title="Remover">×</button>
                </div>
              </td>
              <td style="text-align:center;color:var(--text-muted);font-size:12px;">R$</td>
              <td style="text-align:right;">
                <input class="dre-inp" id="inp-custom-${l.id}" type="text" inputmode="decimal"
                  value="${v>0?v.toFixed(2).replace('.',','):''}"
                  placeholder="0,00" oninput="dreCalc()" onfocus="this.select()">
              </td>
              <td style="text-align:right;font-style:italic;" id="pct-custom-${l.id}">${v>0?fmtPct(pct):'0,00%'}</td>
            </tr>`;
          }).join('')}

          <!-- Botões adicionar linha -->
          <tr>
            <td colspan="4" style="padding:8px 12px;border-bottom:none;">
              <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
                ${ocultosFix.size ? `<button class="btn btn-add-linha" onclick="dreRestaurarFixas()" style="font-size:12px;padding:4px 12px;background:none;border:1px dashed var(--border);color:var(--text-secondary);border-radius:6px;cursor:pointer;">↺ Restaurar ${ocultosFix.size} linha(s) apagada(s)</button>` : ''}
                <button class="btn btn-add-linha" onclick="dreAdicionarLinha('custo')"
                  style="font-size:12px;padding:4px 12px;background:rgba(248,113,113,0.08);border:1px dashed rgba(248,113,113,0.4);color:var(--red);border-radius:6px;cursor:pointer;">
                  + Linha de Custo
                </button>
                <button class="btn btn-add-linha" onclick="dreAdicionarLinha('receita')"
                  style="font-size:12px;padding:4px 12px;background:rgba(16,185,129,0.08);border:1px dashed rgba(16,185,129,0.4);color:var(--green);border-radius:6px;cursor:pointer;">
                  + Linha de Receita
                </button>
              </div>
            </td>
          </tr>

          <tr class="dre-resultado">
            <td><strong>Resultado</strong></td>
            <td style="text-align:center;"><strong>R$</strong></td>
            <td style="text-align:right;" id="res-val"><strong style="color:${rc};">${fmt(calc.resultado)}</strong></td>
            <td style="text-align:right;" id="res-pct"><strong style="color:${rc};">${fmtPct(calc.pct)}</strong></td>
          </tr>
        </tbody>
      </table>

      <!-- Métricas -->
      <div style="margin-top:24px;border-top:1px solid var(--border);padding-top:18px;">
        <div style="font-size:11px;font-weight:600;color:var(--text-muted);text-transform:none;letter-spacing:0;margin-bottom:12px;">
          Métricas Operacionais · ${dias} dias no mês
        </div>
        <table class="dre-tbl">
          <tbody>
            <tr>
              <td style="font-style:italic;width:38%;">
                Produtos Vendidos
                ${modoAuto ? `<span class="dre-auto-badge">API</span>` : ''}
              </td>
              <td style="width:8%;"></td>
              <td style="text-align:right;width:30%;">
                <input class="dre-inp${modoAuto?' auto-filled':''}" id="inp-produtosVendidos" type="text" inputmode="decimal"
                  value="${vals.produtosVendidos>0?Math.round(vals.produtosVendidos):''}"
                  placeholder="0" oninput="dreCalc()" onfocus="this.select()">
              </td>
              <td style="width:24%;"></td>
            </tr>
            <tr class="dre-calc">
              <td style="font-style:italic;">Media de Venda Dia</td><td></td>
              <td style="text-align:right;" id="m-vendaDia">${calc.mediaVendaDia>0?calc.mediaVendaDia.toFixed(0):'-'}</td>
              <td></td>
            </tr>
            <tr class="dre-calc">
              <td style="font-style:italic;">Media Faturamento Dia</td>
              <td style="text-align:center;color:var(--text-muted);font-size:12px;">R$</td>
              <td style="text-align:right;" id="m-fatDia">${calc.mediaFatDia>0?fmtN2(calc.mediaFatDia):'-'}</td>
              <td></td>
            </tr>
            <tr class="dre-calc">
              <td style="font-style:italic;">Ticket Médio</td>
              <td style="text-align:center;color:var(--text-muted);font-size:12px;">R$</td>
              <td style="text-align:right;" id="m-ticket">${calc.ticketMedio>0?fmtN2(calc.ticketMedio):'-'}</td>
              <td></td>
            </tr>
            <tr class="dre-calc">
              <td style="font-style:italic;">Media ADS Dia</td>
              <td style="text-align:center;color:var(--text-muted);font-size:12px;">R$</td>
              <td style="text-align:right;" id="m-adsDia">${calc.mediaAdsDia>0?fmtN2(calc.mediaAdsDia):'-'}</td>
              <td></td>
            </tr>
          </tbody>
        </table>
      </div>

      <div class="dre-print-footer">
        <p>GLR Consultoria · Centro de Operações · Gerado em ${new Date().toLocaleDateString('pt-BR')}</p>
      </div>
    </div>`;
  }

  function renderHistorico() {
    const dres = getDREs().sort((a,b)=>b.ano!==a.ano?b.ano-a.ano:b.mes-a.mes);
    if (!dres.length) return `<div style="text-align:center;padding:20px;color:var(--text-muted);font-size:13px;">Nenhum DRE salvo ainda.</div>`;
    return `<table class="table" style="font-size:13px;">
      <thead><tr>
        <th>Cliente</th><th>Plataforma</th><th>Período</th>
        <th style="text-align:right;">Faturamento</th>
        <th style="text-align:right;">Resultado</th>
        <th style="text-align:right;">%</th>
        <th></th>
      </tr></thead>
      <tbody>
      ${dres.map(d=>{
        const c    = clientes.find(c=>c.id===parseInt(d.clienteId));
        const calc = calcular(d.valores, d.linhasCustom||[]);
        const rc   = calc.resultado>=0?'var(--green)':'var(--red)';
        const isG  = d.plataforma === 'GERAL';
        return `<tr>
          <td>${c?c.nome:'—'}</td>
          <td>${isG?'<span style="color:var(--green);font-weight:700;">Geral</span>':d.plataforma}</td>
          <td>${meses[d.mes]} ${d.ano}</td>
          <td style="text-align:right;">${fmt(calc.fat)}</td>
          <td style="text-align:right;color:${rc};">${fmt(calc.resultado)}</td>
          <td style="text-align:right;color:${rc};">${fmtPct(calc.pct)}</td>
          <td><button class="btn" style="padding:4px 10px;font-size:11px;background:var(--bg-surface);border:1px solid var(--border);"
            onclick="dreAbrir('${d.clienteId}','${encodeURIComponent(d.plataforma)}',${d.mes},${d.ano})">Abrir</button></td>
        </tr>`;
      }).join('')}
      </tbody></table>`;
  }

  // ── Funções globais ───────────────────────────────────────────
  window.dreToggleGLR = function() {
    lerInputs();
    ocultarGLR = !ocultarGLR;
    render();
  };

  window.dreOnCliente = function() {
    estado.clienteId  = parseInt(document.getElementById('dre-cliente')?.value)||null;
    if (estado.clienteId) GLR.ctx?.definir(String(estado.clienteId), true);
    const plats = getPlataformasDoCliente(estado.clienteId);
    estado.plataforma = plats[0]||null;
    render();
  };
  window.dreOnPlat = function(p) { estado.plataforma = p; render(); };
  window.dreOnPeriodo = function() {
    estado.mes = parseInt(document.getElementById('dre-mes')?.value);
    estado.ano = parseInt(document.getElementById('dre-ano')?.value);
    render();
  };

  window.dreAdicionarLinha = function(tipo) {
    linhasCustom.push({ id: nextLinhaId++, label: tipo==='receita'?'Nova Receita':'Novo Custo', tipo, valor: 0 });
    render();
    setTimeout(()=>{
      const ultima = linhasCustom[linhasCustom.length-1];
      document.getElementById('lbl-custom-'+ultima.id)?.focus();
    }, 50);
  };

  window.dreRenomearFixa = function(key, v) { const c = camposDRE.find(x => x.key === key); if (!c) return; if (!v.trim() || v.trim() === c.label) delete rotulosFix[key]; else rotulosFix[key] = v.trim(); editadoManual = true; };
  // apagar linha fixa: tira da tela e do cálculo sem perder o que já foi digitado nas outras (Salvar fixa)
  window.dreOcultarFixa = function(key) {
    ocultosFix.add(key);
    document.getElementById('row-fix-' + key)?.remove();
    dreCalc();
  };
  window.dreRestaurarFixas = function() { lerInputs(); ocultosFix = new Set(); editadoManual = false; render(); };

  // ── Exportar planilha: uma coluna por conta + consolidado geral (soma das contas) ──
  function valoresDaConta(plat) {
    if (plat === estado.plataforma) return { vals: lerInputs(), linhas: linhasCustom.map(l => ({ ...l })), ocult: new Set(ocultosFix), rot: { ...rotulosFix } };
    const saved = findDRE(estado.clienteId, plat, estado.mes, estado.ano);
    if (saved) return { vals: saved.valores || {}, linhas: saved.linhasCustom || [], ocult: new Set(saved.ocultos || []), rot: saved.rotulos || {} };
    const vals = getBaseData(estado.clienteId, plat, estado.mes, estado.ano) || getAutoData(estado.clienteId, plat, estado.mes, estado.ano) || getValoresDaProjecao(estado.clienteId, plat) || {};
    return { vals, linhas: [], ocult: new Set(), rot: {} };
  }
  // Matriz do DRE: linhas × (cada conta + consolidado geral). Usada pela planilha e pelo PDF.
  function montarMatrizDRE() {
    const plats = getPlataformasDoCliente(estado.clienteId);
    const contas = plats.map(p => ({ nome: p, ...valoresDaConta(p) }));
    const fixos = camposDRE.filter(c => !(ocultarGLR && c.key === 'comissaoGLR'));
    const extras = [...new Map(contas.flatMap(c => c.linhas).map(l => [`${l.tipo}|${String(l.label).trim().toLowerCase()}`, l])).values()];
    const valorFixo = (c, k) => c.ocult.has(k) ? null : (parseFloat(c.vals[k]) || 0);
    const valorExtra = (c, e) => { const l = c.linhas.find(x => x.tipo === e.tipo && String(x.label).trim().toLowerCase() === String(e.label).trim().toLowerCase()); return l ? (parseFloat(l.valor) || 0) : null; };
    const fat = contas.map(c => parseFloat(c.vals.faturamento) || 0);
    const fatTot = fat.reduce((a, b) => a + b, 0);
    const soma = vs => vs.reduce((a, v) => a + (v || 0), 0);
    const nomeFixo = f => contas.map(c => c.rot[f.key]).find(Boolean) || rotulosFix[f.key] || f.label;
    const linhas = [];
    for (const f of fixos) {
      if (contas.every(c => c.ocult.has(f.key))) continue;
      const vs = contas.map(c => valorFixo(c, f.key));
      linhas.push({ nome: nomeFixo(f), tipo: f.tipo, vs, tot: soma(vs) });
    }
    for (const e of extras) {
      const vs = contas.map(c => valorExtra(c, e));
      linhas.push({ nome: e.label, tipo: e.tipo, extra: true, vs, tot: soma(vs) });
    }
    const res = contas.map((c, k) => linhas.reduce((s, l) => s + (l.vs[k] == null ? 0 : (l.tipo === 'receita' ? l.vs[k] : -l.vs[k])), 0));
    linhas.push({ nome: 'Resultado', tipo: 'resultado', vs: res, tot: soma(res) });
    const pv = contas.map(c => parseFloat(c.vals.produtosVendidos) || 0), ads = contas.map(c => parseFloat(c.vals.ads) || 0);
    return { contas: contas.map(c => c.nome), linhas, fat, fatTot, pv, ads };
  }
  const nomeArquivoDRE = ext => `DRE_${(clientes.find(c => c.id === estado.clienteId)?.nome || 'cliente').replace(/[^\w\-]+/g, '_')}_${String(estado.mes + 1).padStart(2, '0')}-${estado.ano}.${ext}`;
  window.dreExportarPlanilha = function() {
    const M = montarMatrizDRE(); if (!M.contas.length) return;
    const n2 = v => (Math.round((+v || 0) * 100) / 100).toFixed(2).replace('.', ',');
    const pc = (v, f) => f > 0 ? ((+v || 0) / f * 100).toFixed(2).replace('.', ',') + '%' : '';
    const q = t => `"${String(t ?? '').replace(/"/g, '""')}"`;
    const out = [['Linha', ...M.contas.flatMap(c => [`${c} (R$)`, `${c} (%)`]), 'Consolidado Geral (R$)', 'Consolidado Geral (%)'].map(q).join(';')];
    for (const l of M.linhas) out.push([q(l.extra ? `${l.nome} (${l.tipo})` : l.nome), ...l.vs.flatMap((v, k) => v == null ? ['', ''] : [n2(v), pc(v, M.fat[k])]), n2(l.tot), pc(l.tot, M.fatTot)].join(';'));
    const blob = new Blob(['﻿' + out.join('\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = nomeArquivoDRE('csv'); a.click();
  };

  window.dreRemoverLinha = function(id) {
    lerInputs();
    linhasCustom = linhasCustom.filter(l => l.id !== id);
    render();
  };

  window.dreCalc = function() {
    editadoManual = true; // não redesenhar por cima do que está sendo digitado
    const vals = lerInputs();
    const calc = calcular(vals, linhasCustom, ocultarGLR);
    const rc   = calc.resultado>=0?'var(--green)':'var(--red)';

    camposDRE.forEach(c => {
      const v   = vals[c.key];
      const pct = calc.fat>0?(v/calc.fat)*100:0;
      const e  = document.getElementById('pct-'+c.key);
      if (e) e.textContent = fmtPct(pct);
    });

    linhasCustom.forEach(l => {
      const v   = parseFloat(l.valor) || 0;
      const pct = calc.fat>0?(v/calc.fat)*100:0;
      const e   = document.getElementById('pct-custom-'+l.id);
      if (e) e.textContent = fmtPct(pct);
    });

    const s=(id,html)=>{const e=document.getElementById(id);if(e)e.innerHTML=html;};
    s('res-val',     `<strong style="color:${rc};">${fmt(calc.resultado)}</strong>`);
    s('res-pct',     `<strong style="color:${rc};">${fmtPct(calc.pct)}</strong>`);
    s('res-display', `<span style="color:${rc};font-size:24px;font-weight:700;">${fmt(calc.resultado)}</span>`);
    s('res-pct-display',`<span style="color:${rc};font-size:12px;">${fmtPct(calc.pct)} sobre faturamento</span>`);

    const t=(id,v)=>{const e=document.getElementById(id);if(e)e.textContent=v;};
    t('m-vendaDia', calc.mediaVendaDia>0?calc.mediaVendaDia.toFixed(0):'-');
    t('m-fatDia',   calc.mediaFatDia>0  ?fmtN2(calc.mediaFatDia):'-');
    t('m-ticket',   calc.ticketMedio>0  ?fmtN2(calc.ticketMedio):'-');
    t('m-adsDia',   calc.mediaAdsDia>0  ?fmtN2(calc.mediaAdsDia):'-');
  };

  window.dreSalvar = function() {
    if (!estado.clienteId||!estado.plataforma) return;
    const vals  = lerInputs();
    if (ocultarGLR) {
      const existente = findDRE(estado.clienteId, estado.plataforma, estado.mes, estado.ano);
      if (existente?.valores?.comissaoGLR) vals.comissaoGLR = existente.valores.comissaoGLR;
    }
    const dres  = getDREs();
    const chave = dreKey(estado.clienteId, estado.plataforma, estado.mes, estado.ano);
    const idx   = dres.findIndex(d=>d.chave===chave);
    const entry = { chave, clienteId:estado.clienteId, plataforma:estado.plataforma,
                    mes:estado.mes, ano:estado.ano, valores:vals,
                    linhasCustom: linhasCustom.map(l=>({...l})),
                    rotulos: { ...rotulosFix }, ocultos: [...ocultosFix],
                    at:new Date().toISOString() };
    if (idx>=0) dres[idx]=entry; else dres.push(entry);
    saveDREs(dres);

    const btn = event?.target?.closest('button');
    if (btn) {
      const orig=btn.innerHTML;
      btn.innerHTML=`<svg width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"/></svg> Salvo!`;
      btn.style.background='var(--green)';
      setTimeout(()=>{btn.innerHTML=orig;btn.style.background='';},2000);
    }
    const hist=document.getElementById('dre-hist');
    if(hist) hist.innerHTML=`<h3 style="font-size:14px;font-weight:700;margin:0 0 16px;">Histórico de DREs</h3>${renderHistorico()}`;
  };

  // PDF: relatório próprio (cada conta + consolidado geral) num quadro invisível — antes imprimia a página
  // inteira do sistema (cabeçalho do cliente, filtros) e a tabela caía quebrada na 2ª página.
  // PDF: um DRE embaixo do outro — Conta 1, Conta 2…, Consolidado Geral —, no mesmo formato da tela
  // (Linha · Moeda · DRE · Percentual + Resultado + métricas). Janela própria só com o relatório.
  window.dreExportarPDF = function() {
    const M = montarMatrizDRE(); if (!M.contas.length) return;
    const cli = clientes.find(c => c.id === estado.clienteId)?.nome || 'DRE';
    const esc = t => String(t ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const brl = v => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v || 0);
    const n2 = v => new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v || 0);
    const pc = (v, f) => (f > 0 ? (v || 0) / f * 100 : 0).toFixed(2).replace('.', ',') + '%';
    const dias = diasNoMes(estado.mes, estado.ano);
    const titulo = `DRE - ${cli} - ${meses[estado.mes]} ${estado.ano}`;
    // colunas: cada conta (k) e o consolidado (-1)
    const blocos = [...M.contas.map((nome, k) => ({ nome, k })), { nome: 'Consolidado Geral', k: -1 }];
    const bloco = ({ nome, k }) => {
      const val = l => k < 0 ? l.tot : l.vs[k];
      const fat = k < 0 ? M.fatTot : M.fat[k];
      const pv = k < 0 ? M.pv.reduce((a, b) => a + b, 0) : M.pv[k];
      const ads = k < 0 ? M.ads.reduce((a, b) => a + b, 0) : M.ads[k];
      const res = M.linhas.find(l => l.tipo === 'resultado');
      const r = val(res), cor = r >= 0 ? '#027a48' : '#b42318';
      const linhas = M.linhas.filter(l => l.tipo !== 'resultado' && val(l) != null);
      return `<section class="dre">
        <div class="cab"><div><h1>${esc(cli)}</h1><div class="sub">${esc(nome)} · ${esc(meses[estado.mes])} ${estado.ano} · ${dias} dias</div></div>
          <div class="res"><div class="rot">Resultado</div><div class="val" style="color:${cor}">${brl(r)}</div><div class="pct" style="color:${cor}">${pc(r, fat)} sobre faturamento</div></div></div>
        <table><thead><tr><th class="l">${esc(nome)}</th><th class="c">Moeda</th><th>DRE</th><th>Percentual</th></tr></thead><tbody>
          ${linhas.map(l => `<tr class="${l.tipo === 'receita' ? 'rec' : ''}"><td class="l">${esc(l.nome)}${l.extra ? ` <span class="x">(${l.tipo})</span>` : ''}</td><td class="c">R$</td><td class="n">${n2(val(l))}</td><td class="n p">${pc(val(l), fat)}</td></tr>`).join('')}
          <tr class="tot"><td class="l">Resultado</td><td class="c">R$</td><td class="n" style="color:${cor}">${brl(r)}</td><td class="n" style="color:${cor}">${pc(r, fat)}</td></tr>
        </tbody></table>
        <div class="met-t">Métricas operacionais · ${dias} dias no mês</div>
        <table class="met"><tbody>
          <tr><td class="l">Produtos vendidos</td><td class="c"></td><td class="n">${pv ? Math.round(pv).toLocaleString('pt-BR') : '-'}</td><td></td></tr>
          <tr><td class="l">Média de venda/dia</td><td class="c"></td><td class="n">${pv ? (pv / dias).toFixed(0) : '-'}</td><td></td></tr>
          <tr><td class="l">Média faturamento/dia</td><td class="c">R$</td><td class="n">${fat ? n2(fat / dias) : '-'}</td><td></td></tr>
          <tr><td class="l">Ticket médio</td><td class="c">R$</td><td class="n">${pv ? n2(fat / pv) : '-'}</td><td></td></tr>
          <tr><td class="l">Média ADS/dia</td><td class="c">R$</td><td class="n">${ads ? n2(ads / dias) : '-'}</td><td></td></tr>
        </tbody></table>
      </section>`;
    };
    const html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${esc(titulo)}</title><style>
      @page { size: A4 portrait; margin: 14mm; }
      * { box-sizing: border-box; } body { font: 12px/1.45 -apple-system, 'Segoe UI', Arial, sans-serif; color: #101828; margin: 0; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      .dre { break-after: page; page-break-after: always; } .dre:last-child { break-after: auto; page-break-after: auto; }
      .cab { display: flex; justify-content: space-between; align-items: flex-end; margin-bottom: 14px; padding-bottom: 10px; border-bottom: 2px solid #101828; }
      h1 { font-size: 18px; margin: 0; } .sub { color: #667085; font-size: 12px; margin-top: 3px; }
      .res { text-align: right; } .res .rot { font-size: 10px; color: #667085; } .res .val { font-size: 20px; font-weight: 800; } .res .pct { font-size: 11px; }
      table { width: 100%; border-collapse: collapse; } th { font-size: 10px; color: #475467; text-align: right; padding: 7px 10px; border-bottom: 1px solid #d0d5dd; background: #f9fafb; }
      td { padding: 8px 10px; border-bottom: 1px solid #eaecf0; } .l { text-align: left; font-style: italic; width: 46%; } th.l { font-style: normal; } .c { text-align: center; color: #98a2b3; width: 10%; }
      .n { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; } .p { font-style: italic; color: #475467; } .x { color: #98a2b3; font-style: normal; font-size: 10px; }
      tr.rec td.l { font-weight: 700; } tr.tot td { font-weight: 800; font-style: normal; border-top: 2px solid #101828; border-bottom: none; font-size: 13px; }
      .met-t { margin: 18px 0 6px; font-size: 10px; font-weight: 600; color: #667085; } .met td { padding: 5px 10px; font-size: 11px; }
    </style></head><body>${blocos.map(bloco).join('')}
      <script>window.onload = function () { setTimeout(function () { window.focus(); window.print(); }, 200); }; window.onafterprint = function () { window.close(); };<\/script>
    </body></html>`;
    const w = window.open('', '_blank');
    if (!w) { GLR.avisar('O navegador bloqueou a janela do PDF. Permita pop-ups para consultoriaglr.com.br e clique em PDF de novo.', 'erro'); return; }
    w.document.open(); w.document.write(html); w.document.close();
  };

  window.dreAbrir = function(cid, plat, mes, ano) {
    estado.clienteId  = parseInt(cid);
    estado.plataforma = decodeURIComponent(plat);
    estado.mes        = mes;
    estado.ano        = ano;
    render();
    window.scrollTo({top:0,behavior:'smooth'});
  };

  render();

  // Servidor terminou uma rodada de sincronização → recarrega a base deste DRE
  // (só redesenha se ninguém estiver digitando por cima).
  window._dreRecarregarBase = () => carregarBaseDRE(estado.clienteId, estado.mes, estado.ano, true);
  if (!window._dreOuvindoBase) {
    window._dreOuvindoBase = true;
    window.addEventListener('glr-base-atualizada', () => { if (Router.estaEm('dre') && window._dreRecarregarBase) window._dreRecarregarBase(); });
  }
});
