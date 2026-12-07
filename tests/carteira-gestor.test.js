const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const code = fs.readFileSync('js/supabase-init.js','utf8').split("const _carteiraKey =")[1].split('localStorage.setItem = function')[0];
const form = fs.readFileSync('js/pages-clientes.js','utf8').split('Router.register(')[0];
const initial = () => ({ chave:'glr_clientes', atualizado_em:'2026-12-03T20:56:00.925Z',
  dados:[{id:1, gestorId:2, gestor:'Antigo', status:'ativo', historico:[]},{id:2, gestorId:3, nome:'B'}] });
function setup({race,deny,portal=false}={}) {
  let db=initial(), cache, writes=0, filter;
  const api={
    from(table) { assert.equal(table,'glr_storage'); return {
      select(){return this}, eq(){return this},
      async single(){return {data:structuredClone(db)}},
      update(fields){writes++; let value; return {eq(k,v){ if(k==='atualizado_em') value=filter=v; return this }, select(){return this},
        async maybeSingle(){
          if(deny) return {error:{message:'offline'}};
          if(race && writes===1) race(db);
          if(value!==db.atualizado_em) return {data:null};
          db={...db,...structuredClone(fields)};
          return {data:{...db,dados:db.dados.map(x=>Object.fromEntries(Object.entries(x).reverse()))}};
        }
      }},
    }},
  };
  const ctx=vm.createContext({window:{_glrAcessoPronto:true,_portalConfig:portal},_sb:api,_gravando:0,
    _guardarLocal(k,v){assert.equal(k,'glr_clientes');cache=JSON.parse(v)},_comPrazo:p=>p});
  vm.runInContext('const _carteiraKey ='+code+'\n'+form,ctx);
  const edit=ctx.window.glrEditarCarteira;
  const orig=structuredClone(db.dados[0]);
  return {apply:(id,name)=>edit(lista=>ctx.editarCamposCliente(lista,orig,{gestorId:id,gestor:name})),
    cache:()=>cache, db:()=>db, ctx, writes:()=>writes, filter:()=>filter,
    old:row=>{ctx.old=row;return vm.runInContext('_aplicarCarteira(old)',ctx)}};
}
test('confirma a troca com resposta JSONB em ordem diferente, e ignora leitura antiga', async()=>{
  const t=setup();
  await t.apply(8,'Novo');
  assert.equal(t.filter(),initial().atualizado_em);
  assert.equal(t.cache()[0].gestorId,8);
  assert.equal(t.cache()[1].gestorId,3);
  assert.equal(t.old(initial()),false);
  assert.equal(t.cache()[0].gestorId,8);
});
test('gravação simultânea em outro campo ou cliente é preservada',async()=>{
  const t=setup({race(db){db.atualizado_em='2026-12-04T00:00:01Z';db.dados[0].historico.push({mes:'Novembro'});db.dados[1].nome='B novo'}});
  await t.apply(8,'Novo');
  assert.equal(t.writes(),2);
  assert.equal(t.cache()[0].historico[0].mes,'Novembro');
  assert.equal(t.cache()[1].nome,'B novo');
});
test('troca simultânea do mesmo gestor não é sobrescrita',async()=>{
  const t=setup({race(db){db.atualizado_em='2026-12-04T00:00:01Z';db.dados[0].gestorId=9;}});
  await assert.rejects(t.apply(8,'Novo'),/Outra pessoa/);
  assert.equal(t.db().dados[0].gestorId,9);
  assert.equal(t.cache(),undefined);
});
test('falha não muda lista local, nem dá sucesso; portal não grava', async()=>{
  const t=setup({deny:true});
  await assert.rejects(t.apply(8,'Novo'),/recusou/);
  assert.equal(t.cache(),undefined);
  assert.equal(t.db().dados[0].gestorId,2);
  const portal=setup({portal:true});
  await assert.rejects(portal.apply(8,'Novo'),/Sessão/);
  assert.equal(portal.writes(),0);
});
test('id atual prevalece sobre nome antigo; cadastro sem id mantém retrocompatibilidade',()=>{
  const {ctx}=setup();
  assert.equal(ctx.clienteDoGestor({gestorId:'8',gestor:'Antigo'},{id:8,nome:'Novo'}),true);
  assert.equal(ctx.clienteDoGestor({gestorId:'8',gestor:'Antigo'},{id:2,nome:'Antigo'}),false);
  assert.equal(ctx.clienteDoGestor({gestor:'Antigo'},{id:2,nome:'Antigo'}),true);
});
