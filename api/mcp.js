// Proxy serverless para MarketplaceConnect (tiops.com.br) — usado pelo Portal do Cliente.
// A API key fica no ambiente Vercel — nunca exposta ao browser do cliente.
//
// Segurança (17/10/2026): antes este proxy não exigia login nem conferia a
// conta — qualquer pessoa na internet podia ler pedidos/anúncios de qualquer
// cliente com a chave da GLR. Agora:
//  • exige o token de login do Supabase (Authorization: Bearer ...);
//  • usuário que é cliente do portal (glr_portal_configs) só acessa as contas
//    vinculadas a ele: a lista de contas volta filtrada e toda ação precisa
//    dizer a conta (meliUserId/shopId/...) — sem conta, o Tiops usaria a conta
//    "atual" da GLR, então é recusada;
//  • equipe GLR precisa de cadastro explícito em glr_staff.

const SUPABASE_URL = 'https://rrodqlejqyaoomutriiw.supabase.co';

const ALLOWED_ACTIONS = new Set([
  'list_accounts','credits_status','tiktok_search_products',
  'list_orders_detail',           // ML paginado (mlOrders)
  'get_item','get_items','product_items','raw',
  'shopee_list_orders','shopee_get_order_detail',
  'shopee_get_escrow_detail','shopee_get_escrow_detail_batch',
  'shopee_get_escrow_list',       // Conciliação: data em que a Shopee liberou cada repasse (só leitura)
  'shopee_list_items','shopee_get_items_batch',
  'low_stock_items','list_items',
  'shopee_search_items','search',
  'shopee_ads_daily_performance','shopee_ads_campaigns',
  'shopee_ads_campaign_settings','shopee_ads_campaign_daily',
  'shopee_ads_balance',
  'ml_ads_campaigns',
  'ml_item_promotions',           // Central de Promoções (só leitura; a conta é conferida abaixo)
  'shopee_get_wallet_transactions', // Financeiro do portal: cobranças da carteira da própria loja (só leitura; a conta é conferida abaixo)
]);

// Equipe: as telas chamam o Tiops só por este proxy (a chave não vai ao navegador).
// Inclui leitura que o portal já usa e as ações de escrita/consulta que antes
// iam direto do navegador da equipe. O portal NÃO consulta este conjunto.
const ACOES_EQUIPE = new Set([
  ...ALLOWED_ACTIONS,
  'amazon_get_order_items','amazon_list_financial_events','amazon_list_orders',
  'category_attributes','create_item','describe_action','get_description','get_shipment',
  'list_actions','magalu_list_orders',
  'magalu_get_sku', // Produtos: nome (cor) das variações da Magalu — só leitura
  'ml_add_promotion_items','ml_ads_accounts','ml_ads_get_ad','ml_ads_items','ml_ads_metrics','ml_ads_update_campaign',
  'ml_affiliate_performance','ml_affiliate_report','ml_answer_question','ml_catalog_optin','ml_catalog_price_to_win',
  'ml_category_detail','ml_create_coupon','ml_list_promotions','ml_listing_fees','ml_promotion_items',
  'ml_shipping_options_free','ml_site_categories','ml_update_variation_stock','ml_update_variations_price',
  'ml_user_product_stock','ml_visits_item','ml_visits_user',
  'raw_read','search_categories',
  'shopee_ads_edit_campaign','shopee_ads_gms_items','shopee_ads_gms_performance','shopee_ads_pause_campaign',
  'shopee_ads_recommended_items','shopee_ads_resume_campaign','shopee_ads_roi_target',
  'shopee_ams_affiliate_performance','shopee_ams_conversion_report','shopee_ams_open_campaign_performance','shopee_ams_shop_performance',
  'shopee_create_item','shopee_get_attributes','shopee_get_brand_list','shopee_get_categories','shopee_get_extra_info',
  'shopee_get_profile','shopee_get_return_list','shopee_get_shop_performance','shopee_get_wallet_transactions',
  'shopee_init_variation','shopee_recommend_category','shopee_returns_list','shopee_sales_summary',
  'shopee_update_price','shopee_update_stock','shopee_upload_image',
  // Promoções da Shopee (js/promocoes-shopee.js): leitura
  'shopee_get_discount_list','shopee_get_discount','shopee_get_item_promotion','shopee_flash_sale_list','shopee_flash_sale_items','shopee_get_voucher_list',
  'glr_shopee_adicionar_desconto', // inclui um anúncio em uma campanha confirmada; só equipe
  'glr_shopee_criar_desconto', // equipe; criação validada e conferida na Shopee
  'glr_shopee_editar_desconto', // preços promocionais; apenas equipe e um produto por confirmação
  'glr_ml_aderir_pix', // Desconto no Pix do ML: relê o candidato e manda os percentuais dele (api/_ml-pix.js); só equipe
  'glr_preco_ler','glr_preco_aplicar', // Reajuste de preço em lote (api/_preco-lote.js); só equipe, a tela confirma antes de aplicar
  'glr_prazo_ler','glr_prazo_aplicar', // Prazo de despacho em lote (api/_prazo-despacho.js); só equipe, a tela confirma antes de aplicar
  // Oferta relâmpago: janelas e regras (leitura) e criação, que a tela só chama depois da confirmação
  'shopee_flash_sale_time_slots','shopee_flash_sale_item_criteria','shopee_flash_sale_create','shopee_flash_sale_add_items',
  // Produtos: variações (modelos) do anúncio para lançar custo por variação — leitura
  'shopee_get_models',
  'tiktok_create_product','tiktok_get_brands','tiktok_get_categories','tiktok_get_warehouses',
  'tiktok_listing_schemas','tiktok_recommend_category','tiktok_upload_image',
  'tiktok_search_products', // tela Produtos: produtos do TikTok Shop (só leitura)
  // Copiar anúncios (js/pages-copiar-anuncios.js): ler o produto do TikTok de origem e deixar a cópia fora do ar
  'tiktok_get_product','pause_item','shopee_unlist_item',
  'update_item',
]);

