// Agente de Fotos de capa + conferente: candidatos, aprovação, simulação forçada, rodada e troca na Shopee.
const test = require('node:test'), assert = require('node:assert/strict');
const F = require('../api/_agente-fotos-capa'), P = require('../api/_executor-politica'), X = require('../api/_executor-aplicar');

const AGORA = Date.parse('2026-12-31T05:00:00Z');
const item = (id, ids) => ({ id, n: `Brinquedo ${id}`, ids, urls: ids.map(x => `https://cf.shopee.com.br/file/${x}`) });

test('conferente: só aprova o mesmo produto, fiel, sem diferença nem texto novo', () => {
  assert.equal(F.aprovada({ mesmo_produto: true, nota: 9, diferencas: [], texto_ou_marca_nova: false }), true);
  assert.equal(F.aprovada({ mesmo_produto: true, nota: 7, diferencas: [] }), false);
  assert.equal(F.aprovada({ mesmo_produto: true, nota: 9, diferencas: ['roda azul virou vermelha'] }), false);
  assert.equal(F.aprovada({ mesmo_produto: false, nota: 9, diferencas: [] }), false);
  assert.equal(F.aprovada({ mesmo_produto: true, nota: 9, diferencas: [], texto_ou_marca_nova: true }), false);
  assert.equal(F.aprovada(null), false);
});

test('candidatos: nota baixa com as mesmas fotos, sem troca recente, pior primeiro, até 3', () => {
  const its = [item('1', ['a']), item('2', ['b']), item('3', ['c']), item('4', ['d']), item('5', ['e']), item('6', ['f'])];
  const cache = { 1: { nota: 4, assin: 'a' }, 2: { nota: 8, assin: 'b' }, 3: { nota: 2, assin: 'x' }, 4: { nota: 3, assin: 'd' }, 5: { nota: 5, assin: 'e' }, 6: { nota: 1, assin: 'f' } };
  assert.deepEqual(F.candidatos(its, cache, new Set(['6'])).map(i => i.id), ['4', '1', '5']);
  assert.equal(F.precisaAvaliar(its[0], { assin: 'a', em: new Date(AGORA - 864e5).toISOString() }, AGORA), false);
  assert.equal(F.precisaAvaliar(its[0], { assin: 'z', em: new Date(AGORA).toISOString() }, AGORA), true);
  assert.equal(F.precisaAvaliar(its[0], { assin: 'a', em: new Date(AGORA - 40 * 864e5).toISOString() }, AGORA), true);
});

test('plano: capa limpa primeiro, demais na ordem; sem foto de produto não há plano', () => {
  assert.deepEqual(F.plano(['manter', 'recortar', 'limpa', 'manter'], 2, 4), [{ i: 2, recortar: false }, { i: 0, recortar: false }, { i: 1, recortar: true }, { i: 3, recortar: false }]);
  assert.equal(F.plano(['manter', 'manter'], 0, 2), null);
  assert.equal(F.plano(['manter', 'recortar'], -1, 2), null);
  assert.equal(F.plano(['limpa', 'manter'], 0, 2), null); // nada muda
});

test('troca de fotos vai direto no cliente no automático e fica em simulação no cliente em simulação', () => {
  const it = item('9', ['a', 'b', 'c']);
  const a = F.acaoDe({ conta: '254', dia: '2026-12-31', item: it, av: { nota: 3, problemas: ['fundo poluído'] }, fotos: [{ url: 'https://x.supabase.co/n.jpg' }, { id: 'a', url: it.urls[0] }, { id: 'c', url: it.urls[2] }], recortadas: 1, mantidas: 2, nota: 9 });
  const auto = { ativo: true, dry_run: false, margem_ideal_pct: 7, agentes: ['fotos'] };
  assert.equal(a.direto, true); assert.equal(a.escalar, undefined);
  assert.equal(P.classificar(auto, a).status, 'pendente');
  assert.equal(P.classificar({ ...auto, dry_run: true }, a).status, 'dry_run');
  assert.equal(P.classificar({ ...auto, agentes: ['preco'] }, a), null);
  assert.deepEqual(a.rollback, { k: 'foto_capa_volta', ids: ['a', 'b', 'c'] });
  assert.deepEqual(a.payload, { k: 'fotos_lista', itens: [{ url: 'https://x.supabase.co/n.jpg' }, { id: 'a' }, { id: 'c' }], ids_antes: ['a', 'b', 'c'] });
  assert.equal(a.depois.fotos.length, 3);
});

function ctx(ia, itens) {
  const gravado = [];
  const t = async (acao, p) => {
    if (acao === 'shopee_list_items') return { response: { item: itens.map(i => ({ item_id: Number(i.id) })), has_next_page: false } };
    if (acao === 'shopee_get_items_batch') return { response: { item_list: itens.filter(i => p.item_id_list.includes(Number(i.id))).map(i => ({ item_id: Number(i.id), item_name: i.n, item_status: 'NORMAL', image: { image_id_list: i.ids, image_url_list: i.urls } })) } };
    throw new Error(acao);
  };
  return { gravado, c: { h: { t, fotosIA: ia, sbSelect: async () => [], sbUpsert: async (_t, l) => gravado.push(...l) }, cli: { id: '68' }, dia: '2026-12-31', agora: AGORA, passadas: [], avisos: {}, acabou: () => false, prazoMs: () => 250000 } };
}

