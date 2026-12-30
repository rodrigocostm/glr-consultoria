'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const PN = require('../api/_produto-novo');
const PR = require('../api/_promocoes');
const A = require('../api/_executor-agentes');
const R = require('../api/_executor-rodada');
const G = require('../api/_executor-promo-trava');

const DIA = 864e5, agora = Date.now();
const itemShopee = (id, { preco = 87.31, dias = 3, estoque = 20, status = 'NORMAL', modelo = false, atual } = {}) => ({ item_id: Number(id), item_name: `Produto ${id}`, item_status: status, has_model: modelo,
  create_time: Math.floor((agora - dias * DIA) / 1000), has_promotion: true, price_info: [{ current_price: atual ?? preco, original_price: preco }], stock_info_v2: { summary_info: { total_available_stock: estoque } } });

test('tabela da Shopee bate com o Patinete e o desconto para na mínima + 3', () => {
  assert.equal(PN.margemTabela(138.36, 88.99), 7.2);
  assert.deepEqual(PN.descontoEntrada({ preco: 87.31, custo: 45.9, margemMin: 3, descontoMax: 15 }), { desconto: 15, preco: 74.22, m: 12.8 });
  assert.equal(PN.descontoEntrada({ preco: 138.36, custo: 88.99, margemMin: 3, descontoMax: 15 }), null); // margem apertada
  assert.equal(PN.descontoEntrada({ preco: 87.31, custo: 45.9, margemMin: 3, descontoMax: 4 }), null);  // regra abaixo de 5%
  const d = PN.descontoEntrada({ preco: 130.97, custo: 72.99, margemMin: 3, descontoMax: 15 });
  assert.ok(d.desconto >= 5 && d.m >= 6);
});

test('produto novo: ativo, sem variação, até 60 dias, com estoque e menos de 3 vendas', () => {
  assert.equal(PN.ehNovo(itemShopee(1), 0, agora), true);
  assert.equal(PN.ehNovo(itemShopee(1), 2, agora), true);
  assert.equal(PN.ehNovo(itemShopee(1), 3, agora), false);
  assert.equal(PN.ehNovo(itemShopee(1, { dias: 61 }), 0, agora), false);
  assert.equal(PN.ehNovo(itemShopee(1, { estoque: 0 }), 0, agora), false);
  assert.equal(PN.ehNovo(itemShopee(1, { status: 'UNLIST' }), 0, agora), false);
  assert.equal(PN.ehNovo(itemShopee(1, { modelo: true }), 0, agora), false);
});

test('promoções Shopee: produto novo fora do mural ganha desconto de entrada', async () => {
  const lista = { 11: itemShopee(11), 12: itemShopee(12, { preco: 138.36 }), 13: itemShopee(13, { atual: 80 }), 14: itemShopee(14, { dias: 90 }) };
  const mcpCall = async (_k, _a, q) => ({ response: { item_list: q.item_id_list.map(i => lista[i]).filter(Boolean) } });
  const anuncios = new Map([['11', { custo: 45.9, nome: 'Caminhão' }], ['12', { custo: 88.99, nome: 'Patinete' }], ['13', { custo: 45.9, nome: 'Já com desconto' }], ['14', { custo: 45.9, nome: 'Velho' }]]);
  const cur = await PR.calcularPromocoes({ mcpCall, prazo: Date.now() + 5000 }, 'shopee', '254140367', { aliquota: 0, margem_minima: 5, itens: {} }, { margemMin: 3, novos: { anuncios, descontoMax: 15 } });
  assert.equal(cur.itens['11'].novo, true);
  assert.equal(cur.itens['11'].melhor.desconto, 15);
  assert.equal(cur.itens['11'].c, 45.9);
  assert.equal(cur.itens['12'].melhor, null); // sem folga de margem
  assert.equal(cur.itens['13'], undefined);   // já tem desconto de verdade
  assert.equal(cur.itens['14'], undefined);   // mais de 60 dias
  assert.equal(cur.resumo.novos, 2);
});

test('executor: desconto de entrada vira ação com 14 dias, até 5 por loja por dia', () => {
  const promos = {};
  for (let i = 1; i <= 7; i++) promos[i] = { n: `P${i}`, p: 100, novo: true, c: 50, u30: 0, criado: agora - 2 * DIA, melhor: { tipo: 'SHOPEE_DISCOUNT', preco: 90, desconto: 10, m: 7, novo: true } };
  const p = { margem_minima_pct: 3, desconto_max_pct: 15 };
  const acoes = A.promocao({ mkt: 'shopee', conta: '9', dia: '2026-12-29', itens: {}, promos, p });
  assert.equal(acoes.length, 5);
  assert.equal(acoes[0].tipo, 'desconto_entrada');
  assert.deepEqual(acoes[0].payload, { k: 'promo_shopee', desconto: 10, novo: true, dias: 14 });
  assert.match(acoes[0].motivo, /tabela de taxas da Shopee/);
  assert.equal(A.promocao({ mkt: 'shopee', conta: '9', dia: '2026-12-29', itens: {}, promos, p, novosHoje: 4 }).length, 1);
  // margem abaixo da mínima + 3 não entra
  const apertado = { 1: { ...promos[1], melhor: { ...promos[1].melhor, m: 5 } } };
  assert.equal(A.promocao({ mkt: 'shopee', conta: '9', dia: '2026-12-29', itens: {}, promos: apertado, p }).length, 0);
});

