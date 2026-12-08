// Mercado Livre: carrinho ou venda dividida em pacotes. O envio inteiro vinha num
// pedido só (margem baixa num, alta no outro). O frete do grupo é repartido pelo valor.
const { test, afterEach } = require('node:test'); const assert = require('node:assert/strict');
process.env.SUPABASE_SERVICE_ROLE_KEY = 'mock'; process.env.MCP_API_KEY = 'mock';
const R = require('../api/_ml-rateio-frete');
const { _teste: S } = require('../api/sync-dados'); const orig = global.fetch; afterEach(() => { global.fetch = orig; });
const ok = d => ({ ok: true, status: 200, json: async () => d, text: async () => JSON.stringify(d) });

// Caso real: 2 unidades de R$ 579,44, tarifa 78,22 cada, envio de 166,44 cobrado num pedido só.
const vendaDividida = () => [
  { pedido_id: '2000020059287996', criado_em: '2026-12-07T23:51:04+00:00', valor_bruto: '579.44', liquido: '334.78', frete: '166.44', taxas: { pack_id: 2000016512864113, tarifa_venda: 78.22, ml_grupo_frete: '2000016433736187' } },
  { pedido_id: '2000020059293280', criado_em: '2026-12-07T23:51:04+00:00', valor_bruto: '579.44', liquido: '501.22', frete: '0.00', taxas: { pack_id: 2000016512864115, tarifa_venda: 78.22, ml_grupo_frete: '2000016433736187' } },
];

test('venda dividida: frete de 166,44 fica 83,22 em cada pedido e o total não muda', () => {
  const m = R.ratearFreteML(vendaDividida());
  assert.deepEqual(m.map(x => [x.pedido_id, x.liquido, x.frete]), [['2000020059287996', 418, 83.22], ['2000020059293280', 418, 83.22]]);
  assert.equal(m[0].taxas.ml_frete_rateado.frete_total, 166.44);
  assert.equal(m[0].taxas.ml_frete_rateado.grupo, '2000016433736187');
  assert.equal(m[0].taxas.tarifa_venda, 78.22, 'mantém as outras taxas');
});

test('rodar de novo não muda nada (e reaplica se o pedido for relido sem a divisão)', () => {
  const pedidos = vendaDividida();
  for (const x of R.ratearFreteML(pedidos)) Object.assign(pedidos.find(p => p.pedido_id === x.pedido_id), x);
  assert.deepEqual(R.ratearFreteML(pedidos), []);
  // pagamento relido devolve o frete inteiro para um pedido: com a marca, reparte de novo
  Object.assign(pedidos[0], { liquido: 334.78, frete: 166.44 }); Object.assign(pedidos[1], { liquido: 501.22, frete: 0 });
  assert.deepEqual(R.ratearFreteML(pedidos).map(x => [x.liquido, x.frete]), [[418, 83.22], [418, 83.22]]);
});

test('carrinho com valores diferentes: proporcional ao valor, centavos fecham', () => {
  const m = R.ratearFreteML([
    { pedido_id: '1', valor_bruto: 131.99, liquido: 110.97, frete: 0, taxas: { pack_id: 9 } },
    { pedido_id: '2', valor_bruto: 276.44, liquido: 239.12, frete: 0, taxas: { pack_id: 9 } },
    { pedido_id: '3', valor_bruto: 496.59, liquido: 350.25, frete: 81.55, taxas: { pack_id: 9 } },
  ]);
  assert.equal(m.length, 3);
  const soma = k => Math.round(m.reduce((s, x) => s + x[k] * 100, 0));
  assert.equal(soma('frete'), 8155);
  assert.equal(soma('liquido'), 11097 + 23912 + 35025);
  assert.deepEqual(m.map(x => x.frete), [11.89, 24.91, 44.75]);
  assert.deepEqual(m.map(x => x.liquido), [99.08, 214.21, 387.05]); // líquido + frete de cada pedido igual a antes
});

test('não mexe quando falta recebimento, quando o ML já separou o frete, ou em pedido sozinho', () => {
  assert.deepEqual(R.ratearFreteML([
    { pedido_id: '1', valor_bruto: 100, liquido: null, frete: null, taxas: { pack_id: 5 } },
    { pedido_id: '2', valor_bruto: 100, liquido: 50, frete: 40, taxas: { pack_id: 5 } },
  ]), []);
  assert.deepEqual(R.ratearFreteML([
    { pedido_id: '1', valor_bruto: 100, liquido: 60, frete: 30, taxas: { pack_id: 6 } },
    { pedido_id: '2', valor_bruto: 300, liquido: 200, frete: 50, taxas: { pack_id: 6 } },
  ]), []);
  assert.deepEqual(R.ratearFreteML([{ pedido_id: '1', valor_bruto: 100, liquido: 50, frete: 40, taxas: { pack_id: 7 } }]), []);
  assert.deepEqual(R.ratearFreteML([
    { pedido_id: '1', valor_bruto: 100, liquido: 87, frete: 0, taxas: { pack_id: 8 } },
    { pedido_id: '2', valor_bruto: 100, liquido: 87, frete: 0, taxas: { pack_id: 8 } },
  ]), [], 'frete grátis para o vendedor');
});

