const {test}=require('node:test');
const assert=require('node:assert/strict');
const {vapid,pushPausado,inicioRetomada}=require('../api/_push-db');
test('produção liberada e preview protegido',()=>{
 assert.equal(pushPausado(),false);
 process.env.VERCEL_ENV='preview';
 try{assert.equal(pushPausado(),true);}finally{delete process.env.VERCEL_ENV;}
 assert.ok(Number.isFinite(inicioRetomada()));
});
test('pausa de envio não inicia o cliente de push',()=>{
 process.env.GLR_PUSH_PAUSADO='1';
 assert.equal(pushPausado(),true);
 assert.throws(vapid,/push pausadas temporariamente/);
});
test('alertas internos também não leem dispositivos durante a pausa', async()=>{
 const {avisar}=require('../api/_alerta');
 assert.equal(await avisar(async()=>{throw Error('Não deve listar os dispositivos');},'Teste','Teste'),0);
});