test('desconto de entrada não repete no mesmo anúncio por 30 dias', () => {
  const passadas = [{ agente: 'promocao', tipo: 'desconto_entrada', item_id: '1', status: 'executada', criado_em: new Date(agora - 20 * DIA).toISOString() }];
  assert.equal(R.emEspera({ agente: 'promocao', tipo: 'desconto_entrada', item_id: '1' }, passadas, agora), true);
  passadas[0].criado_em = new Date(agora - 31 * DIA).toISOString();
  assert.equal(R.emEspera({ agente: 'promocao', tipo: 'desconto_entrada', item_id: '1' }, passadas, agora), false);
});

test('depois dos 14 dias sem venda vira aviso na Fila; com Ads zerado, sugestão de Ads de validação', () => {
  const entradas = [{ id: 5, item_id: '1', rotulo: 'Caminhão', executado_em: new Date(agora - 15 * DIA).toISOString() }, { id: 6, item_id: '2', rotulo: 'Vendeu', executado_em: new Date(agora - 15 * DIA).toISOString() }, { id: 7, item_id: '3', executado_em: new Date(agora - 5 * DIA).toISOString() }];
  const av = A.novosSemVenda({ mkt: 'shopee', conta: '9', itens: { 2: { u30: 1 } }, entradas, agora });
  assert.equal(av.length, 1);
  assert.equal(av[0].item_id, '1');
  assert.equal(av[0].escalar, true);
  const ads = A.adsValidacao({ cliente: '68', mkt: 'shopee', conta: '9', dia: '2026-12-29', novos: [{ item_id: '1', rotulo: 'Caminhão' }] });
  assert.equal(ads.length, 1);
  assert.equal(ads[0].escalar, true);
  assert.equal(ads[0].payload, undefined);
});

function fixture({ politica = {}, pedidos = [], custo = 45.9, criadoDias = 3 } = {}) {
  const conta = '254140367', id = '58276529689';
  const pol = { cliente_id: '68', ativo: true, dry_run: false, kill_switch: false, agentes: ['promocao'], margem_ideal_pct: 7, margem_minima_pct: 3, desconto_max_pct: 15, ...politica };
  const cliente = { id: 68, nome: 'Encanto 3D' };
  const docs = { glr_produtos: [{ clienteId: '68', custo, custoExtra: 0, anuncios: [{ id, mkt: 'shopee', conta }] }], glr_aliquotas: { [conta]: 0 }, glr_vendas_linhas: [], glr_vendas_custo_catalogo: {}, glr_comissao_contas: { [conta]: false } };
  const storage = { glr_clientes: [cliente], glr_mc_vinculos: { 68: [{ marketplace: 'shopee', param_to_use: { shopId: conta } }] }, glr_executor: { global: { kill: false } } };
  const h = { agora: () => agora, lerStorage: async k => storage[k], sbSelect: async (tab) => tab === 'glr_cliente_politica' ? [structuredClone(pol)] : tab === 'glr_storage' ? Object.entries(docs).map(([chave, dados]) => ({ chave, dados: structuredClone(dados) })) : tab === 'glr_pedidos' ? pedidos : [] };
  const a = { id: 1, cliente_id: '68', marketplace: 'shopee', conta_id: conta, item_id: id, agente: 'promocao', tipo: 'desconto_entrada', payload: { k: 'promo_shopee', desconto: 15, novo: true, dias: 14 }, antes: { valor: 87.31 } };
  const x = { de: 8731, preco: 7422, ids: [null], extra: 0, criado: Math.floor((agora - criadoDias * DIA) / 1000) };
  return { h, a, x };
}

test('trava do produto novo: aceita pela tabela; recusa velho, com 3 vendas ou margem abaixo', async () => {
  const ok = fixture();
  const r = await G.conferirShopeeNovo(ok.h, ok.a, ok.x);
  assert.equal(r[0].estimada, 'tabela');
  assert.ok(r[0].margem >= 6);
  const velho = fixture({ criadoDias: 70 });
  await assert.rejects(G.conferirShopeeNovo(velho.h, velho.a, velho.x), /não é mais produto novo/);
  const vendeu = fixture({ pedidos: [{ pedido_id: 'a', itens: [{ item_id: '58276529689', qtd: 3 }] }] });
  await assert.rejects(G.conferirShopeeNovo(vendeu.h, vendeu.a, vendeu.x), /3 vendas/);
  const caro = fixture({ custo: 60 });
  await assert.rejects(G.conferirShopeeNovo(caro.h, caro.a, caro.x), /abaixo do piso/);
  const piso = fixture({ politica: { margem_minima_pct: 12 } });
  await assert.rejects(G.conferirShopeeNovo(piso.h, piso.a, piso.x), /abaixo do piso de 12%/);
});

test('anúncio em espera não ocupa vaga do dia: as 5 vagas vão para os livres', () => {
  const promos = {};
  for (let i = 1; i <= 8; i++) promos[i] = { n: `P${i}`, p: 100, novo: true, c: 50, u30: 0, criado: agora - 2 * DIA, melhor: { tipo: 'SHOPEE_DISCOUNT', preco: 90, desconto: 10, m: 20 - i, novo: true } };
  const presos = new Set(['1', '2', '3', '4', '5']);
  const acoes = A.promocao({ mkt: 'shopee', conta: '9', dia: '2026-12-30', itens: {}, promos, p: { margem_minima_pct: 3, desconto_max_pct: 15 }, emEspera: id => presos.has(String(id)) });
  assert.deepEqual(acoes.map(a => a.item_id), ['6', '7', '8']);
});
