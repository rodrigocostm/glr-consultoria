const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync('js/pages-promocoes.js','utf8');
const tick = () => new Promise(resolve => setImmediate(resolve));
function montou({pref={}, portal=false, contas, falhaAgente=false} = {}) {
  const nodes = new Map();
  const control = () => ({ innerHTML:'', textContent:'', hidden:true, style:{}, classList:{toggle(){}}, dataset:{} });
  const select = control();
  select.value = ''; select.options = [];
  select.addEventListener = (evt, f) => { select.evento = f; };
  let listCalls=0, shCalls=0, consultas=[], rota;
  const storage = new Map(Object.entries(pref));
  const ctx = vm.createContext({
    console, Date,
    Router:{register:(k,f)=>{if(k==='promocoes') rota=f}},
    document:{getElementById:k=>nodes.get(k),querySelectorAll:()=>[]},
    localStorage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,String(v))},
    GLR:{clientes:[],ctx:{},nomeConta:()=> 'Loja',quandoClientes:()=>{}},
    MarketplaceAPI:{
      listAccounts(){listCalls++;return contas ? contas(listCalls) : Promise.resolve([]);},
      call(k, p){consultas.push([k,p]); return Promise.resolve({data:{results:[]}});}
    },
    _sb:{from(){return {select(){return this},eq(){return Promise.resolve({data:[],error:falhaAgente?{message:'rede indisponível'}:null})}}}},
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
  return {ctx,nodes,select,consultas,calls:()=>listCalls,shCalls:()=>shCalls};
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
