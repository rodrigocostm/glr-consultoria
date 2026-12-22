// Custo de produtos da Amazon e da Magalu: tela Produtos (sistema e portal) e gravação pelo servidor.
const {test}=require('node:test'), assert=require('node:assert/strict'), fs=require('node:fs'), vm=require('node:vm');
const arquivo=p=>fs.readFileSync(p,'utf8');
const prod=arquivo('js/pages-produtos.js');

function salvarCusto({vendidos=[],tiops}={}) {
 const db=[], chamadas=[];
 const api=arquivo('api/mcp.js').split('async function salvarCustoPortal(')[1].split('\n}')[0];
 const salvar=vm.runInNewContext('(async function('+api+'\n})',{
  tiops:async(...a)=>{chamadas.push(a);if(tiops)return tiops(...a);throw Error('não deveria consultar o marketplace');},
  require:()=>({fundirCatalogo:async ch=>db.push(['catalogo',Array.from(ch,x=>Array.from(x))]),
   fundirColecao:async(cli,ch)=>db.push([cli,Array.from(ch,x=>Array.from(x))])}),
  Set,Date,encodeURIComponent,
 });
 return {db,chamadas,salvar:async(p,contas)=>JSON.parse(JSON.stringify(await salvar('k',p,'15',new Set(contas),async()=>vendidos)))};
}

test('portal grava custo da Amazon quando o ASIN vendeu na própria loja, sem consultar o marketplace',async()=>{
 const h=salvarCusto({vendidos:[{marketplace:'amazon',conta_id:'A1PS4YXZFENHLO',id:'B0G3Y8W66P',unidades:4}]});
 const r=await h.salvar({amazon_account_id:'A1PS4YXZFENHLO',itens:[{id:'B0G3Y8W66P',valor:120.5}]},['A1PS4YXZFENHLO']);
 assert.equal(r.ok,true);
 assert.deepEqual(r.chaves,{'pv:15:amazon:A1PS4YXZFENHLO:B0G3Y8W66P':120.5});
 assert.equal(h.chamadas.length,0);
});

test('Amazon: ASIN que não vendeu na loja, de outra loja ou com variação é recusado',async()=>{
 const vendidos=[{marketplace:'amazon',conta_id:'OUTRA',id:'B0G3Y8W66P',unidades:4}];
 const h=salvarCusto({vendidos});
 await assert.rejects(h.salvar({amazon_account_id:'A1PS4YXZFENHLO',itens:[{id:'B0G3Y8W66P',valor:10}]},['A1PS4YXZFENHLO']),/confirmar este anúncio/);
 await assert.rejects(h.salvar({amazon_account_id:'A1PS4YXZFENHLO',itens:[{id:'B0G3Y8W66P',valor:10,variacaoId:'5'}]},['A1PS4YXZFENHLO']),/Variação inválida/);
 await assert.rejects(h.salvar({amazon_account_id:'A1PS4YXZFENHLO',itens:[{id:'b0g3y8w66p',valor:10}]},['A1PS4YXZFENHLO']),/custo válido/);
 await assert.rejects(h.salvar({amazon_account_id:'A1PS4YXZFENHLO',itens:[{id:'B0G3Y8W66P',valor:10}]},['OUTRA']),/não vinculada/);
 assert.deepEqual(h.db,[]);
});

test('Magalu: conta com ponto é aceita e o produto é o nome, codificado na chave',async()=>{
 const conta='GENPUB.ee9caf2e-e4df-4e40-a092-c361f5f4b9ac', nome='Painel: TV 43" #2 Branco';
 const h=salvarCusto({vendidos:[{marketplace:'magalu',conta_id:conta,id:nome,unidades:3}]});
 const r=await h.salvar({magalu_account_id:conta,itens:[{id:nome,valor:89.9}]},[conta]);
 const chave='pv:15:magalu:'+conta+':'+encodeURIComponent(nome);
 assert.deepEqual(r.chaves,{[chave]:89.9});
 assert.equal(chave.split(':').length,5);
 await assert.rejects(h.salvar({magalu_account_id:conta,itens:[{id:' '+nome,valor:5}]},[conta]),/custo válido/);
 await assert.rejects(h.salvar({magalu_account_id:'GENPUB.x:y',itens:[{id:nome,valor:5}]},['GENPUB.x:y']),/não vinculada/);
});

