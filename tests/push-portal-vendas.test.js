const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const vm=require('node:vm');
const audience=require('../api/_push-audience');

const carregar=(path,deps)=>{
 const m={exports:{}};
 vm.runInNewContext(readFileSync(require.resolve(path),'utf8'),{module:m,require:k=>deps[k],Date,Intl,console});
 return m.exports;
};
test('cron envia só categorias autorizadas e isola as contas de cada portal',async()=>{
 const agora=new Date(), em=new Date(+agora-60000).toISOString();
 const velho=new Date(+agora-3*3600000).toISOString();
 const inicio=new Date(+agora-2*3600000).toISOString();
 const perfis={sz:{tipo:'portal',contas:['a'],metasPermitidas:true},outro:{tipo:'portal',contas:['b']},equipe:{tipo:'consultoria'}};
 const claims=[],envios=[],central=[];
 const subs=Object.keys(perfis).map(user_id=>({user_id,endpoint:user_id,criado_em:inicio,preferencias:{silencio:false,saldo:true,projecao:true}}));
 subs.push({user_id:'sz',endpoint:'antigo',criado_em:velho,preferencias:{silencio:false}});
 const pedido=(conta_id,pedido_id,criado_em=em,status_original='PAID')=>({marketplace:'ml',conta_id,pedido_id,criado_em,status_original,situacao:'valido'});
 const push={
  db:async(path,opts)=>{
   if(path.startsWith('push_subscriptions?'))return subs;
   if(path.startsWith('glr_staff?'))return [{user_id:'equipe'}];
   if(path.startsWith('glr_notification_readers?'))return [];
   if(path.startsWith('push_deliveries?on_conflict')){const lote=JSON.parse(opts.body);claims.push(...lote);return lote;}
   return [];
  },
  listar:async path=>path.startsWith('glr_pedidos?')?[pedido('a','nova'),pedido('b','outra'),pedido('a','antiga',velho),pedido('a','cancelada',em,'CANCELLED')]:path.startsWith('glr_agente_log?')?[{id:1,conta_id:'a',criado_em:em,titulo:'Loja Exemplo',explicacao:'Saldo: R$ 12,00',dados:{acao:'saldo_ads'}}]:path.startsWith('push_event_state?')?[{chave:'cache_curva',dados:{itens:[],em:+agora}}]:[],
  config:async()=>[],
  inicioRetomada:()=>+agora-2.5*3600000,
  usuarioPerfil:async id=>perfis[id],
  vapid:()=>({sendNotification:async(s,p)=>envios.push({endpoint:s.endpoint,payload:JSON.parse(p)})}),
 };
 const cron=carregar('../api/push-cron.js',{
  '../js/data':{clienteNosTotais:()=>true},'./_auth':{cronAuthorized:()=>true},'./_push-db':push,
  './_notification-center':{registrar:async(id,_,eventos)=>central.push([id,eventos])},
  './_push-events':{gerarEventos:()=>({alterados:[],eventos:[{categoria:'projecao',chave:'projecao:a',contas:['a'],em},{categoria:'projecao',chave:'projecao:misturada',contas:['a','b'],em},{categoria:'projecao',chave:'projecao:b',contas:['b'],em},{categoria:'curva_a',chave:'curvaA:a',contas:['a'],em}]}),resumoAnterior:()=>({categoria:'resumo_diario',chave:'dia',contas:['a'],em})},
  './_push-core':require('../api/_push-core'),'./_push-equipe':require('../api/_push-equipe'),'./_push-audience':audience,
  './_playbook':{registros:async()=>[],eventos:()=>[]},
  './_vendas-prejuizo':{carregar:async()=>({grupos:[],cache:{em:+agora}})},
 });
 const res={json:x=>x,status:()=>res};
 assert.equal((await cron({},res)).ok,true);
 assert.deepEqual(claims.filter(x=>x.endpoint==='sz').map(x=>x.evento),['venda:ml:a:nova','agente:1','projecao:a']);
 assert.deepEqual(claims.filter(x=>x.endpoint==='outro').map(x=>x.evento),['venda:ml:b:outra']);
 assert.ok(!claims.some(x=>x.endpoint==='antigo'));
 assert.ok(claims.some(x=>x.endpoint==='equipe'&&x.evento==='agente:1'));
 assert.ok(central.find(([id])=>id==='sz')[1].some(e=>e.categoria==='saldo'));
 const saldoEquipe=envios.find(x=>x.endpoint==='equipe'&&x.payload.tag==='glr-saldo').payload;
 assert.equal(saldoEquipe.title,'Saldo de Ads');
 assert.match(saldoEquipe.body,/Loja Exemplo.*R\$ 12,00/);
 const aviso=envios.find(x=>x.endpoint==='sz').payload;
 assert.equal(aviso.recipient,'sz');
 assert.equal(aviso.tag,'glr-vendas');
 assert.equal(aviso.title,'Nova venda');
 assert.match(aviso.body,/Mercado Livre/);
 assert.ok(!JSON.stringify(aviso).includes('venda:ml:a:nova'));
});
test('preferências do portal não reativam outras categorias e respeitam filtro por conta',()=>{
 const perfil={tipo:'portal',contas:['a','b'],metasPermitidas:true};
 const p=audience.preferenciasPush({contas:['a'],saldo:true,resumo_diario:true},'portal');
 assert.equal(p.saldo,true);
 assert.equal(p.resumo_diario,false);
 const meta={categoria:'metas',chave:'meta:cliente:dia',contas:['a']};
 assert.equal(audience.autorizadoPush(perfil,p,meta),true);
 assert.equal(audience.autorizadoPush({...perfil,metasPermitidas:false},p,meta),false);
 assert.equal(audience.autorizadoPush(perfil,{...p,metas:false},meta),false);
 assert.equal(audience.autorizadoPush(perfil,p,{...meta,chave:'agente:1'}),false);
 assert.equal(audience.autorizadoPush(perfil,p,{...meta,contas:['a','b']}),false);
 assert.equal(audience.autorizadoPush(perfil,{...p,resumo_diario:true},{...meta,categoria:'resumo_diario',chave:'dia'}),false);
 assert.equal(audience.autorizadoPush(perfil,p,{categoria:'vendas',chave:'venda:ml:b:1',contas:['b']}),false);
 assert.equal(audience.autorizadoPush(perfil,p,{categoria:'vendas',chave:'venda:ml:a:1',contas:[]}),false);
 assert.equal(audience.autorizadoPush(perfil,p,{categoria:'vendas',chave:'venda:ml:a:1',contas:['a']}),true);
});
test('portal não pode enviar push de teste mesmo fora da pausa',async()=>{
 const handler=carregar('../api/push-preferences.js',{
  './_push-audience':audience,'./_auth':{requireEquipeOuPortal:async()=>({role:'portal',user:{id:'a'}})},
  './_push-db':{db:async()=>[{}],pushPausado:()=>false,vapid:()=>assert.fail('não deve enviar teste do portal')},
 });
 const res={status:n=>{res.code=n;return res;},json:x=>x};
 const result=await handler({method:'POST',body:{endpoint:'https://push.example',testar:true}},res);
 assert.equal(res.code,403);
 assert.match(result.error,/não envia notificações de teste/);
});

