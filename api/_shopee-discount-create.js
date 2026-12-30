// Fluxo de desconto comum: projetado para nunca criar/alterar sem pedido
// confirmado e só declarar sucesso após releitura da campanha e do preço.
const id = (v, zero = false) => {
  const s = String(v ?? ''), n = Number(s);
  return /^\d{1,16}$/.test(s) && Number.isSafeInteger(n) && n >= (zero?0:1) ? n : null;
};
const cp = v => {
  const n = Number(v); return n > 0 && Number.isFinite(n) ? Math.round(n*100) : null;
};
const clean = v => String(v || '').trim().replace(/\s+/g,' ').slice(0,160);
function dados(r) {
  for (const x of [r,r?.data,r?.response,r?.data?.response]) {
    if (x?.error && String(x.error).trim()!=='0') throw new Error(clean(x.message || x.error));
  }
  return r?.data?.response ?? r?.response ?? r?.data ?? r;
}
function entradaItem(p={}) {
  const shop=id(p.shopId), item_id=id(p.item_id), limite=p.limite ?? 0;
  if (!shop || !item_id) throw new Error('Selecione uma loja e um anúncio válidos.');
  if (p.confirmado!==true) throw new Error('Confirme os dados da campanha antes de enviar.');
  const lote=p.modelos!=null;
  const dados=lote?p.modelos:[p];
  if (!Array.isArray(dados) || !dados.length || dados.length>100) throw new Error('Informe de 1 a 100 variações.');
  const modelos=dados.map(m=>{
    const model_id=id(m?.model_id,!lote), preco=m?.preco_centavos, anterior=m?.preco_cheio_centavos;
    if (model_id==null) throw new Error('Variação inválida.');
    if ([preco,anterior].some(n=>!Number.isSafeInteger(n)) || preco<1 || preco>=anterior || anterior>100000000) {
      throw new Error('Informe para cada variação um preço menor que o preço cheio.');
    }
    return {model_id,preco,anterior};
  });
  if (new Set(modelos.map(m=>m.model_id)).size!==modelos.length) throw new Error('As variações não podem se repetir.');
  if (!Number.isInteger(limite)||limite<0||limite>9999) throw new Error('O limite por comprador deve ser um número inteiro de 0 a 9999.');
  return {shopId:String(shop),item_id,modelos,lote,limite};
}
function entrada(p={},agora=Math.floor(Date.now()/1000)) {
  const produto=entradaItem(p);
  const nome=clean(p.nome), ini=p.ini, fim=p.fim;
  const retomar=p.retomar_id == null || p.retomar_id==='' ? null : id(p.retomar_id);
  if ([ini,fim].some(n=>!Number.isSafeInteger(n)) || nome.length<2 || nome.length>50 || p.retomar_id && !retomar) {
    throw new Error('Confira o nome e o período da campanha.');
  }
  if (ini < agora+3600 || ini>agora+179*86400 || fim-ini<3600 || fim-ini>=180*86400) {
    throw new Error('Agende o início com pelo menos 1 hora de antecedência e duração entre 1 hora e menos de 180 dias.');
  }
  return {...produto,nome,ini,fim,retomar};
}
const tem=(obj,k)=>Object.prototype.hasOwnProperty.call(obj||{},k);
const schemaAcao = d => d?.inputSchema ?? d?.input_schema ?? d?.schema ?? d?.parameters ?? d;
function parametrosCriar(descricao,p) {
  const schema=schemaAcao(descricao), props=schema?.properties;
  const dados={discount_name:p.nome,start_time:p.ini,end_time:p.fim};
  if (Object.keys(dados).every(k=>tem(props,k)) &&
      (schema.required||[]).every(k=>k==='shopId'||tem(dados,k))) return {shopId:p.shopId,...dados};
  // A ação genérica da Tiops descreve o corpo oficial da Shopee em "params".
  // Não envia chaves arbitrárias: nome e período já passaram pela validação.
  // Os mesmos campos vão também no nível de cima: só em "params" a Shopee
  // respondeu "discount_name: This field is required" (29/12/2026), como já
  // acontecia com shopee_ads_edit_campaign (agente-cron, 24/11/2026).
  if (descricao?.action==='shopee_add_discount' && props?.params?.type==='object' &&
      props.params.additionalProperties===true && props?.shopId?.type==='string' &&
      Object.keys(props).every(k=>['shopId','params'].includes(k)) &&
      (schema.required||[]).every(k=>['shopId','params'].includes(k))) return {shopId:p.shopId,...dados,params:dados};
  throw new Error('A integração não confirmou o formato para criar descontos. Nada foi alterado.');
}
function contrato(criar,adicionar,p) {
  parametrosCriar(criar,p);
  return contratoItem(adicionar,p);
}
function contratoItem(adicionar,p) {
  adicionar=schemaAcao(adicionar);
  const add=adicionar?.properties;
  if (!['discount_id','item_list'].every(k=>tem(add,k))) {
    throw new Error('A integração não confirmou o formato para adicionar produtos ao desconto. Nada foi alterado.');
  }
  if ((adicionar.required||[]).some(k=>!['shopId','discount_id','item_list'].includes(k))) {
    throw new Error('A integração exige campos extras para adicionar o produto. Nada foi alterado.');
  }
  const itemSchema=add.item_list?.items, itemProps=itemSchema?.properties;
  if (!tem(itemProps,'item_id')) throw new Error('A integração não confirmou o cadastro de produtos na campanha.');
  const item={item_id:p.item_id};
  if (tem(itemProps,'purchase_limit')) item.purchase_limit=p.limite;
  else if (p.limite) throw new Error('A integração não confirmou o limite por comprador. Nada foi alterado.');
  if (p.modelos[0].model_id===0) {
    const campo=['promotion_price','item_promotion_price'].find(k=>tem(itemProps,k));
    if (!campo) throw new Error('O formato de preço do produto não foi confirmado pela integração.');
    item[campo]=p.modelos[0].preco/100;
    // Campo oficial da Shopee para anúncio sem variação. A Tiops anuncia "promotion_price",
    // mas só com ele a Shopee respondeu "Please input the discount price" (30/12/2026).
    item.item_promotion_price=p.modelos[0].preco/100;
  } else {
    const spec=itemProps.model_list, m=spec?.items, mp=m?.properties;
    const campo=['model_promotion_price','promotion_price'].find(k=>tem(mp,k));
    if (!tem(mp,'model_id') || !campo) throw new Error('O formato de preço das variações não foi confirmado pela integração.');
    if (Number.isSafeInteger(spec.maxItems) && p.modelos.length>spec.maxItems) throw new Error('A integração não aceita todas as variações deste anúncio em um envio. Nada foi alterado.');
    item.model_list=p.modelos.map(x=>({model_id:x.model_id,[campo]:x.preco/100}));
    if ((m.required||[]).some(k=>!tem(item.model_list[0],k))) throw new Error('A Shopee exige mais informações para incluir as variações no desconto.');
  }
  if ((itemSchema.required||[]).some(k=>!tem(item,k))) throw new Error('A Shopee exige mais informações para incluir esse produto no desconto.');
  return item;
}
async function conferirProduto(t,p) {
  const d=dados(await t('shopee_get_items_batch',{shopId:p.shopId,item_id_list:[p.item_id]}));
  const it=Array.isArray(d?.item_list)?d.item_list.find(x=>id(x.item_id)===p.item_id):null;
  if (!it || it.shop_id!=null && id(it.shop_id)!==id(p.shopId) || it.item_status && it.item_status!=='NORMAL') throw new Error('O anúncio não está ativo na loja selecionada.');
  let ms=Array.isArray(it.models)?it.models.filter(m=>m?.model_status!=='MODEL_DELETED'):[];
  const catalogo=new Map(ms.map(m=>[id(m?.model_id),m?.price_info?.[0]||{}]));
  const temVariacao=[true,1,'true'].includes(it.has_model);
  if (p.lote || ((p.modelos[0].model_id || temVariacao) && !ms.length)) {
    const m=dados(await t('shopee_get_models',{shopId:p.shopId,item_id:p.item_id}));
    if(m?.item_id!=null&&id(m.item_id)!==p.item_id)throw new Error('A Shopee retornou variações de outro anúncio.');
    ms=m?.model ?? m?.models;
    if (Array.isArray(ms)) ms=ms.filter(m=>m?.model_status!=='MODEL_DELETED');
    if ([true,1,'true'].includes(m?.more ?? m?.has_next_page) || !Array.isArray(ms) || !ms.length) throw new Error('Não consegui confirmar todas as variações deste anúncio.');
  }
  if (ms.length && p.modelos[0].model_id===0 || !ms.length && p.modelos[0].model_id!==0) {
    throw new Error('Confira as variações deste anúncio.');
  }
  const porId=new Map(ms.map(m=>[id(m?.model_id),m]));
  if (p.lote && (porId.has(null) || porId.size!==ms.length || porId.size!==p.modelos.length)) {
    throw new Error('As variações mudaram na Shopee. Atualize a lista para revisar todos os preços antes de continuar.');
  }
  for (const m of p.modelos) {
    const alvo=m.model_id?porId.get(m.model_id):it;
    if (!alvo) throw new Error('A variação não pertence a este anúncio da loja. Atualize a lista.');
    const pi=alvo.price_info?.[0]||{}, original=catalogo.get(m.model_id)||{};
    const cheio=cp(pi.original_price) || cp(original.original_price) || cp(pi.current_price) || cp(original.current_price);
    if (cheio!==m.anterior || m.preco>=cheio) throw new Error('O preço cheio mudou na Shopee. Atualize a tela e confira a margem antes de tentar de novo.');
  }
}
function confirmaPrecos(it,p) {
  if (!it || it.purchase_limit!=null && Number(it.purchase_limit)!==p.limite) return false;
  const ms=Array.isArray(it.model_list)?it.model_list:[];
  if (p.modelos[0].model_id===0) return !ms.length && cp(it.item_promotion_price ?? it.promotion_price)===p.modelos[0].preco;
  const precos=new Map(ms.map(m=>[id(m?.model_id),cp(m?.model_promotion_price ?? m?.promotion_price)]));
  if (p.lote && (precos.size!==p.modelos.length || ms.length!==p.modelos.length)) return false;
  return p.modelos.every(m=>precos.get(m.model_id)===m.preco);
}

