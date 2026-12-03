const {test}=require('node:test');
const assert=require('node:assert/strict');
const {enviarAvisoEquipe}=require('../api/_push-equipe');
test('avisos legados não chegam ao portal, a usuários desativados ou com papel indefinido',async()=>{
 const resultados=[];
 const subs=['equipe','portal','barrado','sem-equipe','antigo'].map(id=>({user_id:id,endpoint:id,p256dh:'dummy',auth:'dummy',criado_em:id==='antigo'?'2026-12-02T20:00:00Z':'2026-12-03T20:00:00Z'}));
 const deps={
  vapid:()=>({sendNotification:async(sub,payload)=>resultados.push([sub.endpoint,JSON.parse(payload)])}),
  db:async(path)=>path.startsWith('glr_staff') ? [{user_id:'equipe'},{user_id:'portal'},{user_id:'barrado'},{user_id:'antigo'}] : subs,
  config:async()=>[],
  usuarioPerfil:async(id)=>['equipe','antigo'].includes(id)?{tipo:'consultoria'}:id==='portal'?{tipo:'portal'}:null,
 };
 assert.equal(await enviarAvisoEquipe({tag:'preco',url:'/index.html#rastreamento'},deps),1);
 assert.equal(resultados[0][0],'equipe');
 assert.equal(resultados[0][1].recipient,'equipe');
 assert.equal(resultados[0][1].url,'/index.html#rastreamento');
 assert.equal(resultados[0][1].title,'GLR Consultoria');
 assert.equal(resultados[0][1].body,'Há novos avisos internos. Abra a GLR para conferir.');
});
test('pausa e falha no cadastro de portais bloqueiam o envio legado',async()=>{
 assert.equal(await enviarAvisoEquipe({}, {vapid(){throw Error('pausa')},db(){assert.fail('sem consultas durante a pausa')}}),0);
 const deps={vapid:()=>({sendNotification:()=>assert.fail('sem configuração não envia')}),db:async()=>[],config:async()=>null};
 assert.equal(await enviarAvisoEquipe({},deps),0);
});
