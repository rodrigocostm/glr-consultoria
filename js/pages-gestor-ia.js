// Somente equipe, apenas leitura do plano salvo da Zion.
Router.register('gestor-ia', (_params, el) => {
  const permitido = () => window._glrAcessoPronto === true && !window._portalConfig;
  const atual = () => permitido() && Router.currentPage === 'gestor-ia';
  if(!permitido()){el.textContent='Aba exclusiva da equipe GLR.';return;}
  const money=new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL',maximumFractionDigits:0});
  const pct=new Intl.NumberFormat('pt-BR',{maximumFractionDigits:1});
  const moneyOf=v=>Number.isFinite(v)?money.format(v):'—';
  const pctOf=v=>Number.isFinite(v)?pct.format(v)+'%':'—';
  const date=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)?v.split('-').reverse().join('/'):'—';
  const clock=v=>Number.isFinite(Date.parse(v))?new Intl.DateTimeFormat('pt-BR',{dateStyle:'short',timeStyle:'short',timeZone:'America/Sao_Paulo'}).format(new Date(v)):'—';
  const statuses={leitura_disponivel:['Base disponível','ok'],parcial:['Base parcial','warn'],sem_base:['Sem base atual','warn'],fora_da_cobertura:['Não monitorado','']};
  const labels={acao_do_cliente:'Depende da loja',validar_dados:'Validar dados',revisao_humana:'Revisar com a equipe',nao_avancar:'Segurar',politica_ok:'Permitida pela política'};
  const E=(tag,cls,text)=>{const x=document.createElement(tag);if(cls)x.className=cls;if(text!=null)x.textContent=text;return x;};
  const link=(text,hash)=>{const x=E('a','btn btn-secondary',text);x.href=hash;return x;};
  const style=E('style','', '.gi-wrap{max-width:1160px;margin:auto;padding:12px 6px 28px}.gi-wrap h1,.gi-wrap h2,.gi-wrap p{margin:0}.gi-wrap h1{font-size:clamp(1.65rem,4vw,2.15rem);letter-spacing:-.04em}.gi-wrap h2{font-size:1.1rem}.gi-head,.gi-section,.gi-cell{background:var(--bg-card);border:1px solid var(--border);border-radius:13px;padding:15px}.gi-head{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;margin-bottom:12px}.gi-mini{color:var(--text-secondary);font-size:.87rem;overflow-wrap:anywhere}.gi-kicker{font-size:.75rem;letter-spacing:.09em;font-weight:760;color:var(--text-secondary)}.gi-head-actions{display:flex;flex-wrap:wrap;gap:8px;align-items:center}.gi-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(138px,1fr));gap:8px;margin:12px 0}.gi-cell{display:grid;gap:4px;align-content:start}.gi-cell strong{font-size:1.12rem}.gi-section{margin:12px 0}.gi-list{list-style:none;padding:0;margin:8px 0 0}.gi-list li{display:flex;align-items:flex-start;justify-content:space-between;gap:8px 16px;flex-wrap:wrap;padding:9px 0;border-top:1px solid var(--border)}.gi-list li>div{flex:1 1 230px;min-width:0;overflow-wrap:anywhere}.gi-pill{display:inline-block;justify-self:start;font-size:.77rem;font-weight:700;background:var(--bg-base);border-radius:99px;padding:4px 9px;white-space:nowrap}.gi-pill.warn{background:#fff0d0;color:#624600}.gi-pill.ok{background:#deefe5;color:#174b34}.gi-wrap details summary{cursor:pointer;font-weight:650;margin-top:10px}.gi-note{margin:9px 0 0!important}@media(max-width:470px){.gi-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.gi-cell{padding:10px}}');
  const main=E('div','gi-wrap'), header=E('header','gi-head'), title=E('div'), actions=E('div','gi-head-actions'), body=E('div');
  title.append(E('span','gi-kicker','OPERAÇÕES · ZION'),E('h1','','Gestor de IA'),E('p','gi-mini','Shopee e Mercado Livre. O Gestor coordena as ações automáticas autorizadas; o plano abaixo continua em sombra.'));
  actions.append(E('span','gi-pill ok','Coordenação ativa'),link('Abrir chat','#chat'));header.append(title,actions);main.append(style,header,body);el.replaceChildren(main);
  const section=t=>{const x=E('section','gi-section');x.append(E('h2','',t));return x;};
  const failures=msg=>{
    const x=section(msg);x.append(E('p','gi-mini gi-note','A rodada diária do Gerente alimenta esta aba.'),link('Plano de ação','#plano-acao'));
    const retry=E('button','btn btn-secondary','Tentar de novo');retry.type='button';retry.onclick=carregar;x.append(retry);body.replaceChildren(x);
  };
  const lista=(decisoes)=>{
    const l=E('ul','gi-list');
    for(const a of decisoes){
      const li=E('li'),t=E('div');t.append(E('strong','',a.acao),E('p','gi-mini',String(a.motivo||'')+(a.loja?' · '+a.loja:'')));
      li.append(t,E('span','gi-pill '+(['nao_avancar','validar_dados'].includes(a.natureza)?'warn':''),labels[a.natureza]||'Revisar'));l.append(li);
    }return l;
  };
  function mostrar(g,auditoria){
    const n=g.numeros||{},d=Array.isArray(g.decisoes)?g.decisoes.filter(Boolean):[], setores=Array.isArray(g.setores)?g.setores.filter(Boolean):[];
    const origin=E('p','gi-mini','Plano de '+clock(g.em)+' (Brasília) · vendas até '+date(g.ate)+' · “—” significa sem base validada.');
    const metricas=E('div','gi-grid');metricas.setAttribute('aria-label','Números da Zion');
    for(const [k,v] of [['Faturamento',moneyOf(n.faturamento)],['Projeção',moneyOf(n.projecao)],['Meta de vendas',moneyOf(n.meta_faturamento)],['TACOS',pctOf(n.tacos)],['Lucro em R$',moneyOf(n.lucro)]]){
      const c=E('div','gi-cell');c.append(E('span','gi-mini',k),E('strong','',v));metricas.append(c);
    }
    const hoje=section('Prioridades do dia');
    hoje.append(d.length?lista(d.slice(0,4)):E('p','gi-mini gi-note','Nenhuma prioridade com a base disponível.'));
    if(d.length>4){const more=E('details');more.append(E('summary','','Ver mais '+(d.length-4)+' decisões'),lista(d.slice(4)));hoje.append(more);}
    const barreiras=section('O que trava a operação'), pend=d.filter(x=>x.natureza==='nao_avancar'||x.natureza==='validar_dados');
    barreiras.append(pend.length?lista(pend):E('p','gi-mini gi-note','Nenhuma trava apontada. Confira a cobertura antes de agir.'));
    const cobertura=section('Cobertura dos agentes'),grid=E('div','gi-grid');
    for(const f of setores){const z=statuses[f.status]||statuses.sem_base,c=E('div','gi-cell');c.append(E('b','',f.nome),E('span','gi-pill '+z[1],z[0]));grid.append(c);}
    cobertura.append(grid);
    const auditoriaBox=section('Decisões antes da execução');
    auditoriaBox.append(E('p','gi-mini','Uma proposta permitida pela política ainda não prova que a ação foi executada.'));
    if(auditoria?.error)auditoriaBox.append(E('p','gi-mini gi-note','Não foi possível carregar os registros de coordenação.'));
    else if(auditoria?.data?.length)auditoriaBox.append(lista(auditoria.data.map(x=>({acao:x.titulo,motivo:x.explicacao+' · '+clock(x.criado_em),loja:x.marketplace==='ml'?'Mercado Livre':'Shopee',natureza:x.decisao==='segurada'?'nao_avancar':'politica_ok'}))));
    else auditoriaBox.append(E('p','gi-mini gi-note','Ainda não houve proposta automática registrada pela política.'));
    body.replaceChildren(origin,metricas,hoje,barreiras,auditoriaBox,cobertura,E('p','gi-mini','No chat, experimente: “Qual é a prioridade do Gestor de IA da Zion hoje?”'));
  }
  async function carregar(){
    if(!atual())return;
    const s=E('p','gi-section','Buscando o último plano em sombra…');s.setAttribute('role','status');body.replaceChildren(s);
    try{
      const [{data,error},auditoria]=await Promise.all([
        _sb.from('glr_sync_estado').select('gestor:cursor->gestorIA')
          .eq('marketplace','sistema').eq('conta_id','cliente:11').eq('recurso','plano').maybeSingle(),
        _sb.from('glr_agente_log').select('titulo,explicacao,criado_em,decisao:dados->>decisao,marketplace:dados->>marketplace')
          .eq('origem','gestor_ia').in('conta_id',['1784778033','3295870160'])
          .order('criado_em',{ascending:false}).limit(8),
      ]);
      if(!atual())return;
      if(error){failures('Não foi possível carregar o plano.');return;}
      if(data?.gestor?.modo!=='sombra'){failures('Ainda não há plano em sombra disponível.');return;}
      mostrar(data.gestor,auditoria);
    }catch(_){if(atual())failures('Não foi possível carregar o plano.');}
  }
  carregar();
});