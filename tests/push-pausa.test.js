const {test}=require('node:test');
const assert=require('node:assert/strict');
const {vapid,pushPausado}=require('../api/_push-db');
test('pausa de envio não inicia o cliente de push',()=>{
 assert.equal(pushPausado(),true);
 assert.throws(vapid,/push pausadas temporariamente/);
});
test('alertas internos também não leem dispositivos durante a pausa', async()=>{
 const {avisar}=require('../api/_alerta');
 assert.equal(await avisar(async()=>{throw Error('Não deve listar os dispositivos');},'Teste','Teste'),0);
});
