'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const R = require('../api/_executor-regras');

const pol = {
  ativo: true, dry_run: true, kill_switch: false, agente_preco: true, agente_promo: true, agente_ads_shopee: true,
  agente_ads_ml: true, agente_anuncio: true, agente_sac: true, agente_estoque: true, agente_concorrencia: true,
  agente_campanha: true, agente_mix: true, agente_expansao: true, agente_reputacao: true, agente_fotos: true,
  agente_financeiro: true, agente_orquestrador: true, margem_minima_pct: 8, max_variacao_preco_acao_pct: 8,
  max_variacao_preco_dia_pct: 15, max_desconto_promo_pct: 15, max_variacao_ads_dia_pct: 20, max_acoes_dia: 25,
  max_edicoes_anuncio_dia: 8, max_respostas_sac_dia: 30, max_pausas_estoque_dia: 15, max_anuncios_novos_dia: 2,
  max_deslistar_dia: 2, max_reembolso_auto: 0,
};
const item = { n: 'Mesa', p: 100, c: 40, rz: 0.8, m: 5, vt: 0, u30: 4, e: 3, d: 20, ne: 'ok' };

test('sem custo e com margem boa não vira ação de preço', () => {
  assert.equal(R.proporPrecos({ itens: { A: { ...item, c: null, m: null, rz: 0.8 } }, custos: {}, politica: pol, mkt: 'ml', conta: '9', dia: '2026-12-16' }).length, 0);
  assert.equal(R.proporPrecos({ itens: { A: { ...item, m: 12 } }, custos: {}, politica: pol, mkt: 'ml', conta: '9', dia: '2026-12-16' }).length, 0);
  const [a] = R.proporPrecos({ itens: { A: item }, custos: {}, politica: pol, mkt: 'shopee', conta: '9', dia: '2026-12-16' });
  assert.equal(a.agente, 'preco');
  assert.ok(a.depois.preco <= 108.01);
  assert.equal(a.payload.acao, 'shopee_update_price');
  assert.equal(R.classificar(pol, a), 'dry_run');
  assert.equal(R.classificar({ ...pol, dry_run: false }, a), 'pendente');
  assert.equal(R.classificar({ ...pol, kill_switch: true, dry_run: false }, a), 'bloqueada');
  assert.equal(R.classificar({ ...pol, agente_preco: false }, a), 'bloqueada');
});

test('promo e campanha separam desconto próprio de campanha oficial e respeitam o teto', () => {
  const cursor = { itens: {
    A: { n: 'A', p: 100, melhor: { tipo: 'PRICE_DISCOUNT', rot: 'Desconto', preco: 90, desconto: 10, m: 12 } },
    B: { n: 'B', p: 100, melhor: { tipo: 'SMART', id: 'P', ref: 'R', rot: 'Campanha', preco: 80, desconto: 20, m: 12 } },
    C: { n: 'C', p: 100, melhor: { tipo: 'SHOPEE_DISCOUNT', rot: 'Loja', preco: 90, desconto: 10, m: 4 } },
  } };
  const sinais = { itens: { A: { c: 30, vt: 0 }, B: { c: 20, vt: 0 }, C: { c: 10, vt: 0 } } };
  const r = R.proporOfertas({ cursor, sinais, custos: {}, politica: pol, mkt: 'ml', conta: '9', dia: '2026-12-16' });
  assert.deepEqual(r.promo.map(x => x.item_id), ['A']);
  assert.equal(r.campanha.length, 0);
  const folgado = R.proporOfertas({ cursor, sinais, custos: {}, politica: { ...pol, max_desconto_promo_pct: 25 }, mkt: 'ml', conta: '9', dia: '2026-12-16' });
  assert.equal(folgado.campanha[0].payload.acao, 'ml_add_promotion_items');
});

