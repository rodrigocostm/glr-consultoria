// Aplicação em massa na aba Promoções por anúncio (Mercado Livre), de ponta a ponta na tela:
// marcar, escolher a campanha, conferir o que vai e o que fica de fora, enviar um por vez.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const tick = () => new Promise(resolve => setImmediate(resolve));
const esperar = async (cond, n = 400) => { for (let i = 0; i < n && !cond(); i++) await tick(); };

const natal = { id: 'P-NATAL', type: 'DEAL', name: 'Natal', status: 'candidate', min_discounted_price: 60, max_discounted_price: 95, suggested_discounted_price: 90, finish_date: '2026-12-24T00:00:00-03:00' };
const pd = { type: 'PRICE_DISCOUNT', status: 'candidate', min_discounted_price: 50, max_discounted_price: 99, suggested_discounted_price: 85 };
const pix = { id: 'P-MLB18373094', type: 'BANK', name: 'Desconto no Pix', status: 'candidate', sub_type: 'COFINANCED', ref_id: 'CANDIDATE-X', meli_percentage: 1.4, seller_percentage: 12.6, finish_date: '2027-01-01T02:50:00Z' };
const item = (id, extra = {}) => ({ id, titulo: `Produto ${id}`, preco: 100, cat: 'C', tipo: 'gold_special', mercadoEnvios: false, estoque: 10, vendidos: 1, promos: [natal, pd], ...extra });

function montar({ custos, falhar = new Set(), itens } = {}) {
  const nodes = new Map();
  const control = () => ({ innerHTML: '', textContent: '', hidden: true, style: {}, classList: { toggle() {} }, dataset: {} });
  const select = control(); select.value = ''; select.options = []; select.addEventListener = () => {};
  const storage = new Map(Object.entries({ glr_promo_aba: 'auto', glr_aliquotas: '{"10":0}', glr_vendas_custo_catalogo: JSON.stringify(custos) }));
  const enviados = [], avisos = [];
  const noML = {}; // id → promoções depois de aplicar
  let rota;
  const ctx = vm.createContext({
    console, Date, Promise, setTimeout: f => setImmediate(f), Intl,
    Router: { register: (k, f) => { if (k === 'promocoes') rota = f; } },
    document: { getElementById: k => nodes.get(k), querySelectorAll: () => [] },
    localStorage: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, String(v)), removeItem: k => storage.delete(k) },
    GLR: { clientes: [], ctx: {}, nomeConta: () => 'Loja', quandoClientes: () => {}, avisar: (m) => avisos.push(m), confirmar: async () => true },
    glrApiFetch: async (url, init) => {
      const b = JSON.parse(init.body);
      if (b.acao === 'carregar') return { ok: true, json: async () => ({ em: Date.now(), itens: itens || [item('MLB1'), item('MLB2'), item('MLB3'), item('MLB4', { promos: [pd] })] }) };
      if (b.acao === 'item') return { ok: true, json: async () => ({ promos: noML[b.item_id] || [natal, pd] }) };
      return { ok: true, json: async () => ({}) };
    },
    MarketplaceAPI: {
      listAccounts: () => Promise.resolve([{ marketplace: 'ml', external_id: '10', nickname: 'Loja' }]),
      call(k, p) {
        if (k === 'ml_listing_fees') return Promise.resolve({ data: { sale_fee_details: { percentage_fee: 10, fixed_fee: 0 } } });
        if (k === 'glr_ml_aderir_pix') {
          enviados.push({ acao: k, ...p });
          noML[p.item_id] = [{ ...pix, status: 'started' }];
          return Promise.resolve({ results: [{ id: p.item_id }] });
        }
        if (k === 'ml_add_promotion_items') {
          const id = p.items[0].id || p.items[0];
          enviados.push({ id, promotion_id: p.promotion_id, preco: p.items[0].deal_price ?? p.deal_price });
          if (falhar.has(id)) return Promise.resolve({ results: [{ error: 'item not allowed' }] });
          noML[id] = [{ ...natal, status: 'started', price: p.items[0].deal_price }, pd];
          return Promise.resolve({ results: [{}] });
        }
        return Promise.resolve({ data: { results: [] } });
      },
    },
    _sb: { auth: { getSession: async () => ({ data: { session: { user: { id: 'u' } } } }) }, from() { return { select() { return this; }, eq() { return Promise.resolve({ data: [], error: null }); } }; } },
    PromoShopee: { abrir() {} },
    _portalConfig: false,
  });
  ctx.window = ctx;
  for (const f of ['js/promocoes-ml-aplicar.js', 'js/promocoes-ml-lote.js', 'js/pages-promocoes.js']) vm.runInContext(fs.readFileSync(f, 'utf8'), ctx);
  const box = { set innerHTML(str) {
    for (const id of ['promo-root', 'pm-auto', 'pm-agente', 'pm-ml', 'pm-shopee', 'pm-aba-auto', 'pm-aba-camp', 'pm-aba-agente', 'pm-contas-erro', 'promo-body']) nodes.set(id, control());
    nodes.set('promo-sel-conta', select);
  } };
  rota({}, box);
  return { ctx, tela: () => nodes.get('pm-auto').innerHTML, enviados, avisos };
}

