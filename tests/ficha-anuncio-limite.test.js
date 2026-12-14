const { test } = require('node:test');
const assert = require('node:assert/strict');
const P = require('../js/anuncio-publicar.js');

const ficha = (req, vals, opt = []) => ({ cat: { id: 'categoria' }, preco: '20', req, opt, vals });
const rascunho = (m, cn) => ({ p: { titulo: 'Título', descricao: 'Descrição do produto', estoque: '1', peso: '1', compr: '2', larg: '2', alt: '2' }, fotos: [{}], canal: { [m]: cn } });
const mlTexto = { id: 'MODELO', tipo: 'texto', nome: 'Modelo', max: 10 };

test('Shopee separa quantidade de opções do limite de texto, incluindo rascunhos salvos', async () => {
  const cat = await P.ficha('shopee', '123', { id: 100 }, async acao => acao === 'shopee_get_attributes'
    ? { response: { list: [{ attribute_tree: [{ attribute_id: 5, name: 'Modelo', mandatory: true,
      attribute_info: { input_type: 3, max_value_count: 1 } }] }] } }
    : { response: { brand_list: [] } });
  const [a] = cat.req;
  assert.equal(a.maxSelecoes, 1);
  assert.equal(a.max, undefined);
  const texto = 'Modelo novo de 2026';
  const cn = ficha([{ ...a, max: 1 }], { 5: texto }); // rascunho vindo da versão anterior
  assert.deepEqual(P.pendencias(rascunho('shopee', cn), ['shopee']), []);
  assert.equal(P.valsShopee(cn)[0].attribute_value_list[0].original_value_name, texto);
});

test('Mercado Livre mantém o limite da categoria só em texto e não corta o valor salvo', async () => {
  const cat = await P.ficha('ml', '123', { id: 'MLB1' }, async () => [
    { id: 'MODELO', name: 'Modelo', value_type: 'string', value_max_length: 10, tags: { required: true } }
  ]);
  assert.equal(P.limiteTexto('ml', cat.req[0]), 10);
  assert.equal(P.limiteTexto('ml', { ...mlTexto, tipo: 'lista' }), 0);
  assert.equal(P.limiteTexto('ml', { ...mlTexto, max: 0 }), 0);
  assert.equal(P.limiteTexto('ml', { ...mlTexto, max: true }), 0);
  assert.equal(P.limiteTexto('tiktok', mlTexto), 0);
  const cn = ficha([], { MODELO: '12345678901' }, cat.req);
  const st = rascunho('ml', cn);
  assert.deepEqual(P.pendencias(st, ['ml']), [{ passo: 3, t: 'Mercado Livre: Modelo deve ter até 10 caracteres' }]);
  assert.equal(cn.vals.MODELO, '12345678901');
  let envios = 0;
  await assert.rejects(P.publicar('ml', '123', st, { call: () => { envios++; } }), /Modelo deve ter até 10 caracteres/);
  assert.equal(envios, 0);
  cn.vals.MODELO = '1234567890';
  assert.deepEqual(P.pendencias(st, ['ml']), []);
});
