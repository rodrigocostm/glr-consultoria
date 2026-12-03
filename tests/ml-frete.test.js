const { test } = require('node:test');
const assert = require('node:assert/strict');
const { conferirFreteCompartilhado, conciliarFreteCompartilhado, compradorNaOrdem } = require('../api/_ml-frete');
const { calcularPedido } = require('../api/_vendas-prejuizo');
const base = { liquido: 127.50, valor: 250, tarifa: 22.50, compradorInformado: 78.50,
  vendedorId: '123', custos: { receiver: { cost: 78.50 }, senders: [{ user_id: 123, cost: 21.50 }] } };

test('restaura somente o crédito do comprador: frete do vendedor já entra no líquido', () => {
  const c = conciliarFreteCompartilhado(base);
  assert.equal(c.liquido, 206);
  assert.equal(c.frete, 21.50);
  assert.equal(c.comprovacao.frete_total, 100);
  const p = calcularPedido({ marketplace: 'ml', conta_id: '123', pedido_id: '12', situacao: 'valido',
    valor_bruto: base.valor, liquido: c.liquido, frete: c.frete, taxas: { ml_frete_conciliado: c.comprovacao },
    itens: [{ item_id: 'produto', qtd: 1 }] }, { catalogo: { produto: 170 } });
  assert.equal(p.resultado, 36);
  assert.equal(p.freteComprador, 78.50);
  assert.equal(p.status, 'sem_prejuizo');
});

test('não mexe em repasse já líquido, descontos não explicados, nem dados incompletos', () => {
  for (const mudanca of [{ liquido: 206 }, { liquido: 114 }, { tarifa: null }, { compradorInformado: null },
    { compradorInformado: 50 }, { vendedorId: '456' }, { custos: {} },
    { custos: { ...base.custos, senders: [...base.custos.senders, ...base.custos.senders] } }]) {
    assert.equal(conciliarFreteCompartilhado({ ...base, ...mudanca }), null);
  }
});

test('não aplica o crédito a vários pedidos de um pacote', async () => {
  const pedido = { conta_id: '123', pedido_id: '12', valor_bruto: base.valor,
    taxas: { tarifa_venda: base.tarifa, pack_id: 333, ml_envio_id: '456', ml_frete_comprador: base.compradorInformado } };
  const caminhos = [];
  const multi = await conferirFreteCompartilhado(pedido, base.liquido, async path => {
    caminhos.push(path);
    return { data: { orders: [{ id: 12 }, { id: 13 }] } };
  });
  assert.equal(multi, null);
  assert.deepEqual(caminhos, ['/packs/333']);
  caminhos.length = 0;
  const c = await conferirFreteCompartilhado(pedido, base.liquido, async path => {
    caminhos.push(path);
    return { data: path.startsWith('/packs/') ? { orders: [{ id: 12 }] } : base.custos };
  });
  assert.deepEqual(caminhos, ['/packs/333', '/shipments/456/costs']);
  assert.equal(c.liquido, 206);
});

test('captura o frete do comprador sem multiplicá-lo pelos pagamentos', () => {
  assert.equal(compradorNaOrdem({ shipping_cost: 15 }), 15);
  assert.equal(compradorNaOrdem({ payments: [{ shipping_cost: 15 }, { shipping_cost: 15 }] }), 15);
  assert.equal(compradorNaOrdem({ payments: [{ shipping_cost: 15 }, { shipping_cost: 9 }] }), null);
  assert.equal(compradorNaOrdem({ total_amount: 20, paid_amount: 25 }), 5);
});
