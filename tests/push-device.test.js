const {test}=require('node:test');const assert=require('node:assert/strict');const vm=require('node:vm');const fs=require('node:fs');
function setup(){let apagou=0,novo=0,fechou=0;const local=new Map(),vinculo=new Map();const calls=[];const subscription={endpoint:'https://web.push.apple.com/test',keys:{p256dh:'p',auth:'a'},toJSON(){return {endpoint:this.endpoint,keys:this.keys};}};
 const reg={getNotifications:async()=>[{close(){fechou++}}],pushManager:{getSubscription:async()=>({endpoint:'old',options:{applicationServerKey:new Uint8Array([9]).buffer},unsubscribe:async()=>{apagou++;}}),subscribe:async()=>{novo++;return subscription;}}};
 const ctx={window:{Notification:{},PushManager:{},caches:{open:async()=>({put:async(k,v)=>vinculo.set(k,await v.text()),delete:async k=>vinculo.delete(k)})}},navigator:{serviceWorker:{getRegistration:async()=>reg,register:async()=>reg,ready:Promise.resolve()}},Notification:{requestPermission:async()=>{calls.push('permission');return 'granted';}},_sb:{auth:{getSession:async()=>({data:{session:{access_token:'session',user:{id:'usuario-a'}}}})}},atob:s=>Buffer.from(s,'base64').toString('binary'),Uint8Array,Response,AbortSignal,localStorage:{setItem:(k,v)=>local.set(k,v),getItem:k=>local.get(k)||null,removeItem:k=>local.delete(k)},alert:m=>{throw Error(m)},console,fetch:async(url,o)=>{calls.push({url,headers:o.headers,body:o.body});return {ok:true,json:async()=>({publicKey:'AQID',pronto:true})};}};vm.runInNewContext(fs.readFileSync(require.resolve('../js/push-notifications.js'),'utf8')+';window.p=PushNotif;',ctx);ctx.window.p._usuario='usuario-a';return {ctx,calls,vinculo,fechadas:()=>fechou,result:()=>({apagou,novo})};}
test('permissão parte do clique; inscrição é renovada com chave nova e autenticação',async()=>{const s=setup();assert.equal(await s.ctx.window.p.ativar(),true);assert.equal(s.calls[0],'permission');assert.deepEqual(s.result(),{apagou:1,novo:1});assert.equal(s.calls[2].headers.Authorization,'Bearer session');assert.equal(JSON.parse(s.calls[2].body).vinculo,2);});
test('sem sessão não registra dispositivo no servidor',async()=>{const s=setup();s.ctx._sb.auth.getSession=async()=>({data:{session:null}});await assert.rejects(s.ctx.window.p._headers(),/Entre novamente/);});

test('desativar revoga a permissão local, fecha avisos e remove só a inscrição do dispositivo',async()=>{
 const s=setup();const p=s.ctx.window.p;await p.ativar();
 assert.equal(s.vinculo.get('/__glr_push_session'),'usuario-a');
 await p.desativar();
 assert.equal(s.vinculo.has('/__glr_push_session'),false);
 assert.equal(s.fechadas(),1);
 assert.equal(s.calls.at(-1).url,'/api/push-unsubscribe');
 assert.equal(s.ctx.localStorage.getItem('glr_push_dono'),null);
});
test('a troca de conta fecha a inscrição anterior sem tentar registrá-la para a nova',async()=>{
 const s=setup();const p=s.ctx.window.p;await p.ativar();
 await p.sincronizarSessao('usuario-b');
 assert.equal(s.vinculo.has('/__glr_push_session'),false);
 assert.equal(s.fechadas(),1);
 assert.equal(s.ctx.localStorage.getItem('glr_push_dono'),null);
 assert.equal(s.calls.filter(x=>x.url==='/api/push-subscribe').length,2);
});