test('candidatos a venda dividida: mesmo segundo com pacotes diferentes, ou marcados pelo ML', () => {
  const c = R.candidatosVendaDividida([
    { pedido_id: 'a', criado_em: '2026-12-07T23:51:04+00:00', taxas: { pack_id: 1 } },
    { pedido_id: 'b', criado_em: '2026-12-07T23:51:04+00:00', taxas: { pack_id: 2 } },
    { pedido_id: 'c', criado_em: '2026-12-07T10:00:00+00:00', taxas: { pack_id: 3 } }, // carrinho comum
    { pedido_id: 'd', criado_em: '2026-12-07T10:00:00+00:00', taxas: { pack_id: 3 } },
    { pedido_id: 'e', criado_em: '2026-12-06T10:00:00+00:00', taxas: { pack_id: 4, ml_dividido: true } },
    { pedido_id: 'f', criado_em: '2026-12-05T10:00:00+00:00', taxas: { pack_id: 5, ml_dividido: true, ml_grupo_frete: '5' } }, // já conferido
  ]);
  assert.deepEqual(c.map(b => b.map(p => p.pedido_id)), [['a', 'b'], ['e']]);
  assert.equal(R.grupoDoPack({ data: { id: 1, orders: [{ id: 'a' }], family_pack_id: 77 } }, 'a', 1), '77');
  assert.equal(R.grupoDoPack({ id: 1, orders: [{ id: 'a' }], family_pack_id: null }, 'a', 1), '1');
  assert.equal(R.grupoDoPack({ id: 1, orders: [{ id: 'x' }], family_pack_id: 77 }, 'a', 1), null, 'pacote de outro pedido');
});

test('pedido lido do ML guarda a marca de venda dividida', () => {
  const l = S.mapearPedidoML('1', { id: 9, date_created: '2026-12-07T23:51:04Z', status: 'paid', total_amount: 579.44, pack_id: 5, tags: ['splitted_order', 'paid'], payments: [{ id: 6 }], order_items: [] });
  assert.equal(l.taxas.ml_dividido, true);
  assert.equal(S.mapearPedidoML('1', { id: 8, date_created: '2026-12-07T23:51:04Z', status: 'paid', total_amount: 10, payments: [{ id: 6 }], order_items: [] }).taxas.ml_dividido, undefined);
});

test('sincronização: confere a venda original no /packs e grava o frete repartido', async () => {
  const gravados = [], paths = [];
  const rows = vendaDividida().map(p => ({ ...p, marketplace: 'ml', conta_id: '3481398214', situacao: 'valido', taxas: { ...p.taxas, ml_grupo_frete: undefined } }));
  global.fetch = async (url, init = {}) => {
    if (url.includes('mcp.tiops.com.br')) {
      const { params: { path, meliUserId } } = JSON.parse(init.body);
      assert.equal(meliUserId, '3481398214'); paths.push(path);
      const id = path.split('/').pop();
      const pedido = rows.find(r => String(r.taxas.pack_id) === id).pedido_id;
      return ok({ data: { id: Number(id), orders: [{ id: Number(pedido) }], family_pack_id: 2000016433736187 } });
    }
    if (init.method === 'POST') { gravados.push(...JSON.parse(init.body)); return ok(null); }
    if (url.includes('/rest/v1/glr_pedidos')) { assert.match(decodeURIComponent(url), /taxas->>pack_id=not\.is\.null/); return ok(rows); }
    return ok([]);
  };
  const n = await S.ratearFretePorVendaML('mock', '3481398214', Math.floor(Date.now() / 1000), Date.now() + 60000);
  assert.equal(n, 2);
  assert.deepEqual(paths.sort(), ['/packs/2000016512864113', '/packs/2000016512864115']);
  assert.deepEqual(gravados.map(g => [g.pedido_id, g.liquido, g.frete, g.taxas.ml_grupo_frete]),
    [['2000020059287996', 418, 83.22, '2000016433736187'], ['2000020059293280', 418, 83.22, '2000016433736187']]);
  assert.ok(gravados.every(g => g.valor_bruto && g.criado_em && g.situacao === 'valido'));
});

test('releitura do pedido mantém a venda original e a marca do rateio', async () => {
  const gravados = [], marca = { grupo: '77', frete_total: 166.44, pedidos: 2 };
  global.fetch = async (url, init = {}) => {
    if (url.includes('mcp.tiops.com.br')) return ok({ results: [{ id: 222, date_created: '2026-10-20T12:00:00Z', status: 'paid', total_amount: 250, pack_id: 5, payments: [{ id: 1 }], order_items: [] }] });
    if (init.method === 'POST') { gravados.push(...JSON.parse(init.body)); return ok(null); }
    if (url.includes('pedido_id=in.(222)')) return ok([{ pedido_id: '222', situacao: 'valido', valor_bruto: '250.00', taxas: { payment_id: 1, ml_grupo_frete: '77', ml_frete_rateado: marca } }]);
    return ok([]);
  };
  await S.gravarPedidosML('mock', '1', '2026-10-20', '2026-10-20', Date.now() + 60000);
  assert.equal(gravados[0].taxas.ml_grupo_frete, '77');
  assert.deepEqual(gravados[0].taxas.ml_frete_rateado, marca);
  assert.equal('frete' in gravados[0], false);
});

test('tela de Vendas (busca direta no ML): carrinho reparte o frete igual à base', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '../js/pages-vendas.js'), 'utf8');
  const fn = src.match(/function ratearFreteCarrinhoML\(lista\) \{[\s\S]*?\n  \}\n/)[0];
  const ratear = new Function(fn + '; return ratearFreteCarrinhoML;')();
  const lista = [
    { packId: '9', valor: 579.44, taxas: { liquido: 334.78, frete: 166.44 } },
    { packId: '9', valor: 579.44, taxas: { liquido: 501.22, frete: 0 } },
    { packId: null, valor: 100, taxas: { liquido: 50, frete: 40 } },
  ];
  ratear(lista);
  assert.deepEqual(lista.map(p => [p.taxas.liquido, p.taxas.frete]), [[418, 83.22], [418, 83.22], [50, 40]]);
});
