const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const calc = require('../js/promocoes-shopee.js');

const semDesp = { imp: 0, extraPct: 0, extraFixo: 0, ads: 0 };
const perto = (a, b) => assert.ok(Math.abs(a - b) < 0.01, `${a} ≠ ${b}`);

test('taxa da Shopee: medida nas vendas tem prioridade sobre a tabela 2026', () => {
  perto(calc.taxaShopee(100, 0.8).valor, 20);
  assert.equal(calc.taxaShopee(100, 0.8).fonte, 'medida');
  // tabela: R$ 50 → 20% + R$ 4; R$ 150 → 14% + R$ 20; R$ 250 → 14% + R$ 26
  perto(calc.taxaShopee(50, null).valor, 14);
  perto(calc.taxaShopee(150, null).valor, 41);
  perto(calc.taxaShopee(250, null).valor, 61);
  assert.equal(calc.taxaShopee(50, null).fonte, 'tabela');
  assert.equal(calc.taxaShopee(0, null), null);
});

test('margem sem custo fica vazia, nunca zero', () => {
  const r = calc.margemNoPreco(100, null, null, semDesp);
  assert.equal(r.margem, null);
  assert.equal(r.lucro, null);
  assert.ok(r.taxa > 0);
});

test('margem não desconta Ads e mantém custo, imposto, taxa, despesa percentual e fixa', () => {
  // 150 − 41 (tabela) − 60 custo − 150×(6+2)% − 2 fixo = 35.
  const d = {imp:6,extraPct:2,extraFixo:2};
  const r = calc.margemNoPreco(150,60,null,d);
  perto(r.lucro,35);
  perto(r.margem,35/150*100);
  assert.deepEqual(calc.margemNoPreco(150,60,null,{...d,ads:45}),r);
  assert.equal(calc.precoMinimo(60,.77,{...d,ads:45},15),calc.precoMinimo(60,.77,d,15));
});

test('preço mínimo devolve um preço que fecha a margem mínima (tabela por faixa)', () => {
  const d = { imp: 6, extraPct: 0, extraFixo: 0, ads: 0 };
  for (const custo of [10, 40, 60, 90, 150]) {
    const p = calc.precoMinimo(custo, null, d, 15);
    assert.ok(p > 0, `custo ${custo}`);
    assert.ok(calc.margemNoPreco(p, custo, null, d).margem >= 15 - 0.01, `custo ${custo} preço ${p}`);
    // um centavo abaixo já não fecha (dentro da mesma faixa)
    const antes = calc.margemNoPreco(p - 0.02, custo, null, d).margem;
    assert.ok(antes < 15 || calc.FAIXAS.some(f => f.ate === p), `custo ${custo}: ${p - 0.02} ainda dá ${antes}`);
  }
});

test('preço mínimo com taxa medida e quando nenhum preço fecha', () => {
  const p = calc.precoMinimo(50, 0.8, semDesp, 20); // 50 / (0,8 − 0,2) = 83,34
  perto(p, 83.34);
  assert.equal(calc.precoMinimo(50, 0.3, semDesp, 40), null);
  assert.equal(calc.precoMinimo(null, 0.8, semDesp, 10), null);
});

test('custo do cupom: porcentagem com teto, valor fixo, moedas e compra mínima', () => {
  perto(calc.custoCupom({ reward_type: 2, percentage: 10, max_price: 5 }, 100), 5);
  perto(calc.custoCupom({ reward_type: 2, percentage: 10, max_price: 0 }, 100), 10);
  perto(calc.custoCupom({ reward_type: 1, discount_amount: 15 }, 100), 15);
  perto(calc.custoCupom({ reward_type: 3, percentage: 20, max_price: 0 }, 50), 10);
  assert.equal(calc.custoCupom({ reward_type: 2, percentage: 10, min_basket_price: 200 }, 100), null);
});

