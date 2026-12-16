const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const P = require('../api/_piloto-lucro');

test('sem config o piloto não liga nada', () => {
  assert.strictEqual(P.configCliente(null, '11'), null);
  assert.strictEqual(P.configCliente({ clientes: { 11: {} } }, '12'), null);
  const c = P.configCliente({ clientes: { 11: { meta_lucro: 9400 } } }, '11');
  for (const e of ['medicao', 'ads', 'preco', 'promocoes', 'estoque', 'relatorio']) assert.strictEqual(P.etapaLigada(c, e), false);
  assert.strictEqual(c.carencia_dias, 3);
  assert.strictEqual(P.janelaMedicao(c), 3);
  assert.strictEqual(P.janelaMedicao({ carencia_dias: 5 }), 5);
});

test('margem por produto: líquido rateado, custo do catálogo e imposto da conta', () => {
  const pedidos = [
    { liquido: 140, itens: [{ item_id: 1, nome: 'A', qtd: 1, preco: 200 }] },
    { liquido: 70, itens: [{ item_id: 2, variacao_id: 9, nome: 'B', qtd: 1, preco: 50 }, { item_id: 1, nome: 'A', qtd: 1, preco: 50 }] },
    { liquido: 30, itens: [{ item_id: 3, nome: 'C', qtd: 1, preco: 40 }] },
  ];
  const m = P.margemProdutos(pedidos, { 1: 100, '2:9': 20 }, 2);
  // A: liq 140 + 35 = 175; custo 200; imposto 2% de 250 = 5 → lucro -30 → margem -12%
  assert.strictEqual(Math.round(m.porItem['1'].margem * 1000) / 1000, -0.12);
  // B: liq 35, custo 20, imposto 1 → 14 / 50
  assert.strictEqual(Math.round(m.porItem['2'].margem * 100) / 100, 0.28);
  assert.strictEqual(m.porItem['3'].margem, null);
  assert.deepStrictEqual(m.semCusto.map(x => x.item_id), ['3']);
  assert.strictEqual(m.loja.bruto, 340);
});

test('valor de uma mudança em R$: exemplo real da Sapateira (07/12)', () => {
  const med = { antes: { vendasDia: 2641.3, gastoDia: 133.7 }, depois: { vendasDia: 1971.6, gastoDia: 157.1 } };
  assert.strictEqual(P.valorMudanca(med, 0.112, 1), Math.round(((1971.6 * 0.112 - 157.1) - (2641.3 * 0.112 - 133.7)) * 7 * 100) / 100);
  // loja caiu 3,5% entre as semanas: a perda atribuída diminui
  assert.ok(P.valorMudanca(med, 0.112, 0.965) > P.valorMudanca(med, 0.112, 1));
  assert.ok(P.valorMudanca(med, 0.112, 0.965) < 0);
  assert.strictEqual(P.valorMudanca({ antes: null, depois: {} }, 0.1), null);
});

test('fator da loja compara as semanas antes e depois do dia aplicado', () => {
  const dias = {};
  for (let d = 1; d <= 14; d++) dias[`2026-12-${String(d).padStart(2, '0')}`] = { faturamento: d <= 7 ? 100 : 90 };
  dias['2026-12-15'] = { faturamento: 90 };
  assert.strictEqual(Math.round(P.fatorLoja(dias, '2026-12-08') * 100) / 100, 0.9);
});

test('placar e modo: saldo negativo faz o agente só avisar; aprovadas positivas religam', () => {
  const agora = Date.parse('2026-12-16T10:00:00Z');
  const em = d => new Date(agora - d * 864e5).toISOString();
  const neg = P.placar([{ lucro: -500, medido_em: em(1) }, { lucro: 200, medido_em: em(2) }, { lucro: -100, medido_em: em(3) }, { lucro: 999, medido_em: em(20) }], agora);
  assert.deepStrictEqual(neg, { n: 3, ganhou: 1, perdeu: 2, saldo: -400 });
  assert.strictEqual(P.modoAgente(neg, { n: 0, saldo: 0 }, 'executa'), 'avisa');
  assert.strictEqual(P.modoAgente({ n: 2, saldo: -900 }, { n: 0, saldo: 0 }, 'executa'), 'executa');
  assert.strictEqual(P.modoAgente(neg, { n: 3, saldo: 50 }, 'avisa'), 'executa');
  assert.strictEqual(P.modoAgente(neg, { n: 3, saldo: -1 }, 'avisa'), 'avisa');
});

