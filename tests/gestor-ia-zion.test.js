const test=require('node:test'),assert=require('node:assert/strict');
const g=require('../api/_gestor-ia-zion');
const agora=Date.parse('2026-12-16T11:01:00Z'),ate='2026-12-15';
const plano={cliente:{id:11,nome:'Zion'},metricas:{faturamento:1000,projecao:2000,tacos:8,metaTacos:5,tetoTacos:5},acoes:[{id:'estoque:ok',tipo:'estoque',conta:'1784778033',mkt:'shopee',titulo:'Conferir reposição',quem:'cliente',peso:800},{id:'fora',tipo:'ads',conta:'333',titulo:'Outra loja',peso:9999}]};
const loja=(mkt,conta)=>({mkt,conta,resumo:{dias:{[ate]:{faturamento:850,ads:30}}},sinais:{resumo:{produtos:1},itens:{abc:{e:10}}},promocoes:{},reputacao:{},qualidade:{},idade:Object.fromEntries(['resumo','sinais','promocoes','reputacao','qualidade'].map(r=>[r,new Date(agora).toISOString()]))});
const lojas=[loja('shopee','1784778033'),loja('ml','3295870160')];
const build=(o={})=>g.montar({plano,lojas,agora,ate,...o});
test('mantém escopo da Zion e não retorna ações ou conflitos de outras lojas',()=>{
 assert.equal(build({plano:{...plano,cliente:{id:12,nome:'Zion'}}}),null);
 const plan=build({orquestracao:{conflitos:[{conta:'333',perde:'Fora'}, {conta:'1784778033',perde:'Acelerar',vence:'Estoque',regra:'Estoque antes do Ads'}]}});
 assert.equal(plan.modo,'sombra');assert.equal(plan.conflitos.length,1);assert.equal(plan.decisoes[0].natureza,'nao_avancar');
 assert(!plan.decisoes.some(x=>x.id==='fora'));assert.equal(plan.setores.length,9);
});
test('não confunde falta ou atraso com zero e não divulga lucro parcial',()=>{
 const p=build({lojas:lojas.slice(0,1),lucro:{em:new Date(agora).toISOString(),lucro:321,cobertura_custo:.8}});
 assert.equal(p.numeros.faturamento,null);assert.equal(p.numeros.lucro,null);
 assert.equal(p.setores.find(x=>x.id==='financeiro').status,'parcial');
 let stale=structuredClone(lojas);stale[0].idade.sinais='2026-12-10T11:00:00Z';
 assert.equal(build({lojas:stale}).setores.find(x=>x.id==='estoque').status,'parcial');
});
test('usa indicadores e lucro conhecidos, mas segura escala acima do teto existente',()=>{
 const p=build({lucro:{em:new Date(agora).toISOString(),lucro:0,cobertura_custo:1}});
 assert.equal(p.numeros.faturamento,1000);assert.equal(p.numeros.lucro,0);assert.equal(p.numeros.tacos,8);
 const a=p.decisoes.find(x=>x.id==='trava-investimento');assert.match(a.motivo,/acima do teto/);
 assert(p.decisoes.some(x=>x.natureza==='acao_do_cliente'));
});
test('uma leitura vazia de produto não vale como cobertura',()=>{ const vazio=structuredClone(lojas); vazio[1].sinais={resumo:{produtos:0},itens:{}};assert.equal(build({lojas:vazio}).setores.find(x=>x.id==='estoque').status,'parcial');});
