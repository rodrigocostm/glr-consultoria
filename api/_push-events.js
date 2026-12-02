const {clienteNosTotais}=require('../js/data');
const {dinheiro}=require('./_push-core');const {carteira}=require('./_push-audience');
const dataBR=d=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(d);
function datas(agora){const dia=dataBR(agora),ini=Date.parse(dia+'T00:00:00-03:00'),ontem=dataBR(new Date(ini-864e5)),mes=dia.slice(0,8)+'01',ant=new Date(Date.UTC(+dia.slice(0,4),+dia.slice(5,7)-2,1)).toISOString().slice(0,10),dm=new Date(Date.UTC(+dia.slice(0,4),+dia.slice(5,7),0)).getUTCDate();return {dia,ini,ontem,mes,ant,dm};}
// Guarda episódio e o instante de entrada. Permanecer em queda/sem estoque não repete aviso.
function transicao(chave,ativo,evento,estado,agora,alterados){const anterior=estado[chave]||{},entra=ativo&&!anterior.ativo;const novo={...anterior,ativo};if(entra){novo.seq=(anterior.seq||0)+1;novo.evento={...evento,chave:`${chave}:${novo.seq}`,em:agora.toISOString()};}if(anterior.ativo!==ativo||entra){estado[chave]=novo;alterados.push({chave,dados:novo,atualizado_em:agora.toISOString()});}return ativo?novo.evento:null;}
function gerarEventos({agora,clientes=[],gestores=[],vinc={},metas={},pedidos=[],ads=[],resumos=[],historicos=[],sinais=[],curva=[],prejuizos=null,estado={}}){
 const D=datas(agora),eventos=[],alterados=[],contas=carteira(vinc,clientes),mapaGestor=new Map(),locais=new Map();
 for(const c of clientes){const cs=carteira({[c.id]:vinc[c.id]||[]},[c]);for(const k of cs.keys())locais.set(k,c.nome);const ids=[...new Set([...cs.values()].map(x=>x.id))];if(!ids.length)continue;
 const meta=+(metas[c.id]||c.metaMensal)||0;
 if(clienteNosTotais(c)&&meta>0&&c.gestorId!=null){const k=String(c.gestorId),g=mapaGestor.get(k)||{meta:0,fat:0,contas:new Set(),chaves:new Set()};g.meta+=meta/D.dm;for(const [ch,ct]of cs){g.contas.add(ct.id);g.chaves.add(ch);}mapaGestor.set(k,g);}
 const base=resumos.filter(r=>cs.has(`${r.marketplace}:${r.conta_id}`));
 const cobre=[...cs.entries()].every(([k,ct])=>historicos.some(h=>`${h.marketplace}:${h.conta_id}`===k&&h.cursor?.historico_ate&&h.cursor.historico_ate<=Date.parse(D.ant+'T00:00:00-03:00')/1000)&&base.some(r=>`${r.marketplace}:${r.conta_id}`===k&&Date.parse(r.ultimo_sucesso)>+agora-24*3600e3));
 if(!cobre||+D.dia.slice(8)<2)continue;
 let atual=0,anterior=0;for(const r of base)for(const [dia,m]of Object.entries(r.cursor?.dias||{})){if(dia>=D.mes&&dia<D.dia)atual+=+m.faturamento||0;else if(dia>=D.ant&&dia<D.mes)anterior+=+m.faturamento||0;}
 if(!(anterior>0))continue;const proj=atual/(+D.dia.slice(8)-1)*D.dm,queda=proj<anterior;
 const e=transicao(`projecao:${D.mes}:${c.id}`,queda,{categoria:'projecao',contas:ids,titulo:c.nome,texto:`Projeção ${dinheiro(proj)}: ${(100*(proj/anterior-1)).toFixed(1)}% vs mês anterior (${dinheiro(anterior)}). Base até ontem; projeção sujeita a atualização.`,url:'/index.html#projecao'},estado,agora,alterados);if(e)eventos.push(e);
 }
 for(const [id,g]of mapaGestor){for(const p of pedidos)if(p.situacao==='valido'&&g.chaves.has(`${p.marketplace}:${p.conta_id}`)&&Date.parse(p.criado_em)>=D.ini&&Date.parse(p.criado_em)<=+agora)g.fat+=+p.valor_bruto||0;if(g.fat<g.meta||g.meta<=0)continue;const gestor=gestores.find(x=>String(x.id)===id);eventos.push({chave:`gestor:${id}:${D.dia}`,categoria:'gestores',contas:[...g.contas],em:agora.toISOString(),titulo:gestor?.nome||'Gestor '+id,texto:`Meta diária batida: ${dinheiro(g.fat)} de ${dinheiro(g.meta)} (${(g.fat/g.meta*100).toFixed(1)}%). Carteira com metas cadastradas.`,url:'/index.html#meta-diaria'});}
 for(const p of curva){const k=`${p.marketplace}:${p.conta_id}`;if(!contas.has(k)||!historicos.some(h=>`${h.marketplace}:${h.conta_id}`===k&&h.cursor?.historico_ate&&h.cursor.historico_ate<=D.ini/1000-28*86400))continue;const s=sinais.find(s=>`${s.marketplace}:${s.conta_id}`===k);if(!s?.cursor?.em||+agora-Number(s.cursor.em)>8*3600e3)continue;const item=s.cursor.itens?.[p.item_id];if(item?.e==null||!Number.isFinite(+item.e))continue;
 const zerado=+item.e<=0;const e=transicao(`curvaA:${k}:${p.item_id}`,zerado,{categoria:'curva_a',contas:[String(p.conta_id)],titulo:`Curva A sem estoque · ${locais.get(k)||contas.get(k).nome}`,texto:`${p.nome || item.n || p.item_id} · estoque ${item.e}. Curva A por faturamento dos últimos 28 dias fechados. Verifique reposição e anúncios.`,url:'/index.html#estoque-margem'},estado,agora,alterados);if(e)eventos.push(e);
 }
 // Um aviso por episódio e produto/conjunto, sem repetir a cada checagem.
 if(prejuizos!==null){
  const atuais=new Set();
  for(const g of prejuizos){const k=`${g.marketplace}:${g.conta_id}`;if(!contas.has(k))continue;const chave='prejuizo:'+g.chave;atuais.add(chave);
   const e=transicao(chave,true,{categoria:'prejuizo',contas:[String(g.conta_id)],titulo:`Venda com prejuízo · ${locais.get(k)||contas.get(k).nome}`,texto:`${g.produto} · ${g.pedidos} pedido(s), perda ${g.estimado?'estimada ':''}de ${dinheiro(g.perda)} nos últimos 30 dias, antes do ADS. Revise preço, custos e taxas.`,url:'/index.html#vendas-prejuizo'},estado,agora,alterados);if(e)eventos.push(e);
  }
  for(const chave of Object.keys(estado))if(chave.startsWith('prejuizo:')&&!atuais.has(chave)&&estado[chave].ativo)transicao(chave,false,{},estado,agora,alterados);
 }
 return {eventos,alterados};
}
function resumoAnterior({agora,pedidos,ads,contas}){const D=datas(agora);if(+agora-D.ini>=3600e3||!contas.size)return null;let fat=0,qtd=0,gasto=0;for(const p of pedidos){if(p.situacao==='valido'&&contas.has(`${p.marketplace}:${p.conta_id}`)&&Date.parse(p.criado_em)>=D.ini-864e5&&Date.parse(p.criado_em)<D.ini){fat+=+p.valor_bruto||0;qtd++;}}for(const a of ads)if(a.data===D.ontem&&contas.has(`${a.marketplace}:${a.conta_id}`))gasto+=+a.gasto||0;return {chave:`resumo-dia:${D.ontem}`,categoria:'resumo_diario',contas:[...new Set([...contas.values()].map(x=>x.id))],em:new Date(D.ini).toISOString(),titulo:`Resumo de ${D.ontem.split('-').reverse().join('/')}`,texto:`${dinheiro(fat)} em ${qtd} pedidos. ADS: ${dinheiro(gasto)}.${fat>0?` TACOS: ${(gasto/fat*100).toFixed(1)}%.`:''} Base consultada à meia-noite; sujeito a atualizações.`,url:'/index.html#vendometro'};}
module.exports={gerarEventos,resumoAnterior,transicao,datas};
