// ============================================================
// GLR Consultoria — Motor de sincronização de dados (Shopee, Mercado Livre, Amazon, TikTok Shop, Magalu e Shein)
// ------------------------------------------------------------
// Chamado pelo agendador do próprio Supabase (pg_cron, ver
// supabase-motor-dados.sql): a cada 15 min ("incremental") e toda noite
// ("reprocessar" os últimos 45 dias, pra pegar cancelamento tardio).
// Grava pedidos normalizados em glr_pedidos e ADS por dia em
// glr_ads_diario — a fonte única que as telas e o Agente vão ler.
//
// Regra de valor e de cancelado = a mesma da tela de Vendas (a referência
// que hoje traz os números corretos): valor do pedido = soma dos produtos
// (sem o frete do comprador); cancelado = status com "CANCEL". Pedido não
// pago (UNPAID) não entra — Vendas também não conta.
// ============================================================
const { normalizarAcertoTikTok, estimativasTikTok } = require('./_tiktok-taxas');
const { freteDoEnvioML, freteHistoricoML, conferirFreteCompartilhado, compradorNaOrdem, abaterFreteComprador, descontosML } = require('./_ml-frete');
const { ratearFreteML, candidatosVendaDividida, grupoDoPack } = require('./_ml-rateio-frete');
const { validarLote, auditarPedido } = require('./_ml-releitura-frete');
const { waitUntil } = require('@vercel/functions');
const { AGENDA_AGENTE, agoraBRT } = require('./_agenda-agente');
const consumo = require('./_consumo');
// Agentes de Estoque e de Margem por produto (mural que os agentes de ADS leem)
const estoqueMargem = require('./_estoque-margem');
const SINAIS_A_CADA_MS = 3 * 3600 * 1000;
// Agente de Promoções (1x por dia por loja, em cima do mural de Estoque e Margem)
const promocoesAg = require('./_promocoes');
const margemPolitica = require('./_margem-politica');
const produtoNovo = require('./_produto-novo');
const funilAg = require('./_funil');
// Agente de Reputação e Atendimento (a cada 30 min por loja; métricas da conta a cada 6 h)
const reputacaoAg = require('./_reputacao');
const atendimentoIA = require('./_atendimento-ia');
// contas com o módulo Atendimento com IA liberado no portal (relido a cada 5 min)
let _liberadasIA = { em: 0, mapa: new Map() };
async function liberadasIA() {
  if (Date.now() - _liberadasIA.em > 5 * 60e3) {
    const lerStorage = async chave => (await sbSelect('glr_storage', `chave=eq.${chave}&select=dados`).catch(() => []))[0]?.dados;
    _liberadasIA = { em: Date.now(), mapa: await atendimentoIA.contasLiberadas(lerStorage).catch(() => _liberadasIA.mapa) };
  }
  return _liberadasIA.mapa;
}
const REPUTACAO_A_CADA_MS = 60 * 60 * 1000; // era 30 min — 1.571 chamadas/dia de cada ação (medidor de 28/10)
// Taxas reais (líquido ML / acerto TikTok / escrow): quando a rodada anterior não
// conseguiu nenhum pedido novo (o marketplace ainda não liberou), espera 2 h —
// antes perguntava os mesmos pedidos a cada 15 min (38 mil chamadas/dia só no ML)
const TAXAS_ESPERA_MS = 2 * 3600 * 1000;
const GMV_RECENTE_A_CADA_MS = 2 * 3600 * 1000; // GMV Max dos últimos dias (17 mil chamadas/dia a cada 15 min)
// Agente de Qualidade de Anúncio (1x por dia por loja, depois das 06:00)
const qualidadeAg = require('./_qualidade');
const statusPedido = require('../js/status-pedido');
const uf = require('./_uf'); // estado de destino do pedido (Analítico → vendas por estado)
const contasInativas = require('../js/contas-inativas'); // lojas desligadas pelo dono: fora da sync e dos alertas // regra única de pedido válido (somas, comissão, vendômetro)

// Dispara a rodada do Agente nos horários da agenda (o próprio agente trava
// pelo horário, então disparo repetido não roda duas vezes).
async function dispararAgente(req, tipo) {
  try {
    const origin = require('./_auth').internalOrigin();
    const headers = process.env.CRON_SECRET ? { Authorization: `Bearer ${process.env.CRON_SECRET}` } : {};
    const r = await fetch(`${origin}/api/agente-cron?rodada=${tipo}`, { headers, signal: AbortSignal.timeout(25000) });
    console.log('[sync-dados] agente', tipo, r.status, await r.text().catch(() => ''));
  } catch (e) { console.warn('[sync-dados] não consegui disparar o agente:', e.message); }
}

const SUPABASE_URL = 'https://rrodqlejqyaoomutriiw.supabase.co';
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const ORCAMENTO_MS = 270000;     // dentro do maxDuration (300s)
const CONCORRENCIA = 10;         // lojas em paralelo (dentro da loja é sequencial)
const DIAS_HISTORICO = 90;       // histórico inicial carregado aos poucos
const DIAS_REPROCESSAR = 45;     // rede de segurança diária (cancelamento/devolução tardia)
const TEMPO_FUNDO_POR_CONTA_MS = 60000; // histórico/reprocesso: no máx. 1 min por loja por rodada
const TEMPO_TAXAS_POR_CONTA_MS = 25000; // taxas reais por pedido: no máx. 25 s por loja por rodada
const TEMPO_UF_POR_CONTA_MS = 12000;   // estado de destino dos pedidos antigos: no máx. 12 s por loja por rodada
const DIAS_UF = 100;                   // estado preenchido para os pedidos dos últimos 100 dias
const SEG = 1000;
const DIA = 86400;

const sbHeaders = extra => ({ apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}`, ...extra });
async function sbSelect(table, qs) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/${table}?${qs}`, { headers: sbHeaders() });
  if (!r.ok) throw new Error(`Supabase select ${table}: HTTP ${r.status} ${await r.text().catch(() => '')}`);
  return r.json();
}
async function sbUpsert(table, rows, onConflict) {
  for (let i = 0; i < rows.length; i += 500) {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/${table}?on_conflict=${onConflict}`, {
      method: 'POST',
      headers: sbHeaders({ 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' }),
      body: JSON.stringify(rows.slice(i, i + 500)),
    });
    if (!r.ok) throw new Error(`Supabase upsert ${table}: HTTP ${r.status} ${await r.text().catch(() => '')}`);
  }
}
// Atualiza só as colunas do corpo nas linhas do filtro (não mexe em mais nada do pedido)
async function sbPatch(table, qs, body) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/${table}?${qs}`, {
    method: 'PATCH', headers: sbHeaders({ 'Content-Type': 'application/json', Prefer: 'return=minimal' }), body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`Supabase patch ${table}: HTTP ${r.status} ${await r.text().catch(() => '')}`);
}
const listaIn = ids => encodeURIComponent(ids.map(i => `"${String(i).replace(/"/g, '')}"`).join(','));

async function mcpCall(apiKey, action, params) {
  // 403 "plano cobre até 100 contas" da Tiops vem de vez em quando com o plano ativo: tenta de novo
  for (let t = 0; ; t++) {
    try { return await mcpCall1(apiKey, action, params); }
    catch (e) { if (t >= 2 || !/plano cobre|contas conectadas/i.test(String(e?.message || ''))) throw e; await new Promise(r => setTimeout(r, 1500 * (t + 1))); }
  }
}
async function mcpCall1(apiKey, action, params, signal) {
  // Cota do plano estourou nesta rodada: não gasta mais chamada até a próxima
  if (consumo.limiteAtingido()) throw new Error('Limite diário do plano atingido (Tiops) — aguardando renovação às 21h');
  consumo.contar(action);
  const r = await fetch('https://mcp.tiops.com.br', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey },
    body: JSON.stringify({ action, params: params || {} }),
    ...(signal ? { signal } : {}),
  });
  const json = await r.json();
  if (!r.ok || (json.status && json.status !== 200) || (json.error && String(json.error).trim())) {
    if (json.code === 'PLAN_LIMIT_REACHED' || consumo.ehLimite(json.error)) consumo.marcarLimite();
    const erro = new Error(json.error || json.message || json.data?.error || `Erro na ação ${action}`);
    erro.status = Number(json.status || json.data?.status || r.status) || undefined;
    throw erro;
  }
  conferirContaUsada(action, params, json);
  return json;
}

// Trava: a Tiops diz em conta_usada qual loja respondeu. Se não for a loja pedida, nada desta
// resposta é gravado (pedido e anúncio de outra loja no cliente errado, como os 405 pedidos de
// outras lojas na Magalu da Expresso em dez/2026). Vale para todo canal que manda conta_usada.
const CHAVES_CONTA = ['shopId', 'meliUserId', 'amazon_account_id', 'magalu_account_id', 'shein_supplier_id', 'open_id'];
const MKT_DA_CHAVE = { shopId: 'shopee', meliUserId: 'ml', amazon_account_id: 'amazon', magalu_account_id: 'magalu', shein_supplier_id: 'shein', open_id: 'tiktok' };
function contaTrocada(params, json) {
  const usada = json?.conta_usada || json?.data?.conta_usada;
  if (!usada || typeof usada !== 'object') return null;
  for (const k of CHAVES_CONTA) {
    const pedida = params?.[k] ?? params?.params?.[k];
    if (pedida == null || pedida === '' || usada[k] == null || usada[k] === '') continue;
    if (String(usada[k]) !== String(pedida)) return { chave: k, pedida: String(pedida), usada: String(usada[k]) };
  }
  return null;
}
function conferirContaUsada(action, params, json) {
  const t = contaTrocada(params, json);
  if (!t) return;
  barrar([{ marketplace: MKT_DA_CHAVE[t.chave], conta_id: t.pedida, pedido_id: `resposta:${action}`, motivo: 'conta_trocada', outra_conta: t.usada, detalhe: { acao: action } }]);
  const erro = new Error(`A Tiops respondeu pela loja ${t.usada}, e a loja pedida era ${t.pedida} (${action}): nada foi gravado`);
  erro.contaTrocada = true;
  throw erro;
}
// Registra o que a sincronização deixou de gravar (o agente das 07h30 avisa na Fila). Nunca derruba a rodada.
function barrar(linhas) {
  if (!linhas.length) return;
  const agora = new Date().toISOString();
  return sbUpsert('glr_pedidos_barrados', linhas.map(l => ({ outra_conta: null, item_id: null, detalhe: null, ...l, em: agora })), 'marketplace,conta_id,pedido_id,motivo')
    .catch(e => console.warn('[sync-dados] não registrei o pedido barrado:', e.message));
}
async function comRetry(fn, tentativas = 3) {
  let erro;
  for (let t = 0; t < tentativas; t++) {
    try { return await fn(); } catch (e) { erro = e; if (consumo.limiteAtingido()) break; await new Promise(r => setTimeout(r, 800 * (t + 1))); }
  }
  throw erro;
}

