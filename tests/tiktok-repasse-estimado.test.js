const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const { estimativasTikTok } = require('../api/_tiktok-taxas');

// Formato da TikTok (/finance/202507/orders/unsettled), valores de um pedido real de dez/2026
const pedido = { type: 'ORDER', order_id: '587901585830872702', est_revenue_amount: '62.9', est_fee_tax_amount: '-18.26', est_shipping_cost_amount: '-6.1',
  est_settlement_amount: '38.54', estimated_settlement: '1798918850',
  fee_tax_breakdown: { fee: { platform_commission_amount: '-3.77', affiliate_commission_amount: '-4.72', sfp_service_fee_amount: '-3.77' } } };
const soFrete = { type: 'ORDER', order_id: '587734209449920146', est_revenue_amount: '0', est_fee_tax_amount: '0', est_shipping_cost_amount: '40', est_settlement_amount: '40' };

test('estimativa da TikTok por pedido: repasse, taxas, frete e data prevista', () => {
  const m = estimativasTikTok([pedido, soFrete], '2027-01-01T22:00:00.000Z');
  const e = m.get('587901585830872702');
  assert.equal(e.liquido, 38.54);
  assert.equal(e.receita, 62.9);
  assert.equal(e.taxas, 18.26);
  assert.equal(e.frete, 6.1);
  assert.equal(e.comissao, 3.77);
  assert.equal(e.afiliado, 4.72);
  assert.equal(e.servico, 3.77);
  assert.equal(e.previsto_em, new Date(1798918850000).toISOString());
  // só incentivo de frete (sem receita) não vira estimativa de pedido
  assert.equal(m.has('587734209449920146'), false);
});

test('linhas do mesmo pedido somam; outros tipos ficam de fora', () => {
  const m = estimativasTikTok([pedido, { ...pedido, est_settlement_amount: '-5', est_revenue_amount: '0', est_fee_tax_amount: '0', est_shipping_cost_amount: '-5' }, { ...pedido, type: 'ADJUSTMENT', order_id: 'x' }]);
  assert.equal(m.get('587901585830872702').liquido, 33.54);
  assert.equal(m.has('x'), false);
});

test('telas usam o repasse estimado pela TikTok antes da tabela', () => {
  const ctx = { window: {}, console };
  for (const file of ['base-dados', 'pedido-base', 'margem-lucro']) vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../js/' + file + '.js'), 'utf8'), ctx);
  ctx.window.BaseDados.custoProdutosPedido = () => 20;
  const taxas = { repasse_estimado: { liquido: 38.54, receita: 62.9 } };
  assert.equal(ctx.window.BaseDados.repasseEstimadoTikTok(taxas), 38.54);
  assert.equal(ctx.window.BaseDados.repasseEstimadoTikTok({ repasse_estimado: { liquido: 40, receita: 0 } }), null);
  const linha = { pedido_id: 'p', valor_bruto: 57.9, valor_itens: 62.9, liquido: null, situacao: 'valido', criado_em: '2026-12-21', itens: [{ nome: 'x', qtd: 1, preco: 62.9 }], taxas };
  const p = ctx.window.GLRPedidoBase.mapear('tiktok', linha, 'loja');
  assert.equal(p.repasseEstimado, 38.54);
  assert.equal(p.taxasPendente, true); // ainda não é o acerto real
  const r = ctx.window.GLR_Margem.calcularLucroPedido(p, {});
  assert.equal(r.liquido, 38.54);
  // com acerto real, a estimativa não vale mais
  const acertado = ctx.window.GLRPedidoBase.mapear('tiktok', { ...linha, liquido: 41, taxas: { versao_tiktok: 3 } }, 'loja');
  assert.equal(acertado.repasseEstimado, null);
  assert.equal(ctx.window.GLR_Margem.calcularLucroPedido(acertado, {}).liquido, 41);
});

test('servidor: lê os não acertados 1x/hora e grava só em pedido sem acerto; tira estimativa de quem saiu da lista', async () => {
  process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || 'mock'; process.env.MCP_API_KEY = process.env.MCP_API_KEY || 'mock';
  // sem node_modules (como na máquina de testes): pacote externo que não existir vira um stub vazio
  const Module = require('node:module'), resolver = Module._resolveFilename;
  Module._resolveFilename = function (req, ...r) {
    try { return resolver.call(this, req, ...r); }
    catch (e) {
      if (req.startsWith('.') || req.startsWith('/')) throw e;
      const id = 'stub:' + req;
      require.cache[id] = require.cache[id] || { id, filename: id, loaded: true, exports: { waitUntil: () => {} } };
      return id;
    }
  };
  let S;
  try { ({ _teste: S } = require('../api/sync-dados')); } finally { Module._resolveFilename = resolver; }
  const orig = global.fetch;
  const ok = d => ({ ok: true, status: 200, json: async () => d, text: async () => JSON.stringify(d) });
  const chamadas = [], gravados = [];
  global.fetch = async (url, init = {}) => {
    if (url.includes('mcp.tiops.com.br')) {
      const b = JSON.parse(init.body); chamadas.push(b);
      return ok(b.params.query.page_token ? { transactions: [soFrete] } : { transactions: [pedido], next_page_token: 'p2' });
    }
    if ((init.method || 'GET') === 'GET') return ok([
      { marketplace: 'tiktok', conta_id: 'loja', pedido_id: '587901585830872702', criado_em: '2026-12-21T13:42:58Z', situacao: 'valido', valor_bruto: 57.9, taxas: null },
      { marketplace: 'tiktok', conta_id: 'loja', pedido_id: 'velho', criado_em: '2026-12-01T13:42:58Z', situacao: 'valido', valor_bruto: 10, taxas: { repasse_estimado: { liquido: 8, receita: 10 } } },
      { marketplace: 'tiktok', conta_id: 'loja', pedido_id: 'sem', criado_em: '2026-12-02T13:42:58Z', situacao: 'valido', valor_bruto: 10, taxas: null },
    ]);
    gravados.push(...JSON.parse(init.body)); return ok(null);
  };
  try {
    const cursor = {};
    const n = await S.estimarRepassesTikTok('k', 'loja', Math.floor(Date.now() / 1000), Date.now() + 60000, cursor);
    assert.equal(n, 2);
    assert.equal(chamadas.length, 2); // 2 páginas
    assert.equal(chamadas[0].action, 'tiktok_raw');
    assert.equal(chamadas[0].params.path, '/finance/202507/orders/unsettled');
    assert.equal(gravados.find(g => g.pedido_id === '587901585830872702').taxas.repasse_estimado.liquido, 38.54);
    assert.equal(gravados.find(g => g.pedido_id === 'velho').taxas, null);
    assert.equal(gravados.some(g => g.pedido_id === 'sem'), false);
    assert.ok(gravados.every(g => !('liquido' in g)), 'líquido continua vazio até o acerto');
    // dentro da mesma hora não lê de novo
    assert.equal(await S.estimarRepassesTikTok('k', 'loja', Math.floor(Date.now() / 1000), Date.now() + 60000, cursor), null);
    assert.equal(chamadas.length, 2);
  } finally { global.fetch = orig; }
});
