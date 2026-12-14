const {test}=require('node:test');
const assert=require('node:assert/strict');
const {processarContaML}=require('../api/_agente-ml');

function fixture(falhaGravacao=false) {
 const conta='12345', dia='2026-12-14', acoes=[], consultas=[], gravadas=[];
 const h={
   sbSelect:async (t,q)=>{
     consultas.push([t,q]);
     if(t==='glr_ads_autonomo')return [{ligado:true,modo:'execucao',conta_id:conta}];
     return [];
   },
   sbInsert:async (t,r)=>{
     if(falhaGravacao && r.resultado==='so_alerta')throw new Error('falha simulada no banco');
     gravadas.push([t,r]);
   },
   sbUpdate:async()=>{},sbUpsert:async()=>{},lerBase:async()=>({}),baseCobre:()=>false,
   baseCobreAds:()=>false,somarBase:()=>({}),dataBRT:()=>({iso:dia}),
   isoMenos:(iso,n)=>new Date(Date.parse(iso+'T12:00:00Z')-n*864e5).toISOString().slice(0,10),
   R$:n=>'R$ '+n,
   async mcpCall(_,acao,p){
     assert.equal(p.meliUserId,conta);
     acoes.push(acao);
     if(acao==='ml_ads_campaigns')return {results:[{id:7,name:'Teste sem vendas',status:'active',date_created:'2026-01-01',budget:100,roas_target:8,metrics:{cost:600,total_amount:0,units_quantity:0}}]};
     if(acao==='ml_ads_items')return {results:[]};
     if(acao==='raw' && p.method==='GET')return {metrics:{}};
     throw new Error('não pode tentar escrever no marketplace: '+acao);
   },
 };
 return {conta,h,acoes,consultas,gravadas};
}

test('execução somente sugestões salva recomendação até com automação configurada, sem tentar escrita',async()=>{
 const f=fixture();
 const r=await processarContaML({conta_id:f.conta,meta_acos:10,regra_pausa_dias:7},'mock',f.h,{somenteSugestoes:true});
 assert.equal(r.erro,undefined);
 assert.equal(r.sugestoes,1);
 assert.equal(r.aplicadas,0);
 assert.equal(r.autonomo,false);
 assert.equal(r.escrita_ml,null);
 assert.equal(f.consultas.some(([t])=>t==='glr_ads_autonomo'),false);
 assert.deepEqual(new Set(f.acoes),new Set(['ml_ads_campaigns','ml_ads_items','raw']));
 const sugestoes=f.gravadas.map(([,r])=>r).filter(r=>r.resultado==='so_alerta');
 assert.equal(sugestoes.length,1);
 assert.equal(sugestoes[0].dados.acao,'pausar');
 assert.equal(sugestoes[0].conta_id,f.conta);
});

test('falha ao salvar não é anunciada como sugestão gerada',async()=>{
 const f=fixture(true);
 const r=await processarContaML({conta_id:f.conta,meta_acos:10},'mock',f.h,{somenteSugestoes:true});
 assert.match(r.erro,/salvar todas as sugestões/);
 assert.equal(f.gravadas.some(([,r])=>r.titulo.startsWith('Análise ML concluída')),false);
 assert.equal(f.gravadas.some(([,r])=>r.titulo==='Erro na análise ML'),true);
});