test('a tela de Promoções carrega a visão Shopee; a única escrita é a oferta relâmpago, depois da confirmação', () => {
  const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
  assert.ok(html.indexOf('js/promocoes-shopee.js') > -1 && html.indexOf('js/promocoes-shopee.js') < html.indexOf('js/pages-promocoes.js'));
  const src = fs.readFileSync(path.join(__dirname, '../js/promocoes-shopee.js'), 'utf8');
  // descontos, cupons e preço seguem só leitura
  assert.equal(/shopee_(add|update|delete|end)_|flash_sale_(update|delete)|add_voucher/.test(src), false);
  // criar/adicionar na oferta relâmpago: só dentro de criarFlash, depois do GLR.confirmar, sem repetir sozinho
  const corpo = src.slice(src.indexOf('async function criarFlash'), src.indexOf('window._pmcAbrir = '));
  for (const a of ['shopee_flash_sale_create', 'shopee_flash_sale_add_items']) {
    assert.equal(src.split(`'${a}'`).length, 2, `${a} aparece uma vez só`);
    assert.ok(corpo.indexOf(`'${a}'`) > corpo.indexOf('GLR.confirmar('), `${a} depois da confirmação`);
    assert.ok(!new RegExp(`tentar\\([^\\n]*${a}`).test(src), `${a} sem repetição automática`);
  }
  const mcp = fs.readFileSync(path.join(__dirname, '../api/mcp.js'), 'utf8');
  for (const a of ['shopee_get_discount_list', 'shopee_get_discount', 'shopee_flash_sale_list', 'shopee_flash_sale_items', 'shopee_get_voucher_list', 'shopee_flash_sale_time_slots', 'shopee_flash_sale_item_criteria', 'shopee_flash_sale_create', 'shopee_flash_sale_add_items']) assert.ok(mcp.includes(`'${a}'`), a);
  // escrita só para a equipe: fora do conjunto do portal
  const portal = mcp.slice(mcp.indexOf('const ALLOWED_ACTIONS'), mcp.indexOf('const ACOES_EQUIPE'));
  assert.equal(/flash_sale_(create|add_items)/.test(portal), false);
});

test('oferta relâmpago: regra da Shopee pela categoria do produto, senão a de "All"', () => {
  const r = { criteria: [{ criteria_id: 17, min_discount: 1, max_discount: 99 }, { criteria_id: 20, min_discount: 10, max_discount: 50 }], pair_ids: [{ criteria_id: 17, category_list: [{ category_id: 0 }] }, { criteria_id: 20, category_list: [{ category_id: 100636 }] }] };
  assert.equal(calc.criterioDoItem(r, 100636).criteria_id, 20);
  assert.equal(calc.criterioDoItem(r, 555).criteria_id, 17);
  assert.equal(calc.criterioDoItem({}, 1), null);
});

test('oferta relâmpago: conferência bloqueia preço, estoque e regra da Shopee; margem só avisa', () => {
  const crit = { min_discount: 10, max_discount: 60, min_promo_stock: 1, max_promo_stock: 1000, min_discount_price: -1, max_discount_price: -1 };
  const base = { orig: 100, atual: 90, preco: 80, estoque: 5, estoqueDisp: 10, margem: 20, margemMin: 15, temCusto: true };
  assert.deepEqual(calc.checarModeloFlash(base, crit), { bloqueios: [], alertas: [] });
  assert.ok(calc.checarModeloFlash({ ...base, preco: null }, crit).bloqueios[0].includes('preço'));
  assert.ok(calc.checarModeloFlash({ ...base, preco: 100 }, crit).bloqueios.some(b => b.includes('preço cheio')));
  assert.ok(calc.checarModeloFlash({ ...base, preco: 95 }, crit).bloqueios.some(b => b.includes('desconto mínimo')));
  assert.ok(calc.checarModeloFlash({ ...base, preco: 30 }, crit).bloqueios.some(b => b.includes('desconto máximo')));
  assert.ok(calc.checarModeloFlash({ ...base, estoque: 11 }, crit).bloqueios.some(b => b.includes('estoque')));
  assert.ok(calc.checarModeloFlash({ ...base, estoque: null }, crit).bloqueios.some(b => b.includes('estoque')));
  assert.ok(calc.checarModeloFlash({ ...base, estoque: 2.5 }, crit).bloqueios.length);
  const ab = calc.checarModeloFlash({ ...base, margem: 5 }, crit);
  assert.equal(ab.bloqueios.length, 0); assert.ok(ab.alertas[0].includes('margem'));
  assert.ok(calc.checarModeloFlash({ ...base, temCusto: false, margem: null }, crit).alertas.some(a => a.includes('sem custo')));
  assert.ok(calc.checarModeloFlash({ ...base, preco: 92 }, crit).alertas.some(a => a.includes('hoje')));
  assert.ok(calc.checarModeloFlash(base, null).alertas.some(a => a.includes('regras')));
});

test('oferta relâmpago: monta o envio com e sem variação e lê as recusas', () => {
  const itens = calc.montarItensFlash([
    { item_id: '11', limite: 2, modelos: [{ model_id: 5, preco: 79.999, estoque: 3 }, { model_id: 6, preco: 70, estoque: 4 }] },
    { item_id: '12', limite: null, modelos: [{ model_id: 0, preco: 50, estoque: 7 }] },
    { item_id: '13', limite: 1, modelos: [] },
  ]);
  assert.deepEqual(itens, [
    { item_id: 11, purchase_limit: 2, models: [{ model_id: 5, input_promo_price: 80, stock: 3 }, { model_id: 6, input_promo_price: 70, stock: 4 }] },
    { item_id: 12, purchase_limit: 0, item_input_promo_price: 50, item_stock: 7 },
  ]);
  assert.deepEqual(calc.recusasFlash({ failed_items: [{ item_id: 11, model_id: 5, err_msg: 'price too high' }] }), [{ item_id: '11', model_id: 5, motivo: 'price too high' }]);
  assert.deepEqual(calc.recusasFlash({}), []);
});

