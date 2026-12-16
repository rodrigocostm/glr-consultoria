const {test}=require('node:test'),a=require('node:assert/strict');
const {CONTA,executar,criarRepo}=require('../api/_gestor-ia-rodada');
test('duas chamadas: só uma entra, a outra não toca nas campanhas',async()=>{
 let lock=null, runs=0, last;
 const repo={async adquirir(_t,id){if(lock)return false;lock=id;return true;},async liberar(id,state){a.equal(id,lock);last=state;lock=null;}};
 let ready, finish;
 const began=new Promise(r=>ready=r), hold=new Promise(r=>finish=r);
 const p=executar(CONTA,'revisao',async()=>{runs++;ready();await hold;return {campanhas:19,decisoes:0,alertas:11};},{repo,id:()=> 'primeiro'});
 await began;
 const b=await executar(CONTA,'central',()=>{runs++;},{repo,id:()=> 'segundo'});
 a.equal(b.gestor_ocupado,true);a.equal(runs,1);
 finish();await p;a.equal(last.estado,'concluida');a.equal(last.campanhas,19);a.equal(lock,null);
});
test('falha da coordenação não inicia a rodada Zion; outras contas seguem', async()=>{
 const repo={async adquirir(){throw Error('offline');}};let runs=0;
 a.match((await executar(CONTA,'central',()=>runs++,{repo})).erro,/Nenhuma rodada/);
 a.equal(runs,0);
 await executar('123','central',()=>runs++,{repo});a.equal(runs,1);
});
test('tempo vencido é adquirido via atualização condicional; liberação só pelo dono',async()=>{
 let calls=[];
 const repo=criarRepo(async(url,req)=>{calls.push([url,req]);return {ok:true,json:async()=>req.method==='POST'?[]:[{}]};},'mock');
 const now='2026-12-16T02:00:00Z';
 a.equal(await repo.adquirir(now,'token-x','central'),true);
 a.equal(calls[0][1].headers.Prefer,'resolution=ignore-duplicates,return=representation');
 a.match(calls[1][0],/ultima_tentativa\.lt\.2026-12-16T01%3A53%3A00/);
 await repo.liberar('token-x',{estado:'concluida',fim:now});
 a.match(calls[2][0],/cursor->>token=eq\.token-x/);
});
