// ============================================================
// GLR Consultoria — Financeiro (DRE Cascata direto da API)
// ============================================================

Router.register('financeiro', async (params, el) => {
  const pad   = n => String(n).padStart(2,'0');
  const hoje  = new Date();
  const R$    = v => 'R$ ' + (parseFloat(v)||0).toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2});
  const R$s   = v => { const n=parseFloat(v)||0; return (n<0?'-R$ ':'R$ ')+Math.abs(n).toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2}); };

  const STORAGE_MANUAL = 'glr_fin_manual';
  const STORAGE_CACHE  = 'glr_fin_cache';

  // Tradução de cada campo monetário que a Shopee pode retornar no escrow — nenhum cai em "outras" sem nome
  const SHOPEE_FEE_LABELS = {
    buyer_total_amount: 'Total pago pelo comprador',
    original_price: 'Preço original do produto',
    seller_discount: 'Desconto concedido pelo vendedor',
    voucher_from_seller: 'Voucher do vendedor',
    seller_voucher_code: 'Voucher do vendedor (código)',
    shopee_voucher_code: 'Voucher Shopee (código)',
    seller_return_refund_fee: 'Taxa de devolução/reembolso',
    original_shipping_fee: 'Frete original',
    estimated_shipping_fee: 'Frete estimado',
    shipping_fee_discount_from_3pl: 'Desconto de frete (transportadora)',
    buyer_transaction_fee: 'Taxa de transação do comprador',
    cross_border_tax: 'Imposto cross-border',
    payment_promotion: 'Promoção de pagamento',
    final_shipping_fee: 'Frete final cobrado',
    final_product_protection: 'Proteção de produto',
    delivery_seller_protection_fee_premium_amount: 'Prêmio de proteção de entrega',
    final_escrow_product_gst: 'GST do produto (escrow)',
    order_ams_commission_fee: 'Comissão AMS (anúncios de afiliados)',
    drc_adjustable_refund: 'Ajuste de reembolso DRC',
    final_product_vat_tax: 'Imposto VAT do produto',
    order_seller_discount_refund: 'Reembolso de desconto do vendedor',
    seller_shipping_discount: 'Desconto de frete do vendedor',
    escrow_tax: 'Imposto sobre o escrow',
    prorated_coins_value_offset_shipping_fee: 'Moedas usadas para abater frete',
    non_chargeable_coins: 'Moedas não cobráveis',
    chargeable_coins: 'Moedas cobráveis',
    bundle_deal_seller_absorbed: 'Combo/kit absorvido pelo vendedor',
    buyer_paid_extra_fee: 'Taxa extra paga pelo comprador',
    seller_capped_commission_fee: 'Comissão com teto (capped)',
    seller_lost_compensation: 'Compensação por perda/extravio',
    order_refund_amount: 'Valor reembolsado do pedido',
    reverse_shipping_fee: 'Frete reverso (devolução)',
    insurance_premium: 'Prêmio de seguro',
    final_shopee_subsidy: 'Subsídio Shopee',
    seller_voucher_amount: 'Valor do voucher do vendedor',
    bundle_deal_indemnify: 'Indenização de combo/kit',
    drc_deduction: 'Dedução DRC',
    pix_discount: 'Ajuste por pagamento via PIX',
    campaign_fee: 'Rebate de ação comercial',
  };
  function _shopeeFeeLabel(key) {
    if (SHOPEE_FEE_LABELS[key]) return SHOPEE_FEE_LABELS[key];
    // Para chaves aninhadas (ex: "seller_voucher.amount"), tenta mapear cada parte e junta com " — "
    const partes = key.split('.');
    return partes
      .map(p => SHOPEE_FEE_LABELS[p] || p.replace(/_/g,' ').replace(/\b\w/g, c => c.toUpperCase()))
      .join(' — ');
  }
  // Como cada campo extra do escrow mexe no repasse. Conferido com os 903 pedidos de
  // nov/2026 da Zion: valor − comissão − serviço − frete − cartão − DEDUÇÕES + CRÉDITOS
  // = escrow_amount em todos eles. Os INFORMATIVOS não mudam o repasse (somar eles gerava
  // o "Ajuste não identificado" falso de ~R$ 116 mil). Campo fora das listas aparece como
  // "não classificado" e o efeito dele fica no ajuste — o Agente Saúde das Taxas avisa.
  //   sinal: o valor que representa desconto no repasse (+1 = valor positivo é desconto)
  // A recarga de ADS (ads_escrow_top_up_fee_or_technical_support_fee) sai do repasse, mas o gasto de ADS já entra
  // inteiro em "Investimento em ADS": volta para o líquido (calcularTudo) e aparece só como informativo.
  const SHOPEE_DET_DEDUCAO = { order_ams_commission_fee: +1, seller_return_refund: -1 };
  const SHOPEE_DET_CREDITO = { payment_promotion: +1 };
  const SHOPEE_DET_INFO = new Set(['ads_escrow_top_up_fee_or_technical_support_fee', 'seller_discount', 'pix_discount', 'buyer_transaction_fee', 'drc_adjustable_refund', 'final_product_protection',
    'prorated_shopee_voucher_offset_return_items', 'voucher_from_external_party']);
  Object.assign(SHOPEE_FEE_LABELS, {
    order_ams_commission_fee: 'Comissão de afiliados (AMS)',
    ads_escrow_top_up_fee_or_technical_support_fee: 'Recarga de ADS paga com o repasse (já contada em Investimento em ADS)',
    seller_return_refund: 'Reembolso parcial ao comprador',
    payment_promotion: 'Promoção de pagamento (abate a taxa de cartão)',
    pix_discount: 'Desconto PIX dado ao comprador',
    buyer_transaction_fee: 'Taxa de transação paga pelo comprador',
  });
  // { deducoes:[[rótulo, valor]], creditos:[...], info:[...], outros:[[rótulo, valorComSinal]], somaDed, somaCred }
  function _gruposDetalheShopee(det) {
    const g = { deducoes: [], creditos: [], info: [], outros: [], somaDed: 0, somaCred: 0 };
    for (const [k, v] of Object.entries(det || {})) {
      if (Math.abs(v) <= 0.01) continue;
      if (SHOPEE_DET_DEDUCAO[k]) { const x = v * SHOPEE_DET_DEDUCAO[k]; g.deducoes.push([_shopeeFeeLabel(k), x]); g.somaDed += x; }
      else if (SHOPEE_DET_CREDITO[k]) { const x = v * SHOPEE_DET_CREDITO[k]; g.creditos.push([_shopeeFeeLabel(k), x]); g.somaCred += x; }
      else if (SHOPEE_DET_INFO.has(k)) g.info.push([_shopeeFeeLabel(k), Math.abs(v)]);
      else g.outros.push([_shopeeFeeLabel(k), v]);
    }
    const ord = arr => arr.sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]));
    ord(g.deducoes); ord(g.creditos); ord(g.info); ord(g.outros);
    return g;
  }
  // Campos não-monetários que devem ser ignorados na varredura genérica
  const SHOPEE_FEE_SKIP = new Set([
    'order_chargeable_weight','final_height','final_width','final_length',
    'buyer_payment_method','order_sn','escrow_release_time','order_income_struct',
    'is_paid_by_credit_card','shopee_voucher_code','seller_voucher_code',
    'reverse_shipping_fee_confirmed','tax_payment_method',
  ]);

  // Pedidos acertados dos últimos 90 dias (valor e líquido) para a taxa média de cada conta
  let _taxaHist = [];
  const custosVendas = JSON.parse(localStorage.getItem('glr_vendas_custos')||'{}');
  // Catálogo de custo por produto (lançado na página Vendas) — vale para todos os pedidos
  // do mesmo produto. Sem ele, só os pedidos com custo lançado um a um entravam no cálculo.
  const catalogoCusto = JSON.parse(localStorage.getItem('glr_vendas_custo_catalogo')||'{}');
  // Itens do pedido no formato da base ({item_id, nome, qtd}) — guardados em cada pedido para o custo
  const itensDeCusto = itens => (Array.isArray(itens) ? itens : []).map(i => ({ item_id: i.item_id != null ? String(i.item_id) : '', variacao_id: i.variacao_id ? String(i.variacao_id) : '', nome: i.nome || '', qtd: parseInt(i.qtd) || 1, sku: i.sku || '' }));
  // Custo dos produtos = custo unitário (lançado no pedido ou do catálogo) × quantidade, item a item
  const custoPedido = p => window.BaseDados?.custoProdutosPedido
    ? BaseDados.custoProdutosPedido(p.plataforma === 'Mercado Livre' ? 'ml' : 'outro', p.itensCusto, custosVendas[p.id]?.custo, catalogoCusto, p.id, p.dataTs)
    : (parseFloat(custosVendas[p.id]?.custo) || 0);
  const linhasExt    = JSON.parse(localStorage.getItem('glr_vendas_linhas')||'[]');
  const aliquotas    = JSON.parse(localStorage.getItem('glr_aliquotas')||'{}');

  // Mês selecionado persiste entre recarregamentos (não volta sozinho pro mês atual)
  let mesSel   = localStorage.getItem('glr_fin_mes') || `${hoje.getFullYear()}-${pad(hoje.getMonth()+1)}`;
  // Empresa/conta escolhidas ficam lembradas: a tela já abre carregada da base.
  let empresaSel = window._portalConfig ? 'todas' : (localStorage.getItem('glr_fin_empresa') || 'todas');  // empresa/tag selecionada (portal: só as contas dele)
  let contaSel = localStorage.getItem('glr_fin_conta') || 'todas';      // conta individual selecionada
  // Cliente em foco (barra de cima): a empresa do Financeiro é o nome do cliente
  if (!window._portalConfig && GLR.ctx?.nome?.()) { const n = GLR.ctx.nome(); if (n !== empresaSel) { empresaSel = n; contaSel = 'todas'; } }
  let ultimaBuscaSoBase = false; // última busca veio toda da base → pode recarregar sozinha
  let incluirReemb = true;
  let pedidos  = [];
  let contas   = [];
  let empresas = [];  // lista de empresas/tags únicas
  let aberto   = {};
  let adsAPI   = {};  // investimento em ADS vindo da API, por plataforma
  let adsDetalhados = {};  // dados detalhados de ADS: cliques, impressões, ROI, etc
  let afiliados = {};  // dados de afiliados: comissão, etc
  let payout = {};  // dados de payout/carteira
  let carteira = {}; // cobranças da carteira Shopee fora dos pedidos, por conta: { contaId: { total, porTipo } }

  let manualAll = JSON.parse(localStorage.getItem(STORAGE_MANUAL)||'{}');
  function manual() {
    if (!manualAll[mesSel]) {
      manualAll[mesSel] = {
        armazenamento:{},
        ads:{},
        receitas:[],
        despesas:[]
      };
      // Inicializa taxas adicionais para cada plataforma conhecida (nomes pode não existir ainda)
      const _nomes = (typeof nomes !== 'undefined') ? nomes : [];
      for (const n of _nomes) {
        manualAll[mesSel][n] = manualAll[mesSel][n] || { taxaMoedas: 0, taxaCartao: 0 };
      }
    }
    return manualAll[mesSel];
  }
  const salvarManual = () => localStorage.setItem(STORAGE_MANUAL, JSON.stringify(manualAll));

  const CACHE_VER = 32; // bump quando a estrutura de taxas muda — invalida caches antigos
  // ADS, afiliados e payout do cache são do cliente/conta da última busca — só valem para o mesmo filtro
  // (sem isto o Financeiro de um cliente abria com o ADS de outro até a busca nova terminar).
  const escopoAtual = () => `${empresaSel}|${contaSel}`;
  function salvarCache() {
    try {
      const cache = { ver: CACHE_VER, mesKey: mesSel, escopo: escopoAtual(), pedidos, adsAPI, adsDetalhados, afiliados, payout, carteira, at: Date.now() };
      localStorage.setItem(STORAGE_CACHE, JSON.stringify(cache));
      console.log('[Cache] Salvou', pedidos.length, 'pedidos +', Object.keys(adsAPI).length, 'plataformas de ADS + afiliados + payout');
    } catch(e){}
  }
  function carregarCache() {
    try {
      const c = JSON.parse(localStorage.getItem(STORAGE_CACHE)||'null');
      if (c && c.ver === CACHE_VER && c.mesKey === mesSel) {
        pedidos = c.pedidos||[];
        const mesmoEscopo = c.escopo === escopoAtual();
        adsAPI = mesmoEscopo ? (c.adsAPI||{}) : {};
        adsDetalhados = mesmoEscopo ? (c.adsDetalhados||{}) : {};
        afiliados = mesmoEscopo ? (c.afiliados||{}) : {};
        payout = mesmoEscopo ? (c.payout||{}) : {};
        carteira = c.carteira||{};
        console.log('[Cache] Carregou', pedidos.length, 'pedidos + dados complementares');
        return c.at;
      }
    } catch(e){}
    return null;
  }

  // ── Cálculos ──────────────────────────────────────────────
  // Contas da empresa/cliente selecionado. A busca só troca os pedidos das contas que
  // rebusca e mantém os outros na memória/cache — sem este filtro, pedidos de outro
  // cliente aberto antes entravam na soma (ex.: ML de outra empresa no Financeiro da Zion).
  function idsDaEmpresa() {
    if (contas.length) return new Set(contas.filter(c => nomeEmpresaDaConta(c) === empresaSel).map(c => String(c.external_id)));
    // Contas ainda não carregadas (render do cache): usa os vínculos do cliente com esse nome
    try {
      const cli = JSON.parse(localStorage.getItem('glr_clientes')||'[]').find(c => c.nome === empresaSel);
      const vinc = cli ? (JSON.parse(localStorage.getItem('glr_mc_vinculos')||'{}')[String(cli.id)] || []) : [];
      return new Set(vinc.map(v => String(v.external_id)));
    } catch(e) { return new Set(); }
  }
  function pedidosFiltrados() {
    if (contaSel !== 'todas') return pedidos.filter(p => p.contaId === contaSel);
    if (window._portalConfig || empresaSel === 'todas') return pedidos;
    const ids = idsDaEmpresa();
    return pedidos.filter(p => ids.has(String(p.contaId)));
  }

  function isCancelado(p) {
    const st = (p.status||'').toLowerCase();
    // em aberto (sem pagamento) também fica fora das somas — regra única em js/status-pedido.js
    return st.includes('cancel') || st==='invalid' || st==='cancelled_unpaid' || st==='in_cancel' || GLRStatusPedido.classificar(p).grupo === 'aberto';
  }
  function isDevolvido(p) {
    const st = (p.status||'').toLowerCase();
    return st.includes('return') || st.includes('refund') || st.includes('devol') || st==='to_return';
  }
  function isReembolsado(p) { return isCancelado(p) || isDevolvido(p); }

  function custoExtrasPedido(p) {
    const c = custosVendas[p.id]||{};
    let extra = parseFloat(c.outros)||0;
    for (const l of linhasExt)
      extra += l.tipo==='pct' ? (parseFloat(p.valor)||0)*(parseFloat(l.valor)||0)/100 : (parseFloat(l.valor)||0);
    return extra;
  }

  // Imposto do vendedor = alíquota da conta (ou a do pedido). O "imposto" do escrow da Shopee
  // (seller_transaction_fee + buyer_tax_amount) é taxa da Shopee JÁ descontada do líquido:
  // usá-lo aqui tirava o mesmo valor duas vezes e ainda pulava a alíquota do vendedor.
  function impostoPedido(p) {
    const c = custosVendas[p.id]||{};
    const pctImp = parseFloat(c.imposto) || parseFloat(aliquotas[p.contaId]||0);
    return (parseFloat(p.valor)||0) * pctImp / 100;
  }

  function calcularTudo() {
    const lista = pedidosFiltrados();
    console.log('[Calc] Total pedidos:', pedidos.length, 'Filtrados:', lista.length, 'Conta:', contaSel);
    const BD = window.BaseDados || {};
    const recargaDe = tx => BD.recargaAdsDoRepasse ? BD.recargaAdsDoRepasse(tx) : 0;
    // Taxa média real por conta (pedidos que já têm a taxa do marketplace) — aplicada aos que ainda não têm
    // O TikTok (e a Amazon) só acertam semanas depois da entrega: no começo do mês nenhum
    // pedido tem a taxa real e o líquido ficava igual ao faturamento (Lojas MM dez/2026).
    // A média da conta nos últimos 90 dias entra quando o mês ainda não tem pedidos acertados.
    const taxaMedia = BD.taxaMediaPorConta ? { ...BD.taxaMediaPorConta(_taxaHist), ...BD.taxaMediaPorConta(lista
      .filter(p => !isReembolsado(p) && !p._liqEstimar && p.taxas?.liquido != null)
      .map(p => ({ conta: p.contaId, valor: p.valor, liquido: parseFloat(p.taxas.liquido) + recargaDe(p.taxas) }))) } : {};
    // TikTok: extra da conta sobre a tabela por item (afiliado etc.), 90 dias + acertados do período
    const extraTT = BD.taxaExtraTikTokPorConta ? { ...BD.taxaExtraTikTokPorConta(_taxaHist.filter(x => x.base != null)), ...BD.taxaExtraTikTokPorConta(lista
      .filter(p => p.plataforma === 'TikTok Shop' && !isReembolsado(p) && !p._liqEstimar && p.taxas?.liquido != null && !p.taxas?.estimado)
      .map(p => ({ conta: p.contaId, base: (parseFloat(p.valor) || 0) + (+p.descontoPlataforma || 0), liquido: p.taxas.liquido, itens: p.itens }))) } : {};
    const plats = {};
    for (const p of lista) {
      const nome = p.plataforma;
      if (!plats[nome]) plats[nome] = {
        fat:0, liquido:0,
        recargaAds:0,   // recarga de ADS tirada do repasse (somada de volta: já está em Investimento em ADS)
        creditoTikTok:0, taxaEstimada:0, nEstimados:0, // pedidos ainda sem taxa real: taxa média da conta
        carteira:0, carteiraTipos:{}, // cobranças da carteira fora dos pedidos (devolução depois do repasse etc.)
        carteiraRecargaAds:0, nCarteiraRecargaAds:0, // recarga de ADS paga pela carteira (só informativo: já está em Investimento em ADS)
        frete:0,        // frete descontado do vendedor
        comissao:0,     // comissão % (sale_fee / commission_fee)
        taxaServico:0,  // taxa de serviço / taxa fixa
        voucher:0,      // voucher da plataforma (positivo)
        outras:0,       // residual não identificado
        custoProd:0, custoProdReemb:0, custoExtra:0, custoExtraReemb:0, imposto:0,
        rebate:0,       // rebate produto Shopee (devolução de taxa/comissão)
        taxaMoedas:0,   // moedas Shopee (desconto coberto pela Shopee)
        taxaTransacao:0, // taxa de transação da Shopee (seller_transaction_fee) — já dentro do líquido
        taxaCartao:0,   // taxa de cartão de crédito (credit_card_promotion_fee)
        nReemb:0,       // número de cancelamentos (ignorados)
        valorReemb:0,   // valor total cancelado
        nDevolv:0,      // número de devoluções (após envio)
        valorDevolv:0,  // valor total devolvido
        custoProdDevolv:0, custoExtraDevolv:0,
        detalhesOutros:{}, // mapa fieldName→valor agregado, cada taxa nomeada individualmente
        n:0
      };
      const a  = plats[nome];
      const tx = p.taxas||{};
      const valor = parseFloat(p.valor)||0;
      const recarga = recargaDe(tx);
      let liq       = (tx.liquido!=null ? parseFloat(tx.liquido) : valor) + recarga;
      let taxaEst   = 0;
      const fixa = p._liqEstimar ? ((nome === 'TikTok Shop' ? extraTT[p.contaId] : undefined) ?? BD.taxaFixaPorPlataforma?.(nome)) : null;
      const taxa = fixa ?? taxaMedia[p.contaId];
      const credito = nome === 'TikTok Shop' ? (+p.descontoPlataforma || 0) : 0;
      if (p._liqEstimar && p.repasseEstimado != null) {
        // repasse estimado pela própria TikTok
        liq = p.repasseEstimado;
        taxaEst = valor + credito - liq;
      }
      else if (p._liqEstimar && taxa != null) {
        liq = BD.estimarRepasse(nome, valor, taxa, credito, p.itens);
        taxaEst = valor + credito - liq;
      }
      else if (p._liqEstimar && p.plataforma !== 'Shopee' && !isCancelado(p) && !isDevolvido(p)) { (plats[p.plataforma] || {}).semTaxaReal = ((plats[p.plataforma] || {}).semTaxaReal || 0) + 1; }
      const custo = custoPedido(p);
      const extra = custoExtrasPedido(p);

      if (isCancelado(p)) {
        // Cancelado antes do envio — ignorar completamente
        a.nReemb++;
        a.valorReemb += valor;
        continue;
      }
      if (isDevolvido(p)) {
        // Devolvido após envio — contabilizar como custo de devolução
        a.nDevolv++;
        a.valorDevolv += valor;
        a.custoProdDevolv += custo;
        a.custoExtraDevolv += extra;
        continue;
      }
      a.n++;
      a.unidades = (a.unidades||0) + ((Array.isArray(p.itensCusto) ? p.itensCusto : []).reduce((t,i)=>t+(parseInt(i?.qtd)||1),0) || 1);
      a.fat         += valor;
      a.liquido     += liq;
      a.creditoTikTok += credito; // informativo: o líquido já inclui o subsídio
      a.recargaAds  += recarga;
      if (taxaEst) {
        a.taxaEstimada += taxaEst; a.nEstimados++;
        if (fixa != null) { a.nFixos = (a.nFixos || 0) + 1; a.taxaFixa = fixa; }
      }
      a.frete       += parseFloat(tx.frete)||0;
      a.comissao    += parseFloat(tx.comissao)||0;
      a.taxaServico += parseFloat(tx.taxaServico)||0;
      a.voucher     += parseFloat(tx.voucher)||0;
      a.rebate      += parseFloat(tx.rebate)||0;
      a.taxaCartao  += parseFloat(tx.taxaCartao)||0;
      a.taxaMoedas  += parseFloat(tx.moedas)||0;
      a.taxaTransacao += parseFloat(tx.imposto)||0;
      a.custoProd   += custo;
      if (!(custo > 0)) { // venda sem custo cadastrado: o lucro sai maior do que é
        a.semCusto = (a.semCusto||0) + 1; a.semCustoValor = (a.semCustoValor||0) + valor;
        const its = Array.isArray(p.itensCusto) ? p.itensCusto : [];
        const nomeP = String(its[0]?.nome || p.produto || 'Produto sem nome').slice(0, 90);
        const q = its.reduce((s2, i) => s2 + (parseInt(i?.qtd) || 1), 0) || 1;
        (a.semCustoProd = a.semCustoProd || {})[nomeP] = (a.semCustoProd[nomeP] || 0) + q;
      }
      a.custoExtra  += extra;
      a.imposto     += impostoPedido(p);

      // Agrega cada campo individual de taxa não-categorizada (sem juntar em "outras" genérico)
      const det = tx.detalhes || {};
      for (const [k, v] of Object.entries(det)) {
        a.detalhesOutros[k] = (a.detalhesOutros[k]||0) + v;
      }
    }
    // Residual: diferença não explicada pelas taxas conhecidas (deve bater com soma de detalhesOutros)
    // Nota: voucher, rebate e moedas são informativos (não reduzem o escrow do vendedor,
    // confirmado com pedido real via API), por isso não entram aqui.
    for (const nome in plats) {
      const a = plats[nome];
      const conhecidas = a.frete + a.comissao + a.taxaServico + a.taxaCartao + a.taxaTransacao;
      a.outras = Math.max(0, (a.fat + a.creditoTikTok - a.liquido) - conhecidas);
    }
    // Cobranças da carteira Shopee fora dos pedidos, só das contas em foco (mesmo filtro dos pedidos)
    const idsFoco = contaSel !== 'todas' ? new Set([String(contaSel)])
      : (!window._portalConfig && empresaSel !== 'todas') ? idsDaEmpresa() : null;
    for (const [contaId, c] of Object.entries(carteira || {})) {
      if (idsFoco && !idsFoco.has(String(contaId))) continue;
      // cache antigo pode ter o texto cru do provedor (link, contato, upgrade): troca pelo nosso aviso
      if (c?.erro && plats['Shopee']) plats['Shopee'].carteiraErro = /https?:|wa\.me|www\.|plano|upgrade|contato/i.test(c.erro) ? 'não consegui ler agora. Atualize a página em alguns minutos.' : c.erro;
      if (!plats['Shopee']) continue;
      const a = plats['Shopee'];
      a.carteiraRecargaAds += parseFloat(c?.recargaAds?.valor) || 0; a.nCarteiraRecargaAds += c?.recargaAds?.n || 0;
      if (!c?.total) continue;
      a.carteira += c.total;
      for (const [tipo, x] of Object.entries(c.porTipo || {})) {
        const t = a.carteiraTipos[tipo] = a.carteiraTipos[tipo] || { valor: 0, n: 0, rotulo: x.rotulo };
        t.valor += x.valor; t.n += x.n;
      }
    }

    // DEBUG: mostra totais
    console.log('[Calc] Resultados:', Object.fromEntries(
      Object.entries(plats).map(([n, a]) => [n, {
        fat: a.fat,
        nReemb: a.nReemb,
        valorReemb: a.valorReemb,
        comissao: a.comissao,
        adsAPI: adsAPI[n] || 0
      }])
    ));
    return plats;
  }

  // ── Render ────────────────────────────────────────────────
  function secao(id, titulo, valor, corpo, negativo) {
    const isOpen = aberto[id] !== false;
    const num = parseFloat(valor.num)||0;
    const corVal = num >= 0 && !negativo ? 'var(--green)' : 'var(--red)';
    return `
    <div class="fin-card">
      <div class="fin-head" onclick="finToggle('${id}')">
        <span class="fin-ico" style="background:${negativo?'var(--red)':'var(--green)'};">${negativo?'−':'+'}</span>
        <span class="fin-titulo">${titulo}</span>
        <span class="fin-valor" style="color:${corVal};">${valor.txt}</span>
      </div>
      <div class="fin-body" id="fin-body-${id}" style="display:${isOpen?'block':'none'};">${corpo}</div>
    </div>`;
  }

  const linha    = (lbl,v)       => `<div class="fin-row"><span>${lbl}:</span><strong>${R$(v)}</strong></div>`;
  const sublinha = (lbl,v,sinal) => `<div class="fin-sub"><span>${lbl}:</span><em style="color:${sinal==='+'?'var(--green)':'var(--red)'};">${sinal==='+'?'+ ':'− '}${R$(Math.abs(v))}</em></div>`;
  const subfinal = v             => `<div class="fin-sub fin-final"><span>Valor Final:</span><em>${R$(v)}</em></div>`;

  function renderConteudo() {
    const cont = document.getElementById('fin-conteudo');
    if (!cont) return;
    if (!pedidos.length || (!window._portalConfig && empresaSel === 'todas' && contaSel === 'todas')) {
      cont.innerHTML = `<div style="text-align:center;padding:48px;color:var(--text-muted);">${empresaSel === 'todas' && contaSel === 'todas' ? 'Escolha uma empresa ou conta no filtro acima — os dados carregam sozinhos.' : '⏳ Carregando…'}</div>`;
      return;
    }

    const plats = calcularTudo();
    const nomes = Object.keys(plats).sort();
    const m = manual();

    const totFat = nomes.reduce((s,n)=>s+plats[n].fat,0);
    const totLiq = nomes.reduce((s,n)=>s+plats[n].liquido,0);

    const lucroPlat = {};
    for (const n of nomes) {
      const a = plats[n];
      lucroPlat[n] = a.liquido - a.custoProd - a.custoProdDevolv - a.custoExtra - a.custoExtraDevolv - a.imposto - a.carteira;
    }
    const totLucroBruto = nomes.reduce((s,n)=>s+lucroPlat[n],0);
    const pctLucroBruto = totFat>0 ? (totLucroBruto/totFat)*100 : 0;

    const totArmaz = nomes.reduce((s,n)=>s+(parseFloat(m.armazenamento[n])||0),0);
    // ADS: manual sobrescreve quando > 0; senão usa o valor automático da API
    const adsEfetivo = n => {
      const man = parseFloat(m.ads[n])||0;
      const api = parseFloat(adsAPI[n])||0;
      return man > 0 ? man : api;
    };
    const totAds   = nomes.reduce((s,n)=>s+adsEfetivo(n),0);
    console.log('[Render] totAds=', totAds, 'adsAPI=', adsAPI, 'manual=', m.ads);
    // Comissão GLR: mesmo modelo do cliente que o DRE usa (GLR.comissao.daParte) — por venda, por
    // pedido, faixa de ticket, fixo ou misto; só contas que contam comissão; cancelados/devolvidos fora.
    // É custo do cliente (o Gestor Seller mostra como "custo extra" por pedido) — sai do lucro depois de ADS.
    const clienteFoco = !window._portalConfig ? (GLR.clientes || []).find(c => c.nome === empresaSel) : null;
    const comPlat = {};
    let totComGLR = 0;
    if (clienteFoco && GLR.comissao?.daParte) {
      const pedCom = p => ({ valor: parseFloat(p.valor) || 0, qtd: GLR.contaPorPedido(p.contaId) ? 1 : ((p.itensCusto || []).reduce((s, i) => s + (parseInt(i.qtd) || 1), 0) || 1) });
      const validosCom = pedidosFiltrados().filter(p => !isReembolsado(p) && GLR.contaGeraComissao(p.contaId));
      const todosCom = validosCom.map(pedCom);
      for (const n of nomes) { comPlat[n] = GLR.comissao.daParte(clienteFoco, validosCom.filter(p => p.plataforma === n).map(pedCom), todosCom); totComGLR += comPlat[n]; }
    }
    const lucroDepoisAds = totLucroBruto - totArmaz - totAds - totComGLR;
    const pctDepoisAds   = totFat>0 ? (lucroDepoisAds/totFat)*100 : 0;

    const totReceitas  = (m.receitas||[]).reduce((s,r)=>s+(parseFloat(r.valor)||0),0);
    const totDespesas  = (m.despesas||[]).reduce((s,d)=>s+(parseFloat(d.valor)||0),0);
    const lucroLiquido = lucroDepoisAds + totReceitas - totDespesas;
    const pctLiquido   = totFat>0 ? (lucroLiquido/totFat)*100 : 0;

    // Totais de deduções para header de líquido
    const totFrete    = nomes.reduce((s,n)=>s+plats[n].frete,0);
    const totComissao = nomes.reduce((s,n)=>s+plats[n].comissao,0);
    const totTaxaSvc  = nomes.reduce((s,n)=>s+plats[n].taxaServico,0);
    const totOutras   = nomes.reduce((s,n)=>s+plats[n].outras,0);
    const totDeducoes = totFat - totLiq;

    // ── 1. Faturamento ──
    // vendas (pedidos válidos) e unidades vendidas por plataforma — cancelados e devolvidos não contam
    const nInt = v => Number(v||0).toLocaleString('pt-BR');
    const qtdTxt = (nv, nu) => `<span style="font-size:12px;color:var(--text-muted);font-weight:400;margin-left:6px;">${nInt(nv)} venda${nv===1?'':'s'} · ${nInt(nu)} unidade${nu===1?'':'s'}</span>`;
    const totVendas = nomes.reduce((t,n)=>t+(plats[n].n||0),0), totUnid = nomes.reduce((t,n)=>t+(plats[n].unidades||0),0);
    const sFat = secao('fat','Faturamento',{num:totFat,txt:R$(totFat)},
      nomes.map(n=>`<div class="fin-row"><span>${n}:${qtdTxt(plats[n].n||0, plats[n].unidades||0)}</span><strong>${R$(plats[n].fat)}</strong></div>`).join('') +
      (nomes.length>1 ? `<div class="fin-row" style="border-top:1px solid var(--border);margin-top:6px;"><span>Total:${qtdTxt(totVendas, totUnid)}</span><strong>${R$(totFat)}</strong></div>` : `<div class="fin-row" style="border-top:1px solid var(--border);margin-top:6px;"><span>Total:${qtdTxt(totVendas, totUnid)}</span><strong>${R$(totFat)}</strong></div>`)
    );

    // ── 2. Líquido Marketplace ──
    const sLiq = secao('liq','Líquido Marketplace',{num:totLiq,txt:R$(totLiq)},
      nomes.map(n=>{
        const a = plats[n];
        const rows = [linha(n, a.fat)];

        if (n==='Mercado Livre') {
          const totalTaxasML = a.fat - a.liquido;
          if (a.comissao > 0.01)    rows.push(sublinha('Comissão Mercado Livre', a.comissao));
          if (a.frete > 0.01)       rows.push(sublinha('Frete descontado (vendedor)', a.frete));
          if (a.taxaServico > 0.01) rows.push(sublinha('Taxa fixa / serviço', a.taxaServico));
          const residualML = totalTaxasML - a.comissao - a.frete - a.taxaServico;
          if (residualML > 1) rows.push(sublinha(
            a.comissao > 0.01 ? 'Frete e outras taxas ML' : 'Comissão + Frete + Taxas ML',
            residualML
          ));
          if (totalTaxasML < 1) rows.push(sublinha('Sem deduções registradas', 0));
        } else if (n==='Shopee') {
          const totalTaxasSh = a.fat - a.liquido;
          if (a.comissao > 0.01)    rows.push(sublinha('Comissão Shopee', a.comissao));
          if (a.taxaServico > 0.01) rows.push(sublinha('Taxa de serviço', a.taxaServico));
          if (a.frete > 0.01)       rows.push(sublinha('Frete descontado (vendedor)', a.frete));
          if (a.taxaCartao > 0.01)  rows.push(sublinha('Taxa de cartão de crédito', a.taxaCartao));

          // Demais campos do escrow, cada um com o efeito real no repasse (_gruposDetalheShopee)
          const gDet = _gruposDetalheShopee(a.detalhesOutros);
          for (const [lbl, v] of gDet.deducoes) rows.push(sublinha(lbl, v, '−'));
          for (const [lbl, v] of gDet.creditos) rows.push(sublinha(lbl, v, '+'));
          for (const [lbl, v] of gDet.outros)   rows.push(sublinha(`${lbl} (não classificado)`, Math.abs(v), v >= 0 ? '+' : '−'));

          // Ajuste residual: só o que nenhum campo classificado explica (campo novo, por exemplo).
          // "Moedas Shopee" (coins) NÃO entra aqui — testado com pedido real e confirmado que
          // não afeta escrow_amount; incluir na conta criava um resíduo artificial (bug corrigido).
          if (a.taxaEstimada > 0.01) rows.push(sublinha(`Taxas estimadas — ${a.nEstimados} pedido${a.nEstimados>1?'s':''} ainda sem taxa real (média da conta)`, a.taxaEstimada));
          if (a.taxaTransacao > 0.01) rows.push(sublinha('Taxa de transação', a.taxaTransacao));
          const residualSh = totalTaxasSh - a.comissao - a.taxaServico - a.frete - a.taxaCartao - a.taxaTransacao - gDet.somaDed + gDet.somaCred - a.taxaEstimada;
          if (Math.abs(residualSh) > 1) rows.push(sublinha('Ajuste não identificado pela API', Math.abs(residualSh), residualSh >= 0 ? '−' : '+'));

          // Voucher, Rebate e Moedas são informativos: a Shopee absorve esses valores e eles
          // NÃO reduzem seu repasse (confirmado com pedido real via API). Mostrados separados,
          // fora da soma de deduções, só para transparência.
          if (a.voucher > 0.01 || a.rebate > 0.01 || a.taxaMoedas > 0.01 || gDet.info.length) {
            rows.push(`<div class="fin-sub" style="opacity:.65;font-style:italic;"><span>ℹ️ Informativo (não afeta seu repasse):</span><em></em></div>`);
            if (a.voucher > 0.01)    rows.push(sublinha('Voucher Shopee (custeado pela Shopee)', a.voucher, '+'));
            if (a.rebate > 0.01)     rows.push(sublinha('Rebate de comissão (já embutido nas taxas acima)', a.rebate, '+'));
            if (a.taxaMoedas > 0.01) rows.push(sublinha('Moedas Shopee (cobertas pela Shopee)', a.taxaMoedas, '+'));
            for (const [lbl, v] of gDet.info) rows.push(`<div class="fin-sub" style="opacity:.65;"><span>${lbl}:</span><em>${R$(v)}</em></div>`);
          }
          if (totalTaxasSh < 1) rows.push(sublinha('Taxas disponíveis após entrega dos pedidos', 0));
        } else {
          if (a.comissao > 0.01)    rows.push(sublinha('Comissão', a.comissao));
          if (a.taxaServico > 0.01) rows.push(sublinha('Taxa de serviço', a.taxaServico));
          if (a.frete > 0.01)       rows.push(sublinha('Frete descontado', a.frete));
          if (a.creditoTikTok > 0) rows.push(sublinha('Desconto financiado pelo TikTok', a.creditoTikTok, '+'));
          if (a.voucher > 0.01)     rows.push(sublinha('Voucher', a.voucher, '+'));
          if (a.taxaEstimada > 0.01) rows.push(sublinha(`Taxas estimadas — ${a.nEstimados} pedido${a.nEstimados>1?'s':''} ainda sem acerto (${a.nFixos ? (a.nFixos === a.nEstimados ? "taxa fixa de " + (a.taxaFixa * 100).toFixed(2).replace(".", ",") + "% · referência GLR" : "taxas por conta") : "média da conta"})`, a.taxaEstimada));
          if (a.outras - a.taxaEstimada > 1) rows.push(sublinha('Outras taxas', a.outras - a.taxaEstimada));
          if (a.semTaxaReal) rows.push(sublinha(`${a.semTaxaReal} pedido${a.semTaxaReal>1?'s':''} ainda sem taxa do marketplace e sem histórico para estimar`, 0));
        }
        rows.push(subfinal(a.liquido));
        return `<div class="fin-grupo">${rows.join('')}</div>`;
      }).join('') +
      (nomes.length>1 ? `<div class="fin-row" style="border-top:1px solid var(--border);margin-top:6px;">
        <span>Total deduções plataforma:</span><strong style="color:var(--red);">- ${R$(totDeducoes)}</strong>
      </div>
      <div class="fin-row"><span>Total líquido:</span><strong>${R$(totLiq)}</strong></div>` : '')
    );

    // ── 3. DETALHAMENTO COMPLETO DE TAXAS ──
    const sDetalheTaxas = secao('detalhe-taxas', 'Detalhamento Completo de Taxas',
      {num:-(totDeducoes + totArmaz), txt:R$s(-(totDeducoes + totArmaz))},
      `<div style="font-size:11px;color:var(--text-muted);margin-bottom:12px;padding:10px;background:rgba(99,102,241,0.05);border-radius:8px;">
        <strong>Aviso:</strong> Este detalhamento mostra todas as taxas e deduções aplicadas. Valores negativos representam custos.
      </div>` +
      nomes.map(n => {
        const a = plats[n];
        const totalTaxas = a.fat - a.liquido;
        const numPedidos = Object.values(plats[n]).filter((v, i) => typeof v === 'number' && i === 0).length || 1;

        return `
          <div class="fin-grupo">
            <div class="fin-row"><span style="font-weight:600;">${n}</span><span style="font-weight:600;">TOTAL: ${R$s(-(totalTaxas))}</span></div>

            <div style="padding-left:16px;border-left:2px solid rgba(99,102,241,0.3);margin:8px 0;">
              <div class="fin-row"><span>Faturamento Bruto:</span><strong>${R$(a.fat)}</strong></div>

              <div style="margin-top:10px;padding-top:8px;border-top:1px solid rgba(99,102,241,0.2);">
                <div style="font-size:10px;color:var(--orange);font-weight:600;margin-bottom:6px;">TAXAS MARKETPLACE:</div>
                ${a.comissao > 0.01 ? `<div class="fin-row"><span style="padding-left:12px;">Comissão:</span><strong style="color:var(--red);">- ${R$(a.comissao)}</strong></div>` : ''}
                ${a.taxaServico > 0.01 ? `<div class="fin-row"><span style="padding-left:12px;">Taxa de Serviço:</span><strong style="color:var(--red);">- ${R$(a.taxaServico)}</strong></div>` : ''}
                ${a.creditoTikTok > 0 ? `<div class="fin-row"><span>Desconto financiado pelo TikTok</span><strong>+ ${R$(a.creditoTikTok)}</strong></div>` : ''}
                ${a.taxaEstimada > 0.01 ? `<div class="fin-row"><span style="padding-left:12px;">Taxas estimadas (${a.nEstimados} pedidos sem acerto):</span><strong style="color:var(--red);">- ${R$(a.taxaEstimada)}</strong></div>` : ''}
                ${a.frete > 0.01 ? `<div class="fin-row"><span style="padding-left:12px;">Frete Descontado:</span><strong style="color:var(--red);">- ${R$(a.frete)}</strong></div>` : ''}
                ${a.taxaCartao > 0.01 ? `<div class="fin-row"><span style="padding-left:12px;">Taxa Cartão de Crédito:</span><strong style="color:var(--red);">- ${R$(a.taxaCartao)}</strong></div>` : ''}
                ${(() => { const g = _gruposDetalheShopee(a.detalhesOutros); const r = (lbl, v, s) => `<div class="fin-row"><span style="padding-left:12px;">${lbl}:</span><strong style="color:${s==='+'?'var(--green)':'var(--red)'};">${s} ${R$(Math.abs(v))}</strong></div>`;
                  return g.deducoes.map(([l,v]) => r(l, v, '-')).join('') + g.creditos.map(([l,v]) => r(l, v, '+')).join('') + g.outros.map(([l,v]) => r(`${l} (não classificado)`, v, v>=0?'+':'-')).join(''); })()}
              </div>
              ${(a.voucher > 0.01 || a.rebate > 0.01 || a.taxaMoedas > 0.01) ? `
              <div style="margin-top:8px;padding-top:8px;border-top:1px dashed rgba(99,102,241,0.2);opacity:.65;">
                <div style="font-size:10px;font-style:italic;margin-bottom:4px;">ℹ️ Informativo (não afeta seu repasse):</div>
                ${a.voucher > 0.01 ? `<div class="fin-row"><span style="padding-left:12px;">Voucher Shopee (custeado pela Shopee):</span><strong>+ ${R$(a.voucher)}</strong></div>` : ''}
                ${a.rebate > 0.01 ? `<div class="fin-row"><span style="padding-left:12px;">Rebate de comissão (já embutido acima):</span><strong>+ ${R$(a.rebate)}</strong></div>` : ''}
                ${a.taxaMoedas > 0.01 ? `<div class="fin-row"><span style="padding-left:12px;">Moedas Shopee (cobertas pela Shopee):</span><strong>+ ${R$(a.taxaMoedas)}</strong></div>` : ''}
              </div>` : ''}

              <div style="margin-top:8px;padding-top:8px;border-top:1px solid rgba(99,102,241,0.2);">
                <div style="font-size:10px;color:var(--blue);font-weight:600;margin-bottom:6px;">CUSTOS OPERACIONAIS:</div>
                ${a.custoProd > 0 ? `<div class="fin-row"><span style="padding-left:12px;">Custo dos Produtos:</span><strong style="color:var(--red);">- ${R$(a.custoProd)}</strong></div>` : ''}
                ${a.custoExtra > 0 ? `<div class="fin-row"><span style="padding-left:12px;">Custos Variáveis/Extras:</span><strong style="color:var(--red);">- ${R$(a.custoExtra)}</strong></div>` : ''}
                ${a.imposto > 0 ? `<div class="fin-row"><span style="padding-left:12px;">Impostos:</span><strong style="color:var(--red);">- ${R$(a.imposto)}</strong></div>` : ''}
              </div>

              <div style="margin-top:10px;padding-top:8px;border-top:1px solid rgba(99,102,241,0.2);">
                <div class="fin-row"><span style="font-weight:500;">Líquido após taxas:</span><strong style="color:var(--green);">${R$(a.liquido)}</strong></div>
              </div>
            </div>
          </div>
        `;
      }).join(''), true
    );

    // ── 3b. Cancelamentos (ignorados) ──
    const totalCancelados = nomes.reduce((s,n)=>s+plats[n].nReemb, 0);
    const sPedidosCancelados = totalCancelados > 0 ? secao('cancelados', 'Pedidos Cancelados (não contabilizados)',
      {num:totalCancelados, txt:R$(nomes.reduce((s,n)=>s+plats[n].valorReemb, 0))},
      nomes.map(n => {
        const a = plats[n];
        if (a.nReemb === 0) return '';
        return `
          <div class="fin-grupo">
            <div class="fin-row"><span style="font-weight:600;">${n}</span></div>
            <div style="padding-left:16px;border-left:2px solid rgba(239,68,68,0.3);">
              <div class="fin-row"><span>Pedidos cancelados:</span><strong>${a.nReemb}</strong></div>
              <div class="fin-row"><span>Valor cancelado (não entrou):</span><strong style="color:var(--text-muted);">${R$(a.valorReemb)}</strong></div>
              <div style="font-size:11px;color:var(--text-muted);padding:4px 0;">Cancelados antes do envio — sem impacto financeiro.</div>
            </div>
          </div>
        `;
      }).join(''), true
    ) : '';

    // ── 3c. Devoluções (custo real) ──
    const totalDevolv = nomes.reduce((s,n)=>s+plats[n].nDevolv, 0);
    const sPedidosDevolvidos = totalDevolv > 0 ? secao('devolucoes', 'Devoluções (após envio)',
      {num:totalDevolv, txt:'- '+R$(nomes.reduce((s,n)=>s+plats[n].valorDevolv, 0))},
      nomes.map(n => {
        const a = plats[n];
        if (a.nDevolv === 0) return '';
        const custoTotal = a.custoProdDevolv + a.custoExtraDevolv;
        return `
          <div class="fin-grupo">
            <div class="fin-row"><span style="font-weight:600;">${n}</span></div>
            <div style="padding-left:16px;border-left:2px solid rgba(239,68,68,0.3);">
              <div class="fin-row"><span>Pedidos devolvidos:</span><strong>${a.nDevolv}</strong></div>
              <div class="fin-row"><span>Valor devolvido ao comprador:</span><strong style="color:var(--red);">- ${R$(a.valorDevolv)}</strong></div>
              ${custoTotal>0 ? `<div class="fin-row"><span>Custo de produto (não recuperado):</span><strong style="color:var(--red);">- ${R$(custoTotal)}</strong></div>` : ''}
            </div>
          </div>
        `;
      }).join(''), true
    ) : '';


    // ── 4. Lucro Bruto ──
    const sLucro = secao('lucro',`Lucro Bruto`,
      {num:totLucroBruto, txt:`${R$(totLucroBruto)} (${pctLucroBruto.toFixed(2).replace('.',',')}%)`},
      nomes.map(n=>{
        const a = plats[n];
        const rows = [linha(n, a.liquido)];
        if (a.custoProd>0)                          rows.push(sublinha('Custo dos produtos', a.custoProd));
        if (a.custoExtra>0)                         rows.push(sublinha('Custos extras / variáveis', a.custoExtra));
        if (a.custoProdDevolv>0)                    rows.push(sublinha('Custo produtos devolvidos', a.custoProdDevolv));
        if (a.imposto>0)                            rows.push(sublinha('Impostos', a.imposto));
        for (const x of Object.values(a.carteiraTipos || {})) if (Math.abs(x.valor) > 0.01) rows.push(sublinha(`${x.rotulo} (carteira, ${x.n})`, Math.abs(x.valor), x.valor < 0 ? '+' : '−'));
        if (a.carteiraRecargaAds > 0.01) rows.push(`<div class="fin-sub" style="color:var(--text-muted);"><span>Recarga de ADS paga pela carteira (${a.nCarteiraRecargaAds}), já contada em Investimento em ADS, não sai de novo:</span><em style="color:var(--text-muted);">${R$(a.carteiraRecargaAds)}</em></div>`);
        if (a.carteiraErro) rows.push(`<div class="fin-sub" style="color:var(--orange);"><span>⚠️ Carteira Shopee não lida — cobranças fora dos pedidos podem faltar:</span><em>${String(a.carteiraErro).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]))}</em></div>`);
        rows.push(subfinal(lucroPlat[n]));
        return `<div class="fin-grupo">${rows.join('')}</div>`;
      }).join('')
    );

    // ── 4. Armazenamento FULL/FBA (manual) ──
    const sArmaz = secao('armaz','Custo de Armazenamento FULL/FBA',{num:-totArmaz,txt:R$s(-totArmaz)},
      nomes.map(n=>`
        <div class="fin-row"><span>${n}:</span>
          <input class="fin-inp" data-tipo="armazenamento" data-plat="${n}" type="number" min="0" step="0.01"
            value="${m.armazenamento[n]||''}" placeholder="0,00">
        </div>`).join(''), true);

    // ── 5. ADS (API + sobrescrita manual) ──
    const adsRows = nomes.map(n=>{
      const api = parseFloat(adsAPI[n])||0;
      const man = parseFloat(m.ads[n])||0;
      const efetivo = adsEfetivo(n);
      const statusAds = api > 0 ? '✅ API' : (man > 0 ? 'Manual' : '⚠️ Sem dados');
      const corStatus = api > 0 ? 'var(--green)' : (man > 0 ? 'var(--blue)' : 'var(--orange)');
      return `
        <div class="fin-grupo">
          <div class="fin-row">
            <span>${n}</span>
            <strong style="color:${efetivo>0?'var(--red)':'var(--text-secondary)'};">− ${R$(efetivo)}</strong>
          </div>
          <div class="fin-sub"><em style="color:${corStatus};font-weight:500;">${statusAds}${api>0?` R$ ${R$(api)}`:(man>0?` R$ ${R$(man)}`:'')}</em></div>
          <div style="padding:6px 0;"><input class="fin-inp" data-tipo="ads" data-plat="${n}" type="number" min="0" step="0.01"
            value="${man>0?man:''}" placeholder="${api>0?'API: '+R$(api):'Manual'}" style="width:100%;"></div>
        </div>`;
    }).join('');
    const sAds = secao('ads','Investimento em ADS',{num:-totAds,txt:R$s(-totAds)},
      `<div style="font-size:12px;color:var(--text-muted);margin-bottom:12px;padding:8px;background:rgba(99,102,241,0.05);border-radius:8px;">
        Valores puxados automaticamente da API. Edite para sobrescrever.
      </div>${adsRows}`, true);

    // ── 5b. ADS Detalhados (cliques, impressões, ROI, etc) ──
    const sAdsDetalhados = secao('ads-det','Métricas Detalhadas de ADS',
      {num:0, txt:''},
      Object.keys(adsDetalhados).length > 0
        ? Object.entries(adsDetalhados).map(([plat, dados]) => `
            <div class="fin-grupo">
              <div class="fin-row" style="font-weight:600;"><span>${plat}</span></div>
              ${dados.investimento ? `<div class="fin-row"><span style="padding-left:12px;">Investimento:</span><strong>${R$(dados.investimento)}</strong></div>` : ''}
              ${dados.cliques ? `<div class="fin-row"><span style="padding-left:12px;">Cliques:</span><strong>${dados.cliques}</strong></div>` : ''}
              ${dados.impressoes ? `<div class="fin-row"><span style="padding-left:12px;">Impressões:</span><strong>${dados.impressoes}</strong></div>` : ''}
              ${dados.ctr ? `<div class="fin-row"><span style="padding-left:12px;">CTR:</span><strong>${dados.ctr.toFixed(2)}%</strong></div>` : ''}
              ${dados.cpc ? `<div class="fin-row"><span style="padding-left:12px;">CPC:</span><strong>${R$(dados.cpc)}</strong></div>` : ''}
              ${dados.vendas ? `<div class="fin-row"><span style="padding-left:12px;">Vendas ADS:</span><strong>${dados.vendas}</strong></div>` : ''}
              ${dados.faturamentoAds ? `<div class="fin-row"><span style="padding-left:12px;">Faturamento ADS:</span><strong>${R$(dados.faturamentoAds)}</strong></div>` : ''}
              ${dados.roas ? `<div class="fin-row"><span style="padding-left:12px;">ROAS:</span><strong style="color:var(--green);">${dados.roas.toFixed(2)}</strong></div>` : ''}
            </div>
          `).join('')
        : '<div style="text-align:center;color:var(--text-muted);font-size:12px;padding:10px;">Nenhum dado de ADS detalhado disponível</div>',
      true
    );

    // ── 5c. Afiliados (comissão) ──
    // Comissão de afiliados que a Shopee já tirou do repasse (campo order_ams_commission_fee do escrow).
    // Só informativa aqui: já está descontada no Líquido Marketplace, não sai de novo do lucro.
    const amsPorPlat = nomes.map(n => [n, parseFloat(plats[n].detalhesOutros?.order_ams_commission_fee) || 0]).filter(([, v]) => v > 0.01);
    const totAms = amsPorPlat.reduce((s, [, v]) => s + v, 0);
    const sAfiliados = secao('afil','Comissão de Afiliados',
      {num:-(totAms || afiliados.totalComissao || 0), txt:R$s(-(totAms || afiliados.totalComissao || 0))},
      totAms > 0
        ? `<div class="fin-grupo">
            ${amsPorPlat.map(([n, v]) => `<div class="fin-row"><span>${n}:</span><strong style="color:var(--red);">- ${R$(v)}</strong></div>`).join('')}
            <div style="font-size:11px;color:var(--text-muted);margin-top:6px;">Já descontada do repasse pelo marketplace (está dentro do Líquido Marketplace) — não sai de novo do lucro.</div>
          </div>`
        : afiliados.totalComissao > 0
        ? `
          <div class="fin-grupo">
            <div class="fin-row"><span>Total Comissão:</span><strong style="color:var(--green);">${R$(afiliados.totalComissao)}</strong></div>
            <div class="fin-row"><span>Total Vendas:</span><strong>${R$(afiliados.totalVendas||0)}</strong></div>
            <div class="fin-row"><span>Total Pedidos:</span><strong>${afiliados.totalPedidos||0}</strong></div>
            <div class="fin-row"><span>Total Afiliados:</span><strong>${afiliados.totalAfiliados||0}</strong></div>
            <div class="fin-row"><span>Taxa Média:</span><strong>${(afiliados.taxaMedia||0).toFixed(2)}%</strong></div>
          </div>
        `
        : '<div style="text-align:center;color:var(--text-muted);font-size:12px;padding:10px;">Nenhuma comissão de afiliado registrada</div>',
      true
    );

    // ── 5d. Payout/Carteira ──
    const sPayout = secao('payout','Payout & Carteira',
      {num:0, txt:''},
      Object.keys(payout).length > 0
        ? Object.entries(payout).map(([chave, dados]) => `
            <div class="fin-grupo">
              <div class="fin-row" style="font-weight:600;"><span>${chave}</span></div>
              ${dados.saldo != null ? `<div class="fin-row"><span style="padding-left:12px;">Saldo:</span><strong style="color:var(--green);">${R$(dados.saldo)}</strong></div>` : ''}
              ${dados.totalReceito ? `<div class="fin-row"><span style="padding-left:12px;">✅ Total Recebido:</span><strong>${R$(dados.totalReceito)}</strong></div>` : ''}
              ${dados.totalSacado ? `<div class="fin-row"><span style="padding-left:12px;">Total Sacado:</span><strong>${R$(dados.totalSacado)}</strong></div>` : ''}
              ${dados.bank_name ? `<div class="fin-row"><span style="padding-left:12px;">Banco:</span><strong>${dados.bank_name}</strong></div>` : ''}
              ${dados.bank_account_number ? `<div class="fin-row"><span style="padding-left:12px;">Conta:</span><strong>***${String(dados.bank_account_number).slice(-4)}</strong></div>` : ''}
            </div>
          `).join('')
        : '<div style="text-align:center;color:var(--text-muted);font-size:12px;padding:10px;">Nenhuma informação de payout disponível</div>',
      true
    );

    // ── 6. Lucro depois de ADS ──
    // ── 5e. Comissão GLR ──
    const sComGLR = clienteFoco ? secao('comglr', 'Comissão GLR', { num: -totComGLR, txt: R$s(-totComGLR) },
      `<div class="fin-grupo">${nomes.filter(n => (comPlat[n] || 0) > 0).map(n => `<div class="fin-row"><span>${n}:</span><strong style="color:var(--red);">- ${R$(comPlat[n])}</strong></div>`).join('')
        || '<div style="text-align:center;color:var(--text-muted);font-size:12px;padding:10px;">Sem comissão neste período (cliente sem modelo de comissão ou contas que não contam)</div>'}
        <div style="font-size:11px;color:var(--text-muted);margin-top:6px;">Modelo do cliente: ${GLR.comissao.descricao ? GLR.comissao.descricao(clienteFoco) : ''}. Cancelados e devolvidos não contam.</div></div>`, true) : '';

    const sDepois = `
    <div class="fin-card fin-resumo" style="background:linear-gradient(135deg, ${lucroDepoisAds>=0?'rgba(16,185,129,0.08)':'rgba(239,68,68,0.08)'} 0%, transparent 100%);border-color:${lucroDepoisAds>=0?'rgba(16,185,129,0.3)':'rgba(239,68,68,0.3)'};border-width:2px;">
      <div class="fin-head" style="cursor:default;flex-direction:column;align-items:flex-start;gap:8px;">
        <div style="display:flex;align-items:center;gap:12px;width:100%;">
          <span class="fin-ico" style="background:${lucroDepoisAds>=0?'var(--green)':'var(--red)'};">${lucroDepoisAds>=0?'+':'−'}</span>
          <span class="fin-titulo" style="font-size:17px;">Lucro Bruto depois de ADS${totComGLR > 0 ? ' e comissão GLR' : ''}</span>
        </div>
        <span class="fin-valor" style="color:${lucroDepoisAds>=0?'var(--green)':'var(--red)'};;font-size:22px;align-self:flex-end;">${R$(lucroDepoisAds)} <span style="font-size:13px;">(${pctDepoisAds.toFixed(2).replace('.',',')}%)</span></span>
      </div>
      <div class="fin-body" style="display:block;">
        ${nomes.map(n => {
          // Por plataforma: lucro bruto − armazenamento FULL/FBA − ADS da própria plataforma
          const armazN = parseFloat(m.armazenamento[n]) || 0;
          const adsN   = adsEfetivo(n);
          const comN   = comPlat[n] || 0;
          const finalN = lucroPlat[n] - armazN - adsN - comN;
          const pctN   = plats[n].fat > 0 ? (finalN / plats[n].fat) * 100 : 0;
          const rows = [linha(n, lucroPlat[n])];
          if (armazN > 0) rows.push(sublinha('Armazenamento FULL/FBA', armazN));
          if (adsN > 0)   rows.push(sublinha('ADS', adsN));
          if (comN > 0)   rows.push(sublinha('Comissão GLR', comN));
          rows.push(`<div class="fin-sub fin-final"><span>Lucro depois de ADS:</span><em style="color:${finalN>=0?'var(--green)':'var(--red)'};">${R$(finalN)} (${pctN.toFixed(2).replace('.',',')}%)</em></div>`);
          return `<div class="fin-grupo">${rows.join('')}</div>`;
        }).join('')}
      </div>
    </div>`;

    // ── 7. Receita extra / Despesas ──
    const linhasCustom = (arr, tipo) => `
      ${!arr.length ? `<div style="text-align:center;color:var(--text-muted);font-size:12px;padding:10px;">Nenhuma ${tipo==='receitas'?'receita extra':'despesa operacional'} cadastrada</div>` : ''}
      ${arr.map((l,i)=>`
        <div class="fin-row">
          <span>${l.nome}:</span>
          <span style="display:flex;align-items:center;gap:8px;">
            <strong>${R$(l.valor)}</strong>
            <button onclick="finRemoverLinha('${tipo}',${i})" style="border:none;background:none;color:var(--red);cursor:pointer;font-size:16px;line-height:1;">×</button>
          </span>
        </div>`).join('')}
      <div style="display:flex;gap:6px;margin-top:10px;">
        <input id="fin-nome-${tipo}" class="form-input" placeholder="Descrição" style="flex:2;padding:6px 10px;font-size:12px;">
        <input id="fin-valor-${tipo}" class="form-input" type="number" min="0" step="0.01" placeholder="Valor" style="flex:1;padding:6px 10px;font-size:12px;">
        <button onclick="finAddLinha('${tipo}')" class="btn-primary" style="padding:5px 12px;font-size:12px;">+ Add</button>
      </div>`;

    const sReceita  = secao('receita','Receita Extra',{num:totReceitas,txt:R$(totReceitas)}, linhasCustom(m.receitas||[],'receitas'));
    const sDespesas = secao('despesa','Despesas Operacionais',{num:totDespesas,txt:R$(totDespesas)}, linhasCustom(m.despesas||[],'despesas'), true);

    // ── 8. Lucro Líquido Operacional ──
    const sFinal = `
    <div class="fin-card fin-resumo fin-resultado">
      <div class="fin-head" style="cursor:default;padding:18px 20px;">
        <span class="fin-ico" style="background:${lucroLiquido>=0?'var(--green)':'var(--red)'};width:22px;height:22px;">${lucroLiquido>=0?'+':'−'}</span>
        <span class="fin-titulo" style="font-size:17px;">Lucro Líquido Operacional</span>
        <span class="fin-valor" style="font-size:18px;color:${lucroLiquido>=0?'var(--green)':'var(--red)'};">${R$(lucroLiquido)} <span style="font-size:13px;">(${pctLiquido.toFixed(2).replace('.',',')}%)</span></span>
      </div>
    </div>`;

    // Aviso: vendas sem custo cadastrado (o lucro aparece maior do que é)
    const semN = nomes.reduce((t,n)=>t+(plats[n].semCusto||0),0);
    let sSemCusto = '';
    if (semN) {
      const semV = nomes.reduce((t,n)=>t+(plats[n].semCustoValor||0),0);
      const prods = {}; for (const n of nomes) for (const [k,v] of Object.entries(plats[n].semCustoProd||{})) prods[`${k}|${n}`] = v;
      const lista = Object.entries(prods).sort((x,y)=>y[1]-x[1]);
      const esc = t => String(t).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
      sSemCusto = `<div class="fin-sem-custo" role="alert" style="margin:12px 0;padding:14px 16px;border-radius:10px;border:1px solid color-mix(in srgb,var(--yellow) 55%,var(--border));background:color-mix(in srgb,var(--yellow) 9%,var(--bg-card));">
        <div style="font-weight:700;font-size:14px;">⚠ ${semN} venda(s) sem custo cadastrado — ${R$(semV)} em faturamento</div>
        <div style="font-size:12.5px;color:var(--text-secondary);margin:4px 0 8px;line-height:1.5;">Essas vendas entraram com custo zero, então o Lucro Bruto abaixo está <b>maior do que o real</b>. Cadastre o custo destes produtos em <a href="#produtos" onclick="Router.navigate('produtos');return false;" style="color:var(--accent);font-weight:600;">Produtos</a> — os que não têm mais anúncio ativo aparecem lá com a etiqueta <b>sem anúncio ativo</b> (filtro <b>Sem custo</b>):</div>
        <ul style="margin:0;padding-left:18px;font-size:12.5px;line-height:1.7;">${lista.slice(0,12).map(([k,q])=>{const [nm,pl]=k.split('|');return `<li>${esc(nm)} <span style="color:var(--text-muted);">· ${esc(pl)} · ${q} un.</span></li>`;}).join('')}${lista.length>12?`<li style="color:var(--text-muted);">e mais ${lista.length-12} produto(s)</li>`:''}</ul></div>`;
    }
    cont.innerHTML = sFat + sLiq + sDetalheTaxas + sPedidosCancelados + sPedidosDevolvidos + sSemCusto + sLucro + sArmaz + sAds + sAdsDetalhados + sAfiliados + sPayout + sComGLR + sDepois + sReceita + sDespesas + sFinal;

    cont.querySelectorAll('.fin-inp').forEach(inp=>{
      inp.addEventListener('change', ()=>{
        const tipo = inp.dataset.tipo, plat = inp.dataset.plat;
        manual()[tipo][plat] = parseFloat(inp.value)||0;
        salvarManual(); renderConteudo();
      });
    });
  }

  // ── Buscar da API ─────────────────────────────────────────
  let buscando = false; // trava: impede duas buscas simultâneas (zera/mistura dados)
  let forceReprocess = false; // força reprocessamento mesmo se tiver cache
  let contaReprocess = null; // se setado, reprocessa apenas essa conta

  // ── Base sincronizada (servidor, a cada 15 min) ───────────────────────────
  // Pedidos com as taxas reais (escrow Shopee / recebimento ML) e ADS por dia já
  // gravados pelo motor do servidor. Conta só é lida da base se o histórico dela
  // cobre o mês inteiro; as outras seguem pela busca antiga, pela API.
  const idNaBase = c => String(c.param_to_use?.shopId || c.param_to_use?.meliUserId || c.external_id);
  function pedidoDaBase(mkt, r, contaId) {
    const valor = parseFloat(r.valor_bruto) || 0;
    const status = r.situacao === 'devolvido' ? 'devolvido' : (r.status_original || '');
    if (mkt !== 'shopee' && mkt !== 'ml') {
      // Shein/Amazon/TikTok acertados: líquido real; Magalu: valor − comissão do pedido;
      // Amazon/TikTok ainda não acertados: valor − taxa estimada pela média da conta
      const tarifa = parseFloat(r.taxas?.tarifa_venda ?? r.taxas?.comissao) || 0;
      const liq = r.liquido != null ? parseFloat(r.liquido) : (tarifa > 0 ? valor - tarifa : valor);
      return { id: r.pedido_id, itensCusto: itensDeCusto(r.itens), descontoPlataforma: mkt === 'tiktok' ? Math.max(0, (parseFloat(r.valor_itens) || 0) - valor) : 0, plataforma: { amazon: 'Amazon', tiktok: 'TikTok Shop', magalu: 'Magalu', shein: 'Shein' }[mkt] || mkt, contaId, dataTs: Date.parse(r.criado_em), valor, status,
        taxas: { liquido: liq, comissao: tarifa, taxaServico: parseFloat(r.taxas?.taxa_servico) || 0, imposto: 0, frete: 0, voucher: 0 }, _base: true, _semTaxa: r.liquido == null && r.situacao === 'valido' && mkt !== 'magalu', _liqEstimar: r.liquido == null && !(tarifa > 0),
        // TikTok: itens com preço (tabela por item) e o repasse que a TikTok estima para o pedido sem acerto
        ...(mkt === 'tiktok' ? { itens: (r.itens || []).map(i => ({ preco: i.preco, qtd: i.qtd })), repasseEstimado: r.liquido == null ? (window.BaseDados?.repasseEstimadoTikTok?.(r.taxas) ?? null) : null } : {}) }; // estimada ainda conta como sem taxa real
    }
    if (mkt === 'shopee') {
      // Igual à busca antiga: sem escrow (pedido ainda não concluído) → líquido = valor, sem taxas
      const tx = r.liquido != null && r.taxas ? { ...r.taxas, liquido: parseFloat(r.liquido) } : { liquido: valor, comissao: 0, taxaServico: 0, imposto: 0, frete: 0, voucher: 0 };
      return { id: r.pedido_id, itensCusto: itensDeCusto(r.itens), plataforma: 'Shopee', contaId, dataTs: Date.parse(r.criado_em), valor, freteComprador: parseFloat(r.frete) || 0, status, taxas: tx, _base: true, _semTaxa: r.liquido == null && status === 'COMPLETED', _liqEstimar: r.liquido == null };
    }
    const tarifa = parseFloat(r.taxas?.tarifa_venda) || 0;
    const liq = r.liquido != null ? parseFloat(r.liquido) : null;
    return { id: r.pedido_id, itensCusto: itensDeCusto(r.itens), plataforma: 'Mercado Livre', contaId, dataTs: Date.parse(r.criado_em), valor, status, paymentId: r.taxas?.payment_id || null,
      taxas: window.GLRPedidoBase.valoresML(r),
      _base: true, _semTaxa: liq == null && r.situacao === 'valido' };
  }
  async function carregarDaBase(contasAlvo, primeiroDia, dataTo) {
    const out = { contas: [], pedidos: [], ads: {}, det: {} };
    const hist = [];
    if (!window.BaseDados) return out;
    const base = await BaseDados.carregar(true);
    for (const c of contasAlvo) {
      const mkt = BaseDados.mktDe(c.marketplace);
      if (mkt && BaseDados.cobre(base[BaseDados.chave(mkt, idNaBase(c))], primeiroDia)) out.contas.push(c);
    }
    if (!out.contas.length) return out;
    const ini = new Date(`${primeiroDia}T00:00:00-03:00`).toISOString();
    const fim = new Date(new Date(`${dataTo}T00:00:00-03:00`).getTime() + 86400000).toISOString();
    for (const mkt of ['shopee', 'ml', 'amazon', 'tiktok', 'magalu', 'shein']) {
      const doMkt = out.contas.filter(c => BaseDados.mktDe(c.marketplace) === mkt);
      if (!doMkt.length) continue;
      const ids = doMkt.map(idNaBase);
      const contaDe = Object.fromEntries(doMkt.map(c => [idNaBase(c), c.external_id]));
      for (let off = 0; off < 200000; off += 1000) {
        const { data, error } = await _sb.from('glr_pedidos')
          .select('conta_id,pedido_id,criado_em,status_original,situacao,valor_bruto,valor_itens,frete,liquido,taxas,itens')
          .eq('marketplace', mkt).in('conta_id', ids).gte('criado_em', ini).lt('criado_em', fim)
          .order('criado_em').order('pedido_id').range(off, off + 999);
        if (error) throw error;
        for (const r of (data || [])) out.pedidos.push(pedidoDaBase(mkt, r, contaDe[r.conta_id]));
        if (!data || data.length < 1000) break;
      }
      if (mkt === 'tiktok' || mkt === 'amazon' || mkt === 'shopee') {
        const d90 = new Date(new Date(fim).getTime() - 90 * 86400000).toISOString();
        const { data: ac, error: eAc } = await _sb.from('glr_pedidos').select(mkt === 'tiktok' ? 'conta_id,valor_bruto,valor_itens,liquido,taxas,itens' : 'conta_id,valor_bruto,liquido,taxas')
          .eq('marketplace', mkt).eq('situacao', 'valido').in('conta_id', ids).not('liquido', 'is', null)
          .gte('criado_em', d90).lt('criado_em', fim).order('criado_em', { ascending: false }).limit(3000);
        if (!eAc) for (const r of (ac || [])) if (!r.taxas?.estimado) hist.push({ conta: contaDe[r.conta_id], valor: parseFloat(r.valor_bruto) || 0, liquido: parseFloat(r.liquido) + (window.BaseDados?.recargaAdsDoRepasse ? BaseDados.recargaAdsDoRepasse(r.taxas) : 0),
          ...(mkt === 'tiktok' ? { base: parseFloat(r.valor_itens) || parseFloat(r.valor_bruto) || 0, itens: (r.itens || []).map(i => ({ preco: i.preco, qtd: i.qtd })) } : {}) });
      }
      const { data: ads, error: eAds } = await _sb.from('glr_ads_diario')
        .select('gasto,gmv_ads,pedidos_ads,impressoes,cliques').eq('marketplace', mkt).in('conta_id', ids).gte('data', primeiroDia).lte('data', dataTo);
      if (eAds) throw eAds;
      const plat = { shopee: 'Shopee', ml: 'Mercado Livre', amazon: 'Amazon', tiktok: 'TikTok Shop', magalu: 'Magalu', shein: 'Shein' }[mkt];
      const soma = c => (ads || []).reduce((t, d) => t + (parseFloat(d[c]) || 0), 0);
      out.ads[plat] = soma('gasto');
      const inv = soma('gasto'), cl = soma('cliques'), imp = soma('impressoes'), fatAds = soma('gmv_ads');
      if (inv > 0) out.det[plat] = { investimento: inv, cliques: cl, impressoes: imp, vendas: soma('pedidos_ads'), faturamentoAds: fatAds, ctr: imp > 0 ? cl / imp * 100 : 0, cpc: cl > 0 ? inv / cl : 0, roas: inv > 0 ? fatAds / inv : 0 };
    }
    _taxaHist = hist;
    return out;
  }

  async function buscar() {
    console.log('[BUSCAR] Iniciado | forceReprocess:', forceReprocess);
    const statusEl = document.getElementById('fin-status');
    const btnEl    = document.getElementById('fin-btn-atualizar');
    const reprocessBtn = document.getElementById('fin-btn-reprocessar');
    if (buscando) { if(statusEl) statusEl.textContent='⏳ Aguarde a busca atual terminar...'; return; }
    // Trava: sem conta/empresa nem reprocessamento específico selecionado, não busca
    // "todas as contas" de uma vez — isso empilhava chamada em cima de chamada.
    if (!window._portalConfig && !contaReprocess && contaSel === 'todas' && empresaSel === 'todas') {
      forceReprocess = false;
      if (statusEl) statusEl.innerHTML = '⚠️ Selecione uma <strong>conta</strong> ou <strong>empresa</strong> no filtro para buscar os dados.';
      pedidos = [];
      renderConteudo();
      return;
    }

    // Verificar cache se não for reprocessamento
    console.log('[BUSCAR] Checando cache | !forceReprocess:', !forceReprocess, '| cache existe:', !!carregarCache());
    let tempoCache = null;
    if (!forceReprocess && (tempoCache = carregarCache())) {
      // ✅ OTIMIZAÇÃO: Mostrar cache IMEDIATAMENTE (sem esperar a busca nova)
      if (statusEl) {
        const cacheTime = new Date(tempoCache).toLocaleTimeString('pt-BR');
        statusEl.textContent = `✓ Cache (${cacheTime})... atualizando em background`;
      }
      renderConteudo();
      // Continua a função para buscar novos dados em background
      buscando = false; // Permite que o usuário interaja
    }

    // IMPORTANTE: Guardar contaReprocess ANTES de resetar flags
    const contaReprocessLocal = contaReprocess;
    const forcarAPI = forceReprocess; // Reprocessar = busca direto na API, ignorando a base

    forceReprocess = false; // reseta flag
    contaReprocess = null; // reseta conta a reprocessar
    buscando = true;
    if (btnEl) { btnEl.disabled=true; btnEl.textContent='⏳ Buscando...'; }
    if (reprocessBtn) { reprocessBtn.disabled=true; reprocessBtn.textContent='⏳ Reprocessando...'; }

    try {
      const [ano, mes] = mesSel.split('-').map(Number);
      const primeiroDia = `${ano}-${pad(mes)}-01`;
      const ultimoDia   = new Date(ano, mes, 0).getDate();
      const ehMesAtual  = ano===hoje.getFullYear() && mes===hoje.getMonth()+1;
      // Mês atual: até HOJE (igual aos painéis ML/Shopee). Mês fechado: até o último dia.
      const dataTo      = ehMesAtual
        ? `${ano}-${pad(mes)}-${pad(hoje.getDate())}`
        : `${ano}-${pad(mes)}-${pad(ultimoDia)}`;
      const tsFrom = new Date(`${primeiroDia}T00:00:00`).getTime();
      const tsTo   = new Date(`${dataTo}T23:59:59`).getTime();
      // Shopee ADS exige DD-MM-YYYY
      const toShopeeDate = iso => iso.split('-').reverse().join('-');
      const sdFrom = toShopeeDate(primeiroDia);
      const sdTo   = toShopeeDate(dataTo);

      if (statusEl) statusEl.textContent = 'Buscando contas...';
      const r = await MarketplaceAPI.call('list_accounts');
      contas = r.data?.accounts||[];
      renderFiltroEmpresas();
      renderFiltroContas();

      // Determinar quais contas buscar:
      // 1) Reprocessamento de conta específica → só ela
      // 2) Conta individual selecionada no filtro → só ela
      // 3) Empresa selecionada → só as contas dessa empresa
      // 4) Todos → todas as contas
      let contasParaBuscar;
      let contasFiltroIds = null; // IDs das contas cujos pedidos serão removidos antes de buscar

      if (contaReprocessLocal) {
        contasParaBuscar = contas.filter(c => c.external_id === contaReprocessLocal);
        contasFiltroIds  = [contaReprocessLocal];
      } else if (contaSel !== 'todas') {
        contasParaBuscar = contas.filter(c => c.external_id === contaSel);
        contasFiltroIds  = [contaSel];
      } else if (empresaSel !== 'todas') {
        contasParaBuscar = contas.filter(c => nomeEmpresaDaConta(c) === empresaSel);
        contasFiltroIds  = contasParaBuscar.map(c => c.external_id);
      } else {
        contasParaBuscar = contas;
      }

      console.log(`[Buscar] ${contasFiltroIds ? `Apenas contas: ${contasFiltroIds.join(', ')}` : 'Todas as contas'} (${contasParaBuscar.length})`);

      // Limpar apenas os pedidos das contas que vamos rebuscar, manter o resto do cache
      if (contasFiltroIds) {
        pedidos = pedidos.filter(p => !contasFiltroIds.includes(p.contaId));
      } else {
        pedidos = [];
      }

      // Base sincronizada primeiro: instantâneo. Só o que ela ainda não cobre
      // (histórico carregando, Amazon/Magalu...) segue pela API abaixo.
      const contasSelecionadas = contasParaBuscar.slice();
      let viaBase = { contas: [], pedidos: [], ads: {}, det: {} };
      if (!forcarAPI) {
        if (statusEl) statusEl.textContent = 'Lendo a base automática...';
        try { viaBase = await carregarDaBase(contasParaBuscar, primeiroDia, dataTo); }
        catch (eBase) { console.warn('[Financeiro] base indisponível, seguindo pela API:', eBase.message); }
      }
      const idsDaBase = new Set(viaBase.contas.map(c => c.external_id));
      contasParaBuscar = contasParaBuscar.filter(c => !idsDaBase.has(c.external_id));
      // Portal: só a base. A busca direta nos marketplaces é da equipe (o portal não tem essas
      // consultas); loja ainda carregando o histórico aparece no aviso em vez de dar erro.
      const foraDaBasePortal = window._portalConfig ? contasParaBuscar.slice() : [];
      if (window._portalConfig) contasParaBuscar = [];
      pedidos.push(...viaBase.pedidos);
      // ADS da base já entra antes do primeiro desenho: antes ficava o ADS antigo (cache/outro cliente)
      // na tela até o fim da busca (afiliados, payout, carteira Shopee), e o lucro saía sem o ADS certo.
      adsAPI = { ...viaBase.ads };
      adsDetalhados = { ...viaBase.det };
      ultimaBuscaSoBase = !forcarAPI && viaBase.contas.length > 0 && contasParaBuscar.length === 0;
      if (viaBase.pedidos.length) renderConteudo();

      const errosConta = [];
      const log = [];

      for (const conta of contasParaBuscar) {
        try {

          // ── Mercado Livre ──────────────────────────────────
          if (['meli','ml','mercadolivre'].includes(conta.marketplace)) {
            const meliId = conta.param_to_use?.meliUserId||conta.external_id;
            if (statusEl) statusEl.textContent=`Mercado Livre (${conta.nickname||meliId}): buscando pedidos...`;

            const orders = await MarketplaceAPI.mlOrders(meliId, primeiroDia, dataTo);

            // Log do primeiro pedido ML para diagnóstico de campos
            if (orders.length > 0) {
              const sample = orders[0];
              console.log('[ML order sample] order_items:', JSON.stringify(sample.order_items||[]).substring(0,400));
              console.log('[ML order sample] payments:', JSON.stringify(sample.payments||[]).substring(0,200));
            }

            const mlPedidos = orders.map(o=>{
              // sale_fee é POR UNIDADE — multiplica pela quantidade
              const itens = (o.order_items||o.items||[]).map(i=>({
                qtd: i.quantity||1,
                saleFee: (parseFloat(i.sale_fee)||0) * (i.quantity||1),
              }));
              const comissaoTotal = itens.reduce((s,i)=>s+i.saleFee, 0);
              return {
                id: String(o.id),
                itensCusto: itensDeCusto((o.order_items||o.items||[]).map(i=>({ item_id: i.item?.id, variacao_id: i.item?.variation_id, nome: i.item?.title, qtd: i.quantity }))),
                plataforma: 'Mercado Livre',
                contaId: conta.external_id,
                dataTs: new Date(o.date_created||0).getTime(),
                valor: parseFloat(o.total_amount)||0,
                status: o.status||'',
                paymentId:  o.payments?.[0]?.id||null,
                shippingId: o.shipping?.id||null,
                taxas: {
                  liquido:      null,    // preenchido depois
                  comissao:     comissaoTotal,
                  taxaServico:  0,
                  imposto:      0,
                  frete:        null,    // preenchido depois
                  voucher:      0,
                },
              };
            });

            // Adiciona os pedidos IMEDIATAMENTE (por referência) — assim o faturamento
            // fica garantido mesmo se a busca de taxas falhar logo abaixo.
            pedidos.push(...mlPedidos);
            const mlCancel = mlPedidos.filter(p => isReembolsado(p)).length;
            log.push(`ML: ${mlPedidos.length} pedidos (${mlCancel} cancelados/reembolsos)`);

            if (statusEl) statusEl.textContent=`ML: buscando taxas (${mlPedidos.length} pedidos)...`;

            // Busca net_received_amount com concorrência limitada a 3 para não sobrecarregar a API.
            // Tudo aqui é best-effort: qualquer falha NÃO afeta o faturamento já contabilizado.
            try {
            const collectionsMap = {};
            const pedidosComPayment = mlPedidos.filter(p=>p.paymentId);
            let colLogFeito = false;
            const COL_CONC = 20; // Aumentado de 8 para 20 requisições simultâneas
            let colAtivos = 0, colIdx = 0, colDone = 0;
            await new Promise(colResolve => {
              if (!pedidosComPayment.length) { colResolve(); return; }
              const colNext = () => {
                while (colAtivos < COL_CONC && colIdx < pedidosComPayment.length) {
                  const p = pedidosComPayment[colIdx++];
                  colAtivos++;
                  MarketplaceAPI.call('raw',{method:'GET',path:`/collections/${p.paymentId}`})
                    .then(r2 => {
                      if (!colLogFeito) {
                        colLogFeito = true;
                        console.log('[ML collection sample]', JSON.stringify(r2).substring(0, 600));
                      }
                      const net = parseFloat(
                        r2.data?.net_received_amount ??
                        r2.data?.collection?.net_received_amount ??
                        r2.data?.transaction?.net_received_amount
                      );
                      if (!isNaN(net) && net > 0) collectionsMap[String(p.paymentId)] = net;
                    })
                    .catch(()=>{})
                    .finally(()=>{
                      colAtivos--; colDone++;
                      if (statusEl && colDone % 25 === 0)
                        statusEl.textContent = `ML: taxas ${colDone}/${pedidosComPayment.length}...`;
                      if(colIdx>=pedidosComPayment.length&&colAtivos===0) colResolve(); else colNext();
                    });
                }
                if(colIdx>=pedidosComPayment.length&&colAtivos===0) colResolve();
              };
              colNext();
            });

            for (const p of mlPedidos) {
              const net = collectionsMap[String(p.paymentId)];
              if (net != null) {
                // liquido real do MP; frete = o que sobrou além da comissão
                p.taxas.liquido = net;
                p.taxas.frete   = Math.max(0, p.valor - net - p.taxas.comissao);
              } else {
                // sem collection: estima líquido descontando só a comissão conhecida
                p.taxas.liquido = p.valor - p.taxas.comissao;
                p.taxas.frete   = 0;
              }
            }
            } catch(eTaxasML) {
              console.warn('[ML] Falha ao buscar taxas (faturamento preservado):', eTaxasML.message);
              // Sem dados de taxa: usa valor como líquido estimado
              for (const p of mlPedidos) if (p.taxas.liquido == null) p.taxas.liquido = p.valor;
            }
          }

          // ── Shopee ────────────────────────────────────────
          if (conta.marketplace==='shopee') {
            const shopId = conta.param_to_use?.shopId||conta.external_id;
            if (statusEl) statusEl.textContent=`Shopee (${conta.nickname||shopId}): listando pedidos...`;

            const snsList = await MarketplaceAPI.shopeeListOrderSns(
              shopId,
              Math.floor(tsFrom/1000),
              Math.floor(tsTo/1000)
            );

            if (!snsList.length) {
              log.push(`Shopee: 0 pedidos no período`);
              console.warn('[Shopee] Nenhum order_sn retornado para o período');
              continue;
            }

            if (statusEl) statusEl.textContent=`Shopee: detalhes (${snsList.length} pedidos)...`;

            // Detalhes em lotes de 50 — extrai dados financeiros direto do order_detail
            const uniq = [];
            for (let i=0; i<snsList.length; i+=50) {
              const lote = snsList.slice(i,i+50).map(o=>o.sn);
              try {
                const rd = await MarketplaceAPI.call('shopee_get_order_detail',{shopId, order_sn_list:lote});
                const orderList = rd.data?.response?.order_list || rd.data?.order_list || [];
                for (const ord of orderList) {
                  // Blindagem: descarta pedido fora do período pedido (create_time real) —
                  // status tipo READY_TO_SHIP não é confiável no filtro de data da API
                  // em contas com volume alto (confirmado com pedido real).
                  if (ord.create_time && (ord.create_time*1000 < tsFrom || ord.create_time*1000 > tsTo)) continue;
                  const totalPedido = parseFloat(ord.total_amount)||0;
                  const itemList    = ord.item_list || ord.items || [];
                  const subtotal    = itemList.reduce((s,it)=>{
                    const preco = parseFloat(it.model_discounted_price) || parseFloat(it.item_price) || 0;
                    const qtd   = parseInt(it.model_quantity_purchased)  || parseInt(it.quantity)    || 1;
                    return s + preco * qtd;
                  }, 0);

                  uniq.push({
                    id:             ord.order_sn,
                    itensCusto:     itensDeCusto(itemList.map(it => ({ item_id: it.item_id, variacao_id: it.model_id, nome: it.item_name, qtd: it.model_quantity_purchased || it.quantity }))),
                    plataforma:     'Shopee',
                    contaId:        conta.external_id,
                    dataTs:         (ord.create_time||0)*1000,
                    valor:          subtotal > 0 ? subtotal : totalPedido,
                    freteComprador: Math.max(0, totalPedido - subtotal),
                    status:         ord.order_status || '',
                    taxas:          {}, // preenchido pelo escrow abaixo
                  });
                }
              } catch(e) {
                console.warn('[Shopee] Erro ao buscar detalhes do lote', i, e.message);
              }
            }

            if (statusEl) statusEl.textContent=`Shopee: escrow (${uniq.length} pedidos COMPLETED)...`;

            // Busca escrow só para pedidos COMPLETED — sobrescreve com dados precisos
            const parseEscrow = oi => {
              // Log completo do primeiro escrow para diagnóstico de campos (sem corte)
              if (!parseEscrow._logged) {
                parseEscrow._logged = true;
                console.log('[Shopee escrow fields] objeto completo:', oi);
              }
              const n = v => parseFloat(v)||0;
              // Frete líquido vendedor = custo real − pago pelo comprador − rebate frete Shopee
              const freteVendedor = Math.max(0,
                n(oi.actual_shipping_fee) - n(oi.buyer_paid_shipping_fee) - n(oi.shopee_shipping_rebate)
              );
              // IMPORTANTE: usa commission_fee/service_fee BRUTOS (não net_*) — são esses que batem com o
              // escrow_amount real. net_commission_fee/net_service_fee já vêm líquidos do rebate de produto,
              // e somar o rebate de novo causava dupla contabilização (conferido com pedido real via API).
              const comissao    = n(oi.commission_fee);
              const taxaServico = n(oi.service_fee);
              // Rebate de produto Shopee — já está embutido nas taxas brutas acima (commission_fee_offset +
              // service_fee_offset = seller_product_rebate.amount). Mostrado só como informação, sem impacto no total.
              const rebateInformativo = n(oi.seller_product_rebate?.amount);
              // Voucher Shopee normalmente é absorvido pela própria Shopee, não reduz o escrow do vendedor.
              // Mostrado como informação, sem impacto no total.
              const voucherInformativo = n(oi.voucher_from_shopee);

              // Campos já consumidos pelas categorias nomeadas acima — não entram no detalhamento genérico
              const usedKeys = new Set([
                'actual_shipping_fee','buyer_paid_shipping_fee','shopee_shipping_rebate',
                'net_commission_fee','commission_fee','net_service_fee','service_fee',
                'seller_product_rebate','shopee_discount','escrow_amount',
                'escrow_amount_after_adjustment',
                'seller_transaction_fee','buyer_tax_amount','seller_coin_cash_back',
                'shipping_seller_protection_fee_amount','voucher_from_shopee',
                'credit_card_promotion_fee','credit_card_promotion','coins','shopee_coins_cash_back',
                // Campos informativos/duplicados que não representam dedução real (confirmado via API real)
                'buyer_total_amount','cost_of_goods_sold','original_cost_of_goods_sold',
                'order_discounted_price','order_original_price','order_selling_price',
                'original_price','original_shopee_discount','estimated_shipping_fee',
                // 'pix_discount' foi REMOVIDO daqui de propósito: planilha real da Shopee (Order.all)
                // mostrou R$12 mil/mês em "Ajuste por pagamento via PIX" — estava sendo ignorado por
                // engano (tratado como informativo sem confirmação), inflando o resíduo não identificado.
                'remaining_voucher','net_commission_fee_info_list','net_service_fee_info_list',
                'tenure_info_list','items','seller_voucher_code','buyer_payment_method','instalment_plan',
                // Campos que DUPLICAM outro campo já contado acima — confirmado com dados reais via API
                // (mesmo valor, centavo a centavo, em 25/25 pedidos testados): contá-los de novo inflava
                // artificialmente o "Ajuste não identificado pela API" (bug que gerava resíduo de ~R$35 mil/mês).
                'final_shipping_fee',        // = -buyer_paid_shipping_fee (já usado no cálculo de "frete")
                'order_seller_discount',     // = seller_discount (mesmo valor, campo espelhado)
                'credit_card_transaction_fee', // = buyer_transaction_fee (mesmo valor, campo espelhado)
              ]);
              // Varre TODOS os outros campos numéricos do retorno, incluindo objetos aninhados — nada fica sem nome
              const detalhes = {};
              const varrer = (obj, prefixo) => {
                for (const [k, v] of Object.entries(obj||{})) {
                  if (usedKeys.has(k) || SHOPEE_FEE_SKIP.has(k)) continue;
                  if (v && typeof v === 'object' && !Array.isArray(v)) {
                    varrer(v, prefixo ? `${prefixo}.${k}` : k);
                    continue;
                  }
                  const num = typeof v === 'number' ? v : (typeof v === 'string' ? parseFloat(v) : NaN);
                  if (!isNaN(num) && Math.abs(num) > 0.001) {
                    const chave = prefixo ? `${prefixo}.${k}` : k;
                    detalhes[chave] = num;
                  }
                }
              };
              varrer(oi, '');

              return {
                liquido:     n(oi.escrow_amount),
                comissao,
                taxaServico,
                imposto:     n(oi.seller_transaction_fee) + n(oi.buyer_tax_amount) + n(oi.seller_coin_cash_back),
                frete:       freteVendedor + n(oi.shipping_seller_protection_fee_amount),
                voucher:     voucherInformativo,    // informativo — não entra na conta do líquido
                rebate:      rebateInformativo,      // informativo — já embutido em commission/service fee brutos
                taxaCartao:  n(oi.credit_card_promotion),
                moedas:      n(oi.coins) + n(oi.shopee_coins_cash_back),
                detalhes,
              };
            };

            const completed = uniq.filter(o => (o.status||'').toUpperCase() === 'COMPLETED');
            if (completed.length) {
              for (let i=0; i<completed.length; i+=50) {
                const lote    = completed.slice(i,i+50);
                const loteSns = lote.map(o=>o.id);
                try {
                  const re = await MarketplaceAPI.call('shopee_get_escrow_detail_batch',{shopId, order_sn_list:loteSns});
                  const resultList =
                    re.data?.response?.result_list ||
                    re.data?.result_list           ||
                    (Array.isArray(re.data?.response) ? re.data.response : null) || [];
                  for (const item of resultList) {
                    const sn = item.escrow_detail?.order_sn || item.order_sn || item.result?.order_sn;
                    const oi = item.escrow_detail?.order_income || item.result?.escrow_detail?.order_income || item.order_income || {};
                    const parsed = parseEscrow(oi);
                    if (sn && parsed.liquido > 0) {
                      const ord = uniq.find(o=>o.id===sn);
                      if (ord) ord.taxas = parsed; // só as taxas — o valor de venda fica o do pedido
                    }
                  }
                } catch(e) {
                  // Batch falhou: tenta individual para pedidos COMPLETED
                  await Promise.allSettled(loteSns.map(async sn => {
                    try {
                      const re2 = await MarketplaceAPI.call('shopee_get_escrow_detail',{shopId, order_sn:sn});
                      const oi  = re2.data?.response?.escrow_detail?.order_income
                               || re2.data?.response?.order_income
                               || re2.data?.escrow_detail?.order_income
                               || re2.data?.order_income || {};
                      const parsed = parseEscrow(oi);
                      if (parsed.liquido > 0) {
                        const ord = uniq.find(o=>o.id===sn);
                        if (ord) ord.taxas = parsed;
                      }
                    } catch(e2){}
                  }));
                }
              }
            }

            // Aplica taxas: escrow para pedidos com dados, valor bruto para os sem escrow
            // IMPORTANTE: sem escrow → liquido = valor, taxas = 0 (evita inconsistência fat ≠ liquido)
            let comEscrow = 0;
            for (const o of uniq) {
              if (o.taxas.liquido > 0) {
                comEscrow++;
                // Se valor ainda é 0 mas temos líquido do escrow, recalcula valor como líquido + taxas
                if (o.valor === 0 && o.taxas.liquido > 0) {
                  const totalTaxas = (o.taxas.comissao||0) + (o.taxas.taxaServico||0) - (o.taxas.voucher||0) + (o.taxas.imposto||0);
                  o.valor = o.taxas.liquido + totalTaxas;
                  console.log(`[Shopee] Recalculado valor para pedido ${o.id}: R$ ${o.valor.toFixed(2)}`);
                }
              } else {
                // Sem escrow: usa valor como líquido estimado, sem taxas (dados incompletos)
                o.taxas = { liquido: o.valor, comissao:0, taxaServico:0, imposto:0, frete:0, voucher:0 };
                o._liqEstimar = true; // taxa média da conta no cálculo (calcularTudo)
              }
              pedidos.push(o);
            }
            log.push(`Shopee: ${uniq.length} pedidos (${comEscrow} com escrow)`);
            console.log(`[Shopee] ${uniq.length} pedidos, ${comEscrow} com dados de escrow`);

            // Buscar devoluções/reembolsos Shopee
            if (statusEl) statusEl.textContent = `Shopee (${conta.nickname||shopId}): buscando devoluções...`;
            try {
              const retUrl = await MarketplaceAPI.call('shopee_returns_list', { shopId, page_size: 100 });
              const returns = retUrl.data?.response?.returns || retUrl.data?.returns || [];
              if (returns.length > 0) {
                console.log(`[Shopee Returns] ${returns.length} devoluções encontradas`);
              }
            } catch(eRet) {
              console.warn('[Shopee Returns] Erro ao buscar devoluções:', eRet.message);
            }
          }

        } catch(eConta) {
          console.error('[Financeiro] Falha na conta', conta.nickname||conta.external_id, eConta);
          errosConta.push(`${conta.nickname||conta.marketplace}: ${eConta.message}`);
        }
        // Render parcial: mostra o que já foi carregado sem esperar as outras contas
        if (pedidos.length) renderConteudo();
      } // fim loop contas

      console.log('[✓] Pedidos carregados:', pedidos.length, 'pedidos. Buscando ADS e Afiliados...');

      // ── ADS: investimento + métricas detalhadas ──
      // adsAPI/adsDetalhados já vieram da base acima; aqui só soma as contas que a base não cobre
      console.log('[ADS] Base:', viaBase.ads, '| API para', contasParaBuscar.length, 'contas');
      if (statusEl) statusEl.textContent = 'Buscando investimento em ADS...';
      for (const conta of contasParaBuscar) {
        try {
          if (['meli','ml','mercadolivre'].includes(conta.marketplace)) {
            try {
              const meliId = conta.param_to_use?.meliUserId||conta.external_id;
              let custo = 0, off = 0, campanhas = 0;
              while (true) {
                const ra = await MarketplaceAPI.call('ml_ads_campaigns',
                  { meliUserId: meliId, date_from: primeiroDia, date_to: dataTo, limit: 50, offset: off });
                const res = ra.data?.results || [];
                campanhas += res.length;
                custo += res.reduce((s,c)=>s+(parseFloat(c.metrics?.cost)||0), 0);
                if (res.length < 50) break;
                off += 50;
              }
              adsAPI['Mercado Livre'] = (adsAPI['Mercado Livre'] || 0) + custo;

              // Puxar métricas detalhadas de ML ADS
              try {
                const det = await MarketplaceAPI.mlAdsMetricsDetailed(meliId, primeiroDia, dataTo);
                if (!adsDetalhados['Mercado Livre']) adsDetalhados['Mercado Livre'] = det;
                console.log(`[ADS] ML Detalhado:`, det);
              } catch(e) {
                console.warn('[ADS] Erro ao puxar métricas detalhadas ML:', e.message);
              }

              console.log(`[ADS] ML: R$ ${custo.toFixed(2)} (${campanhas} campanhas)`);
            } catch(eML) {
              console.error('[ADS] ML falhou:', eML.message);
            }
          }
          if (conta.marketplace==='shopee') {
            try {
              const shopId = conta.param_to_use?.shopId || conta.external_id;
              // Shopee ADS limita 30 dias por request — divide em chunks se necessário
              const toShopeeIso = sd => { const [d,m,y] = sd.split('-'); return `${y}-${m}-${d}`; };
              const addDays = (iso, n) => { const [y,mo,dy] = iso.split('-').map(Number); return new Date(Date.UTC(y,mo-1,dy+n)).toISOString().slice(0,10); };
              const toSd = iso => iso.split('-').reverse().join('-');
              let cur = toShopeeIso(sdFrom);
              const fim = toShopeeIso(sdTo);
              let todasDias = [];
              while (cur <= fim) {
                const chunkEnd = addDays(cur, 29) > fim ? fim : addDays(cur, 29);
                const r = await MarketplaceAPI.call('shopee_ads_daily_performance', {
                  shopId, start_date: toSd(cur), end_date: toSd(chunkEnd)
                });
                const chunk = r?.data?.response || [];
                if (Array.isArray(chunk)) todasDias = todasDias.concat(chunk);
                cur = addDays(chunkEnd, 1);
              }
              const totalCusto = todasDias.reduce((s,d) => s + (parseFloat(d.expense)||0), 0);
              adsAPI['Shopee'] = (adsAPI['Shopee'] || 0) + totalCusto;
              if (todasDias.length > 0 && !adsDetalhados['Shopee']) {
                adsDetalhados['Shopee'] = {
                  investimento: totalCusto,
                  cliques:    todasDias.reduce((s,d) => s + (parseInt(d.clicks)||0), 0),
                  impressoes: todasDias.reduce((s,d) => s + (parseInt(d.impression)||0), 0),
                  vendas:     todasDias.reduce((s,d) => s + (parseInt(d.broad_order)||0), 0),
                  faturamentoAds: todasDias.reduce((s,d) => s + (parseFloat(d.broad_gmv)||0), 0),
                };
              }
            } catch(eSh) {
              console.error(`[ADS] Shopee falhou:`, eSh.message);
            }
          }
        } catch(eAds) {
          console.error('[ADS] Erro geral em', conta.nickname||conta.marketplace, eAds.message);
        }
      }
      if (Object.keys(adsAPI).length === 0) {
        console.warn('[ADS] Nenhuma plataforma retornou ADS');
      }

      // ── Afiliados: comissão via API (best-effort) ──
      afiliados = {};
      if (statusEl && !window._portalConfig) statusEl.textContent = 'Buscando dados de afiliados...';
      // Portal: o relatório de afiliados não é por loja (traria o de outros clientes): fica de fora
      if (!window._portalConfig) try {
        console.log('[Afiliados] Chamando API:', primeiroDia, 'a', dataTo);
        const af = await MarketplaceAPI.affiliateReports(primeiroDia, dataTo);
        console.log('[Afiliados] Resposta da API:', af);
        if (af.totalComissao > 0) {
          afiliados = af;
          console.log(`[Afiliados] ✓ Comissão: R$ ${af.totalComissao.toFixed(2)} | Pedidos: ${af.totalPedidos}`);
        } else {
          console.log('[Afiliados] Nenhuma comissão encontrada');
        }
      } catch(eAf) {
        console.warn('[Afiliados] ✗ Erro ao puxar dados:', eAf.message);
      }

      // ── Payout/Carteira: informações de pagamento ──
      payout = {};
      if (statusEl && !window._portalConfig) statusEl.textContent = 'Buscando informações de payout...';
      for (const conta of (window._portalConfig ? [] : contasSelecionadas)) { // dados bancários: só a equipe
        try {
          if (conta.marketplace === 'shopee') {
            const shopId = conta.param_to_use?.shopId||conta.external_id;
            try {
              const py = await MarketplaceAPI.shopeePayout(shopId);
              if (py.bank_account_number) payout['Shopee'] = py;
            } catch(e) {}
            try {
              const wl = await MarketplaceAPI.shopeeWallet(shopId);
              if (wl.saldo != null) payout['Shopee Carteira'] = wl;
            } catch(e) {}
          }
        } catch(ePay) {
          console.warn('[Payout] Erro em', conta.nickname, ePay.message);
        }
      }

      // ── Carteira Shopee: cobranças que saem depois do repasse do pedido (devolução aprovada
      // depois do repasse, multa, ajuste). Não aparecem no pedido — sem isto o lucro ficava maior.
      if (statusEl) statusEl.textContent = 'Conferindo cobranças da carteira Shopee...';
      for (const conta of contasSelecionadas.filter(c => c.marketplace === 'shopee')) {
        const shopId = String(conta.param_to_use?.shopId || conta.external_id);
        try {
          const lista = [];
          // A Shopee recusa período grande ("wallet.time_invalid: time period too large") — busca o mês
          // em janelas de 7 dias. Erro em qualquer janela vira erro (não "R$ 0,00 de cobranças").
          const JANELA = 7 * 86400, de = Math.floor(tsFrom / 1000), ate = Math.floor(tsTo / 1000);
          for (let ini = de; ini <= ate; ini += JANELA) {
            const fimJ = Math.min(ate, ini + JANELA - 1);
            for (let page = 1; page <= 40; page++) {
              const r = await MarketplaceAPI.call('shopee_get_wallet_transactions', { shopId, create_time_from: ini, create_time_to: fimJ, page_no: page, page_size: 50 });
              const d = r?.data || r || {};
              const resp = d.response || {};
              if (!Array.isArray(resp.transaction_list)) {
                if (d.error) throw new Error(`${d.error}: ${d.message || ''}`);
                break;
              }
              lista.push(...resp.transaction_list);
              if (!resp.more) break;
            }
          }
          // pedido que a base já trata como devolvido: o débito não conta de novo (o custo dele já está em Devoluções).
          // Pedido cancelado que recebeu crédito da Shopee (item perdido no envio): o produto saiu e não volta,
          // então o custo dele entra junto com o crédito.
          const snDe = window.BaseDados?.snDoLancamento || (t => String(t.order_sn || ''));
          const sns = [...new Set(lista.filter(t => (parseFloat(t.amount) || 0) !== 0).map(snDe).filter(Boolean))];
          const devolvidos = new Set(pedidos.filter(p => isDevolvido(p)).map(p => String(p.id)));
          const perdidos = new Map();
          for (let i = 0; i < sns.length && typeof _sb !== 'undefined'; i += 100) {
            const { data } = await _sb.from('glr_pedidos').select('pedido_id,situacao,itens').eq('marketplace', 'shopee').in('situacao', ['devolvido', 'cancelado']).in('pedido_id', sns.slice(i, i + 100));
            for (const x of (data || [])) {
              if (x.situacao === 'devolvido') devolvidos.add(String(x.pedido_id));
              else perdidos.set(String(x.pedido_id), custoPedido({ id: x.pedido_id, plataforma: 'Shopee', itensCusto: itensDeCusto(x.itens) }));
            }
          }
          if (window.BaseDados?.cobrancasCarteiraShopee) carteira[conta.external_id] = BaseDados.cobrancasCarteiraShopee(lista, devolvidos, perdidos);
        } catch (eCart) {
          console.warn('[Carteira] Erro em', conta.nickname || shopId, eCart.message);
          // Aviso nosso: o texto cru do provedor (links, contatos, pedidos de upgrade) não vai para a tela
          carteira[conta.external_id] = { total: 0, porTipo: {}, erro: `${conta.nickname || 'Loja ' + shopId}: não consegui ler agora. Atualize a página em alguns minutos.` };
        }
      }

      console.log('[FLUXO] ADS e Afiliados carregados. Salvando cache...');
      console.log('[FLUXO] adsAPI:', adsAPI, '| afiliados:', afiliados);
      salvarCache();

      console.log('[FLUXO] Renderizando conteúdo...');
      if (statusEl) {
        const erroHtml = errosConta.length
          ? ` <span style="font-size:10px;background:rgba(239,68,68,0.15);color:var(--red);padding:2px 8px;border-radius:8px;">⚠️ ${errosConta.join(' · ')}</span>`
          : ` <span style="font-size:10px;background:rgba(16,185,129,0.15);color:var(--green);padding:2px 8px;border-radius:8px;">✓ salvo</span>`;
        const visiveis = pedidosFiltrados(); // só os do cliente/conta selecionado
        const semTaxa = visiveis.filter(p => p._semTaxa).length;
        const fonteBase = viaBase.contas.length ? `${viaBase.contas.length} conta${viaBase.contas.length !== 1 ? 's' : ''} da base automática${semTaxa ? ` (${semTaxa} pedido${semTaxa !== 1 ? 's' : ''} ainda sem taxa real — o servidor está buscando)` : ''}` : '';
        const esc = t => String(t).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
        const avisoPortal = foraDaBasePortal.length ? ` <span style="font-size:10px;color:var(--yellow);">⏳ ${foraDaBasePortal.length} loja(s) ainda carregando o histórico: ${esc(foraDaBasePortal.map(c => c.nickname || c.marketplace).join(', '))}</span>` : '';
        statusEl.innerHTML = `${visiveis.length} pedidos · ${[fonteBase, ...log].filter(Boolean).join(' | ')} · ${primeiroDia} a ${dataTo}${erroHtml}${avisoPortal}`;
      }
      renderConteudo();
      console.log('[FLUXO] ✓ Concluído!');

    } catch(e) {
      console.error('[Financeiro] Erro geral:', e);
      if (statusEl) statusEl.textContent=`Erro: ${e.message}`;
      if (pedidos.length) renderConteudo();
    } finally {
      buscando = false;
      if (btnEl){ btnEl.disabled=false; btnEl.textContent='Atualizar'; }
      const reprocessBtn = document.getElementById('fin-btn-reprocessar');
      if (reprocessBtn){ reprocessBtn.disabled=false; reprocessBtn.textContent='Reprocessar'; }
    }
  }

  // Extrai nome da empresa a partir de uma tag — pega tudo antes de " - " ou ": " ou ":"
  // Empresa = cliente real vinculado à conta em Integrações (glr_mc_vinculos), não a
  // tag crua da API — a tag muitas vezes não bate com o cliente de fato (ex: conta
  // com tag "EAP - Mercado Livre" pode estar vinculada à Mega Facil de verdade)
  function nomeEmpresaDaConta(c) {
    try {
      const vinc = JSON.parse(localStorage.getItem('glr_mc_vinculos')||'{}');
      const clientes = JSON.parse(localStorage.getItem('glr_clientes')||'[]');
      for (const [clienteId, contasVinc] of Object.entries(vinc)) {
        if ((contasVinc||[]).some(v => String(v.external_id) === String(c.external_id))) {
          const cli = clientes.find(cl => String(cl.id) === String(clienteId));
          if (cli?.nome) return cli.nome;
        }
      }
    } catch(e) {}
    // Fallback: sem vínculo cadastrado, usa a tag crua (melhor que nada)
    const tag = c.tags?.[0]?.name || '';
    if (!tag || tag === 'Sem tag') return tag || 'Sem vínculo';
    return tag.replace(/\s*[-:]\s*(Mercado Livre|Shopee|ML|SHOPEE|MELI).*$/i, '').replace(/\s*:\s*\d+\s*$/, '').trim();
  }

  // Nome de exibição da conta: apelido customizado > tag > platform+id
  function nomeContaDisplay(c) {
    const nicks = (() => { try { return JSON.parse(localStorage.getItem('glr_mc_nicknames')||'{}'); } catch(e) { return {}; } })();
    if (nicks[c.external_id]) return nicks[c.external_id];
    const tag = (c.tags||[]).map(t => t.name||t.value).filter(Boolean).join(' · ');
    if (tag) return tag;
    return (c.label || c.nickname || c.external_id);
  }

  function renderFiltroEmpresas() {
    const sel = document.getElementById('fin-sel-empresa');
    if (!sel) return;
    // Extrair nome de empresa único de cada tag — agrupa "EAP - ML" e "EAP - SHOPEE" em "EAP"
    const emps = new Set(contas.map(c => nomeEmpresaDaConta(c)).filter(Boolean));
    empresas = ['Todas', ...Array.from(emps).sort()];

    let html = empresas.map(e => `<option value="${e === 'Todas' ? 'todas' : e}">${e}</option>`).join('');
    sel.innerHTML = html;
    sel.value = empresaSel;
    console.log('[renderFiltroEmpresas] Empresas:', empresas);
  }

  function renderFiltroContas() {
    const sel = document.getElementById('fin-sel-conta');
    if (!sel) return;
    const atual = sel.value || contaSel;

    // Filtrar contas por empresa selecionada (usando nome de empresa extraído da tag)
    let contasFiltradas = contas;
    if (empresaSel !== 'todas') {
      contasFiltradas = contas.filter(c => nomeEmpresaDaConta(c) === empresaSel);
    }

    let html = `<option value="todas">Todas</option>`;
    if (contasFiltradas.length > 0) {
      const sfxId = window.glrSufixoIdRepetido ? glrSufixoIdRepetido(contasFiltradas, c => `${c.marketplace}:${nomeContaDisplay(c)}`, c => glrIdConta(c)) : () => '';
      html += contasFiltradas.map(c => `<option value="${c.external_id}">${nomeContaDisplay(c)}${sfxId(c)}</option>`).join('');
    }
    sel.innerHTML = html;
    // Tentar manter valor anterior, senão vai para "Todas"
    if ([...sel.options].some(o=>o.value===atual)) {
      sel.value = atual;
    } else {
      sel.value = 'todas';
      contaSel = 'todas';
    }
    // Cliente em foco (barra de cima): só as contas dele; com uma só, o seletor vira o nome da conta
    if (!window._portalConfig && GLR.ctx?.ajustarSeletor) {
      const r = GLR.ctx.ajustarSeletor(sel, { conta: op => { const c = contas.find(x => String(x.external_id) === op.value); return c ? { mkt: c.marketplace, id: c.external_id } : null; }, disparar: false, vazio: 'Este cliente não tem conta vinculada' });
      if (r && r.n === 1) contaSel = sel.value; // "Todas" de um cliente com uma conta = a própria conta
      const selEmp = document.getElementById('fin-sel-empresa'); if (selEmp) selEmp.style.display = r ? 'none' : ''; // a empresa é o cliente em foco
    }
    console.log('[renderFiltroContas] Select preenchido com', contasFiltradas.length, 'contas, selecionado:', sel.value);
  }

  // ── Globais ───────────────────────────────────────────────
  window.finToggle = id => {
    aberto[id] = aberto[id]===false;
    const b = document.getElementById('fin-body-'+id);
    if (b) b.style.display = aberto[id] ? 'none' : 'block';
  };
  window.finAddLinha = tipo => {
    const nome  = document.getElementById('fin-nome-'+tipo)?.value?.trim();
    const valor = parseFloat(document.getElementById('fin-valor-'+tipo)?.value);
    if (!nome || isNaN(valor)) { GLR.avisar('Preencha descrição e valor.', 'info'); return; }
    manual()[tipo].push({nome, valor});
    salvarManual(); renderConteudo();
  };
  window.finRemoverLinha = (tipo,i) => {
    manual()[tipo].splice(i,1);
    salvarManual(); renderConteudo();
  };

  // ── HTML base ─────────────────────────────────────────────
  el.innerHTML = `<div class="page" style="max-width:1000px;margin:0 auto;">
    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:20px;flex-wrap:wrap;gap:12px;">
      <div style="display:flex;align-items:center;gap:12px;">
        <label class="fin-switch">
          <input type="checkbox" id="fin-chk-reemb" ${incluirReemb?'checked':''}>
          <span class="fin-slider"></span>
        </label>
        <span style="font-size:13px;font-weight:600;color:var(--text-primary);">Incluir custos de produtos reembolsados</span>
      </div>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
        <span id="fin-status" style="font-size:11px;color:var(--text-muted);margin-right:4px;"></span>
        <button onclick="window.print()" class="btn" style="border:1px solid var(--border);background:var(--bg-card);padding:7px 14px;border-radius:99px;font-size:13px;">PDF</button>
        <select id="fin-sel-empresa" class="form-input" style="border-radius:99px;padding:7px 14px;width:140px;" title="Filtrar por empresa/tag">
          <option value="todas">Todas as Empresas</option>
        </select>
        <select id="fin-sel-conta" class="form-input" style="border-radius:99px;padding:7px 14px;width:130px;">
          <option value="todas">Todas</option>
        </select>
        <input type="month" id="fin-sel-mes" class="form-input" value="${mesSel}" style="border-radius:99px;padding:6px 14px;width:150px;">
        <button id="fin-btn-atualizar" class="btn-primary" style="padding:7px 16px;border-radius:99px;">Atualizar</button>
        <button id="fin-btn-reprocessar" class="btn-primary" style="padding:7px 16px;border-radius:99px;background:rgba(249,115,22,0.15);border:1px solid rgba(249,115,22,0.3);color:var(--orange);" title="Força reprocessamento mesmo com dados em cache">Reprocessar</button>
      </div>
    </div>
    <div id="fin-conteudo"></div>
  </div>

  <style>
    .fin-card {
      background: linear-gradient(135deg, var(--bg-card) 0%, rgba(255,255,255,0.02) 100%);
      border: 1px solid var(--border);
      border-radius: 14px;
      margin-bottom: 16px;
      overflow: hidden;
      box-shadow: 0 2px 8px rgba(0,0,0,0.06);
      transition: all 0.3s ease;
    }
    .fin-card:hover {
      box-shadow: 0 8px 16px rgba(0,0,0,0.1);
      transform: translateY(-2px);
    }
    .fin-resultado {
      border-width: 2px;
      border-color: var(--accent);
      background: linear-gradient(135deg, rgba(99,102,241,0.05) 0%, rgba(255,255,255,0.02) 100%);
    }
    .fin-head {
      display: flex;
      align-items: center;
      gap: 14px;
      padding: 18px 20px;
      cursor: pointer;
      border-bottom: 1px solid rgba(0,0,0,0.05);
      background: linear-gradient(90deg, rgba(255,255,255,0.02) 0%, transparent 100%);
    }
    .fin-resumo .fin-head { border-bottom: none; }
    .fin-ico {
      width: 36px;
      height: 36px;
      border-radius: 50%;
      color: white;
      font-size: 18px;
      font-weight: 700;
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      line-height: 1;
      box-shadow: 0 4px 12px rgba(0,0,0,0.2);
    }
    .fin-titulo {
      font-size: 16px;
      font-weight: 700;
      color: var(--text-primary);
      flex: 1;
    }
    .fin-valor {
      font-size: 18px;
      font-weight: 700;
      background: linear-gradient(135deg, var(--text-primary) 0%, var(--text-secondary) 100%);
      -webkit-background-clip: text;
      -webkit-text-fill-color: transparent;
      background-clip: text;
    }
    .fin-body { padding: 18px 20px; }
    .fin-grupo {
      margin-bottom: 16px;
      border-bottom: 1px solid rgba(0,0,0,0.05);
      padding-bottom: 12px;
    }
    .fin-grupo:last-child { margin-bottom: 0; border-bottom: none; padding-bottom: 0; }
    .fin-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 10px 0;
      font-size: 14px;
      color: var(--text-primary);
    }
    .fin-row span:first-child { font-weight: 600; }
    .fin-sub {
      display: flex;
      justify-content: space-between;
      padding: 8px 0 8px 20px;
      font-size: 13px;
      color: var(--text-secondary);
      border-left: 3px solid var(--accent);
      margin-left: 8px;
    }
    .fin-sub em { font-style: italic; color: var(--green); font-weight: 600; }
    .fin-sub em[style*="color:var(--red)"] { color: var(--red) !important; }
    .fin-final {
      font-weight: 700;
      color: var(--text-primary);
      border-bottom: none!important;
      border-top: 2px solid var(--accent);
      padding-top: 12px!important;
      margin-top: 6px;
      font-size: 15px;
    }
    .fin-final em { font-weight: 700; font-style: normal; color: var(--text-primary); }
    .fin-inp {
      background: var(--bg-input);
      border: 1px solid var(--border);
      border-radius: 8px;
      color: var(--text-primary);
      font-size: 13px;
      padding: 8px 12px;
      text-align: right;
      width: 140px;
      outline: none;
      transition: all 0.2s ease;
    }
    .fin-inp:focus {
      border-color: var(--accent);
      box-shadow: 0 0 0 3px rgba(99,102,241,0.1);
    }
    .fin-switch {
      position: relative;
      display: inline-block;
      width: 48px;
      height: 28px;
      flex-shrink: 0;
    }
    .fin-switch input { opacity: 0; width: 0; height: 0; }
    .fin-slider {
      position: absolute;
      cursor: pointer;
      inset: 0;
      background: var(--border);
      border-radius: 99px;
      transition: 0.3s;
    }
    .fin-slider:before {
      content: '';
      position: absolute;
      height: 22px;
      width: 22px;
      left: 3px;
      bottom: 3px;
      background: white;
      border-radius: 50%;
      transition: 0.3s;
      box-shadow: 0 2px 4px rgba(0,0,0,0.1);
    }
    .fin-switch input:checked + .fin-slider {
      background: linear-gradient(135deg, var(--green), var(--green));
    }
    .fin-switch input:checked + .fin-slider:before {
      transform: translateX(20px);
    }
    @media print {
      #sidebar,#header,.btn,.btn-primary,#fin-sel-empresa,#fin-sel-conta,#fin-sel-mes,#fin-btn-atualizar,#fin-btn-reprocessar,#fin-status,.fin-switch{display:none!important;}
      .fin-card{break-inside:avoid;border-color:#ccc!important;background:white!important;box-shadow:none!important;}
      .fin-titulo,.fin-row,.fin-sub,.fin-final{color:#111!important;}
    }
  </style>`;

  document.getElementById('fin-chk-reemb').addEventListener('change', e=>{ incluirReemb=e.target.checked; renderConteudo(); });
  document.getElementById('fin-sel-empresa').addEventListener('change', e=>{
    empresaSel=e.target.value; localStorage.setItem('glr_fin_empresa', empresaSel); renderFiltroContas(); localStorage.setItem('glr_fin_conta', contaSel);
    { const cli = (GLR.clientes || []).find(c => c.nome === empresaSel); GLR.ctx?.definir(cli ? String(cli.id) : '', true); } // barra de cima acompanha
    // Selecionar uma empresa já dispara a busca — sem isso a trava em buscar()
    // ficaria esperando pra sempre (usuário teria que clicar em Atualizar também)
    buscar();
  });
  document.getElementById('fin-sel-conta').addEventListener('change', e=>{ contaSel=e.target.value; localStorage.setItem('glr_fin_conta', contaSel); buscar(); });
  document.getElementById('fin-sel-mes').addEventListener('change', e=>{
    mesSel = e.target.value;
    localStorage.setItem('glr_fin_mes', mesSel);
    buscar(); // sempre busca (mostra cache imediatamente se existir + atualiza ADS em background)
  });
  document.getElementById('fin-btn-atualizar').addEventListener('click', buscar);
  document.getElementById('fin-btn-reprocessar').addEventListener('click', () => {
    forceReprocess = true;
    // Se uma conta específica está selecionada, reprocessa APENAS ela
    contaReprocess = contaSel !== 'todas' ? contaSel : null;
    if (contaSel !== 'todas') {
      console.log('[Reprocessar] Apenas conta:', contaSel);
    } else {
      console.log('[Reprocessar] Todas as contas');
    }
    buscar();
  });

  // Carregar contas SEMPRE (independente de cache)
  MarketplaceAPI.call('list_accounts').then(r => {
    contas = r.data?.accounts||[];
    renderFiltroEmpresas();
    renderFiltroContas();
    console.log('[Contas] Carregadas:', contas.length);
    // Já tinha empresa/conta escolhida → carrega sozinho (da base, instantâneo)
    // Portal: sempre carrega (só as contas do cliente); equipe: quando já tinha empresa/conta
    if ((window._portalConfig || empresaSel !== 'todas' || contaSel !== 'todas') && Router.estaEm('financeiro')) buscar();
  }).catch(e => {
    console.error('[Contas] Erro:', e.message);
  });

  // Início: só carrega cache local (sem chamada de API). Sem cache, espera o
  // usuário escolher mês + conta/empresa antes de buscar — evita empilhar
  // chamadas pra todas as contas de uma vez só de abrir a página.
  const at = carregarCache();
  const s = document.getElementById('fin-status');
  if (at) {
    if (s) s.textContent = `${pedidos.length} pedidos (cache)`;
    renderConteudo();
  } else {
    if (s) s.innerHTML = empresaSel !== 'todas' || contaSel !== 'todas' ? '⏳ Carregando…' : '⚠️ Selecione uma <strong>conta</strong> ou <strong>empresa</strong> no filtro para ver os dados.';
    renderConteudo();
  }

  // Servidor terminou uma rodada de sincronização → recarrega sozinho, se o que
  // está na tela veio todo da base (recarregar contas da API seria lento demais).
  window._finRecarregarDaBase = () => {
    if (Router.estaEm('financeiro') && ultimaBuscaSoBase && !buscando && document.getElementById('fin-conteudo')) buscar();
  };
  if (!window._finOuvindoBase) {
    window._finOuvindoBase = true;
    window.addEventListener('glr-base-atualizada', () => window._finRecarregarDaBase && window._finRecarregarDaBase());
  }
});
