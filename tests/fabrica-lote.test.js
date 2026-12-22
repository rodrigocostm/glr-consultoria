const test = require('node:test'), assert = require('node:assert/strict');
const P = require('../js/anuncio-publicar.js'); globalThis.GLRPublicar = P;
const F = require('../js/fabrica-lote.js');
const entrada = { nome: 'Mesa de cabeceira branca', custo: 50, estoque: 10, peso: 5, compr: 40, larg: 40, alt: 30, sku: 'MC1', marca: 'Lar' };
const item = (x = {}) => ({ id: 'i1', cliente_id: '7', entrada, fotos: [{ url: 'https://f/1.jpg' }], destinos: ['shopee:10'], publicado: {}, ...x });
const ficha = { ml: { req: [], opt: [], varAttrs: [] }, shopee: { req: [{ id: 5, nome: 'Material', obrig: true, tipo: 'lista', opcoes: [{ id: 1, nome: 'MDF' }, { id: 2, nome: 'Pinus' }] }], opt: [], varAttrs: [], marcas: [], marcaObrig: false } };
const callFicha = async a => a === 'shopee_get_attributes' ? { response: { list: [{ attribute_tree: [{ attribute_id: 5, name: 'Material', mandatory: true, attribute_value_list: [{ value_id: 1, name: 'MDF' }, { value_id: 2, name: 'Pinus' }] }] }] } } : { response: { brand_list: [] } };
const deps = (o = {}) => ({ call: callFicha, reduzir: async u => 'data:image/jpeg;base64,' + u.length, subir: async () => 'https://f/ia.jpg', aliquota: () => 6, categoria: async () => ({ id: 99, nome: 'Mesas' }),
  api: async (rota, c) => rota === '/api/generate-photo' ? { images: [{ url: 'data:x' }] } : c.acao === 'ficha' ? { valores: { 5: 'mdf' } } : { titulos: { ml: 'Mesa Cabeceira Branca', shopee: 'Mesa de Cabeceira Branca com Gaveta' }, descricao: 'Mesa de cabeceira em MDF.', faltam: [] }, ...o });

test('preço calculado entrega a margem pedida depois de custo, taxa e imposto', () => {
  for (const mkt of ['shopee', 'tiktok', 'ml']) for (const custo of [4, 31, 50, 73, 180]) {
    const p = F.precoParaMargem({ mkt, custo, aliquota: 6, margem: 15 });
    assert.ok(F.contaPreco({ mkt, preco: p, custo, aliquota: 6 }).margem >= 15, `${mkt} ${custo}`);
  }
  assert.equal(F.precoParaMargem({ mkt: 'shopee', custo: 50, margem: 95 }), null);
});
test('custo do GLR: só do mesmo cliente e só quando o SKU tem um custo único', () => {
  const ps = [{ clienteId: 7, sku: 'mc1', custo: 40, custoExtra: 2 }, { clienteId: 8, sku: 'MC1', custo: 9 }, { clienteId: 7, sku: 'X', custo: 1 }, { clienteId: 7, sku: 'X', custo: 2 }];
  assert.equal(F.custoDoGLR(ps, '7', 'MC1'), 42); assert.equal(F.custoDoGLR(ps, '7', 'X'), null); assert.equal(F.custoDoGLR(ps, '7', ''), null);
});
test('colar da planilha: colunas em português e fotos só por https', () => {
  const r = F.lerColado('Produto\tCódigo\tCódigo de barras\tCusto\tFotos\nMesa\tMC1\t789\t45,90\thttps://a/1.jpg http://b/2.jpg\n\t\t\t\t');
  assert.equal(r.itens.length, 1); assert.deepEqual(r.itens[0].entrada, { nome: 'Mesa', sku: 'MC1', gtin: '789', custo: '45,90' }); assert.deepEqual(r.itens[0].fotos, [{ url: 'https://a/1.jpg' }]);
  assert.match(F.lerColado('a\tb\n1\t2').erro, /nome/);
});
test('gerar monta título, ficha, preço e fotos; foto que falha não trava', async () => {
  const g = await F.gerar(item(), deps(), { fotos: ['fundo_branco', 'detalhe'] }), cn = g.criacao.canais['shopee:10'];
  assert.equal(cn.titulo, 'Mesa de Cabeceira Branca com Gaveta'); assert.equal(cn.vals[5], '1'); assert.equal(g.fotos.length, 3); assert.equal(g.fotos[0].tipo, 'fundo_branco');
  assert.ok(F.pronto(item(g))); assert.ok(F.margemCanal(item(g), 'shopee:10').margem >= 15);
  const d = deps(), api = d.api; const r = await F.gerar(item(), { ...d, api: (a, c) => a === '/api/generate-photo' ? Promise.reject(new Error('sem crédito')) : api(a, c) }, { fotos: ['detalhe'] });
  assert.equal(r.fotos.length, 1); assert.match(r.criacao.avisos[0], /sem crédito/);
  await assert.rejects(F.gerar(item({ entrada: { ...entrada, custo: null } }), deps()), /custo/);
});
test('campo obrigatório vazio guarda as opções para a revisão', async () => {
  const d = deps(), g = await F.gerar(item(), { ...d, api: async (r, c) => c.acao === 'ficha' ? { valores: {} } : d.api(r, c) });
  assert.equal(g.criacao.canais['shopee:10'].req[0].opcoes.length, 2);
});
async function publicarCom(call, extra) {
  const it = item({ ...(await F.gerar(item(), deps())), ...extra }), grav = [];
  const r = await F.publicar(it, { call, reduzir: async () => null, reservar: async () => true, gravar: async (d, x) => grav.push(x) });
  return { r: r['shopee:10'], grav };
}
const shopee = criar => async a => a === 'shopee_upload_image' ? { response: { image_info: { image_id: 'img' } } } : a === 'shopee_create_item' ? criar() : a === 'shopee_get_items_batch' ? { response: { item_list: [{ item_id: 77, item_status: 'UNLIST' }] } } : {};
test('publicar: sucesso guarda o código; resposta perdida vira conferir e não reenvia', async () => {
  const ok = await publicarCom(shopee(async () => ({ response: { item_id: 77 } })));
  assert.equal(ok.r.status, 'ok'); assert.deepEqual(ok.r.ids, ['77']); assert.deepEqual(ok.grav[0], { status: 'enviando', ids: ['77'] });
  const perdida = await publicarCom(shopee(async () => { throw new Error('Tempo esgotado'); })); assert.equal(perdida.r.status, 'conferir');
  assert.deepEqual(F.destinosLivres(item({ publicado: { 'shopee:10': { status: 'conferir' } } })), []);
  const recusada = await publicarCom(shopee(async () => { throw new Error('Invalid attribute'); })); assert.equal(recusada.r.status, 'erro');
  assert.deepEqual(F.destinosLivres(item({ publicado: { 'shopee:10': { status: 'erro' } } })), ['shopee:10']);
});
test('publicar não envia item incompleto nem loja reservada por outra pessoa', async () => {
  await assert.rejects(F.publicar(item(), {}), /Gere o anúncio/); let chamou = 0;
  const it = item(await F.gerar(item(), deps())); const r = await F.publicar(it, { call: async () => { chamou++; }, reservar: async () => false, gravar: async () => {} });
  assert.equal(chamou, 0); assert.equal(r['shopee:10'].status, 'conferir');
});
