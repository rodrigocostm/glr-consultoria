const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
test('painel real: botão disponível, pede margem ideal, e envia ativação só do cliente aberto',async()=>{
  const base={ativo:true,dry_run:true,margem_ideal_pct:null,margem_minima_pct:5,desconto_max_pct:15,variacao_preco_max_pct:3,variacao_ads_max_pct:20,acoes_dia_max:25,agentes:['promocao']};
  const pols=[{...base,cliente_id:'12',cliente_nome:'Loja A'},{...base,cliente_id:'13',cliente_nome:'Loja B'}], chamadas=[],avisos=[];
  const el={innerHTML:''},GLR={clientes:pols,confirmar:async()=>true,avisar:m=>avisos.push(m)};
  const window={glrApiFetch:async(_,o)=>{
    const b=JSON.parse(o.body);chamadas.push(b);
    if(b.acao==='painel')return {ok:true,json:async()=>({travado:false,emergencia:false,agentes:[{id:'promocao',nome:'Promoções',texto:'Teste'}]})};
    if(b.acao==='politica'){Object.assign(pols.find(x=>x.cliente_id===b.cliente_id),b.patch);return {ok:true,json:async()=>({ok:true})};}
    throw Error('rota não permitida');
  }};
  const _sb={from:t=>({select(){return this},order(){return this},eq(){return this},gte(){return this},limit(){return this},then(ok){return Promise.resolve({data:t==='glr_cliente_politica'?structuredClone(pols):[]}).then(ok)}})};
  window.GLR=GLR;const ctx={window,document:{body:{contains:()=>true}},GLR,_sb,console};
  vm.runInNewContext(fs.readFileSync(require.resolve('../js/pages-agentes'),'utf8'),ctx);
  const ui=window.GLRAgentes;
  await ui.abrir({cliente:'12'},el);
  assert.match(el.innerHTML,/<button type="button" class="ct-seg " +onclick="GLRAgentes.modo\(false\)">Automático/);
  await ui.modo(false);assert.match(avisos.at(-1),/margem ideal/);assert.equal(chamadas.filter(x=>x.acao==='politica').length,0);
  await ui.salvar({margem_ideal_pct:10});await ui.modo(false);
  assert.deepEqual(pols.map(x=>x.dry_run),[false,true]);assert.deepEqual(chamadas.filter(x=>x.patch?.dry_run===false).map(x=>x.cliente_id),['12']);
  assert.match(el.innerHTML,/<button type="button" class="ct-seg on" +onclick="GLRAgentes.modo\(false\)">Automático/);
});
