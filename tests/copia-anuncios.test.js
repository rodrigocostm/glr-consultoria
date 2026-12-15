const { test } = require('node:test');
const assert = require('node:assert/strict');
const C = require('../js/copia-anuncios');
const P = require('../js/anuncio-publicar');

// Formatos reais lidos da Tiops em 14/12/2026 (reduzidos)
const shopeeItem = {
  item_id: 23794139609, category_id: 101168, item_name: 'Cabeceira de Cama box com pé Tulipa em Linho/ Courino ou Suede',
  description: 'LANÇAMENTO\n\nCABECEIRA DE CAMA ESTOFADA', item_sku: '', condition: 'NEW', has_model: true, weight: '10',
  dimension: { package_length: 55, package_width: 70, package_height: 10 },
  attribute_list: [{ attribute_id: 100730, original_attribute_name: 'Assembly', attribute_value_list: [{ value_id: 3823, original_value_name: 'Assembly Required', value_unit: '' }] }],
  image: { image_url_list: ['https://cf.shopee.com.br/file/a', 'https://cf.shopee.com.br/file/b'] },
  brand: { brand_id: 4999433, original_brand_name: 'RM Decor Móveis' }, item_url: 'https://shopee.com.br/product/1087312598/23794139609',
  price_info: [{ original_price: 600 }],
};
const shopeeModelos = { response: {
  tier_variation: [
    { name: 'COR', option_list: [{ option: 'Linho Marrom', image: { image_url: 'https://cf.shopee.com.br/file/b' } }, { option: 'Linho Bege', image: { image_url: 'https://cf.shopee.com.br/file/c' } }, { option: 'Sem modelo' }] },
    { name: 'TAMANHO', option_list: [{ option: '1,40' }, { option: '1,60' }] },
  ],
  model: [
    { model_id: 1, tier_index: [0, 0], price_info: [{ original_price: 600 }], model_sku: 'CAB-M-140', stock_info_v2: { summary_info: { total_available_stock: 5 } }, model_status: 'MODEL_NORMAL' },
    { model_id: 2, tier_index: [0, 1], price_info: [{ original_price: 650 }], model_sku: 'CAB-M-160', stock_info_v2: { summary_info: { total_available_stock: 3 } }, model_status: 'MODEL_NORMAL' },
    { model_id: 3, tier_index: [1, 0], price_info: [{ original_price: 600 }], model_sku: '', stock_info_v2: { summary_info: { total_available_stock: 0 } }, model_status: 'MODEL_NORMAL' },
  ],
} };
const tiktokProd = {
  id: '1736496179945965038', title: 'Cabeceira Suspensa Mel Estofada para Cama Casal Desing Curvo',
  description: '<p>Modelo: Cabeceira Mel</p><p>Cores &amp; medidas</p><ul><li>Bege</li></ul>',
  category_chains: [{ id: '604453', is_leaf: false, local_name: 'Móveis' }, { id: '979720', is_leaf: true, local_name: 'Estruturas e cabeceiras para cama' }],
  main_images: [{ urls: ['https://p16-oec-sg.ibyteimg.com/x1'] }, { urls: ['https://p16-oec-sg.ibyteimg.com/x2'] }],
  package_dimensions: { height: '10', length: '73', unit: 'CENTIMETER', width: '55' }, package_weight: { unit: 'KILOGRAM', value: '4.5' },
  skus: [
    { id: 's1', inventory: [{ quantity: 76 }], price: { sale_price: '140.5' }, seller_sku: 'Mel 1,40 - Bege', sales_attributes: [{ name: 'cores', value_name: 'Bege', sku_img: { urls: ['https://p16-oec-sg.ibyteimg.com/x9'] } }] },
    { id: 's2', inventory: [{ quantity: 329 }], price: { sale_price: '140.5' }, seller_sku: 'Mel 1,40 - Cinza', sales_attributes: [{ name: 'cores', value_name: 'Cinza', sku_img: { urls: ['https://p16-oec-sg.ibyteimg.com/x2'] } }] },
  ],
};
const mlItem = {
  id: 'MLB1', title: 'Rack Giga Off White 180cm', category_id: 'MLB1234', price: 595.9, available_quantity: 7, condition: 'new', listing_type_id: 'gold_pro',
  permalink: 'https://produto.mercadolivre.com.br/MLB-1', shipping: { dimensions: '180x40x20,36400' },
  pictures: [{ id: 'P1', secure_url: 'https://http2.mlstatic.com/p1.jpg' }, { id: 'P2', secure_url: 'https://http2.mlstatic.com/p2.jpg' }],
  attributes: [{ id: 'BRAND', name: 'Marca', value_id: '9', value_name: 'Giga' }, { id: 'SELLER_SKU', name: 'SKU', value_name: 'GI039' }, { id: 'MATERIAL', name: 'Material', value_id: '77', value_name: 'MDP' }],
  variations: [
    { id: 1, price: 595.9, available_quantity: 4, picture_ids: ['P2'], attribute_combinations: [{ id: 'COLOR', name: 'Cor', value_name: 'Off White' }], attributes: [{ id: 'SELLER_SKU', value_name: 'GI039-OW' }] },
    { id: 2, price: 610, available_quantity: 3, picture_ids: ['P9'], attribute_combinations: [{ id: 'COLOR', name: 'Cor', value_name: 'Freijó' }], attributes: [] },
  ],
};

