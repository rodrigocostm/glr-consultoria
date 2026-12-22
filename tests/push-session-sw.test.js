const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const codigo = fs.readFileSync(require.resolve('../sw.js'), 'utf8');

function ambiente(usuario) {
  const eventos = {}, avisos = [], links = [];
  let fechados = 0;
  const self = { addEventListener:(k,f)=>{eventos[k]=f;}, location:{origin:'https://example.test'}, registration:{
    showNotification:async(title, opcoes)=>avisos.push({title,...opcoes}),
    getNotifications:async()=>avisos.map(a=>({...a,close(){fechados++;}})),
  }, clients:{matchAll:async()=>[],openWindow:async url=>links.push(url)} };
  vm.runInNewContext(codigo,{self,caches:{open:async()=>({match:async()=>usuario&&{text:async()=>usuario}})}});
  async function fire(k, params) { let done; eventos[k]({...params,waitUntil:v=>{done=v;}}); await done; }
  return { avisos, links, fechados:()=>fechados, trocar:v=>{usuario=v;},
    push:o=>fire('push',{data:{json:()=>o}}),
    clique:data=>fire('notificationclick',{notification:{data,close(){fechados++;}}}) };
}
test('worker mostra o aviso apenas para a sessão vinculada',async()=>{
 const sw=ambiente('usuario-a'), route='/index.html#notificacoes';
 await sw.push({recipient:'usuario-a',title:'GLR',body:'Avisos na central',url:route});
 assert.equal(sw.avisos.length,1);
 await sw.push({recipient:'usuario-b',title:'GLR',url:route});
 await sw.push({title:'Mensagem desatualizada',url:route});
 sw.trocar('');
 await sw.push({recipient:'usuario-a',url:route});
 assert.equal(sw.avisos.length,1);
});
test('clique só abre a central quando o destinatário ainda é o mesmo',async()=>{
 const sw=ambiente('usuario-b'), url='/index.html#notificacoes';
 await sw.clique({usuario:'usuario-a',url});
 assert.equal(sw.links.length,0);
 await sw.clique({usuario:'usuario-b',url});
 assert.deepEqual(sw.links,[url]);
 assert.equal(sw.fechados(),2);
});
test('rotinas de saída limpam o push antes de encerrar a sessão',()=>{
 const auth=fs.readFileSync(require.resolve('../js/supabase-init.js'),'utf8');
 assert.match(auth,/async function _sairDaSessaoGLR\(escopo = 'local'\)[\s\S]*?PushNotif\.desativar\(\)[\s\S]*?return _sb\.auth\.signOut\(\{ scope: escopo \}\)/);
 assert.match(auth,/if \(ev === 'SIGNED_OUT'\) \{[^}]*void _sincronizarPushDaSessao\(null\)/);
});