test('rodada: trata todas as fotos; recorte reprovado volta à original; capa boa e anúncio sem foto limpa ficam de fora', async () => {
  const itens = [item('101', ['a1', 'a2', 'a3']), item('102', ['b1']), item('103', ['c1', 'c2']), item('104', ['d1'])];
  const ia = {
    baixar: async u => ({ mimeType: 'image/jpeg', data: Buffer.from(u).toString('base64') }),
    avaliar: async (_h, it) => ({ nota: it.id === '102' ? 9 : 3, problemas: ['colagem com texto'] }),
    classificar: async (_h, it) => it.id === '101' ? { classes: ['manter', 'recortar', 'recortar'], capa: 1 } : it.id === '103' ? { classes: ['recortar', 'manter'], capa: 0 } : { classes: ['manter'], capa: -1 },
    recortar: async (_h, it, img) => ({ mimeType: 'image/jpeg', data: 'r' + Buffer.from(img.data, 'base64').toString().slice(-2) }),
    conferir: async (_h, it, refs, nova) => nova.data.endsWith('a3') || it.id === '103' ? { mesmo_produto: true, nota: 5, diferencas: ['roda cortada no recorte'] } : { mesmo_produto: true, nota: 9, diferencas: [], detalhes: [] },
    guardar: async (_img, conta, id) => `https://x.supabase.co/${conta}/${id}.jpg`,
  };
  const { c, gravado } = ctx(ia, itens);
  const out = await F.propor(c, { mkt: 'shopee', id: '254' });
  assert.equal(out.length, 1);
  const a = out[0];
  assert.equal(a.item_id, '101'); assert.equal(a.tipo, 'trocar_fotos'); assert.equal(a.so_simular, false); assert.equal(a.direto, true);
  // capa = recorte da foto 2; a colagem fica; o recorte reprovado da foto 3 volta a ser a original
  assert.deepEqual(a.payload.itens, [{ url: 'https://x.supabase.co/254/1011.jpg' }, { id: 'a1' }, { id: 'a3' }]);
  assert.match(a.motivo, /Recortei 1 foto/);
  assert.match(c.avisos.fotos, /roda cortada/);
  assert.match(c.avisos.fotos, /só o produto/);
  assert.equal(gravado[0].cursor.itens['102'].nota, 9);
  assert.equal(gravado[0].cursor.itens['103'].conferente.aprovada, false);
  assert.equal(gravado[0].cursor.itens['104'].conferente.aprovada, false);
});

test('troca na Shopee: confere as fotos de antes, sobe a capa nova na frente e confirma', async () => {
  let fotos = ['a', 'b'], chamadas = [];
  const t = async (acao, p) => {
    chamadas.push(acao);
    if (acao === 'shopee_get_items_batch') return { response: { item_list: [{ item_id: 9, image: { image_id_list: fotos } }] } };
    if (acao === 'shopee_upload_image') return { response: { image_info: { image_id: 'novo' } } };
    if (acao === 'shopee_update_item') { fotos = p.image.image_id_list; return { response: {} }; }
    throw new Error(acao);
  };
  const a = { marketplace: 'shopee', conta_id: '254', item_id: '9' };
  const r = await X.enviar({ t }, a, { k: 'foto_capa', url: 'https://x.supabase.co/n.jpg', ids_antes: ['a', 'b'] });
  assert.deepEqual(fotos, ['novo', 'a', 'b']);
  assert.deepEqual(r.rollback, { k: 'foto_capa_volta', ids: ['a', 'b'], novo: 'novo' });
  await X.enviar({ t }, a, r.rollback);
  assert.deepEqual(fotos, ['a', 'b']);
  fotos = ['c'];
  await assert.rejects(X.enviar({ t }, a, { k: 'foto_capa', url: 'https://x.supabase.co/n.jpg', ids_antes: ['a', 'b'] }), /mudaram/);
});

test('sem crédito de geração para na primeira capa; reprovada há pouco não é gerada de novo', async () => {
  const itens = [item('201', ['a']), item('202', ['b']), item('203', ['c'])];
  let geradas = 0;
  const ia = {
    baixar: async u => ({ mimeType: 'image/jpeg', data: 'x' }),
    avaliar: async () => ({ nota: 2, problemas: [] }),
    classificar: async () => ({ classes: ['recortar'], capa: 0 }),
    recortar: async () => { geradas++; throw new Error('Your prepayment credits are depleted.'); },
    conferir: async () => ({ mesmo_produto: true, nota: 9, diferencas: [] }), guardar: async () => 'https://x/y.jpg',
  };
  const { c } = ctx(ia, itens);
  c.h.sbSelect = async () => [{ cursor: { itens: { 201: { nota: 2, assin: 'a', em: new Date(AGORA).toISOString(), conferente: { aprovada: false, em: new Date(AGORA - 864e5).toISOString() } } } } }];
  assert.equal((await F.propor(c, { mkt: 'shopee', id: '254' })).length, 0);
  assert.ok(geradas >= 1 && geradas <= 3); // para depois do primeiro lote de 3
  assert.match(c.avisos.fotos, /credits/);
});