// Portal: ações administrativas da GLR nunca; escrita livre nunca.
const BLOQUEADAS_PORTAL = /^(credits_status|ai_credits_status|me|raw_write|marketplace_action|billing_.*|suporte_.*|agente_.*|link_.*|anuncio_.*|photo_.*|video_.*|gerar_prompt|bling_.*|olist_.*|upload_clip.*|delete_clip|get_clips)$/;
// Consultas de catálogo (categorias/atributos) não são de conta nenhuma
const CATALOGO_LIVRE = new Set(['search_categories', 'ml_site_categories', 'ml_category_detail', 'category_attributes', 'ml_catalog_domain_categories', 'ml_category_sale_terms', 'ml_listing_fees', 'ml_lookup_ncm', 'tiktok_get_categories', 'tiktok_category_rules', 'tiktok_get_category_attributes', 'tiktok_recommend_category']);

// Criar anúncio no portal (js/pages-criador-anuncio.js): só nas contas do próprio cliente (conferidas abaixo)
const CRIACAO_PORTAL = new Set(['create_item', 'ml_shipping_options_free', 'shopee_get_categories', 'shopee_recommend_category', 'shopee_get_attributes', 'shopee_get_brand_list', 'shopee_upload_image', 'shopee_create_item', 'shopee_init_variation', 'tiktok_get_warehouses', 'tiktok_upload_image', 'tiktok_listing_schemas', 'tiktok_create_product']);
const CAMPOS_CONTA = ['open_id', 'meliUserId', 'meli_user_id', 'account_id', 'shopId', 'shop_id', 'seller_id', 'amazon_account_id', 'magalu_account_id'];

// Medidor de consumo da cota (api/_consumo.js): as telas também gastam ações da
// Tiops. Conta em memória e grava no máximo 1x por minuto por instância.
const consumo = require('./_consumo');
const { waitUntil } = require('@vercel/functions');
let ultimaGravacao = Date.now();
const sbSvc = (path, init = {}) => { const key = process.env.SUPABASE_SERVICE_ROLE_KEY; return fetch(`${SUPABASE_URL}/rest/v1/${path}`, { ...init, headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...(init.headers || {}) } }); };
function gravarConsumoTelas() {
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY || Date.now() - ultimaGravacao < 60000) return;
  ultimaGravacao = Date.now();
  waitUntil(consumo.gravar(
    (t, qs) => sbSvc(`${t}?${qs}`).then(r => r.json()),
    (t, rows, oc) => sbSvc(`${t}?on_conflict=${oc}`, { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(rows) }),
    'telas').catch(() => {}));
}

async function tiops(apiKey, action, params, signal) {
  consumo.contar(action);
  const r = await fetch('https://mcp.tiops.com.br', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey }, body: JSON.stringify({ action, params }), signal });
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new Error(j?.error || `Tiops ${r.status}`);
  return j;
}