test('travas do ADS: só avisa, carência de 3 dias, subida máxima de 20%, pausa sempre passa', () => {
  const cfg = P.configCliente({ clientes: { 11: { etapas: { ads: true } } } }, '11');
  const agora = Date.now();
  assert.strictEqual(P.travaAds({ cfg, modo: 'avisa', tipo: 'roas', de: 10, para: 12 }).ok, false);
  assert.strictEqual(P.travaAds({ cfg, modo: 'avisa', tipo: 'pausar' }).ok, true);
  const car = P.travaAds({ cfg, modo: 'executa', tipo: 'roas', de: 10, para: 12, ultimaMudancaMs: agora - 2 * 864e5, agoraMs: agora });
  assert.strictEqual(car.ok, false); assert.match(car.motivo, /menos de 3 dias; próxima mudança em 1 dia/);
  assert.strictEqual(P.travaAds({ cfg, modo: 'executa', tipo: 'roas', de: 10, para: 12, ultimaMudancaMs: agora - 3.1 * 864e5, agoraMs: agora }).ok, true);
  assert.deepStrictEqual(P.travaAds({ cfg, modo: 'executa', tipo: 'orcamento', de: 100, para: 150 }).valor, 120);
  assert.strictEqual(P.travaAds({ cfg, modo: 'executa', tipo: 'orcamento', de: 100, para: 80 }).valor, 80);
});

test('resumo do cliente: lucro do mês, projeção e medições antigas valorizadas em R$', () => {
  const cfg = P.configCliente({ clientes: { 11: { meta_lucro: 9400, etapas: { medicao: true, ads: true } } } }, '11');
  const pedidosPorConta = { s1: [{ liquido: 70, itens: [{ item_id: 'x', nome: 'X', qtd: 1, preco: 100 }] }] };
  const logs = [{ conta_id: 's1', titulo: 'Orçamento ajustado — X', dados: { medicao: { aplicado_dia: '2026-12-07', medido_em: new Date().toISOString(), antes: { vendasDia: 100, gastoDia: 5 }, depois: { vendasDia: 50, gastoDia: 10 } } } }];
  const r = P.resumoCliente({ cfg, pedidosPorConta, catalogo: { x: 50 }, aliquotas: { s1: 0 }, adsMes: 5, logs, diaDoMes: 15, diasNoMes: 31 });
  assert.strictEqual(r.margem_loja, 0.2); assert.strictEqual(r.lucro, 15); assert.strictEqual(r.lucro_projetado, 31);
  assert.strictEqual(r.agentes.ads.sozinho_14d.n, 1);
  assert.strictEqual(r.agentes.ads.sozinho_14d.saldo, -105); // (50×0,2−10 − (100×0,2−5)) × 7
  assert.strictEqual(r.agentes.ads.modo, 'executa'); // menos de 3 medidas ainda não desliga
});

test('cron: no piloto a medição usa a janela do cliente (3 × 3 dias)', () => {
  const src = fs.readFileSync(path.join(__dirname, '../api/agente-cron.js'), 'utf8');
  assert.match(src, /const J = pil\?\.medicao \? pilotoLucro\.janelaMedicao\(pil\.cfg\) : 7;/);
  assert.match(src, /start_date: ddmm\(isoMenos\(ap, J\)\), end_date: ddmm\(isoMenos\(ap, -J\)\)/);
  assert.match(src, /medicaoAds\.metricas\(soma\.a\.g, soma\.a\.v, J\)/);
});

