const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const G = require('../js/growth-engine');

// item do mural 'sinais' (api/_estoque-margem.js)
const item = (o = {}) => ({ n: 'Produto', p: 100, u30: 30, u14: 14, vd: 1, e: 200, d: 200, ne: 'ok', m: 30, aa: 25, nm: 'ok', st: 'active', ...o });
const loja = (itens, extra = {}) => ({ mkt: 'ml', conta: '111', nome: 'Loja X', sinais: { itens, margem_minima: 5 }, ...extra });
const montar = (lojas, extra = {}) => G.build({ cliente: { id: 7, nome: 'Cliente', gestor: 'Ana' }, lojas, tetoTacos: 10, agora: 1e12, ...extra });
const prod = (r, id) => r.produtos.find(p => p.id === id);
const op = (r, id) => r.oportunidades.find(o => o.produto_id === id);

test('produto vencedor com custo, estoque e margem vira escala agressiva com lucro limitado ao estoque', () => {
  const r = montar([loja({ A1: item({ n: 'Campeão', u30: 40, u14: 24, vd: 1.7, e: 60, d: 35 }), B1: item({ n: 'Outro', p: 10, u30: 5, u14: 2 }) })]);
  assert.equal(prod(r, 'A1').classe, 'escala_agressiva');
  const o = op(r, 'A1');
  // +30% de 40 un. = 12 un., mas o estoque (60) menos 30 dias de venda (51) só deixa 9
  assert.equal(o.potencial_faturamento, 900);
  assert.equal(o.investimento, 90); // teto de TACOS 10%
  assert.equal(o.potencial_lucro, 900 * 0.30 - 90);
  for (const k of ['cliente', 'loja', 'mktTxt', 'produto', 'diagnostico', 'evidencias', 'acao', 'potencial_faturamento', 'potencial_lucro', 'investimento', 'confianca', 'dificuldade', 'prioridade', 'responsavel', 'prazo_dias'])
    assert.ok(k in o, `falta ${k}`);
});

test('sem custo cadastrado não há escala nem lucro inventado', () => {
  const r = montar([loja({ A1: item({ m: null, aa: null, nm: null, u30: 40, u14: 24 }) })]);
  assert.notEqual(prod(r, 'A1').classe, 'escala_agressiva');
  assert.notEqual(prod(r, 'A1').classe, 'escala_moderada');
  assert.ok(prod(r, 'A1').bloqueios.some(b => /Custo/.test(b)));
  // curva A sem custo vira a oportunidade agregada "liberar escala", sem valor inventado
  const ag = r.oportunidades.find(o => o.tipo === 'custo_curva_a');
  assert.ok(ag);
  assert.equal(ag.potencial_lucro, null);
  assert.equal(ag.potencial_faturamento, null);
});

test('sem leitura de estoque não recomenda escala', () => {
  const r = montar([loja({ A1: item({ e: null, d: null, ne: null }) })]);
  assert.ok(!['escala_agressiva', 'escala_moderada'].includes(prod(r, 'A1').classe));
});

test('margem negativa é operação com prejuízo e fica fora da Caixa (ela já tem esse alerta)', () => {
  const r = montar([loja({ P1: item({ m: -10, aa: 0, nm: 'negativa' }) })]);
  assert.equal(prod(r, 'P1').classe, 'operacao_prejuizo');
  const o = op(r, 'P1');
  assert.equal(o.potencial_lucro, 300); // 10% de R$ 3.000 em 30 dias
  assert.equal(o.naCaixa, true);
});

test('estoque zerado de produto que vendia é risco de estoque, responsabilidade do cliente', () => {
  const r = montar([loja({ Z1: item({ e: 0, d: 0, ne: 'zerado' }) })]);
  assert.equal(prod(r, 'Z1').classe, 'risco_estoque');
  assert.equal(op(r, 'Z1').responsavel, 'cliente');
});

test('muita visita e pouca conversão vira otimização de conversão', () => {
  const qualidade = { mediana_conversao: 4, itens: { C1: { vis: 2000, conv: 1 } } };
  const r = montar([loja({ C1: item({ u30: 20, u14: 10 }) }, { qualidade })]);
  assert.equal(prod(r, 'C1').classe, 'otimizacao_conversao');
  // 2000 visitas × (70% de 4% − 1%) × R$ 100
  assert.equal(op(r, 'C1').potencial_faturamento, Math.round(2000 * (2.8 - 1) / 100 * 100));
});