// Valida posse na origem e grava uma chave por cliente, plataforma, conta e anúncio.
async function salvarCustoPortal(apiKey, p, clienteId, contasPermitidas, buscarVendidos) {
  if (!clienteId) throw new Error('Acesso sem cliente vinculado');
  const selecao = [['ml',p.meliUserId],['shopee',p.shopId],['tiktok',p.open_id],['amazon',p.amazon_account_id],['magalu',p.magalu_account_id],['shein',p.shein_supplier_id]].filter(([,id])=>id!=null&&id!=='');
  if(selecao.length!==1)throw new Error('Informe uma única conta');
  const [mkt,entrada]=selecao[0], conta=String(entrada);
  // Magalu: "GENPUB.<uuid>" (o ponto é parte do id da conta)
  if(!/^[a-zA-Z0-9_-]{1,150}$/.test(conta)&&!(mkt==='magalu'&&/^[A-Za-z0-9]{1,20}\.[0-9a-fA-F-]{1,64}$/.test(conta))||!contasPermitidas.has(conta))throw new Error('Conta não vinculada ao seu acesso');
  // Shein (código do produto), Amazon (ASIN) e Magalu (nome do produto: o id do item muda a cada pedido) só se comprovam
  // pela venda registrada nesta loja; não têm variação.
  const soVendas = mkt==='amazon'||mkt==='magalu'||mkt==='shein';
  // Variação: número (ML/Shopee/TikTok) ou, na Magalu, o SKU de cada cor; a Amazon não tem.
  const VARIACAO = mkt==='magalu' ? /^[A-Za-z0-9._-]{1,100}$/ : /^[0-9]{1,30}$/;
  const idValido = id => mkt==='ml' ? /^MLB[0-9]{1,30}$/.test(id) : mkt==='amazon' ? /^[A-Z0-9]{10}$/.test(id) : mkt==='shein' ? /^[A-Za-z0-9._-]{1,100}$/.test(id)
    : mkt==='magalu' ? id.length>0 && id.length<=200 && id===id.trim() && !/[\u0000-\u001f\u007f]/.test(id) : /^[0-9]{1,30}$/.test(id);
  const itens = Array.isArray(p.itens) ? p.itens : [];
  if (!itens.length || itens.length>100) throw new Error('Informe de 1 a 100 anúncios');
  // Custo a partir de uma data (js/custo-historico.js): vendas antes dela mantêm o custo anterior
  const Hist = require('../js/custo-historico.js');
  const aPartirDe = p.aPartirDe == null || p.aPartirDe === '' ? '' : String(p.aPartirDe);
  if (aPartirDe) {
    const t = Date.parse(aPartirDe + 'T12:00:00Z');
    if (!Hist.DIA.test(aPartirDe) || !Number.isFinite(t) || aPartirDe < '2020-01-01' || t > Date.now() + 366 * 864e5) throw new Error('Informe uma data válida para o novo custo');
  }
  const valorDe = new Map(), porAnuncio=new Map(), chaveGravada=new Map();
  for (const it of itens) {
    const id=String(it?.id??''), v=it?.valor, variacao=String(it?.variacaoId??'');
    if(variacao&&(mkt==='amazon'||mkt==='shein'||!VARIACAO.test(variacao)))throw new Error('Variação inválida');
    if (!idValido(id) || typeof v!=='number' || !Number.isFinite(v) || v<0.01 || v>1e6) throw new Error('Informe um custo válido e maior que zero');
    const chave=variacao?id+'#'+variacao:id;
    valorDe.set(chave, Math.round(v * 100) / 100);
    // id codificado na chave gravada (o nome da Magalu pode ter ":" ou "#"); ids numéricos/MLB/ASIN não mudam
    chaveGravada.set(chave, encodeURIComponent(id)+(variacao?'#'+variacao:''));
    if(!porAnuncio.has(id))porAnuncio.set(id,new Set());
    if(variacao)porAnuncio.get(id).add(variacao);
  }
  const ids = [...porAnuncio.keys()], confirmados=new Map(), divergentes=new Set();
  if (mkt==='shopee' && ids.some(id=>!Number.isSafeInteger(Number(id)))) throw new Error('Anúncio Shopee inválido');
  const faltaComprovar = id => !confirmados.has(id) ||
    [...porAnuncio.get(id)].some(v=>!confirmados.get(id).has(v));
  let indisponivel=false;
  try {
    if (soVendas) {
      // sem consulta ao marketplace: a venda registrada (abaixo) é a prova de posse
    } else if (mkt==='ml') {
      for (let i=0;i<ids.length;i+=20) {
        const lote=ids.slice(i,i+20);
        const r=await tiops(apiKey,'get_items',{meliUserId:conta,ids:lote,attributes:'id,seller_id,variations'});
        const arr=[r?.data,r?.data?.items,r?.items,r].find(Array.isArray) || [];
        for (const e of arr) {
          const b=e?.body||e, id=String(b?.id??'');
          if(!lote.includes(id)||b?.seller_id==null)continue;
          if(String(b.seller_id)!==conta)divergentes.add(id);
          else confirmados.set(id,new Set((b.variations||[]).map(v=>String(v.id))));
        }
      }
    } else if(mkt==='shopee') {
      for(let i=0;i<ids.length;i+=50){
        const r=await tiops(apiKey,'shopee_get_items_batch',{shopId:conta,item_id_list:ids.slice(i,i+50).map(Number)});
        for(const d of (r?.data?.response?.item_list||r?.response?.item_list||r?.data?.item_list||[])){
          if(d.shop_id!=null&&String(d.shop_id)!==conta){divergentes.add(String(d.item_id));continue;}
          if(porAnuncio.has(String(d.item_id)))confirmados.set(String(d.item_id),new Set());
        }
      }
      const precisa=ids.filter(id=>confirmados.has(id)&&porAnuncio.get(id).size);
      for(const id of precisa.slice(0,10)){
        const r=await tiops(apiKey,'shopee_get_models',{shopId:conta,item_id:Number(id)});
        const d=r?.data?.response||r?.response||{};
        if(d.item_id!=null&&String(d.item_id)!==id){divergentes.add(id);continue;}
        confirmados.set(id,new Set((d.model||[]).filter(x=>x.model_status!=='MODEL_DELETED').map(x=>String(x.model_id))));
      }
    } else {
      let token='';
      const prazo=Date.now()+15000;
      for(let pg=0;pg<60&&Date.now()<prazo;pg++){
        const r=await tiops(apiKey,'tiktok_search_products',{open_id:conta,page_size:100,status:'ACTIVATE',...(token?{page_token:token}:{})});
        const d=r?.data||r||{};
        for(const x of (d.products||[]))if(porAnuncio.has(String(x.id)))confirmados.set(String(x.id),new Set((x.skus||[]).map(v=>String(v.id))));
        if(confirmados.size===ids.length||!d.next_page_token||d.next_page_token===token||!d.products?.length)break;
        token=d.next_page_token;
      }
    }
  } catch { indisponivel=true; }

  // Anúncio pausado/removido ou modelo antigo pode não voltar no marketplace.
  // Confirma a venda registrada com a sessão do portal (RLS), para a mesma
  // plataforma, loja e anúncio. SKU/nome nunca comprovam uma variação.
  if (!ids.some(id=>divergentes.has(id)) && buscarVendidos && ids.some(faltaComprovar)) {
    try {
      const vendidos=await buscarVendidos();
      for (const item of vendidos) {
        const id=String(item?.id??'');
        if (item?.marketplace!==mkt || String(item.conta_id)!==conta ||
            !porAnuncio.has(id) || !(Number(item.unidades)>0)) continue;
        const variants=confirmados.get(id)||new Set();
        for(const v of (Array.isArray(item.variacoes)?item.variacoes:[])){
          const variacao=String(v?.id??'');
          if(VARIACAO.test(variacao)&&Number(v.unidades)>0)variants.add(variacao);
        }
        confirmados.set(id,variants);
      }
    } catch { indisponivel=true; }
  }
  if(ids.some(id=>divergentes.has(id)||faltaComprovar(id))) {
    if(indisponivel&&!ids.some(id=>divergentes.has(id)))throw new Error('Não foi possível validar este custo agora. Tente novamente em instantes.');
    if(ids.some(id=>divergentes.has(id)||!confirmados.has(id)))throw new Error('Não foi possível confirmar este anúncio na sua loja. Nenhum custo deste lote foi alterado.');
    throw new Error('Não foi possível confirmar esta variação na sua loja. Nenhum custo deste lote foi alterado.');
  }
  const prefixo='pv:'+encodeURIComponent(clienteId)+':'+mkt+':'+conta+':';
  const chaves=[...valorDe].map(([chave,valor])=>[prefixo+chaveGravada.get(chave),valor]);
  const custosCliente=require('./_custos-cliente');
  // Custo único: grava também a chave simples ("id" ou "id#variação"), a mesma que a equipe
  // grava e todas as telas e cálculos leem. Quem salvou por último vale nos dois lados.
  const simples=[...valorDe].map(([chave,valor])=>[chave,valor]);
  const livres=base=>simples.filter(([k])=>custosCliente.chaveSimplesLivre(base,clienteId,mkt,k));
  let historico=null, futuro=false;
  if(aPartirDe){
    // O custo que valia até a data fica guardado: as vendas de antes continuam com ele.
    const [catCli,histCli]=await Promise.all([custosCliente.lerColecao(clienteId,'custo_catalogo'),custosCliente.lerColecao(clienteId,'custo_historico')]);
    const vale=k=>{const h=Hist.valorHoje(histCli,k);return h!==undefined?h:(Number(catCli[k])>0?Number(catCli[k]):undefined);};
    const pares=chaves.map(([chave,valor])=>{
      const i=chave.lastIndexOf('#'), produto=i>chave.lastIndexOf(':')?chave.slice(0,i):null;
      const anterior=vale(chave)??(produto?vale(produto):undefined)??0;
      return [chave,Hist.registrar(histCli,chave,aPartirDe,valor,anterior)];
    });
    const anteriorDe=new Map(chaves.map(([k],i)=>[simples[i][0],Hist.valorHoje(histCli,k)??(Number(catCli[k])>0?Number(catCli[k]):undefined)]));
    let paresSimples=[];
    await custosCliente.fundirCatalogo(pares,'glr_vendas_custo_historico',base=>{
      const copia={...base};
      const ok=new Set(livres(base).map(([k])=>k));
      paresSimples=simples.filter(([k])=>ok.has(k)).map(([k,valor])=>[k,Hist.registrar(copia,k,aPartirDe,valor,Hist.valorHoje(base,k)??anteriorDe.get(k)??0)]);
      return paresSimples;
    });
    await custosCliente.fundirColecao(clienteId,[...pares,...paresSimples],'custo_historico');
    historico=Object.fromEntries(pares);
    futuro=aPartirDe>Hist.dia(Date.now()); // data ainda não chegou: o custo de hoje não muda
  }
  if(futuro)return {ok:true,chaves:{},historico,futuro:true};
  // A cópia geral, restrita à equipe, mantém a chave composta para a rotina
  // que recompõe cada coleção. A coleção do cliente é a resposta do portal.
  let gravadasSimples=[];
  await custosCliente.fundirCatalogo(chaves,undefined,base=>(gravadasSimples=livres(base)));
  await custosCliente.fundirColecao(clienteId,[...chaves,...gravadasSimples]);
  // Cadastro de Produtos com o mesmo valor (a gravação do custo já valeu; falha aqui só fica no log)
  try{ if(custosCliente.atualizarCadastro) await custosCliente.atualizarCadastro(clienteId,mkt,conta,valorDe); }
  catch(e){ console.warn('[portal custo] cadastro não atualizado:',e.message); }
  return {ok:true,chaves:Object.fromEntries(chaves),...(historico?{historico}:{})};
}

