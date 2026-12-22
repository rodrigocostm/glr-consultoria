const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const C = require('../api/_central');
const R = require('../api/_central-rentabilidade');

const clientes = [
  { id: 11, nome: 'Zion', status: 'ativo', gestorId: 1 },
  { id: 52, nome: 'CASA D', status: 'ativo', gestorId: 2 },
  { id: 9, nome: 'Elator', status: 'inativo', gestorId: 3 },
];
const gestores = [{ id: 1, nome: 'Mateus Tancini' }, { id: 2, nome: 'Suzane' }];
const vinc = { 11: [{ external_id: 's1', marketplace: 'shopee', param_to_use: { shopId: 's1' } }], 52: [{ external_id: 'm1', marketplace: 'ml', param_to_use: { meliUserId: 'm1' } }], 9: [{ external_id: 'x', marketplace: 'shopee' }] };
const dias = (base, ads) => { const o = {}; for (let d = 1; d <= 14; d++) o[`2026-12-${String(d).padStart(2, '0')}`] = { faturamento: base, ads, pedidos: 2 }; for (let d = 1; d <= 14; d++) o[`2026-11-${String(d).padStart(2, '0')}`] = { faturamento: base / 2, ads: 0, pedidos: 1 }; return o; };

test('tarefa sem clienteId cai no cliente pelo nome no título', () => {
  const ativos = clientes.filter(c => c.status !== 'inativo');
  assert.strictEqual(C.clienteDaTarefa({ titulo: 'Zion - Estratégia para reduzir o ADS' }, ativos), '11');
  assert.strictEqual(C.clienteDaTarefa({ titulo: 'CATALAGO CASAD CRIAR' }, ativos), '52');
  assert.strictEqual(C.clienteDaTarefa({ titulo: 'Conferindo custos' }, ativos), null);
  assert.strictEqual(C.clienteDaTarefa({ titulo: 'qualquer', clienteId: 52 }, ativos), '52');
});

test('modo do agente de Ads: contrato fixo vale, senão a autonomia automática', () => {
  assert.deepStrictEqual(C.modoAdsShopee(undefined, undefined), { modo: 'executa', fixo: false });
  const suger = { ajuste: 'sugerir', pausar: 'sugerir', desfazer: 'sugerir' };
  assert.strictEqual(C.modoAdsShopee({ fixo: true, autonomia: suger }, { ajuste: { nivel: 'executar' } }).modo, 'avisa');
  assert.strictEqual(C.modoAdsShopee({ fixo: false, autonomia: suger }, { ajuste: { nivel: 'executar' }, pausar: { nivel: 'executar' }, desfazer: { nivel: 'executar' } }).modo, 'executa');
});

