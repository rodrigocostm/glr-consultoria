// Agentes executores: política, propostas, rodada em simulação, execução e desfazer.
const test = require('node:test'), assert = require('node:assert/strict');
const P = require('../api/_executor-politica'), A = require('../api/_executor-agentes'), X = require('../api/_executor-aplicar'), R = require('../api/_executor-rodada'), Placar = require('../api/_executor-placar');
const { criarHandler } = require('../api/executor');

const DEZ = Date.parse('2026-12-22T13:00:00Z'), JAN = Date.parse('2027-01-05T13:00:00Z');
const pol = (x = {}) => ({ cliente_id: '11', cliente_nome: 'Zion', ativo: true, dry_run: true, kill_switch: false, ads_atual: 'simulacao', margem_ideal_pct: null, margem_minima_pct: 8, verba_ads_mes_max: null, tacos_max_pct: null, variacao_preco_max_pct: 8, desconto_max_pct: 15, variacao_ads_max_pct: 20, acoes_dia_max: 25, agentes: P.IDS, piloto_inicio: '2026-12-22', ...x });
const sinal = x => ({ n: 'Armário', p: 100, c: 60, rz: 0.75, m: 11, u30: 30, u14: 14, e: 50, d: 50, ne: 'ok', st: 'NORMAL', vt: 0, ...x });

test('automático liga manualmente antes de 2027, só com margem ideal em cliente ativo', () => {
  assert.deepEqual(P.validar({ dry_run: false }, pol({ margem_ideal_pct: 15 }), DEZ).patch, { dry_run: false });
  assert.match(P.validar({ dry_run: false, ativo:true }, pol({ativo:false,margem_ideal_pct:15}),DEZ).erro,/simulação/);
  assert.equal(P.validar({ativo:true},pol({ativo:false,dry_run:false,margem_ideal_pct:15}),DEZ).patch.dry_run,true);
  assert.match(P.validar({ dry_run: false }, pol(), JAN).erro, /margem ideal/);
  assert.deepEqual(P.validar({ dry_run: false }, pol({ margem_ideal_pct: 15 }), JAN).patch, { dry_run: false });
  assert.match(P.validar({ margem_ideal_pct: 5 }, pol(), DEZ).erro, /menor que a mínima/);
  assert.match(P.validar({ cliente_id: '12' }, pol(), DEZ).erro, /desconhecido/);
  assert.match(P.validar({ agentes: ['preco', 'meta-ads'] }, pol(), DEZ).erro, /desconhecido/);
  assert.match(P.validar({ variacao_preco_max_pct: 90 }, pol(), DEZ).erro, /1 a 30/);
});

test('classificar: simulação nunca vira pendente; no real, limite vira exceção', () => {
  const a = { agente: 'preco', tipo: 'subir_preco', antes: { valor: 100 }, depois: { valor: 105, margem: 12 } };
  assert.equal(P.classificar(pol(), a).status, 'dry_run');
  const real = pol({ dry_run: false, margem_ideal_pct: 15 });
  assert.equal(P.classificar(real, a).status, 'pendente');
  assert.equal(P.classificar(real, { ...a, depois: { valor: 120, margem: 20 } }).status, 'escalada');
  assert.equal(P.classificar(real, { ...a, depois: { valor: 105, margem: 6 } }).status, 'escalada');
  assert.equal(P.classificar(real, { ...a, depois: { valor: 105, margem: null } }).status, 'escalada');
  assert.equal(P.classificar(real, { ...a, bloqueio: 'em promoção' }).trava, 'em promoção');
  assert.equal(P.classificar(real, { ...a, escalar: true }).status, 'escalada');
  for (const x of [{ ativo: false }, { kill_switch: true }, { agentes: ['promocao'] }]) assert.equal(P.classificar({ ...real, ...x }, a), null);
  assert.equal(P.classificar(real, a, { killGlobal: true }), null);
  const verba = { agente: 'ads_ml', tipo: 'subir_orcamento', antes: { valor: 100 }, depois: { valor: 115 } };
  assert.match(P.classificar({ ...real, verba_ads_mes_max: 1000 }, verba, { gastoMes: 1200 }).trava, /teto/);
  assert.match(P.classificar({ ...real, tacos_max_pct: 8 }, verba, { tacos: 9 }).trava, /TACOS/);
});

test('preço: abaixo da mínima sobe em direção à ideal, dentro do limite; promoção trava', () => {
  const itens = { 1: sinal({ m: 5, rz: 0.69 }), 2: sinal() };
  const [a, ...resto] = A.preco({ mkt: 'shopee', conta: '9', dia: '2026-12-22', itens, promos: {}, p: pol({ margem_ideal_pct: 20, variacao_preco_max_pct: 6 }) });
  assert.equal(resto.length, 0); assert.equal(a.item_id, '1'); assert.equal(a.payload.pct, 6); assert.ok(a.depois.margem > 5 && a.impacto > 0);
  assert.match(A.preco({ mkt: 'shopee', conta: '9', dia: '2026-12-22', itens, promos: { 1: { emPromo: { m: 5 } } }, p: pol() })[0].bloqueio, /promoção/);
  // com margem ideal, a descida nunca fica abaixo dela
  const caindo = { 3: sinal({ m: 30, c: 40, rz: 0.75, u14: 3, d: 200 }) }, d = A.preco({ mkt: 'ml', conta: '9', dia: '2026-12-22', itens: caindo, p: pol({ margem_ideal_pct: 24 }) })[0];
  assert.equal(d.tipo, 'baixar_preco'); assert.ok(d.depois.margem >= 24);
});

