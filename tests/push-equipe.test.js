const {test}=require('node:test');
const assert=require('node:assert/strict');
const {enviarAvisoEquipe}=require('../api/_push-equipe');
test('avisos legados não chegam ao portal, a usuários desativados ou com papel indefinido',async()=>{
 const resultados=[],notificacoes=[];
 const subs=['equipe','portal','barrado','sem-equipe','antigo'].map(id=>({user_id:id,endpoint:id,p256dh:'dummy',auth:'dummy',criado_em:id==='antigo'?'2026-12-02T20:00:00Z':'2026-12-03T20:00:00Z'}));
 const deps={
  vapid:()=>({sendNotification:async(sub,payload)=>resultados.push([sub.endpoint,JSON.parse(payload)])}),
  db:async(path,opts)=>path.startsWith('glr_notifications') ? notificacoes.push(JSON.parse(opts.body)) : path.startsWith('glr_staff') ? [{user_id:'equipe'},{user_id:'portal'},{user_id:'barrado'},{user_id:'antigo'}] : subs,
  config:async()=>[],
  usuarioPerfil:async(id)=>['equipe','antigo'].includes(id)?{tipo:'consultoria'}:id==='portal'?{tipo:'portal'}:null,
 };
 assert.equal(await enviarAvisoEquipe({tag:'precos',url:'/index.html#rastreamento',titulo:'Preço da Loja Confidencial',texto:'Valor reservado'},deps),1);
 assert.equal(resultados[0][0],'equipe');
 assert.equal(resultados[0][1].recipient,'equipe');
 assert.equal(resultados[0][1].url,'/index.html#decisoes?aba=notificacoes');
 assert.equal(notificacoes.length,1);
 assert.equal(notificacoes[0].user_id,'equipe');
 assert.equal(notificacoes[0].perfil,'consultoria');
 assert.equal(notificacoes[0].destino,'rastreamento');
 assert.equal(notificacoes[0].titulo,'Preço da Loja Confidencial');
 assert.equal(notificacoes[0].texto,'Valor reservado');
 assert.doesNotMatch(JSON.stringify(resultados),/Confidencial|reservado/);
 assert.equal(resultados[0][1].title,'Alteração de preços');
 assert.equal(resultados[0][1].body,'Toque para ver o aviso na central.');
});
test('pausa e falha no cadastro de portais bloqueiam o envio legado',async()=>{
 assert.equal(await enviarAvisoEquipe({}, {vapid(){throw Error('pausa')},db(){assert.fail('sem consultas durante a pausa')}}),0);
 const deps={vapid:()=>({sendNotification:()=>assert.fail('sem configuração não envia')}),db:async()=>[],config:async()=>null};
 assert.equal(await enviarAvisoEquipe({},deps),0);
});
test('não envia alerta se a central não conseguiu gravá-lo',async()=>{
 const deps={
  vapid:()=>({sendNotification:async()=>assert.fail('aviso sem histórico não deve sair')}),
  db:async path=>{
    if(path.startsWith('glr_notifications'))throw Error('indisponível');
    if(path.startsWith('glr_staff'))return [{user_id:'equipe'}];
    return [{user_id:'equipe',endpoint:'e',p256dh:'p',auth:'a',criado_em:'2026-12-03T20:00:00Z'}];
  },
  config:async()=>[],usuarioPerfil:async()=>({tipo:'consultoria'}),
 };
 assert.equal(await enviarAvisoEquipe({tag:'cota',titulo:'Cota interna'},deps),0);
});
