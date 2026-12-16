'use strict';
const ZION = '1784778033';
const N = v => (typeof v==='number'||(typeof v==='string'&&v.trim())) && Number.isFinite(Number(v)) ? Number(v) : null;
function esperado(l={}) {
  const d=l.dados || {};
  if(!/^\d{1,16}$/.test(String(d.campaign_id||'')))return null;
  if(d.estoque_voltou===true||d.retomada===true)return {campo:'status',valor:'ongoing',campanha:String(d.campaign_id)};
  if(d.pausa_estoque===true||d.pausada===true||/^Campanha pausada\b/i.test(l.titulo||''))return {campo:'status',valor:'paused',campanha:String(d.campaign_id)};
  if(N(d.budget_para)>0)return {campo:'orcamento',valor:N(d.budget_para),campanha:String(d.campaign_id)};
  if(N(d.roas_para)>0)return {campo:'roas',valor:N(d.roas_para),campanha:String(d.campaign_id)};
  return null;
}
function avaliar(alvo,payload) {
  const base={campo:alvo.campo,esperado:alvo.valor};
  const erro=(x)=>x?.error && String(x.error).trim();
  if(erro(payload)||erro(payload?.data)||erro(payload?.response)||erro(payload?.data?.response))return {...base,estado:'indisponivel',observado:null};
  const rows=payload?.data?.response?.campaign_list??payload?.response?.campaign_list;
  const hits=Array.isArray(rows)?rows.filter(x=>String(x?.campaign_id)===String(alvo.campanha)):[];
  if(hits.length!==1)return {...base,estado:'indisponivel',observado:null};
  const r=hits[0], comm=r.common_info||{};
  const observado=alvo.campo==='status'?String(comm.campaign_status||'').toLowerCase()
    :alvo.campo==='orcamento'?N(comm.campaign_budget):N(r.auto_bidding_info?.roas_target);
  if(observado==null||observado===''||observado<0)return {...base,estado:'indisponivel',observado:null};
  // Valores monetários são exatos em centavos; ROAS a duas casas conforme anúncio.
  const igual=typeof alvo.valor==='number'?Math.round(observado*100)===Math.round(alvo.valor*100):observado===alvo.valor;
  return {...base,estado:igual?'confirmado':'diferente',observado};
}
async function conferir(mcpCall, chave, conta, alvo, ms=4000){
  if(String(conta)!==ZION||!alvo||!/^\d{1,16}$/.test(String(alvo.campanha)))return null;
  let timer;
  try{
    const p=await Promise.race([Promise.resolve().then(()=>mcpCall(chave,'shopee_ads_campaign_settings',{shopId:conta,campaign_id_list:String(alvo.campanha)})),new Promise((_,rej)=>{timer=setTimeout(()=>rej(Error('prazo')),ms);})]);
    return {...avaliar(alvo,p),em:new Date().toISOString(),fonte:'shopee'};
  }catch(_){return {...avaliar(alvo,null),em:new Date().toISOString(),fonte:'shopee'};}
  finally{clearTimeout(timer);}
}
module.exports={ZION,esperado,avaliar,conferir};