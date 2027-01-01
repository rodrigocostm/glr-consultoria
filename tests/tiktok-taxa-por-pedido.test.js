const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const ctx = { window: {}, console };
for (const file of ['base-dados', 'pedido-base', 'margem-lucro']) {
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../js/' + file + '.js'), 'utf8'), ctx);
}
const BD = ctx.window.BaseDados;

test('tabela do TikTok por item: 6% + R$ 6 a partir de R$ 50, 10% + R$ 4 abaixo, por unidade', () => {
  assert.equal(BD.tabelaTikTok([{ preco: 229.91, qtd: 1 }]), 19.79);          // acerto real: 13,79 + 6
  assert.equal(BD.tabelaTikTok([{ preco: 30, qtd: 2 }]), 14);                 // 2 × (3 + 4)
  assert.equal(BD.tabelaTikTok([{ preco: 50, qtd: 1 }, { preco: 49.99, qtd: 1 }]), 9 + 9);
  assert.equal(BD.tabelaTikTok([]), null);
  assert.equal(BD.tabelaTikTok(null), null);
});

test('extra da conta vem dos pedidos acertados e precisa de 10', () => {
  // pedido real (Compra Comprador, dez/2026): base 229,91, repasse 179,09 → extra = (229,91 − 179,09 − 19,79) / 229,91
  const um = { conta: 'a', base: 229.91, liquido: 179.09, itens: [{ preco: 229.91, qtd: 1 }] };
  const ex = BD.taxaExtraTikTokPorConta(Array(10).fill(um));
  assert.equal(ex.a.toFixed(4), '0.1350');
  assert.deepEqual({ ...BD.taxaExtraTikTokPorConta(Array(9).fill(um)) }, {});
  // devolvido depois do repasse (líquido ≤ 0) não entra
  assert.deepEqual({ ...BD.taxaExtraTikTokPorConta([...Array(9).fill(um), { ...um, liquido: -5 }]) }, {});
});

test('repasse estimado = base − tabela − extra × base', () => {
  const itens = [{ preco: 229.91, qtd: 1 }];
  // bruto 206,92 + cupom da TikTok 22,99 = base 229,91; extra 13,5% → 229,91 − 19,79 − 31,04
  assert.equal(BD.estimarRepasse('TikTok Shop', 206.92, 0.135, 22.99, itens), 179.08);
  // sem extra da conta: o padrão de 12%
  assert.equal(BD.taxaFixaPorPlataforma('TikTok Shop'), 0.12);
  assert.equal(BD.estimarRepasse('tiktok', 206.92, BD.taxaFixaPorPlataforma('tiktok'), 22.99, itens), 182.53);
  // outros canais não mudam
  assert.equal(BD.taxaFixaPorPlataforma('Shopee'), null);
  assert.equal(BD.estimarRepasse('shopee', 100, 0.2), 80);
});

test('Vendas usa o extra da conta e os itens do pedido', () => {
  ctx.window.BaseDados.custoProdutosPedido = () => 100;
  const pedido = ctx.window.GLRPedidoBase.mapear('tiktok', {
    pedido_id: 'x', valor_bruto: 206.92, valor_itens: 229.91, liquido: null, situacao: 'valido', criado_em: '2026-12-16',
    itens: [{ nome: 'Armário', qtd: 1, preco: 229.91, item_id: '1' }],
  }, 'loja');
  const r = ctx.window.GLR_Margem.calcularLucroPedido(pedido, { taxaExtraTikTok: { loja: 0.135 } });
  assert.equal(r.liquido, 179.08);
});
