// "Sair" encerra só este aparelho; sessão recusada pelo servidor volta ao login.
const {test}=require('node:test'), assert=require('node:assert/strict'), fs=require('node:fs'), vm=require('node:vm');
const auth=fs.readFileSync('js/supabase-init.js','utf8'), api=fs.readFileSync('js/marketplace-api.js','utf8');

test('Sair encerra só este aparelho; troca de senha encerra em todos',async()=>{
 const fn=auth.slice(auth.indexOf('async function _sairDaSessaoGLR('),auth.indexOf('window.glrSessaoEncerrada'));
 const chamadas=[];
 const sair=vm.runInNewContext(fn+';_sairDaSessaoGLR',{PushNotif:{desativar:async()=>chamadas.push('push')},_comPrazo:p=>p,_sb:{auth:{signOut:async o=>chamadas.push(o)}}});
 await sair();
 assert.deepEqual(JSON.parse(JSON.stringify(chamadas)),['push',{scope:'local'}]);
 assert.match(auth,/_sairDaSessaoGLR\('global'\); \/\/ senha nova/);
 assert.equal((auth.match(/_sb\.auth\.signOut\(\)/g)||[]).length,0,'nenhum signOut sem escopo (o padrão é global)');
});

test('portal: 401 do servidor fecha a sessão local e mostra o login com aviso',async()=>{
 const fn=auth.slice(auth.indexOf('window.glrSessaoEncerrada'),auth.indexOf('_sb.auth.onAuthStateChange('));
 const window={_portalConfig:{clienteId:'15'}}, feito=[];
 vm.runInNewContext(fn,{window,_limparDadosPortal:()=>feito.push('limpa'),_sb:{auth:{signOut:async o=>feito.push(o.scope)}},mostrarLogin:m=>feito.push(m)});
 await Promise.all([window.glrSessaoEncerrada(),window.glrSessaoEncerrada()]);
 assert.equal(window._portalConfig,null);
 assert.deepEqual(feito,['limpa','local','Sua sessão foi encerrada. Entre novamente para continuar.']);
});

test('chamada à API com 401 avisa a sessão encerrada; outros erros seguem iguais',async()=>{
 const src=api.slice(api.indexOf('const MarketplaceAPI = {'),api.indexOf('  // Chamada genérica'))+'};';
 let status=401, encerrou=0;
 const ctx={window:{glrSessaoEncerrada:()=>encerrou++},_sb:{auth:{getSession:async()=>({data:{session:{access_token:'t'}}})}},
  fetch:async()=>({ok:status<400,status,json:async()=>({error:'Faça login para continuar.'})}),JSON,Array,String};
 const M=vm.runInNewContext(src+';MarketplaceAPI',ctx);
 await assert.rejects(M._callPortal('glr_portal_salvar_custo',{}),/sessão foi encerrada/);
 assert.equal(encerrou,1);
 status=403;
 await assert.rejects(M._callPortal('x',{}),/Faça login/);
 assert.equal(encerrou,1);
});
