// Mercado Livre: frete pago pelo comprador cobrado fora do pedido. O pagamento do produto
// vem com o envio inteiro descontado; o frete do vendedor é só a parte dele no envio.
const { test, afterEach } = require('node:test'); const assert = require('node:assert/strict');
process.env.SUPABASE_SERVICE_ROLE_KEY = 'mock'; process.env.MCP_API_KEY = 'mock';
const { abaterFreteComprador } = require('../api/_ml-frete');
const { _teste: S } = require('../api/sync-dados'); const orig = global.fetch; afterEach(() => { global.fetch = orig; });
const ok = d => ({ ok: true, status: 200, json: async () => d, text: async () => JSON.stringify(d) });
const custos = (comprador, vendedor, seller = '1') => ({ receiver: { cost: comprador }, senders: [{ user_id: Number(seller), cost: vendedor }] });

test('caso real: comprador pagou 9,99, vendedor 6,85; frete do vendedor fica 6,85 e líquido 15,19', () => {
  const r = abaterFreteComprador([{ pedido_id: '1', valor_bruto: 24.9, liquido: 5.2, frete: 16.84, taxas: { tarifa_venda: 2.86 } }], [custos(9.99, 6.85)], '1');
  assert.equal(r.status, 'corrigido');
  assert.deepEqual([r.linhas[0].liquido, r.linhas[0].frete], [15.19, 6.85]);
  assert.equal(r.linhas[0].taxas.ml_frete_conciliado.frete_comprador, 9.99);
  assert.equal(r.linhas[0].taxas.ml_custos, 'corrigido');
  assert.equal(r.linhas[0].taxas.tarifa_venda, 2.86);
});

test('frete já certo (comprador não pagou, ou pagou dentro do pedido) só marca como conferido', () => {
  assert.equal(abaterFreteComprador([{ pedido_id: '1', liquido: 17.38, frete: 6.85 }], [custos(0, 6.85)], '1').status, 'ok');
  const r = abaterFreteComprador([{ pedido_id: '1', liquido: 502.71, frete: 91.95 }], [custos(46.99, 91.95)], '1');
  assert.equal(r.status, 'ok'); assert.equal(r.linhas[0].frete, 91.95);
  assert.equal(abaterFreteComprador([{ pedido_id: '1', liquido: 10, frete: 30 }], [custos(5, 6)], '1').status, 'nao_fechou');
});

test('não mexe quando o envio é de outro vendedor ou o custo não veio', () => {
  assert.equal(abaterFreteComprador([{ pedido_id: '1', liquido: 5.2, frete: 16.84 }], [custos(9.99, 6.85, '2')], '1'), null);
  assert.equal(abaterFreteComprador([{ pedido_id: '1', liquido: 5.2, frete: 16.84 }], [{ receiver: { cost: 9.99 } }], '1'), null);
});

test('carrinho com frete já repartido: tira a parte do comprador de cada pedido, totais fecham', () => {
  const r = abaterFreteComprador([
    { pedido_id: 'a', liquido: 10.25, frete: 13.32 },
    { pedido_id: 'b', liquido: 20.5, frete: 13.32 },
  ], [custos(17.99, 8.65)], '1');
  assert.equal(r.status, 'corrigido');
  const soma = k => Math.round(r.linhas.reduce((s, l) => s + l[k] * 100, 0));
  assert.equal(soma('frete'), 865);
  assert.equal(soma('liquido'), 1025 + 2050 + 1799);
});

