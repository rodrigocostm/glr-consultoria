// Travas contra venda de um cliente no perfil de outro (31/12/2026): a sincronização não grava
// resposta de outra loja nem pedido de outro vendedor, e a tela não liga uma loja a dois clientes.
const { test, afterEach } = require('node:test'); const assert = require('node:assert/strict');
process.env.SUPABASE_SERVICE_ROLE_KEY = 'mock'; process.env.MCP_API_KEY = 'mock';
const { _teste: S } = require('../api/sync-dados'); const orig = global.fetch; afterEach(() => { global.fetch = orig; });
const ok = d => ({ ok: true, status: 200, json: async () => d, text: async () => JSON.stringify(d) });
const VU = require('../js/vinculo-unico.js');
const VC = require('../api/_vendas-cruzadas');

test('conta_usada diferente da loja pedida é conta trocada; igual ou ausente não é', () => {
  assert.deepEqual(S.contaTrocada({ shopId: '1' }, { conta_usada: { shopId: '2' } }), { chave: 'shopId', pedida: '1', usada: '2' });
  assert.equal(S.contaTrocada({ shopId: '1' }, { conta_usada: { shopId: '1' } }), null);
  assert.equal(S.contaTrocada({ meliUserId: '9' }, { results: [] }), null);
  assert.ok(S.contaTrocada({ magalu_account_id: 'A' }, { data: { conta_usada: { magalu_account_id: 'B' } } }));
});

test('ML: resposta de outra loja não grava nada e fica registrada como barrada', async () => {
  const gravados = [], barrados = [];
  global.fetch = async (url, init = {}) => {
    if (url.includes('mcp.tiops.com.br')) return ok({ paging: { total: 1 }, results: [{ id: 5, date_created: '2026-12-20T12:00:00Z', status: 'paid', total_amount: 50, seller: { id: 2 }, order_items: [] }], conta_usada: { meliUserId: '2' } });
    if (url.includes('glr_pedidos_barrados')) { barrados.push(...JSON.parse(init.body)); return ok(null); }
    if (init.method === 'POST') { gravados.push(...JSON.parse(init.body)); return ok(null); }
    return ok([]);
  };
  await assert.rejects(S.gravarPedidosML('mock', '1', '2026-12-20', '2026-12-20', Date.now() + 60000), /loja pedida era 1/);
  assert.equal(gravados.length, 0);
  assert.equal(barrados[0].motivo, 'conta_trocada'); assert.equal(barrados[0].outra_conta, '2');
});

test('ML: pedido de outro vendedor não entra, o da loja entra', async () => {
  const gravados = [], barrados = [];
  global.fetch = async (url, init = {}) => {
    if (url.includes('mcp.tiops.com.br')) return ok({ paging: { total: 2 }, results: [
      { id: 5, date_created: '2026-12-20T12:00:00Z', status: 'paid', total_amount: 50, seller: { id: 1 }, payments: [{ id: 1 }], order_items: [] },
      { id: 6, date_created: '2026-12-20T12:00:00Z', status: 'paid', total_amount: 70, seller: { id: 77 }, payments: [{ id: 2 }], order_items: [] }] });
    if (url.includes('glr_pedidos_barrados')) { barrados.push(...JSON.parse(init.body)); return ok(null); }
    if (url.includes('/rest/v1/glr_pedidos') && init.method === 'POST') { gravados.push(...JSON.parse(init.body)); return ok(null); }
    return ok([]);
  };
  await S.gravarPedidosML('mock', '1', '2026-12-20', '2026-12-20', Date.now() + 60000);
  assert.deepEqual(gravados.map(g => g.pedido_id), ['5']);
  assert.deepEqual(barrados.map(b => [b.pedido_id, b.motivo, b.outra_conta]), [['6', 'outro_vendedor', '77']]);
});