test('ponte Shopee preserva resposta direta e encapsulada e não confunde recusa com sucesso', () => {
  const { respostaShopee, numeroOferta } = require('../js/promocoes-shopee.js');
  assert.equal(numeroOferta({ flash_sale_id: 42 }), 42);
  assert.equal(numeroOferta({ data: { response: { flash_sale_id: '42' }, error: 0 } }), '42');
  assert.throws(() => respostaShopee({ status:200, data:{ error:'flash_sale.invalid', message:'sem janela' } }), /sem janela/);
  assert.throws(() => respostaShopee({ data:{ response:{ error:'permission_denied' } } }), /permission_denied/);
  assert.equal(numeroOferta({ response:{ flash_sale_id:'0' } }), null);
});
test('janelas retornadas em formas alternativas mantêm a janela válida e não escondem resposta incompleta', () => {
  const { janelasShopee } = require('../js/promocoes-shopee.js');
  assert.deepEqual(janelasShopee({ time_slots:[{time_slot_id:'5',start_time:'20',end_time:30},{timeslot_id:1,start_time:2,end_time:3}] },10).map(x=>x.timeslot_id),['5']);
  assert.deepEqual(janelasShopee({ time_slot_list:[] },10),[]);
  assert.throws(()=>janelasShopee({},10),/não trouxe a lista/);
});
test('sugere faixa de 5, 10 e 15% só quando o preço do desconto mantém a margem mínima',()=>{
 const modelo={orig:68,atual:68,estoque:3};
 const d={...semDesp,imp:4};
 const x=calc.opcoesDescontoShopee(modelo,20.65,null,d,15);
 assert.deepEqual(x.map(o=>o.faixa),[5,10,15]);
 const o=calc.opcaoRecomendadaShopee(x);assert.equal(o.preco,61.2);
 perto(o.margem,calc.margemNoPreco(o.preco,20.65,null,d).margem);
 const x2=calc.opcoesDescontoShopee(modelo,20.65,null,{...d,ads:26},15);
 assert.deepEqual(x2,x);
 assert.deepEqual(calc.opcoesDescontoShopee(modelo,42,null,d,15),[]);
});
test('sugestão considera a taxa na nova faixa e não recomenda aumento, produto sem custo ou sem estoque',()=>{
 const d={...semDesp,imp:4};
 const op=calc.opcoesDescontoShopee({orig:102,atual:102},50,null,d,15);
 for(const x of op)assert.ok(calc.margemNoPreco(x.preco,50,null,d).margem>=15);
 assert.deepEqual(calc.opcoesDescontoShopee({orig:102,atual:81},40,null,d,15),[]);
 assert.deepEqual(calc.opcoesDescontoShopee({orig:102,atual:102,estoque:0},25,null,d,15),[]);
 assert.deepEqual(calc.opcoesDescontoShopee({orig:102,atual:102},null,null,d,15),[]);
});

test('oferta relâmpago: o que falta para enviar aparece em palavras, e o botão não fica apagado', () => {
  const { faltasCria } = calc;
  const slots = [{ timeslot_id: 531649205055659, start_time: 1, end_time: 2 }];
  const ok = { it: { id: '58271153852', nome: 'Mesa' }, m: { id: 0, nome: '' }, e: { chk: { bloqueios: [] } } };
  const erro = { it: { id: '22299875524', nome: 'Cadeira' }, m: { id: 7, nome: 'Preta' }, e: { chk: { bloqueios: ['informe o preço da oferta'] } } };
  assert.deepEqual(faltasCria({ slots, slot: '531649205055659' }, [ok]), []);
  assert.deepEqual(faltasCria({ slots, slot: '' }, [ok]).map(f => f.txt), ['escolha a janela no passo 1']);
  assert.equal(faltasCria({ slots: null, slot: '' }, [ok])[0].txt, 'as janelas ainda estão carregando (passo 1)');
  const f = faltasCria({ slots, slot: '531649205055659' }, [ok, erro]);
  assert.equal(f[0].onde, 'pmc-22299875524-7');
  assert.match(f[0].txt, /1 variação\(ões\) com ✕: Cadeira \(Preta\): informe o preço da oferta/);
  const src = fs.readFileSync(path.join(__dirname, '../js/promocoes-shopee.js'), 'utf8');
  assert.match(src, /\$\{c\.enviando \? 'disabled' : ''\} onclick="window\._pmcCriar\(\)"/);
});