test('sincronização: relê o envio dos pedidos antigos, confere os custos e grava; releitura mantém a marca', async () => {
  const gravados = [], paths = [];
  const rows = [
    { marketplace: 'ml', conta_id: '116070881', pedido_id: '2000020130144880', criado_em: '2026-12-10T22:10:34+00:00', situacao: 'valido', valor_bruto: '24.90', liquido: '5.20', frete: '16.84', taxas: { pack_id: 2000016577025599, tarifa_venda: 2.86 } },
    { marketplace: 'ml', conta_id: '116070881', pedido_id: '2000019476862760', criado_em: '2026-11-11T14:05:14+00:00', situacao: 'valido', valor_bruto: '29.19', liquido: '17.38', frete: '6.85', taxas: { tarifa_venda: 4.96, ml_envio_id: '48492618490' } },
  ];
  global.fetch = async (url, init = {}) => {
    if (url.includes('mcp.tiops.com.br')) {
      const { params: { path } } = JSON.parse(init.body); paths.push(path);
      if (path === '/orders/2000020130144880') return ok({ data: { id: 2000020130144880, shipping: { id: 48795073064 } } });
      if (path === '/shipments/48795073064/costs') return ok({ data: custos(9.99, 6.85, '116070881') });
      if (path === '/shipments/48492618490/costs') return ok({ data: custos(0, 6.85, '116070881') });
      throw new Error('inesperado ' + path);
    }
    if (init.method === 'POST') { gravados.push(...JSON.parse(init.body)); return ok(null); }
    if (url.includes('/rest/v1/glr_pedidos')) { const q = decodeURIComponent(url); assert.match(q, /frete=gt\.0/); assert.match(q, /or\(taxas->>ml_custos\.is\.null,taxas->>ml_custos\.eq\.nao_fechou\)/); assert.match(q, /or\(valor_bruto\.lt\.79,criado_em\.gte\./); return ok(rows); }
    return ok([]);
  };
  const n = await S.conferirFreteCompradorML('mock', '116070881', Math.floor(Date.now() / 1000), Date.now() + 60000);
  assert.deepEqual(n, { corrigidos: 1, conferidos: 2 });
  assert.deepEqual(paths, ['/orders/2000020130144880', '/shipments/48795073064/costs', '/shipments/48492618490/costs']);
  const g = Object.fromEntries(gravados.map(x => [x.pedido_id, x]));
  assert.deepEqual([g['2000020130144880'].liquido, g['2000020130144880'].frete, g['2000020130144880'].taxas.ml_envio_id], [15.19, 6.85, '48795073064']);
  assert.deepEqual([g['2000019476862760'].frete, g['2000019476862760'].taxas.ml_custos], ['6.85', 'ok']);
});

test('pedido lido do ML guarda o envio mesmo sem frete do comprador; releitura mantém a conferência', async () => {
  const l = S.mapearPedidoML('1', { id: 9, date_created: '2026-12-10T22:10:34Z', status: 'paid', total_amount: 24.9, shipping: { id: 77 }, payments: [{ id: 6, shipping_cost: 0 }], order_items: [] });
  assert.equal(l.taxas.ml_envio_id, '77'); assert.equal(l.taxas.ml_frete_comprador, undefined);
  const gravados = [];
  global.fetch = async (url, init = {}) => {
    if (url.includes('mcp.tiops.com.br')) return ok({ results: [{ id: 222, date_created: '2026-10-20T12:00:00Z', status: 'paid', total_amount: 250, shipping: { id: 5 }, payments: [{ id: 1 }], order_items: [] }] });
    if (init.method === 'POST') { gravados.push(...JSON.parse(init.body)); return ok(null); }
    if (url.includes('pedido_id=in.(222)')) return ok([{ pedido_id: '222', situacao: 'valido', valor_bruto: '250.00', taxas: { payment_id: 1, ml_custos: 'ok' } }]);
    return ok([]);
  };
  await S.gravarPedidosML('mock', '1', '2026-10-20', '2026-10-20', Date.now() + 60000);
  assert.equal(gravados[0].taxas.ml_custos, 'ok');
});

test('taxas do ML contam os pedidos conferidos, para rodar de novo enquanto houver fila', async () => {
  global.fetch = async (url, init = {}) => {
    if (url.includes('mcp.tiops.com.br')) return ok({ data: { receiver: { cost: 0 }, senders: [{ user_id: 9, cost: 6.85 }] } });
    if (init.method === 'POST') return ok(null);
    if (url.includes('frete=gt.0')) return ok([{ marketplace: 'ml', conta_id: '9', pedido_id: '1', criado_em: '2026-12-01T10:00:00Z', situacao: 'valido', valor_bruto: 30, liquido: 20, frete: 6.85, taxas: { ml_envio_id: '5' } }]);
    return ok([]);
  };
  const n = await S.enriquecerTaxasML('mock', '9', Math.floor(Date.now() / 1000), Date.now() + 60000, { ml_liq_v2: true });
  assert.equal(n, 1);
});
