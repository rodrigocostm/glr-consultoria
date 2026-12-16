const {test}=require('node:test'),a=require('node:assert/strict');
const {esperado,avaliar,conferir,ZION}=require('../api/_gestor-ia-resultado');
const alvo={campo:'orcamento',valor:72.25,campanha:'101'};
const row=(id,v)=>({campaign_id:id,common_info:{campaign_budget:v}});
const response=(...campaign_list)=>({response:{campaign_list}});
test('só confirma mesma campanha e valor, inclusive centavos',()=>{
 a.equal(avaliar(alvo,response(row(102,'72.25'))).estado,'indisponivel');
 a.equal(avaliar(alvo,response(row(101,'72.24'))).estado,'diferente');
 a.equal(avaliar(alvo,response(row(101,'72.25'))).estado,'confirmado');
 a.equal(avaliar(alvo,response(row(101,72.25),row(101,72.25))).estado,'indisponivel');
});
test('falha e falta de leitura não viram zero ou confirmação',()=>{
 a.equal(avaliar(alvo,{error:'falhou',...response(row(101,72.25))}).estado,'indisponivel');
 a.equal(avaliar(alvo,response(row(101,null))).observado,null);
 a.equal(avaliar(alvo,response(row(101,' '))).observado,null);
});
test('status, ROAS e registros legados',()=>{
 a.deepEqual(esperado({dados:{campaign_id:101,pausa_estoque:true}}),{campo:'status',valor:'paused',campanha:'101'});
 a.equal(esperado({dados:{campaign_id:101,roas_para:48}}).valor,48);
 a.equal(avaliar({campo:'status',valor:'paused',campanha:'101'},response({campaign_id:101,common_info:{campaign_status:'paused'}})).estado,'confirmado');
 a.equal(avaliar({campo:'roas',valor:48,campanha:'101'},response({campaign_id:101,auto_bidding_info:{roas_target:55}})).estado,'diferente');
});
test('conferência usa só leitura e só conta Zion',async()=>{
 const calls=[];
 const m=async(key,acao,params)=>{calls.push({acao,params});return response(row(101,72.25));};
 a.equal(await conferir(m,null,'123456',alvo),null);
 const out=await conferir(m,null,ZION,alvo);
 a.equal(out.estado,'confirmado');a.deepEqual(calls,[{acao:'shopee_ads_campaign_settings',params:{shopId:ZION,campaign_id_list:'101'}}]);
 a.equal((await conferir(async()=>{throw Error('erro');},null,ZION,alvo)).estado,'indisponivel');
});
