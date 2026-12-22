// Telas lendo pedidos da base em vez da Tiops (14/12/2026): loja desconectada não é
// consultada, o portal do cliente e a Conciliação leem os pedidos da base quando ela
// cobre o período, e os arquivos do site ficam guardados no navegador.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');

// Respostas do Supabase por tabela; as consultas encadeadas só devolvem a lista.
function sbFalso(tabelas, consultas = []) {
  return {
    channel: () => ({ on() { return this; }, subscribe() {} }),
    from(t) {
      const q = { t, filtros: [] };
      consultas.push(q);
      const cadeia = { select(c) { q.cols = c; return cadeia; }, eq(k, v) { q.filtros.push([k, v]); return cadeia; },
        in() { return cadeia; }, gte() { return cadeia; }, lt() { return cadeia; }, order() { return cadeia; },
        range() { return Promise.resolve({ data: tabelas[t] || [], error: null }); },
        then(ok, erro) { return Promise.resolve({ data: (tabelas[t] || []).filter(r => q.filtros.every(([k, v]) => r[k] === undefined || r[k] === v)), error: null }).then(ok, erro); } };
      return cadeia;
    },
  };
}
const ESTADO = {
  glr_sync_estado: [
    { recurso: 'pedidos', marketplace: 'shopee', conta_id: '111', cursor: { historico_ate: 1756695600 }, ultimo_sucesso: '2026-12-14T12:00:00Z' },
    { recurso: 'resumo', marketplace: 'shopee', conta_id: '111', cursor: { dias: {} }, ultimo_sucesso: '2026-12-14T12:00:00Z' },
    { recurso: 'pedidos', marketplace: 'shopee', conta_id: '222', cursor: {}, ultimo_sucesso: null, ultimo_erro: "Loja Shopee '222' foi desconectada em 27/11/2026" },
    { recurso: 'resumo', marketplace: 'shopee', conta_id: '222', cursor: { dias: {} }, ultimo_sucesso: '2026-11-27T12:00:00Z' },
    { recurso: 'pedidos', marketplace: 'ml', conta_id: '333', cursor: {}, ultimo_sucesso: null, ultimo_erro: 'Timeout na Tiops' },
  ],
};
function carregar(arquivos, extra = {}) {
  const chamadas = [];
  const ctx = { console, Map, Set, Date, JSON, Promise, Object, Array, String, Number, parseFloat, parseInt, isNaN, Math, Error, RegExp,
    document: { activeElement: null }, CustomEvent: class {}, setTimeout: () => 0, clearTimeout() {},
    localStorage: { getItem: () => null, setItem() {} },
    fetch: async (url, init) => { chamadas.push(JSON.parse(init.body).action); return { status: 200, ok: true, json: async () => ({ data: {} }) }; },
    _sb: sbFalso(ESTADO), ...extra };
  ctx._sb.auth = { getSession: async () => ({ data: { session: { access_token: 't' } } }) };
  ctx.window = ctx; ctx.dispatchEvent = () => {};
  vm.createContext(ctx);
  for (const a of arquivos) vm.runInContext(fs.readFileSync(a, 'utf8') + '\n;globalThis.MarketplaceAPI = typeof MarketplaceAPI !== "undefined" ? MarketplaceAPI : undefined;', ctx);
  return { ctx, chamadas };
}

test('loja desconectada (erro gravado pela sincronização e sem histórico) é reconhecida', async () => {
  const { ctx } = carregar(['js/base-dados.js']);
  assert.equal(ctx.BaseDados.desconectada('222'), false, 'antes de carregar a base não bloqueia nada');
  await ctx.BaseDados.carregar();
  assert.equal(ctx.BaseDados.desconectada('222'), true);
  assert.equal(ctx.BaseDados.desconectada('111'), false, 'loja sincronizando normalmente');
  assert.equal(ctx.BaseDados.desconectada('333'), false, 'erro passageiro não é desconexão');
});

test('as telas não chamam a Tiops para loja desconectada; Integrações ainda pode testar', async () => {
  const { ctx, chamadas } = carregar(['js/base-dados.js', 'js/marketplace-api.js']);
  await ctx.BaseDados.carregar();
  await assert.rejects(ctx.MarketplaceAPI.call('shopee_list_orders', { shopId: '222' }), /desconectada/);
  await assert.rejects(ctx.MarketplaceAPI._callPortal('shopee_get_order_detail', { shopId: 222 }), /desconectada/);
  assert.deepEqual(chamadas, []);
  await ctx.MarketplaceAPI.call('shopee_list_orders', { shopId: '111' });
  assert.deepEqual(chamadas, ['shopee_list_orders']);
  ctx.Router = { currentPage: 'integracoes' };
  vm.runInContext('var Router = window.Router;', ctx);
  await ctx.MarketplaceAPI.call('shopee_list_orders', { shopId: '222' });
  assert.deepEqual(chamadas, ['shopee_list_orders', 'shopee_list_orders']);
});