test('deShopee: fotos, marca, ficha e variações com SKU, preço, estoque e foto da opção', () => {
  const p = C.deShopee(shopeeItem, shopeeModelos);
  assert.equal(p.mkt, 'shopee'); assert.equal(p.categoria.id, '101168'); assert.equal(p.marca, 'RM Decor Móveis');
  assert.equal(p.preco, 600); assert.equal(p.peso, '10'); assert.equal(p.compr, '55');
  assert.deepEqual(p.vars.eixos, [{ nome: 'COR', valores: ['Linho Marrom', 'Linho Bege'] }, { nome: 'TAMANHO', valores: ['1,40', '1,60'] }]); // opção sem modelo sai
  assert.deepEqual(p.vars.linhas['Linho Marrom | 1,60'], { sku: 'CAB-M-160', preco: '650', estoque: '3', foto: '1' });
  assert.equal(p.vars.linhas['Linho Bege | 1,40'].foto, '2'); // foto da opção que não estava na galeria entra no fim
  assert.equal(p.fotos.length, 3); assert.equal(p.estoque, 8);
  assert.equal(p.atributos[0].nome, 'Assembly');
});

test('deTikTok: descrição em texto, categoria folha, peso e variações por sales_attributes', () => {
  const p = C.deTikTok(tiktokProd);
  assert.equal(p.categoria.id, '979720'); assert.equal(p.peso, '4.5'); assert.equal(p.compr, '73');
  assert.match(p.descricao, /Modelo: Cabeceira Mel\nCores & medidas\n• Bege/);
  assert.deepEqual(p.vars.eixos, [{ nome: 'cores', valores: ['Bege', 'Cinza'] }]);
  assert.equal(p.vars.linhas.Cinza.foto, '1'); assert.equal(p.vars.linhas.Bege.foto, '2');
  assert.equal(p.estoque, 405); assert.equal(p.preco, 140.5);
});

test('deML: medidas da embalagem, SKU, variações com foto e id do eixo', () => {
  const p = C.deML(mlItem, { plain_text: 'Rack lindo' });
  assert.deepEqual([p.compr, p.larg, p.alt, p.peso], ['180', '40', '20', '36.4']);
  assert.equal(p.sku, 'GI039'); assert.equal(p.marca, 'Giga'); assert.equal(p.descricao, 'Rack lindo'); assert.equal(p.tipoML, 'gold_pro');
  assert.deepEqual(p.vars.eixosIds, ['COLOR']);
  assert.deepEqual(p.vars.linhas['Off White'], { sku: 'GI039-OW', preco: '595.9', estoque: '4', foto: '1' });
  assert.equal(p.vars.linhas['Freijó'].foto, ''); // foto que o anúncio não tem fica sem
  assert.ok(!p.atributos.some(a => a.id === 'SELLER_SKU'));
});

