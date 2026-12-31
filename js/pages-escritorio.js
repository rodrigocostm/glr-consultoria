'use strict';
// Escritório interno: visualização do executor, não um novo executor.
// Nenhuma simulação local, comando ou contador inventado. A animação é função
// exclusiva de uma reserva vigente e da telemetria registrada pela rodada.
(function(){
  const AG=[
    ['ads_shopee','Ads Shopee','S',32,36,[37,32],[42,43],[45.5,56]],
    ['ads_ml','Ads Mercado Livre','M',54,32,[53,34],[44,36],[46,45]],
    ['preco','Preço e margem','%',74.5,36,[69,34],[65,46],[62,54]],
    ['promocao','Promoções','◆',26,53.5,[34,52],[40,58],[46,58]],
    ['anuncio','Anúncios','▤',82.5,53.5,[72,53],[67,60],[61,58]],
    ['estoque','Estoque e ruptura','▣',29,72.6,[36,67],[42,65],[47,60]],
    ['financeiro','Repasse','⇄',77,72.6,[70,68],[64,65],[60,61]],
    ['prevenda','Pré-venda','◉',40.5,89,[45,77],[40,67],[48,62]],
    ['expansao','Expansão de canais','≋',63,89,[61,77],[59,67],[56,62]]
  ];
  const nomes=Object.fromEntries(AG.map(([id,nome])=>[id,nome]));
  const hoje=ms=>new Date(ms-3*3600000).toISOString().slice(0,10);
  const data=v=>v?new Date(v).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}):'—';
  const pendente=a=>a.confirmacao_pendente===true||a.resultado?.confirmacao_pendente===true;
  const estadoAcao=a=>pendente(a)?'Aguardando canal':
    ({dry_run:'Simulada',executada:'Executada / registrada',escalada:'Revisão humana',pendente:'Na fila',executando:'Execução não concluída',erro:'Falhou',desfeita:'Desfeita',ciente:'Tratada',rejeitada:'Recusada',expirada:'Venceu'}[a.status]||'Registro');
  const idOk=id=>/^[1-9]\d{0,12}$/.test(String(id??''));
  const autorizado=(clientes,g,foco,inativo)=>clientes.filter(c=>idOk(c.id)&&!inativo(c)&&(!g||String(c.gestorId)===String(g.id))&&(!foco||String(c.id)===String(foco)));
  function resumo({pols=[],rodadas=[],locks=[],acoes=[],emergencia=false}, ms=Date.now()){
    const dia=hoje(ms), politicas=new Map(pols.map(p=>[String(p.cliente_id),p])), ativas=pols.filter(p=>p.ativo&&!p.kill_switch&&!emergencia),
      liberadas=new Map(ativas.map(p=>[String(p.cliente_id),p])), registros=acoes.filter(a=>politicas.has(String(a.cliente_id))&&hoje(Date.parse(a.criado_em)||0)===dia);
    const leases=locks.filter(l=>Date.parse(l.ultima_tentativa)>ms&&liberadas.has(String(l.conta_id).replace(/^cliente:/,'')));
    const setores=Object.fromEntries(AG.map(([id])=>{
      const habilitados=ativas.filter(p=>(p.agentes||[]).includes(id));
      const emAndamento=leases.flatMap(l=>{
        const cid=String(l.conta_id).replace(/^cliente:/,''), p=liberadas.get(cid), s=l.cursor?.versao===1?l.cursor.agentes?.[id]:null;
        if(!(p.agentes||[]).includes(id)||!['analisando','executando'].includes(s)||s!==l.cursor?.fase)return [];
        return [{cid,s,modo:l.cursor.modo|| (p.dry_run?'simulacao':'automatico')}];
      });
      const rr=rodadas.filter(r=>politicas.has(String(r.cliente_id))&&r.agentes?.[id]).sort((a,b)=>String(b.agentes[id].em||'').localeCompare(String(a.agentes[id].em||'')));
      const ult=rr[0], ultimo=ult?.agentes?.[id], aa=registros.filter(a=>a.agente===id);
      const n=estado=>aa.filter(a=>a.status===estado).length;
      const pendentes=aa.filter(pendente).length;
      let estado='idle',rotulo='Aguardando rodada';
      if(emergencia||!habilitados.length){rotulo=emergencia?'Emergência geral':'Sem cliente habilitado';}
      else if(emAndamento.length){estado='working';const executando=emAndamento.some(x=>x.s==='executando'&&x.modo!=='simulacao');rotulo=executando?'Executando':emAndamento.every(x=>x.modo==='simulacao')?'Analisando · simulação':'Analisando';}
      else if(pendentes){estado='review';rotulo='Aguardando canal';}
      else if(n('escalada')){estado='review';rotulo='Revisão humana';}
      else if(n('erro')||(ultimo?.ok===false&&ult?.dia===dia)){estado='error';rotulo='Falha registrada';}
      else if(n('executada')){estado='recorded';rotulo='Execução registrada';}
      else if(n('dry_run')){estado='simulated';rotulo='Simulação registrada';}
      else if(ultimo?.ok===true&&ult?.dia===dia){estado='analyzed';rotulo='Análise concluída';}
      return [id,{estado,rotulo,habilitados:habilitados.length,emAndamento,ultimo,ultimoCliente:ult?.cliente_id,acoes:aa,pendentes}];
    }));
    const tim=rodadas.filter(r=>politicas.has(String(r.cliente_id))&&r.agentes?._tim).sort((a,b)=>String(b.agentes._tim.em).localeCompare(String(a.agentes._tim.em)))[0];
    const fase=leases.some(l=>l.cursor?.fase==='coordenando')?'Coordenando':leases.some(l=>l.cursor?.fase==='executando')?'Acompanhando execução':leases.length?'Rodada em andamento':'Aguardando rodada';
    return {setores,registros,leases,tim,fase,automaticos:ativas.filter(p=>p.dry_run===false).length,simulacao:ativas.filter(p=>p.dry_run!==false).length,
      exec:registros.filter(a=>a.status==='executada'&&!pendente(a)).length,sim:registros.filter(a=>a.status==='dry_run').length,
      revisao:registros.filter(a=>a.status==='escalada').length};
  }
  if(typeof module==='object'){module.exports={AG,autorizado,resumo,estadoAcao,hoje};return}
  const SVG='http://www.w3.org/2000/svg', el=(tag,cls,txt)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(txt!=null)e.textContent=txt;return e};
  const ler=async q=>{const r=await q;if(r.error)throw r.error;return r.data||[]};
  async function carregar(ids,ms){
    if(!ids.length)return {pols:[],rodadas:[],locks:[],acoes:[],emergencia:false};
    const dia=hoje(ms), anterior=hoje(ms-86400000*2);
    const paginar=async()=>{
      const acoes=[];let truncado=false;
      for(let o=0;o<5000;o+=500){
        const xs=await ler(_sb.from('glr_acao_fila').select('id,cliente_id,agente,tipo,status,rotulo,criado_em,executado_em,confirmacao_pendente:resultado->confirmacao_pendente').in('cliente_id',ids).gte('criado_em',dia+'T00:00:00-03:00').order('id',{ascending:false}).range(o,o+499));
        acoes.push(...xs);if(xs.length<500)return {acoes,truncado};
      }truncado=true;return {acoes,truncado};
    };
    const info=async()=>{const r=await window.glrApiFetch('/api/executor',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({acao:'painel'})});if(!r.ok)throw Error('Painel indisponível');const j=await r.json();if(typeof j.emergencia!=='boolean')throw Error('Estado da emergência indisponível');return j.emergencia;};
    const [pols,rodadas,locks,{acoes,truncado},emergencia]=await Promise.all([
      ler(_sb.from('glr_cliente_politica').select('cliente_id,ativo,dry_run,kill_switch,agentes,margem_ideal_pct,margem_ideal_auto_pct,margem_minima_pct').in('cliente_id',ids)),
      ler(_sb.from('glr_executor_rodada').select('cliente_id,dia,agentes,ultima_em').in('cliente_id',ids).gte('dia',anterior).order('dia',{ascending:false})),
      ler(_sb.from('glr_sync_estado').select('conta_id,ultima_tentativa,cursor').eq('marketplace','sistema').eq('recurso','executor_ia_lock').in('conta_id',ids.map(x=>'cliente:'+x)).gt('ultima_tentativa',new Date(ms).toISOString())),
      paginar(),info()
    ]);
    return {pols,rodadas,locks,acoes,truncado,emergencia};
  }
  window.GLREscritorio={autorizado,montar(host,{clientes=[],foco='',vivo=()=>true,conversar}={}){
    if(window._portalConfig||window._glrAcessoPronto!==true||!window._glrEmailEquipe)return null;
    const root=el('section','glr-office');
    root.innerHTML=`<div class="of-heading"><div><div class="of-eyebrow">CENTRAL DE OPERAÇÕES · GLR</div><h1>Escritório dos agentes</h1><p>Veja o trabalho real dos especialistas coordenados pelo Tim.</p></div><div class="of-scope"><label>Cliente <select data-of="cliente" aria-label="Cliente do escritório"></select></label><span class="of-badge" data-of="status" role="status">Carregando…</span><button type="button" class="of-chat-launch" data-of="chat">Conversar com Tim</button></div></div>
    <div class="of-metrics"><article><small>Clientes automáticos</small><strong data-of="automaticos">—</strong><span data-of="simulacao">—</span></article><article><small>Execuções registradas</small><strong data-of="exec">—</strong><span>Registros de hoje, não lucro medido</span></article><article><small>Ações simuladas</small><strong data-of="sim">—</strong><span>Sem envio ao marketplace pelo executor</span></article><article><small>Revisão humana</small><strong data-of="revisao">—</strong><span>Registros de hoje</span></article></div>
    <div class="of-workspace"><section class="of-card of-office"><div class="of-head"><div><b>Visão da operação</b><small data-of="officeNote">9 especialistas + Tim</small></div><div class="of-tools"><button type="button" data-of="pause" aria-label="Pausar animação" title="Pausar animação">II</button><button type="button" data-of="minus" aria-label="Diminuir zoom">−</button><span data-of="zoom">100%</span><button type="button" data-of="plus" aria-label="Aumentar zoom">+</button><button type="button" data-of="expand" aria-label="Tela cheia">⤢</button></div></div>
    <div class="of-viewport" data-of="viewport"><div class="of-canvas" data-of="canvas"><div class="of-floor" data-of="floor"><img src="/img/escritorio-agentes.webp" loading="lazy" alt="Escritório panorâmico das nove áreas da GLR"><svg class="of-routes" data-of="routes" viewBox="0 0 1000 500" aria-hidden="true"></svg><div data-of="walkers" aria-hidden="true"></div><div data-of="stations"></div><button type="button" class="of-tim" data-of="tim" style="left:53.6%;top:57%"><span class="of-tim-icon">T</span><span><b>Tim</b><small data-of="timStatus">Coordenador</small></span></button></div></div></div>
    <div class="of-legend"><span><i class="working"></i> Trabalho em andamento</span><span><i class="recorded"></i> Registro de execução</span><span><i class="simulated"></i> Simulação / análise</span><span><i class="review"></i> Revisão / confirmação</span><span><i class="idle"></i> Aguardando</span><small>Arraste para navegar · toque nas estações</small></div></section>
    <aside class="of-card of-side"><div class="of-head"><div><b data-of="sideName">Tim</b><small data-of="sideLabel">Coordenação e atividade</small></div><button type="button" class="of-link" data-of="back" hidden>Voltar</button></div><div class="of-detail" data-of="detail"><p>Consultando a operação…</p></div><div class="of-composer"><button type="button" class="of-link" data-of="panel">Abrir painel de comando ↗</button></div></aside></div>
    <div class="of-bottom"><b>Dados do executor</b><span data-of="latest">Carregando…</span><button type="button" data-of="refresh">Atualizar agora</button></div>`;
    host.replaceChildren(root);
    const $=id=>root.querySelector('[data-of="'+id+'"]'), so=$('cliente'), viewport=$('viewport'), canvas=$('canvas'), floor=$('floor');
    const permitido=new Map(clientes.map(c=>[String(c.id),c.nome]));
    if(!foco){const op=el('option',null,'Todos os clientes');op.value='';so.append(op)}
    for(const c of clientes.slice().sort((a,b)=>String(a.nome).localeCompare(String(b.nome),'pt-BR'))){const op=el('option',null,c.nome);op.value=String(c.id);so.append(op)}
    if(foco&&permitido.has(String(foco)))so.value=String(foco);
    if(!clientes.length){let op=el('option',null,'Nenhum cliente neste recorte');op.value='';so.replaceChildren(op);so.disabled=true}
    let selecionado=null,zoom=1,pausado=false,dados=null,visivel=false,timer=0,seq=0,ocupado=false,frame=0,ultimo=0,drag=null;
    const setores=new Map(), moves=new Map();
    function caminho(a){const [,, ,,,from,via,to]=a;return 'M '+from[0]*10+' '+from[1]*5+' Q '+via[0]*10+' '+via[1]*5+' '+to[0]*10+' '+to[1]*5}
    function avatar(a){const w=el('div','of-walker');w.innerHTML='<svg viewBox="0 0 24 38" xmlns="http://www.w3.org/2000/svg"><ellipse cx="12" cy="35" rx="9" ry="2.7" fill="#1b35634d"/><g class="of-legs" stroke="#22334e" stroke-width="4.5" stroke-linecap="round"><path d="M10 21L8 32"/><path d="M14 21L17 32"/></g><g class="of-body"><path d="M7 13Q12 10 17 13L19 22Q12 26 5 22Z" fill="#173c73"/><path d="M7 14L3 21M17 14L21 21" stroke="#2a4f84" stroke-width="3.2" stroke-linecap="round"/><path d="M10 12L12 17L14 12" fill="#f1f4ff"/><circle cx="12" cy="7" r="4.9" fill="#c99d80"/><path d="M7 7Q6 1 12 1Q18 1 17 7L15 5Q10 6 9 4Z" fill="#26313b"/></g></svg>';
      w.append(el('span','of-walker-badge',a[2]));$('walkers').append(w);return w}
    for(const a of AG){
      const [id,nome,ic,x,y]=a,p=document.createElementNS(SVG,'path');p.setAttribute('d',caminho(a));p.classList.add('of-base');$('routes').append(p);
      const pulse=p.cloneNode();pulse.classList.replace('of-base','of-pulse');pulse.style.visibility='hidden';$('routes').append(pulse);
      const station=el('button','of-station');station.type='button';station.style.left=x+'%';station.style.top=y+'%';station.dataset.state='idle';station.setAttribute('aria-label',nome+' — ver detalhes');
      const tx=el('span');tx.append(el('b',null,nome),el('small','of-state','Carregando…'));station.append(el('strong',null,ic),tx,el('i','of-dot'));$('stations').append(station);
      station.onclick=()=>{selecionado=id;pintarDetalhe();if(window.innerWidth<1050)root.querySelector('.of-side').scrollIntoView({block:'nearest',behavior:'smooth'})};setores.set(id,{a,station,pulse});
    }
    function estaVivo(){return visivel&&root.isConnected&&!host.hidden&&vivo()&&!window._portalConfig&&window._glrAcessoPronto===true}
    function pararMovimentos(){for(const m of moves.values())m.w.remove();moves.clear();if(frame)cancelAnimationFrame(frame);frame=0;for(const x of setores.values())x.pulse.style.visibility='hidden'}
    function desenhar(t){
      frame=0;if(!estaVivo()||!moves.size)return;
      if(document.hidden||pausado)return;
      const dt=ultimo?Math.min(100,t-ultimo):0;ultimo=t;
      for(const m of moves.values()){
        m.t=(m.t+dt)%8500;const z=m.t<4000?m.t/4000:m.t<4500?1:(8500-m.t)/4000;
        const [,,,,,from,via,to]=m.a;const coord=i=>(1-z)**2*from[i]+2*(1-z)*z*via[i]+z*z*to[i];
        m.w.style.left=coord(0)+'%';m.w.style.top=coord(1)+'%';
      }
      frame=requestAnimationFrame(desenhar);
    }
    function movimentar(id,on){const x=setores.get(id);x.pulse.style.visibility=on?'visible':'hidden';if(on&&!moves.has(id)){moves.set(id,{a:x.a,w:avatar(x.a),t:0})}else if(!on&&moves.has(id)){moves.get(id).w.remove();moves.delete(id)}if(moves.size&&!frame&&!pausado&&!document.hidden&&!matchMedia('(prefers-reduced-motion: reduce)').matches){ultimo=0;frame=requestAnimationFrame(desenhar)}}
    function pintarVazio(msg){
      dados=null;pararMovimentos();for(const x of setores.values()){x.station.dataset.state='idle';x.station.querySelector('.of-state').textContent='Sem dados'}
      for(const k of ['automaticos','exec','sim','revisao','simulacao'])$(k).textContent='—';$('timStatus').textContent='Sem dados';$('tim').dataset.state='idle';$('officeNote').textContent='9 especialistas + Tim';$('latest').textContent=msg;$('status').textContent=msg;pintarDetalhe();
    }
    function linha(label,value){const d=el('div','of-detail-stat');d.append(el('small',null,label),el('b',null,value));return d}
    function pintarDetalhe(){
      const d=$('detail');d.replaceChildren();const m=dados?.info, nome=selecionado?nomes[selecionado]:'Tim';
      $('back').hidden=!selecionado;$('sideName').textContent=nome;$('sideLabel').textContent=selecionado?'Especialista':'Coordenação e atividade';
      for(const [id,x] of setores)x.station.classList.toggle('selected',id===selecionado);
      if(!m){d.append(el('p',null,'Aguardando dados do executor. Nada está sendo simulado nesta tela.'));return}
      const nn=id=>permitido.get(String(id))||'Cliente';const p=dados.raw.pols.find(x=>String(x.cliente_id)===so.value);
      if(p)d.append(linha('Margem ideal configurada',p.margem_ideal_pct!=null?p.margem_ideal_pct+'%':p.margem_ideal_auto_pct!=null?Math.max(Number(p.margem_ideal_auto_pct),Number(p.margem_minima_pct??8))+'% (automática)':'Não configurada'));
      if(selecionado){
        const x=m.setores[selecionado], u=x.ultimo;d.append(linha('Estado',x.rotulo),linha('Clientes habilitados',String(x.habilitados)));
        if(x.emAndamento.length)d.append(linha('Trabalhando em',x.emAndamento.map(a=>nn(a.cid)+(a.modo==='simulacao'?' (simulação)':'')).join(' · ')));
        if(u){d.append(linha('Última análise',nn(x.ultimoCliente)+' · '+data(u.em)));if(u.ia?.diagnostico)d.append(linha('Diagnóstico de '+(u.ia.modelo||'Claude'),u.ia.diagnostico));if(u.nota)d.append(linha('Observação',u.nota));if(u.execucoes)d.append(linha('Última rodada',`${u.execucoes.registradas||0} registradas · ${u.execucoes.confirmadas||0} confirmadas por releitura · ${u.execucoes.pendentes||0} aguardando · ${u.execucoes.bloqueadas||0} bloqueadas`));}
      }else{
        d.append(linha('Coordenação',dados.raw.emergencia?'Emergência ligada':m.fase),linha('Clientes com rodada em andamento',String(m.leases.length)));
        if(m.tim){const u=m.tim.agentes._tim;d.append(linha('Última coordenação',nn(m.tim.cliente_id)+' · '+data(u.em)));if(u.diagnostico)d.append(linha(u.modelo||'Diagnóstico do Tim',u.diagnostico));}
      }
      const acoes=(selecionado?m.setores[selecionado].acoes:m.registros).slice(0,5);
      d.append(el('h3',null,'Registros de hoje'));
      if(!acoes.length)d.append(el('p',null,'Nenhuma ação registrada neste recorte hoje.'));
      for(const a of acoes){
        const x=el('article','of-event');x.append(el('small',null,estadoAcao(a)+' · '+data(a.criado_em)),el('b',null,a.rotulo||a.tipo||'Ação'),el('span',null,nn(a.cliente_id)+' · '+(nomes[a.agente]||a.agente)));
        d.append(x)
      }
    }
    function pintar(raw){
      const info=resumo(raw);dados={raw,info};
      for(const k of ['automaticos','exec','sim','revisao'])$(k).textContent=(raw.truncado&&k!=='automaticos'?'≥ ':'')+info[k];
      $('simulacao').textContent=info.simulacao+' cliente(s) em simulação';
      $('status').textContent=raw.emergencia?'Emergência ligada':'Atualizado às '+new Date().toLocaleTimeString('pt-BR',{timeZone:'America/Sao_Paulo',hour:'2-digit',minute:'2-digit'});
      $('timStatus').textContent=raw.emergencia?'Emergência':info.fase;
      $('tim').dataset.state=info.leases.length&&!raw.emergencia?'working':'idle';
      let ativos=0;
      for(const [id,x] of setores){const s=info.setores[id];x.station.dataset.state=s.estado;x.station.querySelector('.of-state').textContent=s.rotulo;const on=s.estado==='working';movimentar(id,on);ativos+=Number(on)}
      $('officeNote').textContent=ativos?ativos+' setor(es) em atividade · '+info.leases.length+' cliente(s)':'9 especialistas + Tim · sem atividade em andamento observada';
      $('latest').textContent=raw.truncado?'Mostrando os 5.000 registros mais recentes; totais parciais.':'Leitura do executor a cada 20s enquanto a tela estiver aberta. Execução registrada não significa lucro medido.';
      pintarDetalhe();
    }
    async function atualizar(){
      if(!estaVivo()||ocupado||document.hidden)return;
      const n=++seq, alvo=so.value, ids=alvo?(permitido.has(alvo)?[alvo]:[]):[...permitido.keys()];
      ocupado=true;$('refresh').disabled=true;
      try{const raw=await carregar(ids,Date.now());if(n===seq&&estaVivo()&&so.value===alvo)pintar(raw)}
      catch(e){if(n===seq&&estaVivo())pintarVazio('Não foi possível atualizar. Tente novamente.')}
      finally{if(n===seq){ocupado=false;$('refresh').disabled=false}}
    }
    function agendar(){clearTimeout(timer);if(!estaVivo())return;timer=setTimeout(()=>{if(!estaVivo()){visivel=false;pararMovimentos();dados=null;return}atualizar();agendar()},20000)}
    function ativar(){if(!root.isConnected)return;if(!visivel){visivel=true;pintarVazio('Carregando operação…');atualizar()}else if(!dados&&!ocupado)atualizar();agendar();requestAnimationFrame(()=>{setZoom(zoom,false);if(window.innerWidth<640&&!viewport.scrollLeft)viewport.scrollLeft=(viewport.scrollWidth-viewport.clientWidth)/2})}
    function suspender(){visivel=false;clearTimeout(timer);seq++;ocupado=false;$('refresh').disabled=false;pintarVazio('Aguardando atualização…');root.querySelector('.of-office').classList.remove('expanded')}
    function setZoom(next,centro=true){const r=(viewport.scrollLeft+viewport.clientWidth/2)/(canvas.offsetWidth||1);zoom=Math.max(.45,Math.min(1.8,next));canvas.style.width=Math.max(viewport.clientWidth,900)*zoom+'px';$('zoom').textContent=Math.round(zoom*100)+'%';if(centro)viewport.scrollLeft=Math.max(0,canvas.offsetWidth*r-viewport.clientWidth/2)}
    so.onchange=()=>{seq++;ocupado=false;pintarVazio('Carregando cliente…');atualizar()};
    $('refresh').onclick=atualizar;$('back').onclick=$('tim').onclick=()=>{selecionado=null;pintarDetalhe()};
    $('chat').onclick=()=>{if(estaVivo())conversar?.(so.value)};
    $('panel').onclick=()=>{if(estaVivo())Router.navigate('painel-agentes',so.value?{cliente:so.value}:{})};
    $('minus').onclick=()=>setZoom(zoom-.15);$('plus').onclick=()=>setZoom(zoom+.15);
    $('pause').onclick=()=>{pausado=!pausado;floor.classList.toggle('paused',pausado);$('pause').textContent=pausado?'▶':'II';$('pause').setAttribute('aria-label',pausado?'Retomar animação':'Pausar animação');if(!pausado&&moves.size&&!frame&&!matchMedia('(prefers-reduced-motion: reduce)').matches){ultimo=0;frame=requestAnimationFrame(desenhar)}};
    $('expand').onclick=()=>{const card=root.querySelector('.of-office'),on=card.classList.toggle('expanded');$('expand').setAttribute('aria-label',on?'Sair da tela cheia':'Tela cheia');requestAnimationFrame(()=>setZoom(1,false))};
    root.onkeydown=e=>{if(e.key==='Escape'&&root.querySelector('.of-office.expanded'))$('expand').click()};
    viewport.onpointerdown=e=>{if(e.pointerType!=='mouse'||e.target.closest('button'))return;drag={x:e.clientX,y:e.clientY,l:viewport.scrollLeft,t:viewport.scrollTop};viewport.setPointerCapture(e.pointerId);viewport.classList.add('dragging')};
    viewport.onpointermove=e=>{if(drag){viewport.scrollLeft=drag.l-e.clientX+drag.x;viewport.scrollTop=drag.t-e.clientY+drag.y}};
    viewport.onpointerup=viewport.onpointercancel=()=>{drag=null;viewport.classList.remove('dragging')};
    return {ativar,suspender};
  }};
})();
