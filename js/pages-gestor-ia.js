// O dashboard monta o executor e os recibos já existentes sem ampliar permissões.
window.GLRTimOperacao = { montar(executor, resultados, vigente) {
  const permitido = () => window._glrAcessoPronto === true && !window._portalConfig;
  const atual = () => permitido() && Router.currentPage === 'dashboard' &&
    executor.isConnected && resultados.isConnected && vigente();
  if(!atual())return;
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
  style.textContent+='.gi-lead{border-left:4px solid var(--border);padding:14px 16px}.gi-lead[data-modo="avisa"]{border-left-color:#b67a14}.gi-lead h2{font-size:clamp(1.25rem,5vw,1.7rem)}.gi-run-line{font-weight:700}.gi-wrap .gi-note+.gi-head-actions{margin-top:12px}.gi-cell strong.gi-missing{font-size:.91rem;font-weight:650}.gi-source{margin-top:4px;color:var(--text-secondary);font-size:.78rem}.gi-followup{display:grid;gap:5px;margin-top:12px;padding-top:10px;border-top:1px solid var(--border)}';
  const body=E('div','gi-wrap'), placarBody=E('div','gi-wrap');
  style.textContent+='.tim-pane .gi-wrap{max-width:none;padding:0}.tim-pane .gi-wrap>.gi-section:first-child{margin-top:0}';
  executor.replaceChildren(style,body);resultados.replaceChildren(placarBody);
  const section=t=>{const x=E('section','gi-section');x.append(E('h2','',t));return x;};
  const failures=msg=>{
    const x=section(msg);x.append(E('p','gi-mini gi-note','A rodada diária do Gerente alimenta esta área.'),link('Plano de ação','#plano-acao'));
    const retry=E('button','btn btn-secondary','Tentar de novo');retry.type='button';retry.onclick=carregar;x.append(retry);body.replaceChildren(x);
    const resultado=section('Resultados indisponíveis'),b=E('button','btn btn-secondary','Tentar de novo');
    b.type='button';b.onclick=carregar;resultado.append(b);placarBody.replaceChildren(resultado);
  };
  const lista=(decisoes)=>{
    const l=E('ul','gi-list');
    for(const a of decisoes){
      const li=E('li'),t=E('div');t.append(E('strong','',a.acao),E('p','gi-mini',String(a.motivo||'')+(a.loja?' · '+a.loja:'')));
      li.append(t,E('span','gi-pill '+(['nao_avancar','validar_dados'].includes(a.natureza)?'warn':''),labels[a.natureza]||'Revisar'));l.append(li);
    }return l;
  };
  function execucaoBox(exec){
    const x=section('Histórico de alterações em Ads Shopee');
    if(exec?.error){x.append(E('p','gi-mini gi-note','Não consegui ler as execuções registradas.'));return x;}
    const rows=Array.isArray(exec?.data)?exec.data:[];
    if(!rows.length){x.append(E('p','gi-mini gi-note','Nenhuma execução autônoma registrada na Shopee para mostrar. Propostas não entram aqui.'));return x;}
    const renderValue=(campo,v)=>campo==='status'?({ongoing:'Ativa',paused:'Pausada'}[v]||v||'—'):campo==='orcamento'?moneyPreciso(v):Number.isFinite(Number(v))&&v!==null&&v!==''?pct.format(v)+'×':'—';
    const moneyPreciso=v=>Number.isFinite(Number(v))&&v!==null&&v!==''?new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(Number(v))+'/dia':'—';
    const card=row=>{
      const box=E('div','gi-section'), badge=E('span','gi-pill');box.append(badge,E('h3','',row.titulo),E('p','gi-mini','Agente Ads Shopee · '+clock(row.criado_em)+' (Brasília)'));
      const campo=row.budget_para!=null?'orcamento':row.roas_para!=null?'roas':row.confirmacao?.campo||'status';
      const antes=campo==='orcamento'?row.budget_de:campo==='roas'?row.roas_de:null;
      const depois=campo==='orcamento'?row.budget_para:campo==='roas'?row.roas_para:row.confirmacao?.esperado;
      if(antes!=null&&depois!=null)box.append(E('p','gi-note',renderValue(campo,antes)+' → '+renderValue(campo,depois)));
      const sel=E('p','gi-note');sel.setAttribute('role','status');
      const proof=c=>{
        badge.className='gi-pill '+(c?.estado==='confirmado'?'ok':'warn');
        badge.textContent=c?.estado==='confirmado'?'Confirmada na Shopee':c?.estado==='diferente'?'Valor atual diferente':'Registro sem confirmação da Shopee';
        if(c?.estado==='confirmado')sel.textContent='Shopee confirmou '+renderValue(c.campo,c.observado)+' em '+clock(c.em)+' (Brasília).';
        else if(c?.estado==='diferente')sel.textContent='A Shopee mostra '+renderValue(c.campo,c.observado)+' em '+clock(c.em)+', diferente do registro. Pode ter havido outro ajuste depois.';
        else sel.textContent='Registrado pelo agente; sem confirmação independente da Shopee.';
      };
      proof(row.confirmacao);box.append(sel);
      const med=row.medicao||{};
      const impacto=med.veredito==='melhorou'?'Melhorou':med.veredito==='piorou'?'Piorou':med.veredito==='neutro'?'Sem mudança relevante':null;
      box.append(E('p','gi-mini gi-note',impacto?'Desempenho observado: '+impacto+(med.resumo?' · '+med.resumo:'')+'. Não prova ganho causado pela ação.':'Impacto em vendas e lucro: ainda sem medição válida.'));
      if(typeof window.glrApiFetch==='function'){
        const verificar=E('button','btn btn-secondary','Conferir agora na Shopee');verificar.type='button';
        verificar.onclick=async()=>{if(!atual())return;verificar.disabled=true;sel.textContent='Consultando a Shopee…';
          try{const r=await window.glrApiFetch('/api/agente-cron?rodada=gestor-ia-conferir&registro='+encodeURIComponent(row.id));const a=await r.json();if(atual())proof(r.ok?a.confirmacao:null);}
          catch(_){if(atual())proof(null);}finally{verificar.disabled=false;}};
        box.append(verificar);
      }
      return box;
    };
    x.append(card(rows[0]));
    if(rows.length>1){const more=E('details');more.append(E('summary','','Ver outras execuções registradas'));for(const r of rows.slice(1))more.append(card(r));x.append(more);}
    return x;
  }
  function comando(info,revisao,n){
    const modo=info?.modo, manual=info?.rodada;
    const antiga=revisao?.data;
    const x=section(modo==='corte_limitado'?'Ads Shopee: cortes automáticos limitados':modo==='avisa'?'Ads Shopee está no modo Só avisa':modo==='executa'?'Ads Shopee pode agir dentro das regras':'Execução de Ads Shopee não verificada');
    x.classList.add('gi-lead');x.dataset.modo=modo||'';
    const p=E('p','gi-mini gi-note',modo==='corte_limitado'?'Corta até 15% do orçamento, com custo e desempenho validados. Uma campanha por dia, intervalo mínimo de 3 dias na mesma campanha, confirmação na Shopee.':modo==='avisa'?'O agente analisa campanhas e gera alertas. Neste modo, ele não altera campanhas.':modo==='executa'?'O agente só altera campanhas se as regras de lucro e de Ads permitirem.':'O modo atual não pôde ser consultado. Nenhuma rodada pode ser iniciada por aqui agora.');
    const usarManual=manual?.estado==='concluida'&&(!antiga||Date.parse(manual.fim)>Date.parse(antiga.criado_em));
    const ultima=usarManual?{...manual,em:manual.fim}:antiga?{...antiga,em:antiga.criado_em}:null;
    const count=v=>Number.isInteger(v)&&v>=0?v:null;
    const campanha=count(ultima?.campanhas), acao=count(ultima?.decisoes), alerta=count(ultima?.alertas);
    const fatos=[campanha==null?null:campanha+' '+(campanha===1?'campanha analisada':'campanhas analisadas'),acao==null?null:acao===0?'nenhuma ação automática':acao+' '+(acao===1?'ação registrada':'ações registradas'),alerta==null?null:alerta+' '+(alerta===1?'alerta gerado':'alertas gerados')].filter(Boolean);
    const line=E('p','gi-note gi-run-line',ultima&&fatos.length?fatos.join(' · '):revisao?.error?'Não consegui ler a última revisão.':'Nenhuma revisão concluída encontrada.');
    const rodando=manual?.estado==='rodando', falhou=['falhou','interrompida'].includes(manual?.estado);
    const status=E('p','gi-mini gi-note',rodando?'Rodada em andamento desde '+clock(manual.inicio)+'.':falhou?'A rodada mais recente não terminou. Confira o histórico antes de repetir.':'');
    status.setAttribute('role','status');
    x.append(p,line);
    if(ultima&&fatos.length)x.append(E('p','gi-source','Última revisão completa: '+clock(ultima.em)+' (Brasília)'+(Number.isFinite(ultima.tacos_conta)?' · TACOS Shopee da revisão: '+pctOf(ultima.tacos_conta):'')));
    x.append(status);
    const next=E('div','gi-followup');
    next.append(E('strong','','O que falta para medir resultado'),E('p','gi-mini',Number.isFinite(n.lucro)?'Acompanhar o lucro depois de Ads e conferir na Shopee as alterações registradas.':'Validar o lucro depois de Ads, com os custos dos produtos completos. Sem isso, não dá para afirmar que a operação ficou melhor.'));
    x.append(next);

    const b=E('button','btn btn-primary','Rodar agora · Zion Shopee');b.type='button';b.disabled=(!['corte_limitado','avisa','executa'].includes(modo))||rodando;
    b.onclick=async()=>{
      if(!atual()||b.disabled)return;
      if(!window.confirm('Rodar só a Zion Shopee? No modo de cortes limitados, pode reduzir o orçamento de uma campanha elegível. Não aumenta verba, pausa ou muda ROAS.'))return;
      b.disabled=true;status.textContent='Rodando a Zion Shopee. Nenhuma outra loja foi disparada.';
      try{
        const r=await window.glrApiFetch('/api/agente-cron?rodada=gestor-ia-comando',{method:'POST'});
        const j=await r.json(), z=j.resultado;
        if(!atual())return;
        if(!r.ok||!j.ok||!z){status.textContent=z?.skip||z?.erro||j.error||'Não confirmei a rodada. Atualize e confira antes de repetir.';return;}
        await carregar();
      }catch(_){if(atual())status.textContent='Não confirmei a rodada. Atualize e confira antes de repetir.';}
    };
    const atualizar=E('button','btn btn-secondary','Atualizar estado');atualizar.type='button';atualizar.onclick=carregar;
    const botoes=E('div','gi-head-actions');botoes.append(b,atualizar);
    x.append(botoes);return x;
  }
  function entregasBox(ent){
    const x=section('Entregas para revisar');
    const ts=Array.isArray(ent?.tabelas)?ent.tabelas:[];
    if(!ts.length){x.append(E('p','gi-mini gi-note','A próxima leitura válida prepara as entregas de Estoque e Custos. Não é uma lista de alertas.'));return x;}
    x.append(E('p','gi-mini gi-note','O agente já cruzou e ordenou os itens. O gestor confere o arquivo pronto; nada foi enviado à loja nem alterado no financeiro.'));
    const csvCell=v=>{let t=String(v??'');if(/^[=+@\u0009\u000d\u000a-]/.test(t)&&typeof v!=='number')t="'"+t;return '"'+t.replace(/"/g,'""')+'"';};
    for(const t of ts){
      for(const tipo of ['estoque','custos']){
        const out=t[tipo], linhas=Array.isArray(out?.linhas)?out.linhas:[];
        const titulo=tipo==='estoque'?'Fila de reposição':'Produtos com venda e sem custo';
        const part=E('details','gi-section');
        part.append(E('summary','',t.canal+' · '+titulo+' ('+(out?.total??'—')+')'),E('p','gi-mini gi-note',t.itens_lidos+' anúncios lidos em '+clock(t.em)+' (Brasília).'));
        if(!linhas.length){part.append(E('p','gi-mini gi-note','Nenhum item nessa categoria na leitura disponível.'));x.append(part);continue;}
        const campos=tipo==='estoque'?[['Referência','ref'],['Produto','produto'],['Estoque','estoque'],['Giro por dia','giro'],['Dias de estoque','dias'],['Situação','situacao']]:[['Referência','ref'],['Produto','produto'],['Giro por dia','giro']];
        const lista=E('ul','gi-list');
        for(const r of linhas.slice(0,6)){const li=E('li'),t=E('div');t.append(E('strong','',r.produto),E('p','gi-mini',r.ref+' · '+(tipo==='estoque'?r.situacao+' · '+r.estoque+' em estoque':'giro diário: '+r.giro)));li.append(t);lista.append(li);}
        part.append(lista);
        const btn=E('button','btn btn-secondary','Baixar lista ('+linhas.length+' itens)');btn.type='button';
        btn.onclick=()=>{if(!atual())return;const data=[campos.map(([k])=>csvCell(k)).join(';'),...linhas.map(r=>campos.map(([,k])=>csvCell(r[k])).join(';'))].join('\r\n');
          const url=URL.createObjectURL(new Blob(['\ufeff',data],{type:'text/csv;charset=utf-8'}));const a=E('a');
          a.href=url;a.download='zion-'+tipo+'-'+(t.canal==='Shopee'?'shopee':'ml')+'.csv';part.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
        };
        part.append(btn);x.append(part);
      }
    }
    if(ent.canais_pendentes?.length)x.append(E('p','gi-mini gi-note','Sem base recente para entregas em: '+ent.canais_pendentes.map(c=>c==='ml'?'Mercado Livre':'Shopee').join(', ')+'.'));
    return x;
  }
  function mostrar(g,auditoria,exec,info,revisao,met={}){
    const n=g.numeros||{},d=Array.isArray(g.decisoes)?g.decisoes.filter(Boolean):[], setores=Array.isArray(g.setores)?g.setores.filter(Boolean):[];
    const origin=E('p','gi-mini gi-note',g.em?'Plano de '+clock(g.em)+' (Brasília) · vendas até '+date(g.ate)+'.':'Plano operacional ainda indisponível. A revisão de Ads aparece quando há registro.');
    const placar=section('Números da Zion');
    const metricas=E('div','gi-grid');metricas.setAttribute('aria-label','Números da Zion');
    const motivos={'Faturamento':'Sem vendas consolidadas no plano','Projeção':'Sem base de vendas validada','Meta de vendas':'Não cadastrada no plano','TACOS':'Sem dados consolidados de Ads','Lucro em R$':'Sem medição validada após Ads'};
    // O Gestor IA só preenche faturamento/projeção/TACOS com cobertura completa de todos os
    // canais no dia. Sem isso, mostra o número do plano do Gerente (mesma base do Dashboard),
    // marcado como tal, em vez de "sem dados" (16/12/2026: Zion com R$ 159 mil no plano).
    met=met&&typeof met==='object'?met:{};
    const doPlano=(v,alt)=>Number.isFinite(v)?[v,false]:Number.isFinite(alt)?[alt,true]:[null,false];
    const linhas=[['Faturamento',doPlano(n.faturamento,met.faturamento),moneyOf],['Projeção',doPlano(n.projecao,met.projecao),moneyOf],['Meta de vendas',doPlano(n.meta_faturamento,met.meta),moneyOf],['TACOS',doPlano(n.tacos,met.tacos),pctOf],['Lucro em R$',doPlano(n.lucro,null),moneyOf]];
    for(const [k,[valor,plano],fmt] of linhas){
      const v=fmt(valor),c=E('div','gi-cell');c.append(E('span','gi-mini',k),E('strong',v==='—'?'gi-missing':'',v==='—'?motivos[k]:v));
      if(k==='Projeção'&&Number.isFinite(met.pctMeta)&&v!=='—')c.append(E('span','gi-source',pctOf(met.pctMeta)+' da meta'));
      else if(k==='TACOS'&&v!=='—'&&Number.isFinite(met.tetoTacos))c.append(E('span','gi-source','teto '+pctOf(met.tetoTacos)));
      if(plano)c.append(E('span','gi-source','pelo plano do Gerente'));
      c.dataset.estado=v==='—'?'vazio':'ok';metricas.append(c);
    }
    placar.append(metricas,origin);
    const ciclo=section('Ciclo da operação');
    const recibo=g.cotacao_variacoes;
    const lotes=Array.isArray((info?.entregas||g.entregas)?.tabelas)?(info?.entregas||g.entregas).tabelas:[];
    const pendEst=lotes.reduce((n,t)=>n+(t?.estoque?.total||0),0);
    const pendCus=lotes.reduce((n,t)=>n+(t?.custos?.total||0),0);
    const textos=[];
    if(lotes.length)textos.push(['Estoque',pendEst+' itens na fila de reposição. Alterações de saldo dependem de revisão humana.']);
    if(lotes.length)textos.push(['Custos',pendCus+' anúncios com venda e sem custo. Lista preparada, sem inventar valores.']);
    const rr=info?.rodada;
    if(rr?.estado==='concluida'&&rr.decisoes!=null)textos.push(['Ads Shopee',rr.decisoes+' ações registradas na última rodada. Confira abaixo o que a Shopee confirmou.']);
    if(recibo){
      const estados={sem_candidata:'Não havia promoção própria elegível do Mercado Livre para conferir nessa leitura.',cotacao_indisponivel:'Não foi possível obter uma cotação completa da plataforma.',dados_incompletos:'Nem todas as variações têm dados completos.',margem_insuficiente:'Há variação abaixo de 8%.',margens_conferidas:'Na cotação das variações, todas atingiram 8%. Não é comprovante de venda e nada foi publicado.'};
      textos.push(['Preço e promoção',recibo.total!=null?recibo.atingem+' de '+recibo.total+' variações bateram o piso. '+estados[recibo.estado]:estados[recibo.estado]]);
    }
    if(!textos.length)ciclo.append(E('p','gi-mini gi-note','O próximo ciclo mostrará apenas resultados registrados e entregas prontas.'));
    else{
      const lista=E('ul','gi-list');
      for(const [k,v] of textos){const li=E('li'),a=E('div');a.append(E('strong','',k),E('p','gi-mini',v));li.append(a);lista.append(li);}
      ciclo.append(lista);
    }
    const politica=section('Preço e promoção');
    const faixa=info?.preco_promocao;
    politica.append(E('p','gi-mini gi-note',Number.isFinite(faixa?.piso)?'Piso: '+pctOf(faixa.piso)+' antes de Ads, por produto ou variação. Publicação automática bloqueada até confirmar custo, taxas, frete e impostos no preço proposto.':'Regra de preço e promoção indisponível.'));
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
    const detalhes=E('details','gi-section');detalhes.append(E('summary','','Ver plano, bloqueios e cobertura'),hoje,barreiras,auditoriaBox,cobertura);
    body.replaceChildren(comando(info,revisao,n),politica,detalhes);
    const atualizar=E('button','btn btn-secondary','Atualizar resultados');
    atualizar.type='button';atualizar.onclick=carregar;
    placarBody.replaceChildren(atualizar,placar,execucaoBox(exec),ciclo,entregasBox(info?.entregas||g.entregas));
  }
  async function carregar(){
    if(!atual())return;
    const s=E('p','gi-section','Carregando a operação da Zion…');s.setAttribute('role','status');body.replaceChildren(s);placarBody.replaceChildren(s.cloneNode(true));
    try{
      const [{data},auditoria,exec,info,revisao]=await Promise.all([
        _sb.from('glr_sync_estado').select('gestor:cursor->gestorIA,metricas:cursor->metricas')
          .eq('marketplace','sistema').eq('conta_id','cliente:11').eq('recurso','plano').maybeSingle(),
        _sb.from('glr_agente_log').select('titulo,explicacao,criado_em,decisao:dados->>decisao,marketplace:dados->>marketplace')
          .eq('origem','gestor_ia').in('conta_id',['1784778033','3295870160'])
          .order('criado_em',{ascending:false}).limit(8),
        _sb.from('glr_agente_log').select('id,titulo,criado_em,budget_de:dados->budget_de,budget_para:dados->budget_para,roas_de:dados->roas_de,roas_para:dados->roas_para,confirmacao:dados->confirmacao_execucao,medicao:dados->medicao')
          .eq('conta_id','1784778033').eq('origem','cron').eq('tipo','decisao').eq('resultado','executado')
          .order('criado_em',{ascending:false}).limit(5),
        typeof window.glrApiFetch==='function' ? window.glrApiFetch('/api/agente-cron?rodada=gestor-ia-comando').then(r=>r.ok?r.json():null).catch(()=>null) : Promise.resolve(null),
        _sb.from('glr_agente_log').select('criado_em,campanhas:dados->campanhas,decisoes:dados->decisoes,alertas:dados->alertas,tacos_conta:dados->tacos_conta')
          .eq('conta_id','1784778033').eq('origem','cron').eq('tipo','sistema').eq('resultado','executado')
          .like('titulo','Revisão diária concluída%').order('criado_em',{ascending:false}).limit(1).maybeSingle(),
      ]);
      if(!atual())return;
      mostrar(data?.gestor?.modo==='sombra'?data.gestor:{},auditoria,exec,info,revisao,data?.metricas);
    }catch(_){if(atual())failures('Não foi possível carregar o plano.');}
  }
  carregar();
}};