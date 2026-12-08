const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync('js/pages-promocoes.js','utf8');
const tick = () => new Promise(resolve => setImmediate(resolve));
function montou({pref={}, portal=false, contas, falhaAgente=false,promocoesML} = {}) {
  const nodes = new Map();
  const control = () => ({ innerHTML:'', textContent:'', hidden:true, style:{}, classList:{toggle(){}}, dataset:{} });
  const select = control();
  select.value = ''; select.options = [];
  select.addEventListener = (evt, f) => { select.evento = f; };
  let listCalls=0, shCalls=0, adsCalls=0, consultas=[], rota;
  const storage = new Map(Object.entries(pref));
  const ctx = vm.createContext({
    console, Date, setTimeout,
    GLRPromoML:require('../js/promocoes-ml-aplicar'),
    GLRPromoAds:{
      lerMes:async()=>{adsCalls++;return {pct:60,valor:600};},
      obterManual:()=>{adsCalls++;return 50;},
      selecionar:(n)=>({pct:n,fonte:'manual'})
    },
    glrApiFetch:async()=>({ok:true,json:async()=>promocoesML||{itens:[]}}),
    Router:{register:(k,f)=>{if(k==='promocoes') rota=f}},
    document:{getElementById:k=>nodes.get(k),querySelectorAll:()=>[]},
    localStorage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,String(v))},
    GLR:{clientes:[],ctx:{},nomeConta:()=> 'Loja',quandoClientes:()=>{}},
    MarketplaceAPI:{
      listAccounts(){listCalls++;return contas ? contas(listCalls) : Promise.resolve([]);},
      call(k, p){consultas.push([k,p]);
        if(k==='ml_listing_fees')return Promise.resolve({data:{sale_fee_details:{percentage_fee:12,fixed_fee:4}}});
        if(k==='raw')return Promise.resolve({data:{coverage:{all_country:{list_cost:10}}}});
        return Promise.resolve({data:{results:[]}});}
    },
    _sb:{auth:{getSession:async()=>({data:{session:{user:{id:'fixture'}}}})},from(){return {select(){return this},eq(){return Promise.resolve({data:[],error:falhaAgente?{message:'rede indisponível'}:null})}}}},
    PromoShopee:{abrir(){shCalls++;}},
    _portalConfig:portal,
  });
  ctx.window=ctx;
  vm.runInContext(source,ctx);
  const box = { set innerHTML(str) {
    for(const id of ['promo-root','pm-auto','pm-agente','pm-ml','pm-shopee','pm-aba-auto','pm-aba-camp','pm-aba-agente','pm-contas-erro','promo-body']) nodes.set(id,control());
    nodes.set('promo-sel-conta',select);
  }};
  rota({},box);
  return {ctx,nodes,select,consultas,calls:()=>listCalls,shCalls:()=>shCalls,adsCalls:()=>adsCalls,storage};
}
test('preferência inválida volta ao Mercado Livre e aba sem conta não fica em branco', async()=>{
  const t=montou({pref:{glr_promo_mkt:'antigo',glr_promo_aba:'auto'}});
  await tick();
  assert.match(t.nodes.get('promo-root').innerHTML, /id="pm-ml" style=""/);
  assert.match(t.nodes.get('pm-auto').innerHTML, /Selecione uma conta/);
  assert.equal(t.shCalls(),0);
});
test('portal abre apenas a aba permitida mesmo com Shopee e agente memorizados',async()=>{
  const t=montou({portal:true,pref:{glr_promo_mkt:'shopee',glr_promo_aba:'agente'}});
  await tick();
  t.ctx._pmMkt('shopee'); t.ctx._pmAba('agente');
  assert.equal(t.shCalls(),0);
  assert.match(t.nodes.get('promo-root').innerHTML,/id="pm-ml" style=""/);
  assert.match(t.nodes.get('pm-auto').innerHTML,/Selecione uma conta/);
});
test('falha ao carregar contas aparece com opção de repetir, sem fingir lista vazia',async()=>{
  const t=montou({pref:{glr_promo_aba:'auto'},contas:n=>n===1?Promise.reject(Error('offline')):Promise.resolve([])});
  await tick();
  assert.equal(t.nodes.get('pm-contas-erro').hidden,false);
  assert.match(t.select.innerHTML,/Não foi possível carregar/);
  await t.ctx._pmRecarregarContas();
  assert.equal(t.nodes.get('pm-contas-erro').hidden,true);
  assert.match(t.select.innerHTML,/Nenhuma conta Mercado Livre disponível/);
});
test('falha no agente aparece separada da ausência de sugestões',async()=>{
  const t=montou({falhaAgente:true});
  await tick();
  assert.match(t.nodes.get('pm-agente').innerHTML,/Não consegui carregar as sugestões/);
  assert.match(t.nodes.get('pm-agente').innerHTML,/rede indisponível/);
  assert.doesNotMatch(t.nodes.get('pm-agente').innerHTML,/ainda não rodou/);
});
test('Shopee inicial não dispara consulta ML escondida', async()=>{
  const t=montou({pref:{glr_promo_mkt:'shopee'}});
  await tick();
  assert.equal(t.shCalls(),1);
  assert.equal(t.calls(),0);
  t.ctx._pmMkt('ml');
  await tick();
  assert.equal(t.calls(),1);
});

