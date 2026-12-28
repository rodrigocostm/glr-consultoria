// ============================================================
// GLR Consultoria — Agente Autônomo de ADS (Central de Comando)
// Portfólio de contas Shopee com piloto configurado (o cron em
// api/agente-cron.js roda 4x/dia (07h revisão completa; 12h/16h/20h acompanhamento) em TODAS as contas ativas,
// avalia as campanhas contra as metas daqui e executa pausar/retomar/
// ajustar orçamento sozinho), com fila de atenção (só o que precisa de
// humano), saúde do negócio (faturamento + SKUs), log completo, relatórios
// diários e chat.
//
// Mental model: as campanhas de ADS na Shopee/TikTok hoje em dia são,
// majoritariamente, campanhas algorítmicas tipo "GMV Max" — a IA da própria
// plataforma decide onde investir, e o ROAS/meta é um GUARDRAIL que ela
// respeita, não uma alavanca manual por campanha (diferente do modelo antigo
// de Facebook Ads). Por isso a tela é organizada como um cockpit — guardrails
// configuráveis + exceções que pedem julgamento humano — não como uma
// planilha de campanha por campanha.
// ============================================================
(function () {

  function esc(s) { return String(s == null ? '' : s).replace(/"/g, '&quot;'); }
  function nl2br(s) { return esc(s).replace(/\n/g, '<br>'); }
  const R$ = v => 'R$ ' + (parseFloat(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  const TIPO_LABEL = { decisao: 'Decisão', alerta: 'Alerta', sistema: 'Sistema', chat: 'Chat' };
  const TIPO_COR = { decisao: 'var(--accent)', alerta: 'var(--yellow)', sistema: 'var(--text-muted)', chat: 'var(--cyan)' };
  const RESULTADO_LABEL = { executado: '✅ Executado', erro: '⚠️ Erro', so_alerta: 'Aguardando aprovação' };
  const RESULTADO_COR = { executado: 'var(--green)', erro: 'var(--red)', so_alerta: 'var(--yellow)' };

  function renderPage(params, el) {
    // Embutida no Perfil do Cliente: só as contas Shopee daquele cliente; trocar de
    // conta aqui não mexe no cliente da barra de cima.
    const cliFixo = params?.embed && params?.clienteId != null ? String(params.clienteId) : null;
    const doCliFixo = id => !cliFixo || GLR.ctx?.clienteDaConta('shopee', id) === cliFixo;
    const focoCli = () => cliFixo || GLR.ctx?.cliente?.() || '';
    const state = {
      shpDiario: {}, // ADS da Shopee por dia (Resumo de ADS)
      vendasItemShp: {}, // venda total do mês/período por anúncio (orgânico + ADS) — TACOS do produto
      carregando: true,
      contasShopee: [], // conexões de marketplace disponíveis (pra onboarding de novo piloto)
      contas: [], // todas as linhas de glr_agente_config (portfólio)
      contaAbertaId: null, // null = portfólio | conta_id | '__novo__'
      logs: [], // todos os logs (todas as contas), filtra por conta na hora de renderizar
      relatorios: [], // todos os relatórios
      chatMessages: [], // {role, content} — escopo: conversa atual (reseta ao trocar de conta)
      chatEnviando: false,
      salvandoConfig: false,
      filtroLog: 'todos',
      dadosAoVivoPorConta: {}, carregandoDadosAoVivo: false,
      negocioPorConta: {}, carregandoNegocio: false, negocioPeriodo: 'mes', // a GLR se guia pelo mês (e projeção do mês)
      abcPorConta: {}, carregandoABC: false, abcProgresso: '',
      timelineFiltro: 'todos', timelineMostrar: 5,
      tabOrdem: { col: 'gasto', dir: -1 }, tabTodas: false, tabFiltro: 'todas',
      logBusca: '', logMostrar: 20, regrasSalvoEm: null, chatAberto: false, reativando: false,
      sec: {}, // seções recolhíveis abertas (o render recria o HTML, então o estado mora aqui)
      aba: (() => { try { return localStorage.getItem('glr_ag_aba') || 'geral'; } catch (e) { return 'geral'; } })(), // setor aberto da conta
      executandoAcaoManual: false,
      rodandoAgente: false, resultadoRodada: null,
      processandoAlertaId: null,
      gmvLojaPorConta: {}, carregandoGmvLoja: {}, // acompanhamento do GMV Max da Loja (base sincronizada)
    };

    // Regras em edição (ainda não salvas) sobrevivem a qualquer redesenho da tela: o aviso de fim de
    // rodada da sincronização (a cada 15 min) e as leituras que terminam em segundo plano redesenham
    // tudo, e o formulário voltava aos valores salvos — a alteração digitada sumia (14/12/2026).
    function capturarRegrasEmEdicao() {
      const form = document.getElementById('ag-regras-form');
      if (!form || !state.regrasSujas) return null;
      const conta = document.getElementById('ag-conta')?.value || '';
      if (conta !== state.regrasSujas) return null;
      const valores = {};
      form.querySelectorAll('input[id], select[id], textarea[id]').forEach(el => { valores[el.id] = el.type === 'checkbox' ? el.checked : el.value; });
      return { conta, valores };
    }
    function restaurarRegrasEmEdicao(cap) {
      if (!cap) return;
      const form = document.getElementById('ag-regras-form');
      if (!form || (document.getElementById('ag-conta')?.value || '') !== cap.conta) return; // outra conta aberta: não leva os valores
      for (const [id, v] of Object.entries(cap.valores)) {
        const el = document.getElementById(id);
        if (!el || !form.contains(el)) continue;
        if (el.type === 'checkbox') el.checked = !!v; else el.value = v;
      }
      if (window._agRegrasMudou) window._agRegrasMudou();
    }
    function render() {
      const cap = capturarRegrasEmEdicao();
      renderShell(); renderChatDrawer(); montarDesempenho();
      restaurarRegrasEmEdicao(cap);
    }

    // Painel "Desempenho de ADS" (a antiga Central de ADS, agora dentro desta tela)
    // — fica num container próprio, fora do ag-root que é redesenhado a todo momento.
    let _desempenhoConta = null;
    function montarDesempenho() {
      const box = document.getElementById('ag-desempenho');
      if (!box) return;
      const id = state.contaAbertaId && state.contaAbertaId !== '__novo__' && configDaConta(state.contaAbertaId) ? String(state.contaAbertaId) : null;
      if (!id || state.carregando) { if (_desempenhoConta) { box.innerHTML = ''; _desempenhoConta = null; } return; }
      if (_desempenhoConta === id) return;
      if (!window.AdsCentral) { GLR.carregarAdsCentral().then(montarDesempenho).catch(e => console.warn('[ads] desempenho:', e.message)); return; }
      _desempenhoConta = id;
      box.innerHTML = '<div class="card" style="padding:20px 22px;margin-top:22px;"><div id="ag-desempenho-corpo"></div></div>';
      window.AdsCentral.montar(document.getElementById('ag-desempenho-corpo'), { marketplace: 'shopee', contaId: id, semCampanhas: true, semIA: true });
    }

    // Servidor sincronizou (a cada 15 min) → atualiza o acompanhamento do GMV Max da Loja
    window._agGmvRecarregar = () => {
      state.baseMapa = null; // cards das contas (TACOS do mês) relêem a base
      if (state.contaAbertaId && state.contaAbertaId !== '__novo__') carregarGmvLoja(state.contaAbertaId, true); else render();
    };
    if (!window._agOuvindoBase) {
      window._agOuvindoBase = true;
      window.addEventListener('glr-base-atualizada', () => { if (Router.estaEm('agente') && window._agGmvRecarregar) window._agGmvRecarregar(); });
    }

    function configDaConta(id) { return state.contas.find(c => c.conta_id === id) || null; }

    async function carregarTudo() {
      state.carregando = true;
      state.resultadosAds = {}; // recarrega o "Deu resultado?" junto
      render();
      try {
        const [contas, cfgResp, logsResp, relResp] = await Promise.all([
          MarketplaceAPI.listAccounts().catch(() => []),
          _sb.from('glr_agente_config').select('*').order('atualizado_em', { ascending: false }),
          _sb.from('glr_agente_log').select('*').order('criado_em', { ascending: false }).limit(250),
          _sb.from('glr_agente_relatorios').select('*').order('data', { ascending: false }).limit(60),
        ]);
        state.contasShopee = (contas || []).filter(c => (c.marketplace || '').toLowerCase() === 'shopee' && doCliFixo(c.param_to_use?.shopId || c.external_id));
        // Só contas da Shopee — o Mercado Livre tem aba própria (pages-agente-ml.js)
        state.contas = (cfgResp.data || []).filter(c => (!c.marketplace || String(c.marketplace).toLowerCase() === 'shopee') && doCliFixo(c.conta_id));
        state.logs = logsResp.data || [];
        // alertas pendentes de TODAS as lojas (os 250 mais recentes só cobriam as últimas horas)
        try {
          const desdeAl = new Date(Date.now() - 10 * 864e5).toISOString();
          const { data: pend } = await _sb.from('glr_agente_log').select('*').eq('tipo', 'alerta').eq('resultado', 'so_alerta').gte('criado_em', desdeAl).order('criado_em', { ascending: false }).limit(1000);
          mesclarLogs(pend || []);
        } catch (e) {}
        state.relatorios = relResp.data || [];
        // Cliente em foco (seletor da barra de cima) → abre direto a conta Shopee dele
        if (state.contaAbertaId == null && focoCli()) {
          const doCli = state.contas.find(x => GLR.ctx.clienteDaConta('shopee', x.conta_id) === focoCli());
          if (doCli) state.contaAbertaId = doCli.conta_id;
        }
        // Só 1 conta configurada (ou nenhuma) → abre direto no detalhe, sem
        // forçar clique extra num portfólio de 1 card só.
        if (state.contaAbertaId == null && state.contas.length <= 1) {
          state.contaAbertaId = state.contas[0]?.conta_id ?? (state.contasShopee.length ? '__novo__' : null);
        }
        if (state.contaAbertaId && state.contaAbertaId !== '__novo__') carregarLogsConta(state.contaAbertaId);
      } catch (e) {
        console.warn('[Agente] erro ao carregar:', e.message);
      } finally {
        state.carregando = false;
        render();
      }
      carregarSaldos();
      const cfgAberta = configDaConta(state.contaAbertaId);
      if (cfgAberta?.conta_id) {
        buscarNegocio(cfgAberta.conta_id);
        buscarDadosAoVivo(cfgAberta.conta_id);
        abcCarregarDoCache(cfgAberta.conta_id);
        render();
      }
    }

    // Lista TODAS as campanhas individuais de uma loja, com paginação de
    // verdade. A ação "shopee_ads_campaigns" só devolve a primeira leva sem
    // jeito de pedir a próxima — confirmado ao vivo numa conta com 100+
    // campanhas: só voltavam as mais antigas, todas encerradas, enquanto o
    // painel da Shopee mostrava campanhas recentes ativas com milhares de
    // reais investidos. Endpoint raw certo (usado pelo SDK oficial como
    // getProductLevelCampaignIdList): /api/v2/ads/get_product_level_campaign_id_list,
    // que aceita offset/limit e devolve has_next_page de verdade.
    async function listarTodasCampanhasShopee(shopId) {
      // Até 29/09/2026 precisava complementar com raw_read paginado à mão
      // (shopee_ads_campaigns só trazia a primeira leva). O Tiops corrigiu:
      // agora pagina sozinha e devolve a loja inteira numa chamada só
      // (confirmado ao vivo: conta com 205 campanhas, has_next_page:false).
      const base = await MarketplaceAPI.call('shopee_ads_campaigns', { shopId });
      return base.data?.response?.campaign_list || base.response?.campaign_list || [];
    }

    // Converte um timestamp unix (segundos) pro formato "AAAA-MM-DD HH:MM:SS"
    // em horário de Brasília — formato que shopee_sales_summary espera no
    // end_date quando a gente continua uma busca parcial (continuar_de).
    function brtDatetimeDe(unixSegundos) {
      const d = new Date(unixSegundos * 1000 - 3 * 3600 * 1000);
      const pad = n => String(n).padStart(2, '0');
      return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
    }

    // Faturamento de um período/status, com paginação de verdade. Confirmado
    // ao vivo: um período de só 27 dias já veio com parcial=true (800 de
    // 1229 pedidos somados) — usar só o 1º total_revenue sem continuar a
    // paginação SUBESTIMA o faturamento real, crítico porque TACOS e Saúde
    // do Negócio se baseiam nesse número. Continua chamando com
    // end_date=continuar_de até parcial=false, somando (janelas disjuntas,
    // nunca conta o mesmo pedido 2x).
    async function shopeeFaturamentoPeriodo(shopId, startDate, endDate, orderStatus) {
      let total = 0;
      let end = endDate;
      for (let i = 0; i < 40; i++) { // teto de segurança
        // A falha aqui NÃO é sempre um erro de rede (isso o try/catch já
        // pegava) — confirmado ao vivo que às vezes a chamada "funciona"
        // (sem lançar exceção) mas devolve uma resposta sem total_orders,
        // como se não tivesse pedido nenhum, quando na verdade tem centenas.
        // Um total_revenue "limpo" de R$0 sem total_orders é sinal de
        // resposta incompleta, não de status realmente vazio — trata como
        // falha e tenta de novo (até 3 tentativas no total).
        let r, ultimoErro;
        for (let tentativa = 0; tentativa < 3; tentativa++) {
          try {
            r = await MarketplaceAPI.call('shopee_sales_summary', { shopId, start_date: startDate, end_date: end, order_status: orderStatus });
            const d = r.data || r || {};
            if (d.total_orders != null) break; // resposta bem formada, aceita
            ultimoErro = new Error('resposta sem total_orders (provável falha silenciosa da API)');
            r = null;
          } catch (e) {
            ultimoErro = e;
            r = null;
          }
        }
        if (!r) throw ultimoErro || new Error(`Não consegui buscar ${orderStatus} depois de 3 tentativas`);
        total += parseFloat(r.data?.total_revenue ?? r.total_revenue) || 0;
        const parcial = r.data?.parcial ?? r.parcial;
        const continuarDe = r.data?.continuar_de ?? r.continuar_de;
        if (!parcial || !continuarDe) break;
        end = brtDatetimeDe(continuarDe);
      }
      return total;
    }

    function dataLocal(diasAtras) {
      const d = new Date(); d.setDate(d.getDate() - diasAtras);
      const pad = n => String(n).padStart(2, '0');
      return `${pad(d.getDate())}-${pad(d.getMonth() + 1)}-${d.getFullYear()}`;
    }
    function dataISO(diasAtras) {
      const d = new Date(); d.setDate(d.getDate() - diasAtras);
      const pad = n => String(n).padStart(2, '0');
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    }

    // ── Período único da tela (state.negocioPeriodo: 'hoje' | '7' | '15' | '30' | 'mes') ──
    function isoDe(d) {
      const pad = n => String(n).padStart(2, '0');
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    }
    function isoParaBR(iso) { return iso.split('-').reverse().join('-'); }
    function periodoLabel(p) { return p === 'mes' ? 'mês atual' : p === 'hoje' ? 'hoje' : `${p} dias`; }

    // Janela do período atual + período anterior de igual tamanho, pra
    // comparação. "mes" compara o mês corrente (dia 1 até hoje) com o mesmo
    // intervalo de dias do mês anterior (comparação justa, não o mês anterior
    // inteiro). "hoje" compara o dia em andamento com ontem inteiro.
    function janelasNegocio(periodo) {
      const hoje = new Date();
      if (periodo === 'hoje') return { atualDe: dataISO(0), atualAte: dataISO(0), anteriorDe: dataISO(1), anteriorAte: dataISO(1) };
      if (periodo === 'mes') {
        const inicioMes = new Date(hoje.getFullYear(), hoje.getMonth(), 1);
        const inicioMesAnterior = new Date(hoje.getFullYear(), hoje.getMonth() - 1, 1);
        const fimMesAnterior = new Date(hoje.getFullYear(), hoje.getMonth() - 1, hoje.getDate());
        return { atualDe: isoDe(inicioMes), atualAte: isoDe(hoje), anteriorDe: isoDe(inicioMesAnterior), anteriorAte: isoDe(fimMesAnterior) };
      }
      const n = parseInt(periodo, 10) || 7;
      return { atualDe: dataISO(n - 1), atualAte: dataISO(0), anteriorDe: dataISO(2 * n - 1), anteriorAte: dataISO(n) };
    }

    // A API de Ads da Shopee recusa janela maior que 1 mês ("Date range can't
    // be longer than 1 month") — confirmado ao vivo: 31 dias falha, 30 passa.
    // Só afeta "Mês atual" nos dias 31 em diante; nesse caso usa os últimos 30.
    function janelaAds(periodo) {
      const j = janelasNegocio(periodo);
      let reduzida = false;
      const limitar = (de, ate) => {
        const d1 = new Date(de + 'T12:00:00'), d2 = new Date(ate + 'T12:00:00');
        const dias = Math.round((d2 - d1) / 86400000) + 1;
        if (dias <= 30) return [de, ate];
        reduzida = true;
        const nd = new Date(d2); nd.setDate(nd.getDate() - 29);
        return [isoDe(nd), ate];
      };
      const [atualDe, atualAte] = limitar(j.atualDe, j.atualAte);
      const [anteriorDe, anteriorAte] = limitar(j.anteriorDe, j.anteriorAte);
      return { atualDe, atualAte, anteriorDe, anteriorAte, reduzida };
    }

    // Faturamento total + métricas de ADS do período e do período anterior.
    // É a ÚNICA fonte desses números na tela (indicadores, chat e tabela
    // reaproveitam o mesmo resultado), pra nunca dois blocos mostrarem
    // janelas ou valores diferentes. Guarda a promessa em andamento: abrir a
    // conta dispara vários consumidores ao mesmo tempo e só o primeiro busca.
    const negEmAndamento = {};
    function calcularNegocio(shopId, periodo, forcar) {
      const chave = shopId + ':' + periodo;
      if (!forcar && negEmAndamento[chave]) return negEmAndamento[chave];
      const promessa = (async () => {
        // Se algum status falhar mesmo depois do retry, NÃO mostra um número
        // limpo como se fosse completo — marca "incompleto" e mostra na tela.
        // Sequencial, NUNCA em paralelo: confirmado ao vivo que disparar as
        // chamadas de status juntas faz o conector devolver dado incompleto.
        // Faturamento = SEM cancelados (e sem devolução aceita), valor dos produtos
        // — a mesma regra da tela de Vendas e do Gestor Seller (conferido em
        // 14/10/2026 na EAP: o número antigo incluía 150 pedidos cancelados,
        // R$ 46 mil, e deixava o TACOS menor que o real).
        // 1º a base automática (instantâneo); sem cobertura, a API sem CANCELLED.
        const somaPeriodo = async (inicioISO, fimISO) => {
          let total = 0, statusFalhou = [];
          for (const st of ['COMPLETED', 'READY_TO_SHIP', 'PROCESSED', 'SHIPPED']) {
            try {
              total += await shopeeFaturamentoPeriodo(shopId, inicioISO, fimISO, st);
            } catch (e) { statusFalhou.push(st); }
          }
          return { total, statusFalhou };
        };
        const janelas = janelasNegocio(periodo);
        let base = null;
        try { base = window.BaseDados ? await BaseDados.carregar(forcar) : null; } catch (e) {}
        const infoBase = base ? base[BaseDados.chave('shopee', shopId)] : null;
        let atual, anterior, fonteFaturamento = 'api', taxaCancelAtual = null, taxaCancelAnterior = null;
        // Parte do valor dos pedidos que foi cancelada/devolvida no período — usada
        // pra tirar os cancelados das "vendas via ADS" da Shopee (que os incluem).
        const taxaCancel = t => { const b = t.faturamento + t.valor_cancelado + t.valor_devolvido; return b > 0 ? (t.valor_cancelado + t.valor_devolvido) / b : 0; };
        if (infoBase && BaseDados.cobre(infoBase, janelas.anteriorDe)) {
          const ta = BaseDados.somar(infoBase, janelas.atualDe, janelas.atualAte), tp = BaseDados.somar(infoBase, janelas.anteriorDe, janelas.anteriorAte);
          atual = { total: ta.faturamento, statusFalhou: [] };
          anterior = { total: tp.faturamento, statusFalhou: [] };
          taxaCancelAtual = taxaCancel(ta); taxaCancelAnterior = taxaCancel(tp);
          fonteFaturamento = 'base';
        } else {
          atual = await somaPeriodo(janelas.atualDe, janelas.atualAte);
          anterior = await somaPeriodo(janelas.anteriorDe, janelas.anteriorAte);
        }
        const falhas = [...atual.statusFalhou, ...anterior.statusFalhou];

        // Gasto/GMV de ADS: performance diária da loja inteira — já soma as
        // campanhas em grupo/individuais E o GMV Max da Loja (conferido 14/10/2026).
        const somaAds = async (deISO, ateISO) => {
          const r = await MarketplaceAPI.call('shopee_ads_daily_performance', { shopId, start_date: isoParaBR(deISO), end_date: isoParaBR(ateISO) });
          const dias = r.data?.response || r.response || [];
          const s = { gasto: 0, gmv: 0, impressoes: 0, cliques: 0, pedidos: 0 };
          dias.forEach(d => {
            s.gasto += parseFloat(d.expense) || 0; s.gmv += parseFloat(d.broad_gmv) || 0;
            s.impressoes += parseInt(d.impression) || 0; s.cliques += parseInt(d.clicks) || 0;
            s.pedidos += parseInt(d.broad_order) || 0;
          });
          return s;
        };
        const adsJ = janelaAds(periodo);
        let adsAtual = null, adsAnterior = null, adsErro = null;
        try {
          adsAtual = await somaAds(adsJ.atualDe, adsJ.atualAte);
          adsAnterior = await somaAds(adsJ.anteriorDe, adsJ.anteriorAte);
        } catch (e) { adsErro = e.message || String(e); }

        const semanaAtual = atual.total, semanaAnterior = anterior.total;
        return {
          periodo, semanaAtual, semanaAnterior, fonteFaturamento, taxaCancelAtual, taxaCancelAnterior,
          variacaoPct: semanaAnterior > 0 ? ((semanaAtual - semanaAnterior) / semanaAnterior) * 100 : (semanaAtual > 0 ? Infinity : 0),
          atualizadoEm: new Date().toISOString(),
          incompleto: falhas.length > 0,
          avisoIncompleto: falhas.length ? `Não consegui buscar ${[...new Set(falhas)].join(', ')} mesmo com retry — o faturamento está SUBESTIMADO. Clique em Atualizar pra tentar de novo.` : null,
          adsAtual, adsAnterior, adsErro, adsJanelaReduzida: adsJ.reduzida,
        };
      })();
      negEmAndamento[chave] = promessa;
      promessa.catch(() => { if (negEmAndamento[chave] === promessa) delete negEmAndamento[chave]; });
      return promessa;
    }

    async function buscarNegocio(contaId, periodo, forcar) {
      if (!contaId || contaId === '__novo__') return;
      periodo = periodo || state.negocioPeriodo;
      state.carregandoNegocio = true;
      render();
      try {
        state.negocioPorConta[contaId + ':' + periodo] = await calcularNegocio(contaId, periodo, forcar);
      } catch (e) {
        state.negocioPorConta[contaId + ':' + periodo] = { erro: e.message || String(e) };
      } finally {
        state.carregandoNegocio = false;
        render();
      }
    }

    // ── Dados ao vivo das campanhas (tabela + contexto do chat), no período
    // selecionado. Faturamento e totais de ADS vêm de calcularNegocio (mesma
    // fonte dos indicadores). Aqui só busca o que é por campanha. ──
    async function buscarDadosAoVivo(contaId, periodo, forcar) {
      if (!contaId || contaId === '__novo__') return;
      periodo = periodo || state.negocioPeriodo;
      state.carregandoDadosAoVivo = true;
      render();
      try {
        const shopId = contaId;
        const adsJ = janelaAds(periodo);
        const inicioBR = isoParaBR(adsJ.atualDe), fimBR = isoParaBR(adsJ.atualAte);
        const inicioMs = new Date(adsJ.atualDe + 'T00:00:00').getTime();
        const campanhas = await listarTodasCampanhasShopee(shopId);
        const settingsPorId = {}, diarioPorId = {};
        const ids = campanhas.map(c => c.campaign_id);
        let falhasSettings = 0, falhasDiario = 0, lotesSettings = 0, lotesDiario = 0, ultimoErro = '';

        // 1) status/orçamento/meta de ROAS de todas as campanhas listadas
        for (let i = 0; i < ids.length; i += 20) {
          lotesSettings++;
          const r = await MarketplaceAPI.call('shopee_ads_campaign_settings', { shopId, campaign_id_list: ids.slice(i, i + 20).join(',') })
            .catch((e) => { falhasSettings++; ultimoErro = e.message || String(e); return null; });
          (r?.data?.response?.campaign_list || r?.response?.campaign_list || []).forEach(c => {
            settingsPorId[c.campaign_id] = { ...(c.common_info || {}), roas_target: c.auto_bidding_info?.roas_target ?? null };
          });
        }
        // 2) métricas diárias só das campanhas que importam: ativas, pausadas
        // ou encerradas dentro da janela (o resto é histórico morto — a conta
        // lista centenas de campanhas antigas).
        const idsRelevantes = ids.filter(id => {
          const s = settingsPorId[id];
          if (!s) return false;
          const st = (s.campaign_status || '').toLowerCase();
          if (st === 'ongoing' || st === 'paused') return true;
          const fim = s.campaign_duration?.end_time;
          return fim ? fim * 1000 >= inicioMs : false;
        });
        for (let i = 0; i < idsRelevantes.length; i += 20) {
          lotesDiario++;
          const r = await MarketplaceAPI.call('shopee_ads_campaign_daily', { shopId, campaign_id_list: idsRelevantes.slice(i, i + 20).join(','), start_date: inicioBR, end_date: fimBR })
            .catch((e) => { falhasDiario++; ultimoErro = e.message || String(e); return null; });
          (r?.data?.response?.campaign_list || r?.response?.campaign_list || []).forEach(c => {
            const dias = c.metrics_list || [];
            diarioPorId[c.campaign_id] = {
              gasto: dias.reduce((s, d) => s + (parseFloat(d.expense) || 0), 0),
              gmv: dias.reduce((s, d) => s + (parseFloat(d.broad_gmv) || 0), 0),
              pedidos: dias.reduce((s, d) => s + (parseInt(d.broad_order) || 0), 0),
              impressoes: dias.reduce((s, d) => s + (parseInt(d.impression) || 0), 0),
              cliques: dias.reduce((s, d) => s + (parseInt(d.clicks) || 0), 0),
            };
          });
        }

        let pedidosTotal = 0, ativas = 0;
        const porCampanha = [];
        idsRelevantes.forEach(id => {
          const s = settingsPorId[id], d = diarioPorId[id];
          if (!s || !d) return;
          // Sem atividade na janela: ignora, EXCETO pausada — a aba "Pausadas"
          // precisa listar todas as pausadas, mesmo as que não gastaram no período.
          if (d.gasto <= 0 && d.gmv <= 0 && (s.campaign_status || '').toLowerCase() !== 'paused') return;
          pedidosTotal += d.pedidos;
          if ((s.campaign_status || '').toLowerCase() === 'ongoing') ativas++;
          const acos = d.gmv > 0 ? (d.gasto / d.gmv * 100) : (d.gasto > 0 ? Infinity : 0);
          porCampanha.push({ id, nome: s.ad_name || `Campanha ${id}`, itens: (s.item_id_list || []).map(String), budget: parseFloat(s.campaign_budget) || 0, roasTarget: s.roas_target, gasto: d.gasto, gmv: d.gmv, acos, status: s.campaign_status, impressoes: d.impressoes || 0, cliques: d.cliques || 0, pedidos: d.pedidos || 0, ctr: d.impressoes > 0 ? (d.cliques / d.impressoes * 100) : 0 });
        });
        porCampanha.sort((a, b) => b.gasto - a.gasto);

        let resultado;
        // Se as chamadas falharam por completo, "0 campanhas" seria enganoso —
        // parece "conta sem campanha" quando na verdade é "não consegui buscar".
        if (campanhas.length > 0 && (falhasSettings >= lotesSettings || (lotesDiario > 0 && falhasDiario >= lotesDiario))) {
          resultado = { erro: `Não consegui buscar métricas das ${campanhas.length} campanhas agora. Erro real: "${ultimoErro || 'desconhecido'}". Tente "Atualizar" de novo em alguns minutos.` };
        } else {
          let neg = null;
          try { neg = await calcularNegocio(shopId, periodo, forcar); } catch (e) { /* segue sem faturamento */ }
          const faturamentoTotal = neg ? neg.semanaAtual : 0;
          const zero = { gasto: 0, gmv: 0, impressoes: 0, cliques: 0, pedidos: 0 };
          const A = neg?.adsAtual || zero, P = neg?.adsAnterior || zero;
          const gastoTotal = A.gasto, gmvTotal = A.gmv;
          const variacaoPct = (atual, anterior) => anterior > 0 ? ((atual - anterior) / anterior * 100) : (atual > 0 ? Infinity : null);
          resultado = {
            periodo, atualizadoEm: new Date().toISOString(),
            campanhasAtivas: ativas, gastoTotal, gmvTotal, pedidosTotal, faturamentoTotal,
            tacosGeral: faturamentoTotal > 0 ? (gastoTotal / faturamentoTotal * 100) : (gastoTotal > 0 ? Infinity : 0),
            acosGeral: gmvTotal > 0 ? (gastoTotal / gmvTotal * 100) : (gastoTotal > 0 ? Infinity : 0),
            impressoesTotal: A.impressoes, cliquesTotal: A.cliques, pedidosAdsTotal: A.pedidos,
            ctrGeral: A.impressoes > 0 ? (A.cliques / A.impressoes * 100) : 0,
            crGeral: A.cliques > 0 ? (A.pedidos / A.cliques * 100) : 0,
            cpcGeral: A.cliques > 0 ? (gastoTotal / A.cliques) : 0,
            impressoesAnterior: P.impressoes, cliquesAnterior: P.cliques, pedidosAdsAnterior: P.pedidos, gmvAnterior: P.gmv,
            variacaoImpressoes: variacaoPct(A.impressoes, P.impressoes),
            variacaoCliques: variacaoPct(A.cliques, P.cliques),
            variacaoPedidosAds: variacaoPct(A.pedidos, P.pedidos),
            variacaoGmv: variacaoPct(gmvTotal, P.gmv),
            topCampanhas: porCampanha.slice(0, 8),
            todasCampanhas: porCampanha,
            avisoParcial: (falhasSettings > 0 || falhasDiario > 0 || !neg || neg.adsErro) ? 'Algumas campanhas ou totais podem estar faltando — houve falha parcial ao buscar dados da Shopee.' : null,
          };
        }
        state.dadosAoVivoPorConta[shopId] = resultado;
      } catch (e) {
        state.dadosAoVivoPorConta[contaId] = { erro: e.message || String(e) };
      } finally {
        state.carregandoDadosAoVivo = false;
        render();
      }
    }

    // ── Curva ABC de vendas por produto + alerta de projeção ─────────
    // Pedido do analista: a IA tem que entender de curva A e avisar quando um
    // produto que cresceu no mês passado está projetando queda neste mês,
    // pra agir em conjunto. A Shopee não tem ranking por produto da conta
    // inteira (shopee_sales_by_item exige item_id), então agrega a partir dos
    // pedidos. Mês fechado nunca muda → fica em cache local pra sempre; só o
    // mês corrente é rebuscado. Receita exclui cancelados/devolvidos.
    const ABC_PREFIXO = 'glr_agente_abc_';
    const ABC_STATUS = ['COMPLETED', 'READY_TO_SHIP', 'PROCESSED', 'SHIPPED', 'INVOICE_PENDING'];
    const ABC_CRESCIMENTO_MIN = 0.10; // "estava crescendo": mês passado ≥ +10% sobre o retrasado
    const ABC_QUEDA_PROJ = -0.15;     // projeção do mês ≤ -15% sobre o mês passado
    const ABC_QUEDA_FORTE_A = -0.25;  // produto A: alerta mesmo sem ter crescido antes
    const ABC_DIA_MIN_PROJECAO = 5;   // antes disso a projeção linear é ruído

    function abcLerCache(contaId) { try { return JSON.parse(localStorage.getItem(ABC_PREFIXO + contaId) || '{}'); } catch (e) { return {}; } }
    function abcSalvarCache(contaId, c) { try { localStorage.setItem(ABC_PREFIXO + contaId, JSON.stringify(c)); } catch (e) { /* cache é só otimização */ } }
    function abcChaveMes(ano, mes0) { return `${ano}-${String(mes0 + 1).padStart(2, '0')}`; }

    async function abcAgregarMes(shopId, ano, mes0, ateDia, onProgresso) {
      const tsFrom = Math.floor(new Date(ano, mes0, 1, 0, 0, 0).getTime() / 1000);
      const tsTo = Math.floor(new Date(ano, mes0, ateDia || new Date(ano, mes0 + 1, 0).getDate(), 23, 59, 59).getTime() / 1000);
      const sns = await MarketplaceAPI.shopeeListOrderSns(shopId, tsFrom, tsTo, ABC_STATUS);
      const itens = {};
      for (let i = 0; i < sns.length; i += 50) {
        if (onProgresso) onProgresso(i, sns.length);
        const lote = sns.slice(i, i + 50).map(o => o.sn);
        let rd;
        // Um lote que falha não pode virar "venda menor" em silêncio (mesmo
        // bug que já mordeu o faturamento) — tenta de novo e, se persistir,
        // aborta o mês inteiro em vez de gravar número incompleto no cache.
        try { rd = await MarketplaceAPI.call('shopee_get_order_detail', { shopId, order_sn_list: lote }); }
        catch (e) { rd = await MarketplaceAPI.call('shopee_get_order_detail', { shopId, order_sn_list: lote }); }
        const lista = rd.data?.response?.order_list || rd.data?.order_list || [];
        for (const ord of lista) {
          if (!ord.create_time || ord.create_time < tsFrom || ord.create_time > tsTo) continue;
          for (const it of (ord.item_list || ord.items || [])) {
            const id = String(it.item_id || it.item_name);
            const qtd = parseInt(it.model_quantity_purchased) || parseInt(it.quantity) || 1;
            const preco = parseFloat(it.model_discounted_price) || parseFloat(it.item_price) || 0;
            if (!itens[id]) itens[id] = { nome: it.item_name || it.model_name || id, receita: 0, un: 0 };
            itens[id].receita += preco * qtd;
            itens[id].un += qtd;
          }
        }
      }
      return itens;
    }

    function abcAnalisar(cache) {
      const hoje = new Date();
      const ano = hoje.getFullYear(), m0 = hoje.getMonth();
      const d1 = new Date(ano, m0 - 1, 1), d2 = new Date(ano, m0 - 2, 1);
      const k0 = abcChaveMes(ano, m0), k1 = abcChaveMes(d1.getFullYear(), d1.getMonth()), k2 = abcChaveMes(d2.getFullYear(), d2.getMonth());
      const mes0 = cache[k0]?.itens || {}, mes1 = cache[k1]?.itens, mes2 = cache[k2]?.itens || {};
      if (!mes1) return null;
      const diasNoMes = new Date(ano, m0 + 1, 0).getDate();
      const diasDecorridos = hoje.getDate() - 1; // até ontem
      const projecaoOk = diasDecorridos >= ABC_DIA_MIN_PROJECAO;

      const ordenados = Object.entries(mes1).map(([id, v]) => ({ id, ...v })).filter(p => p.receita > 0).sort((a, b) => b.receita - a.receita);
      const total1 = ordenados.reduce((s, p) => s + p.receita, 0);
      let acum = 0;
      const produtos = ordenados.map(p => {
        const classe = acum < total1 * 0.8 ? 'A' : acum < total1 * 0.95 ? 'B' : 'C';
        acum += p.receita;
        const r1 = p.receita, r2 = mes2[p.id]?.receita || 0, r0 = mes0[p.id]?.receita || 0;
        const proj = diasDecorridos >= 1 ? (r0 / diasDecorridos) * diasNoMes : null;
        const crescimentoAnterior = r2 > 0 ? (r1 - r2) / r2 : null;
        const varProj = projecaoOk && proj != null ? (proj - r1) / r1 : null;
        let alerta = null;
        if (varProj != null && classe !== 'C') {
          if (crescimentoAnterior != null && crescimentoAnterior >= ABC_CRESCIMENTO_MIN && varProj <= ABC_QUEDA_PROJ) alerta = 'virada';
          else if (classe === 'A' && varProj <= ABC_QUEDA_FORTE_A) alerta = 'queda_a';
        }
        return { id: p.id, nome: p.nome, classe, r2, r1, r0, proj, crescimentoAnterior, varProj, alerta, impacto: proj != null ? r1 - proj : 0 };
      });
      const resumo = { A: 0, B: 0, C: 0 };
      produtos.forEach(p => resumo[p.classe]++);
      return {
        k0, k1, k2, diasDecorridos, diasNoMes, projecaoOk, total1, resumo, produtos,
        alertas: produtos.filter(p => p.alerta).sort((a, b) => b.impacto - a.impacto).slice(0, 8),
        semMes2: !cache[k2],
      };
    }

    async function abcAtualizar(contaId) {
      if (!contaId || contaId === '__novo__' || state.carregandoABC) return;
      state.carregandoABC = true;
      state.abcProgresso = 'preparando...';
      render();
      try {
        const hoje = new Date();
        const ano = hoje.getFullYear(), m0 = hoje.getMonth();
        const cache = abcLerCache(contaId);
        const meses = [new Date(ano, m0 - 2, 1), new Date(ano, m0 - 1, 1), new Date(ano, m0, 1)];
        for (const d of meses) {
          const k = abcChaveMes(d.getFullYear(), d.getMonth());
          const ehAtual = d.getFullYear() === ano && d.getMonth() === m0;
          if (!ehAtual && cache[k]?.itens) continue; // mês fechado já em cache
          if (ehAtual && hoje.getDate() === 1) { cache[k] = { itens: {}, atualizadoEm: Date.now() }; continue; }
          const label = d.toLocaleDateString('pt-BR', { month: 'long' });
          state.abcProgresso = `lendo pedidos de ${label}...`;
          render();
          const itens = await abcAgregarMes(contaId, d.getFullYear(), d.getMonth(), ehAtual ? hoje.getDate() - 1 : null, (i, n) => {
            state.abcProgresso = `lendo pedidos de ${label}: ${i}/${n}`;
            const el = document.getElementById('ag-abc-prog'); if (el) el.textContent = '⏳ ' + state.abcProgresso;
          });
          cache[k] = { itens, atualizadoEm: Date.now() };
          abcSalvarCache(contaId, cache);
        }
        abcSalvarCache(contaId, cache);
        const analise = abcAnalisar(cache);
        state.abcPorConta[contaId] = analise ? { ...analise, atualizadoEm: Date.now() } : { erro: 'Sem vendas no mês passado pra montar a curva.' };
        if (analise?.alertas.length) await abcCriarAlertas(contaId, analise);
      } catch (e) {
        state.abcPorConta[contaId] = { erro: e.message || String(e) };
      } finally {
        state.carregandoABC = false;
        state.abcProgresso = '';
        render();
      }
    }

    function abcCarregarDoCache(contaId) {
      if (!contaId || state.abcPorConta[contaId]) return;
      const cache = abcLerCache(contaId);
      const analise = abcAnalisar(cache);
      const atual = cache[abcChaveMes(new Date().getFullYear(), new Date().getMonth())];
      if (analise) state.abcPorConta[contaId] = { ...analise, atualizadoEm: atual?.atualizadoEm || null };
    }

    // Um alerta por produto por mês (não repete a cada atualização).
    async function abcCriarAlertas(contaId, a) {
      const cfg = configDaConta(contaId);
      const mesAtual = new Date().toISOString().slice(0, 7);
      for (const p of a.alertas) {
        const titulo = p.alerta === 'virada'
          ? `Curva ${p.classe} em risco — ${p.nome.slice(0, 60)}`
          : `Queda em produto curva A — ${p.nome.slice(0, 60)}`;
        const jaExiste = state.logs.some(l => l.conta_id === contaId && l.titulo === titulo && String(l.criado_em).slice(0, 7) === mesAtual);
        if (jaExiste) continue;
        const cresc = p.crescimentoAnterior != null ? `${p.crescimentoAnterior >= 0 ? '+' : ''}${(p.crescimentoAnterior * 100).toFixed(0)}%` : '—';
        const explicacao = p.alerta === 'virada'
          ? `Produto curva ${p.classe} que vinha crescendo (mês passado ${cresc} sobre o retrasado: ${R$(p.r2)} → ${R$(p.r1)}) e agora projeta ${R$(p.proj)} no mês (${(p.varProj * 100).toFixed(0)}% vs mês passado, projeção linear com ${a.diasDecorridos} dia(s) de dados). Impacto estimado: ${R$(p.impacto)}. Vale revisar anúncio, preço, estoque e ADS desse produto em conjunto.`
          : `Produto curva A (parte dos ~80% da receita) projetando ${R$(p.proj)} no mês contra ${R$(p.r1)} no mês passado (${(p.varProj * 100).toFixed(0)}%, projeção linear com ${a.diasDecorridos} dia(s) de dados). Impacto estimado: ${R$(p.impacto)}. Vale revisar anúncio, preço, estoque e ADS desse produto em conjunto.`;
        try {
          await _sb.from('glr_agente_log').insert({
            conta_id: contaId, cliente_nome: cfg?.cliente_nome || null, tipo: 'alerta', titulo, explicacao,
            dados: { origem_analise: 'curva_abc', produto_id: p.id, classe: p.classe, receita_mes_retrasado: p.r2, receita_mes_passado: p.r1, projecao_mes: p.proj, variacao_projecao_pct: p.varProj * 100 },
            resultado: 'so_alerta', origem: 'chat',
          });
        } catch (e) { /* um alerta falhando não derruba os outros */ }
      }
      const { data } = await _sb.from('glr_agente_log').select('*').order('criado_em', { ascending: false }).limit(250);
      if (data) mesclarLogs(data);
      if (state.contaAbertaId && state.contaAbertaId !== '__novo__') await carregarLogsConta(state.contaAbertaId, true);
    }

    function renderCurvaABC(contaId) {
      const a = state.abcPorConta[contaId];
      const carregando = state.carregandoABC;
      const pct = v => (v >= 0 ? '+' : '') + (v * 100).toFixed(0) + '%';
      const COR_CLASSE = { A: 'var(--green)', B: 'var(--yellow)', C: 'var(--text-muted)' };
      const cor = a && !a.erro && a.alertas.length ? 'var(--red)' : 'var(--accent)';
      const mesLabel = k => { const [y, m] = k.split('-'); return new Date(+y, +m - 1, 1).toLocaleDateString('pt-BR', { month: 'short' }); };
      let corpo;
      if (carregando) corpo = `<div id="ag-abc-prog" style="color:var(--text-muted);font-size:var(--fs-3);">⏳ ${esc(state.abcProgresso || 'calculando...')}</div><div style="font-size:var(--fs-1);color:var(--text-muted);margin-top:6px;">A primeira leitura puxa 3 meses de pedidos e pode levar alguns minutos — os meses fechados ficam guardados e as próximas atualizações leem só o mês atual.</div>`;
      else if (!a) corpo = `<div style="color:var(--text-muted);font-size:var(--fs-3);">Ainda não analisado. Clique em Analisar pra montar a curva e comparar a projeção do mês com o mês passado.</div>`;
      else if (a.erro) corpo = `<div style="color:var(--red);font-size:var(--fs-3);">⚠️ ${esc(a.erro)}</div>`;
      else {
        const top = a.produtos.filter(p => p.classe === 'A' || p.alerta).slice(0, 12);
        corpo = `
          <div style="display:flex;gap:22px;flex-wrap:wrap;margin-bottom:var(--space-3);">
            ${['A', 'B', 'C'].map(c => `<div><div class="ag-hud-label" style="margin-bottom:2px;">Curva ${c}</div><div class="ag-mono" style="font-size:var(--fs-5);font-weight:700;color:${COR_CLASSE[c]};">${a.resumo[c]}</div></div>`).join('')}
            <div><div class="ag-hud-label" style="margin-bottom:2px;">Receita ${mesLabel(a.k1)}</div><div class="ag-mono" style="font-size:var(--fs-5);font-weight:700;">${R$(a.total1)}</div></div>
          </div>
          ${a.alertas.length ? `<div style="background:#dc26261a;border:1px solid var(--red);border-radius:8px;padding:10px 12px;margin-bottom:var(--space-3);">
            <div style="font-size:var(--fs-2);font-weight:700;color:var(--red);margin-bottom:6px;">${a.alertas.length} produto(s) pedindo ação conjunta</div>
            ${a.alertas.map(p => `<div style="font-size:var(--fs-2);line-height:1.5;margin-top:var(--space-1);"><b>${esc(p.nome.slice(0, 70))}</b> <span class="ag-action-chip" style="color:${COR_CLASSE[p.classe]};background:color-mix(in srgb,${COR_CLASSE[p.classe]} 10%,transparent);">Curva ${p.classe}</span> — ${p.alerta === 'virada' ? `vinha crescendo (${pct(p.crescimentoAnterior)}) e` : ''} projeta ${R$(p.proj)} (${pct(p.varProj)} vs ${mesLabel(a.k1)}), impacto ≈ ${R$(p.impacto)}</div>`).join('')}
          </div>` : (a.projecaoOk ? `<div style="font-size:var(--fs-2);color:var(--green);margin-bottom:var(--space-3);">✅ Nenhum produto A/B com queda projetada relevante neste mês.</div>` : `<div style="font-size:var(--fs-2);color:var(--text-muted);margin-bottom:var(--space-3);">Projeção do mês só é confiável a partir do dia ${ABC_DIA_MIN_PROJECAO + 1} (hoje há ${a.diasDecorridos} dia(s) de dados) — por enquanto sem alertas.</div>`)}
          <div style="overflow-x:auto;"><table class="ag-tech-table"><thead><tr><th>Produto</th><th>Classe</th><th>${mesLabel(a.k2)}</th><th>${mesLabel(a.k1)}</th><th>Projeção ${mesLabel(a.k0)}</th><th>Variação</th></tr></thead><tbody>
            ${top.map(p => `<tr style="--row-accent:${COR_CLASSE[p.classe]};"><td>${esc(p.nome.slice(0, 55))}</td><td><span class="ag-action-chip" style="color:${COR_CLASSE[p.classe]};background:color-mix(in srgb,${COR_CLASSE[p.classe]} 10%,transparent);">${p.classe}</span></td><td class="ag-mono">${a.semMes2 ? '—' : R$(p.r2)}</td><td class="ag-mono">${R$(p.r1)}</td><td class="ag-mono">${p.proj != null && a.projecaoOk ? R$(p.proj) : '—'}</td><td class="ag-mono" style="font-weight:700;color:${p.varProj == null ? 'var(--text-muted)' : p.varProj <= ABC_QUEDA_PROJ ? 'var(--red)' : 'var(--green)'};">${p.varProj == null ? '—' : pct(p.varProj)}</td></tr>`).join('')}
          </tbody></table></div>
          <div style="font-size:var(--fs-1);color:var(--text-muted);margin-top:var(--space-2);">Curva A = produtos que somam ~80% da receita de ${mesLabel(a.k1)}, B até 95%, C o resto. Projeção linear (receita até ontem ÷ dias decorridos × dias do mês), receita sem cancelados.${a.atualizadoEm ? ` Atualizado ${new Date(a.atualizadoEm).toLocaleString('pt-BR')}.` : ''}</div>`;
      }
      return `<div class="ag-hud-card" style="--ag-hud-accent:${cor};margin-bottom:var(--space-5);">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:2px;">
          <div style="font-size:var(--fs-3);font-weight:700;">Curva ABC de vendas</div>
          <button class="btn btn-secondary btn-sm" ${carregando ? 'disabled' : ''} onclick="window._agAnalisarABC()">${a && !a.erro ? 'Atualizar' : '▶ Analisar'}</button>
        </div>
        <div class="ajuda">Produto que cresceu mês passado e projeta queda neste mês vira alerta na Fila de Atenção, pra decidirmos a ação juntos.</div>
        ${corpo}
      </div>`;
    }

    function nomeConta(c) {
      const tag = c.tags?.[0]?.name || c.tags?.[0];
      return (typeof tag === 'string' ? tag : tag?.value) || c.nickname || c.external_id;
    }
    // Nome da LOJA como aparece na conta do marketplace ("ELATOR - SHOPEE" →
    // "Elator"), não o do cliente/grupo vinculado (várias lojas podem
    // pertencer ao mesmo cliente, ex.: Mega Fácil, e precisam ser distintas).
    function nomeLojaLimpo(c) {
      return String(nomeConta(c) || '').replace(/\s*[-–]\s*shopee\s*$/i, '').trim();
    }
    function nomeExibicao(cfg) {
      const c = state.contasShopee.find(x => String(x.param_to_use?.shopId || x.external_id) === String(cfg.conta_id));
      return (c ? nomeLojaLimpo(c) : '') || cfg.cliente_nome || cfg.conta_id;
    }

    // Tenta achar o cliente da Carteira vinculado a essa conta de marketplace
    // (glr_mc_vinculos: { [clienteId]: [{external_id, marketplace, nickname}] }
    // já usado pelo resto do app) — se achar, usa o nome oficial do cliente em
    // vez do nickname digitado à mão.
    function clienteVinculado(contaId) {
      try {
        const vinculos = JSON.parse(localStorage.getItem('glr_mc_vinculos') || '{}');
        for (const clienteId of Object.keys(vinculos)) {
          const lista = vinculos[clienteId] || [];
          if (lista.some(v => String(v.external_id) === String(contaId) && (v.marketplace || '').toLowerCase() === 'shopee')) {
            const cliente = (typeof GLR !== 'undefined' ? GLR.clientes : []).find(c => String(c.id) === String(clienteId));
            return { cliente_id: clienteId, cliente_nome: cliente?.nome || null };
          }
        }
      } catch (e) {}
      return { cliente_id: null, cliente_nome: null };
    }

    // ── Salvar configuração de um piloto (não mexe nos outros — cada conta
    // liga/desliga o piloto de forma independente, o cron já processa todas
    // as ativas em paralelo) ──
    async function salvarConfig() {
      const v = id => document.getElementById(id)?.value;
      const contaId = v('ag-conta');
      if (!contaId) { GLR.erroCampo('ag-conta', 'Selecione a conta Shopee que vai virar o piloto.'); return; }
      const contaObj = state.contasShopee.find(c => (c.param_to_use?.shopId || c.external_id) === contaId);
      const chkAtivo = document.getElementById('ag-ativo');
      const ativo = chkAtivo ? chkAtivo.checked : !!configDaConta(contaId)?.ativo;
      const vinculo = clienteVinculado(contaId);

      const row = {
        conta_id: contaId,
        // Guarda o nome da LOJA (o cliente fica em cliente_id): várias lojas
        // do mesmo grupo não podem aparecer todas com o nome do grupo.
        cliente_nome: contaObj ? nomeLojaLimpo(contaObj) : (vinculo.cliente_nome || contaId),
        cliente_id: vinculo.cliente_id || null,
        marketplace: 'shopee',
        ativo,
        meta_acos: parseFloat(v('ag-meta-acos')) || null,
        orcamento_min: parseFloat(v('ag-orc-min')) || null,
        orcamento_max: parseFloat(v('ag-orc-max')) || null,
        margem_pct: parseFloat(v('ag-margem')) || null,
        estoque_minimo: parseInt(v('ag-estoque-min'), 10) || null,
        regra_pausa_acos: parseFloat(v('ag-pausa-acos')) || null,
        regra_pausa_dias: parseInt(v('ag-pausa-dias'), 10) || 3,
        janela_decisao_dias: parseInt(v('ag-janela'), 10) || 1,
        alerta_variacao_pct: parseFloat(v('ag-alerta-var')) || 30,
        dias_maturacao_campanha: parseInt(v('ag-maturacao'), 10) || 7,
        notas: v('ag-notas') || '',
        atualizado_em: new Date().toISOString(),
      };

      state.salvandoConfig = true;
      render();
      try {
        const { error } = await _sb.from('glr_agente_config').upsert(row, { onConflict: 'conta_id' });
        if (error) throw error;
        await _sb.from('glr_agente_log').insert({
          conta_id: contaId, cliente_nome: row.cliente_nome, tipo: 'sistema',
          titulo: ativo ? 'Piloto ativado' : 'Configuração salva',
          explicacao: `Configuração atualizada pelo analista. Meta TACOS ${row.meta_acos ?? '—'}%, orçamento ${row.orcamento_min ?? '—'}–${row.orcamento_max ?? '—'}, pausa automática acima de ${row.regra_pausa_acos ?? '—'}% ACOS por ${row.regra_pausa_dias} dia(s), maturação mínima de ${row.dias_maturacao_campanha} dia(s).`,
          dados: row, resultado: 'executado', origem: 'analista',
        });
        state.regrasSujas = null;
        state.contaAbertaId = contaId;
        state.regrasSalvoEm = Date.now();
        await carregarTudo();
        setTimeout(() => render(), 20500);
      } catch (e) {
        GLR.avisar('Erro ao salvar configuração: ' + (e.message || e), 'erro');
      } finally {
        state.salvandoConfig = false;
        render();
      }
    }

    // Lista COMPLETA de campanhas pro chat (antes só as 8 de maior gasto — o
    // chat não conseguia montar reativação/otimização em lote porque não
    // enxergava as pausadas nem os IDs das demais).
    function campanhasTexto(cfg) {
      const d = state.dadosAoVivoPorConta[state.contaAbertaId];
      const todas = d && !d.erro ? (d.todasCampanhas || []) : [];
      if (!todas.length) return '';
      const linhas = todas.slice(0, 60).map(c => {
        const s = statusCampanha(state.contaAbertaId, c, cfg);
        return `- ID ${c.id} | ${String(c.nome).slice(0, 55)} | ${s.txt}${s.anomalia ? ' (ACOS DENTRO DA META — candidata a reativar)' : ''} | orçamento ${c.budget > 0 ? R$(c.budget) : 'sem limite'}${c.roasTarget != null ? ` | meta de ROAS ${fmtNum(c.roasTarget)}x` : ''} | gasto ${R$(c.gasto)} | GMV ${R$(c.gmv)} | ACOS ${fmtPct(c.acos)}`;
      });
      return `\nTODAS AS CAMPANHAS COM ATIVIDADE NO PERÍODO (${todas.length}${todas.length > 60 ? ', mostrando as 60 de maior gasto' : ''}; estado atual na Shopee; use estes IDs exatos):\n${linhas.join('\n')}`;
    }

    // ── Chat com o agente (escopo: conta aberta) ─────────────────
    function contextoAgente() {
      const cfg = configDaConta(state.contaAbertaId);
      const logsConta = state.logs.filter(l => l.conta_id === state.contaAbertaId).slice(0, 15);
      const logsRecentes = logsConta.map(l =>
        `[${new Date(l.criado_em).toLocaleString('pt-BR')}] ${TIPO_LABEL[l.tipo] || l.tipo} — ${l.titulo}: ${l.explicacao || ''}`
      ).join('\n');
      const ultimoRelatorio = state.relatorios.find(r => r.conta_id === state.contaAbertaId);
      const d = state.dadosAoVivoPorConta[state.contaAbertaId];
      const dadosTexto = !d ? '\nDADOS AO VIVO: ainda não carregados.'
        : d.erro ? `\nDADOS AO VIVO: erro ao buscar (${d.erro})`
        : `\nDADOS AO VIVO DA SHOPEE (${periodoLabel(d.periodo || state.negocioPeriodo)}, atualizado ${new Date(d.atualizadoEm).toLocaleTimeString('pt-BR')}):\nFaturamento TOTAL da loja: ${R$(d.faturamentoTotal)} | Investimento ADS: ${R$(d.gastoTotal)} | TACOS da conta: ${d.tacosGeral === Infinity ? '∞' : d.tacosGeral.toFixed(1) + '%'} (esta é a métrica principal, não o ACOS isolado abaixo)\nCampanhas ativas: ${d.campanhasAtivas} | Vendas atribuídas ao ADS: ${R$(d.gmvTotal)} | Pedidos atribuídos: ${d.pedidosTotal} | ACOS médio das campanhas: ${d.acosGeral === Infinity ? '∞ (gastou sem vender nada)' : d.acosGeral.toFixed(1) + '%'}\nTop campanhas por investimento (ACOS individual, útil só pra comparar entre elas — use o ID exato ao sugerir mudança):\n${d.topCampanhas.map(c => `- ID ${c.id} — ${(c.nome || '').slice(0, 60)}: status ${c.status === 'ongoing' ? 'ATIVA' : c.status === 'paused' ? 'PAUSADA' : c.status || '—'}, orçamento ${R$(c.budget)}${c.roasTarget != null ? `, meta de ROAS atual ${c.roasTarget}x (lance automático)` : ''}, gasto ${R$(c.gasto)}, vendas (GMV) ${R$(c.gmv)}, ACOS ${c.acos === Infinity ? '∞' : c.acos.toFixed(1) + '%'}`).join('\n') || '(nenhuma campanha ativa com dados na janela)'}`;
      const neg = state.negocioPorConta[state.contaAbertaId + ':' + state.negocioPeriodo];
      const negTexto = neg && !neg.erro ? `\nSAÚDE DO NEGÓCIO (período: ${periodoLabel(state.negocioPeriodo)}${state.negocioPeriodo === 'hoje' ? ', dia ainda em andamento, comparado com ontem inteiro' : ''}): faturamento ${R$(neg.semanaAtual)} vs período anterior equivalente ${R$(neg.semanaAnterior)} (${neg.variacaoPct === Infinity ? '∞' : (neg.variacaoPct >= 0 ? '+' : '') + neg.variacaoPct.toFixed(1) + '%'}).` : '';
      const abc = state.abcPorConta[state.contaAbertaId];
      const abcTexto = abc && !abc.erro
        ? `\nCURVA ABC DE VENDAS (base: receita de ${abc.k1}; A = ~80% da receita, B até 95%, C o resto; ${abc.resumo.A} produtos A, ${abc.resumo.B} B, ${abc.resumo.C} C; receita do mês passado ${R$(abc.total1)}). Top produtos A (receita ${abc.k2} → ${abc.k1} → projeção ${abc.k0}):\n${abc.produtos.filter(p => p.classe === 'A').slice(0, 10).map(p => `- ${p.nome.slice(0, 60)}: ${R$(p.r2)} → ${R$(p.r1)} → ${p.proj != null && abc.projecaoOk ? R$(p.proj) + ' (' + (p.varProj >= 0 ? '+' : '') + (p.varProj * 100).toFixed(0) + '%)' : 'projeção ainda sem dados suficientes'}`).join('\n')}\n${abc.alertas.length ? 'ALERTAS ABC: ' + abc.alertas.map(p => `${p.nome.slice(0, 50)} (curva ${p.classe}, ${p.alerta === 'virada' ? 'vinha crescendo e' : ''} projeta ${(p.varProj * 100).toFixed(0)}% vs mês passado)`).join('; ') : 'Nenhum alerta ABC no momento.'}`
        : '';
      return [
        cfg ? `CONFIGURAÇÃO ATUAL DO PILOTO (conta ${nomeExibicao(cfg)}, ${cfg.ativo ? 'ATIVO' : 'inativo'}):` : 'Nenhuma conta piloto configurada ainda.',
        cfg ? `Meta TACOS: ${cfg.meta_acos ?? '—'}% (métrica principal: investimento ADS ÷ faturamento TOTAL da loja, não ACOS isolado) | Orçamento: ${cfg.orcamento_min ?? '—'} a ${cfg.orcamento_max ?? '—'} | Margem: ${cfg.margem_pct ?? '—'}% | Estoque mínimo: ${cfg.estoque_minimo ?? '—'} | Pausa automática acima de ${cfg.regra_pausa_acos ?? '—'}% ACOS por ${cfg.regra_pausa_dias ?? '—'} dia(s), só após ${cfg.dias_maturacao_campanha ?? 7} dia(s) de maturação da campanha | Alerta humano se variação de orçamento > ${cfg.alerta_variacao_pct ?? '—'}% | Notas: ${cfg.notas || '—'}` : '',
        cfg ? dadosTexto : '',
        cfg ? campanhasTexto(cfg) : '',
        cfg ? negTexto : '',
        cfg ? abcTexto : '',
        ultimoRelatorio ? `\nÚLTIMO RELATÓRIO DIÁRIO (${ultimoRelatorio.data}):\n${ultimoRelatorio.resumo}` : '',
        logsRecentes ? `\nÚLTIMAS AÇÕES/EVENTOS REGISTRADOS NO LOG:\n${logsRecentes}` : '',
      ].filter(Boolean).join('\n');
    }

    // Boost de 1 campanha: mesma fórmula da Regra 3 do cron (roas*0.85 com piso
    // 100/meta_acos, ou budget*1.2 com teto orcamento_max) mas disparado na hora
    // pelo analista pra UMA campanha específica, sem depender do ciclo diário
    // nem de ACOS já estar "bem abaixo da meta" — o analista está pedindo de
    // propósito. Cria a sugestão como card no Kanban (mesmo fluxo do chat),
    // nunca executa direto — sempre passa por Aprovar.
    async function boostCampanha(campaignId, nome, budgetAtual, roasAtual, acos) {
      const cfg = configDaConta(state.contaAbertaId);
      if (!cfg?.meta_acos) { GLR.avisar('Configure a meta de TACOS dessa conta primeiro (seção "Guardrails do piloto") pra eu saber até onde posso ser agressivo.', 'info'); return; }
      const usaRoasTarget = (parseFloat(budgetAtual) || 0) === 0 && roasAtual != null;
      let sugestao;
      if (usaRoasTarget) {
        const metaRoasConta = 100 / cfg.meta_acos;
        const novoRoas = Math.round(Math.max(1, metaRoasConta, roasAtual * 0.85) * 10) / 10;
        if (novoRoas >= roasAtual) { GLR.avisar(`"${nome}" já está no lance mais agressivo permitido pela meta de TACOS da conta (${cfg.meta_acos}%) — não dá pra baixar mais a meta de ROAS sem furar o guardrail.`, 'info'); return; }
        sugestao = { campaign_id: Number(campaignId), nome_campanha: nome, tipo: 'roas', valor_atual: roasAtual, valor_sugerido: novoRoas, titulo: `Boost solicitado — ${nome}`, explicacao: `Analista pediu boost manual. Baixando meta de ROAS de ${roasAtual}x pra ${novoRoas}x (piso: 100/meta TACOS = ${metaRoasConta.toFixed(1)}x) pra deixar o lance mais agressivo.` };
      } else {
        const budgetNum = parseFloat(budgetAtual) || 0;
        if (budgetNum <= 0) { GLR.avisar(`"${nome}" não tem orçamento fixo nem meta de ROAS configurada — não dá pra calcular um boost automático. Ajusta manualmente no painel "Avançado".`, 'info'); return; }
        const novoBudget = Math.round(Math.min(cfg.orcamento_max || Infinity, budgetNum * 1.2) * 100) / 100;
        if (novoBudget <= budgetNum) { GLR.avisar(`"${nome}" já está no teto de orçamento configurado (${R$(cfg.orcamento_max)}) — não dá pra subir mais sem mudar o guardrail.`, 'info'); return; }
        sugestao = { campaign_id: Number(campaignId), nome_campanha: nome, tipo: 'orcamento', valor_atual: budgetNum, valor_sugerido: novoBudget, titulo: `Boost solicitado — ${nome}`, explicacao: `Analista pediu boost manual. Subindo orçamento de ${R$(budgetNum)} pra ${R$(novoBudget)} (+20%). ACOS atual: ${acos === Infinity ? '∞' : acos.toFixed(1) + '%'}.` };
      }
      await criarSugestoesNoKanban([sugestao]);
      await carregarTudo();
      GLR.avisar(`Sugestão de boost criada pra "${nome}" — veja em "Mudanças e resultados", coluna "Aguardando aprovação", pra aprovar.`, 'sucesso');
    }

    // Tira o bloco ```json...``` (se houver) da resposta do modelo e devolve
    // a lista de sugestões válidas (campaign_id + tipo reconhecido). Pedidos
    // que não geram ação concreta (pergunta geral, "por que caiu tal coisa")
    // simplesmente não trazem esse bloco — o modelo foi instruído a só usá-lo
    // quando o pedido do analista pedir uma mudança de verdade.
    function extrairSugestoes(texto) {
      const m = texto.match(/```json\s*([\s\S]*?)```/i);
      if (!m) return { sugestoes: [], textoLimpo: texto.trim() };
      let sugestoes = [];
      try {
        const arr = JSON.parse(m[1]);
        sugestoes = Array.isArray(arr) ? arr.filter(s => s && s.campaign_id != null && ['pausar', 'orcamento', 'roas', 'retomar'].includes(s.tipo)) : [];
      } catch (e) { /* JSON malformado — ignora, trata como se não tivesse sugestão */ }
      return { sugestoes, textoLimpo: texto.replace(m[0], '').trim() };
    }

    async function criarSugestoesNoKanban(sugestoes) {
      const cfg = configDaConta(state.contaAbertaId);
      const contaId = state.contaAbertaId;
      for (const s of sugestoes) {
        // Ads usa campaign_id; estoque/preço (Fundação do Analista GLR,
        // módulos ainda não produzem essas sugestões sozinhos, mas o Kanban
        // já reconhece o formato) usam item_id — dados começa vazio e cada
        // tipo preenche o que precisa, em vez de assumir campaign_id sempre.
        const dados = {};
        if (s.tipo === 'roas') { dados.campaign_id = Number(s.campaign_id); dados.roas_atual = s.valor_atual; dados.roas_sugerido = s.valor_sugerido; }
        else if (s.tipo === 'orcamento') { dados.campaign_id = Number(s.campaign_id); dados.budget_atual = s.valor_atual; dados.budget_sugerido = s.valor_sugerido; }
        else if (s.tipo === 'pausar') { dados.campaign_id = Number(s.campaign_id); dados.pausar = true; }
        else if (s.tipo === 'retomar') { dados.campaign_id = Number(s.campaign_id); dados.retomar = true; if (s.valor_sugerido != null) { dados.roas_atual = s.valor_atual; dados.roas_sugerido = s.valor_sugerido; } }
        else if (s.tipo === 'estoque') { dados.item_id = s.item_id; dados.marketplace = s.marketplace; dados.model_id = s.model_id; dados.estoque_atual = s.valor_atual; dados.estoque_sugerido = s.valor_sugerido; }
        else if (s.tipo === 'preco') { dados.item_id = s.item_id; dados.marketplace = s.marketplace; dados.model_id = s.model_id; dados.preco_atual = s.valor_atual; dados.preco_sugerido = s.valor_sugerido; }
        try {
          await _sb.from('glr_agente_log').insert({
            conta_id: contaId, cliente_nome: cfg?.cliente_nome || null, tipo: 'alerta',
            titulo: s.titulo || `Sugestão do agente — ${s.nome_campanha || 'campanha ' + s.campaign_id}`,
            explicacao: s.explicacao || '', dados, resultado: 'so_alerta', origem: 'chat',
          });
        } catch (e) { /* uma sugestão falhando não derruba as outras */ }
      }
    }

    async function enviarChat() {
      const input = document.getElementById('ag-chat-input');
      const texto = input?.value.trim();
      if (!texto || state.chatEnviando) return;
      input.value = '';
      state.chatMessages.push({ role: 'user', content: texto });
      state.chatEnviando = true;
      renderChatDrawer(true);

      try {
        // /api/agente-chat: o agente tem ferramentas de leitura e busca na hora
        // o que precisar (outros períodos, mês contra mês, campanhas, histórico).
        // Exige a sessão do usuário logado (lê dados de vendas de clientes).
        const { data: sessao } = await _sb.auth.getSession();
        const resp = await fetch('/api/agente-chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sessao?.session?.access_token || ''}` },
          body: JSON.stringify({
            conta_id: state.contaAbertaId,
            system: `Você é o Agente Autônomo de ADS da GLR Consultoria. Você mesmo decide pausar campanha, retomar campanha e ajustar orçamento/meta de ROAS diariamente com base nas regras configuradas pelo analista — sem precisar de aprovação manual, exceto quando a variação proposta passa do limite de alerta configurado. A métrica principal pra julgar a saúde da conta é o TACOS (investimento em ADS dividido pelo faturamento TOTAL da loja, não só a venda atribuída ao ADS) — NUNCA trate ACOS isolado de uma campanha como veredito sobre a conta inteira, ele só serve pra comparar campanhas entre si. PAUSAR É ÚLTIMO RECURSO: só vale quando a campanha gasta muito sem retorno (sem venda, ou vendendo menos do que gasta, com gasto acima do limite de ~3 vendas no ticket médio × meta); ACOS alto com venda se resolve contendo o gasto (subir meta de ROAS, cortar orçamento), nunca pausando — pausar antes disso é ineficiente e tira do ar algo que vende. Ao sugerir pausas no chat, siga a mesma regra. O ACOS que o agente usa desconta os pedidos cancelados (a Shopee atribui ao ADS pedidos que depois foram cancelados). Campanhas novas (dentro do período de maturação configurado) não são pausadas por ACOS ruim ainda, mesmo que o critério tenha sido tecnicamente atingido — dá tempo delas amadurecerem primeiro. Muitas campanhas individuais hoje em dia (modo GMV Max por produto, lance automático) são geridas pelo algoritmo da própria Shopee/TikTok — o papel do agente aí é ajustar o guardrail (meta de ROAS), não microgerenciar lance por lance. Na Shopee existem dois tipos de campanha: (1) anúncios em grupo/individuais — produtos escolhidos pelo analista, inclusive os em modo "GMV Max - Meta de ROAS"; é nelas que o agente mexe; (2) o GMV Max da Loja — campanha única de manutenção que anuncia automaticamente todos os produtos da loja que NÃO estão nas individuais. O agente não ajusta o GMV Max da Loja, mas o gasto dele entra no TACOS (o investimento total da loja já soma os dois tipos) e você deve considerá-lo ao analisar. Regra da Shopee: PAUSAR uma campanha individual só pausa — o produto fica sem anúncio e NÃO vai para o GMV Max da Loja; só ENCERRAR a campanha individual faz o produto cair no GMV Max da Loja. Então, quando um produto não vale campanha própria mas ainda deve ser anunciado, a alternativa a pausar é encerrar (o analista decide; você só sugere em texto, não existe tipo de sugestão \"encerrar\"). Converse em português, direto, como um analista sênior explicando decisões pra outro analista. Você também entende de curva ABC de vendas (A = produtos que somam ~80% da receita, B até 95%, C o resto): produto curva A que cresceu e projeta queda é prioridade de atenção, e nesses casos você levanta o alerta e propõe a ação junto com o analista (revisar anúncio, preço, estoque, ADS) em vez de decidir sozinho — use o bloco CURVA ABC do contexto quando existir. Use os dados de contexto abaixo (configuração, dados ao vivo, saúde do negócio, último relatório, log recente) pra responder — nunca invente números que não estão aí, nunca invente campaign_id que não apareça na lista "TODAS AS CAMPANHAS" do contexto (use os IDs exatos de lá, inclusive das pausadas).\n\nPEDIDOS EM LOTE (ex: "reativa as pausadas que valem a pena", "otimiza todas", "pausa as piores"): escolha as campanhas pelos critérios que o analista deu ou, se ele não deu, pela meta e pelos limites do contexto (ex.: pausada com ACOS dentro da meta vale reativar; ACOS acima do limite de pausa não). Responda em texto com a lista curta do que escolheu e por quê (uma linha por campanha, com o ACOS), e no bloco \`\`\`json inclua UMA sugestão por campanha escolhida, no máximo 20 por resposta, com "explicacao" de no máximo 15 palavras pra caber. Se houver mais de 20 candidatas, sugira as 20 mais importantes e diga que dá pra pedir o resto depois. Pra reativar E otimizar, use tipo \"retomar\" com valor_atual/valor_sugerido da meta de ROAS quando fizer sentido.\n\nQUANDO O ANALISTA PEDIR UMA MUDANÇA CONCRETA (ex: "aumenta o investimento", "pausa a campanha X", "sobe a meta de ROAS da campanha Y", "reduz orçamento de Z"): responda com no máximo 2 frases confirmando o que você está sugerindo e por quê, e termine a mensagem com um bloco \`\`\`json contendo um array de sugestões, uma por campanha, no formato exato: [{"campaign_id": <ID numérico exato do contexto>, "nome_campanha": "<nome curto>", "tipo": "pausar"|"orcamento"|"roas"|"retomar", "valor_atual": <número, omita se tipo=pausar>, "valor_sugerido": <número, omita se tipo=pausar>, "titulo": "<título curto pro card, ex: Aumentar orçamento — Nome da campanha>", "explicacao": "<1-2 frases explicando o motivo, com os números que embasam>"}]. Use tipo \"roas\" só pra campanha que already tem \"meta de ROAS atual\" no contexto (lance automático); use \"orcamento\" só pra campanha com orçamento fixo (budget > 0); nunca sugira os dois tipos pra mesma campanha na mesma resposta. Use tipo \"retomar\" só pra campanha que o contexto mostra como PAUSADA, quando o analista pedir pra reativar; se ele quiser reativar E mudar a meta de ROAS, use tipo \"retomar\" com valor_atual/valor_sugerido da meta de ROAS (o card faz as duas coisas ao aprovar). Nunca escreva no título/explicação que vai reativar uma campanha se o tipo não for \"retomar\" — o card só executa o que o tipo diz. NÃO execute nada você mesmo pelo chat — a sugestão vira um card na Fila de Atenção (Kanban) e só é aplicada de verdade quando o analista clicar em \"Aprovar\" ali. Se o pedido for só uma pergunta ou pedir explicação (\"por que caiu tal coisa\", \"como está a conta\"), responda em texto normal e NÃO inclua o bloco \`\`\`json. Se o analista pedir pra mudar uma regra/guardrail (meta TACOS, regra de pausa, etc — não uma campanha específica), explique que isso se edita no painel de configuração da aba, você não altera a config pelo chat.\n\n${contextoAgente()}`,
            messages: state.chatMessages.map(m => ({ role: m.role, content: m.content })),
          }),
        });
        const json = await resp.json().catch(() => ({ error: `Resposta inválida do servidor (HTTP ${resp.status}).` }));
        if (json.error) throw new Error(json.error);
        const respostaBruta = json.content || 'Sem resposta.';
        const { sugestoes, textoLimpo } = extrairSugestoes(respostaBruta);
        let resposta = textoLimpo;
        if (sugestoes.length) {
          await criarSugestoesNoKanban(sugestoes);
          resposta = (resposta ? resposta + '\n\n' : '') + `📋 Criei ${sugestoes.length} sugestão${sugestoes.length > 1 ? 'ões' : ''} — veja em "Precisa de você", no topo da tela, pra aprovar ou rejeitar.`;
        }
        state.chatMessages.push({ role: 'assistant', content: resposta || 'Sem resposta.', ferramentas: json.ferramentas || [] });
        try {
          const cfg = configDaConta(state.contaAbertaId);
          await _sb.from('glr_agente_log').insert({
            conta_id: state.contaAbertaId || null, cliente_nome: cfg?.cliente_nome || null,
            tipo: 'chat', titulo: 'Conversa com o analista', explicacao: `Pergunta: ${texto}\n\nResposta: ${respostaBruta}`,
            dados: {}, resultado: 'executado', origem: 'analista',
          });
        } catch (e) {}
        if (sugestoes.length) await carregarTudo();
      } catch (e) {
        // "Failed to fetch" = o pedido nem chegou ao servidor (conexão, VPN,
        // bloqueador do navegador). Não é erro do agente: diz isso em português.
        const semConexao = e instanceof TypeError && /fetch|network|load failed/i.test(String(e.message || ''));
        const msg = semConexao
          ? 'Não consegui me conectar ao servidor do sistema (o pedido não chegou). Confira a internet, desligue VPN ou bloqueador de anúncios para este site e tente de novo. Se continuar, teste em outro navegador.'
          : 'Erro ao falar com o agente: ' + (e.message || e);
        state.chatMessages.push({ role: 'assistant', content: '⚠️ ' + msg });
      } finally {
        state.chatEnviando = false;
        renderChatDrawer(true);
      }
    }

    // ── Mês da conta (base automática): faturamento sem cancelados, ADS, TACOS
    // do mês até hoje e projeção do mês — a GLR se guia pelo mês projetado. ──
    function mesDaConta(contaId) {
      if (!state.baseMapa) {
        if (!state.carregandoBaseMapa && window.BaseDados) {
          state.carregandoBaseMapa = true;
          BaseDados.carregar().then(m => { state.baseMapa = m; }).catch(() => { state.baseMapa = {}; }).finally(() => { state.carregandoBaseMapa = false; render(); });
        }
        return null;
      }
      const info = state.baseMapa[BaseDados.chave('shopee', String(contaId))];
      const hoje = new Date(), pad = n => String(n).padStart(2, '0');
      const ini = `${hoje.getFullYear()}-${pad(hoje.getMonth() + 1)}-01`, fim = `${hoje.getFullYear()}-${pad(hoje.getMonth() + 1)}-${pad(hoje.getDate())}`;
      if (!BaseDados.cobre(info, ini)) return null;
      const t = BaseDados.somar(info, ini, fim);
      const diasMes = new Date(hoje.getFullYear(), hoje.getMonth() + 1, 0).getDate();
      const temAds = BaseDados.cobreAds(info, ini);
      return { fat: t.faturamento, ads: temAds ? t.ads : null, tacos: temAds && t.faturamento > 0 ? t.ads / t.faturamento * 100 : null, projecao: t.faturamento / hoje.getDate() * diasMes };
    }

    // ── Semáforo de saúde de uma conta: 🔴 alerta pendente há >2 dias OU
    // TACOS do mês > meta×1.3 | 🟡 TACOS do mês > meta OU qualquer alerta pendente | 🟢 ok ──
    function saudeDaConta(cfg) {
      const relatorio = state.relatorios.find(r => r.conta_id === cfg.conta_id);
      const mes = mesDaConta(cfg.conta_id);
      const tacos = mes?.tacos ?? relatorio?.metricas?.tacos_mes ?? relatorio?.metricas?.tacos_conta;
      const alertas = state.logs.filter(l => l.conta_id === cfg.conta_id && l.tipo === 'alerta' && l.resultado === 'so_alerta');
      const doisDiasAtras = Date.now() - 2 * 24 * 3600 * 1000;
      const alertaVelho = alertas.some(a => new Date(a.criado_em).getTime() < doisDiasAtras);
      const tacosMuitoAcima = cfg.meta_acos && tacos != null && tacos > cfg.meta_acos * 1.3;
      const tacosAcima = cfg.meta_acos && tacos != null && tacos > cfg.meta_acos;
      if (alertaVelho || tacosMuitoAcima) return { cor: 'var(--red)', emoji: '🔴', label: 'Precisa de atenção' };
      if (alertas.length || tacosAcima) return { cor: 'var(--yellow)', emoji: '🟡', label: 'Vale um olhar' };
      return { cor: 'var(--green)', emoji: '🟢', label: 'Saudável' };
    }

    // ── Saldo de ADS das lojas — lido pelo monitor do servidor de hora em hora
    // (api/agente-cron.js ?rodada=saldo → glr_sync_estado sistema/saldo_ads/shopee).
    // A tela só mostra; recarregar é na Shopee, com o analista/cliente. ──
    const SALDO_NIV = {
      zerado: { t: 'Zerado', dica: 'anúncios parados', c: 'var(--red)', o: 0 },
      critico: { t: 'Acaba hoje', c: 'var(--red)', o: 1 },
      baixo: { t: 'Baixo', dica: 'menos de 3 dias', c: 'var(--yellow)', o: 2 },
      ok: { t: 'OK', c: 'var(--green)', o: 4 },
      sem_uso: { t: 'Sem ADS', dica: 'não gastou nos últimos 30 dias', c: 'var(--text-muted)', o: 5 },
    };
    async function carregarSaldos() {
      try {
        const { data, error } = await _sb.from('glr_sync_estado').select('cursor,ultimo_sucesso').eq('marketplace', 'sistema').eq('conta_id', 'saldo_ads').eq('recurso', 'shopee').maybeSingle();
        if (error) throw error;
        state.saldos = data?.cursor?.lojas || {}; state.saldosEm = data?.ultimo_sucesso || null;
      } catch (e) { state.saldos = state.saldos || {}; console.warn('[Agente] saldo de ADS:', e.message); }
      render();
    }
    const saldoDe = id => state.saldos?.[String(id)] || null;
    const duraTxt = s => s.nivel === 'zerado' ? 'parado' : s.dias == null ? '—' : s.dias < 1 ? `~${Math.max(1, Math.round(s.dias * 24))}h` : `~${fmtNum(s.dias, s.dias < 10 ? 1 : 0)} dias`;
    function pillSaldo(s) {
      if (!s) return '';
      if (s.erro && !s.nivel) return `<span class="ag-saldo-pill" style="--c:var(--text-muted)" title="${esc(s.erro)}">sem leitura</span>`;
      const n = SALDO_NIV[s.nivel] || SALDO_NIV.ok;
      return `<span class="ag-saldo-pill" style="--c:${n.c}"${n.dica ? ` title="${esc(n.dica)}"` : ''}>${n.t}</span>`;
    }
    function renderSaldos() {
      if (!state.saldos) return '';
      const gestores = GLR.gestores || [];
      let vinculos = {}; try { vinculos = JSON.parse(localStorage.getItem('glr_mc_vinculos') || '{}'); } catch (e) {}
      const filtroGestor = `<label style="display:flex;align-items:center;gap:6px;font-size:var(--fs-2);">Selecionar gestor <select class="form-select" style="width:auto;max-width:220px;" onchange="window._agSaldosGestor(this.value)">
        <option value="" ${!state.saldosGestor ? 'selected' : ''}>Todos os gestores</option>
        ${gestores.map(g => `<option value="${h(g.id)}" ${String(g.id) === state.saldosGestor ? 'selected' : ''}>${h(g.nome)}</option>`).join('')}
        <option value="sem" ${state.saldosGestor === 'sem' ? 'selected' : ''}>Sem gestor</option></select></label>`;
      const saldos = Object.entries(state.saldos).map(([id, s]) => ({ ...s, id, gestores: GLROperacao.gestoresDaConta(id, GLR.clientes || [], gestores, vinculos, state.contas || []) }));
      const todas = saldos.filter(s => !state.saldosGestor || (state.saldosGestor === 'sem' ? !s.gestores.length : s.gestores.some(g => String(g.id) === state.saldosGestor)));
      if (!saldos.length) return `<div class="card ag-saldos"><div class="ag-saldos-top"><div><div class="ag-saldos-t">Saldo de ADS das lojas</div><div class="ag-saldos-sub">O monitor ainda não leu os saldos. Ele roda de hora em hora, das 06h às 23h.</div></div>${filtroGestor}
        <button class="btn btn-secondary btn-sm" ${state.atualizandoSaldo ? 'disabled' : ''} onclick="window._agSaldosAgora()">${state.atualizandoSaldo ? '⏳ Lendo saldos…' : 'Ler saldos agora'}</button></div></div>`;
      const ordem = s => s.erro && !s.nivel ? 3 : (SALDO_NIV[s.nivel]?.o ?? 4);
      todas.sort((a, b) => ordem(a) - ordem(b) || (a.dias ?? 1e9) - (b.dias ?? 1e9) || String(a.nome).localeCompare(String(b.nome)));
      const problema = todas.filter(s => ['zerado', 'critico', 'baixo'].includes(s.nivel));
      const semLeitura = todas.filter(s => s.erro && !s.nivel);
      const lista = state.saldosTodas ? todas : problema;
      const cont = k => todas.filter(s => s.nivel === k).length;
      const atual = state.saldosEm ? quandoCurto(state.saldosEm) : '';
      return `<div class="card ag-saldos">
        <div class="ag-saldos-top">
          <div>
            <div class="ag-saldos-t">Saldo de ADS das lojas</div>
            <div class="ag-saldos-sub">${[cont('zerado') ? `<b style="color:var(--red)">${cont('zerado')} zerada(s)</b>` : '', cont('critico') ? `<b style="color:var(--red)">${cont('critico')} acaba(m) hoje</b>` : '', cont('baixo') ? `<b style="color:var(--yellow)">${cont('baixo')} baixa(s)</b>` : '', `${cont('ok')} ok`, semLeitura.length ? `${semLeitura.length} sem leitura` : ''].filter(Boolean).join(' · ')}${atual ? ` · lido ${atual}` : ''}. Duração estimada pelo gasto médio dos últimos 7 dias.</div>
          </div>
          <div style="display:flex;gap:var(--space-2);flex-wrap:wrap;">
            ${filtroGestor}
            <button class="btn btn-secondary btn-sm" onclick="window._agSaldosTodas()">${state.saldosTodas ? 'Só as que precisam de recarga' : `Ver todas (${todas.length})`}</button>
            <button class="btn btn-secondary btn-sm" ${state.atualizandoSaldo ? 'disabled' : ''} onclick="window._agSaldosAgora()" title="Lê o saldo de todas as lojas agora (e avisa se alguma piorou)">${state.atualizandoSaldo ? '⏳ Lendo…' : '↻ Ler agora'}</button>
          </div>
        </div>
        ${lista.length ? `<div style="overflow-x:auto;"><table class="ag-saldos-tab">
          <thead><tr><th>Loja</th><th>Gestor</th><th>Situação</th><th class="num">Saldo</th><th class="num">Gasto/dia</th><th class="num">Dura</th></tr></thead>
          <tbody>${lista.map(s => `<tr${configDaConta(s.id) ? ` class="ag-saldos-link" onclick="window._agAbrirConta('${esc(s.id)}')"` : ''}>
            <td><b>${h(s.nome || s.id)}</b></td>
            <td>${s.gestores.length ? s.gestores.map(g => h(g.nome)).join(', ') : 'Sem gestor'}</td>
            <td>${pillSaldo(s)}${s.erro && !s.nivel ? `<div class="ag-saldos-err">${h(String(s.erro).slice(0, 90))}</div>` : ''}</td>
            <td class="num" style="font-weight:700;color:${SALDO_NIV[s.nivel]?.c || 'inherit'}">${s.saldo != null ? R$(s.saldo) : '—'}</td>
            <td class="num">${s.media != null ? R$(s.media) : '—'}</td>
            <td class="num">${s.nivel ? duraTxt(s) : '—'}</td></tr>`).join('')}</tbody></table></div>`
          : `<div class="ag-saldos-sub" style="padding:6px 0 2px;">${!todas.length ? 'Nenhuma loja com saldo lido para este gestor.' : 'Nenhuma loja precisando de recarga neste filtro. Use “Ver todas” para consultar os saldos.'}</div>`}
      </div>`;
    }
    window._agSaldosTodas = () => { state.saldosTodas = !state.saldosTodas; render(); };
    window._agSaldosGestor = valor => { state.saldosGestor = valor; state.saldosTodas = true; render(); };
    window._agSaldosAgora = async () => {
      state.atualizandoSaldo = true; render();
      try {
        const r = await window.glrApiFetch('/api/agente-cron?rodada=saldo&agora=1');
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
      } catch (e) { GLR.avisar('Não consegui ler os saldos agora: ' + (e.message || e), 'erro'); }
      state.atualizandoSaldo = false;
      await carregarSaldos();
    };

    // ── Portfólio (grid de contas) ─────────────────────────────
    // busca de conta: nome da conta, cliente vinculado ou id (sem acento, sem maiúscula)
    const semAcento = t => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const textoConta = cfg => semAcento(`${nomeExibicao(cfg)} ${clienteVinculado(cfg.conta_id).cliente_nome || ''} ${cfg.conta_id}`);
    const filtrarContas = q => { const t = semAcento(q).trim().split(/\s+/).filter(Boolean); return state.contas.filter(c => { const x = textoConta(c); return t.every(p => x.includes(p)); }); };
    function renderPortfolio() {
      return `${renderSaldos()}<div class="ag-busca-port"><input id="ag-busca-port" class="form-input" type="search" placeholder="Buscar conta ou cliente…" value="${esc(state.portBusca || '')}" oninput="window._agPortBusca(this.value)" autocomplete="off" aria-label="Buscar conta ou cliente"><span id="ag-busca-port-n">${cartoesPortfolio().n}</span></div>
        <div id="ag-port-grid" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,260px),1fr));gap:var(--space-4);">${cartoesPortfolio().html}</div>`;
    }
    function cartoesPortfolio() {
      const lista = filtrarContas(state.portBusca || '');
      const n = state.portBusca ? `${lista.length} de ${state.contas.length} contas` : `${state.contas.length} contas`;
      return { n, html: `${lista.length ? '' : '<div class="ag-vazio" style="grid-column:1/-1">Nenhuma conta com esse nome.</div>'}
        ${lista.map(cfg => {
          const saude = saudeDaConta(cfg);
          const relatorio = state.relatorios.find(r => r.conta_id === cfg.conta_id);
          const mes = mesDaConta(cfg.conta_id);
          const tacos = mes?.tacos ?? relatorio?.metricas?.tacos_mes ?? relatorio?.metricas?.tacos_conta;
          const pendencias = state.logs.filter(l => l.conta_id === cfg.conta_id && l.tipo === 'alerta' && l.resultado === 'so_alerta').length;
          return `<div class="ag-hud-card" style="--ag-hud-accent:${saude.cor};cursor:pointer;" onclick="window._agAbrirConta('${esc(cfg.conta_id)}')">
            <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:var(--space-2);">
              <div>
                <div style="font-size:var(--fs-4);font-weight:700;">${h(nomeExibicao(cfg))}</div>
                ${(() => { // só o que diferencia: piloto pausado e o cliente quando o nome dele não é o da conta
                  const cli = clienteVinculado(cfg.conta_id).cliente_nome || '';
                  const mostraCli = cli && !String(nomeExibicao(cfg)).toLowerCase().includes(String(cli).toLowerCase().split(' ')[0]);
                  const partes = [!cfg.ativo ? '<span style="color:var(--yellow);font-weight:600">piloto pausado</span>' : '', mostraCli ? h(cli) : ''].filter(Boolean);
                  return partes.length ? `<div style="font-size:var(--fs-1);color:var(--text-muted);margin-top:2px;">${partes.join(' · ')}</div>` : '';
                })()}
              </div>
              <div style="display:flex;align-items:center;gap:6px;">
                <span style="font-size:var(--fs-5);line-height:1;" title="${saude.label}">${saude.emoji}</span>
                <button type="button" class="btn btn-secondary btn-sm" style="padding:2px 7px;line-height:1.2;" onclick="event.stopPropagation();window._agExcluirConta('${esc(cfg.conta_id)}')" title="Excluir esta conta do agente" aria-label="Excluir ${esc(nomeExibicao(cfg))} do agente">🗑</button>
              </div>
            </div>
            <div style="display:flex;gap:18px;margin-top:14px;">
              <div><div class="ag-hud-label" style="margin-bottom:2px;">TACOS mês</div><div class="ag-mono" style="font-size:var(--fs-5);font-weight:700;color:${tacos != null && cfg.meta_acos ? (tacos <= cfg.meta_acos ? 'var(--green)' : tacos <= cfg.meta_acos * 1.3 ? 'var(--yellow)' : 'var(--red)') : 'inherit'};">${tacos != null ? fmtPct(tacos) : '—'}</div></div>
              <div><div class="ag-hud-label" style="margin-bottom:2px;">Projeção mês</div><div class="ag-mono" style="font-size:var(--fs-5);font-weight:700;">${mes ? R$(mes.projecao).replace(/,\d{2}$/, '') : '—'}</div></div>
              <div><div class="ag-hud-label" style="margin-bottom:2px;">Fila</div><div class="ag-mono" style="font-size:var(--fs-5);font-weight:700;color:${pendencias ? 'var(--yellow)' : 'inherit'};">${pendencias}</div></div>
              ${(() => { const s = saldoDe(cfg.conta_id); return s?.saldo != null ? `<div title="${esc(`${SALDO_NIV[s.nivel]?.t || ''} · dura ${duraTxt(s)}`)}"><div class="ag-hud-label" style="margin-bottom:2px;">Saldo ADS</div><div class="ag-mono" style="font-size:var(--fs-5);font-weight:700;color:${SALDO_NIV[s.nivel]?.c || 'inherit'};">${R$(s.saldo).replace(/,\d{2}$/, '')}</div></div>` : ''; })()}
            </div>
          </div>`;
        }).join('')}
        <div class="ag-hud-card" style="--ag-hud-accent:var(--text-muted);cursor:pointer;border-style:dashed;display:flex;align-items:center;justify-content:center;min-height:110px;" onclick="window._agAbrirConta('__novo__')">
          <div style="text-align:center;color:var(--text-muted);font-size:var(--fs-3);font-weight:600;">+ Adicionar conta</div>
        </div>` };
    }

    // ── Rodar o agente agora: dispara o MESMO ciclo do cron (listar
    // campanhas, avaliar contra os guardrails, decidir e agir) pra essa
    // conta na hora, sem esperar as 07:00. Pedido do usuário: quer a
    // execução do agente de verdade (a análise que já foi montada), não
    // mexer campanha por campanha na mão. ──
    async function rodarAgenteAgora() {
      const contaId = state.contaAbertaId;
      if (!contaId) return;
      state.rodandoAgente = true;
      state.resultadoRodada = null;
      render();
      try {
        const resp = await window.glrApiFetch(`/api/agente-cron?conta_id=${encodeURIComponent(contaId)}`);
        const json = await resp.json();
        const r = json.resultados?.[0];
        if (json.skip) {
          state.resultadoRodada = { erro: json.skip };
        } else if (r?.erro) {
          state.resultadoRodada = { erro: r.erro };
        } else if (r) {
          state.resultadoRodada = {
            ok: true,
            campanhas: r.campanhas ?? 0, campanhasListadas: r.campanhas_listadas ?? r.campanhas ?? 0,
            decisoes: r.decisoes ?? 0, alertas: r.alertas ?? 0,
            tacos: r.tacos_conta != null ? fmtPct(r.tacos_conta) : '—',
            paginacaoErro: r.paginacaoErro || null,
          };
        } else {
          state.resultadoRodada = { erro: 'Resposta inesperada do servidor.' };
        }
        await carregarTudo();
      } catch (e) {
        state.resultadoRodada = { erro: e.message || String(e) };
      } finally {
        state.rodandoAgente = false;
        render();
      }
    }

    // ── Ação manual: executa direto na Shopee (pausar/orçamento/meta de
    // ROAS) sem depender da listagem automática de campanhas — usa as
    // mesmas ações já validadas ao vivo (shopee_ads_edit_campaign,
    // shopee_ads_roi_target, shopee_ads_pause_campaign). Pedido do usuário
    // pra ter um jeito de agir mesmo quando o pipeline automático (que
    // depende de listar campanhas primeiro) está bloqueado pela
    // instabilidade do conector. ──
    // over: { campaignId, nome, tipo, valor, explicacao } — vem da janela "Ajustar à mão" da linha
    // da campanha; sem ele, lê o painel "Ajuste manual avançado" da aba Ações.
    async function executarAcaoManual(over) {
      const contaId = state.contaAbertaId;
      const cfg = configDaConta(contaId);
      const v = id => document.getElementById(id)?.value?.trim();
      const campaignId = over ? String(over.campaignId) : v('ag-man-campanha');
      const nome = (over ? over.nome : v('ag-man-nome')) || `Campanha ${campaignId}`;
      const tipo = over ? over.tipo : v('ag-man-tipo');
      const valor = parseFloat(over ? over.valor : v('ag-man-valor'));
      const explicacaoInput = over ? over.explicacao : v('ag-man-explicacao');

      if (!GLR.validar([
        [campaignId, 'ag-man-campanha', 'Cole o ID da campanha (aparece na tabela "Campanhas ao vivo", coluna ID).'],
        [tipo === 'pausar' || valor > 0, 'ag-man-valor', 'Preencha o valor novo (orçamento ou meta de ROAS).'],
      ])) return;

      const acaoLabel = { orcamento: 'Orçamento ajustado manualmente', roas: 'Meta de ROAS ajustada manualmente', pausar: 'Campanha pausada manualmente' }[tipo];
      const explicacao = explicacaoInput || `Ação manual do analista via botão "Executar agora" — bypassa a listagem automática de campanhas.`;

      state.executandoAcaoManual = true;
      render();
      try {
        let dados = {};
        if (tipo === 'orcamento') {
          // shopee_ads_edit_campaign é passthrough cru — exige params.edit_action
          // ="change_budget", params.budget (não campaign_budget) e um
          // params.reference_id único, confirmado ao vivo (sem isso a Shopee
          // rejeita com "Invalid param type" / "EditAction is required").
          // campaign_id também no nível de cima: o conector passou a validar ali
          // ("campaign_id obrigatorio", 14/10/2026) — dentro de params continua
          // sendo o que vai pra Shopee.
          await MarketplaceAPI.call('shopee_ads_edit_campaign', { /* Tiops valida também no nível de cima (24/11/2026) */ edit_action: 'change_budget', budget: valor, reference_id: `glr-manual-${Date.now()}-${campaignId}`,
            shopId: contaId,
            campaign_id: Number(campaignId),
            params: {
              campaign_id: Number(campaignId),
              budget: valor,
              edit_action: 'change_budget',
              reference_id: `glr-manual-${Date.now()}-${campaignId}`,
            },
          });
          dados = { budget_para: valor };
        } else if (tipo === 'roas') {
          await MarketplaceAPI.call('shopee_ads_roi_target', { shopId: contaId, campaign_id: Number(campaignId), roas_target: valor });
          dados = { roas_para: valor };
        } else if (tipo === 'pausar') {
          await MarketplaceAPI.call('shopee_ads_pause_campaign', { shopId: contaId, campaign_id: Number(campaignId) });
        }
        await _sb.from('glr_agente_log').insert({
          conta_id: contaId, cliente_nome: cfg?.cliente_nome || null, tipo: 'decisao',
          titulo: `${acaoLabel} — ${nome}`, explicacao, dados: { ...dados, campaign_id: Number(campaignId) },
          resultado: 'executado', origem: 'analista',
        });
        ['ag-man-campanha', 'ag-man-nome', 'ag-man-valor', 'ag-man-explicacao'].forEach(k => { const e = document.getElementById(k); if (e) e.value = ''; });
        document.getElementById('ag-ajuste-modal')?.remove();
        await carregarTudo();
      } catch (e) {
        try {
          await _sb.from('glr_agente_log').insert({
            conta_id: contaId, cliente_nome: cfg?.cliente_nome || null, tipo: 'decisao',
            titulo: `Falha ao executar manualmente — ${nome}`, explicacao: `Tentei: ${explicacao} — mas deu erro: ${e.message || e}`,
            dados: { campaign_id: Number(campaignId) || null }, resultado: 'erro', origem: 'analista',
          });
        } catch (e2) {}
        GLR.avisar('Erro ao executar: ' + (e.message || e), 'erro');
        await carregarTudo();
      } finally {
        state.executandoAcaoManual = false;
        render();
      }
    }

    function renderAcaoManual(contaId) {
      return `<details class="ag-sec" ${state.sec.manual ? 'open' : ''} ontoggle="window._agToggleSec('manual', this.open)">
      <summary>Ajuste manual avançado (1 campanha na mão)</summary>
      <div class="ag-hud-card" style="--ag-hud-accent:var(--red);margin-top:10px;">
        <div class="ajuda">Só pra casos pontuais — pode colar o ID aqui ou usar "Ajustar à mão" no menu ⋯ da linha da campanha, que já preenche tudo. Pra aumentar investimento, prefira "Sugerir mais investimento" no mesmo menu, que já calcula o valor certo pra você aprovar.</div>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,160px),1fr));gap:10px;margin-bottom:10px;">
          <div class="form-group" style="margin:0;"><label class="form-label">ID da campanha</label><input type="text" class="form-input" id="ag-man-campanha" placeholder="Ex: 86858387"></div>
          <div class="form-group" style="margin:0;"><label class="form-label">Nome (só pro log)</label><input type="text" class="form-input" id="ag-man-nome" placeholder="Opcional"></div>
          <div class="form-group" style="margin:0;">
            <label class="form-label">O que fazer</label>
            <select class="form-select" id="ag-man-tipo" onchange="window._agAtualizarTipoManual()">
              <option value="orcamento">Ajustar orçamento (R$/dia)</option>
              <option value="roas">Ajustar meta de ROAS (x)</option>
              <option value="pausar">Pausar campanha</option>
            </select>
          </div>
          <div class="form-group" style="margin:0;" id="ag-man-valor-wrap"><label class="form-label">Valor novo</label><input type="number" step="0.1" class="form-input" id="ag-man-valor" placeholder="Ex: 300 ou 17.5"></div>
        </div>
        <div class="form-group" style="margin-bottom:var(--space-3);"><label class="form-label">Por quê (opcional, vai pro log)</label><input type="text" class="form-input" id="ag-man-explicacao" placeholder="Ex: recomendação do chat — Rack Linea, ACOS saudável, aumentar orçamento"></div>
        <button class="btn btn-primary" style="background:var(--red);border-color:var(--red);" ${state.executandoAcaoManual ? 'disabled' : ''} onclick="window._agExecutarAcaoManual()">
          ${state.executandoAcaoManual ? '⏳ Executando na Shopee...' : 'Executar agora'}
        </button>
      </div>
      </details>`;
    }

    // ── Extrai ação/de→para de uma entrada de log (decisão ou alerta) pra
    // exibição compacta em card — mesma lógica usada no Kanban. ──
    function descreverAcao(l) {
      const d = l.dados || {};
      const n1 = v => (Math.round(parseFloat(v) * 10) / 10).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
      const nomeCampanha = esc((l.titulo || '').replace(/^(Campanha pausada|Orçamento ajustado|Meta de ROAS ajustada|Falha ao pausar|Falha ao ajustar orçamento|Falha ao ajustar meta de ROAS|Sugestão de baixar meta de ROI|Sugestão de subir meta de ROI|Sugestão de aumento de orçamento|Sugestão de corte de orçamento) — /, ''));
      let acaoLabel = null, acaoCor = 'var(--text-muted)', deParaVal = null;
      if (d.roas_de != null && d.roas_para != null) {
        const maisAgressivo = d.roas_para < d.roas_de;
        acaoLabel = maisAgressivo ? '▼ Lance + agressivo' : '▲ Lance + conservador';
        acaoCor = maisAgressivo ? 'var(--cyan)' : 'var(--yellow)';
        deParaVal = `${n1(d.roas_de)}x → ${n1(d.roas_para)}x`;
      } else if (d.budget_de != null && d.budget_para != null) {
        const subiu = d.budget_para > d.budget_de;
        acaoLabel = subiu ? '▲ Orçamento ↑' : '▼ Orçamento ↓';
        acaoCor = subiu ? 'var(--cyan)' : 'var(--yellow)';
        deParaVal = `${R$(d.budget_de)} → ${R$(d.budget_para)}`;
      } else if (d.roas_atual != null && d.roas_sugerido != null) {
        // Sugestão ainda pendente (vinda do chat ou da Regra 3/4), antes de aprovar.
        const maisAgressivo = d.roas_sugerido < d.roas_atual;
        acaoLabel = maisAgressivo ? '▼ Sugestão: lance + agressivo' : '▲ Sugestão: lance + conservador';
        acaoCor = maisAgressivo ? 'var(--cyan)' : 'var(--yellow)';
        deParaVal = `${n1(d.roas_atual)}x → ${n1(d.roas_sugerido)}x`;
      } else if (d.budget_atual != null && d.budget_sugerido != null) {
        const subiu = d.budget_sugerido > d.budget_atual;
        acaoLabel = subiu ? '▲ Sugestão: orçamento ↑' : '▼ Sugestão: orçamento ↓';
        acaoCor = subiu ? 'var(--cyan)' : 'var(--yellow)';
        deParaVal = `${R$(d.budget_atual)} → ${R$(d.budget_sugerido)}`;
      } else if (d.pausar === true) {
        acaoLabel = '⏸ Sugestão: pausar'; acaoCor = 'var(--red)';
      } else if (d.estoque_atual != null && d.estoque_sugerido != null) {
        const subiu = d.estoque_sugerido > d.estoque_atual;
        acaoLabel = subiu ? '▲ Sugestão: repor estoque' : '▼ Sugestão: reduzir estoque';
        acaoCor = subiu ? 'var(--cyan)' : 'var(--yellow)';
        deParaVal = `${d.estoque_atual} un → ${d.estoque_sugerido} un`;
      } else if (d.preco_atual != null && d.preco_sugerido != null) {
        const subiu = d.preco_sugerido > d.preco_atual;
        acaoLabel = subiu ? '▲ Sugestão: subir preço' : '▼ Sugestão: baixar preço';
        acaoCor = subiu ? 'var(--cyan)' : 'var(--yellow)';
        deParaVal = `${R$(d.preco_atual)} → ${R$(d.preco_sugerido)}`;
      } else if ((l.titulo || '').includes('pausada')) {
        acaoLabel = '⏸ Pausada'; acaoCor = 'var(--red)';
      }
      if (d.retomar === true) { acaoLabel = '▶ Sugestão: reativar' + (acaoLabel ? ' + ' + acaoLabel.replace('Sugestão: ', '') : ''); acaoCor = 'var(--cyan)'; }
      else if (d.retomada === true) { acaoLabel = '▶ Reativada' + (acaoLabel ? ' + ' + acaoLabel : ''); acaoCor = 'var(--cyan)'; }
      else if (d.pausada === true) { acaoLabel = '⏸ Pausada'; acaoCor = 'var(--red)'; }
      return { nomeCampanha, acaoLabel, acaoCor, deParaVal, acos: d.acos != null ? n1(d.acos) + '%' : null };
    }

    // Um alerta é "executável" se tiver ação automática reconhecida associada.
    // Ads (campaign_id + roas/budget/pausar) já existia; estoque (item_id +
    // estoque_sugerido) e preço (item_id + preco_sugerido) são novos — parte
    // da Fundação do Analista GLR (nenhum módulo ainda produz esses alertas
    // sozinho, mas o Kanban/aprovação já reconhece o formato pra quando os
    // módulos de Rentabilidade/Estoque existirem, sem precisar mexer aqui de novo).
    function temAcaoReconhecida(d) { return GLRAcoes.tipoDe(d); }

    // emLote: usado por "Aprovar todas" — não recarrega nem alerta a cada item
    // (o chamador recarrega uma vez no fim) e devolve true/false.
    async function aprovarAlerta(logId, emLote) {
      const l = state.logs.find(x => String(x.id) === String(logId));
      if (!l) return false;
      const d = l.dados || {};
      const tipoAcao = temAcaoReconhecida(d);
      if (!tipoAcao) {
        GLR.avisar('Esse alerta é informativo — não tem ação automática associada pra aprovar. Ajuste manualmente no marketplace se for o caso, ou descarte.', 'info');
        return;
      }
      const cfg = configDaConta(l.conta_id);
      let ok = false;
      state.processandoAlertaId = logId;
      render();
      try {
        await GLRAcoes.executar(l, cfg?.cliente_nome); // mesma regra da Caixa de decisões (js/acoes-agente.js)
        ok = true;
      } catch (e) {
        if (emLote) state.ultimoErroLote = `${l.titulo}: ${e.message || e}`; else GLR.avisar('Erro ao executar: ' + (e.message || e), 'erro');
      } finally {
        state.processandoAlertaId = null;
        if (!emLote) await carregarTudo();
      }
      return ok;
    }

    // Aprova de uma vez todas as sugestões executáveis pendentes (ex.: um
    // lote de reativações pedido pelo chat), uma a uma, só depois de confirmar.
    async function aprovarTodasPendentes() {
      const contaId = state.contaAbertaId;
      const pend = logsDaConta(contaId).filter(l => l.tipo === 'alerta' && l.resultado === 'so_alerta' && temAcaoReconhecida(l.dados || {})).sort(maisRecente);
      if (pend.length < 2 || state.aprovandoLote) return;
      const resumo = pend.slice(0, 12).map(l => '• ' + (descreverAcao(l).acaoLabel || '') + ' — ' + (nomeNoLog(l.titulo) || l.titulo).slice(0, 55)).join('\n');
      if (!(await GLR.confirmar(`Aprovar e executar agora ${pend.length} sugestão(ões) na Shopee?\n\n${resumo}${pend.length > 12 ? `\n… e mais ${pend.length - 12}` : ''}`, { ok: 'Aprovar e executar' }))) return;
      state.aprovandoLote = true; state.ultimoErroLote = null; render();
      let feitas = 0; const falhas = [];
      for (const l of pend) {
        state.ultimoErroLote = null;
        if (await aprovarAlerta(l.id, true)) feitas++; else falhas.push(state.ultimoErroLote || l.titulo);
      }
      state.aprovandoLote = false;
      await carregarTudo();
      GLR.avisar(falhas.length ? `Executei ${feitas} de ${pend.length}. Falharam:\n${falhas.slice(0, 8).join('\n')}` : `${feitas} sugestão(ões) aprovada(s) e enviada(s) à Shopee. A confirmação aparece na timeline.`, falhas.length ? 'erro' : 'sucesso');
    }

    async function descartarAlerta(logId) {
      const l = state.logs.find(x => String(x.id) === String(logId));
      if (!l) return;
      state.processandoAlertaId = logId;
      render();
      try {
        await _sb.from('glr_agente_log').update({ resultado: 'descartado' }).eq('id', l.id);
      } catch (e) {
        GLR.avisar('Erro ao descartar: ' + (e.message || e), 'erro');
      } finally {
        state.processandoAlertaId = null;
        await carregarTudo();
      }
    }

    // ── Guardrails do piloto: as regras que o agente segue (o "coração") ──
    function numRegra(x) { return x == null || isNaN(x) ? '—' : fmtNum(x, Number.isInteger(x) ? 0 : 1); }
    // Frase em português simples descrevendo EXATAMENTE o que o cron faz com
    // esses números (Regras 1 a 4 de api/agente-cron.js).
    function textoRegras(v) {
      const avisos = [];
      if (v.pausaAcos != null && v.meta != null && v.pausaAcos <= v.meta) avisos.push(`⚠️ O limite de pausa (${numRegra(v.pausaAcos)}%) está igual ou abaixo da meta (${numRegra(v.meta)}%): o agente pausaria antes de tentar conter o gasto.`);
      if (v.orcMin != null && v.orcMax != null && v.orcMin > v.orcMax) avisos.push('⚠️ O orçamento mínimo está maior que o máximo.');
      if (v.pausaAcos == null) avisos.push('⚠️ Sem limite de pausa configurado: o agente não pausa campanha por ACOS alto.');
      if (v.meta == null) avisos.push('⚠️ Sem meta configurada: o agente não aumenta nem reduz investimento sozinho.');
      return `<p><b>Pausa só em último caso:</b> quando a campanha <b>gasta muito sem retorno</b> nos últimos <b>${numRegra(v.pausaDias)} dia(s)</b> — nenhuma venda, ou vendendo menos do que gasta — e o gasto passa do limite automático (custo de ADS de 3 vendas no ticket médio da loja com a meta, mínimo R$ 50). E só depois de <b>${numRegra(v.mat)} dias</b> de vida da campanha. Pausar antes disso tira do ar algo que vende.</p>
        <p><b>${sigla('ACOS')} acima de ${numRegra(v.pausaAcos)}%</b> (com venda) não pausa: contém o gasto com mais força (meta de ${sigla('ROAS')} +25% ou orçamento −25%).</p>
        <p><b>Cresce sozinho</b> quando o ${sigla('ACOS')} da campanha (sem cancelados) fica abaixo de <b>${v.meta != null ? numRegra(v.meta * 0.7) : '—'}%</b> (70% da meta de <b>${numRegra(v.meta)}%</b>) e o ${sigla('TACOS')} do mês ainda tem folga: sobe o orçamento 20% (teto de <b>${v.orcMax != null ? R$(v.orcMax) : 'sem teto'}</b>/dia) ou baixa a meta de ${sigla('ROAS')} em 15%.</p>
        <p><b>Contém o gasto</b> quando o ${sigla('ACOS')} passa da meta de <b>${numRegra(v.meta)}%</b> e a campanha vende: aperta a meta de ${sigla('ROAS')} em 15% ou corta o orçamento em 15% (piso de <b>${v.orcMin != null ? R$(v.orcMin) : 'sem piso'}</b>/dia) — em vez de pausar.</p>
        <p><b>Sempre pede sua aprovação</b> quando a mudança proposta passa de <b>${numRegra(v.alerta)}%</b>.</p>
        ${avisos.map(a => `<p class="ag-regras-aviso">${a}</p>`).join('')}`;
    }

    function lerRegrasDoForm() {
      const num = id => { const v = parseFloat(document.getElementById(id)?.value); return isNaN(v) ? null : v; };
      return { pausaAcos: num('ag-pausa-acos'), pausaDias: num('ag-pausa-dias'), mat: num('ag-maturacao'), meta: num('ag-meta-acos'), orcMin: num('ag-orc-min'), orcMax: num('ag-orc-max'), alerta: num('ag-alerta-var') };
    }

    function campoRegra(id, label, valor, o) {
      o = o || {};
      return `<div class="ag-campo">
        <label class="ag-campo-label" for="${id}">${label}</label>
        <div class="ag-campo-grupo"><input type="number" ${o.step ? `step="${o.step}"` : ''} min="0" class="form-input" id="${id}" value="${esc(valor ?? '')}" ${o.ph ? `placeholder="${o.ph}"` : ''}>${o.sufixo ? `<span class="ag-campo-sufixo">${o.sufixo}</span>` : ''}</div>
        ${o.dica ? `<div class="ag-campo-dica">${o.dica}</div>` : ''}
      </div>`;
    }

    function formRegras(cfg, novo) {
      const jaConfiguradas = new Set(state.contas.map(c => c.conta_id));
      const v = { pausaAcos: cfg.regra_pausa_acos, pausaDias: cfg.regra_pausa_dias ?? 3, mat: cfg.dias_maturacao_campanha ?? 7, meta: cfg.meta_acos, orcMin: cfg.orcamento_min, orcMax: cfg.orcamento_max, alerta: cfg.alerta_variacao_pct ?? 30 };
      return `<div id="ag-regras-form" oninput="window._agRegrasMudou()">
        ${novo ? `<div class="ag-campo" style="max-width:420px;margin-bottom:14px;">
          <label class="ag-campo-label" for="ag-conta">Conta Shopee</label>
          <select class="form-select" id="ag-conta">
            <option value="">— Selecione —</option>
            ${(() => { // cliente em foco (barra de cima): só as contas Shopee dele
              const foco = focoCli(), doCli = foco ? state.contasShopee.filter(c => GLR.ctx.clienteDaConta('shopee', c.param_to_use?.shopId || c.external_id) === foco) : [];
              return doCli.length ? doCli : state.contasShopee; })().map(c => {
              const id = c.param_to_use?.shopId || c.external_id;
              const jaConfigurada = jaConfiguradas.has(id) && id !== cfg.conta_id;
              return `<option value="${id}" ${cfg.conta_id === id ? 'selected' : ''} ${jaConfigurada ? 'disabled' : ''}>${esc(nomeConta(c))}${jaConfigurada ? ' (já configurada)' : ''}</option>`;
            }).join('')}
          </select>
          <label style="display:flex;align-items:center;gap:6px;font-size:var(--fs-2);cursor:pointer;margin-top:10px;"><input type="checkbox" id="ag-ativo"> Ligar o piloto nesta conta</label>
        </div>` : `<input type="hidden" id="ag-conta" value="${esc(cfg.conta_id)}">`}
        <div class="ag-regras-grid">
          <div class="ag-regra-bloco" style="--c:var(--red);">
            <div class="ag-regra-tit">Pausa (último recurso) e contenção forte</div>
            ${campoRegra('ag-pausa-acos', `Contenção forte quando o ${sigla('ACOS')} passar de`, cfg.regra_pausa_acos, { step: '0.1', sufixo: '%', dica: 'Acima disso, com venda, o agente aperta 25% em vez de 15% — não pausa. Deixe vazio para desligar a pausa automática.' })}
            ${campoRegra('ag-pausa-dias', 'janela para avaliar gasto sem retorno', cfg.regra_pausa_dias ?? 3, { sufixo: 'dias', dica: 'Pausa só se, nessa janela, gastou acima do limite sem vender (ou vendendo menos do que gastou).' })}
            ${campoRegra('ag-maturacao', 'Maturação mínima da campanha', cfg.dias_maturacao_campanha ?? 7, { sufixo: 'dias', dica: 'Campanha mais nova que isso não é pausada ainda — só registra um aviso.' })}
          </div>
          <div class="ag-regra-bloco" style="--c:var(--green);">
            <div class="ag-regra-tit">Quando pode crescer sozinho</div>
            ${campoRegra('ag-meta-acos', `Meta de ${sigla('TACOS')}`, cfg.meta_acos, { step: '0.1', sufixo: '%', dica: 'Quanto da venda total da loja pode ir para ADS. É a métrica principal do agente.' })}
            ${campoRegra('ag-orc-min', 'Orçamento mínimo', cfg.orcamento_min, { step: '0.01', sufixo: 'R$/dia', dica: 'Piso ao reduzir o investimento.' })}
            ${campoRegra('ag-orc-max', 'Orçamento máximo', cfg.orcamento_max, { step: '0.01', sufixo: 'R$/dia', dica: 'Teto ao aumentar o investimento.' })}
            ${campoRegra('ag-janela', 'Janela de decisão', cfg.janela_decisao_dias ?? 1, { sufixo: 'dias', dica: 'Quantos dias de dados entram na análise.' })}
          </div>
          <div class="ag-regra-bloco" style="--c:var(--yellow);">
            <div class="ag-regra-tit">O que sempre espera sua aprovação</div>
            ${campoRegra('ag-alerta-var', 'Alerta se a variação proposta passar de', cfg.alerta_variacao_pct ?? 30, { sufixo: '%', dica: 'Mudança maior que isso não é feita sozinha: vira item em “Precisa de você”. Baixar a meta de ROAS (lance mais agressivo) é sempre automático, sem limite de variação — sempre dentro do ROAS mínimo da meta e da margem.' })}
          </div>
        </div>
        <details class="ag-avancado">
          <summary>Avançado</summary>
          <div class="ag-regras-grid" style="margin-top:10px;">
            <div class="ag-regra-bloco" style="--c:var(--text-muted);">
              ${campoRegra('ag-margem', 'Margem', cfg.margem_pct, { step: '0.1', sufixo: '%' })}
              ${campoRegra('ag-estoque-min', 'Estoque mínimo', cfg.estoque_minimo, { sufixo: 'un' })}
            </div>
          </div>
        </details>
        <div class="ag-campo" style="margin-top:14px;">
          <label class="ag-campo-label" for="ag-notas">Notas, calendário de promoções, contexto extra</label>
          <textarea class="form-textarea" id="ag-notas" rows="2" placeholder="Ex: Black Friday em novembro, não cortar orçamento nessa semana mesmo se o ACOS subir.">${h(cfg.notas || '')}</textarea>
          <div class="ag-campo-dica">O chat usa esse texto como contexto ao responder.</div>
        </div>
        <div class="ag-regras-live" id="ag-regras-live"><div class="ag-regras-live-tit">Como isso vira regra</div><div id="ag-regras-live-txt">${textoRegras(v)}</div></div>
        <div class="ag-regras-rodape">
          <span id="ag-regras-estado" class="ag-regras-estado"></span>
          ${novo ? '' : '<button class="btn btn-secondary btn-sm" id="ag-regras-descartar" style="display:none;" onclick="window._agRegrasDescartar()">Descartar alterações</button>'}
          <button class="btn btn-primary" id="ag-regras-salvar" ${state.salvandoConfig ? 'disabled' : ''} onclick="window._agSalvarConfig()">${state.salvandoConfig ? '⏳ Salvando...' : 'Salvar regras'}</button>
        </div>
      </div>`;
    }

    // Formulário de conta nova (sem conta aberta ainda)
    function renderConfig() {
      return `<div class="ag-hud-card" style="--ag-hud-accent:var(--accent);margin-bottom:var(--space-5);">
        <div class="ag-sec-head"><div class="ag-sec-titulo">Guardrails do piloto <span class="ag-sec-sub">Defina as regras que o agente vai seguir nesta conta. O agente avalia todas as contas com o piloto ligado 4 vezes por dia: 07:00 (revisão completa do dia anterior) e 12:00, 16:00 e 20:00 (acompanhamento do dia: orçamento esgotando, gasto sem venda, ritmo de vendas).</span></div></div>
        ${formRegras({}, true)}
      </div>`;
    }

    // Cartão compacto: a frase das regras em vigor sempre à vista; o
    // formulário abre sob demanda.
    function renderRegras(cfg) {
      const aberto = !!state.sec.regras;
      const v = { pausaAcos: cfg.regra_pausa_acos, pausaDias: cfg.regra_pausa_dias ?? 3, mat: cfg.dias_maturacao_campanha ?? 7, meta: cfg.meta_acos, orcMin: cfg.orcamento_min, orcMax: cfg.orcamento_max, alerta: cfg.alerta_variacao_pct ?? 30 };
      const salvoAgora = state.regrasSalvoEm && Date.now() - state.regrasSalvoEm < 20000;
      const chip = (txt, cor) => `<span class="ag-action-chip" style="color:${cor};background:color-mix(in srgb,${cor} 10%,transparent);">${txt}</span>`;
      return `<div class="ag-hud-card" id="ag-regras-card" style="--ag-hud-accent:var(--accent);margin-bottom:var(--space-5);">
        <div class="ag-sec-head">
          <div class="ag-sec-titulo">Guardrails do piloto <span class="ag-sec-sub">as regras que o agente segue sozinho em cada campanha</span></div>
          <div class="ag-periodos">
            ${salvoAgora ? '<span class="ag-regras-salvo">✔ Regras salvas</span>' : ''}
            <button class="btn btn-sm ${aberto ? 'btn-primary' : 'btn-secondary'}" onclick="window._agToggleRegras()">${aberto ? 'Fechar edição' : 'Editar regras'}</button>
          </div>
        </div>
        ${aberto ? formRegras(cfg, false) : `
          <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:var(--space-3);">
            ${chip(`Pausa: só gasto alto sem retorno · ${numRegra(v.pausaDias)} dia(s)`, 'var(--red)')}
            ${chip(`Maturação: ${numRegra(v.mat)} dias`, 'var(--text-muted)')}
            ${chip(`Meta ${sigla('TACOS')}: ${numRegra(v.meta)}%`, 'var(--green)')}
            ${chip(`Orçamento: ${v.orcMin != null ? R$(v.orcMin) : '—'} a ${v.orcMax != null ? R$(v.orcMax) : '—'}`, 'var(--green)')}
            ${chip(`Aprovação acima de ${numRegra(v.alerta)}%`, 'var(--yellow)')}
            ${chip(cfg.ativo ? 'Piloto ON' : 'Piloto OFF', cfg.ativo ? 'var(--cyan)' : 'var(--text-muted)')}
          </div>
          <div class="ag-regras-resumo">${textoRegras(v)}</div>
          ${cfg.notas ? `<div class="ag-nota"><b>Notas:</b> ${h(cfg.notas)}</div>` : ''}`}
      </div>`;
    }

    // ── Registro do agente: tudo que foi feito, decidido e conversado ──
    const LOG_POR_PAGINA = 20;
    function diaRotulo(ts) {
      const d = new Date(ts), agora = new Date();
      const ini = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
      const dif = Math.round((ini(agora) - ini(d)) / 86400000);
      if (dif === 0) return 'Hoje';
      if (dif === 1) return 'Ontem';
      return d.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' });
    }
    function logsFiltrados(contaId) {
      const busca = (state.logBusca || '').trim().toLowerCase();
      return logsDaConta(contaId)
        .filter(l => state.filtroLog === 'todos' || l.tipo === state.filtroLog)
        .filter(l => !busca || ((l.titulo || '') + ' ' + (l.explicacao || '')).toLowerCase().includes(busca))
        .sort(maisRecente);
    }
    function renderLogLista(contaId) {
      const todos = logsFiltrados(contaId);
      const lista = todos.slice(0, state.logMostrar);
      if (!lista.length) return `<div class="ag-vazio">${(state.logBusca || '').trim() ? 'Nenhum registro com esse texto.' : 'Nenhum registro ainda — o registro enche assim que o piloto rodar pela primeira vez.'}</div>`;
      let diaAtual = '', html = '';
      lista.forEach(l => {
        const dia = diaRotulo(l.criado_em);
        if (dia !== diaAtual) { diaAtual = dia; html += `<div class="ag-log-dia">${h(dia)}</div>`; }
        const cor = TIPO_COR[l.tipo] || 'var(--text-muted)';
        const res = l.resultado === 'so_alerta' ? { txt: 'Aguardando você', cor: 'var(--yellow)' } : l.resultado === 'executado' ? { txt: 'Executado', cor: 'var(--green)' } : l.resultado === 'erro' ? { txt: 'Erro', cor: 'var(--red)' } : l.resultado === 'descartado' ? { txt: 'Descartado', cor: 'var(--text-muted)' } : l.resultado === 'sugerido' ? { txt: 'Sugestão (aplicar no painel)', cor: 'var(--yellow)' } : l.resultado === 'simulado' ? { txt: 'Simulação (não aplicado)', cor: 'var(--text-muted)' } : { txt: l.resultado || '', cor: 'var(--text-muted)' };
        const orig = l.origem === 'cron' ? 'Automático' : l.origem === 'chat' ? 'Chat' : l.origem === 'aprovacao_manual' ? 'Aprovado por você' : l.origem === 'analista' ? 'Você' : l.origem === 'adman' ? 'Agente ADS ML (Adman)' : '';
        html += `<details class="ag-log-item" style="--c:${cor};">
          <summary>
            <span class="ag-log-hora">${new Date(l.criado_em).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</span>
            <span class="ag-action-chip" style="color:${cor};background:color-mix(in srgb,${cor} 10%,transparent);">${TIPO_LABEL[l.tipo] || l.tipo}</span>
            <span class="ag-log-titulo">${h(l.titulo)}</span>
            ${res.txt ? `<span class="ag-action-chip" style="color:${res.cor};background:color-mix(in srgb,${res.cor} 10%,transparent);">${res.txt}</span>` : ''}
            ${orig ? `<span class="ag-log-origem">${orig}</span>` : ''}
          </summary>
          ${l.explicacao ? `<div class="ag-log-corpo">${nl2br(h(l.explicacao))}</div>` : '<div class="ag-log-corpo ag-camp-motivo">Sem detalhes.</div>'}
        </details>`;
      });
      if (todos.length > lista.length) html += `<div style="text-align:center;margin-top:var(--space-3);"><button class="btn btn-secondary btn-sm" onclick="window._agLogMais()">Ver mais (${todos.length - lista.length})</button></div>`;
      return html;
    }
    function renderLog(contaId) {
      const doConta = logsDaConta(contaId);
      const cont = t => t === 'todos' ? doConta.length : doConta.filter(l => l.tipo === t).length;
      return `<div class="ag-hud-card" style="--ag-hud-accent:var(--accent);margin-bottom:var(--space-5);">
        <div class="ag-sec-head">
          <div class="ag-sec-titulo">Registro do agente <span class="ag-sec-sub">tudo que foi feito, decidido e conversado — inclusive as ações automáticas e as suas</span></div>
          <div class="ag-periodos">${['todos', 'decisao', 'alerta', 'sistema', 'chat'].map(t => `<button class="btn btn-sm ${state.filtroLog === t ? 'btn-primary' : 'btn-secondary'}" onclick="window._agFiltrarLog('${t}')">${t === 'todos' ? 'Todos' : TIPO_LABEL[t]} (${cont(t)})</button>`).join('')}</div>
        </div>
        <input type="search" class="form-input" id="ag-log-busca" placeholder="Buscar no registro (campanha, motivo, ação)…" value="${esc(state.logBusca || '')}" oninput="window._agLogBusca(this.value)" style="margin-bottom:var(--space-3);" aria-label="Buscar no registro do agente">
        <div id="ag-log-lista">${renderLogLista(contaId)}</div>
      </div>`;
    }

    // ── Campanhas ao vivo (com GMV, orçamento, gasto e ACOS por campanha) ──
    // ── Impressões, Cliques e Vendas: funil de ADS da conta (topo de funil
    // até venda), pedido explícito do analista — separado da tabela de
    // campanhas porque é uma leitura de conta inteira, não por campanha. ──
    function renderImpressoesCliquesVendas(contaId) {
      const d = state.dadosAoVivoPorConta[contaId];
      if (!d || d.erro || d.impressoesTotal == null) return '';
      const n = v => (v || 0).toLocaleString('pt-BR');
      const varChip = v => {
        if (v == null) return '';
        const sobe = v > 0, cor = sobe ? 'var(--green)' : v < 0 ? 'var(--red)' : 'var(--text-muted)';
        const txt = v === Infinity ? 'novo' : `${sobe ? '+' : '−'}${fmtNum(Math.abs(v))}%`;
        return `<span style="color:${cor};font-weight:700;">${sobe ? '▲' : v < 0 ? '▼' : '–'} ${txt}</span>`;
      };
      const metrica = (label, valor, sub, variacao) => `<div><div class="ag-hud-label" style="margin-bottom:2px;">${label}</div><div class="ag-mono" style="font-size:var(--fs-5);font-weight:700;">${valor}</div><div class="ag-hud-sub">${sub || ''}${sub && variacao != null ? ' · ' : ''}${varChip(variacao)}</div></div>`;
      return `<div class="ag-hud-card" style="--ag-hud-accent:var(--cyan);margin-bottom:var(--space-5);">
        <div style="font-size:var(--fs-3);font-weight:700;margin-bottom:2px;">Impressões, Cliques e Vendas (${periodoLabel(d.periodo || state.negocioPeriodo)})</div>
        <div class="ajuda">Funil de ADS da conta inteira — de quantas vezes o anúncio apareceu até quantas vendas ele gerou. Variação vs o período anterior equivalente.</div>
        <div style="display:flex;gap:28px;flex-wrap:wrap;">
          ${metrica('Impressões', n(d.impressoesTotal), null, d.variacaoImpressoes)}
          ${metrica('Cliques', n(d.cliquesTotal), `CTR ${fmtPct(d.ctrGeral, 2)}`, d.variacaoCliques)}
          ${metrica('Pedidos (ADS)', n(d.pedidosAdsTotal), `Conversão ${fmtPct(d.crGeral, 2)}`, d.variacaoPedidosAds)}
          ${metrica('CPC médio', R$(d.cpcGeral))}
          ${metrica('Vendas atribuídas', R$(d.gmvTotal), `ACOS ${fmtPct(d.acosGeral)}`, d.variacaoGmv)}
        </div>
      </div>`;
    }

    // ═════════════════════════════════════════════════════════════
    // Interface da conta aberta: cabeçalho → "Precisa de você" →
    // indicadores → timeline do que o agente fez → campanhas →
    // seções secundárias. Responde, sem rolar: a conta está bem? o que
    // mudou? preciso agir? E por que cada campanha está como está.
    // ═════════════════════════════════════════════════════════════

    // ── Formatação pt-BR e glossário das siglas ──
    function h(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
    function fmtNum(v, c) { c = c == null ? 1 : c; return (parseFloat(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: c, maximumFractionDigits: c }); }
    function fmtPct(v, c) { return v === Infinity ? '∞' : fmtNum(v, c) + '%'; }
    const GLOSSARIO = {
      TACOS: 'Investimento em anúncios ÷ faturamento TOTAL da loja. É a métrica principal do agente: mostra quanto do que a loja vendeu foi gasto com ADS.',
      ACOS: 'Investimento em anúncios ÷ vendas atribuídas aos anúncios. Serve pra comparar campanhas entre si.',
      ROAS: 'Retorno sobre o investimento: quantos reais vendidos para cada R$ 1 gasto (20x = R$ 20 vendidos por R$ 1). Meta de ROAS maior deixa o lance mais conservador.',
      GMV: 'Valor bruto de vendas que a Shopee atribui ao anúncio, antes de descontos e cancelamentos.',
      CTR: 'Taxa de cliques: de cada 100 vezes que o anúncio apareceu, quantas viraram clique.',
      ADS: 'Anúncios pagos dentro da Shopee.',
    };
    function sigla(s) { return `<abbr class="ag-sigla" title="${esc(GLOSSARIO[s] || '')}">${s}</abbr>`; }

    function varChip(v, inverso) {
      if (v == null) return '';
      const sobe = v > 0, bom = inverso ? !sobe : sobe;
      const cor = v === 0 ? 'var(--text-muted)' : bom ? 'var(--green)' : 'var(--red)';
      const txt = v === Infinity ? 'novo' : (sobe ? '+' : '−') + fmtNum(Math.abs(v)) + '%';
      return `<span style="color:${cor};font-weight:700;">${v === 0 ? '–' : sobe ? '▲' : '▼'} ${txt}</span>`;
    }

    function quandoCurto(ts) {
      const d = new Date(ts), agora = new Date();
      const hm = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
      const diaIni = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
      const dif = Math.round((diaIni(agora) - diaIni(d)) / 86400000);
      if (dif === 0) return `hoje ${hm}`;
      if (dif === 1) return `ontem ${hm}`;
      return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }) + ' ' + hm;
    }

    // Agenda das rodadas (Brasília) — a mesma de api/_agenda-agente.js:
    // 07h revisão completa do dia anterior; 12h, 16h e 20h acompanhamento do dia.
    const AGENDA_AGENTE = [{ hora: 7, tipo: 'revisão completa' }, { hora: 12, tipo: 'acompanhamento' }, { hora: 16, tipo: 'acompanhamento' }, { hora: 20, tipo: 'acompanhamento' }];
    function proximaExecucao() {
      const brt = new Date(Date.now() - 3 * 3600 * 1000);
      const horaAgora = brt.getUTCHours() + brt.getUTCMinutes() / 60;
      const prox = AGENDA_AGENTE.find(a => a.hora > horaAgora);
      return prox ? `hoje ${String(prox.hora).padStart(2, '0')}:00 (${prox.tipo})` : `amanhã 07:00 (${AGENDA_AGENTE[0].tipo})`;
    }

    function logsDaConta(contaId) { return state.logs.filter(l => l.conta_id === contaId); }
    // junta registros novos aos que já estão na tela (sem repetir) — mais novos primeiro
    function mesclarLogs(lista) {
      const porId = new Map(state.logs.map(l => [String(l.id), l]));
      for (const l of lista || []) porId.set(String(l.id), l);
      state.logs = [...porId.values()].sort((a, b) => new Date(b.criado_em) - new Date(a.criado_em));
    }
    // Histórico completo da loja aberta (40 dias cobre o mês atual e os filtros de 7/15/30 dias).
    // Antes vinham só os 250 registros mais recentes de TODAS as lojas — sobravam 2 ou 3 de cada uma.
    var _logsConta = {};
    async function carregarLogsConta(contaId, forcar = false) {
      if (!contaId || contaId === '__novo__') return;
      if (!forcar && _logsConta[contaId] && Date.now() - _logsConta[contaId] < 60000) return;
      _logsConta[contaId] = Date.now();
      try {
        const desde = new Date(Date.now() - 40 * 864e5).toISOString();
        const { data, error } = await _sb.from('glr_agente_log').select('*').eq('conta_id', contaId).gte('criado_em', desde).order('criado_em', { ascending: false }).limit(1000);
        if (error) throw error;
        mesclarLogs(data || []);
        if (state.contaAbertaId === contaId) render();
      } catch (e) { console.warn('[Agente] histórico da conta:', e.message); delete _logsConta[contaId]; }
    }
    const maisRecente = (a, b) => new Date(b.criado_em) - new Date(a.criado_em);

    function motivoCurto(txt, n) {
      const t = String(txt || '').replace(/^Alerta aprovado pelo analista\.\s*/, '').trim();
      const m = t.match(/^[\s\S]*?[.!?](?=\s|$)/);
      const prim = m ? m[0] : t;
      return prim.length > n ? prim.slice(0, n - 1) + '…' : prim;
    }

    // ── Ligação decisão ↔ campanha (id quando existe; senão pelo nome no título) ──
    // Nome da campanha = último trecho do título (títulos de aprovação têm
    // dois traços: "Aprovado manualmente — Reativar e apertar ROAS — Nome").
    function nomeNoLog(titulo) { const p = String(titulo || '').split(' — '); return p.length > 1 ? p[p.length - 1] : ''; }
    // Decisões antigas aprovadas pelo chat: o texto prometia reativar, mas só
    // a meta de ROAS era enviada (o tipo "retomar" não existia). Sem a flag
    // retomada, a campanha nunca foi reativada por elas.
    function alegaReativacao(l) { return /reativ/i.test((l.titulo || '') + ' ' + (l.explicacao || '')); }
    function reativacaoLegada(l) { return l.tipo === 'decisao' && alegaReativacao(l) && l.dados?.retomada !== true; }
    function mesmoNome(c, n) { return !!n && (c.nome === n || c.nome.slice(0, 70) === n || c.nome.startsWith(n)); }
    function logEhDaCampanha(l, c) {
      const d = l.dados || {};
      if (d.campaign_id != null) return String(d.campaign_id) === String(c.id);
      return mesmoNome(c, nomeNoLog(l.titulo));
    }
    function campanhaAoVivo(contaId, id, titulo) {
      const lista = state.dadosAoVivoPorConta[contaId]?.todasCampanhas || [];
      if (id != null) return lista.find(c => String(c.id) === String(id)) || null;
      const n = nomeNoLog(titulo);
      return lista.find(c => mesmoNome(c, n)) || null;
    }

    function textoAcao(l) {
      const d = l.dados || {};
      if (l.resultado === 'erro') return l.titulo || 'Ação com falha';
      const partes = [];
      if (d.retomada === true) partes.push('Reativou a campanha');
      // Decisões aprovadas antes do ajuste guardam "atual/sugerido" em vez de "de/para".
      const roasDe = d.roas_de ?? d.roas_atual, roasPara = d.roas_para ?? d.roas_sugerido;
      const budDe = d.budget_de ?? d.budget_atual, budPara = d.budget_para ?? d.budget_sugerido;
      if (roasDe != null && roasPara != null) {
        const cons = roasPara > roasDe;
        partes.push(`${cons ? 'Subiu' : 'Baixou'} a meta de ROAS de ${fmtNum(roasDe)}x para ${fmtNum(roasPara)}x (${cons ? 'lance mais conservador' : 'lance mais agressivo'})`);
      } else if (budDe != null && budPara != null) {
        partes.push(`${budPara > budDe ? 'Aumentou' : 'Reduziu'} o orçamento de ${R$(budDe)} para ${R$(budPara)}`);
      }
      if (reativacaoLegada(l) && partes.length) return partes.join(' e ') + ' — a reativação aprovada não foi enviada à Shopee';
      if (d.pausada === true || (/pausada/i.test(l.titulo || '') && !/falha/i.test(l.titulo || ''))) partes.push('Pausou a campanha');
      return partes.length ? partes.join(' e ') : (l.titulo || '');
    }

    function origemInfo(l) {
      if (l.origem === 'cron') return { txt: 'Automático', cor: 'var(--accent)' };
      if (l.origem === 'aprovacao_manual') return { txt: 'Aprovado por você', cor: 'var(--cyan)' };
      return { txt: 'Feito por você', cor: 'var(--cyan)' };
    }

    // O "Executado" só quer dizer que a Shopee não devolveu erro. Aqui
    // compara o que foi pedido com o estado ao vivo da campanha pra dizer se
    // realmente pegou.
    function estadoAplicacao(l, contaId) {
      if (l.resultado === 'erro') return { k: 'falhou', txt: '✖ Falhou', cor: 'var(--red)' };
      const d = l.dados || {};
      const nv = { k: 'nv', txt: 'Sem confirmação (campanha fora da janela)', cor: 'var(--text-muted)' };
      const live = campanhaAoVivo(contaId, d.campaign_id, l.titulo);
      if (!live) return nv;
      const t = new Date(l.criado_em).getTime();
      const posterior = logsDaConta(contaId).some(x => x.id !== l.id && x.tipo === 'decisao' && x.resultado === 'executado' && new Date(x.criado_em).getTime() > t && logEhDaCampanha(x, live));
      if (posterior) return { k: 'sup', txt: 'Superada por ação posterior', cor: 'var(--text-muted)' };
      const st = (live.status || '').toLowerCase();
      let ok = null;
      const roasPara = d.roas_para ?? d.roas_sugerido, budPara = d.budget_para ?? d.budget_sugerido;
      if (reativacaoLegada(l) && st === 'paused') return { k: 'div', txt: '⚠ Só a meta de ROAS mudou — a campanha continua pausada', cor: 'var(--red)' };
      if (d.retomada === true) ok = st === 'ongoing';
      else if (d.pausada === true || (/pausada/i.test(l.titulo || '') && !/falha/i.test(l.titulo || ''))) ok = st === 'paused';
      else if (roasPara != null) ok = live.roasTarget != null && Math.abs(live.roasTarget - roasPara) < 0.06;
      else if (budPara != null) ok = Math.abs((live.budget || 0) - budPara) < 0.01;
      if (ok === null) return nv;
      if (ok) return { k: 'ok', txt: '✔ Confirmada na Shopee', cor: 'var(--green)' };
      if (Date.now() - t < 3600000) return { k: 'pend', txt: '⏳ Enviada, aguardando confirmação', cor: 'var(--yellow)' };
      return { k: 'div', txt: '⚠ A Shopee mostra outro valor', cor: 'var(--red)' };
    }

    // ── 1. Cabeçalho compacto da conta ──
    function renderResultadoRodada() {
      const r = state.resultadoRodada;
      if (!r) return '';
      if (r.erro) return `<div class="ag-aviso ag-aviso-erro">⚠️ ${h(r.erro)}</div>`;
      return `<div class="ag-aviso ag-aviso-ok">✅ Rodada concluída agora: ${r.campanhas} campanha(s) ativa(s) revisadas, ${r.decisoes} decisão(ões), ${r.alertas} alerta(s), ${sigla('TACOS')} ${h(r.tacos)}.${r.paginacaoErro ? ' ⚠️ A listagem de campanhas pode estar incompleta nesta rodada.' : ''}</div>`;
    }

    function renderCabecalho(cfg) {
      const saude = saudeDaConta(cfg);
      const logs = logsDaConta(cfg.conta_id);
      const ultima = logs.filter(l => l.origem === 'cron').sort(maisRecente)[0];
      const resumo = logs.filter(l => l.origem === 'cron' && /^Revisão diária concluída/.test(l.titulo || '')).sort(maisRecente)[0];
      const resumoTxt = resumo ? String(resumo.titulo).replace(/^Revisão diária concluída — /, '') : '';
      return `<div class="ag-topbar" style="--ag-hud-accent:${saude.cor};">
        <div class="ag-topbar-l">
          <div class="ag-combo" id="ag-combo">
            <button type="button" class="form-select ag-sel-conta ag-combo-btn" aria-haspopup="listbox" aria-expanded="${!!state.comboAberto}" onclick="window._agCombo()" title="Trocar de conta (digite para buscar)">${h(nomeExibicao(cfg))}</button>
            ${state.comboAberto ? `<div class="ag-combo-painel">
              <input id="ag-combo-q" class="form-input" type="search" placeholder="Buscar conta ou cliente…" autocomplete="off" aria-label="Buscar conta" value="${esc(state.comboBusca || '')}" oninput="window._agComboQ(this.value)" onkeydown="window._agComboTecla(event)">
              <div class="ag-combo-lista" id="ag-combo-lista" role="listbox">${comboItens()}</div>
              <div class="ag-combo-rod">${state.contas.length > 1 ? '<button type="button" onclick="window._agTrocarConta(\'__portfolio__\')">⟵ Todas as contas</button>' : ''}<button type="button" onclick="window._agTrocarConta(\'__novo__\')">+ Adicionar conta</button></div>
            </div>` : ''}
          </div>
          <span class="ag-saude-pill" style="color:${saude.cor};background:color-mix(in srgb,${saude.cor} 10%,transparent);" title="Combina o TACOS contra a meta e se há pendências antigas esperando você.">${saude.emoji} ${saude.label}</span>
          ${(() => { const s = saldoDe(cfg.conta_id); if (!s?.saldo && s?.saldo !== 0) return ''; const n = SALDO_NIV[s.nivel] || SALDO_NIV.ok;
            return `<span class="ag-saude-pill" style="color:${n.c};background:color-mix(in srgb,${n.c} 10%,transparent);" title="Saldo de ADS lido ${s.em ? quandoCurto(s.em) : ''} · gasto médio ${s.media != null ? R$(s.media) : '—'}/dia (7 dias)">Saldo ADS ${R$(s.saldo)} · ${s.nivel === 'zerado' ? 'anúncios parados' : `dura ${duraTxt(s)}`}</span>`; })()}
          <label class="ag-toggle" title="Ligado: o agente revisa e age nesta conta todo dia às 07:00.">
            <input type="checkbox" ${cfg.ativo ? 'checked' : ''} onchange="window._agTogglePiloto(this.checked)">
            <span class="ag-toggle-trilho"></span><span>Piloto ${cfg.ativo ? 'ON' : 'OFF'}</span>
          </label>
        </div>
        <div class="ag-topbar-r">
          <span class="ag-topbar-run">${ultima ? `Última execução: <b>${quandoCurto(ultima.criado_em)}</b>${resumoTxt ? ` · ${h(resumoTxt)}` : ''}` : 'Ainda não rodou'}${cfg.ativo ? ` · próxima: <b>${proximaExecucao()}</b>` : ' · piloto desligado, não roda sozinho'}</span>
          <button class="btn btn-primary btn-sm" onclick="window._agChatToggle()" title="Abrir o chat com o agente — peça pra reativar, otimizar ou explicar qualquer coisa desta conta">Chat com o agente</button>
          <button class="btn btn-secondary btn-sm" ${state.rodandoAgente ? 'disabled' : ''} onclick="window._agRodarAgora()" title="Dispara agora o mesmo ciclo das 07:00 nesta conta.">${state.rodandoAgente ? '⏳ Rodando...' : 'Rodar agora'}</button>
          <button class="btn btn-secondary btn-sm" style="color:var(--red);" onclick="window._agExcluirConta('${esc(cfg.conta_id)}')" title="Tira esta conta do agente de ADS: ele para de revisar e agir nela. A loja e as campanhas na Shopee não mudam.">Excluir do agente</button>
        </div>
      </div>${renderResultadoRodada()}`;
    }

    // Campanhas que estão pausadas na Shopee AGORA mas cuja última decisão
    // registrada diz que foram reativadas.
    function reativacoesPendentes(contaId) {
      const lista = state.dadosAoVivoPorConta[contaId]?.todasCampanhas || [];
      const decisoes = logsDaConta(contaId).filter(l => l.tipo === 'decisao' && l.resultado === 'executado').sort(maisRecente);
      const out = [];
      lista.filter(c => (c.status || '').toLowerCase() === 'paused').forEach(c => {
        const ultima = decisoes.find(l => logEhDaCampanha(l, c));
        if (ultima && alegaReativacao(ultima)) out.push({ c, log: ultima });
      });
      return out;
    }

    // Reativa de verdade, mas só depois da sua confirmação (volta a gastar).
    async function reativarPendentesAgora() {
      const contaId = state.contaAbertaId;
      const itens = reativacoesPendentes(contaId);
      if (!itens.length || state.reativando) return;
      if (!(await GLR.confirmar(`Reativar agora na Shopee ${itens.length} campanha(s)?\n\n${itens.map(i => '• ' + i.c.nome.slice(0, 70)).join('\n')}\n\nElas voltam a gastar com ADS.`, { ok: 'Reativar' }))) return;
      const cfg = configDaConta(contaId);
      state.reativando = true; render();
      const falhas = [];
      for (const { c } of itens) {
        try {
          await MarketplaceAPI.call('shopee_ads_resume_campaign', { shopId: contaId, campaign_id: Number(c.id) });
          await _sb.from('glr_agente_log').insert({
            conta_id: contaId, cliente_nome: cfg?.cliente_nome || null, tipo: 'decisao',
            titulo: `Reativada manualmente — ${c.nome}`,
            explicacao: 'Reativação confirmada por você na tela do agente (as aprovações anteriores só tinham alterado a meta de ROAS).',
            dados: { campaign_id: Number(c.id), retomada: true }, resultado: 'executado', origem: 'analista',
          });
        } catch (e) {
          falhas.push(`${c.nome.slice(0, 50)}: ${e.message || e}`);
          try { await _sb.from('glr_agente_log').insert({ conta_id: contaId, cliente_nome: cfg?.cliente_nome || null, tipo: 'decisao', titulo: `Falha ao reativar — ${c.nome}`, explicacao: `Tentei reativar — mas deu erro: ${e.message || e}`, dados: { campaign_id: Number(c.id) }, resultado: 'erro', origem: 'analista' }); } catch (e2) {}
        }
      }
      state.reativando = false;
      await carregarTudo();
      GLR.avisar(falhas.length ? `Reativei ${itens.length - falhas.length} de ${itens.length}. Falhas:\n${falhas.join('\n')}` : `${itens.length} campanha(s) reativada(s). A confirmação aparece na timeline assim que a Shopee atualizar.`, falhas.length ? 'erro' : 'sucesso');
    }

    // ── 2. Faixa "Precisa de você" (só aparece se houver o que fazer) ──
    function renderPrecisaDeVoce(contaId) {
      const logs = logsDaConta(contaId);
      const pend = logs.filter(l => l.tipo === 'alerta' && l.resultado === 'so_alerta').sort(maisRecente);
      const tresDias = Date.now() - 3 * 86400000;
      const falhas = logs.filter(l => l.tipo === 'decisao' && l.resultado === 'erro' && new Date(l.criado_em).getTime() > tresDias).sort(maisRecente);
      const reativ = reativacoesPendentes(contaId);
      if (!pend.length && !falhas.length && !reativ.length) return '<div class="ag-nada">✅ Nada pendente — o agente não precisa de você agora.</div>';
      const bannerReativ = reativ.length ? (() => {
        const algumaLegada = reativ.some(r => reativacaoLegada(r.log));
        const nomes = reativ.slice(0, 5).map(r => h(r.c.nome.slice(0, 45))).join(', ') + (reativ.length > 5 ? ` e mais ${reativ.length - 5}` : '');
        return `<div class="ag-precisa-item" style="--c:var(--red);">
          <div class="ag-precisa-corpo">
            <div class="ag-precisa-titulo">⚠️ ${reativ.length} campanha(s) com reativação aprovada continuam pausadas na Shopee</div>
            <div class="ag-precisa-motivo">${nomes}. ${algumaLegada ? 'As aprovações antigas só alteraram a meta de ROAS — o comando de reativar nunca foi enviado (já corrigido para as próximas).' : 'A Shopee ainda mostra essas campanhas como pausadas.'}</div>
          </div>
          <div class="ag-precisa-acoes"><button class="btn btn-sm ag-btn-ok" ${state.reativando ? 'disabled' : ''} onclick="window._agReativarAgora()">${state.reativando ? '⏳ Reativando...' : `▶ Reativar ${reativ.length} agora`}</button></div>
        </div>`;
      })() : '';
      const linha = (l, falha) => {
        const d = descreverAcao(l);
        const exec = !falha && !!temAcaoReconhecida(l.dados || {});
        const proc = state.processandoAlertaId === l.id;
        const impacto = (String(l.explicacao || '').match(/Impacto estimado:\s*(R\$\s*[\d.,]+)/) || [])[1];
        const motivo = falha ? 'Erro: ' + motivoCurto(String(l.explicacao || '').split('mas deu erro:')[1] || l.explicacao, 150) : motivoCurto(l.explicacao, 170);
        return `<div class="ag-precisa-item" style="--c:${falha ? 'var(--red)' : 'var(--yellow)'};">
          <div class="ag-precisa-corpo">
            <div class="ag-precisa-titulo">${d.nomeCampanha || esc(l.titulo)}
              ${d.acaoLabel ? `<span class="ag-action-chip" style="color:${d.acaoCor};background:color-mix(in srgb,${d.acaoCor} 10%,transparent);">${d.acaoLabel}</span>` : ''}
              ${falha ? '<span class="ag-action-chip" style="color:var(--red);background:#dc26261a;">✖ Falhou</span>' : ''}
            </div>
            ${d.deParaVal ? `<div class="ag-mono ag-precisa-depara">${d.deParaVal}</div>` : ''}
            <div class="ag-precisa-motivo">${h(motivo)}${impacto ? ` · <b>impacto ≈ ${h(impacto)}</b>` : ''}</div>
          </div>
          <div class="ag-precisa-acoes">
            ${exec ? `<button class="btn btn-sm ag-btn-ok" ${proc ? 'disabled' : ''} onclick="window._agAprovarAlerta('${l.id}')">${proc ? '⏳' : '✅ Aprovar'}</button>` : ''}
            <button class="btn btn-sm ag-btn-no" ${proc ? 'disabled' : ''} onclick="window._agDescartarAlerta('${l.id}')">${falha ? 'Marcar como visto' : exec ? 'Rejeitar' : 'Dispensar'}</button>
          </div>
        </div>`;
      };
      return `<div class="ag-hud-card" style="--ag-hud-accent:var(--yellow);margin-bottom:var(--space-5);">
        <div class="ag-sec-head"><div class="ag-sec-titulo">Precisa de você <span class="ag-contagem">${pend.length + falhas.length + (reativ.length ? 1 : 0)}</span></div>
          ${pend.filter(l => temAcaoReconhecida(l.dados || {})).length >= 2 ? `<button class="btn btn-sm ag-btn-ok" ${state.aprovandoLote ? 'disabled' : ''} onclick="window._agAprovarTodas()">${state.aprovandoLote ? '⏳ Aprovando...' : `✅ Aprovar todas (${pend.filter(l => temAcaoReconhecida(l.dados || {})).length})`}</button>` : ''}
        </div>
        <div class="ag-lista-precisa">${bannerReativ}${pend.map(l => linha(l, false)).join('')}${falhas.map(l => linha(l, true)).join('')}</div>
      </div>`;
    }

    // ── Comparativo de visualizações: impressões (e cliques/CTR) dia a dia,
    // período atual × anterior de mesmo tamanho, da base (glr_ads_diario).
    // Visualização orgânica do anúncio a Shopee não fornece pela API — aqui é
    // quantas vezes os anúncios pagos apareceram.
    function renderComparativoVisualizacoes(cfg) {
      const contaId = cfg.conta_id, p = state.negocioPeriodo, chave = contaId + ':' + p;
      state.visPorConta = state.visPorConta || {};
      state.visMetrica = state.visMetrica || 'impressoes';
      const v = state.visPorConta[chave];
      if (!v) { state.visPorConta[chave] = { carregando: true }; carregarVisualizacoes(contaId, p); }
      else if (!v.carregando && !v.erro) setTimeout(() => desenharVisualizacoes(chave), 0);
      const n = x => Math.round(x || 0).toLocaleString('pt-BR');
      const chip = (a, b) => b > 0 ? varChip((a - b) / b * 100) : '';
      const METR = [['impressoes', 'Impressões'], ['cliques', 'Cliques'], ['ctr', 'CTR']];
      let corpo;
      if (!v || v.carregando) corpo = `<div class="ag-kpi ag-skel" style="height:220px;"></div>`;
      else if (v.erro) corpo = `<div class="ag-aviso ag-aviso-erro">⚠️ Não consegui ler as visualizações: ${h(v.erro)}</div>`;
      else if (!v.temDados) corpo = `<div class="ag-vazio">Sem impressões de ADS na base para este período (a loja pode não ter anúncio ativo ou a base ainda está carregando o histórico).</div>`;
      else {
        const A = v.totAtual, P = v.totAnterior;
        const ctrA = A.impressoes > 0 ? A.cliques / A.impressoes * 100 : 0, ctrP = P.impressoes > 0 ? P.cliques / P.impressoes * 100 : 0;
        const bloco = (rot, val, sub, va) => `<div><div class="ag-hud-label" style="margin-bottom:2px;">${rot}</div><div class="ag-mono" style="font-size:var(--fs-5);font-weight:700;">${val}</div><div class="ag-hud-sub">${sub}${va ? ' · ' + va : ''}</div></div>`;
        corpo = `<div style="display:flex;gap:28px;flex-wrap:wrap;margin-bottom:var(--space-3);">
            ${bloco('Impressões', n(A.impressoes), `vs ${n(P.impressoes)}`, chip(A.impressoes, P.impressoes))}
            ${bloco('Cliques', n(A.cliques), `vs ${n(P.cliques)}`, chip(A.cliques, P.cliques))}
            ${bloco('CTR', fmtPct(ctrA, 2), `vs ${fmtPct(ctrP, 2)}`, ctrP > 0 ? chip(ctrA, ctrP) : '')}
            ${bloco('Impressões por dia', n(A.impressoes / v.dias), `vs ${n(P.impressoes / v.dias)}`, '')}
          </div>
          <div style="display:flex;gap:6px;margin-bottom:var(--space-2);">${METR.map(([k, l]) => `<button class="btn btn-sm ${state.visMetrica === k ? 'btn-primary' : 'btn-secondary'}" onclick="window._agVisMetrica('${k}')">${l}</button>`).join('')}</div>
          <div style="position:relative;height:230px;"><canvas id="ag-vis-graf"></canvas></div>`;
      }
      return `<div class="ag-hud-card" style="--ag-hud-accent:#2a78d6;margin-bottom:var(--space-5);">
        <div style="font-size:var(--fs-3);font-weight:700;margin-bottom:2px;">Comparativo de visualizações (${periodoLabel(p)} × período anterior)</div>
        <div class="ajuda">Quantas vezes os anúncios da loja apareceram (impressões de ADS), dia a dia, contra o mesmo número de dias do período anterior. A visualização orgânica dos anúncios a Shopee não informa pela API.</div>
        ${corpo}
      </div>`;
    }
    async function carregarVisualizacoes(contaId, p) {
      const chave = contaId + ':' + p;
      try {
        const j = janelasNegocio(p);
        const { data, error } = await _sb.from('glr_ads_diario').select('data,impressoes,cliques')
          .eq('marketplace', 'shopee').eq('conta_id', String(contaId)).gte('data', j.anteriorDe).lte('data', j.atualAte);
        if (error) throw error;
        const porDia = Object.fromEntries((data || []).map(r => [r.data, r]));
        const lista = (de, ate) => { const out = []; for (let d = new Date(de + 'T12:00:00'); isoDe(d) <= ate; d.setDate(d.getDate() + 1)) out.push(isoDe(d)); return out; };
        const atual = lista(j.atualDe, j.atualAte), anterior = lista(j.anteriorDe, j.anteriorAte);
        const dias = Math.max(atual.length, 1);
        const linha = d => ({ data: d, impressoes: parseInt(porDia[d]?.impressoes) || 0, cliques: parseInt(porDia[d]?.cliques) || 0 });
        const A = atual.map(linha), P = anterior.map(linha);
        const tot = arr => arr.reduce((t, x) => ({ impressoes: t.impressoes + x.impressoes, cliques: t.cliques + x.cliques }), { impressoes: 0, cliques: 0 });
        state.visPorConta[chave] = { atual: A, anterior: P, dias, totAtual: tot(A), totAnterior: tot(P), temDados: (data || []).some(r => (parseInt(r.impressoes) || 0) > 0) };
      } catch (e) { state.visPorConta[chave] = { erro: e.message || String(e) }; }
      if (String(state.contaAbertaId) === String(contaId) && state.negocioPeriodo === p) render();
    }
    function desenharVisualizacoes(chave) {
      const cv = document.getElementById('ag-vis-graf'), v = state.visPorConta?.[chave];
      if (!cv || !v || !v.atual || typeof Chart === 'undefined') return;
      Chart.getChart(cv)?.destroy();
      const m = state.visMetrica;
      const val = x => !x ? null : m === 'ctr' ? (x.impressoes > 0 ? x.cliques / x.impressoes * 100 : 0) : x[m];
      const css = getComputedStyle(document.documentElement), cor = n => (css.getPropertyValue(n) || '').trim();
      const texto = cor('--text-muted') || '#8a8ba3';
      const br = iso => iso ? iso.slice(8, 10) + '/' + iso.slice(5, 7) : '';
      const fmt = x => x == null ? '—' : m === 'ctr' ? fmtPct(x, 2) : Math.round(x).toLocaleString('pt-BR');
      const grad = ctx => { const a = ctx.chart.chartArea; if (!a) return '#2a78d6'; const g = ctx.chart.ctx.createLinearGradient(0, a.top, 0, a.bottom); g.addColorStop(0, '#2a78d655'); g.addColorStop(1, '#2a78d600'); return g; };
      new Chart(cv, {
        type: 'line',
        data: {
          labels: v.atual.map(x => br(x.data)),
          datasets: [
            { label: 'Período atual', data: v.atual.map(val), borderColor: '#2a78d6', backgroundColor: grad, fill: 'origin', borderWidth: 2.5, tension: 0.35, cubicInterpolationMode: 'monotone', pointRadius: v.atual.length === 1 ? 4 : 0, pointHoverRadius: 5 },
            { label: 'Período anterior', data: v.atual.map((_, i) => val(v.anterior[i])), borderColor: '#94a3b8', borderDash: [5, 4], borderWidth: 1.8, tension: 0.35, cubicInterpolationMode: 'monotone', pointRadius: 0, pointHoverRadius: 4, fill: false },
          ],
        },
        options: {
          responsive: true, maintainAspectRatio: false, interaction: { mode: 'index', intersect: false },
          plugins: {
            legend: { align: 'end', labels: { color: texto, usePointStyle: true, pointStyle: 'circle', boxWidth: 7, boxHeight: 7, font: { size: 11 } } },
            tooltip: { backgroundColor: cor('--bg-card') || '#16161f', titleColor: cor('--text-primary') || '#f1f1f8', bodyColor: texto, borderColor: cor('--border') || 'rgba(255,255,255,.08)', borderWidth: 1, padding: 10, cornerRadius: 10, usePointStyle: true,
              callbacks: { title: it => `Dia ${it[0].dataIndex + 1}`, label: c => ` ${c.dataset.label} (${br(c.datasetIndex === 0 ? v.atual[c.dataIndex]?.data : v.anterior[c.dataIndex]?.data)}): ${fmt(c.raw)}` } },
          },
          scales: {
            x: { grid: { display: false }, border: { display: false }, ticks: { color: texto, font: { size: 10 }, maxRotation: 0, autoSkipPadding: 10 } },
            y: { beginAtZero: true, grid: { color: 'rgba(140,140,170,.12)' }, border: { display: false }, ticks: { color: texto, font: { size: 10 }, maxTicksLimit: 5, callback: x => m === 'ctr' ? x + '%' : x >= 1000 ? (x / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + 'k' : x } },
          },
        },
      });
    }
    window._agVisMetrica = k => { state.visMetrica = k; render(); };

    // ── 3. Indicadores (um seletor de período vale pra tela toda) ──
    function kpiCard(label, valor, rodape, cor, valorCor) {
      return `<div class="ag-kpi" style="--ag-hud-accent:${cor};"><div class="ag-hud-label">${label}</div><div class="ag-hud-value" ${valorCor ? `style="color:${valorCor};"` : ''}>${valor}</div><div class="ag-hud-sub">${rodape || ''}</div></div>`;
    }
    function corAcos(acos, cfg) {
      if (acos === Infinity) return 'var(--red)';
      if (!cfg.meta_acos) return null;
      if (acos <= cfg.meta_acos) return 'var(--green)';
      return acos <= (cfg.regra_pausa_acos || cfg.meta_acos * 1.5) ? 'var(--yellow)' : 'var(--red)';
    }

    function renderKPIs(cfg) {
      const contaId = cfg.conta_id, p = state.negocioPeriodo;
      const n = state.negocioPorConta[contaId + ':' + p];
      const cab = `<div class="ag-sec-head">
        <div class="ag-sec-titulo">Indicadores <span class="ag-sec-sub">${p === 'hoje' ? 'hoje × ontem' : `${periodoLabel(p)} × período anterior`}</span></div>
        <div class="ag-periodos ag-periodos-kpi">
          <button class="btn btn-secondary btn-sm" ${state.carregandoNegocio ? 'disabled' : ''} onclick="window._agAtualizarTudo()" title="Buscar de novo na Shopee">🔄</button>
        </div>
      </div>`;
      let corpo;
      if (!n && state.carregandoNegocio) {
        corpo = `<div class="ag-kpi-grid">${'<div class="ag-kpi ag-skel"></div>'.repeat(5)}</div>`;
      } else if (!n) {
        // Carrega sozinho (uma vez por conta+período), sem precisar clicar
        state.autoNegocio = state.autoNegocio || {};
        if (!state.autoNegocio[contaId + ':' + p]) { state.autoNegocio[contaId + ':' + p] = true; setTimeout(() => buscarNegocio(contaId, p), 0); }
        corpo = `<div class="ag-kpi-grid">${'<div class="ag-kpi ag-skel"></div>'.repeat(5)}</div>`;
      } else if (n.erro) {
        corpo = `<div class="ag-aviso ag-aviso-erro">⚠️ Não consegui buscar os indicadores: ${h(n.erro)} <button class="btn btn-secondary btn-sm" style="margin-left:var(--space-2);" onclick="window._agAtualizarTudo()">Tentar de novo</button></div>`;
      } else {
        const fat = n.semanaAtual, fatAnt = n.semanaAnterior, A = n.adsAtual, P = n.adsAnterior;
        // Mês atual: projeção linear do mês (mesma conta da Projeção de Crescimento)
        const hojeD = new Date(), diasMes = new Date(hojeD.getFullYear(), hojeD.getMonth() + 1, 0).getDate();
        const fatorProj = p === 'mes' && hojeD.getDate() > 0 ? diasMes / hojeD.getDate() : null;
        const cards = [kpiCard(n.fonteFaturamento === 'base' ? 'Faturamento (sem cancelados)' : 'Faturamento (sem cancelados, API)', R$(fat), `${varChip(n.variacaoPct)} vs ${R$(fatAnt)}${fatorProj ? ` · projeção do mês <b>${R$(fat * fatorProj)}</b>` : ''}`, 'var(--accent)')];
        let notas = '';
        if (A) {
          const tacos = fat > 0 ? A.gasto / fat * 100 : (A.gasto > 0 ? Infinity : 0);
          const tacosAnt = P && fatAnt > 0 ? P.gasto / fatAnt * 100 : null;
          const meta = cfg.meta_acos;
          const corTacos = !meta ? 'var(--accent)' : tacos <= meta ? 'var(--green)' : tacos <= meta * 1.3 ? 'var(--yellow)' : 'var(--red)';
          const larg = !meta || tacos === Infinity ? 100 : Math.min(100, tacos / (meta * 1.6) * 100);
          const veredito = !meta ? 'sem meta configurada' : tacos <= meta ? 'dentro da meta' : tacos <= meta * 1.3 ? 'um pouco acima da meta' : 'bem acima da meta';
          const medidor = meta ? `<div class="ag-meter"><div class="ag-meter-fill" style="width:${larg}%;background:${corTacos};"></div><div class="ag-meter-meta" style="left:${100 / 1.6}%;" title="Meta ${fmtPct(meta)}"></div></div>` : '';
          cards.push(kpiCard(`${sigla('TACOS')}${p === 'mes' ? ' do mês' : ''} vs meta`, fmtPct(tacos), `${medidor}meta ${meta != null ? fmtPct(meta) : '—'} · ${veredito}${tacosAnt ? ` · ${varChip((tacos - tacosAnt) / tacosAnt * 100, true)}` : ''}`, corTacos, corTacos));
          cards.push(kpiCard(`Investimento em ${sigla('ADS')}`, R$(A.gasto), `${P && P.gasto > 0 ? varChip((A.gasto - P.gasto) / P.gasto * 100, true) + ' ' : ''}vs ${R$(P ? P.gasto : 0)}`, 'var(--cyan)'));
          // A Shopee atribui ao ADS pedidos que depois foram CANCELADOS — por isso
          // as vendas via ADS dela podem passar do faturamento e o ACOS sair menor
          // que o TACOS (incoerente). Desconta os cancelados pela taxa de
          // cancelamento da loja no período (estimativa; a Shopee não diz quais
          // pedidos atribuídos foram cancelados).
          const tx = n.taxaCancelAtual, txAnt = n.taxaCancelAnterior;
          const gmvAj = tx != null ? A.gmv * (1 - tx) : A.gmv;
          const gmvAjAnt = P ? (txAnt != null ? P.gmv * (1 - txAnt) : P.gmv) : 0;
          cards.push(kpiCard(`Vendas via ${sigla('ADS')}${tx != null ? ' (sem cancelados)' : ` (${sigla('GMV')})`}`, R$(gmvAj), `${gmvAjAnt > 0 ? varChip((gmvAj - gmvAjAnt) / gmvAjAnt * 100) + ' ' : ''}vs ${R$(gmvAjAnt)}${tx != null ? `<br><span style="opacity:.8;">Shopee: ${R$(A.gmv)} (inclui ${fmtPct(tx * 100)} cancelado)</span>` : ''}`, 'var(--cyan)'));
          const acos = gmvAj > 0 ? A.gasto / gmvAj * 100 : (A.gasto > 0 ? Infinity : 0);
          const acosAnt = P && gmvAjAnt > 0 ? P.gasto / gmvAjAnt * 100 : null;
          const acosShopee = A.gmv > 0 ? A.gasto / A.gmv * 100 : null;
          cards.push(kpiCard(sigla('ACOS'), fmtPct(acos), `${acosAnt ? varChip((acos - acosAnt) / acosAnt * 100, true) + ' ' : ''}${acosAnt != null ? `vs ${fmtPct(acosAnt)}` : ''}${tx != null && acosShopee != null ? `<br><span style="opacity:.8;">na Shopee (com cancelados): ${fmtPct(acosShopee)}</span>` : ''}`, 'var(--yellow)', corAcos(acos, cfg)));
          if (tx != null) notas += `<div class="ag-nota">ℹ️ <b>Vendas via ADS e ACOS sem cancelados.</b> A Shopee atribui ao anúncio pedidos que depois foram cancelados (nesta loja, ${fmtPct(tx * 100)} do valor dos pedidos do período foi cancelado ou devolvido). Sem descontar, as vendas via ADS passam do faturamento e o ${sigla('ACOS')} fica menor que o ${sigla('TACOS')}, o que não faz sentido. Aqui o valor da Shopee é reduzido pela taxa de cancelamento da loja (estimativa); o número original aparece embaixo de cada card.</div>`;
          else if (fat > 0 && A.gmv > fat) notas += `<div class="ag-nota">ℹ️ As vendas via ADS da Shopee incluem pedidos que depois foram cancelados — por isso passam do faturamento. Quando a base automática cobrir este período, o valor aparece já sem os cancelados.</div>`;
        } else {
          cards.push(`<div class="ag-kpi" style="--ag-hud-accent:var(--red);grid-column:span 4;"><div class="ag-hud-label">Dados de ADS</div><div class="ag-hud-sub">Não consegui buscar o investimento em ADS agora${n.adsErro ? ` (${h(n.adsErro)})` : ''}. <button class="btn btn-secondary btn-sm" onclick="window._agAtualizarTudo()">Tentar de novo</button></div></div>`);
        }
        if (n.incompleto) notas += `<div class="ag-aviso ag-aviso-aten">⚠️ ${h(n.avisoIncompleto)}</div>`;
        if (p === 'hoje') notas += `<div class="ag-nota">ℹ️ <b>Hoje</b> é o dia em andamento (até ${hojeD.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}) e é comparado com <b>ontem inteiro</b>, então as variações tendem a sair negativas até o fim do dia. Os números de ADS do dia podem chegar à Shopee com algum atraso.</div>`;
        if (n.adsJanelaReduzida) notas += '<div class="ag-nota">ℹ️ A Shopee só entrega até 30 dias de dados de ADS por consulta — o investimento e as vendas via ADS usam os últimos 30 dias, mesmo com "Mês atual" mais longo.</div>';
        corpo = `<div class="ag-kpi-grid">${cards.join('')}</div>${notas}`;
      }
      return `<div class="ag-hud-card" style="--ag-hud-accent:var(--accent);margin-bottom:var(--space-5);">${cab}${corpo}</div>`;
    }

    // ── 4. O que o agente fez (timeline) ──
    // ── Deu resultado? — cada ação aplicada é medida na campanha: 7 dias antes ×
    // 7 dias depois (feito pelo cron em api/_medicao-ads.js, mesma régua do ML) ──
    function carregarResultadosAds(contaId) {
      const st = state.resultadosAds || (state.resultadosAds = {});
      if (st[contaId]) return;
      st[contaId] = { carregando: true };
      _sb.from('glr_agente_log').select('id,titulo,criado_em,dados,origem').eq('conta_id', contaId).eq('tipo', 'decisao').eq('resultado', 'executado')
        .gte('criado_em', new Date(Date.now() - 45 * 86400000).toISOString()).order('criado_em', { ascending: false }).limit(500)
        .then(({ data }) => { st[contaId] = { lista: data || [] }; render(); }, () => { st[contaId] = { lista: [] }; render(); });
    }
    function renderResultadosAds(contaId) {
      carregarResultadosAds(contaId);
      const st = state.resultadosAds?.[contaId];
      const hx = t => String(t == null ? '' : t).replace(/&/g, '&amp;').replace(/</g, '&lt;');
      const cab = `<div class="ag-sec-head"><div class="ag-sec-titulo">Deu resultado? <span class="ag-sec-sub">cada ação aplicada é medida na campanha: 7 dias antes × 7 dias depois</span></div></div>`;
      if (!st || st.carregando) return `<div class="ag-hud-card" style="margin-bottom:var(--space-5);">${cab}<div class="ag-vazio">Carregando…</div></div>`;
      const medivel = l => { const d = l.dados || {}; return d.campaign_id && (d.pausada === true || /pausad/i.test(l.titulo || '') || d.retomada === true || (d.roas_de != null && d.roas_para != null) || (d.budget_de != null && d.budget_para != null)); };
      const acoes = st.lista.filter(medivel);
      const medidas = acoes.filter(l => ['melhorou', 'piorou', 'neutro'].includes(l.dados?.medicao?.veredito));
      const aguardando = acoes.filter(l => !l.dados?.medicao).length;
      const n = v => medidas.filter(l => l.dados.medicao.veredito === v).length;
      const taxa = medidas.length ? Math.round(n('melhorou') / medidas.length * 100) : null;
      const TIPO = { pausar: 'Pausar', conter: 'Conter gasto', acelerar: 'Acelerar' };
      const porTipo = {};
      medidas.forEach(l => { const t = l.dados.medicao.tipo || 'outro'; porTipo[t] = porTipo[t] || { ok: 0, tot: 0 }; porTipo[t].tot++; if (l.dados.medicao.veredito === 'melhorou') porTipo[t].ok++; });
      const VER = { melhorou: ['Melhorou', 'var(--green)'], piorou: ['Piorou', 'var(--red)'], neutro: ['Sem mudança clara', 'var(--text-muted)'] };
      const dm = s => s ? s.split('-').reverse().slice(0, 2).join('/') : '';
      const auto = medidas.filter(l => l.origem === 'cron'), autoOk = auto.filter(l => l.dados.medicao.veredito === 'melhorou').length;
      const kpi = (rot, val, sub, cor) => `<div><div class="ag-res-rot">${rot}</div><div class="ag-res-val" style="color:${cor || 'inherit'}">${val}</div><div class="ag-res-sub">${sub}</div></div>`;
      return `<div class="ag-hud-card" style="margin-bottom:var(--space-5);">${cab}
        <div class="ag-res-kpis">
          ${kpi('Taxa de acerto', taxa == null ? '—' : taxa + '%', medidas.length ? `${n('melhorou')} de ${medidas.length} ações melhoraram` : 'nada medido ainda', taxa == null ? '' : taxa >= 70 ? 'var(--green)' : taxa >= 50 ? 'var(--yellow)' : 'var(--red)')}
          ${kpi('Automáticas do agente', auto.length ? Math.round(autoOk / auto.length * 100) + '%' : '—', auto.length ? `${autoOk} de ${auto.length} melhoraram` : 'sem medição ainda')}
          ${kpi('Pioraram', n('piorou'), `${n('neutro')} sem mudança clara`)}
          ${kpi('Aguardando 7 dias', aguardando, 'aplicadas, ainda sem medição')}
        </div>
        ${Object.keys(porTipo).length ? `<div class="ag-res-tipos">${Object.entries(porTipo).map(([t, v]) => `<span>${TIPO[t] || t}: <b>${Math.round(v.ok / v.tot * 100)}%</b> (${v.ok}/${v.tot})</span>`).join('')}</div>` : ''}
        ${medidas.length ? `<div class="ag-res-lista">${medidas.slice(0, 8).map(l => { const d = l.dados, v = VER[d.medicao.veredito]; return `<div class="ag-res-li" style="--c:${v[1]}">
            <span class="ag-res-tipo">${TIPO[d.medicao.tipo] || ''}</span>
            <div style="min-width:0"><div class="ag-res-nome">${hx(String(l.titulo || '').replace(/^.*? — /, ''))}</div><div class="ag-res-sub">${hx(d.medicao.resumo || '')}</div></div>
            <span class="ag-res-sub">${dm(d.medicao.aplicado_dia)} · ${l.origem === 'cron' ? 'automática' : 'manual'}</span>
            <span class="ag-res-ver">${v[0]}</span></div>`; }).join('')}</div>` : `<div class="ag-vazio">Ainda não há resultados: cada ação é medida 7 dias depois de aplicada.${aguardando ? ` ${aguardando} aguardando.` : ''}</div>`}
        <div class="ag-nota">Conter gasto (subir meta de ROAS, cortar orçamento): melhorou se o ACOS caiu 10% ou mais sem perder mais de 30% das vendas. Acelerar (baixar meta, subir orçamento, retomar): melhorou se as vendas subiram 10% ou mais com ACOS dentro da meta. Pausar: melhorou se o gasto parou.</div>
      </div>`;
    }

    function renderTimeline(contaId) {
      const trintaDias = Date.now() - 30 * 86400000;
      const todas = logsDaConta(contaId).filter(l => l.tipo === 'decisao' && new Date(l.criado_em).getTime() > trintaDias).sort(maisRecente);
      const grupos = {
        todos: todas,
        auto: todas.filter(l => l.origem === 'cron' && l.resultado !== 'erro'),
        manual: todas.filter(l => l.origem !== 'cron' && l.resultado !== 'erro'),
        falhas: todas.filter(l => l.resultado === 'erro'),
      };
      const FILTROS = [['todos', 'Todos'], ['auto', 'Automáticos'], ['manual', 'Manuais'], ['falhas', 'Falhas']];
      const filtro = grupos[state.timelineFiltro] ? state.timelineFiltro : 'todos';
      const lista = grupos[filtro];
      const sete = Date.now() - 7 * 86400000;
      const c7 = k => grupos[k].filter(l => new Date(l.criado_em).getTime() > sete).length;
      const item = l => {
        const est = estadoAplicacao(l, contaId);
        const orig = origemInfo(l);
        const d = l.dados || {};
        const live = campanhaAoVivo(contaId, d.campaign_id, l.titulo);
        const nome = h(live ? live.nome : (nomeNoLog(l.titulo) || l.titulo));
        const nomeHtml = live ? `<a href="#" class="ag-link" onclick="window._agIrParaCampanha('${live.id}'); return false;" title="Ver a linha desta campanha na tabela">${nome}</a>` : `<b>${nome}</b>`;
        const motivo = l.resultado === 'erro' ? 'Erro: ' + motivoCurto(String(l.explicacao || '').split('mas deu erro:')[1] || l.explicacao, 130) : motivoCurto(l.explicacao, 140);
        return `<div class="ag-tl-item" style="--c:${est.cor};">
          <div class="ag-tl-quando">${quandoCurto(l.criado_em)}</div>
          <div class="ag-tl-corpo">
            <div>${nomeHtml} — ${h(textoAcao(l))}</div>
            <div class="ag-tl-meta">
              <span class="ag-action-chip" style="color:${orig.cor};background:color-mix(in srgb,${orig.cor} 10%,transparent);">${orig.txt}</span>
              <span class="ag-action-chip" style="color:${est.cor};background:color-mix(in srgb,${est.cor} 10%,transparent);">${est.txt}</span>
              <span class="ag-tl-motivo">${h(motivo)}</span>
            </div>
          </div>
        </div>`;
      };
      const mostrados = lista.slice(0, state.timelineMostrar);
      // Muitas pausas de uma vez: atalho pro chat sugerir quais reativar/otimizar.
      const pausas24h = todas.filter(l => l.resultado === 'executado' && (l.dados?.pausada === true || /pausada/i.test(l.titulo || '')) && Date.now() - new Date(l.criado_em).getTime() < 86400000).length;
      const bannerPausas = pausas24h >= 3 ? `<div class="ag-aviso ag-aviso-aten" style="margin:0 0 var(--space-3);display:flex;align-items:center;justify-content:space-between;gap:var(--space-3);flex-wrap:wrap;">
        <span>⏸ O agente pausou <b>${pausas24h} campanhas</b> nas últimas 24 horas. Quer revisar quais valem ser reativadas e como otimizar?</span>
        <button class="btn btn-primary btn-sm" onclick="window._agChatPedir(0)">Pedir ao chat pra sugerir reativações</button>
      </div>` : '';
      return `<div class="ag-hud-card" style="--ag-hud-accent:var(--accent);margin-bottom:var(--space-5);">
        <div class="ag-sec-head">
          <div class="ag-sec-titulo">O que o agente fez <span class="ag-sec-sub">últimos 7 dias: ${c7('auto')} automáticas · ${c7('manual')} manuais · ${c7('falhas')} falhas</span></div>
          <div class="ag-periodos">${FILTROS.map(([k, l]) => `<button class="btn btn-sm ${filtro === k ? 'btn-primary' : 'btn-secondary'}" onclick="window._agFiltroTimeline('${k}')">${l} (${grupos[k].length})</button>`).join('')}</div>
        </div>
        ${bannerPausas}
        ${mostrados.length ? `<div class="ag-tl">${mostrados.map(item).join('')}</div>` : '<div class="ag-vazio">Nenhuma ação neste filtro nos últimos 30 dias.</div>'}
        ${lista.length > mostrados.length ? `<div style="text-align:center;margin-top:10px;"><button class="btn btn-secondary btn-sm" onclick="window._agTimelineMais()">Ver mais (${lista.length - mostrados.length})</button></div>` : ''}
        <div class="ag-nota" style="margin-top:var(--space-3);">Contagens dos últimos 30 dias registrados. “Confirmada na Shopee” compara a ação com o estado atual da campanha.</div>
      </div>`;
    }

    // ── Resumo de ADS da Shopee: o mesmo formato do "Resumo de Product Ads" do ML
    // (faixa de métricas + gráfico por dia, este mês × mês anterior, meta/objetivo).
    // ADS por dia = performance diária da loja inteira (já inclui o GMV Max), do
    // dia 1 do mês anterior até hoje, em blocos de 15 dias (a API recusa mais de 30).
    // Faturamento e TACOS por dia vêm da base automática; as vendas por ADS tiram
    // a parte cancelada/devolvida do mês (a Shopee conta os cancelados no GMV).
    async function carregarDiarioShopee(contaId, forcar) {
      if (!contaId || (!forcar && state.shpDiario[contaId])) return;
      state.shpDiario[contaId] = { carregando: true };
      try {
        const hoje = new Date(), blocos = [], dias = {};
        for (const m of [-1, 0]) {
          const ini = new Date(hoje.getFullYear(), hoje.getMonth() + m, 1);
          const fim = m === 0 ? new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate()) : new Date(hoje.getFullYear(), hoje.getMonth(), 0);
          for (const d = new Date(ini); d <= fim; d.setDate(d.getDate() + 15)) {
            const f = new Date(d); f.setDate(f.getDate() + 14);
            blocos.push([isoDe(d), isoDe(f > fim ? fim : f)]);
          }
        }
        const resps = await Promise.all(blocos.map(([de, ate]) => MarketplaceAPI.call('shopee_ads_daily_performance', { shopId: contaId, start_date: isoParaBR(de), end_date: isoParaBR(ate) })));
        resps.forEach(r => (r.data?.response || r.response || []).forEach(d => { if (d.date) dias[isoParaBR(String(d.date))] = d; }));
        state.shpDiario[contaId] = { dias };
      } catch (e) { state.shpDiario[contaId] = { erro: e.message || String(e) }; }
      render();
    }

    function renderResumoShopee(cfg) {
      if (!window.AdsResumo) return '';
      const contaId = cfg.conta_id, dd = state.shpDiario[contaId];
      if (!dd) setTimeout(() => carregarDiarioShopee(contaId), 0);
      const hoje = new Date(), ano = hoje.getFullYear(), mes = hoje.getMonth(), hojeD = hoje.getDate();
      const dia = (m, d) => isoDe(new Date(ano, mes + m, d));
      const diasMes = new Date(ano, mes + 1, 0).getDate(), diasAnt = new Date(ano, mes, 0).getDate();
      const mesIni = dia(0, 1), hojeIso = dia(0, hojeD);
      const m = mesDaConta(contaId); // também dispara a carga da base automática
      const info = state.baseMapa ? state.baseMapa[BaseDados.chave('shopee', String(contaId))] : null;
      let tx = 0;
      if (info && BaseDados.cobre(info, mesIni)) { const t = BaseDados.somar(info, mesIni, hojeIso), b = t.faturamento + t.valor_cancelado + t.valor_devolvido; tx = b > 0 ? (t.valor_cancelado + t.valor_devolvido) / b : 0; }
      const meta = parseFloat(cfg.meta_acos) || null;
      const ads = d => dd?.dias ? (dd.dias[d] || {}) : null; // dia sem registro = sem gasto
      const base = d => info && BaseDados.cobre(info, d) ? (info.dias?.[d] || {}) : null;
      const vend = a => a ? (parseFloat(a.broad_gmv) || 0) * (1 - tx) : null, gast = a => a ? parseFloat(a.expense) || 0 : null;
      const fin = v => v == null || !isFinite(v) ? null : v;
      const serie = (f, extra) => ({ cur: Array.from({ length: hojeD }, (_, i) => fin(f(dia(0, i + 1)))), prev: Array.from({ length: diasAnt }, (_, i) => fin(f(dia(-1, i + 1)))), ...extra });
      let gasto = null, vendas = null, pedidos = null;
      if (dd?.dias) { gasto = 0; vendas = 0; pedidos = 0; for (let i = 1; i <= hojeD; i++) { const a = dd.dias[dia(0, i)]; if (a) { gasto += gast(a); vendas += vend(a); pedidos += parseInt(a.broad_order) || 0; } } }
      const acos = gasto > 0 ? (vendas > 0 ? gasto / vendas * 100 : Infinity) : null;
      const ativas = state.dadosAoVivoPorConta[contaId]?.todasCampanhas?.filter(c => (c.status || '').toLowerCase() === 'ongoing').length;
      const espera = !dd || dd.carregando ? '…' : '—';
      const pct = v => v == null ? '—' : fmtPct(v), roasX = v => v == null ? '—' : `${fmtNum(v)}x`;
      const cor = (v, mt) => v != null && mt ? (v <= mt ? 'var(--green)' : v <= mt * 1.3 ? 'var(--yellow)' : 'var(--red)') : null;
      const compR$ = v => v >= 1000 ? `R$ ${(v / 1000).toFixed(v >= 10000 ? 0 : 1).replace('.', ',')} mil` : `R$ ${Math.round(v)}`;
      const eixoPct = v => `${Math.round(v)}%`;
      const semAds = dd?.erro ? `Não consegui buscar o ADS por dia: ${dd.erro}` : (!dd || dd.carregando) ? 'Carregando o gráfico…' : null;
      const semBase = info ? null : (state.carregandoBaseMapa || !state.baseMapa ? 'Carregando a base automática…' : 'A base automática ainda não tem os dias desta conta.');
      const dm = x => x.split('-').reverse().slice(0, 2).join('/');
      return AdsResumo.render({
        chave: `shopee:${contaId}`, titulo: 'Resumo de ADS Shopee', cor: '#ee4d2d', aoMudar: render,
        sub: `${dm(mesIni)} a ${dm(hojeIso)} · vendas sem cancelados · loja inteira (inclui GMV Max)`,
        nomeCur: hoje.toLocaleString('pt-BR', { month: 'long' }), nomePrev: new Date(ano, mes - 1, 1).toLocaleString('pt-BR', { month: 'long' }), diasMes, diasAnt,
        mets: [
          { k: 'vendas', rot: 'Vendas por ADS', val: vendas == null ? espera : R$(vendas), sub: pedidos == null ? '' : `${pedidos} pedido${pedidos === 1 ? '' : 's'}` },
          { k: 'invest', rot: 'Investimento', val: gasto == null ? espera : R$(gasto), sub: ativas == null ? '' : `${ativas} campanha${ativas === 1 ? '' : 's'} ativa${ativas === 1 ? '' : 's'}` },
          { k: 'acos', rot: 'ACOS', val: pct(acos), sub: meta ? `meta ${pct(meta)}` : 'defina a meta em Configuração', cor: acos === Infinity ? 'var(--red)' : cor(acos, meta) },
          { k: 'roas', rot: 'ROAS', val: gasto > 0 ? roasX(vendas / gasto) : '—', sub: meta ? `objetivo ${roasX(100 / meta)}` : 'sem meta definida' },
          { k: 'fat', rot: 'Faturamento da loja', val: m ? R$(m.fat) : '—', sub: m ? `projeção ${R$(m.projecao).replace(/,\d{2}$/, '')}` : 'base automática sem o mês' },
          { k: 'tacos', rot: 'TACOS', val: pct(m?.tacos), sub: meta ? `meta ${pct(meta)}` : '', cor: cor(m?.tacos, meta) },
        ],
        series: {
          vendas: semAds ? { vazio: semAds } : serie(d => vend(ads(d)), { rot: 'Vendas por ADS', fmt: R$, eixo: compR$ }),
          invest: semAds ? { vazio: semAds } : serie(d => gast(ads(d)), { rot: 'Investimento', fmt: R$, eixo: compR$ }),
          acos: semAds ? { vazio: semAds } : serie(d => { const a = ads(d), v = vend(a); return v > 0 ? gast(a) / v * 100 : null; }, { rot: 'ACOS', fmt: pct, eixo: eixoPct, meta, metaRot: 'meta' }),
          roas: semAds ? { vazio: semAds } : serie(d => { const a = ads(d), g = gast(a); return g > 0 ? vend(a) / g : null; }, { rot: 'ROAS', fmt: roasX, eixo: v => `${Math.round(v)}x`, meta: meta ? 100 / meta : null, metaRot: 'objetivo' }),
          fat: semBase ? { vazio: semBase } : serie(d => { const b = base(d); return b ? parseFloat(b.faturamento) || 0 : null; }, { rot: 'Faturamento da loja', fmt: R$, eixo: compR$ }),
          tacos: semBase ? { vazio: semBase } : serie(d => { const b = base(d); return b && b.faturamento > 0 ? (parseFloat(b.ads) || 0) / b.faturamento * 100 : null; }, { rot: 'TACOS', fmt: pct, eixo: eixoPct, meta, metaRot: 'meta' }),
        },
      });
    }

    // Venda total de cada anúncio no período (orgânico + ADS, sem cancelados), da base de
    // pedidos — denominador do TACOS do produto (gasto da campanha ÷ o que o produto vendeu).
    async function carregarVendasItemShp(contaId, periodo) {
      const k = `${contaId}:${periodo}`;
      if (state.vendasItemShp[k]) return;
      state.vendasItemShp[k] = { carregando: true };
      try {
        const de = janelasNegocio(periodo).atualDe, porItem = {};
        for (let off = 0; off < 40000; off += 1000) {
          const { data, error } = await _sb.from('glr_pedidos').select('itens').eq('marketplace', 'shopee').eq('conta_id', String(contaId)).eq('situacao', 'valido')
            .gte('criado_em', new Date(`${de}T00:00:00-03:00`).toISOString()).range(off, off + 999);
          if (error) throw error;
          for (const r of data || []) for (const it of (r.itens || [])) { const id = String(it.item_id || ''); if (id) porItem[id] = (porItem[id] || 0) + (parseFloat(it.preco) || 0) * (parseInt(it.qtd) || 1); }
          if ((data || []).length < 1000) break;
        }
        state.vendasItemShp[k] = { porItem };
      } catch (e) { state.vendasItemShp[k] = { erro: e.message || String(e) }; }
      render();
    }
    // teto de ADS do cliente (Plano de ação → TACOS) ou a meta da conta
    const tetoAdsDe = cfg => { try { const cli = GLR.ctx?.clienteDaConta?.('shopee', cfg.conta_id); const v = parseFloat(JSON.parse(localStorage.getItem('glr_metas_tacos') || '{}')[cli]); if (v > 0) return v; } catch (e) {} return parseFloat(cfg.meta_acos) || null; };
    const corTetoAds = (t, teto) => t == null || !teto ? '' : t === Infinity || t > teto * 1.3 ? 'var(--red)' : t > teto ? 'var(--yellow)' : 'var(--green)';

    // ── 5. Tabela de campanhas (por quê, não só o quê) ──
    const ORDENACAO = {
      nome: c => (c.nome || '').toLowerCase(), status: c => c.status || '', orcamento: c => c.budget || 0,
      gasto: c => c.gasto, impressoes: c => c.impressoes, cliques: c => c.cliques, ctr: c => c.ctr, pedidos: c => c.pedidos,
      gmv: c => c.gmv, acos: c => (c.acos === Infinity ? 1e12 : c.acos),
      roasMeta: c => c.roasTarget ?? -1, roas: c => (c.gasto > 0 ? c.gmv / c.gasto : -1),
      tacos: c => (c._tacosProd === Infinity ? 1e12 : c._tacosProd ?? -1), tacosProd: c => (c._tacosProd === Infinity ? 1e12 : c._tacosProd ?? -1),
    };

    function statusCampanha(contaId, c, cfg) {
      const st = (c.status || '').toLowerCase();
      if (st === 'ongoing') return { txt: 'Ativa', cor: 'var(--green)', anomalia: false };
      if (st === 'paused') {
        const pausa = logsDaConta(contaId).filter(l => l.tipo === 'decisao' && l.resultado === 'executado' && (l.dados?.pausada === true || /pausada/i.test(l.titulo || '')) && logEhDaCampanha(l, c)).sort(maisRecente)[0];
        const txt = !pausa ? 'Pausada (fora do agente)' : pausa.origem === 'cron' ? 'Pausada pelo agente' : 'Pausada por você';
        const anomalia = c.gasto > 0 && c.acos !== Infinity && !!cfg.meta_acos && c.acos <= cfg.meta_acos;
        return { txt, cor: 'var(--yellow)', anomalia };
      }
      if (st === 'ended') return { txt: 'Encerrada', cor: 'var(--text-muted)', anomalia: false };
      if (st === 'closed') return { txt: 'Fechada', cor: 'var(--text-muted)', anomalia: false };
      return { txt: c.status || '—', cor: 'var(--text-muted)', anomalia: false };
    }

    function renderTabelaCampanhas(cfg) {
      const contaId = cfg.conta_id, d = state.dadosAoVivoPorConta[contaId];
      const cab = `<div class="ag-sec-head">
        <div class="ag-sec-titulo">Campanhas <span class="ag-sec-sub">${periodoLabel(state.negocioPeriodo)} · ativas com atividade no período e todas as pausadas</span></div>
        <button class="btn btn-secondary btn-sm" ${state.carregandoDadosAoVivo ? 'disabled' : ''} onclick="window._agAtualizarDados()">Atualizar</button>
      </div>`;
      if (!d && state.carregandoDadosAoVivo) return `<div class="ag-hud-card" style="--ag-hud-accent:var(--accent-light);margin-bottom:var(--space-5);">${cab}<div class="ag-skel" style="height:180px;border-radius:10px;"></div></div>`;
      if (!d) {
        // Carrega sozinho (uma vez por conta), sem precisar clicar
        state.autoCampanhas = state.autoCampanhas || {};
        if (!state.autoCampanhas[contaId] && !state.carregandoDadosAoVivo) { state.autoCampanhas[contaId] = true; setTimeout(() => buscarDadosAoVivo(contaId, state.negocioPeriodo), 0); }
        return `<div class="ag-hud-card" style="--ag-hud-accent:var(--accent-light);margin-bottom:var(--space-5);">${cab}<div class="ag-vazio">⏳ Carregando as campanhas da Shopee…</div></div>`;
      }
      if (d.erro) return `<div class="ag-hud-card" style="--ag-hud-accent:var(--yellow);margin-bottom:var(--space-5);">${cab}<div class="ag-aviso ag-aviso-erro">⚠️ ${h(d.erro)} <button class="btn btn-secondary btn-sm" style="margin-left:var(--space-2);" onclick="window._agAtualizarDados()">Tentar de novo</button></div></div>`;
      if (!d.todasCampanhas?.length) return `<div class="ag-hud-card" style="--ag-hud-accent:var(--accent-light);margin-bottom:var(--space-5);">${cab}<div class="ag-vazio">Nenhuma campanha com atividade ${state.negocioPeriodo === 'hoje' ? 'hoje' : `em ${periodoLabel(state.negocioPeriodo)}`}.</div></div>`;

      const { col, dir } = state.tabOrdem;
      const acesso = ORDENACAO[col] || ORDENACAO.gasto;
      const st = c => (c.status || '').toLowerCase();
      const FILTROS_CAMP = { todas: () => true, ativas: c => st(c) === 'ongoing', pausadas: c => st(c) === 'paused' };
      const contagem = k => d.todasCampanhas.filter(FILTROS_CAMP[k]).length;
      const filtro = FILTROS_CAMP[state.tabFiltro] ? state.tabFiltro : 'todas';
      const abas = `<div class="ag-periodos" style="margin-bottom:var(--space-3);">
        ${[['todas', 'Todas'], ['ativas', 'Ativas'], ['pausadas', '⏸ Pausadas']].map(([k, l]) => `<button class="btn btn-sm ${filtro === k ? 'btn-primary' : 'btn-secondary'}" onclick="window._agTabFiltro('${k}')">${l} (${contagem(k)})</button>`).join('')}
      </div>`;
      // TACOS da campanha = gasto ÷ tudo o que os produtos dela venderam no período (orgânico + ADS).
      // Antes havia também o "TACOS (loja)" = gasto ÷ faturamento da loja inteira: só uma fatia, que somada dava o TACOS geral.
      const vis = state.vendasItemShp[`${contaId}:${state.negocioPeriodo}`];
      if (!vis) setTimeout(() => carregarVendasItemShp(contaId, state.negocioPeriodo), 0);
      const tetoAds = tetoAdsDe(cfg);
      d.todasCampanhas.forEach(c => {
        const vt = vis?.porItem && (c.itens || []).length ? c.itens.reduce((s, i) => s + (vis.porItem[i] || 0), 0) : null;
        const den = vt == null ? null : Math.max(vt, c.gmv || 0); // venda total nunca é menor que a venda por ADS (pedido ainda não chegou na base)
        c._vendaProd = den; c._tacosProd = den == null || !(c.gasto > 0) ? null : den > 0 ? c.gasto / den * 100 : Infinity;
      });
      const linhasOrd = d.todasCampanhas.filter(FILTROS_CAMP[filtro]).sort((a, b) => { const x = acesso(a), y = acesso(b); return (x < y ? -1 : x > y ? 1 : 0) * dir; });
      if (!linhasOrd.length) return `<div class="ag-hud-card" id="ag-tabela-campanhas" style="--ag-hud-accent:var(--accent-light);margin-bottom:var(--space-5);">${cab}${abas}<div class="ag-vazio">${filtro === 'pausadas' ? '✅ Nenhuma campanha pausada agora.' : 'Nenhuma campanha neste filtro.'}</div></div>`;
      const LIMITE = 10;
      const linhas = state.tabTodas ? linhasOrd : linhasOrd.slice(0, LIMITE);
      const th = (chave, rotulo, extra) => `<th class="ag-th-sort" onclick="window._agOrdenar('${chave}')">${rotulo}${col === chave ? (dir === 1 ? ' ▲' : ' ▼') : ''}${extra || ''}</th>`;
      const logs = logsDaConta(contaId);

      const linha = c => {
        const s = statusCampanha(contaId, c, cfg);
        const ult = logs.filter(l => (l.tipo === 'decisao' || (l.tipo === 'alerta' && l.resultado === 'so_alerta')) && logEhDaCampanha(l, c)).sort(maisRecente)[0];
        const ultHtml = ult
          ? `<span class="ag-camp-quando">${quandoCurto(ult.criado_em)}</span> ${ult.tipo === 'alerta' ? '<i>Sugestão pendente:</i> ' : ''}${h(textoAcao(ult))}<div class="ag-camp-motivo">${h(motivoCurto(ult.explicacao, 110))}</div>`
          : ((c.status || '').toLowerCase() === 'paused' ? '<span class="ag-camp-motivo">Sem registro do agente — pausada direto na Shopee.</span>' : '<span class="ag-camp-motivo">—</span>');
        const orc = c.budget > 0 ? R$(c.budget) : 'Sem limite';
        const roas = c.gasto > 0 ? c.gmv / c.gasto : null;
        const metaRoas = c.roasTarget != null ? `${fmtNum(c.roasTarget)}x` : '<span class="ag-camp-motivo" title="Campanha sem meta de ROAS: lance manual ou por palavra-chave">manual</span>';
        const corRoas = roas == null || c.roasTarget == null ? '' : roas >= c.roasTarget ? 'color:var(--green);' : roas >= c.roasTarget * 0.7 ? 'color:var(--yellow);' : 'color:var(--red);';
        const nomeJs = esc(c.nome).replace(/'/g, "\\'");
        const ativa = (c.status || '').toLowerCase() === 'ongoing', pausada = (c.status || '').toLowerCase() === 'paused';
        const cAcos = corAcos(c.acos, cfg);
        return `<tr id="ag-camp-${c.id}" style="--row-accent:${s.anomalia ? 'var(--red)' : s.cor};">
          <td style="max-width:260px;"><div class="ag-camp-nome">${h(c.nome)}</div><div class="ag-camp-id">ID ${c.id}</div></td>
          <td><span class="ag-action-chip" style="color:${s.cor};background:color-mix(in srgb,${s.cor} 10%,transparent);">${s.txt}</span>${s.anomalia ? `<div class="ag-camp-anom" title="Pausada com ACOS dentro da meta — vale checar se a pausa foi intencional.">⚠ pausada com ACOS bom</div>` : ''}</td>
          <td style="min-width:200px;max-width:280px;">${ultHtml}</td>
          <td class="ag-mono">${orc}</td>
          <td class="ag-mono">${metaRoas}</td>
          <td class="ag-mono">${R$(c.gasto)}</td>
          <td class="ag-mono">${(c.impressoes || 0).toLocaleString('pt-BR')}</td>
          <td class="ag-mono">${(c.cliques || 0).toLocaleString('pt-BR')}</td>
          <td class="ag-mono">${fmtPct(c.ctr, 2)}</td>
          <td class="ag-mono">${c.pedidos || 0}</td>
          <td class="ag-mono" style="font-weight:700;">${R$(c.gmv)}</td>
          <td class="ag-mono" style="font-weight:700;${cAcos ? `color:${cAcos};` : ''}">${fmtPct(c.acos)}</td>
          <td class="ag-mono" style="font-weight:700;${corRoas}">${roas == null ? '—' : `${fmtNum(roas)}x`}</td>
          <td class="ag-mono" style="font-weight:700;color:${corTetoAds(c._tacosProd, tetoAds) || 'inherit'};" title="${c._vendaProd != null ? `os produtos da campanha venderam ${R$(c._vendaProd)} no período (orgânico + ADS)` : (c.itens || []).length ? '' : 'campanha sem produto identificado'}">${vis?.carregando ? '…' : c._tacosProd === Infinity ? '∞' : c._tacosProd == null ? '—' : fmtPct(c._tacosProd)}</td>
          <td><details class="ag-menu"><summary title="Ações">⋯</summary><div class="ag-menu-lista">
            ${ativa ? `<button onclick="this.closest('details').removeAttribute('open');window._agBoostCampanha('${c.id}', '${nomeJs}', ${c.budget || 0}, ${c.roasTarget != null ? c.roasTarget : 'null'}, ${c.acos === Infinity ? 'Infinity' : c.acos})">Sugerir mais investimento</button>` : ''}
            ${ativa ? `<button onclick="this.closest('details').removeAttribute('open');window._agSugerirCampanha('${c.id}', 'pausar', '${nomeJs}')">⏸ Sugerir pausar</button>` : ''}
            ${pausada ? `<button onclick="this.closest('details').removeAttribute('open');window._agSugerirCampanha('${c.id}', 'retomar', '${nomeJs}')">▶ Sugerir reativar</button>` : ''}
            <button onclick="this.closest('details').removeAttribute('open');window._agUsarCampanhaManual('${c.id}', '${nomeJs}', ${c.budget || 0}, ${c.roasTarget != null ? c.roasTarget : 'null'}, ${pausada})">Ajustar à mão</button>
          </div></details></td>
        </tr>`;
      };
      return `<div class="ag-hud-card" id="ag-tabela-campanhas" style="--ag-hud-accent:var(--accent-light);margin-bottom:var(--space-5);">
        ${cab}
        ${abas}
        ${filtro === 'pausadas' ? '<div class="ag-nota" style="margin:calc(-1 * var(--space-1)) 0 var(--space-3);">Todas as campanhas pausadas na Shopee agora, inclusive as que não gastaram neste período. A coluna “Última ação” mostra quem pausou e por quê; as marcadas com ⚠ estão pausadas com o ACOS dentro da meta (candidatas a reativar). Use o menu ⋯ pra sugerir a reativação.</div>' : ''}
        <div style="overflow-x:auto;">
        <table class="ag-tech-table">
          <thead><tr>
            ${th('nome', 'Campanha')}${th('status', 'Status')}<th>Última ação do agente / motivo</th>${th('orcamento', 'Orçamento')}${th('roasMeta', `Meta ${sigla('ROAS')}`)}${th('gasto', 'Gasto')}${th('impressoes', 'Impressões')}${th('cliques', 'Cliques')}${th('ctr', sigla('CTR'))}${th('pedidos', 'Pedidos')}${th('gmv', sigla('GMV'))}${th('acos', sigla('ACOS'))}${th('roas', sigla('ROAS'))}${th('tacos', sigla('TACOS'), '')}<th></th>
          </tr></thead>
          <tbody>${linhas.map(linha).join('')}</tbody>
        </table>
        </div>
        ${linhasOrd.length > LIMITE ? `<div style="text-align:center;margin-top:10px;"><button class="btn btn-secondary btn-sm" onclick="window._agTabelaTodas()">${state.tabTodas ? 'Mostrar só as 10 primeiras' : `Ver todas (${linhasOrd.length})`}</button></div>` : ''}
        <div class="ag-nota" style="margin-top:10px;">“Sem limite” = campanha sem orçamento diário fixo. “Meta ${sigla('ROAS')}” = o ROAS objetivo configurado na campanha (“manual” = lance manual, sem meta); o ${sigla('ROAS')} fica verde quando bate a meta, amarelo até 70% dela e vermelho abaixo. ${sigla('TACOS')} da campanha = gasto ÷ tudo o que os produtos dela venderam no período (orgânico + ADS, sem cancelados) — verde até ${tetoAds ? fmtPct(tetoAds) : 'a meta'}, amarelo até 30% acima, vermelho além. Cores do ${sigla('ACOS')}: verde dentro da meta, amarelo acima da meta, vermelho perto do limite de pausa. Ações do menu ⋯ viram sugestões pra você aprovar em “Precisa de você”.</div>
      </div>`;
    }

    // ── 6. Seções secundárias, recolhidas por padrão ──
    function secaoColapsavel(chave, titulo, conteudo) {
      return `<details class="ag-sec" ${state.sec[chave] ? 'open' : ''} ontoggle="window._agToggleSec('${chave}', this.open)"><summary>${titulo}</summary><div class="ag-sec-corpo">${conteudo}</div></details>`;
    }
    function blocoABC(contaId) {
      const a = state.abcPorConta[contaId];
      if (!a && !state.carregandoABC) {
        return `<div class="ag-sec ag-linha-abc">🅰️ <b>Curva ABC de vendas</b> <span class="ag-sec-sub">ainda não gerada</span> <button class="btn btn-secondary btn-sm" onclick="window._agAnalisarABC()">Gerar Curva ABC</button></div>`;
      }
      return secaoColapsavel('abc', `🅰️ Curva ABC de vendas${a && !a.erro && a.alertas.length ? ` <span class="ag-contagem">${a.alertas.length} alerta(s)</span>` : ''}`, renderCurvaABC(contaId));
    }

    // ── GMV Max da Loja: acompanhamento (só leitura) ─────────────────────────
    // Campanha única de manutenção da Shopee que anuncia os produtos da loja que
    // NÃO estão nas campanhas em grupo/individuais. Produto de campanha individual
    // só cai nela quando a campanha é ENCERRADA (pausar não move). O agente não
    // ajusta essa campanha — só acompanha e reporta. Dados do motor de dados
    // (glr_sync_estado ads: gmv_max / gmv_max_vendas por dia; total de ADS no resumo).
    async function carregarGmvLoja(contaId, forcar = false) {
      if (state.carregandoGmvLoja[contaId] || (!forcar && state.gmvLojaPorConta[contaId])) return;
      state.carregandoGmvLoja[contaId] = true;
      try {
        const { data, error } = await _sb.from('glr_sync_estado').select('recurso,cursor,ultimo_sucesso')
          .eq('marketplace', 'shopee').eq('conta_id', String(contaId)).in('recurso', ['ads', 'resumo']);
        if (error) throw error;
        const ads = (data || []).find(r => r.recurso === 'ads'), res = (data || []).find(r => r.recurso === 'resumo');
        state.gmvLojaPorConta[contaId] = {
          ok: ads?.cursor?.versao === 2, tem: !!ads?.cursor?.tem_gmv_max,
          gasto: ads?.cursor?.gmv_max || {}, vendas: ads?.cursor?.gmv_max_vendas || {},
          desde: ads?.cursor?.gmv_hist_ate || null, totais: res?.cursor?.dias || {}, em: ads?.ultimo_sucesso,
        };
      } catch(e) { state.gmvLojaPorConta[contaId] = { erro: e.message || String(e) }; }
      state.carregandoGmvLoja[contaId] = false;
      if (state.contaAbertaId === contaId) render();
    }
    function renderGmvLoja(contaId) {
      const g = state.gmvLojaPorConta[contaId];
      if (!g) { carregarGmvLoja(contaId); return `<div class="ag-sec ag-linha-abc">🏪 <b>GMV Max da Loja</b> <span class="ag-sec-sub">⏳ carregando…</span></div>`; }
      if (g.erro) return `<div class="ag-sec ag-linha-abc">🏪 <b>GMV Max da Loja</b> <span class="ag-sec-sub">não consegui ler: ${h(g.erro)}</span></div>`;
      if (!g.ok) return `<div class="ag-sec ag-linha-abc">🏪 <b>GMV Max da Loja</b> <span class="ag-sec-sub">o servidor ainda está montando o histórico desta loja — aparece em alguns minutos.</span></div>`;
      if (!g.tem) return `<div class="ag-sec ag-linha-abc">🏪 <b>GMV Max da Loja</b> <span class="ag-sec-sub">esta loja não tem GMV Max da Loja ativo.</span></div>`;
      const brt = new Date(Date.now() - 3 * 3600 * 1000);
      const isoMenos = n => { const d = new Date(brt); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10); };
      const soma = (obj, de, ate) => Object.entries(obj).reduce((s, [d, v]) => d >= de && d <= ate ? s + (parseFloat(v) || 0) : s, 0);
      const somaTot = (de, ate) => Object.entries(g.totais).reduce((s, [d, v]) => d >= de && d <= ate ? s + (parseFloat(v.ads) || 0) : s, 0);
      // Mês até hoje (a GLR se guia pelo mês e pela projeção do mês) vs os
      // mesmos dias do mês anterior.
      const hoje = isoMenos(0), ontem = isoMenos(1);
      const mesIni = hoje.slice(0, 8) + '01', diaHoje = parseInt(hoje.slice(8, 10));
      const antIniD = new Date(`${mesIni}T12:00:00Z`); antIniD.setUTCMonth(antIniD.getUTCMonth() - 1);
      const antIni = antIniD.toISOString().slice(0, 10);
      const antFimD = new Date(antIniD); antFimD.setUTCDate(Math.min(diaHoje, new Date(antIniD.getUTCFullYear(), antIniD.getUTCMonth() + 1, 0).getDate()));
      const antFim = antFimD.toISOString().slice(0, 10);
      const diasMes = new Date(parseInt(hoje.slice(0, 4)), parseInt(hoje.slice(5, 7)), 0).getDate();
      const g7 = soma(g.gasto, mesIni, hoje), v7 = soma(g.vendas, mesIni, hoje), gAnt = soma(g.gasto, antIni, antFim), vAnt = soma(g.vendas, antIni, antFim);
      const tot7 = somaTot(mesIni, hoje);
      const de14 = antIni;
      const roas = (v, gg) => gg > 0 ? (v / gg).toFixed(1).replace('.', ',') : '—';
      const varPct = (a, b) => b > 0 ? `${a >= b ? '▲' : '▼'} ${Math.abs((a - b) / b * 100).toFixed(0)}%` : '';
      const cor = (a, b) => b > 0 ? (a >= b ? 'var(--green)' : 'var(--red)') : 'var(--text-muted)';
      const histOk = g.desde && g.desde <= Math.floor(new Date(`${de14}T00:00:00-03:00`).getTime() / 1000);
      const dias = [];
      for (let k = 7; k >= 0; k--) { const d = isoMenos(k); dias.push({ d, gasto: parseFloat(g.gasto[d]) || 0, vendas: parseFloat(g.vendas[d]) || 0 }); }
      const kpi = (rot, val, sub) => `<div class="ag-gmv-kpi"><div class="ag-gmv-rot">${rot}</div><div class="ag-gmv-val">${val}</div>${sub ? `<div class="ag-gmv-sub">${sub}</div>` : ''}</div>`;
      return `<div class="card ag-gmv">
        <div class="ag-sec-head"><div class="ag-sec-titulo">GMV Max da Loja <span class="ag-sec-sub">acompanhamento — o agente só reporta, não ajusta esta campanha</span></div></div>
        <div class="ag-gmv-kpis">
          ${kpi('Investimento no mês', R$(g7), `projeção do mês ${R$(g7 / diaHoje * diasMes)}${histOk ? ` · <span style="color:${cor(gAnt, g7)};">${varPct(g7, gAnt)}</span> vs mesmos dias do mês anterior` : ''}`)}
          ${kpi('Vendas no mês', R$(v7), histOk ? `<span style="color:${cor(v7, vAnt)};">${varPct(v7, vAnt)}</span> vs mesmos dias do mês anterior` : 'comparação com o mês anterior: histórico carregando')}
          ${kpi('ROAS do mês', roas(v7, g7), histOk ? `mês anterior (mesmos dias): ${roas(vAnt, gAnt)}` : '')}
          ${kpi('Parte do ADS da loja no mês', tot7 > 0 ? `${(g7 / tot7 * 100).toFixed(0)}%` : '—', tot7 > 0 ? `de ${R$(tot7)} investidos` : '')}
          ${kpi('Ontem', R$(parseFloat(g.gasto[ontem]) || 0), `vendas ${R$(parseFloat(g.vendas[ontem]) || 0)} · ROAS ${roas(parseFloat(g.vendas[ontem]) || 0, parseFloat(g.gasto[ontem]) || 0)}`)}
          ${kpi('Hoje até agora', R$(parseFloat(g.gasto[hoje]) || 0), `vendas ${R$(parseFloat(g.vendas[hoje]) || 0)}`)}
        </div>
        <div class="ag-gmv-serie" style="overflow-x:auto;"><table class="ag-gmv-tab"><thead><tr><th>Dia</th>${dias.map(x => `<th>${x.d.slice(8, 10)}/${x.d.slice(5, 7)}</th>`).join('')}</tr></thead><tbody>
          <tr><td>Investimento</td>${dias.map(x => `<td>${x.gasto ? R$(x.gasto) : '—'}</td>`).join('')}</tr>
          <tr><td>Vendas</td>${dias.map(x => `<td>${x.vendas ? R$(x.vendas) : '—'}</td>`).join('')}</tr>
          <tr><td>ROAS</td>${dias.map(x => `<td>${roas(x.vendas, x.gasto)}</td>`).join('')}</tr>
        </tbody></table></div>
        <div class="ag-nota">Campanha de manutenção: anuncia sozinha os produtos que <b>não</b> estão nas campanhas em grupo/individuais. Pausar uma campanha individual <b>não</b> manda o produto pra cá — só encerrando. O investimento dela já está dentro do ADS total e do ${sigla('TACOS')} da loja. Fonte: base automática${g.em ? `, atualizada ${quandoCurto(g.em)}` : ''}.</div>
      </div>`;
    }

    // ── Decisões automáticas (histórico, colapsado) ──
    // ── Relatórios diários ────────────────────────────────────
    function renderRelatorios(contaId) {
      const lista = state.relatorios.filter(r => r.conta_id === contaId);
      return `<div class="card" style="padding:20px 22px;margin-bottom:10px;">
        ${!lista.length ? `<div style="text-align:center;padding:30px;color:var(--text-muted);font-size:var(--fs-3);">Nenhum relatório ainda — sai amanhã de manhã se o piloto estiver ativo hoje.</div>` : `
        <div style="display:flex;flex-direction:column;gap:10px;max-height:420px;overflow-y:auto;">
          ${lista.map((r, i) => `
            <details ${i === 0 ? 'open' : ''} style="border:1px solid var(--border);border-radius:10px;padding:10px 14px;">
              <summary style="cursor:pointer;font-size:var(--fs-3);font-weight:600;">${new Date(r.data + 'T12:00:00').toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: 'short' })} — ${esc(r.cliente_nome || r.conta_id)}</summary>
              <div style="font-size:var(--fs-2);color:var(--text-secondary);margin-top:var(--space-2);line-height:1.6;white-space:pre-wrap;">${nl2br(r.resumo)}</div>
            </details>`).join('')}
        </div>`}
      </div>`;
    }

    // ── Chat ───────────────────────────────────────────────────
    // Painel flutuante do chat: fica acessível de qualquer ponto da tela (antes
    // ficava no fim da página, depois das configurações). Mora num contêiner
    // próprio (#ag-chat-root) e preserva rascunho, foco e rolagem entre os
    // re-renders da tela, senão cada carga de dados apagava o que estava sendo
    // digitado.
    const PERGUNTAS_RAPIDAS = [
      'Quais campanhas pausadas valem ser reativadas? Sugira a reativação e como otimizar cada uma.',
      'Como está a conta hoje?',
      'A conta está crescendo ou caindo contra o mês passado? Explique pelos produtos.',
      'Como está o cliente inteiro (todas as lojas, Shopee e Mercado Livre)?',
      'O que o agente fez nos últimos dias e funcionou?',
      'Quais campanhas devo olhar primeiro?',
      'Tem produto curva A em risco neste mês?',
    ];
    function mdLeve(t) {
      return h(t).replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>').replace(/^[-•]\s+/gm, '• ').replace(/\n/g, '<br>');
    }
    function contextoChatCurto(contaId) {
      const d = state.dadosAoVivoPorConta[contaId];
      if (state.carregandoDadosAoVivo && !d) return '⏳ carregando dados da conta...';
      if (!d) return 'sem dados da conta carregados ainda';
      if (d.erro) return '⚠️ dados da conta indisponíveis agora';
      return `${periodoLabel(d.periodo || state.negocioPeriodo)} · ${d.campanhasAtivas} ativa(s) · ${sigla('TACOS')} ${fmtPct(d.tacosGeral)} · dados de ${new Date(d.atualizadoEm).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
    }

    function renderChatDrawer(rolarParaFim) {
      const raiz = document.getElementById('ag-chat-root');
      if (!raiz) return;
      const cfg = state.contaAbertaId && state.contaAbertaId !== '__novo__' ? configDaConta(state.contaAbertaId) : null;
      if (!cfg || state.carregando) { raiz.innerHTML = ''; return; }

      const antigo = document.getElementById('ag-chat-input');
      const rascunho = antigo ? antigo.value : '';
      const tinhaFoco = !!antigo && document.activeElement === antigo;
      const msgsAntigo = document.getElementById('ag-chat-msgs');
      const noFim = !msgsAntigo || msgsAntigo.scrollHeight - msgsAntigo.scrollTop - msgsAntigo.clientHeight < 60;
      const rolagemAntiga = msgsAntigo ? msgsAntigo.scrollTop : 0;

      if (!state.chatAberto) {
        raiz.innerHTML = `<button class="ag-chat-fab" onclick="window._agChatToggle()" title="Conversar com o agente sobre esta conta">Perguntar ao agente</button>`;
        return;
      }
      raiz.innerHTML = `<div class="ag-chat-panel" role="dialog" aria-label="Conversa com o agente">
        <div class="ag-chat-head">
          <div style="min-width:0;">
            <div class="ag-chat-titulo">Agente · ${h(nomeExibicao(cfg))}</div>
            <div class="ag-chat-sub">${contextoChatCurto(cfg.conta_id)}</div>
          </div>
          <div class="ag-chat-head-acoes">
            <button onclick="window._agAtualizarDados()" title="Atualizar os dados que o agente enxerga" ${state.carregandoDadosAoVivo ? 'disabled' : ''}>🔄</button>
            <button onclick="window._agChatNova()" title="Começar uma conversa nova" ${state.chatMessages.length ? '' : 'disabled'}>↺</button>
            <button onclick="window._agChatToggle()" title="Fechar (Esc)">✕</button>
          </div>
        </div>
        <div class="ag-chat-msgs" id="ag-chat-msgs">
          ${!state.chatMessages.length ? `<div class="ag-chat-vazio">
            <div style="font-weight:700;margin-bottom:var(--space-1);">Pergunte ou peça uma ação</div>
            <div>Eu vejo os indicadores, as campanhas, o que o agente fez e a curva ABC desta conta. Pedidos de mudança viram sugestões em "Precisa de você" — nada é executado sem o seu aprovar.</div>
            <div class="ag-chat-chips">${PERGUNTAS_RAPIDAS.map((p, i) => `<button onclick="window._agPerguntar(${i})">${h(p)}</button>`).join('')}</div>
          </div>` : ''}
          ${state.chatMessages.map(m => `<div class="ag-chat-linha ${m.role === 'user' ? 'eu' : 'ag'}"><div class="ag-chat-balao">${mdLeve(m.content)}${m.ferramentas && m.ferramentas.length ? `<div class="ag-chat-fontes">Consultei: ${m.ferramentas.map(f => h(f.resumo) + (f.erro ? ' (falhou)' : '')).join(' · ')}</div>` : ''}</div></div>`).join('')}
          ${state.chatEnviando ? '<div class="ag-chat-linha ag"><div class="ag-chat-balao"><div class="ag-chat-digitando" style="padding:0 0 6px;"><span></span><span></span><span></span></div><div class="ag-chat-fontes" style="margin:0;border:none;padding:0;">Consultando os dados da conta na Shopee… perguntas que comparam períodos podem levar até 1–2 minutos.</div></div></div>' : ''}
        </div>
        <div class="ag-chat-entrada">
          <textarea id="ag-chat-input" rows="1" placeholder="Pergunte sobre a conta ou peça uma ação…" aria-label="Mensagem para o agente"
            oninput="this.style.height='auto';this.style.height=Math.min(this.scrollHeight,120)+'px'"
            onkeydown="if(event.key==='Enter'&&!event.shiftKey){event.preventDefault();window._agEnviarChat();}else if(event.key==='Escape'){window._agChatToggle();}"></textarea>
          <button class="btn btn-primary btn-sm" ${state.chatEnviando ? 'disabled' : ''} onclick="window._agEnviarChat()">Enviar</button>
        </div>
        <div class="ag-chat-dica">Enter envia · Shift+Enter quebra a linha</div>
      </div>`;

      const novoInput = document.getElementById('ag-chat-input');
      if (novoInput) {
        novoInput.value = rascunho;
        if (rascunho) { novoInput.style.height = 'auto'; novoInput.style.height = Math.min(novoInput.scrollHeight, 120) + 'px'; }
        if (tinhaFoco || rolarParaFim) { novoInput.focus(); novoInput.setSelectionRange(novoInput.value.length, novoInput.value.length); }
      }
      const msgs = document.getElementById('ag-chat-msgs');
      if (msgs) msgs.scrollTop = (rolarParaFim || noFim) ? msgs.scrollHeight : rolagemAntiga;
    }

    function perguntarRapido(i) {
      const input = document.getElementById('ag-chat-input');
      if (!input) return;
      input.value = PERGUNTAS_RAPIDAS[i];
      enviarChat();
    }

    // ── Shell ────────────────────────────────────────────────
    function renderShell() {
      const root = document.getElementById('ag-root');
      if (!root) return;
      setTimeout(montarDesempenho, 0); // painel de desempenho acompanha a conta aberta
      if (state.carregando) {
        root.innerHTML = `<div style="text-align:center;padding:60px;color:var(--text-muted);">⏳ Carregando agente...</div>`;
        return;
      }

      // Portfólio: mais de 1 conta configurada e nenhuma aberta.
      if (state.contaAbertaId == null) {
        root.innerHTML = state.contas.length
          ? renderPortfolio()
          : `<div style="text-align:center;padding:50px;color:var(--text-muted);font-size:var(--fs-3);">Nenhuma conta configurada ainda.</div>${renderConfig()}`;
        return;
      }

      const cfg = state.contaAbertaId === '__novo__' ? null : configDaConta(state.contaAbertaId);
      const voltar = state.contas.length > 0 ? `<button class="btn btn-secondary btn-sm" style="margin-bottom:var(--space-4);" onclick="window._agVoltarPortfolio()">← Voltar</button>` : '';

      if (!cfg) {
        // '__novo__' ou conta_id que ainda não tem linha salva — só o form.
        root.innerHTML = `${voltar}${renderConfig()}`;
        return;
      }

      // Setores (abas): cada um mostra só o que precisa — mesmos blocos de antes.
      const aba = ['geral', 'acoes', 'campanhas', 'produtos', 'config', 'historico'].includes(state.aba) ? state.aba : 'geral';
      const nPend = contagemPendencias(cfg.conta_id);
      const PER = [['hoje', 'Hoje'], ['7', '7 dias'], ['15', '15 dias'], ['30', '30 dias'], ['mes', 'Mês atual']];
      const ABAS = [['geral', 'Visão geral'], ['acoes', 'Ações'], ['campanhas', 'Campanhas'], ['produtos', 'Produtos'], ['config', 'Configuração'], ['historico', 'Histórico']];
      const barra = `<div class="ag-abas">
        <div class="ag-abas-lista">${ABAS.map(([k, t]) => `<button class="ag-aba ${aba === k ? 'on' : ''}" onclick="window._agAba('${k}')">${t}${k === 'acoes' && nPend ? ` <span class="ag-aba-n">${nPend}</span>` : ''}</button>`).join('')}</div>
        <div class="tabs ag-abas-per">${PER.map(([v, l]) => `<button class="tab-btn ${state.negocioPeriodo === v ? 'active' : ''}" onclick="window._agMudarPeriodo('${v}')">${l}</button>`).join('')}</div>
      </div>`;
      let corpo = '';
      if (aba === 'geral') corpo = `${renderKPIs(cfg)}${resumoPendencias(cfg.conta_id, nPend)}${renderComparativoVisualizacoes(cfg)}`;
      else if (aba === 'acoes') corpo = `${renderPrecisaDeVoce(cfg.conta_id)}${renderResultadosAds(cfg.conta_id)}${renderTimeline(cfg.conta_id)}<div class="ag-secundarias">${renderAcaoManual(cfg.conta_id)}</div>`;
      else if (aba === 'campanhas') { const funil = renderImpressoesCliquesVendas(cfg.conta_id); corpo = `${renderResumoShopee(cfg)}${renderTabelaCampanhas(cfg)}${renderGmvLoja(cfg.conta_id)}<div class="ag-secundarias">${secaoColapsavel('funil', 'Funil de ADS (impressões → cliques → pedidos)', funil || '<div class="ag-vazio">Sem dados de ADS no período.</div>')}</div>`; }
      else if (aba === 'produtos') corpo = `<div class="ag-secundarias">${blocoABC(cfg.conta_id)}</div>`;
      else if (aba === 'config') corpo = renderRegras(cfg);
      else corpo = `${renderLog(cfg.conta_id)}<div class="ag-secundarias">${secaoColapsavel('relatorios', 'Relatórios diários (gerados às 07:00 sobre o dia anterior)', renderRelatorios(cfg.conta_id))}</div>`;
      root.innerHTML = `${renderCabecalho(cfg)}${barra}<div class="ag-setor ag-setor-${aba}">${corpo}</div>`;
      // o painel "Desempenho de ADS" fica fora do ag-root: aparece só em Campanhas
      const des = document.getElementById('ag-desempenho'); if (des) des.style.display = aba === 'campanhas' ? '' : 'none';
    }
    // Mesma contagem do "Precisa de você"
    function contagemPendencias(contaId) {
      const logs = logsDaConta(contaId);
      const tresDias = Date.now() - 3 * 86400000;
      const pend = logs.filter(l => l.tipo === 'alerta' && l.resultado === 'so_alerta').length;
      const falhas = logs.filter(l => l.tipo === 'decisao' && l.resultado === 'erro' && new Date(l.criado_em).getTime() > tresDias).length;
      return pend + falhas + (reativacoesPendentes(contaId).length ? 1 : 0);
    }
    // Resumo na Visão geral: as 3 mais recentes + atalho para a aba Ações
    function resumoPendencias(contaId, n) {
      if (!n) return '<div class="ag-resumo-pend ag-resumo-ok">Nada pendente — o agente não precisa de você agora.</div>';
      const pend = logsDaConta(contaId).filter(l => l.tipo === 'alerta' && l.resultado === 'so_alerta').sort(maisRecente).slice(0, 3);
      return `<div class="ag-resumo-pend">
        <div class="ag-resumo-cab"><b>Precisa de você</b> <span class="ag-aba-n">${n}</span><span style="flex:1"></span><button class="btn btn-ghost btn-sm" onclick="window._agAba('acoes')">Ver todas →</button></div>
        ${pend.map(l => { const d = descreverAcao(l); return `<div class="ag-resumo-li" onclick="window._agAba('acoes')"><span class="ag-resumo-dot"></span><span class="ag-resumo-t">${d.nomeCampanha || esc(l.titulo)}</span>${d.acaoLabel ? `<span class="ag-resumo-tag">${d.acaoLabel}</span>` : ''}</div>`; }).join('')}
      </div>`;
    }
    window._agAba = k => { state.aba = k; try { localStorage.setItem('glr_ag_aba', k); } catch (e) {} render(); window.scrollTo({ top: 0 }); };

    el.innerHTML = `<div class="page">
      <div class="ag-titulo-pagina">
        <details class="ag-como">
          <summary title="Como o agente funciona">ⓘ Como funciona</summary>
          <div class="ag-como-corpo">Todo dia às 07:00 o agente revisa cada conta com o piloto ligado contra as regras da seção "Guardrails do piloto": pausa, reativa e ajusta orçamento ou meta de <abbr class="ag-sigla" title="Retorno sobre o investimento: quantos reais vendidos para cada R$ 1 gasto.">ROAS</abbr> sozinho quando a mudança está dentro da faixa combinada. O que passa do limite, ou que ele não pode decidir sozinho, aparece em "Precisa de você" pra você aprovar ou rejeitar.</div>
        </details>
      </div>
      <div id="ag-root"></div>
      <div id="ag-desempenho"></div>
      <div id="ag-chat-root"></div>
      <style>
        .ag-saldos { padding:16px 18px; margin-bottom:18px; }
        .ag-saldos-top { display:flex; justify-content:space-between; gap:var(--space-3); flex-wrap:wrap; align-items:flex-start; margin-bottom:10px; }
        .ag-saldos-t { font-size:var(--fs-4); font-weight:700; }
        .ag-saldos-sub { font-size:var(--fs-2); color:var(--text-muted); line-height:1.5; margin-top:2px; }
        .ag-saldos-tab { width:100%; border-collapse:collapse; font-size:var(--fs-3); font-variant-numeric:tabular-nums; }
        .ag-saldos-tab th { text-align:left; font-size:var(--fs-1); font-weight:600; color:var(--text-muted); padding:7px 10px; border-bottom:1px solid var(--border); white-space:nowrap; }
        .ag-saldos-tab td { padding:9px 10px; border-bottom:1px solid var(--border); vertical-align:middle; }
        .ag-saldos-tab .num { text-align:right; white-space:nowrap; }
        .ag-saldos-tab tr:last-child td { border-bottom:none; }
        .ag-saldos-link { cursor:pointer; } .ag-saldos-link:hover td { background:var(--bg-subtle); }
        .ag-saldo-pill { display:inline-block; font-size:var(--fs-1); font-weight:650; padding:2px 8px; border-radius:99px; color:var(--c); background:color-mix(in srgb,var(--c) 12%,transparent); white-space:nowrap; }
        .ag-saldos-err { font-size:var(--fs-1); color:var(--text-muted); margin-top:3px; max-width:340px; }
        .ag-chat-fab { position:fixed; right:22px; bottom:22px; z-index:40; padding:12px 18px; border:none; border-radius:99px; background:var(--accent); color:#fff; font-size:var(--fs-3); font-weight:700; cursor:pointer; box-shadow:0 8px 24px rgba(99,102,241,.45); }
        .ag-chat-fab:hover { background:var(--accent-strong); }
        .ag-chat-panel { position:fixed; right:22px; bottom:22px; z-index:41; width:min(430px, calc(100vw - 24px)); height:min(680px, calc(100vh - 110px)); display:flex; flex-direction:column; background:var(--bg-card); border:1px solid var(--border); border-radius:16px; box-shadow:0 18px 50px rgba(0,0,0,.28); overflow:hidden; }
        .ag-chat-head { display:flex; align-items:center; justify-content:space-between; gap:10px; padding:12px 14px; border-bottom:1px solid var(--border); background:linear-gradient(135deg, rgba(99,102,241,.14), transparent); }
        .ag-chat-titulo { font-size:var(--fs-3); font-weight:700; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
        .ag-chat-sub { font-size:var(--fs-1); color:var(--text-muted); margin-top:2px; }
        .ag-chat-head-acoes { display:flex; gap:var(--space-1); flex-shrink:0; }
        .ag-chat-head-acoes button { width:30px; height:30px; border:none; border-radius:8px; background:transparent; color:var(--text-muted); font-size:var(--fs-4); cursor:pointer; }
        .ag-chat-head-acoes button:hover:not(:disabled) { background:var(--bg-card-hover,var(--bg-subtle)); color:var(--text-primary,inherit); }
        .ag-chat-head-acoes button:disabled { opacity:.35; cursor:default; }
        .ag-chat-msgs { flex:1; overflow-y:auto; padding:14px; display:flex; flex-direction:column; gap:10px; scroll-behavior:smooth; }
        .ag-chat-vazio { font-size:var(--fs-2); line-height:1.6; color:var(--text-muted); padding:6px 2px; }
        .ag-chat-chips { display:flex; flex-direction:column; gap:7px; margin-top:var(--space-3); }
        .ag-chat-chips button { text-align:left; padding:9px 12px; border:1px solid var(--border); border-radius:10px; background:var(--bg-card-hover,var(--bg-subtle)); color:var(--text-primary,inherit); font-size:var(--fs-2); cursor:pointer; }
        .ag-chat-chips button:hover { border-color:var(--accent); }
        .ag-chat-fontes { margin-top:var(--space-2); padding-top:6px; border-top:1px dashed var(--border); font-size:var(--fs-1); line-height:1.45; color:var(--text-muted); }
        .ag-chat-linha { display:flex; }
        .ag-chat-linha.eu { justify-content:flex-end; }
        .ag-chat-balao { max-width:90%; padding:9px 13px; border-radius:14px; font-size:var(--fs-3); line-height:1.55; word-break:break-word; }
        .ag-chat-linha.eu .ag-chat-balao { background:var(--accent); color:#fff; border-bottom-right-radius:4px; }
        .ag-chat-linha.ag .ag-chat-balao { background:var(--bg-card-hover,var(--bg-subtle)); color:var(--text-primary,inherit); border-bottom-left-radius:4px; }
        .ag-chat-digitando { display:flex; gap:var(--space-1); align-items:center; padding:12px 14px; }
        .ag-chat-digitando span { width:6px; height:6px; border-radius:50%; background:var(--text-muted); animation:ag-ponto 1.2s infinite ease-in-out; }
        .ag-chat-digitando span:nth-child(2) { animation-delay:.15s; } .ag-chat-digitando span:nth-child(3) { animation-delay:.3s; }
        @keyframes ag-ponto { 0%,80%,100% { opacity:.3; transform:translateY(0); } 40% { opacity:1; transform:translateY(-3px); } }
        .ag-chat-entrada { display:flex; align-items:flex-end; gap:var(--space-2); padding:10px 12px 4px; border-top:1px solid var(--border); }
        .ag-chat-entrada textarea { flex:1; resize:none; max-height:120px; padding:9px 12px; border:1px solid var(--border); border-radius:10px; background:var(--bg-card); color:var(--text-primary,inherit); font:inherit; font-size:var(--fs-3); line-height:1.45; }
        .ag-chat-entrada textarea:focus { outline:2px solid var(--accent); outline-offset:-1px; }
        .ag-chat-dica { padding:0 14px 8px; font-size:var(--fs-1); color:var(--text-muted); }
        @media (max-width:640px) { .ag-chat-panel { right:8px; bottom:8px; height:calc(100vh - 80px); } }
        @media (prefers-reduced-motion:reduce) { .ag-chat-digitando span { animation:none; } .ag-chat-msgs { scroll-behavior:auto; } }
        @media (max-width:980px){.ag-grid-resp{grid-template-columns:1fr !important;}}

        .ag-titulo-pagina { display:flex; align-items:center; gap:14px; flex-wrap:wrap; margin-bottom:14px; }
        .ag-titulo-pagina .ag-hero-title { color:var(--text-primary,inherit); font-size:var(--fs-5); }
        .ag-como summary { cursor:pointer; font-size:var(--fs-2); color:var(--text-muted); list-style:none; padding:3px 10px; border:1px solid var(--border); border-radius:99px; }
        .ag-como summary::-webkit-details-marker { display:none; }
        .ag-como-corpo { position:absolute; z-index:5; max-width:520px; margin-top:6px; padding:12px 14px; background:var(--bg-card); border:1px solid var(--border); border-radius:10px; font-size:var(--fs-2); line-height:1.6; box-shadow:0 8px 24px rgba(0,0,0,.18); }
        .ag-como { position:relative; }
        .ag-sigla { text-decoration:underline dotted; cursor:help; }
        .ag-topbar { display:flex; align-items:center; justify-content:space-between; gap:12px 18px; flex-wrap:wrap; padding:var(--space-3) var(--space-4); margin-bottom:14px; border:1px solid var(--border); border-left:4px solid var(--ag-hud-accent,var(--accent)); border-radius:12px; background:var(--bg-card); }
        .ag-topbar-l, .ag-topbar-r { display:flex; align-items:center; gap:10px 14px; flex-wrap:wrap; }
        .ag-sel-conta { width:auto; min-width:170px; font-weight:700; }
        .ag-combo { position:relative; }
        .ag-combo-btn { text-align:left; cursor:pointer; min-width:220px; max-width:320px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
        .ag-combo-painel { position:absolute; top:calc(100% + 6px); left:0; z-index:40; width:min(360px, calc(100vw - 32px)); background:var(--bg-card); border:1px solid var(--border); border-radius:12px; box-shadow:0 12px 32px rgba(15,23,42,.18); padding:var(--space-2); }
        .ag-combo-painel .form-input { width:100%; margin-bottom:6px; }
        .ag-combo-lista { max-height:320px; overflow-y:auto; display:flex; flex-direction:column; gap:2px; }
        .ag-combo-item { display:flex; flex-direction:column; align-items:flex-start; gap:1px; text-align:left; border:none; background:none; padding:8px 10px; border-radius:8px; font:inherit; font-size:var(--fs-3); color:var(--text-primary); cursor:pointer; }
        .ag-combo-item small { font-size:var(--fs-1); color:var(--text-muted); } .ag-combo-item small.pausado { color:var(--yellow); }
        .ag-combo-item.on { background:color-mix(in srgb, var(--accent) 12%, transparent); } .ag-combo-item.atual b::after { content:' · atual'; font-weight:400; color:var(--text-muted); font-size:var(--fs-1); }
        .ag-combo-vazio { padding:var(--space-3); font-size:var(--fs-3); color:var(--text-muted); text-align:center; }
        .ag-combo-rod { display:flex; justify-content:space-between; gap:var(--space-2); border-top:1px solid var(--border); margin-top:6px; padding-top:6px; }
        .ag-combo-rod button { border:none; background:none; color:var(--accent); font:inherit; font-size:var(--fs-2); cursor:pointer; padding:4px 6px; }
        .ag-busca-port { display:flex; align-items:center; gap:var(--space-3); margin:0 0 14px; flex-wrap:wrap; } .ag-busca-port .form-input { max-width:360px; flex:1; min-width:200px; } .ag-busca-port span { font-size:var(--fs-2); color:var(--text-muted); }
        .ag-saude-pill { font-size:var(--fs-2); font-weight:700; padding:4px 11px; border-radius:99px; white-space:nowrap; }
        .ag-topbar-run { font-size:var(--fs-2); color:var(--text-muted); }
        .ag-toggle { display:inline-flex; align-items:center; gap:7px; font-size:var(--fs-2); font-weight:700; cursor:pointer; }
        .ag-toggle input { position:absolute; opacity:0; pointer-events:none; }
        .ag-toggle-trilho { width:34px; height:19px; border-radius:99px; background:var(--text-muted); position:relative; transition:background .15s; flex-shrink:0; }
        .ag-toggle-trilho::after { content:''; position:absolute; top:2px; left:2px; width:15px; height:15px; border-radius:50%; background:#fff; transition:transform .15s; }
        .ag-toggle input:checked + .ag-toggle-trilho { background:var(--cyan); }
        .ag-toggle input:checked + .ag-toggle-trilho::after { transform:translateX(15px); }
        .ag-toggle input:focus-visible + .ag-toggle-trilho { outline:2px solid var(--accent); outline-offset:2px; }
        .ag-aviso { margin:-6px 0 14px; padding:9px 13px; border-radius:8px; font-size:var(--fs-2); line-height:1.5; }
        .ag-aviso-ok { background:#16a34a1a; border:1px solid #16a34a55; color:var(--green); }
        .ag-aviso-erro { background:#dc26261a; border:1px solid var(--red); color:var(--red); margin-top:0; }
        .ag-aviso-aten { background:#d977061a; border:1px solid var(--yellow); color:var(--yellow); margin:10px 0 0; }
        .ag-nada { margin-bottom:14px; padding:8px 14px; font-size:var(--fs-2); color:var(--green); background:#16a34a12; border:1px solid #16a34a33; border-radius:10px; }
        .ag-nota { margin-top:10px; font-size:var(--fs-1); line-height:1.6; color:var(--text-muted); }
        .ag-res-kpis { display:grid; grid-template-columns:repeat(auto-fit,minmax(160px,1fr)); gap:14px; margin-top:6px; }
        .ag-res-rot { font-size:var(--fs-2); color:var(--text-secondary); }
        .ag-res-val { font-size:var(--fs-5); font-weight:650; font-variant-numeric:tabular-nums; }
        .ag-res-sub { font-size:var(--fs-1); color:var(--text-muted); }
        .ag-res-tipos { display:flex; gap:14px; flex-wrap:wrap; margin-top:var(--space-3); font-size:var(--fs-2); color:var(--text-secondary); }
        .ag-res-lista { margin-top:var(--space-3); border:1px solid var(--border); border-radius:10px; overflow:hidden; }
        .ag-res-li { display:grid; grid-template-columns:110px minmax(0,1fr) auto auto; gap:4px 14px; align-items:center; padding:9px 14px; border-left:4px solid var(--c); border-bottom:1px solid var(--border); }
        .ag-res-li:last-child { border-bottom:none; }
        .ag-res-tipo { font-size:var(--fs-1); font-weight:650; color:var(--text-secondary); }
        .ag-res-nome { font-size:var(--fs-3); font-weight:650; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
        .ag-res-ver { font-size:var(--fs-2); font-weight:650; color:var(--c); white-space:nowrap; }
        @media (max-width:800px) { .ag-res-li { grid-template-columns:1fr auto; } .ag-res-li > div { grid-column:1/-1; } }
        .ag-vazio { padding:18px 6px; font-size:var(--fs-3); color:var(--text-muted); text-align:center; }
        .ag-sec-head { display:flex; align-items:center; justify-content:space-between; gap:10px 16px; flex-wrap:wrap; margin-bottom:14px; }
        .ag-sec-titulo { font-size:var(--fs-3); font-weight:700; }
        .ag-sec-sub { display:block; font-size:var(--fs-1); font-weight:400; color:var(--text-muted); margin-top:2px; }
        .ag-contagem { display:inline-block; min-width:20px; padding:0 7px; margin-left:var(--space-1); border-radius:99px; background:var(--yellow); color:#fff; font-size:var(--fs-1); font-weight:700; text-align:center; line-height:19px; vertical-align:middle; }
        .ag-periodos { display:flex; gap:6px; flex-wrap:wrap; }
        .ag-lista-precisa { display:flex; flex-direction:column; gap:var(--space-2); }
        .ag-precisa-item { display:flex; align-items:center; justify-content:space-between; gap:var(--space-3); flex-wrap:wrap; padding:10px 12px; border:1px solid var(--border); border-left:3px solid var(--c); border-radius:8px; background:var(--bg-card-hover,var(--bg-subtle)); }
        .ag-precisa-corpo { flex:1; min-width:240px; }
        .ag-precisa-titulo { font-size:var(--fs-3); font-weight:700; line-height:1.5; }
        .ag-precisa-depara { font-size:var(--fs-2); margin-top:var(--space-1); }
        .ag-precisa-motivo { font-size:var(--fs-1); color:var(--text-secondary,var(--text-muted)); margin-top:var(--space-1); line-height:1.5; }
        .ag-precisa-acoes { display:flex; gap:6px; flex-shrink:0; }
        .ag-btn-ok { background:#16a34a1a; color:var(--green); border:1px solid #16a34a55; }
        .ag-btn-no { background:#dc26261a; color:var(--red); border:1px solid #dc262655; }
        .ag-kpi-grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(190px,1fr)); gap:var(--space-3); }
        .ag-kpi { position:relative; border-radius:12px; padding:13px 15px; border:1px solid var(--border); background:var(--bg-card-hover,var(--bg-subtle)); overflow:hidden; min-height:92px; }
        .ag-kpi::before { content:''; position:absolute; left:0; top:0; bottom:0; width:3px; background:var(--ag-hud-accent,var(--accent)); }
        .ag-kpi .ag-hud-value { font-size:var(--fs-5); }
        .ag-meter { position:relative; height:6px; border-radius:99px; background:var(--border); margin:2px 0 6px; }
        .ag-meter-fill { height:100%; border-radius:99px; }
        .ag-meter-meta { position:absolute; top:-3px; width:2px; height:12px; background:var(--text-primary,#111); opacity:.55; }
        .ag-skel { background:linear-gradient(90deg,var(--border) 25%,transparent 50%,var(--border) 75%); background-size:200% 100%; animation:ag-brilho 1.3s infinite linear; border:none; }
        @keyframes ag-brilho { to { background-position:-200% 0; } }
        .ag-tl { display:flex; flex-direction:column; gap:0; }
        .ag-tl-item { display:flex; gap:var(--space-3); padding:10px 0 10px 12px; border-left:3px solid var(--c); margin-left:var(--space-1); border-bottom:1px solid var(--border); }
        .ag-tl-item:last-child { border-bottom:none; }
        .ag-tl-quando { width:92px; flex-shrink:0; font-size:var(--fs-1); color:var(--text-muted); padding-top:2px; }
        .ag-tl-corpo { flex:1; font-size:var(--fs-2); line-height:1.55; min-width:0; }
        .ag-tl-meta { display:flex; flex-wrap:wrap; align-items:center; gap:6px; margin-top:5px; }
        .ag-tl-motivo { font-size:var(--fs-1); color:var(--text-muted); }
        .ag-link { color:var(--accent-light,var(--accent-light)); font-weight:700; text-decoration:none; }
        .ag-link:hover { text-decoration:underline; }
        .ag-th-sort { cursor:pointer; user-select:none; white-space:nowrap; }
        .ag-th-sort:hover { color:var(--text-primary,inherit); }
        .ag-tech-table td.ag-mono { white-space:nowrap; }
        .ag-camp-nome { font-weight:700; line-height:1.4; }
        .ag-camp-id { font-size:var(--fs-1); color:var(--text-muted); font-weight:400; }
        .ag-camp-quando { font-size:var(--fs-1); color:var(--text-muted); }
        .ag-camp-motivo { font-size:var(--fs-1); color:var(--text-muted); font-weight:400; line-height:1.45; }
        .ag-camp-anom { margin-top:var(--space-1); font-size:var(--fs-1); font-weight:700; color:var(--red); }
        .ag-tech-table tbody td { font-weight:400; }
        .ag-tech-table tbody td:first-child { font-weight:400; }
        .ag-linha-destaque td { background:#6366f126 !important; transition:background .3s; }
        .ag-menu { position:relative; }
        .ag-menu summary { list-style:none; cursor:pointer; font-size:var(--fs-5); line-height:1; padding:2px 9px; border-radius:6px; border:1px solid var(--border); color:var(--text-muted); }
        .ag-menu summary::-webkit-details-marker { display:none; }
        .ag-menu-lista { position:absolute; right:0; z-index:6; min-width:210px; margin-top:var(--space-1); padding:5px; display:flex; flex-direction:column; background:var(--bg-card); border:1px solid var(--border); border-radius:8px; box-shadow:0 8px 24px rgba(0,0,0,.2); }
        .ag-menu-lista button { text-align:left; background:none; border:none; color:inherit; font-size:var(--fs-2); padding:8px 10px; border-radius:6px; cursor:pointer; }
        .ag-menu-lista button:hover { background:var(--bg-card-hover,var(--bg-subtle)); }
        .ag-regras-resumo p, .ag-regras-live p { margin:0 0 var(--space-2); font-size:var(--fs-3); line-height:1.65; }
        .ag-regras-aviso { color:var(--yellow); font-weight:700; }
        .ag-regras-salvo { font-size:var(--fs-2); font-weight:700; color:var(--green); align-self:center; }
        .ag-regras-grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(250px,1fr)); gap:14px; }
        .ag-regra-bloco { padding:14px; border:1px solid var(--border); border-top:3px solid var(--c); border-radius:12px; background:var(--bg-card-hover,var(--bg-subtle)); }
        .ag-regra-tit { font-size:var(--fs-3); font-weight:700; margin-bottom:var(--space-3); }
        .ag-campo { margin-bottom:var(--space-3); }
        .ag-campo:last-child { margin-bottom:0; }
        .ag-campo-label { display:block; font-size:var(--fs-2); font-weight:700; margin-bottom:5px; }
        .ag-campo-grupo { display:flex; align-items:stretch; }
        .ag-campo-grupo .form-input { border-top-right-radius:0; border-bottom-right-radius:0; min-width:0; }
        .ag-campo-sufixo { display:flex; align-items:center; padding:0 10px; border:1px solid var(--border); border-left:none; border-radius:0 8px 8px 0; background:var(--bg-card); color:var(--text-muted); font-size:var(--fs-1); font-weight:700; white-space:nowrap; }
        .ag-campo-dica { margin-top:var(--space-1); font-size:var(--fs-1); line-height:1.45; color:var(--text-muted); }
        .ag-avancado { margin-top:14px; }
        .ag-avancado > summary { cursor:pointer; font-size:var(--fs-2); font-weight:700; color:var(--text-muted); }
        .ag-regras-live { margin-top:var(--space-4); padding:12px 14px; border:1px dashed var(--border); border-radius:12px; }
        .ag-regras-live-tit { font-size:var(--fs-1); font-weight:700; text-transform:none; letter-spacing:0; color:var(--text-muted); margin-bottom:6px; }
        .ag-regras-rodape { display:flex; align-items:center; justify-content:flex-end; gap:10px; flex-wrap:wrap; margin-top:14px; }
        .ag-regras-estado { margin-right:auto; font-size:var(--fs-2); font-weight:700; color:var(--yellow); }
        .ag-log-dia { margin:14px 0 4px; font-size:var(--fs-1); font-weight:700; text-transform:none; letter-spacing:0; color:var(--text-muted); }
        .ag-log-dia:first-child { margin-top:0; }
        .ag-log-item { border-left:3px solid var(--c); margin-bottom:var(--space-1); border-radius:0 8px 8px 0; background:var(--bg-card-hover,var(--bg-subtle)); }
        .ag-log-item > summary { display:flex; align-items:center; gap:var(--space-2); flex-wrap:wrap; padding:var(--space-2) var(--space-3); cursor:pointer; list-style:none; font-size:var(--fs-2); }
        .ag-log-item > summary::-webkit-details-marker { display:none; }
        .ag-log-hora { font-size:var(--fs-1); color:var(--text-muted); font-variant-numeric:tabular-nums; min-width:36px; }
        .ag-log-titulo { flex:1; min-width:180px; font-weight:600; }
        .ag-log-origem { font-size:var(--fs-1); color:var(--text-muted); }
        .ag-log-corpo { padding:2px 14px 12px 56px; font-size:var(--fs-2); line-height:1.6; color:var(--text-secondary,inherit); }
        .ag-secundarias { margin-bottom:var(--space-5); }
        .ag-gmv { padding:16px 18px; margin-bottom:var(--space-5); }
        .ag-gmv-kpis { display:grid; grid-template-columns:repeat(auto-fit,minmax(150px,1fr)); gap:10px; margin:10px 0 12px; }
        .ag-gmv-kpi { background:var(--bg-surface); border:1px solid var(--border); border-radius:10px; padding:10px 12px; }
        .ag-gmv-rot { font-size:var(--fs-1); color:var(--text-muted); text-transform:none; letter-spacing:0; }
        .ag-gmv-val { font-size:var(--fs-4); font-weight:700; margin-top:2px; font-variant-numeric:tabular-nums; }
        .ag-gmv-sub { font-size:var(--fs-1); color:var(--text-muted); margin-top:2px; }
        .ag-gmv-tab { width:100%; border-collapse:collapse; font-size:var(--fs-2); font-variant-numeric:tabular-nums; }
        .ag-gmv-tab th, .ag-gmv-tab td { padding:5px 8px; text-align:right; border-bottom:1px solid var(--border); white-space:nowrap; }
        .ag-gmv-tab th:first-child, .ag-gmv-tab td:first-child { text-align:left; color:var(--text-muted); }
        .ag-sec { margin-bottom:10px; }
        .ag-sec > summary { cursor:pointer; font-size:var(--fs-3); font-weight:700; color:var(--text-muted); padding:6px 0; }
        .ag-sec-corpo { margin-top:var(--space-2); }
        .ag-linha-abc { display:flex; align-items:center; gap:10px; flex-wrap:wrap; font-size:var(--fs-3); color:var(--text-muted); padding:6px 0; }
        .ag-linha-abc .ag-sec-sub { display:inline; margin:0; }
        @media (prefers-reduced-motion:reduce){ .ag-skel { animation:none; } .ag-toggle-trilho, .ag-toggle-trilho::after { transition:none; } }

        .ag-hero { position:relative; overflow:hidden; border-radius:16px; padding:22px 26px; margin-bottom:22px;
          background: radial-gradient(120% 160% at 0% 0%, rgba(99,102,241,0.20), transparent 60%), linear-gradient(135deg, #0f0f1a, #14141f 55%, #0f0f1a);
          border:1px solid rgba(99,102,241,0.25); }
        .ag-hero-grid { position:absolute; inset:0; opacity:.35; pointer-events:none;
          background-image: linear-gradient(rgba(99,102,241,0.12) 1px, transparent 1px), linear-gradient(90deg, rgba(99,102,241,0.12) 1px, transparent 1px);
          background-size: 26px 26px; mask-image: radial-gradient(80% 100% at 50% 0%, #000, transparent 75%); }
        .ag-hero-top { position:relative; display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:10px; }
        .ag-hero-title { display:flex; align-items:center; gap:10px; font-size:var(--fs-5); font-weight:700; color:#fff; letter-spacing:.01em; }
        .ag-hero-sub { position:relative; font-size:var(--fs-3); color:#9ca3d4; margin-top:10px; max-width:760px; line-height:1.6; }
        .ag-pulse-dot { position:relative; width:10px; height:10px; border-radius:50%; background:var(--cyan); box-shadow:0 0 0 0 rgba(34,211,238,0.6); animation: ag-pulse 1.8s infinite; flex-shrink:0; }
        @keyframes ag-pulse { 0%{box-shadow:0 0 0 0 rgba(34,211,238,0.55);} 70%{box-shadow:0 0 0 9px rgba(34,211,238,0);} 100%{box-shadow:0 0 0 0 rgba(34,211,238,0);} }
        .ag-chip { display:inline-flex; align-items:center; gap:6px; font-size:var(--fs-1); font-weight:700; letter-spacing:.02em; padding:5px 11px; border-radius:99px; white-space:nowrap; }
        .ag-chip-ai { color:var(--cyan); background:rgba(34,211,238,0.10); border:1px solid rgba(34,211,238,0.35); }

        .ag-hud-card { position:relative; border-radius:14px; padding:16px 18px; overflow:hidden;
          background: linear-gradient(160deg, var(--bg-card), rgba(99,102,241,0.05)); border:1px solid var(--border); }
        .ag-hud-card::before { content:''; position:absolute; left:0; top:0; bottom:0; width:3px; background:var(--ag-hud-accent,var(--accent)); box-shadow:0 0 12px var(--ag-hud-accent,var(--accent)); }
        .ag-hud-label { font-size:var(--fs-1); color:var(--text-muted); text-transform:none; letter-spacing:0; margin-bottom:var(--space-2); display:flex; align-items:center; gap:6px; font-weight:700; }
        .ag-hud-value { font-family: 'SF Mono', 'JetBrains Mono', ui-monospace, Menlo, monospace; font-size:var(--fs-5); font-weight:700; font-variant-numeric:tabular-nums; }
        .ag-hud-sub { font-size:var(--fs-1); color:var(--text-muted); margin-top:5px; }

        .ag-tech-table { width:100%; border-collapse:separate; border-spacing:0 6px; font-size:var(--fs-2); }
        .ag-tech-table thead th { text-align:left; padding:0 10px 6px; font-size:var(--fs-1); text-transform:none; letter-spacing:0; color:var(--text-muted); font-weight:700; }
        .ag-tech-table tbody tr { background:var(--bg-card-hover,var(--bg-subtle)); }
        .ag-tech-table tbody td { padding:9px 10px; border-top:1px solid var(--border); border-bottom:1px solid var(--border); }
        .ag-tech-table tbody td:first-child { border-left:3px solid var(--row-accent,var(--accent)); border-top-left-radius:8px; border-bottom-left-radius:8px; font-weight:700; }
        .ag-tech-table tbody td:last-child { border-top-right-radius:8px; border-bottom-right-radius:8px; color:var(--text-muted); }
        .ag-mono { font-family: 'SF Mono', 'JetBrains Mono', ui-monospace, Menlo, monospace; font-variant-numeric:tabular-nums; }
        .ag-action-chip { display:inline-flex; align-items:center; gap:5px; font-size:var(--fs-1); font-weight:700; padding:3px 9px; border-radius:99px; white-space:nowrap; }
      </style>
    </div>`;

    window._agSalvarConfig = salvarConfig;
    window._agEnviarChat = enviarChat;
    window._agFiltrarLog = (t) => { state.filtroLog = t; state.logMostrar = LOG_POR_PAGINA; render(); };
    window._agAtualizarDados = () => { state.vendasItemShp = {}; carregarDiarioShopee(state.contaAbertaId, true); buscarDadosAoVivo(state.contaAbertaId, state.negocioPeriodo, true); };
    // Troca o período da tela inteira: indicadores e tabela de campanhas.
    window._agMudarPeriodo = (periodo) => {
      state.negocioPeriodo = periodo;
      render();
      buscarNegocio(state.contaAbertaId, periodo);
      buscarDadosAoVivo(state.contaAbertaId, periodo);
    };
    window._agAtualizarTudo = () => {
      if (state.visPorConta) delete state.visPorConta[state.contaAbertaId + ':' + state.negocioPeriodo];
      buscarNegocio(state.contaAbertaId, state.negocioPeriodo, true);
      buscarDadosAoVivo(state.contaAbertaId, state.negocioPeriodo);
    };
    window._agAbrirConta = (id) => {
      if (id && id !== '__novo__' && !cliFixo) GLR.ctx?.definirPorConta('shopee', id);
      state.contaAbertaId = id; state.chatMessages = []; render();
      if (id && id !== '__novo__') { carregarLogsConta(id); buscarNegocio(id); buscarDadosAoVivo(id); abcCarregarDoCache(id); render(); }
    };
    window._agTrocarConta = (id) => {
      state.comboAberto = false; state.comboBusca = '';
      if (id === '__portfolio__') window._agVoltarPortfolio(); else window._agAbrirConta(id);
    };
    // seletor de conta com busca (barra de cima da conta)
    function comboItens() {
      const lista = filtrarContas(state.comboBusca || '');
      state.comboSel = Math.max(0, Math.min(state.comboSel || 0, lista.length - 1));
      state.comboLista = lista.map(c => c.conta_id);
      if (!lista.length) return '<div class="ag-combo-vazio">Nenhuma conta com esse nome.</div>';
      return lista.map((c, i) => { const cli = clienteVinculado(c.conta_id).cliente_nome || ''; const nome = nomeExibicao(c);
        return `<button type="button" role="option" aria-selected="${i === state.comboSel}" class="ag-combo-item${i === state.comboSel ? ' on' : ''}${c.conta_id === state.contaAbertaId ? ' atual' : ''}" onmouseenter="window._agComboHover(${i})" onclick="window._agTrocarConta('${esc(c.conta_id)}')"><b>${h(nome)}</b>${cli && !semAcento(nome).includes(semAcento(cli).split(' ')[0]) ? `<small>${h(cli)}</small>` : ''}${!c.ativo ? '<small class="pausado">piloto pausado</small>' : ''}</button>`; }).join('');
    }
    const comboRedesenhar = () => { const l = document.getElementById('ag-combo-lista'); if (l) { l.innerHTML = comboItens(); l.querySelector('.on')?.scrollIntoView({ block: 'nearest' }); } };
    window._agCombo = () => {
      state.comboAberto = !state.comboAberto; state.comboBusca = ''; state.comboSel = Math.max(0, state.contas.findIndex(c => c.conta_id === state.contaAbertaId));
      render();
      if (state.comboAberto) { setTimeout(() => document.getElementById('ag-combo-q')?.focus(), 0); comboRedesenhar(); }
    };
    window._agComboQ = v => { state.comboBusca = v; state.comboSel = 0; comboRedesenhar(); };
    window._agComboHover = i => { state.comboSel = i; document.querySelectorAll('#ag-combo-lista .ag-combo-item').forEach((b, j) => b.classList.toggle('on', j === i)); };
    window._agComboTecla = e => {
      const n = (state.comboLista || []).length;
      if (e.key === 'ArrowDown') { e.preventDefault(); state.comboSel = Math.min(n - 1, (state.comboSel || 0) + 1); comboRedesenhar(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); state.comboSel = Math.max(0, (state.comboSel || 0) - 1); comboRedesenhar(); }
      else if (e.key === 'Enter') { e.preventDefault(); const id = state.comboLista?.[state.comboSel]; if (id) window._agTrocarConta(id); }
      else if (e.key === 'Escape') { e.preventDefault(); state.comboAberto = false; render(); }
    };
    if (!window._agComboFora) { // clique fora fecha
      window._agComboFora = true;
      document.addEventListener('mousedown', e => { const st = window._agComboState?.(); if (st?.comboAberto && !e.target.closest('#ag-combo')) { st.comboAberto = false; window._agComboRender?.(); } });
    }
    window._agComboState = () => state; window._agComboRender = () => render();
    window._agPortBusca = v => { state.portBusca = v; const r = cartoesPortfolio(); const g = document.getElementById('ag-port-grid'); if (g) g.innerHTML = r.html; const n = document.getElementById('ag-busca-port-n'); if (n) n.textContent = r.n; };
    window._agTogglePiloto = async (ativo) => {
      const cfg = configDaConta(state.contaAbertaId);
      if (!cfg) return;
      try {
        const { error } = await _sb.from('glr_agente_config').update({ ativo, atualizado_em: new Date().toISOString() }).eq('conta_id', cfg.conta_id);
        if (error) throw error;
        cfg.ativo = ativo;
        await _sb.from('glr_agente_log').insert({
          conta_id: cfg.conta_id, cliente_nome: cfg.cliente_nome || null, tipo: 'sistema',
          titulo: `Piloto ${ativo ? 'ligado' : 'desligado'}`,
          explicacao: ativo ? 'Piloto ligado pelo analista — o agente volta a revisar e agir nesta conta às 07:00.' : 'Piloto desligado pelo analista — o agente não roda mais sozinho nesta conta até ser ligado de novo.',
          dados: { ativo }, resultado: 'executado', origem: 'analista',
        });
      } catch (e) {
        GLR.avisar('Não consegui alterar o piloto: ' + (e.message || e), 'erro');
      } finally {
        render();
      }
    };
    // Excluir uma conta do agente: apaga só a configuração do piloto
    // (glr_agente_config), então o cron para de agir nela. A loja continua
    // conectada e sincronizando; histórico (log/relatórios) fica guardado,
    // e dá pra adicionar de novo pelo "+ Adicionar conta".
    window._agExcluirConta = async (contaId) => {
      const cfg = configDaConta(contaId);
      if (!cfg) return;
      if (!(await GLR.confirmar(`Excluir "${nomeExibicao(cfg)}" do agente de ADS?\n\nO agente para de revisar e agir nesta conta, e as regras (guardrails) dela são apagadas. A loja e as campanhas na Shopee não mudam, e o histórico fica guardado.\n\nVocê pode adicionar a conta de novo depois.`, { perigo: true }))) return;
      try {
        const { data: apagadas, error } = await _sb.from('glr_agente_config').delete().eq('conta_id', cfg.conta_id).select('conta_id');
        if (error) throw error;
        // RLS sem permissão de DELETE não dá erro: só apaga 0 linhas
        if (!apagadas || !apagadas.length) throw new Error('o banco não deixou apagar (falta permissão de exclusão na tabela glr_agente_config)');
        state.contas = state.contas.filter(c => c.conta_id !== cfg.conta_id);
        try {
          await _sb.from('glr_agente_log').insert({
            conta_id: cfg.conta_id, cliente_nome: cfg.cliente_nome || null, tipo: 'sistema',
            titulo: 'Conta excluída do agente',
            explicacao: 'Conta removida do agente pelo analista — o agente não revisa nem age mais nela. Regras anteriores: ' + JSON.stringify({ meta_acos: cfg.meta_acos ?? null, ativo: !!cfg.ativo }),
            dados: { config_anterior: cfg }, resultado: 'executado', origem: 'analista',
          });
        } catch (e) { console.warn('[Agente] log da exclusão:', e.message); }
        if (state.contaAbertaId === cfg.conta_id) { state.contaAbertaId = null; if (!cliFixo) GLR.ctx?.definir('', true); }
      } catch (e) {
        GLR.avisar('Não consegui excluir a conta do agente: ' + (e.message || e), 'erro');
      } finally {
        render();
      }
    };
    window._agReativarAgora = reativarPendentesAgora;
    window._agAprovarTodas = aprovarTodasPendentes;
    window._agChatPedir = (i) => { state.chatAberto = true; renderChatDrawer(true); perguntarRapido(i); };
    window._agToggleRegras = async () => {
      // "Fechar edição" com regras digitadas e não salvas: pergunta, em vez de perder em silêncio
      if (state.sec.regras && state.regrasSujas && document.getElementById('ag-regras-form')) {
        if (await GLR.confirmar('Você alterou as regras e ainda não salvou. Salvar agora?', { ok: 'Salvar', cancelar: 'Descartar' })) { salvarConfig(); return; }
        state.regrasSujas = null;
      }
      state.sec.regras = !state.sec.regras; render();
    };
    window._agRegrasMudou = () => {
      state.regrasSujas = document.getElementById('ag-conta')?.value || '';
      const txt = document.getElementById('ag-regras-live-txt'); if (txt) txt.innerHTML = textoRegras(lerRegrasDoForm());
      const est = document.getElementById('ag-regras-estado'); if (est) est.textContent = '● Alterações não salvas';
      const d = document.getElementById('ag-regras-descartar'); if (d) d.style.display = '';
    };
    window._agRegrasDescartar = () => { state.regrasSujas = null; render(); };
    window._agLogBusca = (v) => {
      state.logBusca = v; state.logMostrar = LOG_POR_PAGINA;
      const lista = document.getElementById('ag-log-lista'); if (lista) lista.innerHTML = renderLogLista(state.contaAbertaId);
    };
    window._agLogMais = () => {
      state.logMostrar += LOG_POR_PAGINA;
      const lista = document.getElementById('ag-log-lista'); if (lista) lista.innerHTML = renderLogLista(state.contaAbertaId);
    };
    window._agChatToggle = () => { state.chatAberto = !state.chatAberto; renderChatDrawer(true); };
    window._agChatNova = () => { state.chatMessages = []; renderChatDrawer(); };
    window._agPerguntar = perguntarRapido;
    window._agFiltroTimeline = (k) => { state.timelineFiltro = k; state.timelineMostrar = 5; render(); };
    window._agTimelineMais = () => { state.timelineMostrar += 10; render(); };
    window._agOrdenar = (col) => {
      state.tabOrdem = state.tabOrdem.col === col ? { col, dir: -state.tabOrdem.dir } : { col, dir: col === 'nome' || col === 'status' ? 1 : -1 };
      render();
    };
    window._agTabelaTodas = () => { state.tabTodas = !state.tabTodas; render(); };
    window._agTabFiltro = (k) => { state.tabFiltro = k; state.tabTodas = false; render(); };
    window._agToggleSec = (chave, aberta) => { state.sec[chave] = aberta; };
    window._agIrParaCampanha = (id) => {
      state.tabTodas = true; render();
      const linha = document.getElementById('ag-camp-' + id);
      if (!linha) return;
      linha.scrollIntoView({ behavior: 'smooth', block: 'center' });
      linha.classList.add('ag-linha-destaque');
      setTimeout(() => linha.classList.remove('ag-linha-destaque'), 2200);
    };
    // Ações do menu ⋯ da tabela: nunca executam direto — viram sugestão em
    // "Precisa de você" pra você aprovar (mesmo fluxo do chat).
    window._agSugerirCampanha = async (id, tipo, nome) => {
      const rotulo = tipo === 'pausar' ? 'Pausar' : 'Reativar';
      await criarSugestoesNoKanban([{ campaign_id: Number(id), nome_campanha: nome, tipo, titulo: `${rotulo} campanha — ${nome}`, explicacao: `${rotulo} solicitado por você na tabela de campanhas.` }]);
      await carregarTudo();
      GLR.avisar(`Sugestão criada: "${rotulo} — ${nome}". Aprove (ou rejeite) na faixa "Precisa de você" lá em cima.`, 'sucesso');
    };
    window._agAnalisarABC = () => abcAtualizar(state.contaAbertaId);
    window._agVoltarPortfolio = () => { state.contaAbertaId = null; if (!cliFixo) GLR.ctx?.definir('', true); render(); };
    window._agExecutarAcaoManual = executarAcaoManual;
    window._agRodarAgora = rodarAgenteAgora;
    window._agAprovarAlerta = aprovarAlerta;
    window._agDescartarAlerta = descartarAlerta;
    window._agBoostCampanha = boostCampanha;
    // "Ajustar à mão" na linha da campanha: abre uma janela ali mesmo, já com a meta de ROAS e o
    // orçamento atuais (antes só preenchia o painel da aba Ações, que não aparece na aba Campanhas).
    window._agUsarCampanhaManual = (id, nome, budget, roas, pausada) => {
      document.getElementById('ag-ajuste-modal')?.remove();
      const temRoas = roas != null && roas > 0;
      const tipo0 = temRoas ? 'roas' : 'orcamento';
      const atual = t => t === 'roas' ? (temRoas ? `${String(roas).replace('.', ',')}x` : 'sem meta de ROAS') : t === 'orcamento' ? (budget > 0 ? R$(budget) + '/dia' : 'sem limite') : '';
      const w = document.createElement('div');
      w.id = 'ag-ajuste-modal';
      w.innerHTML = `<div class="ag-aj-fundo" onclick="if(event.target===this)this.parentElement.remove()">
        <div class="ag-aj-box" role="dialog" aria-modal="true" aria-labelledby="ag-aj-tit">
          <h3 id="ag-aj-tit">Ajustar à mão</h3>
          <div class="ag-aj-camp">${h(nome)} <span>ID ${h(id)}</span></div>
          <label class="form-label" for="ag-aj-tipo">O que mudar</label>
          <select class="form-select" id="ag-aj-tipo">
            <option value="roas" ${tipo0 === 'roas' ? 'selected' : ''}>Meta de ROAS (x) — atual: ${h(atual('roas'))}</option>
            <option value="orcamento" ${tipo0 === 'orcamento' ? 'selected' : ''}>Orçamento diário (R$) — atual: ${h(atual('orcamento'))}</option>
            ${pausada ? '' : '<option value="pausar">Pausar campanha</option>'}
          </select>
          <div id="ag-aj-valor-wrap"><label class="form-label" for="ag-aj-valor" id="ag-aj-valor-lb">Novo valor</label>
            <input type="number" step="0.1" min="0" class="form-input" id="ag-aj-valor" value="${tipo0 === 'roas' ? (temRoas ? roas : '') : (budget > 0 ? budget : '')}">
            <div class="ag-aj-dica" id="ag-aj-dica"></div></div>
          <label class="form-label" for="ag-aj-motivo">Motivo (vai para o histórico)</label>
          <input type="text" class="form-input" id="ag-aj-motivo" placeholder="Opcional — ex.: campanha de Black Friday">
          <div class="ag-aj-bts"><button class="btn btn-secondary btn-sm" onclick="document.getElementById('ag-ajuste-modal').remove()">Cancelar</button>
            <button class="btn btn-primary btn-sm" id="ag-aj-ok">Aplicar agora</button></div>
        </div></div>
        <style>.ag-aj-fundo{position:fixed;inset:0;background:rgba(10,15,30,.45);z-index:1000;display:flex;align-items:center;justify-content:center;padding:var(--space-4)}
        .ag-aj-box{background:var(--bg-card);border:1px solid var(--border);border-radius:14px;box-shadow:0 20px 50px rgba(0,0,0,.3);width:420px;max-width:100%;padding:var(--space-5);display:flex;flex-direction:column;gap:var(--space-2)}
        .ag-aj-box h3{margin:0;font-size:var(--fs-4)}.ag-aj-camp{font-size:var(--fs-3);font-weight:600;margin-bottom:6px}.ag-aj-camp span{display:block;font-weight:400;font-size:var(--fs-2);color:var(--text-muted)}
        .ag-aj-dica{font-size:var(--fs-2);color:var(--text-muted);margin-top:var(--space-1);min-height:16px}.ag-aj-bts{display:flex;justify-content:flex-end;gap:var(--space-2);margin-top:var(--space-2)}</style>`;
      document.body.appendChild(w);
      const sel = w.querySelector('#ag-aj-tipo'), inp = w.querySelector('#ag-aj-valor'), dica = w.querySelector('#ag-aj-dica');
      const atualizar = () => {
        const t = sel.value;
        w.querySelector('#ag-aj-valor-wrap').style.display = t === 'pausar' ? 'none' : '';
        w.querySelector('#ag-aj-valor-lb').textContent = t === 'roas' ? 'Nova meta de ROAS (x)' : 'Novo orçamento diário (R$)';
        const n = parseFloat(String(inp.value).replace(',', '.')), base = t === 'roas' ? roas : budget;
        dica.textContent = t === 'pausar' ? 'A campanha para de rodar na Shopee na hora.'
          : !(n > 0) ? `Atual: ${atual(t)}.`
          : t === 'roas' ? `${base > 0 ? `${String(base).replace('.', ',')}x → ${String(n).replace('.', ',')}x · ` : ''}${base > 0 && n < base ? 'lance mais agressivo (mais volume e gasto)' : base > 0 && n > base ? 'lance mais conservador (menos gasto)' : 'meta de ROAS'}`
          : `${base > 0 ? `${R$(base)} → ` : ''}${R$(n)} por dia`;
      };
      sel.addEventListener('change', () => { inp.value = sel.value === 'roas' ? (temRoas ? roas : '') : (budget > 0 ? budget : ''); atualizar(); });
      inp.addEventListener('input', atualizar);
      w.addEventListener('keydown', e => { if (e.key === 'Escape') w.remove(); });
      atualizar(); inp.focus(); inp.select();
      w.querySelector('#ag-aj-ok').addEventListener('click', async () => {
        const t = sel.value, n = parseFloat(String(inp.value).replace(',', '.'));
        if (t !== 'pausar' && !(n > 0)) { GLR.erroCampo(inp, 'Preencha o novo valor.'); return; }
        if (t === 'roas' && n < 1) { GLR.erroCampo(inp, 'A Shopee não aceita meta de ROAS abaixo de 1,0x.'); return; }
        const resumo = t === 'pausar' ? `Pausar "${nome}"?` : t === 'roas' ? `Mudar a meta de ROAS de "${nome}" para ${String(n).replace('.', ',')}x?` : `Mudar o orçamento de "${nome}" para ${R$(n)} por dia?`;
        if (!(await GLR.confirmar(resumo + '\n\nA mudança vai direto para a Shopee.', { ok: t === 'pausar' ? 'Pausar' : 'Aplicar na Shopee', perigo: t === 'pausar' }))) return;
        const b = w.querySelector('#ag-aj-ok'); b.disabled = true; b.textContent = 'Aplicando…';
        await executarAcaoManual({ campaignId: id, nome, tipo: t, valor: n, explicacao: w.querySelector('#ag-aj-motivo').value.trim() || 'Ajuste manual do analista pela tabela de campanhas.' });
        document.getElementById('ag-ajuste-modal')?.remove();
      });
    };
    window._agAtualizarTipoManual = () => {
      const tipo = document.getElementById('ag-man-tipo')?.value;
      const wrap = document.getElementById('ag-man-valor-wrap');
      if (wrap) wrap.style.display = tipo === 'pausar' ? 'none' : '';
    };

    render();
    carregarTudo();
  }

  if (typeof Router !== 'undefined') {
    Router.register('agente', renderPage);
  }

})();

// Endereços antigos da Central de ADS (hoje dentro de ADS Shopee e ADS Mercado Livre)
Router.register('ads', () => setTimeout(() => Router.navigate('agente'), 0));
Router.register('sugestoes-ads', () => setTimeout(() => Router.navigate('agente'), 0));
