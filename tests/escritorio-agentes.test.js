'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const {resumo,autorizado,estadoAcao}=require('../js/pages-escritorio');
const {criarAndamento}=require('../api/_executor-rodada');
const agora=Date.parse('2026-12-27T18:00:00Z'), dia='2026-12-27';
const pol=(id,x={})=>({cliente_id:id,ativo:true,dry_run:false,kill_switch:false,agentes:['preco','estoque','ads_shopee'],...x});
const lock=(id,agentes,x={})=>({conta_id:'cliente:'+id,ultima_tentativa:new Date(agora+300000).toISOString(),cursor:{versao:1,fase:'analisando',agentes,modo:'automatico',...x}});
const acao=(id,agente,status,extra={})=>({cliente_id:id,agente,status,criado_em:new Date(agora-10000).toISOString(),...extra});
test('Somente clientes ativos do gestor e foco autorizado',()=>{
 const cs=[{id:1,gestorId:7},{id:2,gestorId:8},{id:3,gestorId:7,inativo:true}];
 assert.deepEqual(autorizado(cs,{id:7},'',c=>c.inativo).map(c=>c.id),[1]);
 assert.deepEqual(autorizado(cs,{id:7},'2',c=>c.inativo),[]);
});
test('Movimento exige lease vigente, frente realmente ativa e política habilitada',()=>{
 const r=resumo({pols:[pol('1'),pol('2',{dry_run:true}),pol('3',{kill_switch:true})],locks:[
 lock('1',{preco:'analisando',estoque:'concluida',anuncio:'analisando'}),
 lock('2',{ads_shopee:'analisando'},{modo:'simulacao'}),
 lock('3',{estoque:'executando'}),
 {...lock('1',{estoque:'executando'}),ultima_tentativa:new Date(agora-1).toISOString()},
 lock('99',{estoque:'executando'})
 ]},agora);
 assert.equal(r.automaticos,1); assert.equal(r.simulacao,1);assert.equal(r.leases.length,2);
 assert.equal(r.setores.preco.estado,'working');assert.equal(r.setores.ads_shopee.rotulo,'Analisando · simulação');
 assert.equal(r.setores.estoque.estado,'idle');assert.equal(r.setores.anuncio.estado,'idle');
});
test('Emergência para animação e não altera histórico',()=>{
 const r=resumo({pols:[pol('1')],locks:[lock('1',{preco:'executando'})],acoes:[acao('1','preco','executada')],emergencia:true},agora);
 assert.equal(r.setores.preco.estado,'idle');assert.equal(r.exec,1);assert.equal(r.automaticos,0);assert.equal(r.leases.length,0);
});
test('Não confunde simulado, envio registrado, pendente e revisão; exclui outra conta e dia',()=>{
 const r=resumo({pols:[pol('1')],acoes:[
 acao('1','preco','executada'),acao('1','preco','dry_run'),acao('1','preco','executando',{resultado:{confirmacao_pendente:true}}),acao('1','estoque','escalada'),
 acao('99','preco','executada'),acao('1','preco','executada',{criado_em:dia+'T01:00:00Z'})
 ]},agora);
 assert.equal(r.exec,1);assert.equal(r.sim,1);assert.equal(r.revisao,1);assert.equal(r.setores.preco.rotulo,'Aguardando canal');assert.equal(r.setores.estoque.estado,'review');
 assert.equal(estadoAcao({status:'executada'}),'Executada / registrada');
 assert.equal(estadoAcao({status:'executando',resultado:{confirmacao_pendente:true}}),'Aguardando canal');
});
test('Análise concluída não é execução, e registro antigo não vira análise de hoje',()=>{
 const r=resumo({pols:[pol('1')],rodadas:[{cliente_id:'1',dia,agentes:{preco:{ok:true,em:new Date(agora).toISOString()}}},{cliente_id:'1',dia:'2026-12-26',agentes:{estoque:{ok:true,em:'2026-12-26T18:00:00Z'}}}]},agora);
 assert.equal(r.setores.preco.estado,'analyzed');assert.equal(r.setores.estoque.estado,'idle');assert.equal(r.exec,0);
});
test('Telemetria só observa, usa cerca da reserva e coalesce fases; falha não propaga',async()=>{
 const enviados=[];let liberar;
 const h={agora:()=>agora,andamentoEscritorio:async(f,c)=>{enviados.push({f,c});if(enviados.length===1)await new Promise(ok=>liberar=ok);else throw Error('banco indisponível')}};
 const a=criarAndamento(h,{filtro:'marketplace=eq.sistema&conta_id=eq.cliente%3A1&recurso=eq.executor_ia_lock',fim:'2026-12-27T18:05:10.000Z'},{dry_run:true});
 a.marcar('analisando','preco','analisando');
 await new Promise(ok=>setImmediate(ok));
 a.marcar('analisando','preco','concluida');a.marcar('coordenando');
 liberar();await a.flush();
 assert.equal(enviados.length,2);assert.match(enviados[0].f,/ultima_tentativa=eq.2026-12-27T18%3A05%3A10.000Z/);
 assert.equal(enviados[1].c.fase,'coordenando');assert.equal(enviados[1].c.modo,'simulacao');assert.equal(enviados[1].c.agentes.preco,'concluida');assert.equal(enviados[0].c.agentes.preco,'analisando');
 const sim=criarAndamento(h,null,{dry_run:true});sim.marcar('executando','preco','executando');await sim.flush();assert.equal(enviados.length,2);
});