test('cron: travas do piloto ficam antes de executar na Shopee e a rodada completa atualiza o piloto', () => {
  const src = fs.readFileSync(path.join(__dirname, '../api/agente-cron.js'), 'utf8');
  const orc = src.indexOf('async function executarOrcamento(');
  assert.ok(src.indexOf("travaPiloto(campaignId, nome, 'orcamento'", orc) > orc && src.indexOf("travaPiloto(campaignId, nome, 'orcamento'", orc) < src.indexOf("'shopee_ads_edit_campaign'", orc));
  const roas = src.indexOf('async function executarRoasTarget(');
  assert.ok(src.indexOf("travaPiloto(campaignId, nome, 'roas'", roas) < src.indexOf("'shopee_ads_roi_target'", roas));
  assert.match(src, /pilotoLucro\.travaAds\(\{ cfg: pilA\.cfg/);
  assert.match(src, /then\(\(\) => atualizarPilotoLucro\(\)/);
});

test('só avisando: aprovações de antes não religam no dia seguinte, e o piloto começa só avisando', () => {
  const cfg = P.configCliente({ clientes: { 11: { etapas: { medicao: true, ads: true }, modo_inicial: 'avisa' } } }, '11');
  const agora = Date.parse('2026-12-17T10:00:00Z');
  const medida = (titulo, lucro, dia) => ({ conta_id: 's1', titulo, dados: { medicao: { lucro, medido_em: `2026-12-${dia}T10:00:00Z` } } });
  const logs = [
    medida('Orçamento ajustado — A', -300, '12'), medida('Orçamento ajustado — B', -200, '13'), medida('Orçamento ajustado — C', -100, '14'),
    medida('Aprovado manualmente — D', 400, '12'), medida('Aprovado manualmente — E', 300, '13'), medida('Aprovado manualmente — F', 200, '14'),
  ];
  const base = { cfg, pedidosPorConta: {}, catalogo: {}, aliquotas: {}, adsMes: 0, logs, agoraMs: agora, diaDoMes: 16, diasNoMes: 31 };
  // dia 1: começa só avisando (modo inicial), as aprovações antigas não contam
  const d1 = P.resumoCliente({ ...base, modoAnterior: cfg.modo_inicial });
  assert.strictEqual(d1.agentes.ads.modo, 'avisa');
  assert.strictEqual(d1.agentes.ads.avisa_desde, new Date(agora).toISOString());
  assert.strictEqual(d1.agentes.ads.aprovadas_14d.n, 0);
  // dia 2: continua avisando e guarda a mesma data
  const d2 = P.resumoCliente({ ...base, agoraMs: agora + 864e5, modoAnterior: 'avisa', avisaDesde: d1.agentes.ads.avisa_desde });
  assert.strictEqual(d2.agentes.ads.modo, 'avisa'); assert.strictEqual(d2.agentes.ads.avisa_desde, d1.agentes.ads.avisa_desde);
  // 3 aprovações medidas depois de passar a avisar, com lucro: volta a executar
  const novas = [medida('Aprovado manualmente — G', 100, '18'), medida('Aprovado manualmente — H', 100, '19'), medida('Aprovado manualmente — I', 100, '20')];
  const d5 = P.resumoCliente({ ...base, logs: [...logs, ...novas], agoraMs: Date.parse('2026-12-20T12:00:00Z'), modoAnterior: 'avisa', avisaDesde: d1.agentes.ads.avisa_desde });
  assert.strictEqual(d5.agentes.ads.modo, 'executa'); assert.strictEqual(d5.agentes.ads.avisa_desde, null);
});

test('cron: sem estado ainda, o piloto usa o modo inicial da config', () => {
  const src = fs.readFileSync(path.join(__dirname, '../api/agente-cron.js'), 'utf8');
  assert.match(src, /modo: estado\.agentes\?\.ads\?\.modo \|\| cfg\.modo_inicial \|\| 'executa'/);
  assert.match(src, /avisaDesde: antes\.agentes\?\.ads\?\.avisa_desde \|\| null/);
});