test('promoção: só com custo, margem e desconto dentro do limite; prejuízo vira exceção', () => {
  const op = x => ({ tipo: 'SHOPEE_DISCOUNT', rot: 'Desconto da loja', preco: 90, desconto: 10, m: 12, ...x }), itens = { 1: sinal(), 2: sinal(), 3: sinal({ c: 0 }), 4: sinal({ vt: 2 }), 5: sinal() };
  const promos = { 1: { n: 'ok', p: 100, melhor: op() }, 2: { p: 100, melhor: op({ m: 7 }) }, 3: { p: 100, melhor: op() }, 4: { p: 100, melhor: op() }, 5: { n: 'ruim', p: 100, emPromo: { m: 2, preco: 80 } } };
  const r = A.promocao({ mkt: 'shopee', conta: '9', dia: '2026-12-22', itens, promos, p: pol() });
  assert.deepEqual(r.map(x => [x.tipo, !!x.escalar]), [['desconto_proprio', false], ['promocao_abaixo_da_margem', true]]);
  assert.equal(r[1].payload, undefined); assert.equal(r[1].impacto, 144);
});

test('estoque: corta verba no crítico, pausa no zerado, devolve na reposição e ignora campanha com vários produtos', () => {
  const itens = { 1: sinal({ ne: 'critico', d: 3, e: 9 }), 2: sinal({ ne: 'zerado', e: 0 }), 3: sinal() };
  const campanhas = [{ id: 'a', status: 'ongoing', orcamento: 100, roas: 0, itens: [1] }, { id: 'b', status: 'ongoing', orcamento: 50, itens: [2] }, { id: 'c', status: 'ongoing', orcamento: 50, itens: [1, 2] }, { id: 'd', status: 'paused', orcamento: 50, itens: [2] }];
  const abertas = [{ id: 7, tipo: 'baixar_orcamento', item_id: '3', antes: { campanha: 'z', valor: 80 }, depois: { valor: 64 }, payload: { k: 'tiops', n: 'corte' }, rollback: { k: 'tiops', n: 'volta' } }];
  const r = A.estoque({ mkt: 'shopee', conta: '9', dia: '2026-12-22', itens, campanhas, abertas, p: pol() });
  assert.deepEqual(r.map(x => x.tipo), ['baixar_orcamento', 'pausar_ads', 'voltar_verba']);
  assert.equal(r[0].depois.valor, 80); assert.equal(r[0].payload.params.params.budget, 80); assert.equal(r[0].rollback.params.budget, 100);
  assert.equal(r[2].payload.n, 'volta'); assert.equal(r[2].chave, 'est-volta:7');
});

test('pós-venda e assunto sensível nunca são respondidos pela IA', () => {
  for (const t of ['quero devolver o produto', 'chegou quebrado', 'vou no Procon', 'cadê meu reembolso', 'meu pedido está atrasado']) {
    const a = A.prevenda({ conta: '9', q: { id: 1, text: t, item_id: 'MLB1' }, g: { acao: 'responder', texto: 'ok' } });
    assert.equal(a.escalar, true, t); assert.equal(a.payload, undefined);
  }
  const ok = A.prevenda({ conta: '9', q: { id: 2, text: 'Qual a altura?', item_id: 'MLB1' }, g: { acao: 'responder', texto: '1,80 m.' } });
  assert.equal(ok.payload.k, 'responder'); assert.equal(ok.rollback, null);
});

test('repasse: só avisa quando soma e quantidade são relevantes', () => {
  const ped = (n, taxa) => ({ pedido_id: String(n), valor_bruto: 100, liquido: 100 * (1 - taxa) }), normais = Array.from({ length: 30 }, (_, i) => ped(i, 0.2));
  const f = x => A.financeiro({ mkt: 'shopee', conta: '9', dia: '2026-12-22', pedidos: x });
  assert.deepEqual(f([...normais, ped(90, 0.6)]), []);
  const [a] = f([...normais, ped(90, 0.6), ped(91, 0.6), ped(92, 0.6)]);
  assert.equal(a.escalar, true); assert.equal(a.impacto, 120); assert.equal(a.payload, undefined);
});

test('ficha e descrição: só fatos que já estão no anúncio', () => {
  const attrs = [{ id: 'MAT', name: 'Material', values: [{ id: '1', name: 'Madeira' }, { id: '2', name: 'Plástico' }] }, { id: 'COR', name: 'Cor', tags: { allow_variations: true }, values: [{ id: '3', name: 'Branco' }, { id: '4', name: 'Preto' }] }, { id: 'EST', name: 'Estilo', values: [{ id: '5', name: 'Moderno' }, { id: '6', name: 'Rústico' }] }, { id: 'ACA', name: 'Acabamento', values: [{ id: '7', name: 'Fosco' }, { id: '8', name: 'Brilhante' }] }];
  const t = 'Armário branco. Material: madeira. Visual moderno. Acabamento fosco ou brilhante.';
  assert.deepEqual(A.fichaDoTexto(attrs, [], t).map(x => x.value_name), ['Madeira']); // estilo sem o nome do campo e acabamento ambíguo ficam de fora
  assert.deepEqual(A.fichaDoTexto(attrs, [{ id: 'MAT', value_name: 'MDF' }], t), []);
  const fonte = 'Armário com 1,80 m de altura e 6 portas. '.repeat(6), ok = 'Este armário tem 1.80 m de altura, conta com 6 portas e organiza a cozinha. '.repeat(4);
  assert.ok(A.validarDescricao(ok, fonte, fonte)); assert.equal(A.validarDescricao(ok + ' Suporta 40 kg.', fonte, fonte), null);
  assert.equal(A.validarDescricao(ok + ' Chame no whats.', fonte, fonte), null);
});