test('aplica uma campanha em massa só nos marcados que batem a margem, um por vez, e mostra o resultado', async () => {
  // custo 60: a R$ 90 (Natal) margem = (90 − 9 − 60) ÷ 90 = 23%; custo 80 não bate; MLB3 sem custo
  const t = montar({ custos: { MLB1: 60, MLB2: 80, MLB4: 60 } });
  await esperar(() => /Aplicar em massa/.test(t.tela()));
  assert.match(t.tela(), /marque os anúncios na lista/);
  assert.match(t.tela(), /disabled onclick="window._pmMassaRevisar\(\)"/);
  t.ctx._pmMarcarTodos(true);
  assert.match(t.tela(), /<b style="color:var\(--text-primary\)">4<\/b> anúncio\(s\) marcado/);
  assert.match(t.tela(), /Campanha do ML · Natal \(até 24\/12\) — 3 de 4/);
  t.ctx._pmMassaAlvo('P-NATAL');
  t.ctx._pmMassaRevisar();
  await esperar(() => /Confira antes de enviar/.test(t.tela()));
  const tela = t.tela();
  assert.match(tela, /<b>1<\/b> vão receber/);
  assert.match(tela, /<b>3<\/b> ficam de fora: 1 abaixo da margem · 1 sem custo · 1 sem essa promoção/);
  assert.equal(t.enviados.length, 0, 'nada vai ao ML antes de confirmar');
  t.ctx._pmMassaEnviar();
  await esperar(() => /Resultado da aplicação em massa/.test(t.tela()));
  assert.deepEqual(t.enviados.map(e => [e.id, e.promotion_id, e.preco]), [['MLB1', 'P-NATAL', 90]]);
  assert.match(t.tela(), /<b>1<\/b> aplicados/);
  assert.match(t.tela(), /Aplicado: Campanha ML a R\$\s*90,00/);
});

