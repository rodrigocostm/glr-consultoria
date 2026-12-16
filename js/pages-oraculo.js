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
  if(ativo&&chave===chaveAtiva){el.replaceChildren(ativo);const total=ativo.querySelector(".tr-board .tr-stat b");if(total)total.textContent=ctx.faturado>0?ctx.faturado.toLocaleString("pt-BR",{style:"currency",currency:"BRL",maximumFractionDigits:0}):"—";atualizarAbaAtiva?.();return;}
  const E=(k,c,t)=>{const e=document.createElement(k);if(c)e.className=c;if(t!=null)e.textContent=t;return e};
  const root=E('section','tr-ia'),style=E('style',null,`.tr-ia{max-width:1150px;margin:auto;display:grid;gap:14px;padding:4px 0 22px}.tr-ia h1,.tr-ia h2,.tr-ia p{margin:0}.tr-ia h1{font-size:clamp(1.7rem,5vw,2.4rem)}.tr-ia h2{font-size:1.05rem}.tr-box{border:1px solid var(--border);background:var(--bg-card);border-radius:15px;padding:14px;display:grid;gap:9px;min-width:0}.tr-top{border-left:4px solid var(--accent)}.tr-note{color:var(--text-secondary);font-size:.86rem;overflow-wrap:anywhere}.tr-controls{display:flex;align-items:center;flex-wrap:wrap;gap:7px}.tr-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(260px,100%),1fr));gap:9px}.tr-brief{padding:10px 0;border-top:1px solid var(--border);display:grid;gap:3px}.tr-ia summary{font-weight:700;cursor:pointer}.tr-ia ul{padding-left:20px;margin:5px 0}.tr-ia li{padding:3px 0;overflow-wrap:anywhere}.tr-chat{display:grid;gap:8px;min-width:0}.tr-replies{white-space:pre-wrap;overflow-wrap:anywhere;max-height:340px;overflow:auto;display:grid;gap:7px}.tr-msg{background:var(--bg-subtle);border-radius:10px;padding:8px 10px}.tr-chat textarea{width:100%;min-height:67px}.tr-ia .tr-replies:empty{display:none}.tr-urgente{font-weight:650;color:var(--text-primary)}`);
  ativo=root;chaveAtiva=chave;
  style.textContent+=`.tr-ia .tr-top{background:linear-gradient(122deg,color-mix(in srgb,#6551df 13%,var(--bg-card)),var(--bg-card) 72%);box-shadow:0 8px 22px #4933ab15;border-left-color:#7964f0}.tr-kicker{font-size:.68rem;font-weight:800;color:var(--accent);letter-spacing:.12em;text-transform:uppercase}.tr-ia details.tr-box{cursor:default}.tr-ia details.tr-box>summary{color:var(--text-primary)}.tr-ia .tr-board{grid-template-columns:repeat(auto-fit,minmax(min(180px,100%),1fr))}.tr-stat{padding:8px 10px;background:color-mix(in srgb,#7964f0 8%,var(--bg-card));border:1px solid var(--border);border-radius:11px}.tr-stat b{display:block;font-size:1.15rem}.tr-ia .tr-mini{font-size:.78rem;color:var(--text-secondary)}`;
  style.textContent+=".tr-ia{--ora-indigo:#6651db;--ora-blue:#3c68d9;--ora-lilac:#a36cda;--ora-turq:#22a787;max-width:none;gap:12px}.tr-ia h1{letter-spacing:-.055em;font-weight:800}.tr-ia .tr-top{position:relative;isolation:isolate;overflow:hidden;min-height:120px;border:1px solid color-mix(in srgb,var(--ora-indigo) 30%,var(--border));border-left:0;background:radial-gradient(ellipse at 90% -35%,color-mix(in srgb,var(--ora-lilac) 28%,transparent),transparent 57%),linear-gradient(120deg,color-mix(in srgb,var(--ora-blue) 12%,var(--bg-card)),color-mix(in srgb,var(--ora-indigo) 8%,var(--bg-card)));box-shadow:0 12px 26px #4633a314;padding:18px 19px}.tr-ia .tr-top::after{content:\"\";pointer-events:none;position:absolute;z-index:-1;inset:auto -40px -74px auto;width:210px;height:130px;border:1px solid color-mix(in srgb,var(--ora-indigo) 23%,transparent);border-radius:50%;transform:rotate(-12deg);box-shadow:0 0 0 16px color-mix(in srgb,var(--ora-blue) 7%,transparent),0 0 0 37px color-mix(in srgb,var(--ora-lilac) 5%,transparent)}.tr-ia .ora-heading{display:flex;align-items:center;gap:12px}.tr-ia .ora-glyph,.tr-ia .ora-icon{display:grid;place-items:center;flex:none;color:#fff;border-radius:14px;font-weight:750}.tr-ia .ora-glyph{width:47px;height:47px;font-size:26px;background:linear-gradient(145deg,#4836af,#7955ed 69%,#6199ff);box-shadow:0 7px 18px #6e53e84c}.tr-ia .tr-kicker{color:color-mix(in srgb,var(--ora-indigo) 68%,var(--text-primary))}.tr-ia .ora-columns{display:grid;grid-template-columns:minmax(0,1fr) minmax(245px,.47fr);gap:12px;align-items:start}.tr-ia .ora-left{display:grid;gap:11px;min-width:0}.tr-ia .ora-agents{grid-template-columns:repeat(4,minmax(0,1fr))}.tr-ia .ora-tile{display:grid;gap:7px;background:linear-gradient(160deg,color-mix(in srgb,var(--ora-tone) 7%,var(--bg-card)),var(--bg-card));border:1px solid color-mix(in srgb,var(--ora-tone) 24%,var(--border));border-radius:13px;padding:12px;text-align:left;color:var(--text-primary);font:inherit;min-width:0;transition:border-color .16s,transform .16s;cursor:pointer}.tr-ia .ora-tile:hover,.tr-ia .ora-tile:focus-visible{border-color:var(--ora-tone);transform:translateY(-1px)}.tr-ia .ora-tile b,.tr-ia .ora-tile span{white-space:normal;overflow-wrap:anywhere}.tr-ia .ora-icon{width:35px;height:35px;background:var(--ora-tone);font-size:19px}.tr-ia .ora-num{font-size:1.24rem;font-weight:800;letter-spacing:-.04em}.tr-ia .ora-cap{font-size:.67rem;color:var(--text-secondary);font-weight:800;text-transform:uppercase;letter-spacing:.11em}.tr-ia .ora-smallgrid{grid-template-columns:1fr 1fr}.tr-ia .ora-flow{display:grid;grid-template-columns:1fr auto;gap:4px 9px;align-items:center;font-size:.83rem}.tr-ia .ora-flow progress{grid-column:1/-1;width:100%;height:7px;appearance:none;border:0;border-radius:12px;overflow:hidden;background:var(--bg-subtle);color:var(--ora-tone)}.tr-ia .ora-flow progress::-webkit-progress-bar{background:color-mix(in srgb,var(--ora-tone) 12%,var(--bg-subtle))}.tr-ia .ora-flow progress::-webkit-progress-value{background:linear-gradient(90deg,var(--ora-tone),color-mix(in srgb,var(--ora-tone) 55%,#bca4ff));border-radius:8px}.tr-ia .ora-chatbox{background:linear-gradient(160deg,color-mix(in srgb,var(--ora-indigo) 10%,var(--bg-card)),var(--bg-card) 65%);border-color:color-mix(in srgb,var(--ora-indigo) 28%,var(--border));box-shadow:0 8px 26px #4633a30c}.tr-ia .ora-bubble{margin:0;padding:10px 11px;border-radius:14px 14px 14px 5px;color:var(--text-primary);background:color-mix(in srgb,var(--ora-indigo) 11%,var(--bg-card));font-size:.86rem}.tr-ia .ora-chatbox .btn-primary{background:linear-gradient(115deg,#5140bd,#6d51dd);color:#fff;border-color:transparent}.tr-ia .ora-task{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:6px;border-top:1px solid var(--border);padding-top:7px;font-size:.82rem;overflow-wrap:anywhere}.tr-ia .ora-chip{border-radius:100px;background:color-mix(in srgb,#d68734 19%,var(--bg-card));color:var(--text-primary);padding:2px 7px;align-self:start;font-size:.69rem;font-weight:750;white-space:nowrap}.tr-ia .ora-sections{display:grid;gap:9px}.tr-ia .ora-allactions{display:flex;flex-wrap:wrap;gap:6px}.dash-oraculo-theme #dash-aba-conteudo>.dx-linha>.card,.dash-oraculo-theme #dash-aba-conteudo>.card{border-radius:15px;border-color:color-mix(in srgb,#7b68d7 15%,var(--border));box-shadow:0 4px 16px #3f2e7910}.dash-oraculo-theme #dash-oraculo{margin-bottom:13px}@media(max-width:1050px){.tr-ia .ora-agents{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(max-width:760px){.tr-ia .ora-columns{grid-template-columns:1fr}.tr-ia .ora-chatbox{order:-1}.tr-ia .ora-smallgrid{grid-template-columns:1fr}.tr-ia .tr-top{padding:13px 12px}.tr-ia .ora-tile{padding:9px}}@media(prefers-reduced-motion:reduce){.tr-ia .ora-tile{transition:none}.tr-ia .ora-tile:hover,.tr-ia .ora-tile:focus-visible{transform:none}}";
  root.append(style);el.replaceChildren(root);
  const btn=(t,f,principal=false)=>{const b=E('button','btn '+(principal?'btn-primary':'btn-secondary'),t);b.type='button';b.onclick=f;return b};
  const nav=(t,r)=>btn(t,()=>Router.navigate(r));
  const panel=(t,cls='')=>{const e=E('section','tr-box '+cls);e.append(E('h2',null,t));return e};
  const bloco=(tag,t,sub)=>{
    const x=E('section','tr-box tr-top tim-hub'),head=E('div','ora-heading tim-intro'),tx=E('div'),face=E('img','tim-face');
    face.src='/img/tim-avatar.svg';face.alt='';face.width=108;face.height=108;face.decoding='async';
    tx.append(E('div','tr-kicker',tag),E('h1',null,t),E('p','tr-note',sub));
    head.append(face,tx);x.append(head);return x;
  };
  // Palco do Tim (referência visual do dono, 16/12/2026): frentes à esquerda, o Tim no
  // centro com a fala, o que ele executa e exemplos de pedido à direita. Exemplo clicado
  // vai para a caixa de mensagem (não envia sozinho).
  const FRENTES=[
   {id:'promo',nome:'Promoções e descontos',sub:'Prepara e executa com sua confirmação',ex:['Coloca 10% de desconto no produto mais vendido da Shopee','Quais promoções do ML cabem na margem no meu top 5?','Aplica a campanha do ML que estiver disponível no anúncio com mais estoque parado']},
   {id:'margem',nome:'Margem e preço',sub:'Mostra onde o lucro está vazando',ex:['O que está segurando o lucro desta conta?','Quais produtos estão vendendo com margem abaixo de 8%?']},
   {id:'ads',nome:'Ads',sub:'Lê campanhas e sugere ajustes na Caixa',ex:['Quais campanhas gastam sem vender nos últimos 15 dias?','O TACOS do mês está dentro do teto?']},
   {id:'estoque',nome:'Estoque',sub:'Avisa ruptura e estoque parado',ex:['Quais produtos acabam em menos de 15 dias?','Onde tem estoque parado que vale promoção?']},
   {id:'meta',nome:'Vendas e meta',sub:'Caminho até a meta do mês',ex:['Quanto falta para a meta e o que fazer esta semana?','O que caiu nas últimas 2 semanas e por quê?']},
  ];
  const CAPACIDADES=[['Promoção no Mercado Livre','executa'],['Desconto na Shopee','executa'],['Diagnóstico de margem','analisa'],['Leitura de Ads','sugere'],['Plano até a meta','analisa']];
  function preencher(texto){
    const campo=root.querySelector('.tr-chat textarea');
    if(campo){root.querySelector(".glr-recursos").open=false;campo.value=texto;campo.focus();return;}
    if(window.GLRPainelIA?.abrir)window.GLRPainelIA.abrir('chat');
    setTimeout(()=>{const ta=document.getElementById('ch-in');if(ta){ta.value=texto;ta.dispatchEvent(new Event('input'));ta.focus();}},120);
  }
  function montarPalco(central,irConversa){
    const frag=document.createDocumentFragment();
    const esq=E('div','tim-col tim-esq'),centro=E('div','tim-centro'),dir=E('div','tim-col tim-dir');
    // esquerda: frentes (escolha muda os exemplos) e como o Tim age
    const cf=E('section','tim-card');cf.append(E('h2','tim-card-t','Frentes do Tim'));
    const lista=E('div','tim-frentes');lista.setAttribute('role','radiogroup');lista.setAttribute('aria-label','Frente de trabalho');
    const exemplos=E('div','tim-exemplos');
    let atual=FRENTES[0].id;const botoes={};
    const pintarEx=()=>{exemplos.replaceChildren();for(const t of FRENTES.find(f=>f.id===atual).ex){const b=E('button','tim-ex',t);b.type='button';b.onclick=()=>{irConversa();preencher(t);};exemplos.append(b);}};
    for(const f of FRENTES){
      const b=E('button','tim-frente');b.type='button';b.setAttribute('role','radio');
      b.append(E('b',null,f.nome),E('small',null,f.sub));
      b.onclick=()=>{atual=f.id;for(const [k,x] of Object.entries(botoes))x.setAttribute('aria-checked',String(k===atual));pintarEx();};
      botoes[f.id]=b;lista.append(b);
    }
    botoes[atual].setAttribute('aria-checked','true');for(const [k,x] of Object.entries(botoes))if(k!==atual)x.setAttribute('aria-checked','false');
    cf.append(lista);
    const cm=E('section','tim-card');cm.append(E('h2','tim-card-t','Como o Tim age'));
    for(const [t,s] of [['Você confirma antes','Ele prepara, mostra o de/para e só aplica no seu clique'],['Confere e registra','Relê o anúncio depois e guarda no histórico']]){const r=E('div','tim-regra');r.append(E('b',null,t),E('small',null,s));cm.append(r);}
    esq.append(cf,cm);
    // centro: o Tim no palco com a fala
    const tela=E('div','tim-tela'),rot=E('div','tim-rotulo','✦ TIM · OPERADOR DAS CONTAS'),holo=E('img','tim-holo');
    holo.src='/img/tim-holo.svg';holo.alt='';holo.decoding='async';
    const fala=E('div','tim-fala');
    fala.append(E('span',null,'Olá! Eu sou o '),E('b',null,'Tim.'),E('span',null,ctx.foco?' O que vamos executar hoje em '+(ctx.contaNome||'esta conta')+'?':' Escolha uma conta no topo e me diga o resultado que você quer.'));
    const chips=E('div','tim-chips');for(const c of ['Prepara','Executa','Confere'])chips.append(E('span','tim-chip',c));
    tela.append(rot,holo,fala,chips);
    const base=E('div','tim-base');base.setAttribute('aria-hidden','true');
    centro.append(tela,base);
    if(central){central.querySelector('.tim-face')?.remove();centro.append(central);}
    // direita: o que executa e exemplos de pedido
    const cc=E('section','tim-card');cc.append(E('h2','tim-card-t','O que o Tim faz'));
    const ul=E('ul','tim-caps');for(const [n,m] of CAPACIDADES){const li=E('li');li.append(E('span',null,n),E('em','tim-cap-'+m,m));ul.append(li);}
    cc.append(ul);
    const ce=E('section','tim-card');ce.append(E('h2','tim-card-t','Peça assim'),exemplos);pintarEx();
    dir.append(ce,cc);
    frag.append(esq,centro,dir);
    return frag;
  }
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
      const b=btn(rotulo,()=>abrir(id,true));b.id='tim-tab-'+id;b.dataset.timPorta=id;b.setAttribute('role','tab');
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
      if(numeros&&id==='indicadores'){
        if(gravar)window.dispatchEvent(new Event('glr-mostrar-indicadores'));
        requestAnimationFrame(()=>{
          if(!numeros.isConnected||numeros.hidden||!window.Chart?.getChart)return;
          for(const canvas of numeros.querySelectorAll('canvas'))window.Chart.getChart(canvas)?.resize();
        });
      }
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
    const palco=E('section','tim-nexus tim-palco'),central=root.querySelector('.tim-hub');
    palco.setAttribute('aria-label','Tim, operador das contas');
    palco.append(montarPalco(central,id=>{abrir('conversa',true);}));
    trilho.classList.add('tim-dock');
    const recursos=E('details','glr-recursos');
    recursos.append(E('summary',null,'Ferramentas e exemplos'),palco);
    paineis.conversa.classList.add('glr-central');
    root.append(trilho);
    const historyBtn=btn('◷  Histórico',()=>window.GLRPainelIA?.abrir('chat'));
    historyBtn.className='glr-history';
    historyBtn.setAttribute("aria-label","Abrir histórico de conversas");
    root.append(historyBtn,paineis.conversa,paineis.execucao,paineis.resultados);
    style.textContent+=`
#dash-oraculo .tr-ia{--paper:#10192b;--ink:#f4f6ff;--soft:#c4cbe1;--violet:#b09aff;position:relative;gap:0;min-width:0;max-width:none}
body.light #dash-oraculo .tr-ia{--paper:white;--ink:#0c182b;--soft:#46556a;--violet:#6734e4}
body.light :is(.page.dash-oraculo-theme,#dash-aba-conteudo,#dash-oraculo):has(.tr-ia[data-tim-aba="conversa"]){background:white!important;box-shadow:0 0 0 100vmax white;clip-path:inset(0 -100vmax)}
#dash-oraculo .tr-ia .tim-dock{display:flex;flex-wrap:nowrap;justify-content:center;gap:clamp(0px,2vw,32px);width:100%;border:0;padding:0;background:none!important;box-shadow:none}
#dash-oraculo .tim-dock button[data-tim-porta]{flex:0 1 auto;min-width:0;min-height:48px;font-size:clamp(11px,1.1vw,15px);border:0;border-radius:0;background:none!important;color:var(--ink);box-shadow:none;padding:0 clamp(3px,1vw,18px);border-bottom:2px solid transparent}
#dash-oraculo .tim-dock button[aria-selected=true]{color:var(--violet);border-bottom-color:currentColor}
#dash-oraculo #tim-painel-conversa,#dash-oraculo .glr-central .ora-chatbox{background:var(--paper)!important;color:var(--ink)!important;box-shadow:none!important;border:0!important;padding:0;border-radius:0;min-width:0}
#dash-oraculo .glr-central .ora-chatbox{width:min(100%,1080px);margin:auto;box-sizing:border-box}
#dash-oraculo .glr-intro{text-align:center;padding:clamp(26px,7vh,75px) 0 clamp(28px,6vh,58px)}
#dash-oraculo .glr-intro:before{content:'';display:block;width:clamp(88px,16vh,145px);aspect-ratio:1;border-radius:50%;margin:0 auto 26px;box-shadow:0 18px 32px #754fff30,inset 0 0 12px #ffffffaa;background:radial-gradient(ellipse at 30% 20%,white,transparent 35%),radial-gradient(ellipse at 85% 80%,#86efff,transparent 50%),radial-gradient(ellipse at 35% -20%,#d5caff 40%,#9062fa 48%,transparent 50%),linear-gradient(145deg,#afaaff,#8943fa 48%,#dcbaff 60%,#695afc)}
#dash-oraculo .glr-intro h2{color:var(--ink)!important;font-size:clamp(28px,3vw,52px);font-weight:750;text-transform:none;line-height:1.2;letter-spacing:-.035em}
#dash-oraculo .glr-intro p{font-size:clamp(17px,1.5vw,26px);margin-top:10px;color:var(--ink)}
#dash-oraculo .glr-central:has(.tr-msg) .glr-intro,#dash-oraculo .tr-note:empty{display:none}
#dash-oraculo .glr-central .tr-chat{display:grid;grid-template-columns:minmax(0,1fr);gap:14px}
#dash-oraculo .glr-input{display:flex;align-items:center;border:1px solid #ab8afaaa;border-radius:20px;padding:12px 18px;box-shadow:0 8px 24px #6747fa12}
#dash-oraculo .glr-input:focus-within{border-color:var(--violet)}
#dash-oraculo .glr-input textarea{resize:none;box-sizing:border-box;min-width:0;flex:1;background:transparent!important;border:0!important;box-shadow:none!important;outline:none;padding:10px 6px;font:inherit;font-size:clamp(16px,1.1vw,20px);line-height:1.5;min-height:46px;height:50px;max-height:180px;color:var(--ink)!important}
#dash-oraculo .glr-input textarea::placeholder{color:var(--soft);opacity:1}
#dash-oraculo .glr-input button{border:0;background:linear-gradient(135deg,#6236f8,#942df6)!important;color:white;flex:0 0 46px;height:46px;border-radius:50%;padding:0;font-size:25px;cursor:pointer}
#dash-oraculo .glr-foot{display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap}
#dash-oraculo .glr-foot select,#dash-oraculo .glr-foot .tr-note,#dash-oraculo .glr-recursos summary,#dash-oraculo .glr-history{color:var(--soft)!important;background:transparent!important;border:0;box-shadow:none;font-size:14px;padding:8px 0;margin:0;cursor:pointer}
#dash-oraculo .glr-foot select{width:auto;max-width:100%}
#dash-oraculo .glr-foot option{background:var(--paper)}
#dash-oraculo .glr-history{position:absolute;right:16px;top:9px}
#dash-oraculo .glr-central .tr-msg{color:var(--ink);background:#755aff12;overflow-wrap:anywhere;white-space:pre-wrap}
#dash-oraculo .glr-recursos[open]{width:100%}
@media(max-width:880px){#dash-oraculo .glr-history{position:static;justify-self:end;padding:4px;font-size:13px}#dash-oraculo .tim-tabs.tim-dock{gap:0;justify-content:space-evenly}#dash-oraculo .glr-input{padding:6px 9px}#dash-oraculo .glr-foot select{font-size:16px}#dash-oraculo .glr-input textarea{height:68px}}
`;
    atualizarAbaAtiva=()=>abrir(abaURL());
    atualizarAbaAtiva();
    return {recursos,conversa:paineis.conversa,vivo,irPara:id=>{abrir(id,true);botoes[id].focus();}};
  }
  const addRevisao=(el,tabs)=>{
    if(String(ctx.foco||'')!=='11'||!tabs.vivo()||!window.GLRTimRevisao)return;
    const host=E('div','tim-revisao');el.append(host);
    window.GLRTimRevisao.montar(host,{vigente:tabs.vivo,verResultados:()=>tabs.irPara('resultados')});
  };
  if(!g){
    const x=bloco('GLR / CENTRAL DE OPERAÇÕES','Tim','Comece pelo objetivo da conta. Acompanhe o que foi executado e o que deu resultado.');
    const board=E('div','tr-grid tr-board'),brl=new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL',maximumFractionDigits:0});
    const valores=[['Faturamento do mês',ctx.faturado>0?brl.format(ctx.faturado):'—']];
    for(const [rot,n] of valores){const t=E('div','tr-stat');t.append(E('b',null,n),E('span','tr-mini',rot));board.append(t);}
    x.append(board);root.append(x);const tabs=instalarAbas();
    montarChat(tabs,[]);
    return;
  }
  const rec=recorte(g,GLR.clientes||[],[],c=>GLR.clienteInativo?.(c)===true);
  const f=rec.clientes.find(c=>String(c.id)===String(ctx.foco||''));
  root.append(bloco('GLR / TURNO DO GESTOR','Tim','Escolha uma conta e diga qual resultado você quer.'));
  montarChat(instalarAbas(),f?[f]:rec.clientes);
  function montarChat(tabs,cs){
  const chat=E('section','ora-chatbox'),form=E('form','tr-chat'),select=E('select','form-control'),field=E('textarea','form-control'),log=E('div','tr-replies'),status=E('p','tr-note');
  log.setAttribute('role','log');status.setAttribute('role','status');select.setAttribute('aria-label','Cliente da conversa');field.setAttribute('aria-label','Mensagem para a IA');field.placeholder='Pergunte ou peça uma ação à GLR IA…';field.maxLength=1200;
  let op=E('option',null,'Selecione um cliente da sua carteira');op.value='';select.append(op);
  for(const c of [...cs].sort((a,b)=>String(a.nome).localeCompare(String(b.nome),'pt-BR'))){let o=E('option',null,c.nome);o.value=String(c.id);select.append(o)}
  if(cs.length===1)select.value=String(cs[0].id);
  let conv=null,numero=0,ocupado=false;const atual=()=>root.isConnected&&!window._portalConfig&&Router.currentPage==='dashboard';
  let timer;
  function espera(ligada){
    clearInterval(timer);
    ocupado=ligada;
    send.disabled=ligada;
    send.textContent=ligada?'…':'↑';
    send.setAttribute('aria-label',ligada?'Aguardando resposta':'Enviar mensagem');
    status.replaceChildren();
    status.className='glr-status';
    if(!ligada)return;
    const inicio=Date.now(),tempo=E('span','glr-time','0 s');
    tempo.setAttribute('aria-hidden','true');
    status.className+=' glr-thinking';
    status.append(E('span',null,'GLR IA está pensando…'),tempo);
    timer=setInterval(()=>{
      if(!root.isConnected){clearInterval(timer);return;}
      const t=Math.floor((Date.now()-inicio)/1000);
      tempo.textContent=t<60?t+' s':Math.floor(t/60)+' min '+t%60+' s';
    },1000);
  }
  select.onchange=()=>{numero++;conv=null;espera(false);log.replaceChildren();};
  log.setAttribute('aria-label','Conversa com GLR IA');
  status.className='glr-status';
  const send=btn('↑',()=>form.requestSubmit(),true);
  send.setAttribute('aria-label','Enviar mensagem');
  field.rows=1;
  field.oninput=()=>{field.style.height='auto';field.style.height=Math.min(180,field.scrollHeight)+'px';};
  form.onsubmit=async ev=>{
   ev.preventDefault();const cliente=cs.find(c=>String(c.id)===select.value),msg=field.value.trim();if((g&&!cliente)||!msg||ocupado||!atual()){if(g&&!cliente)status.textContent='Selecione um cliente para começar.';return;}
   const n=++numero;
   field.value='';field.style.height='';
   tabs.recursos.open=false;
   const pergunta=E('div','tr-msg glr-pergunta',msg);
   pergunta.setAttribute('aria-label','Você');
   log.append(pergunta);
   espera(true);
   log.scrollTop=log.scrollHeight;
   status.scrollIntoView?.({block:'nearest'});
   try{const r=await window.glrApiFetch('/api/chat-central',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({acao:'enviar',fundo:false,escopo_turno:!!g,cliente_id:g?String(cliente.id):(ctx.foco||null),conversa_id:conv,mensagem:msg})});
    const j=await r.json();if(!atual()||n!==numero)return;
    if(!r.ok||!j.resposta)throw Error(j.error||'Resposta não recebida.');
    conv=j.conversa_id||null;
    const resposta=E('article','tr-msg glr-resposta'),texto=E('div','glr-texto',j.resposta);
    try{if(window.glrMarkdown)texto.innerHTML=window.glrMarkdown(j.resposta);}catch{}
    resposta.append(E('strong','glr-autor','GLR IA'),texto);
    const acompanhar=log.scrollHeight-log.scrollTop-log.clientHeight<60;
    log.append(resposta);
    espera(false);
    if(acompanhar)log.scrollTop=Math.max(0,resposta.offsetTop-16);
    if(j.execucoes?.length&&window.GLRTimExec){
      try{window.GLRTimExec.montar(log,j.execucoes);}catch{status.textContent='Não foi possível exibir os detalhes da execução.';}
    }
   }catch(e){if(atual()&&n===numero){espera(false);status.textContent='Sem confirmação da resposta. '+String(e.message||e);if(!field.value)field.value=msg;}}
   finally{if(n===numero&&ocupado)espera(false)}
  };
  const intro=E('div','glr-intro');
  const hora=new Date().getHours();
  const nome=String(g?.nome||document.querySelector('.user-info strong')?.textContent||'').trim().split(/\s+/)[0];
  const saudacao=(hora<12?'Bom dia':hora<18?'Boa tarde':'Boa noite')+(/^[\p{L}'-]+$/u.test(nome)?', '+nome:'')+'.';
  intro.append(E('h2',null,saudacao),E('p',null,'O que vamos fazer hoje?'));
  const foot=E("div","glr-foot"),input=E("div","glr-input");input.append(field,send);
  if(g)foot.append(select);
  else foot.append(E('p','tr-note',ctx.foco?(ctx.contaNome||'Cliente selecionado'):'Todos os clientes'));
  foot.append(tabs.recursos);
  field.onkeydown=e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing&&window.matchMedia('(pointer:fine)').matches){e.preventDefault();form.requestSubmit();}};
  form.append(log,status,input,foot);chat.append(intro,form);chat.classList.add('tim-comando');tabs.conversa.append(chat);addRevisao(chat,tabs);
  return chat;
  }
 }};
})();