async function acharCampanha(t,p) {
  const encontradas=[];
  for (let page_no=1;page_no<=3;page_no++) {
    const d=dados(await t('shopee_get_discount_list',{shopId:p.shopId,discount_status:'upcoming',page_no,page_size:100}));
    const a=d?.discount_list ?? (d?.more===false && !Object.keys(d).some(k=>!['more','total_count'].includes(k)) && (!d.total_count || Number(d.total_count)===0) ? [] : null);
    if (!Array.isArray(a)) throw new Error('Não consegui conferir as campanhas programadas. Nenhuma campanha nova foi enviada.');
    for (const x of a) if (x?.discount_name===p.nome && Number(x.start_time)===p.ini && Number(x.end_time)===p.fim && id(x.discount_id)) encontradas.push(id(x.discount_id));
    if (!d.more) return [...new Set(encontradas)];
  }
  throw new Error('A lista de campanhas não pôde ser conferida por completo. Nenhuma campanha nova foi enviada.');
}
async function detalhe(t,p,discount_id) {
  const d=dados(await t('shopee_get_discount',{shopId:p.shopId,discount_id,page_no:1,page_size:50}));
  if (id(d?.discount_id)!==discount_id || d?.discount_name!==p.nome || Number(d.start_time)!==p.ini || Number(d.end_time)!==p.fim) throw new Error('A Shopee não confirmou os dados desta campanha.');
  const itens=d.item_list ?? (d.more===false && (!d.total_count || Number(d.total_count)===0) ? []:null);
  if(!Array.isArray(itens)) throw new Error('A Shopee não confirmou os produtos desta campanha.');
  const it=itens.find(x=>id(x.item_id)===p.item_id);
  return {confirmada:confirmaPrecos(it,p),vazia:itens.length===0 && !d.more};
}
const recusada=e=>/error_param|wrong parameters|this field is required|invalid (param|parameter)/i.test(String(e?.message||e||''));
async function criar(t,params,agora) {
  const p=entrada(params,agora);
  const [criarSchema,itemSchema,campanhas]=await Promise.all([
    t('describe_action',{action_name:'shopee_add_discount'}).then(dados),
    t('describe_action',{action_name:'shopee_add_discount_item'}).then(dados),
    acharCampanha(t,p),
    conferirProduto(t,p)
  ]);
  const criarParams=parametrosCriar(criarSchema,p), item=contratoItem(itemSchema,p);
  if (campanhas.length>1) throw new Error('Há mais de uma campanha com esse nome e período. Escolha outro nome ou confira a Central da Shopee.');
  let discount_id=campanhas[0]||null;
  if (discount_id) {
    const atual=await detalhe(t,p,discount_id);
    if(atual.confirmada)return {ok:true,discount_id,reaproveitada:true};
    if (!atual.vazia) throw new Error('Já há uma campanha com esse nome e período que contém produtos. Edite o desconto existente ou use outro nome.');
    if(p.retomar!==discount_id)return {ok:false,retomar_id:discount_id,mensagem:'Já existe uma campanha vazia com esse nome e período. Confira e confirme para adicionar o produto, sem criar outra.'};
  } else {
    if(p.retomar)throw new Error('Não confirmei a campanha pendente na Shopee. Atualize a tela antes de continuar.');
    try {
      const r=dados(await t('shopee_add_discount',criarParams));
      discount_id=id(r?.discount_id);
    } catch(e){
      // Recusa de parâmetro é resposta da Shopee: nada foi criado. Só falha de rede/tempo fica incerta.
      if(recusada(e))return {ok:false,recusada:true,mensagem:'A Shopee recusou a criação da campanha; nada foi criado. '+clean(e.message)};
      return {ok:false,incerto:true,mensagem:'Não confirmei se a campanha foi criada. Confira na Shopee antes de repetir. '+clean(e.message)};
    }
    if(!discount_id)return {ok:false,incerto:true,mensagem:'A Shopee não devolveu o número da campanha. Confira antes de enviar outro desconto.'};
  }
  let erro=null;
  try {
    const r=dados(await t('shopee_add_discount_item',{shopId:p.shopId,discount_id,item_list:[item]}));
    const e=r?.error_list?.[0] ?? r?.failure_list?.[0];
    if(e)erro=clean(e.fail_message||e.fail_error||e.message||e.error);
  } catch(e){erro=clean(e.message);}
  try {
    const v=await detalhe(t,p,discount_id);
    if(v.confirmada)return {ok:true,discount_id};
    if(v.vazia)return {ok:false,retomar_id:discount_id,mensagem:'Campanha criada, mas sem produto confirmado. '+(erro||'Confira o preço e reenvie só o produto nesta campanha.')};
  } catch(e){erro=erro||clean(e.message);}
  return {ok:false,incerto:true,discount_id,mensagem:'Campanha nº '+discount_id+' localizada, mas nem todos os preços esperados foram confirmados. Atualize antes de reenviar. '+(erro||'')};
}
// Consulta somente a campanha e loja confirmadas. Um item encontrado em
// qualquer página nunca é reenviado pela ação de inclusão.
async function consultarExistente(t,p,agora) {
  let lidos=0;
  for (let page_no=1;page_no<=30;page_no++) {
    const {shopId,discount_id}=p;
    const d=dados(await t('shopee_get_discount',{shopId,discount_id,page_no,page_size:100}));
    if (id(d?.discount_id)!==discount_id || Number(d.start_time)!==p.ini || Number(d.end_time)!==p.fim || clean(d.discount_name)!==p.nome) {
      throw new Error('A campanha da loja mudou ou não pôde ser confirmada. Atualize os descontos.');
    }
    const status=String(d.status ?? d.discount_status ?? '').trim().toLowerCase();
    if (p.fim<=agora() || status && !['ongoing','upcoming'].includes(status)) {
      throw new Error('A Shopee não confirmou que esta campanha ainda aceita inclusão.');
    }
    const terminal=[false,0,'false'].includes(d.more);
    const itens=d.item_list ?? (terminal && (d.total_count==null || Number(d.total_count)===0)?[]:null);
    if (!Array.isArray(itens)) throw new Error('Não consegui conferir os produtos já incluídos. Atualize os descontos.');
    const it=itens.find(x=>id(x?.item_id)===p.item_id);
    if (it) return {incluso:true,confirmado:confirmaPrecos(it,p),it};
    lidos+=itens.length;
    const mais=[true,1,'true'].includes(d.more) || Number(d.total_count)>lidos;
    if (!mais && (terminal || d.more==null && itens.length<100)) return {incluso:false};
    if (!mais || itens.length===0) break;
  }
  throw new Error('Não consegui conferir a lista inteira de produtos da campanha. Nenhum novo envio será feito.');
}
// Só devolve preços que a releitura da campanha confirmou. A tela consegue
// atualizar a tabela sem depender de baixar de novo todos os anúncios da loja.
function inclusaoConfirmada(p,atual,jaIncluso=false) {
  const it=atual.it;
  const modelo = m => (it.model_list||[]).find(x=>id(x.model_id)===m.model_id);
  const modeloConfirmado=m=>{
    const x=modelo(m);
    return {model_id:m.model_id,model_name:clean(x.model_name),
      model_original_price:(cp(x.model_original_price)||m.anterior)/100,
      model_promotion_price:cp(x.model_promotion_price??x.promotion_price)/100,
      model_promotion_stock:x.model_promotion_stock??null};
  };
  return {ok:true,discount_id:p.discount_id,...(jaIncluso?{ja_incluso:true}:{}),
    item:{item_id:p.item_id,item_name:clean(it.item_name),purchase_limit:it.purchase_limit??p.limite,
      ...(p.modelos[0].model_id===0 ?
        {item_original_price:(cp(it.item_original_price)||p.modelos[0].anterior)/100,
          item_promotion_price:cp(it.item_promotion_price??it.promotion_price)/100,
          item_promotion_stock:it.item_promotion_stock??null} :
        {model_list:p.modelos.map(modeloConfirmado)})}};
}
const esperar = ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function adicionarExistente(t,params={},agora=()=>Math.floor(Date.now()/1000),pausa=esperar) {
  const produto=entradaItem(params);
  const discount_id=id(params.discount_id), nome=clean(params.nome), {ini,fim}=params;
  if (!discount_id || !nome || !Number.isSafeInteger(ini) || !Number.isSafeInteger(fim) || ini<=0 || fim<=ini || fim<=agora()) {
    throw new Error('Selecione um desconto em andamento ou programado da loja.');
  }
  const p={...produto,discount_id,nome,ini,fim};
  const [antes]=await Promise.all([consultarExistente(t,p,agora),conferirProduto(t,p)]);
  if (antes.confirmado) return inclusaoConfirmada(p,antes,true);
  if (antes.incluso) throw new Error('Este anúncio já está na campanha. Use Editar desconto para alterar um preço existente.');
  const item=contratoItem(dados(await t('describe_action',{action_name:'shopee_add_discount_item'})),p);
  if (fim<=agora()) throw new Error('A campanha terminou antes do envio. Escolha outro desconto.');
  let recusa='',erro='';
  try {
    const r=dados(await t('shopee_add_discount_item',{shopId:p.shopId,discount_id,item_list:[item]}));
    const e=r?.error_list?.[0] ?? r?.failure_list?.[0] ?? r?.failed_items?.[0];
    if (e) recusa=clean(e.fail_message||e.fail_error||e.err_msg||e.message||e.error)||'A Shopee recusou a inclusão.';
  } catch (e) { erro=clean(e.message); }
  // Uma inclusão pode levar alguns segundos para aparecer. Só repete a
  // leitura: repetir a escrita poderia sobrescrever uma tentativa anterior.
  for (const atraso of recusa?[0]:[0,1000,2500]) {
    if (atraso) await pausa(atraso);
    try {
      const depois=await consultarExistente(t,p,agora);
      if(depois.confirmado)return inclusaoConfirmada(p,depois);
      if(recusa && !depois.incluso)return {ok:false,recusado:true,mensagem:'A Shopee não incluiu o produto: '+recusa};
    } catch(e) { erro=erro||clean(e.message); }
  }
  return {ok:false,incerto:true,discount_id,mensagem:'Não consegui confirmar todos os preços na campanha nº '+discount_id+'. Atualize os descontos antes de tentar de novo. '+(recusa||erro)};
}
module.exports={criar,entrada,contrato,adicionarExistente};
