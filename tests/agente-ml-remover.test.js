const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
// Remover conta do agente ML: desliga a Adman antes de apagar a config, filtra por marketplace e respeita o "Cancelar".
function tela(confirma, falhaAdman) {
 let route;const window={};const ops=[];
 const q=(tabela)=>{const o={tabela,acao:null,filtros:[],campos:null};ops.push(o);const b={
  update(c){o.acao='update';o.campos=c;return b;}, delete(){o.acao='delete';return b;}, insert(c){o.acao='insert';o.campos=c;return Promise.resolve({error:null});},
  eq(k,v){o.filtros.push([k,v]);return b;}, select(){return Promise.resolve({data:[{conta_id:'9'}],error:null});},
  then(r){return Promise.resolve({error:o.tabela==='glr_ads_autonomo'&&falhaAdman?{message:'x'}:null}).then(r);} };return b;};
 const avisos=[];
 const GLR={ctx:{},confirmar:async()=>confirma,avisar:(m,t)=>avisos.push([m,t])};
 const code=fs.readFileSync(require.resolve('../js/pages-agente-ml.js'),'utf8').replace(/  carregar\(\);\s*\}\);\s*$/, '  window.__teste={state};\n});');
 vm.runInNewContext(code,{window,Router:{register:(n,fn)=>route=fn},localStorage:{getItem:()=>null,removeItem(){},setItem(){}},GLR,console,Date,Map,Set,setTimeout:()=>0,_sb:{from:q,auth:{getSession:async()=>({data:{}})}},MarketplaceAPI:{listAccounts:async()=>[]},fetch:async()=>({ok:false}),document:{getElementById:()=>null}});
 route({}, {innerHTML:''});
 const t=window.__teste;
 return {t,ops,avisos,window,prep(){t.state.configs=[{conta_id:'9',marketplace:'ml',ativo:true,meta_acos:10}];t.state.adman=[{conta_id:'9',ligado:true,modo:'execucao'}];t.state.aberta='9';}};
}
test('remover desliga a Adman, depois apaga só a config ML e registra no histórico',async()=>{
 const x=tela(true);x.prep();const antes=x.ops.length;
 await x.window._amlExcluir('9');
 const novas=x.ops.slice(antes).filter(o=>o.acao);
 assert.equal(novas[0].tabela,'glr_ads_autonomo');assert.equal(novas[0].acao,'update');assert.equal(novas[0].campos.ligado,false);
 assert.equal(novas[1].tabela,'glr_agente_config');assert.equal(novas[1].acao,'delete');assert.deepEqual(novas[1].filtros,[['conta_id','9'],['marketplace','ml']]);
 assert.equal(novas[2].tabela,'glr_agente_log');assert.equal(novas[2].campos.dados.marketplace,'ml');
 assert.equal(x.t.state.aberta,null);
});
test('cancelar não mexe em nada',async()=>{
 const x=tela(false);x.prep();const antes=x.ops.length;
 await x.window._amlExcluir('9');
 assert.equal(x.ops.slice(antes).filter(o=>o.acao).length,0);
});
test('se não conseguir desligar a Adman, não apaga a config',async()=>{
 const x=tela(true,true);x.prep();const antes=x.ops.length;
 await x.window._amlExcluir('9');
 assert.ok(!x.ops.slice(antes).some(o=>o.acao==='delete'));
 assert.ok(x.avisos.some(([m,t])=>t==='erro'&&/Adman/.test(m)));
});