const agora = () => Math.floor(Date.now() / SEG);
// Dias (de venda, horário de Brasília) que mudaram nesta rodada, por loja —
// só eles têm o resumo diário recalculado.
const TOCADOS = new Map();
const diaBRTdeISO = iso => new Date(new Date(iso).getTime() - 3 * 3600 * SEG).toISOString().slice(0, 10);
function tocar(mkt, conta, iso) {
  if (!iso) return;
  const k = `${mkt}:${conta}`;
  if (!TOCADOS.has(k)) TOCADOS.set(k, new Set());
  TOCADOS.get(k).add(diaBRTdeISO(iso));
}
const isoDeUnix = s => new Date(s * SEG).toISOString();
const r2 = v => Math.round((parseFloat(v) || 0) * 100) / 100;
const ddmmyyyy = unix => { const d = new Date((unix - 3 * 3600) * SEG); const p = n => String(n).padStart(2, '0'); return `${p(d.getUTCDate())}-${p(d.getUTCMonth() + 1)}-${d.getUTCFullYear()}`; };
const dataBR = unix => { const d = new Date((unix - 3 * 3600) * SEG); const p = n => String(n).padStart(2, '0'); return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`; };

// ── Contas a sincronizar: TODAS as lojas Shopee e Mercado Livre conectadas
//    no conector + as vinculadas a clientes + as do piloto do Agente ──
const MKT = m => { m = String(m || '').toLowerCase(); return m === 'shopee' ? 'shopee' : ['meli', 'ml', 'mercadolivre'].includes(m) ? 'ml' : m === 'amazon' ? 'amazon' : ['tiktok', 'tiktok_shop', 'tiktokshop'].includes(m) ? 'tiktok' : m === 'magalu' ? 'magalu' : m === 'shein' ? 'shein' : null; };
async function contasParaSincronizar(apiKey) {
  const chaves = new Map(); // "mkt:id" → { mkt, id }
  const add = (m, id, nome) => { const mkt = MKT(m); if (!mkt || !id) return; const k = `${mkt}:${id}`; chaves.set(k, { mkt, id: String(id), nome: nome || chaves.get(k)?.nome || null }); };
  try {
    const r = await comRetry(() => mcpCall(apiKey, 'list_accounts', {}));
    for (const c of (r.data?.accounts || r.accounts || [])) add(c.marketplace, c.param_to_use?.shopId || c.param_to_use?.meliUserId || c.param_to_use?.amazon_account_id || c.param_to_use?.magalu_account_id || c.param_to_use?.shein_supplier_id || c.external_id, (c.tags || []).find(t => t && t.name)?.name || c.nickname || c.shop_name);
  } catch (e) { console.warn('[sync-dados] list_accounts falhou, seguindo só com os vínculos:', e.message); }
  const vinc = (await sbSelect('glr_storage', 'chave=eq.glr_mc_vinculos&select=dados'))[0]?.dados || {};
  for (const lista of Object.values(vinc)) for (const c of (Array.isArray(lista) ? lista : [])) add(c.marketplace, c.external_id);
  for (const c of await sbSelect('glr_agente_config', 'select=conta_id,marketplace')) add(c.marketplace || 'shopee', c.conta_id);
  // lojas marcadas como inativas não sincronizam nem entram na Saúde da API (histórico fica)
  const inativas = (await sbSelect('glr_storage', 'chave=eq.glr_contas_inativas&select=dados').catch(() => []))[0]?.dados;
  return [...chaves.values()].filter(c => !contasInativas.inativa(inativas, c.mkt, c.id));
}

// ── Shopee: lista os order_sn de uma janela (até 15 dias por chamada) ──
const STATUS_SHOPEE = ['READY_TO_SHIP', 'PROCESSED', 'SHIPPED', 'TO_CONFIRM_RECEIVE', 'COMPLETED', 'INVOICE_PENDING', 'TO_RETURN', 'IN_CANCEL', 'CANCELLED'];
async function listarSns(apiKey, shopId, campo, de, ate) {
  const sns = new Set();
  const varrer = async (status) => {
    let cursor = '';
    for (let pag = 0; pag < 200; pag++) {
      const params = { shopId, time_range_field: campo, time_from: de, time_to: ate, page_size: 100 };
      if (status) params.order_status = status;
      if (cursor) params.cursor = cursor;
      const r = await comRetry(() => mcpCall(apiKey, 'shopee_list_orders', params));
      const resp = r.data?.response || r.response || {};
      for (const o of (resp.order_list || [])) sns.add(o.order_sn);
      cursor = resp.more ? (resp.next_cursor || '') : '';
      if (!cursor) break;
    }
  };
  try {
    await varrer(null); // sem status: traz todos de uma vez (confirmado ao vivo)
  } catch (e) {
    if (!/status/i.test(e.message)) throw e;
    for (const st of STATUS_SHOPEE) await varrer(st); // conector exigiu status: varre um a um
  }
  return [...sns];
}

function mapearPedidoShopee(shopId, o) {
  const status = String(o.order_status || '');
  if (status === 'UNPAID') return null;
  const itens = (o.item_list || []).map(it => ({
    item_id: it.item_id, sku: it.model_sku || it.item_sku || '', nome: it.item_name || '',
    qtd: parseInt(it.model_quantity_purchased) || 1, preco: r2(it.model_discounted_price),
    ...(it.model_id ? { variacao_id: String(it.model_id), variacao: it.model_name || '' } : {}), // custo por variação (tela Produtos)
  }));
  const total = r2(o.total_amount);
  const subtotal = r2(itens.reduce((s, i) => s + i.preco * i.qtd, 0));
  return {
    marketplace: 'shopee', conta_id: String(shopId), pedido_id: String(o.order_sn),
    criado_em: isoDeUnix(o.create_time), atualizado_mkt: o.update_time ? isoDeUnix(o.update_time) : null,
    status_original: status,
    situacao: statusPedido.situacaoBase(/CANCEL/i.test(status) ? 'cancelado' : 'valido', status),
    valor_bruto: subtotal > 0 ? subtotal : total,
    valor_itens: subtotal, frete: r2(Math.max(0, total - subtotal)),
    uf: uf.ufShopee(o), // estado de destino (recipient_address.state, por extenso)
    itens, sincronizado_em: new Date().toISOString(),
  };
}

// Faturamento bruto da Shopee = valor dos produtos − cupom pago pelo vendedor − moedas que o comprador usou
// (decisões do dono, 01/12/2026: o mesmo critério do Gestor Seller). Os dois só vêm no escrow; o líquido não muda.
// Sem produtos, mantém o total.
const brutoShopee = (valorItens, bruto, cupom, moedas) => (parseFloat(valorItens) > 0 ? r2(Math.max(0, parseFloat(valorItens) - (parseFloat(cupom) || 0) - (parseFloat(moedas) || 0))) : bruto);

// Grava lote a lote (50 pedidos): o que já foi buscado fica salvo mesmo se o
// tempo da rodada acabar no meio. Devolve { n, completo }.
async function gravarPedidos(apiKey, shopId, sns, prazo) {
  let n = 0;
  for (let i = 0; i < sns.length; i += 50) {
    if (prazo && Date.now() > prazo) return { n, completo: false };
    const lote = sns.slice(i, i + 50);
    const r = await comRetry(() => mcpCall(apiKey, 'shopee_get_order_detail', { shopId, order_sn_list: lote, response_optional_fields: 'total_amount,item_list,order_status,update_time,recipient_address' }));
    const linhas = [];
    for (const o of (r.data?.response?.order_list || r.response?.order_list || [])) {
      const linha = mapearPedidoShopee(shopId, o);
      if (linha) linhas.push(linha);
    }
    if (linhas.length) {
      // Devolução aceita vem de outra lista (get_return_list) e o pedido segue
      // COMPLETED — não deixa a releitura do pedido desfazer a marcação.
      // Releitura também não pode devolver o cupom do vendedor ao bruto (o pedido não traz o cupom; o escrow traz).
      const ant = await sbSelect('glr_pedidos', `marketplace=eq.shopee&conta_id=eq.${shopId}&pedido_id=in.(${linhas.map(l => l.pedido_id).join(',')})&select=pedido_id,situacao,uf,cupom:taxas->>cupomVendedor,cupomDet:taxas->detalhes->>voucher_from_seller,moedasDesc:taxas->>moedasDesconto,moedas:taxas->>moedas`).catch(() => []);
      const porSn = new Map(ant.map(d => [d.pedido_id, d]));
      for (const l of linhas) {
        const a = porSn.get(l.pedido_id);
        if (a?.situacao === 'devolvido' && l.situacao === 'valido') l.situacao = 'devolvido';
        if (!l.uf && a?.uf) l.uf = a.uf; // releitura sem endereço não apaga o estado já gravado
        // escrow gravado antes de 27/11/2026 guarda o cupom só em detalhes.voucher_from_seller
        const cupom = parseFloat(a?.cupom ?? a?.cupomDet) || 0;
        const moedas = parseFloat(a?.moedasDesc ?? a?.moedas) || 0; // moedasDesconto desde 01/12/2026; antes só a soma moedas
        if (cupom > 0 || moedas > 0) l.valor_bruto = brutoShopee(l.valor_itens, l.valor_bruto, cupom, moedas);
        tocar('shopee', shopId, l.criado_em);
      }
      await sbUpsert('glr_pedidos', linhas, 'marketplace,conta_id,pedido_id');
    }
    n += linhas.length;
  }
  return { n, completo: true };
}

// ── Shopee ADS por dia ─────────────────────────────────────────────────────
// Dois tipos de campanha na Shopee:
//   • anúncios em grupo / individuais (inclusive os "GMV Max - Meta de ROAS"
//     por produto) — o agente gerencia campanha por campanha;
//   • GMV Max da Loja — campanha única que anuncia os produtos da loja que NÃO
//     estão nas individuais (manutenção do resto do catálogo).
// shopee_ads_daily_performance JÁ SOMA OS DOIS (conferido em 14/10/2026 na Mega
// Fácil, 01–10/10: 160 campanhas R$ 15.628,81 + GMV Max da Loja R$ 4.630,71 =
// R$ 20.259,53 do total diário). Então o total do dia é gravado como vem; o
// GMV Max da Loja é guardado à parte (cursor.gmv_max / gmv_max_vendas) só para
// separar "individuais" de "loja" nas análises — nunca somado de novo.
const inicioDiaUnix = unix => Math.floor((unix - 3 * 3600) / DIA) * DIA + 3 * 3600; // 00:00 de Brasília
async function gmvMaxDia(apiKey, shopId, diaUnix) {
  const d = ddmmyyyy(diaUnix);
  const r = await comRetry(() => mcpCall(apiKey, 'shopee_ads_gms_performance', { shopId, start_date: d, end_date: d }));
  const resp = r.data?.response || r.response || {};
  const rep = resp.report;
  if (!resp.campaign_id || !rep) return null; // loja sem GMV Max da Loja
  return { gasto: r2(rep.expense), gmv: r2(rep.broad_gmv), campanha: resp.campaign_id };
}
// Total do dia (os dois tipos), direto da Shopee — até 30 dias por chamada.
async function gravarTotaisAdsShopee(apiKey, shopId, de, ate) {
  let n = 0;
  for (let ini = de; ini <= ate; ini += 30 * DIA) {
    const fim = Math.min(ini + 29 * DIA, ate);
    const r = await comRetry(() => mcpCall(apiKey, 'shopee_ads_daily_performance', { shopId, start_date: ddmmyyyy(ini), end_date: ddmmyyyy(fim) }));
    const porDia = {};
    for (let u = ini; u <= fim; u += DIA) porDia[dataBR(u)] = { marketplace: 'shopee', conta_id: String(shopId), data: dataBR(u), gasto: 0, gmv_ads: 0, pedidos_ads: 0, impressoes: 0, cliques: 0 };
    for (const d of (r.data?.response || r.response || [])) {
      const [dd, mm, aa] = String(d.date || '').split('-');
      const l = porDia[`${aa}-${mm}-${dd}`];
      if (!l) continue;
      l.gasto = r2(d.expense); l.gmv_ads = r2(d.broad_gmv); l.pedidos_ads = parseInt(d.broad_order) || 0; l.impressoes = parseInt(d.impression) || 0; l.cliques = parseInt(d.clicks) || 0;
    }
    const linhas = Object.values(porDia).map(l => ({ ...l, sincronizado_em: new Date().toISOString() }));
    if (linhas.length) await sbUpsert('glr_ads_diario', linhas, 'marketplace,conta_id,data');
    n += linhas.length;
  }
  return n;
}
// Cada rodada: totais dos últimos 3 dias + GMV Max da Loja dia a dia (à parte).
// versão 2 (14/10/2026): regrava os 90 dias de uma vez — a versão anterior
// somava o GMV Max da Loja por cima do total (contava duas vezes).
async function gravarAdsShopee(apiKey, shopId, estAds, t, prazo) {
  const cursor = { ...(estAds?.cursor || {}) };
  const hoje0 = inicioDiaUnix(t);
  const limite = hoje0 - DIAS_HISTORICO * DIA;
  let n = 0;
  if (cursor.versao !== 2) {
    n += await gravarTotaisAdsShopee(apiKey, shopId, limite, hoje0);
    cursor.versao = 2; cursor.hist_ate = limite;
    cursor.gmv_max = {}; cursor.gmv_max_vendas = {}; delete cursor.gmv_hist_ate;
  } else {
    n += await gravarTotaisAdsShopee(apiKey, shopId, hoje0 - 2 * DIA, hoje0);
  }
  // GMV Max da Loja à parte: tem? (confere 1x/dia) → últimos 3 dias + 10 dias de histórico por rodada
  if (cursor.gmv_verificado !== dataBR(t)) {
    cursor.tem_gmv_max = !!(await gmvMaxDia(apiKey, shopId, hoje0 - DIA).catch(() => null));
    cursor.gmv_verificado = dataBR(t);
  }
  const gmvRecente = !cursor.gmv_rec_em || Date.now() - cursor.gmv_rec_em > GMV_RECENTE_A_CADA_MS;
  if (cursor.tem_gmv_max && (gmvRecente || (cursor.gmv_hist_ate || hoje0) > limite)) {
    const gasto = { ...(cursor.gmv_max || {}) }, vendas = { ...(cursor.gmv_max_vendas || {}) };
    const dias = gmvRecente ? [hoje0 - 2 * DIA, hoje0 - DIA, hoje0] : [];
    if (gmvRecente) cursor.gmv_rec_em = Date.now();
    const histAte = cursor.gmv_hist_ate || hoje0 - 2 * DIA;
    for (let u = histAte - DIA, k = 0; u >= limite && k < 10; u -= DIA, k++) dias.push(u);
    let menor = histAte;
    for (const u of dias) {
      if (Date.now() > prazo) break;
      const g = await gmvMaxDia(apiKey, shopId, u).catch(() => undefined);
      if (g === undefined) break;
      gasto[dataBR(u)] = g ? g.gasto : 0; vendas[dataBR(u)] = g ? g.gmv : 0;
      if (u < hoje0 - 2 * DIA) menor = Math.min(menor, u);
    }
    cursor.gmv_hist_ate = menor;
    const corte = dataBR(t - DIAS_RESUMO * DIA);
    for (const d of Object.keys(gasto)) if (d < corte) { delete gasto[d]; delete vendas[d]; }
    cursor.gmv_max = gasto; cursor.gmv_max_vendas = vendas;
  }
  return { n, cursor };
}

async function gravarAds(apiKey, shopId, de, ate) {
  const linhas = [];
  for (let ini = de; ini <= ate; ini += 30 * 86400) {
    const fim = Math.min(ini + 29 * 86400, ate);
    const r = await comRetry(() => mcpCall(apiKey, 'shopee_ads_daily_performance', { shopId, start_date: ddmmyyyy(ini), end_date: ddmmyyyy(fim) }));
    for (const d of (r.data?.response || r.response || [])) {
      const [dd, mm, aa] = String(d.date || '').split('-');
      if (!aa) continue;
      linhas.push({ marketplace: 'shopee', conta_id: String(shopId), data: `${aa}-${mm}-${dd}`, gasto: r2(d.expense), gmv_ads: r2(d.broad_gmv), pedidos_ads: parseInt(d.broad_order) || 0, impressoes: parseInt(d.impression) || 0, cliques: parseInt(d.clicks) || 0, sincronizado_em: new Date().toISOString() });
    }
  }
  // Um dia por linha (o banco recusa o lote se a mesma chave vier repetida).
  const unicas = [...new Map(linhas.map(l => [l.data, l])).values()];
  if (unicas.length) await sbUpsert('glr_ads_diario', unicas, 'marketplace,conta_id,data');
  return unicas.length;
}

const pagamentosAprovadosML = o => (o.payments || []).filter(p => p && p.id && String(p.status || 'approved') === 'approved').map(p => p.id);
// Pagamento que vale para o pedido: o comprador pode ter tentado antes com um cartão recusado
// ou um Pix cancelado. O 1º da lista então tem recebimento 0 e o pedido ficava sem líquido e
// sem frete para sempre. Usa o 1º aprovado; sem nenhum aprovado, o 1º da lista.
const pagamentoDoPedidoML = o => pagamentosAprovadosML(o)[0] || o.payments?.[0]?.id || null;
// Soma o net_received_amount de todos os pagamentos do pedido (null se algum não respondeu)
// Junto: cupom do vendedor (coupon_fee) e a taxa de parcelamento (finance_fee), que o
// comprador paga a mais e o ML repassa a quem financia (entra e sai, não muda o líquido).
async function detalhePagamentosML(apiKey, contaId, ids) {
  let total = 0, cupom = 0, parcelamento = 0;
  for (const id of ids) {
    const r = await mcpCall(apiKey, 'raw', { method: 'GET', path: `/collections/${id}`, meliUserId: contaId });
    const d = r.data || r, c = d.collection || d;
    const net = parseFloat(d.net_received_amount ?? d.collection?.net_received_amount);
    if (isNaN(net)) return null;
    total += net;
    const cf = parseFloat(c.coupon_fee), ff = parseFloat(c.finance_fee);
    if (cf > 0) cupom += cf;
    if (ff > 0) parcelamento += ff;
  }
  return { net: r2(total), cupom: r2(cupom), parcelamento: r2(parcelamento) };
}
async function netPagamentosML(apiKey, contaId, ids) {
  const d = await detalhePagamentosML(apiKey, contaId, ids);
  return d ? d.net : null;
}
// ── Mercado Livre: mesma regra da tela de Vendas — valor = total_amount;
//    cancelado/inválido fica fora do faturamento válido ──
function mapearPedidoML(contaId, o) {
  const status = String(o.status || '').toLowerCase();
  // reembolso parcial: o pedido segue válido, mas sem a parte devolvida ao comprador
  const reembolsado = status === 'partially_refunded' ? r2((o.payments || []).reduce((s, p) => s + (parseFloat(p.transaction_amount_refunded) || 0), 0)) : 0;
  const itens = (o.order_items || []).map(i => ({
    item_id: i.item?.id || '', sku: i.item?.seller_sku || '', nome: i.item?.title || '',
    qtd: parseInt(i.quantity) || 1, preco: r2(i.unit_price), tarifa_venda: r2(i.sale_fee),
    ...(i.item?.variation_id ? { variacao_id: String(i.item.variation_id), variacao: (i.item.variation_attributes || []).map(a => a.value_name).filter(Boolean).join(' / ') } : {}), // custo por variação
  }));
  const freteComprador = compradorNaOrdem(o);
  return {
    marketplace: 'ml', conta_id: String(contaId), pedido_id: String(o.id),
    criado_em: new Date(o.date_created).toISOString(), atualizado_mkt: o.last_updated ? new Date(o.last_updated).toISOString() : null,
    status_original: o.status || '',
    situacao: statusPedido.situacaoBase(status.includes('cancel') || status === 'invalid' ? 'cancelado' : 'valido', status),
    valor_bruto: r2(Math.max(0, (parseFloat(o.total_amount) || 0) - reembolsado)),
    valor_itens: r2(itens.reduce((s, i) => s + i.preco * i.qtd, 0)),
    // líquido e frete do vendedor vêm depois, do recebimento (/collections)
    // Pedido pago com mais de um pagamento (saldo do Mercado Pago + cartão): o recebimento é a SOMA
    // dos pagamentos aprovados. Só o 1º virava "líquido" e o resto aparecia como frete (falso prejuízo).
    taxas: { tarifa_venda: r2(itens.reduce((s, i) => s + i.tarifa_venda * i.qtd, 0)), pack_id: o.pack_id || null, payment_id: pagamentoDoPedidoML(o),
      ...(o.shipping?.id ? { ml_envio_id: String(o.shipping.id) } : {}),
      ...(freteComprador > 0 && o.shipping?.id ? { ml_frete_comprador: freteComprador } : {}),
      ...(pagamentosAprovadosML(o).length > 1 ? { payment_ids: pagamentosAprovadosML(o) } : {}), ...(reembolsado > 0 ? { reembolsado } : {}),
      // venda que o ML dividiu em pacotes: o frete de todos vem num pedido só (ver _ml-rateio-frete)
      ...((o.tags || []).includes('splitted_order') ? { ml_dividido: true } : {}),
      ...((o.tags || []).includes('order_has_discount') ? { ml_desconto: true } : {}) },
    itens, sincronizado_em: new Date().toISOString(),
  };
}
// Pedidos criados entre duas datas (AAAA-MM-DD), página de 50, gravando a cada página.
async function gravarPedidosML(apiKey, contaId, dataDe, dataAte, prazo, cursor = null) {
  let consultas = 0;
  if (cursor) cursor.ml_pendente = false;
  let n = 0;
  for (let offset = 0; offset < 10000; offset += 50) {
    if (prazo && Date.now() > prazo) return { n, completo: false };
    const r = await comRetry(() => mcpCall(apiKey, 'list_orders_detail', { meliUserId: contaId, date_from: dataDe, date_to: dataAte, limit: 50, offset }));
    const d = r.data || r;
    const res = d.results || [];
    // Trava: só o pedido em que a loja vendedora (seller.id) é esta conta
    const deFora = res.filter(o => o && o.id && o.seller?.id != null && String(o.seller.id) !== String(contaId));
    if (deFora.length) barrar(deFora.map(o => ({ marketplace: 'ml', conta_id: String(contaId), pedido_id: String(o.id), motivo: 'outro_vendedor', outra_conta: String(o.seller.id), detalhe: { criado_em: o.date_created, valor: o.total_amount } })));
    const linhas = res.filter(o => o && o.id && o.date_created && !deFora.includes(o)).map(o => mapearPedidoML(contaId, o));
    if (linhas.length) {
      // Devolução/reembolso vem das reclamações (marcarDevolucoesML) e o pedido segue
      // "paid" no ML — não deixa a releitura do pedido desfazer a marcação.
      const anteriores = await sbSelect('glr_pedidos', `marketplace=eq.ml&conta_id=eq.${contaId}&pedido_id=in.(${linhas.map(l => l.pedido_id).join(',')})&select=pedido_id,situacao,valor_bruto,taxas,liquido,frete`);
      const porId = new Map(anteriores.map(x => [x.pedido_id, x]));
      for (const l of linhas) {
        const anterior = porId.get(l.pedido_id);
        if (anterior?.situacao === 'devolvido' && l.situacao === 'valido') l.situacao = 'devolvido';
        const tx = anterior?.taxas;
        if (l.situacao === 'valido' && tx && tx.payment_id === l.taxas.payment_id &&
            r2(anterior.valor_bruto) === l.valor_bruto) {
          if (anterior.liquido == null && tx.ml_frete_previo && tx.ml_envio_id === l.taxas.ml_envio_id &&
              tx.pack_id === l.taxas.pack_id) l.taxas.ml_frete_previo = tx.ml_frete_previo;
          if (tx.pag_ok === true) l.taxas.pag_ok = true;
          if (tx.ml_frete_conciliado) l.taxas.ml_frete_conciliado = tx.ml_frete_conciliado;
          if (tx.ml_frete_rateado) l.taxas.ml_frete_rateado = tx.ml_frete_rateado;
          if (tx.ml_custos) l.taxas.ml_custos = tx.ml_custos;
          for (const k of ['ml_cupom_vendedor', 'ml_parcelamento', 'ml_bonificacao_tarifa']) if (tx[k] != null) l.taxas[k] = tx[k];
        }
        if (tx?.ml_grupo_frete) l.taxas.ml_grupo_frete = tx.ml_grupo_frete;
      }
      if (cursor) {
        const pend = linhas.filter(l => l.situacao === 'valido' && l.status_original === 'paid' && porId.get(l.pedido_id)?.liquido == null);
        if (pend.length) cursor.ml_pendente = true;
        const faltam = pend.filter(l => porId.get(l.pedido_id)?.frete == null && l.taxas.ml_envio_id && l.taxas.ml_frete_previo?.fonte !== 'envio');
        for (const l of faltam) {
          if (consultas >= 8 || Date.now() + 2500 > prazo) break;
          const valor = await freteDoEnvioML(l, path => {
            consultas++;
            return mcpCall(apiKey, 'raw', { method: 'GET', path, meliUserId: contaId });
          }).catch(() => null);
          if (valor != null) l.taxas.ml_frete_previo = { valor, fonte: 'envio' };
        }
        const semEnvio = faltam.filter(l => !l.taxas.pack_id && l.taxas.ml_frete_previo?.fonte !== 'envio');
        const ids = [...new Set(semEnvio.map(l => l.itens[0]?.item_id).filter(id => /^ML[A-Z]\d+$/.test(id)))];
        if (ids.length) {
          const inicio = new Date(Date.now() - 7 * DIA * SEG).toISOString();
          const hist = await sbSelect('glr_pedidos', `marketplace=eq.ml&conta_id=eq.${contaId}&situacao=eq.valido&status_original=eq.paid&liquido=not.is.null&frete=not.is.null&criado_em=gte.${inicio}&itens->0->>item_id=in.(${ids.join(',')})&order=criado_em.desc&limit=500&select=conta_id,itens,valor_bruto,taxas,liquido,frete`).catch(() => null);
          if (hist) for (const l of semEnvio) {
            const valor = freteHistoricoML(l, hist);
            if (valor != null) l.taxas.ml_frete_previo = { valor, fonte: 'historico' };
            else delete l.taxas.ml_frete_previo;
          }
        }
      }
    }
    linhas.forEach(l => tocar('ml', contaId, l.criado_em));
    if (linhas.length) await sbUpsert('glr_pedidos', [...new Map(linhas.map(l => [l.pedido_id, l])).values()], 'marketplace,conta_id,pedido_id');
    n += linhas.length;
    const total = parseInt(d.paging?.total) || 0;
    if (res.length < 50 || (total && offset + 50 >= total)) break;
  }
  return { n, completo: true };
}
async function gravarAdsML(apiKey, contaId, de, ate) {
  const linhas = [];
  for (let ini = de; ini <= ate; ini += 30 * DIA) {
    const fim = Math.min(ini + 29 * DIA, ate);
    let r;
    try {
      r = await comRetry(() => mcpCall(apiKey, 'ml_ads_metrics', { meliUserId: contaId, date_from: dataBR(ini), date_to: dataBR(fim), group_by: 'day' }));
    } catch (e) {
      // Conta sem Product Ads não é erro de sincronização — só não tem ADS.
      if (/anunciante|advertiser|product ads|not found|no encontr|não encontr|404/i.test(e.message)) return 0;
      throw e;
    }
    for (const d of ((r.data || r).results || [])) {
      if (!d.date) continue;
      linhas.push({ marketplace: 'ml', conta_id: String(contaId), data: String(d.date).slice(0, 10), gasto: r2(d.cost), gmv_ads: r2(d.total_amount), pedidos_ads: parseInt(d.units_quantity) || 0, impressoes: parseInt(d.prints) || 0, cliques: parseInt(d.clicks) || 0, sincronizado_em: new Date().toISOString() });
    }
  }
  const unicas = [...new Map(linhas.map(l => [l.data, l])).values()];
  if (unicas.length) await sbUpsert('glr_ads_diario', unicas, 'marketplace,conta_id,data');
  return unicas.length;
}

// ── Shopee: devoluções/reembolsos ACEITOS tiram o pedido do faturamento
//    válido (mesma regra do Dashboard). A lista é por data de atualização. ──
async function marcarDevolucoesShopee(apiKey, shopId, de, ate, prazo) {
  const sns = new Set();
  for (let ini = de; ini < ate; ini += 14 * DIA) {
    const fim = Math.min(ini + 14 * DIA, ate);
    for (let pagina = 1; pagina <= 20; pagina++) {
      if (Date.now() > prazo) return { n: 0, completo: false };
      const r = await comRetry(() => mcpCall(apiKey, 'shopee_get_return_list', { shopId, update_time_from: ini, update_time_to: fim, page_size: 50, page_no: pagina }));
      const resp = r.data?.response || r.response || {};
      for (const d of (resp.return || [])) if (d.status === 'ACCEPTED' && d.order_sn) sns.add(String(d.order_sn));
      if (!resp.more) break;
    }
  }
  if (!sns.size) return { n: 0, completo: true };
  const lista = [...sns];
  let n = 0;
  for (let i = 0; i < lista.length; i += 100) {
    const lote = lista.slice(i, i + 100);
    const rows = await sbSelect('glr_pedidos', `marketplace=eq.shopee&conta_id=eq.${shopId}&situacao=eq.valido&pedido_id=in.(${lote.join(',')})&select=marketplace,conta_id,pedido_id,criado_em,situacao,valor_bruto`);
    if (!rows.length) continue;
    rows.forEach(r => { r.situacao = 'devolvido'; r.sincronizado_em = new Date().toISOString(); tocar('shopee', shopId, r.criado_em); });
    await sbUpsert('glr_pedidos', rows, 'marketplace,conta_id,pedido_id');
    n += rows.length;
  }
  return { n, completo: true };
}

// ── Mercado Livre: reclamação encerrada a favor do comprador (devolução do
//    produto ou reembolso) tira o pedido do faturamento válido. O pedido segue
//    "paid" no ML, então a fonte são as reclamações, por data de atualização.
//    Reembolso parcial (quantity_type "partial") já sai pelo status
//    partially_refunded do pedido, descontando só a parte devolvida. ──
async function marcarDevolucoesML(apiKey, contaId, de, ate, prazo) {
  const ids = new Set();
  const desde = new Date((de - 3 * 3600) * SEG).toISOString().slice(0, 19) + '.000-03:00';
  for (let offset = 0; offset < 2000; offset += 50) {
    if (Date.now() > prazo) return { n: 0, completo: false };
    const path = `/post-purchase/v1/claims/search?status=closed&type=mediations&sort=last_updated:desc&range=last_updated:after:${encodeURIComponent(desde)}&limit=50&offset=${offset}`;
    const r = await comRetry(() => mcpCall(apiKey, 'raw', { method: 'GET', path, meliUserId: contaId }));
    // a resposta da busca já vem como { paging, data: [...] } (às vezes embrulhada em mais um data)
    const d = Array.isArray(r.data) ? r : (r.data || r), lista = Array.isArray(d.data) ? d.data : [];
    for (const c of lista) {
      const aFavor = (c.resolution?.benefited || []).includes('complainant');
      if (aFavor && c.quantity_type !== 'partial' && c.resource_id) ids.add(String(c.resource_id));
    }
    if (lista.length < 50 || offset + 50 >= (parseInt(d.paging?.total) || 0)) break;
  }
  if (!ids.size) return { n: 0, completo: true };
  const lista = [...ids];
  let n = 0;
  const sel = 'select=marketplace,conta_id,pedido_id,criado_em,situacao,valor_bruto,status_original';
  for (let i = 0; i < lista.length; i += 100) {
    const lote = lista.slice(i, i + 100).join(',');
    // a reclamação aponta para o pedido; em carrinho, pode apontar para o pacote
    const [porPedido, porPack] = await Promise.all([
      sbSelect('glr_pedidos', `marketplace=eq.ml&conta_id=eq.${contaId}&situacao=eq.valido&pedido_id=in.(${lote})&${sel}`).catch(() => []),
      sbSelect('glr_pedidos', `marketplace=eq.ml&conta_id=eq.${contaId}&situacao=eq.valido&taxas->>pack_id=in.(${lote})&${sel}`).catch(() => []),
    ]);
    // Reembolso parcial (pedido partially_refunded) já está gravado só com o que ficou com o vendedor:
    // segue válido por esse valor, mesmo que a reclamação feche a favor do comprador.
    const rows = [...new Map([...porPedido, ...porPack].filter(x => String(x.status_original || '').toLowerCase() !== 'partially_refunded').map(x => [x.pedido_id, x])).values()]
      .map(({ status_original, ...x }) => x);
    if (!rows.length) continue;
    rows.forEach(x => { x.situacao = 'devolvido'; x.sincronizado_em = new Date().toISOString(); tocar('ml', contaId, x.criado_em); });
    await sbUpsert('glr_pedidos', rows, 'marketplace,conta_id,pedido_id');
    n += rows.length;
  }
  return { n, completo: true };
}

// ── Taxas reais por pedido (o que o Financeiro precisa) ──
// Shopee: escrow dos pedidos COMPLETED. Mesma interpretação da tela Financeiro:
// comissão e tarifa de serviço BRUTAS (batem com o escrow_amount), frete do
// vendedor = custo real − pago pelo comprador − subsídio da Shopee.
const ESCROW_USADOS = new Set(['actual_shipping_fee', 'buyer_paid_shipping_fee', 'shopee_shipping_rebate', 'net_commission_fee', 'commission_fee', 'net_service_fee', 'service_fee', 'seller_product_rebate', 'shopee_discount', 'escrow_amount', 'escrow_amount_after_adjustment', 'seller_transaction_fee', 'buyer_tax_amount', 'seller_coin_cash_back', 'shipping_seller_protection_fee_amount', 'voucher_from_shopee', 'credit_card_promotion_fee', 'credit_card_promotion', 'coins', 'shopee_coins_cash_back', 'buyer_total_amount', 'cost_of_goods_sold', 'original_cost_of_goods_sold', 'order_discounted_price', 'order_original_price', 'order_selling_price', 'original_price', 'original_shopee_discount', 'estimated_shipping_fee', 'remaining_voucher', 'net_commission_fee_info_list', 'net_service_fee_info_list', 'tenure_info_list', 'items', 'seller_voucher_code', 'buyer_payment_method', 'instalment_plan', 'final_shipping_fee', 'order_seller_discount', 'credit_card_transaction_fee',
  'order_chargeable_weight', 'final_height', 'final_width', 'final_length', 'order_sn', 'escrow_release_time', 'order_income_struct', 'is_paid_by_credit_card', 'shopee_voucher_code', 'reverse_shipping_fee_confirmed', 'tax_payment_method']);
function taxasDoEscrow(oi) {
  const n = v => parseFloat(v) || 0;
  const detalhes = {};
  const varrer = (obj, pre) => {
    for (const [k, v] of Object.entries(obj || {})) {
      if (ESCROW_USADOS.has(k)) continue;
      if (v && typeof v === 'object' && !Array.isArray(v)) { varrer(v, pre ? `${pre}.${k}` : k); continue; }
      const num = typeof v === 'number' ? v : (typeof v === 'string' ? parseFloat(v) : NaN);
      if (!isNaN(num) && Math.abs(num) > 0.001) detalhes[pre ? `${pre}.${k}` : k] = num;
    }
  };
  varrer(oi, '');
  return {
    liquido: Number.isFinite(parseFloat(oi.escrow_amount)) ? parseFloat(oi.escrow_amount) : NaN, comissao: n(oi.commission_fee), taxaServico: n(oi.service_fee),
    imposto: n(oi.seller_transaction_fee) + n(oi.buyer_tax_amount) + n(oi.seller_coin_cash_back),
    frete: Math.max(0, n(oi.actual_shipping_fee) - n(oi.buyer_paid_shipping_fee) - n(oi.shopee_shipping_rebate)) + n(oi.shipping_seller_protection_fee_amount),
    voucher: n(oi.voucher_from_shopee), rebate: n(oi.seller_product_rebate?.amount),
    // para a composição do lucro igual ao Seller Centre: cupom pago pelo vendedor, afiliado e frete
    cupomVendedor: n(oi.voucher_from_seller), afiliado: n(oi.order_ams_commission_fee), fretePagoComprador: n(oi.buyer_paid_shipping_fee), freteReal: n(oi.actual_shipping_fee), freteSubsidio: n(oi.shopee_shipping_rebate),
    taxaCartao: n(oi.credit_card_promotion), moedas: n(oi.coins) + n(oi.shopee_coins_cash_back),
    moedasDesconto: n(oi.coins), // moedas que o comprador usou para pagar: saem do faturamento bruto
    detalhes,
  };
}
const desdeTaxas = t => encodeURIComponent(new Date((t - 120 * DIA) * SEG).toISOString());
async function enriquecerTaxasShopee(apiKey, shopId, t, prazo) {
  // A Shopee já informa comissão, taxa de serviço e o valor a receber (escrow_amount) desde o pagamento.
  // Pedido ainda não concluído grava esse valor como ESTIMADO (taxas.estimado) e, quando conclui,
  // é buscado de novo para o valor final (devolução/ajuste muda o número).
  const sel = 'select=marketplace,conta_id,pedido_id,criado_em,situacao,valor_bruto,valor_itens,status_original';
  const [semTaxa, aConfirmar] = await Promise.all([
    sbSelect('glr_pedidos', `marketplace=eq.shopee&conta_id=eq.${shopId}&situacao=eq.valido&status_original=in.(READY_TO_SHIP,PROCESSED,SHIPPED,TO_CONFIRM_RECEIVE,COMPLETED,INVOICE_PENDING)&liquido=is.null&criado_em=gte.${desdeTaxas(t)}&order=criado_em.desc&limit=300&${sel}`),
    sbSelect('glr_pedidos', `marketplace=eq.shopee&conta_id=eq.${shopId}&status_original=eq.COMPLETED&taxas->>estimado=eq.true&criado_em=gte.${desdeTaxas(t)}&order=criado_em.desc&limit=200&${sel}`).catch(() => []),
  ]);
  const pend = [...new Map([...semTaxa, ...aConfirmar].map(p => [p.pedido_id, p])).values()];
  let n = 0;
  for (let i = 0; i < pend.length; i += 50) {
    if (Date.now() > prazo) break;
    const lote = pend.slice(i, i + 50);
    const r = await comRetry(() => mcpCall(apiKey, 'shopee_get_escrow_detail_batch', { shopId, order_sn_list: lote.map(p => p.pedido_id) }));
    const lista = r.data?.response?.result_list || r.response?.result_list || (Array.isArray(r.data?.response) ? r.data.response : null) || (Array.isArray(r.response) ? r.response : []);
    const porSn = {};
    for (const it of lista) {
      const sn = it.escrow_detail?.order_sn || it.order_sn;
      const oi = it.escrow_detail?.order_income || it.order_income;
      if (sn && oi) porSn[sn] = taxasDoEscrow(oi);
    }
    // Pedido concluído grava o líquido final mesmo zero/negativo (devolvido depois do repasse,
    // item perdido): sem isso ficava sem líquido e as telas estimavam uma renda que não existiu.
    const temLiquido = p => { const l = porSn[p.pedido_id]?.liquido; return l > 0 || (p.status_original === 'COMPLETED' && l < 0); }; // 0 pode ser escrow ainda não fechado: tenta de novo depois
    const linhas = lote.filter(temLiquido).map(p => { const { status_original, ...base } = p; return { ...base, valor_bruto: brutoShopee(p.valor_itens, p.valor_bruto, porSn[p.pedido_id].cupomVendedor, porSn[p.pedido_id].moedasDesconto), liquido: r2(porSn[p.pedido_id].liquido), taxas: { ...porSn[p.pedido_id], ...(status_original === 'COMPLETED' ? {} : { estimado: true }) } }; });
    if (linhas.length) { await sbUpsert('glr_pedidos', linhas, 'marketplace,conta_id,pedido_id'); linhas.forEach(l => tocar('shopee', shopId, l.criado_em)); n += linhas.length; }
  }
  return n;
}
// ML: líquido recebido do pagamento (/collections). Frete do vendedor = o que
// sobra além da tarifa de venda (mesma conta da tela Financeiro).
// Recebimento do ML inclui o frete que o comprador pagou (o vendedor recebe e paga o envio): o líquido
// DO PRODUTO nunca passa de valor − tarifa de venda; o que sobra é frete repassado, não receita.
const liquidoML = (net, valor, tarifa) => r2(Math.min(net, (parseFloat(valor) || 0) - (parseFloat(tarifa) || 0)));
async function corrigirLiquidoML(contaId, t, cursor) {
  if (cursor.ml_liq_v2) return 0;
  const corr = [];
  for (let off = 0; off < 20000; off += 1000) {
    const rows = await sbSelect('glr_pedidos', `marketplace=eq.ml&conta_id=eq.${contaId}&liquido=not.is.null&criado_em=gte.${desdeTaxas(t)}&select=marketplace,conta_id,pedido_id,criado_em,situacao,valor_bruto,liquido,tar:taxas->>tarifa_venda&order=pedido_id&limit=1000&offset=${off}`);
    for (const r of rows) { const l = liquidoML(r.liquido, r.valor_bruto, r.tar); if (l < parseFloat(r.liquido) - 0.009) corr.push({ marketplace: 'ml', conta_id: r.conta_id, pedido_id: r.pedido_id, criado_em: r.criado_em, situacao: r.situacao, valor_bruto: r.valor_bruto, liquido: l }); }
    if (rows.length < 1000) break;
  }
  for (let i = 0; i < corr.length; i += 500) await sbUpsert('glr_pedidos', corr.slice(i, i + 500), 'marketplace,conta_id,pedido_id');
  corr.forEach(l => tocar('ml', contaId, l.criado_em));
  cursor.ml_liq_v2 = true;
  return corr.length;
}
// Pedidos já gravados com só o 1º pagamento: frete calculado alto demais (> 40% da venda).
// Confere no ML, soma todos os pagamentos e regrava líquido e frete. Marca os conferidos (taxas.pag_ok).
async function corrigirPagamentosMultiplosML(apiKey, contaId, t, prazo) {
  const alvo = [];
  for (let off = 0; off < 20000 && alvo.length < 40; off += 1000) {
    const pg = await sbSelect('glr_pedidos', `marketplace=eq.ml&conta_id=eq.${contaId}&situacao=eq.valido&liquido=not.is.null&criado_em=gte.${desdeTaxas(t)}&taxas->>pag_ok=is.null&taxas->>ml_frete_conciliado=is.null&order=criado_em.desc&limit=1000&offset=${off}&select=marketplace,conta_id,pedido_id,criado_em,situacao,valor_bruto,liquido,frete,taxas`);
    alvo.push(...pg.filter(p => (parseFloat(p.frete) || 0) > (parseFloat(p.valor_bruto) || 0) * 0.4));
    if (pg.length < 1000) break;
  }
  alvo.splice(40);
  const linhas = [];
  let falhas = 0;
  for (const p of alvo) {
    if (Date.now() > prazo || falhas >= 3) break;
    try {
      const r = await mcpCall(apiKey, 'raw', { method: 'GET', path: `/orders/${p.pedido_id}`, meliUserId: contaId });
      const o = r.data || r;
      const ids = pagamentosAprovadosML(o);
      const taxas = { ...(p.taxas || {}), pag_ok: true, ...(ids.length > 1 ? { payment_ids: ids } : {}) };
      let liquido = parseFloat(p.liquido), frete = parseFloat(p.frete);
      if (ids.length > 1) {
        const net = await netPagamentosML(apiKey, contaId, ids);
        if (net == null) { falhas++; continue; }
        liquido = liquidoML(net, p.valor_bruto, taxas.tarifa_venda);
        frete = r2(Math.max(0, p.valor_bruto - net - (parseFloat(taxas.tarifa_venda) || 0)));
      }
      linhas.push({ marketplace: 'ml', conta_id: p.conta_id, pedido_id: p.pedido_id, criado_em: p.criado_em, situacao: p.situacao, valor_bruto: p.valor_bruto, liquido, frete, taxas });
    } catch (e) { falhas++; }
  }
  if (linhas.length) { await sbUpsert('glr_pedidos', linhas, 'marketplace,conta_id,pedido_id'); linhas.forEach(l => tocar('ml', contaId, l.criado_em)); }
  return linhas.length;
}
async function enriquecerTaxasML(apiKey, contaId, t, prazo, cursor = {}) {
  await corrigirLiquidoML(contaId, t, cursor).catch(e => console.warn('[sync-dados] corrigir líquido ML', contaId, e.message));
  await corrigirPagamentosMultiplosML(apiKey, contaId, t, prazo).catch(e => console.warn('[sync-dados] pagamentos múltiplos ML', contaId, e.message));
  let consultasFrete = 0; // evita sobrecarregar a integração por conta e rodada
  const pend = await sbSelect('glr_pedidos', `marketplace=eq.ml&conta_id=eq.${contaId}&situacao=eq.valido&status_original=eq.paid&liquido=is.null&criado_em=gte.${desdeTaxas(t)}&order=criado_em.desc&limit=80&select=marketplace,conta_id,pedido_id,criado_em,situacao,valor_bruto,taxas`);
  const linhas = [];
  let falhas = 0;
  for (const p of pend) {
    if (Date.now() > prazo || falhas >= 3) break;
    const ids = Array.isArray(p.taxas?.payment_ids) && p.taxas.payment_ids.length ? p.taxas.payment_ids : (p.taxas?.payment_id ? [p.taxas.payment_id] : []);
    if (!ids.length) continue;
    try {
      const det = await detalhePagamentosML(apiKey, contaId, ids);
      let net = det ? det.net : null;
      if (net != null && net <= 0) {
        // pagamento guardado foi recusado/cancelado: relê o pedido e usa o(s) aprovado(s)
        const r = await mcpCall(apiKey, 'raw', { method: 'GET', path: `/orders/${p.pedido_id}`, meliUserId: contaId });
        const o = r?.data?.order || r?.data || r?.order || r;
        const aprovados = o && String(o.id) === String(p.pedido_id) ? pagamentosAprovadosML(o) : [];
        if (!aprovados.length || aprovados.every(id => ids.map(String).includes(String(id)))) continue;
        net = await netPagamentosML(apiKey, contaId, aprovados);
        p.taxas = { ...(p.taxas || {}), payment_id: aprovados[0], ...(aprovados.length > 1 ? { payment_ids: aprovados } : {}) };
        if (aprovados.length < 2) delete p.taxas.payment_ids;
      }
      if (net == null || net <= 0) continue;
      const conferido = await conferirFreteCompartilhado(p, net, path => {
        if (consultasFrete >= 24 || Date.now() > prazo) throw new Error('Orçamento de leitura de frete esgotado');
        consultasFrete++;
        return mcpCall(apiKey, 'raw', { method: 'GET', path, meliUserId: contaId });
      }).catch(() => null);
      // Cupom do vendedor e parcelamento do recebimento (mesmo pagamento lido acima). O cupom
      // sai do frete e fica em linha própria, como no "Informações da venda" do ML.
      const extras = {};
      let cupom = 0;
      if (det && net === det.net && !conferido) {
        const freteBruto = r2(Math.max(0, p.valor_bruto - net - (parseFloat(p.taxas?.tarifa_venda) || 0)));
        if (det.cupom > 0 && det.cupom <= freteBruto + 0.01) { cupom = det.cupom; extras.ml_cupom_vendedor = det.cupom; }
        if (det.parcelamento > 0) extras.ml_parcelamento = det.parcelamento;
        // bonificação da tarifa: só nos pedidos com desconto de campanha (uma leitura a mais)
        if (p.taxas?.ml_desconto && consultasFrete < 24) {
          consultasFrete++;
          const d = await mcpCall(apiKey, 'raw', { method: 'GET', path: `/orders/${p.pedido_id}/discounts`, meliUserId: contaId }).then(descontosML).catch(() => null);
          if (d?.bonificacao > 0) extras.ml_bonificacao_tarifa = d.bonificacao;
        }
      }
      linhas.push({ marketplace: 'ml', conta_id: p.conta_id, pedido_id: p.pedido_id, criado_em: p.criado_em, situacao: p.situacao, valor_bruto: p.valor_bruto,
        liquido: conferido?.liquido ?? liquidoML(net, p.valor_bruto, p.taxas?.tarifa_venda),
        frete: conferido?.frete ?? r2(Math.max(0, p.valor_bruto - net - (parseFloat(p.taxas?.tarifa_venda) || 0) - cupom)),
        taxas: conferido ? { ...p.taxas, ml_frete_conciliado: conferido.comprovacao } : { ...(p.taxas || {}), ...extras },
      });
    } catch (e) { falhas++; }
  }
  if (linhas.length) { await sbUpsert('glr_pedidos', linhas, 'marketplace,conta_id,pedido_id'); linhas.forEach(l => tocar('ml', contaId, l.criado_em)); }
  const frete = await conferirFreteCompradorML(apiKey, contaId, t, prazo).catch(e => { console.warn('[sync-dados] frete do comprador ML', contaId, e.message); return null; });
  await ratearFretePorVendaML(apiKey, contaId, t, prazo).catch(e => console.warn('[sync-dados] rateio de frete ML', contaId, e.message));
  // pedidos conferidos contam como trabalho feito: com fila, as taxas rodam de novo na
  // próxima rodada em vez de esperar 2 h
  return linhas.length + (frete?.conferidos || 0);
}
// Frete pago pelo comprador fora do pedido: o recebimento do produto vem com o envio
// inteiro descontado e o frete aparecia maior do que o vendedor paga. Confere os pedidos
// com frete no endpoint de custos do envio (mais novos primeiro, poucas consultas por
// rodada) e marca cada um como conferido (taxas.ml_custos) para não reler.
async function conferirFreteCompradorML(apiKey, contaId, t, prazo, limiteConsultas = 30) {
  // Antigos: só abaixo de R$ 79 (onde o comprador paga o envio), para não gastar a
  // integração; dos últimos 15 dias, todos com frete.
  const recente = encodeURIComponent(new Date((t - 15 * DIA) * SEG).toISOString());
  let rows = await sbSelect('glr_pedidos', `marketplace=eq.ml&conta_id=eq.${contaId}&situacao=eq.valido&liquido=not.is.null&frete=gt.0&criado_em=gte.${desdeTaxas(t)}&and=(or(valor_bruto.lt.79,criado_em.gte.${recente},taxas->>ml_custos.eq.nao_fechou),or(taxas->>ml_custos.is.null,taxas->>ml_custos.eq.nao_fechou))&taxas->>ml_frete_conciliado=is.null&order=criado_em.desc,pedido_id&limit=300&select=marketplace,conta_id,pedido_id,criado_em,situacao,valor_bruto,liquido,frete,taxas`);
  // lista cortada: tira o último segundo, que pode ter só parte de uma venda
  if (rows.length === 300) { const ult = String(rows[rows.length - 1].criado_em).slice(0, 19); rows = rows.filter(p => String(p.criado_em).slice(0, 19) !== ult); }
  // unidade = o grupo do rateio (frete já repartido entre pedidos), o carrinho ou o pedido
  const unidades = new Map();
  for (const p of rows) {
    const tx = p.taxas || {};
    const k = tx.ml_frete_rateado?.grupo ? 'r' + tx.ml_frete_rateado.grupo : tx.pack_id ? 'k' + tx.pack_id : 'p' + p.pedido_id;
    if (!unidades.has(k)) unidades.set(k, []);
    unidades.get(k).push(p);
  }
  const ler = path => mcpCall(apiKey, 'raw', { method: 'GET', path, meliUserId: contaId });
  const linhas = [];
  let consultas = 0;
  for (const membros of unidades.values()) {
    if (Date.now() > prazo || consultas >= limiteConsultas) break;
    try {
      // envio de cada pedido: gravado na leitura do pedido; nos antigos, relê o pedido
      for (const p of membros) {
        if (/^\d{1,20}$/.test(String(p.taxas?.ml_envio_id || ''))) continue;
        consultas++;
        const raw = await ler('/orders/' + p.pedido_id);
        const o = raw?.data?.order || raw?.data || raw?.order || raw;
        if (!o || String(o.id) !== String(p.pedido_id) || !/^\d{1,20}$/.test(String(o.shipping?.id || ''))) throw new Error('sem envio');
        p.taxas = { ...(p.taxas || {}), ml_envio_id: String(o.shipping.id) };
      }
      const envios = [...new Set(membros.map(p => p.taxas.ml_envio_id))];
      const custos = [];
      for (const e of envios) {
        consultas++;
        const c = await ler('/shipments/' + e + '/costs');
        custos.push(c?.data?.costs || c?.data || c?.costs || c);
      }
      let r = abaterFreteComprador(membros, custos, contaId);
      // não fechou: o cupom do vendedor também sai do recebimento; confere e tenta de novo.
      // Ainda sem fechar: 'nao_fechou2' (não relê mais)
      if (r?.status === 'nao_fechou') {
        // cupom do vendedor (e bonificação da tarifa) do pedido: o cupom sai do recebimento
        // junto com o frete. Lido uma vez só (pedido com cupom já gravado não relê).
        if (!membros.some(p => p.taxas?.ml_cupom_vendedor != null)) {
          const cupons = {}, bonus = {};
          let cupom = 0;
          for (const p of membros) {
            consultas++;
            // pedido sem desconto: o ML responde 404 (= nenhum cupom)
            const d = descontosML(await ler('/orders/' + p.pedido_id + '/discounts').catch(e => {
              if (e?.status === 404 || /404|not[_ ]found/i.test(String(e?.message || e))) return {};
              throw e;
            }));
            cupons[p.pedido_id] = d.cupom; cupom += d.cupom;
            if (d.bonificacao > 0) bonus[p.pedido_id] = d.bonificacao;
          }
          if (cupom > 0) r = abaterFreteComprador(membros, custos, contaId, cupons);
          r?.linhas.forEach(l => { if (bonus[l.pedido_id]) l.taxas.ml_bonificacao_tarifa = bonus[l.pedido_id]; });
          // pedido acertado agora: traz também a taxa de parcelamento do recebimento (entra e sai)
          if (cupom > 0 && r && r.status !== 'nao_fechou') for (const l of r.linhas) {
            const ids = Array.isArray(l.taxas.payment_ids) && l.taxas.payment_ids.length ? l.taxas.payment_ids : (l.taxas.payment_id ? [l.taxas.payment_id] : []);
            if (!ids.length || consultas >= limiteConsultas + 10) continue;
            consultas += ids.length;
            const det = await detalhePagamentosML(apiKey, contaId, ids).catch(() => null);
            if (det?.parcelamento > 0) l.taxas.ml_parcelamento = det.parcelamento;
          }
        }
        if (r?.status === 'nao_fechou') r.linhas.forEach(l => { l.taxas.ml_custos = 'nao_fechou2'; });
      }
      if (!r) continue;
      const porId = new Map(membros.map(p => [p.pedido_id, p]));
      for (const l of r.linhas) {
        const p = porId.get(l.pedido_id);
        linhas.push({ marketplace: 'ml', conta_id: p.conta_id, pedido_id: p.pedido_id, criado_em: p.criado_em, situacao: p.situacao, valor_bruto: p.valor_bruto, liquido: l.liquido, frete: l.frete, taxas: l.taxas });
      }
    } catch (e) {
      if (/limite|quota|429/i.test(e.message)) break;
    }
  }
  if (linhas.length) { await sbUpsert('glr_pedidos', linhas, 'marketplace,conta_id,pedido_id'); linhas.forEach(l => tocar('ml', contaId, l.criado_em)); }
  return { corrigidos: linhas.filter(l => l.taxas.ml_custos === 'corrigido').length, conferidos: linhas.length };
}
// Carrinho ou venda dividida em pacotes: o ML tira o envio todo do recebimento de um
// pedido só. Reparte o frete do grupo pelo valor de cada pedido (_ml-rateio-frete).
async function ratearFretePorVendaML(apiKey, contaId, t, prazo, limitePacks = 20) {
  // janela maior que a das taxas: só lê o banco, e assim acerta também as vendas antigas
  const desde = encodeURIComponent(new Date((t - 200 * DIA) * SEG).toISOString());
  const rows = [];
  for (let off = 0; off < 20000; off += 1000) {
    const pg = await sbSelect('glr_pedidos', `marketplace=eq.ml&conta_id=eq.${contaId}&situacao=eq.valido&taxas->>pack_id=not.is.null&criado_em=gte.${desde}&select=marketplace,conta_id,pedido_id,criado_em,situacao,valor_bruto,liquido,frete,taxas&order=pedido_id&limit=1000&offset=${off}`);
    rows.push(...pg);
    if (pg.length < 1000) break;
  }
  if (rows.length < 2) return 0;
  // Venda dividida: cada pedido tem pacote próprio; a venda original vem do /packs.
  const conferidos = new Map();
  let consultas = 0, parar = false;
  for (const bloco of candidatosVendaDividida(rows)) {
    // um bloco (mesmo segundo) é conferido inteiro, para não repartir com parte da venda
    if (parar || Date.now() > prazo || (consultas > 0 && consultas + bloco.length > limitePacks)) break;
    for (const p of bloco) {
      if (!/^\d{1,20}$/.test(String(p.taxas.pack_id))) continue;
      consultas++;
      try {
        const pack = await mcpCall(apiKey, 'raw', { method: 'GET', path: `/packs/${p.taxas.pack_id}`, meliUserId: contaId });
        const grupo = grupoDoPack(pack, p.pedido_id, p.taxas.pack_id);
        if (grupo) { p.taxas = { ...p.taxas, ml_grupo_frete: grupo }; conferidos.set(p.pedido_id, p); }
      } catch (e) { if (/limite|quota|429/i.test(e.message)) { parar = true; break; } }
    }
  }
  const porId = new Map(rows.map(p => [p.pedido_id, p]));
  const mudou = new Map(ratearFreteML(rows).map(m => [m.pedido_id, m]));
  const linhas = [];
  for (const id of new Set([...conferidos.keys(), ...mudou.keys()])) {
    const p = porId.get(id), m = mudou.get(id);
    linhas.push({ marketplace: 'ml', conta_id: p.conta_id, pedido_id: p.pedido_id, criado_em: p.criado_em, situacao: p.situacao, valor_bruto: p.valor_bruto,
      liquido: m ? m.liquido : p.liquido, frete: m ? m.frete : p.frete, taxas: m ? m.taxas : p.taxas });
  }
  if (linhas.length) { await sbUpsert('glr_pedidos', linhas, 'marketplace,conta_id,pedido_id'); [...mudou.keys()].forEach(id => tocar('ml', contaId, porId.get(id).criado_em)); }
  return mudou.size;
}

// ── Resumo diário por loja (fica no próprio glr_sync_estado, recurso
//    "resumo"): o Dashboard lê isso em vez de buscar pedido a pedido. ──
const DIAS_RESUMO = 100;
async function atualizarResumo(mkt, conta, resumoAtual, t, extras = []) {
  // sem o estado anterior (leitura falhou/cortada) relê do banco — recomeçar do zero apagava os dias antigos
  if (!resumoAtual) resumoAtual = (await sbSelect('glr_sync_estado', `marketplace=eq.${mkt}&conta_id=eq.${conta}&recurso=eq.resumo&select=cursor`))[0] || null;
  const dias = { ...(resumoAtual?.cursor?.dias || {}) };
  const hoje = dataBR(t), ontem = dataBR(t - DIA);
  const tocados = new Set([...(TOCADOS.get(`${mkt}:${conta}`) || []), hoje, ontem, ...extras]); // extras: dias que o Agente Saúde da API viu divergir
  const corte = dataBR(t - DIAS_RESUMO * DIA);
  for (const dia of [...tocados].filter(d => d >= corte).sort().slice(-(DIAS_RESUMO + 2))) {
    const de = new Date(`${dia}T00:00:00-03:00`).toISOString();
    const ate = new Date(new Date(`${dia}T00:00:00-03:00`).getTime() + DIA * SEG).toISOString();
    const rows = [];
    for (let off = 0; off < 20000; off += 1000) {
      const pg = await sbSelect('glr_pedidos', `marketplace=eq.${mkt}&conta_id=eq.${conta}&criado_em=gte.${encodeURIComponent(de)}&criado_em=lt.${encodeURIComponent(ate)}&select=situacao,status_original,valor_bruto,liquido,itens&limit=1000&offset=${off}`);
      rows.push(...pg);
      if (pg.length < 1000) break;
    }
    const v = rows.filter(statusPedido.valido); // sem cancelado, reembolsado/devolvido ou em aberto
    const soma = (rs, f) => r2(rs.reduce((s, r) => s + f(r), 0));
    const comLiq = v.filter(r => r.liquido != null);
    const res = {
      pedidos: v.length, faturamento: soma(v, r => parseFloat(r.valor_bruto) || 0),
      unidades: v.reduce((s, r) => s + (r.itens || []).reduce((a, i) => a + (parseInt(i.qtd) || 1), 0), 0),
      cancelados: rows.filter(r => r.situacao === 'cancelado').length, valor_cancelado: soma(rows.filter(r => r.situacao === 'cancelado'), r => parseFloat(r.valor_bruto) || 0),
      devolvidos: rows.filter(r => r.situacao === 'devolvido' || r.situacao === 'reembolsado').length, valor_devolvido: soma(rows.filter(r => r.situacao === 'devolvido' || r.situacao === 'reembolsado'), r => parseFloat(r.valor_bruto) || 0),
      liquido: soma(comLiq, r => parseFloat(r.liquido) || 0), com_liquido: comLiq.length,
    };
    if (rows.length) dias[dia] = { ...(dias[dia] || {}), ...res }; else if (dias[dia]) Object.assign(dias[dia], res);
  }
  // ADS do dia (já com GMV Max na Shopee) entra no mesmo resumo — TACOS sem consulta extra.
  const ads = await sbSelect('glr_ads_diario', `marketplace=eq.${mkt}&conta_id=eq.${conta}&data=gte.${corte}&select=data,gasto,gmv_ads&limit=200`).catch(() => null);
  if (ads) {
    const porDia = Object.fromEntries(ads.map(a => [a.data, a]));
    for (const d of new Set([...Object.keys(dias), ...Object.keys(porDia)])) {
      const a = porDia[d];
      if (!dias[d]) { if (!a || !(parseFloat(a.gasto) > 0)) continue; dias[d] = { pedidos: 0, faturamento: 0, unidades: 0, cancelados: 0, valor_cancelado: 0, devolvidos: 0, valor_devolvido: 0, liquido: 0, com_liquido: 0 }; }
      dias[d].ads = a ? r2(a.gasto) : 0;
      dias[d].ads_gmv = a ? r2(a.gmv_ads) : 0;
    }
  }
  for (const d of Object.keys(dias)) if (d < corte) delete dias[d];
  await salvarEstado(mkt, conta, 'resumo', { ultimo_sucesso: new Date().toISOString(), ultimo_erro: null, cursor: { dias }, registros: Object.keys(dias).length });
}

// ── O que muda entre marketplaces fica aqui; o resto do motor é igual ──
// ── Oportunidades de ADS (1x por dia por loja) ─────────────────────────────
// Quais produtos estão no ADS e quais VENDEM FORA dele (últimos 30 dias da
// base). A aba Vendas → Oportunidades lê daqui na hora (sem botão) e os
// agentes usam o mesmo dado. ML: anúncio ativo em campanha de Product Ads +
// visitas de 30 dias dos candidatos. Shopee: produto em campanha individual
// ativa; se o GMV Max da Loja está ligado, o resto entra só por ele.
const DIAS_OPORT = 30;
async function atualizarOportunidades(apiKey, mkt, id, estAds, t, prazo) {
  const emAds = {};      // item_id → campaign_id
  const campanhas = {};  // campaign_id → nome
  if (mkt === 'shopee') {
    const r = await comRetry(() => mcpCall(apiKey, 'shopee_ads_campaigns', { shopId: id }));
    const ids = (r.data?.response?.campaign_list || r.response?.campaign_list || []).map(c => c.campaign_id);
    const lotes = [];
    for (let i = 0; i < ids.length; i += 20) lotes.push(ids.slice(i, i + 20));
    for (let i = 0; i < lotes.length; i += 5) {
      if (Date.now() > prazo) return null; // não terminou: tenta na próxima rodada
      await Promise.all(lotes.slice(i, i + 5).map(async lote => {
        const rs = await comRetry(() => mcpCall(apiKey, 'shopee_ads_campaign_settings', { shopId: id, campaign_id_list: lote.join(',') }));
        for (const c of (rs.data?.response?.campaign_list || rs.response?.campaign_list || [])) {
          const ci = c.common_info || {};
          if (String(ci.campaign_status || '').toLowerCase() !== 'ongoing') continue;
          campanhas[c.campaign_id] = String(ci.ad_name || c.campaign_id).slice(0, 70);
          for (const it of (ci.item_id_list || [])) emAds[String(it)] = c.campaign_id;
        }
      }));
    }
  } else {
    let camps = [];
    try {
      for (let off = 0; off < 500; off += 50) {
        const r = await comRetry(() => mcpCall(apiKey, 'ml_ads_campaigns', { meliUserId: id, limit: 50, offset: off, status: 'ALL' }));
        const d = r.data || r, res = d.results || [];
        camps.push(...res);
        if (res.length < 50 || off + 50 >= (parseInt(d.paging?.total) || 0)) break;
      }
    } catch (e) {
      if (!/anunciante|advertiser|product ads|not found|no encontr|não encontr|404/i.test(e.message)) throw e;
      camps = []; // conta sem Product Ads: tudo está fora do ADS
    }
    const ate = dataBR(t), de = dataBR(t - 7 * DIA);
    for (const c of camps.filter(c => String(c.status).toLowerCase() === 'active')) {
      if (Date.now() > prazo) return null;
      campanhas[c.id] = String(c.name || c.id).trim().slice(0, 70);
      for (let off = 0; off < 1000; off += 100) {
        const r = await comRetry(() => mcpCall(apiKey, 'ml_ads_items', { meliUserId: id, campaign_id: String(c.id), date_from: de, date_to: ate, limit: 100, offset: off }));
        const d = r.data || r, res = d.results || [];
        for (const a of res) if (a.status === 'active') emAds[String(a.item_id)] = c.id;
        if (res.length < 100 || off + 100 >= (parseInt(d.paging?.total) || 0)) break;
      }
    }
  }
  // Vendas dos últimos 30 dias por produto (base)
  const desde = new Date((t - DIAS_OPORT * DIA) * SEG).toISOString();
  const vendas = new Map();
  for (let off = 0; off < 50000; off += 1000) {
    const rows = await sbSelect('glr_pedidos', `marketplace=eq.${mkt}&conta_id=eq.${encodeURIComponent(id)}&situacao=eq.valido&criado_em=gte.${encodeURIComponent(desde)}&select=itens&limit=1000&offset=${off}`);
    for (const p of rows) for (const it of (p.itens || [])) {
      if (!it.item_id) continue;
      const k = String(it.item_id), q = parseInt(it.qtd) || 1;
      const v = vendas.get(k) || { item_id: k, nome: String(it.nome || k).slice(0, 90), un: 0, rs: 0 };
      v.un += q; v.rs += (parseFloat(it.preco) || 0) * q;
      vendas.set(k, v);
    }
    if (rows.length < 1000) break;
  }
  const candidatos = [...vendas.values()].filter(v => !emAds[v.item_id] && v.un >= 2).sort((a, b) => b.rs - a.rs).slice(0, 40).map(v => ({ ...v, rs: r2(v.rs) }));
  // ML: visitas dos últimos 30 dias dos candidatos (1 chamada por anúncio)
  if (mkt === 'ml') {
    for (let i = 0; i < Math.min(30, candidatos.length); i += 5) {
      if (Date.now() > prazo) break;
      await Promise.all(candidatos.slice(i, i + 5).map(async v => {
        try {
          const r = await mcpCall(apiKey, 'raw', { method: 'GET', path: `/items/${v.item_id}/visits/time_window?last=${DIAS_OPORT}&unit=day`, meliUserId: id });
          const tv = parseInt((r.data || r).total_visits);
          if (!isNaN(tv)) v.visitas = tv;
        } catch (e) {}
      }));
    }
  }
  const vendidosEmAds = [...vendas.values()].filter(v => emAds[v.item_id]);
  return {
    dia: dataBR(t), gmv_loja: mkt === 'shopee' ? !!estAds?.cursor?.tem_gmv_max : null,
    n_campanhas: Object.keys(campanhas).length, n_em_ads: Object.keys(emAds).length,
    vendidos_30d: vendas.size, vendidos_em_ads: vendidosEmAds.length,
    rs_fora_ads: r2(candidatos.reduce((s, v) => s + v.rs, 0)),
    candidatos,
  };
}

// ── TikTok Shop: a busca já devolve o pedido inteiro (itens e pagamento) ──
//    valor = produtos − desconto do vendedor (o subsídio da plataforma é do
//    vendedor; frete do comprador fora — mesma regra de Shopee/ML).
//    UNPAID não entra; CANCELLED = cancelado.
function mapearPedidoTikTok(openId, o) {
  const pg = o.payment || {};
  const grupos = new Map();
  for (const li of (o.line_items || [])) { // a TikTok repete a linha por unidade
    const k = li.sku_id || li.product_id || li.id;
    const g = grupos.get(k) || { item_id: String(li.product_id || ''), sku: li.seller_sku || '', nome: li.product_name || '—', variacao: li.sku_name || '', ...(li.sku_id ? { variacao_id: String(li.sku_id) } : {}), qtd: 0, preco: r2((parseFloat(li.original_price) || 0) - (parseFloat(li.seller_discount) || 0)), imagem: li.sku_image || '' };
    g.qtd++; grupos.set(k, g);
  }
  const itens = [...grupos.values()];
  const somaItens = r2(itens.reduce((s, i) => s + i.preco * i.qtd, 0));
  // Faturamento bruto = produtos − desconto do vendedor − cupom/desconto pago pela TikTok (decisão do dono, 01/12/2026:
  // o mesmo critério do Gestor Seller). valor_itens guarda o valor antes do desconto da TikTok, que é a base do repasse.
  const valor = pg.original_total_product_price != null
    ? r2((parseFloat(pg.original_total_product_price) || 0) - (parseFloat(pg.seller_discount) || 0) - (parseFloat(pg.platform_discount) || 0))
    : r2(somaItens - (o.line_items || []).reduce((s, li) => s + (parseFloat(li.platform_discount) || 0), 0));
  const status = String(o.status || '').toUpperCase();
  return {
    marketplace: 'tiktok', conta_id: String(openId), pedido_id: String(o.id),
    criado_em: isoDeUnix(o.create_time), atualizado_mkt: o.update_time ? isoDeUnix(o.update_time) : null,
    status_original: o.status || '', situacao: statusPedido.situacaoBase(status === 'CANCELLED' ? 'cancelado' : 'valido', o.status),
    valor_bruto: Math.max(0, valor), valor_itens: somaItens, frete: null, uf: uf.ufTikTok(o),
    // líquido e taxas NÃO vão aqui: vêm do acerto (enriquecerTaxasTikTok) e não podem ser apagados a cada atualização
    itens, sincronizado_em: new Date().toISOString(),
  };
}
async function gravarPedidosTikTok(apiKey, openId, filtro, prazo) {
  let n = 0, token = null;
  for (let pag = 0; pag < 300; pag++) {
    if (prazo && Date.now() > prazo) return { n, completo: false };
    const r = await comRetry(() => mcpCall(apiKey, 'tiktok_search_orders', { open_id: openId, page_size: 100, ...filtro, ...(token ? { page_token: token } : {}) }));
    const d = r.data?.orders ? r.data : r;
    const orders = d.orders || [];
    const linhas = orders.filter(o => o && o.id && o.create_time && String(o.status || '').toUpperCase() !== 'UNPAID').map(o => mapearPedidoTikTok(openId, o));
    if (linhas.length) {
      await manterUf('tiktok', openId, linhas);
      await sbUpsert('glr_pedidos', [...new Map(linhas.map(l => [l.pedido_id, l])).values()], 'marketplace,conta_id,pedido_id');
      linhas.forEach(l => tocar('tiktok', openId, l.criado_em));
    }
    n += linhas.length;
    token = d.next_page_token;
    if (!token || !orders.length) break;
  }
  return { n, completo: true };
}

// ── Amazon: a lista traz número, status, total e data; os itens (SKU, nome,
//    preço) vêm de amazon_get_order_items — buscados uma vez por pedido (a
//    Amazon limita as chamadas, então no máx. AMAZON_ITENS_POR_RODADA por loja).
//    valor = soma dos itens (sem frete); sem itens ainda, o total do pedido.
//    Pending (não pago) não entra; Canceled = cancelado.
const AMAZON_ITENS_POR_RODADA = 25;
// Guia da Tiops: com mais de uma conta Amazon, se a conta não for respeitada a
// API responde 200 com dado de OUTRA loja (falha silenciosa). Confere a conta
// que respondeu (conta_usada / selling_partner_id) antes de gravar qualquer coisa.
function conferirContaAmazon(r, accId) {
  const usada = r?.conta_usada?.amazon_account_id || r?.data?.conta_usada?.amazon_account_id || r?.selling_partner_id || r?.data?.selling_partner_id;
  if (usada && String(usada) !== String(accId)) throw new Error(`Amazon respondeu pela conta ${usada}, esperado ${accId} — nada gravado`);
  return r;
}
async function gravarPedidosAmazon(apiKey, accId, deUnix, ateUnix, prazo) {
  let n = 0, token = null, itensFeitos = 0;
  for (let pag = 0; pag < 100; pag++) {
    if (prazo && Date.now() > prazo) return { n, completo: false };
    const params = token ? { amazon_account_id: accId, next_token: token }
      : { amazon_account_id: accId, created_after: new Date(deUnix * SEG).toISOString(), created_before: new Date(Math.min(ateUnix, agora() - 130) * SEG).toISOString(), limit: 100 };
    const r = conferirContaAmazon(await comRetry(() => mcpCall(apiKey, 'amazon_list_orders', params)), accId);
    const d = r.data?.orders ? r.data : r;
    const orders = (d.orders || []).filter(o => o && o.amazon_order_id && o.purchase_date && !/^pending/i.test(o.status || ''));
    if (orders.length) {
      const ids = orders.map(o => `"${o.amazon_order_id}"`).join(',');
      const existentes = new Map((await sbSelect('glr_pedidos', `marketplace=eq.amazon&conta_id=eq.${encodeURIComponent(accId)}&pedido_id=in.(${encodeURIComponent(ids)})&select=pedido_id,itens,valor_bruto,valor_itens,situacao`)).map(x => [x.pedido_id, x]));
      const linhas = [];
      for (const o of orders) {
        const ant = existentes.get(o.amazon_order_id);
        const cancelado = /cancel/i.test(o.status || '');
        let itens = Array.isArray(ant?.itens) && ant.itens.length ? ant.itens : null;
        if (!itens && !cancelado && itensFeitos < AMAZON_ITENS_POR_RODADA && (!prazo || Date.now() < prazo)) {
          try {
            const ri = conferirContaAmazon(await comRetry(() => mcpCall(apiKey, 'amazon_get_order_items', { amazon_account_id: accId, order_id: o.amazon_order_id }), 2), accId);
            const lista = (ri.data?.items || ri.items || []);
            itens = lista.map(i => { const q = parseInt(i.quantity) || 1; return { item_id: i.asin || '', sku: i.seller_sku || '', nome: i.title || '—', qtd: q, preco: r2((parseFloat(i.price) || 0) / q) }; });
            itensFeitos++;
          } catch (e) { /* tenta de novo na próxima rodada */ }
        }
        const somaItens = itens ? r2(itens.reduce((s, i) => s + i.preco * i.qtd, 0)) : null;
        const valor = somaItens || r2(o.total) || r2(ant?.valor_bruto);
        linhas.push({
          marketplace: 'amazon', conta_id: String(accId), pedido_id: String(o.amazon_order_id),
          criado_em: new Date(o.purchase_date).toISOString(), atualizado_mkt: null,
          // reembolso marcado pelos eventos financeiros continua devolvido
          status_original: o.status || '', situacao: statusPedido.situacaoBase(cancelado ? 'cancelado' : ant?.situacao === 'devolvido' ? 'devolvido' : 'valido', o.status),
          valor_bruto: valor, valor_itens: somaItens, frete: null,
          itens: itens || [], sincronizado_em: new Date().toISOString(),
        });
      }
      await sbUpsert('glr_pedidos', linhas, 'marketplace,conta_id,pedido_id');
      linhas.forEach(l => tocar('amazon', accId, l.criado_em));
      n += linhas.length;
    }
    token = d.next_token;
    if (!token || d.tem_mais === false) break;
  }
  return { n, completo: true };
}

// ── Magalu: o pedido vem inteiro (itens, frete, comissão), valores em centavos ──
//    valor = itens (preço × qtd) − desconto, sem frete; "new" (pagamento não
//    aprovado) não entra; cancelado/não aprovado = cancelado; com devolução = devolvido.
const centavos = o => (parseFloat(o?.value ?? o?.total) || 0) / (parseFloat(o?.normalizer) || 100);
// A lista de pedidos da Magalu pela Tiops também devolve pedidos de OUTROS vendedores
// (Carrefour, loja de porcelana etc. apareceram na Expresso — 31/12/2026). Cada entrega
// traz seller.id = a conta que vendeu: só vale a entrega da própria conta. Pedido sem
// nenhuma entrega da conta não é dela e não entra. Sem seller na resposta, mantém.
const entregasDaConta = (accId, o) => {
  const dels = o?.deliveries || [];
  if (!dels.some(d => d?.seller?.id)) return dels;
  return dels.filter(d => String(d?.seller?.id || '') === String(accId));
};
const pedidoDaConta = (accId, o) => entregasDaConta(accId, o).length > 0;
function mapearPedidoMagalu(accId, o) {
  const dels = entregasDaConta(accId, o);
  const itens = dels.flatMap(d => (d.items || []).map(i => ({
    item_id: i.info?.id || '', sku: i.info?.sku || '', nome: i.info?.name || '—', qtd: parseInt(i.quantity) || 1,
    preco: r2(centavos(i.unit_price)), imagem: i.info?.images?.[0]?.url || '',
  })));
  const somaItens = r2(itens.reduce((s, i) => s + i.preco * i.qtd, 0));
  const valor = r2(Math.max(0, somaItens - centavos(o.amounts?.discount)));
  const comissao = r2(dels.reduce((s, d) => s + centavos(d.amounts?.commission), 0)) || r2(centavos(o.amounts?.commission));
  const st = String(o.status || '').toLowerCase();
  const devolvido = (o.returns || []).length > 0 || dels.some(d => (d.returns || []).length > 0);
  return {
    marketplace: 'magalu', conta_id: String(accId), pedido_id: String(o.code || o.id),
    criado_em: new Date(o.purchased_at || o.created_at).toISOString(), atualizado_mkt: o.updated_at ? new Date(o.updated_at).toISOString() : null,
    status_original: o.status || '', situacao: statusPedido.situacaoBase(/cancel|unapproved/.test(st) ? 'cancelado' : devolvido ? 'devolvido' : 'valido', o.status),
    valor_bruto: valor, valor_itens: somaItens, frete: r2(centavos(o.amounts?.freight)), uf: uf.ufMagalu(o),
    taxas: { tarifa_venda: comissao }, liquido: null, itens, sincronizado_em: new Date().toISOString(),
  };
}
async function gravarPedidosMagalu(apiKey, accId, filtro, prazo) {
  let n = 0, primeiroAnt = null;
  for (let off = 0; off < 20000; off += 50) {
    if (prazo && Date.now() > prazo) return { n, completo: false };
    const q = { magalu_account_id: accId, _limit: 50, _offset: off, ...filtro };
    // Formato PLANO (conta + filtros no mesmo nível). O formato aninhado { magalu_account_id, params }
    // responde 200 mas a Tiops ignora filtros e _offset e devolve sempre os 50 pedidos mais antigos
    // da loja — foi isso que deixou a Magalu sem pedidos de novembro (confirmado em 05/11/2026).
    const r = await comRetry(() => mcpCall(apiKey, 'magalu_list_orders', q));
    const d = r.data?.results ? r.data : r;
    const res = d.results || [];
    // a API às vezes ignora o _offset e devolve sempre a mesma página — sem isto
    // o laço ia até o fim do tempo (16 mil chamadas/dia para 2 lojas, medidor de 28/10)
    const primeiro = res[0] ? String(res[0].code || res[0].id) : null;
    if (off > 0 && primeiro && primeiro === primeiroAnt) break;
    primeiroAnt = primeiro;
    const deFora = res.filter(o => o && (o.code || o.id) && !pedidoDaConta(accId, o));
    if (deFora.length) barrar(deFora.map(o => ({ marketplace: 'magalu', conta_id: String(accId), pedido_id: String(o.code || o.id), motivo: 'outro_vendedor',
      outra_conta: String((o.deliveries || []).find(d => d?.seller?.id)?.seller?.name || (o.deliveries || []).find(d => d?.seller?.id)?.seller?.id || ''), detalhe: { criado_em: o.purchased_at || o.created_at } })));
    const linhas = res.filter(o => o && (o.code || o.id) && (o.purchased_at || o.created_at) && !/^new$|pending/i.test(o.status || '') && pedidoDaConta(accId, o)).map(o => mapearPedidoMagalu(accId, o));
    if (linhas.length) {
      await manterUf('magalu', accId, linhas);
      await sbUpsert('glr_pedidos', [...new Map(linhas.map(l => [l.pedido_id, l])).values()], 'marketplace,conta_id,pedido_id');
      linhas.forEach(l => tocar('magalu', accId, l.criado_em));
    }
    n += linhas.length;
    if (res.length < 50) break;
  }
  return { n, completo: true };
}

// ── Shein: a lista traz só o cabeçalho; item, valor e taxas vêm do detalhe
//    (lote de 20). Uma linha por unidade. Datas da Shein em UTC+8.
//    valor = preço com desconto; líquido = "estimatedIncome" da própria Shein.
//    Reembolsado antes do envio = cancelado; depois (ou recusado/danificado) = devolvido.
const isoShein = s => new Date(String(s).replace(/([+-]\d\d)(\d\d)$/, '$1:$2')).toISOString();
const horaBR = unix => { const d = new Date((unix - 3 * 3600) * SEG); const p = n => String(n).padStart(2, '0'); return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`; };
function mapearPedidoShein(supId, d) {
  const grupos = new Map();
  let comissao = 0, taxa = 0, liquido = 0;
  for (const g of (d.orderGoodsInfoList || [])) {
    const k = g.skuCode || g.sellerSku || g.goodsId;
    const x = grupos.get(k) || { item_id: String(g.skc || g.goodsSn || ''), sku: g.sellerSku || '', nome: g.goodsTitle || '—', qtd: 0, preco: r2(g.sellerCurrencyDiscountPrice ?? g.sellerCurrencyPrice), imagem: g.spuPicURL || '' };
    x.qtd++; grupos.set(k, x);
    comissao += parseFloat(g.commission) || 0; taxa += parseFloat(g.performanceServiceCharge) || 0; liquido += parseFloat(g.estimatedIncome) || 0;
  }
  const itens = [...grupos.values()];
  const valor = r2(itens.reduce((s, i) => s + i.preco * i.qtd, 0));
  const st = parseInt(d.orderStatus);
  const enviado = !!(d.sellerDeliveryTime || d.pickUpTime);
  return {
    marketplace: 'shein', conta_id: String(supId), pedido_id: String(d.orderNo),
    criado_em: isoShein(d.orderTime || d.addTime), atualizado_mkt: d.orderMsgUpdateTime ? isoShein(d.orderMsgUpdateTime) : null,
    status_original: String(d.orderStatus ?? ''), situacao: st === 6 ? (enviado ? 'devolvido' : 'cancelado') : (st === 8 || st === 9) ? 'devolvido' : 'valido',
    valor_bruto: valor, valor_itens: valor, frete: null,
    taxas: { comissao: r2(comissao), taxa_servico: r2(taxa) }, liquido: r2(liquido), itens, sincronizado_em: new Date().toISOString(),
  };
}
async function gravarPedidosShein(apiKey, supId, deUnix, ateUnix, porAtualizacao, prazo) {
  const r = await comRetry(() => mcpCall(apiKey, 'shein_order_list_range', { shein_supplier_id: supId, data_inicio: horaBR(deUnix), data_fim: horaBR(ateUnix), query_type: porAtualizacao ? 2 : 1, query_order_type: 4 }));
  const d = r.data?.pedidos ? r.data : r;
  const nums = [...new Set((d.pedidos || []).map(p => p.orderNo).filter(Boolean))];
  let n = 0;
  for (let i = 0; i < nums.length; i += 20) {
    if (prazo && Date.now() > prazo) return { n, completo: false };
    const rd = await comRetry(() => mcpCall(apiKey, 'shein_order_detail', { shein_supplier_id: supId, orderNoList: nums.slice(i, i + 20) }));
    const info = rd.data?.info || rd.info || [];
    const linhas = info.filter(x => x && x.orderNo && (x.orderTime || x.addTime)).map(x => mapearPedidoShein(supId, x));
    if (linhas.length) {
      await sbUpsert('glr_pedidos', linhas, 'marketplace,conta_id,pedido_id');
      linhas.forEach(l => tocar('shein', supId, l.criado_em));
    }
    n += linhas.length;
  }
  return { n, completo: true };
}

