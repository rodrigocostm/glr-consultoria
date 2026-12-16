'use strict';
// Autonomia expressamente limitada à Zion Shopee. O placar geral em R$ continua intacto.
const CONTA='1784778033', JANELA=72*36e5, MAX_PCT=15;
const n=x=>typeof x==='number'&&Number.isFinite(x)?x:null;
const dinheiro=x=>n(x)!=null&&x>0&&x<=1e7?Math.round(x*100):null;
const pronto=(x,agora,ms)=>{const t=typeof x==='number'?x:Date.parse(x||'');return Number.isFinite(t)&&t<=agora&&agora-t<=ms;};
const unicos=arr=>Array.isArray(arr)&&arr.length>0&&arr.every(x=>typeof x==='string'&&x)&&new Set(arr).size===arr.length;
function candidato(x={}){
  const {conta,cliente,ativo,fase,contratoPermite,diasEsperados,diario,sinais,itens,agora=Date.now(),status,orcamento,piso,alvo,limitePct,idadeOk,queda}=x;
  if(String(conta)!==CONTA||String(cliente)!=='11'||ativo!==true||fase!=='completa'||!contratoPermite||idadeOk!==true||queda!==false||status!=='ongoing'||!/^[1-9]\d{0,14}$/.test(String(alvo)))return null;
  if(!pronto(sinais?.em,agora,12*36e5)||!unicos(itens)||sinais.reputacao?.risco==='alto')return null;
  const prod=itens.map(k=>Object.hasOwn(sinais.itens||{},k)?sinais.itens[k]:null);
  if(prod.some(p=>!p||!(n(p.c)>0)||!(n(p.e)>0)||!(n(p.m)>0)||!(n(p.aa)>0)||p.ne==='zerado'||p.ne==='critico'||p.nm==='negativa'))return null;
  if(!unicos(diasEsperados)||diasEsperados.length<3||!unicos(diario?.datasValidas)||diasEsperados.some(d=>!diario.datasValidas.includes(d))||diario.datasValidas.length!==diasEsperados.length||!(n(diario?.diasComGasto)>=2)||!(n(diario?.pedidos)>=3)||!(n(diario?.gasto)>0)||!(n(diario?.gmvLiquido)>0))return null;
  const limite=Math.min(...prod.map(p=>Math.min(p.aa,p.m)));
  const acos=diario.gasto/diario.gmvLiquido*100;
  if(!Number.isFinite(acos)||acos<=limite)return null;
  const de=dinheiro(orcamento), min=dinheiro(piso)??1;
  const pct=n(limitePct)>0?Math.min(limitePct,MAX_PCT):MAX_PCT;
  const para=Math.max(min,Math.ceil(de*(100-pct)/100-1e-9));
  if(!de||para>=de||100*(de-para)>MAX_PCT*de)return null;
  return {alvo:String(alvo),de:de/100,para:para/100,acos,limite};
}
async function tentar(c,d){
  if(!c||!(/^[1-9]\d{0,14}$/.test(c.alvo))||!(dinheiro(c.de)>dinheiro(c.para))||100*(dinheiro(c.de)-dinheiro(c.para))>MAX_PCT*dinheiro(c.de))return {estado:'inelegivel'};
  let inciou=false, confirmacao=null;
  try{
    if(await d.temCarencia(c.alvo))return {estado:'carencia'};
    if(!await d.verificarAntes(c))return {estado:'orçamento_mudou_ou_sem_leitura'};
    await d.reservar(c); // antes da chamada: até timeout/erro deixa histórico para não repetir
    inciou=true;
    try{await d.editar(c)}catch(_){/* uma falha de transporte não prova ausência de alteração */}
    confirmacao=await d.conferir(c);
  }catch(_){return {estado:inciou?'incerto':'sem_base',confirmacao};}
  return {estado:confirmacao?.estado==='confirmado'?'confirmado':'incerto',confirmacao};
}
module.exports={CONTA,JANELA,MAX_PCT,candidato,tentar};
