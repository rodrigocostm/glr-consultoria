const { test } = require('node:test');
const assert = require('node:assert/strict');
const G = require('../js/growth-engine');
const O = require('../js/orquestrador');

const item = (o = {}) => ({ n: 'Produto', p: 100, u30: 40, u14: 24, vd: 1.7, e: 60, d: 35, ne: 'ok', m: 30, aa: 25, nm: 'ok', st: 'active', ...o });
const loja = (itens, extra = {}) => ({ mkt: 'ml', conta: '111', nome: 'Loja X', sinais: { itens, margem_minima: 5 }, ...extra });
const montar = (lojas, extra = {}) => G.build({ cliente: { id: 7, nome: 'Cliente' }, lojas, tetoTacos: 10, agora: Date.parse('2026-11-29T12:00:00Z'), ...extra });
const op = (r, id) => r.oportunidades.find(o => o.produto_id === id);

test('aprendizado: ação sem efeito não volta para o mesmo produto sem justificativa nova', () => {
  const base = montar([loja({ A1: item() })]);
  const tipo = op(base, 'A1').tipo;
  const acao = { status: 'sem_efeito', marketplace: 'ml', conta_id: '111', produto_id: 'A1', tipo, linha_base: { p: 100, u30: 40, m: 30, e: 60 }, historico: [{ em: '2026-11-20T12:00:00Z', para: 'sem_efeito' }] };
  const falhas = G.falhasDe([acao], [], Date.parse('2026-11-29T12:00:00Z'));
  const r = montar([loja({ A1: item() })], { falhas });
  assert.equal(op(r, 'A1'), undefined);
  assert.equal(r.resumo.suprimidas, 1);
  assert.match(r.suprimidas[0].motivo, /sem efeito em 20\/11/);
  // preço mudou 15%: volta, avisando que já foi tentado e por que volta
  const r2 = montar([loja({ A1: item({ p: 115 }) })], { falhas });
  assert.ok(op(r2, 'A1'));
  assert.match(op(r2, 'A1').diagnostico, /Já tentado.*preço mudou \+15%/);
});

test('aprendizado: teste do laboratório que piorou segura a otimização de conversão; depois de 90 dias libera', () => {
  const exp = { status: 'concluido', conclusao: 'piorou', marketplace: 'ml', conta_id: '111', produto_id: 'A1', atualizado_em: '2026-11-01T12:00:00Z' };
  const f = G.falhasDe([], [exp], Date.parse('2026-11-29T12:00:00Z'));
  assert.ok(f.get('ml:111:A1:otimizacao_conversao'));
  assert.equal(G.falhasDe([], [exp], Date.parse('2027-03-01T12:00:00Z')).size, 0);
});

test('aprendizado nunca esconde prejuízo nem ruptura', () => {
  const acao = { status: 'sem_efeito', marketplace: 'ml', conta_id: '111', produto_id: 'A1', tipo: 'operacao_prejuizo', historico: [{ em: '2026-11-20T12:00:00Z', para: 'sem_efeito' }] };
  const r = montar([loja({ A1: item({ m: -5 }) })], { falhas: G.falhasDe([acao], [], Date.parse('2026-11-29T12:00:00Z')) });
  assert.equal(op(r, 'A1').tipo, 'operacao_prejuizo');
});

test('orquestração: ADS sugerindo conter vence a escala do mesmo produto, que fica segurada e sai da Caixa', () => {
  const L = loja({ A1: item() }, { crescimento: { familias: [{ campanha_id: 9, item_ids: ['A1'] }] } });
  const g = montar([L]);
  assert.ok(['escala_agressiva', 'escala_moderada'].includes(op(g, 'A1').tipo));
  const pend = [{ conta_id: '111', titulo: 'Sugestão: apertar ROAS', dados: { marketplace: 'ml', acao: 'roas_target', campaign_id: 9, de: 5, para: 7 } }];
  const r = O.orquestrar({ lojas: [L], growth: g, pendentes: pend, experimentos: [] });
  assert.equal(r.resumo.seguradas, 1);
  assert.equal(op(g, 'A1').segurada.vence, 'ADS ML');
  assert.equal(op(g, 'A1').naCaixa, false);
  assert.equal(r.conflitos.length, 1);
});

test('orquestração: teste em andamento segura mudança no anúncio; correção de prejuízo vence sugestão de promoção', () => {
  const L = loja({ A1: item(), B1: item({ m: -8 }) });
  const g = montar([L]);
  const exps = [{ status: 'ativo', conta_id: '111', produto_id: 'A1', mudanca: 'foto', fim: '2026-12-10' }];
  const pend = [{ conta_id: '111', titulo: 'Sugestão: entrar em promoção pela meta — B1', dados: { marketplace: 'ml', item_id: 'B1', promo_aprovar: {} } }];
  const r = O.orquestrar({ lojas: [L], growth: g, pendentes: pend, experimentos: exps, agora: Date.parse('2026-11-29T12:00:00Z') });
  assert.equal(op(g, 'A1').segurada.vence, 'Laboratório de conversão');
  assert.equal(op(g, 'B1').segurada, undefined);
  assert.ok(r.conflitos.some(c => c.produto_id === 'B1' && /Promoções/.test(c.perde)));
});

test('orquestração: aponta agente com dado velho ou sem leitura', () => {
  const agora = Date.parse('2026-11-29T12:00:00Z');
  const L = loja({ A1: item() }, { idade: { sinais: '2026-11-25T12:00:00Z', qualidade: '2026-11-28T12:00:00Z' } });
  const r = O.orquestrar({ lojas: [L], growth: montar([L]), pendentes: [], experimentos: [], agora });
  const sinais = r.agentes.find(a => a.recurso === 'sinais');
  assert.equal(sinais.situacao, 'atrasado');
  assert.equal(sinais.dias, 4);
  assert.ok(!r.agentes.some(a => a.recurso === 'qualidade'));
  assert.ok(r.agentes.some(a => a.recurso === 'reputacao' && a.situacao === 'sem leitura'));
});