test('ML, Shopee e TikTok mantêm a mesma chave de antes',async()=>{
 const h=salvarCusto({tiops:async(_k,_a,p)=>({data:[{id:'MLB123',seller_id:p.meliUserId,variations:[{id:7}]}]})});
 const r=await h.salvar({meliUserId:'101',itens:[{id:'MLB123',valor:24.99},{id:'MLB123',variacaoId:'7',valor:30}]},['101']);
 assert.deepEqual(r.chaves,{'pv:15:ml:101:MLB123':24.99,'pv:15:ml:101:MLB123#7':30});
});

test('portal lê o custo da Magalu pelo nome decodificado',async()=>{
 const js=arquivo('js/pages-portal.js').split('async function _portalSincronizarCustos()')[1].split('\nfunction _portalCustos')[0];
 const escritos=[], nome='Painel: TV 43"', conta='GENPUB.ee9';
 const atualizar=vm.runInNewContext('(async function()'+js.trim()+')',{
  window:{_portalConfig:{clienteId:'15',contaIds:[conta]}},
  _sb:{from:()=>({select:()=>({eq:async()=>({data:[{colecao:'custo_catalogo',dados:{['pv:15:magalu:'+conta+':'+encodeURIComponent(nome)]:50}}]})})})},
  localStorage:{setItem:(k,v)=>escritos.push([k,v])},
 });
 await atualizar();
 const cat=JSON.parse(escritos.find(([k])=>k==='glr_vendas_custo_catalogo')[1]);
 assert.equal(cat[nome],50);
});

test('tela Produtos reconhece contas da Amazon e da Magalu, no sistema e no portal',()=>{
 const trecho=prod.slice(prod.indexOf('  const MKT = '),prod.indexOf('  const cfgPortal'));
 const ctx=vm.runInNewContext(trecho+';({MKT,mktDe,SO_VENDAS,idConta})',{});
 assert.equal(ctx.mktDe('amazon'),'amazon');assert.equal(ctx.mktDe('magalu'),'magalu');assert.equal(ctx.mktDe('meli'),'ml');
 assert.equal(ctx.MKT.amazon.sigla,'AMZ');assert.equal(ctx.MKT.magalu.sigla,'MGL');
 assert.equal(ctx.idConta({external_id:'X',param_to_use:{magalu_account_id:'GENPUB.1'}}),'GENPUB.1');
 assert.equal(ctx.idConta({external_id:'X',param_to_use:{amazon_account_id:'A1'}}),'A1');
 assert.match(prod,/camposCusto = \{[^}]*amazon:'amazon_account_id',magalu:'magalu_account_id'/);
});

test('catálogo: Amazon grava ASIN e nome; Magalu grava o nome; ML só o id',()=>{
 const linha=prod.split('\n').find(l=>l.includes('const chavesCatalogo ='));
 const chaves=vm.runInNewContext(linha+';chavesCatalogo',{});
 assert.deepEqual(Array.from(chaves({mkt:'amazon',id:'B0G3Y8W66P',nome:'Mesa'})),['B0G3Y8W66P','Mesa']);
 assert.deepEqual(Array.from(chaves({mkt:'magalu',id:'Painel X',nome:'Painel X'})),['Painel X']);
 assert.deepEqual(Array.from(chaves({mkt:'ml',id:'MLB1',nome:'Mesa'})),['MLB1']);
 assert.deepEqual(Array.from(chaves({mkt:'shopee',id:'9',nome:'Mesa'})),['9','Mesa']);
});