test('paraEstado: título no limite do canal sem cortar palavra, ajuste de preço e estoque fixo', () => {
  const p = C.deShopee(shopeeItem, shopeeModelos);
  const e = C.paraEstado(p, 'ml', { ajuste: 10, estoque: '2' });
  assert.ok(e.p.titulo.length <= 60); assert.ok(!/\s$/.test(e.p.titulo)); assert.ok(shopeeItem.item_name.startsWith(e.p.titulo));
  assert.equal(e.canal.ml.preco, '660'); assert.equal(e.vars.linhas['Linho Marrom | 1,60'].preco, '715'); assert.equal(e.vars.linhas['Linho Marrom | 1,60'].estoque, '2');
  assert.equal(e.canal.ml.tipo, 'gold_special');
  assert.equal(C.paraEstado(C.deML(mlItem, {}), 'ml').canal.ml.tipo, 'gold_pro');
});

test('casarFicha: mesmo canal pelo id; outro canal pelo nome (português ou inglês); marca e embalagem', () => {
  const ml = C.deML(mlItem, {});
  const fichaML = { req: [{ id: 'BRAND', nome: 'Marca', tipo: 'texto' }, { id: 'MATERIAL', nome: 'Material', tipo: 'lista', opcoes: [{ id: '77', nome: 'MDP' }, { id: '78', nome: 'MDF' }] }],
    opt: [{ id: 'PACKAGE_LENGTH', nome: 'Comprimento', tipo: 'numero', unidades: ['cm', 'mm'] }], varAttrs: [{ id: 'COLOR', nome: 'Cor' }] };
  const r = C.casarFicha(ml, 'ml', fichaML, true);
  assert.deepEqual(r.vals, { BRAND: 'Giga', MATERIAL: '77', PACKAGE_LENGTH: { num: '180', unit: 'cm' } });
  assert.deepEqual(r.mapaEixo, { 0: 'COLOR' });
  const sh = C.deShopee(shopeeItem, shopeeModelos);
  const fichaTT = { req: [{ id: 't1', nome: 'Montagem', tipo: 'lista', opcoes: [{ id: '5', nome: 'Assembly Required' }] }, { id: 't2', nome: 'Marca', tipo: 'texto' }], opt: [] };
  assert.deepEqual(C.casarFicha(sh, 'tiktok', fichaTT, false).vals, { t1: '5', t2: 'RM Decor Móveis' });
  const fichaSh = { req: [], opt: [], marcas: [{ brand_id: 4999433, original_brand_name: 'RM Decor Móveis' }] };
  assert.equal(C.casarFicha(sh, 'shopee', fichaSh, true).marcaId, '4999433');
  // ML de destino a partir da Shopee: eixo "COR" liga no campo de cor do ML
  assert.deepEqual(C.casarFicha(sh, 'ml', { req: [], opt: [], varAttrs: [{ id: 'COLOR', nome: 'Cor' }, { id: 'SIZE', nome: 'Tamanho' }] }, false).mapaEixo, { 0: 'COLOR', 1: 'SIZE' });
});

test('compactarCanal: guarda obrigatórios e preenchidos só com a opção escolhida, e a publicação continua igual', () => {
  const cn = { cat: { id: 'MLB1', nome: 'Racks' }, preco: '10', vals: { A: '2', C: 'x' },
    req: [{ id: 'A', nome: 'A', obrig: true, tipo: 'lista', opcoes: [{ id: '1', nome: 'um' }, { id: '2', nome: 'dois' }] }, { id: 'B', nome: 'B', obrig: true, tipo: 'texto' }],
    opt: [{ id: 'C', nome: 'C', tipo: 'texto' }, { id: 'D', nome: 'D', tipo: 'lista', opcoes: new Array(500).fill(0).map((_, i) => ({ id: String(i), nome: 'v' + i })) }] };
  const k = C.compactarCanal(cn);
  assert.deepEqual(k.req[0].opcoes, [{ id: '2', nome: 'dois' }]); assert.equal(k.req.length, 2); assert.deepEqual(k.opt.map(a => a.id), ['C']);
  assert.deepEqual(P.valsML(k), P.valsML(cn));
  assert.equal(P.pendencias({ p: { titulo: 't', descricao: 'd', estoque: '1' }, fotos: [{}], vars: {}, canal: { ml: k } }, ['ml']).filter(x => /obrigat/.test(x.t)).length, 1);
});

