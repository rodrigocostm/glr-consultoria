const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'), vm=require('node:vm');
const src=fs.readFileSync('js/pages-produtos.js','utf8');
function trecho(inicio,fim){return src.slice(src.indexOf(inicio),src.indexOf(fim,src.indexOf(inicio)));}
const adiar=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
const tick=()=>new Promise(r=>setImmediate(r));
function contexto(extra={}){
 const dados={},avisos=[];
 const ctx={portal:false,st:{cliente:'',rows:[],anuncios:[]},geracao:1,
  montarLinhas:()=>ctx.st.rows,telaAtual:()=>true, render:()=>{}, num:Number, chaveAnuncio:a=>a.id,
  alvosVariacao:()=>[],F:{comvenda:()=>true,semvinculo:r=>r.virtual},vendidosDaLinha:()=>1,
  lerJSON:(k,d)=>dados[k]||d,localStorage:{setItem:(k,v)=>dados[k]=JSON.parse(v)},
  GLR:{clientes:[{id:1,nome:'A'},{id:2,nome:'B'}],avisar:(...a)=>avisos.push(a)},
  window:{},Promise,Date,...extra};
 dados.glr_mc_vinculos={'1':[{}],'2':[{}]};
 vm.createContext(ctx);return {ctx,dados,avisos};
}
const gravar=trecho('  function gravarPendencias()', '  // "Conferir todos"');
const conferir=trecho('  async function conferirTodos()', '  window._prConferirTodos');
const vars=trecho('  function conferirVariacoesComCusto()', '  // ── NCM');
test('aguarda anúncios e variações reais, mesmo após três minutos, antes de passar de cliente',async()=>{
 const anuncios=adiar(),variacoes=adiar(),chamadas=[];
 const {ctx,dados}=contexto({Date:class extends Date{static now(){return 10**15;}}});
 ctx.window._prCliente=async(id,forcar)=>{assert.equal(forcar,true);chamadas.push(id);ctx.st.cliente=id;ctx.st.carregando=true;ctx.st.vendas90=null;await anuncios.promise;ctx.st.carregando=false;ctx.st.vendas90=new Map();};
 ctx.conferirVariacoesComCusto=()=>variacoes.promise;
 vm.runInContext(gravar+conferir,ctx);
 const p=ctx.conferirTodos();await tick();assert.deepEqual(chamadas,['1']);assert.equal(dados.glr_sem_custo_venda,undefined);
 anuncios.resolve();await tick();assert.deepEqual(chamadas,['1']);assert.equal(dados.glr_sem_custo_venda,undefined);
 variacoes.resolve();await p;assert.deepEqual(chamadas,['1','2']);assert.equal(dados.glr_sem_custo_venda['2'].n,0);
});
test('falha na leitura preserva último resultado e informa conferência incompleta',async()=>{
 const {ctx,dados,avisos}=contexto();dados.glr_sem_custo_venda={'1':{n:9}};
 ctx.window._prCliente=async id=>{ctx.st.cliente=id;ctx.st.erro='Falha';};
 ctx.conferirVariacoesComCusto=async()=>{};
 vm.runInContext(gravar+conferir,ctx);await ctx.conferirTodos();
 assert.equal(dados.glr_sem_custo_venda['1'].n,9);assert.equal(avisos[0][1],'info');assert.match(avisos[0][0],/Não foi possível concluir: A, B/);
});
test('reutiliza a conferência de variações em andamento e não conclui antes dela',async()=>{
 const pendente=adiar();let leituras=0;
 const {ctx}=contexto({alvosVariacao:r=>r.pendente?[{}]:[],carregarVariacoesShopee:async r=>{leituras++;await pendente.promise;r.pendente=false;}});
 ctx.st.cliente='1';ctx.st.rows=[{custo:0,custoExtra:0,custosVariacao:{'a#1':10},pendente:true}];
 vm.runInContext(vars,ctx);
 const primeira=ctx.conferirVariacoesComCusto(),segunda=ctx.conferirVariacoesComCusto();
 assert.equal(primeira,segunda);assert.equal(leituras,1);assert.equal(ctx.st.conferindoVar,true);
 pendente.resolve();await segunda;assert.equal(ctx.st.conferindoVar,false);
});
test('resposta antiga de variações não limpa carregamento nem grava cache do cliente novo',async()=>{
 const pendente=adiar();const {ctx,dados}=contexto({alvosVariacao:()=>[{}],carregarVariacoesShopee:()=>pendente.promise});
 ctx.st.cliente='1';ctx.st.rows=[{custo:0,custoExtra:0,custosVariacao:{'a#1':10}}];
 vm.runInContext(vars,ctx);const p=ctx.conferirVariacoesComCusto();
 ctx.geracao++;ctx.st.cliente='2';ctx.st.conferindoVar=true;
 pendente.resolve();await p;assert.equal(ctx.st.conferindoVar,true);assert.equal(dados.glr_prod_anuncios_1,undefined);
});
test('não publica contagem enquanto vendas, anúncios ou variações estiverem incompletos',()=>{
 const {ctx,dados}=contexto();vm.runInContext(gravar,ctx);
 Object.assign(ctx.st,{cliente:'1',vendas90:new Map(),carregando:true});assert.equal(ctx.gravarPendencias(),false);
 ctx.st.carregando=false;ctx.st.conferindoVar=true;assert.equal(ctx.gravarPendencias(),false);
 ctx.st.conferindoVar=false;ctx.st.rows=[{custo:0,custoExtra:0,custosVariacao:{'a#1':10},anuncios:[{id:'a'}]}];ctx.st.porChave=new Map([['a',{varErro:'indisponível'}]]);assert.equal(ctx.gravarPendencias(),false);assert.equal(dados.glr_sem_custo_venda,undefined);
});
test('aguarda vendas após anúncios e limpa vendas do cliente anterior',async()=>{
 const anuncios=adiar(),vendas=adiar();let terminou=false;
 const {ctx}=contexto({obterContas:async()=>[{id:'1',nome:'A'}],buscarAnunciosConta:()=>anuncios.promise,somarVendidosSemAnuncio:()=>vendas.promise,associarPeloSku:()=>{terminou=true;}});
 ctx.st.cliente='1';ctx.st.vendas90=new Map([['antigo',9]]);
 vm.runInContext(trecho('  async function carregarAnuncios(forcar)', '  // ── Associação'),ctx);
 const p=ctx.carregarAnuncios(true);assert.equal(ctx.st.vendas90,null);await tick();assert.equal(ctx.st.carregando,true);
 anuncios.resolve([{id:'a'}]);await tick();assert.equal(ctx.st.carregando,true);assert.equal(terminou,false);
 vendas.resolve();await p;assert.equal(ctx.st.carregando,false);assert.equal(terminou,true);
});
test('erro das vendas não se transforma em mapa vazio confirmado',async()=>{
 const erro=Promise.resolve({data:null,error:{message:'offline'}}),query=new Proxy({then:erro.then.bind(erro)},{get:(o,k)=>k==='then'?o.then:()=>query});
 const {ctx}=contexto({_sb:{rpc:()=>query}});ctx.st.contas=[{id:'1',mkt:'ml',nome:'A'}];
 vm.runInContext(trecho('  async function somarVendidosSemAnuncio(minha)', '  // Cada loja'),ctx);
 await assert.rejects(ctx.somarVendidosSemAnuncio(1),/Não foi possível carregar todas as vendas/);assert.equal(ctx.st.vendas90,undefined);
});