test('buy box só entra na fila de preço se a margem mínima sobreviver', () => {
  const lista = [
    { item_id: 'MLB1', titulo: 'Mesa', cabe: true, promo: false, tem_variacao: false, preco: 100, preco_ganhar: 95, margem_nova: 10, custo: 40, margem: 18 },
    { item_id: 'MLB2', titulo: 'Cadeira', cabe: true, preco: 100, preco_ganhar: 70, margem_nova: 9, custo: 40 },
    { item_id: 'MLB3', titulo: 'Sem custo', cabe: true, preco: 100, preco_ganhar: 96, margem_nova: 10, custo: null },
  ];
  const out = R.proporConcorrencia({ lista, custos: {}, politica: pol, conta: '9', dia: '2026-12-16' });
  assert.deepEqual(out.map(x => x.item_id), ['MLB1']);
  assert.equal(out[0].payload.params.price, 95);
  assert.equal(out[0].rollback.params.price, 100);
});

test('anúncio recusa preço e estoque e não aceita palavra nova', () => {
  assert.equal(R.validarAnuncio({ acao: 'update_item', params: { meliUserId: '1', item_id: 'MLB1', title: 'Mesa de centro' } }), null);
  assert.match(R.validarAnuncio({ acao: 'update_item', params: { meliUserId: '1', item_id: 'MLB1', title: 'Mesa', price: 10 } }), /preço/);
  assert.equal(R.tituloSeguro('Mesa de centro branca', 'Mesa branca de centro', 'feita em MDF', 60), 'Mesa branca de centro');
  assert.equal(R.tituloSeguro('Mesa de centro', 'Mesa de centro com frete grátis', 'MDF', 60), null);
});

test('SAC escala assunto sensível e estoque pausa zerado sem comprar sozinho', () => {
  assert.equal(R.triagemSac('quero o reembolso').acao, 'escalar');
  assert.equal(R.proporSac({ conta: '9', ref: 'q1', pergunta: 'qual a cor?', acaoIa: 'responder', texto: 'É branca.', envio: { question_id: '1' } }, pol).payload.acao, 'ml_answer_question');
  assert.equal(R.proporSac({ conta: '9', ref: 'q2', pergunta: 'quero devolver' }, pol).sem_api, true);
  const est = R.proporEstoque({ itens: { A: { ...item, e: 0, ne: 'zerado' }, B: { ...item, e: 2, d: 3, ne: 'critico' } }, politica: pol, mkt: 'ml', conta: '9', dia: '2026-12-16', pausados: new Set() });
  assert.equal(est.find(x => x.item_id === 'A').payload.acao, 'pause_item');
  assert.equal(est.find(x => x.item_id === 'B').tipo, 'comprar');
  assert.equal(est.find(x => x.item_id === 'B').sem_api, true);
});

test('mix, expansão, reputação, foto e repasse não passam do que a API permite', () => {
  const mix = R.proporMix([{ classe: 'C', tend: 'parou', item_id: '1', conta_id: '9', nome: 'Parou' }, { classe: 'A', tend: 'alta_forte', item_id: '2', conta_id: '9', nome: 'Sobe' }], pol, 'tiktok', '2026-12-16');
  assert.equal(mix.find(x => x.item_id === '1').sem_api, true);
  assert.equal(mix.find(x => x.item_id === '2').tipo, 'escalar');
  const exp = R.proporExpansao([{ alvo: 'tiktok', temConta: true, nome: 'Mesa', unid_est: 3, fonte: { item_id: '1', conta: '9', preco: 10 } }], pol);
  assert.equal(exp.length, 1);
  assert.equal(exp[0].sem_api, true);
  const rep = R.proporReputacao({ alertas: [{ t: 'devolucao', chave: 'dev:1', valor: 40, produto: 'Mesa' }] }, pol, 'shopee', '9');
  assert.match(rep[0].motivo, /reembolso automático/);
  const foto = R.proporFotos({ A: { n: 'Mesa', pend: ['Adicionar fotos'] } }, pol, 'ml', '9');
  assert.equal(foto[0].sem_api, true);
  const fin = R.proporFinanceiro([
    { pedido_id: '1', marketplace: 'ml', conta_id: '9', valor_bruto: 100, liquido: 80, criado_em: new Date().toISOString() },
    { pedido_id: '2', marketplace: 'ml', conta_id: '9', valor_bruto: 100, liquido: 140, criado_em: new Date().toISOString() },
  ], pol, '2026-12-16');
  assert.deepEqual(fin.map(x => x.rotulo), ['2']);
});

