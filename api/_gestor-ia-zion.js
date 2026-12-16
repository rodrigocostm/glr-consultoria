'use strict';
// Gestor IA Zion: coordenação em sombra. Função pura, sem acesso a marketplace,
// filas de execução, notificações externas ou ferramentas de escrita.
const CLIENTE = '11';
const TTL = { resumo: 27, sinais: 12, promocoes: 36, reputacao: 12, qualidade: 36, funil: 36, log: 36, lucro: 27 };
const D = [
 ['vendas','Vendas e meta',['resumo'],['meta','faturamento','funil']],
 ['ads','Ads',['resumo','sinais','log'],['ads']],
 ['estoque','Estoque',['sinais'],['estoque']],
 ['margem','Preço e margem',['sinais'],['margem']],
 ['promocoes','Promoções',['promocoes','sinais'],['promocoes']],
 ['catalogo','Catálogo',['qualidade'],['qualidade']],
 ['atendimento','Atendimento e reputação',['reputacao'],['atendimento','reputacao']],
 ['financeiro','Lucro em R$',['lucro'],[]],
 ['expedicao','Expedição e logística',[],[]],
];
const texto = (v,n=180) => String(v ?? '').replace(/\s+/g,' ').trim().slice(0,n);
const num = v => typeof v === 'number' && Number.isFinite(v) ? v : null;
const pronto = (stamp, rec, now) => { const t = typeof stamp === 'number' ? stamp : Date.parse(stamp || ''); return t <= now && now-t <= TTL[rec]*36e5; };
const elegivel = c => String(c?.id) === CLIENTE && /^zion(?:\s|$)/i.test(String(c?.nome||'').trim());
// Entregas montadas a partir das leituras sincronizadas. Não são alertas nem
// alteração de estoque/custo: a equipe recebe a lista já ordenada e exportável.
function montarEntregas(fontes,agora){
  const alvo=new Set(['shopee:1784778033','ml:3295870160']);
  const lojas=fontes.filter(L=>alvo.has(L.mkt+':'+String(L.conta)));
  const ids=new Set(), tabelas=[];
  for(const L of lojas){
    if(!pronto(L.idade?.sinais??L.sinais?.em,'sinais',agora)||!Object.keys(L.sinais?.itens||{}).length)continue;
    const canal=L.mkt==='ml'?'Mercado Livre':'Shopee';
    ids.add(L.mkt);
    const itens=Object.entries(L.sinais.itens).filter(([ref,x])=>/^[A-Za-z0-9_-]{1,60}$/.test(ref)&&x&&typeof x.n==='string')
      .map(([ref,x])=>({ref,produto:texto(x.n,100),estoque:num(x.e),giro:num(x.vd),dias:num(x.d),situacao:x.ne,custo:num(x.c)}));
    const ordenar=(a,b)=>(b.giro??0)-(a.giro??0)||a.ref.localeCompare(b.ref);
    const repor=itens.filter(i=>i.estoque!=null&&['zerado','critico'].includes(i.situacao))
      .sort((a,b)=>(a.situacao==='zerado'?0:1)-(b.situacao==='zerado'?0:1)||ordenar(a,b))
      .map(({ref,produto,estoque,giro,dias,situacao})=>({ref,produto,estoque,giro,dias,situacao}));
    const custos=itens.filter(i=>!(i.custo>0)&&i.giro>0).sort(ordenar).map(({ref,produto,giro})=>({ref,produto,giro}));
    tabelas.push({canal,em:new Date(L.idade?.sinais??L.sinais.em).toISOString(),itens_lidos:itens.length,
      estoque:{total:repor.length,linhas:repor.slice(0,40)},custos:{total:custos.length,linhas:custos.slice(0,40)}});
  }
  return {versao:1,em:new Date(agora).toISOString(),canais_pendentes:['shopee','ml'].filter(c=>!ids.has(c)),tabelas};
}
function montar({plano, lojas=[], outras=[], lucro=null, ultimaLeituraAds={}, orquestracao=null, agora=Date.now(), ate=null}={}) {
  if(!elegivel(plano?.cliente)) return null;
  const fontes = lojas.filter(L => ['shopee','ml'].includes(L.mkt) && L.conta);
  const capacidade = (L,rec) => rec === 'log' ? pronto(ultimaLeituraAds[String(L.conta)],rec,agora)
    : Boolean(L[rec]) && pronto(L.idade?.[rec] ?? L[rec]?.em,rec,agora)
      && (rec !== 'resumo' || Boolean(ate && L.resumo?.dias?.[ate] != null))
      && (rec !== 'sinais' || (Number(L.sinais?.resumo?.produtos) > 0 && Object.keys(L.sinais?.itens || {}).length > 0));
  const contasEsperadas = new Set(['shopee:1784778033','ml:3295870160']);
  const canaisPresentes = new Set(fontes.map(L => L.mkt+':'+String(L.conta)));
  const coberturaContas = [...contasEsperadas].every(k => canaisPresentes.has(k));
  const bases=coberturaContas && fontes.every(L=>capacidade(L,'resumo') && ate && L.resumo?.dias?.[ate]!=null)
    && outras.length===0;
  const fin=pronto(lucro?.em,'lucro',agora);
  // Sem cobertura total de custos não apresente lucro como apurado.
  const custos=fin ? num(lucro.cobertura_custo) : null;
  const lucroCompleto=fin && custos===1 && num(lucro.lucro)!=null;
  const m=plano.metricas || {};
  const canais=fontes.map(L=>({conta:String(L.conta),canal:L.mkt}));
  const contaValida=a=>!a.conta || canais.some(c=>c.conta===String(a.conta) && (!a.mkt || c.canal===a.mkt));
  const planoAcoes=(Array.isArray(plano.acoes)?plano.acoes:[]).filter(contaValida);
  const acoesArc=[];
  const setores=D.map(([id,nome,rs,tipos])=>{
    const escopo=id==='financeiro'?[]:fontes;
    const leituras=escopo.map(L=>({canal:L.mkt,conta:String(L.conta),faltam:rs.filter(r=>!capacidade(L,r))}));
    const status=id==='expedicao'?'fora_da_cobertura':id==='financeiro'?(lucroCompleto?'leitura_disponivel':fin?'parcial':'sem_base')
      : !escopo.length?'sem_base': coberturaContas && leituras.every(x=>!x.faltam.length)?'leitura_disponivel':leituras.every(x=>x.faltam.length===rs.length)?'sem_base':'parcial';
    const itens=planoAcoes.filter(a=>tipos.includes(a.tipo)).slice(0,3);
    for(const a of itens){
      const natureza=a.quem==='cliente'?'acao_do_cliente':status!=='leitura_disponivel'?'validar_dados':'revisao_humana';
      acoesArc.push({id:texto(a.id,140),setor:id,acao:texto(a.titulo,180),motivo:texto(a.porque,310),loja:texto(a.loja,95),prazo:a.quando==='hoje'?'hoje':'semana',natureza,peso:num(a.peso)??0});
    }
    return {id,nome,status,leituras,recomendacoes:itens.length};
  });
  const conflitos=(orquestracao?.conflitos || []).filter(x=>canais.some(c=>c.conta===String(x.conta))).slice(0,6).map(x=>({
    produto:texto(x.produto,110),priorizar:texto(x.vence,125),segurar:texto(x.perde,170),motivo:texto(x.regra,210)
  }));
  const mAds=num(m.tacos), teto=num(m.tetoTacos);
  const travaAds=[];
  if(!bases)travaAds.push('Faturamento ou Ads sem cobertura atual em todos os canais do plano.');
  if(!lucroCompleto)travaAds.push('Lucro em R$ ainda não confirmado com cobertura completa de custos.');
  if(bases&&teto!=null&&mAds!=null&&mAds>teto)travaAds.push('TACOS acima do teto cadastrado.');
  if(setores.find(x=>x.id==='estoque').status!=='leitura_disponivel')travaAds.push('Leitura de estoque incompleta ou desatualizada.');
  if(conflitos.length)travaAds.push('Resolver os conflitos por produto antes de escalar.');
  const decisoes=[
    ...conflitos.map((x,i)=>({id:'conflito:'+i,setor:'operacoes',acao:'Segurar: '+x.segurar,motivo:x.motivo+' Priorizar '+x.priorizar+'.',loja:x.produto,prazo:'hoje',natureza:'nao_avancar',peso:4000})),
    ...(travaAds.length?[{id:'trava-investimento',setor:'ads',acao:'Não recomendar aumento de verba agora',motivo:travaAds.join(' '),loja:'Zion',prazo:'hoje',natureza:'nao_avancar',peso:1200}]:[]),
    ...(!lucroCompleto?[{id:'lucro-base',setor:'financeiro',acao:'Validar base do Lucro em R$',motivo:'Aguardar medição atual com custos completos; não interpretar como lucro zero.',loja:'Zion',prazo:'hoje',natureza:'validar_dados',peso:1100}]:[]),
    ...acoesArc
  ].sort((a,b)=>b.peso-a.peso).slice(0,10).map(({peso,...a})=>a);
  return {
    versao:1,modo:'sombra',em:new Date(agora).toISOString(),ate,canais,
    numeros:{faturamento:bases?num(m.faturamento):null,projecao:bases?num(m.projecao):null,meta_faturamento:num(m.meta),tacos:bases?mAds:null,referencia_tacos:num(m.metaTacos),teto_tacos:teto,lucro:lucroCompleto?num(lucro.lucro):null,projecao_lucro:lucroCompleto?num(lucro.lucro_projetado):null,meta_lucro:fin?num(lucro.meta_lucro):null,cobertura_custos:custos},
    setores,decisoes,conflitos,entregas:montarEntregas(fontes,agora),
    limite:'Em sombra: nenhuma ação deste plano é executada. Agentes e permissões já existentes seguem como antes.',
  };
}
module.exports = { CLIENTE, elegivel, montar, montarEntregas };
