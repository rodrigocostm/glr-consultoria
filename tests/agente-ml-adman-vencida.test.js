const { test } = require('node:test');
const assert = require('node:assert/strict');
const { admanRecusada } = require('../api/_agente-ml');

const cli = erro => { let n = 0; return { get n() { return n; }, chamar: async () => { n++; if (erro) throw new Error(erro); return { date: '2026-12-31' }; } }; };

test('assinatura vencida da Adman: modo autônomo volta a sugerir', async () => {
  admanRecusada._limpar();
  assert.equal(await admanRecusada(cli("This user's AdMan subscription has expired. To keep using the MCP tools, renew the subscription")), true);
});

test('Adman respondendo: segue no modo autônomo', async () => {
  admanRecusada._limpar();
  assert.equal(await admanRecusada(cli(null)), false);
});

test('falha de rede não desliga o modo autônomo', async () => {
  admanRecusada._limpar();
  assert.equal(await admanRecusada(cli('fetch failed')), false);
});

test('confere uma vez a cada 10 minutos', async () => {
  admanRecusada._limpar();
  const c = cli(null);
  await admanRecusada(c, 1000); await admanRecusada(c, 2000);
  assert.equal(c.n, 1);
  await admanRecusada(c, 1000 + 11 * 60000);
  assert.equal(c.n, 2);
});
