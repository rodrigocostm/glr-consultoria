'use strict';
// Uma única rodada Shopee da Zion pode adquirir a coordenação. CAS atômico
// no banco; memória local não é suficiente em instâncias serverless.
const { randomUUID } = require('node:crypto');
const CONTA='1784778033', CHAVE='gestor-zion-ads', RECURSO='comando_rodada';
const ROOT='https://rrodqlejqyaoomutriiw.supabase.co/rest/v1/glr_sync_estado';
const BASE='marketplace=eq.sistema&conta_id=eq.'+CHAVE+'&recurso=eq.'+RECURSO;
const TTL=7*60*1000; // acima do limite de duração da função; não vence durante uma rodada normal
const n=v=>Number.isFinite(v)?v:null;
function criarRepo(fetcher=fetch,key=process.env.SUPABASE_SERVICE_ROLE_KEY) {
  if(!key)throw Error('Coordenação indisponível.');
  async function req(url,method,body,prefer){
    const headers={apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json'};
    if(prefer)headers.Prefer=prefer;
    const r=await fetcher(url,{method,headers,...(body==null?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(7000)});
    if(!r.ok)throw Error('Coordenação indisponível.');
    const value=await r.json();
    if(!Array.isArray(value))throw Error('Resposta de coordenação inválida.');
    return value;
  }
  return {
    async adquirir(start,token,origem){
      const cursor={token,estado:'rodando',inicio:start,origem};
      const qs=ROOT+'?on_conflict=marketplace,conta_id,recurso';
      const created=await req(qs,'POST',{marketplace:'sistema',conta_id:CHAVE,recurso:RECURSO,ultima_tentativa:start,cursor},'resolution=ignore-duplicates,return=representation');
      if(created.length===1)return true;
      const corte=new Date(Date.parse(start)-TTL).toISOString();
      const livre=await req(ROOT+'?'+BASE+'&or=(ultima_tentativa.is.null,ultima_tentativa.lt.'+encodeURIComponent(corte)+')','PATCH',{ultima_tentativa:start,cursor},'return=representation');
      return livre.length===1;
    },
    async liberar(token,cur){
      return req(ROOT+'?'+BASE+'&cursor->>token=eq.'+encodeURIComponent(token),'PATCH',{ultima_tentativa:'1970-01-01T00:00:00.000Z',...(cur.estado==='concluida'?{ultimo_sucesso:cur.fim}:{}),cursor:cur},'return=representation');
    },
    async status(){
      const rows=await req(ROOT+'?'+BASE+'&select=cursor','GET');
      const c=rows[0]?.cursor;
      if(!c?.estado)return null;
      const {token,...publico}=c;
      if(publico.estado==='rodando'&&Date.now()-Date.parse(publico.inicio)>TTL)publico.estado='interrompida';
      return publico;
    },
  };
}
async function executar(conta,origem,job, {repo=null,relogio=()=>Date.now(),id=randomUUID}={}) {
  if(String(conta)!==CONTA)return job();
  let token,start;
  try{
    repo ||= criarRepo();
    start=new Date(relogio()).toISOString();token=id();
    if(!await repo.adquirir(start,token,origem))return {conta_id:conta,gestor_ocupado:true,skip:'Já há uma rodada da Zion em andamento.'};
  }catch(_){return {conta_id:conta,erro:'Coordenação indisponível. Nenhuma rodada foi iniciada.'};}
  const resumo={inicio:start,origem};
  try{
    const r=await job();
    Object.assign(resumo,{estado:r?.erro?'falhou':'concluida',campanhas:n(r?.campanhas),decisoes:n(r?.decisoes),alertas:n(r?.alertas)});
    return r;
  }catch(_){resumo.estado='falhou';return {conta_id:conta,erro:'Rodada interrompida; confira o histórico antes de tentar novamente.'};}
  finally{
    resumo.fim=new Date(relogio()).toISOString();
    try{await repo.liberar(token,resumo)}catch(_){/* Se a liberação falhar, a trava só expira depois do limite da rodada. */}
  }
}
module.exports={CONTA,criarRepo,executar};