// ── Taxas reais do TikTok: acerto (settlement) por pedido entregue/concluído ──
//    líquido = settlement_amount; comissão = platform_commission; demais = fee − comissão.
async function enriquecerTaxasTikTok(apiKey, openId, t, prazo) {
  const pend = await sbSelect('glr_pedidos', `marketplace=eq.tiktok&conta_id=eq.${openId}&situacao=eq.valido&or=(liquido.is.null,taxas->>versao_tiktok.is.null,taxas->>versao_tiktok.eq.2)&status_original=in.(COMPLETED,DELIVERED)&criado_em=gte.${desdeTaxas(t)}&order=criado_em.asc&limit=60&select=marketplace,conta_id,pedido_id,criado_em,situacao,valor_bruto`);
  const linhas = [];
  for (const p of pend) {
    if (Date.now() > prazo) break;
    try {
      const r = await mcpCall(apiKey, 'tiktok_finance_order_transactions', { open_id: openId, order_id: p.pedido_id });
      const acerto = normalizarAcertoTikTok(r);
      if (!acerto) continue;
      linhas.push({ ...p, ...acerto });
    } catch (e) { /* tenta na próxima rodada */ }
  }
  if (linhas.length) { await sbUpsert('glr_pedidos', linhas, 'marketplace,conta_id,pedido_id'); linhas.forEach(l => tocar('tiktok', openId, l.criado_em)); }
  // TikTok: não transformar média de repasses (com ajustes/reembolsos) em comissão do pedido.
  return linhas.length;
}