test('tela: loja de outro cliente não liga; a De Carli marcada como compartilhada liga só na LD - Rafa', () => {
  const clientes = [{ id: 31, nome: 'LD - Rafa' }, { id: 11, nome: 'Zion' }, { id: 2, nome: 'Lojas 3B' }];
  const vinc = { 2: [{ marketplace: 'shopee', external_id: '594212330', param_to_use: { shopId: '594212330' } }], 56: [{ marketplace: 'meli', external_id: '133620212', param_to_use: { meliUserId: '133620212' } }],
    31: [{ marketplace: 'meli', external_id: '133620212', param_to_use: { meliUserId: '133620212' } }] };
  const comp = [{ marketplace: 'ml', conta: '133620212', clientes: ['31', '56'] }];
  const loja3B = { marketplace: 'shopee', external_id: '594212330', param_to_use: { shopId: '594212330' } };
  const deCarli = { marketplace: 'meli', external_id: '133620212', param_to_use: { meliUserId: '133620212' } };
  assert.equal(VU.outroDono(vinc, '11', loja3B, clientes, comp), '2');
  assert.equal(VU.outroDono(vinc, '2', loja3B, clientes, comp), null); // a própria
  assert.equal(VU.outroDono(vinc, '11', deCarli, clientes, comp), '31'); // compartilhada só com a LD - Rafa
  assert.equal(VU.outroDono({ 56: vinc[56] }, '31', deCarli, clientes, comp), null); // cliente 56 não existe mais
});

test('agente das 07h30 avisa o que as travas barraram, no cliente dono da loja', () => {
  const ps = VC.montar({ conferencia: { pedidos_repetidos: [], anuncios_repetidos: [], magalu_outro_vendedor: [] },
    vinculos: { 15: [{ marketplace: 'magalu', external_id: 'GENPUB.b', param_to_use: {} }] }, clientes: [{ id: '15', nome: 'Expresso' }],
    barrados: [{ marketplace: 'magalu', conta_id: 'GENPUB.b', pedido_id: '1', motivo: 'outro_vendedor', outra_conta: 'carrefouroficial' },
      { marketplace: 'magalu', conta_id: 'GENPUB.b', pedido_id: '2', motivo: 'outro_vendedor', outra_conta: 'carrefouroficial' }] });
  assert.equal(ps.length, 1); assert.equal(ps[0].cliente_id, '15'); assert.equal(ps[0].tipo, 'barrado');
  assert.match(ps[0].titulo, /2 pedidos barrados/); assert.match(ps[0].detalhe, /Nada disso entrou/);
});

test('Amazon: SKU barrado por ser de outro cliente aparece com o motivo em português', () => {
  const ps = VC.montar({ conferencia: { pedidos_repetidos: [], anuncios_repetidos: [], magalu_outro_vendedor: [] },
    vinculos: { 8: [{ marketplace: 'amazon', external_id: 'A2M69CDOWUQMMA', param_to_use: { amazon_account_id: 'A2M69CDOWUQMMA' } }] },
    clientes: [{ id: '8', nome: 'Mega Fácil' }],
    barrados: [{ marketplace: 'amazon', conta_id: 'A2M69CDOWUQMMA', pedido_id: '701-1', motivo: 'sku_de_outro_cliente', outra_conta: 'AOAGUSYL66QTK' }] });
  assert.equal(ps.length, 1); assert.equal(ps[0].cliente_id, '8');
  assert.match(ps[0].detalhe, /SKU que vende pela loja de outro cliente \(AOAGUSYL66QTK\)/);
});

test('Amazon e Shein: resposta da Tiops por outra conta é conta trocada', () => {
  assert.ok(S.contaTrocada({ amazon_account_id: 'A1' }, { conta_usada: { amazon_account_id: 'A2' } }));
  assert.ok(S.contaTrocada({ shein_supplier_id: '4381924' }, { data: { conta_usada: { shein_supplier_id: '2639465' } } }));
  assert.equal(S.contaTrocada({ shein_supplier_id: '4381924' }, { conta_usada: { shein_supplier_id: '4381924' } }), null);
});
