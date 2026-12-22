// ============================================================
// GLR Consultoria — Agente Mercado Livre (aba própria, modo COPILOTO)
// ------------------------------------------------------------
// Separado do Agente da Shopee (pages-agente.js) a pedido do analista.
// O ML não libera alteração de Product Ads por integração (401 testado em
// 14/10/2026 pelo Tiops e pelo app próprio da GLR) — então o agente analisa
// (às 07:00 ou em "Analisar agora") e SUGERE; o analista aplica no painel do
// ML e marca "Já apliquei". Regras em api/_agente-ml.js.
// Config: glr_agente_config (marketplace='ml'); sugestões e registro:
// glr_agente_log (dados.marketplace='ml'); números do mês: base automática.
// ============================================================
Router.register('agente-ml', (params, el) => {
  const R$ = v => 'R$ ' + (parseFloat(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const pct = v => v == null || !isFinite(v) ? '—' : `${(+v).toFixed(1).replace('.', ',')}%`;
  const h = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const pad = n => String(n).padStart(2, '0');
  const hoje = new Date();
  const hojeIso = `${hoje.getFullYear()}-${pad(hoje.getMonth() + 1)}-${pad(hoje.getDate())}`;
  const mesIni = hojeIso.slice(0, 8) + '01';
  const diasMes = new Date(hoje.getFullYear(), hoje.getMonth() + 1, 0).getDate();
  // Período do resumo e das campanhas ('hoje' | '7' | '15' | '30' | 'mes'), igual ao ADS Shopee.
  // O gráfico continua mês atual × mês anterior; os cards do portfólio, o mês.
  const PERIODOS = [['hoje', 'Hoje'], ['7', '7 dias'], ['15', '15 dias'], ['30', '30 dias'], ['mes', 'Mês atual']];
  const isoDiasAtras = n => { const d = new Date(hoje); d.setDate(d.getDate() - n); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  const janela = per => per === 'hoje' ? { de: hojeIso, ate: hojeIso } : per === 'mes' || !(parseInt(per, 10) > 0) ? { de: mesIni, ate: hojeIso } : { de: isoDiasAtras(parseInt(per, 10) - 1), ate: hojeIso };
  const noPeriodo = per => per === 'mes' ? 'no mês' : per === 'hoje' ? 'hoje' : `nos últimos ${per} dias`;

  // Embutida no Perfil do Cliente: só as contas ML daquele cliente; trocar de conta
  // aqui não mexe no cliente da barra de cima nem na conta lembrada da tela ADS.
  const cliFixo = params?.embed && params?.clienteId != null ? String(params.clienteId) : null;
  const doCliFixo = id => !cliFixo || GLR.ctx?.clienteDaConta('ml', id) === cliFixo;
  const state = {
    planos: {}, mapas: {}, planosErro: false, grupoEscala: 'todos',
    periodo: 'mes', carregando: true, contasML: [], configs: [], logs: [], base: null,
    aberta: (() => { try { return localStorage.getItem('glr_aml_conta') || null; } catch (e) { return null; } })(),
    diario: {}, metResumo: 'vendas',
    aba: (() => { try { return localStorage.getItem('glr_aml_aba') || 'geral'; } catch (e) { return 'geral'; } })(), // setor aberto (igual ADS Shopee)
    campanhas: {}, carregandoCamp: false, aberto: null, produtos: {}, vendasItem: {}, analisando: false, editando: false, salvando: false, processando: null,
  };

  const nomeConta = c => {
    const tag = (c?.tags || []).find(t => t && typeof t === 'object' && t.name);
    return tag ? String(tag.name).replace(/\s*[-–]\s*(ml|mercado livre)\s*$/i, '').trim() : (c?.nickname || c?.external_id || '');
  };
  const idConta = c => String(c.param_to_use?.meliUserId || c.external_id);
  const cfgDe = id => state.configs.find(c => String(c.conta_id) === String(id)) || null;
  const nomeDe = id => { const c = state.contasML.find(x => idConta(x) === String(id)); return c ? nomeConta(c) : (cfgDe(id)?.cliente_nome || id); };
  const especial = id => id === '__novo__' || id === '__lote__';
  const faltam = () => state.contasML.filter(x => !cfgDe(idConta(x)));
  // teto de ADS do cliente da conta (Plano de ação → meta de TACOS)
  const tetoCliente = id => {
    const cli = GLR.ctx?.clienteDaConta('ml', id); if (!cli) return null;
    try { const v = parseFloat(JSON.parse(localStorage.getItem('glr_metas_tacos') || '{}')[cli]); return v > 0 ? v : null; } catch (e) { return null; }
  };
  const tetoConta = id => state.planos[String(id)]?.teto_tacos ?? tetoCliente(id);
  const pendentes = id => state.logs.filter(l => String(l.conta_id) === String(id) && l.tipo === 'alerta' && l.resultado === 'so_alerta' && !l.dados?.promo_aprovar); // promoção pela meta fica na Caixa de decisões

  // A fila de sugestões não pode ser truncada pelos 800 registros do Histórico da carteira.
  async function carregarFilaPendente(contas) {
    const passo = 300, fila = [];
    if (contas && !contas.length) return fila;
    const desde = new Date(Date.now() - 45 * 864e5).toISOString();
    for (let pagina = 0; ; pagina += passo) {
      let q = _sb.from('glr_agente_log').select('*').eq('dados->>marketplace', 'ml').eq('tipo', 'alerta').eq('resultado', 'so_alerta').gte('criado_em', desde);
      if (contas) q = q.in('conta_id', contas);
      const { data, error } = await q.order('criado_em', { ascending: false }).order('id', { ascending: false }).range(pagina, pagina + passo - 1);
      if (error || !Array.isArray(data)) throw new Error('Não foi possível carregar todas as sugestões.');
      fila.push(...data);
      if (data.length < passo) return fila;
    }
  }

  async function carregar() {
    state.carregando = true; render();
    try {
      const configs = Promise.resolve(_sb.from('glr_agente_config').select('*').eq('marketplace', 'ml'));
      const pend = (cliFixo ? configs.then(cfg => {
        if (cfg.error) throw cfg.error;
        return carregarFilaPendente((cfg.data || []).filter(c => doCliFixo(c.conta_id)).map(c => String(c.conta_id)));
      }) : carregarFilaPendente(null)).then(fila => ({ fila })).catch(() => ({ erro: true }));
      const [contas, cfg, logs, planos, mapas, fila] = await Promise.all([
        MarketplaceAPI.listAccounts().catch(() => []),
        configs,
        _sb.from('glr_agente_log').select('*').eq('dados->>marketplace', 'ml').order('criado_em', { ascending: false }).limit(800),
        _sb.from('glr_storage').select('chave,dados').like('chave','glr_ml_crescimento_%'),
        _sb.from('glr_sync_estado').select('conta_id,cursor').eq('marketplace','ml').eq('recurso','crescimento'),
        pend,
      ]);
      // Automação Adman (tabela glr_ads_autonomo; se ainda não existir, o cartão avisa)
      try { const {data}=await _sb.auth.getSession();const resp=await fetch('/api/ml-agent-status',{headers:{Authorization:'Bearer '+data?.session?.access_token},cache:'no-store'});if(!resp.ok)throw Error('Modo da automação indisponível');const a=await resp.json();state.adman=a.contas||[]; } catch (e) { state.adman = null; }
      admanStatus();
      state.contasML = (contas || []).filter(c => ['meli', 'ml', 'mercadolivre'].includes(String(c.marketplace || '').toLowerCase()) && doCliFixo(idConta(c)));
      state.planosErro = !!planos.error;
      if (!planos.error) state.planos = Object.fromEntries((planos.data || []).filter(x=>x.chave.startsWith('glr_ml_crescimento_')).map(x=>[x.chave.slice('glr_ml_crescimento_'.length),x.dados]));
      state.mapas = Object.fromEntries((mapas.data || []).map(x=>[String(x.conta_id),x.cursor]));
      state.configs = (cfg.data || []).filter(c => doCliFixo(c.conta_id));
      state.erroFila = !!fila.erro;
      const historico = (logs.data || []).filter(l => doCliFixo(l.conta_id));
      if (fila.fila) {
        const porId = new Map(historico.filter(l => l.tipo !== 'alerta' || l.resultado !== 'so_alerta').map(l => [String(l.id), l]));
        for (const l of fila.fila) porId.set(String(l.id), l);
        state.logs = [...porId.values()].sort((a, b) => Date.parse(b.criado_em) - Date.parse(a.criado_em));
      } else {
        const antes = state.logs.filter(l => l.tipo === 'alerta' && l.resultado === 'so_alerta');
        const vistos = new Map(antes.map(l => [String(l.id), l]));
        for (const l of historico) vistos.set(String(l.id), l);
        state.logs = [...vistos.values()].sort((a, b) => Date.parse(b.criado_em) - Date.parse(a.criado_em));
      }
      try { state.base = window.BaseDados ? await BaseDados.carregar() : null; } catch (e) { state.base = null; }
      if (state.aberta && !cfgDe(state.aberta) && !especial(state.aberta)) state.aberta = null;
      const foco = cliFixo || GLR.ctx?.cliente(); // cliente do perfil (ou o da barra de cima) → conta ML dele
      if (foco && GLR.ctx.clienteDaConta('ml', state.aberta) !== foco) { const doCli = state.configs.find(x => GLR.ctx.clienteDaConta('ml', x.conta_id) === foco); if (doCli) state.aberta = String(doCli.conta_id); }
      if (!state.aberta && state.configs.length === 1) state.aberta = String(state.configs[0].conta_id);
    } catch (e) { console.warn('[Agente ML]', e); }
    state.carregando = false; render();
    if (state.aberta && !especial(state.aberta)) carregarCampanhas(state.aberta);
  }

  // Período da conta pela base automática (faturamento sem cancelados, ADS, TACOS; projeção só no mês)
  function mesDe(id, per = 'mes') {
    const info = state.base ? state.base[BaseDados.chave('ml', String(id))] : null;
    const { de, ate } = janela(per);
    if (!info || !BaseDados.cobre(info, de)) return null;
    const t = BaseDados.somar(info, de, ate);
    const b = t.faturamento + t.valor_cancelado + t.valor_devolvido;
    const temAds = BaseDados.cobreAds(info, de);
    return { fat: t.faturamento, proj: per === 'mes' ? t.faturamento / hoje.getDate() * diasMes : null, ads: temAds ? t.ads : null, tacos: temAds && t.faturamento > 0 ? t.ads / t.faturamento * 100 : null, taxaCancel: b > 0 ? (t.valor_cancelado + t.valor_devolvido) / b : 0 };
  }

  async function carregarCampanhas(id, forcar) {
    if (state.carregandoCamp || (!forcar && state.campanhas[id])) return;
    state.carregandoCamp = true; render();
    const per = state.periodo, { de, ate } = janela(per);
    try {
      const todas = [];
      for (let offset = 0; offset < 500; offset += 50) {
        const r = await MarketplaceAPI.call('ml_ads_campaigns', { meliUserId: id, date_from: de, date_to: ate, limit: 50, offset, status: 'ALL' });
        const d = r.data || r;
        const res = d.results || [];
        todas.push(...res);
        if (res.length < 50 || offset + 50 >= (parseInt(d.paging?.total) || 0)) break;
      }
      state.campanhas[id] = { lista: todas, em: Date.now(), per };
    } catch (e) { state.campanhas[id] = { erro: e.message || String(e), per }; }
    state.carregandoCamp = false;
    // trocaram o período durante a busca: busca de novo no período atual
    if (per !== state.periodo && String(id) === String(state.aberta)) return carregarCampanhas(id, true);
    render();
    if (state.campanhas[id]?.lista) { carregarDiario(id); tacosCampanhas(id, forcar); }
  }
  // TACOS da campanha = investimento ÷ tudo o que os produtos DELA venderam no mês
  // (orgânico + ADS). Precisa dos produtos de cada campanha: carrega em segundo
  // plano, 3 por vez, só das campanhas que gastaram.
  async function tacosCampanhas(id, forcar) {
    const lista = (state.campanhas[id]?.lista || []).filter(x => (parseFloat(x.metrics?.cost) || 0) > 0);
    if (forcar) for (const x of lista) delete state.produtos[`${id}:${x.id}`];
    carregarVendasItem(id);
    const fila = lista.slice();
    await Promise.all([0, 1, 2].map(async () => { while (fila.length) { const x = fila.shift(); await carregarProdutos(id, x.id).catch(() => {}); } }));
  }

  // ADS por dia (mês anterior inteiro + mês atual até hoje) para o gráfico do resumo.
  // ml_ads_metrics pede o id do ANUNCIANTE — vem em cada campanha (advertiser_id).
  const mesAntIni = (() => { const d = new Date(hoje.getFullYear(), hoje.getMonth() - 1, 1); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-01`; })();
  async function carregarDiario(id) {
    if (state.diario[id]) return;
    const adv = (state.campanhas[id]?.lista || []).find(c => c.advertiser_id)?.advertiser_id;
    if (!adv) return;
    state.diario[id] = { carregando: true };
    try {
      const r = await MarketplaceAPI.call('ml_ads_metrics', { meliUserId: id, account_id: String(adv), date_from: mesAntIni, date_to: hojeIso, group_by: 'day' });
      const dias = {};
      for (const d of ((r.data || r).results || [])) if (d.date) dias[String(d.date).slice(0, 10)] = d;
      state.diario[id] = { dias };
    } catch (e) { state.diario[id] = { erro: e.message || String(e) }; }
    render();
  }

  // Produtos dentro da campanha (mês atual), somando as variações por família
  // Faturamento do mês por anúncio (venda orgânica + ADS, sem cancelados) — base de pedidos.
  // É o denominador do TACOS do produto: investimento em ADS ÷ tudo o que o produto vendeu.
  async function carregarVendasItem(contaId) {
    const per = state.periodo;
    if (state.vendasItem[contaId] && state.vendasItem[contaId].per === per) return;
    state.vendasItem[contaId] = { carregando: true, per };
    try {
      const porItem = {};
      for (let off = 0; off < 30000; off += 1000) {
        const { data, error } = await _sb.from('glr_pedidos').select('itens').eq('marketplace', 'ml').eq('conta_id', String(contaId)).eq('situacao', 'valido')
          .gte('criado_em', new Date(`${janela(per).de}T00:00:00-03:00`).toISOString()).range(off, off + 999);
        if (error) throw error;
        for (const r of data || []) for (const it of (r.itens || [])) { const k = String(it.item_id || ''); if (k) porItem[k] = (porItem[k] || 0) + (parseFloat(it.preco) || 0) * (parseInt(it.qtd) || 1); }
        if ((data || []).length < 1000) break;
      }
      if (state.vendasItem[contaId]?.per !== per) return; // período trocado no meio da busca
      state.vendasItem[contaId] = { porItem, per };
    } catch (e) { if (state.vendasItem[contaId]?.per === per) state.vendasItem[contaId] = { erro: e.message || String(e), per }; }
    render();
  }

  async function carregarProdutos(contaId, campId) {
    const k = `${contaId}:${campId}`;
    const per = state.periodo, { de, ate } = janela(per);
    if (state.produtos[k] && !state.produtos[k].erro && state.produtos[k].per === per) return;
    state.produtos[k] = { carregando: true, per }; render();
    try {
      const todos = [];
      for (let offset = 0; offset < 1000; offset += 100) {
        const r = await MarketplaceAPI.call('ml_ads_items', { meliUserId: contaId, campaign_id: String(campId), date_from: de, date_to: ate, limit: 100, offset });
        const d = r.data || r;
        const res = d.results || [];
        todos.push(...res);
        if (res.length < 100 || offset + 100 >= (parseInt(d.paging?.total) || 0)) break;
      }
      // O ML segue listando aqui o anúncio que foi movido para outra campanha —
      // às vezes em dobro ("deleted" daqui + "idle" já com o campaign_id novo, os
      // dois com o mesmo gasto). Fica 1 registro por anúncio, gasto contado uma vez.
      const cid = String(campId), porItem = new Map();
      const daqui = a => a.campaign_id == null || String(a.campaign_id) === cid;
      const peso = a => (daqui(a) ? 2 : 0) + (a.status === 'active' ? 1 : 0);
      for (const a of todos) {
        const o = porItem.get(String(a.item_id));
        porItem.set(String(a.item_id), { a: !o || peso(a) > peso(o.a) ? a : o.a, fora: daqui(a) ? o?.fora : String(a.campaign_id) });
      }
      const fam = new Map();
      for (const { a, fora } of porItem.values()) {
        const movido = !(a.status === 'active' && daqui(a)) && fora;
        const key = String(a.family_id || a.item_id), m = a.metrics || {};
        const f = fam.get(key) || { chave: key, nome: a.family_name || a.title, itens: [], ativos: 0, movidos: {}, gasto: 0, vendas: 0, unidades: 0, cliques: 0, recomendado: false, permalink: a.permalink, thumb: a.thumbnail };
        f.itens.push({ id: a.item_id, status: movido ? 'moved' : a.status, titulo: a.title, movido_para: movido || null });
        if (movido) f.movidos[movido] = (f.movidos[movido] || 0) + 1;
        else if (a.status === 'active') f.ativos++;
        f.gasto += parseFloat(m.cost) || 0; f.vendas += parseFloat(m.total_amount) || 0;
        f.unidades += parseInt(m.units_quantity) || 0; f.cliques += parseInt(m.clicks) || 0;
        f.recomendado = f.recomendado || !!a.recommended;
        fam.set(key, f);
      }
      if (state.produtos[k]?.per !== per) return; // período trocado no meio da busca
      state.produtos[k] = { lista: [...fam.values()].sort((a, b) => b.gasto - a.gasto), per };
    } catch (e) { if (state.produtos[k]?.per === per) state.produtos[k] = { erro: e.message || String(e), per }; }
    render();
  }

  async function analisarAgora() {
    const id = state.aberta; if (!id || especial(id) || state.analisando) return;
    state.analisando = true; render();
    GLR.avisar('Analisando esta conta. Pode continuar usando o sistema.', 'info');
    try {
      // Conta no modo autônomo da Adman: roda agora também o agente de regras da Adman (o da agenda é às 09:00),
      // antes do especialista — assim o especialista já enxerga o que ele mudou e não mexe na mesma campanha.
      const autonoma = (state.adman || []).some(a => String(a.conta_id) === String(id) && a.ligado && a.modo === 'execucao');
      let resumoAdman = '';
      if (autonoma) {
        const ra = await window.glrApiFetch(`/api/agente-cron?rodada=adman&conta_id=${encodeURIComponent(id)}`);
        const ja = await ra.json().catch(() => ({}));
        if (!ra.ok) throw new Error(ja.error || `Adman: HTTP ${ra.status}`);
        const res = (ja.resultados || [])[0] || {};
        if (ja.skip || res.skip) resumoAdman = `Agente de regras da Adman: ${ja.skip || res.skip}`;
        else if (res.erro) resumoAdman = `Agente de regras da Adman falhou: ${res.erro}`;
        else { const n = (res.acoes || []).filter(a => a.resultado === 'executado').length, f = (res.acoes || []).filter(a => a.resultado === 'erro').length; resumoAdman = `Agente de regras da Adman: ${n} ação(ões) aplicada(s)${f ? `, ${f} com falha` : ''}.`; }
      }
      // O servidor também bloqueia escrita nesta execução, mesmo se o modo mudar enquanto a tela está aberta.
      const r = await window.glrApiFetch(`/api/agente-cron?conta_id=${encodeURIComponent(id)}${autonoma ? '' : '&somente_sugestoes=1'}`);
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
      const res2 = (j.resultados || [j]).find(x => String(x.conta_id) === String(id)) || {};
      if (j.skip || res2.skip || res2.erro) throw new Error(j.skip || res2.skip || res2.erro);
      if (!Number.isInteger(res2.sugestoes)) throw new Error('O agente não confirmou o resultado da análise. Tente novamente.');
      if (autonoma) GLR.avisar(`${resumoAdman} Especialista: ${res2.aplicadas ?? 0} alteração(ões) aplicada(s) pela Adman${res2.nao_aplicadas ? `, ${res2.nao_aplicadas} não deu para aplicar (motivo no Histórico)` : ''}.`, 'sucesso');
      else if (res2.sugestoes > 0) {
        if (state.aberta === id && !state.editando) { state.aba = 'acoes'; state.filtroSug = 'todas'; }
        GLR.avisar(res2.sugestoes === 1 ? '1 sugestão gerada em Ações. Nenhuma campanha foi alterada.' : `${res2.sugestoes} sugestões geradas em Ações. Nenhuma campanha foi alterada.`, 'sucesso');
      } else GLR.avisar(res2.campanhas === 0 ? 'Não encontrei campanhas ativas para analisar nesta conta.' : 'Análise concluída sem novas sugestões. As pendentes continuam em Ações.', 'info');
    } catch (e) {
      const msg = String(e.message || e);
      GLR.avisar(/advertiser_campaigns_not_found|advertiser .*campaigns not found/i.test(msg)
        ? 'O Mercado Livre não retornou as campanhas de Product Ads desta conta. Confira se a loja tem acesso a Product Ads.'
        : 'Não consegui analisar agora: ' + msg.slice(0, 220), 'erro');
    }
    state.analisando = false;
    state.campanhas[id] = null;
    await carregar();
  }

  async function marcar(logId, resultado) {
    const l = state.logs.find(x => String(x.id) === String(logId)); if (!l) return;
    state.processando = logId; render();
    try {
      const eventos = resultado === 'executado' && l.dados?.experimento ? (await GLR.perguntar('Houve promoção, reposição, mudança de preço ou data especial? Separe por vírgulas. Deixe vazio se não houve.')) : '';
      if (eventos === null) { state.processando=null; render(); return; }
      const dados = { ...(l.dados || {}), ...(l.dados?.experimento && resultado === 'executado' ? {eventos_contexto:String(eventos || '').split(',').map(x=>x.trim()).filter(Boolean).slice(0,10)} : {}), [resultado === 'executado' ? 'aplicado_em' : 'descartado_em']: new Date().toISOString() };
      const { error } = await _sb.from('glr_agente_log').update({ resultado, dados }).eq('id', l.id);
      if (error) throw error;
      l.resultado = resultado; l.dados = dados;
    } catch (e) { GLR.avisar('Não consegui salvar: ' + (e.message || e), 'erro'); }
    state.processando = null; render();
  }

  async function registrarContexto(logId) {
    const l=state.logs.find(x=>String(x.id)===String(logId)); if (!l?.dados?.experimento) return;
    const texto=(await GLR.perguntar('Promoção, reposição, preço ou outro evento no período do teste (separe por vírgulas):', { valor: (l.dados.eventos_contexto || []).join(', ') }));
    if (texto===null) return;
    const eventos=texto.split(',').map(x=>x.trim().slice(0,200)).filter(Boolean).slice(0,10);
    const dados={...l.dados,eventos_contexto:eventos};
    // Recalcular na próxima análise; não reaproveitar um veredito sem o novo contexto.
    delete dados.medicao;
    const {error}=await _sb.from('glr_agente_log').update({dados}).eq('id',l.id);
    if(error) {GLR.avisar('Não consegui registrar o contexto: '+error.message, 'erro');return;}
    l.dados=dados;render();
  }
  window._amlContexto=registrarContexto;

  async function marcarGrupo(ids) {
    for (const id of String(ids).split(',').filter(Boolean)) await marcar(id, 'executado');
  }

  async function salvarConfig() {
    const v = id => document.getElementById(id)?.value?.trim();
    const contaId = state.aberta === '__novo__' ? v('aml-conta') : state.aberta;
    if (!contaId) { GLR.avisar('Escolha a conta do Mercado Livre.', 'info'); return; }
    const num = id => { const x = parseFloat(String(v(id) || '').replace(',', '.')); return isNaN(x) ? null : x; };
    const row = {
      conta_id: String(contaId), marketplace: 'ml', cliente_nome: nomeDe(contaId),
      ativo: document.getElementById('aml-ativo')?.checked ?? !!cfgDe(contaId)?.ativo,
      meta_acos: num('aml-meta'), regra_pausa_acos: num('aml-forte'),
      regra_pausa_dias: parseInt(v('aml-janela'), 10) || 7, dias_maturacao_campanha: parseInt(v('aml-mat'), 10) || 7,
      orcamento_min: num('aml-omin'), orcamento_max: num('aml-omax'),
      alerta_variacao_pct: 30, janela_decisao_dias: 1, notas: v('aml-notas') || '',
      atualizado_em: new Date().toISOString(),
    };
    if (!(row.meta_acos > 0 && row.meta_acos < 100)) { GLR.avisar('Defina a meta de ACOS entre 0 e 100%.', 'info'); return; }
    if (state.planosErro) { GLR.avisar('Não foi possível ler o plano de escala. Recarregue antes de salvar.', 'erro'); return; }
    const plano = { versao:1, piloto:!!document.getElementById('aml-piloto')?.checked, teto_tacos:num('aml-teto-tacos'), meta_faturamento:num('aml-meta-fat'), margem_reserva:num('aml-margem-reserva'), passo_max:num('aml-passo'), limites_grupo:Object.fromEntries(['escalar','destravar','desenvolver','conter'].map(g=>[g,num('aml-limite-'+g)])) };
    if ([plano.teto_tacos,...Object.values(plano.limites_grupo)].some(v=>v!=null && !(v>0 && v<100)) || (plano.margem_reserva!=null && !(plano.margem_reserva>=0 && plano.margem_reserva<100)) || (plano.meta_faturamento!=null && plano.meta_faturamento<0) || (plano.passo_max!=null && !(plano.passo_max>=5 && plano.passo_max<=25))) { GLR.avisar('Confira os percentuais e a meta. O limite por teste deve ficar entre 5 e 25%.', 'info'); return; }
    if (plano.piloto && (!plano.teto_tacos || plano.margem_reserva==null || !plano.meta_faturamento)) { GLR.avisar('Para ativar o piloto, informe meta de faturamento desta conta, teto de TACOS e margem mínima após ADS.', 'info'); return; }
    state.salvando = true; render();
    try {
      const { error } = await _sb.from('glr_agente_config').upsert(row, { onConflict: 'conta_id' });
      if (error) throw error;
      const salvoPlano = await _sb.from('glr_storage').upsert({ chave:'glr_ml_crescimento_'+contaId, dados:plano }, {onConflict:'chave'});
      if (salvoPlano.error) throw new Error('A configuração de ACOS foi salva, mas o plano de escala não: '+salvoPlano.error.message);
      state.aberta = String(contaId); state.editando = false;
      try { localStorage.setItem('glr_aml_conta', state.aberta); } catch (e) {}
    } catch (e) { GLR.avisar('Não consegui salvar: ' + (e.message || e), 'erro'); }
    state.salvando = false;
    await carregar();
  }

  // Liga o agente de uma vez nas contas marcadas na tela "contas que faltam"
  async function salvarLote() {
    const linhas = [...document.querySelectorAll('.aml-lote-linha')].filter(tr => tr.querySelector('input[type=checkbox]')?.checked);
    const rows = [], semMeta = [];
    for (const tr of linhas) {
      const id = tr.dataset.conta, meta = parseFloat(String(tr.querySelector('input[inputmode]')?.value || '').replace(',', '.'));
      if (!(meta > 0 && meta < 100)) { semMeta.push(nomeDe(id)); continue; }
      rows.push({ conta_id: String(id), marketplace: 'ml', cliente_nome: nomeDe(id), ativo: true, meta_acos: meta, regra_pausa_acos: null,
        regra_pausa_dias: 7, dias_maturacao_campanha: 7, orcamento_min: null, orcamento_max: null,
        alerta_variacao_pct: 30, janela_decisao_dias: 1, notas: '', atualizado_em: new Date().toISOString() });
    }
    if (semMeta.length) { GLR.avisar(`Defina a meta de ACOS de: ${semMeta.join(', ')} — ou desmarque essas contas.`, 'info'); return; }
    if (!rows.length) { GLR.avisar('Marque pelo menos uma conta.', 'info'); return; }
    state.salvando = true; render();
    try {
      const { error } = await _sb.from('glr_agente_config').upsert(rows, { onConflict: 'conta_id' });
      if (error) throw error;
      state.aberta = null;
    } catch (e) { GLR.avisar('Não consegui salvar: ' + (e.message || e), 'erro'); }
    state.salvando = false;
    await carregar();
  }

  // Remover uma conta do agente de ADS do ML (igual ao "Excluir do agente" da Shopee):
  // 1) desliga a Automação Adman dela (glr_ads_autonomo.ligado=false, a linha fica);
  // 2) apaga a configuração (glr_agente_config), então sai da grade e a análise
  //    diária das 07:00 para. Campanhas no ML não mudam; histórico (glr_agente_log)
  //    fica guardado; dá para adicionar de novo em "+ Adicionar conta".
  async function excluirConta(id) {
    id = String(id);
    const cfg = cfgDe(id); if (!cfg) return;
    const nome = nomeDe(id);
    const adman = (state.adman || []).find(a => String(a.conta_id) === id && a.ligado);
    if (!(await GLR.confirmar(`Remover "${nome}" do agente de ADS do Mercado Livre?\n\nA conta sai desta tela, a análise diária para${adman ? ' e a Automação Adman dela é desligada' : ''}. As campanhas no Mercado Livre não mudam e o histórico fica guardado.\n\nVocê pode adicionar a conta de novo depois.`, { perigo: true }))) return;
    try {
      // Desliga a automação ANTES de apagar a config: se falhar, nada é removido
      // (evita conta fora da grade com a Adman ainda agindo nela).
      if (adman) {
        const { error } = await _sb.from('glr_ads_autonomo').update({ ligado: false, atualizado_em: new Date().toISOString(), atualizado_por: 'removida_do_agente' }).eq('conta_id', id);
        if (error) throw new Error('não consegui desligar a Automação Adman: ' + error.message);
      }
      const { data: apagadas, error } = await _sb.from('glr_agente_config').delete().eq('conta_id', cfg.conta_id).eq('marketplace', 'ml').select('conta_id');
      if (error) throw error;
      // RLS sem permissão de DELETE não dá erro: só apaga 0 linhas
      if (!apagadas || !apagadas.length) throw new Error('o banco não deixou apagar (falta permissão de exclusão na tabela glr_agente_config)');
      try {
        await _sb.from('glr_agente_log').insert({
          conta_id: cfg.conta_id, cliente_nome: cfg.cliente_nome || nome, tipo: 'sistema',
          titulo: 'Conta removida do agente ML',
          explicacao: 'Conta removida do agente de ADS do Mercado Livre pelo analista: sem análise diária' + (adman ? ' e com a Automação Adman desligada' : '') + '. Regras anteriores: ' + JSON.stringify({ meta_acos: cfg.meta_acos ?? null, ativo: !!cfg.ativo, adman: adman ? adman.modo : null }),
          dados: { marketplace: 'ml', config_anterior: cfg, adman_anterior: adman || null }, resultado: 'executado', origem: 'analista',
        });
      } catch (e) { console.warn('[Agente ML] log da remoção:', e.message); }
      if (String(state.aberta) === id) { state.aberta = null; try { localStorage.removeItem('glr_aml_conta'); } catch (e) {} }
      GLR.avisar(`${nome} removida do agente de ADS.`, 'sucesso');
    } catch (e) {
      GLR.avisar('Não consegui remover a conta do agente: ' + (e.message || e), 'erro');
    }
    await carregar();
  }

  async function alternarAtivo(ligado) {
    const cfg = cfgDe(state.aberta); if (!cfg) return;
    const { error } = await _sb.from('glr_agente_config').update({ ativo: ligado, atualizado_em: new Date().toISOString() }).eq('conta_id', cfg.conta_id);
    if (error) { GLR.avisar('Não consegui salvar: ' + error.message, 'erro'); return; }
    cfg.ativo = ligado; render();
  }

  // ── Automação Adman (agente autônomo do ML, api/_agente-ml-adman.js) ──
  async function admanSalvar(id, campos, msg) {
    const row = { conta_id: String(id), adman_cust_id: String(id), cliente_nome: nomeDe(id), ...campos, atualizado_em: new Date().toISOString(), atualizado_por: 'tela' };
    const { error } = await _sb.from('glr_ads_autonomo').upsert(row, { onConflict: 'conta_id' });
    if (error) { GLR.avisar('Não consegui salvar a automação: ' + error.message, 'erro'); return; }
    GLR.avisar(msg, 'sucesso'); await carregar();
  }
  async function admanModo(id, modo) {
    if (modo === 'execucao' && !(await GLR.confirmar(`Passar ${nomeDe(id)} para AUTOMÁTICO? O agente vai pausar anúncios sem venda e mudar ROAS e orçamento sozinho pela Adman, dentro dos limites (6 ações/dia, ±20% por vez, teto R$ 1.000/dia).`, { perigo: true }))) return;
    await admanSalvar(id, { ligado: true, modo }, modo === 'execucao' ? 'Automação ligada: aplica a partir da próxima rodada (09:00).' : 'Ligado em simulação: só registra o que faria.');
  }
  async function admanDesligar(id) { await admanSalvar(id, { ligado: false }, 'Automação desligada nesta conta.'); }
  // Conexão com a Adman (login OAuth, api/adman-oauth.js) — vale para o sistema todo
  async function admanStatus() {
    try { const r = await window.glrApiFetch('/api/adman-oauth?acao=status'); state.admanConexao = r.ok ? await r.json() : { erro: true }; }
    catch (e) { state.admanConexao = { erro: true }; }
    render();
  }
  async function admanConectar() {
    try {
      const r = await window.glrApiFetch('/api/adman-oauth?acao=iniciar', { method: 'POST' });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.authorization_url) { GLR.avisar(j.error || 'Não consegui iniciar a conexão com a Adman.', 'erro'); return; }
      window.location.href = j.authorization_url;
    } catch (e) { GLR.avisar('Não consegui iniciar a conexão com a Adman: ' + e.message, 'erro'); }
  }
  async function admanDesconectar() {
    if (!(await GLR.confirmar('Desconectar a Adman? A automação para de ler e agir em todas as contas até conectar de novo.', { perigo: true }))) return;
    const r = await window.glrApiFetch('/api/adman-oauth?acao=desconectar', { method: 'POST' });
    if (!r.ok) { GLR.avisar('Não consegui desconectar.', 'erro'); return; }
    GLR.avisar('Adman desconectada.', 'sucesso'); admanStatus();
  }
  async function admanPararTudo() {
    if (!(await GLR.confirmar('Parar a automação da Adman em TODAS as contas?', { perigo: true }))) return;
    const { error } = await _sb.from('glr_ads_autonomo').update({ ligado: false, atualizado_em: new Date().toISOString(), atualizado_por: 'parar_tudo' }).eq('ligado', true);
    if (error) { GLR.avisar('Não consegui parar: ' + error.message, 'erro'); return; }
    GLR.avisar('Automação parada em todas as contas.', 'sucesso'); await carregar();
  }
  function admanConexaoHtml() {
    const cx = state.admanConexao;
    return !cx ? '<span class="aml-sub">verificando conexão…</span>'
      : cx.conectado ? `<span style="color:var(--green);font-weight:700;">Adman conectada</span>${cx.conectado_em ? ` <span class="aml-sub">desde ${new Date(cx.conectado_em).toLocaleDateString('pt-BR')}</span>` : ''} <button class="btn btn-secondary btn-sm" onclick="window._amlAdmanDesconectar()">Desconectar</button>`
      : cx.variaveis_vercel ? '<span style="color:var(--green);font-weight:700;">Adman conectada pela chave do Vercel</span>'
      : `<span style="color:var(--yellow);font-weight:700;">Adman não conectada</span> <button class="btn btn-primary btn-sm" onclick="window._amlAdmanConectar()">Conectar Adman</button>`;
  }
  function renderAutomacao(id) {
    const conexao = admanConexaoHtml();
    if (state.adman == null) return `<div class="card" style="padding:14px 20px;margin-bottom:18px;"><b>Automação Adman</b><div class="aml-sub">A tabela da automação ainda não foi criada no banco.</div><div style="margin-top:6px;display:flex;gap:8px;align-items:center;flex-wrap:wrap;">${conexao}</div></div>`;
    const a = state.adman.find(x => String(x.conta_id) === String(id));
    const ligadas = state.adman.filter(x => x.ligado).length;
    const st = !a || !a.ligado ? ['Desligada', 'var(--text-muted)'] : a.modo === 'execucao' ? ['Automático (aplica sozinho)', 'var(--green)'] : ['Simulação (só registra)', 'var(--yellow)'];
    const ult = state.logs.find(l => String(l.conta_id) === String(id) && l.origem === 'adman');
    return `<div class="card" style="padding:14px 20px;margin-bottom:18px;display:flex;gap:12px;align-items:center;flex-wrap:wrap;">
      <div style="flex:1;min-width:220px;"><b>Automação Adman</b> · <span style="color:${st[1]};font-weight:700;">${st[0]}</span>
        <div class="aml-sub">Pausa anúncio sem venda e ajusta ROAS e orçamento às 09:00, no máximo 6 ações/dia e ±20% por vez.${ult ? ` Última ação: ${new Date(ult.criado_em).toLocaleDateString('pt-BR')}.` : ''}</div>
        <div style="margin-top:6px;display:flex;gap:8px;align-items:center;flex-wrap:wrap;">${conexao}</div></div>
      ${!a || !a.ligado ? `<button class="btn btn-secondary btn-sm" onclick="window._amlAdmanModo('${h(id)}','simulacao')">Ligar em simulação</button>` : ''}
      ${a?.ligado && a.modo !== 'execucao' ? `<button class="btn btn-primary btn-sm" onclick="window._amlAdmanModo('${h(id)}','execucao')">Passar para automático</button>` : ''}
      ${a?.ligado && a.modo === 'execucao' ? `<button class="btn btn-secondary btn-sm" onclick="window._amlAdmanModo('${h(id)}','simulacao')">Voltar para simulação</button>` : ''}
      ${a?.ligado ? `<button class="btn btn-secondary btn-sm" onclick="window._amlAdmanDesligar('${h(id)}')">Desligar</button>` : ''}
      ${ligadas ? `<button class="btn btn-perigo btn-sm" onclick="window._amlAdmanPararTudo()">Parar tudo (${ligadas})</button>` : ''}
    </div>`;
  }

  // ── Render ──
  const corTacos = (tacos, meta) => tacos != null && meta ? (tacos <= meta ? 'var(--green)' : tacos <= meta * 1.3 ? 'var(--yellow)' : 'var(--red)') : 'var(--text-muted)';
  // Resumo no formato do painel do Mercado Ads: uma faixa de métricas lado a lado.
  // Vendas, investimento, ACOS e ROAS vêm das campanhas (igual ao painel); faturamento e TACOS, da base automática.
  function renderResumo(id, m, cfg) {
    const lista = state.campanhas[id]?.lista, tx = m?.taxaCancel || 0;
    const soma = k => lista.reduce((s, x) => s + (parseFloat(x.metrics?.[k]) || 0), 0);
    const gasto = lista ? soma('cost') : null, vendas = lista ? soma('total_amount') * (1 - tx) : null;
    const ativas = lista ? lista.filter(x => x.status === 'active').length : null;
    const acos = gasto > 0 && vendas > 0 ? gasto / vendas * 100 : null;
    const espera = state.carregandoCamp || !state.campanhas[id] ? '…' : '—';
    const dm = s => s.split('-').reverse().slice(0, 2).join('/');
    // cada métrica é um botão: clicar troca a linha do gráfico (como no painel do Product Ads)
    const met = (k, rot, val, sub, cor) => `<button type="button" class="aml-met${state.metResumo === k ? ' sel' : ''}" onclick="window._amlMet('${k}')" aria-pressed="${state.metResumo === k}"><div class="aml-met-rot">${rot}</div><div class="aml-met-val"${cor ? ` style="color:${cor}"` : ''}>${val}</div><div class="aml-met-sub">${sub || '&nbsp;'}</div></button>`;
    return `<div class="card aml-resumo">
      <div class="aml-resumo-t">Resumo de Product Ads <span class="aml-sub">${state.periodo === 'hoje' ? `hoje (${dm(hojeIso)}), dia em andamento` : `${dm(janela(state.periodo).de)} a ${dm(hojeIso)}`} · vendas sem cancelados</span>
</div>
      <div class="aml-mets">
        ${met('vendas', 'Vendas por publicidade', vendas == null ? espera : R$(vendas))}
        ${met('invest', 'Investimento', gasto == null ? espera : R$(gasto), ativas == null ? '' : `${ativas} campanha${ativas === 1 ? '' : 's'} ativa${ativas === 1 ? '' : 's'}`)}
        ${met('acos', 'ACOS', pct(acos), cfg?.meta_acos ? `meta ${pct(cfg.meta_acos)}` : '', corTacos(acos, cfg?.meta_acos))}
        ${met('roas', 'ROAS', gasto > 0 ? roasX(vendas / gasto) : '—', cfg?.meta_acos ? `objetivo ${roasX(100 / cfg.meta_acos)}` : '')}
        ${met('fat', 'Faturamento da loja', m ? R$(m.fat) : '—', m ? (m.proj != null ? `projeção ${R$(m.proj).replace(/,\d{2}$/, '')}` : '') : 'base automática sem o período')}
        ${met('tacos', 'TACOS', pct(m?.tacos), `teto ${pct(tetoConta(id))}`, corTacos(m?.tacos, tetoConta(id)))}
      </div>
      ${renderGrafico(id, m, cfg)}
    </div>`;
  }

  // Gráfico de linha do resumo: métrica escolhida por dia do mês — linha cheia = este mês,
  // tracejada = mês anterior no mesmo dia. ADS por dia vem do Product Ads; faturamento e
  // TACOS por dia vêm da base automática. Meta (ACOS/TACOS) ou objetivo (ROAS) em laranja.
  const compR$ = v => v >= 1000 ? `R$ ${(v / 1000).toFixed(v >= 10000 ? 0 : 1).replace('.', ',')} mil` : `R$ ${Math.round(v)}`;
  const METS = {
    vendas: { rot: 'Vendas por publicidade', fmt: v => R$(v), eixo: compR$, dia: (a, b, tx) => a && (+a.total_amount || 0) * (1 - tx) },
    invest: { rot: 'Investimento', fmt: v => R$(v), eixo: compR$, dia: a => a && (+a.cost || 0) },
    acos: { rot: 'ACOS', fmt: pct, eixo: v => `${Math.round(v)}%`, meta: c => c, dia: (a, b, tx) => { const v = a ? (+a.total_amount || 0) * (1 - tx) : 0; return v > 0 ? (+a.cost || 0) / v * 100 : null; } },
    roas: { rot: 'ROAS', fmt: v => roasX(v), eixo: v => `${Math.round(v)}x`, meta: c => 100 / c, dia: (a, b, tx) => { const c = a ? +a.cost || 0 : 0; return c > 0 ? (+a.total_amount || 0) * (1 - tx) / c : null; } },
    fat: { rot: 'Faturamento da loja', fmt: v => R$(v), eixo: compR$, base: true, dia: (a, b) => b && (+b.faturamento || 0) },
    tacos: { rot: 'TACOS', fmt: pct, eixo: v => `${Math.round(v)}%`, base: true, meta: c => c, dia: (a, b) => b && b.faturamento > 0 ? (+b.ads || 0) / b.faturamento * 100 : null },
  };
  function renderGrafico(id, m, cfg) {
    const M = METS[state.metResumo] || METS.vendas, d = state.diario[id], tx = m?.taxaCancel || 0;
    const info = state.base ? state.base[BaseDados.chave('ml', String(id))] : null;
    const vazio = t => `<div class="aml-g-vazio">${t}</div>`;
    if (M.base ? !info : !d || d.carregando) return vazio(M.base ? 'A base automática ainda não tem os dias desta conta.' : (state.carregandoCamp || d?.carregando || !state.campanhas[id] ? 'Carregando o gráfico…' : 'Sem campanha de Product Ads para mostrar no gráfico.'));
    if (!M.base && d.erro) return vazio(`Não consegui buscar o ADS por dia: ${h(d.erro)}`);
    const ini = new Date(hoje.getFullYear(), hoje.getMonth() - 1, 1), diasAnt = new Date(hoje.getFullYear(), hoje.getMonth(), 0).getDate();
    const iso = (ano, mes, dia) => `${ano}-${pad(mes + 1)}-${pad(dia)}`;
    const valor = dIso => {
      const a = d?.dias ? (d.dias[dIso] || {}) : null; // dia sem registro no Product Ads = sem gasto
      const b = info && BaseDados.cobre(info, dIso) ? (info.dias?.[dIso] || {}) : null;
      const v = M.dia(a, b, tx); return v == null || !isFinite(v) ? null : v;
    };
    const cur = Array.from({ length: hoje.getDate() }, (_, i) => valor(iso(hoje.getFullYear(), hoje.getMonth(), i + 1)));
    const prev = Array.from({ length: diasAnt }, (_, i) => valor(iso(ini.getFullYear(), ini.getMonth(), i + 1)));
    const alvo = state.metResumo === 'tacos' ? tetoConta(id) : cfg?.meta_acos;
    const meta = M.meta && alvo ? M.meta(+alvo) : null;
    const todos = [...cur, ...prev, meta].filter(v => v != null);
    if (!todos.length) return vazio('Sem dados por dia para esta métrica.');
    // escala "redonda" para os rótulos do eixo
    const bruto = Math.max(...todos) * 1.1 || 1, mag = 10 ** Math.floor(Math.log10(bruto)), topo = [1, 2, 4, 8, 10].map(x => x * mag).find(x => x >= bruto);
    const W = 760, H = 210, L = 64, R = 14, T = 12, B = 26, nDias = Math.max(diasMes, diasAnt), passo = (W - L - R) / (nDias - 1);
    const X = i => L + i * passo, Y = v => T + (H - T - B) * (1 - v / topo);
    const linha = arr => arr.map((v, i) => v == null ? null : `${X(i).toFixed(1)},${Y(v).toFixed(1)}`).reduce((acc, p) => { if (p == null) acc.push([]); else acc[acc.length - 1].push(p); return acc; }, [[]]).filter(s => s.length).map(s => s.length === 1 ? `M${s[0]}h0.01` : `M${s.join('L')}`).join('');
    const ultimo = cur.length - 1, cheio = cur.filter(v => v != null).length;
    const area = cheio > 1 ? `M${X(0)},${Y(0)}L${cur.map((v, i) => `${X(i).toFixed(1)},${Y(v || 0).toFixed(1)}`).join('L')}L${X(ultimo)},${Y(0)}Z` : '';
    const ticks = [0, 0.25, 0.5, 0.75, 1].map(f => f * topo);
    const xs = [1, 5, 10, 15, 20, 25, 30].filter(x => x <= nDias);
    const nomeMes = dt => dt.toLocaleString('pt-BR', { month: 'long' });
    state.graf = { W, L, passo, nDias, cur, prev, fmt: M.fmt, nomeCur: nomeMes(hoje), nomePrev: nomeMes(ini) };
    return `<div class="aml-graf">
      <div class="aml-g-leg"><span><i class="aml-g-l1"></i>${h(M.rot)} em ${h(nomeMes(hoje))} (hoje parcial)</span><span><i class="aml-g-l2"></i>${h(nomeMes(ini))}</span>${meta != null ? `<span><i class="aml-g-l3"></i>${state.metResumo === 'roas' ? 'objetivo' : 'meta'} ${M.fmt(meta)}</span>` : ''}</div>
      <div class="aml-g-area">
        <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${h(M.rot)} por dia" onmousemove="window._amlGrafMove(event,this)" onmouseleave="window._amlGrafSai(this)">
          ${ticks.map(t => `<line x1="${L}" x2="${W - R}" y1="${Y(t)}" y2="${Y(t)}" class="aml-g-grade"/><text x="${L - 8}" y="${Y(t) + 4}" text-anchor="end" class="aml-g-txt">${M.eixo(t)}</text>`).join('')}
          ${xs.map(x => `<text x="${X(x - 1)}" y="${H - 6}" text-anchor="middle" class="aml-g-txt">${x}</text>`).join('')}
          ${meta != null ? `<line x1="${L}" x2="${W - R}" y1="${Y(meta)}" y2="${Y(meta)}" class="aml-g-meta"/>` : ''}
          <path d="${linha(prev)}" class="aml-g-prev"/>
          ${area ? `<path d="${area}" class="aml-g-fill"/>` : ''}
          <path d="${linha(cur)}" class="aml-g-cur"/>
          ${cur[ultimo] != null ? `<circle cx="${X(ultimo)}" cy="${Y(cur[ultimo])}" r="4" class="aml-g-pt"/>` : ''}
          <line x1="0" x2="0" y1="${T}" y2="${H - B}" class="aml-g-guia"/>
        </svg>
        <div class="aml-g-tip" hidden></div>
      </div>
    </div>`;
  }
  // Ícones das ações (traço simples, como os do painel do ML)
  const svg = p => `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
  const ICONE = {
    retirar_produto: svg('<circle cx="12" cy="12" r="8"/><path d="M8.5 12h7"/>'),
    pausar: svg('<path d="M9 6.5v11M15 6.5v11"/>'),
    mover_produto: svg('<path d="M5 12h13M13 6.5l5.5 5.5-5.5 5.5"/>'),
    roas_target: svg('<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/>'),
    acos_target: svg('<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/>'),
    orcamento: svg('<rect x="3.5" y="6.5" width="17" height="11" rx="2"/><circle cx="12" cy="12" r="2.5"/>'),
    adicionar_produto: svg('<path d="M12 5.5v13M5.5 12h13"/>'),
    informativa: svg('<path d="M9.5 18h5M10.5 21h3M12 3a6 6 0 0 0-4 10.5c.8.8 1 1.5 1 2.5h6c0-1 .2-1.7 1-2.5A6 6 0 0 0 12 3z"/>'),
    abc_queda: svg('<path d="M4 7l6 6 4-4 6 6M20 10.5V15h-4.5"/>'),
  };
  const statusPill = s => s === 'active' ? '<span class="aml-st on">Ativa</span>' : s === 'paused' ? '<span class="aml-st">Pausada</span>' : `<span class="aml-st">${h(s || '—')}</span>`;
  function renderPortfolio() {
    return `<div class="aml-grid">
      ${state.configs.map(cfg => {
        const id = String(cfg.conta_id), m = mesDe(id), fila = pendentes(id).length;
        const auto=(state.adman||[]).some(a=>String(a.conta_id)===id&&a.ligado&&a.modo==='execucao');
        const cor = corTacos(m?.tacos, cfg.meta_acos);
        return `<div class="card aml-card" style="--c:${cor}" onclick="window._amlAbrir('${h(id)}')">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;"><div style="font-weight:700;font-size:15px;">${h(nomeDe(id))}</div>
            <button type="button" class="btn btn-secondary btn-sm" style="padding:2px 7px;line-height:1.2;" onclick="event.stopPropagation();window._amlExcluir('${h(id)}')" title="Remover esta conta do agente de ADS" aria-label="Remover ${h(nomeDe(id))} do agente">🗑</button></div>
          <div class="aml-sub">Mercado Livre · ${cfg.ativo ? 'análise diária ligada' : 'análise diária desligada'}</div>
          <div style="display:flex;gap:18px;margin-top:12px;flex-wrap:wrap;">
            <div><div class="aml-rot">TACOS mês</div><div class="aml-val" style="font-size:18px;color:${cor};">${pct(m?.tacos)}</div></div>
            <div><div class="aml-rot">Projeção mês</div><div class="aml-val" style="font-size:18px;">${m ? R$(m.proj).replace(/,\d{2}$/, '') : '—'}</div></div>
            <div><div class="aml-rot">${auto?'Automação Adman':'Sugestões'}</div><div class="aml-val" style="font-size:18px;color:${!auto&&fila ? 'var(--yellow)' : 'inherit'};">${auto?'Ativa':fila}</div></div>
          </div>
        </div>`;
      }).join('')}
      ${faltam().length ? `<div class="card aml-card aml-novo" onclick="window._amlAbrir('__lote__')">+ Ligar o agente nas ${faltam().length} contas do ML que faltam</div>` : ''}
      <div class="card aml-card aml-novo" onclick="window._amlAbrir('__novo__')">+ Adicionar conta do Mercado Livre</div>
    </div>`;
  }
  function renderLote() {
    const lista = faltam().map(x => ({ id: idConta(x), nome: nomeConta(x), teto: tetoCliente(idConta(x)) })).sort((a, b) => (b.teto ? 1 : 0) - (a.teto ? 1 : 0) || a.nome.localeCompare(b.nome));
    const com = lista.filter(x => x.teto).length;
    return `<div class="card" style="padding:18px 20px;">
      <div style="font-weight:700;font-size:15px;margin-bottom:4px;">Ligar o agente nas contas do ML que faltam</div>
      <div class="aml-sub" style="margin-bottom:12px;">Informe a meta de ACOS de cada conta separadamente. O teto de TACOS do cliente será usado somente como limite de TACOS; ele está disponível em ${com} de ${lista.length} contas. Cada conta marcada passa a ser analisada todo dia às 07:00 (só sugere; você aplica no ML). Conta sem campanha de ADS não recebe sugestão. Contenção forte, orçamento mínimo e máximo ficam vazios — ajuste depois em Guardrails.</div>
      <div style="overflow-x:auto;"><table class="aml-lote">
        <thead><tr><th></th><th>Conta</th><th>Meta de ACOS</th><th>De onde veio</th></tr></thead>
        <tbody>${lista.map(x => `<tr class="aml-lote-linha" data-conta="${h(x.id)}">
          <td><input type="checkbox" id="aml-lote-${h(x.id)}" ${''}></td>
          <td><label for="aml-lote-${h(x.id)}"><b>${h(x.nome)}</b> <span class="aml-sub">${h(x.id)}</span></label></td>
          <td><div style="display:flex;gap:6px;align-items:center;"><input class="form-control" style="width:80px;" inputmode="decimal" value="${''}" oninput="this.closest('tr').querySelector('input[type=checkbox]').checked=!!this.value.trim()"> %</div></td>
          <td class="aml-sub">${x.teto ? 'TACOS do cliente disponível; informe o ACOS separadamente' : (GLR.ctx?.clienteDaConta('ml', x.id) ? 'cliente sem teto de ADS no Plano de ação' : 'conta sem cliente vinculado')}</td>
        </tr>`).join('')}</tbody>
      </table></div>
      <div style="display:flex;gap:10px;margin-top:14px;">
        <button class="btn btn-primary" ${state.salvando ? 'disabled' : ''} onclick="window._amlSalvarLote()">${state.salvando ? '⏳ Salvando…' : 'Ligar nas contas marcadas'}</button>
        <button class="btn btn-secondary" onclick="window._amlAbrir(null)">Cancelar</button>
      </div>
    </div>`;
  }
  function renderCrescimento(id) {
    const plano = state.planos[id] || {}, mapa = state.mapas[id];
    const grupos = {escalar:'Escalar',destravar:'Destravar',desenvolver:'Desenvolver',conter:'Conter'};
    const familias = mapa?.familias || [];
    const lista = familias.filter(f=>state.grupoEscala==='todos' || f.grupo===state.grupoEscala).sort((a,b)=>b.faturamento_ads-a.faturamento_ads);
    return `<section class="card" style="margin-bottom:18px;padding:20px;">
      <div class="aml-t">Mapa de crescimento · ${plano.piloto ? 'piloto de sugestões ativo' : 'observação'}</div>
      <div class="aml-sub">ACOS: ${pct(cfgDe(id)?.meta_acos)} · Teto de TACOS: ${pct(plano.teto_tacos ?? tetoCliente(id))} · Meta mensal desta conta: ${plano.meta_faturamento ? R$(plano.meta_faturamento) : 'não definida'} · Projeção na análise: ${mapa?.mensal?.projecao != null ? R$(mapa.mensal.projecao) : 'sem cobertura'}.</div>
      <div class="aml-filtros" style="margin-top:12px;">${[['todos','Todos'],...Object.entries(grupos)].map(([g,n])=>`<button class="btn btn-secondary btn-sm" aria-pressed="${state.grupoEscala===g}" onclick="window._amlGrupoEscala('${g}')">${n} (${g==='todos' ? familias.length : familias.filter(f=>f.grupo===g).length})</button>`).join('')}</div>
      ${mapa ? `<div class="aml-sub">Análise de ${h(new Date(mapa.em).toLocaleString('pt-BR'))}. Dados ausentes bloqueiam escala. Valores são hipóteses; confirme o resultado no acompanhamento.</div>` : '<div class="aml-sub">Clique em Analisar agora para classificar os produtos pelas métricas, margem e estoque.</div>'}
      <div style="overflow-x:auto;max-height:420px;"><table><thead><tr><th>Produto / família</th><th>Grupo</th><th>Limite ACOS</th><th>Confiança e condição</th></tr></thead><tbody>${lista.map(f=>`<tr><td>${h(f.nome)}<small class="aml-sub" style="display:block;">${h(f.campanha)}</small></td><td>${h(grupos[f.grupo] || f.grupo)}</td><td>${pct(f.limite_acos)}</td><td>${h(f.confianca)} · ${h(f.motivo)}${f.bloqueios?.length ? '<div class="aml-sub">'+h(f.bloqueios.join('; '))+'</div>' : ''}</td></tr>`).join('') || '<tr><td colspan="4">Nenhum produto neste grupo.</td></tr>'}</tbody></table></div>
      <button class="btn btn-secondary btn-sm" style="margin-top:12px;" onclick="window._amlEditar(true)">Configurar metas e piloto</button>
    </section>`;
  }
  window._amlGrupoEscala = g => {state.grupoEscala=g;render();};
  function renderConfig(cfg) {
    const c = cfg || {};
    const plano = state.planos[String(c.conta_id)] || {};
    const foco = GLR.ctx?.cliente?.(), livres = state.contasML.filter(x => !cfgDe(idConta(x)));
    const doCli = foco ? livres.filter(x => GLR.ctx.clienteDaConta('ml', idConta(x)) === foco) : []; // cliente em foco: só as contas ML dele
    const opcoes = (doCli.length ? doCli : livres).map(x => `<option value="${h(idConta(x))}">${h(nomeConta(x))} (${h(idConta(x))})</option>`).join('');
    const campo = (id, rot, val, dica, suf) => `<label class="aml-campo"><span>${rot}</span><div><input id="${id}" class="form-control" value="${h(val ?? '')}" inputmode="decimal">${suf ? `<em>${suf}</em>` : ''}</div>${dica ? `<small>${dica}</small>` : ''}</label>`;
    return `<div class="card" style="padding:18px 20px;margin-bottom:18px;">
      <div style="font-weight:700;font-size:15px;margin-bottom:4px;">Guardrails do copiloto</div>
      <div class="ajuda">As mesmas regras do agente da Shopee: TACOS do mês decide se dá pra acelerar; ACOS sem cancelados; pausar só quando gasta muito sem retorno.</div>
      ${!cfg ? `<label class="aml-campo"><span>Conta do Mercado Livre</span><div><select id="aml-conta" class="form-control"><option value="">Escolha…</option>${opcoes}</select></div></label>` : ''}
      <div class="aml-campos">
        ${campo('aml-meta', 'Meta de ACOS do ADS', c.meta_acos, 'ADS ÷ faturamento atribuído ao ADS. Valores antigos precisam ser revisados: não use o teto de TACOS neste campo.', '%')}
        ${campo('aml-forte', 'Contenção forte acima de ACOS', c.regra_pausa_acos, 'Com venda, aperta 25% em vez de 15% — não pausa.', '%')}
        ${campo('aml-janela', 'Janela de análise', c.regra_pausa_dias ?? 7, 'Dias olhados para gasto, vendas e ACOS de cada campanha.', 'dias')}
        ${campo('aml-mat', 'Maturação mínima', c.dias_maturacao_campanha ?? 7, 'Campanha mais nova que isso não recebe sugestão de conter/pausar.', 'dias')}
        ${campo('aml-omin', 'Orçamento mínimo', c.orcamento_min, '', 'R$/dia')}
        ${campo('aml-omax', 'Orçamento máximo', c.orcamento_max, '', 'R$/dia')}
      </div>
      <div style="margin:16px 0;font-weight:700;">Plano de crescimento desta conta</div>
      <div class="aml-campos">
        ${campo('aml-teto-tacos','Teto de TACOS',plano.teto_tacos ?? tetoCliente(c.conta_id),'ADS ÷ faturamento total da conta. Não é a meta de ACOS.','%')}
        ${campo('aml-meta-fat','Meta mensal desta conta',plano.meta_faturamento,'Informe a parcela da meta do cliente correspondente a esta conta.','R$')}
        ${campo('aml-margem-reserva','Margem mínima após ADS',plano.margem_reserva,'Reserva usada com a margem antes do ADS calculada pelos custos. Sem custos, a escala sai com passo menor.','%')}
        ${campo('aml-passo','Variação máxima por teste',plano.passo_max ?? 15,'O teste usa amostra e confiança; este é o teto, de 5 a 25%.','%')}
        ${['escalar','destravar','desenvolver','conter'].map(g=>campo('aml-limite-'+g,'Limite de ACOS · '+g,plano.limites_grupo?.[g],'Opcional. A margem do produto sempre limita o grupo.','%')).join('')}
      </div>
      <label style="display:flex;gap:8px;font-size:13px;margin:12px 0;"><input id="aml-piloto" type="checkbox" ${plano.piloto ? 'checked' : ''}> Ativar piloto de escala nesta conta — somente sugestões, aplicação pelo gestor</label>
      <div class="aml-sub">Sem piloto, as oportunidades ficam no mapa; novas sugestões de aceleração ficam bloqueadas. Preencha os limites separadamente antes de ativar. A classificação é recalculada em Analisar agora.</div>
      <label class="aml-campo"><span>Notas para o agente</span><div><input id="aml-notas" class="form-control" value="${h(c.notas || '')}"></div></label>
      <label style="display:flex;gap:8px;align-items:center;margin:8px 0 14px;font-size:13px;"><input type="checkbox" id="aml-ativo" ${c.ativo || !cfg ? 'checked' : ''}> Analisar sozinho todo dia às 07:00</label>
      <div style="display:flex;gap:8px;"><button class="btn btn-primary" ${state.salvando ? 'disabled' : ''} onclick="window._amlSalvar()">${state.salvando ? 'Salvando…' : 'Salvar'}</button>
      ${cfg ? '<button class="btn btn-secondary" onclick="window._amlEditar(false)">Cancelar</button>' : ''}</div>
    </div>`;
  }
  const semInstrucao = t => String(t || '').replace(/ ?Aplique no painel[\s\S]*$/, '').replace(/ ?Leitura do especialista: [\s\S]*$/, '');
  // o especialista em Mercado Ads escreve por que a recomendação entrou no pacote do dia
  const leitura = t => (String(t || '').match(/Leitura do especialista: ([\s\S]*?)(?: Aplique no painel|$)/) || [])[1] || null;
  // Sugestões em formato de "bater o olho e agir": uma linha por sugestão —
  // tipo de ação (cor), produto/campanha, O QUE FAZER e o PORQUÊ em um número;
  // explicação completa e anúncios ficam escondidos (▸ detalhes).
  const roasXg = v => v ? `${(+v).toFixed(1).replace('.', ',')}x` : '—';
  const TIPOS = {
    retirar_produto: { rot: 'Tirar produto', cor: 'var(--red)', ordem: 1 },
    pausar: { rot: 'Pausar campanha', cor: 'var(--red)', ordem: 2 },
    mover_produto: { rot: 'Mover produto', cor: 'var(--yellow)', ordem: 3 },
    criar_campanha: { rot: 'Criar campanha', cor: 'var(--green)', ordem: 3 },
    roas_target: { rot: 'Ajustar ROAS', cor: 'var(--accent)', ordem: 4 },
    acos_target: { rot: 'Meta de ACOS', cor: 'var(--accent)', ordem: 4 },
    orcamento: { rot: 'Orçamento', cor: 'var(--accent)', ordem: 5 },
    adicionar_produto: { rot: 'Colocar no ADS', cor: 'var(--green)', ordem: 6 },
    informativa: { rot: 'Melhorar anúncio', cor: 'var(--purple)', ordem: 7 },
    abc_queda: { rot: 'Curva A caindo', cor: 'var(--purple)', ordem: 9 },
  };
  // Estratégia da conta escrita pelo especialista em Mercado Ads na última análise
  function quadroEspecialista(id) {
    const l = state.logs.find(x => String(x.conta_id) === String(id) && x.dados?.especialista);
    if (l && l.dados.erro && l.dados.fonte === 'regra') {
      const semCredito = /credit balance|billing/i.test(l.dados.erro);
      return `<div class="aml-espq" style="border-color:var(--red);background:color-mix(in srgb,var(--red) 7%,var(--bg-card))"><div class="aml-espq-t">Especialista Mercado Ads sem IA na última análise</div>
        <div class="aml-espq-x">${semCredito ? 'A conta da API da Anthropic está <b>sem crédito</b>: as sugestões abaixo saíram só das regras, sem o plano por campanha. Recarregue em console.anthropic.com → Plans &amp; Billing e clique em Analisar agora.' : `A IA não respondeu (${h(String(l.dados.erro).slice(0, 160))}): as sugestões abaixo saíram só das regras.`}</div></div>`;
    }
    if (!l || (!l.dados.estrategia && !(l.dados.esperar || []).length && !(l.dados.planos || []).length)) return '';
    const quando = new Date(l.criado_em).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    const planos = l.dados.planos || [], br = iso => iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}` : '';
    const parados = planos.filter(p => p.situacao === 'nao_mexer');
    const sub = l.dados.planejador ? `${planos.length - parados.length} campanha(s) com ação · ${parados.length} sem mexer` : `${(l.dados.escolhidas || []).length} recomendação(ões) no pacote`;
    return `<div class="aml-espq"><div class="aml-espq-t">${l.dados.planejador ? 'Plano do especialista Mercado Ads' : 'Leitura do especialista Mercado Ads'} <span class="aml-sub">${quando} · ${sub}</span></div>
      ${l.dados.estrategia ? `<div class="aml-espq-x">${h(l.dados.estrategia)}</div>` : ''}
      ${(l.dados.esperar || []).length ? `<div class="aml-espq-e"><b>Esperar:</b> ${l.dados.esperar.map(h).join(' · ')}</div>` : ''}
      ${parados.length ? `<details class="aml-espq-e"><summary><b>Não mexer agora</b> (${parados.length} campanha(s) analisada(s))</summary><ul class="aml-espq-l">${parados.map(p => `<li><b>${h(p.campanha)}</b> — até ${br(p.reavaliar_em)}${p.resumo ? `: ${h(p.resumo)}` : ''}</li>`).join('')}</ul></details>` : ''}</div>`;
  }
  function renderSugestoes(id) {
    const meta = parseFloat(cfgDe(id)?.meta_acos) || null;
    const roasMeta = meta ? 100 / meta : null;
    // "Mover produto": tirar o anúncio da campanha atual e colocar numa campanha mais
    // conservadora (ROAS objetivo maior = lance menor só para ele). Destino com ROAS
    // quase igual (menos de 20% maior) não muda nada → orienta criar campanha nova.
    const roasNovo = d => Math.max(roasMeta || 0, (+d.de || 0) * 1.25) || null;
    // (só vale para mover para campanha MAIS conservadora — mover campeão para campanha com verba é outra coisa)
    const destinoFraco = d => d.impacto_tipo === 'economia' && d.destino && d.de && d.para && +d.para < +d.de * 1.2;
    // Produtos que vão para campanha nova: agrupa por ROAS → UMA campanha com todos
    const novaCamp = {};
    for (const l of pendentes(id)) {
      const d = l.dados || {};
      if (d.acao !== 'mover_produto' || (d.destino && !destinoFraco(d))) continue;
      const r = roasXg(d.destino ? roasNovo(d) : d.para);
      (novaCamp[r] = novaCamp[r] || []).push(d);
    }
    const quadroNova = Object.entries(novaCamp).map(([r, ds]) => {
      const ids = [...new Set(ds.flatMap(d => d.item_ids || []))];
      return `<div class="aml-nova">
        <div><b>Campanha nova sugerida: ROAS objetivo ${r}</b> · ${ds.length} produto(s), ${ids.length} anúncio(s)</div>
        <div class="aml-sub" style="margin:2px 0 6px">Crie uma campanha só (Publicidade → Product Ads → Criar campanha, ROAS objetivo ${r}) e adicione estes anúncios. Depois pause cada um na campanha de origem indicada na lista e marque ✓ Feito.</div>
        <div class="aml-nova-ids">${ids.map(h).join(', ')}</div>
        <button class="btn btn-secondary btn-sm" style="margin-top:6px" onclick="navigator.clipboard.writeText('${ids.join(', ')}').then(()=>{this.textContent='✓ Copiado'})">Copiar anúncios</button>
      </div>`;
    }).join('');
    const todas = pendentes(id).map(l => ({ l, d: l.dados || {} })).sort((a, b) => (+b.d.prioridade || 0) - (+a.d.prioridade || 0) || (TIPOS[a.d.acao]?.ordem || 8) - (TIPOS[b.d.acao]?.ordem || 8));
    const filtro = state.filtroSug || 'todas';
    const lista = filtro === 'todas' ? todas : todas.filter(x => x.d.acao === filtro);
    const roasX = v => v ? `${(+v).toFixed(1).replace('.', ',')}x` : '—';
    const un = v => `${v} un.`;
    const varTxt = v => v == null ? '' : ` (${v > 0 ? '+' : ''}${v}%)`;
    const camp = d => d.campanha ? `"${h(d.campanha)}"` : 'a campanha';
    const contagem = {}; todas.forEach(x => { contagem[x.d.acao] = (contagem[x.d.acao] || 0) + 1; });
    const chips = [['todas', 'Todas', todas.length], ...Object.entries(contagem).sort((a, b) => (TIPOS[a[0]]?.ordem || 8) - (TIPOS[b[0]]?.ordem || 8)).map(([k, n]) => [k, TIPOS[k]?.rot || k, n])];
    const fazerNoMl = todas.filter(x => x.d.acao !== 'abc_queda').length;
    // Pacote do dia: agrupa por campanha (abre cada campanha uma vez no painel e faz tudo nela);
    // produtos antes da campanha; campanhas na ordem do que mais custa dinheiro
    const PASSO = { retirar_produto: 1, mover_produto: 2, adicionar_produto: 3, roas_target: 4, acos_target: 4, orcamento: 5, pausar: 6, informativa: 7 };
    const grupos = new Map();
    for (const x of lista) {
      const d = x.d, revisar = d.acao === 'abc_queda';
      const k = revisar ? '__revisar' : String((d.acao === 'adicionar_produto' ? (d.destino_id || d.campaign_id) : d.campaign_id) ?? '__sem');
      const g = grupos.get(k) || { k, nome: revisar ? 'Para revisar (estoque, preço e anúncio)' : (d.acao === 'adicionar_produto' ? (d.destino || d.campanha) : d.campanha) || 'Sem campanha', itens: [], prio: 0, economia: 0, ganho: 0 };
      g.itens.push(x); g.prio += +d.prioridade || 0;
      if (d.impacto_tipo === 'economia') g.economia += +d.impacto || 0; else if (!revisar) g.ganho += +d.impacto || 0;
      grupos.set(k, g);
    }
    const ordGrupos = [...grupos.values()].sort((a, b) => (a.k === '__revisar') - (b.k === '__revisar') || b.prio - a.prio || b.itens.length - a.itens.length);
    ordGrupos.forEach(g => g.itens.sort((a, b) => (PASSO[a.d.acao] || 9) - (PASSO[b.d.acao] || 9) || (+b.d.prioridade || 0) - (+a.d.prioridade || 0)));
    const campAtual = k => (state.campanhas[id]?.lista || []).find(c => String(c.id) === String(k));
    const pillCamp = k => { const c = campAtual(k); return c ? statusPill(c.status) + ' ' : ''; };
    const estadoCamp = k => { const c = campAtual(k); if (!c) return ''; const r = parseFloat(c.roas_target) || (c.acos_target ? 100 / c.acos_target : 0); return [c.status !== 'active' ? 'pausada' : '', r ? `ROAS objetivo ${roasX(r)}` : '', c.budget ? `orçamento ${R$(c.budget)}/dia` : ''].filter(Boolean).join(' · '); };
    // ── Um passo = uma frase do que fazer, uma linha do porquê, o valor em jogo e o "como fazer" no painel ──
    const nomeP = d => `<b>${h(String(d.produto || '').slice(0, 70))}</b>`;
    const nomeC = n => `<b>${h(n || '—')}</b>`;
    const destinoTxt = d => d.destino && !destinoFraco(d) ? `a campanha ${nomeC(d.destino)} (ROAS ${roasX(d.para)})` : `uma <b>campanha nova</b> com ROAS objetivo ${roasX(d.destino ? roasNovo(d) : d.para)}`;
    const acaoTxt = d => ({
      retirar_produto: `Pausar o anúncio ${nomeP(d)}`,
      pausar: `Pausar a campanha ${nomeC(d.campanha)}`,
      mover_produto: `Mover ${nomeP(d)} para ${destinoTxt(d)}`,
      roas_target: `${+d.para > +d.de ? 'Subir' : 'Baixar'} o ROAS objetivo de ${roasX(d.de)} para <b>${roasX(d.para)}</b>`,
      acos_target: `Mudar a meta de ACOS de ${pct(d.de)} para <b>${pct(d.para)}</b>`,
      orcamento: `${+d.para > +d.de ? 'Aumentar' : 'Reduzir'} o orçamento diário de ${R$(d.de)} para <b>${R$(d.para)}</b>`,
      adicionar_produto: `Colocar ${nomeP(d)} na campanha ${nomeC(d.destino || d.campanha)}`,
      abc_queda: `Revisar ${nomeP(d)} — curva A ${d.tendencia === 'parou' ? 'parou de vender' : 'em queda'}`,
      informativa: 'Melhorar os anúncios desta campanha',
      criar_campanha: `Criar a campanha <b>${h(d.nome_sugerido || 'nova')}</b> com ${(d.item_ids || []).length} produtos`,
    })[d.acao] || h(d.produto || d.campanha || 'Revisar');
    const g0 = d => d.janela_dias ? ` em ${d.janela_dias} dias` : '';
    const pqTxt = d => {
      const perde = d.share ? (d.acao === 'orcamento' ? d.share.orcamento : d.share.classificacao) : null;
      switch (d.acao) {
        case 'retirar_produto': case 'pausar': return `Gastou <b>${R$(d.gasto)}</b>${g0(d)} ${d.unidades ? `e vendeu só ${un(d.unidades)} pelo ADS` : d.vendas_sem_cancelados ? `e vendeu só ${R$(d.vendas_sem_cancelados)}` : 'e <b>não vendeu nada</b> pelo ADS'}.`;
        case 'mover_produto': return `ACOS de <b>${pct(d.acos)}</b>${meta ? ` com meta de ${pct(meta)}` : ''} — é ele que encarece a campanha (gastou ${R$(d.gasto)}${g0(d)}). Vende, então muda de campanha em vez de pausar.`;
        case 'roas_target': return +d.para > +d.de ? `ACOS da campanha em <b>${pct(d.acos_30d ?? d.acos)}</b>${d.acos_30d != null ? ' (30 dias)' : ''}${meta ? `, acima da meta de ${pct(meta)}` : ''}${d.tacos_campanha != null ? ` e TACOS da campanha em <b>${pct(d.tacos_campanha)}</b>` : ''}: lance mais conservador.` : `ACOS de <b>${pct(d.acos)}</b> com folga${perde != null ? ` e a campanha perde <b>${Math.round(perde * 100)}%</b> das impressões por classificação` : ''}: lance mais forte para ganhar leilão.`;
        case 'orcamento': return +d.para > +d.de ? `ACOS de <b>${pct(d.acos)}</b> dentro da meta${perde != null ? ` e perde <b>${Math.round(perde * 100)}%</b> das impressões por falta de orçamento` : ' e o orçamento acaba antes do fim do dia'}.` : `ACOS de <b>${pct(d.acos_30d ?? d.acos)}</b>${d.acos_30d != null ? ' (30 dias)' : ''}${meta ? ` acima da meta de ${pct(meta)}` : ''}${d.tacos_campanha != null ? ` e TACOS da campanha em <b>${pct(d.tacos_campanha)}</b>` : ''}: gastar menos por dia.`;
        case 'adicionar_produto': return d.unidades_loja_30d ? `Vendeu <b>${un(d.unidades_loja_30d)}</b> no mês sem estar no ADS.` : `Subindo: ${un(d.unidades_ultima)} na última semana${varTxt(d.variacao_pct)}.`;
        case 'abc_queda': return `<b>${un(d.unidades_ultima)}</b> na última semana contra média de ${String(d.media_3_semanas ?? '—').replace('.', ',')} nas 3 anteriores <b style="color:var(--red)">${varTxt(d.variacao_pct).trim()}</b>.`;
        case 'informativa': return `Perde <b>${Math.round((perde || 0) * 100)}%</b> das impressões por classificação e o ACOS (${pct(d.acos)}) já está perto do limite da margem${d.limite_acos ? ` (${pct(d.limite_acos)})` : ''}: baixar o ROAS não cabe — o caminho é o anúncio.`;
      }
      return '';
    };
    const idsHtml = ids => `<span class="aml-ids">${ids.map(x => `<a href="https://produto.mercadolivre.com.br/${h(String(x).replace(/^MLB/, 'MLB-'))}" target="_blank" rel="noopener">${h(x)}</a>`).join(' ')}</span><button class="aml-cop" onclick="navigator.clipboard.writeText('${ids.map(h).join(', ')}').then(()=>{this.textContent='Copiado'})">Copiar códigos</button>`;
    // valor no formato da tela do ML (vírgula) + botão que copia (o analista cola no campo do ML)
    const numML = v => String(Math.round((+v || 0) * 100) / 100).replace('.', ',');
    const copiarBt = (v, rot) => v == null || v === '' ? '' : ` <button type="button" class="aml-cp" onclick="event.stopPropagation();navigator.clipboard.writeText('${String(v).replace(/'/g, '')}').then(()=>{this.textContent='Copiado ✓';setTimeout(()=>{this.textContent='Copiar ${h(String(rot || v)).replace(/'/g, '')}'},1500)})">Copiar ${h(String(rot || v))}</button>`;
    const passosPainel = d => {
      const ids = d.item_ids || [], abrir = n => `Em <b>Publicidade → Product Ads</b>, abra a campanha ${nomeC(n)}`;
      switch (d.acao) {
        case 'roas_target': return [abrir(d.campanha), 'No cartão <b>ROAS objetivo</b>, clique no lápis ✎', `Marque <b>Definir outro</b> e troque <b>${numML(d.de)}</b> por <b>${numML(d.para)}</b>${copiarBt(numML(d.para))}`, 'Clique em <b>Salvar</b>'];
        case 'orcamento': return [abrir(d.campanha), 'No cartão <b>Orçamento diário</b>, clique no lápis ✎', `Marque <b>Orçamento fixo</b> e troque <b>${R$(d.de)}</b> por <b>${R$(d.para)}</b>${copiarBt(numML(d.para))}`, 'Clique em <b>Salvar</b>'];
        case 'retirar_produto': return [abrir(d.campanha), `Na tabela de anúncios, procure ${idsHtml(ids)}`, 'Na linha dele, clique no <b>⋮</b> → <b>Pausar</b> (não exclua: o histórico fica)'];
        case 'mover_produto': return [`Em <b>Publicidade → Product Ads → Anúncios patrocinados</b>, procure: ${idsHtml(ids)}`, d.destino && !destinoFraco(d) ? `Marque a linha → <b>Mais ações → Mover para uma campanha</b> → escolha ${nomeC(d.destino)} → <b>Mover anúncios patrocinados</b>` : 'Marque a linha → <b>Mais ações → Criar campanha</b> (quadro acima — uma só para todos os produtos)', 'Não precisa pausar: o anúncio sai da campanha atual e já entra ativo na outra'];
        case 'acos_target': return [abrir(d.campanha), `Clique em <b>Editar</b> e mude a meta de ACOS para <b>${pct(d.para)}</b>`];
        case 'pausar': return [abrir(d.campanha), 'Desligue a chave <b>Estado</b> no topo da campanha'];
        case 'adicionar_produto': return [abrir(d.destino || d.campanha), `<b>Adicionar anúncios</b> → ${idsHtml(ids)}`, 'Confira o estoque antes'];
        case 'criar_campanha': return [`Em <b>Publicidade → Product Ads</b>, clique em <b>Criar campanha</b>`,
          `Nome: <b>${h(d.nome_sugerido || '')}</b>${copiarBt(d.nome_sugerido, 'nome')} · estratégia <b>${d.estrategia === 'INCREASE' ? 'Crescimento' : d.estrategia === 'VISIBILITY' ? 'Visibilidade' : 'Rentabilidade'}</b>`,
          `ROAS objetivo <b>${numML(d.roas_objetivo)}</b>${copiarBt(numML(d.roas_objetivo))} · orçamento diário <b>${R$(d.orcamento_dia)}</b>${copiarBt(numML(d.orcamento_dia))}`,
          `Adicione os anúncios: ${idsHtml(ids)}`,
          (d.origens || []).length ? `Se algum já estiver em outra campanha (${d.origens.map(o => nomeC(o.nome)).join(', ')}), use <b>Anúncios patrocinados → Mais ações → Mover para uma campanha</b> → a nova` : 'Confira o estoque antes'];
      }
      return null;
    };
    const R0 = v => R$(v).replace(/,\d{2}$/, '');
    const impHtml = d => !d.impacto ? '' : `<div class="aml-p-imp ${d.impacto_tipo === 'economia' ? 'eco' : d.impacto_tipo === 'risco' ? 'risco' : 'ganho'}"><b>${d.impacto_tipo === 'economia' ? '−' : d.impacto_tipo === 'risco' ? '−' : '+'}${R0(d.impacto)}</b><small>${d.impacto_tipo === 'economia' ? 'de gasto por semana' : d.impacto_tipo === 'risco' ? 'por semana em risco' : 'em vendas por semana'}</small></div>`;
    const linhaPasso = ({ l, d }, n) => {
      const t = TIPOS[d.acao] || { rot: 'Ação', cor: 'var(--text-muted)' };
      const passos = passosPainel(d), esp = leitura(l.explicacao), revisar = d.acao === 'abc_queda' || d.acao === 'informativa';
      return `<div class="aml-p" style="--c:${t.cor}">
          <div class="aml-p-ic" title="Passo ${n}">${ICONE[d.acao] || svg('<circle cx="12" cy="12" r="8"/>')}</div>
          <div class="aml-p-corpo">
            <div class="aml-p-acao"><span class="aml-p-tag">${t.rot}</span>${acaoTxt(d)}</div>
            ${d.motivo ? `<div class="aml-p-mot">${h(d.motivo)}${d.esperado ? ` <span class="aml-sub">Esperado: ${h(d.esperado)}</span>` : ''}</div>` : ''}
            ${passos ? `<div class="aml-como aml-fazer"><div class="aml-detalhes-titulo">O que fazer no painel do ML</div><ol>${passos.map(x => `<li>${x}</li>`).join('')}</ol><div class="aml-sub aml-dep">Depois: clique em <b>Marcar como feito</b> e não mexa mais nesta campanha até <b>${d.reavaliar_em ? `${d.reavaliar_em.slice(8, 10)}/${d.reavaliar_em.slice(5, 7)}` : (() => { const dt = new Date(Date.now() + 7 * 864e5); return `${String(dt.getDate()).padStart(2, '0')}/${String(dt.getMonth() + 1).padStart(2, '0')}`; })()}</b> — o Mercado Ads leva ~7 dias para mostrar o efeito.${d.desfazer_se ? ` Desfaça se ${h(d.desfazer_se.replace(/\.$/, ''))}.` : ''}${d.voltar_quando ? ` <b>Voltar quando:</b> ${h(d.voltar_quando)}.` : ''}</div></div>` : ''}
            <details class="aml-como"><summary>Ver detalhes (por quê e números)</summary>
            <div class="aml-p-pq" style="margin-top:10px">${pqTxt(d)}</div>
            ${d.experimento ? `<div class="aml-esp"><b>Teste controlado:</b> ${h(d.experimento.hipotese)}<br>${h(d.experimento.criterio_recuo)}<br>Confiança: ${h(d.crescimento?.confianca || 'baixa')} · Hipótese de contribuição semanal: ${d.crescimento?.contribuicao_hipotese != null ? R$(d.crescimento.contribuicao_hipotese) : 'sem margem para estimar'}. Medição após até 21 dias; sem garantia de causalidade.</div>` : ''}
            ${esp ? `<div class="aml-esp"><b>Especialista:</b> ${h(esp)}</div>` : ''}
              ${impHtml(d)}
              ${passos ? `<div class="aml-sub aml-expl">${h(semInstrucao(l.explicacao))}</div>` : `<div class="aml-detalhes-titulo">O que revisar</div><div class="aml-sub">${h(semInstrucao(l.explicacao))}</div>`}
            </details>
          </div>
          <div class="aml-p-lado">
            <div class="aml-li-bt">
              <button class="aml-lk" ${state.processando ? 'disabled' : ''} title="${revisar ? 'Já revisei' : 'Já apliquei no painel do ML (opcional: o agente confere sozinho amanhã)'}" onclick="window._amlMarcar('${l.id}','executado')">${revisar ? 'Revisado' : 'Marcar como feito'}</button>
              <button class="aml-lk aml-lk-cinza" ${state.processando ? 'disabled' : ''} onclick="window._amlMarcar('${l.id}','descartado')">Descartar</button>
            </div>
          </div>
        </div>`;
    };
    const pacote = ordGrupos.map((g, i) => {
      const est = g.k.startsWith('__') ? '' : estadoCamp(g.k);
      const impTxt = [g.economia ? `<b>~${R0(g.economia)}/sem</b> de gasto a cortar` : '', g.ganho ? `~${R0(g.ganho)}/sem em vendas` : ''].filter(Boolean).join(' · ');
      const idsGrupo = g.itens.map(x => x.l.id).join(',');
      return `<div class="aml-grupo">
        <div class="aml-grupo-top">
          <div style="min-width:0;flex:1;">
            <div class="aml-grupo-nome">${i === 0 && g.k !== '__revisar' ? '<span class="aml-comece">Comece por aqui</span>' : ''}${h(g.nome)}${g.k.startsWith('__') ? '' : ` <span class="aml-sub">#${h(g.k)}</span>`}</div>
            <div class="aml-sub">${pillCamp(g.k)}${[est ? est.replace(/^pausada( · )?/, '') : '', `${g.itens.length} passo${g.itens.length > 1 ? 's' : ''}`].filter(Boolean).join(' · ')}</div>
          </div>
          ${impTxt ? `<div class="aml-g-imp">${impTxt}</div>` : ''}
          ${g.k === '__revisar' ? '' : `<button class="btn btn-primary btn-sm" ${state.processando ? 'disabled' : ''} title="Marca todos os passos desta campanha como aplicados" onclick="window._amlMarcarGrupo('${idsGrupo}')">Fiz tudo desta campanha</button>`}
        </div>
        <div class="aml-lista">${g.itens.map((x, j) => linhaPasso(x, j + 1)).join('')}</div>
      </div>`;
    }).join('');
    return `<div class="card" style="padding:18px 20px;margin-bottom:18px;">
      <div style="display:flex;align-items:baseline;gap:10px;flex-wrap:wrap;margin-bottom:4px;">
        <div style="font-weight:600;font-size:16px;">Recomendações para suas campanhas</div>
        <div class="aml-sub">${fazerNoMl} para aplicar no painel do ML · ${todas.length - fazerNoMl} para revisar</div>
      </div>
      <div class="ajuda">Veja a ação por campanha. Abra “Ver detalhes” para consultar o motivo, os dados e como aplicar.</div>
      ${quadroEspecialista(id) || quadroNova ? `<details class="aml-como aml-contexto"><summary>Ver estratégia e organização das campanhas</summary>${quadroEspecialista(id)}${quadroNova}</details>` : ''}
      ${todas.length ? `<div class="aml-filtros">${chips.map(([k, t, n]) => `<button class="aml-fchip ${filtro === k ? 'on' : ''}" style="--c:${TIPOS[k]?.cor || 'var(--text-muted)'}" onclick="window._amlFiltroSug('${k}')">${t} <b>${n}</b></button>`).join('')}</div>` : ''}
      ${lista.length ? pacote : '<div class="aml-sub">Nada pendente agora.</div>'}
    </div>`;
  }
  window._amlFiltroSug = k => { state.filtroSug = k; render(); };
  // O que foi aplicado em cada campanha nos últimos 7 dias (agente de regras da Adman, especialista ou equipe)
  const nNome = t => String(t || '').trim().toLowerCase().replace(/\s+/g, ' ');
  function mudancasDaCampanha(id, camp) {
    const desde = Date.now() - 7 * 864e5, nome = nNome(camp.name);
    return aplicadasDe(id, desde).filter(l => l.resultado === 'executado' && !l.dados?.erro && (
      String(l.dados?.campaign_id) === String(camp.id) || String(l.dados?.destino_id) === String(camp.id)
      || nNome(l.dados?.campanha) === nome || nNome(l.dados?.destino) === nome));
  }
  function chipsMudancas(lista) {
    if (!lista.length) return '';
    const quando = s => { const d = new Date(s), hoje = new Date(); return d.toDateString() === hoje.toDateString() ? `hoje ${d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}` : d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }); };
    const curto = l => String(l.titulo || '').replace(/^(Aplicado|Sugestão):\s*/, '').replace(/\s+—\s+[^—]*$/, m => /Pausar anúncio|Mover produto/i.test(l.titulo) ? m : '');
    return lista.slice(0, 3).map(l => `<div class="aml-mud" title="${h(semInstrucao(l.explicacao).slice(0, 300))}">✓ ${quando(l.dados?.aplicado_em || l.criado_em)} · ${h(curto(l).slice(0, 90))} <span class="aml-sub">(${h(quemAplicou(l))})</span></div>`).join('') + (lista.length > 3 ? `<div class="aml-sub">e mais ${lista.length - 3} em Histórico</div>` : '');
  }
  function renderCampanhas(id) {
    const c = state.campanhas[id], m = mesDe(id, state.periodo), cfg = cfgDe(id);
    const tetoT = tetoConta(id); // TACOS tem teto independente do ACOS
    const tx = m?.taxaCancel || 0;
    let corpo;
    if (!c) corpo = '<div class="aml-sub">⏳ Carregando campanhas…</div>';
    else if (c.erro) corpo = `<div class="aml-sub" style="color:var(--red);">Não consegui buscar as campanhas: ${h(c.erro)}</div>`;
    else if (!c.lista.length) corpo = '<div class="aml-sub">Nenhuma campanha de Product Ads nesta conta.</div>';
    else {
      const pend = new Set(pendentes(id).map(l => String(l.dados?.campaign_id)));
      const linhas = [...c.lista].sort((a, b) => (parseFloat(b.metrics?.cost) || 0) - (parseFloat(a.metrics?.cost) || 0));
      corpo = `<div style="overflow-x:auto;"><table class="aml-tab"><thead><tr><th>Campanha</th><th>Status</th><th class="num">Orçamento diário</th><th class="num">ROAS objetivo</th><th class="num">Investimento</th><th class="num">Vendas por publicidade</th><th class="num">ROAS</th><th class="num">ACOS</th><th class="num" title="Investimento da campanha ÷ tudo o que os produtos dela venderam no período (orgânico + ADS, sem cancelados)">TACOS</th></tr></thead><tbody>
        ${linhas.map(x => {
          const mm = x.metrics || {}, g = parseFloat(mm.cost) || 0, v = (parseFloat(mm.total_amount) || 0) * (1 - tx);
          const acos = v > 0 ? g / v * 100 : (g > 0 ? Infinity : null);
          const cor = acos == null || !cfg?.meta_acos ? 'inherit' : acos === Infinity || acos > (cfg.regra_pausa_acos || cfg.meta_acos * 2) ? 'var(--red)' : acos > cfg.meta_acos ? 'var(--yellow)' : 'var(--green)';
          // TACOS da campanha: gasto ÷ o que os produtos dela venderam no mês (orgânico + ADS); anúncio movido para outra campanha não entra
          const pc = state.produtos[`${id}:${x.id}`], vic = state.vendasItem[id];
          const fatC = pc?.lista && vic?.porItem ? pc.lista.reduce((s, f) => s + f.itens.filter(it => it.status !== 'moved').reduce((a, it) => a + (vic.porItem[String(it.id)] || 0), 0), 0) : null;
          const denC = fatC == null ? null : Math.max(fatC, v); // venda total nunca é menor que a venda por ADS (pedido ainda não chegou na base)
          const tacosC = !(g > 0) ? null : denC == null ? undefined : denC > 0 ? g / denC * 100 : Infinity;
          const roasAlvo = parseFloat(x.roas_target) || (x.acos_target ? 100 / x.acos_target : 0);
          const aberta = state.aberto === String(x.id);
          const estrat = { PROFITABILITY: 'Rentabilidade', INCREASE: 'Crescimento', VISIBILITY: 'Visibilidade' }[x.strategy] || x.strategy || '';
          return `<tr class="aml-linha${aberta ? ' aberta' : ''}" onclick="window._amlProdutos('${x.id}')"><td><div class="aml-c-nome"><span class="aml-seta">${aberta ? '▾' : '▸'}</span><div><div class="aml-c-n">${h(x.name)}${pend.has(String(x.id)) ? ' <span class="aml-chip" title="Tem sugestão pendente">sugestão</span>' : ''}</div>${estrat ? `<div class="aml-sub">${h(estrat)}</div>` : ''}${chipsMudancas(mudancasDaCampanha(id, x))}</div></div></td>
            <td>${statusPill(x.status)}</td>
            <td class="num">${x.budget ? R$(x.budget) : '—'}</td><td class="num">${roasAlvo ? roasX(roasAlvo) : '—'}</td>
            <td class="num">${R$(g)}</td><td class="num">${R$(v)}</td><td class="num">${g > 0 ? roasX(v / g) : '—'}</td><td class="num" style="color:${cor};font-weight:700;">${acos === Infinity ? '∞' : pct(acos)}</td><td class="num" style="color:${tacosC === Infinity ? 'var(--red)' : corTacos(tacosC, tetoT)};font-weight:700;" title="${fatC != null ? `os produtos da campanha venderam ${R$(fatC)} ${noPeriodo(state.periodo)} (orgânico + ADS)` : 'calculando pelos produtos da campanha…'}">${tacosC === undefined ? '…' : tacosC === Infinity ? '∞' : tacosC == null ? '—' : pct(tacosC)}</td></tr>
            ${aberta ? `<tr><td colspan="9" style="padding:0;white-space:normal;">${renderProdutos(id, x.id, tx, cfg)}</td></tr>` : ''}`;
        }).join('')}</tbody></table></div>`;
    }
    return `<div class="card" style="padding:18px 20px;margin-bottom:18px;">
      <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:8px;">
        <div><div style="font-weight:600;font-size:16px;">Campanhas <span class="aml-sub" style="font-weight:400;">Product Ads · mês atual</span></div>
        <div class="aml-sub">Clique numa campanha para ver os produtos dentro dela. ACOS sem cancelados${tx > 0.005 ? ` (cancelamentos/devoluções da loja ${noPeriodo(state.periodo)}: ${pct(tx * 100)})` : ''}. TACOS da campanha = investimento dela ÷ tudo o que os produtos dela venderam ${noPeriodo(state.periodo)} (orgânico + ADS); do produto = investimento ÷ tudo o que ele vendeu (orgânico + ADS)${tetoT ? `; verde até ${pct(tetoT)}` : ''}.</div></div>
        <button class="btn btn-secondary btn-sm" title="Atualizar" ${state.carregandoCamp ? 'disabled' : ''} onclick="window._amlCampanhas()">🔄</button>
      </div>${corpo}</div>`;
  }
  const roasX = v => v && isFinite(v) ? `${(+v).toFixed(1).replace('.', ',')}x` : '—';
  function pausadoPeloAgente(contaId, f) {
    const ids = new Set((f.itens || []).map(it => String(it.id))), nome = nNome(f.nome);
    const l = aplicadasDe(contaId, Date.now() - 14 * 864e5).find(l => l.resultado === 'executado' && ['pausar_anuncio', 'retirar_produto'].includes(l.dados?.acao)
      && (nNome(l.dados?.anuncio) === nome || (l.dados?.item_ids || []).some(i => ids.has(String(i)))));
    if (!l) return '';
    const d = new Date(l.dados?.aplicado_em || l.criado_em);
    return d.toDateString() === new Date().toDateString() ? 'hoje' : `em ${d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })}`;
  }
  function renderProdutos(contaId, campId, tx, cfg) {
    const p = state.produtos[`${contaId}:${campId}`];
    if (!p || p.carregando) return '<div class="aml-sub" style="padding:10px 14px;">⏳ Carregando produtos…</div>';
    if (p.erro) return `<div class="aml-sub" style="padding:10px 14px;color:var(--red);">Não consegui buscar os produtos: ${h(p.erro)}</div>`;
    if (!p.lista.length) return '<div class="aml-sub" style="padding:10px 14px;">Nenhum produto nesta campanha.</div>';
    const pend = new Set(pendentes(contaId).map(l => String(l.dados?.familia || '')).filter(Boolean));
    const gastoCamp = p.lista.reduce((s, f) => s + f.gasto, 0) || 1;
    // TACOS do produto: gasto ÷ faturamento total dele no mês (orgânico + ADS, base de pedidos)
    const vi = state.vendasItem[contaId], tetoT = tetoConta(contaId);
    const vendaTotal = f => vi?.porItem ? f.itens.reduce((s, it) => s + (vi.porItem[String(it.id)] || 0), 0) : null;
    const tacosP = f => { let vt = vendaTotal(f); if (vt == null || !(f.gasto > 0)) return null; vt = Math.max(vt, f.vendas * (1 - tx)); return vt > 0 ? f.gasto / vt * 100 : Infinity; };
    return `<div class="aml-prods"><table class="aml-tab"><thead><tr><th>Produto (variações somadas)</th><th>Anúncios ativos</th><th class="num">Investimento</th><th class="num">% do investimento</th><th class="num">Vendas por publicidade</th><th class="num">Unidades</th><th class="num">ROAS</th><th class="num">ACOS</th><th class="num" title="Investimento do produto ÷ tudo o que ele vendeu no período (orgânico + ADS, sem cancelados)">TACOS</th></tr></thead><tbody>
      ${p.lista.map(f => {
        const v = f.vendas * (1 - tx), acos = v > 0 ? f.gasto / v * 100 : (f.gasto > 0 ? Infinity : null);
        const cor = acos == null || !cfg?.meta_acos ? 'inherit' : acos === Infinity ? 'var(--red)' : acos > (cfg.regra_pausa_acos || cfg.meta_acos * 2) ? 'var(--red)' : acos > cfg.meta_acos ? 'var(--yellow)' : 'var(--green)';
        const nMov = Object.values(f.movidos || {}).reduce((x, y) => x + y, 0);
        const pausados = f.itens.length - nMov - f.ativos;
        const nomeCamp = id => (state.campanhas[contaId]?.lista || []).find(c => String(c.id) === String(id))?.name || `campanha ${id}`;
        const movTxt = Object.entries(f.movidos || {}).map(([id, n]) => `${n} movido${n > 1 ? 's' : ''} para ${h(nomeCamp(id))}`).join(', ');
        return `<tr><td style="white-space:normal;min-width:240px;">${f.permalink ? `<a href="${h(f.permalink)}" target="_blank" rel="noopener">${h(f.nome)}</a>` : h(f.nome)}${f.recomendado ? ' <span class="aml-chip" title="O ML recomenda anunciar">recomendado ML</span>' : ''}${pend.has(f.chave) ? ' <span class="aml-chip">sugestão</span>' : ''}</td>
          <td style="white-space:normal;">${f.itens.length - nMov ? `${f.ativos}/${f.itens.length - nMov}` : '—'}${pausados ? ` <span class="aml-sub">(${pausados} pausado${pausados > 1 ? 's' : ''})</span>` : ''}${pausadoPeloAgente(contaId, f) ? `<div class="aml-mud">✓ pausado pelo agente ${h(pausadoPeloAgente(contaId, f))}</div>` : ''}${movTxt ? `<div class="aml-sub" title="O gasto ao lado é o que ficou nesta campanha antes de mover">→ ${movTxt}</div>` : ''}</td><td class="num">${R$(f.gasto)}</td><td class="num">${Math.round(f.gasto / gastoCamp * 100)}%</td><td class="num">${R$(v)}</td><td class="num">${f.unidades}</td>
          <td class="num">${f.gasto > 0 ? roasX(v / f.gasto) : '—'}</td><td class="num" style="color:${cor};font-weight:700;">${acos === Infinity ? '∞' : pct(acos)}</td>
          <td class="num" style="color:${corTacos(tacosP(f), tetoT)};font-weight:700;" title="${vendaTotal(f) != null ? `vendeu ${R$(vendaTotal(f))} ${noPeriodo(state.periodo)} (orgânico + ADS)` : ''}">${vi?.carregando ? '…' : tacosP(f) === Infinity ? '∞' : tacosP(f) == null ? '—' : pct(tacosP(f))}</td></tr>`;
      }).join('')}</tbody></table></div>`;
  }
  // Resultado do que foi aplicado: 7 dias antes × 7 dias depois, por campanha
  function renderResultados(id) {
    const aplicadas = state.logs.filter(l => String(l.conta_id) === String(id) && l.tipo === 'alerta' && l.resultado === 'executado' && l.dados?.acao && l.dados.acao !== 'abc_queda');
    const medidas = aplicadas.filter(l => ['melhorou', 'piorou', 'neutro', 'inconclusivo'].includes(l.dados?.medicao?.veredito));
    const aguardando = aplicadas.filter(l => !l.dados?.medicao).length;
    const detectadas = aplicadas.filter(l => l.dados?.aplicado_por === 'detectado').length;
    const n = v => medidas.filter(l => l.dados.medicao.veredito === v).length;
    const avaliaveis = medidas.filter(l=>l.dados.medicao.veredito!=='inconclusivo').length;
    const taxa = avaliaveis ? Math.round(n('melhorou') / avaliaveis * 100) : null;
    const porTipo = {};
    medidas.filter(l=>l.dados.medicao.veredito!=='inconclusivo').forEach(l => { const t = l.dados.acao; porTipo[t] = porTipo[t] || { ok: 0, tot: 0 }; porTipo[t].tot++; if (l.dados.medicao.veredito === 'melhorou') porTipo[t].ok++; });
    const VER = { inconclusivo:['Inconclusivo','var(--text-muted)'], melhorou: ['Melhorou', 'var(--green)'], piorou: ['Piorou', 'var(--red)'], neutro: ['Sem mudança clara', 'var(--text-muted)'] };
    const dm = s => s ? s.split('-').reverse().slice(0, 2).join('/') : '';
    return `<div class="card" style="padding:18px 20px;margin-bottom:18px;">
      <div style="display:flex;align-items:baseline;gap:10px;flex-wrap:wrap;margin-bottom:10px;">
        <div style="font-weight:700;font-size:15px;">Deu resultado?</div>
        <div class="aml-sub">cada sugestão aplicada é medida na campanha: 7 dias antes × 7 dias depois</div>
      </div>
      <div class="aml-res-kpis">
        <div><div class="aml-rot">Comparações favoráveis</div><div class="aml-val" style="color:${taxa == null ? 'inherit' : taxa >= 70 ? 'var(--green)' : taxa >= 50 ? 'var(--yellow)' : 'var(--red)'}">${taxa == null ? '—' : taxa + '%'}</div><div class="aml-sub">${medidas.length ? `${n('melhorou')} de ${avaliaveis} comparações avaliáveis; ${n('inconclusivo')} inconclusivas` : 'nada medido ainda'}</div></div>
        <div><div class="aml-rot">Pioraram</div><div class="aml-val">${n('piorou')}</div><div class="aml-sub">${n('neutro')} sem mudança clara</div></div>
        <div><div class="aml-rot">Aguardando medição</div><div class="aml-val">${aguardando}</div><div class="aml-sub">aplicadas, ainda sem medição</div></div>
        <div><div class="aml-rot">Detectadas sozinho</div><div class="aml-val">${detectadas}</div><div class="aml-sub">de ${aplicadas.length} aplicadas (sem clicar Feito)</div></div>
      </div>
      ${Object.keys(porTipo).length ? `<div class="aml-filtros" style="margin-top:12px;">${Object.entries(porTipo).sort((a, b) => b[1].tot - a[1].tot).map(([t, v]) => `<span class="aml-fchip" style="cursor:default">${h(TIPOS_ROT[t] || t)}: <b>${Math.round(v.ok / v.tot * 100)}%</b> <span class="aml-sub">(${v.ok}/${v.tot})</span></span>`).join('')}</div>` : ''}
      ${aplicadas.some(l=>l.dados.experimento) ? `<details style="margin-top:12px;"><summary>Contexto dos testes</summary>${aplicadas.filter(l=>l.dados.experimento).map(l=>`<div class="aml-hist">${h(l.dados.campanha || l.titulo)} · ${h((l.dados.eventos_contexto || []).join('; ') || 'Sem evento registrado')} <button class="aml-lk" onclick="window._amlContexto('${l.id}')">Registrar contexto</button></div>`).join('')}</details>` : ''}
      ${medidas.length ? `<div class="aml-lista" style="margin-top:10px;">${medidas.slice(0, 8).map(l => { const d = l.dados, v = VER[d.medicao.veredito]; return `<div class="aml-res" style="--c:${v[1]}">
          <span class="aml-tipo">${h(TIPOS_ROT[d.acao] || d.acao)}</span>
          <div style="min-width:0"><div class="aml-li-ass">${h(d.produto || d.campanha || '—')}</div><div class="aml-sub">${h(d.medicao.resumo || '')}</div></div>
          <span class="aml-sub">aplicada ${dm(d.medicao.aplicado_dia)}${d.aplicado_por === 'detectado' ? ' · detectada' : d.aplicado_por === 'agente' ? ' · pelo agente' : ''}</span>
          <span class="aml-ver">${v[0]}</span>
        </div>`; }).join('')}</div>` : `<div class="aml-sub" style="margin-top:10px;">Ainda não há resultados: cada sugestão aplicada é medida em 7 dias; testes de escala aguardam 21 dias, incluindo maturação da atribuição.${aguardando ? ` ${aguardando} aguardando.` : ''}</div>`}
    </div>`;
  }
  const TIPOS_ROT = { retirar_produto: 'Tirar produto', pausar: 'Pausar campanha', mover_produto: 'Mover produto', roas_target: 'Ajustar ROAS', acos_target: 'Meta de ACOS', orcamento: 'Orçamento', adicionar_produto: 'Colocar no ADS', informativa: 'Melhorar anúncio' };

  // Alterações que de fato foram aplicadas no ML (agente de regras da Adman, especialista pela Adman ou equipe)
  const aplicadasDe = (id, desdeMs) => state.logs.filter(l => String(l.conta_id) === String(id) && l.tipo !== 'sistema'
    && ((l.resultado === 'executado' && (l.tipo === 'decisao' || l.dados?.aplicado_por)) || l.resultado === 'nao_aplicado' || (l.tipo === 'decisao' && l.resultado === 'erro'))
    && Date.parse(l.dados?.aplicado_em || l.criado_em) >= desdeMs)
    .sort((a, b) => Date.parse(b.dados?.aplicado_em || b.criado_em) - Date.parse(a.dados?.aplicado_em || a.criado_em));
  const quemAplicou = l => l.resultado === 'nao_aplicado' ? 'Agente (tentou pela Adman)' : l.origem === 'adman' ? 'Agente de regras (Adman)' : l.dados?.aplicado_via === 'adman' ? 'Especialista (pela Adman)' : l.dados?.aplicado_por === 'agente' ? 'Agente' : l.dados?.aplicado_por === 'detectado' ? 'Equipe (detectado no painel)' : 'Equipe';
  function listaAplicadas(lista) {
    const quando = s => new Date(s).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    return lista.map(l => `<div class="aml-hist"><span class="aml-sub">${quando(l.dados?.aplicado_em || l.criado_em)} · ${h(quemAplicou(l))}</span> <b>${h(String(l.titulo || '').replace(/^(Aplicado|Sugestão|Não aplicado):\s*/, ''))}</b>${l.dados?.erro || l.resultado === 'erro' || l.resultado === 'nao_aplicado' ? ` <span style="color:var(--red);font-weight:600">não aplicado</span>` : ''}<div class="aml-sub">${h(semInstrucao(l.explicacao).slice(0, 220))}</div></div>`).join('');
  }
  function aplicadasHoje(id) {
    const ini = new Date(); ini.setHours(0, 0, 0, 0);
    const lista = aplicadasDe(id, ini.getTime());
    if (!lista.length) return '';
    const nOk = lista.filter(l => l.resultado === 'executado' && !l.dados?.erro).length;
    return `<div class="card" style="padding:14px 18px;margin-bottom:18px;"><div style="display:flex;align-items:center;gap:8px;"><b>Aplicado hoje</b> <span class="ag-aba-n" style="background:color-mix(in srgb,var(--green) 14%,transparent);color:var(--green)">${nOk}</span><span style="flex:1"></span><button class="btn btn-ghost btn-sm" onclick="window._amlAba('historico')">Histórico →</button></div>${listaAplicadas(lista)}</div>`;
  }
  function renderHistorico(id) {
    const lista = state.logs.filter(l => String(l.conta_id) === String(id) && !(l.tipo === 'alerta' && l.resultado === 'so_alerta')).slice(0, 15);
    const quando = s => new Date(s).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    const rot = l => l.tipo === 'sistema' ? 'análise ·' : l.resultado === 'executado' ? (l.dados?.aplicado_por === 'detectado' ? 'aplicada (detectada no painel) ·' : l.dados?.aplicado_por === 'agente' ? 'aplicada pelo agente ·' : 'aplicada ·') : l.resultado === 'simulado' ? 'simulação (não aplicada) ·' : l.resultado === 'erro' ? 'erro ·' : l.resultado === 'descartado' ? 'descartada ·' : l.resultado === 'expirado' ? 'venceu (refeita se ainda valia) ·' : '';
    const ap = aplicadasDe(id, Date.now() - 30 * 864e5);
    return `<div class="card" style="padding:14px 20px;margin-bottom:18px;"><b>Alterações aplicadas nos últimos 30 dias</b> <span class="aml-sub">(${ap.length})</span>
      ${ap.length ? listaAplicadas(ap.slice(0, 40)) : '<div class="aml-sub" style="margin-top:8px;">Nenhuma alteração aplicada nos últimos 30 dias.</div>'}</div>
    <details class="card" style="padding:14px 20px;margin-bottom:18px;"><summary style="cursor:pointer;font-weight:700;">Registro completo das análises</summary>
      ${lista.length ? lista.map(l => `<div class="aml-hist"><span class="aml-sub">${quando(l.criado_em)}</span> ${rot(l)} <b>${h(l.titulo)}</b><div class="aml-sub">${h(semInstrucao(l.explicacao).slice(0, 260))}</div></div>`).join('') : '<div class="aml-sub" style="margin-top:8px;">Nada registrado ainda.</div>'}
    </details>`;
  }

  // Painel "Desempenho de ADS" (a antiga Central de ADS, agora dentro desta tela)
  // — container próprio, fora do aml-root que é redesenhado a todo momento.
  let _desempenhoConta = null;
  function montarDesempenho() {
    const box = document.getElementById('aml-desempenho');
    if (!box) return;
    const id = state.aberta && state.aberta !== '__novo__' && !state.carregando && cfgDe(state.aberta) ? String(state.aberta) : null;
    if (!id) { if (_desempenhoConta) { box.innerHTML = ''; _desempenhoConta = null; } return; }
    if (_desempenhoConta === id) return;
    if (!window.AdsCentral) { GLR.carregarAdsCentral().then(montarDesempenho).catch(e => console.warn('[ads] desempenho:', e.message)); return; }
    _desempenhoConta = id;
    box.innerHTML = '<div class="card" style="padding:20px 22px;margin-top:4px;"><div id="aml-desempenho-corpo"></div></div>';
    window.AdsCentral.montar(document.getElementById('aml-desempenho-corpo'), { marketplace: 'ml', contaId: id, semCampanhas: true, semIA: false });
  }

  function render() {
    setTimeout(montarDesempenho, 0);
    const root = document.getElementById('aml-root'); if (!root) return;
    if (state.carregando) { root.innerHTML = '<div class="aml-sub" style="padding:30px;">⏳ Carregando…</div>'; return; }
    if (!state.aberta) { root.innerHTML = renderPortfolio(); return; }
    if (state.aberta === '__lote__') { root.innerHTML = `<button class="btn btn-secondary btn-sm" style="margin-bottom:14px;" onclick="window._amlAbrir(null)">← Voltar</button>${renderLote()}`; return; }
    if (state.aberta === '__novo__') { root.innerHTML = `<button class="btn btn-secondary btn-sm" style="margin-bottom:14px;" onclick="window._amlAbrir(null)">← Voltar</button>${renderConfig(null)}`; return; }
    const id = state.aberta, cfg = cfgDe(id), m = mesDe(id);
    const automatica=(state.adman||[]).some(a=>String(a.conta_id)===String(id)&&a.ligado&&a.modo==='execucao');
    const ultima = state.logs.find(l => String(l.conta_id) === String(id) && l.tipo === 'sistema' && /^Análise ML|^Erro na análise ML/.test(l.titulo || ''));
    root.innerHTML = `
      <div class="card aml-topo">
        <button class="btn btn-secondary btn-sm" onclick="window._amlAbrir(null)" title="Todas as contas">←</button>
        <select class="form-control" style="max-width:260px;" onchange="window._amlAbrir(this.value)">
          ${state.configs.map(c => `<option value="${h(c.conta_id)}" ${String(c.conta_id) === id ? 'selected' : ''}>${h(nomeDe(c.conta_id))}</option>`).join('')}
          <option value="__novo__">+ Adicionar conta</option>
        </select>
        <label style="display:flex;gap:6px;align-items:center;font-size:13px;"><input type="checkbox" ${cfg?.ativo ? 'checked' : ''} onchange="window._amlAtivo(this.checked)"> Análise diária 07:00</label>
        <span class="aml-sub" style="flex:1;">${ultima ? `Última análise: ${new Date(ultima.criado_em).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}` : 'Ainda não analisou'}</span>
        <button class="btn btn-primary btn-sm" onclick="window._amlChatFoco()">Conversar com o agente ML</button>
        <button class="btn btn-secondary btn-sm" onclick="window._amlAba('config')">Guardrails</button>
        <button class="btn btn-primary btn-sm" ${state.analisando ? 'disabled' : ''} onclick="window._amlAnalisar()">${state.analisando ? '⏳ Analisando…' : 'Analisar agora'}</button>
        ${cfg ? `<button class="btn btn-secondary btn-sm" style="color:var(--red);" onclick="window._amlExcluir('${h(id)}')" title="Tira esta conta do agente de ADS: para a análise diária e desliga a Automação Adman. As campanhas no ML não mudam.">Remover do agente</button>` : ''}
      </div>
      ${abasHtml(id)}
      <div class="ag-setor ag-setor-${state.aba}">${corpoAba(id, cfg, automatica)}</div>`;
    const chatEl = root.querySelector('#aml-agent-chat'); if (chatEl) MLAgentChat.mount(chatEl, id, nomeDe(id));
    const des = document.getElementById('aml-desempenho'); if (des) des.style.display = state.aba === 'campanhas' ? '' : 'none';
  }
  // ── Setores (abas), iguais aos do ADS Shopee ──
  const ABAS_ML = [['geral', 'Visão geral'], ['acoes', 'Ações'], ['campanhas', 'Campanhas'], ['produtos', 'Produtos'], ['config', 'Configuração'], ['historico', 'Histórico']];
  function abasHtml(id) {
    if (!ABAS_ML.some(([k]) => k === state.aba)) state.aba = 'geral';
    const nPend = pendentes(id).length;
    return `<div class="ag-abas">
      <div class="ag-abas-lista">${ABAS_ML.map(([k, t]) => `<button class="ag-aba ${state.aba === k ? 'on' : ''}" onclick="window._amlAba('${k}')">${t}${k === 'acoes' && nPend ? ` <span class="ag-aba-n">${nPend}</span>` : ''}</button>`).join('')}</div>
      <div class="tabs ag-abas-per">${PERIODOS.map(([v, l]) => `<button class="tab-btn ${state.periodo === v ? 'active' : ''}" onclick="window._amlPeriodo('${v}')">${l}</button>`).join('')}</div>
    </div>`;
  }
  // Visão geral: as 3 pendências mais recentes + atalho para Ações (como no Shopee)
  function resumoPendenciasML(id) {
    const pend = pendentes(id);
    if (!pend.length) return state.erroFila
      ? '<div class="ag-resumo-pend" role="alert">Não foi possível conferir as sugestões desta conta. Atualize a página para tentar de novo.</div>'
      : '<div class="ag-resumo-pend ag-resumo-ok">Nada pendente — o agente não precisa de você agora.</div>';
    const ult = [...pend].sort((a, b) => new Date(b.criado_em) - new Date(a.criado_em)).slice(0, 3);
    return `<div class="ag-resumo-pend">
      <div class="ag-resumo-cab"><b>Precisa de você</b> <span class="ag-aba-n">${pend.length}</span><span style="flex:1"></span><button class="btn btn-ghost btn-sm" onclick="window._amlAba('acoes')">Ver todas →</button></div>
      ${ult.map(l => `<div class="ag-resumo-li" onclick="window._amlAba('acoes')"><span class="ag-resumo-dot"></span><span class="ag-resumo-t">${h(String(l.titulo || '').replace(/^Sugestão:\s*/, ''))}</span>${l.dados?.campanha ? `<span class="ag-resumo-tag">${h(l.dados.campanha)}</span>` : ''}</div>`).join('')}
    </div>`;
  }
  function corpoAba(id, cfg, automatica) {
    const semModo = state.adman === null ? '<p role="alert">Não foi possível confirmar o modo da conta. A análise manual vai somente sugerir.</p>' : '';
    const alertaFila = state.erroFila ? '<p role="alert">Não foi possível carregar todas as sugestões. Atualize a página para tentar de novo.</p>' : '';
    // Visão geral primeiro: conversa com o agente no topo da conta
    if (!['acoes', 'campanhas', 'produtos', 'config', 'historico'].includes(state.aba)) return `<div id="aml-agent-chat" style="scroll-margin-top:100px"></div>${aplicadasHoje(id)}${resumoPendenciasML(id)}${renderResumo(id, mesDe(id, state.periodo), cfg)}`;
    switch (state.aba) {
      case 'acoes':
        return automatica
          ? `<div class="card" style="padding:16px;margin:12px 0"><b>Modo autônomo pela Adman</b><p class="aml-sub" style="margin:4px 0 0">Nesta conta a execução automática pela Adman está configurada. O que foi aplicado e o que falhou fica em <a href="#" onclick="window._amlAba('historico');return false;">Histórico</a>. Se houver sugestões manuais pendentes, aparecem abaixo.</p></div>${alertaFila}${pendentes(id).length ? renderSugestoes(id) : ''}${aplicadasHoje(id)}${renderResultados(id)}`
          : `${semModo}${alertaFila}${renderSugestoes(id)}${renderResultados(id)}`;
      case 'campanhas': return renderCampanhas(id);
      case 'produtos': return renderCrescimento(id) || '<div class="card aml-sub" style="padding:18px">Os produtos de cada campanha abrem na aba Campanhas (clique na campanha).</div>';
      case 'config': return `${renderConfig(cfg)}${renderAutomacao(id)}`;
      case 'historico': return renderHistorico(id);
    }
  }
  window._amlAba = k => { state.aba = k; state.editando = false; try { localStorage.setItem('glr_aml_aba', k); } catch (e) {} render(); window.scrollTo({ top: 0 }); };

  window._amlChatFoco=()=>{if(state.aba!=='geral'){state.aba='geral';render();}const chat=document.getElementById('aml-agent-chat');chat?.scrollIntoView({behavior:'smooth',block:'start'});chat?.querySelector('textarea')?.focus();};
  window._amlAbrir = id => {
    state.aberta = id || null; state.editando = false;
    if (!cliFixo) {
      if (!id) GLR.ctx?.definir('', true); else if (!especial(id)) GLR.ctx?.definirPorConta('ml', id);
      try { if (id && !especial(id)) localStorage.setItem('glr_aml_conta', id); else localStorage.removeItem('glr_aml_conta'); } catch (e) {}
    }
    render();
    if (id && !especial(id)) carregarCampanhas(id);
  };
  window._amlEditar = on => { state.editando = !!on; render(); };
  window._amlSalvar = salvarConfig;
  window._amlSalvarLote = salvarLote;
  window._amlAtivo = alternarAtivo;
  window._amlExcluir = excluirConta;
  window._amlAdmanModo = admanModo;
  window._amlAdmanDesligar = admanDesligar;
  window._amlAdmanPararTudo = admanPararTudo;
  window._amlAdmanConectar = admanConectar;
  window._amlAdmanDesconectar = admanDesconectar;
  window._amlAnalisar = analisarAgora;
  window._amlMarcar = marcar;
  window._amlMarcarGrupo = marcarGrupo;
  window._amlCampanhas = () => { state.produtos = {}; state.vendasItem = {}; state.diario[state.aberta] = null; carregarCampanhas(state.aberta, true); };
  window._amlMet = k => { state.metResumo = k; render(); };
  // Troca o período do resumo, das campanhas e dos produtos (o gráfico segue mês × mês anterior)
  window._amlPeriodo = per => {
    if (state.periodo === per) return;
    state.periodo = per; state.produtos = {}; state.vendasItem = {};
    if (state.aberta && !especial(state.aberta)) { state.campanhas[state.aberta] = null; carregarCampanhas(state.aberta, true); }
    render();
    if (state.aberto && state.aberta) { carregarProdutos(state.aberta, state.aberto); carregarVendasItem(state.aberta); }
  };
  // Passar o mouse no gráfico: linha vertical + valores do dia (sem redesenhar a tela)
  window._amlGrafMove = (ev, svgEl) => {
    const g = state.graf; if (!g) return;
    const box = svgEl.getBoundingClientRect(), x = (ev.clientX - box.left) / box.width * g.W;
    const dia = Math.min(g.nDias, Math.max(1, Math.round((x - g.L) / g.passo) + 1));
    const cx = g.L + (dia - 1) * g.passo;
    const guia = svgEl.querySelector('.aml-g-guia'); guia.setAttribute('x1', cx); guia.setAttribute('x2', cx); guia.style.opacity = 1;
    const tip = svgEl.parentNode.querySelector('.aml-g-tip'), v = g.cur[dia - 1], p = g.prev[dia - 1];
    tip.innerHTML = `<b>Dia ${dia}</b><div><i class="aml-g-l1"></i>${h(g.nomeCur)}: <b>${v == null ? '—' : g.fmt(v)}</b></div><div><i class="aml-g-l2"></i>${h(g.nomePrev)}: <b>${p == null ? '—' : g.fmt(p)}</b></div>`;
    tip.style.left = `${Math.min(cx / g.W * box.width + 12, box.width - 170)}px`; tip.hidden = false;
  };
  window._amlGrafSai = svgEl => { svgEl.querySelector('.aml-g-guia').style.opacity = 0; svgEl.parentNode.querySelector('.aml-g-tip').hidden = true; };
  window._amlProdutos = campId => {
    campId = String(campId);
    state.aberto = state.aberto === campId ? null : campId; render();
    if (state.aberto) { carregarProdutos(state.aberta, campId); carregarVendasItem(state.aberta); }
  };

  // volta do login da Adman (api/adman-oauth.js → /#agente-ml?adman=...)
  { const st = (String(window.location?.hash || '').split('?')[1] || '').match(/(?:^|&)adman=(\w+)/)?.[1];
    const MSG = { conectado: ['Adman conectada ao sistema.', 'sucesso'], recusado: ['O login na Adman foi cancelado.', 'erro'], expirado: ['O login na Adman expirou. Clique em Conectar Adman de novo.', 'erro'], invalido: ['Conexão com a Adman inválida. Clique em Conectar Adman de novo.', 'erro'], falhou: ['A Adman recusou a conexão. Tente de novo.', 'erro'] };
    if (st && MSG[st]) { GLR.avisar(...MSG[st]); try { history.replaceState(null, '', '#agente-ml'); } catch (e) {} } }

  el.innerHTML = `<div class="page aml-ml">
    <div class="aml-copiloto"><span class="aml-chip" title="Analisa e sugere; você aplica no painel do ML">Copiloto</span></div>
    <div class="ajuda">Analisa os anúncios patrocinados (Product Ads) de cada conta com as mesmas regras do agente da Shopee e sugere o que ajustar. O Mercado Livre não libera alteração de campanhas por integração — então você aplica no painel do ML; o agente confere o que mudou e acompanha o resultado. O piloto mantém revisão pelo gestor, com comparação em 7 dias e mais 14 dias de maturação.</div>
    <div id="aml-root"></div>
    <div id="aml-desempenho"></div>
  </div>
  <style>
    .aml-sub{font-size:12.5px;color:var(--text-muted);line-height:1.5;}
    .aml-esp{font-size:12px;color:var(--text-secondary);margin-top:4px;line-height:1.45;padding-left:8px;border-left:2px solid var(--purple);}
    .aml-espq{margin:10px 0 12px;padding:11px 14px;border-radius:10px;background:color-mix(in srgb,var(--purple) 8%,var(--bg-card));border:1px solid color-mix(in srgb,var(--purple) 25%,transparent);}
    .aml-espq-t{font-weight:650;font-size:13px;display:flex;gap:8px;align-items:baseline;flex-wrap:wrap;margin-bottom:4px;} .aml-espq-x{font-size:13px;line-height:1.55;color:var(--text-primary);} .aml-espq-e{font-size:12.5px;color:var(--text-secondary);margin-top:6px;} .aml-espq-l{margin:6px 0 0 18px;padding:0;line-height:1.55;} .aml-p-mot{font-size:13px;line-height:1.5;margin:4px 0 2px;color:var(--text-primary);}
    .aml-mud{font-size:11.5px;color:var(--green);margin-top:3px;font-weight:600;line-height:1.4;white-space:normal;}
    .aml-chip{display:inline-block;font-size:11px;font-weight:700;padding:2px 8px;border-radius:99px;background:rgba(99,102,241,.12);color:var(--accent);vertical-align:middle;}
    .aml-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:14px;}
    .aml-card{padding:16px 18px;cursor:pointer;border-left:4px solid var(--c,var(--text-muted));}
    .aml-lote{width:100%;border-collapse:collapse;font-size:13px;} .aml-lote th{text-align:left;font-size:11.5px;color:var(--text-muted);font-weight:600;padding:6px 8px;border-bottom:1px solid var(--border);} .aml-lote td{padding:7px 8px;border-bottom:1px solid var(--border);vertical-align:middle;}
    .aml-novo{display:flex;align-items:center;justify-content:center;min-height:110px;color:var(--text-muted);font-weight:600;border-style:dashed;}
    .aml-rot{font-size:11px;text-transform:none;letter-spacing:0;color:var(--text-muted);}
    .aml-val{font-size:20px;font-weight:700;font-variant-numeric:tabular-nums;}
    .aml-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px;margin-bottom:18px;}
    .aml-kpi{background:var(--bg-card);border:1px solid var(--border);border-left:4px solid var(--c);border-radius:12px;padding:12px 14px;}
    .aml-topo{display:flex;gap:12px;align-items:center;flex-wrap:wrap;padding:12px 16px;margin-bottom:18px;}
    .aml-sug{border:1px solid var(--border);border-radius:10px;padding:12px 14px;margin-bottom:10px;}
    .aml-filtros{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px;}
    .aml-fchip{border:1px solid var(--border);background:var(--bg-card);color:var(--text-secondary);border-radius:99px;padding:4px 11px;font-size:12px;cursor:pointer;}
    .aml-fchip.on{background:var(--c);border-color:var(--c);color:#fff;}
    .aml-lista{border:1px solid var(--border);border-radius:10px;overflow:hidden;}
    .aml-tipo{font-size:11px;font-weight:700;color:var(--c);text-transform:none;letter-spacing:0;}
    .aml-li-ass{font-weight:700;font-size:13px;color:var(--text-primary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
    .aml-nova{border:1px solid var(--border);border-radius:10px;padding:10px 14px;margin-bottom:12px;font-size:13px;background:var(--bg-card-hover);}
    .aml-nova-ids{font-family:ui-monospace,monospace;font-size:11.5px;color:var(--text-secondary);word-break:break-all;}
    .aml-p{display:grid;grid-template-columns:28px minmax(0,1fr) auto;gap:12px;padding:14px 16px;border-bottom:1px solid var(--border);box-shadow:inset 3px 0 0 var(--c);}
    .aml-p:last-child{border-bottom:none;}
    .aml-p-n{width:24px;height:24px;border-radius:50%;background:var(--bg-subtle);color:var(--text-secondary);font-size:12px;font-weight:700;display:grid;place-items:center;margin-top:1px;}
    .aml-p-corpo{min-width:0;display:flex;flex-direction:column;gap:4px;}
    .aml-p-acao{font-size:14px;line-height:1.45;color:var(--text-primary);} .aml-p-acao b{font-weight:650;}
    .aml-p-tag{display:inline-block;font-size:10.5px;font-weight:700;color:var(--c);background:color-mix(in srgb,var(--c) 12%,transparent);border-radius:5px;padding:1px 7px;margin-right:8px;vertical-align:1px;letter-spacing:.02em;}
    .aml-p-pq{font-size:13px;line-height:1.5;color:var(--text-secondary);} .aml-p-pq b{color:var(--text-primary);}
    .aml-como{font-size:12.5px;margin-top:2px;} .aml-como summary{cursor:pointer;color:var(--accent);font-weight:600;font-size:12.5px;width:max-content;}
    .aml-como ol{margin:8px 0 6px;padding-left:20px;display:flex;flex-direction:column;gap:6px;color:var(--text-primary);line-height:1.5;}
    .aml-cp{font-size:11px;padding:1px 8px;margin-left:4px;border:1px solid var(--border);border-radius:99px;background:var(--bg-card);color:var(--accent);cursor:pointer;} .aml-dep{background:var(--bg-subtle);border-radius:8px;padding:6px 9px;margin:2px 0 6px;}
    .aml-ids{display:inline-flex;flex-wrap:wrap;gap:4px;margin:0 6px;} .aml-ids a{font-family:ui-monospace,Menlo,monospace;font-size:11.5px;background:var(--bg-subtle);border-radius:5px;padding:1px 6px;color:var(--text-primary);text-decoration:none;} .aml-ids a:hover{text-decoration:underline;}
    .aml-cop{border:1px solid var(--border);background:var(--bg-card);border-radius:6px;font-size:11.5px;padding:2px 8px;cursor:pointer;color:var(--text-secondary);}
    .aml-expl{margin-top:6px;padding-top:6px;border-top:1px dashed var(--border);}
    .aml-p-lado{display:flex;flex-direction:column;align-items:flex-end;gap:8px;min-width:150px;}
    .aml-p-imp{text-align:right;display:flex;flex-direction:column;line-height:1.2;} .aml-p-imp b{font-size:15px;font-variant-numeric:tabular-nums;} .aml-p-imp small{font-size:11px;color:var(--text-muted);}
    .aml-p-imp.eco b{color:var(--green);} .aml-p-imp.ganho b{color:var(--accent);} .aml-p-imp.risco b{color:var(--red);}
    .aml-g-imp{font-size:12.5px;color:var(--text-secondary);}
    @media (max-width:760px){.aml-p{grid-template-columns:24px minmax(0,1fr)}.aml-p-lado{grid-column:2;flex-direction:row;align-items:center;justify-content:space-between;min-width:0}.aml-p-imp{text-align:left}}
    .aml-li-pq{font-size:12px;color:var(--text-secondary);font-variant-numeric:tabular-nums;}
    .aml-li-bt{display:flex;gap:6px;align-items:center;justify-content:flex-end;}
    .aml-x{border:1px solid var(--border);background:none;border-radius:8px;width:30px;height:30px;cursor:pointer;color:var(--text-muted);}
    .aml-x:hover{border-color:var(--red);color:var(--red);}
    .aml-tab{width:100%;border-collapse:collapse;font-size:12.5px;font-variant-numeric:tabular-nums;}
    .aml-tab th,.aml-tab td{padding:7px 8px;border-bottom:1px solid var(--border);text-align:left;white-space:nowrap;}
    .aml-tab th{font-size:11px;color:var(--text-muted);text-transform:none;}
    .aml-campos{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:10px 16px;}
    .aml-campo{display:flex;flex-direction:column;gap:4px;font-size:12.5px;margin-bottom:8px;}
    .aml-campo > div{display:flex;align-items:center;gap:6px;} .aml-campo em{font-style:normal;color:var(--text-muted);font-size:12px;}
    .aml-campo small{color:var(--text-muted);font-size:11px;}
    .aml-linha{cursor:pointer;} .aml-linha:hover td{background:rgba(99,102,241,.05);}
    .aml-seta{display:inline-block;width:12px;color:var(--text-muted);}
    .aml-prods{background:rgba(99,102,241,.04);padding:6px 10px 10px 26px;overflow-x:auto;}
    .aml-prods a{color:inherit;text-decoration:underline;text-decoration-color:var(--border);}
    .aml-grupo{border:1px solid var(--border);border-radius:12px;margin-bottom:12px;overflow:hidden;}
    .aml-grupo .aml-lista{border:none;border-radius:0;border-top:1px solid var(--border);}
    .aml-grupo-top{display:flex;gap:12px;align-items:center;padding:10px 14px;background:var(--bg-subtle);flex-wrap:wrap;}
    .aml-grupo-nome{font-weight:700;font-size:14px;color:var(--text-primary);display:flex;align-items:center;gap:8px;flex-wrap:wrap;}
    .aml-comece{font-size:11px;font-weight:650;color:var(--on-accent,#fff);background:var(--accent);border-radius:99px;padding:2px 8px;}
    .aml-imp{font-size:11.5px;color:var(--text-muted);margin-top:2px;}
    .aml-res-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:14px;}
    .aml-res{display:grid;grid-template-columns:130px minmax(0,1fr) auto auto;gap:4px 14px;align-items:center;padding:9px 14px;border-left:4px solid var(--c);border-bottom:1px solid var(--border);}
    .aml-res:last-child{border-bottom:none;}
    .aml-ver{font-size:12px;font-weight:650;color:var(--c);white-space:nowrap;}
    @media (max-width:900px){.aml-res{grid-template-columns:1fr auto}.aml-res>div{grid-column:1/-1}}
    .aml-hist{padding:8px 0;border-bottom:1px solid var(--border);font-size:13px;}

    /* ── Visual do painel do Mercado Ads (Andes, design system do ML) ──
       As cores do site são redefinidas só dentro desta tela: azul de ação do ML,
       verde/vermelho/laranja do ML, cantos de 6px e sombra leve nos cartões. */
    .aml-ml{--ml-azul:#3483fa;--ml-azul-h:#2968c8;--ml-azul-bg:rgba(65,137,230,.15);--ml-verde:#00a650;--ml-verde-bg:rgba(0,166,80,.12);
      --accent:var(--ml-azul);--accent-strong:var(--ml-azul-h);--green:var(--ml-verde);--red:#f23d4f;--yellow:#ff7733;--purple:#8a6cf0;--cyan:var(--ml-azul);
      --ml-sombra:0 1px 2px rgba(0,0,0,.25);
      font-family:'Proxima Nova',-apple-system,'Helvetica Neue',Helvetica,Arial,sans-serif;}
    body.light .aml-ml{--text-primary:rgba(0,0,0,.9);--text-secondary:rgba(0,0,0,.55);--text-muted:rgba(0,0,0,.45);--border:rgba(0,0,0,.1);--bg-subtle:#f5f5f5;--bg-card-hover:#f5f5f5;--ml-sombra:0 1px 2px rgba(0,0,0,.12);}
    .aml-ml .card{border-radius:6px;box-shadow:var(--ml-sombra);}
    body.light .aml-ml .card{border-color:transparent;}
    .aml-ml .btn{border-radius:6px;font-weight:600;}
    .aml-ml .btn-primary{background:var(--ml-azul);border-color:var(--ml-azul);color:#fff;}
    .aml-ml .btn-primary:hover:not(:disabled){background:var(--ml-azul-h);border-color:var(--ml-azul-h);}
    .aml-ml .btn-secondary{background:var(--ml-azul-bg);border-color:transparent;color:var(--ml-azul);}
    .aml-ml .btn-secondary:hover:not(:disabled){background:rgba(65,137,230,.25);color:var(--ml-azul-h);}
    .aml-ml .ajuda{border-radius:6px;}
    .aml-ml .aml-chip{background:var(--ml-azul-bg);color:var(--ml-azul);border-radius:4px;font-weight:600;}
    /* resumo: faixa de métricas como no topo do Product Ads */
    .aml-resumo{padding:16px 20px 6px;margin-bottom:18px;}
    .aml-per{margin:0 0 0 auto;}
    .aml-resumo-t{font-size:16px;font-weight:600;color:var(--text-primary);display:flex;gap:10px;align-items:baseline;flex-wrap:wrap;margin-bottom:12px;}
    .aml-mets{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));}
    .aml-met{padding:4px 16px 12px;border-left:1px solid var(--border);min-width:0;}
    .aml-met:first-child{border-left:none;padding-left:0;}
    .aml-met-rot{font-size:13px;color:var(--text-secondary);margin-bottom:4px;}
    .aml-met-val{font-size:19px;font-weight:600;color:var(--text-primary);font-variant-numeric:tabular-nums;overflow-wrap:anywhere;line-height:1.3;}
    .aml-met-sub{font-size:12px;color:var(--text-muted);margin-top:2px;}
    @media (max-width:640px){.aml-mets{grid-template-columns:1fr 1fr}.aml-met{border-left:none;padding-left:0}}
    /* status como no painel: pílula verde "Ativa", cinza "Pausada" */
    .aml-st{display:inline-block;font-size:12px;font-weight:600;padding:2px 8px;border-radius:4px;background:var(--bg-subtle);color:var(--text-secondary);white-space:nowrap;}
    .aml-st.on{background:var(--ml-verde-bg);color:var(--ml-verde);}
    /* tabela de campanhas no estilo do Product Ads */
    .aml-ml .aml-tab{font-size:13px;}
    .aml-ml .aml-tab th{font-size:12px;font-weight:600;color:var(--text-secondary);padding:10px 12px;border-bottom:1px solid var(--border);}
    .aml-ml .aml-tab td{padding:12px;}
    .aml-ml .aml-tab .num{text-align:right;}
    .aml-c-nome{display:flex;gap:6px;align-items:flex-start;}
    .aml-c-n{color:var(--ml-azul);font-weight:600;white-space:normal;min-width:180px;}
    .aml-ml .aml-linha:hover td,.aml-ml .aml-linha.aberta td{background:var(--bg-subtle);}
    .aml-ml .aml-prods{background:var(--bg-subtle);padding:4px 12px 12px 30px;}
    .aml-ml .aml-prods .aml-tab td{padding:9px 12px;}
    .aml-ml .aml-prods a{color:var(--ml-azul);text-decoration:none;} .aml-ml .aml-prods a:hover{text-decoration:underline;}
    /* recomendações: ícone redondo na cor da ação, texto, valor e ações em texto azul */
    .aml-ml .aml-grupo{border-radius:6px;}
    .aml-ml .aml-grupo-top{background:var(--bg-card);border-bottom:none;padding:14px 16px;}
    .aml-ml .aml-grupo-nome{font-size:15px;font-weight:600;}
    .aml-ml .aml-comece{background:var(--ml-azul);border-radius:4px;font-weight:600;}
    .aml-ml .aml-p{box-shadow:none;grid-template-columns:32px minmax(0,1fr) auto;padding:14px 16px;}
    .aml-p-ic{width:32px;height:32px;border-radius:50%;display:grid;place-items:center;color:var(--c);background:color-mix(in srgb,var(--c) 14%,transparent);}
    .aml-ml .aml-p-tag{border-radius:4px;font-weight:600;letter-spacing:0;}
    .aml-ml .aml-como summary{color:var(--ml-azul);}
    .aml-lk{background:none;border:none;padding:4px 0;font:inherit;font-size:13px;font-weight:600;color:var(--ml-azul);cursor:pointer;white-space:nowrap;}
    .aml-lk:hover:not(:disabled){color:var(--ml-azul-h);text-decoration:underline;}
    .aml-lk:disabled{opacity:.5;cursor:default;}
    .aml-lk-cinza{color:var(--text-muted);font-weight:500;} .aml-lk-cinza:hover:not(:disabled){color:var(--red);}
    .aml-ml .aml-li-bt{gap:14px;}
    .aml-ml .aml-p-acao{overflow-wrap:anywhere;}
    .aml-detalhes-titulo{font-weight:600;margin-top:12px;} .aml-fazer .aml-detalhes-titulo{margin-top:6px;}
    .aml-ml .aml-como[open]{line-height:1.6;}
    .aml-ml .aml-como .aml-p-imp{text-align:left;margin-top:10px;}
    .aml-contexto{margin:12px 0;}
    .aml-ml .aml-li-bt{flex-wrap:wrap;}
    @media (max-width:900px){.aml-ml .aml-p{grid-template-columns:32px minmax(0,1fr)}.aml-ml .aml-p-lado{grid-column:2;min-width:0;align-items:flex-start}.aml-ml .aml-grupo-top>.btn{white-space:normal;}}
    .aml-ml .aml-fchip{border-radius:16px;border-color:var(--border);color:var(--text-primary);padding:5px 12px;}
    .aml-ml .aml-fchip.on{background:var(--ml-azul-bg);border-color:var(--ml-azul);color:var(--ml-azul);}
    /* leitura do especialista como o aviso informativo azul do ML */
    .aml-ml .aml-espq{border-radius:6px;background:color-mix(in srgb,var(--ml-azul) 8%,var(--bg-card));border:none;border-left:4px solid var(--ml-azul);}
    .aml-ml .aml-esp{border-left-color:var(--ml-azul);}
    .aml-ml .aml-nova{border-radius:6px;background:var(--bg-subtle);border:none;}
    .aml-ml .aml-kpi,.aml-ml .aml-card{border-radius:6px;}
    .aml-ml .aml-rot{font-size:13px;color:var(--text-secondary);} .aml-ml .aml-val{font-weight:600;}
    .aml-ml .aml-res-kpis{gap:0;} .aml-ml .aml-res-kpis>div{padding:4px 16px 8px;border-left:1px solid var(--border);} .aml-ml .aml-res-kpis>div:first-child{border-left:none;padding-left:0;}
    @media (max-width:640px){.aml-ml .aml-res-kpis>div{border-left:none;padding-left:0;}}
    /* métricas clicáveis + gráfico de linha do resumo */
    button.aml-met{background:none;border:none;border-top:3px solid transparent;border-left:1px solid var(--border);text-align:left;font:inherit;color:inherit;cursor:pointer;padding:8px 14px 12px;border-radius:0;}
    button.aml-met:first-child{padding-left:14px;}
    button.aml-met:first-child{border-left:none;}
    button.aml-met:hover{background:var(--bg-subtle);}
    button.aml-met.sel{border-top-color:var(--ml-azul);background:color-mix(in srgb,var(--ml-azul) 6%,transparent);}
    button.aml-met.sel .aml-met-rot{color:var(--ml-azul);font-weight:600;}
    .aml-graf{border-top:1px solid var(--border);margin-top:4px;padding:12px 0 8px;}
    .aml-g-leg{display:flex;gap:16px;flex-wrap:wrap;font-size:12.5px;color:var(--text-secondary);margin-bottom:6px;}
    .aml-g-leg span,.aml-g-tip div{display:inline-flex;align-items:center;gap:6px;}
    .aml-g-l1,.aml-g-l2,.aml-g-l3{display:inline-block;width:16px;height:0;border-top:2px solid var(--ml-azul);}
    .aml-g-l2{border-top:2px dashed var(--text-muted);} .aml-g-l3{border-top:2px dashed var(--yellow);}
    .aml-g-area{position:relative;}
    .aml-g-area svg{display:block;width:100%;height:auto;overflow:visible;}
    .aml-g-grade{stroke:var(--border);stroke-width:1;}
    .aml-g-txt{fill:var(--text-muted);font-size:11px;font-variant-numeric:tabular-nums;}
    .aml-g-cur{fill:none;stroke:var(--ml-azul);stroke-width:2.5;stroke-linejoin:round;stroke-linecap:round;}
    .aml-g-fill{fill:var(--ml-azul);opacity:.1;stroke:none;}
    .aml-g-prev{fill:none;stroke:var(--text-muted);stroke-width:1.5;stroke-dasharray:5 4;stroke-linecap:round;}
    .aml-g-meta{stroke:var(--yellow);stroke-width:1.5;stroke-dasharray:3 4;}
    .aml-g-pt{fill:var(--ml-azul);stroke:var(--bg-card);stroke-width:2;}
    .aml-g-guia{stroke:var(--text-muted);stroke-width:1;opacity:0;pointer-events:none;}
    .aml-g-tip{position:absolute;top:4px;min-width:150px;background:var(--bg-card);border:1px solid var(--border);box-shadow:var(--ml-sombra);border-radius:6px;padding:8px 10px;font-size:12px;line-height:1.6;pointer-events:none;color:var(--text-primary);}
    .aml-g-tip div{display:flex;}
    .aml-g-vazio{border-top:1px solid var(--border);margin-top:4px;padding:28px 0;text-align:center;font-size:13px;color:var(--text-muted);}
    .aml-lk:focus-visible,.aml-ml .aml-fchip:focus-visible,.aml-ml .btn:focus-visible{outline:2px solid var(--ml-azul);outline-offset:2px;}
  </style>`;
  carregar();
});

