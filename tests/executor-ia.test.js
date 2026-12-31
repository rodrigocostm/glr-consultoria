const test=require('node:test'),assert=require('node:assert/strict');
const IA=require('../api/_executor-ia');
const P=require('../api/_executor-politica');
const ctx={cli:{id:'22'},p:{ativo:true,dry_run:false,margem_ideal_pct:15,margem_minima_pct:8,variacao_ads_max_pct:15,acoes_dia_max:25},contas:[],estado:new Map()};
const prop=(agente,k='preco')=>({agente,marketplace:'ml',conta_id:'private-conta',item_id:'private-item',tipo:'subir_preco',chave:'abc',motivo:'Margem projetada suficiente',antes:{valor:100,margem:8},depois:{valor:105,margem:12},payload:{k,secret:'NAO_ENVIAR',pct:5}});
test('dez especialistas Claude têm instruções próprias e decisão de ferramenta; nem mesmo payload vai ao modelo',async()=>{
  let chamadas=[];
  const h={decidirIA:async x=>{chamadas.push(x);assert.match(x.params.model,/claude/);assert.equal(x.params.tool_choice.name,'decidir');assert.doesNotMatch(JSON.stringify(x.opcoes),/NAO_ENVIAR|private-conta|private-item/);return {diagnostico:'Base analisada.',prioridades:x.opcoes.map(o=>({id:o.id,motivo:'Selecionada.'}))}}};
  for(const id of P.IDS){const a=prop(id);const r=await IA.especialista(h,ctx,id,[a],{});assert.equal(r.selecionadas[0].a,a);assert.equal(r.modelo,IA.HAIKU)}
  assert.deepEqual(chamadas.map(x=>x.frente),P.IDS);assert.equal(new Set(chamadas.map(x=>x.params.system)).size,P.IDS.length);
});
test('sem ações elegíveis continua analisando, mas reaproveita diagnóstico com os mesmos dados',async()=>{
  let chamadas=0;const h={decidirIA:async()=>{chamadas++;return {diagnostico:'Sem base para intervir.',prioridades:[]}}};
  const a=await IA.especialista(h,ctx,'financeiro',[],{});assert.equal(a.escolhidas,0);
  const b=await IA.especialista(h,ctx,'financeiro',[],{},a);assert.equal(b.reutilizada,true);assert.equal(chamadas,1);
});
test('modelo não consegue selecionar histórico, exceção humana, opção desconhecida ou duplicada',async()=>{
  for(const [a,ids] of [[{...prop('preco'),escalar:true},['op1']],[{...prop('ads_shopee'),espelho:'executada'},['op1']],[prop('preco'),['forjado']],[prop('preco'),['op1','op1']]]){
    await assert.rejects(IA.especialista({decidirIA:async()=>({diagnostico:'x',prioridades:ids.map(id=>({id,motivo:'x'}))})},ctx,a.agente,[a],{}),/desconhecida|duplicada/);
  }
});
test('Tim resolve choque entre preço e promoção do mesmo anúncio e evita aumento enquanto estoque crítico',async()=>{
  let modelo;
  const a=prop('preco'),b={...prop('promocao','promo_ml'),chave:'def'},c={...prop('estoque','tiops'),tipo:'baixar_orcamento',chave:'estoque'},d={...prop('ads_ml','adman'),tipo:'subir_orcamento',chave:'ads',antes:{valor:100,campanha:'42'}};
  const h={decidirIA:async x=>{modelo=x.modelo;return {diagnostico:'Coordenei opções válidas.',prioridades:x.opcoes.map(o=>({id:o.id,motivo:'Selecionada.'}))}}};
  const r=await IA.coordenar(h,ctx,[a,b,c,d].map(a=>({a,motivo:'fatos'})),[],{});
  assert.equal(modelo,IA.SONNET);assert.deepEqual(r.escolhas.map(x=>x.a.agente),['preco','estoque']);assert.equal(r.bloqueadas.length,2);
});
test('Ads legado só consulta Claude se cliente ativado manualmente; estado simulação não é modificado',async()=>{
  let calls=0;
  const p={cliente_id:'22',ativo:true,dry_run:true,agentes:['ads_ml'],margem_ideal_pct:10,margem_minima_pct:5,variacao_ads_max_pct:20};
  const docs={glr_clientes:[{id:'22'}],glr_mc_vinculos:{22:[{marketplace:'ml',external_id:'123'}]},glr_executor:{}};
  const h={lerStorage:async k=>docs[k],sbSelect:async()=>[p],decidirIA:async()=>{calls++;return {diagnostico:'Adequado.',prioridades:[{id:'ads',motivo:'Selecionado.'}]}}};
  const input={mkt:'ml',conta:'123',acao:'baixar_orcamento',antes:100,depois:90,tacos:7};
  assert.equal((await IA.autorizarAdsLegado(h,input)).legado,true);assert.equal(calls,0);
  p.dry_run=false;assert.equal((await IA.autorizarAdsLegado(h,input)).ok,true);assert.equal(calls,1);
  p.agentes=[];assert.equal((await IA.autorizarAdsLegado(h,input)).ok,false);assert.equal(calls,1);
});