// ── Repasse estimado do TikTok para pedido ainda sem acerto (a TikTok só acerta semanas
//    depois da entrega). Lido 1x/hora por loja: 1 ação a cada 100 pedidos não acertados.
//    Vai em taxas.repasse_estimado (líquido continua vazio); o acerto real (enriquecerTaxasTikTok)
//    troca as taxas inteiras e a estimativa some sozinha.
const TIKTOK_ESTIMADO_A_CADA_MS = 60 * 60 * 1000;
async function estimarRepassesTikTok(apiKey, openId, t, prazo, cursor) {
  if (cursor.est_em && Date.now() - cursor.est_em < TIKTOK_ESTIMADO_A_CADA_MS) return null;
  const transacoes = [];
  let token = null, completo = false;
  for (let pag = 0; pag < 30; pag++) {
    if (Date.now() > prazo) break;
    const r = await comRetry(() => mcpCall(apiKey, 'tiktok_raw', { open_id: openId, path: '/finance/202507/orders/unsettled', method: 'GET',
      query: { sort_field: 'order_create_time', page_size: '100', ...(token ? { page_token: token } : {}) } }), 2);
    const d = Array.isArray(r?.transactions) ? r : (r?.data || {});
    const lista = Array.isArray(d.transactions) ? d.transactions : [];
    transacoes.push(...lista);
    token = d.next_page_token;
    if (!token || !lista.length) { completo = true; break; }
  }
  if (!completo) return null; // lista cortada: tenta de novo na próxima rodada (não apaga nada)
  const est = estimativasTikTok(transacoes, new Date().toISOString());
  const pend = await sbSelect('glr_pedidos', `marketplace=eq.tiktok&conta_id=eq.${openId}&situacao=eq.valido&liquido=is.null&criado_em=gte.${desdeTaxas(t)}&order=criado_em.asc&limit=5000&select=marketplace,conta_id,pedido_id,criado_em,situacao,valor_bruto,taxas`);
  const linhas = [];
  for (const p of pend) {
    const e = est.get(String(p.pedido_id));
    const antes = p.taxas?.repasse_estimado;
    if (!e && !antes) continue;
    const { repasse_estimado, ...resto } = p.taxas || {};
    linhas.push({ ...p, taxas: e ? { ...resto, repasse_estimado: e } : (Object.keys(resto).length ? resto : null) });
  }
  if (linhas.length) { await sbUpsert('glr_pedidos', linhas, 'marketplace,conta_id,pedido_id'); linhas.forEach(l => tocar('tiktok', openId, l.criado_em)); }
  cursor.est_em = Date.now();
  return linhas.length;
}