test('margem antes de Ads desejada: o sistema acha o preço de cada anúncio, e a falha aparece por anúncio', async () => {
  // preço 100, tarifa 10%, sem frete, custo 50: para 30% de margem, 0,9p − 50 = 0,3p → p = R$ 83,34
  const t = montar({ custos: { MLB1: 50, MLB2: 50, MLB3: 50, MLB4: 50 }, falhar: new Set(['MLB2']) });
  await esperar(() => /Aplicar em massa/.test(t.tela()));
  t.ctx._pmMarcarTodos(true);
  t.ctx._pmMassaAlvo('PRICE_DISCOUNT');
  assert.match(t.tela(), /Margem antes de Ads <input class="pm-pct"/);
  assert.doesNotMatch(t.tela(), /Desconto <input/);
  t.ctx._pmMassaMargem('30');
  t.ctx._pmMassaRevisar();
  await esperar(() => /Confira antes de enviar/.test(t.tela()));
  assert.match(t.tela(), /preço de cada anúncio para 30% de margem antes de Ads/);
  assert.match(t.tela(), /<b>4<\/b> vão receber/);
  assert.match(t.tela(), /R\$\s*83,34<\/b> <span class="pm-mut">−17%/);
  assert.match(t.tela(), />30,0%</);
  t.ctx._pmMassaEnviar();
  await esperar(() => /Resultado da aplicação em massa/.test(t.tela()));
  assert.deepEqual(t.enviados.map(e => e.preco), [83.34, 83.34, 83.34, 83.34]);
  assert.match(t.tela(), /<b>1<\/b> falharam/);
  assert.match(t.tela(), /item not allowed/);
});

test('margem que nenhum preço permitido alcança fica de fora; margem abaixo da mínima nem calcula', async () => {
  const t = montar({ custos: { MLB1: 85 } });
  await esperar(() => /Aplicar em massa/.test(t.tela()));
  t.ctx._pmMarcar('MLB1', true);
  t.ctx._pmMassaAlvo('PRICE_DISCOUNT'); t.ctx._pmMassaMargem('20');
  t.ctx._pmMassaRevisar();
  await esperar(() => /Confira antes de enviar/.test(t.tela()));
  assert.match(t.tela(), /<b>0<\/b> vão receber/);
  t.ctx._pmMassaVerFora();
  // no maior preço aceito (R$ 99): (99 − 9,90 − 85) ÷ 99 = 4,1%
  assert.match(t.tela(), /não chega a 20% nem com o menor desconto que o ML aceita \(R\$\s*99,00\): ali a margem é 4,1%/);
  t.ctx._pmMassaMargem('10');
  t.ctx._pmMassaRevisar();
  await esperar(() => t.avisos.length > 0);
  assert.match(t.avisos.at(-1), /abaixo da margem mínima da tela \(15%\)/);
  assert.equal(t.enviados.length, 0);
});

test('Desconto no Pix: margem desconta a parte do vendedor e a adesão vai pela ação do servidor', async () => {
  // preço 100, tarifa 10%, sem frete, custo 50: sem Pix 40%; no Pix o vendedor banca 12,6 → 27,4%
  const t = montar({ custos: { MLB9: 50, MLB8: 80 }, itens: [item('MLB9', { promos: [pix] }), item('MLB8', { promos: [pix] })] });
  await esperar(() => /Aplicar em massa/.test(t.tela()));
  assert.match(t.tela(), /Desconto no Pix — R\$\s*86,00 \(−14%\)/);
  assert.match(t.tela(), /você 12,6% \(R\$\s*12,60 por venda no Pix\)/);
  assert.match(t.tela(), />27,4%/);
  assert.match(t.tela(), /sua parte no Pix R\$\s*12,60/);
  t.ctx._pmMarcarTodos(true);
  t.ctx._pmMassaAlvo('P-MLB18373094');
  assert.doesNotMatch(t.tela(), /placeholder="recomendado"/, 'Pix não aceita %');
  t.ctx._pmMassaRevisar();
  await esperar(() => /Confira antes de enviar/.test(t.tela()));
  assert.match(t.tela(), /<b>1<\/b> vão receber/); // custo 80: (100 − 10 − 80 − 12,6) ÷ 100 = −2,6% fica de fora
  t.ctx._pmMassaEnviar();
  await esperar(() => /Resultado da aplicação em massa/.test(t.tela()));
  assert.deepEqual(t.enviados, [{ acao: 'glr_ml_aderir_pix', meliUserId: '10', item_id: 'MLB9', promotion_id: 'P-MLB18373094' }]);
  assert.match(t.tela(), /Aplicado: Desconto no Pix \(14% no Pix, você paga R\$\s*12,60 por venda no Pix\)/);
});