// ── Publicação (motor comum) com marketplace de mentira ──
function falso(respostas = {}) {
  const chamadas = [];
  const call = async (a, p) => { chamadas.push([a, JSON.parse(JSON.stringify(p))]); const r = respostas[a]; if (r instanceof Error) throw r; return typeof r === 'function' ? r(p) : (r ?? {}); };
  return { chamadas, call };
}
const estadoDe = (prod, m, extra) => { const e = C.paraEstado(prod, m); Object.assign(e.canal[m], { cat: { id: '1' }, req: [], opt: [], vals: {}, mapaEixo: {}, ...extra }); return e; };
const fotosPub = e => async () => e.fotos.map(f => (f.pub = f.url));

test('publicar Shopee fora do ar: cria, cria as variações com foto de cada cor e despublica', async () => {
  const prod = C.deShopee(shopeeItem, shopeeModelos), e = estadoDe(prod, 'shopee');
  let n = 0;
  const f = falso({ shopee_upload_image: () => ({ response: { image_info: { image_id: 'img' + (n++) } } }), shopee_create_item: { response: { item_id: 999 } }, shopee_get_items_batch: {response: {item_list: [{item_id:999,item_status:'UNLIST'}]}} });
  const r = await P.publicar('shopee', '555', e, { call: f.call, fotosPublicas: fotosPub(e), pausado: true });
  const nomes = f.chamadas.map(c => c[0]);
  assert.deepEqual(nomes.filter(x => x !== 'shopee_upload_image'), ['shopee_create_item', 'shopee_unlist_item', 'shopee_get_items_batch', 'shopee_init_variation']);
  const cria = f.chamadas.find(c => c[0] === 'shopee_create_item')[1];
  assert.equal(cria.shopId, '555'); assert.equal(cria.stock, 8); assert.equal(cria.weight, 10); assert.equal(cria.image.image_id_list.length, 3);
  const vari = f.chamadas.find(c => c[0] === 'shopee_init_variation')[1].params;
  assert.equal(vari.tier_variation[0].option_list.length, 2); assert.ok(vari.tier_variation[0].option_list.every(o => o.image?.image_id));
  assert.deepEqual(vari.model.find(m => m.model_sku === 'CAB-M-160').tier_index, [0, 1]);
  assert.deepEqual(f.chamadas.find(c => c[0] === 'shopee_unlist_item')[1], { shopId: '555', params: { item_list: [{ item_id: 999, unlist: true }] } });
  assert.match(r.txt, /despublicação confirmada/); assert.equal(r.foraDoAr, true); assert.ok(!r.aviso);
});

test('publicar TikTok fora do ar salva como rascunho no TikTok (save_mode AS_DRAFT)', async () => {
  const prod = C.deTikTok(tiktokProd), e = estadoDe(prod, 'tiktok');
  const f = falso({ tiktok_get_warehouses: { warehouses: [{ id: 'W1', type: 'SALES_WAREHOUSE', is_default: true }] }, tiktok_upload_image: { uri: 'u' }, tiktok_create_product: { product_id: 'TT9' } });
  const r = await P.publicar('tiktok', 'open1', e, { call: f.call, fotosPublicas: fotosPub(e), pausado: true });
  const body = f.chamadas.find(c => c[0] === 'tiktok_create_product')[1].body;
  assert.equal(body.save_mode, 'AS_DRAFT'); assert.equal(body.skus.length, 2); assert.equal(body.skus[0].sales_attributes[0].value_name, 'Bege');
  assert.equal(r.id, 'TT9');
  const f2 = falso({ tiktok_get_warehouses: { warehouses: [{ id: 'W1', type: 'SALES_WAREHOUSE' }] }, tiktok_upload_image: { uri: 'u' }, tiktok_create_product: { product_id: 'TT9' } });
  await P.publicar('tiktok', 'open1', estadoDe(prod, 'tiktok'), { call: f2.call, fotosPublicas: fotosPub(e), pausado: false });
  assert.equal(f2.chamadas.find(c => c[0] === 'tiktok_create_product')[1].body.save_mode, undefined);
});

