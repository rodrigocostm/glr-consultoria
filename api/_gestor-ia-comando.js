'use strict';
// Política central dos agentes automáticos da Zion. Aprovação aqui NÃO dá
// permissão de escrita: contrato, limites locais e modo Lucro em R$ vêm antes.
const CONTAS = Object.freeze({ shopee:'1784778033', ml:'3295870160' });
const noEscopo = (m,c) => Object.hasOwn(CONTAS,m) && CONTAS[m]===String(c);
const num = v => (typeof v==='number'||(typeof v==='string'&&v.trim())) && Number.isFinite(Number(v)) ? Number(v) : null;
function fresco(v, agora, horas) {
  const t=typeof v==='number'?v:Date.parse(v||'');
  return Number.isFinite(t)&&t<=agora&&agora-t<=horas*36e5;
}
function decidir(input={}) {
  const {mkt,conta,acao,contexto={}, agora=Date.now()}=input;
  if(!noEscopo(mkt,conta))return {ok:true,piloto:false};
  const sim=(codigo,motivo)=>({ok:true,piloto:true,codigo,motivo});
  const nao=(codigo,motivo)=>({ok:false,piloto:true,codigo,motivo});
  if(acao==='estoque_espelho')return input.vinculosOk===true
    ? sim('vinculos_ok','Vínculos do espelho pertencem à Zion.')
    : nao('estoque_vinculo','Espelho automático sem vínculo integral confirmado para a Zion.');
  const isPromo=acao==='promocao_rascunho';
  if(!isPromo && !['orcamento','roas','pausar','retomar'].includes(acao))
    return nao('acao_nao_mapeada','Tipo de ação automática não reconhecido no piloto.');
  if(!isPromo && contexto.lucro?.agentes?.ads?.modo==='avisa' && fresco(contexto.lucro.em, agora,27))
    return nao('modo_avisa','Lucro em R$ indica somente avisos.');
  let expansao=acao==='retomar';
  if(acao==='orcamento'||acao==='roas'){
    const de=num(input.de),para=num(input.para);
    if(de==null||para==null||de<=0||para<=0||de===para)
      return nao('valores_sem_base','Valor anterior e proposta precisam ser válidos e diferentes.');
    expansao=acao==='orcamento'?para>de:para<de;
  }
  if(!expansao&&!isPromo)
    return sim('protecao','Ajuste de proteção sujeito às regras e confirmações já existentes.');
  const sinais=contexto.sinais;
  if(!sinais || !fresco(sinais.em,agora,12))
    return nao('estoque_desatualizado','Estoque e margem não têm leitura recente.');
  if(sinais.reputacao?.risco==='alto')
    return nao('reputacao','A conta está com risco alto de reputação.');
  const ids=Array.isArray(input.itens)?[...new Set(input.itens.map(String))]:[];
  if(!ids.length || ids.some(i=>!/^[a-zA-Z0-9_-]{1,60}$/.test(i)))
    return nao('produtos_desconhecidos','Não foi possível vincular a ação aos produtos da campanha.');
  const produtos=ids.map(i=>sinais.itens?.[i]);
  if(produtos.some(p=>!p||num(p.e)==null||num(p.d)==null))
    return nao('estoque_incompleto','Faltou estoque ou giro confirmado para pelo menos um produto.');
  if(produtos.some(p=>p.ne==='zerado'||p.ne==='critico'||num(p.e)<=0||num(p.d)<=7))
    return nao('ruptura','Há produto sem estoque ou com risco de ruptura em até 7 dias.');
  if(produtos.some(p=>num(p.c)==null||num(p.c)<=0||num(p.m)==null||num(p.m)<=0||p.nm==='negativa'))
    return nao('margem','Custo ou margem positiva não está confirmado em todos os produtos.');
  if(isPromo)return sim('revisar_promocao','Pode virar sugestão; publicar continua com a equipe.');
  const l=contexto.lucro;
  if(!l||!fresco(l.em,agora,27)||num(l.cobertura_custo)!==1||num(l.lucro)==null||num(l.lucro)<0)
    return nao('lucro_sem_base','Lucro em R$ não está atual, completo e não negativo.');
  const tacos=num(input.tacos), teto=num(input.teto);
  if(tacos==null||tacos<0||teto==null||teto<=0||tacos>teto)
    return nao('tacos','TACOS não foi confirmado dentro do limite.');
  return sim('dentro_do_envelope','Estoque, margem, lucro e TACOS permitem a proposta.');
}

function criarLeitor(sbSelect, lerSinais) {
  const cache=new Map();
  return (mkt,conta)=>{
    if(!noEscopo(mkt,conta))return Promise.resolve({});
    const k=mkt+':'+conta, now=Date.now(), anterior=cache.get(k);
    if(anterior && now-anterior.at<60000)return anterior.promise;
    const promise=Promise.all([
      Promise.resolve().then(()=>lerSinais(mkt,conta)).catch(()=>null),
      Promise.resolve().then(()=>sbSelect('glr_sync_estado','marketplace=eq.sistema&conta_id=eq.piloto:11&recurso=eq.piloto_lucro&select=cursor')).then(x=>x?.[0]?.cursor||null).catch(()=>null),
    ]).then(([sinais,lucro])=>({sinais,lucro}));
    cache.set(k,{at:now,promise});return promise;
  };
}
const janelaDia=()=>new Date(Date.now()-3*36e5).toISOString().slice(0,10);
function criarFiscal({sbSelect,sbInsert,lerSinais}) {
  const ler=criarLeitor(sbSelect,lerSinais);
  const logs=new Set();
  return async input=>{
    if(!noEscopo(input.mkt,input.conta))return decidir(input);
    const contexto=await ler(input.mkt,input.conta);
    const r=decidir({...input,contexto});
    if(input.simular)return r;
    const chave=[input.conta,input.acao,input.alvo||'-',r.codigo].join(':');
    if(logs.has(chave))return r;
    logs.add(chave);
    try{
      const anteriores=await sbSelect('glr_agente_log','conta_id=eq.'+encodeURIComponent(input.conta)+'&origem=eq.gestor_ia&criado_em=gte.'+encodeURIComponent(janelaDia()+'T03:00:00Z')+'&dados->>chave=eq.'+encodeURIComponent(chave)+'&select=id&limit=1');
      if(!Array.isArray(anteriores)||!anteriores.length) await sbInsert('glr_agente_log',{
        conta_id:String(input.conta),cliente_nome:'Zion',tipo:r.ok?'sistema':'alerta',
        titulo:r.ok?'Gestor IA: proposta passou pela política':'Gestor IA: proposta segurada',
        explicacao:r.motivo, resultado:r.ok?'simulado':'so_alerta',origem:'gestor_ia',
        dados:{chave,marketplace:input.mkt,frente:input.acao==='promocao_rascunho'?'promocoes':input.acao==='estoque_espelho'?'estoque':'ads',proposta:input.acao,alvo:String(input.alvo||'').slice(0,60),politica:r.codigo,decisao:r.ok?'permitida':'segurada',nao_executa:true}
      });
    }catch(_){/* Ausência do registro não transforma bloqueio em autorização. */}
    return r;
  };
}
module.exports={CONTAS,noEscopo,decidir,criarFiscal};