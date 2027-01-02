const test = require('node:test');
const assert = require('node:assert');
const Module = require('module'), load = Module._load; // sem node_modules aqui: o SDK não é usado nos testes
Module._load = function (r, ...a) { try { return load.call(this, r, ...a); } catch (e) { if (r === '@anthropic-ai/sdk') return { default: function () {} }; throw e; } };
const A = require('../api/_agente-preco-titulo');
Module._load = load;

const base = { n: 'Armário Suspenso 4 Portas', p: 330, c: 212, rz: 0.724, m: 6.1, u30: 60, u14: 30, e: 182, d: 38, ne: 'ok', st: 'NORMAL' };

test('margem no preço novo segue a conta do agente de margem', () => {
  assert.equal(A.margemNoPreco(base, 330), 6.1);
  assert.ok(A.margemNoPreco(base, 346.5) > 6.1);
});

test('margem abaixo do piso: sobe o necessário, até 10%', () => {
  const d = A.decidirPreco(base, { margemMin: 8 });
  assert.ok(d.pct > 0 && d.pct <= 10);
  assert.ok(d.margemDepois >= 8);
});

test('estoque curto: sobe 5%', () => {
  const d = A.decidirPreco({ ...base, m: 20, e: 10, d: 4 }, { margemMin: 8 });
  assert.equal(d.pct, 5);
});

test('margem folgada, estoque longo e vendas caindo: baixa sem passar do piso + 5', () => {
  const d = A.decidirPreco({ ...base, m: 30, u30: 60, u14: 15, d: 90 }, { margemMin: 8 });
  assert.ok(d.pct < 0);
  assert.ok(d.margemDepois >= 13);
});

test('não mexe: sem custo, zerado, pouca venda ou mudança recente', () => {
  assert.equal(A.decidirPreco({ ...base, c: null }, { margemMin: 8 }), null);
  assert.equal(A.decidirPreco({ ...base, ne: 'zerado' }, { margemMin: 8 }), null);
  assert.equal(A.decidirPreco({ ...base, u30: 1 }, { margemMin: 8 }), null);
  assert.equal(A.decidirPreco(base, { margemMin: 8, ultimaDias: 1 }), null);
  assert.equal(A.decidirPreco({ ...base, m: 20 }, { margemMin: 8 }), null, 'margem ok e sem sinal: não mexe');
});

test('lucro por dia do anúncio pelos pedidos', () => {
  const peds = [{ criado_em: '2026-12-10T15:00:00Z', liquido: 240, itens: [{ item_id: '1', preco: 300, qtd: 1 }] }];
  const r = A.lucroDiaItem(peds, '1', { c: 200, rz: 0.8 }, '2026-12-10', '2026-12-10', 0);
  assert.deepEqual(r, { lucroDia: 40, unDia: 1 });
});

test('título: buscas de maior volume que faltam', () => {
  const kw = [{ keyword: 'armário cozinha', search_volume: 2000000 }, { keyword: 'armario suspenso', search_volume: 30000 }, { keyword: 'armário lavanderia', search_volume: 90000 }, { keyword: 'balcão de cozinha', search_volume: 900000 }];
  const f = A.buscasFaltando('Armário Suspenso Grande 4 Portas', kw);
  assert.deepEqual(f.map(x => x.original), ['armário cozinha', 'armário lavanderia']);
});

test('título: candidatos por conversão baixa ou pouca visita', () => {
  const itens = { 1: { ...base, n: 'A', u30: 2 }, 2: { ...base, n: 'B', u30: 30 }, 3: { ...base, n: 'C', u30: 20 }, 4: { ...base, n: 'D', u30: 1 } };
  const funil = { itens: { 1: { h: { '2026-12-18': 900 } }, 2: { h: { '2026-12-18': 1000 } }, 3: { h: { '2026-12-18': 800 } }, 4: { h: { '2026-12-18': 20 } } } };
  const c = A.candidatosTitulo(itens, funil);
  assert.deepEqual(c.map(x => [x.id, x.porque]), [['1', 'conversao'], ['4', 'visita']]);
});

test('título: valida tamanho, link, caixa alta e repetição', () => {
  assert.equal(A.validarTitulo('Armário de Cozinha Suspenso 4 Portas', 'Armário Suspenso 4 Portas', 120, 'Ideal para cozinha e lavanderia.'), 'Armário de Cozinha Suspenso 4 Portas');
  assert.equal(A.validarTitulo('x'.repeat(130), 'a', 120), null);
  assert.equal(A.validarTitulo('Armário www.loja.com 4 portas', 'a', 120), null);
  assert.equal(A.validarTitulo('ARMÁRIO COZINHA SUSPENSO PORTAS', 'a', 120), null);
  assert.equal(A.validarTitulo('Armário Suspenso 4 Portas', 'armario suspenso 4 portas', 120), null);
});