test('espelho: mostra o que o ADS já fez, com desfazer, e não duplica o que veio do executor', () => {
  const l = (id, x) => ({ id, origem: 'cron', resultado: 'executado', criado_em: '2026-12-22T10:00:00Z', explicacao: 'x', ...x });
  const r = A.espelho({ agente: 'ads_shopee', mkt: 'shopee', conta: '9', logs: [l('a', { titulo: 'Meta de ROAS ajustada — X', dados: { campaign_id: 5, roas_de: 8, roas_para: 9 } }), l('b', { titulo: 'Verba — Y', dados: { campaign_id: 5, budget_de: 10, budget_para: 8, acao_id: 3 } }), l('c', { titulo: 'Simulação: Campanha pausada — Z', resultado: 'simulado', dados: { campaign_id: 6 } }), l('d', { titulo: 'Revisão diária concluída', dados: { decisoes: 0 } })] });
  assert.deepEqual(r.map(x => [x.log_id, x.tipo, x.espelho]), [['a', 'subir_roas', 'executada'], ['c', 'pausar_ads', 'dry_run']]);
  assert.equal(r[0].rollback.params.roas_target, 8); assert.equal(r[1].rollback, null);
});

test('agenda: uma vez por dia, repete depois de falha e respeita o horário de resposta', () => {
  const h = (hh, mm = '10') => Date.parse(`2026-12-22T${hh}:${mm}:00-03:00`), em = ms => new Date(ms).toISOString();
  assert.equal(R.deveRodar('preco', h('07'), null), false); assert.equal(R.deveRodar('preco', h('08'), null), true);
  assert.equal(R.deveRodar('preco', h('15'), { em: em(h('08')), ok: true }), false);
  assert.equal(R.deveRodar('preco', h('09'), { em: em(h('08')), ok: false, n: 1 }), true);
  assert.equal(R.deveRodar('preco', h('12'), { em: em(h('10')), ok: false, n: 3 }), false);
  assert.equal(R.deveRodar('estoque', h('08'), { em: em(h('06')), ok: true }), false); assert.equal(R.deveRodar('estoque', h('09'), { em: em(h('06')), ok: true }), true);
  assert.equal(R.deveRodar('prevenda', h('22'), null), false);
});

