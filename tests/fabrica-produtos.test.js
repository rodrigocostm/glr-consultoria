const test = require('node:test'), assert = require('node:assert');
const F = require('../js/fabrica-produtos');
const fs = require('fs');

test('11 etapas na ordem do roadmap', () => {
  assert.strictEqual(F.ETAPAS.length, 11);
  assert.deepStrictEqual([F.ETAPAS[0].id, F.ETAPAS[4].id, F.ETAPAS[10].id], ['oportunidade', 'aprovacao', 'escala']);
});

test('travas: uma etapa por vez, custos pede custo e preço, aprovação pede nota, cadastro pede anúncio', () => {
  assert.strictEqual(F.mover({ etapa: 'oportunidade' }, 'viabilidade').ok, false);
  assert.strictEqual(F.mover({ etapa: 'oportunidade' }, 'mercado').ok, true);
  assert.match(F.mover({ etapa: 'custos' }, 'aprovacao').motivo, /custo/);
  assert.strictEqual(F.mover({ etapa: 'custos', custo_unit: 40, preco_alvo: 100 }, 'aprovacao').ok, true);
  assert.strictEqual(F.mover({ etapa: 'aprovacao' }, 'desenvolvimento', '').ok, false);
  assert.strictEqual(F.mover({ etapa: 'aprovacao' }, 'desenvolvimento', 'Cliente aprovou por WhatsApp em 29/11').ok, true);
  assert.strictEqual(F.mover({ etapa: 'cadastro', item_ids: [] }, 'lancamento').ok, false);
  const l = F.mover({ etapa: 'cadastro', item_ids: ['MLB1'] }, 'lancamento'); assert.ok(l.ok && l.lancar);
  assert.strictEqual(F.mover({ etapa: 'conteudo' }, 'mercado', '').ok, false);
  assert.strictEqual(F.mover({ etapa: 'conteudo' }, 'mercado', 'fornecedor mudou').ok, true);
  assert.strictEqual(F.margemBruta({ custo_unit: 40, preco_alvo: 100 }), 60);
});

test('sugestões vêm só de medições do sistema, com fonte, e não repetem o que já está no pipeline', () => {
  const expansao = { em: '2026-11-28T05:00:00Z', oportunidades: [
    { nome: 'Mesa de cabeceira', alvo: 'shopee', fonte: { item_id: 'MLB1' }, unid30: 40, receita30: 11000, unid_est: 20, receita_est: 5500, temConta: true },
    { nome: 'Gaveteiro', alvo: 'amazon', fonte: { item_id: 'MLB2' }, unid30: 9, receita30: 2800, unid_est: 1.4, receita_est: 420, temConta: false }] };
  const concorrencia = [{ conta_id: '123', cursor: { produtos: [{ produto: { titulo: 'Armário aéreo', receita30: 9000 }, achados: [{ tipo: 'termo_em_alta', termo: 'armario aereo grande', fonte: 'Tiops / Mercado Livre — tendências', consultado_em: '2026-11-29T07:00:00Z' }] }] } }];
  const s = F.sugestoes({ expansao, concorrencia, existentes: ['exp:amazon:MLB2'] });
  assert.deepStrictEqual(s.map(x => x.origem_ref), ['exp:shopee:MLB1', 'conc:armario aereo grande']);
  assert.ok(s.every(x => x.fonte && x.descricao));
  assert.deepStrictEqual(F.sugestoes({}), []);
});

test('resultado dos lançados: só pedidos depois do lançamento e dos anúncios ligados; lucro só com margem', () => {
  const pedidos = [
    { criado_em: '2026-11-01T15:00:00Z', itens: [{ item_id: 'MLB9', qtd: 1, preco: 100 }] },
    { criado_em: '2026-11-20T15:00:00Z', itens: [{ item_id: 'MLB9', qtd: 2, preco: 100 }, { item_id: 'X', qtd: 1, preco: 50 }] },
    { criado_em: '2026-11-25T15:00:00Z', itens: [{ item_id: 'mlb9', qtd: 1, preco: 100 }] },
  ];
  const p = { lancado_em: '2026-11-10', item_ids: ['MLB9'] };
  const r = F.resultado(p, pedidos, { hoje: '2026-11-29' });
  assert.deepStrictEqual([r.unidades, r.faturamento, r.pedidos, r.lucro, r.sem_custo], [2, 200, 1, null, true]);
  assert.strictEqual(F.resultado(p, pedidos, { margem: 20, hoje: '2026-11-29' }).lucro, 40);
  assert.strictEqual(F.resultado({ item_ids: ['MLB9'] }, pedidos), null);
});

test('meta pela capacidade real; sem histórico vira referência', () => {
  const ref = F.meta([], { canaisComConta: 2, hoje: '2026-11-29' });
  assert.deepStrictEqual([ref.lancamentos_90d, ref.referencia], [2, true]);
  const hist = [{ lancado_em: '2026-10-01' }, { lancado_em: '2026-08-01' }, { lancado_em: '2026-07-01' }, { lancado_em: '2025-01-01' }];
  const m = F.meta(hist, { hoje: '2026-11-29' });
  assert.deepStrictEqual([m.lancados_180d, m.ritmo_90d, m.lancamentos_90d, m.referencia], [3, 1.5, 2, false]);
});

test('migration é aditiva, com RLS de equipe e portal isolado, sem DELETE', () => {
  const sql = fs.readFileSync(require.resolve('../supabase-growth-produtos.sql'), 'utf8').replace(/--[^\n]*/g, '');
  assert.ok(/create table if not exists public\.glr_growth_produtos/.test(sql));
  assert.ok(!/\b(drop|delete|truncate|alter table [^\n]* drop)\b/i.test(sql));
  assert.ok(/portal_isolado/.test(sql) && /glr_eh_equipe/.test(sql));
  assert.ok(!/for delete/i.test(sql));
});

test('Gerente mede os lançados e grava só a coluna resultado', () => {
  const src = fs.readFileSync(require.resolve('../api/_gerente.js'), 'utf8');
  assert.match(src, /medirLancados\(sbSelect, h\.sbUpdate/);
  assert.match(src, /sbUpdate\('glr_growth_produtos', `id=eq\.\$\{encodeURIComponent\(p\.id\)\}`, \{ resultado:/);
});