test('publicar ML fora do ar: um anúncio por variação (mesma família) e pausa cada um; sem family_name tenta com title', async () => {
  const prod = C.deML(mlItem, { plain_text: 'x' }), e = estadoDe(prod, 'ml', { mapaEixo: { 0: 'COLOR' } });
  let k = 0;
  const f = falso({ create_item: p => { if (p.family_name) throw new Error('family_name is not allowed'); return { id: 'MLBN' + (++k), permalink: 'https://x/' + k }; }, get_item: p => ({id:p.item_id,status:'paused'}) });
  const r = await P.publicar('ml', '777', e, { call: f.call, fotosPublicas: fotosPub(e), pausado: true });
  const criados = f.chamadas.filter(c => c[0] === 'create_item' && c[1].title);
  assert.equal(criados.length, 2); assert.equal(criados[0][1].listing_type_id, 'gold_pro');
  assert.ok(criados[0][1].attributes.some(a => a.id === 'COLOR' && a.value_name === 'Off White'));
  assert.equal(criados[0][1].pictures[0].source, 'https://http2.mlstatic.com/p2.jpg'); // foto da variação primeiro
  assert.deepEqual(f.chamadas.filter(c => c[0] === 'pause_item').map(c => c[1]), [{ meliUserId: '777', item_id: 'MLBN1' }, { meliUserId: '777', item_id: 'MLBN2' }]);
  assert.deepEqual(r.ids, ['MLBN1', 'MLBN2']); assert.equal(r.foraDoAr, true); assert.match(r.txt, /pausa confirmada/);
});

test('publicar ML: se a pausa falhar, avisa para pausar no painel', async () => {
  const prod = C.deML({ ...mlItem, variations: [] }, {}), e = estadoDe(prod, 'ml');
  const f = falso({ create_item: { id: 'MLBZ' }, pause_item: new Error('falhou') });
  const r = await P.publicar('ml', '777', e, { call: f.call, fotosPublicas: fotosPub(e), pausado: true });
  assert.ok(r.aviso); assert.equal(r.foraDoAr, false); assert.match(r.txt, /pausa não confirmada para MLBZ/);
});

test('rascunhos: marcarPublicado grava o resultado', () => {
  const mem = {}; globalThis.localStorage = { getItem: k => mem[k] ?? null, setItem: (k, v) => { mem[k] = v; } };
  try {
    C.gravar({ itens: [{ id: 'a', status: 'rascunho', erro: 'x' }] });
    C.marcarPublicado('a', { ids: ['MLB1'], link: 'l', txt: 't' }, true);
    const r = C.ler().itens[0];
    assert.equal(r.status, 'publicado'); assert.deepEqual(r.resultado.ids, ['MLB1']); assert.equal(r.resultado.pausado, true); assert.equal(r.erro, undefined);
  } finally { delete globalThis.localStorage; }
});

test('fotos das variações: uma por opção do 1º eixo; faltando em algumas, avisa para Shopee e TikTok', () => {
  const prod = C.deShopee(shopeeItem, shopeeModelos), e = estadoDe(prod, 'shopee');
  assert.deepEqual(P.fotosDoEixo(e).map(x => x.foto), [1, 2]);
  assert.deepEqual(C.fotosOpcoes(e).map(x => x.url), ['https://cf.shopee.com.br/file/b', 'https://cf.shopee.com.br/file/c']);
  assert.ok(!P.pendencias(e, ['shopee']).some(p => /foto em todas/.test(p.t)));
  for (const [k, l] of Object.entries(e.vars.linhas)) if (k.startsWith('Linho Bege')) l.foto = '';
  e.canal.tiktok = { ...e.canal.shopee }; e.canal.ml = { ...e.canal.shopee };
  const pd = P.pendencias(e, ['shopee', 'tiktok', 'ml']).filter(p => /foto em todas/.test(p.t));
  assert.equal(pd.length, 2); assert.ok(pd.every(p => p.leve && p.passo === 2)); assert.match(pd[0].t, /de COR .*faltam 1/);
});