test('lista de campanhas do ML aceita resposta encapsulada e mostra erro quando não há lista', () => {
  const src = source.slice(source.indexOf('function campanhasML('), source.indexOf('async function buscarPromocoes('));
  const read = vm.runInNewContext(src + '\ncampanhasML');
  assert.equal(read({data:{response:{results:[{id:'a'}]}}})[0].id,'a');
  assert.equal(read({data:{promotions:[{id:'b'}]}})[0].id,'b');
  assert.equal(read({results:[]}).length,0);
  assert.throws(()=>read({data:{message:'formato estranho'}}),/formato reconhecido/);
  assert.throws(()=>read({data:{error:'permissão negada'}}),/permissão negada/);
});

test('Mercado Livre: recomendação e margem ignoram Ads manual e TACOS, mantendo frete, tarifas e demais despesas',async()=>{
  const pref={glr_promo_aba:'auto',glr_promo_ads_pct:JSON.stringify({ml:{'10':50}}),
    glr_aliquotas:'{"10":5}',glr_vendas_linhas:'[{"tipo":"pct","valor":2},{"tipo":"fixo","valor":3}]',
    glr_vendas_custo_catalogo:'{"MLB1234":40}'};
  const t=montou({pref,contas:async()=>[{marketplace:'ml',external_id:'10',nickname:'Loja'}],promocoesML:{em:Date.now(),itens:[{
    id:'MLB1234',titulo:'Produto exemplo',preco:150,cat:'A',tipo:'gold_special',mercadoEnvios:true,promos:[
      {id:'a',status:'candidate',type:'SMART',price:100},
      {id:'b',status:'candidate',type:'PRICE_DISCOUNT',min_discounted_price:80,max_discounted_price:130,suggested_discounted_price:80}
    ]
  }]}});
  await tick();await tick();
  const tela=()=>t.nodes.get('pm-auto').innerHTML;
  assert.match(tela(),/Margem antes de Ads/);
  assert.doesNotMatch(tela(),/pm-ads|Ajuste manual|TACOS do mês/);
  assert.match(tela(),/ajustado para bater a margem/);
  assert.match(tela(),/R\$\s*86,37/);
  assert.match(tela(),/>15,0%/);
  t.ctx._pmEscolha('MLB1234',0);
  assert.match(tela(),/>24,0%/); // R$100 - R$16 de tarifa - R$10 frete - R$40 custo - R$7 percentuais - R$3 fixos.
  assert.match(tela(),/lucro R\$\s*24,00/);
  assert.match(tela(),/frete R\$\s*10,00/);
  assert.equal(t.adsCalls(),0);
  assert.equal(t.storage.get('glr_promo_ads_pct'),pref.glr_promo_ads_pct);
});
