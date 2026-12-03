const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require.resolve('../js/pages-vendas.js'), 'utf8');

function tela(foco, { portal = false, esperarContas, semVinculo = false } = {}) {
  const calls = [], routes = {}, listeners = new Map(), elements = new Map();
  const cliente = [{id:'1',nome:'Cliente Um'}, {id:'2',nome:'Cliente Dois'}];
  const contas = [{external_id:'a',marketplace:'meli',param_to_use:{meliUserId:'10'}},
    {external_id:'b',marketplace:'meli',param_to_use:{meliUserId:'20'}},
    {external_id:'a',marketplace:'shopee',param_to_use:{shopId:'30'}}];
  const cache = new Map([
    ['glr_mc_vinculos',JSON.stringify(semVinculo ? {} : {1:[{marketplace:'ml',external_id:'10'}], 2:[{marketplace:'ml',external_id:'20'}]})],
    ['glr_vendas_cache',JSON.stringify({pedidos:[{id:'NAO MOSTRAR'}],dataFrom:'2026-12-01',dataTo:'2026-12-01'})],
  ]);
  function node(id) { return {id, html:'', set innerHTML(h){this.html=h;for(const x of h.matchAll(/id="([^"]+)"/g))if(!elements.has(x[1]))elements.set(x[1],node(x[1]));}, get innerHTML(){return this.html}, isConnected:true, style:{}, dataset:{}, events:{}, addEventListener(k,f){this.events[k]=f}, querySelector:q=>['.dcb-toggle','.dcb-panel'].includes(q)?node(q):null, querySelectorAll:()=>[]}; }
  const container = { html:'', contains:r=>elements.get('root')===r, querySelector:q=>q==='[data-vendas-raiz]' ? elements.get('root') : null,
    set innerHTML(h) { this.html=h; elements.clear(); if(h.includes('data-vendas-raiz'))elements.set('root',node('root')); for(const x of h.matchAll(/id="([^"]+)"/g))elements.set(x[1],node(x[1])); },
    get innerHTML(){return this.html} };
  const base = { mktDe:m=>m==='meli'?'ml':m, chave:(a,b)=>a+':'+b, cobre:()=>true, carregar:async()=>{calls.push(['base']); return {}}, iniciarTempoReal:()=>calls.push(['realtime']) };
  const q=table=>{const filtros={};return {select(){return this},eq(k,v){filtros[k]=v;return this},gte(){return this},lt(){return this},order(){return this},range(){calls.push([table,{...filtros}]);return Promise.resolve({data:[],error:null})}}};
  const context={Router:{routes,register(n,f){routes[n]=f}},window:{_portalConfig:portal?{}:null,BaseDados:base,addEventListener(k,f){listeners.set(k,f)},removeEventListener(k){listeners.delete(k)}},GLR:{clientes:cliente,ctx:{cliente:()=>foco},contasClientesInativos:()=>new Set()},
    localStorage:{getItem:k=>cache.get(k)||null,setItem:(k,v)=>cache.set(k,v)},document:{createElement:()=>node('style'),head:{appendChild(){}},getElementById:id=>elements.get(id)||null,addEventListener(){},querySelectorAll:()=>[]},
    BaseDados:base,_sb:{from:q},MarketplaceAPI:{call:async(tipo)=>{calls.push([tipo]);if(esperarContas)await esperarContas;return {data:{accounts:portal?[contas[1]]:contas}}}},console:{warn(){},error(){}},setTimeout,clearTimeout};
  vm.runInNewContext(source,context);
  return {calls,elements,container,cache,listeners,abrir:params=>routes.vendas(params||{},container),focar:id=>{foco=id}};
}
const tick=()=>new Promise(setImmediate);

for(const foco of ['', 'inexistente']) test('sem cliente válido: não lê cache, contas, base, pedidos ou tempo real ('+foco+')',async()=>{
 const t=tela(foco); await t.abrir({aba:'semanal'});await tick();
 assert.match(t.container.innerHTML,/Selecione um cliente para ver as vendas/);
 assert.deepEqual(t.calls,[]);
 assert.equal(t.listeners.has('glr-base-atualizada'),false);
 assert.doesNotMatch(t.container.innerHTML,/NAO MOSTRAR|btn-buscar/);
});
test('cliente selecionado: lê somente suas contas vinculadas sem cruzar IDs de plataformas',async()=>{
 const t=tela('1');await t.abrir();await tick();
 assert.deepEqual(t.calls.filter(x=>x[0]==='glr_pedidos'),[['glr_pedidos',{marketplace:'ml',conta_id:'10'}]]);
 assert.match(t.elements.get('vendas-status').innerHTML,/0 pedidos/);
});
test('cliente sem vínculo não cai na carteira toda',async()=>{
 const t=tela('1',{semVinculo:true});await t.abrir();await tick();
 assert.equal(t.calls.some(x=>x[0]==='base'||x[0]==='glr_pedidos'),false);
 assert.match(t.elements.get('vendas-status').textContent,/não tem contas conectadas/);
});
test('se a seleção for limpa enquanto carrega as contas, não começa a consulta de pedidos',async()=>{
 let liberar;const t=tela('1',{esperarContas:new Promise(r=>liberar=r)});await t.abrir();
 t.focar('');await t.abrir();liberar();await tick();
 assert.match(t.container.innerHTML,/Selecione um cliente/);
 assert.equal(t.calls.some(x=>x[0]==='base'||x[0]==='glr_pedidos'),false);
});
test('portal continua consultando a própria conta sem seletor global',async()=>{
 const t=tela('',{portal:true});t.cache.delete('glr_vendas_cache');await t.abrir();await tick();
 assert.deepEqual(t.calls.filter(x=>x[0]==='glr_pedidos'),[['glr_pedidos',{marketplace:'ml',conta_id:'20'}]]);
});

test('funil embutido sem cliente também não consulta vendas',()=>{
 const funil=fs.readFileSync(require.resolve('../js/pages-funil.js'),'utf8');
 let handler;
 vm.runInNewContext(funil,{Router:{register(n,f){handler=f}},GLR:{ctx:{cliente:()=>''}}});
 assert.doesNotThrow(()=>handler({}, {id:'sec-funil'}), 'sem cliente nem inicia os objetos ou consultas');
});
