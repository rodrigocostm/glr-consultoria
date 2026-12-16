'use strict';
(function(){
 const norm=t=>String(t??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLowerCase();
 const idOk=v=>/^[1-9]\d{0,12}$/.test(String(v??''));
 function gestor(email,lista=[]){
  email=String(email||'').trim().toLowerCase();if(!email)return null;
  const achou=lista.filter(g=>idOk(g?.id)&&[g.email,g.loginEmail].some(e=>String(e||'').trim().toLowerCase()===email));return achou.length===1?achou[0]:null;
 }
 const frentes=[
 ['catalogo','Catálogo e anúncios',/anunci|catalog|sku|produto.{0,11}(novo|pesado)|foto|decoracao|variac/,'copiar-anuncios'],
 ['vendas','Vendas e projeções',/projec|fat[u]?r|relatorio|queda|recuper|desempenho|meta|venda/,'plano-acao'],
 ['logistica','Logística, fiscal e estoque',/estoque|\bfull|etiquet|frete|coleta|\bncm\b|\bnf[s]?\b|nota fiscal|pedido|prazo|exped/,'estoque-margem'],
 ['preco','Preço, custos e promoções',/precific|preco|custo|promoc|desconto|cupom|relamp/,'promocoes'],
 ['ads','Ads',/\bads\b|roas|tacos|campanha|gmv max/,'agente'],
 ['suporte','Contas, integrações e suporte',/chamado|conta|whatsapp|atend|reput|acesso|integrac|vincul|cnpj|conect/,'atendimento'],
 ['equipe','Equipe e reuniões',/./,'tarefas']
 ];
 const prioridade=['preco','ads','logistica','catalogo','vendas','suporte','equipe'];
 function tipo(t){return prioridade.find(k=>frentes.find(x=>x[0]===k)[2].test(norm(t)))||'equipe'}
 function recorte(g,clientes,tarefas,inativo){
   if(!g)return {clientes:[],tarefas:[]};
   const cs=clientes.filter(c=>idOk(c?.id)&&String(c.gestorId)===String(g.id)&&!inativo(c));
   const ids=new Set(cs.map(c=>String(c.id))), nomes=new Set(cs.map(c=>norm(c.nome)));
   const ts=tarefas.filter(t=>t&&norm(t.responsavel)===norm(g.nome)&&norm(g.nome)&&
     (t.clienteId?ids.has(String(t.clienteId)):t.cliente?nomes.has(norm(t.cliente)):true));
   return {clientes:cs,tarefas:ts};
 }
 if(typeof module==='object'){module.exports={gestor,tipo,recorte};return;}
 let ativo=null, chaveAtiva='', atualizarAbaAtiva=null;
 const abaURL=()=>new URLSearchParams(window.location.hash.split('?')[1]||'').get('tim');
 window.GLROraculo={montar(el,ctx={}){
  if(window._portalConfig||window._glrAcessoPronto!==true){el.textContent='Tela exclusiva da equipe GLR.';return;}
  const g=gestor(window._glrEmailEquipe,GLR.gestores||[]);
  const carteira=g?(GLR.clientes||[]).filter(c=>String(c.gestorId)===String(g.id)&&!GLR.clienteInativo?.(c)).map(c=>String(c.id)).sort().join(','):'';
  const chave=String(window._glrEmailEquipe||'')+'|'+String(g?.id||'')+'|'+String(ctx.foco||'')+'|'+carteira;
  if(g&&ativo&&chave===chaveAtiva){el.replaceChildren(ativo);atualizarAbaAtiva?.();return;}
  const E=(k,c,t)=>{const e=document.createElement(k);if(c)e.className=c;if(t!=null)e.textContent=t;return e};
  const root=E('section','tr-ia'),style=E('style',null,`.tr-ia{max-width:1150px;margin:auto;display:grid;gap:14px;padding:4px 0 22px}.tr-ia h1,.tr-ia h2,.tr-ia p{margin:0}.tr-ia h1{font-size:clamp(1.7rem,5vw,2.4rem)}.tr-ia h2{font-size:1.05rem}.tr-box{border:1px solid var(--border);background:var(--bg-card);border-radius:15px;padding:14px;display:grid;gap:9px;min-width:0}.tr-top{border-left:4px solid var(--accent)}.tr-note{color:var(--text-secondary);font-size:.86rem;overflow-wrap:anywhere}.tr-controls{display:flex;align-items:center;flex-wrap:wrap;gap:7px}.tr-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(260px,100%),1fr));gap:9px}.tr-brief{padding:10px 0;border-top:1px solid var(--border);display:grid;gap:3px}.tr-ia summary{font-weight:700;cursor:pointer}.tr-ia ul{padding-left:20px;margin:5px 0}.tr-ia li{padding:3px 0;overflow-wrap:anywhere}.tr-chat{display:grid;gap:8px;min-width:0}.tr-replies{white-space:pre-wrap;overflow-wrap:anywhere;max-height:340px;overflow:auto;display:grid;gap:7px}.tr-msg{background:var(--bg-subtle);border-radius:10px;padding:8px 10px}.tr-chat textarea{width:100%;min-height:67px}.tr-ia .tr-replies:empty{display:none}.tr-urgente{font-weight:650;color:var(--text-primary)}`);
  ativo=root;chaveAtiva=chave;
  style.textContent+=`.tr-ia .tr-top{background:linear-gradient(122deg,color-mix(in srgb,#6551df 13%,var(--bg-card)),var(--bg-card) 72%);box-shadow:0 8px 22px #4933ab15;border-left-color:#7964f0}.tr-kicker{font-size:.68rem;font-weight:800;color:var(--accent);letter-spacing:.12em;text-transform:uppercase}.tr-ia details.tr-box{cursor:default}.tr-ia details.tr-box>summary{color:var(--text-primary)}.tr-ia .tr-board{grid-template-columns:repeat(auto-fit,minmax(min(180px,100%),1fr))}.tr-stat{padding:8px 10px;background:color-mix(in srgb,#7964f0 8%,var(--bg-card));border:1px solid var(--border);border-radius:11px}.tr-stat b{display:block;font-size:1.15rem}.tr-ia .tr-mini{font-size:.78rem;color:var(--text-secondary)}`;
  style.textContent+=".tr-ia{--ora-indigo:#6651db;--ora-blue:#3c68d9;--ora-lilac:#a36cda;--ora-turq:#22a787;max-width:none;gap:12px}.tr-ia h1{letter-spacing:-.055em;font-weight:800}.tr-ia .tr-top{position:relative;isolation:isolate;overflow:hidden;min-height:120px;border:1px solid color-mix(in srgb,var(--ora-indigo) 30%,var(--border));border-left:0;background:radial-gradient(ellipse at 90% -35%,color-mix(in srgb,var(--ora-lilac) 28%,transparent),transparent 57%),linear-gradient(120deg,color-mix(in srgb,var(--ora-blue) 12%,var(--bg-card)),color-mix(in srgb,var(--ora-indigo) 8%,var(--bg-card)));box-shadow:0 12px 26px #4633a314;padding:18px 19px}.tr-ia .tr-top::after{content:\"\";pointer-events:none;position:absolute;z-index:-1;inset:auto -40px -74px auto;width:210px;height:130px;border:1px solid color-mix(in srgb,var(--ora-indigo) 23%,transparent);border-radius:50%;transform:rotate(-12deg);box-shadow:0 0 0 16px color-mix(in srgb,var(--ora-blue) 7%,transparent),0 0 0 37px color-mix(in srgb,var(--ora-lilac) 5%,transparent)}.tr-ia .ora-heading{display:flex;align-items:center;gap:12px}.tr-ia .ora-glyph,.tr-ia .ora-icon{display:grid;place-items:center;flex:none;color:#fff;border-radius:14px;font-weight:750}.tr-ia .ora-glyph{width:47px;height:47px;font-size:26px;background:linear-gradient(145deg,#4836af,#7955ed 69%,#6199ff);box-shadow:0 7px 18px #6e53e84c}.tr-ia .tr-kicker{color:color-mix(in srgb,var(--ora-indigo) 68%,var(--text-primary))}.tr-ia .ora-columns{display:grid;grid-template-columns:minmax(0,1fr) minmax(245px,.47fr);gap:12px;align-items:start}.tr-ia .ora-left{display:grid;gap:11px;min-width:0}.tr-ia .ora-agents{grid-template-columns:repeat(4,minmax(0,1fr))}.tr-ia .ora-tile{display:grid;gap:7px;background:linear-gradient(160deg,color-mix(in srgb,var(--ora-tone) 7%,var(--bg-card)),var(--bg-card));border:1px solid color-mix(in srgb,var(--ora-tone) 24%,var(--border));border-radius:13px;padding:12px;text-align:left;color:var(--text-primary);font:inherit;min-width:0;transition:border-color .16s,transform .16s;cursor:pointer}.tr-ia .ora-tile:hover,.tr-ia .ora-tile:focus-visible{border-color:var(--ora-tone);transform:translateY(-1px)}.tr-ia .ora-tile b,.tr-ia .ora-tile span{white-space:normal;overflow-wrap:anywhere}.tr-ia .ora-icon{width:35px;height:35px;background:var(--ora-tone);font-size:19px}.tr-ia .ora-num{font-size:1.24rem;font-weight:800;letter-spacing:-.04em}.tr-ia .ora-cap{font-size:.67rem;color:var(--text-secondary);font-weight:800;text-transform:uppercase;letter-spacing:.11em}.tr-ia .ora-smallgrid{grid-template-columns:1fr 1fr}.tr-ia .ora-flow{display:grid;grid-template-columns:1fr auto;gap:4px 9px;align-items:center;font-size:.83rem}.tr-ia .ora-flow progress{grid-column:1/-1;width:100%;height:7px;appearance:none;border:0;border-radius:12px;overflow:hidden;background:var(--bg-subtle);color:var(--ora-tone)}.tr-ia .ora-flow progress::-webkit-progress-bar{background:color-mix(in srgb,var(--ora-tone) 12%,var(--bg-subtle))}.tr-ia .ora-flow progress::-webkit-progress-value{background:linear-gradient(90deg,var(--ora-tone),color-mix(in srgb,var(--ora-tone) 55%,#bca4ff));border-radius:8px}.tr-ia .ora-chatbox{background:linear-gradient(160deg,color-mix(in srgb,var(--ora-indigo) 10%,var(--bg-card)),var(--bg-card) 65%);border-color:color-mix(in srgb,var(--ora-indigo) 28%,var(--border));box-shadow:0 8px 26px #4633a30c}.tr-ia .ora-bubble{margin:0;padding:10px 11px;border-radius:14px 14px 14px 5px;color:var(--text-primary);background:color-mix(in srgb,var(--ora-indigo) 11%,var(--bg-card));font-size:.86rem}.tr-ia .ora-chatbox .btn-primary{background:linear-gradient(115deg,#5140bd,#6d51dd);color:#fff;border-color:transparent}.tr-ia .ora-task{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:6px;border-top:1px solid var(--border);padding-top:7px;font-size:.82rem;overflow-wrap:anywhere}.tr-ia .ora-chip{border-radius:100px;background:color-mix(in srgb,#d68734 19%,var(--bg-card));color:var(--text-primary);padding:2px 7px;align-self:start;font-size:.69rem;font-weight:750;white-space:nowrap}.tr-ia .ora-sections{display:grid;gap:9px}.tr-ia .ora-allactions{display:flex;flex-wrap:wrap;gap:6px}.dash-oraculo-theme #dash-aba-conteudo>.dx-linha>.card,.dash-oraculo-theme #dash-aba-conteudo>.card{border-radius:15px;border-color:color-mix(in srgb,#7b68d7 15%,var(--border));box-shadow:0 4px 16px #3f2e7910}.dash-oraculo-theme #dash-oraculo{margin-bottom:13px}@media(max-width:1050px){.tr-ia .ora-agents{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(max-width:760px){.tr-ia .ora-columns{grid-template-columns:1fr}.tr-ia .ora-chatbox{order:-1}.tr-ia .ora-smallgrid{grid-template-columns:1fr}.tr-ia .tr-top{padding:13px 12px}.tr-ia .ora-tile{padding:9px}}@media(prefers-reduced-motion:reduce){.tr-ia .ora-tile{transition:none}.tr-ia .ora-tile:hover,.tr-ia .ora-tile:focus-visible{transform:none}}";
  root.append(style);el.replaceChildren(root);
  const btn=(t,f,principal=false)=>{const b=E('button','btn '+(principal?'btn-primary':'btn-secondary'),t);b.type='button';b.onclick=f;return b};
  const nav=(t,r)=>btn(t,()=>Router.navigate(r));
  const panel=(t,cls='')=>{const e=E('section','tr-box '+cls);e.append(E('h2',null,t));return e};
  const cores=['#6651db','#3b72d4','#9454bf','#188777'];
  const cards=[['catalogo','Catálogo','▦','Anúncios e variações','copiar-anuncios'],['vendas','Vendas','↗','Projeções e desempenho','plano-acao'],['ads','Ads','◎','Campanhas e desempenho','agente'],['logistica','Operação','◫','Estoque, pedidos e fiscal','estoque-margem']];
  const abertas=ts=>ts.filter(t=>t&&t.status!=='concluida'&&t.status!=='cancelada');
  const urgente=t=>t.status==='atrasada'||['alta','urgente'].includes(String(t.prioridade||'').toLowerCase());
  const bloco=(tag,t,sub)=>{
    const x=E('section','tr-box tr-top tim-hub'),head=E('div','ora-heading tim-intro'),tx=E('div'),face=E('img','tim-face');
    face.src='/img/tim-avatar.svg';face.alt='';face.width=108;face.height=108;face.decoding='async';
    tx.append(E('div','tr-kicker',tag),E('h1',null,t),E('p','tr-note',sub));
    head.append(face,tx);x.append(head);return x;
  };
  function instalarAbas(){
    const indicadores=()=>document.getElementById('dash-indicadores');
    const abas=[['conversa','Conversa'],['execucao','Execução'],['resultados','Resultados']];
    if(indicadores())abas.push(['indicadores','Indicadores']);
    const trilho=E('div','tim-tabs');trilho.setAttribute('role','tablist');trilho.setAttribute('aria-label','Áreas do Tim');
    const paineis={},botoes={},foco=String(ctx.foco||'');
    const zionVisivel=()=>!window._portalConfig&&window._glrAcessoPronto===true&&
      String(GLR.ctx?.cliente?.()||'')===foco&&(!foco||foco==='11')&&
      (!g||(GLR.clientes||[]).some(c=>String(c.id)==='11'&&String(c.gestorId)===String(g.id)&&GLR.clienteInativo?.(c)!==true));
    const vivo=()=>ativo===root&&root.isConnected&&Router.currentPage==='dashboard'&&zionVisivel();
    let carregado=false;
    for(const [id,rotulo] of abas){
      const b=btn(rotulo,()=>abrir(id,true));b.id='tim-tab-'+id;b.setAttribute('role','tab');
      b.setAttribute('aria-controls',id==='indicadores'?'dash-indicadores':'tim-painel-'+id);trilho.append(b);botoes[id]=b;
      if(id==='indicadores')continue;
      const p=E('div','tim-pane');p.id='tim-painel-'+id;p.setAttribute('role','tabpanel');
      p.setAttribute('aria-labelledby',b.id);p.tabIndex=0;paineis[id]=p;
    }
    const indisponivel=()=>E('p','tr-note tr-box',foco&&foco!=='11'
      ?'A execução integrada ao Tim ainda está disponível apenas para a Zion. Este cliente não será alterado.'
      :'A execução integrada à Zion não está disponível nesta carteira.');
    function abrir(id,gravar=false){
      if(!Object.hasOwn(botoes,id))id='conversa';
      const numeros=indicadores();
      if(numeros){
        numeros.hidden=id!=='indicadores';
        numeros.setAttribute('role','tabpanel');numeros.setAttribute('aria-labelledby','tim-tab-indicadores');
        numeros.tabIndex=0;
      }
      root.dataset.timAba=id;
      for(const [nome] of abas){const ligado=nome===id;if(paineis[nome])paineis[nome].hidden=!ligado;
        botoes[nome].setAttribute('aria-selected',String(ligado));botoes[nome].tabIndex=ligado?0:-1;}
      if(gravar){
        const params=new URLSearchParams(window.location.hash.split('?')[1]||'');
        if(id==='conversa')params.delete('tim');else params.set('tim',id);
        const q=params.toString();window.history.replaceState(window.history.state,'','#dashboard'+(q?'?'+q:''));
      }
      if((id==='execucao'||id==='resultados')&&!carregado){
        if(!vivo()) for(const p of [paineis.execucao,paineis.resultados])p.replaceChildren(indisponivel());
        else if(window.GLRTimOperacao){
          carregado=true;
          window.GLRTimOperacao.montar(paineis.execucao,paineis.resultados,vivo);
        }else for(const p of [paineis.execucao,paineis.resultados])p.replaceChildren(E('p','tr-note tr-box','Não consegui abrir esta área. Recarregue o dashboard e tente novamente.'));
      }
    }
    trilho.addEventListener('keydown',e=>{
      const i=abas.findIndex(([id])=>botoes[id]===e.target);
      const alvo=e.key==='ArrowRight'?(i+1)%abas.length:e.key==='ArrowLeft'?(i+abas.length-1)%abas.length:e.key==='Home'?0:e.key==='End'?abas.length-1:-1;
      if(i<0||alvo<0)return;e.preventDefault();const id=abas[alvo][0];abrir(id,true);botoes[id].focus();
    });
    style.textContent+='.tr-ia .tim-tabs{display:flex;gap:5px;flex-wrap:wrap;padding:5px;border:1px solid var(--border);border-radius:12px;background:var(--bg-card)}.tr-ia .tim-tabs button{min-height:38px;border-radius:8px;flex:1 1 95px}.tr-ia .tim-tabs button[aria-selected="true"]{background:linear-gradient(115deg,#5140bd,#6d51dd);color:#fff;border-color:transparent}.tr-ia .tim-pane{display:grid;gap:12px;min-width:0}.tr-ia .tim-pane[hidden]{display:none!important}';
    root.append(trilho,paineis.conversa,paineis.execucao,paineis.resultados);
    atualizarAbaAtiva=()=>abrir(abaURL());
    atualizarAbaAtiva();
    return {conversa:paineis.conversa,irPara:id=>{abrir(id,true);botoes[id].focus();}};
  }
  function visaoTime(ts){
    const ab=abertas(ts),wrap=E('div','ora-left'),time=panel('Agentes e frentes'),grid=E('div','tr-grid ora-agents');
    for(const [i,[k,n,ico,sub,rota]] of cards.entries()){
      const b=E('button','ora-tile');b.type='button';b.style.setProperty('--ora-tone',cores[i]);b.onclick=()=>Router.navigate(rota);
      const qtd=ab.filter(t=>tipo(t.titulo)===k).length;
      b.append(E('span','ora-icon',ico),E('b',null,n),E('span','tr-mini',sub),E('span','ora-num',qtd+' em aberto'));grid.append(b);
    }
    time.append(grid,E('p','tr-note','Contagem de tarefas da equipe neste recorte, não de agentes online.'));wrap.append(time);
    const gg=E('div','tr-grid ora-smallgrid'),fluxo=panel('Fluxo de trabalho'),pend=panel('Fila prioritária');
    const n=[['A fazer',ab.filter(t=>!['em_andamento','atrasada'].includes(t.status)).length],['Em andamento',ab.filter(t=>t.status==='em_andamento').length],['Marcadas como atrasadas',ab.filter(t=>t.status==='atrasada').length]];
    for(const [i,[nome,qtd]] of n.entries()){const line=E('div','ora-flow'),prog=E('progress');prog.max=ab.length||1;prog.value=qtd;prog.setAttribute('aria-label',nome+': '+qtd);line.style.setProperty('--ora-tone',cores[i]);line.append(E('span',null,nome),E('b',null,qtd),prog);fluxo.append(line);}
    const pr=ab.filter(urgente).sort((a,b)=>(b.status==='atrasada')-(a.status==='atrasada')||String(a.prazo||'9999').localeCompare(String(b.prazo||'9999')));
    if(!pr.length)pend.append(E('p','tr-note','Nenhuma tarefa marcada como alta prioridade ou atrasada.'));
    else for(const t of pr.slice(0,4)){const row=E('div','ora-task');row.append(E('span',null,t.titulo||'Tarefa sem título'),E('span','ora-chip',t.status==='atrasada'?'Atrasada':'Alta'));pend.append(row);}
    pend.append(nav('Abrir tarefas','tarefas'));gg.append(fluxo,pend);wrap.append(gg);return wrap;
  }
  function filaDobrav(el,ts,total){
    const d=E('details','tr-box tim-fila');
    d.append(E('summary',null,'Fila da equipe'+(Number.isFinite(total)?' · '+total+' em aberto':'')),visaoTime(ts));
    el.append(d);
  }
  if(!g){
    const x=bloco('GLR / CENTRAL DE OPERAÇÕES','Tim','Comece pelo objetivo da conta. Acompanhe o que foi executado e o que deu resultado.');
    const board=E('div','tr-grid tr-board'),brl=new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL',maximumFractionDigits:0});
    const valores=[['Faturamento do mês',ctx.faturado>0?brl.format(ctx.faturado):'—'],['Clientes em atenção',Number.isFinite(ctx.atencao)?ctx.atencao:'—'],['Tarefas em aberto',Number.isFinite(ctx.pendentes)?ctx.pendentes:'—']];
    for(const [rot,n] of valores){const t=E('div','tr-stat');t.append(E('b',null,n),E('span','tr-mini',rot));board.append(t);}
    x.append(board);root.append(x);const tabs=instalarAbas();
    const chat=panel('Converse com Tim','ora-chatbox tim-comando');
    const abrir=()=>{if(window.GLRPainelIA?.abrir)window.GLRPainelIA.abrir('chat');else if(window.GLRPainelIA?.alternar)window.GLRPainelIA.alternar('chat');else Router.navigate('chat')};
    chat.append(E('p','ora-bubble',ctx.foco?'Conta em foco: '+(ctx.contaNome||'cliente selecionado')+'. Peça um diagnóstico de margem, anúncios ou Ads.':'Selecione uma conta no topo ou peça ao Tim uma leitura da carteira.'),btn('Conversar com Tim',abrir,true));
    tabs.conversa.append(chat);
    filaDobrav(tabs.conversa,Array.isArray(ctx.tarefas)?ctx.tarefas:[],ctx.pendentes);
    return;
  }
  const rec=recorte(g,GLR.clientes||[],GLR.tarefas||[],c=>GLR.clienteInativo?.(c)===true);
  const f=rec.clientes.find(c=>String(c.id)===String(ctx.foco||''));
  const cs=f?[f]:rec.clientes, ts=f?rec.tarefas.filter(t=>t.clienteId?String(t.clienteId)===String(f.id):norm(t.cliente)===norm(f.nome)):rec.tarefas;
  const open=ts.filter(t=>t.status!=='concluida'&&t.status!=='cancelada');
  const partes=Object.fromEntries(new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()).map(p=>[p.type,p.value]));
  const hoje=partes.year+'-'+partes.month+'-'+partes.day;
  const urg=t=>t.status==='atrasada'||(/^20\d\d-\d\d-\d\d$/.test(t.prazo||'')&&t.prazo<=hoje);
  const topo=bloco('GLR / TURNO DO GESTOR','Tim','Escolha uma conta e dê a direção. Veja o que foi feito e o que precisa de você.');
  const board=E('div','tr-grid tr-board');
  for(const [rot,n] of [[f?'Cliente neste recorte':'Clientes na sua carteira',cs.length],['Tarefas em aberto',open.length],['Hoje ou atrasadas',open.filter(urg).length]]){
    const p=E('div','tr-stat');p.append(E('b',null,n),E('span','tr-mini',rot));board.append(p);
  }
  topo.append(board,btn('Atualizar meu turno',()=>{chaveAtiva='';window.GLROraculo.montar(root.parentElement,ctx);}));root.append(topo);const tabs=instalarAbas();
  const chat=panel('Dê a direção para o Tim','ora-chatbox'),form=E('form','tr-chat'),select=E('select','form-control'),field=E('textarea','form-control'),log=E('div','tr-replies'),status=E('p','tr-note');
  log.setAttribute('role','log');status.setAttribute('role','status');select.setAttribute('aria-label','Cliente da conversa');field.setAttribute('aria-label','Mensagem para a IA');field.placeholder='Ex.: quais trabalhos de catálogo estão travando este cliente?';field.maxLength=1200;
  let op=E('option',null,'Selecione um cliente da sua carteira');op.value='';select.append(op);
  for(const c of [...cs].sort((a,b)=>String(a.nome).localeCompare(String(b.nome),'pt-BR'))){let o=E('option',null,c.nome);o.value=String(c.id);select.append(o)}
  if(cs.length===1)select.value=String(cs[0].id);
  let conv=null,numero=0,ocupado=false;const atual=()=>root.isConnected&&!window._portalConfig&&Router.currentPage==='dashboard';
  select.onchange=()=>{numero++;conv=null;ocupado=false;log.replaceChildren();status.textContent='';};
  const send=btn('Enviar ao Tim',()=>form.requestSubmit(),true);
  form.onsubmit=async ev=>{
   ev.preventDefault();const cliente=cs.find(c=>String(c.id)===select.value),msg=field.value.trim();if(!cliente||!msg||ocupado||!atual()){if(!cliente)status.textContent='Selecione um cliente para começar.';return;}
   const n=++numero;ocupado=true;field.value='';log.append(E('p','tr-msg','Você: '+msg));status.textContent='Consultando as ferramentas deste cliente…';
   try{const r=await window.glrApiFetch('/api/chat-central',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({acao:'enviar',fundo:false,escopo_turno:true,cliente_id:String(cliente.id),conversa_id:conv,mensagem:msg})});
    const j=await r.json();if(!atual()||n!==numero)return;
    if(!r.ok||!j.resposta)throw Error(j.error||'Resposta não recebida.');
    conv=j.conversa_id||null;log.append(E('p','tr-msg',j.resposta));status.textContent='';
   }catch(e){if(atual()&&n===numero){status.textContent=String(e.message||e);field.value=msg;}}
   finally{if(n===numero)ocupado=false}
  };
  form.append(select,log,field,send,status);chat.append(form,E('p','tr-note','O chat consulta e prepara decisões. Execuções autorizadas ficam na aba Execução.'));chat.classList.add('tim-comando');tabs.conversa.append(chat);filaDobrav(tabs.conversa,ts,open.length);
  const proj=E('details','tr-box');const contas=E('div');proj.append(E('summary',null,'Projeções da sua carteira'),contas);tabs.conversa.append(proj);
  const ps=new Map();
  const BR=new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL',maximumFractionDigits:0}),br=v=>Number.isFinite(v)?BR.format(v):'sem base';
  function paint(m){
   contas.replaceChildren();
   if(m){contas.append(E('p','tr-note',m));return;}
   for(const c of cs){
    const r=ps.get(String(c.id)), v=r?.metricas||{};
    const bloco=E('div','tr-brief');bloco.append(E('strong',null,c.nome));
    const texto='Faturado: '+br(v.faturamento)+' · Projeção: '+br(v.projecao)+' · Meta: '+br(v.meta)+(r?.ultimo_sucesso?' · Plano de '+new Date(r.ultimo_sucesso).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'}):'');
    bloco.append(E('p','tr-note',r?texto:'Sem plano sincronizado.'));
    if(r&&Number.isFinite(v.projecao)){const cp=btn('Copiar resumo',async()=>{try{await navigator.clipboard.writeText(c.nome+'\n'+texto);cp.textContent='Copiado'}catch(_){cp.textContent='Não foi possível copiar'}});bloco.append(cp);}
    contas.append(bloco);
   }
  }
  const fila=E('details','tr-box'),grid=E('div','tr-grid');fila.append(E('summary',null,'Trabalho aberto nas sete frentes'));for(const [id,nome,_,rota] of frentes){
    const rs=open.filter(t=>tipo(t.titulo)===id).sort((a,b)=>Number(urg(b))-Number(urg(a))||String(a.prazo||'9999').localeCompare(String(b.prazo||'9999')));
    const x=panel(nome);x.append(E('p','tr-note',rs.length+' em aberto · '+rs.filter(urg).length+' com prazo hoje ou atrasadas'));
    if(rs.length){const d=E('details'), ul=E('ul');d.append(E('summary',null,'Ver '+rs.length+' tarefas da frente'));for(const t of rs){ul.append(E('li',urg(t)?'tr-urgente':'',t.titulo||'Tarefa sem título'))}d.append(ul);x.append(d);}
    x.append(nav(id==='catalogo'?'Abrir cópia de anúncios':id==='logistica'?'Abrir estoque e margem':'Abrir trabalho da frente',rota));grid.append(x);
  }fila.append(grid);tabs.conversa.append(fila);
  if(cs.some(c=>String(c.id)==='11')){const z=panel('Execuções e entregas da Zion');z.append(E('p','tr-note','Acompanhe os cortes confirmados na Shopee, a fila de reposição e a conferência de margem por variação.'),btn('Ver resultados da Zion',()=>tabs.irPara('resultados')));tabs.conversa.append(z);}
  if(!cs.length){paint('Você ainda não tem clientes ativos vinculados.');return;}
  paint('Buscando planos das suas contas…');
  (async()=>{try{
   const keys=cs.map(c=>'cliente:'+String(c.id));
   const parts=await Promise.all(Array.from({length:Math.ceil(keys.length/50)},(_,i)=>_sb.from('glr_sync_estado')
      .select('conta_id,ultimo_sucesso,metricas:cursor->metricas').eq('marketplace','sistema').eq('recurso','plano').in('conta_id',keys.slice(i*50,(i+1)*50))));
   if(!atual())return;if(parts.some(p=>p.error))throw Error('planos indisponíveis');
   const valid=new Set(keys);for(const row of parts.flatMap(p=>p.data||[]))if(valid.has(row.conta_id))ps.set(row.conta_id.slice(8),row);
   paint();
  }catch(_){if(atual())paint('Não consegui ler as projeções agora. As tarefas do turno continuam disponíveis.');}})();
 }};
})();