const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const src=fs.readFileSync('js/pages-produtos.js','utf8');
function montar(variacao=''){
 const a=src.slice(src.indexOf('  const rascunhosCusto ='),src.indexOf('  function celulaCusto('));
 const b=src.slice(src.indexOf('  window._prRascunhoCusto ='),src.indexOf('  // Portal: só aplica'));
 let renders=0;
 const cfg={id:'A'},window={_portalConfig:cfg},row={id:'prod'},calls=[],avisos=[];
 const inp={value:'',closest:()=>caixa}, btn={closest:()=>caixa};
 const caixa={dataset:{produto:'prod',variacao},querySelector:x=>x==='input'?inp:btn};
 const env={portal:true,st:{rows:[row],prodsPortal:[]},window,cfgPortal:cfg,el:{contains:()=>true,isConnected:true},
  GLR:{avisar:(...x)=>avisos.push(x)},render:()=>renders++,num:x=>Number(x.replace(',','.')),h:x=>String(x),dec:()=>'',variacoesDaLinha:()=>({lista:[{chave:variacao,id:'5'}]}),
  gravarCustoConfirmado:(...args)=>{calls.push(args);return env.resultado();}};
 vm.runInNewContext(a+b+';window.html=campoConfirmarCusto;window.rascunhos=rascunhosCusto',env);
 return {window,inp,btn,row,calls,avisos,env,renders:()=>renders};
}
for(const v of ['', 'var-prod-5'])test('Portal conserva o valor ao sair do campo e salva só no botão: '+(v||'produto'),async()=>{
 const h=montar(v);
 h.inp.value='32,90'; h.window._prRascunhoCusto(h.inp);
 assert.equal(h.calls.length,0);
 assert.equal(h.renders(),0);
 const html=h.window.html(h.row,v?{chave:v}:null,0,'sem custo');
 assert.match(html,/Confirmar custo/);assert.match(html,/32,90/);assert.doesNotMatch(html,/onchange\s*=/);
 let aprovar;
 h.env.resultado=()=>new Promise(r=>aprovar=r);
 const req=h.window._prConfirmarCusto(h.btn);
 assert.equal(h.calls[0][2],32.9);assert.equal(h.calls[0][1]?.id,v?'5':undefined);
 assert.equal(h.renders(),0);assert.equal(h.btn.textContent,'Salvando…');
 await h.window._prConfirmarCusto(h.btn);
 assert.equal(h.calls.length,1);
 aprovar(true);await req;
 assert.equal(h.renders(),1);assert.equal(h.window.rascunhos.size,0);
});
test('erro após clique conserva rascunho e permite nova tentativa',async()=>{
 const h=montar();h.inp.value='55,90';h.window._prRascunhoCusto(h.inp);
 h.env.resultado=()=>Promise.reject(Error('Sem conexão'));
 await h.window._prConfirmarCusto(h.btn);
 assert.equal(h.inp.value,'55,90');assert.equal(h.window.rascunhos.size,1);assert.equal(h.btn.disabled,false);assert.equal(h.renders(),0);
 assert.match(h.avisos[0][0],/Sem conexão/);
});

test('a lista reaproveitada não oferece preço nem edição antes de conferir os custos atuais',()=>{
 const h=montar();
 h.env.st.prodsPortal=undefined;
 assert.doesNotMatch(h.window.html(h.row,null,0,'sem custo'),/Confirmar custo|sem custo/);
});
