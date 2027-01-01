const test=require('node:test');
const assert=require('node:assert/strict');
const A=require('../api/_agente-preco-titulo');
const L=require('../api/_preco-lote');
const t0=Date.now(), hora=(dias)=>new Date(t0-dias*864e5).toISOString();
const loja='1784778033', item='12345';
const sig={n:'Produto',p:100,c:62,rz:0.9,m:28,u30:60,u14:5,e:182,d:90,ne:'ok',st:'NORMAL'};
const pedido=(id,v,net=85.5,p=95)=>({pedido_id:id,criado_em:hora(3),situacao:'valido',status_original:'COMPLETED',valor_bruto:p,liquido:net,taxas:{comissao:9,taxaServico:0.5,frete:0},itens:[{item_id:Number(item),variacao_id:v,qtd:1,preco:p}]});

function fixture(opts={}) {
  const vinc={11:[{marketplace:'shopee',external_id:loja}]};
  if(opts.duplicar) vinc[12]=vinc[11];
  const pol={clientes:{11:{modo:'real',...(opts.politica||{})}}};
  const docs={glr_produtos:[],glr_aliquotas:{[loja]:0},glr_vendas_linhas:[],
    glr_vendas_custo_catalogo:{[`pv:11:shopee:${loja}:${item}#11`]:55,[`pv:11:shopee:${loja}:${item}#22`]:opts.custo??81}};
  if(opts.semCusto) delete docs.glr_vendas_custo_catalogo[`pv:11:shopee:${loja}:${item}#22`];
  let precos=opts.precos||[100,100], leituras=0, escrituras=[], registros=[];
  const h={
    lerStorage:async k=>({glr_executor:pol,glr_clientes:[{id:11,nome:'Zion',valorPorVenda:opts.glr??0}],glr_mc_vinculos:vinc}[k]??docs[k]),
    sbInsert:async (_tab,r)=>registros.push(r),
    sbSelect:async(tab,qs)=>{
      if(tab==='glr_storage'&&qs.includes('chave=in.')) return Object.entries(docs).map(([chave,dados])=>({chave,dados}));
      if(tab==='glr_pedidos') return opts.pedidos||[pedido('a','11'),pedido('b','11'),pedido('c','22'),pedido('d','22')];
      if(tab==='glr_sync_estado'&&qs.includes('sinais')) return [{cursor:{itens:opts.semSinais?{}:{[item]:sig}}}];
      if(tab==='glr_agente_log') return opts.logs||[];
      return [];
    },
    t:async(a,q)=>{
      if(a==='shopee_get_items_batch')return {data:{response:{item_list:[{item_id:Number(item),item_status:'NORMAL',has_model:true}]}}};
      if(a==='shopee_get_models') {
        leituras++;
        if(opts.drift&&leituras===2) precos=[100,102];
        if(opts.buraco)return {response:{model:[{model_id:11,price_info:[{original_price:100,current_price:100}]},{model_id:22}]}};
        return {response:{model:precos.map((p,j)=>({model_id:j?22:11,price_info:[{original_price:p,current_price:opts.promo?p-2:p}]}))}};
      }
      if(a==='shopee_update_price') {escrituras.push(q); if(!opts.semConfirmacao)precos=q.price_list.map(v=>v.original_price);return {};}
      throw Error(a);
    }
  };
  return {h,escrituras,registros};
}
test('bloqueia 4,74% de uma variação apesar da projeção aprovar o anúncio',async()=>{
  const f=fixture(); const r=await A.rodada(f.h);
  assert.match(r.contas[0].preco[0].erro,/4\.74%.*8%.*22/);
  assert.equal(f.escrituras.length,0);
  assert.equal(f.registros[0].resultado,'bloqueado');
});
test('envia a lista exata só quando as duas passam e confirma a releitura',async()=>{
  const f=fixture({custo:70,glr:2.5}); const r=await A.rodada(f.h);
  assert.equal(r.contas[0].preco[0].estado,'executado');
  assert.deepEqual(f.escrituras[0].price_list,[{model_id:11,original_price:95},{model_id:22,original_price:95}]);
  assert.equal(f.registros[0].resultado,'executado');
});
test('comissão da GLR faz a variação cruzar o piso; não arredonda para aprovar',async()=>{
  const f=fixture({custo:77.9,glr:0.01}); const r=await A.rodada(f.h);
  assert.match(r.contas[0].preco[0].erro,/7\.99%/); assert.equal(f.escrituras.length,0);
});
test('cada preço proposto individual tem de ter repasse naquele valor, não no da primeira variação',async()=>{
  const f=fixture({precos:[100,99.99],custo:60}); const r=await A.rodada(f.h);
  assert.match(r.contas[0].preco[0].erro,/repasses.*22/); assert.equal(f.escrituras.length,0);
});
test('repasse estimado não serve e não copia custo do pai',async()=>{
  const p=pedido('d','22'); p.taxas.estimado=true;
  for(const f of [fixture({custo:60,pedidos:[pedido('a','11'),pedido('b','11'),pedido('c','22'),p]}),fixture({semCusto:true})]){
    const r=await A.rodada(f.h);assert.equal(r.contas[0].preco[0].estado,'segurado');assert.equal(f.escrituras.length,0);
  }
});
test('não grava preço se faltar modelo, se estiver em promoção ou se a leitura mudar',async()=>{
  for(const opts of [{buraco:true},{promo:true},{drift:true},{duplicar:true}]){
    const f=fixture({custo:60,...opts}); const r=await A.rodada(f.h);
    assert.equal(r.contas[0].preco[0].estado,'segurado');assert.equal(f.escrituras.length,0);
  }
});
test('se marketplace não confirma, não lançar como executado',async()=>{
  const f=fixture({custo:60,semConfirmacao:true});const r=await A.rodada(f.h);
  assert.equal(f.escrituras.length,1);assert.equal(f.registros[0].resultado,'bloqueado');assert.match(r.contas[0].preco[0].erro,/não confirmou/);
});
test('retorno legado de preço não usa lucro estimado como gatilho',async()=>{
  const f=fixture({semSinais:true,logs:[{id:80,origem:'agente_preco',tipo:'decisao',resultado:'executado',criado_em:hora(8),dados:{item_id:item,preco_de:100,preco_para:95}}]});
  const r=await A.rodada(f.h);
  assert.deepEqual(r.contas[0].medidas,[]);assert.equal(f.escrituras.length,0);
});
test('ML escreve só o preço comum conferido para cada variação e verifica o dono',async()=>{
  const conta='123456', id='MLB123456';let p=100, writes=0;
  const t=async(a,q)=>{
    if(a==='raw_read')return {id,seller_id:Number(conta),status:'active',currency_id:'BRL',price:p,variations:[{id:7,price:p},{id:8,price:p}]};
    assert.equal(a,'ml_update_variations_price');writes++;p=q.price;return {};
  };
  const params={mkt:'ml',conta,id,pct:-5};
  assert.equal((await L.aplicarGuardado(t,params)).ok,false);
  assert.equal((await L.aplicarGuardado(t,{...params,conta:'456'},()=>({ok:true}))).ok,false);
  assert.equal((await L.aplicarGuardado(t,params,async linhas=>{
    assert.deepEqual(linhas,[{variacao:'7',de:100,para:95},{variacao:'8',de:100,para:95}]);return {ok:true};
  })).ok,true);
  assert.equal(writes,1);
});

