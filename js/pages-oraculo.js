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
 let ativo=null, chaveAtiva='';
 window.GLROraculo={montar(el,ctx={}){
  if(window._portalConfig||window._glrAcessoPronto!==true){el.textContent='Tela exclusiva da equipe GLR.';return;}
  const g=gestor(window._glrEmailEquipe,GLR.gestores||[]);
  const carteira=g?(GLR.clientes||[]).filter(c=>String(c.gestorId)===String(g.id)&&!GLR.clienteInativo?.(c)).map(c=>String(c.id)).sort().join(','):'';
  const chave=String(window._glrEmailEquipe||'')+'|'+String(g?.id||'')+'|'+String(ctx.foco||'')+'|'+carteira;
  if(g&&ativo&&chave===chaveAtiva){el.replaceChildren(ativo);return;}
  const E=(k,c,t)=>{const e=document.createElement(k);if(c)e.className=c;if(t!=null)e.textContent=t;return e};
  const root=E('main','tr-ia'),style=E('style',null,`.tr-ia{max-width:1150px;margin:auto;display:grid;gap:14px;padding:4px 0 22px}.tr-ia h1,.tr-ia h2,.tr-ia p{margin:0}.tr-ia h1{font-size:clamp(1.7rem,5vw,2.4rem)}.tr-ia h2{font-size:1.05rem}.tr-box{border:1px solid var(--border);background:var(--bg-card);border-radius:15px;padding:14px;display:grid;gap:9px;min-width:0}.tr-top{border-left:4px solid var(--accent)}.tr-note{color:var(--text-secondary);font-size:.86rem;overflow-wrap:anywhere}.tr-controls{display:flex;align-items:center;flex-wrap:wrap;gap:7px}.tr-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(260px,100%),1fr));gap:9px}.tr-brief{padding:10px 0;border-top:1px solid var(--border);display:grid;gap:3px}.tr-ia summary{font-weight:700;cursor:pointer}.tr-ia ul{padding-left:20px;margin:5px 0}.tr-ia li{padding:3px 0;overflow-wrap:anywhere}.tr-chat{display:grid;gap:8px;min-width:0}.tr-replies{white-space:pre-wrap;overflow-wrap:anywhere;max-height:340px;overflow:auto;display:grid;gap:7px}.tr-msg{background:var(--bg-subtle);border-radius:10px;padding:8px 10px}.tr-chat textarea{width:100%;min-height:67px}.tr-ia .tr-replies:empty{display:none}.tr-urgente{font-weight:650;color:var(--text-primary)}`);
  ativo=root;chaveAtiva=chave;
  style.textContent+=`.tr-ia .tr-top{background:linear-gradient(122deg,color-mix(in srgb,#6551df 13%,var(--bg-card)),var(--bg-card) 72%);box-shadow:0 8px 22px #4933ab15;border-left-color:#7964f0}.tr-kicker{font-size:.68rem;font-weight:800;color:var(--accent);letter-spacing:.12em;text-transform:uppercase}.tr-ia details.tr-box{cursor:default}.tr-ia details.tr-box>summary{color:var(--text-primary)}.tr-ia .tr-board{grid-template-columns:repeat(auto-fit,minmax(min(180px,100%),1fr))}.tr-stat{padding:8px 10px;background:color-mix(in srgb,#7964f0 8%,var(--bg-card));border:1px solid var(--border);border-radius:11px}.tr-stat b{display:block;font-size:1.15rem}.tr-ia .tr-mini{font-size:.78rem;color:var(--text-secondary)}`;
  root.append(style);el.replaceChildren(root);
  const btn=(t,f,principal=false)=>{const b=E('button','btn '+(principal?'btn-primary':'btn-secondary'),t);b.type='button';b.onclick=f;return b};
  const nav=(t,r)=>btn(t,()=>Router.navigate(r));
  const panel=(t,cls='')=>{const e=E('section','tr-box '+cls);e.append(E('h2',null,t));return e};
  if(!g){
    const x=E('section','tr-box tr-top');x.append(E('span','tr-kicker','GLR · Central da operação'),E('h1',null,'Oráculo da Operação'));
    x.append(E('p','tr-note','Acompanhe prioridades e converse com a IA sem sair do painel interno.'));
    const grid=E('div','tr-grid tr-board');for(const [rot,n] of [[ctx.foco?'Clientes neste recorte':'Clientes com dados',ctx.clientes],['Em atenção',ctx.atencao],['Tarefas abertas',ctx.pendentes]]){const t=E('div','tr-stat');t.append(E('b',null,Number.isFinite(n)?n:'—'),E('span','tr-mini',rot));grid.append(t);}
    const a=E('div','tr-controls');a.append(btn('Conversar com o Oráculo',()=>{if(window.GLRPainelIA?.alternar)window.GLRPainelIA.alternar('chat');else Router.navigate('chat')},true),nav('Ver trabalho planejado','plano-acao'),nav('Ver entregas e execuções','gestor-ia'));
    x.append(grid,a,E('p','tr-note','Para obter o turno filtrado da sua carteira, vincule o e-mail deste login ao cadastro de gestores.'));root.append(x);return;
  }
  const rec=recorte(g,GLR.clientes||[],GLR.tarefas||[],c=>GLR.clienteInativo?.(c)===true);
  const f=rec.clientes.find(c=>String(c.id)===String(ctx.foco||''));
  const cs=f?[f]:rec.clientes, ts=f?rec.tarefas.filter(t=>t.clienteId?String(t.clienteId)===String(f.id):norm(t.cliente)===norm(f.nome)):rec.tarefas;
  const open=ts.filter(t=>t.status!=='concluida'&&t.status!=='cancelada');
  const partes=Object.fromEntries(new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()).map(p=>[p.type,p.value]));
  const hoje=partes.year+'-'+partes.month+'-'+partes.day;
  const urg=t=>t.status==='atrasada'||(/^20\d\d-\d\d-\d\d$/.test(t.prazo||'')&&t.prazo<=hoje);
  const topo=E('section','tr-box tr-top');topo.append(E('span','tr-kicker','GLR · Turno do gestor'),E('h1',null,'Oráculo da Operação'));
  const board=E('div','tr-grid tr-board');
  for(const [rot,n] of [[f?'Cliente neste recorte':'Clientes na sua carteira',cs.length],['Tarefas em aberto',open.length],['Hoje ou atrasadas',open.filter(urg).length]]){
    const p=E('div','tr-stat');p.append(E('b',null,n),E('span','tr-mini',rot));board.append(p);
  }
  topo.append(board,btn('Atualizar meu turno',()=>{chaveAtiva='';window.GLROraculo.montar(root.parentElement,ctx);}));root.append(topo);
  const chat=panel('Dê a direção para a IA'),form=E('form','tr-chat'),select=E('select','form-control'),field=E('textarea','form-control'),log=E('div','tr-replies'),status=E('p','tr-note');
  log.setAttribute('role','log');status.setAttribute('role','status');select.setAttribute('aria-label','Cliente da conversa');field.setAttribute('aria-label','Mensagem para a IA');field.placeholder='Ex.: quais trabalhos de catálogo estão travando este cliente?';field.maxLength=1200;
  let op=E('option',null,'Selecione um cliente da sua carteira');op.value='';select.append(op);
  for(const c of [...cs].sort((a,b)=>String(a.nome).localeCompare(String(b.nome),'pt-BR'))){let o=E('option',null,c.nome);o.value=String(c.id);select.append(o)}
  if(cs.length===1)select.value=String(cs[0].id);
  let conv=null,numero=0,ocupado=false;const atual=()=>root.isConnected&&!window._portalConfig&&Router.currentPage==='dashboard';
  select.onchange=()=>{numero++;conv=null;ocupado=false;log.replaceChildren();status.textContent='';};
  const send=btn('Enviar à IA',()=>form.requestSubmit(),true);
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
  form.append(select,log,field,send,status);chat.append(form,E('p','tr-note','O chat consulta e prepara a decisão. Só os fluxos já autorizados executam mudanças; nenhum comando amplia as permissões.'));root.append(chat);
  const proj=E('details','tr-box');const contas=E('div');proj.append(E('summary',null,'Projeções da sua carteira'),contas);root.append(proj);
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
  }fila.append(grid);root.append(fila);
  if(cs.some(c=>String(c.id)==='11')){const z=panel('Execuções e entregas da Zion');z.append(E('p','tr-note','Acompanhe os cortes confirmados na Shopee, a fila de reposição e a conferência de margem por variação.'),nav('Abrir execução e recibos','gestor-ia'));root.append(z);}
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