test('teste da equipe envia somente ao dispositivo autenticado e recém vinculado',async()=>{
 const pedidos=[],envios=[];
 let criado_em='2026-12-02T20:00:00Z';
 const handler=carregar('../api/push-preferences.js',{
  './_push-audience':audience,'./_auth':{requireEquipeOuPortal:async()=>({role:'staff',user:{id:'dono'}})},
  './_push-db':{db:async path=>{pedidos.push(path);return [{endpoint:'https://push.example/meu',p256dh:'p',auth:'a',criado_em}];},
   inicioRetomada:()=>Date.parse('2026-12-03T19:22:00Z'),pushPausado:()=>false,
   vapid:()=>({sendNotification:async(s,p)=>envios.push([s.endpoint,JSON.parse(p).recipient])})},
 });
 const res={status:n=>{res.code=n;return res;},json:x=>x};
 const req={method:'POST',body:{endpoint:'https://push.example/meu',testar:true,user_id:'outro'}};
 await handler(req,res);
 assert.equal(res.code,409);
 assert.equal(envios.length,0);
 criado_em='2026-12-03T20:00:00Z';
 assert.equal((await handler(req,res)).enviado,true);
 assert.deepEqual(envios,[['https://push.example/meu','dono']]);
 assert.ok(pedidos.every(path=>path.startsWith('push_subscriptions?user_id=eq.dono&endpoint=eq.')));
});