test('carteira: faturamento, projeção, lucro depois do Ads, alertas e risco', () => {
  const r = C.montarCarteira({
    clientes, gestores, vinc, metas: { 11: 350000, 52: 250000 }, tetos: { 11: 5, 52: 5.5 },
    resumos: [{ conta_id: 's1', marketplace:'shopee', dias: dias(10000, 800) }, { conta_id: 'm1', marketplace:'ml', dias: dias(3000, 100) }],
    margens: [{ conta_id: 's1', marketplace: 'shopee', bruto: 140000, coberto: 130000, pedidos:28, pedidos_cobertos:26, lucro: 14300, sem_custo: 8000, sem_custo_itens: 3, sem_liquido: 0, top_sem_custo: [{ item_id: '1', nome: 'Sapateira', valor: 6290 }] }],
    sinais: [{ conta_id: 's1', marketplace: 'shopee', itens: { 22: { n: 'Armário 6 portas', ne: 'critico', e: 1, d: 0.3, u14: 42 }, 23: { n: 'Painel', ne: 'ok', u14: 9 } } }],
    logs: [{ conta_id: 's1', titulo: 'Orçamento ajustado — Sapateira', dados: { medicao: { aplicado_dia: '2026-12-07', antes: { vendasDia: 2641.3, gastoDia: 133.7 }, depois: { vendasDia: 1971.6, gastoDia: 157.1 } } } },
      { conta_id: 's1', titulo: 'Aprovado manualmente — Reduzir orçamento — X', dados: { medicao: { aplicado_dia: '2026-12-05', lucro: 300 } } }],
    tarefas: [{ id: 1, titulo: 'Zion - Estratégia para reduzir o ADS', status: 'em_andamento', prazo: '2026-12-11' }, { id: 2, titulo: 'Zion feito', status: 'concluida' }],
    contratos: {}, autonomia: {}, pilotoDoc: { clientes: { 11: { etapas: { medicao: true, ads: true }, modo_inicial: 'avisa' } } }, pilotoEstados: {}, hoje: '2026-12-15',
  });
  assert.strictEqual(r.periodo.de, '2026-12-01'); assert.strictEqual(r.periodo.ate, '2026-12-14'); assert.strictEqual(r.periodo.dias, 14);
  assert.strictEqual(r.clientes.length, 2, 'cliente inativo fica de fora');
  const z = r.clientes.find(c => c.id === '11');
  assert.strictEqual(z.g, 'Mateus'); assert.strictEqual(z.fat, 140000); assert.strictEqual(z.ads, 11200); assert.strictEqual(z.proj, 310000);
  assert.strictEqual(z.vsAnt, 100); assert.strictEqual(z.pm, 89); assert.strictEqual(z.adsPct, 8);
  assert.strictEqual(z.mg, null); assert.strictEqual(z.lucro, null);
  assert.strictEqual(z.apuracao.antesAds,14300); assert.strictEqual(z.apuracao.cobertos,26);
  assert.strictEqual(r.tot.lucro,null);
  assert.strictEqual(z.est.length, 1); assert.strictEqual(z.est[0].item, '22');
  assert.strictEqual(z.ag.n, 2); assert.strictEqual(z.ag.neq, 1); assert.strictEqual(z.ag.eq, 300);
  assert.strictEqual(z.ag.soz, Math.round(((1971.6 * 0.1 - 157.1) - (2641.3 * 0.1 - 133.7)) * 7));
  assert.strictEqual(z.modos.piloto, 'avisa');
  assert.strictEqual(z.tar.length, 1); assert.ok(z.tar[0].atr);
  assert.deepStrictEqual(z.al.map(a => a.k).sort(), ['ads', 'agente', 'custo', 'estoque', 'tarefa']);
  assert.strictEqual(z.risco, false);
  const d = r.clientes.find(c => c.id === '52');
  assert.strictEqual(d.lucro, null, 'sem custo cadastrado não inventa lucro');
  assert.strictEqual(d.pm, 37); assert.ok(d.al.some(a => a.k === 'meta')); assert.strictEqual(d.risco, true);
});