test('ACOS acima do limite do motor de ADS vira defesa de rentabilidade', () => {
  const crescimento = { familias: [{ item_ids: ['D1'], gasto: 500, faturamento_ads: 2000, limite_acos: 15, unidades: 20 }] };
  const r = montar([loja({ D1: item() }, { crescimento })]);
  assert.equal(prod(r, 'D1').classe, 'defesa_rentabilidade');
  assert.equal(prod(r, 'D1').acos, 25);
});

test('queda de vendas vira recuperação; produto do Raio-X fica fora da Caixa', () => {
  const raioX = { caiu: [{ id: 'R1', mkt: 'ml', conta: '111', antes: 1000, agora: 300, perdaSem: 700, causas: [{ t: 'estoque zerou em uma variação' }] }] };
  const r = montar([loja({ R1: item({ u30: 30, u14: 5 }) })], { raioX });
  assert.equal(prod(r, 'R1').classe, 'recuperacao');
  assert.equal(op(r, 'R1').naCaixa, true);
  assert.match(op(r, 'R1').acao, /estoque zerou/);
});

test('uma oportunidade por produto e totais sem dupla contagem', () => {
  const its = { A1: item({ u30: 40, u14: 24, e: 60, d: 35 }), A2: item({ m: -5, aa: 0, nm: 'negativa' }), A3: item({ e: 0, d: 0, ne: 'zerado' }) };
  const r = montar([loja(its)]);
  const ids = r.oportunidades.filter(o => o.produto_id).map(o => o.produto_id);
  assert.equal(new Set(ids).size, ids.length);
  const soma = r.oportunidades.reduce((s, o) => s + (o.potencial_lucro > 0 ? o.potencial_lucro : 0), 0);
  assert.equal(r.resumo.potencial_lucro, Math.round(soma));
});

test('ordem por impacto: lucro × confiança ÷ esforço', () => {
  const its = { G: item({ n: 'Grande', p: 500, u30: 40, u14: 24, e: 500, d: 300 }), P: item({ n: 'Pequeno', p: 20, u30: 40, u14: 24, e: 500, d: 300 }) };
  const r = montar([loja(its)]);
  const ord = r.oportunidades.map(o => o.produto_id);
  assert.ok(ord.indexOf('G') < ord.indexOf('P'));
  assert.ok(r.oportunidades.every((o, i, a) => i === 0 || a[i - 1].prioridade >= o.prioridade));
});

test('pouco histórico fica em validação, sem oportunidade', () => {
  const r = montar([loja({ V1: item({ u30: 2, u14: 1 }) })]);
  assert.equal(prod(r, 'V1').classe, 'validacao');
  assert.equal(op(r, 'V1'), undefined);
});

test('loja sem dados é listada e não quebra; ids levam a conta (sem misturar lojas)', () => {
  const r = montar([loja({}), loja({ X: item() }, { conta: '222' }), loja({ X: item() }, { mkt: 'shopee', conta: '333' })]);
  assert.deepEqual(r.resumo.lojas_sem_dados, ['Loja X']);
  const ids = r.oportunidades.map(o => o.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.some(i => i.includes(':222:X')) && ids.some(i => i.includes('shopee:333:X')));
  // custo do produto não sai no resultado (só a margem, que é do próprio cliente)
  assert.ok(r.produtos.every(p => !('c' in p)));
});

test('medição observacional compara a linha de base com o produto hoje', () => {
  const m = G.medir({ em: Date.now() - 8 * 864e5, vd: 2, p: 100, m: 20, conv: 2 }, { vd: 3, p: 100, m: 22, conv: 2.5 });
  assert.equal(m.vd, 50); assert.equal(m.p, 0); assert.equal(m.m, 2); assert.equal(m.conv, 25); assert.equal(m.dias, 8); assert.equal(m.observacional, true);
});