// ── banco falso com os filtros que o executor usa ──
function banco(o = {}) {
  const tab = { glr_acao_fila: [], glr_executor_rodada: [], glr_agente_log: [], glr_cliente_politica: [pol()], glr_storage: [], glr_sync_estado: [], glr_pedidos: [], glr_ads_diario: [], glr_ia_uso: [], glr_ads_autonomo: [], glr_fabrica_itens: [], ...o.tab };
  const docs = { glr_clientes: [{ id: 11, nome: 'Zion' }, { id: 12, nome: 'Outro' }], glr_mc_vinculos: { 11: [{ marketplace: 'shopee', external_id: '900', param_to_use: { shopId: '900' } }], 12: [{ marketplace: 'shopee', external_id: '901', param_to_use: { shopId: '901' } }] }, glr_executor: { global: { kill: false } }, ...o.docs };
  let id = 100; const chamadas = [];
  const passa = (l, qs) => qs.split('&').every(p => {
    const [k, ...r] = p.split('='), v = decodeURIComponent(r.join('=')); if (['select', 'order', 'limit', 'offset'].includes(k)) return true;
    const [op, ...y] = v.split('.'), x = y.join('.'), c = l[k];
    if (op === 'eq') return String(c) === x; if (op === 'in') return x.slice(1, -1).split(',').map(s => s.replace(/"/g, '')).includes(String(c)); if (op === 'is') return c == null;
    if (op === 'gte') return String(c) >= x; if (op === 'lt') return String(c) < x; if (op === 'not') return c != null; throw new Error('filtro ' + p);
  });
  const h = { agora: () => o.agora ?? DEZ, decidirIA: o.decidirIA || (async ({opcoes})=>({diagnostico:'Análise fictícia do especialista.',prioridades:opcoes.filter(x=>!x.historico&&!x.humano&&!x.bloqueio).map(x=>({id:x.id,motivo:'Opção fictícia selecionada.'}))})), lerStorage: async k => docs[k] ?? null, anthropicKey: 'x', adman: async () => o.adman || null,
    t: async (a, p) => { chamadas.push([a, p]); if (o.t) return o.t(a, p); return {}; },
    sbSelect: async (t, qs) => { if (o.falha?.(t, qs)) throw new Error('banco fora'); return (tab[t] || []).filter(l => passa(l, qs)).map(x => structuredClone(x)); }, paginar: async (t, qs) => h.sbSelect(t, qs),
    sbInsert: async (t, l) => { tab[t].push(...[].concat(l)); }, sbUpsert: async (t, ls, c) => { for (const l of ls) { const ks = c.split(','), x = tab[t].find(y => ks.every(k => String(y[k]) === String(l[k]))); if (x) Object.assign(x, l); else tab[t].push({ ...l }); if (t === 'glr_storage') docs[l.chave] = l.dados; } },
    inserirNovas: async (t, ls, c) => { const out = []; for (const l of ls) if (!tab[t].some(y => c.split(',').every(k=>y[k]!=null && String(y[k])===String(l[k])))) { const n = { id: ++id, desfeito_em: null, ...l }; tab[t].push(n); out.push(structuredClone(n)); } return out; },
    mudar: async (t, qs, patch) => { const ls = tab[t].filter(l => passa(l, qs)); ls.forEach(l => Object.assign(l, patch)); return ls.map(x => structuredClone(x)); } };
  return { h, tab, docs, chamadas };
}
const estado = (recurso, cursor) => ({ marketplace: 'shopee', conta_id: '900', recurso, ultimo_sucesso: '2026-12-22T12:00:00Z', cursor });
const listaCamp = () => ({ campaign_list: [{ campaign_id: 5 }] }), cfgCamp = { campaign_list: [{ campaign_id: 5, common_info: { campaign_status: 'ongoing', campaign_budget: 100, item_id_list: [1], ad_name: 'x' } }] };
const tShopee = a => a === 'shopee_ads_campaigns' ? { response: listaCamp() } : a === 'shopee_ads_campaign_settings' ? { response: cfgCamp } : {};
const ESCREVE = /update|edit|pause|resume|roi_target|answer|raw_write|discount|delete/;

test('rodada em simulação grava a proposta, não envia nada e não repete', async () => {
  const b = banco({ t: tShopee, tab: { glr_sync_estado: [estado('sinais', { itens: { 1: sinal({ m: 5, rz: 0.69, ne: 'critico', d: 3, e: 9 }) } })], glr_cliente_politica: [pol({ agentes: ['preco', 'estoque'] }), pol({ cliente_id: '12', cliente_nome: 'Outro', ativo: false })] } });
  const r = await R.rodar(b.h);
  assert.equal(r.clientes, 1); assert.deepEqual(b.tab.glr_acao_fila.map(a => [a.agente, a.status, a.cliente_id]), [['preco', 'dry_run', '11'], ['estoque', 'dry_run', '11']]);
  assert.equal(b.chamadas.some(([a]) => ESCREVE.test(a)), false);
  await R.rodar(b.h, { forcar: true }); assert.equal(b.tab.glr_acao_fila.length, 2);
  assert.equal(b.tab.glr_executor_rodada[0].agentes.preco.ok, true);
});

test('botão de emergência e limite de ações do dia', async () => {
  const itens = Object.fromEntries([1, 2, 3, 4].map(i => [i, sinal({ m: 5, rz: 0.69 })]));
  const tab = p => ({ glr_sync_estado: [estado('sinais', { itens })], glr_cliente_politica: [pol({ agentes: ['preco'], ...p })] });
  let b = banco({ tab: tab({}), docs: { glr_executor: { global: { kill: true } } } }); await R.rodar(b.h); assert.equal(b.tab.glr_acao_fila.length, 0);
  b = banco({ tab: tab({ kill_switch: true }) }); await R.rodar(b.h); assert.equal(b.tab.glr_acao_fila.length, 0);
  b = banco({ tab: tab({ acoes_dia_max: 2 }) }); await R.rodar(b.h); assert.equal(b.tab.glr_acao_fila.length, 2); assert.match(b.tab.glr_executor_rodada[0].agentes.preco.nota, /limite de 2/);
});

test('no automático: executa, registra no histórico e desfaz; simulação continua isolada', async () => {
  const tab = () => ({ glr_sync_estado: [estado('sinais', { itens: { 1: sinal({ ne: 'critico', d: 3, e: 9 }) } })], glr_cliente_politica: [pol({ agentes: ['estoque'], dry_run: false, margem_ideal_pct: 15 })] });
  let b = banco({ t: tShopee, tab: {...tab(),glr_cliente_politica:[pol({agentes:['estoque'],dry_run:true,margem_ideal_pct:15})]} }); await R.rodar(b.h);
  assert.equal(b.tab.glr_acao_fila[0].status, 'dry_run'); assert.equal(b.chamadas.some(([a]) => ESCREVE.test(a)), false);
  b = banco({ t: tShopee, tab: tab(), agora: DEZ }); await R.rodar(b.h);
  const a = b.tab.glr_acao_fila[0]; assert.equal(a.status, 'executada', a.erro);
  assert.equal(b.chamadas.filter(([x]) => x === 'shopee_ads_edit_campaign')[0][1].budget, 80);
  assert.equal(b.tab.glr_agente_log[0].dados.acao_id, a.id);
  assert.equal((await X.executar(b.h, a)).ok, false); // já executada: não envia de novo
  assert.equal((await X.desfazer(b.h, structuredClone(a), 'ana')).ok, true);
  assert.equal(b.chamadas.filter(([x]) => x === 'shopee_ads_edit_campaign')[1][1].budget, 100); assert.equal(a.status, 'desfeita');
  assert.equal((await X.desfazer(b.h, structuredClone(a), 'ana')).ok, false);
});

test('loja que mudou de cliente não recebe ação; falha do canal fica registrada', async () => {
  const real = pol({ dry_run: false, margem_ideal_pct: 15 }), acao = { id: 1, cliente_id: '11', cliente_nome: 'Zion', marketplace: 'shopee', conta_id: '900', agente: 'estoque', tipo: 'pausar_ads', status: 'pendente', motivo: 'm', antes: {}, depois: {}, payload: { k: 'tiops', acao: 'shopee_ads_pause_campaign', params: {} } };
  let b = banco({ agora: JAN, tab: { glr_cliente_politica: [real], glr_acao_fila: [{ ...acao, conta_id: '901' }] } });
  assert.match((await X.executar(b.h, b.tab.glr_acao_fila[0])).erro, /não está mais vinculada/); assert.equal(b.chamadas.length, 0);
  b = banco({ agora: JAN, t: () => { throw new Error('recusou'); }, tab: { glr_cliente_politica: [real], glr_acao_fila: [{ ...acao }] } });
  assert.equal((await X.executar(b.h, b.tab.glr_acao_fila[0])).ok, false); assert.equal(b.tab.glr_acao_fila[0].status, 'erro');
});

test('um agente que falha não derruba os outros', async () => {
  const b = banco({ t: () => { throw new Error('Tiops fora'); }, tab: { glr_sync_estado: [estado('sinais', { itens: { 1: sinal({ m: 5, rz: 0.69, ne: 'critico', d: 3, e: 9 }) } })], glr_cliente_politica: [pol({ agentes: ['estoque', 'preco'] })] } });
  await R.rodar(b.h); const ag = b.tab.glr_executor_rodada[0].agentes;
  assert.equal(ag.estoque.ok, false); assert.match(ag.estoque.nota, /Tiops fora/); assert.equal(ag.preco.propostas, 1);
});

test('portão: política ilegível bloqueia, ADS atual segue o campo próprio', async () => {
  const E = require('../api/_executor'), criar = (linhas, falha) => E.criarPortao({ sbInsert: async () => {}, sbSelect: async (t, qs) => { if (t === 'glr_cliente_politica') { if (falha) throw new Error('fora'); return linhas; } if (qs.includes('glr_mc_vinculos')) return [{ dados: { 11: [{ marketplace: 'shopee', external_id: '900', param_to_use: { shopId: '900' } }] } }]; if (qs.includes('glr_clientes')) return [{ dados: [{ id: 11, nome: 'Zion' }] }]; return []; } });
  const roas = { mkt: 'shopee', conta: '900', acao: 'roas', de: 8, para: 9 };
  assert.equal((await criar([pol({ ads_atual: 'atual' })])(roas)).ok, true);
  assert.equal((await criar([pol({ ads_atual: 'simulacao' })])(roas)).ok, false);
  assert.equal((await criar([pol({ ads_atual: 'atual', kill_switch: true })])(roas)).ok, false);
  assert.equal((await criar([], true)(roas)).codigo, 'politica_indisponivel');
  assert.equal((await criar([])(roas)).ok, true);
});

test('API: equipe obrigatória, ativação manual, exceção humana vira ciente e aprovação em simulação não envia', async () => {
  const chamar = async (b, body, staff = true) => { const res = { status(s) { this.s = s; return this; }, json(j) { this.j = j; return this; } };
    await criarHandler({ ambiente: () => b.h, auth: { requireStaff: async (_, r) => staff ? { email: 'ana@x' } : (r.status(403).json({ error: 'não' }), null) } })({ method: 'POST', body }, res); return res; };
  const b = banco({ tab: { glr_acao_fila: [{ id: 1, status: 'escalada', cliente_id: '11', payload: null }, { id: 2, status: 'escalada', cliente_id: '11', conta_id: '900', marketplace: 'shopee', agente: 'preco', payload: { k: 'preco', pct: 5 } }, { id: 3, status: 'dry_run', cliente_id: '11' }] } });
  assert.equal((await chamar(b, { acao: 'emergencia', ligar: true }, false)).s, 403); assert.equal(b.docs.glr_executor.global.kill, false);
  assert.match((await chamar(b, { acao: 'politica', cliente_id: 11, patch: { dry_run: false } })).j.error, /margem ideal/);
  const r = await chamar(b, { acao: 'aprovar', ids: [1, 2] }); assert.deepEqual(r.j.resultados.map(x => x.ok), [true, false]);
  assert.equal(b.tab.glr_acao_fila[0].status, 'ciente'); assert.equal(b.tab.glr_acao_fila[1].status, 'escalada'); assert.equal(b.chamadas.length, 0);
  await chamar(b, { acao: 'parecer', id: 3, valor: 'errado' }); assert.equal(b.tab.glr_acao_fila[2].parecer, 'errado');
  const n = await chamar(b, { acao: 'politica', cliente_id: 12, patch: { ativo: true, agentes: ['preco'] } }); assert.equal(n.s, 200, n.j.error); assert.equal(b.tab.glr_cliente_politica[1].piloto_inicio, '2026-12-22'); assert.equal(b.tab.glr_cliente_politica[1].dry_run, true);
  assert.equal((await chamar(b,{acao:'politica',cliente_id:11,patch:{dry_run:false,margem_ideal_pct:15}})).s,200);
  assert.equal(b.tab.glr_cliente_politica[0].dry_run,false); assert.equal(b.tab.glr_cliente_politica[1].dry_run,true);
  assert.equal(b.chamadas.length,0);
  await chamar(b, { acao: 'emergencia', ligar: true }); assert.equal(b.docs.glr_executor.global.kill, true);
});

test('placar: janelas iguais e gasto de IA direto mais rateio', () => {
  assert.deepEqual(Placar.janelas('2026-12-22', '2026-12-25').depois, null);
  const j = Placar.janelas('2026-12-22', '2027-01-05'); assert.equal(j.n, 14); assert.deepEqual([j.antes, j.depois], [['2026-12-08', '2026-12-22'], ['2026-12-22', '2027-01-05']]);
  const l = (x) => ({ modelo: 'claude-sonnet-5-5', entrada: 1e6, saida: 1e5, ...x });
  assert.deepEqual(Placar.gastoIA([l({ conta_id: '900' }), l({ extra: { cliente_id: '11' } }), l({ conta_id: '901' }), l({}), l({ modelo: 'outro' })], [{ id: '900' }], '11', 10), { direto: 6, rateio: 0.3, total: 6.3, sem_preco: 1 });
});

test('lote: aplica o modelo salvo, sempre em simulação, e respeita o que já foi combinado', async () => {
  const chamar = async (b, body) => { const res = { status(s) { this.s = s; return this; }, json(j) { this.j = j; return this; } };
    await criarHandler({ ambiente: () => b.h, auth: { requireStaff: async () => ({ email: 'dono@x' }) } })({ method: 'POST', body }, res); return res; };
  const b = banco({ tab: { glr_cliente_politica: [pol({ ativo: false, dry_run: false, margem_ideal_pct: 7, margem_minima_pct: 5, tacos_max_pct: 9, kill_switch: true })] } });
  b.h.sbUpsert = async (t, ls) => { assert.equal(t, 'glr_storage'); b.docs[ls[0].chave] = ls[0].dados; };
  assert.equal((await chamar(b, { acao: 'painel' })).j.modelo.margem_minima_pct, 8);
  assert.match((await chamar(b, { acao: 'modelo', modelo: { dry_run: false } })).j.error, /desconhecido/);
  assert.match((await chamar(b, { acao: 'modelo', modelo: { margem_minima_pct: 95 } })).j.error, /Margem mínima/);
  assert.match((await chamar(b, { acao: 'modelo', modelo: { agentes: [] } })).j.error, /pelo menos um agente/);
  assert.equal((await chamar(b, { acao: 'modelo', modelo: { margem_minima_pct: 10, tacos_max_pct: 12, agentes: ['preco', 'estoque'] } })).s, 200);
  assert.deepEqual(b.docs.glr_executor, { global: { kill: false } }); // salvar o modelo não mexe na emergência
  const r = await chamar(b, { acao: 'lote', clientes: [11, '12', 12, 99] });
  assert.deepEqual(r.j.resultados.map(x => [x.id, x.ok]), [['11', true], ['12', true], ['99', false]]);
  const [a, n] = ['11', '12'].map(id => b.tab.glr_cliente_politica.find(p => p.cliente_id === id));
  assert.deepEqual([a.ativo, a.dry_run, a.margem_ideal_pct, a.margem_minima_pct, a.tacos_max_pct, a.kill_switch], [true, true, 7, 5, 9, true]);
  assert.deepEqual([n.ativo, n.dry_run, n.margem_minima_pct, n.tacos_max_pct, n.agentes.slice().sort().join()], [true, true, 10, 12, 'estoque,preco']);
  assert.equal(n.margem_ideal_pct ?? null, null); assert.equal(b.tab.glr_agente_log.length, 2); assert.equal(b.chamadas.length, 0);
  assert.match((await chamar(b, { acao: 'lote', clientes: [] })).j.error, /pelo menos um/);
});
test('lote em janeiro não desliga o automático de quem já foi ligado', () => {
  const m = P.modelo({ margem_minima_pct: 6 });
  assert.equal('dry_run' in P.patchDoLote(m, { ativo: true, dry_run: false, margem_ideal_pct: 12 }), false);
  assert.equal(P.patchDoLote(m, null).dry_run, true);
});
test('banco: gravação sem retorno responde vazio e não pode virar erro', async () => {
  const F = require('../api/_executor-fila'), original = global.fetch;
  global.fetch = async (_, o) => new Response(/return=minimal/.test(o.headers.Prefer || '') ? '' : '[{"id":1}]', { status: 200 });
  try {
    assert.equal(await F.sbUpsert('glr_storage', [{}], 'chave'), null); assert.equal(await F.sbInsert('glr_agente_log', {}), null);
    assert.deepEqual(await F.mudar('glr_acao_fila', 'id=eq.1', {}), [{ id: 1 }]); assert.deepEqual(await F.inserirNovas('glr_acao_fila', [{}], 'chave'), [{ id: 1 }]);
  } finally { global.fetch = original; }
});

test('Claude decide por frente e Tim coordena antes da única escrita; veto do Tim não envia',async()=>{
  const tab=()=>({glr_sync_estado:[estado('sinais',{itens:{1:sinal({ne:'critico',d:3,e:9})}})],glr_cliente_politica:[pol({agentes:['estoque'],dry_run:false,margem_ideal_pct:15})]});
  for(const veto of [true,false]){
    const chamadas=[];
    const b=banco({t:tShopee,tab:tab(),decidirIA:async x=>{
      chamadas.push(x.frente);assert.equal(x.modelo,'claude-haiku-5-5');
      return {diagnostico:'Dados verificados no cenário de teste.',prioridades:x.frente==='tim'&&veto?[]:x.opcoes.filter(v=>!v.historico&&!v.humano&&!v.bloqueio).map(v=>({id:v.id,motivo:'Preservar margem.'}))};
    }});
    await R.rodar(b.h);
    assert.deepEqual(chamadas,['estoque','tim']);
    assert.equal(b.chamadas.filter(([a])=>a==='shopee_ads_edit_campaign').length,veto?0:1);
    if(!veto){assert.equal(b.tab.glr_acao_fila[0].status,'executada');assert.match(b.tab.glr_acao_fila[0].motivo,/Claude.*Tim/)}
  }
});
test('Claude falhando ou inventando ID nunca aciona marketplace; diagnóstico fica na rodada',async()=>{
  for(const erro of [true,false]){
    const b=banco({t:tShopee,tab:{glr_sync_estado:[estado('sinais',{itens:{1:sinal({ne:'critico',d:3,e:9})}})],glr_cliente_politica:[pol({agentes:['estoque'],dry_run:false,margem_ideal_pct:15})]},decidirIA:async()=>{if(erro)throw Error('timeout');return {diagnostico:'x',prioridades:[{id:'forjado',motivo:'x'}]}}});
    await R.rodar(b.h);assert.equal(b.chamadas.some(([a])=>ESCREVE.test(a)),false);assert.equal(b.tab.glr_acao_fila.length,0);assert.equal(b.tab.glr_executor_rodada[0].agentes.estoque.ok,false);
  }
});
test('lease impede dois coordenadores no mesmo cliente e permite outro cliente',async()=>{
  const b=banco();
  const a=await R.reservarCliente(b.h,'11');assert.ok(a);
  assert.equal(await R.reservarCliente(b.h,'11'),null);
  assert.ok(await R.reservarCliente(b.h,'12'));
  await R.liberarCliente(b.h,a);assert.ok(await R.reservarCliente(b.h,'11'));
});

// ── Preço pela margem depois do ADS ──
const PT = require('../api/_agente-preco-titulo');
test('preço sobe até a margem ideal depois do ADS e não desce abaixo dela', () => {
  const cfg = { ...PT.CFG.preco, max_pct: 8, passo_pct: 5 };
  const d = PT.decidirPreco(sinal({ m: 14 }), { margemMin: 8, margemIdeal: 7, tacos: 15, cfg });
  assert.equal(d.pct, 8); assert.match(d.motivo, /depois do ADS fica em -1%/);
  const perto = PT.decidirPreco(sinal({ m: 20 }), { margemMin: 8, margemIdeal: 7, tacos: 15, cfg });
  assert.ok(perto.pct > 0 && perto.pct < 8 && perto.margemDepois >= 22, JSON.stringify(perto));
  assert.equal(PT.decidirPreco(sinal({ m: 14 }), { margemMin: 8, margemIdeal: 7, cfg }), null); // sem TACOS: regra de antes
  assert.equal(PT.decidirPreco(sinal({ m: 14 }), { margemMin: 8, margemIdeal: 7, tacos: 2, cfg }), null); // já passa da ideal
  assert.equal(PT.decidirPreco(sinal({ m: 14, u30: 2 }), { margemMin: 8, margemIdeal: 7, tacos: 15, cfg }), null); // pouca venda para medir
  const caindo = sinal({ m: 30, c: 40, u30: 60, u14: 15, d: 90 });
  assert.ok(PT.decidirPreco(caindo, { margemMin: 8, margemIdeal: 7, cfg }).pct < 0);
  assert.ok(PT.decidirPreco(caindo, { margemMin: 8, margemIdeal: 7, tacos: 25, cfg }).pct > 0); // com ADS a 25%, sobe em vez de descer
  assert.ok(PT.decidirPreco(caindo, { margemMin: 8, margemIdeal: 7, tacos: 21, cfg }).margemDepois >= 28); // desce só até a ideal depois do ADS
  assert.equal(PT.decidirPreco(caindo, { margemMin: 8, margemIdeal: 7, tacos: 23, cfg }), null); // sem folga depois do ADS: não desce
});

test('rodada: TACOS da loja entra no agente de preço e a subida guarda o custo para medir', async () => {
  const b = banco({ tab: {
    glr_sync_estado: [estado('sinais', { itens: { 1: sinal({ m: 14 }) } })],
    glr_cliente_politica: [pol({ agentes: ['preco'], margem_ideal_pct: 9 })],
    glr_ads_diario: [{ marketplace: 'shopee', conta_id: '900', data: '2026-12-15', gasto: '150' }],
    glr_pedidos: [{ marketplace: 'shopee', conta_id: '900', situacao: 'valido', criado_em: '2026-12-15T15:00:00Z', valor_bruto: '1000', pedido_id: 'a' }] } });
  await R.rodar(b.h);
  const a = b.tab.glr_acao_fila.find(x => x.agente === 'preco');
  assert.equal(a.tipo, 'subir_preco'); assert.match(a.motivo, /ADS da loja em 15%/);
  assert.equal(a.antes.tacos, 15); assert.equal(a.antes.custo, 60); assert.equal(a.depois.valor, 108);
});

test('subida de preço executada é medida em 7 dias e desfeita se o lucro do anúncio cair', async () => {
  const exec = '2026-12-12T13:00:00Z', ped = (dia, v) => ({ marketplace: 'shopee', conta_id: '900', situacao: 'valido', criado_em: `${dia}T15:00:00Z`, liquido: v * 0.75, valor_bruto: v, pedido_id: dia, itens: [{ item_id: '1', preco: v, qtd: 1 }] });
  const antes = ['2026-12-06', '2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11'].map(d => ped(d, 100)), depois = [ped('2026-12-14', 108)];
  const b = banco({ tab: { glr_cliente_politica: [pol({ agentes: ['preco'], dry_run: false, margem_ideal_pct: 9 })], glr_pedidos: [...antes, ...depois],
    glr_acao_fila: [{ id: 7, cliente_id: '11', cliente_nome: 'Zion', marketplace: 'shopee', conta_id: '900', agente: 'preco', tipo: 'subir_preco', status: 'executada', item_id: '1', chave: 'preco:900:1:x',
      antes: { valor: 100, custo: 60, rz: 0.75 }, depois: { valor: 108 }, payload: { k: 'preco', pct: 8 }, rollback: { k: 'preco_volta', de: 108, para: 100 }, resultado: {}, criado_em: exec, executado_em: exec, desfeito_em: null }] } });
  await R.rodar(b.h);
  const a = b.tab.glr_acao_fila.find(x => x.id === 7);
  assert.ok(a.resultado.medicao, 'mediu'); assert.ok(a.resultado.medicao.lucro < 0, JSON.stringify(a.resultado.medicao));
  assert.match(a.erro || '', /Não desfiz/); // tentou voltar o preço; o canal falso recusa, então fica registrado
});

// ── Catálogo e Buy Box do Mercado Livre ──
const convML = () => ({ perdendo: [
  { item_id: 'MLB101', titulo: 'Rack bom', preco: 100, preco_ganhar: 97, promo: false, tem_variacao: false, u30: 12, receita30: 1200, boosts: ['free_installments'] },
  { item_id: 'MLB102', titulo: 'Rack em promoção', preco: 100, preco_ganhar: 97, promo: true, tem_variacao: false, u30: 30, receita30: 3000 },
  { item_id: 'MLB103', titulo: 'Rack com cores', preco: 100, preco_ganhar: 97, promo: false, tem_variacao: true, u30: 30, receita30: 3000 },
  { item_id: 'MLB104', titulo: 'Rack de margem curta', preco: 100, preco_ganhar: 97, promo: false, tem_variacao: false, u30: 30, receita30: 3000 },
  { item_id: 'MLB105', titulo: 'Rack sem custo', preco: 100, preco_ganhar: 97, promo: false, tem_variacao: false, u30: 30, receita30: 3000 } ],
  elegiveis: [{ item_id: 'MLB201', titulo: 'Painel', preco: 150, catalog_product_id: 'MLB-P1', u30: 5, receita30: 750 }, { item_id: 'MLB202', titulo: 'Painel parado', preco: 150, catalog_product_id: 'MLB-P2', u30: 1, receita30: 150 }] });
const sinaisML = () => ({ MLB101: sinal({ c: 51, m: 20 }), MLB102: sinal({ c: 51, m: 20 }), MLB103: sinal({ c: 51, m: 20 }), MLB104: sinal(), MLB105: sinal({ c: null }) });

test('catálogo: baixa até a Buy Box só sem promoção, sem variação e com margem acima da mínima + Ads; entra no catálogo quem vende', () => {
  const acoes = A.catalogo({ conta: '777', dia: '2026-12-31', conv: convML(), itens: sinaisML(), p: pol(), tacos: 3 });
  const bb = acoes.filter(a => a.tipo === 'baixar_preco_buybox');
  assert.deepEqual(bb.map(a => a.item_id), ['MLB101']);
  assert.equal(bb[0].depois.valor, 97); assert.equal(bb[0].depois.margem, 18.4); assert.match(bb[0].motivo, /parcelamento sem juros/);
  assert.ok(Math.abs(bb[0].payload.pct + 3) < 1e-9); assert.deepEqual(bb[0].rollback, { k: 'preco_volta', de: 97, para: 100 });
  assert.deepEqual(acoes.filter(a => a.tipo === 'entrar_catalogo').map(a => [a.item_id, a.payload.product_id]), [['MLB201', 'MLB-P1']]);
  // preço que ganha muito abaixo (provável kit ou outro produto) fica de fora
  const longe = convML(); longe.perdendo[0].preco_ganhar = 80;
  assert.equal(A.catalogo({ conta: '777', dia: '2026-12-31', conv: longe, itens: sinaisML(), p: pol(), tacos: 3 }).filter(a => a.tipo === 'baixar_preco_buybox').length, 0);
  // TACOS alto: a mesma margem já não cobre o Ads
  assert.equal(A.catalogo({ conta: '777', dia: '2026-12-31', conv: convML(), itens: sinaisML(), p: pol(), tacos: 12 }).filter(a => a.tipo === 'baixar_preco_buybox').length, 0);
});

test('catálogo: queda acima do limite do cliente vira exceção no automático; simulação só registra', () => {
  const [a] = A.catalogo({ conta: '777', dia: '2026-12-31', conv: convML(), itens: sinaisML(), p: pol(), tacos: 3 });
  const real = pol({ dry_run: false, margem_ideal_pct: 15 });
  assert.equal(P.classificar(pol(), a).status, 'dry_run');
  assert.equal(P.classificar(real, a).status, 'pendente');
  assert.match(P.classificar({ ...real, variacao_preco_max_pct: 2 }, a).trava, /acima do limite de 2%/);
  assert.equal(P.classificar({ ...real, agentes: ['preco'] }, a), null);
});

test('catálogo na rodada em simulação: lê a lista do agente de Conversão e não envia nada', async () => {
  const ml = (recurso, cursor) => ({ marketplace: 'ml', conta_id: '777', recurso, ultimo_sucesso: '2026-12-22T12:00:00Z', cursor });
  const b = banco({ docs: { glr_mc_vinculos: { 11: [{ marketplace: 'meli', external_id: '777', param_to_use: { meliUserId: '777' } }] } },
    tab: { glr_sync_estado: [ml('sinais', { itens: sinaisML() }), ml('conversao', convML())], glr_cliente_politica: [pol({ agentes: ['catalogo'] })] } });
  await R.rodar(b.h, { forcar: true });
  assert.deepEqual(b.tab.glr_acao_fila.map(a => [a.tipo, a.item_id, a.status]), [['baixar_preco_buybox', 'MLB101', 'dry_run'], ['entrar_catalogo', 'MLB201', 'dry_run']]);
  assert.equal(b.chamadas.some(([a]) => ESCREVE.test(a) || a === 'ml_catalog_optin'), false);
});

test('entrar no catálogo confere o anúncio antes, confirma a publicação nova e desfaz pausando', async () => {
  const itens = { MLB201: { id: 'MLB201', seller_id: 777, status: 'active', catalog_listing: false, catalog_product_id: 'MLB-P1', tags: ['catalog_listing_eligible'] }, MLB9000001: { id: 'MLB9000001', seller_id: 777, status: 'active', catalog_listing: true, catalog_product_id: 'MLB-P1', price: 150 } };
  const t = async (acao, q) => {
    if (acao === 'raw_read') return { data: itens[q.path.match(/items\/(MLB\d+)/)[1]] };
    if (acao === 'ml_catalog_optin') return { data: { body: { id: 'MLB9000001' } } };
    if (acao === 'pause_item') { itens[q.item_id].status = 'paused'; return {}; }
    return {};
  };
  const a = { marketplace: 'ml', conta_id: '777', item_id: 'MLB201', tipo: 'entrar_catalogo' };
  const r = await X.enviar({ t }, a, { k: 'catalogo_optin', product_id: 'MLB-P1' });
  assert.deepEqual(r.rollback, { k: 'catalogo_sair', item_id: 'MLB9000001' }); assert.equal(r.resultado.publicacao, 'MLB9000001');
  assert.deepEqual((await X.enviar({ t }, a, r.rollback)).resultado, { pausada: 'MLB9000001' });
  itens.MLB201.tags = [];
  await assert.rejects(X.enviar({ t }, a, { k: 'catalogo_optin', product_id: 'MLB-P1' }), /não está mais elegível/);
});

test('cancelamento: só o que é culpa da loja vira exceção; não pago e desistência do comprador ficam de fora', () => {
  const pedidos = [{ pedido_id: 'A1', valor_bruto: 150, itens: [{ nome: 'Rack', qtd: 1 }] }, { pedido_id: 'A2', valor_bruto: 90, itens: [{ nome: 'Painel', qtd: 2 }] }, { pedido_id: 'A3', valor_bruto: 50, itens: [] }];
  const so = (...d) => A.cancelamento({ conta: '900', dia: '2026-12-31', pedidos, detalhes: d });
  assert.deepEqual(so({ order_sn: 'A3', cancel_by: 'system', cancel_reason: 'Unpaid Order' }, { order_sn: 'A2', cancel_by: 'buyer', cancel_reason: "Don't Want to Buy Anymore" }), []);
  const [a] = so({ order_sn: 'A1', cancel_by: 'system', cancel_reason: 'Seller did not Ship' }, { order_sn: 'A2', cancel_by: 'seller', cancel_reason: 'Out of Stock' }, { order_sn: 'A3', cancel_by: 'system', cancel_reason: 'Unpaid Order' });
  assert.equal(a.escalar, true); assert.equal(a.impacto, 240); assert.match(a.rotulo, /^2 pedidos/);
  assert.match(a.motivo, /1 porque a loja não enviou no prazo; 1 porque sem estoque/); assert.match(a.motivo, /Painel \(2\)/);
  assert.deepEqual(a.antes.pedidos, ['A1', 'A2']);
  assert.equal(P.classificar(pol(), a).status, 'escalada');
});
