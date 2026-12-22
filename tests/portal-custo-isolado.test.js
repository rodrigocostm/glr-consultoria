const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const arquivo=p=>fs.readFileSync(p,'utf8');

test('grava custo de anúncio confirmado com chave exclusiva do cliente e loja',async()=>{
 const db=[];
 const api=arquivo('api/mcp.js').split('async function salvarCustoPortal(')[1].split('\n}')[0];
 const salvar=vm.runInNewContext('(async function('+api+'\n})',{
  tiops:async(_key,_acao,p)=>({data:[{id:'MLB123',seller_id:p.meliUserId}]}),
  require:()=>({fundirCatalogo:async ch=>db.push(['catalogo',Array.from(ch,x=>Array.from(x))]),
   fundirColecao:async(cli,ch)=>db.push([cli,Array.from(ch,x=>Array.from(x))])}),
  Set,Date,encodeURIComponent,
 });
 const a=await salvar('teste',{meliUserId:'101',itens:[{id:'MLB123',valor:24.99}]},'clienteA',new Set(['101']));
 assert.deepEqual(db,[['catalogo',[['pv:clienteA:ml:101:MLB123',24.99]]],['clienteA',[['pv:clienteA:ml:101:MLB123',24.99]]]]);
 assert.equal(a.chaves['pv:clienteA:ml:101:MLB123'],24.99);
});

test('troca de login elimina cache anterior; memória não usa a cópia persistente da equipe',()=>{
 const js=arquivo('js/supabase-init.js');
 const raw={glr_vendas_custo_catalogo:'{"adm":99}',glr_portal_vendas_v10_anterior:'dados antigos'};
 const get=k=>raw[k]??null, set=(k,v)=>raw[k]=v;
 Object.defineProperties(raw,{getItem:{value:get,configurable:true,writable:true},removeItem:{value:k=>delete raw[k],configurable:true,writable:true},setItem:{value:set,configurable:true,writable:true}});
 const contexto={localStorage:raw,window:{_portalConfig:null},Map};
 vm.createContext(contexto);
 const trecho=js.slice(js.indexOf('const _localSetItem'),js.indexOf('// Navegador sem espaço'));
 const ramo=js.split("_trocarMetodo('setItem', function(key, value) {")[1].split('\n')[1];
 vm.runInContext(trecho+'\nlocalStorage.setItem=function(key,value){'+ramo+' _localSetItem(key,value);};\nfunction _limparReservaCustos(){}\nwindow.limpar=_limparDadosPortal;',contexto);
 assert.equal(raw.getItem('glr_vendas_custo_catalogo'),'{"adm":99}');
 contexto.window.limpar();contexto.window._portalConfig={clienteId:'A'};
 raw.setItem('glr_vendas_custo_catalogo','{"Só A":10}');
 assert.equal(raw.getItem('glr_vendas_custo_catalogo'),'{"Só A":10}');
 assert.equal(raw.glr_vendas_custo_catalogo,undefined);
 contexto.window.limpar();contexto.window._portalConfig={clienteId:'B'};
 assert.equal(raw.getItem('glr_vendas_custo_catalogo'),null);
 assert.equal(raw.glr_portal_vendas_v10_anterior,undefined);
});

test('a atualização atrasada de custos de um login não abastece a sessão seguinte',async()=>{
 const js=arquivo('js/pages-portal.js').split('async function _portalSincronizarCustos()')[1].split('\nfunction _portalCustos')[0];
 let devolver;const escritos=[];
 const win={_portalConfig:{clienteId:'A',contaIds:['1']}};
 const atualizar=vm.runInNewContext('(async function()'+js.trim()+')',{
  window:win,_sb:{from:()=>({select:()=>({eq:()=>new Promise(r=>{devolver=r})})})},localStorage:{setItem:(k,v)=>escritos.push([k,v])},
 });
 const a=atualizar();
 win._portalConfig={clienteId:'B',contaIds:['2']};
 devolver({data:[{colecao:'custo_catalogo',dados:{old:99}}]});
 await a;
 assert.deepEqual(escritos,[]);
 const b=atualizar();
 devolver({data:[{colecao:'custo_catalogo',dados:{'pv:B:ml:2:MLB4':19,'pv:B:ml:1:MLB3':90}}]});
 await b;
 assert.deepEqual(JSON.parse(escritos.find(([k])=>k==='glr_vendas_custo_catalogo')[1]),{'pv:B:ml:2:MLB4':19,MLB4:19});
 assert.equal(escritos.find(([k])=>k==='glr_aliquotas')[1],'{}');
});
