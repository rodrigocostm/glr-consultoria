// ============================================================
// GLR Consultoria — Marketplace Connect API Integration
// Base URL: https://mcp.tiops.com.br
// Docs: https://marketplaces.tiops.com.br/docs/api.html
// ============================================================

const MarketplaceAPI = {
  // A chave do Tiops fica só no servidor (MCP_API_KEY). Equipe e portal chamam /api/mcp
  // com a sessão do Supabase. getApiKey() só responde se a tela pode seguir — nunca devolve a chave.
  getApiKey() {
    return window._portalConfig ? 'portal' : 'server';
  },

  // Loja desconectada (a base já sabe): não chama a Tiops — a resposta seria só o erro
  // e a ação contaria na cota. As telas de conexão continuam podendo testar a loja.
  _recusarDesconectada(params) {
    const idLoja = params?.shopId ?? params?.shop_id ?? params?.meliUserId ?? params?.meli_user_id;
    if (idLoja == null || !window.BaseDados?.desconectada) return;
    const tela = typeof Router !== 'undefined' ? String(Router.currentPage || '') : '';
    if (/^(integracoes|conexoes|saude-api|sistema|diagnostico)$/.test(tela)) return;
    if (window.BaseDados.desconectada(idLoja)) throw new Error('Loja desconectada no conector. Reconecte em Integrações.');
  },

  // Portal e equipe: o servidor confere o papel. No portal, só as contas vinculadas.
  async _callPortal(action, params) {
    this._recusarDesconectada(params);
    const { data: sess } = await _sb.auth.getSession();
    const token = sess?.session?.access_token || '';
    if (!token) throw new Error('Sessão expirada. Entre novamente.');
    const res = await fetch('/api/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ action, params }),
    });
    const json = await res.json().catch(() => ({}));
    const detalhe = j => {
      const causas = Array.isArray(j?.cause) ? j.cause.map(c => c.message).filter(Boolean).join(' | ') : '';
      return causas || j?.data?.error || j?.data?.message || j?.message || j?.error || '';
    };
    if (res.status === 401) { // sessão encerrada em outro aparelho ou expirada
      window.glrSessaoEncerrada?.();
      throw new Error('Sua sessão foi encerrada. Entre novamente para continuar.');
    }
    if (!res.ok) throw new Error(detalhe(json) || `HTTP ${res.status}`);
    // raw (e outras ações "cruas") devolve HTTP 200 com o erro real só em json.error
    if (json.status && json.status !== 200) throw new Error(detalhe(json) || 'Erro na API');
    if (json.error && String(json.error).trim()) throw new Error(json.error);
    return json;
  },

  // Chamada genérica à API. A Tiops às vezes recusa por um instante com 403 "Você tem N contas
  // conectadas. Seu plano cobre até 100" mesmo com o plano ativo e sem limite (05/11/2026): tenta
  // de novo sozinho algumas vezes antes de mostrar o erro.
  AVISO_RECUSA: 'O Marketplace Connect recusou a consulta por um instante. Atualize a página em alguns minutos.',
  async call(action, params = {}) {
    // Uma resposta perdida não significa que o canal deixou de criar o anúncio.
    if (['create_item', 'shopee_create_item', 'tiktok_create_product'].includes(action)) return this._call(action, params);
    for (let t = 0; ; t++) {
      try { return await this._call(action, params); }
      catch (e) {
        const mensagem = String(e?.message || '');
        const limiteInstavel = /plano cobre|contas conectadas/i.test(mensagem);
        // Repetir falhas transitórias apenas na consulta de produtos, que é de leitura.
        const falhaProdutos = action === 'ml_ads_items'
          && /\bHTTP (502|503|504)\b|\bconnection timeout\b/i.test(mensagem);
        // O texto da Tiops traz contato e pedido de upgrade: nunca vai para a tela.
        if (limiteInstavel && t >= 5) throw new Error(this.AVISO_RECUSA);
        if (!limiteInstavel && (t >= 2 || !falhaProdutos)) throw e;
        await new Promise(r => setTimeout(r, (limiteInstavel ? 2000 : 1500) * (t + 1)));
      }
    }
  },
  async _call(action, params = {}) {
    return this._callPortal(action, params);
  },

  // ── Contas ─────────────────────────────────────────────────
  async listAccounts() {
    const r = await this.call('list_accounts');
    // A API retorna { data: { accounts: [...] } }
    return r.data?.accounts || r.data || [];
  },

  async creditsStatus() {
    const r = await this.call('credits_status');
    return r.data || {};
  },

  // ── Mercado Livre ──────────────────────────────────────────

  // Busca pedidos ML paginando até buscar todos
  async mlOrders(meliUserId, dateFrom, dateTo) {
    const PAGE = 50; // API cap
    let offset = 0;
    let allResults = [];
    let total = null; // só seteado quando a API retornar paging.total

    do {
      // Retry com backoff: uma página instável não pode derrubar o mês inteiro
      let r = null, tent = 0;
      while (tent < 3) {
        try {
          r = await this.call('list_orders_detail', {
            meliUserId,
            date_from: dateFrom,
            date_to:   dateTo,
            limit:     PAGE,
            offset,
          });
          break;
        } catch(e) {
          tent++;
          console.warn(`[ML] offset=${offset} falhou (tentativa ${tent}/3):`, e.message);
          if (tent >= 3) break;
          await new Promise(res=>setTimeout(res, 1500*tent));
        }
      }
      if (!r) {
        // 3 falhas seguidas: mantém o que já baixou em vez de perder tudo
        console.error(`[ML] offset=${offset} falhou 3x — usando ${allResults.length} pedidos parciais`);
        break;
      }
      const data    = r.data || {};
      const results = data.results || [];
      const paging  = data.paging  || {};

      allResults = allResults.concat(results);
      // Só usa paging.total como referência quando a API explicitamente retornar
      if (total === null && paging.total > 0) total = paging.total;

      console.log(`[ML] offset=${offset} | página=${results.length} | total=${total??'?'} | acumulado=${allResults.length}`);

      // Para somente quando a página retornar menos que o limite (última página)
      // OU quando já temos todos os pedidos declarados pelo paging
      if (results.length < PAGE) break;
      if (total !== null && allResults.length >= total) break;
      offset += PAGE;
    } while (true);

    const fat = allResults.reduce((s,o)=>s+(parseFloat(o.total_amount)||0),0);
    console.log(`[ML] ${dateFrom} → ${dateTo}: ${allResults.length} pedidos | fat: R$ ${fat.toFixed(2)}`);
    return allResults;
  },

  // Resumo financeiro: soma total_amount de TODOS os pedidos do período
  async mlFaturamento(meliUserId, dateFrom, dateTo) {
    const orders = await this.mlOrders(meliUserId, dateFrom, dateTo);
    const fat = orders.reduce((s, o) => s + (parseFloat(o.total_amount) || 0), 0);
    return { faturamento: fat, pedidos: orders.length, plataforma: 'Mercado Livre' };
  },

  // Métricas de ADS ML
  async mlAdsMetrics(meliUserId, dateFrom, dateTo) {
    try {
      const r = await this.call('ml_ads_campaigns', { meliUserId, date_from: dateFrom, date_to: dateTo });
      const campaigns = r.data || [];
      const totalCost = campaigns.reduce((s, c) => s + (parseFloat(c.cost) || 0), 0);
      const totalClicks = campaigns.reduce((s, c) => s + (parseInt(c.clicks) || 0), 0);
      return { investimento: totalCost, cliques: totalClicks, campanhas: campaigns.length };
    } catch(e) {
      return { investimento: 0, cliques: 0, campanhas: 0 };
    }
  },

  // ── Shopee ────────────────────────────────────────────────

  // Converte um timestamp unix (segundos) pro formato "AAAA-MM-DD HH:MM:SS"
  // em horário de Brasília — formato que shopee_sales_summary espera no
  // end_date quando a gente continua uma busca parcial (continuar_de).
  _brtDatetimeDe(unixSegundos) {
    const d = new Date(unixSegundos * 1000 - 3 * 3600 * 1000);
    const pad = n => String(n).padStart(2, '0');
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
  },

  _dataISO(diasAtras) {
    const d = new Date(); d.setDate(d.getDate() - diasAtras);
    const pad = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  },

  // Faturamento de um período/status, com paginação de verdade. Confirmado
  // ao vivo: um período de só 27 dias já veio com parcial=true (800 de 1229
  // pedidos somados) — usar só o 1º total_revenue SUBESTIMA o faturamento
  // real. Continua chamando com end_date=continuar_de até parcial=false,
  // somando (janelas disjuntas, nunca conta o mesmo pedido 2x).
  async _shopeeFaturamentoPeriodo(shopId, startDate, endDate, orderStatus) {
    let total = 0, pedidos = 0, itens = 0;
    let end = endDate;
    for (let i = 0; i < 40; i++) { // teto de segurança
      // A falha aqui NÃO é sempre um erro de rede — confirmado ao vivo que às
      // vezes a chamada "funciona" (sem lançar exceção) mas devolve uma
      // resposta sem total_orders, como se não tivesse pedido nenhum, quando
      // na verdade tem centenas. Trata resposta sem total_orders como falha
      // e tenta de novo (até 3 tentativas no total).
      let r, ultimoErro;
      for (let tentativa = 0; tentativa < 3; tentativa++) {
        try {
          r = await this.call('shopee_sales_summary', { shopId, start_date: startDate, end_date: end, order_status: orderStatus });
          const dd = r.data || r || {};
          if (dd.total_orders != null) break;
          ultimoErro = new Error('resposta sem total_orders (provável falha silenciosa da API)');
          r = null;
        } catch (e) {
          ultimoErro = e;
          r = null;
        }
      }
      if (!r) throw ultimoErro || new Error(`Não consegui buscar ${orderStatus} depois de 3 tentativas`);
      const d = r.data || r || {};
      total += parseFloat(d.total_revenue) || 0;
      // pedidos_somados (não total_orders) — confirmado ao vivo que
      // total_orders NÃO é estável entre páginas de continuação (voltou 1229
      // na 1ª chamada e 82 na 2ª, sem bater), enquanto pedidos_somados reflete
      // corretamente os pedidos genuinamente somados naquela janela.
      pedidos += parseInt(d.pedidos_somados) || 0;
      itens += parseInt(d.total_items) || 0;
      const parcial = d.parcial;
      const continuarDe = d.continuar_de;
      if (!parcial || !continuarDe) break;
      end = this._brtDatetimeDe(continuarDe);
    }
    return { total, pedidos, itens };
  },

  // Resumo de vendas Shopee (até 90 dias)
  // Soma COMPLETED + READY_TO_SHIP + PROCESSED + SHIPPED + CANCELLED (exclui só
  // UNPAID). Bruto de propósito — bate com o "Gestor Seller" (referência da GLR).
  async shopeeFaturamento(shopId, dias = 30) {
    const diasLimitado = Math.min(dias, 90);
    const statuses = ['COMPLETED', 'READY_TO_SHIP', 'PROCESSED', 'SHIPPED', 'CANCELLED'];
    const inicioISO = this._dataISO(diasLimitado - 1);
    const fimISO = this._dataISO(0);
    let totalFaturamento = 0;
    let totalPedidos = 0;
    let totalItens = 0;

    for (const st of statuses) {
      try {
        const { total, pedidos, itens } = await this._shopeeFaturamentoPeriodo(shopId, inicioISO, fimISO, st);
        totalFaturamento += total;
        totalPedidos     += pedidos;
        totalItens       += itens;
      } catch(e) {
        console.warn(`[SHOPEE] erro status ${st}:`, e.message);
      }
    }

    const ticketMedio = totalPedidos > 0 ? totalFaturamento / totalPedidos : 0;
    console.log(`[SHOPEE] ${diasLimitado} dias: ${totalPedidos} pedidos | R$ ${totalFaturamento.toFixed(2)}`);
    return {
      faturamento: totalFaturamento,
      pedidos:     totalPedidos,
      itens:       totalItens,
      ticketMedio,
      plataforma:  'Shopee',
    };
  },

  // Lista TODOS os order_sn da Shopee num intervalo de datas exato (paginado, multi-status)
  // tsFrom/tsTo em segundos (epoch). Retorna [{ sn, status }]
  // A API Shopee limita create_time a 15 dias por request — divide em chunks de 14 dias
  async shopeeListOrderSns(shopId, tsFrom, tsTo, statuses) {
    const sts = statuses || ['COMPLETED','READY_TO_SHIP','PROCESSED','SHIPPED','INVOICE_PENDING','CANCELLED','IN_CANCEL','TO_RETURN'];
    const CHUNK = 14 * 24 * 3600; // 14 dias em segundos (seguro abaixo do limite de 15)
    const out = [];
    const seen = new Set();

    for (let cFrom = tsFrom; cFrom < tsTo; cFrom += CHUNK) {
      const cTo = Math.min(cFrom + CHUNK - 1, tsTo);
      const label = `${new Date(cFrom*1000).toLocaleDateString('pt-BR')}→${new Date(cTo*1000).toLocaleDateString('pt-BR')}`;

      // A API EXIGE order_status — busca por status, um a um
      for (const st of sts) {
        let cursor = '';
        do {
          const params = { shopId, time_range_field:'create_time', time_from:cFrom, time_to:cTo, page_size:100, order_status:st };
          if (cursor) params.cursor = cursor;
          let resp;
          try { resp = await this.call('shopee_list_orders', params); }
          catch(e) { console.warn(`[SHOPEE] ${label} ${st}:`, e.message); break; }
          const r = resp.data?.response || {};
          const orders = r.order_list || [];
          if (orders.length) console.log(`[SHOPEE] ${label} ${st} → ${orders.length} pedidos`);
          for (const o of orders) {
            if (!seen.has(o.order_sn)) { seen.add(o.order_sn); out.push({ sn: o.order_sn, status: st }); }
          }
          cursor = r.more ? (r.next_cursor||'') : '';
        } while (cursor);
      }
    }

    console.log(`[SHOPEE] list_orders ${tsFrom}→${tsTo}: ${out.length} pedidos únicos`);
    return out;
  },

  // Pedidos Magalu (magalu_list_orders). Não existe filtro de data confiável na
  // API (testado: purchased_at.ge/.le e filter[purchased_at][ge] são ignorados ou
  // dão erro) — pagina do mais recente pro mais antigo via _sort=created_at:desc
  // e para assim que sai do período pedido, mesmo espírito da blindagem que já
  // fazemos pra Shopee. dateFrom/dateTo em 'YYYY-MM-DD'. Valores monetários da API
  // vêm em CENTAVOS (normalizer:100) — quem consome este retorno precisa dividir
  // por 100.
  async magaluOrders(accountId, dateFrom, dateTo) {
    const PAGE = 50; // limite máximo da API
    let offset = 0;
    let allResults = [];
    const tsFrom = new Date(`${dateFrom}T00:00:00Z`).getTime();
    const tsTo   = new Date(`${dateTo}T23:59:59Z`).getTime();

    do {
      let r = null, tent = 0;
      while (tent < 3) {
        try {
          const params = { _limit: PAGE, _offset: offset, _sort: 'created_at:desc' };
          if (accountId) params.magalu_account_id = accountId;
          r = await this.call('magalu_list_orders', params);
          break;
        } catch(e) {
          tent++;
          console.warn(`[Magalu] offset=${offset} falhou (tentativa ${tent}/3):`, e.message);
          if (tent >= 3) break;
          await new Promise(res=>setTimeout(res, 1500*tent));
        }
      }
      if (!r) {
        console.error(`[Magalu] offset=${offset} falhou 3x — usando ${allResults.length} pedidos parciais`);
        break;
      }
      const results = r.results || r.data?.results || [];
      if (!results.length) break;

      let saiuDoPeriodo = false;
      for (const o of results) {
        // A Tiops também devolve pedidos de outros vendedores da Magalu: só entra
        // o pedido com uma entrega cujo seller.id é esta conta (31/12/2026).
        const dels = o.deliveries || [];
        if (accountId && dels.some(d => d?.seller?.id) && !dels.some(d => String(d?.seller?.id || '') === String(accountId))) continue;
        // Para a paginação com base em created_at (mesmo campo do _sort — garante
        // ordem monotônica). O filtro de inclusão usa purchased_at (data real da
        // venda), caindo pra created_at quando não vier.
        const criadoEm = new Date(o.created_at || 0).getTime();
        if (criadoEm && criadoEm < tsFrom) { saiuDoPeriodo = true; break; }
        const comprado = new Date(o.purchased_at || o.created_at || 0).getTime();
        if (comprado >= tsFrom && comprado <= tsTo) allResults.push(o);
      }

      if (saiuDoPeriodo) break;
      if (results.length < PAGE) break; // última página
      offset += PAGE;
    } while (true);

    console.log(`[Magalu] ${dateFrom} → ${dateTo}: ${allResults.length} pedidos`);
    return allResults;
  },

  // Saldo de ADS Shopee
  async shopeeAdsBalance({ shopId }) {
    const r = await this.call('shopee_ads_balance', { shopId });
    return r;
  },

  // Performance diária de ADS Shopee (gasto real por período)
  async shopeeAdsDailyPerformance({ shopId, start_date, end_date }) {
    const r = await this.call('shopee_ads_daily_performance', { shopId, start_date, end_date });
    return r;
  },

  // Métricas detalhadas de ADS Shopee (agrupa diário em resumo)
  async shopeeAdsMetricsDetailed(shopId, start_date, end_date) {
    try {
      const r = await this.call('shopee_ads_daily_performance', { shopId, start_date, end_date });
      const dias = r?.data?.response || r?.data?.data || r?.data || [];
      if (!Array.isArray(dias) || dias.length === 0) return { investimento: 0, cliques: 0, impressoes: 0 };
      return {
        investimento: dias.reduce((s, d) => s + (parseFloat(d.expense) || parseFloat(d.cost) || 0), 0),
        cliques:      dias.reduce((s, d) => s + (parseInt(d.clicks)    || 0), 0),
        impressoes:   dias.reduce((s, d) => s + (parseInt(d.impressions) || 0), 0),
      };
    } catch(e) {
      return { investimento: 0, cliques: 0, impressoes: 0 };
    }
  },

  // Lista campanhas de ADS Shopee
  async shopeeAdsCampaigns({ shopId }) {
    const r = await this.call('shopee_ads_campaigns', { shopId });
    return r?.data?.response || r?.data || [];
  },

  // Performance diária por campanha Shopee
  async shopeeAdsCampaignDaily({ shopId, campaign_id, start_date, end_date }) {
    const r = await this.call('shopee_ads_campaign_daily', { shopId, campaign_id, start_date, end_date });
    return r?.data?.response || r?.data || [];
  },

  // Campanhas ADS Mercado Livre com métricas
  async mlAdsCampaigns({ meliUserId, date_from, date_to }) {
    const r = await this.call('ml_ads_campaigns', { meliUserId, date_from, date_to });
    return r?.data || [];
  },

  // Performance da loja Shopee
  async shopeePerformance(shopId) {
    try {
      const r = await this.call('shopee_get_shop_performance', { shopId });
      return r.data || {};
    } catch(e) { return {}; }
  },

  // ── Importação completa de um cliente ─────────────────────
  // Retorna { ml: {...}, shopee: {...} } para o mês atual
  async importarClienteMes(contas, mes, ano) {
    const resultado  = [];
    const hoje       = new Date();
    const mesAtual   = mes === hoje.getMonth() && ano === hoje.getFullYear();
    const pad        = n => String(n).padStart(2, '0');

    const primeiroDia    = `${ano}-${pad(mes + 1)}-01`;
    const ultimoDiaDoMes = new Date(ano, mes + 1, 0).getDate();
    const diasMes        = ultimoDiaDoMes;

    // Para o mês atual: base sempre até o dia anterior (fechado). Meses passados: último dia do mês.
    // No dia 1º ainda não há dia fechado no mês: vai até hoje (ontem daria "dia 31" deste mês → 400 no ML)
    const diaAte         = Math.max(1, hoje.getDate() - 1);
    const diasDecorridos = mesAtual ? diaAte : diasMes;
    const dateTo         = mesAtual
      ? `${ano}-${pad(mes + 1)}-${pad(diaAte)}`
      : `${ano}-${pad(mes + 1)}-${pad(ultimoDiaDoMes)}`;

    for (const conta of contas) {
      try {
        if (['mercadolivre','ml','meli'].includes(conta.marketplace)) {
          const meliId = conta.param_to_use?.meliUserId || conta.external_id;
          const fat    = await this.mlFaturamento(meliId, primeiroDia, dateTo);
          const ads    = await this.mlAdsMetrics(meliId, primeiroDia, dateTo);
          resultado.push({ ...fat, ...ads, conta: conta.nickname, diasDecorridos, diasMes });
        }
        if (conta.marketplace === 'shopee') {
          // Shopee usa número de dias — usa diasDecorridos para mês atual
          const fat = await this.shopeeFaturamento(conta.param_to_use?.shopId || conta.external_id, diasDecorridos);
          resultado.push({ ...fat, conta: conta.nickname, diasDecorridos, diasMes });
        }
      } catch(e) {
        resultado.push({ plataforma: conta.nickname, erro: e.message, faturamento: 0, pedidos: 0 });
      }
    }

    return resultado;
  },
};

window.MarketplaceAPI = MarketplaceAPI;