test('tentativa não confirmada aguarda antes de novo reajuste',async()=>{
  const f=fixture({custo:60,logs:[{id:8,origem:'agente_preco',resultado:'bloqueado',criado_em:hora(1),dados:{item_id:item,frente:'preco',verificacao_pendente:true}}]});
  assert.deepEqual((await A.rodada(f.h)).contas[0].preco,[]);
  assert.equal(f.escrituras.length,0);
});

test('cotação ML da Zion usa frete de cada ID e desconta comissão',async()=>{
  const conta='3295870160',id='MLB123456';
  const C=require('../api/_preco-trava');
  const cli={id:11,valorPorVenda:2};
  let f2=24;
  const d={glr_produtos:[],glr_vendas_custo_catalogo:{[`pv:11:ml:${conta}:${id}#7`]:40,[`pv:11:ml:${conta}:${id}#8`]:50},glr_aliquotas:{[conta]:4}};
  const guard=C.criar({lerStorage:async k=>k==='glr_executor'?{clientes:{11:{modo:'real'}}}:{11:[{marketplace:'ml',external_id:conta}]},
    sbSelect:async tab=>tab==='glr_storage'?Object.entries(d).map(([chave,dados])=>({chave,dados})):[],
    t:async(_a,{path})=>{
      if (path.startsWith('/items/')) return {id,seller_id:Number(conta),category_id:'MLB123',listing_type_id:'gold_special',
        condition:'new',shipping:{logistic_type:'drop_off',mode:'me2'},currency_id:'BRL',variations:[{id:7},{id:8}]};
      if(path.includes('listing_prices')) return [{listing_type_id:'gold_special',sale_fee_amount:12}];
      return {coverage:{all_country:{list_cost:path.includes('variation_id=8')?f2:10}}};
    }
  })({mkt:'ml',conta,item:id,cliente:cli});
  const linhas=[{variacao:'7',de:100,para:95},{variacao:'8',de:100,para:95}];
  assert.match((await guard(linhas)).erro,/abaixo do piso.*8/);
  f2=18;
  assert.deepEqual(await guard(linhas),{ok:true});
});

test('subida de preço no ML de outro cliente é conferida pela cotação da própria conta, sem venda no preço novo',async()=>{
  const conta='3621563301',id='MLB5265033653';
  const C=require('../api/_preco-trava');
  const cli={id:41,valorPorVenda:0};
  const lidas=[];
  const d={glr_produtos:[{clienteId:41,custo:125,anuncios:[{mkt:'ml',conta,id}]}],glr_vendas_custo_catalogo:{},glr_aliquotas:{[conta]:10}};
  const guard=C.criar({lerStorage:async k=>k==='glr_executor'?{clientes:{41:{modo:'real'}}}:{41:[{marketplace:'ml',external_id:conta}]},
    sbSelect:async tab=>tab==='glr_storage'?Object.entries(d).map(([chave,dados])=>({chave,dados})):[],
    t:async(_a,{path,meliUserId})=>{
      lidas.push(meliUserId);
      if (path.startsWith('/items/')) return {id,seller_id:Number(conta),category_id:'MLB33367',listing_type_id:'gold_special',
        condition:'new',shipping:{logistic_type:'xd_drop_off',mode:'me2'},currency_id:'BRL',variations:[]};
      if(path.includes('listing_prices')) return {listing_type_id:'gold_special',sale_fee_amount:30.19};
      return {coverage:{all_country:{list_cost:70.95}}};
    }
  })({mkt:'ml',conta,item:id,cliente:cli});
  assert.deepEqual(await guard([{variacao:null,de:279.11,para:287.48}]),{ok:true});
  assert.ok(lidas.length>0&&lidas.every(x=>x===conta));
});