// ── Taxas reais da Amazon: eventos financeiros por data de lançamento (janelas
//    de 7 dias, cursor fin_ate). Venda → líquido e comissão; reembolso → devolvido.
async function enriquecerTaxasAmazon(apiKey, accId, t, prazo, cursor) {
  // v2 (19/10/2026): passa a descontar o frete da etiqueta (MFNPostageFee) e a
  // gravar o ADS (cobranças de Product Ads) — relê os 90 dias uma vez
  if (!cursor.fin_v2) { delete cursor.fin_ate; cursor.fin_v2 = 1; }
  let feitos = 0;
  while (Date.now() < prazo) {
    // janelas de 7 dias começando à meia-noite (Brasília): os dias do ADS ficam inteiros
    const de = inicioDiaUnix(Math.max(cursor.fin_ate ? cursor.fin_ate - 2 * DIA : t - DIAS_HISTORICO * DIA, t - DIAS_HISTORICO * DIA));
    const ate = Math.min(de + 7 * DIA, t - 300);
    if (ate <= de) break;
    const vendas = new Map(), envio = new Map(), devolvidos = new Set(), ads = new Map();
    let token = null, completo = true;
    for (let pag = 0; pag < 50; pag++) {
      if (Date.now() > prazo) { completo = false; break; }
      const params = token ? { amazon_account_id: accId, next_token: token } : { amazon_account_id: accId, posted_after: new Date(de * SEG).toISOString(), posted_before: new Date(ate * SEG).toISOString(), max_results: 100 };
      const r = conferirContaAmazon(await comRetry(() => mcpCall(apiKey, 'amazon_list_financial_events', params), 2), accId);
      const d = r.data?.vendas ? r.data : r;
      for (const v of (d.vendas || [])) {
        const x = vendas.get(v.order_id) || { liq: 0, comissao: 0, outras: 0 };
        x.liq += parseFloat(v.liquido) || 0;
        for (const it of (v.itens || [])) for (const [k, val] of Object.entries(it.taxas || {})) { if (k === 'Commission') x.comissao -= parseFloat(val) || 0; else x.outras -= parseFloat(val) || 0; }
        for (const [, val] of Object.entries(v.taxas_pedido || {})) x.outras -= parseFloat(val) || 0;
        vendas.set(v.order_id, x);
      }
      // frete da etiqueta e outras taxas de serviço por pedido (envio próprio)
      for (const v of (d.taxas_servico || [])) {
        if (!v.order_id) continue;
        const soma = Object.values(v.taxas || {}).reduce((s, x) => s - (parseFloat(x) || 0), 0);
        if (soma) envio.set(v.order_id, (envio.get(v.order_id) || 0) + soma);
      }
      for (const v of (d.reembolsos || [])) devolvidos.add(v.order_id);
      // ADS: cobrança de Product Ads, no dia do lançamento
      for (const v of (d.publicidade || [])) {
        const dia = dataBR(Math.floor(Date.parse(v.posted) / SEG));
        ads.set(dia, (ads.get(dia) || 0) - (parseFloat(v.valor) || 0));
      }
      token = d.next_token;
      if (!token) break;
    }
    const ids = [...new Set([...vendas.keys(), ...envio.keys(), ...devolvidos])];
    for (let i = 0; i < ids.length; i += 50) {
      const lista = ids.slice(i, i + 50).map(id => `"${id}"`).join(',');
      const rows = await sbSelect('glr_pedidos', `marketplace=eq.amazon&conta_id=eq.${encodeURIComponent(accId)}&pedido_id=in.(${encodeURIComponent(lista)})&select=marketplace,conta_id,pedido_id,criado_em,situacao,valor_bruto,liquido,taxas`);
      // líquido = líquido da venda − frete da etiqueta (cada parte pode chegar numa janela diferente)
      const comLiq = rows.filter(r => vendas.has(r.pedido_id) || envio.has(r.pedido_id)).map(r => {
        const tx = r.taxas || {}, x = vendas.get(r.pedido_id);
        const liqVenda = x ? x.liq : (tx.liq_venda != null ? tx.liq_venda : (r.liquido != null ? parseFloat(r.liquido) + (parseFloat(tx.envio) || 0) : null));
        const env = envio.has(r.pedido_id) ? envio.get(r.pedido_id) : (parseFloat(tx.envio) || 0);
        const taxas = { comissao: r2(x ? x.comissao : tx.comissao), taxa_servico: r2(x ? x.outras : tx.taxa_servico), envio: r2(env), ...(liqVenda != null ? { liq_venda: r2(liqVenda) } : {}) };
        if (liqVenda == null && tx.tarifa_venda != null) Object.assign(taxas, { tarifa_venda: tx.tarifa_venda, estimado: tx.estimado, taxa_media: tx.taxa_media });
        const { taxas: _t, liquido: _l, ...base } = r;
        return { ...base, liquido: liqVenda != null ? r2(liqVenda - env) : null, taxas };
      });
      if (comLiq.length) await sbUpsert('glr_pedidos', comLiq, 'marketplace,conta_id,pedido_id');
      const dev = rows.filter(r => devolvidos.has(r.pedido_id) && r.situacao === 'valido').map(r => ({ marketplace: r.marketplace, conta_id: r.conta_id, pedido_id: r.pedido_id, criado_em: r.criado_em, situacao: 'devolvido', valor_bruto: r.valor_bruto }));
      if (dev.length) await sbUpsert('glr_pedidos', dev, 'marketplace,conta_id,pedido_id');
      [...comLiq, ...dev].forEach(l => tocar('amazon', accId, l.criado_em));
      feitos += comLiq.length + dev.length;
    }
    if (!completo) break;
    // ADS por dia: só dias inteiros dentro da janela (o de hoje fecha na próxima)
    const linhasAds = [];
    for (let u = de; u + DIA <= ate; u += DIA) {
      const dia = dataBR(u);
      linhasAds.push({ marketplace: 'amazon', conta_id: String(accId), data: dia, gasto: r2(ads.get(dia) || 0), gmv_ads: 0, pedidos_ads: 0, impressoes: 0, cliques: 0, sincronizado_em: new Date().toISOString() });
    }
    if (linhasAds.length) await sbUpsert('glr_ads_diario', linhasAds, 'marketplace,conta_id,data');
    cursor.fin_ate = ate;
    if (ate >= t - 300) {
      // em dia: o ADS da Amazon cobre os últimos 90 dias (cobranças de Product Ads)
      await salvarEstado('amazon', accId, 'ads', { ultimo_sucesso: new Date().toISOString(), ultimo_erro: null, registros: 0, cursor: { hist_ate: inicioDiaUnix(t) - DIAS_HISTORICO * DIA, fonte: 'cobrancas_product_ads' } }).catch(() => {});
      break;
    }
  }
  await estimarTaxas('amazon', accId, t);
  return feitos;
}

// Pedido ainda não acertado: taxa ESTIMADA pela média real da própria conta
// (últimos 60 dias acertados) — grava taxas.tarifa_venda, as telas usam como
// líquido = valor − tarifa até chegar o valor real.
async function estimarTaxas(mkt, conta, t) {
  const c = encodeURIComponent(conta);
  const desde = encodeURIComponent(new Date((t - 60 * DIA) * SEG).toISOString());
  const ok = await sbSelect('glr_pedidos', `marketplace=eq.${mkt}&conta_id=eq.${c}&situacao=eq.valido&liquido=not.is.null&criado_em=gte.${desde}&select=valor_bruto,liquido&limit=500`);
  const sv = ok.reduce((s, r) => s + (parseFloat(r.valor_bruto) || 0), 0), sl = ok.reduce((s, r) => s + (parseFloat(r.liquido) || 0), 0);
  if (ok.length < 5 || sv <= 0) return;
  const taxa = Math.min(0.6, Math.max(0, 1 - sl / sv));
  const pend = await sbSelect('glr_pedidos', `marketplace=eq.${mkt}&conta_id=eq.${c}&situacao=eq.valido&liquido=is.null&taxas->>tarifa_venda=is.null&criado_em=gte.${desdeTaxas(t)}&select=marketplace,conta_id,pedido_id,criado_em,situacao,valor_bruto&limit=1000`);
  if (!pend.length) return;
  await sbUpsert('glr_pedidos', pend.map(p => ({ ...p, taxas: { tarifa_venda: r2((parseFloat(p.valor_bruto) || 0) * taxa), estimado: true, taxa_media: Math.round(taxa * 10000) / 100 } })), 'marketplace,conta_id,pedido_id');
}

// ── Monitor de preços do ML ──
// O ML não guarda histórico de preço do anúncio. A cada 4 h tira uma "foto" dos
// anúncios ativos (preço, categoria, tipo, frete, foto) e registra no histórico
// `h` só quando o preço muda: [[unix, preço], ...] (últimas 20 mudanças).
// Fica em glr_sync_estado (recurso 'precos'); a tela Monitor de preços lê dali.
const PRECOS_A_CADA_MS = 4 * 3600 * 1000;
async function atualizarPrecosML(apiKey, contaId, prazo) {
  const ant = (await sbSelect('glr_sync_estado', `marketplace=eq.ml&conta_id=eq.${contaId}&recurso=eq.precos&select=cursor`).catch(() => []))[0]?.cursor || {};
  const itensAnt = ant.itens || {};
  const t = agora(), itens = {};
  const guardar = b => {
    if (!b?.id || b.price == null) return;
    const p = r2(b.price), velho = itensAnt[b.id];
    const h = Array.isArray(velho?.h) ? velho.h.slice(-19) : [];
    if (!h.length || Math.abs(h[h.length - 1][1] - p) >= 0.01) h.push([t, p]);
    itens[b.id] = { t: String(b.title || '').slice(0, 90), p, c: b.category_id || null, l: b.listing_type_id || null,
      me: b.shipping?.mode === 'me2' ? 1 : 0, th: String(b.thumbnail || '').replace(/^http:/, 'https:'), v: parseInt(b.sold_quantity) || 0, h };
  };
  const pagina = async params => {
    if (Date.now() > prazo) throw new Error('PRAZO');
    const r = await comRetry(() => mcpCall(apiKey, 'list_items', { meliUserId: contaId, status: 'active', limit: 100, ...params }));
    const d = r.data?.results ? r.data : r;
    (d.results || []).forEach(e => guardar(e?.body || e));
    return d;
  };
  try {
    const p1 = await pagina({ offset: 0 });
    const total = parseInt(p1.paging?.total) || 0;
    if (total <= 1050) {
      // até 1.050 anúncios o ML aceita offset
      for (let off = 100; off < total; off += 100) { const d = await pagina({ offset: off }); if (!(d.results || []).length) break; }
    } else {
      // acima disso só no modo scan (scroll_id), recomeçando do zero
      Object.keys(itens).forEach(k => delete itens[k]);
      let d = await pagina({ search_type: 'scan' });
      for (let i = 0; i < 200 && d.scroll_id && (d.results || []).length; i++) d = await pagina({ scroll_id: d.scroll_id });
    }
  } catch (e) {
    if (e.message === 'PRAZO') return null; // não terminou: tenta na próxima rodada (não grava foto pela metade)
    throw e;
  }
  return { em: Date.now(), itens };
}

