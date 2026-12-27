const test=require('node:test'),assert=require('node:assert/strict');
const X=require('../api/_executor-aplicar'), P=require('../api/_executor-politica'), G=require('../api/_executor-promo-trava');
const agora=Date.parse('2026-12-27T15:00:00Z'), conta='999123', id='MLB12345678';
function fixture(opts={}) {
  const politica={cliente_id:'12',ativo:true,dry_run:false,kill_switch:false,agentes:['promocao'],margem_ideal_pct:15,margem_minima_pct:8,desconto_max_pct:15,...opts.politica};
  const cliente={id:12,nome:'Loja fictícia',valorPorVenda:3};
  const a={id:1,cliente_id:'12',cliente_nome:cliente.nome,marketplace:'ml',conta_id:conta,item_id:id,agente:'promocao',tipo:'desconto_proprio',status:'pendente',motivo:'teste',antes:{valor:100},depois:{valor:90,margem:9,desconto:10},payload:{k:'promo_ml',tipo:'PRICE_DISCOUNT',preco:90,...opts.payload}};
  const item={id,seller_id:conta,status:'active',currency_id:'BRL',price:100,variations:[{id:1,price:100},{id:2,price:100}],category_id:'MLB123',listing_type_id:'gold_special',condition:'new',shipping:{mode:'me2',logistic_type:'drop_off'}};
  const docs={glr_produtos:[],glr_aliquotas:{[conta]:4},glr_vendas_linhas:[],glr_vendas_custo_catalogo:{[`pv:12:ml:${conta}:${id}#1`]:40,[`pv:12:ml:${conta}:${id}#2`]:opts.custo??40}};
  const storage={glr_clientes:[cliente],glr_mc_vinculos:{12:[{marketplace:'ml',external_id:conta}]},glr_executor:{global:{kill:false}},...docs};
  let propostas=opts.promos||[],writes=[],logs=[],acoes=[a],calls=0,leituras=0;
  const h={agora:()=>agora,lerStorage:async k=>storage[k],sbSelect:async(tab,qs)=>{
    if(tab==='glr_cliente_politica'){calls++;opts.aoLerPolitica?.(politica,calls);return [structuredClone(politica)];}
    if(tab==='glr_storage')return Object.entries(docs).map(([chave,dados])=>({chave,dados:structuredClone(dados)}));
    if(tab==='glr_acao_fila')return acoes.filter(x=>qs.includes('status=eq.executando')?x.status==='executando':qs.includes('id=eq.')?Number(qs.match(/id=eq\.(\d+)/)[1])===x.id:true).map(x=>structuredClone(x));
    return [];
  },mudar:async(tab,qs,patch)=>{const x=acoes.find(x=>x.id===Number(qs.match(/id=eq\.(\d+)/)[1]));if(!x||qs.includes('status=eq.')&&!qs.includes('status=eq.'+x.status))return [];Object.assign(x,structuredClone(patch));return [structuredClone(x)];},sbInsert:async(_,l)=>logs.push(l),
  t:async(acao,q)=>{
    switch(acao){
      case 'get_item':leituras++;opts.aoLerItem?.(item,leituras);return structuredClone(item);
      case 'ml_item_promotions':return {items:structuredClone(propostas)};
      case 'raw_read':
        if(q.path.startsWith('/items/'))return structuredClone(item);
        if(q.path.includes('listing_prices'))return [{listing_type_id:'gold_special',sale_fee_amount:12}];
        if(q.path.includes('shipping_options'))return {coverage:{all_country:{list_cost:opts.semFrete?null:15}}};
        throw Error(q.path);
      case 'ml_add_promotion_items':writes.push(q); if(opts.confirma)propostas=[{type:a.payload.tipo,status:'pending',id:a.payload.id||'X',price:opts.precoConfirmado??90}]; if(opts.erroDepois)throw Error('timeout');return {results:[{}]};
      default:throw Error(acao);
    }
  }};
  if(opts.semCusto)delete docs.glr_vendas_custo_catalogo[`pv:12:ml:${conta}:${id}#2`];
  return {h,a,writes,logs,politica,docs,acoes,setPromos:p=>propostas=p};
}
test('envia só o preço exato se TODAS as variações mantiverem a margem após GLR e confirma',async()=>{
  const f=fixture({confirma:true});
  assert.equal((await X.executar(f.h,f.a)).ok,true,f.a.erro);
  assert.equal(f.writes.length,1);assert.equal(f.writes[0].deal_price,90);
  assert.equal(f.a.status,'executada');assert.equal(f.logs.length,1);
  assert.equal(f.a.resultado.margem.length,2);
  assert.ok(f.a.resultado.margem.every(x=>x.margem>8));
});
test('Piso, desconto, custo, comissão e frete são revistos na hora; sem prova não envia',async()=>{
  for(const opt of [{custo:50},{semCusto:true},{semFrete:true},{politica:{desconto_max_pct:5}},{aoLerPolitica:(p,n)=>{if(n>=3)p.margem_minima_pct=20;}},{aoLerItem:(i,n)=>{if(n>=2)i.variations[1].price=101;}}]){
    const f=fixture(opt);
    const r=await X.executar(f.h,f.a);
    assert.equal(r.ok,false,JSON.stringify(opt));assert.equal(f.writes.length,0);assert.notEqual(f.a.status,'executada');
  }
});
test('modo simulação, emergência ou agente desligado não alcançam escrita',async()=>{
  for(const politica of [{dry_run:true},{kill_switch:true},{agentes:[]}]){
    const f=fixture({politica}); assert.equal((await X.executar(f.h,f.a)).ok,false);assert.equal(f.writes.length,0);
  }
});
test('aceite sem visibilidade fica aguardando; preço errado não confirma; releitura correta conclui sem reenviar',async()=>{
  const f=fixture({confirma:true,precoConfirmado:91,erroDepois:true});
  const r=await X.executar(f.h,f.a);assert.equal(r.pendente,true);assert.equal(f.a.status,'executando');assert.equal(f.a.resultado.confirmacao_pendente,true);assert.equal(f.logs.length,0);
  assert.equal(await X.reconciliar(f.h,f.a),false);
  const outra={...f.a,id:2,status:'pendente',resultado:null};f.acoes.push(outra);
  assert.equal((await X.executar(f.h,outra)).ok,false);assert.equal(f.writes.length,1);
  f.setPromos([{type:'PRICE_DISCOUNT',status:'pending',id:'X',price:90}]);
  assert.equal(await X.reconciliar(f.h,f.a),true);assert.equal(f.a.status,'executada');assert.equal(f.writes.length,1);assert.equal(f.logs.length,1);
});
test('campanha oficial: contribuição extra do vendedor é debitada; não conta subsídio a favor',async()=>{
  const promo={type:'SMART',status:'candidate',id:'C1',ref_id:'R',price:90,seller_percentage:20,meli_percentage:30};
  const f=fixture({payload:{tipo:'SMART',id:'C1'},promos:[promo]});
  assert.equal((await X.executar(f.h,f.a)).ok,false);assert.equal(f.writes.length,0);assert.match(f.a.erro,/margem/i);
});
test('Shopee: não trata rebate/frete subsidiado como receita e recusa dados incompletos',()=>{
  const t={comissao:10,taxaServico:5,frete:0,freteReal:10,freteSubsidio:10,voucher:5,rebate:4,afiliado:0,cupomVendedor:0,imposto:0,taxaCartao:0};
  const o={valor_bruto:90,liquido:80,taxas:t};
  assert.equal(G.semSubsidio(o).liquido,61);
  assert.equal(G.semSubsidio({...o,taxas:{...t,freteReal:null}}),null);
});
test('Shopee: usa repasses no valor final exato, não usa proposta enfileirada e debita GLR',async()=>{
  const shop='999122',item='12345678',a={cliente_id:'12',marketplace:'shopee',conta_id:shop,item_id:item};
  const p={ativo:true,dry_run:false,agentes:['promocao'],margem_ideal_pct:15,margem_minima_pct:8,desconto_max_pct:15};
  const docs={glr_produtos:[],glr_aliquotas:{[shop]:4},glr_vendas_linhas:[],glr_vendas_custo_catalogo:{[`pv:12:shopee:${shop}:${item}`]:40}};
  const storage={...docs,glr_clientes:[{id:12,valorPorVenda:3}],glr_mc_vinculos:{12:[{marketplace:'shopee',external_id:shop}]},glr_executor:{global:{kill:false}}};
  const t={comissao:10,taxaServico:5,frete:0,freteReal:10,freteSubsidio:0,voucher:0,rebate:0,afiliado:0,cupomVendedor:0,imposto:0,taxaCartao:0};
  const pedidos=['A','B'].map(pedido_id=>({pedido_id,criado_em:new Date(agora-864e5).toISOString(),situacao:'valido',status_original:'COMPLETED',valor_bruto:90,liquido:65,taxas:t,itens:[{item_id:item,qtd:1,preco:90}]}));
  const h={agora:()=>agora,lerStorage:async k=>storage[k],sbSelect:async tab=>tab==='glr_cliente_politica'?[p]:tab==='glr_storage'?Object.entries(docs).map(([chave,dados])=>({chave,dados})):pedidos};
  const x={de:10000,preco:9000,ids:[null],extra:0};
  const r=await G.conferirShopee(h,a,x);assert.ok(r[0].margem>8);
  p.margem_minima_pct=21;await assert.rejects(G.conferirShopee(h,a,x),/abaixo do piso/);
  p.margem_minima_pct=8;pedidos[1].taxas={...t,estimado:true};await assert.rejects(G.conferirShopee(h,a,x),/dois repasses/);
});
