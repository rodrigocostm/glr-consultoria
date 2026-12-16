'use strict';
const {test}=require('node:test'), a=require('node:assert/strict');
const {decidir,criarFiscal}=require('../api/_gestor-ia-comando');
const agora=Date.parse('2026-12-16T14:00:00Z'),em=new Date(agora).toISOString();
const item={e:20,d:14,c:20,m:12,ne:'ok'};
const contexto={lucro:{em,lucro:1000,cobertura_custo:1,agentes:{ads:{modo:'executa'}}},sinais:{em,itens:{A:item,B:item}}};
const base={mkt:'shopee',conta:'1784778033',acao:'orcamento',de:100,para:115,tacos:5,teto:6,itens:['A','B'],agora,contexto};
test('outros clientes e leituras seguem fora da política',()=>a.deepEqual(decidir({...base,conta:'123'}),{ok:true,piloto:false}));
test('uma expansão exige cobertura de lucro, teto e estoques saudáveis para todos os itens',()=>{
 a.equal(decidir(base).ok,true);
 a.equal(decidir({...base,tacos:null}).codigo,'tacos');
 a.equal(decidir({...base,contexto:{...contexto,lucro:null}}).codigo,'lucro_sem_base');
 a.equal(decidir({...base,itens:['A','faltante']}).codigo,'estoque_incompleto');
 a.equal(decidir({...base,contexto:{...contexto,sinais:{em,itens:{A:item,B:{...item,d:3}}}}}).codigo,'ruptura');
 a.equal(decidir({...base,contexto:{...contexto,sinais:{em,itens:{A:item,B:{...item,c:null}}}}}).codigo,'margem');
 a.equal(decidir({...base,contexto:{...contexto,sinais:{...contexto.sinais,reputacao:{risco:'alto'}}}}).codigo,'reputacao');
});
test('ROAS para baixo e retomada são expansão; proteção e somente avisar respeitados',()=>{
 a.equal(decidir({...base,acao:'roas',de:7,para:6,tacos:9}).codigo,'tacos');
 a.equal(decidir({...base,acao:'roas',de:6,para:7,contexto:{}}).codigo,'protecao');
 a.equal(decidir({...base,acao:'retomar',itens:[]}).ok,false);
 a.equal(decidir({...base,acao:'pausar',contexto:{lucro:{em,agentes:{ads:{modo:'avisa'}}}}}).codigo,'modo_avisa');
 a.equal(decidir({...base,acao:'criar_campanha'}).ok,false);
});
test('promoção ainda é sugestão; espelho da Zion exige revisão até com vínculo válido',()=>{
 const ml={...base,mkt:'ml',conta:'3295870160'};
 a.equal(decidir({...ml,acao:'promocao_rascunho'}).codigo,'revisar_promocao');
 a.equal(decidir({...ml,acao:'publicar_promocao'}).ok,false);
 a.equal(decidir({...base,acao:'estoque_espelho',vinculosOk:false}).ok,false);
 a.equal(decidir({...base,acao:'estoque_espelho',vinculosOk:true}).codigo,'estoque_revisao_humana');
 a.equal(decidir({...ml,acao:'estoque_espelho',vinculosOk:true}).codigo,'estoque_revisao_humana');
});
test('simulação não grava; registro repetido deduplica; falha de leitura conserva bloqueio',async()=>{
 const logs=[];
 const f=criarFiscal({lerSinais:async()=>{throw Error('sem leitura');}, sbSelect:async()=>[],sbInsert:async(_,row)=>logs.push(row)});
 a.equal((await f({...base,simular:true})).ok,false); a.equal(logs.length,0);
 await f(base);await f(base);
 a.equal(logs.length,1);a.equal(logs[0].dados.nao_executa,true);a.equal(logs[0].dados.decisao,'segurada');
});
