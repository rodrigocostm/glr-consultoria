// Shopee: faturamento bruto = valor dos produtos − cupom do vendedor (decisão do dono, 01/12/2026).
// O cupom vem do escrow; a releitura do pedido (que não traz o cupom) não pode devolvê-lo ao bruto.
const { test, afterEach } = require('node:test'); const assert = require('node:assert/strict');
process.env.SUPABASE_SERVICE_ROLE_KEY = 'mock'; process.env.MCP_API_KEY = 'mock';
const { _teste: S } = require('../api/sync-dados'); const orig = global.fetch; afterEach(() => { global.fetch = orig; });
const ok = d => ({ ok: true, status: 200, json: async () => d, text: async () => JSON.stringify(d) });

test('brutoShopee tira o cupom do valor dos produtos; sem produtos mantém o total', () => {
  assert.equal(S.brutoShopee(300, 300, 25.5), 274.5);
  assert.equal(S.brutoShopee(300, 300, 0), 300);
  assert.equal(S.brutoShopee(300, 300, undefined), 300);
  assert.equal(S.brutoShopee(0, 120, 10), 120);
  assert.equal(S.brutoShopee(10, 10, 30), 0);
});

test('escrow grava o bruto sem o cupom do vendedor', async () => {
  const gravados = [];
  global.fetch = async (url, init = {}) => {
    if (url.includes('mcp.tiops.com.br')) return ok({ data: { response: { result_list: [{ escrow_detail: { order_sn: 'A1', order_income: { escrow_amount: 200, voucher_from_seller: 20, commission_fee: 30 } } }] } } });
    if (url.includes('/rest/v1/glr_pedidos') && (init.method || 'GET') === 'GET') {
      if (decodeURIComponent(url).includes('liquido=is.null')) return ok([{ marketplace: 'shopee', conta_id: '9', pedido_id: 'A1', criado_em: '2026-11-10T12:00:00Z', situacao: 'valido', valor_bruto: 300, valor_itens: 300, status_original: 'COMPLETED' }]);
      return ok([]);
    }
    if (url.includes('/rest/v1/')) { if (init.method === 'POST' && url.includes('glr_pedidos')) gravados.push(...JSON.parse(init.body)); return ok([]); }
    throw new Error('url inesperada ' + url);
  };
  const n = await S.enriquecerTaxasShopee('k', '9', Math.floor(Date.now() / 1000), Date.now() + 60000);
  assert.equal(n, 1);
  assert.equal(gravados[0].valor_bruto, 280); assert.equal(gravados[0].liquido, 200); assert.equal(gravados[0].taxas.cupomVendedor, 20);
});

test('releitura do pedido mantém o cupom fora do bruto', async () => {
  const gravados = [];
  global.fetch = async (url, init = {}) => {
    if (url.includes('mcp.tiops.com.br')) return ok({ data: { response: { order_list: [
      { order_sn: 'A1', order_status: 'COMPLETED', create_time: 1762776000, total_amount: 310, item_list: [{ item_id: 1, model_quantity_purchased: 1, model_discounted_price: 300 }] },
      { order_sn: 'B2', order_status: 'COMPLETED', create_time: 1762776000, total_amount: 100, item_list: [{ item_id: 2, model_quantity_purchased: 1, model_discounted_price: 100 }] },
      { order_sn: 'C3', order_status: 'COMPLETED', create_time: 1762776000, total_amount: 90, item_list: [{ item_id: 3, model_quantity_purchased: 1, model_discounted_price: 90 }] },
    ] } } });
    if (url.includes('/rest/v1/glr_pedidos') && (init.method || 'GET') === 'GET') return ok([{ pedido_id: 'A1', situacao: 'valido', cupom: '20' }, { pedido_id: 'B2', situacao: 'devolvido', cupom: null }, { pedido_id: 'C3', situacao: 'valido', cupom: null, cupomDet: '15' }]);
    if (url.includes('/rest/v1/')) { if (init.method === 'POST' && url.includes('glr_pedidos')) gravados.push(...JSON.parse(init.body)); return ok([]); }
    throw new Error('url inesperada ' + url);
  };
  await S.gravarPedidos('k', '9', ['A1', 'B2', 'C3'], Date.now() + 60000);
  const a = gravados.find(g => g.pedido_id === 'A1'), b = gravados.find(g => g.pedido_id === 'B2');
  assert.equal(a.valor_bruto, 280); assert.equal(a.valor_itens, 300); assert.equal(a.frete, 10);
  assert.equal(b.valor_bruto, 100); assert.equal(b.situacao, 'devolvido');
  assert.equal(gravados.find(g => g.pedido_id === 'C3').valor_bruto, 75); // escrow antigo: cupom só em detalhes.voucher_from_seller
});

test('moedas do comprador também saem do bruto da Shopee', () => {
  assert.equal(S.brutoShopee(300, 300, 20, 5.5), 274.5);
  assert.equal(S.brutoShopee(300, 300, 0, 3), 297);
});

test('TikTok: bruto sem o desconto pago pela TikTok; valor_itens guarda o valor antes dele', () => {
  const l = S.mapearPedidoTikTok('o1', { id: '587132110983562625', create_time: 1794433740, status: 'DELIVERED',
    payment: { original_total_product_price: '499.99', seller_discount: '25', platform_discount: '60', sub_total: '414.99' },
    line_items: [{ sku_id: 's', product_id: 'p', original_price: '499.99', seller_discount: '25', platform_discount: '60' }] });
  assert.equal(l.valor_bruto, 414.99); assert.equal(l.valor_itens, 474.99);
  const semPg = S.mapearPedidoTikTok('o1', { id: '2', create_time: 1794433740, status: 'DELIVERED',
    line_items: [{ sku_id: 's', original_price: '100', seller_discount: '10', platform_discount: '5' }] });
  assert.equal(semPg.valor_bruto, 85);
});