test('publicar TikTok: foto de cada opção vai como sku_img (todas ou nenhuma)', async () => {
  const prod = C.deTikTok(tiktokProd);
  const resp = { tiktok_get_warehouses: { warehouses: [{ id: 'W1', type: 'SALES_WAREHOUSE' }] }, tiktok_upload_image: p => ({ uri: p.use_case + ':' + p.image_url.slice(-2) }), tiktok_create_product: { product_id: 'T' } };
  const e = estadoDe(prod, 'tiktok'), f = falso(resp);
  await P.publicar('tiktok', 'o', e, { call: f.call, fotosPublicas: fotosPub(e) });
  const skus = f.chamadas.find(c => c[0] === 'tiktok_create_product')[1].body.skus;
  assert.deepEqual(skus.map(s => s.sales_attributes[0].sku_img), [{ uri: 'ATTRIBUTE_IMAGE:x9' }, { uri: 'ATTRIBUTE_IMAGE:x2' }]);
  const e2 = estadoDe(prod, 'tiktok'); e2.vars.linhas.Bege.foto = ''; const f2 = falso(resp);
  await P.publicar('tiktok', 'o', e2, { call: f2.call, fotosPublicas: fotosPub(e2) });
  assert.ok(f2.chamadas.find(c => c[0] === 'tiktok_create_product')[1].body.skus.every(s => !s.sales_attributes[0].sku_img));
});

test('rascunhos: o Criador grava a revisão de volta (e tira o erro anterior)', () => {
  const mem = {}; globalThis.localStorage = { getItem: k => mem[k] ?? null, setItem: (k, v) => { mem[k] = v; } };
  try {
    C.gravar({ itens: [{ id: 'a', status: 'erro', erro: 'x', erroAntesDoEnvio: true, estado: {} }, { id: 'b', status: 'publicado', estado: { v: 1 } }] });
    assert.ok(C.atualizar('a', { v: 2 }, [{ t: 'Shopee: falta', leve: true }]));
    assert.equal(C.atualizar('b', { v: 3 }), false);
    const [a, b] = C.ler().itens;
    assert.deepEqual([a.status, a.estado.v, a.pend[0].leve, a.erro], ['rascunho', 2, true, undefined]); assert.equal(b.estado.v, 1);
  } finally { delete globalThis.localStorage; }
});

test('rascunhos: marcarErro guarda o motivo e não mexe no que já foi publicado', () => {
  const mem = {}; globalThis.localStorage = { getItem: k => mem[k] ?? null, setItem: (k, v) => { mem[k] = v; } };
  try {
    C.gravar({ itens: [{ id: 'a', status: 'rascunho' }, { id: 'b', status: 'publicado' }] });
    C.marcarErro('a', 'a Shopee recusou: categoria inválida'); C.marcarErro('b', 'x');
    const [a, b] = C.ler().itens;
    assert.equal(a.status, 'erro'); assert.match(a.erro, /categoria inválida/); assert.equal(b.status, 'publicado');
  } finally { delete globalThis.localStorage; }
});

test('Shopee recusa descrição com menos de 10 caracteres: vira pendência que impede publicar', () => {
  const e = estadoDe(C.deShopee(shopeeItem, shopeeModelos), 'shopee'); e.p.descricao = 'Vela';
  const p = P.pendencias(e, ['shopee']).find(x => /10 caracteres/.test(x.t));
  assert.ok(p && !p.leve);
});

async function comRascunho(fn, mkt = 'ml') {
  const mem = new Map();
  globalThis.localStorage = { getItem: k => mem.get(k), setItem: (k, v) => mem.set(k, v) };
  try {
    C.gravar({itens: [{id:'r1', status:'rascunho', destino:{mkt,conta:'123'}}]});
    await fn();
  } finally { delete globalThis.localStorage; }
}

