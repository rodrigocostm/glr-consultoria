// Mercado Livre: comprador tentou pagar com um cartão recusado (ou Pix cancelado) e pagou
// depois com outro. O 1º pagamento tem recebimento 0 e o pedido ficava sem líquido e sem
// frete para sempre (caso real: pedido 2000020192597584, 13/12/2026).
const { test, afterEach } = require('node:test'); const assert = require('node:assert/strict');
process.env.SUPABASE_SERVICE_ROLE_KEY = 'mock'; process.env.MCP_API_KEY = 'mock';
const { _teste: S } = require('../api/sync-dados'); const orig = global.fetch; afterEach(() => { global.fetch = orig; });
const ok = d => ({ ok: true, status: 200, json: async () => d, text: async () => JSON.stringify(d) });

test('pedido novo guarda o pagamento aprovado, não o recusado', () => {
  const l = S.mapearPedidoML('1', { id: 9, date_created: '2026-12-13T20:09:41Z', status: 'paid', total_amount: 268,
    payments: [{ id: 5, status: 'rejected' }, { id: 6, status: 'cancelled' }, { id: 7, status: 'approved' }], order_items: [] });
  assert.equal(l.taxas.payment_id, 7);
  assert.equal(l.taxas.payment_ids, undefined);
  // sem status (formato antigo) continua o 1º da lista
  assert.equal(S.mapearPedidoML('1', { id: 8, date_created: '2026-12-13T20:09:41Z', status: 'paid', total_amount: 10, payments: [{ id: 3 }], order_items: [] }).taxas.payment_id, 3);
});

test('pedido já gravado com o pagamento recusado é consertado na rodada de taxas', async () => {
  const gravados = [];
  const pedido = { marketplace: 'ml', pedido_id: '2000020192597584', conta_id: '802228249', criado_em: '2026-12-13T20:09:41Z', situacao: 'valido', valor_bruto: 268,
    taxas: { payment_id: 5, tarifa_venda: 25.43, ml_envio_id: '48822909371' } };
  global.fetch = async (url, init = {}) => {
    if (url.includes('mcp.tiops.com.br')) {
      const { params: { path } } = JSON.parse(init.body);
      const dados = {
        '/collections/5': { net_received_amount: 0, status: 'rejected' },
        '/collections/7': { net_received_amount: 202.58 },
        '/orders/2000020192597584': { id: 2000020192597584, payments: [{ id: 5, status: 'rejected' }, { id: 7, status: 'approved' }] },
      };
      if (!dados[path]) return ok({ data: {} });
      return ok({ data: dados[path] });
    }
    if (init.method === 'POST') { gravados.push(...JSON.parse(init.body)); return ok(null); }
    if (url.includes('liquido=is.null')) return ok([pedido]);
    return ok([]);
  };
  await S.enriquecerTaxasML('mock', '802228249', Math.floor(Date.now() / 1000), Date.now() + 60000, { ml_liq_v2: true });
  const g = gravados.find(x => x.pedido_id === '2000020192597584');
  assert.ok(g, 'pedido gravado');
  assert.equal(g.taxas.payment_id, 7);
  assert.equal(g.frete, 39.99); // 268 − 202,58 − 25,43
  assert.ok(g.liquido > 0);
});

test('sem nenhum pagamento aprovado, não inventa líquido', async () => {
  const gravados = [];
  global.fetch = async (url, init = {}) => {
    if (url.includes('mcp.tiops.com.br')) {
      const { params: { path } } = JSON.parse(init.body);
      if (path.startsWith('/collections/')) return ok({ data: { net_received_amount: 0 } });
      return ok({ data: { id: 11, payments: [{ id: 5, status: 'rejected' }] } });
    }
    if (init.method === 'POST') { gravados.push(...JSON.parse(init.body)); return ok(null); }
    if (url.includes('liquido=is.null')) return ok([{ marketplace: 'ml', pedido_id: '11', conta_id: '1', criado_em: '2026-12-13T20:09:41Z', situacao: 'valido', valor_bruto: 50, taxas: { payment_id: 5, tarifa_venda: 5 } }]);
    return ok([]);
  };
  await S.enriquecerTaxasML('mock', '1', Math.floor(Date.now() / 1000), Date.now() + 60000, { ml_liq_v2: true });
  assert.equal(gravados.filter(x => x.pedido_id === '11').length, 0);
});
