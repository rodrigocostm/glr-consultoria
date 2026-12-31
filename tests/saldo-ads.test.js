// Saldo de ADS da Shopee: valor da recarga e o pedido ao cliente (portal e Fila).
const test = require('node:test'), assert = require('node:assert/strict');
const SA = require('../api/_saldo-ads'), PC = require('../api/_portal-cliente');

test('recarga cobre 14 dias no ritmo atual, menos o saldo, em múltiplos de R$ 50', () => {
  assert.equal(SA.recarga(3, 50), 700);
  assert.equal(SA.recarga(120, 50), 600);
  assert.equal(SA.recarga(800, 50), 0);
  assert.equal(SA.recarga(0, 2), 50);
  assert.equal(SA.recarga(0, null), null);
  assert.equal(SA.vendaAdsDia(7000), 1000); assert.equal(SA.vendaAdsDia(0), null);
});

test('pedido só para zerado ou acabando hoje, somando as lojas', () => {
  assert.equal(SA.pedido([{ nome: 'A', nivel: 'baixo', recarga: 300 }, { nome: 'B', nivel: 'ok', recarga: 0 }]), null);
  const um = SA.pedido([{ nome: 'Loja A', nivel: 'zerado', recarga: 700 }]);
  assert.equal(um.total, 700); assert.match(um.texto, /^A loja Loja A está sem saldo de anúncios e os anúncios pararam/); assert.match(um.texto, /R\$ 700/);
  const dois = SA.pedido([{ nome: 'A', nivel: 'zerado', recarga: 700 }, { nome: 'B', nivel: 'critico', recarga: 350 }, { nome: 'C', nivel: 'baixo', recarga: 200 }]);
  assert.equal(dois.total, 1050); assert.equal(dois.lojas, 2); assert.match(dois.texto, /A \(R\$ 700\), B \(R\$ 350\)/); assert.match(dois.texto, /acabando hoje/);
});

test('portal mostra o valor da recarga quando o monitor tem a loja; sem ele, segue o passo de implantação', () => {
  const contas = [{ mkt: 'shopee', id: '900', ext: '900', nome: 'Loja' }];
  const comSaldo = PC.status({ contas, conexoes: {}, onboarding: { passos: [{ id: 'saldo', ok: true }] }, saldo: { 900: { nome: 'Loja', nivel: 'critico', recarga: 400 } } });
  const p = comSaldo.passos.find(x => x.id === 'saldo'); assert.equal(p.ok, false); assert.match(p.texto, /R\$ 400/);
  const ok = PC.status({ contas, conexoes: {}, onboarding: { passos: [{ id: 'saldo', ok: false }] }, saldo: { 900: { nome: 'Loja', nivel: 'ok', recarga: 0 } } });
  assert.equal(ok.passos.find(x => x.id === 'saldo').ok, true);
  const semMonitor = PC.status({ contas, conexoes: {}, onboarding: { passos: [{ id: 'saldo', ok: false }] } });
  assert.match(semMonitor.passos.find(x => x.id === 'saldo').texto, /saldo zerado/);
});
