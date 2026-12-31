// Agente de Vendas no Cliente Errado (api/_vendas-cruzadas.js): confere 1x por dia se a venda
// de um cliente aparece no perfil de outro e avisa na Fila Única. Nunca apaga nada.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const VC = require('../api/_vendas-cruzadas');
const FU = require('../api/_fila-unica');

const clientes = [{ id: '15', nome: 'Expresso' }, { id: '31', nome: 'LD - Rafa' }, { id: '2', nome: 'Lojas 3B' }];
const vinculos = {
  15: [{ marketplace: 'magalu', external_id: 'GENPUB.a', label: 'expressomoveis', param_to_use: {} }, { marketplace: 'magalu', external_id: 'GENPUB.b', param_to_use: {} }],
  31: [{ marketplace: 'meli', external_id: '133620212', tags: [{ name: 'De Carli' }], param_to_use: { meliUserId: '133620212' } }],
  56: [{ marketplace: 'meli', external_id: '133620212', param_to_use: { meliUserId: '133620212' } }], // cliente apagado
  2: [{ marketplace: 'shopee', external_id: '594212330', param_to_use: { shopId: '594212330' } }],
};
const vazio = { pedidos_repetidos: [], anuncios_repetidos: [], magalu_outro_vendedor: [] };

test('base limpa e loja ligada a cliente apagado (De Carli na LD - Rafa) não geram aviso', () => {
  assert.deepEqual(VC.montar({ conferencia: vazio, vinculos, clientes }), []);
});

test('loja ligada a dois clientes cadastrados avisa os dois', () => {
  const v = { ...vinculos, 2: [...vinculos[2], { marketplace: 'meli', external_id: '133620212', param_to_use: { meliUserId: '133620212' } }] };
  const ps = VC.montar({ conferencia: vazio, vinculos: v, clientes });
  assert.deepEqual(ps.map(p => p.cliente_id).sort(), ['2', '31']);
  assert.ok(ps.every(p => p.tipo === 'loja_dupla' && /2 clientes/.test(p.titulo)));
});

test('pedido de outro vendedor na Magalu vai para o dono da loja', () => {
  const conferencia = { ...vazio, magalu_outro_vendedor: [{ conta_id: 'GENPUB.b', vendedor_da_loja: 'expressomoveis', pedidos: 305, bruto: 153073.64, de: '2026-10-28', ate: '2026-12-29', exemplo: '1', outros_vendedores: ['carrefouroficial'] }] };
  const [p] = VC.montar({ conferencia, vinculos, clientes });
  assert.equal(p.cliente_id, '15'); assert.equal(p.tipo, 'outro_vendedor');
  assert.match(p.titulo, /305 pedidos de outros vendedores/); assert.match(p.detalhe, /carrefouroficial/); assert.match(p.detalhe, /R\$ 153\.074/);
});

test('mesmo pedido em duas lojas e mesmo anúncio em duas lojas', () => {
  const conferencia = { ...vazio,
    pedidos_repetidos: [{ marketplace: 'magalu', contas: ['GENPUB.a', 'GENPUB.b'], pedidos: 155, bruto: 138655.87, de: '2026-10-28', ate: '2026-12-29', exemplo: '9' }],
    anuncios_repetidos: [{ marketplace: 'shopee', contas: ['594212330', '133620212'], anuncios: 2, pedidos: 4, exemplo: '7' }] };
  const ps = VC.montar({ conferencia, vinculos, clientes });
  const rep = ps.filter(p => p.tipo === 'pedido_repetido');
  assert.equal(rep.length, 1); assert.equal(rep[0].cliente_id, '15');
  const anu = ps.filter(p => p.tipo === 'anuncio_repetido');
  assert.deepEqual(anu.map(p => p.cliente_id).sort(), ['2']); // a loja 133620212 é ML, não Shopee
});

test('portal com loja de outro cliente', () => {
  const ps = VC.montar({ conferencia: vazio, vinculos, clientes, portais: [{ clienteId: '15', ativo: true, contaIds: ['GENPUB.a', '594212330'] }] });
  assert.equal(ps.length, 1); assert.equal(ps[0].tipo, 'portal_outra_loja'); assert.match(ps[0].detalhe, /594212330/);
});

test('rodada grava o retrato, avisa só o que é novo e não apaga nada', async () => {
  const gravados = [], avisos = [], chamadas = [];
  const conferencia = { ...vazio, magalu_outro_vendedor: [{ conta_id: 'GENPUB.b', vendedor_da_loja: 'x', pedidos: 2, bruto: 10, exemplo: '1', outros_vendedores: ['y'] }] };
  const storage = { glr_mc_vinculos: vinculos, glr_clientes: clientes, glr_portal_configs: [] };
  const ajud = (antes) => ({ rpc: async (fn, b) => { chamadas.push([fn, b]); return conferencia; }, lerStorage: async k => storage[k],
    sbSelect: async () => antes, sbUpsert: async (t, rows) => gravados.push([t, rows]), avisar: async (t, x) => avisos.push(t) });
  const r = await VC.rodada(ajud([]));
  assert.equal(r.problemas, 1); assert.equal(r.novos, 1); assert.equal(avisos.length, 1);
  assert.deepEqual(chamadas[0], ['glr_conferir_vendas_cruzadas', { p_dias: 120 }]);
  assert.equal(gravados[0][0], 'glr_sync_estado'); assert.equal(gravados[0][1][0].conta_id, 'vendas_cruzadas');
  const cursor = gravados[0][1][0].cursor;
  const r2 = await VC.rodada(ajud([{ cursor }]));
  assert.equal(r2.novos, 0); assert.equal(avisos.length, 1); // o mesmo problema não toca de novo
});

test('rodada sem resposta da base não grava nada', async () => {
  let gravou = false;
  await assert.rejects(VC.rodada({ rpc: async () => null, lerStorage: async () => [], sbSelect: async () => [], sbUpsert: async () => { gravou = true; } }));
  assert.equal(gravou, false);
});

test('Fila Única: uma exceção por cliente, na aba Conexões e no topo', () => {
  const carteira = { clientes: [{ id: '15', nome: 'Expresso', fat: 100000, contas: [] }] };
  const ps = VC.montar({ conferencia: { ...vazio, magalu_outro_vendedor: [{ conta_id: 'GENPUB.b', vendedor_da_loja: 'x', pedidos: 2, bruto: 10, exemplo: '1', outros_vendedores: ['y'] }] }, vinculos, clientes });
  const itens = FU.montar({ carteira, cruzadas: VC.paraFila(ps) });
  const it = itens.find(i => i.tipo === 'cruzadas');
  assert.ok(it); assert.equal(it.setor, 'operacional'); assert.equal(it.topo, true); assert.equal(it.chave, 'cruzadas:15');
  assert.match(it.titulo, /Venda no cliente errado/);
  assert.equal(FU.montar({ carteira }).filter(i => i.tipo === 'cruzadas').length, 0);
});