// ── Monitor de preços da Shopee ── mesma "foto" a cada 4 h, no mesmo formato do ML
// (recurso 'precos'): lista os anúncios ativos (shopee_list_items, 100 por página) e lê o
// preço em lotes de 50 (shopee_get_items_batch). Anúncio com variações: guarda o menor
// preço entre elas (o que aparece na busca) e o maior em `px`. `po` = preço original
// (sem desconto da loja), para a tela mostrar quando a mudança veio de promoção.
async function atualizarPrecosShopee(apiKey, contaId, prazo) {
  const ant = (await sbSelect('glr_sync_estado', `marketplace=eq.shopee&conta_id=eq.${contaId}&recurso=eq.precos&select=cursor`).catch(() => []))[0]?.cursor || {};
  const itensAnt = ant.itens || {};
  const t = agora(), itens = {}, ids = [], mudancas = [];
  for (let off = 0; off < 20000; ) {
    if (Date.now() > prazo) return null; // não terminou: tenta na próxima rodada (não grava foto pela metade)
    const r = await comRetry(() => mcpCall(apiKey, 'shopee_list_items', { shopId: contaId, item_status: 'NORMAL', offset: off, page_size: 100 }));
    const d = r.data?.response || r.response || {};
    (d.item || []).forEach(x => { if (x.item_id) ids.push(Number(x.item_id)); });
    if (!d.has_next_page || !(d.item || []).length) break;
    off = d.next_offset || off + 100;
  }
  for (let i = 0; i < ids.length; i += 50) {
    if (Date.now() > prazo) return null;
    const r = await comRetry(() => mcpCall(apiKey, 'shopee_get_items_batch', { shopId: contaId, item_id_list: ids.slice(i, i + 50) }));
    for (const b of (r.data?.response?.item_list || r.response?.item_list || [])) {
      const precos = (b.models || []).map(m => m.price_info?.[0]).filter(Boolean);
      const pi = b.price_info?.[0] || precos.slice().sort((a, c) => a.current_price - c.current_price)[0] || {};
      const atual = parseFloat(pi.current_price ?? b.price_min);
      if (!b.item_id || !(atual > 0)) continue;
      const p = r2(atual), id = String(b.item_id), velho = itensAnt[id];
      const h = Array.isArray(velho?.h) ? velho.h.slice(-19) : [];
      if (!h.length || Math.abs(h[h.length - 1][1] - p) >= 0.01) h.push([t, p]);
      if (velho && h.length >= 2 && h[h.length - 1][0] === t) mudancas.push({ n: String(b.item_name || id), de: h[h.length - 2][1], para: p, promo: (parseFloat(pi.original_price) || p) > p + 0.01 });
      const max = precos.length ? Math.max(...precos.map(x => parseFloat(x.current_price) || 0)) : null;
      itens[id] = { t: String(b.item_name || '').slice(0, 90), p, po: r2(parseFloat(pi.original_price) || p), px: max && max > p ? r2(max) : null,
        th: b.image?.image_url_list?.[0] || '', h };
    }
  }
  // mudanças da madrugada que ainda não viraram aviso (o caller decide se avisa agora)
  return { em: Date.now(), itens, mudancas: [...(Array.isArray(ant.pendentes) ? ant.pendentes : []), ...mudancas].slice(-50) };
}

