const {test}=require('node:test'), assert=require('node:assert/strict'), fs=require('node:fs'), vm=require('node:vm');
const src=fs.readFileSync('js/pages-produtos.js','utf8');
const sql=fs.readFileSync('supabase-portal-produtos-vendidos.sql','utf8');
test('consulta agregada exige portal ativo, usa contas da sessão e não concede ao visitante',()=>{
 assert.match(sql,/security invoker/i);
 assert.match(sql,/glr_portal_contas\(\)[\s\S]*where public\.glr_portal_ativo\(\)/);
 assert.match(sql,/p\.conta_id=a\.conta_id/);
 assert.match(sql,/interval '90 days'/);
 assert.match(sql,/situacao='valido'/);
 assert.match(sql,/revoke all .* from public, anon/);
});
test('portal identifica vendas pelo marketplace, loja e anúncio e não conta produto com custo',()=>{
 const get=s=>src.slice(src.indexOf(s),src.indexOf('\n  }',src.indexOf(s))+4);
 const fn=get('  function vendidosDaLinha(');
 const st={vendas90:new Map([['["ml","1","X"]',5],['["ml","2","X"]',2],['["ml","3","X"]',60]])};
 const vendidos=vm.runInNewContext(fn+';vendidosDaLinha',{portal:true,st,temCusto:()=>false,chaveVendaPortal:a=>JSON.stringify([a.mkt,a.conta,a.id])});
 const r={custo:12,custosPorLoja:new Map([['["ml","2","X"]',12]]),anuncios:[{mkt:'ml',conta:'1',id:'X'},{mkt:'ml',conta:'2',id:'X'}]};
 assert.equal(vendidos(r),7);
 assert.equal(vendidos(r,true),5);
 assert.equal(vendidos({...r,custoBasePortal:true},true),0);
});
test('o filtro do portal carrega por demanda e descarta resposta de login anterior',async()=>{
 const code=src.slice(src.indexOf('  async function carregarVendasPortal()'),src.indexOf('  // Produto que VENDEU'));
 let responder, count=0;
 const window={_portalConfig:{id:'A'}},cfgPortal=window._portalConfig,st={contas:[]};
 const carregar=vm.runInNewContext(code+';carregarVendasPortal',{portal:true,window,cfgPortal,st,el:{isConnected:true},render:()=>{},_sb:{rpc:()=>{count++;return new Promise(r=>responder=r);}},contasPortal:new Set(['1']),camposCusto:{ml:'meliUserId'},chaveVendaPortal:a=>JSON.stringify([a.mkt,a.conta,a.id])});
 const p=carregar();
 assert.equal(count,1);
 window._portalConfig={id:'B'};
 responder({data:[{marketplace:'ml',conta_id:'1',id:'X',unidades:5}]});
 await p;
 assert.equal(st.vendas90,undefined);
});
