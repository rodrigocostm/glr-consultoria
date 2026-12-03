const { test } = require('node:test');
const assert = require('node:assert/strict');
const { auditarPedido, validarLote } = require('../api/_ml-releitura-frete');
const base = { pedido_id:'11', conta_id:'42', valor_bruto:'250', liquido:'127.5', frete:'100', taxas:{tarifa_venda:22.5} };
const fonte = {
 '/orders/11': { id:11, seller:{id:42}, status:'paid', total_amount:250, shipping:{id:17}, pack_id:15, shipping_cost:78.5, payments:[{id:6,status:'approved'}] },
 '/packs/15': { shipment:{id:17}, orders:[{id:11}] },
 '/shipments/17/costs': { receiver:{cost:78.50}, senders:[{user_id:42,cost:21.50}] },
 '/collections/6': { net_received_amount:127.50 },
};
function leitor(override={}, paths=[]) { return async p => { paths.push(p); return {data:override[p]??fonte[p]}; }; }

test('auditoria confirma o crédito omitido só quando a base tem o líquido incorreto', async () => {
 const r = await auditarPedido(base,leitor());
 assert.equal(r.status,'erro_confirmado');
 assert.equal(r.repasse_conciliado,206);
 assert.equal(r.frete_vendedor,21.5);
 assert.equal((await auditarPedido(base,leitor({'/orders/11':{...fonte['/orders/11'],shipping_cost:null}}))).status,'erro_confirmado');
 assert.equal((await auditarPedido({...base,frete:99},leitor())).status,'repasse_base_divergente');
 assert.equal((await auditarPedido({...base,liquido:206},leitor())).status,'ja_corrigido');
 assert.equal((await auditarPedido({...base,liquido:206},leitor({'/collections/6':{net_received_amount:206}}))).status,'frete_correto');
});
test('não divulga outro vendedor, não duplica frete de pack nem presume valores', async () => {
 const paths=[];
 assert.equal((await auditarPedido(base,leitor({'/orders/11':{...fonte['/orders/11'],seller:{id:43}}},paths))).status,'pedido_nao_validado');
 assert.deepEqual(paths,['/orders/11']);
 assert.equal((await auditarPedido(base,leitor({'/packs/15':{orders:[{id:11},{id:12}]}}))).status,'pacote_sem_rateio');
 assert.equal((await auditarPedido(base,leitor({'/collections/6':{net_received_amount:121}}))).status,'composicao_nao_fechou');
 assert.equal((await auditarPedido(base,async()=>{ throw Error('Limite diário'); })).motivo,'limite_integracao');
});
test('entrada limita IDs, quantidade e elimina duplicidade', () => {
 assert.equal(validarLote('42',['11']),true);
 for(const lote of [null,[],['1','1'],['11&status=paid'],Array.from({length:9},(_,i)=>String(i+1))]) assert.equal(validarLote('42',lote),false);
 assert.equal(validarLote('../42',['11']),false);
});
