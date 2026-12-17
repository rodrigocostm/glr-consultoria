'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const fonte = fs.readFileSync(require.resolve('../js/pages-prazo-despacho.js'), 'utf8');
const copia = x => structuredClone(x);
const contas = [{ marketplace: 'shopee', external_id: '111' }, { marketplace: 'shopee', external_id: '222' }];
function montar(dados = {}, estado = { A: 3, B: 5 }) {
  let registro = { atualizado_em: '2026-12-01T00:00:00Z', dados: copia(dados) };
  let conflito = false;
  const ocultos = new Set(), full = new Set(), semRecibo = new Set(), ja = new Set(), enviados = [];
  const el = { innerHTML: '', querySelector: () => null };
  const ctx = {
    localStorage: { getItem: () => null }, Router: { register(_, f) { f({}, el); } },
    MarketplaceAPI: { listAccounts: async () => contas, async call(a, p) {
      if (a === 'glr_prazo_ler') return { itens: Object.entries(estado).filter(([id]) => !ocultos.has(id)).map(([id, prazo]) => ({ id, prazo, titulo: id, full: full.has(id) })) };
      enviados.push(...p.itens.map(x => ({ ...x, conta: p.conta })));
      return { resultados: p.itens.flatMap(x => {
        if (semRecibo.has(x.id)) return [];
        if ('esperado' in x && estado[x.id] === x.dias) { ja.add(x.id); return [{ id: x.id, ok: true, ja: true, prazo: x.dias }]; }
        if ('esperado' in x && estado[x.id] !== x.esperado) return [{ id: x.id, erro: 'mudou' }];
        estado[x.id] = x.dias;
        return [{ id: x.id, ok: true, prazo: x.dias }];
      }) };
    } },
    GLR: { confirmar: async () => true, avisar() {}, nomeConta: () => 'Mesmo nome' },
    _sb: { from() {
      let next = null, versao = null;
      return {
        select() { return this; }, eq(k, val) { if (k === 'atualizado_em') versao = val; return this; },
        is() { return this; }, update(payload) { next = payload; return this; }, insert(payload) { next = payload; return this; },
        async maybeSingle() {
          if (!next) return { data: copia(registro) };
          if (conflito || versao !== registro.atualizado_em) return { data: null };
          registro = copia(next); return { data: { chave: next.chave } };
        },
      };
    } },
  };
  ctx.window = ctx;
  vm.runInNewContext(fonte, ctx);
  return { ctx, ocultos, full, semRecibo, enviados, ja, el, registro: () => registro, conflitar: () => { conflito = true; } };
}

test('handlers reais: B sumiu do catálogo, A volta para 3, B fica guardado e depois volta para 5', async () => {
  const estado = { A: 3, B: 5 };
  const f = montar({}, estado), w = f.ctx;
  await new Promise(r => setImmediate(r));
  w._prazoMarcar('shopee:111', true);
  await w._prazoLer(); await w._prazoAplicar();
  assert.deepEqual(estado, { A: 10, B: 10 });
  f.ocultos.add('B'); w._prazoModo('voltar');
  await w._prazoLer(); await w._prazoAplicar();
  assert.deepEqual(estado, { A: 3, B: 10 });
  assert.deepEqual(f.registro().dados['shopee:111'].itens, { B: 5 });
  assert.match(f.el.innerHTML, /1 ainda guardado/);
  f.ocultos.delete('B');
  await w._prazoLer(); await w._prazoAplicar();
  assert.deepEqual(estado, { A: 3, B: 5 });
  assert.deepEqual(f.registro().dados, {});
});

test('já restaurado é conferido sem escrita; Full, sem recibo e outro vínculo ficam no backup', async () => {
  const dados = { 'shopee:111': { em: 'v1', itens: { A: null, B: 5, C: 4 }, temporarios: { A: 10, B: 10, C: 10 } }, 'shopee:222': { em: 'v2', itens: { A: 8 } } };
  const f = montar(dados, { A: null, B: 10, C: 10 }), w = f.ctx;
  await new Promise(r => setImmediate(r));
  f.full.add('B'); f.semRecibo.add('C');
  w._prazoMarcar('shopee:111', true); w._prazoModo('voltar');
  await w._prazoLer(); await w._prazoAplicar();
  assert.deepEqual([...f.ja], ['A']);
  assert.deepEqual(f.registro().dados['shopee:111'].itens, { B: 5, C: 4 });
  assert.deepEqual(f.registro().dados['shopee:222'], dados['shopee:222']);
  assert.match(f.el.innerHTML, /marketplace não confirmou/);
});

test('falha ao salvar backup para nova aplicação: não chama marketplace para mudar anúncio', async () => {
  const f = montar(), w = f.ctx;
  await new Promise(r => setImmediate(r));
  w._prazoMarcar('shopee:111', true); await w._prazoLer();
  f.conflitar(); await w._prazoAplicar();
  assert.deepEqual(f.enviados, []);
  assert.match(f.el.innerHTML, /Não consegui salvar os prazos guardados/);
});
