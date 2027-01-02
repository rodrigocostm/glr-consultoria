'use strict';
// ============================================================
// GLR Consultoria — Agentes executores: envio e desfazer
// ------------------------------------------------------------
// enviar(h, acao, payload) faz UMA mudança no canal pelos mesmos caminhos conferidos das telas
// e só devolve { rollback?, resultado } depois que o canal confirmou. Falha = exceção.
// executar() e desfazer() reservam a linha antes (troca de status), releem a política e o botão
// de emergência e registram o resultado. Nenhum dos dois envia nada em simulação.
// ============================================================
const P = require('./_executor-politica');
const PT = require('./_agente-preco-titulo');
const Tim = require('./_tim-execucao');
const Promo = require('./_executor-promo-trava');
const ML = require('../js/promocoes-ml-aplicar');

const dado = r => r?.data ?? r, limpo = e => String(e?.message || e).slice(0, 400);
const TABELA = 'glr_acao_fila';

async function enviar(h, a, p) {
  const { t } = h, mkt = a.marketplace, conta = a.conta_id;
  if (!p?.k) throw new Error('Esta ação é só para uma pessoa resolver.');
  if (p.k === 'preco') {
    const cli = (await h.lerStorage('glr_clientes') || []).find(c => String(c.id) === String(a.cliente_id)); if (!cli) throw new Error('Cliente não encontrado.');
    const conferir = require('./_preco-trava').criar({ sbSelect: h.sbSelect, lerStorage: h.lerStorage, t })({ mkt, conta, item: a.item_id, cliente: cli });
    const r = await PT.aplicarMudanca(t, mkt, conta, a.item_id, { acao: 'preco', pct: p.pct }, conferir);
    if (!r.ok) throw new Error(r.erro);
    return { resultado: { de: r.de, para: r.para, linhas: r.linhas }, rollback: { k: 'preco_volta', de: r.para, para: r.de, linhas: r.linhas } };
  }
  if (p.k === 'preco_volta') {
    // só volta se o preço ainda for o que o agente deixou; se alguém mexeu depois, uma pessoa decide
    const era = new Map((p.linhas || []).map(v => [String(v.variacao), v])), conferir = linhas => linhas.every(v => { const x = era.get(String(v.variacao)); return x && Math.abs(x.para - v.de) < 0.005 && Math.abs(x.de - v.para) < 0.03; }) ? { ok: true } : { ok: false, erro: 'O preço mudou depois do ajuste do agente. Volte pelo painel do marketplace.' };
    const r = await require('./_preco-lote').aplicarGuardado(t, { mkt, conta, id: a.item_id, pct: (p.para / p.de - 1) * 100 }, conferir);
    if (!r.ok) throw new Error(r.erro);
    return { resultado: { de: r.de, para: r.para } };
  }
  if (p.k === 'titulo') {
    const r = await PT.aplicarMudanca(t, mkt, conta, a.item_id, { acao: 'anuncio', para: p.para });
    if (!r.ok) throw new Error(r.erro);
    return { resultado: { titulo: p.para } };
  }
  if (p.k === 'descricao') {
    await t('update_description', { meliUserId: conta, item_id: a.item_id, plain_text: p.texto });
    const lido = dado(await t('get_description', { meliUserId: conta, item_id: a.item_id }));
    const n = s => String(s || '').replace(/\s+/g, ' ').trim();
    if (n(lido?.plain_text) !== n(p.texto)) throw new Error('O Mercado Livre não mostrou a descrição nova.');
    return { resultado: { tamanho: p.texto.length } };
  }
  if (p.k === 'ficha') {
    await t('raw_write', { method: 'PUT', path: `/items/${a.item_id}`, meliUserId: conta, body: { attributes: p.attributes } });
    const lido = dado(await t('raw_read', { method: 'GET', path: `/items/${a.item_id}?attributes=id,attributes`, meliUserId: conta })), v = id => lido?.attributes?.find(x => x.id === id)?.value_id ?? null;
    if (!p.attributes.every(x => String(v(x.id) ?? '') === String(x.value_id ?? ''))) throw new Error('O Mercado Livre não mostrou a ficha nova.');
    return { resultado: { campos: p.attributes.length } };
  }
  if (p.k === 'promo_ml') {
    const ler = () => lerPromoML(h,a,p);
    const primeira = await ler();
    const margens = await Promo.conferirML(h,a,p,primeira.item,primeira.promo);
    // Não usa a margem da proposta nem aceita um tipo de promoção diferente.
    const fresca = await ler();
    if (assinaturaML(primeira) !== assinaturaML(fresca)) throw new Error('Preço, variações ou condições da campanha mudaram durante a conferência.');
    const params = ML.parametros(fresca.promo,a.item_id,p.preco,conta,new Date(h.agora()));
    const esperado = { tipo:p.tipo,id:p.id||null,preco:p.preco, margem:margens };
    // Reserva a confirmação ANTES da única escrita. Se a função cair ou o
    // provedor devolver erro depois de receber, a próxima rodada só relê.
    await marcarEnvio(h,a,esperado);
    try { await t('ml_add_promotion_items',params); } catch (_) { /* ainda pode ter chegado */ }
    const confirmado = await confirmarML(h,a,esperado).catch(()=>null);
    return confirmado || { pendente:true,resultado:{...esperado,confirmacao_pendente:true,texto:'Aguardando o Mercado Livre mostrar esta promoção no preço exato. Não será reenviada.'} };
  }
  if (p.k === 'promo_ml_sair') {
    await t('raw_write', { method: 'DELETE', path: `/seller-promotions/items/${a.item_id}?app_version=v2&promotion_type=${encodeURIComponent(p.tipo)}${p.id ? `&promotion_id=${encodeURIComponent(p.id)}` : ''}`, meliUserId: conta });
    const { promos } = await Tim.lerML(t, conta, a.item_id);
    if (promos.some(x => x.type === p.tipo && (!p.id || String(x.id) === String(p.id)) && ['started', 'pending'].includes(x.status))) throw new Error('A promoção ainda aparece no anúncio. Confira em alguns minutos.');
    return { resultado: { saiu: true } };
  }
  if (p.k === 'promo_shopee') {
    const ler = async () => {
      const r=await t('shopee_get_items_batch',{shopId:conta,item_id_list:[Number(a.item_id)]});
      const d=r?.data?.response??r?.response??r?.data??r;
      const it=d?.item_list?.find(v=>String(v.item_id)===String(a.item_id));
      if(!it||it.item_status!=='NORMAL'||![false,0,'false'].includes(it.has_model)||it.shop_id!=null&&String(it.shop_id)!==String(conta)) throw new Error('Não consegui confirmar o anúncio Shopee sem variações nesta loja.');
      const x = await Tim.lerShopee(t,conta,a.item_id);
      if (x.modelos.length) throw new Error('Promoção automática Shopee ainda não confirma custo de todas as variações.');
      const cheio=x.item.cheio, preco=Math.ceil(cheio*(1-Number(p.desconto)/100)-1e-7) /* arredonda para cima: o desconto efetivo nunca passa do pedido */;
      if (!cheio||x.item.atual!==cheio||Math.abs(cheio/100-Number(a.antes?.valor))>0.01||!(preco>0&&preco<cheio)) throw new Error('O preço mudou ou já existe desconto no anúncio.');
      return {de:cheio,preco,ids:[null],extra:0,criado:Number(it.create_time)||null};
    };
    // produto novo (desconto de entrada): margem pela tabela da Shopee, sem repasse no preço novo
    const conferir=x=>p.novo===true&&a.tipo==='desconto_entrada'?Promo.conferirShopeeNovo(h,a,x):Promo.conferirShopee(h,a,x);
    const x=await ler(), margem=await conferir(x);
    const dias=p.novo===true&&a.tipo==='desconto_entrada'?14:7;
    const ini=Math.floor((h.agora()+65*60e3)/1000), fim=ini+dias*86400, nome=`GLR ${a.id}`;
    let escrevendo=false, esperado={preco:x.preco/100,margem,ini,fim,nome};
    const call=async (acao,q)=>{
      if (['shopee_add_discount','shopee_add_discount_item'].includes(acao)) {
        const nova=await ler(); if (nova.de!==x.de||nova.preco!==x.preco) throw new Error('O preço mudou antes do envio.');
        esperado={...esperado,margem:await conferir(nova),...(q.discount_id?{discount_id:String(q.discount_id)}:{})};
        await marcarEnvio(h,a,esperado); escrevendo=true;
      }
      return t(acao,q);
    };
    let r;
    try { r=await require('./_shopee-discount-create').criar(call,{shopId:conta,item_id:Number(a.item_id),confirmado:true,limite:0,model_id:0,preco_cheio_centavos:x.de,preco_centavos:x.preco,nome,ini,fim},Math.floor(h.agora()/1000)); }
    catch(e) { if(!escrevendo) throw e; r={ok:false,mensagem:limpo(e)}; }
    if (r.ok) return {resultado:{...esperado,discount_id:String(r.discount_id),texto:'Desconto e preço conferidos na Shopee.'},rollback:{k:'promo_shopee_sair',discount_id:String(r.discount_id),ini}};
    if (!escrevendo || r.recusada) throw new Error(r.mensagem||'Shopee não confirmou o desconto.'); // recusada: nada criado, vira falha comum
    return {pendente:true,resultado:{...esperado,...(r.discount_id||r.retomar_id?{discount_id:String(r.discount_id||r.retomar_id)}:{}),confirmacao_pendente:true,texto:r.mensagem||'Aguardando confirmação do desconto na Shopee. Não será reenviado.'}};
  }
  if (p.k === 'promo_shopee_sair') {
    await t(Date.now() / 1000 < p.ini ? 'shopee_delete_discount' : 'shopee_end_discount', { shopId: conta, discount_id: Number(p.discount_id) });
    return { resultado: { encerrado: p.discount_id } };
  }
  if (p.k === 'catalogo_optin') {
    // confere antes: anúncio desta loja, ativo, fora do catálogo e ainda elegível para o mesmo produto
    const lerItem = async id => dado(await t('raw_read', { method: 'GET', path: `/items/${id}?attributes=id,seller_id,status,catalog_listing,catalog_product_id,tags,price`, meliUserId: conta }));
    const it = await lerItem(a.item_id);
    if (it?.id !== a.item_id || String(it.seller_id) !== String(conta) || it.status !== 'active') throw new Error('O anúncio não está ativo nesta loja.');
    if (it.catalog_listing || String(it.catalog_product_id || '') !== String(p.product_id) || !(it.tags || []).includes('catalog_listing_eligible')) throw new Error('O anúncio não está mais elegível para este produto de catálogo.');
    const r = await t('ml_catalog_optin', { meliUserId: conta, item_id: a.item_id, product_id: p.product_id });
    const novo = dado(r)?.body || dado(r), id = String(novo?.id || '');
    if (!/^MLB\d{6,14}$/.test(id)) throw new Error(String(r?.error || novo?.message || 'O Mercado Livre não devolveu a publicação de catálogo.').slice(0, 200));
    const lido = await lerItem(id);
    if (lido?.id !== id || !lido.catalog_listing || String(lido.catalog_product_id || '') !== String(p.product_id)) throw new Error('O Mercado Livre não mostrou a publicação de catálogo nova.');
    return { resultado: { publicacao: id, preco: Number(lido.price) || null }, rollback: { k: 'catalogo_sair', item_id: id } };
  }
  if (p.k === 'catalogo_sair') {
    if (!/^MLB\d{6,14}$/.test(String(p.item_id))) throw new Error('Publicação de catálogo inválida.');
    try { await t('pause_item', { meliUserId: conta, item_id: p.item_id }); } catch (_) { /* a leitura abaixo confirma */ }
    const lido = dado(await t('raw_read', { method: 'GET', path: `/items/${p.item_id}?attributes=id,status`, meliUserId: conta }));
    if (!['paused', 'closed'].includes(lido?.status)) throw new Error('A publicação de catálogo ainda aparece ativa. Pause pelo painel do Mercado Livre.');
    return { resultado: { pausada: p.item_id } };
  }
  if (p.k === 'foto_capa' || p.k === 'foto_capa_volta' || p.k === 'fotos_lista') {
    // Shopee: a capa é a primeira foto. Só troca se as fotos ainda forem as da proposta (ou, ao voltar, se a capa ainda for a do agente)
    const fotos = async () => { const r = dado(await t('shopee_get_items_batch', { shopId: conta, item_id_list: [Number(a.item_id)] })); return ((r?.response || r)?.item_list || [])[0]?.image?.image_id_list || []; };
    const atual = await fotos(), igual = (x, y) => x.length === y.length && x.every((v, i) => v === y[i]);
    if (p.k === 'foto_capa_volta') {
      if (!Array.isArray(p.ids) || !p.ids.length) throw new Error('Sem as fotos de antes para voltar.');
      if (p.novo && atual[0] !== p.novo) throw new Error('A capa mudou depois da troca do agente. Volte pelo painel da Shopee.');
      await t('shopee_update_item', { shopId: conta, item_id: Number(a.item_id), image: { image_id_list: p.ids } });
      if (!igual(await fotos(), p.ids)) throw new Error('A Shopee não mostrou as fotos de antes.');
      return { resultado: { voltou: p.ids.length } };
    }
    if (p.k === 'fotos_lista') {
      // todas as fotos: sobe as recortadas, mantém as outras pelo id, na ordem proposta
      if (!igual(atual, p.ids_antes || [])) throw new Error('As fotos do anúncio mudaram depois da proposta. Gere as fotos de novo.');
      const lista = [];
      for (const f of (p.itens || []).slice(0, 9)) {
        if (f.id) { if (!atual.includes(f.id)) throw new Error('Foto mantida não está mais no anúncio.'); lista.push(f.id); continue; }
        if (!/^https:\/\//.test(String(f.url || ''))) throw new Error('Foto nova sem endereço válido.');
        const up = dado(await t('shopee_upload_image', { shopId: conta, image_url: f.url })), id = up?.response?.image_info?.image_id || up?.image_info?.image_id;
        if (!id) throw new Error('A Shopee não aceitou uma das fotos novas.');
        lista.push(id);
      }
      if (!lista.length) throw new Error('Nenhuma foto para enviar.');
      await t('shopee_update_item', { shopId: conta, item_id: Number(a.item_id), image: { image_id_list: lista } });
      if (!igual(await fotos(), lista)) throw new Error('A Shopee não mostrou as fotos novas.');
      return { resultado: { fotos: lista.length, novas: (p.itens || []).filter(f => !f.id).length }, rollback: { k: 'foto_capa_volta', ids: p.ids_antes, novo: lista[0] } };
    }
    if (!/^https:\/\//.test(String(p.url || '')) || !igual(atual, p.ids_antes || [])) throw new Error('As fotos do anúncio mudaram depois da proposta. Gere a capa de novo.');
    const up = dado(await t('shopee_upload_image', { shopId: conta, image_url: p.url })), novo = up?.response?.image_info?.image_id || up?.image_info?.image_id;
    if (!novo) throw new Error('A Shopee não aceitou a foto nova.');
    const lista = [novo, ...p.ids_antes].slice(0, 9);
    await t('shopee_update_item', { shopId: conta, item_id: Number(a.item_id), image: { image_id_list: lista } });
    const lido = await fotos();
    if (lido[0] !== novo) throw new Error('A Shopee não mostrou a capa nova.');
    return { resultado: { capa: novo, fotos: lido.length }, rollback: { k: 'foto_capa_volta', ids: p.ids_antes, novo } };
  }
  if (p.k === 'tiops') { await t(p.acao, p.params); return { resultado: { ok: true } }; }
  if (p.k === 'adman') {
    const ad = await h.adman(); if (!ad) throw new Error('A Adman não está conectada.');
    const x = p.acao;
    if (x.desfazer && /^pausar/.test(x.acao)) {
      const [acao, campo, id] = x.adgroup_id ? ['update_adgroup_status', 'adgroupId', x.adgroup_id] : ['update_campaign_status', 'campaignId', x.campaign_id];
      await ad.chamar(acao, { marketplace: 'meli', custId: conta, [campo]: id, body: { status: 'active' } });
    } else await require('./_agente-ml-adman').aplicar(ad, conta, x);
    return { resultado: { ok: true } };
  }
  if (p.k === 'responder') { await t('ml_answer_question', { meliUserId: conta, question_id: p.question_id, text: p.texto }); return { resultado: { enviada: true } }; }
  if (p.k === 'fabrica') {
    if(!(await contaDoCliente(h,{...a,marketplace:p.fonte?.mkt,conta_id:p.fonte?.conta})))throw Error('A origem do anúncio não pertence a este cliente.');
    if(String(p.destino)!==a.marketplace+':'+a.conta_id)throw Error('Destino diferente da conta autorizada.');
    const fotos = await fotosDe(t, p.fonte); if (!fotos.length) throw new Error('Não consegui ler as fotos do anúncio original.');
    const [linha] = await h.inserirNovas('glr_fabrica_itens', [{ cliente_id: String(a.cliente_id), origem: 'equipe', lote: 'Agente de expansão', entrada: { ...p.entrada, obs: `Copiado do anúncio ${p.fonte.item_id}.` }, fotos, destinos: [p.destino] }], 'id');
    return { resultado: { fabrica_id: linha.id }, rollback: { k: 'fabrica_descartar', id: linha.id } };
  }
  if (p.k === 'fabrica_descartar') {
    const r = await h.mudar('glr_fabrica_itens', `id=eq.${p.id}&status=in.(recebido,revisar,aprovacao,ajuste,erro)`, { status: 'descartado' });
    if (!r.length) throw new Error('O item já foi publicado ou está em andamento na Fábrica. Resolva por lá.');
    return { resultado: { descartado: p.id } };
  }
  throw new Error('Tipo de ação desconhecido.');
}

async function fotosDe(t, f) {
  const urls = f.mkt === 'ml'
    ? (dado(await t('raw_read', { method: 'GET', path: `/items/${f.item_id}?attributes=id,pictures`, meliUserId: f.conta }))?.pictures || []).map(x => x.secure_url || x.url)
    : ((r => r?.response || r)(dado(await t('shopee_get_items_batch', { shopId: f.conta, item_id_list: [Number(f.item_id)] })))?.item_list?.[0]?.image?.image_url_list || []);
  return urls.filter(u => /^https:\/\//.test(u || '')).slice(0, 9).map(url => ({ url, fora: true }));
}

const lerAcao = async (h, id) => (await h.sbSelect(TABELA, `id=eq.${Number(id) || 0}&select=*`))[0] || null;
const emergencia = async h => !!(await h.lerStorage('glr_executor'))?.global?.kill;
const contaDoCliente = async (h, a) => {
  const { contasAtivas } = require('./_central-rentabilidade');
  const [clientes, vinc, inativas] = await Promise.all([h.lerStorage('glr_clientes'), h.lerStorage('glr_mc_vinculos'), h.lerStorage('glr_contas_inativas')]);
  return String(contasAtivas(clientes, vinc, inativas || {}).get(`${a.marketplace}:${a.conta_id}`)?.cliente.id) === String(a.cliente_id);
};

// Promoções: só considera confirmação o tipo, a campanha e o preço exatos.
async function listaML(h,a) {
  const r=await h.t('ml_item_promotions',{meliUserId:a.conta_id,item_id:a.item_id});
  const ls=r?.items||r?.data?.items||(Array.isArray(r?.data)?r.data:Array.isArray(r)?r:null);
  if (!Array.isArray(ls)) throw new Error('Não consegui ler as promoções da loja.');
  return ls;
}
async function lerPromoML(h,a,p) {
  const [{item},promos]=await Promise.all([Tim.lerML(h.t,a.conta_id,a.item_id),listaML(h,a)]);
  if (promos.some(v=>['started','pending'].includes(v.status))) throw new Error('Já existe promoção ativa ou agendada; não sobrepor automaticamente.');
  const promo=p.tipo==='PRICE_DISCOUNT'?{type:p.tipo}:promos.find(v=>v.type===p.tipo&&v.status==='candidate'&&String(v.id)===String(p.id));
  if(!promo) throw new Error('Essa campanha não está mais disponível.');
  const f=ML.faixa(promo,Number(item.price)),fixo=ML.PRECO_FIXO.has(p.tipo)?Number(promo.price):null;
  if(fixo!=null?Math.abs(fixo-p.preco)>0.005:p.preco<f.min-0.005||p.preco>f.max+0.005) throw new Error('O preço aceito nessa campanha mudou.');
  Promo.precosML(item,promo,p,a);
  return {item,promo};
}
const assinaturaML = ({item,promo})=>JSON.stringify({id:item.id,seller:item.seller_id,price:item.price,status:item.status,variacoes:item.variations.map(v=>[v.id,v.price]),promo});
const ehPromo=a=>['promo_ml','promo_shopee'].includes(a.payload?.k);
async function marcarEnvio(h,a,esperado) {
  const [p]=await P.ler(h.sbSelect,a.cliente_id);
  if (!p?.ativo||p.dry_run!==false||P.num(p.margem_ideal_pct)==null||p.kill_switch||!(p.agentes||[]).includes('promocao')||await emergencia(h)||!(await contaDoCliente(h,a))) throw new Error('Política ou vínculo mudou antes do envio.');
  const min=Math.max(P.num(p.margem_minima_pct)??Infinity, String(a.cliente_id)==='11'||require('./_gestor-ia-margem-zion').noEscopo(a.marketplace,a.conta_id)?8:0);
  const desc=100*(Number(a.antes.valor)-Number(esperado.preco))/Number(a.antes.valor);
  if (!Array.isArray(esperado.margem)||!esperado.margem.length||esperado.margem.some(l=>!Number.isFinite(l.margem)||l.margem<min)||!(desc>0&&desc<=P.num(p.desconto_max_pct)+1e-9)) throw new Error('Margem ou desconto passou do limite atual antes do envio.');
  const outras=await h.sbSelect(TABELA,`marketplace=eq.${a.marketplace}&conta_id=eq.${encodeURIComponent(a.conta_id)}&item_id=eq.${encodeURIComponent(a.item_id)}&agente=eq.promocao&status=eq.executando&select=id`);
  if (outras.some(v=>String(v.id)!==String(a.id))) throw new Error('Já há promoção em envio ou aguardando confirmação neste anúncio.');
  const [reserva]=await h.mudar(TABELA,`id=eq.${a.id}&status=eq.executando`,{resultado:{...esperado,confirmacao_pendente:true}});
  if (!reserva) throw new Error('A ação perdeu a reserva de envio.');
}
async function confirmarML(h,a,e) {
  const promo=(await listaML(h,a)).find(v=>v.type===e.tipo&&(!e.id||String(v.id)===String(e.id))&&['started','pending'].includes(v.status)&&Math.abs(Number(v.price)-Number(e.preco))<0.005);
  if (!promo) return null;
  return {resultado:{...e,confirmacao_pendente:false,texto:'Promoção e preço conferidos no Mercado Livre.'},rollback:{k:'promo_ml_sair',tipo:e.tipo,id:promo.id||e.id||null}};
}
async function confirmarShopee(h,a,e) {
  // A campanha de nome único GLR <id> pode ter sido criada mesmo se a resposta
  // se perdeu. Não cria outra; só procura e confere o produto e o preço.
  const dados=r=>r?.data?.response??r?.response??r?.data??r;
  let id=e.discount_id;
  if(!id) {
    const encontrados=[];
    for(const status of ['upcoming','ongoing']) for(let page_no=1;page_no<=3;page_no++){
      const d=dados(await h.t('shopee_get_discount_list',{shopId:a.conta_id,discount_status:status,page_no,page_size:100}));
      if(!Array.isArray(d?.discount_list))return null;
      for(const x of d.discount_list) if(x.discount_name===e.nome&&Number(x.start_time)===e.ini&&Number(x.end_time)===e.fim) encontrados.push(String(x.discount_id));
      if(!d.more)break;
    }
    if(new Set(encontrados).size!==1)return null; id=encontrados[0];
  }
  const d=dados(await h.t('shopee_get_discount',{shopId:a.conta_id,discount_id:Number(id),page_no:1,page_size:50}));
  if(String(d?.discount_id)!==String(id)||d.discount_name!==e.nome||Number(d.start_time)!==e.ini||Number(d.end_time)!==e.fim)return null;
  const i=d.item_list?.find(v=>String(v.item_id)===String(a.item_id));
  if(!i||i.model_list?.length||Math.abs(Number(i.item_promotion_price??i.promotion_price)-Number(e.preco))>=0.005||!Number.isFinite(Number(i.item_promotion_price??i.promotion_price)))return null;
  return {resultado:{...e,discount_id:String(id),confirmacao_pendente:false,texto:'Desconto e preço conferidos na Shopee.'},rollback:{k:'promo_shopee_sair',discount_id:String(id),ini:e.ini}};
}
async function concluir(h,a,r) {
  const [linha]=await h.mudar(TABELA,`id=eq.${a.id}&status=eq.executando`,{status:'executada',resultado:r.resultado||null,erro:null,...(r.rollback?{rollback:r.rollback}:{})});
  if(linha) await registrar(h,a,'executado',a.motivo);
  return {ok:!!linha,confirmado:!!linha&&['preco','titulo','ficha','descricao','promo_ml','promo_shopee','catalogo_optin'].includes(a.payload?.k)};
}
async function reconciliar(h,a) {
  if(!ehPromo(a)||!a.resultado?.confirmacao_pendente||!(await contaDoCliente(h,a)))return false;
  const r=await (a.payload.k==='promo_ml'?confirmarML(h,a,a.resultado):confirmarShopee(h,a,a.resultado)).catch(()=>null);
  return r?!!(await concluir(h,a,r)).ok:false;
}

// Executa uma ação da fila. de = status esperado ('pendente' na rodada, 'escalada' quando uma pessoa aprova).
async function executar(h, a, { de = 'pendente', quem = 'agente' } = {}) {
  const [p] = await P.ler(h.sbSelect, a.cliente_id), pessoa = de === 'escalada';
  const nao = !p?.ativo ? 'O cliente está fora do executor.' : p.kill_switch || await emergencia(h) ? 'O botão de emergência está ligado.'
    : p.dry_run !== false || P.num(p.margem_ideal_pct)==null ? 'O cliente está em simulação: nada é enviado ao marketplace.'
      : !pessoa && !(p.agentes || []).includes(a.agente) ? 'O agente está desligado neste cliente.' : !(await contaDoCliente(h, a)) ? 'A loja não está mais vinculada a este cliente.' : null;
  if (nao) return { ok: false, erro: nao };
  if(!pessoa&&['ads_ml','estoque'].includes(a.agente)){
    let ctx={};
    if(/subir_orcamento|baixar_roas|voltar_verba|reativar_ads/.test(a.tipo)){
      const [row]=await h.sbSelect('glr_sync_estado','marketplace=eq.sistema&conta_id=eq.central&recurso=eq.carteira&select=cursor');
      const c=row?.cursor?.clientes?.find(x=>String(x.id)===String(a.cliente_id));
      ctx={gastoMes:c?.ads,tacos:c?.adsPct};
      if(p.verba_ads_mes_max!=null&&P.num(ctx.gastoMes)==null||p.tacos_max_pct!=null&&P.num(ctx.tacos)==null)return {ok:false,erro:'Gasto/TACOS atual indisponível para liberar aumento.'};
    }
    const limite=P.trava(p,a,ctx);if(limite)return {ok:false,erro:limite};
  }
  const agora = () => new Date(h.agora()).toISOString();
  const [minha] = await h.mudar(TABELA, `id=eq.${a.id}&status=eq.${de}`, { status: 'executando', executado_em: agora(), ...(pessoa ? { decidido_por: quem, decidido_em: agora() } : {}) });
  if (!minha) return { ok: false, erro: 'Esta ação já foi resolvida por outra pessoa ou pela rodada.' };
  try {
    const r = await enviar(h, minha, minha.payload);
    if(r.pendente) {
      await h.mudar(TABELA, `id=eq.${a.id}&status=eq.executando`, { resultado:r.resultado,erro:null });
      return {ok:false,pendente:true,erro:r.resultado.texto};
    }
    return await concluir(h,minha,r);
  } catch (e) {
    const atual=ehPromo(minha)?await lerAcao(h,a.id):null;
    if(atual?.resultado?.confirmacao_pendente) return {ok:false,pendente:true,erro:'Aguardando confirmação do marketplace; não reenviar.'};
    await h.mudar(TABELA, `id=eq.${a.id}`, { status: 'erro', erro: limpo(e) });
    return { ok: false, erro: limpo(e) };
  }
}

async function desfazer(h, a, quem) {
  if (a.status !== 'executada' || !a.rollback || a.desfeito_em) return { ok: false, erro: 'Esta ação não tem desfazer.' };
  const [p] = await P.ler(h.sbSelect, a.cliente_id);
  if (!p?.ativo || p.dry_run !== false || p.kill_switch || await emergencia(h)) return {ok:false,erro:'Cliente em simulação ou parado: nenhuma alteração será enviada.'};
  if (!(await contaDoCliente(h, a))) return { ok: false, erro: 'A loja não está mais vinculada a este cliente.' };
  const em = new Date(h.agora()).toISOString();
  const [minha] = await h.mudar(TABELA, `id=eq.${a.id}&status=eq.executada&desfeito_em=is.null`, { desfeito_em: em });
  if (!minha) return { ok: false, erro: 'Outra pessoa já desfez esta ação.' };
  try { await enviar(h, minha, minha.rollback); }
  catch (e) { await h.mudar(TABELA, `id=eq.${a.id}`, { desfeito_em: null, erro: `Não desfiz: ${limpo(e)}` }); return { ok: false, erro: limpo(e) }; }
  await h.mudar(TABELA, `id=eq.${a.id}`, { status: 'desfeita', decidido_por: quem, decidido_em: em, erro: null });
  if (minha.log_id) { const [l] = await h.sbSelect('glr_agente_log', `id=eq.${minha.log_id}&select=dados`); if (l) await h.mudar('glr_agente_log', `id=eq.${minha.log_id}`, { dados: { ...l.dados, desfeito_em: em, desfeito_por: quem } }); }
  await registrar(h, minha, 'executado', `Desfeito por ${quem}. Motivo da ação original: ${minha.motivo}`, 'Desfeito: ');
  return { ok: true };
}

const TIPO = { trocar_fotos: 'Fotos trocadas', trocar_capa: 'Capa trocada', subir_preco: 'Preço subiu', baixar_preco: 'Preço baixou', desconto_proprio: 'Desconto aplicado', desconto_entrada: 'Desconto de entrada aplicado', campanha_oficial: 'Entrou em campanha', pausar_ads: 'ADS pausado', reativar_ads: 'ADS reativado', voltar_verba: 'Verba devolvida', baixar_orcamento: 'Verba reduzida', subir_orcamento: 'Verba aumentada',
  subir_roas: 'Meta de ROAS subiu', baixar_roas: 'Meta de ROAS baixou', pausar_anuncio: 'Anúncio pausado no ADS', pausar_campanha: 'Campanha pausada', titulo: 'Título melhorado', descricao: 'Descrição melhorada', ficha: 'Ficha completada', responder: 'Pergunta respondida', criar_anuncio: 'Enviado para a Fábrica', baixar_preco_buybox: 'Preço para ganhar a Buy Box', entrar_catalogo: 'Entrou no catálogo', tirar_do_gmv_max: 'Saiu do GMV Max' };
// entra no histórico comum (Dossiê, relatório semanal); acao_id evita que volte como espelho
const registrar = (h, a, resultado, explicacao, pre = '') => h.sbInsert('glr_agente_log', { conta_id: a.conta_id, cliente_nome: a.cliente_nome, tipo: 'decisao', titulo: `${pre}${TIPO[a.tipo] || a.tipo} — ${a.rotulo || ''}`.slice(0, 200), explicacao, resultado, origem: 'executor',
  dados: { acao_id: a.id, cliente_id: a.cliente_id, agente: a.agente, tipo: a.tipo, marketplace: a.marketplace, item_id: a.item_id, antes: a.antes, depois: a.depois, ...(a.decidido_por ? { aprovado_por: a.decidido_por } : {}) } }).catch(e => console.warn('[executor] histórico:', e.message));

module.exports = { enviar, executar, desfazer, lerAcao, emergencia, reconciliar, TIPO };