// ── Login de cliente do portal pelo servidor (só a equipe, glr_staff) ──
// 'criar'     → cria o login já com o e-mail confirmado (o cliente entra sem o e-mail
//               de confirmação); se o login já existir e não for da equipe: confirma e
//               define a senha informada.
// 'confirmar' → só marca o e-mail como confirmado (libera quem ficou preso nisso).
// 'equipe'    → login de gestor (tela Gestores): cria ou confirma o login, troca a senha
//               se informada e cadastra em glr_staff. Recusa e-mail de cliente do portal.
// 'criar'/'confirmar' nunca mexem em login da equipe nem mudam papel: equipe é só quem
// está em glr_staff. Troca de senha de acesso existente: /api/portal-password.
async function loginPortal({ tipo, email, senha }) {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new Error('SUPABASE_SERVICE_ROLE_KEY não configurada');
  email = String(email || '').trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 160) throw new Error('E-mail inválido');
  if ((tipo === 'criar' || (tipo === 'equipe' && senha)) && (typeof senha !== 'string' || senha.length < 8 || senha.length > 128)) throw new Error('Use uma senha entre 8 e 128 caracteres');
  const headers = { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
  const ir = (path, init = {}) => fetch(`${SUPABASE_URL}${path}`, { ...init, headers, signal: AbortSignal.timeout(10000) });
  const achar = async () => {
    for (let page = 1; page <= 20; page++) {
      const r = await ir(`/auth/v1/admin/users?page=${page}&per_page=100`);
      if (!r.ok) throw new Error('Não consegui consultar os logins');
      const lista = (await r.json()).users || [];
      const u = lista.find(x => String(x.email || '').toLowerCase() === email);
      if (u || lista.length < 100) return u || null;
    }
    return null;
  };
  const daEquipe = async id => { const r = await ir(`/rest/v1/glr_staff?user_id=eq.${encodeURIComponent(id)}&select=user_id`); if (!r.ok) throw new Error('Não consegui conferir a equipe'); return (await r.json()).length > 0; };
  const atualizar = async (id, campos) => { const r = await ir(`/auth/v1/admin/users/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(campos) }); if (!r.ok) throw new Error('O provedor recusou a alteração'); };
  if (tipo === 'criar') {
    const r = await ir('/auth/v1/admin/users', { method: 'POST', body: JSON.stringify({ email, password: senha, email_confirm: true }) });
    if (r.ok) return { ok: true, criado: true };
    const u = await achar();
    if (!u) throw new Error('Não consegui criar o login');
    if (await daEquipe(u.id)) throw new Error('Este e-mail é de um login da equipe GLR.');
    await atualizar(u.id, { password: senha, email_confirm: true });
    return { ok: true, criado: false, atualizado: true };
  }
  if (tipo === 'equipe') {
    const rp = await ir('/rest/v1/glr_storage?chave=eq.glr_portal_configs&select=dados');
    if (!rp.ok) throw new Error('Não consegui conferir o portal');
    const portal = (await rp.json())[0]?.dados;
    if ((Array.isArray(portal) ? portal : []).some(c => String(c?.email || '').trim().toLowerCase() === email)) throw new Error('Este e-mail é de um cliente do Portal. Use outro e-mail para o gestor.');
    let u = null, criado = false;
    if (senha) {
      const r = await ir('/auth/v1/admin/users', { method: 'POST', body: JSON.stringify({ email, password: senha, email_confirm: true }) });
      if (r.ok) { u = await r.json(); criado = true; }
    }
    if (!u) {
      u = await achar();
      if (!u) throw new Error('Não existe login com esse e-mail. Informe uma senha para criá-lo.');
      if (senha) await atualizar(u.id, { password: senha, email_confirm: true });
      else if (!u.email_confirmed_at) await atualizar(u.id, { email_confirm: true });
    }
    const rs = await ir('/rest/v1/glr_staff?on_conflict=user_id', { method: 'POST', headers: { ...headers, Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify({ user_id: u.id, ativo: true }) });
    if (!rs.ok) throw new Error('Login criado, mas não consegui liberar o acesso da equipe');
    return { ok: true, criado, equipe: true };
  }
  if (tipo === 'confirmar') {
    const u = await achar();
    if (!u) throw new Error('Não existe login com esse e-mail. Edite o acesso e defina uma senha para criá-lo.');
    if (await daEquipe(u.id)) throw new Error('Este e-mail é de um login da equipe GLR.');
    if (!u.email_confirmed_at) await atualizar(u.id, { email_confirm: true });
    return { ok: true, ja_estava: !!u.email_confirmed_at };
  }
  throw new Error('tipo inválido');
}

const nfeMod = require('./_nfe');
const estoqueMod = require('./_estoque');

async function handler(req, res) {
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const { action, params, jsonrpc } = req.body || {};
  const nativeMcp = jsonrpc === '2.0';
  if (!action && !nativeMcp) return res.status(400).json({ error: 'action obrigatória' });

  let identity;
  try { identity = await require('./_auth').access(req); }
  catch { return res.status(503).json({ error: 'Não foi possível verificar as permissões.' }); }
  if (!identity) return res.status(401).json({ error: 'Faça login para continuar.' });
  if (!['staff', 'portal'].includes(identity.role)) return res.status(403).json({ error: 'Acesso não autorizado.' });
  if (nativeMcp || action === 'get_ml_sales_ads_summary') {
    return require('./_ml-sales-ads.ts').handle(req, res, identity);
  }

  const apiKey = process.env.MCP_API_KEY;
  if (!apiKey) return res.status(500).json({ error: 'MCP_API_KEY não configurada no servidor' });
  const contasPermitidas = identity.role === 'portal' ? new Set((identity.portal?.contaIds || []).map(String)) : null;

  if (action === 'glr_login_portal') {
    if (identity.role !== 'staff') return res.status(403).json({ error: 'Acesso restrito à equipe GLR.' });
    try { return res.status(200).json(await loginPortal(params || {})); }
    catch (e) { return res.status(400).json({ error: e.message || String(e) }); }
  }

  if (!contasPermitidas && !ACOES_EQUIPE.has(action)) return res.status(403).json({ error: `Ação '${action}' não permitida via proxy` });
  let p = params || {};
  // Consulta de produtos TikTok do portal: somente a loja da sessão e os campos de leitura.
  if (contasPermitidas && action === 'tiktok_search_products') {
    if (typeof p.open_id !== 'string' || !contasPermitidas.has(p.open_id))
      return res.status(403).json({error:'Conta não vinculada ao seu acesso'});
    p = {open_id:p.open_id, status:'ACTIVATE', page_size:100,
      ...(typeof p.page_token==='string' && p.page_token ? {page_token:p.page_token} : {})};
  }
  // Produtos já chama esta ação em versões anteriores da página. No portal,
  // mantenha compatibilidade sem herdar a resposta ampla do proxy da equipe.
  if (contasPermitidas && action === 'shopee_get_models') {
    res.setHeader?.('Cache-Control', 'private, no-store');
    try {
      const modelos = await require('./_portal-variacoes-shopee').carregar({
        portal: identity.portal,
        params: p,
        consultar: (acao, args) => tiops(apiKey, acao, args, AbortSignal.timeout(6500)),
        vinculosDoCliente: async clienteId => {
          const url = 'glr_storage?chave=eq.glr_mc_vinculos&select=dados';
          const r = await sbSvc(url, { signal: AbortSignal.timeout(3500) });
          if (!r.ok) throw new Error('Vínculos indisponíveis.');
          const rows = await r.json();
          return Array.isArray(rows) ? rows[0]?.dados?.[clienteId] : [];
        },
      });
      gravarConsumoTelas();
      return res.status(200).json(modelos);
    } catch (e) {
      return Number.isInteger(e.status) ? res.status(e.status).json({ error: e.message })
        : res.status(502).json({ error: 'Não foi possível consultar as variações na Shopee. Tente novamente.' });
    }
  }
  if (action === 'shopee_get_item_promotion') {
    if (identity.role !== 'staff') return res.status(403).json({ error: 'Acesso restrito à equipe GLR.' });
    const idValido = v => /^\d{1,16}$/.test(String(v ?? '')) && Number.isSafeInteger(Number(v)) && Number(v) > 0;
    if (!idValido(p.shopId) || !Array.isArray(p.item_id_list) || !p.item_id_list.length || p.item_id_list.length > 50 || !p.item_id_list.every(idValido)) {
      return res.status(400).json({ error: 'Informe a loja Shopee e até 50 anúncios válidos.' });
    }
    p = {shopId:String(p.shopId),item_id_list:[...new Set(p.item_id_list.map(Number))]};
  }
  if (action === 'glr_shopee_criar_desconto' || action === 'glr_shopee_adicionar_desconto') {
    if (identity.role !== 'staff') return res.status(403).json({error:'Acesso restrito à equipe GLR.'});
    try {
      const prazo=Date.now()+35000;
      const t=(a,q)=>tiops(apiKey,a,q,AbortSignal.timeout(Math.max(1,Math.min(10000,prazo-Date.now()))));
      const mod=require('./_shopee-discount-create');
      const fluxo=action==='glr_shopee_adicionar_desconto'?mod.adicionarExistente:mod.criar;
      return res.status(200).json(await fluxo(t,p));
    } catch(e) { return res.status(400).json({error:e.message||'Não foi possível enviar o desconto.'}); }
  }
  if (action === 'glr_preco_ler' || action === 'glr_preco_aplicar') {
    if (identity.role !== 'staff') return res.status(403).json({ error: 'Acesso restrito à equipe GLR.' });
    try {
      const fim = Date.now() + 55000;
      const t = (a, q) => tiops(apiKey, a, q, AbortSignal.timeout(Math.max(1000, Math.min(15000, fim - Date.now()))));
      const mod = require('./_preco-lote');
      return res.status(200).json(await (action === 'glr_preco_ler' ? mod.ler : mod.aplicar)(t, p));
    } catch (e) { return res.status(400).json({ error: e.message || 'Não foi possível mudar o preço.' }); }
  }
  if (action === 'glr_prazo_ler' || action === 'glr_prazo_aplicar') {
    if (identity.role !== 'staff') return res.status(403).json({ error: 'Acesso restrito à equipe GLR.' });
    try {
      const fim = Date.now() + 55000;
      const t = (a, q) => tiops(apiKey, a, q, AbortSignal.timeout(Math.max(1000, Math.min(15000, fim - Date.now()))));
      const mod = require('./_prazo-despacho');
      return res.status(200).json(await (action === 'glr_prazo_ler' ? mod.ler : mod.aplicar)(t, p));
    } catch (e) { return res.status(400).json({ error: e.message || 'Não foi possível mudar o prazo.' }); }
  }
  if (action === 'glr_ml_aderir_pix') {
    if (identity.role !== 'staff') return res.status(403).json({ error: 'Acesso restrito à equipe GLR.' });
    try {
      const t = (a, q) => tiops(apiKey, a, q, AbortSignal.timeout(12000));
      return res.status(200).json(await require('./_ml-pix').aderir(t, p));
    } catch (e) { return res.status(400).json({ error: e.message || 'Não foi possível aderir à campanha Pix.' }); }
  }
  if (action === 'glr_shopee_editar_desconto') {
    if (identity.role !== 'staff') return res.status(403).json({ error: 'Acesso restrito à equipe GLR.' });
    const editar = require('./_shopee-discount-edit').editar;
    try {
      const t = (a, q) => tiops(apiKey, a, q, AbortSignal.timeout(9000));
      return res.status(200).json(await editar(t, p));
    } catch (e) { return res.status(400).json({ error: e.message || 'Não foi possível editar o desconto.' }); }
  }
  if (contasPermitidas) {
    // Portal: apenas consultas explicitamente permitidas e custo validado.
    if ((!ALLOWED_ACTIONS.has(action) && !CRIACAO_PORTAL.has(action) && action !== 'glr_portal_salvar_custo' && action !== 'glr_portal_produtos' && !/^glr_nfe_|^glr_estoque_|^glr_portal_(ncm|salvar_ncm)$/.test(action) && !CATALOGO_LIVRE.has(action)) || action === 'raw' || BLOQUEADAS_PORTAL.test(action)) return res.status(403).json({ error: 'Ação não disponível no portal' });
    // Consulta de catálogo não precisa de conta, mas se vier uma, tem que ser do cliente
    // (senão o cliente usaria a conexão de outra loja na Tiops).
    if (CATALOGO_LIVRE.has(action)) {
      const contasCat = CAMPOS_CONTA.map(k => p[k]).filter(v => v != null && v !== '').map(String);
      if (contasCat.some(c => !contasPermitidas.has(c))) return res.status(403).json({ error: 'Conta não vinculada ao seu acesso' });
    }
    if (action !== 'list_accounts' && action !== 'glr_portal_produtos' && !/^glr_nfe_|^glr_estoque_|^glr_portal_(ncm|salvar_ncm)$/.test(action) && !CATALOGO_LIVRE.has(action)) { // as ações glr_nfe_*/ncm conferem a conta por conta própria
      const contas = CAMPOS_CONTA.map(k => p[k]).filter(v => v != null && v !== '').map(String);
      if (!contas.length) return res.status(403).json({ error: 'Informe a conta da consulta' });
      if (contas.some(c => !contasPermitidas.has(c))) return res.status(403).json({ error: 'Conta não vinculada ao seu acesso' });
    }
  }

  // Custo do produto lançado pelo cliente no portal (tela Produtos). O banco não
  // deixa o portal gravar; aqui o servidor confere que cada anúncio é da conta
  // do cliente e grava só essas chaves no catálogo de custos.
  // ── Notas fiscais e NCM (api/_nfe.js) — só o portal, cada cliente com a própria chave do emissor ──
  if (/^glr_nfe_|^glr_estoque_|^glr_portal_(ncm|salvar_ncm)$/.test(action)) {
    if (!contasPermitidas) return res.status(403).json({ error: 'Somente para o portal do cliente' });
    // Notas é módulo liberado por acesso (Portal Clientes → "Liberar notas"); NCM e estoque seguem livres
    if (/^glr_nfe_/.test(action) && identity.portal?.notas !== true) return res.status(403).json({ error: 'A tela Notas não está liberada para o seu acesso. Fale com a GLR.' });
    const cli = String(identity.portal?.clienteId ?? '');
    if (!cli) return res.status(403).json({ error: 'Acesso sem cliente vinculado' });
    const t = async (a, q) => { const j = await tiops(apiKey, a, q); if (typeof j?.error === 'string' && j.error.trim()) throw new Error(j.error); if (j?.status && j.status !== 200 && j?.data?.error) throw new Error(j.data.error); return j; };
    const minhaConta = (mkt, conta) => ['ml', 'shopee'].includes(mkt) && contasPermitidas.has(String(conta));
    try {
      if (/^glr_estoque_/.test(action)) {
        const lc = await t('list_accounts', {});
        const contas = (lc?.data?.accounts || lc?.accounts || []).filter(c => contasPermitidas.has(String(c.external_id)))
          .map(c => ({ mkt: /shopee/i.test(c.marketplace) ? 'shopee' : /meli|mercado|^ml$/i.test(c.marketplace) ? 'ml' : null, id: String(c.param_to_use?.shopId || c.param_to_use?.meliUserId || c.external_id) })).filter(c => c.mkt);
        if (action === 'glr_estoque_listar') return res.status(200).json(await estoqueMod.listar(t, cli, contas));
        // anúncios vêm da tela: só passa o que for das contas do cliente
        const limpa = arr => (Array.isArray(arr) ? arr : []).filter(a => minhaConta(a?.mkt, a?.conta)).slice(0, 50).map(a => ({ mkt: a.mkt, conta: String(a.conta), id: String(a.id), var: a.var ? String(a.var) : null, full: !!a.full, estoque: a.estoque == null ? null : Number(a.estoque) }));
        if (action === 'glr_estoque_salvar') {
          const anuncios = limpa(p.anuncios);
          if (!anuncios.length) return res.status(403).json({ error: 'Nenhum anúncio das suas contas' });
          return res.status(200).json(await estoqueMod.salvarProduto(t, cli, { chave: String(p.chave || '').slice(0, 200), nome: p.nome, sku: p.sku, estoque: p.estoque, anuncios }));
        }
        if (action === 'glr_estoque_ativar') {
          const produtos = (Array.isArray(p.produtos) ? p.produtos : []).slice(0, 5000).map(x => ({ chave: String(x.chave || '').slice(0, 200), nome: x.nome, sku: x.sku, anuncios: limpa(x.anuncios) })).filter(x => x.chave && x.anuncios.length);
          return res.status(200).json(await estoqueMod.ativar(t, cli, !!p.ativo, produtos));
        }
      }
      if (action === 'glr_nfe_status') return res.status(200).json(await nfeMod.status(cli));
      if (action === 'glr_nfe_chave') return res.status(200).json(p.remover ? await nfeMod.removerChave(cli) : await nfeMod.salvarChave(cli, p.chave));
      if (action === 'glr_nfe_pedidos') {
        const lc = await t('list_accounts', {});
        const contas = (lc?.data?.accounts || lc?.accounts || []).filter(c => contasPermitidas.has(String(c.external_id)))
          .map(c => ({ mkt: /shopee/i.test(c.marketplace) ? 'shopee' : /meli|mercado|^ml$/i.test(c.marketplace) ? 'ml' : null, id: String(c.param_to_use?.shopId || c.param_to_use?.meliUserId || c.external_id) }))
          .filter(c => c.mkt && (!p.conta || c.id === String(p.conta)));
        return res.status(200).json(await nfeMod.pedidosAEnviar(t, cli, contas));
      }
      if (action === 'glr_nfe_previa' || action === 'glr_nfe_emitir') {
        if (!minhaConta(p.mkt, p.conta)) return res.status(403).json({ error: 'Conta não vinculada ao seu acesso' });
        return res.status(200).json(await nfeMod.previaOuEmitir(t, cli, { mkt: p.mkt, conta: String(p.conta), pedido: String(p.pedido || ''), orderIds: (Array.isArray(p.orderIds) ? p.orderIds : []).map(String).slice(0, 20), empresaId: String(p.empresaId || ''), ambiente: p.ambiente === 'producao' ? 'producao' : 'homologacao' }, action === 'glr_nfe_emitir'));
      }
      if (action === 'glr_nfe_nota') return res.status(200).json(await nfeMod.consultarNota(cli, String(p.id || '')));
      if (action === 'glr_nfe_danfe') return res.status(200).json(await nfeMod.danfe(cli, String(p.id || ''), p.formato));
      if (action === 'glr_portal_ncm') {
        const cat = await nfeMod.lerNcm();
        const pedidos = (Array.isArray(p.itens) ? p.itens : []).slice(0, 3000)
          .filter(x => x && (x.mkt === 'ml' || x.mkt === 'shopee')) // NCM só existe para ML e Shopee
          .map(x => ({ conta: String(x.conta || ''), id: String(x.id || ''), ml: x.mkt === 'ml' }))
          .filter(x => x.conta && x.id && contasPermitidas.has(x.conta));
        const porConta = new Map();
        for (const it of pedidos) {
          const g = porConta.get(it.conta) || { ml: it.ml, ids: [] };
          g.ids.push(it.id); porConta.set(it.conta, g);
        }
        const out = {};
        for (const [conta, g] of porConta) try {
          const donos = new Set();
          if (g.ml) for (let i = 0; i < g.ids.length; i += 20) {
            const r = await t('get_items', { meliUserId: conta, ids: g.ids.slice(i, i + 20) });
            for (const e of (Array.isArray(r?.data) ? r.data : (Array.isArray(r) ? r : []))) { const b = e?.body || e; if (b?.id && String(b.seller_id) === conta) donos.add(String(b.id)); }
          } else for (let i = 0; i < g.ids.length; i += 50) {
            const r = await t('shopee_get_items_batch', { shopId: conta, item_id_list: g.ids.slice(i, i + 50).map(Number) });
            for (const d of (r?.data?.response?.item_list || r?.response?.item_list || [])) donos.add(String(d.item_id));
          }
          for (const id of donos) { const n = nfeMod.ncmDe(cat, conta, id); if (n) out[id] = n; }
        } catch (e) { console.warn('[portal-ncm] conta sem leitura', e.message); } // uma loja com erro não apaga o NCM das outras
        return res.status(200).json({ ncm: out });
      }
      if (action === 'glr_portal_salvar_ncm') { // confere que cada anúncio é da conta do cliente (como o custo)
        const conta = String(p.meliUserId || p.shopId || '');
        if (!contasPermitidas.has(conta)) return res.status(403).json({ error: 'Conta não vinculada ao seu acesso' });
        const pedidos = new Map((Array.isArray(p.itens) ? p.itens : []).slice(0, 100).map(x => [String(x.id), String(x.ncm || '')]));
        const ok = [];
        const ids = [...pedidos.keys()];
        if (p.meliUserId) for (let i = 0; i < ids.length; i += 20) {
          const r = await t('get_items', { meliUserId: conta, ids: ids.slice(i, i + 20) });
          for (const e of (Array.isArray(r?.data) ? r.data : (Array.isArray(r) ? r : []))) { const b = e?.body || e; if (b?.id && String(b.seller_id) === conta && pedidos.has(String(b.id))) ok.push({ id: String(b.id), ncm: pedidos.get(String(b.id)) }); }
        } else for (let i = 0; i < ids.length; i += 50) {
          const r = await t('shopee_get_items_batch', { shopId: conta, item_id_list: ids.slice(i, i + 50).map(Number) });
          for (const d of (r?.data?.response?.item_list || r?.response?.item_list || [])) if (pedidos.has(String(d.item_id))) ok.push({ id: String(d.item_id), ncm: pedidos.get(String(d.item_id)) });
        }
        if (!ok.length) return res.status(400).json({ error: 'Nenhum anúncio desta conta encontrado' });
        await nfeMod.salvarNcm(ok.map(x => ({ ...x, conta })));
        return res.status(200).json({ ok: true, salvos: ok.length });
      }
      return res.status(400).json({ error: 'Ação de nota inválida' });
    } catch (e) { return res.status(400).json({ error: e.message || String(e) }); }
  }

  // Produtos cadastrados pela equipe (custo, foto, SKU) — só os do cliente logado e só
  // os anúncios das contas dele. O banco não deixa o portal ler glr_produtos inteiro.
  if (action === 'glr_portal_produtos') {
    if (!contasPermitidas) return res.status(403).json({ error: 'Somente para o portal do cliente' });
    try {
      const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
      const r = await fetch(`${SUPABASE_URL}/rest/v1/glr_storage?chave=in.(glr_produtos,glr_produtos_cfg)&select=chave,dados`, { headers: { apikey: key, Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(10000) });
      if (!r.ok) throw new Error('Não consegui ler os produtos');
      const colecoes = Object.fromEntries((await r.json()).map(x=>[x.chave,x.dados]));
      const todos = colecoes.glr_produtos;
      const cli = String(identity.portal?.clienteId ?? '');
      const produtos = (Array.isArray(todos) ? todos : []).filter(x => cli && String(x?.clienteId) === cli).map(x => {
        const anuncios = (Array.isArray(x.anuncios) ? x.anuncios : []).filter(a => contasPermitidas.has(String(a.conta)));
        const ids = new Set(anuncios.map(a => String(a.id)));
        const custosVariacao = Object.fromEntries(Object.entries(x.custosVariacao || {}).filter(([k]) => {
          const id=k.slice(0,k.lastIndexOf('#')),varId=k.slice(k.lastIndexOf('#')+1);
          return ids.has(id) && (/^[0-9]{1,30}$/.test(varId || '') || (anuncios.some(a=>a.mkt==='magalu'&&String(a.id)===id) && /^[A-Za-z0-9._-]{1,100}$/.test(varId)));
        }));
        return {id:x.id,clienteId:x.clienteId,porConta:!!colecoes.glr_produtos_cfg?.[cli]?.porConta,sku:x.sku||'',nome:x.nome||'',imagem:x.imagem||'',
          custo:x.custo||0,custoExtra:x.custoExtra||0,custosVariacao,anuncios};
      });
      return res.status(200).json({ produtos });
    } catch (e) { return res.status(500).json({ error: e.message }); }
  }

  if (action === 'glr_portal_salvar_custo') {
    if (!contasPermitidas) return res.status(403).json({ error: 'Somente para o portal do cliente' });
    const buscarVendidos = async () => {
      const r=await sbSvc('rpc/glr_portal_produtos_vendidos', {
        method:'POST', headers:{Authorization:req.headers.authorization}, body:'{}',
        signal:AbortSignal.timeout(9000)
      });
      if(!r.ok)throw new Error('Histórico indisponível');
      const rows=await r.json();
      if(!Array.isArray(rows))throw new Error('Histórico indisponível');
      return rows;
    };
    try {
      const resposta=await salvarCustoPortal(apiKey,p,String(identity.portal?.clienteId||''),contasPermitidas,buscarVendidos);
      console.info('[portal-custo] confirmado');
      return res.status(200).json(resposta);
    } catch (e) {
      console.warn('[portal-custo] recusado');
      return res.status(400).json({error:e.message});
    }
  }

  try {
    consumo.contar(action); gravarConsumoTelas();
    const resp = await fetch('https://mcp.tiops.com.br', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey },
      body: JSON.stringify({ action, params: p }),
    });
    const data = await resp.json();
    // Lista de contas: o cliente do portal só enxerga as dele
    if (contasPermitidas && action === 'list_accounts') {
      const filtra = arr => (Array.isArray(arr) ? arr : []).filter(c => contasPermitidas.has(String(c.external_id)));
      if (Array.isArray(data?.accounts)) data.accounts = filtra(data.accounts);
      if (Array.isArray(data?.data?.accounts)) data.data.accounts = filtra(data.data.accounts);
      if (Array.isArray(data?.data)) data.data = filtra(data.data);
      delete data.current;
    }
    return res.status(resp.ok ? 200 : resp.status).json(data);
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
}
handler.ACOES_EQUIPE = ACOES_EQUIPE;
module.exports = handler;