test('sistema: Amazon e Magalu entram pelas vendas de 90 dias somadas no banco, sem repetir anúncio ativo',async()=>{
 const fn=prod.slice(prod.indexOf('  function aplicarVendas('),prod.indexOf('  // Cada loja tem sua própria validade'));
 const chamadas=[];
 const _sb={rpc:async(nome,args)=>{chamadas.push([nome,args.lojas.join()]);return {data:[
  {marketplace:'amazon',conta_id:'A1',id:'B0G3Y8W66P',nome:'Mesa',unidades:3},
  {marketplace:'magalu',conta_id:'GENPUB.1',id:'Painel X',nome:'Painel X',unidades:3,variacoes:[{id:'S2',unidades:2},{id:'S1',unidades:1}]},
  {marketplace:'shopee',conta_id:'S1',id:'9',nome:'Rack',unidades:5},
  {marketplace:'amazon',conta_id:'OUTRA',id:'B0ZZZZZZZZ',unidades:9}]};}};
 const st={anuncios:[{mkt:'shopee',conta:'S1',id:'9'}],contas:[{mkt:'amazon',id:'A1',nome:'Amazon'},{mkt:'magalu',id:'GENPUB.1',nome:'Magalu'},{mkt:'shopee',id:'S1',nome:'Shopee'}]};
 const somar=vm.runInNewContext(fn+';somarVendidosSemAnuncio',{portal:false,_sb,st,geracao:1,telaAtual:()=>true,Map,Set,MKT:{amazon:1,magalu:1,shopee:1},SO_VENDAS:new Set(['amazon','magalu']),
  chaveVendaPortal:a=>JSON.stringify([String(a.mkt),String(a.conta),String(a.id)])});
 await somar(1);
 assert.deepEqual(chamadas,[['glr_conferencia_vendas','A1,GENPUB.1,S1']]);
 const amz=st.anuncios.find(a=>a.mkt==='amazon'), mgl=st.anuncios.find(a=>a.mkt==='magalu');
 assert.equal(st.anuncios.length,3,'loja de fora não entra e o anúncio ativo não repete');
 assert.equal(amz.vendidos90,3);assert.equal(amz.soVendas,true);assert.equal(mgl.contaNome,'Magalu');
 assert.equal(st.vendasVariacoesPortal.size,1,'Amazon: cada cor já é um ASIN próprio');
});

test('portal: produtos da Amazon/Magalu aparecem sem o filtro "com venda"; Magalu traz a cor de cada SKU',async()=>{
 const code=prod.slice(prod.indexOf('  async function carregarVendasPortal()'),prod.indexOf('  // Magalu: o nome da cor'))+prod.slice(prod.indexOf('  function aplicarVendas('),prod.indexOf('  async function somarVendidosSemAnuncio('));
 const window={_portalConfig:{id:'A'}},cfgPortal=window._portalConfig,st={contas:[]};
 const carregar=vm.runInNewContext(code+';carregarVendasPortal',{portal:true,window,cfgPortal,st,el:{isConnected:true},render:()=>{},nomearVariacoesMagalu:async()=>{},
  _sb:{rpc:async()=>({data:[{marketplace:'magalu',conta_id:'GENPUB.1',id:'Painel X',nome:'Painel X',unidades:3,variacoes:[{id:'S1',unidades:3}]},{marketplace:'amazon',conta_id:'A9',id:'B0',unidades:1}]})},
  contasPortal:new Set(['GENPUB.1']),MKT:{amazon:1,magalu:1},SO_VENDAS:new Set(['amazon','magalu']),Map,Set,
  chaveVendaPortal:a=>JSON.stringify([a.mkt,a.conta,a.id])});
 await carregar();
 assert.equal(st.itensVendidosPortal.length,1,'conta fora do acesso não entra');
 assert.equal(st.itensVendidosPortal[0].soVendas,true);
 assert.equal(st.vendasVariacoesPortal.size,1);
 assert.match(prod,/a\.soVendas/);
});

test('SQL do portal devolve Amazon pelo ASIN e Magalu pelo nome',()=>{
 const sql=arquivo('supabase-portal-variacoes-vendidas.sql');
 assert.match(sql,/p\.marketplace='amazon' and i\.item->>'item_id' ~ '\^\[A-Z0-9\]\{10\}\$'/);
 assert.match(sql,/case when p\.marketplace='magalu' then btrim\(left\(btrim\(i\.item->>'nome'\),200\)\) else i\.item->>'item_id' end as id/);
 assert.match(sql,/security invoker/i);
 assert.match(sql,/revoke all .* from public, anon/);
});