test('conferente: detalhe de ângulo não reprova; diferença grave reprova', () => {
  const ok = F.lerConferente({ mesmo_produto: true, nota: 9, diferencas_graves: [], detalhes: ['lanterna traseira escondida pelo ângulo'] });
  assert.equal(F.aprovada(ok), true);
  assert.deepEqual(ok.detalhes, ['lanterna traseira escondida pelo ângulo']);
  assert.equal(F.aprovada(F.lerConferente({ mesmo_produto: true, nota: 9, diferencas_graves: ['bloco laranja com mais pinos'], detalhes: [] })), false);
  assert.equal(F.aprovada(F.lerConferente({ mesmo_produto: true, nota: 9, diferencas: ['cor diferente'] })), false);
});

test('montarCapa: só os pixels da máscara vão para o fundo branco, centralizados', async t => {
  let sharp; try { sharp = require('sharp'); } catch (e) { return t.skip('sem sharp'); }
  // foto 200x200 cinza com um quadrado vermelho no meio; máscara cobre só o quadrado
  const foto = await sharp({ create: { width: 200, height: 200, channels: 3, background: '#808080' } }).composite([{ input: await sharp({ create: { width: 80, height: 80, channels: 3, background: '#ff0000' } }).png().toBuffer(), left: 60, top: 60 }]).jpeg().toBuffer();
  const mask = await sharp({ create: { width: 50, height: 50, channels: 3, background: '#ffffff' } }).png().toBuffer();
  const r = await F.montarCapa({ mimeType: 'image/jpeg', data: foto.toString('base64') }, [{ box_2d: [300, 300, 700, 700], mask: 'data:image/png;base64,' + mask.toString('base64') }]);
  const out = sharp(Buffer.from(r.data, 'base64')), meta = await out.metadata();
  assert.equal(meta.width, 1000); assert.equal(meta.height, 1000);
  const { data } = await out.raw().toBuffer({ resolveWithObject: true }), px = (x, y) => [...data.slice((y * 1000 + x) * 3, (y * 1000 + x) * 3 + 3)];
  assert.ok(px(10, 10).every(v => v > 245)); // canto branco, sem o cinza da foto
  const centro = px(500, 480); assert.ok(centro[0] > 200 && centro[1] < 60); // produto vermelho no meio
});

test('troca de todas as fotos: sobe as novas, mantém as outras pelo id e volta', async () => {
  let fotos = ['a', 'b', 'c'];
  const t = async (acao, p) => {
    if (acao === 'shopee_get_items_batch') return { response: { item_list: [{ item_id: 9, image: { image_id_list: fotos } }] } };
    if (acao === 'shopee_upload_image') return { response: { image_info: { image_id: 'n-' + p.image_url.slice(-5) } } };
    if (acao === 'shopee_update_item') { fotos = p.image.image_id_list; return { response: {} }; }
    throw new Error(acao);
  };
  const a = { marketplace: 'shopee', conta_id: '254', item_id: '9' };
  const r = await X.enviar({ t }, a, { k: 'fotos_lista', itens: [{ url: 'https://x/1.jpg' }, { id: 'a' }, { id: 'c' }], ids_antes: ['a', 'b', 'c'] });
  assert.deepEqual(fotos, ['n-1.jpg', 'a', 'c']);
  await X.enviar({ t }, a, r.rollback);
  assert.deepEqual(fotos, ['a', 'b', 'c']);
});

test('candidatos: botão de rodar Fotos agora pega até 12', () => {
  const its = Array.from({ length: 14 }, (_, i) => item(String(i + 1), [`f${i}`])), cache = Object.fromEntries(its.map((x, i) => [x.id, { nota: 3, assin: `f${i}` }]));
  assert.equal(F.candidatos(its, cache).length, 3);
  assert.equal(F.candidatos(its, cache, new Set(), 12).length, 12);
});

test('capa com nota ruim nunca fica igual: troca por outra foto limpa ou recorta a própria', () => {
  // classificador chamou a capa ruim de limpa e a escolheu: vai a foto limpa seguinte
  assert.deepEqual(F.plano(['limpa', 'manter', 'limpa', 'recortar'], 0, 4, true).map(p => [p.i, p.recortar]), [[2, false], [0, true], [1, false], [3, true]]);
  // sem outra limpa: a primeira recortável vira capa
  assert.deepEqual(F.plano(['manter', 'recortar', 'manter'], -1, 3, true)[0], { i: 1, recortar: true });
  // só a própria capa serve: recorta ela
  assert.deepEqual(F.plano(['limpa', 'manter'], 0, 2, true)[0], { i: 0, recortar: true });
  assert.equal(F.plano(['manter', 'manter'], -1, 2, true), null);
});