// Aviso no celular: preços que mudaram na foto da Shopee (1 notificação por loja e por foto)
async function avisarPrecosShopee(shopId, nome, mud) {
  const brl = v => 'R$ ' + (+v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const vari = m => { const v = m.de > 0 ? (m.para - m.de) / m.de * 100 : 0; return `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(1).replace('.', ',')}%`; };
  const linhas = mud.slice(0, 3).map(m => `${m.n.slice(0, 40)}: ${brl(m.de)} → ${brl(m.para)} (${vari(m)})${m.promo ? ' · desconto da loja' : ''}`);
  if (mud.length > 3) linhas.push(`+${mud.length - 3} outro(s) — veja no Monitor de preços Shopee`);
  await require('./_alerta').avisar(sbSelect, `💲 ${mud.length === 1 ? 'Preço mudou' : `${mud.length} preços mudaram`} na Shopee — ${nome || `loja ${shopId}`}`, linhas.join('\n'), `preco-shopee-${shopId}`);
}

// ── Estado de destino (UF) ──────────────────────────────────────────────────
// Shopee, TikTok e Magalu mandam o endereço no próprio pedido (gravado na leitura).
// Mercado Livre e Amazon só no envio/detalhe: uma consulta por pedido, aos poucos.
// Shein não informa o endereço. uf = '' quer dizer "consultado, sem estado" (não tenta de novo).
async function manterUf(mkt, conta, linhas) {
  const sem = linhas.filter(l => !l.uf).map(l => l.pedido_id);
  if (!sem.length) return;
  const ant = await sbSelect('glr_pedidos', `marketplace=eq.${mkt}&conta_id=eq.${encodeURIComponent(conta)}&pedido_id=in.(${listaIn(sem)})&uf=not.is.null&select=pedido_id,uf`).catch(() => []);
  const porId = new Map(ant.map(a => [a.pedido_id, a.uf]));
  for (const l of linhas) if (!l.uf) l.uf = porId.get(l.pedido_id) || null;
}
const UF_LOTE = { ml: 60, amazon: 10, shopee: 300, tiktok: 200, magalu: 20 };
async function ufsDoMarketplace(apiKey, mkt, conta, ids, prazo) {
  const achou = new Map();
  const naoAchou = id => { if (!achou.has(id)) achou.set(id, ''); };
  // erro passageiro (limite, fila, rede) tenta de novo na próxima rodada; qualquer outro = pedido sem envio/endereço
  const passageiro = e => /limit|429|too many|timeout|abort|econn|fetch failed|http 5\d\d|indispon/i.test(String(e?.message || e || ''));
  if (mkt === 'shopee') {
    for (let i = 0; i < ids.length && Date.now() < prazo; i += 50) {
      const lote = ids.slice(i, i + 50);
      const r = await comRetry(() => mcpCall(apiKey, 'shopee_get_order_detail', { shopId: conta, order_sn_list: lote, response_optional_fields: 'recipient_address' }), 2);
      for (const o of (r.data?.response?.order_list || r.response?.order_list || [])) achou.set(String(o.order_sn), uf.ufShopee(o) || '');
      lote.forEach(naoAchou);
    }
  } else if (mkt === 'tiktok') {
    for (let i = 0; i < ids.length && Date.now() < prazo; i += 50) {
      const lote = ids.slice(i, i + 50);
      const r = await comRetry(() => mcpCall(apiKey, 'tiktok_get_order', { open_id: conta, ids: lote.join(',') }), 2);
      for (const o of (r.data?.orders || r.orders || [])) achou.set(String(o.id), uf.ufTikTok(o) || '');
      lote.forEach(naoAchou);
    }
  } else if (mkt === 'ml') {
    // um envio por pedido (pacote = mesmo envio); 4 de cada vez
    for (let i = 0; i < ids.length && Date.now() < prazo; i += 4) {
      await Promise.all(ids.slice(i, i + 4).map(async id => {
        try {
          const r = await mcpCall(apiKey, 'raw', { method: 'GET', path: `/orders/${id}/shipments`, meliUserId: conta });
          const env = r.data || r;
          if (env && (env.id || env.receiver_address)) achou.set(id, uf.ufEnvioML(env) || '');
        } catch (e) { if (!passageiro(e)) achou.set(id, ''); }
      }));
    }
  } else if (mkt === 'amazon') {
    for (const id of ids) {
      if (Date.now() > prazo) break;
      try {
        const r = conferirContaAmazon(await mcpCall(apiKey, 'amazon_get_order', { amazon_account_id: conta, order_id: id }), conta);
        const o = r.order || r.data?.order || r.payload;
        if (!o) break;
        achou.set(id, uf.ufAmazon(o) || '');
      } catch (e) { if (passageiro(e)) break; achou.set(id, ''); }
    }
  } else if (mkt === 'magalu') {
    for (const id of ids) {
      if (Date.now() > prazo) break;
      // só marca "sem estado" se a resposta for mesmo o pedido; erro ou resposta estranha para e tenta depois
      try { const r = await mcpCall(apiKey, 'magalu_get_order', { magalu_account_id: conta, code: id }); const o = r.data?.deliveries ? r.data : r; if (!o.deliveries) break; achou.set(id, uf.ufMagalu(o) || ''); } catch (e) { break; }
    }
  }
  return achou;
}
async function preencherUf(apiKey, mkt, conta, prazo) {
  const lote = UF_LOTE[mkt];
  if (!lote) return 0; // Shein: sem endereço
  const desde = new Date(Date.now() - DIAS_UF * DIA * SEG).toISOString();
  const pend = await sbSelect('glr_pedidos', `marketplace=eq.${mkt}&conta_id=eq.${encodeURIComponent(conta)}&situacao=eq.valido&uf=is.null&criado_em=gte.${encodeURIComponent(desde)}&order=criado_em.desc&limit=${lote}&select=pedido_id`);
  if (!pend.length) return 0;
  const achou = await ufsDoMarketplace(apiKey, mkt, conta, pend.map(p => String(p.pedido_id)), prazo);
  const porUf = new Map();
  for (const [id, u] of achou) { if (!porUf.has(u)) porUf.set(u, []); porUf.get(u).push(id); }
  for (const [u, lista] of porUf) for (let i = 0; i < lista.length; i += 100)
    await sbPatch('glr_pedidos', `marketplace=eq.${mkt}&conta_id=eq.${encodeURIComponent(conta)}&pedido_id=in.(${listaIn(lista.slice(i, i + 100))})&uf=is.null`, { uf: u });
  return achou.size;
}

const ADAPTADORES = {
  shopee: {
    // Por data de ATUALIZAÇÃO: venda nova, cancelamento e devolução de qualquer data.
    async incremental(apiKey, id, cursor, t, prazo) {
      const desde = Math.max((cursor.ate_update || t - 2 * DIA) - 600, t - 14 * DIA);
      const r = await gravarPedidos(apiKey, id, await listarSns(apiKey, id, 'update_time', desde, t), prazo);
      if (r.completo) cursor.ate_update = t;
      return r.n;
    },
    async bloco(apiKey, id, de, ate, prazo) { return gravarPedidos(apiKey, id, await listarSns(apiKey, id, 'create_time', de, ate), prazo); },
    async devolucoes(apiKey, id, cursor, t, prazo) {
      const de = Math.max((cursor.dev_ate || t - DIAS_HISTORICO * DIA) - 600, t - DIAS_HISTORICO * DIA);
      const r = await marcarDevolucoesShopee(apiKey, id, de, t, prazo);
      if (r.completo) cursor.dev_ate = t;
      return r.n;
    },
    taxas: enriquecerTaxasShopee,
    adsCompleto: gravarAdsShopee,
    ads: gravarAds,
  },
  ml: {
    // O conector filtra por data da VENDA: relê ontem e hoje a cada rodada;
    // cancelamento de venda mais antiga é pego pela reconferência diária dos 45 dias.
    async incremental(apiKey, id, cursor, t, prazo) { return (await gravarPedidosML(apiKey, id, dataBR(t - DIA), dataBR(t), prazo, cursor)).n; },
    async bloco(apiKey, id, de, ate, prazo) { return gravarPedidosML(apiKey, id, dataBR(de), dataBR(ate), prazo); },
    // 1ª vez: reclamações encerradas nos últimos 90 dias; depois, só as atualizadas desde a última rodada
    async devolucoes(apiKey, id, cursor, t, prazo) {
      const de = Math.max((cursor.dev_ate || t - DIAS_HISTORICO * DIA) - 600, t - DIAS_HISTORICO * DIA);
      const r = await marcarDevolucoesML(apiKey, id, de, t, prazo);
      if (r.completo) cursor.dev_ate = t;
      return r.n;
    },
    taxas: enriquecerTaxasML,
    ads: gravarAdsML,
  },
  tiktok: {
    // Por data de ATUALIZAÇÃO (pega cancelamento de venda antiga também)
    async incremental(apiKey, id, cursor, t, prazo) {
      const desde = Math.max((cursor.ate_update || t - 2 * DIA) - 600, t - 14 * DIA);
      const r = await gravarPedidosTikTok(apiKey, id, { update_time_ge: desde }, prazo);
      if (r.completo) cursor.ate_update = t;
      return r.n;
    },
    async bloco(apiKey, id, de, ate, prazo) { return gravarPedidosTikTok(apiKey, id, { create_time_ge: de, create_time_lt: ate + 1 }, prazo); },
    taxas: enriquecerTaxasTikTok,
    estimativas: estimarRepassesTikTok,
  },
  amazon: {
    // A Amazon filtra só por data da compra: relê os 2 últimos dias a cada rodada;
    // cancelamento mais antigo entra na reconferência diária dos 45 dias.
    async incremental(apiKey, id, cursor, t, prazo) { return (await gravarPedidosAmazon(apiKey, id, t - 2 * DIA, t, prazo)).n; },
    async bloco(apiKey, id, de, ate, prazo) { return gravarPedidosAmazon(apiKey, id, de, ate, prazo); },
    taxas: enriquecerTaxasAmazon,
    blocoDias: 7, // a Amazon limita a listagem — blocos maiores, menos chamadas
  },
  magalu: {
    async incremental(apiKey, id, cursor, t, prazo) {
      // Recuperação única depois da correção do formato (05/11/2026): relê 14 dias e refaz a
      // conferência de 45 dias, porque o cursor avançou enquanto a Tiops devolvia pedidos errados.
      if (!cursor.fix_formato_v2) { cursor.ate_update = t - 14 * DIA; cursor.reproc_dia = null; cursor.fix_formato_v2 = true; }
      const desde = Math.max((cursor.ate_update || t - 2 * DIA) - 600, t - 14 * DIA);
      const r = await gravarPedidosMagalu(apiKey, id, { updated_at__gte: new Date(desde * SEG).toISOString() }, prazo);
      if (r.completo) cursor.ate_update = t;
      return r.n;
    },
    async bloco(apiKey, id, de, ate, prazo) { return gravarPedidosMagalu(apiKey, id, { purchased_at__gte: new Date(de * SEG).toISOString(), purchased_at__lte: new Date(ate * SEG).toISOString() }, prazo); },
    blocoDias: 3,
  },
  shein: {
    async incremental(apiKey, id, cursor, t, prazo) {
      const desde = Math.max((cursor.ate_update || t - 2 * DIA) - 600, t - 14 * DIA);
      const r = await gravarPedidosShein(apiKey, id, desde, t, true, prazo);
      if (r.completo) cursor.ate_update = t;
      return r.n;
    },
    async bloco(apiKey, id, de, ate, prazo) { return gravarPedidosShein(apiKey, id, de, ate, false, prazo); },
    blocoDias: 3,
  },
};

async function salvarEstado(mkt, conta, recurso, campos) {
  await sbUpsert('glr_sync_estado', [{ marketplace: mkt, conta_id: conta, recurso, ultima_tentativa: new Date().toISOString(), ...campos }], 'marketplace,conta_id,recurso');
}

// ── Uma conta por rodada:
//  1) incremental por data de ATUALIZAÇÃO (venda nova, cancelamento, devolução);
//  2) "fila de fundo" em blocos de 1 dia, com tempo máximo por loja: primeiro o
//     histórico de 90 dias (voltando), depois o reprocesso diário dos últimos
//     45 dias (rede de segurança). Cada dia concluído avança o cursor, então
//     loja grande progride aos poucos e nenhuma trava a fila das outras;
//  3) ADS por dia (90 dias na 1ª vez, depois os últimos 3).
async function sincronizarConta(apiKey, mkt, shopId, estadoAtual, prazo, nome) {
  const ad = ADAPTADORES[mkt];
  const cursor = { ...(estadoAtual?.cursor || {}) };
  const t = agora();
  let gravados = 0;
  TOCADOS.delete(`${mkt}:${shopId}`);
  // Marca a tentativa já no início: a próxima rodada começa por quem está há
  // mais tempo sem ser visitado, mesmo que esta aqui seja cortada no meio.
  await salvarEstado(mkt, shopId, 'pedidos', {}).catch(() => {});
  try {
    gravados += await ad.incremental(apiKey, shopId, cursor, t, prazo);
    if (ad.devolucoes) {
      try { await ad.devolucoes(apiKey, shopId, cursor, t, prazo); }
      catch (e) { console.warn('[sync-dados] devoluções', mkt, shopId, e.message); }
    }

    // Reprocesso diário: começa uma vez por dia, depois das 03:00 (Brasília).
    const hoje = dataBR(t);
    const horaBRT = new Date((t - 3 * 3600) * SEG).getUTCHours();
    if (horaBRT >= 3 && cursor.reproc_dia !== hoje) {
      cursor.reproc_dia = hoje;
      cursor.reproc_de = t - DIAS_REPROCESSAR * DIA;
      cursor.reproc_ate = t;
    }

    // TikTok v2 (01/12/2026): o bruto passou a descontar o cupom pago pela TikTok, que só vem na releitura do
    // pedido — refaz uma vez o histórico de 90 dias da loja.
    if (mkt === 'tiktok' && cursor.tiktok_bruto_v !== 2) { delete cursor.historico_ate; cursor.tiktok_bruto_v = 2; }

    const prazoConta = Math.min(prazo, Date.now() + TEMPO_FUNDO_POR_CONTA_MS);
    const limite = t - DIAS_HISTORICO * DIA;
    while (Date.now() < prazoConta) {
      const histAte = cursor.historico_ate || t;
      let de, ate, tipo;
      const passo = (ad.blocoDias || 1) * DIA;
      if (histAte > limite) { de = Math.max(histAte - passo, limite); ate = histAte - 1; tipo = 'hist'; }
      else if (cursor.reproc_de && cursor.reproc_de < cursor.reproc_ate) { de = cursor.reproc_de; ate = Math.min(de + passo, cursor.reproc_ate) - 1; tipo = 'reproc'; }
      else break;
      const r = await ad.bloco(apiKey, shopId, de, ate, prazoConta);
      gravados += r.n;
      if (!r.completo) break; // o dia é refeito na próxima rodada (gravar de novo não duplica)
      if (tipo === 'hist') cursor.historico_ate = de;
      else {
        cursor.reproc_de = ate + 1;
        if (cursor.reproc_de >= cursor.reproc_ate) { delete cursor.reproc_de; delete cursor.reproc_ate; }
      }
    }
    // Taxas reais (escrow Shopee / recebimento ML) dos pedidos que ainda não têm.
    // taxas_v 2 (18/11/2026): a Shopee passou a buscar também os pedidos em andamento — roda já, sem esperar as 2 h
    const taxasNaVez = cursor.taxas_v !== 2 || (mkt === 'ml' && (!cursor.ml_liq_v2 || cursor.ml_pendente)) || !cursor.taxas_em || cursor.taxas_ult > 0 || Date.now() - cursor.taxas_em > TAXAS_ESPERA_MS;
    cursor.taxas_v = 2;
    if (ad.taxas && Date.now() < prazo && taxasNaVez) {
      try { cursor.taxas_ult = await ad.taxas(apiKey, shopId, t, Math.min(prazo, Date.now() + TEMPO_TAXAS_POR_CONTA_MS), cursor); cursor.taxas_em = Date.now(); delete cursor.taxas_erro; }
      catch (e) { cursor.taxas_erro = String(e.message || e).slice(0, 200); }
    }
    if (ad.estimativas && Date.now() < prazo - 20000) {
      try { const n = await ad.estimativas(apiKey, shopId, t, Math.min(prazo - 15000, Date.now() + TEMPO_TAXAS_POR_CONTA_MS), cursor); if (n != null) cursor.est_ult = n; delete cursor.est_erro; }
      catch (e) { cursor.est_erro = String(e.message || e).slice(0, 200); }
    }
    // Estado de destino dos pedidos que ainda não têm (Analítico → vendas por estado)
    if (Date.now() < prazo - 30000) {
      try { cursor.uf_ult = await preencherUf(apiKey, mkt, shopId, Math.min(prazo - 20000, Date.now() + TEMPO_UF_POR_CONTA_MS)); delete cursor.uf_erro; }
      catch (e) { cursor.uf_erro = String(e.message || e).slice(0, 200); }
    }
    await salvarEstado(mkt, shopId, 'pedidos', { ultimo_sucesso: new Date().toISOString(), ultimo_erro: null, cursor, registros: gravados });
  } catch (e) {
    await salvarEstado(mkt, shopId, 'pedidos', { ultimo_erro: String(e.message || e).slice(0, 500), cursor }).catch(() => {});
  }

  // ADS é independente dos pedidos (loja autorizada só no app de Ads ainda tem ADS).
  // Amazon, TikTok, Magalu e Shein: ainda sem ADS na base.
  if (Date.now() < prazo && (ad.ads || ad.adsCompleto)) {
    try {
      const estAds = estadoAtual?.ads || {};
      if (ad.adsCompleto) {
        const r = await ad.adsCompleto(apiKey, shopId, estAds, t, prazo);
        await salvarEstado(mkt, shopId, 'ads', { ultimo_sucesso: new Date().toISOString(), ultimo_erro: null, registros: r.n, cursor: r.cursor });
      } else {
        const de = estAds.ultimo_sucesso ? t - 3 * DIA : t - DIAS_HISTORICO * DIA;
        const n = await ad.ads(apiKey, shopId, de, t);
        // ML grava os 90 dias de uma vez na 1ª rodada — histórico de ADS completo desde então
        await salvarEstado(mkt, shopId, 'ads', { ultimo_sucesso: new Date().toISOString(), ultimo_erro: null, registros: n, cursor: { hist_ate: estAds.cursor?.hist_ate || inicioDiaUnix(t) - DIAS_HISTORICO * DIA } });
      }
    } catch (e) {
      await salvarEstado(mkt, shopId, 'ads', { ultimo_erro: String(e.message || e).slice(0, 500) }).catch(() => {});
    }
  }
  // Monitor de preços (ML e Shopee) — foto dos preços a cada 4 h, registrando o que mudou
  if ((mkt === 'ml' || mkt === 'shopee') && Date.now() - (estadoAtual?.precosEm || 0) > PRECOS_A_CADA_MS && Date.now() < prazo - 30000) {
    try {
      const fotografar = mkt === 'ml' ? atualizarPrecosML : atualizarPrecosShopee;
      const cur = await fotografar(apiKey, shopId, Math.min(prazo - 15000, Date.now() + 45000));
      const mud = cur?.mudancas || []; if (cur) delete cur.mudancas;
      const horaAviso = new Date(Date.now() - 3 * 3600e3).getUTCHours(), silencio = horaAviso < 7 || horaAviso >= 22;
      if (cur && mud.length && silencio) cur.pendentes = mud; // de madrugada não toca o celular: avisa na 1ª foto depois das 07h
      if (cur) await salvarEstado(mkt, shopId, 'precos', { ultimo_sucesso: new Date().toISOString(), ultimo_erro: null, registros: Object.keys(cur.itens).length, cursor: cur });
      if (cur && mud.length && !silencio) await avisarPrecosShopee(shopId, nome, mud).catch(e => console.warn('[sync-dados] aviso de preço:', e.message));
    } catch (e) { await salvarEstado(mkt, shopId, 'precos', { ultimo_erro: String(e.message || e).slice(0, 300) }).catch(() => {}); }
  }
  // Oportunidades de ADS — 1x por dia por loja, depois das 06:00 (Brasília), se sobrar tempo
  const horaOp = new Date((t - 3 * 3600) * SEG).getUTCHours();
  if ((mkt === 'shopee' || mkt === 'ml') && horaOp >= 6 && estadoAtual?.oport?.dia !== dataBR(t) && Date.now() < prazo - 20000) {
    try {
      const cur = await atualizarOportunidades(apiKey, mkt, shopId, estadoAtual?.ads, t, Math.min(prazo, Date.now() + 40000));
      if (cur) await salvarEstado(mkt, shopId, 'oportunidades', { ultimo_sucesso: new Date().toISOString(), ultimo_erro: null, registros: cur.candidatos.length, cursor: cur });
    } catch (e) {
      await salvarEstado(mkt, shopId, 'oportunidades', { ultimo_erro: String(e.message || e).slice(0, 300) }).catch(() => {});
    }
  }
  // Estoque e margem por produto — a cada 3 h e sempre antes da revisão das 07:00
  let sinaisAgora = null;
  if ((mkt === 'shopee' || mkt === 'ml') && Date.now() < prazo - 25000) {
    const ultimo = estadoAtual?.sinaisEm || 0;
    const horaBRT = new Date((t - 3 * 3600) * SEG).getUTCHours();
    const inicioDia6h = Date.UTC(...dataBR(t).split('-').map((v, i) => i === 1 ? v - 1 : +v)) + 9 * 3600 * SEG; // 06:00 BRT de hoje
    if (Date.now() - ultimo > SINAIS_A_CADA_MS || (horaBRT === 6 && ultimo < inicioDia6h)) {
      try {
        const lerStorage = async chave => (await sbSelect('glr_storage', `chave=eq.${chave}&select=dados`).catch(() => []))[0]?.dados;
        const cur = await estoqueMargem.calcularSinais({ sbSelect, mcpCall, apiKey, lerStorage, prazo: Math.min(prazo - 10000, Date.now() + 50000) }, mkt, shopId);
        await salvarEstado(mkt, shopId, 'sinais', { ultimo_sucesso: new Date().toISOString(), ultimo_erro: null, registros: Object.keys(cur.itens).length, cursor: cur });
        sinaisAgora = cur;
      } catch (e) { await salvarEstado(mkt, shopId, 'sinais', { ultimo_erro: String(e.message || e).slice(0, 300) }).catch(() => {}); }
    }
  }
  // Funil (visitas por produto) — 1x por dia, depois das 05:00, antes da revisão das 07:00
  const horaFunil = new Date((t - 3 * 3600) * SEG).getUTCHours();
  if ((mkt === 'shopee' || mkt === 'ml') && horaFunil >= 5 && estadoAtual?.funilDia !== dataBR(t) && Date.now() < prazo - 25000) {
    try {
      // Shopee precisa das fotos anteriores (visitas acumuladas): lê o cursor de antes
      const anterior = mkt === 'shopee' ? (await sbSelect('glr_sync_estado', `marketplace=eq.${mkt}&conta_id=eq.${shopId}&recurso=eq.funil&select=cursor`).catch(() => []))[0]?.cursor : null;
      const cur = await funilAg.calcularFunil({ sbSelect, mcpCall, apiKey, prazo: Math.min(prazo - 10000, Date.now() + 40000) }, mkt, shopId, anterior);
      await salvarEstado(mkt, shopId, 'funil', { ultimo_sucesso: new Date().toISOString(), ultimo_erro: null, registros: Object.keys(cur.itens).length, cursor: cur });
    } catch (e) { await salvarEstado(mkt, shopId, 'funil', { ultimo_erro: String(e.message || e).slice(0, 300) }).catch(() => {}); }
  }
  // Promoções — 1x por dia, depois das 06:00, com o mural de Estoque e Margem já calculado
  const horaPromo = new Date((t - 3 * 3600) * SEG).getUTCHours();
  if ((mkt === 'shopee' || mkt === 'ml') && horaPromo >= 6 && estadoAtual?.promoDia !== dataBR(t) && Date.now() < prazo - 25000) {
    try {
      const sinais = sinaisAgora || (await sbSelect('glr_sync_estado', `marketplace=eq.${mkt}&conta_id=eq.${shopId}&recurso=eq.sinais&select=cursor`).catch(() => []))[0]?.cursor;
      if (sinais && Date.now() - (sinais.em || 0) < 12 * 3600 * SEG) {
        const lerSt = async chave => (await sbSelect('glr_storage', `chave=eq.${chave}&select=dados`).catch(() => []))[0]?.dados;
        const regra = (await margemPolitica.regrasPorLoja({ sbSelect, lerStorage: lerSt }).catch(() => null))?.get(`${mkt}:${shopId}`) || null;
        const anuncios = regra && mkt === 'shopee' ? await produtoNovo.anunciosDaLoja({ sbSelect, lerStorage: lerSt }, mkt, shopId).catch(() => null) : null;
        // cliente com regras dos agentes: teto de desconto e reserva do ADS real da loja
        const tacos = regra ? await promocoesAg.tacosDaLoja(sbSelect, mkt, String(shopId)).catch(() => null) : null;
        const cur = await promocoesAg.calcularPromocoes({ mcpCall, apiKey, prazo: Math.min(prazo - 10000, Date.now() + 40000) }, mkt, shopId, sinais,
          { margemMin: regra?.piso ?? null, descontoMax: regra?.descontoMax ?? null, folgaAds: tacos, margemIdeal: regra?.ideal ?? null, novos: anuncios ? { anuncios, descontoMax: regra.descontoMax } : null });
        await salvarEstado(mkt, shopId, 'promocoes', { ultimo_sucesso: new Date().toISOString(), ultimo_erro: null, registros: cur.resumo.sugeridas, cursor: cur });
        // registro do dia (Escritório e históricos)
        const r = cur.resumo;
        await sbUpsert('glr_agente_log', [{ conta_id: String(shopId), tipo: 'sistema', origem: 'cron', resultado: 'executado',
          titulo: `Promoções do dia — ${r.sugeridas} sugestão(ões)`,
          explicacao: `Analisei ${r.analisados} produtos: ${r.sugeridas} promoção(ões) cabem na margem mínima de ${cur.margem_minima}% com ${cur.folga_ads} pontos reservados para o ADS${r.parados ? ` (${r.parados} para girar estoque parado)` : ''}; ${r.emPromo} já estão em promoção${r.promoApertada ? `, ${r.promoApertada} com margem abaixo da mínima no preço da promoção` : ''}.`,
          dados: { agente: 'promocoes', marketplace: mkt, resumo: r, destaques: cur.destaques, colaboracoes: cur.colab.slice(0, 20) } }], 'id').catch(() => {});
      }
    } catch (e) { await salvarEstado(mkt, shopId, 'promocoes', { ultimo_erro: String(e.message || e).slice(0, 300) }).catch(() => {}); }
  }
  // Qualidade de anúncio — 1x por dia, depois das 06:00, com o mural de Estoque e Margem
  if ((mkt === 'shopee' || mkt === 'ml') && horaPromo >= 6 && estadoAtual?.qualDia !== dataBR(t) && Date.now() < prazo - 25000) {
    try {
      const rows = await sbSelect('glr_sync_estado', `marketplace=eq.${mkt}&conta_id=eq.${shopId}&recurso=in.(sinais,qualidade)&select=recurso,cursor`).catch(() => []);
      const sinais = sinaisAgora || rows.find(r => r.recurso === 'sinais')?.cursor, ant = rows.find(r => r.recurso === 'qualidade')?.cursor || null;
      if (sinais && Date.now() - (sinais.em || 0) < 12 * 3600 * SEG) {
        const cur = await qualidadeAg.calcularQualidade({ mcpCall, apiKey, prazo: Math.min(prazo - 10000, Date.now() + 40000) }, mkt, shopId, sinais, ant);
        await salvarEstado(mkt, shopId, 'qualidade', { ultimo_sucesso: new Date().toISOString(), ultimo_erro: null, registros: cur.resumo.ruins, cursor: cur });
      }
    } catch (e) { await salvarEstado(mkt, shopId, 'qualidade', { ultimo_erro: String(e.message || e).slice(0, 300) }).catch(() => {}); }
  }
  // Reputação e atendimento — perguntas, reclamações, mensagens e saúde da conta
  if ((mkt === 'shopee' || mkt === 'ml') && Date.now() - (estadoAtual?.repEm || 0) > REPUTACAO_A_CADA_MS && Date.now() < prazo - 20000) {
    try {
      const ant = (await sbSelect('glr_sync_estado', `marketplace=eq.${mkt}&conta_id=eq.${shopId}&recurso=eq.reputacao&select=cursor`).catch(() => []))[0]?.cursor || null;
      const cur = await reputacaoAg.calcularReputacao({ mcpCall, apiKey, sbSelect, anthropicKey: process.env.ANTHROPIC_API_KEY, prazo: Math.min(prazo - 10000, Date.now() + 40000) }, mkt, shopId, ant);
      await salvarEstado(mkt, shopId, 'reputacao', { ultimo_sucesso: new Date().toISOString(), ultimo_erro: null, registros: (cur.resumo.perguntas || 0) + (cur.resumo.reclamacoes || 0), cursor: cur });
    } catch (e) { await salvarEstado(mkt, shopId, 'reputacao', { ultimo_erro: String(e.message || e).slice(0, 300) }).catch(() => {}); }
  }
  // Atendimento com IA (módulo do portal, só para quem a GLR liberou): responde perguntas
  // e mensagens do Mercado Livre e conversas da Magalu a cada visita da loja
  if ((mkt === 'ml' || mkt === 'magalu') && Date.now() < prazo - 25000) {
    const lib = (await liberadasIA()).get(String(shopId));
    if (lib) {
      try {
        const logar = (titulo, explicacao, dados, resultado) => sbUpsert('glr_agente_log', [{ conta_id: String(shopId), cliente_nome: lib.cliente, tipo: 'atendimento', titulo: String(titulo).slice(0, 200), explicacao, dados, resultado, origem: 'atendimento_ia' }], 'id').catch(e => console.warn('[atendimento-ia] log', e.message));
        const portao = require('./_executor').criarPortao({ sbSelect, sbInsert: async () => {} });
        const r = await atendimentoIA.atenderConta({ mcpCall, apiKey, sbSelect, logar, portao, anthropicKey: process.env.ANTHROPIC_API_KEY, prazo: Math.min(prazo - 15000, Date.now() + 60000) }, mkt, String(shopId));
        await salvarEstado(mkt, shopId, 'atendimento', { ultimo_sucesso: new Date().toISOString(), ultimo_erro: r.erro || null, registros: (r.respondidas || 0) + (r.pendentes || 0), cursor: { em: Date.now(), ...r } });
      } catch (e) { await salvarEstado(mkt, shopId, 'atendimento', { ultimo_erro: String(e.message || e).slice(0, 300) }).catch(() => {}); }
    }
  }
  try { await atualizarResumo(mkt, shopId, estadoAtual?.resumo, t, estadoAtual?.refazer || []); }
  catch (e) { await salvarEstado(mkt, shopId, 'resumo', { ultimo_erro: String(e.message || e).slice(0, 300) }).catch(() => {}); }
  return { mkt, conta: shopId, pedidos: gravados };
}

// Um aviso por rodada para as telas abertas (tempo real): antes cada gravação em glr_sync_estado
// (~57 mil por dia) ia para todas as abas e fazia as telas recarregarem. A tabela glr_sync_aviso
// tem uma linha só e é a única da sincronização publicada no tempo real.
async function avisarRodada(contas) {
  try { await sbUpsert('glr_sync_aviso', [{ id: 1, rodada_em: new Date().toISOString(), contas }], 'id'); }
  catch (e) { console.warn('[sync-dados] aviso da rodada não gravado:', e.message); }
}
async function executar(apiKey, soConta) {
  const prazo = Date.now() + ORCAMENTO_MS;
  let contas = await contasParaSincronizar(apiKey);
  if (soConta) contas = contas.filter(c => c.id === String(soConta));
  const estados = await sbSelect('glr_sync_estado', 'select=marketplace,conta_id,recurso,ultimo_sucesso,ultima_tentativa,cursor&recurso=in.(pedidos,ads,resumo)&limit=5000');
  // só os 3 recursos usados abaixo: a tabela tem >1000 linhas e o Supabase corta em 1000 —
  // a loja que ficava de fora perdia o cursor e recomeçava o histórico a cada rodada
  const qualEst = await sbSelect('glr_sync_estado', 'select=marketplace,conta_id,dia:cursor->>dia&recurso=eq.qualidade').catch(() => []);
  const repEst = await sbSelect('glr_sync_estado', 'select=marketplace,conta_id,em:cursor->>em&recurso=eq.reputacao').catch(() => []);
  const promoEst = await sbSelect('glr_sync_estado', 'select=marketplace,conta_id,dia:cursor->>dia&recurso=eq.promocoes').catch(() => []);
  const funilEst = await sbSelect('glr_sync_estado', 'select=marketplace,conta_id,dia:cursor->>dia&recurso=eq.funil').catch(() => []);
  // Estoque e margem: só a hora do último cálculo (o cursor tem todos os produtos)
  const sinaisEst = await sbSelect('glr_sync_estado', 'select=marketplace,conta_id,em:cursor->>em&recurso=eq.sinais').catch(() => []);
  // Monitor de preços: só a hora da última foto (o cursor tem todos os anúncios — é grande)
  const precosEst = await sbSelect('glr_sync_estado', 'select=marketplace,conta_id,em:cursor->>em&recurso=eq.precos').catch(() => []);
  // Oportunidades: só o dia da última atualização (o resto do cursor é grande e não precisa aqui)
  const oports = await sbSelect('glr_sync_estado', 'select=marketplace,conta_id,dia:cursor->>dia&recurso=eq.oportunidades').catch(() => []);
  const porConta = {};
  for (const o of oports) { const k = `${o.marketplace}:${o.conta_id}`; porConta[k] = porConta[k] || {}; porConta[k].oport = { dia: o.dia }; }
  for (const o of qualEst) { const k = `${o.marketplace}:${o.conta_id}`; porConta[k] = porConta[k] || {}; porConta[k].qualDia = o.dia; }
  for (const o of repEst) { const k = `${o.marketplace}:${o.conta_id}`; porConta[k] = porConta[k] || {}; porConta[k].repEm = parseInt(o.em) || 0; }
  for (const o of promoEst) { const k = `${o.marketplace}:${o.conta_id}`; porConta[k] = porConta[k] || {}; porConta[k].promoDia = o.dia; }
  for (const o of funilEst) { const k = `${o.marketplace}:${o.conta_id}`; porConta[k] = porConta[k] || {}; porConta[k].funilDia = o.dia; }
  for (const o of sinaisEst) { const k = `${o.marketplace}:${o.conta_id}`; porConta[k] = porConta[k] || {}; porConta[k].sinaisEm = parseInt(o.em) || 0; }
  for (const o of precosEst) { const k = `${o.marketplace}:${o.conta_id}`; porConta[k] = porConta[k] || {}; porConta[k].precosEm = parseInt(o.em) || 0; }
  for (const e of estados) {
    const k = `${e.marketplace}:${e.conta_id}`;
    porConta[k] = porConta[k] || {};
    if (e.recurso === 'pedidos') Object.assign(porConta[k], e);
    if (e.recurso === 'ads') porConta[k].ads = e;
    if (e.recurso === 'resumo') porConta[k].resumo = e;
  }
  // dias que o Agente Saúde da API marcou para refazer o resumo (resumo ≠ pedidos)
  const saudeRef = (await sbSelect('glr_sync_estado', 'marketplace=eq.sistema&conta_id=eq.saude_api&recurso=eq.todas&select=refazer:cursor->refazer').catch(() => []))[0]?.refazer || {};
  for (const [k, dias] of Object.entries(saudeRef)) { porConta[k] = porConta[k] || {}; porConta[k].refazer = Array.isArray(dias) ? dias : []; }
  const chave = c => `${c.mkt}:${c.id}`;
  // Fila justa: quem foi visitado há mais tempo (ou nunca) vai primeiro; o que
  // não couber nesta rodada fica para a próxima, 15 min depois.
  // Loja com histórico ainda incompleto vai na frente: as do fim da fila só ganham a
  // atualização rápida (o tempo da rodada acaba) e o histórico delas nunca andava.
  const limiteHist = agora() - DIAS_HISTORICO * DIA;
  const pendente = c => { const h = porConta[chave(c)]?.cursor?.historico_ate; return !h || h > limiteHist ? 0 : 1; };
  contas.sort((a, b) => pendente(a) - pendente(b) || String(porConta[chave(a)]?.ultima_tentativa || '').localeCompare(String(porConta[chave(b)]?.ultima_tentativa || '')));
  const resultados = [];
  let i = 0;
  const trabalhador = async () => {
    while (i < contas.length && Date.now() < prazo - 45000 && !consumo.limiteAtingido()) {
      const conta = contas[i++];
      resultados.push(await sincronizarConta(apiKey, conta.mkt, conta.id, porConta[chave(conta)], prazo, conta.nome));
    }
  };
  await Promise.all(Array.from({ length: CONCORRENCIA }, trabalhador));
  await consumo.gravar(sbSelect, sbUpsert, 'sync');
  await avisarRodada(resultados.length);
  return { contas: contas.length, processadas: resultados.length, resultados };
}


// ── Agente Saúde da API ──────────────────────────────────────────────────────
// Confere se os pedidos da base batem com o marketplace — para nenhuma tela
// (Projeção, Gestores, Vendas, comissão) trabalhar com número incompleto sem saber.
// De hora em hora (agente-cron ?rodada=saude-api → aqui, modo 'saude'):
//  • toda loja: último sucesso/erro, conexão na Tiops, histórico do mês completo
//    (e se está andando), resumo diário em dia;
//  • 1x por dia por loja (Shopee e ML, depois das 04h): os pedidos de ontem e
//    anteontem na API × na base. Pedido que falta é buscado e gravado na hora
//    (corrige sozinho); dia com resumo diferente dos pedidos é refeito na próxima
//    rodada da sincronização (campo refazer, lido em executar()).
// Estado em glr_sync_estado (sistema / saude_api / todas); tela Saúde da API e
// Caixa de decisões leem dali; o celular avisa quando uma loja trava ou diverge.
const SAUDE_ORC_MS = 230000;
const inicioDiaTs = dia => Math.floor(new Date(`${dia}T00:00:00-03:00`).getTime() / SEG);
const dataCurtaBR = ts => { const d = dataBR(ts); return `${d.slice(8, 10)}/${d.slice(5, 7)}`; };
async function pedidosDoDia(mkt, conta, dia) {
  const de = new Date(`${dia}T00:00:00-03:00`).toISOString(), ate = new Date((inicioDiaTs(dia) + DIA) * SEG).toISOString();
  const rows = [];
  for (let off = 0; off < 20000; off += 1000) {
    const pg = await sbSelect('glr_pedidos', `marketplace=eq.${mkt}&conta_id=eq.${conta}&criado_em=gte.${encodeURIComponent(de)}&criado_em=lt.${encodeURIComponent(ate)}&select=pedido_id,situacao,status_original&limit=1000&offset=${off}`);
    rows.push(...pg); if (pg.length < 1000) break;
  }
  return rows;
}
async function conferirDia(apiKey, mkt, id, dia, prazo) {
  const antes = await pedidosDoDia(mkt, id, dia);
  const ids = new Set(antes.map(r => String(r.pedido_id)));
  let api = null, corrigidos = 0, pendentes = 0;
  if (mkt === 'shopee') {
    const de = inicioDiaTs(dia);
    const sns = await listarSns(apiKey, id, 'create_time', de, de + DIA - 1);
    api = sns.length;
    const faltam = sns.filter(sn => !ids.has(String(sn)));
    if (faltam.length) { const r = await gravarPedidos(apiKey, id, faltam, prazo); corrigidos = r.n; pendentes = faltam.length - r.n; } // o que sobra é pedido não pago (não entra na base)
  } else if (mkt === 'ml') {
    // o ML filtra o dia no fuso dele (UTC-4): compara pedido a pedido pelo número, não a contagem do dia BRT
    const apiIds = [];
    for (let offset = 0; offset < 5000; offset += 50) {
      const r = await comRetry(() => mcpCall(apiKey, 'list_orders_detail', { meliUserId: id, date_from: dia, date_to: dia, limit: 50, offset }));
      const d = r.data || r, rs = d.results || [];
      apiIds.push(...rs.filter(o => o && o.id && !(o.seller?.id != null && String(o.seller.id) !== String(id))).map(o => String(o.id))); // pedido de outro vendedor não conta como faltando
      if (offset + 50 >= (parseInt(d.paging?.total) || 0) || !rs.length) break;
    }
    api = apiIds.length;
    const naBase = async () => { const tem = new Set(); for (let i = 0; i < apiIds.length; i += 100) for (const x of await sbSelect('glr_pedidos', `marketplace=eq.ml&conta_id=eq.${id}&pedido_id=in.(${apiIds.slice(i, i + 100).join(',')})&select=pedido_id`)) tem.add(String(x.pedido_id)); return tem; };
    let tem = await naBase();
    const faltavam = apiIds.filter(x => !tem.has(x)).length;
    if (faltavam) { await gravarPedidosML(apiKey, id, dia, dia, prazo); tem = await naBase(); }
    pendentes = apiIds.filter(x => !tem.has(x)).length;
    corrigidos = faltavam - pendentes;
  } else return null;
  const depois = corrigidos ? await pedidosDoDia(mkt, id, dia) : antes;
  return { dia, api, base: mkt === 'ml' ? api - pendentes : depois.length, validos: depois.filter(statusPedido.valido).length, corrigidos, pendentes };
}
async function saudeAPI(apiKey, { forcar = false } = {}) {
  const prazo = Date.now() + SAUDE_ORC_MS, t = agora(), hoje = dataBR(t), agoraMs = Date.now(), H = 3600e3;
  const horaBRT = new Date((t - 3 * 3600) * SEG).getUTCHours();
  const iniMesTs = inicioDiaTs(hoje.slice(0, 8) + '01');
  const diasConf = [dataBR(t - DIA), dataBR(t - 2 * DIA)];
  const contas = await contasParaSincronizar(apiKey);
  const est = await sbSelect('glr_sync_estado', 'select=marketplace,conta_id,recurso,ultimo_sucesso,ultimo_erro,ultima_tentativa,cursor&recurso=in.(pedidos,resumo)&marketplace=neq.sistema&limit=5000');
  const ped = new Map(), res = new Map();
  for (const e of est) (e.recurso === 'pedidos' ? ped : res).set(`${e.marketplace}:${e.conta_id}`, e);
  const lerSis = async c => (await sbSelect('glr_sync_estado', `marketplace=eq.sistema&conta_id=eq.${c}&recurso=eq.todas&select=cursor`).catch(() => []))[0]?.cursor || {};
  const conex = (await lerSis('conexoes')).contas || {};
  const anterior = await lerSis('saude_api');
  const ant = anterior.contas || {};
  const novo = {}, refazer = {};
  for (const c of contas) {
    const k = `${c.mkt}:${c.id}`, p = ped.get(k), r = res.get(k), a = ant[k] || {}, cx = conex[k];
    const probs = [];
    const sucMs = p?.ultimo_sucesso ? Date.parse(p.ultimo_sucesso) : 0;
    const hist = p?.cursor?.historico_ate || null;
    let status = 'ok';
    if (cx && cx.status === 'erro') { status = 'erro'; probs.push(cx.acao || 'Conexão com problema na Tiops.'); }
    else if (!cx && Object.keys(conex).length) { status = 'erro'; probs.push('Conta vinculada a um cliente, mas não aparece mais conectada na Tiops. Reconecte ou desvincule.'); }
    else if (p?.ultimo_erro && (!sucMs || agoraMs - sucMs > 2 * H)) { status = 'erro'; probs.push(`Erro ao buscar pedidos: ${String(p.ultimo_erro).slice(0, 140)}`); }
    else if (!p || !sucMs) { status = 'sem_sync'; probs.push('Ainda não sincronizou nenhuma vez.'); }
    else if (agoraMs - sucMs > 2 * H) { status = 'atrasada'; probs.push(`Sem atualizar pedidos há ${Math.round((agoraMs - sucMs) / H)} h.`); }
    // histórico do mês: sem ele a Projeção e os Gestores usam número parcial
    let incompletoDesde = null;
    if (status !== 'erro' && status !== 'sem_sync' && (!hist || hist > iniMesTs)) {
      incompletoDesde = a.incompletoDesde || new Date().toISOString();
      const andou = a.hist && hist && hist < a.hist;
      const travado = !andou && agoraMs - Date.parse(incompletoDesde) > 3 * H;
      status = travado ? 'travado' : 'recuperando';
      probs.push(hist ? `Histórico do mês só a partir de ${dataCurtaBR(hist)} — ${travado ? 'parado há 3 h+, a sincronização não está avançando' : 'a sincronização está buscando o que falta'}.` : 'Histórico do mês ainda não carregado.');
    }
    if (status === 'ok' && (!r?.ultimo_sucesso || agoraMs - Date.parse(r.ultimo_sucesso) > 2 * H)) { status = 'atrasada'; probs.push('Resumo diário (usado em Vendas e Projeção) sem atualizar há 2 h+.'); }
    novo[k] = { mkt: c.mkt, id: c.id, nome: c.nome || cx?.nome || c.id, status, problemas: probs, hist, incompletoDesde,
      ultimo_dado: p?.ultimo_sucesso || null, conferido: a.conferido || null, desde: status === 'ok' ? null : (a.status === status && a.desde ? a.desde : new Date().toISOString()) };
  }
  // Resumo diário × pedidos da base (o que Projeção, Gestores e Vendas leem): mês atual de hora em hora,
  // 100 dias 1x por dia. Dia diferente vai para "refazer" — a próxima rodada da sincronização recalcula.
  const conferirResumo = async x => {
    const k = `${x.mkt}:${x.id}`, a = ant[k] || {};
    const longo = forcar || a.resumoLongoDia !== hoje;
    const corte = longo ? dataBR(t - (DIAS_RESUMO - 2) * DIA) : hoje.slice(0, 8) + '01';
    const deIso = new Date(`${corte}T00:00:00-03:00`).toISOString(), ateIso = new Date(`${hoje}T00:00:00-03:00`).toISOString();
    const porDia = {};
    for (let off = 0; off < 60000; off += 1000) {
      const pg = await sbSelect('glr_pedidos', `marketplace=eq.${x.mkt}&conta_id=eq.${x.id}&criado_em=gte.${encodeURIComponent(deIso)}&criado_em=lt.${encodeURIComponent(ateIso)}&situacao=eq.valido&select=criado_em&order=criado_em&limit=1000&offset=${off}`);
      for (const r of pg) { const d = diaBRTdeISO(r.criado_em); porDia[d] = (porDia[d] || 0) + 1; }
      if (pg.length < 1000) break;
    }
    const dias = res.get(k)?.cursor?.dias || {};
    const errados = [...new Set([...Object.keys(porDia), ...Object.keys(dias)])].filter(d => d >= corte && d < hoje && (porDia[d] || 0) !== (dias[d]?.pedidos || 0)).sort();
    if (longo) x.resumoLongoDia = hoje; else x.resumoLongoDia = a.resumoLongoDia || null;
    if (!errados.length) { x.resumoDiv = []; x.resumoDivEm = null; return; }
    refazer[k] = [...new Set([...(refazer[k] || []), ...errados])];
    // só "continua diferente" se a sincronização já refez o resumo depois de o agente apontar
    const refeitoDepois = a.resumoDivEm && res.get(k)?.ultimo_sucesso && Date.parse(res.get(k).ultimo_sucesso) > Date.parse(a.resumoDivEm);
    const persistiu = refeitoDepois ? (a.resumoDiv || []).filter(d => errados.includes(d)) : [];
    x.resumoDiv = errados; x.resumoDivEm = refeitoDepois || !a.resumoDivEm ? new Date().toISOString() : a.resumoDivEm;
    const mesAtual = errados.filter(d => d >= hoje.slice(0, 8) + '01');
    const falta = errados.reduce((s2, d) => s2 + Math.max(0, (porDia[d] || 0) - (dias[d]?.pedidos || 0)), 0);
    x.problemas.push(`Resumo diário diferente dos pedidos em ${errados.length} dia(s)${mesAtual.length ? ` (${mesAtual.length} neste mês)` : ''}${falta ? ` — ${falta} pedido(s) não somados nas telas` : ''}. ${persistiu.length ? 'Continua diferente depois de refazer.' : 'Sendo refeito na próxima rodada da sincronização (15 min).'}`);
    if (x.status === 'ok' || x.status === 'corrigido') { x.status = persistiu.length && mesAtual.length ? 'divergente' : 'recuperando'; x.desde = a.status === x.status && a.desde ? a.desde : new Date().toISOString(); }
  };
  const filaRes = Object.values(novo).filter(x => x.status !== 'erro' && x.status !== 'sem_sync');
  let iRes = 0;
  await Promise.all([1, 2, 3, 4, 5, 6].map(async () => { while (iRes < filaRes.length && Date.now() < prazo - 120000) { const x = filaRes[iRes++]; try { await conferirResumo(x); } catch (e) { console.warn('[saude-api] resumo', x.mkt, x.id, e.message); } } }));
  // Conferência dos pedidos (ontem e anteontem) — 1x por dia por loja Shopee/ML, quem nunca/mais antigo primeiro
  const fila = Object.values(novo).filter(x => (x.mkt === 'shopee' || x.mkt === 'ml') && x.status !== 'erro' && x.status !== 'sem_sync' && (forcar || horaBRT >= 4) && (forcar || x.conferido?.dia !== hoje))
    .sort((a, b) => String(a.conferido?.em || '').localeCompare(String(b.conferido?.em || '')));
  let iFila = 0, conferidas = 0, corrigidosTot = 0;
  const trabalhador = async () => {
    while (iFila < fila.length && Date.now() < prazo - 20000) {
      const x = fila[iFila++];
      const prazoConta = Math.min(prazo - 10000, Date.now() + 45000);
      try {
        const dias = [];
        for (const dia of diasConf) { if (x.hist && x.hist > inicioDiaTs(dia)) continue; const d = await conferirDia(apiKey, x.mkt, x.id, dia, prazoConta); if (d) dias.push(d); }
        const resumoDias = res.get(`${x.mkt}:${x.id}`)?.cursor?.dias || {};
        for (const d of dias) {
          d.resumo = resumoDias[d.dia]?.pedidos ?? null;
          if (d.resumo !== d.validos) (refazer[`${x.mkt}:${x.id}`] = refazer[`${x.mkt}:${x.id}`] || []).push(d.dia);
        }
        x.conferido = { dia: hoje, em: new Date().toISOString(), dias };
        conferidas++; corrigidosTot += dias.reduce((s, d) => s + d.corrigidos, 0);
        const div = dias.filter(d => x.mkt === 'ml' ? d.pendentes > 0 : false);
        if (dias.some(d => d.corrigidos)) { x.problemas.push(`Faltavam ${dias.reduce((s, d) => s + d.corrigidos, 0)} pedido(s) de ${dias.filter(d => d.corrigidos).map(d => d.dia.slice(8) + '/' + d.dia.slice(5, 7)).join(' e ')} — buscados e gravados agora.`); if (x.status === 'ok') x.status = 'corrigido'; }
        if (div.length) { x.problemas.push(`O Mercado Livre mostra ${div.map(d => `${d.api} pedidos em ${d.dia.slice(8)}/${d.dia.slice(5, 7)} e a base ${d.base}`).join('; ')} — mesmo depois de buscar de novo.`); if (x.status === 'ok' || x.status === 'corrigido') { x.status = 'divergente'; x.desde = x.desde || new Date().toISOString(); } x.divConf = x.problemas.slice(-1); }
      } catch (e) { x.conferido = { dia: hoje, em: new Date().toISOString(), erro: String(e.message || e).slice(0, 200) }; }
    }
  };
  await Promise.all([1, 2, 3, 4].map(trabalhador));
  // quem não foi conferido hoje mantém o resultado anterior (divergência já vista continua aparecendo)
  for (const x of Object.values(novo)) {
    if (x.conferido?.dia === hoje || !ant[`${x.mkt}:${x.id}`]) continue;
    const a = ant[`${x.mkt}:${x.id}`];
    // só a divergência da conferência API × base (1x por dia) é mantida; a do resumo é refeita a cada rodada
    if (a.divConf && a.status === 'divergente' && x.status === 'ok') { x.status = 'divergente'; x.problemas = [...x.problemas, ...a.divConf]; x.desde = a.desde; x.divConf = a.divConf; }
  }
  // Plano do Gerente (texto, faturamento, projeção) é feito 1x por dia: loja corrigida hoje deixa o plano
  // do cliente com número antigo. Marca o cliente e, quando o resumo já bate, pede um plano novo.
  const planoPend = { ...(anterior.planoPend || {}) };
  for (const x of Object.values(novo)) {
    const k = `${x.mkt}:${x.id}`;
    if ((x.resumoDiv || []).length || (x.conferido?.dia === hoje && (x.conferido.dias || []).some(d => d.corrigidos))) planoPend[k] = planoPend[k] || new Date().toISOString();
  }
  const prontos = Object.keys(planoPend).filter(k => novo[k] && !(novo[k].resumoDiv || []).length && !(refazer[k] || []).length);
  if (prontos.length) {
    const vinc = (await sbSelect('glr_storage', 'chave=eq.glr_mc_vinculos&select=dados').catch(() => []))[0]?.dados || {};
    const cliDe = {};
    for (const [cid, lista] of Object.entries(vinc)) for (const c of (Array.isArray(lista) ? lista : [])) cliDe[`${MKT(c.marketplace)}:${c.param_to_use?.shopId || c.param_to_use?.meliUserId || c.param_to_use?.amazon_account_id || c.param_to_use?.magalu_account_id || c.param_to_use?.shein_supplier_id || c.external_id}`] = cid;
    const clientes = [...new Set(prontos.map(k => cliDe[k]).filter(Boolean))];
    const origin = require('./_auth').internalOrigin();
    const headers = process.env.CRON_SECRET ? { Authorization: `Bearer ${process.env.CRON_SECRET}` } : {};
    for (const cid of clientes) {
      if (Date.now() > prazo) break;
      try { const r = await fetch(`${origin}/api/agente-cron?rodada=gerente&cliente_id=${encodeURIComponent(cid)}`, { headers, signal: AbortSignal.timeout(60000) }); if (!r.ok) continue; } catch (e) { continue; }
      for (const k of prontos) if (cliDe[k] === cid) delete planoPend[k];
    }
    for (const k of prontos) if (!cliDe[k]) delete planoPend[k]; // loja sem cliente: não há plano
  }
  const ruim = s => ['erro', 'travado', 'divergente'].includes(s);
  const caiu = Object.values(novo).filter(x => ruim(x.status) && !ruim(ant[`${x.mkt}:${x.id}`]?.status));
  const cont = s => Object.values(novo).filter(x => x.status === s).length;
  const resumo = { contas: contas.length, ok: cont('ok'), corrigido: cont('corrigido'), recuperando: cont('recuperando'), travado: cont('travado'), divergente: cont('divergente'), erro: cont('erro'), atrasada: cont('atrasada'), sem_sync: cont('sem_sync'), conferidas, corrigidos: corrigidosTot, faltam_conferir: fila.length - conferidas };
  await sbUpsert('glr_sync_estado', [{ marketplace: 'sistema', conta_id: 'saude_api', recurso: 'todas', ultima_tentativa: new Date().toISOString(), ultimo_sucesso: new Date().toISOString(), cursor: { em: Date.now(), resumo, contas: novo, refazer, planoPend } }], 'marketplace,conta_id,recurso');
  if (caiu.length) {
    const NM = { shopee: 'Shopee', ml: 'Mercado Livre', amazon: 'Amazon', tiktok: 'TikTok Shop', magalu: 'Magalu', shein: 'Shein' };
    await require('./_alerta').avisar(sbSelect, caiu.length === 1 ? `🩺 Pedidos em dúvida — ${caiu[0].nome} (${NM[caiu[0].mkt]})` : `🩺 ${caiu.length} lojas com pedidos em dúvida`,
      caiu.slice(0, 4).map(x => `${x.nome} (${NM[x.mkt]}): ${x.problemas[0] || x.status}`).join('\n') + (caiu.length > 4 ? `\n+${caiu.length - 4} — veja em Saúde da API` : ''), 'saude-api').catch(() => {});
  }
  return resumo;
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const apiKey = process.env.MCP_API_KEY;
  if (!apiKey || !SUPABASE_KEY) return res.status(500).json({ error: 'MCP_API_KEY / SUPABASE_SERVICE_ROLE_KEY não configuradas' });

  // Só o agendador (token privado guardado no banco) dispara a sincronização.
  const token = String(req.headers['x-glr-sync-token'] || '');
  const esperado = (await sbSelect('glr_config_privada', 'chave=eq.sync_token&select=valor').catch(() => []))[0]?.valor;
  if (!token || !esperado || token !== esperado) return res.status(401).json({ error: 'não autorizado' });

  const { modo = 'incremental', conta = null } = req.body || {};
  if (modo === 'auditar_frete_ml') {
    // Somente leitura. O modo usa o token do sincronizador já validado acima,
    // não dispara agentes, não atualiza pedidos e não devolve a resposta bruta.
    const pedidos = req.body?.pedidos;
    if (!validarLote(conta, pedidos)) return res.status(400).json({ error: 'Conta ou lote inválido' });
    try {
      const rows = await sbSelect('glr_pedidos', `marketplace=eq.ml&conta_id=eq.${conta}&situacao=eq.valido&pedido_id=in.(${pedidos.join(',')})&select=pedido_id,conta_id,valor_bruto,liquido,frete,taxas`);
      const porId = new Map(rows.map(p => [String(p.pedido_id), p]));
      const resultados = [];
      for (let i = 0; i < pedidos.length; i += 3) {
        const lote = await Promise.all(pedidos.slice(i, i + 3).map(pedido_id => {
          const pedido = porId.get(pedido_id);
          return pedido ? auditarPedido(pedido, path => mcpCall1(apiKey, 'raw', { method: 'GET', path, meliUserId: conta }, AbortSignal.timeout(8000)))
            : { pedido_id, status: 'fora_da_base' };
        }));
        resultados.push(...lote);
      }
      res.setHeader('Cache-Control', 'no-store');
      return res.status(200).json({ ok: true, modo, resultados });
    } catch (e) {
      return res.status(503).json({ error: 'Não foi possível conferir o lote.' });
    }
  }
  if (modo === 'saude') {
    const forcar = !!(req.body || {}).forcar;
    if ((req.body || {}).esperar) return res.status(200).json({ ok: true, modo, ...(await saudeAPI(apiKey, { forcar })) });
    waitUntil(saudeAPI(apiKey, { forcar }).then(r => console.log('[saude-api]', JSON.stringify(r))).catch(e => console.error('[saude-api] falhou', e)));
    return res.status(202).json({ ok: true, modo });
  }
  // Agenda do Agente (07h completa; 12h, 16h, 20h acompanhamento): na primeira
  // meia hora de cada horário, dispara a rodada — sem depender da cron da Vercel.
  const { hora, minuto } = agoraBRT();
  const naAgenda = AGENDA_AGENTE.find(a => a.hora === hora);
  if (naAgenda && minuto < 30 && !conta) waitUntil(dispararAgente(req, naAgenda.tipo));
  // Monitor de saldo de ADS da Shopee: de hora em hora, das 06h às 23h (o agente trava por hora)
  if (hora >= 6 && minuto < 30 && !conta) waitUntil(dispararAgente(req, 'saldo'));
  // Painel de Saúde: a cada 15 min confere conexões, rodadas, sincronização e créditos (avisa só o que mudou)
  if (!conta) waitUntil(dispararAgente(req, 'monitor'));
  // Triagem urgente: a cada 15 min, só se a flag glr_triagem_urgente estiver ligada (o cron sai na hora se estiver desligada)
  if (!conta) waitUntil(dispararAgente(req, 'triagem'));
  // produto que vendeu sem custo cadastrado: de hora em hora
  if (minuto >= 15 && minuto < 30 && !conta) waitUntil(dispararAgente(req, 'custos'));
  // Venda no cliente errado: 1x por dia às 07h30 (antes da Fila das 07h45); só confere e avisa
  if (hora === 7 && minuto >= 30 && minuto < 45 && !conta) waitUntil(dispararAgente(req, 'cruzadas'));
  // Fila Única de Exceções: de hora em hora, das 06h às 22h, depois das outras rodadas da hora
  if (hora >= 6 && hora <= 22 && minuto >= 45 && !conta) waitUntil(dispararAgente(req, 'fila'));
  // Agente Saúde da API: confere os pedidos da base × marketplace, de hora em hora
  if (minuto >= 15 && minuto < 30 && !conta) waitUntil(dispararAgente(req, 'saude-api'));
  // limpeza da Caixa de decisões (vencidas/substituídas), de hora em hora
  if (minuto >= 30 && !conta) waitUntil(dispararAgente(req, 'limpeza'));
  // conversão no ML (catálogo/Buy Box): 5h e 6h, cada passada pega as contas ainda não analisadas hoje
  if ((hora === 5 || hora === 6) && !conta) waitUntil(dispararAgente(req, 'conversao'));
  // radar de concorrência no ML (curva A × categoria, Tiops): 4h e 5h, cada conta 1x por semana
  if ((hora === 4 || hora === 5) && minuto >= 15 && minuto < 30 && !conta) waitUntil(dispararAgente(req, 'concorrencia'));
  // perguntas do ML esperando mais de 1 h: aviso de hora em hora, das 8h às 22h
  if (hora >= 8 && hora <= 22 && minuto < 15 && !conta) waitUntil(dispararAgente(req, 'perguntas'));
  // ADS autônomo do ML pela Adman: 09:00, uma vez por dia (o agente trava pelo dia)
  if (hora === 9 && minuto < 15 && !conta) waitUntil(dispararAgente(req, 'adman'));
  // retenção: risco de cancelar de cada cliente, às 07:00 (antes do resumo das 8h)
  if (hora === 7 && minuto < 15 && !conta) waitUntil(dispararAgente(req, 'retencao'));
  // blog: rascunhos do dia com as notícias do varejo digital, às 06:00 (publicação só com aprovação)
  if (hora === 6 && minuto < 15 && !conta) waitUntil(dispararAgente(req, 'blog'));
  // onboarding: checklist de entrada dos clientes, às 07:00
  if (hora === 7 && minuto < 15 && !conta) waitUntil(dispararAgente(req, 'onboarding'));
  // Agente de Fotos: de madrugada (2h às 5h), lojas analisadas há mais de 7 dias
  if (hora >= 2 && hora <= 5 && minuto >= 30 && minuto < 45 && !conta) waitUntil(dispararAgente(req, 'fotos'));
  // expansão de canais: de madrugada (1h às 5h), uma rodada por hora, cliente analisado há mais de 3 dias
  if (hora >= 1 && hora <= 5 && minuto < 15 && !conta) waitUntil(dispararAgente(req, 'expansao'));
  // Estoque único: a cada rodada (15 min) espelha as vendas novas nas outras lojas
  if (!conta) waitUntil(dispararAgente(req, 'estoque'));
  // 08:00: resumo da manhã no celular; às segundas, também o relatório semanal de cada cliente
  if (hora === 8 && minuto < 30 && !conta) {
    waitUntil(dispararAgente(req, 'resumo'));
    if (new Date(Date.now() - 3 * 3600e3).getUTCDay() === 1) waitUntil(dispararAgente(req, 'relatorio'));
  }
  // O reprocesso diário agora roda dentro das rodadas de 15 min (aos poucos,
  // por loja). A chamada noturna antiga cai no mesmo horário de uma rodada
  // normal — se rodasse junto, as duas disputariam as mesmas lojas.
  if (modo === 'reprocessar') return res.status(202).json({ ok: true, modo, aviso: 'reprocesso agora acontece nas rodadas de 15 min' });
  // Responde já (o pg_net só espera 5 s) e continua trabalhando em segundo plano.
  waitUntil(executar(apiKey, conta)
    .then(r => console.log('[sync-dados]', modo, JSON.stringify({ contas: r.contas, processadas: r.processadas })))
    .catch(e => console.error('[sync-dados] falhou', e)));
  return res.status(202).json({ ok: true, modo });
};
module.exports._teste = { estimarRepassesTikTok, preencherUf, manterUf, mapearPedidoShopee, mapearPedidoMagalu, pedidoDaConta, contaTrocada, mapearPedidoML, marcarDevolucoesML, gravarPedidosML, gravarPedidos, enriquecerTaxasShopee, enriquecerTaxasML, ratearFretePorVendaML, conferirFreteCompradorML, brutoShopee, mapearPedidoTikTok };


