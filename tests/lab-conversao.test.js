const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const L = require('../js/lab-conversao.js');

// pedido às 15h BRT do dia d
const ped = (d, itens) => ({ criado_em: `${d}T18:00:00Z`, itens });
const dias = (ini, n) => Array.from({ length: n }, (_, i) => new Date(Date.parse(`${ini}T12:00:00Z`) + i * 864e5).toISOString().slice(0, 10));
const exp = { id: 'e1', cliente_id: '7', marketplace: 'ml', conta_id: '1', produto_id: 'MLB1', mudanca: 'foto', inicio: '2026-03-01', fim: '2026-03-07', status: 'ativo' };
function pedidos(unAntes, unDepois, lojaAntes = 1000, lojaDepois = 1000, precoDepois = 50) {
  return [...dias('2026-02-22', 7).map(d => ped(d, [{ item_id: 'MLB1', qtd: unAntes, preco: 50 }, { item_id: 'X', qtd: 1, preco: lojaAntes }])),
    ...dias('2026-03-01', 7).map(d => ped(d, [{ item_id: 'MLB1', qtd: unDepois, preco: precoDepois }, { item_id: 'X', qtd: 1, preco: lojaDepois }]))];
}

test('lab: janelas com a mesma duração antes e depois', () => {
  const J = L.janelas(exp);
  assert.deepStrictEqual(J, { dias: 7, antes: { ini: '2026-02-22', fim: '2026-02-28' }, depois: { ini: '2026-03-01', fim: '2026-03-07' } });
  assert.strictEqual(L.fase(exp, '2026-02-28'), 'planejado');
  assert.strictEqual(L.fase(exp, '2026-03-03'), 'rodando');
  assert.strictEqual(L.fase(exp, '2026-03-08'), 'pronto');
});

test('lab: conversão subiu, sem interferência = funcionou; antes fica congelado', () => {
  const m = L.medir({ exp, hoje: '2026-03-08', pedidos: pedidos(2, 3), visitas: { antes: 700, depois: 700 }, margem: 20 });
  assert.strictEqual(m.completo, true);
  assert.strictEqual(m.metrica, 'conversao');
  assert.strictEqual(m.variacao.conversao, 50);
  assert.strictEqual(m.sugestao, 'funcionou');
  assert.strictEqual(m.antes.congelado, true);
  assert.strictEqual(m.antes.lucro, 140); // 700 × 20%
  // segunda medição usa o antes congelado, mesmo sem os pedidos antigos
  const m2 = L.medir({ exp: { ...exp, medicao: m }, hoje: '2026-03-09', pedidos: pedidos(0, 3).slice(7), visitas: { depois: 700 } });
  assert.strictEqual(m2.antes.unidades, 14);
  assert.strictEqual(m2.sugestao, 'funcionou');
});

test('lab: janela aberta não sugere conclusão e compara por dia', () => {
  const m = L.medir({ exp, hoje: '2026-03-04', pedidos: pedidos(2, 2) });
  assert.strictEqual(m.completo, false); assert.strictEqual(m.dias_depois, 3);
  assert.strictEqual(m.sugestao, null); assert.match(m.motivo, /Faltam 4/);
  assert.strictEqual(m.variacao.faturamento, 0);
});

test('lab: a loja inteira desconta a sazonalidade', () => {
  // produto +50%, loja toda +50% → ajustado 0 → sem efeito
  const m = L.medir({ exp, hoje: '2026-03-08', pedidos: pedidos(2, 3, 1000, 1500) });
  assert.strictEqual(m.metrica, 'ajustada');
  assert.ok(Math.abs(m.variacao.ajustada) < 1);
  assert.strictEqual(m.sugestao, 'sem_efeito');
});

test('lab: outra mudança no mesmo anúncio ou preço mexido deixa inconclusivo', () => {
  const outro = { ...exp, id: 'e2', mudanca: 'titulo', inicio: '2026-03-03', fim: '2026-03-10' };
  const m = L.medir({ exp, hoje: '2026-03-08', pedidos: pedidos(2, 3), visitas: { antes: 700, depois: 700 }, outros: [exp, outro] });
  assert.strictEqual(m.sugestao, 'inconclusivo'); assert.match(m.interferencias[0], /Outro teste/);
  const p = L.medir({ exp, hoje: '2026-03-08', pedidos: pedidos(2, 3, 1000, 1000, 40), visitas: { antes: 700, depois: 700 } });
  assert.strictEqual(p.sugestao, 'inconclusivo'); assert.match(p.interferencias[0], /preço médio/);
  const acoes = [{ id: 'x', produto_id: 'MLB1', conta_id: '1', titulo: 'Escalar', historico: [{ em: '2026-03-02T15:00:00Z', para: 'executada' }] }];
  assert.strictEqual(L.medir({ exp, hoje: '2026-03-08', pedidos: pedidos(2, 3), acoes }).sugestao, 'inconclusivo');
});

