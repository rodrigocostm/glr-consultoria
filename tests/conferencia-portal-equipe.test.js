const {test}=require('node:test'), assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const src=fs.readFileSync('js/pages-produtos.js','utf8');
const trecho=(a,b)=>src.slice(src.indexOf(a),src.indexOf(b,src.indexOf(a)));
const venda={marketplace:'shopee',conta_id:'42',id:'55',nome:'Mesa',sku:'ABC',unidades:1474,
 variacoes:[877,279,176,142].map((unidades,i)=>({id:String(i+1),sku:'cor'+i,unidades}))};
for(const portal of [false,true])test((portal?'portal':'equipe')+' preserva variação pendente mesmo com outro anúncio do mesmo título e SKU',()=>{
 const cat={Mesa:120,'55#1':120,'55#2':120,'55#3':120,'66':120};
 const st={cliente:'1',filtro:'comvenda',contas:[],anuncios:[{mkt:'shopee',conta:'42',id:'66',sku:'ABC',nome:'Mesa'}]};
 const ctx={st,portal,MKT:{shopee:{}},SO_VENDAS:new Set(),num:Number,normSku:s=>s,lerJSON:()=>cat,doCliente:()=>[],custoChave:a=>'pv:1:shopee:42:'+a.id};
 const api=vm.runInNewContext(trecho('  const chaveVendaPortal','  async function carregarVendasPortal')+
 trecho('  function aplicarVendas','  async function somarVendidos')+trecho('  const chaveAnuncio =','  // Cliente com empresas')+
 trecho('  function montarLinhas','  const materializar')+trecho('  function vendidosDaLinha','  function renderChips')+
 trecho('  function custoVariacaoPortal','  const varAbertas')+';({aplicarVendas,montarLinhas,vendidosDaLinha,F})',ctx);
 api.aplicarVendas([venda,{...venda,conta_id:'99'}],new Set(['42']));
 if(!portal)st.anuncios.push(...st.itensVendidosPortal);
 const rows=api.montarLinhas(true);
 assert.equal(rows.length,2);assert.equal(rows.filter(api.F.semvinculo).length,1);
 assert.equal(rows.filter(api.F.comvenda).length,1);
 assert.equal(api.vendidosDaLinha(rows.find(api.F.comvenda),true),142);
 cat['55#4']=107;
 assert.equal(api.montarLinhas(true).filter(api.F.comvenda).length,0);
});

for(const portal of [false,true])test((portal?'portal':'painel')+' abre o filtro com a variação pendente e registra 142 unidades',async()=>{
 const dados={glr_mc_vinculos:{1:[{marketplace:'shopee',external_id:'42',nickname:'Loja'}]},glr_vendas_custo_catalogo:{Mesa:120,'55#1':120,'55#2':120,'55#3':120,'66':120}};
 const raiz={isConnected:true,contains:()=>false,querySelector:()=>null};
 const el={isConnected:true,querySelector:()=>raiz};
 const window={_portalConfig:portal?{clienteId:'1',contaIds:['42']}:null};
 let abrir;
 const ctx={window,Router:{register:(_,f)=>abrir=f},GLR:{clientes:[{id:1,nome:'Empresa'}],ctx:{cliente:()=> '1'}},document:{activeElement:null},localStorage:{getItem:k=>JSON.stringify(dados[k]),setItem:(k,v)=>dados[k]=JSON.parse(v)},sessionStorage:{getItem:()=>null,removeItem:()=>{}},setTimeout,clearTimeout,
 _sb:{rpc:async()=>({data:[venda]})},MarketplaceAPI:{listAccounts:async()=>dados.glr_mc_vinculos[1],call:async acao=>{
 if(acao==='glr_portal_produtos')return {produtos:[]};
 if(acao==='shopee_list_items')return {response:{item:[{item_id:66}],has_next_page:false}};
 if(acao==='shopee_get_items_batch')return {response:{item_list:[{item_id:66,item_name:'Mesa',item_sku:'ABC'}]}};
 throw Error(acao);
 }}};
 vm.runInNewContext(src,ctx);
 abrir({},el);
 await new Promise(r=>setImmediate(r));
 window._prFiltro('comvenda');
 await new Promise(r=>setTimeout(r,15));
 assert.match(raiz.innerHTML,/Sem custo com venda <b>1/);
 assert.match(raiz.innerHTML,/vendeu 142 un/);
 assert.doesNotMatch(raiz.innerHTML,/vendeu 877 un/);
 if(!portal)assert.equal(dados.glr_sem_custo_venda[1].un,142);
});
