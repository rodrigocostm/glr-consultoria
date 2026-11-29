const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const C = require('../js/inteligencia-coletiva.js');
const P = require('../js/plano-90.js');

const exp = (cli, conclusao, v, extra = {}) => ({ cliente_id: cli, marketplace: 'ml', mudanca: 'foto', status: 'concluido', conclusao, op_id: `otimizacao_conversao:ml:1:${cli}`,
  medicao: { metrica: 'conversao', variacao: { conversao: v } }, aprendizado: 'Foto com o produto em uso na Loja Bonita converteu mais, MLB1234567, R$ 1.200', ...extra });

test('coletiva: estratégia validada só com o mínimo de operações e sem identificar ninguém', () => {
  const b = C.build({ experimentos: [exp('1', 'funcionou', 20), exp('2', 'funcionou', 30), exp('3', 'funcionou', 10), exp('3', 'sem_efeito', 2), exp('2', 'funcionou', 25), exp('1', 'inconclusivo', null)], nomes: ['Loja Bonita'] });
  const s = b.estrategias.find(x => x.id === 'lab:foto:ml');
  assert.strictEqual(s.status, 'validada');
  assert.strictEqual(s.operacoes, 3); assert.strictEqual(s.funcionou, 4); assert.strictEqual(s.taxa, 80);
  assert.strictEqual(s.efeito_mediano, 20);
  assert.strictEqual(s.inconclusivo, 1);
  const txt = JSON.stringify(b);
  for (const proibido of ['Loja Bonita', 'MLB1234567', '1.200', '"cliente_id"', 'produto_id']) assert.ok(!txt.includes(proibido), proibido);
  assert.match(s.aprendizados[0], /\[cliente\].*\[anúncio\].*\[valor\]/);
  assert.match(s.contexto, /conversão/);
});

test('coletiva: abaixo do mínimo fica em formação, sem números', () => {
  const b = C.build({ experimentos: [exp('1', 'funcionou', 20), exp('2', 'funcionou', 30), exp('2', 'funcionou', 30), exp('1', 'funcionou', 30), exp('1', 'funcionou', 30)] });
  const s = b.estrategias[0];
  assert.strictEqual(s.status, 'em_formacao');
  assert.strictEqual(s.taxa, null); assert.strictEqual(s.operacoes, null); assert.deepStrictEqual(s.aprendizados, []);
  assert.strictEqual(s.n, 5);
});

test('coletiva: ajustes de ADS medidos e ações da Central entram como fontes', () => {
  const ads = ['a', 'b', 'c', 'd', 'e'].map((c, i) => ({ conta_id: c, dados: { marketplace: 'ml', budget_de: 50, budget_para: 60, medicao: { veredito: i < 1 ? 'piorou' : 'melhorou' } } }));
  ads.push({ conta_id: 'z', dados: { roas_de: 5, roas_para: 4, medicao: { veredito: 'neutro' } } });
  const acoes = ['1', '2', '3', '4', '5'].map(c => ({ cliente_id: c, tipo: 'risco_estoque', status: 'sem_efeito' }));
  const b = C.build({ medicoesAds: ads, acoes });
  const o = b.estrategias.find(x => x.id === 'ads:orcamento_mais:ml');
  assert.strictEqual(o.status, 'validada'); assert.strictEqual(o.taxa, 80);
  assert.strictEqual(b.estrategias.find(x => x.id === 'central:risco_estoque').status, 'nao_recomendada');
  assert.strictEqual(b.estrategias.find(x => x.id === 'ads:roas_menos:ml').status, 'em_formacao');
  assert.deepStrictEqual(b.estrategias.map(x => x.status).slice(0, 1), ['validada']);
});

test('coletiva: sugere para o cliente só o que é validado e se aplica às classes dele', () => {
  const b = C.build({ experimentos: ['1', '2', '3', '4', '5'].map(c => exp(c, 'funcionou', 15)) });
  assert.deepStrictEqual(C.paraCliente(b, { escala_agressiva: 3 }), []);
  const l = C.paraCliente(b, { otimizacao_conversao: 4 });
  assert.strictEqual(l.length, 1); assert.match(l[0].texto, /5 de 5 testes em 5 operações.*Testar em 4 produto/);
  const p = P.build({ cliente: { id: 9 }, metricas: {}, contas: [], carteira: l, agora: Date.UTC(2026, 10, 1) });
  assert.deepStrictEqual(p.estrategias.carteira, [l[0].texto]);
});

test('coletiva: ligada no Gerente, no plano e na tela', () => {
  const g = fs.readFileSync(path.join(__dirname, '../api/_gerente.js'), 'utf8');
  assert.match(g, /require\('\.\.\/js\/inteligencia-coletiva'\)/); assert.match(g, /recurso: 'biblioteca'/); assert.match(g, /carteira: coletiva\.paraCliente/);
  assert.match(fs.readFileSync(path.join(__dirname, '../js/pages-plano.js'), 'utf8'), /Funcionou na carteira/);
});

test('coletiva: aba Biblioteca renderiza com escape e onde testar', async () => {
  const src = fs.readFileSync(path.join(__dirname, '../js/pages-laboratorio.js'), 'utf8');
  const bib = C.build({ experimentos: ['1', '2', '3', '4', '5'].map(c => exp(c, 'funcionou', 15, { aprendizado: '<b>foto</b> em uso funciona bem' })) });
  const resposta = sql => sql === 'biblioteca' ? { data: { cursor: bib }, error: null } : { data: [{ conta_id: 'cliente:7', classes: { otimizacao_conversao: 2 } }], error: null };
  const mk = () => { let rec = null; const q = { select() { return q; }, order() { return q; }, limit() { return Promise.resolve({ data: [], error: null }); },
    eq(k, v) { if (k === 'recurso') rec = v; return q; }, maybeSingle() { return Promise.resolve(resposta(rec)); }, then(r, j) { return Promise.resolve(resposta(rec)).then(r, j); } }; return q; };
  const root = { innerHTML: '' }, el = { innerHTML: '', querySelector: () => root };
  let pagina;
  const ctx = { console, Date, JSON, Math, String, Number, Object, Array, Set, Map, Promise, parseInt, parseFloat, isNaN, setTimeout,
    localStorage: { getItem: k => k === 'glr_lab_sel' ? '{"aba":"biblioteca"}' : null, setItem() {}, removeItem() {} },
    Router: { register: (n, f) => { pagina = f; } }, GLRLab: require('../js/lab-conversao.js'),
    GLR: { clientes: [{ id: '7', nome: 'Cliente Sete' }], gestores: [], quandoClientes() {}, estado: () => '', ctx: { cliente: () => '' } },
    _sb: { from: () => mk(), auth: { getUser: () => Promise.resolve({ data: { user: null } }) } } };
  ctx.window = ctx;
  vm.runInNewContext(src, ctx);
  pagina({}, el);
  await new Promise(r => setTimeout(r, 20));
  assert.match(root.innerHTML, /Trocar a foto/);
  assert.match(root.innerHTML, /Validada/);
  assert.match(root.innerHTML, /Onde testar:<\/b> Cliente Sete \(2 produtos\)/);
  assert.doesNotMatch(root.innerHTML, /<b>foto<\/b>/);
});