test('lab: preço que vende mais e lucra menos piorou; sem margem não inventa lucro', () => {
  const e = { ...exp, mudanca: 'preco' };
  // preço 50 → 40 com margem 30%: custo 35/un.; lucro/dia 2×15=30 → 4×5=20 (−33%), faturamento 100 → 160
  const m = L.medir({ exp: e, hoje: '2026-03-08', pedidos: pedidos(2, 4, 1000, 1000, 40), margem: 30 });
  assert.ok(m.variacao.faturamento > 0);
  assert.ok(m.variacao.lucro < -30);
  assert.strictEqual(m.sugestao, 'piorou'); assert.match(m.motivo, /lucro estimado caiu/);
  const s = L.medir({ exp, hoje: '2026-03-08', pedidos: pedidos(2, 3) });
  assert.strictEqual(s.antes.lucro, null); assert.strictEqual(s.depois.lucro, null); assert.ok(s.avisos.some(a => /Sem margem/.test(a)));
});

test('lab: amostra pequena e datas especiais', () => {
  const pouco = [ped('2026-02-25', [{ item_id: 'MLB1', qtd: 1, preco: 50 }]), ped('2026-03-02', [{ item_id: 'MLB1', qtd: 2, preco: 50 }])];
  const m = L.medir({ exp, hoje: '2026-03-08', pedidos: pouco });
  assert.strictEqual(m.sugestao, 'inconclusivo'); assert.match(m.motivo, /Amostra pequena/);
  assert.deepStrictEqual(L.datasEspeciais('2026-11-20', '2026-11-30'), ['Black Friday']);
  assert.deepStrictEqual(L.datasEspeciais('2026-03-01', '2026-03-07'), []);
});

test('lab: SQL aditivo, só equipe, portal bloqueado', () => {
  const sql = fs.readFileSync(path.join(__dirname, '../supabase-growth-experimentos.sql'), 'utf8');
  assert.match(sql, /create table if not exists public\.glr_growth_experimentos/);
  assert.match(sql, /glr_eh_equipe/); assert.match(sql, /as restrictive/);
  assert.doesNotMatch(sql, /drop table|truncate|delete from|revoke/i);
  assert.doesNotMatch(sql, /for delete/i);
});

test('lab: ligado no Gerente, no menu e na Central', () => {
  const g = fs.readFileSync(path.join(__dirname, '../api/_gerente.js'), 'utf8');
  assert.match(g, /require\('\.\.\/js\/lab-conversao'\)/); assert.match(g, /medirExperimentos\(/); assert.match(g, /glr_growth_experimentos/);
  assert.match(fs.readFileSync(path.join(__dirname, '../api/agente-cron.js'), 'utf8'), /sbSelect, sbUpsert, sbUpdate, lerStorage, anthropicKey/);
  const idx = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
  assert.match(idx, /data-page="laboratorio"/); assert.ok(idx.indexOf('lab-conversao.js') < idx.indexOf('pages-laboratorio.js'));
  assert.match(fs.readFileSync(path.join(__dirname, '../js/nav.js'), 'utf8'), /'laboratorio'/);
  assert.match(fs.readFileSync(path.join(__dirname, '../js/pages-oportunidades.js'), 'utf8'), /Testar no laboratório/);
});

test('lab: tela renderiza com escape e mostra a medição', async () => {
  const src = fs.readFileSync(path.join(__dirname, '../js/pages-laboratorio.js'), 'utf8');
  const m = L.medir({ exp, hoje: '2026-03-08', pedidos: pedidos(2, 3), visitas: { antes: 700, depois: 700 }, margem: 20 });
  const linhas = [{ ...exp, produto_nome: '<img src=x onerror=alert(1)>', hipotese: 'Foto nova', medicao: m, historico: [] }];
  const q = { select() { return q; }, order() { return q; }, limit() { return Promise.resolve({ data: linhas, error: null }); }, eq() { return q; }, maybeSingle() { return Promise.resolve({ data: null, error: null }); } };
  const root = { innerHTML: '' };
  const el = { innerHTML: '', querySelector: () => root };
  let pagina;
  const ctx = { console, Date, JSON, Math, String, Number, Object, Array, Set, Map, Promise, parseInt, parseFloat, isNaN,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    Router: { register: (n, f) => { pagina = f; } }, GLRLab: L,
    GLR: { clientes: [{ id: '7', nome: 'Cliente Sete' }], gestores: [], quandoClientes() {}, estado: () => '', ctx: { cliente: () => '' } },
    _sb: { from: () => q, auth: { getUser: () => Promise.resolve({ data: { user: { email: 'a@b' } } }) } } };
  ctx.window = ctx;
  vm.runInNewContext(src, ctx);
  pagina({}, el);
  await new Promise(r => setTimeout(r, 10));
  assert.match(root.innerHTML, /Cliente Sete/);
  assert.doesNotMatch(root.innerHTML, /<img src=x/);
  ctx.window._lbAbrir('e1');
  assert.match(root.innerHTML, /Sugestão: Funcionou/);
  assert.match(root.innerHTML, /ajustado pela loja/);
});