test('espelho do ADS Shopee guarda o desfazer e o resumo não é uma ação de marketplace', () => {
  const row = R.espelhoShopee({ conta: '9', clienteId: '11', clienteNome: 'Zion', titulo: 'Orçamento ajustado — Campanha A', dados: { campaign_id: 5, budget_de: 20, budget_para: 24 }, dia: '2026-12-16' });
  assert.equal(row.forcarStatus, 'executada');
  assert.equal(row.rollback.params.budget, 20);
  assert.match(R.textoResumo([{ status: 'dry_run', tipo: 'ajustar_preco' }, { status: 'executada', tipo: 'resumo' }], '2026-12-16'), /simulação/);
  assert.equal(R.deveRodar('ads_ml', 8, false), false);
  assert.equal(R.deveRodar('estoque', 3, true), true);
  assert.equal(R.deveRodar('resumo', 18, false), true);
});

test('ROI e planilha de custo ignoram linha sem referência', () => {
  const roi = R.calcularRoi({ baseline: { vendas: 100, gasto_ads: 10, gmv_ads: 40 }, atual: { vendas: 150, gasto_ads: 10, gmv_ads: 50, margem: null, cobertura: 0 }, ia: { entrada: 1_000_000, saida: 0 } });
  assert.equal(roi.vendas_var_pct, 50);
  assert.equal(roi.roas_atual, 5);
  assert.equal(roi.ia_usd_estimado, 3);
  assert.deepEqual(R.normalizarCustos([{ sku: 'A', custo: 10 }, { sku: 'A', custo: 12 }, { titulo: 'sem id', custo: 5 }, { item_id: 'MLB1', custo: -1 }]).map(x => x.sku), ['A']);
});

test('patch da política não aceita outro cliente nem limite absurdo', () => {
  assert.equal(R.validarPatch({ dry_run: false, margem_minima_pct: 10 }).ok, true);
  assert.equal(R.validarPatch({ max_desconto_promo_pct: 90 }).ok, false);
  assert.equal(R.validarPatch({ cliente_id: '99' }).ok, false);
  assert.equal(R.validarPatch({ agente_preco: true, piloto_inicio: '2026-12-01' }).patch.piloto_inicio, '2026-12-01');
});

test('a migration só cria estrutura nova e o seed é a Zion em dry-run', () => {
  const sql = fs.readFileSync(path.join(__dirname, '../supabase-executor-zion.sql'), 'utf8');
  assert.doesNotMatch(sql, /drop table|alter table public\.glr_(?!cliente_politica|acao_fila|sku_custo|executor_rodada)/i);
  assert.match(sql, /c->>'nome' = 'Zion'/);
  assert.match(sql, /dry_run, kill_switch/);
  assert.match(sql, /true, true, false/);
  assert.doesNotMatch(sql, /meta_ads|google_ads|tiktok_ads|agente_ads_meta|agente_ads_google/i);
  assert.match(sql, /for update skip locked/);
});

test('o painel deixa de ser o escritório decorativo e expõe os controles', () => {
  const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
  const pagina = fs.readFileSync(path.join(__dirname, '../js/pages-escritorio.js'), 'utf8');
  assert.doesNotMatch(html, /office-scene/);
  assert.doesNotMatch(pagina, /GLROfficeScene|esc-boneco/);
  for (const t of ['Dry-run', 'Ao vivo', 'Desfazer', 'Aprovar', 'Rejeitar', 'ROI']) assert.match(pagina, new RegExp(t));
});
