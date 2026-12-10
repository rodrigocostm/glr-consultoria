const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const periodo = require('../js/portal-periodo');
const { recortarResumo, CONSULTAS_VENDAS } = require('../api/_portal-faturamento');
const supabase = url => url.includes('.supabase.co');
const api = require('../api/mcp');
const f = global.fetch;
const mock = d => ({ok:true,status:200,json:async()=>d});
const response=()=>({code:200,setHeader(){},status(n){this.code=n;return this;},json(body){this.body=body;return this;}});
afterEach(()=>{global.fetch=f;});
process.env.MCP_API_KEY='mock';
process.env.SUPABASE_SERVICE_ROLE_KEY='mock';

test('virada do mês usa Brasília, não o relógio UTC nem o mês de uma data antiga', () => {
  const dez = new Date('2027-01-01T02:59:59.999Z'), jan = new Date('2027-01-01T03:00:00.000Z');
  assert.deepEqual(periodo.mes(dez), {de:'2026-12-01',ate:'2026-12-31'});
  assert.deepEqual(periodo.mes(jan), {de:'2027-01-01',ate:'2027-01-01'});
  assert.deepEqual(periodo.restringir('2026-11-01','2026-11-30',dez), periodo.mes(dez));
  assert.deepEqual(periodo.restringir('2026-11-01','2026-12-07',dez), {de:'2026-12-01',ate:'2026-12-07'});
  assert.deepEqual(periodo.restringir('2026-12-22','2027-01-10',dez), {de:'2026-12-22',ate:'2026-12-31'});
  assert.equal(periodo.restrito({faturamentoSomenteMes:'true'}),false);
  assert.equal(periodo.restrito({faturamentoSomenteMes:true}),true);
});

test('resumo mensal omite os dias antigos e o cursor bruto, mantendo só as lojas permitidas', () => {
  const agora=new Date('2026-12-10T13:00:00Z');
  const raw=[
    { marketplace:'ml',conta_id:'701', recurso:'resumo', cursor:{ dias:{
      '2026-11-30':{faturamento:999},'2026-12-01':{faturamento:70,pedidos:1,interno:['não sair']},
      '2027-01-01':{faturamento:777}}}},
    { marketplace:'ml',conta_id:'701', recurso:'pedidos',cursor:{historico_ate:1794000000,outro:'não sair'}},
    { marketplace:'ml',conta_id:'702', recurso:'resumo', cursor:{dias:{'2026-12-01':{faturamento:99}}}},
    { marketplace:'ml',conta_id:'701', recurso:'sinais', cursor:{renda:99}},
  ];
  const out=recortarResumo(raw,new Set(['701']),agora);
  assert.deepEqual(Object.keys(out),['ml:701']);
  assert.deepEqual(out['ml:701'].dias, {'2026-12-01':{faturamento:70,pedidos:1}});
  assert.equal(out['ml:701'].historicoAte,1794000000);
  assert.doesNotMatch(JSON.stringify(out),/não sair|999|777|renda|702/);
});

function proxyStub(cfg, role='portal') {
  let enviados=0;
  global.fetch=async url=>{
    if(url.endsWith('/auth/v1/user')) return mock({id:'u'});
    if(url.endsWith('/rpc/glr_acesso')) return mock({role,portal:cfg});
    if(supabase(url) && url.includes('/glr_sync_estado?')) return mock([]);
    if(url==='https://mcp.tiops.com.br') { enviados++;return mock({data:{accounts:[{external_id:'701'},{external_id:'702'}]}}); }
    throw Error('URL inesperada');
  };
  return ()=>enviados;
}
async function chamar(action,params={}) {
  const r=response(); await api({method:'POST',headers:{authorization:'Bearer x'},body:{action,params}},r); return r;
}
test('proxy limita o acesso pelo cadastro e a opção não retira as lojas ou o portal', async () => {
  const chamadas=proxyStub({faturamentoSomenteMes:true,contaIds:['701']});
  for(const a of [...CONSULTAS_VENDAS,'get_ml_sales_ads_summary']) assert.equal((await chamar(a,{meliUserId:'701',shopId:'701'})).code,403,a);
  assert.equal(chamadas(),0);
  const r=await chamar('list_accounts');
  assert.equal(r.code,200);
  assert.deepEqual(r.body.data.accounts.map(c=>c.external_id),['701']);
  assert.equal((await chamar('glr_portal_resumo_mes')).code,200);
});
test('equipe e cliente sem opção preservam consultas de histórico', async () => {
  for (const role of ['portal','staff']) {
    const chamadas=proxyStub({contaIds:['701']}, role);
    const r=await chamar('list_orders_detail',{meliUserId:'701',date_from:'2026-11-01',date_to:'2026-11-30'});
    assert.equal(r.code,200);assert.equal(chamadas(),1);
    assert.equal((await chamar('glr_portal_resumo_mes')).code,403);
  }
});
test('chat restrito não reabre o histórico de conversas de acesso irrestrito', async () => {
  let chamadas=0;
  process.env.ANTHROPIC_API_KEY='mock';
  global.fetch=async url=>{
    if(url.endsWith('/auth/v1/user')) return mock({id:'u'});
    if(url.endsWith('/rpc/glr_acesso')) return mock({role:'portal',portal:{chatIA:true, faturamentoSomenteMes:true}});
    chamadas++;throw Error('Não pode consultar conversa antiga');
  };
  const r=response();
  await require('../api/portal-chat')({method:'POST',headers:{authorization:'Bearer x'},body:{acao:'abrir',conversa_id:'portala2bcdefg'}},r);
  assert.equal(r.code,404);assert.equal(chamadas,0);
});