test('portal: pedido da base sai no mesmo formato da busca pela API', () => {
  const src = fs.readFileSync('js/pages-portal.js', 'utf8');
  const trecho = src.slice(src.indexOf('const PORTAL_THUMBS'), src.indexOf('async function _portalPedidosDaBase'));
  const ctx = { localStorage: { getItem: () => null }, JSON, Date, Number, parseFloat, parseInt, Array, String, Intl };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync('js/pedido-base.js', 'utf8'), ctx);
  vm.runInContext(trecho + '\n;globalThis.conv = _portalPedidoDaBase;', ctx);
  const sh = ctx.conv('shopee', { pedido_id: 'SN1', criado_em: '2026-12-13T01:00:22Z', status_original: 'PROCESSED', situacao: 'valido', valor_bruto: '166.90', liquido: '123.53',
    taxas: { comissao: 21.03, taxaServico: 22.34, liquido: 123.53 }, itens: [{ nome: 'Painel', qtd: 1, preco: 166.9, item_id: 23595154319, variacao_id: '149' }] }, '219', { 's:23595154319': 'https://img/1.jpg' });
  assert.equal(sh.id, 'SN1'); assert.equal(sh.plataforma, 'Shopee'); assert.equal(sh.contaId, '219');
  assert.equal(sh.valor, 166.9); assert.equal(sh.status, 'PROCESSED'); assert.equal(sh.taxas.liquido, 123.53); assert.equal(sh.taxas.comissao, 21.03);
  assert.equal(sh.imagem, 'https://img/1.jpg'); assert.equal(sh.itens[0].shopeeItemId, 23595154319); assert.equal(sh.qtd, 1);
  const pend = ctx.conv('shopee', { pedido_id: 'SN2', criado_em: '2026-12-13T01:00:22Z', status_original: 'READY_TO_SHIP', situacao: 'valido', valor_bruto: 50, liquido: null, taxas: null, itens: [] }, '219', {});
  assert.equal(pend.taxas, null, 'sem o valor a receber da Shopee não inventa líquido');
  const dev = ctx.conv('ml', { pedido_id: '9', criado_em: '2026-12-13T01:00:22Z', status_original: 'paid', situacao: 'devolvido', valor_bruto: 100, liquido: null, frete: 10,
    taxas: { tarifa_venda: 12, payment_id: 55 }, itens: [{ nome: 'Mesa', qtd: 2, preco: 50, item_id: 'MLB1' }] }, '777', {});
  assert.equal(dev.status, 'devolvido'); assert.equal(dev.taxas.liquido, 78, 'sem repasse, a prévia desconta tarifa e frete do vendedor'); assert.equal(dev.taxas.frete, 10); assert.equal(dev.paymentId, 55); assert.equal(dev.qtd, 2);
});

test('portal, Conciliação e Produtos em queda leem a base antes de ir à Tiops', () => {
  const portal = fs.readFileSync('js/pages-portal.js', 'utf8');
  assert.match(portal, /BaseDados\.cobre\(baseInfo\[BaseDados\.chave\(mktBase, idBase\)\], dataFrom\)[\s\S]{0,200}_portalPedidosDaBase/);
  const conc = fs.readFileSync('js/pages-conciliacao.js', 'utf8');
  assert.match(conc, /const completed = daBase \? daBase\.sns : await MarketplaceAPI\.shopeeListOrderSns/);
  assert.match(conc, /for \(let i=0; !daBase && i<completed\.length; i\+=50\)/);
  const an = fs.readFileSync('js/pages-analytics.js', 'utf8');
  assert.match(an, /unidadesPorSemanaDaBase\('shopee', shopId\)\.catch\(\(\) => null\) \|\| await unidadesPorSemanaShopee/);
});

test('arquivos do site com versão ficam guardados no navegador e são conferidos por trás', () => {
  const v = JSON.parse(fs.readFileSync('vercel.json', 'utf8'));
  const h = v.headers.find(x => x.source === '/(js|css)/(.*)');
  assert.ok(h, 'regra de cache para js/css');
  assert.deepEqual(h.has, [{ type: 'query', key: 'v' }], 'só quando o endereço tem ?v= (versão)');
  assert.match(h.headers[0].value, /max-age=0, stale-while-revalidate=\d+/);
});