test('registra ID antes da pausa e bloqueia reenvio após segunda variação rejeitada', () => comRascunho(async () => {
  const e = estadoDe(C.deML(mlItem, {}), 'ml', {mapaEixo:{0:'COLOR'}});
  let pedidos = 0;
  const f = falso({
    create_item: () => { assert.ok(C.ler().itens[0].envio.iniciado); if (++pedidos > 1) throw Error('variação rejeitada'); return {id:'MLB100'}; },
    pause_item: () => { assert.deepEqual(C.ler().itens[0].envio.ids, ['MLB100']); return {}; },
    get_item: p => ({id:p.item_id,status:'paused'})
  });
  const enviar = c => P.publicar('ml','123',e,{...c,call:f.call,fotosPublicas:fotosPub(e),pausado:true});
  await assert.rejects(C.publicarRascunho('r1','ml','123',enviar,true), /IDs confirmados: MLB100/);
  assert.deepEqual(f.chamadas.map(([a])=>a), ['create_item','pause_item','get_item','create_item']);
  await assert.rejects(C.publicarRascunho('r1','ml','123',enviar,true), /reenvio está bloqueado/);
  assert.equal(pedidos, 2);
  assert.equal(C.atualizar('r1',{},[]), false);
}));

test('timeout sem ID bloqueia repetir; erro anterior à criação permite nova tentativa', () => comRascunho(async () => {
  await assert.rejects(C.publicarRascunho('r1','ml','123',async () => { throw Error('foto inválida'); },true), /foto inválida/);
  assert.equal(C.exigeConferencia(C.ler().itens[0]), false);
  await assert.rejects(C.publicarRascunho('r1','ml','123',async c => { await c.antesCriar(); throw Error('timeout'); },true), /Não foi possível confirmar/);
  assert.deepEqual(C.ler().itens[0].envio.ids, []);
  await assert.rejects(C.publicarRascunho('r1','ml','123',async () => assert.fail('reenviou'),true), /reenvio está bloqueado/);
}));

test('Shopee: resposta de despublicação sem confirmação não marca fora do ar', () => comRascunho(async () => {
  const e = estadoDe(C.deShopee(shopeeItem, shopeeModelos),'shopee');
  const f = falso({
    shopee_upload_image:{image_id:'img'},shopee_create_item:{response:{item_id:999}},
    shopee_unlist_item:{},shopee_get_items_batch:{response:{item_list:[{item_id:999,item_status:'NORMAL'}]}}
  });
  const enviar=c=>P.publicar('shopee','123',e,{...c,call:f.call,fotosPublicas:fotosPub(e),pausado:true});
  const r=await C.publicarRascunho('r1','shopee','123',enviar,true);
  assert.ok(r.aviso); assert.equal(r.foraDoAr,false);
  assert.equal(C.ler().itens[0].resultado.foraDoAr,false);
  await assert.rejects(C.publicarRascunho('r1','shopee','123',enviar,true), /já foi enviado/);
}, 'shopee'));

test('bloqueia erros legados que não guardaram o resultado do envio', () => {
  assert.equal(C.exigeConferencia({status:'erro'}),true);
  assert.equal(C.exigeConferencia({status:'erro',semLeitura:true}),false);
});

test('reserva já existente no servidor impede envio em outro navegador e recupera IDs', () => comRascunho(async () => {
  globalThis._sb = { from: () => ({
    insert: async () => ({error:{code:'23505'}}),
    select: () => ({eq: () => ({maybeSingle: async () => ({data:{dados:{ids:['MLB201']}}})})})
  })};
  try {
    await assert.rejects(C.publicarRascunho('r1','ml','123',async ctl => {
      await ctl.antesCriar();
      assert.fail('criação iniciada sem reserva');
    },true), /IDs confirmados: MLB201/);
    assert.deepEqual(C.ler().itens[0].envio.ids,['MLB201']);
  } finally { delete globalThis._sb; }
}));