test('rodada: cliente em "Como hoje" não roda; em simulação registra e não muda nada', async () => {
  const docAtual = { padrao: { modo: 'atual' }, clientes: {} };
  const store = (doc) => ({ glr_executor: doc, glr_clientes: [{ id: 11, nome: 'Zion' }], glr_mc_vinculos: { 11: [{ marketplace: 'shopee', external_id: 's1', param_to_use: { shopId: 's1' } }] }, glr_aliquotas: {} });
  const sinais = { itens: { 9: { ...base, m: 5 } } };
  const mk = (doc, logs) => ({
    lerStorage: async k => store(doc)[k], sbInsert: async (_t, row) => logs.push(row),
    sbSelect: async (tab, qs) => {
      if (tab === 'glr_sync_estado' && qs.includes('recurso=eq.sinais')) return [{ cursor: sinais }];
      if (tab === 'glr_storage' && qs.includes('glr_executor')) return [{ dados: doc }];
      if (tab === 'glr_storage' && qs.includes('glr_mc_vinculos')) return [{ dados: store(doc).glr_mc_vinculos }];
      return [];
    },
    t: async () => { throw new Error('não deveria chamar a conta'); },
  });
  const l1 = [];
  assert.equal((await A.rodada(mk(docAtual, l1))).clientes, 0);
  const l2 = [];
  const r = await A.rodada(mk({ clientes: { 11: { modo: 'simulacao' } } }, l2));
  assert.equal(r.contas[0].preco[0].estado, 'simulado');
  assert.equal(l2.length, 1);
  assert.equal(l2[0].resultado, 'simulado');
  assert.match(l2[0].titulo, /^Simulação Preço: faria preço R\$/);
});

test('título: anúncio sem venda em 30 dias entra depois dos que vendem, o mais visitado primeiro', () => {
  const itens = { a: { ...base, n: 'Patinete', u30: 2, e: 20 } };
  const funil = { itens: { a: { h: { '2027-01-01': 340 } } } };
  const semVenda = [
    { id: 'x', n: 'Piscina Infantil', visitas: 39, vendas: 0 },
    { id: 'y', n: 'Carro Elétrico', visitas: 210, vendas: 0 },
    { id: 'z', n: 'Kit Pendurador', visitas: 3, vendas: 73 }, // já vendeu: não mexe
    { id: 'a', n: 'Patinete', visitas: 340, vendas: 0 },       // já está nos sinais
  ];
  const c = A.candidatosTitulo(itens, funil, { semVenda });
  assert.deepEqual(c.map(x => x.id), ['a', 'y', 'x']);
  assert.equal(c[1].porque, 'conversao');
});

test('título: Haiku sem pensamento e anúncio fora do ar não é tocado', async () => {
  let pedido = null;
  const h = {
    anthropicKey: 'k',
    t: async (acao) => acao === 'shopee_get_items_batch'
      ? { response: { item_list: [{ item_name: 'Patinete Infantil Motor Elétrico Rodas 3 Azul', item_status: 'NORMAL' }] } }
      : { response: { suggested_keyword_list: [{ keyword: 'patinete infantil menino', search_volume: 300 }, { keyword: 'patinete scooter infantil', search_volume: 200 }] } },
    gerarTitulo: async (_k, o) => { pedido = o; return 'Patinete Elétrico Infantil Menino 3 Rodas Motor Azul'; },
  };
  const n = await A.tituloNovo(h, 'shopee', '1', '2', {});
  assert.ok(n && n.novo.startsWith('Patinete Elétrico'));
  assert.ok(pedido.buscas.length >= 2);
  const fora = { ...h, t: async (acao) => acao === 'shopee_get_items_batch' ? { response: { item_list: [{ item_name: 'Cozinha Infantil', item_status: 'UNLIST' }] } } : h.t(acao) };
  assert.equal(await A.tituloNovo(fora, 'shopee', '1', '3', {}), null);
});

test('título: recusa número ou medida que o anúncio não tinha', () => {
  const antigo = 'Carro Infantil Eletrico 6V Mini Copiloto Esportivo Azul';
  assert.equal(A.validarTitulo('Carro Elétrico Infantil 12v 2 Lugares Menino Azul', antigo, 120), null);
  assert.ok(A.validarTitulo('Carro Elétrico Infantil Menino 6V Mini Esportivo Azul', antigo, 120));
});

test('título: confere de novo quando a Shopee demora a mostrar o título novo', async () => {
  A.aplicarMudanca.esperaMs = 1;
  let leituras = 0;
  const t = async (acao) => {
    if (acao === 'shopee_update_item') return { response: {} };
    leituras++;
    return { response: { item_list: [{ item_name: leituras < 3 ? 'Antigo' : 'Novo Título do Patinete', item_status: 'NORMAL' }] } };
  };
  const r = await A.aplicarMudanca(t, 'shopee', '1', '2', { acao: 'anuncio', para: 'Novo Título do Patinete' });
  assert.deepEqual(r, { ok: true });
  assert.equal(leituras, 3);
  delete A.aplicarMudanca.esperaMs;
});

test('título: recusa característica que o anúncio não tem e título todo em minúscula', () => {
  const antigo = 'Buffet Nilo 2 Portas Aparador Balcão Cantinho Do Café';
  const texto = 'Buffet Nilo 2 portas, tampo em MDF. Pode ser usado como aparador de sala ou balcão para cantinho do café.';
  assert.equal(A.validarTitulo('Buffet Nilo 2 Portas Aparador de Sala Balcão Cantinho do Café Buffet com Gaveta', antigo, 120, texto), null);
  assert.equal(A.validarTitulo('buffet nilo 2 portas aparador de sala balcão cantinho do café', antigo, 120, texto), null);
  assert.ok(A.validarTitulo('Buffet Nilo 2 Portas Aparador de Sala Balcão Cantinho do Café', antigo, 120, texto));
  assert.ok(A.validarTitulo('Patinete Infantil Elétrico 3 Rodas Azul Menino Menina', 'Patinete Infantil Motor Elétrico Rodas 3 Azul', 120, ''));
});
