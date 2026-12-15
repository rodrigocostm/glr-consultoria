// Financeiro (dez/2026): a carteira Shopee mostrava o texto cru do provedor ("Você tem 160 contas
// conectadas. Seu plano cobre até 100… upgrade… wa.me/…"). A recusa é instantânea e falsa: a chamada
// tenta de novo mais vezes e, se não der, a tela mostra um aviso nosso, sem link nem contato.
const { test } = require('node:test'); const assert = require('node:assert/strict');
const fs = require('node:fs'); const vm = require('node:vm');
function api(respostas) {
  const ctx = { window: {}, console, setTimeout: f => f(), fetch: async () => ({}) }; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync('js/marketplace-api.js', 'utf8') + '\nwindow.API = typeof MarketplaceAPI !== "undefined" ? MarketplaceAPI : window.MarketplaceAPI;', ctx);
  const A = ctx.window.API; let n = 0;
  A._call = async () => { const r = respostas[Math.min(n++, respostas.length - 1)]; if (r instanceof Error) throw r; return r; };
  return { A, chamadas: () => n };
}
const recusa = new Error('Você tem 160 contas conectadas. Seu plano cobre até 100. Para usar 160 contas, faça upgrade. Entre em contato: https://wa.me/5511');
test('recusa instável é repetida e passa quando a Tiops volta', async () => {
  const { A, chamadas } = api([recusa, recusa, recusa, recusa, { ok: 1 }]);
  assert.deepEqual(await A.call('shopee_get_wallet_transactions', {}), { ok: 1 }); assert.equal(chamadas(), 5);
});
test('recusa que persiste vira aviso nosso, sem link nem pedido de upgrade', async () => {
  const { A } = api([recusa]);
  await assert.rejects(A.call('shopee_get_wallet_transactions', {}), e => !/wa\.me|upgrade|plano|https?:/i.test(e.message) && /Marketplace Connect/.test(e.message));
});
test('Financeiro troca texto do provedor guardado no cache e escapa o aviso', () => {
  const js = fs.readFileSync('js/pages-financeiro.js', 'utf8');
  assert.ok(js.includes('wa\\.me|www\\.|plano|upgrade|contato'));
  assert.doesNotMatch(js, /erro: String\(eCart\.message/);
});
