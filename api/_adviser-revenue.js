// Commission rules are the actual rules used by the Projection screen.
// Fonte por cliente: a base automática (glr_sync_estado resumo/pedidos) das contas comissão
// que cobrem o mês — a mesma do Dashboard, Gestores e Rentabilidade; a Projeção salva
// (glr_projecoes) só entra para cliente sem nenhuma conta na base. Sem nenhuma das duas, o
// cliente fica em "faltantes" (desconhecido, nunca zero).
// Projeção mensal = base do próprio mês / dias encerrados × dias do mês.
// Aplica a comissão ao volume projetado por cliente, sem extrapolar o fixo mensal.
const {comissao,clienteNosTotais}=require('../js/data');
const n=v=>parseFloat(v)||0;
const mkt=v=>{v=String(v||'').toLowerCase().replace(/\s/g,'');return /meli|mercado|^ml$/.test(v)?'ml':/tiktok/.test(v)?'tiktok':v};
const contaDe=ct=>String(ct?.param_to_use?.shopId||ct?.param_to_use?.meliUserId||ct?.param_to_use?.amazon_account_id||ct?.param_to_use?.magalu_account_id||ct?.param_to_use?.shein_supplier_id||ct?.external_id||'');
const hojeBRT=()=>new Date(Date.now()-3*3600e3).toISOString().slice(0,10);
const maisDias=(iso,d)=>{const x=new Date(iso+'T12:00:00Z');x.setUTCDate(x.getUTCDate()+d);return x.toISOString().slice(0,10)};
const inicioDia=iso=>Date.parse(iso+'T00:00:00-03:00')/1000;
const idsCt=ct=>[ct?.external_id,ct?.param_to_use?.shopId,ct?.param_to_use?.meliUserId,ct?.param_to_use?.magalu_account_id,ct?.id];
const geraCom=(ct,excecoes)=>!idsCt(ct).some(id=>id!=null&&excecoes[String(id)]===false);
// contas comissão dos clientes ativos com comissão por faixa de ticket: precisam dos pedidos um a um
function contasTicket({clientes=[],vinculos={},excecoes={}}){
 const out=[];
 for(const c of clientes.filter(c=>clienteNosTotais(c)&&comissao.modelo(c).modelo==='ticket'))
  for(const ct of (vinculos[String(c.id)]||[]).filter(ct=>geraCom(ct,excecoes)))out.push({marketplace:mkt(ct.marketplace),conta_id:contaDe(ct)});
 return out;
}
// Comissão lançada no Financeiro dos sócios (glr_fin_socios_lancamentos): a categoria da entrada é o
// nome do cliente, digitado à mão. Casa pelo nome igual, por um apelido conhecido ou, por último, por
// um nome dentro do outro quando só um cliente serve. O valor lançado não entra na conta: só diz
// quais clientes ficam no contador.
const normNome=s=>String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]/g,'');
const APELIDOS={camelom:'6',celeiroagricula:'59',colinamoveis:'51',cvshope:'46',dv:'26',decarli:'31',fatimastore:'38',letriopreto:'20',modernolar:'14',mrstore:'41',lojamm:'65',espelhoscrital:'35'};
function clientesLancados(clientes=[],lancamentos=[]){
 const lista=clientes.map(c=>({id:String(c.id),n:normNome(c.nome)})).filter(c=>c.n);
 const ids=new Set(),semCliente=[];let entradas=0;
 for(const l of lancamentos||[]){
  if(l?.tipo!=='entrada'||l?.situacao==='cancelado')continue;
  const k=normNome(l.categoria);if(!k)continue;entradas++;
  let achou=lista.filter(c=>c.n===k);
  if(!achou.length&&APELIDOS[k])achou=lista.filter(c=>c.id===APELIDOS[k]);
  if(!achou.length){const parte=lista.filter(c=>Math.min(c.n.length,k.length)>=4&&(k.includes(c.n)||c.n.includes(k)));if(parte.length===1)achou=parte;}
  if(achou.length)for(const c of achou)ids.add(c.id);else if(!semCliente.includes(l.categoria))semCliente.push(l.categoria);
 }
 return {ids,semCliente,entradas};
}
const diaBRT=ts=>new Date(Date.parse(ts)-3*3600e3).toISOString().slice(0,10);
// pedidosTicket: [{marketplace,conta_id,criado_em,valor_bruto}] válidos do mês (só contas de contasTicket).
// Sem a lista (undefined), o ticket cai na estimativa pelo ticket médio, como antes.
function receitaProjecao({clientes=[],projecoes=[],vinculos={},excecoes={},base=[],pedidosTicket,lancamentos},mes,hoje=hojeBRT()){
 const mapa=new Map(base.map(r=>[`${mkt(r.marketplace)}:${r.conta_id}:${r.recurso}`,r]));
 // a loja tem na base todos os pedidos desde `iso`?
 const cobre=(k,iso)=>{const resumo=mapa.get(k+':resumo'),ped=mapa.get(k+':pedidos');return resumo?.ultimo_sucesso&&ped?.cursor?.historico_ate&&ped.cursor.historico_ate<=inicioDia(iso)?resumo:null};
 const diasNoMes=new Date(Date.UTC(+mes.slice(0,4),+mes.slice(5,7),0)).getUTCDate();
 const ontem=maisDias(hoje,-1),fimMes=`${mes}-${String(diasNoMes).padStart(2,'0')}`;
 // data-base pela base: ontem no mês corrente (dia 1 ainda não tem dia fechado), o último dia num mês passado
 const dataBaseAuto=ontem<mes+'-01'?null:ontem>fimMes?fimMes:ontem;
 const detalhes=[],faltantes=[];
 // porPedido: conta marcada "por pedido" (glr_comissao_contas = 'pedido') conta pedidos, não unidades
 const somar=(dias,de,ate,porPedido)=>{let fat=0,vendas=0;for(const[d,v]of Object.entries(dias||{}))if(d>=de&&d<=ate){fat+=n(v.faturamento);vendas+=porPedido?n(v.pedidos):n(v.unidades||v.pedidos);}return{fat,vendas}};
 let ativos=clientes.filter(c=>clienteNosTotais(c));
 // só os clientes com a comissão do mês lançada no Financeiro dos sócios (quando o mês já tem lançamento)
 let lancadas=null;
 if(Array.isArray(lancamentos)){
  const m=clientesLancados(ativos,lancamentos);
  if(m.entradas){lancadas={clientes:m.ids.size,ids:[...m.ids],fora:ativos.filter(c=>!m.ids.has(String(c.id))).map(c=>c.nome),semCliente:m.semCliente};ativos=ativos.filter(c=>m.ids.has(String(c.id)));}
  else lancadas={clientes:0,fora:[],semCliente:[],semLancamento:true};
 }
 for(const c of ativos){
  const vinculadas=vinculos[String(c.id)]||[];
  const gera=ct=>geraCom(ct,excecoes);
  const porPedido=ct=>idsCt(ct).some(id=>id!=null&&excecoes[String(id)]==='pedido');
  // 1) base automática das contas comissão
  if(dataBaseAuto){
   const dd=+dataBaseAuto.slice(8,10);
   let fat=0,vendas=0,cobertas=0;const chaves=new Set();
   for(const ct of vinculadas.filter(gera)){
    const k=`${mkt(ct.marketplace)}:${contaDe(ct)}`,resumo=cobre(k,mes+'-01');if(!resumo)continue;cobertas++;chaves.add(k);
    const m=somar(resumo.cursor?.dias,mes+'-01',dataBaseAuto,porPedido(ct));fat+=m.fat;vendas+=m.vendas;
   }
   if(cobertas){
    const fatP=fat/dd*diasNoMes,vendasP=vendas/dd*diasNoMes;
    // faixa de ticket: comissão pedido a pedido até a data-base, projetada pelos dias do mês
    let recBase=comissao.estimar(c,vendas,fat),recProj=comissao.estimar(c,vendasP,fatP);
    if(comissao.modelo(c).modelo==='ticket'&&Array.isArray(pedidosTicket)){
     const valores=pedidosTicket.filter(p=>chaves.has(`${mkt(p.marketplace)}:${p.conta_id}`)&&diaBRT(p.criado_em)>=mes+'-01'&&diaBRT(p.criado_em)<=dataBaseAuto).map(p=>p.valor_bruto);
     recBase=comissao.dePedidos(c,valores);recProj=recBase/dd*diasNoMes;
    }
    detalhes.push({clienteId:String(c.id),cliente:c.nome,fonte:'base',dataBase:dataBaseAuto,dias:dd,receitaBase:recBase,receitaProjetada:recProj,gmvBase:Math.round(fat),gmvProjetado:Math.round(fatP)});
    continue;
   }
  }
  // 2) sem conta na base: a Projeção salva do mês
  const p=projecoes.find(p=>String(p.chave)===String(c.id));
  if(p?.dataBase?.startsWith(mes+'-')&&n(p.diasDecorridos)>0&&n(p.diasNoMes)>0){
   const dd=n(p.diasDecorridos),dm=n(p.diasNoMes);
   const elegivel=l=>l.contaId?excecoes[String(l.contaId)]!==false:(()=>{const contas=vinculadas.filter(ct=>mkt(ct.marketplace)===mkt(l.marketplace||l._platNome||l.nome));return !contas.length||contas.some(gera)})();
   let fat=0,vendas=0;const vistas=new Set();
   for(const l of p.plataformas||[]){
    if(!elegivel(l))continue;
    if(l.contaId){if(!vinculadas.some(ct=>String(ct.external_id)===String(l.contaId))||vistas.has(String(l.contaId)))continue;vistas.add(String(l.contaId));}
    const resumo=cobre(`${mkt(l.marketplace||l._platNome)}:${l.contaId}`,mes+'-01');
    if(resumo){const m=somar(resumo.cursor?.dias,mes+'-01',p.dataBase);fat+=m.fat;vendas+=m.vendas;}
    else{fat+=n(l.fatBase);vendas+=n(l.vendasBase);}
   }
   detalhes.push({clienteId:String(c.id),cliente:c.nome,fonte:'projecao',dataBase:p.dataBase,dias:dd,receitaBase:comissao.estimar(c,vendas,fat),receitaProjetada:comissao.estimar(c,vendas/dd*dm,fat/dd*dm),gmvBase:Math.round(fat),gmvProjetado:Math.round(fat/dd*dm)});
   continue;
  }
  // contrato fixo é devido mesmo sem vendas na base: entra pelo valor do contrato (nunca "sem dados")
  const mo=comissao.modelo(c);
  if((mo.modelo==='fixo'||mo.modelo==='misto')&&mo.fixo>0){
   detalhes.push({clienteId:String(c.id),cliente:c.nome,fonte:'contrato fixo (sem vendas na base)',dataBase:dataBaseAuto,dias:dataBaseAuto?+dataBaseAuto.slice(8,10):diasNoMes,receitaBase:mo.fixo,receitaProjetada:mo.fixo,gmvBase:0,gmvProjetado:0});
   continue;
  }
  faltantes.push(c.nome);
 }
 const soma=k=>detalhes.length||!ativos.length?detalhes.reduce((s,d)=>s+d[k],0):null;
 // dias da base automática (vale para quase todos); cliente com dado mais antigo (projeção salva) não puxa o total
 const diasBase=detalhes.filter(d=>d.fonte==='base').map(d=>d.dias);
 const dias=diasBase.length?Math.max(...diasBase):(detalhes.length?Math.min(...detalhes.map(d=>d.dias)):null);
 const defasados=dias==null?[]:detalhes.filter(d=>d.dias<dias).map(d=>({cliente:d.cliente,dataBase:d.dataBase,dias:d.dias}));
 return {fonte:'Projeção mensal (acumulado ÷ dias encerrados × dias do mês) · comissão GLR',mes,base:soma('receitaBase'),projetada:soma('receitaProjetada'),gmvBase:soma('gmvBase'),gmvProjetado:soma('gmvProjetado'),dias,instavel:dias!=null&&dias<3,parcial:faltantes.length>0,faltantes,defasados,lancadas,detalhes};
}
module.exports={receitaProjecao,contasTicket,clientesLancados};