test('Central: no menu Hoje, com rota e retrato montado na rodada completa', () => {
  const nav = fs.readFileSync(path.join(__dirname, '../js/nav.js'), 'utf8'), idx = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
  const cron = fs.readFileSync(path.join(__dirname, '../api/agente-cron.js'), 'utf8');
  assert.match(nav, /paginas: \['central', 'dashboard'/);
  assert.match(idx, /data-page="central"/); assert.match(idx, /js\/pages-central\.js/);
  assert.match(cron, /atualizarCentral\(\)\.catch/); assert.match(cron, /rodada === 'central'/);
  assert.match(cron, /centralRentabilidade.carregar/);
  assert.doesNotMatch(cron, /rpc\/glr_central_margens/);
});


test('custo datado por loja, dois itens, comissão da GLR, imposto e recarga de Ads em Pedidos', () => {
  const id='s1', conta='pv:11:shopee:s1:a#b';
  const a=R.criarAcumulador({clientes:[{id:11,valorPorVenda:2.5}],vinc,catalogoCusto:{[conta]:300},produtos:[],
    historico:{[conta]:[['2026-12-10',55]]},aliquotas:{s1:2},custos:{},linhasExt:[],comissaoContas:{s1:'pedido'}});
  const pedido = {marketplace:'shopee',conta_id:id,pedido_id:'1',criado_em:'2026-12-16T12:00:00-03:00',situacao:'valido',
    status_original:'COMPLETED',valor_bruto:200,liquido:160,taxas:{detalhes:{ads_escrow_top_up_fee_or_technical_support_fee:5}},
    itens:[{item_id:'a',variacao_id:'b',nome:'Teste',qtd:2,preco:100}]};
  a.adicionar(pedido);
  a.adicionar({...pedido,pedido_id:'2',liquido:null});
  a.adicionar({...pedido,pedido_id:'3',status_original:'UNPAID'});
  a.adicionar({...pedido,pedido_id:'4',conta_id:'outra-loja'});
  a.adicionar({...pedido,pedido_id:'5',taxas:{estimado:true}});
  const [r]=a.finalizar();
  assert.strictEqual(r.bruto,600); assert.strictEqual(r.pedidos,3); assert.strictEqual(r.coberto,200);
  assert.strictEqual(r.lucro,48.5); assert.strictEqual(r.comissao,2.5); assert.strictEqual(r.sem_liquido,400);
  assert.strictEqual(r.pedidos_estimados,1); assert.strictEqual(r.lucro_estimado,43.5);
});

test('só publica pós-Ads com pedido e mídia completos; usa gasto real e preserva centavos', () => {
  const ch='shopee:s1', m={conta_id:'s1',marketplace:'shopee',bruto:100,coberto:100,lucro:22.77,comissao:2.5,pedidos:1,pedidos_cobertos:1};
  const opts={clientes:[clientes[0]],vinc,margens:[m],hoje:'2026-12-02',
    resumos:[{conta_id:'s1',marketplace:'shopee',dias:{'2026-12-01':{faturamento:100,pedidos:1,ads:90}}}],
    historicoPedidos:[{conta_id:'s1',marketplace:'shopee',historico_ate:1700000000,ultimo_sucesso:'2026-12-02T13:00:00Z'}]};
  const adsVerificados=R.resumirAds([{marketplace:'shopee',conta_id:'s1',data:'2026-12-01',gasto:3.12}],1);
  assert.deepStrictEqual(adsVerificados,[[ch,{completo:true,gasto:3.12}]]);
  const r=C.montarCarteira({...opts,adsVerificados});
  assert.strictEqual(r.clientes[0].lucro,19.65); assert.strictEqual(r.tot.lucro,19.65);
  assert.strictEqual(C.montarCarteira(opts).clientes[0].lucro,null);
  assert.strictEqual(C.montarCarteira({...opts,adsVerificados,historicoPedidos:[]}).clientes[0].lucro,null);
  const p=C.montarCarteira({...opts,adsVerificados,margens:[{...m,sem_custo:50,coberto:50,pedidos_cobertos:0}]}).clientes[0];
  assert.strictEqual(p.lucro,null); assert.ok(p.apuracao.falta.includes('Custos pendentes'));
});

test('paginação por dia: falha impede construir retrato parcial', async()=>{
  const contexto={clientes,vinc,catalogoCusto:{},produtos:[]};
  const args={desde:'2026-12-01T03:00:00Z',ate:'2026-12-03T03:00:00Z',contexto};
  const filtros=[];
  await R.carregar({...args,selecionar:async(_,q)=>{filtros.push(q);return [];}});
  assert.strictEqual(filtros.length,2);assert.ok(filtros.every(q=>q.includes('situacao=eq.valido')&&q.includes('offset=0')));
  await assert.rejects(R.carregar({...args,selecionar:async()=>null}),/Resposta de pedidos incompleta/);
});

test('a tela esconde estimativa antiga, mantém cartão incompleto e explicita o subtotal', async () => {
  const vm=require('node:vm');
  const source=fs.readFileSync(path.join(__dirname,'../js/pages-central.js'),'utf8');
  const el={innerHTML:''}, window={};
  const cliente={id:'14',nome:'Grupo teste',g:'Equipe',fat:100,proj:200,ads:0,ped:1,ag:{n:0,soz:0,neq:0,eq:0,top:[]},al:[],est:[],sc:[],tar:[],contas:[]};
  let dados={versao:1,periodo:{de:'2026-12-01',ate:'2026-12-16'},clientes:[{...cliente,lucro:9999,mgPos:99.5}]};
  const query={select(){return this},eq(){return this},gte(){return this},order(){return this},limit(){return Promise.resolve({data:[]})},
    maybeSingle(){return Promise.resolve({data:{cursor:dados}})}};
  const ctx={window,GLRFila:{ligar(){},carregar:async()=>{},html:()=>''},localStorage:{getItem:()=>null},document:{addEventListener(){},body:{contains:()=>true}},_sb:{from:()=>query},Router:{register(_,fn){ctx.rota=fn}}};
  vm.runInNewContext(source,ctx);
  await ctx.rota({cliente:'14'},el);
  assert.doesNotMatch(el.innerHTML,/9.999|99,5|R\$ 10\.0 mil/);
  assert.match(el.innerHTML,/Atualize para recalcular/);
  dados={...dados,versao:2,clientes:[{...cliente,lucro:null,apuracao:{pedidos:1,cobertos:0,antesAds:null,comissao:0,estimados:1,antesAdsEstimado:33.99,comissaoEstimada:2.5,falta:['Repasses pendentes ou estimados']}}]};
  await ctx.rota({cliente:'14'},el);
  assert.match(el.innerHTML,/cobertos|0 de 1 pedidos/);
  assert.match(el.innerHTML,/33,99/);
  assert.match(el.innerHTML,/Repasses pendentes ou estimados/);
  assert.match(el.innerHTML,/Este subtotal não é o lucro do período/);
});