test('Gerente roda o motor e grava numa linha própria; Caixa e menu ligados', () => {
  const raiz = path.join(__dirname, '..');
  const ger = fs.readFileSync(path.join(raiz, 'api/_gerente.js'), 'utf8');
  assert.match(ger, /require\('\.\.\/js\/growth-engine'\)/);
  assert.match(ger, /recurso: 'growth'/);
  const dc = fs.readFileSync(path.join(raiz, 'js/pages-decisoes.js'), 'utf8');
  assert.match(dc, /GLRGrowthAcoes\.salvar/);
  const html = fs.readFileSync(path.join(raiz, 'index.html'), 'utf8');
  for (const f of ['growth-engine', 'growth-acoes', 'pages-oportunidades']) assert.match(html, new RegExp(`js/${f}\\.js`));
  assert.ok(html.indexOf('js/growth-acoes.js') < html.indexOf('js/pages-decisoes.js'));
  // nenhuma escrita em marketplace a partir do Growth Engine
  for (const f of ['js/growth-engine.js', 'js/growth-acoes.js', 'js/pages-oportunidades.js']) assert.doesNotMatch(fs.readFileSync(path.join(raiz, f), 'utf8'), /mcpCall|GLRAcoes\.executar|fetch\(/);
});

test('migration da tabela é aditiva e só para a equipe', () => {
  const sql = fs.readFileSync(path.join(__dirname, '..', 'supabase-growth-acoes.sql'), 'utf8');
  assert.match(sql, /create table if not exists public\.glr_growth_acoes/);
  assert.match(sql, /glr_eh_equipe/);
  assert.match(sql, /as restrictive/);
  assert.doesNotMatch(sql, /drop table|truncate|delete from|alter table [^;]* drop/i);
});

test('Central de oportunidades renderiza, escapa HTML e grava status no navegador sem a tabela', async () => {
  const vm = require('node:vm');
  const raiz = path.join(__dirname, '..');
  const g = montar([loja({ A1: item({ n: 'Campeão <script>x</script>', u30: 40, u14: 24, vd: 1.7, e: 60, d: 35 }), P1: item({ n: 'Perde', m: -10, aa: 0, nm: 'negativa' }) })]);
  const storage = new Map(), root = { innerHTML: '' };
  const el = { set innerHTML(v) {}, querySelector: s => s === '#op-root' ? root : null };
  let handler;
  const semTabela = { error: { code: '42P01', message: 'relation "glr_growth_acoes" does not exist' } };
  const q = res => { const o = { select: () => o, eq: () => o, order: () => o, limit: () => o, maybeSingle: () => Promise.resolve(res.single), upsert: () => Promise.resolve(semTabela), then: (a, b) => Promise.resolve(res).then(a, b) }; return o; };
  const ctx = {
    console, Date, Math, JSON, Promise, Map, Set, Number, String, Object, Array, isNaN, setTimeout,
    localStorage: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, v) },
    GLR: { clientes: [{ id: 7, nome: 'Cliente', gestorId: 'g' }], gestores: [{ id: 'g', nome: 'Ana' }], quandoClientes: f => f(), ctx: { cliente: () => '' }, estado: () => 'erro', avisar: () => {}, confirmar: async () => true, perguntar: async () => '' },
    Router: { register: (k, f) => { handler = f; }, navigate: () => {} },
    _sb: { auth: { getUser: async () => ({ data: { user: { email: 'a@b.test' } } }) },
      from: t => t === 'glr_growth_acoes' ? q(semTabela) : q({ data: [{ conta_id: 'cliente:7', em: g.em, resumo: g.resumo, ops: g.oportunidades }], single: { data: { produtos: g.produtos, em: g.em } } }) },
  };
  ctx.window = ctx; vm.createContext(ctx);
  for (const f of ['growth-engine', 'growth-acoes', 'pages-oportunidades']) vm.runInContext(fs.readFileSync(path.join(raiz, 'js', f + '.js'), 'utf8'), ctx);
  handler({}, el);
  await new Promise(r => setTimeout(r, 20));
  assert.match(root.innerHTML, /Potencial de faturamento/);
  assert.match(root.innerHTML, /Campeão &lt;script&gt;/);
  assert.doesNotMatch(root.innerHTML, /<script>x/);
  assert.match(root.innerHTML, /ficam só neste navegador/);
  const id = g.oportunidades.find(o => o.produto_id === 'A1').id;
  await ctx._opStatus(id, 'aprovada');
  const salvo = JSON.parse(storage.get('glr_growth_status_v1'))[id];
  assert.equal(salvo.status, 'aprovada');
  assert.equal(salvo.responsavel, 'Ana');
  assert.equal(salvo.linha_base.u30, 40);
  assert.equal(salvo.historico.at(-1).para, 'aprovada');
  ctx._opAba('produtos'); ctx._opFiltro('cli', '7');
  await new Promise(r => setTimeout(r, 20));
  assert.match(root.innerHTML, /Escala agressiva/);
  assert.match(root.innerHTML, /Operação com prejuízo/);
});
