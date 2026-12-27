(function(root){
  const brl = new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'});
  const moeda = n => brl.format(n/100);
  const hoje = () => new Date(Date.now()-3*3600e3).toISOString().slice(0,10);
  function valor(texto){
    const s=String(texto).trim().replace(/^R\$\s*/, '');
    if (!/^(?:\d{1,3}(?:\.\d{3})+|\d+)(?:,\d{1,2})?$/.test(s)) return null;
    const [inteiro,dec=''] = s.replace(/\./g,'').split(',');
    const c=Number(inteiro)*100+Number(dec.padEnd(2,'0'));
    return Number.isSafeInteger(c) && c>0 && c<=2000000000 ? c : null;
  }
  function mes(m){
    if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(m)) return null;
    const [a,n]=m.split('-').map(Number);
    return [m+'-01',new Date(Date.UTC(a,n,1)).toISOString().slice(0,10)];
  }
  function totais(linhas){
    let recebidas=0,pagas=0,receber=0,pagar=0;
    for (const x of linhas){
      if(x.situacao==='realizado'){ if(x.tipo==='entrada') recebidas+=x.valor_centavos; else pagas+=x.valor_centavos; }
      if(x.situacao==='pendente'){ if(x.tipo==='entrada') receber+=x.valor_centavos; else pagar+=x.valor_centavos; }
    }
    return {recebidas,pagas,receber,pagar,resultado:recebidas-pagas,margem:recebidas>0?(recebidas-pagas)/recebidas:null};
  }
  function projetar(t){
    const receita=t.recebidas+t.receber;
    const resultado=receita-t.pagas-t.pagar;
    return {resultado,margem:receita>0?resultado/receita:null};
  }
  const SITUACOES=[['','Todas'],['receber','A receber'],['pagar','A pagar'],['recebido','Recebido'],['pago','Pago'],['cancelado','Cancelado']];
  const TIPO_DA_SITUACAO={receber:'entrada',recebido:'entrada',pagar:'saida',pago:'saida'};
  function chaveSituacao(x){
    if(x.situacao==='pendente') return x.tipo==='entrada'?'receber':'pagar';
    if(x.situacao==='realizado') return x.tipo==='entrada'?'recebido':'pago';
    return 'cancelado';
  }
  function filtrar(linhas,movimentacao,situacao){
    return linhas.filter(x=>(!movimentacao||x.tipo===movimentacao)&&(!situacao||chaveSituacao(x)===situacao));
  }
  const atrasado=(x,dia=hoje())=>x.tipo==='entrada'&&x.situacao==='pendente'&&!!x.data&&x.data<dia;
  const utils={moeda,hoje,valor,mes,totais,projetar,chaveSituacao,filtrar,atrasado,SITUACOES,TIPO_DA_SITUACAO};
  if(typeof module!=='undefined'&&module.exports){module.exports=utils;return;}

  const db = () => typeof _sb==='undefined' ? null : _sb;
  const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const COLS='id,data,competencia,tipo,categoria,descricao,valor_centavos,situacao,atualizado_em';
  const SALDO='A projeção soma os valores realizados e pendentes do mês, sem os cancelados. A margem é o resultado dividido pelas entradas.';
  const estados=['pendente','realizado','cancelado'];
  const tomMov=x=>x.tipo==='entrada'?'fs-verde':'fs-vermelho';
  const tomStatus=x=>x.situacao==='realizado'?tomMov(x):x.situacao==='pendente'?'fs-pendente':'fs-neutro';
  const status=x=>x.situacao==='pendente'?(x.tipo==='entrada'?'A receber':'A pagar'):x.situacao==='realizado'?(x.tipo==='entrada'?'Recebido':'Pago'):'Cancelado';
  async function permitido(){
    if(!db()||root._portalConfig) return false;
    const {data,error}=await db().from('glr_fin_socios_acesso').select('user_id').limit(1).maybeSingle();
    return !error && data?.user_id || null;
  }
  const link=()=>document.getElementById('nav-fin-socios');
  let revisaoLink=0;
  function esconderLink(){revisaoLink++;if(link())link().style.display='none';}
  async function atualizarLink(){
    const rev=++revisaoLink;
    try { const ok=await permitido(); if(rev===revisaoLink&&link())link().style.display=ok?'':'none'; }catch{}
  }
  db()?.auth.onAuthStateChange(ev=>{
    esconderLink();
    if(ev!=='SIGNED_OUT') setTimeout(atualizarLink,0);
  });
  root.addEventListener('hashchange',atualizarLink);
  setTimeout(atualizarLink,0);

  Router.register('financeiro-socios',(_,el)=>{
    const tag = {};
    root._glrFinSocios = tag;
    if(root._portalConfig){el.textContent='Acesso restrito.';return;}
    let m=hoje().slice(0,7), itens=[], ordem=0, filtro='', filtroSit='', edit=null, chaveNovo=null, gravando=false, socioAtivo=null, cofre=null;
    const atual=()=>root._glrFinSocios===tag&&Router.currentPage==='financeiro-socios'&&el.isConnected;
    const limpar=()=>{itens=[];edit=null;chaveNovo=null;socioAtivo=null;cofre=null;ordem++;if(atual())el.textContent='Acesso restrito.';};
    const auth=db()?.auth.onAuthStateChange((ev,session)=>{
      if(!atual()){auth?.data?.subscription?.unsubscribe();return;}
      if(ev==='SIGNED_OUT' || (socioAtivo && session?.user?.id !== socioAtivo)) { limpar(); return; }
      if(ev==='USER_UPDATED') setTimeout(async()=>{
        if (atual() && !await permitido().catch(()=>false)) limpar();
      },0);
    });
    const isoBr=x=>x ? x.split('-').reverse().join('/') : 'Sem dia';
    const mensagem=t=>{const a=el.querySelector('[data-fs-msg]');if(a)a.textContent=t;};
    function pedirPin(){
      if(!atual())return;
      itens=[];edit=null;chaveNovo=null;cofre=null;
      el.innerHTML=`<div class="page"><section class="card" style="padding:20px;max-width:440px;margin:24px auto">
        <h1>Contas a Pagar e Receber</h1><p>Digite o PIN para abrir esta área.</p>
        <form><label>PIN <input name="pin" type="password" inputmode="numeric" autocomplete="off" pattern="[0-9]{4}" maxlength="4" required class="form-input"></label>
        <button type="submit" class="btn btn-primary" style="margin-top:12px">Desbloquear</button><p role="status" data-fs-msg></p></form></section></div>`;
      const f=el.querySelector('form'), input=f.elements.pin, btn=f.querySelector('button');
      f.onsubmit=async e=>{
        e.preventDefault();if(btn.disabled)return;
        const pin=input.value;input.value='';btn.disabled=true;
        try{
          const {data,error}=await db().rpc('glr_fin_socios_desbloquear',{p_pin:pin});
          if(!atual()||!f.isConnected)return;
          if(error||!data?.token){
            mensagem(data?.erro==='bloqueado'?'Muitas tentativas. Aguarde 15 minutos.':data?.erro==='incorreto'?'PIN incorreto.':'Não consegui desbloquear esta área.');
            return;
          }
          cofre = root.supabase.createClient(SUPABASE_URL,SUPABASE_KEY,{
            accessToken:async()=> (await db().auth.getSession()).data?.session?.access_token || null,
            db:{retry:false},global:{headers:{'x-glr-fin-unlock':data.token}}
          });
          await carregar();
        }catch{if(atual()&&f.isConnected)mensagem('Não consegui desbloquear esta área.');}
        finally{btn.disabled=false;}
      };
    }
    async function desbloqueado(){
      if(!cofre)return false;
      const {data,error}=await cofre.rpc('glr_fin_socios_desbloqueado');
      return !error&&data===true;
    }
    async function carregar(manterTela=false){
      const r=++ordem;
      itens=[]; edit=null; chaveNovo=null;
      if(!manterTela) el.innerHTML='<div class="page"><p role="status">Conferindo acesso…</p></div>';
      try{
        const usuario = await permitido();
        if(!atual()||r!==ordem)return;
        if(!usuario){limpar();esconderLink();return;}
        socioAtivo=usuario;
        if(!await desbloqueado()){if(atual()&&r===ordem)pedirPin();return;}
        if(!atual()||r!==ordem)return;
        const [ini]=mes(m), lista=[];
        for(let i=0;i<10000;i+=500){
          const {data,error}=await cofre.from('glr_fin_socios_lancamentos').select(COLS)
            .eq('competencia',ini).order('data',{ascending:false,nullsFirst:false}).order('id').range(i,i+499);
          if(!atual()||r!==ordem)return;
          if(error||!Array.isArray(data))throw Error('Não consegui carregar os lançamentos.');
          lista.push(...data);
          if(data.length<500)break;
          if(i===9500)throw Error('Há lançamentos demais para consolidar este mês.');
        }
        if(atual()&&r===ordem){itens=lista;render();if(manterTela&&typeof manterTela==='string')[...el.querySelectorAll('[data-fs-id]')].find(tr=>tr.dataset.fsId===manterTela)?.scrollIntoView?.({block:'nearest'});}
      }catch(e){if(atual()&&r===ordem){el.innerHTML='<div class="page"><p role="alert">Não consegui abrir o financeiro. Tente novamente.</p><button type="button" class="btn">Tentar novamente</button></div>';el.querySelector('button').onclick=carregar;}}
    }
    function render(){
      const t=totais(itens), vis=filtrar(itens,filtro,filtroSit), diaHoje=hoje();
      const proj=projetar(t);
      const tom=proj.resultado>0?'fs-verde':proj.resultado<0?'fs-vermelho':'';
      const pct=n=>n==null?'—':n.toLocaleString('pt-BR',{style:'percent',minimumFractionDigits:2,maximumFractionDigits:2});
      const kpi=(rot,num,tom="")=>`<div class="card fs-kpi ${tom}"><span>${rot}</span><strong>${num}</strong></div>`;
      const kpiFiltro=(sit,rot,num)=>`<button type="button" class="card fs-kpi fs-pendente fs-kpi-filtro" data-fs-kpi="${sit}" aria-pressed="${filtroSit===sit}" title="Mostrar só ${rot}"><span>${rot}</span><strong>${num}</strong></button>`;
      const somaVis=vis.reduce((a,x)=>a+x.valor_centavos,0);
      const resumo=(filtro||filtroSit)?`<p class="fs-resumo" role="status">${vis.length} ${vis.length===1?'lançamento':'lançamentos'} · ${moeda(somaVis)} <button type="button" class="btn btn-ghost btn-sm" data-fs-limpar>Limpar filtros</button></p>`:'';
      el.innerHTML=`<div class="page fs">
        <div class="fs-head"><div><h1>Contas a Pagar e Receber</h1><p>Caixa da GLR · acesso restrito</p></div>
        <div class="fs-acoes"><label>Mês <input type="month" value="${esc(m)}" data-fs-mes></label><button type="button" class="btn btn-primary" data-fs-novo>Novo lançamento</button></div></div>
        <div class="fs-kpis">${kpi('Recebido',moeda(t.recebidas),'fs-verde')}${kpi('Pago',moeda(t.pagas),'fs-vermelho')}${kpi('Resultado realizado',moeda(t.resultado))}
          ${kpi('Margem realizada',pct(t.margem))}
          ${kpiFiltro('receber','A receber',moeda(t.receber))}${kpiFiltro('pagar','A pagar',moeda(t.pagar))}
          ${kpi('Resultado projetado',moeda(proj.resultado),tom)}${kpi('Margem projetada',pct(proj.margem),tom)}</div>
        <p>${SALDO}</p>
        ${edit?.id?'':'<section data-fs-form></section>'}
        <div class="card fs-lista"><div class="fs-head"><h2>Lançamentos</h2><div class="fs-filtros"><label>Movimentação <select data-fs-filtro><option value="">Todas</option><option value="entrada"${filtro==='entrada'?' selected':''}>Entradas</option><option value="saida"${filtro==='saida'?' selected':''}>Saídas</option></select></label>
        <label>Situação <select data-fs-situacao>${SITUACOES.map(([v,r])=>`<option value="${v}"${filtroSit===v?' selected':''}>${r}</option>`).join('')}</select></label></div></div>${resumo}
        <div class="fs-scroll"><table><thead><tr><th>Data</th><th>Movimentação</th><th>Plano de contas</th><th>Descrição</th><th>Valor</th><th>Situação</th><th></th></tr></thead><tbody>
        ${vis.length?vis.map((x,i)=>`<tr data-fs-id="${esc(x.id)}"${edit?.id===x.id?' class="fs-editando"':''}><td>${isoBr(x.data)}</td><td><span class="fs-selo ${tomMov(x)}">${x.tipo==='entrada'?'Entrada':'Saída'}</span></td><td>${esc(x.categoria)}</td><td>${esc(x.descricao)}</td><td class="fs-valor ${tomMov(x)}">${moeda(x.valor_centavos)}</td><td><span class="fs-selo ${tomStatus(x)}">${status(x)}</span>${atrasado(x,diaHoje)?' <span class="fs-selo fs-vermelho fs-atrasado">Atrasado</span>':''}</td><td class="fs-opcoes"><button type="button" class="btn btn-ghost btn-sm fs-excluir" data-fs-excluir="${i}" title="Excluir lançamento" aria-label="Excluir ${esc(x.categoria)} de ${moeda(x.valor_centavos)}">×</button> <button type="button" class="btn btn-ghost btn-sm" data-fs-editar="${i}">Editar</button></td></tr>${edit?.id===x.id?'<tr class="fs-linha-form"><td colspan="7"><section data-fs-form></section></td></tr>':''}`).join(''):'<tr><td colspan="7">Sem lançamentos neste recorte.</td></tr>'}</tbody></table></div></div>
        <style>
        .fs h1{margin:0;font-size:22px}.fs h2{margin:0;font-size:16px}.fs p{font-size:13px;color:var(--text-muted)}
        .fs .fs-opcoes{white-space:nowrap}
        .fs .fs-excluir{color:var(--red,#dc2626);font-size:22px;line-height:1;min-width:36px;min-height:36px;padding:4px;vertical-align:middle}
        .fs .fs-excluir:hover,.fs .fs-excluir:focus-visible{background:rgba(220,38,38,.1)}
        .fs-head,.fs-acoes{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
        .fs-kpis{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;margin-top:14px;container-type:inline-size}
        @container (max-width:640px){.fs-kpis .fs-kpi{grid-column:span 2;padding:9px}.fs-kpis .fs-kpi strong{font-size:clamp(13px,4.6cqw,17px);overflow-wrap:anywhere}}
        .fs-kpi{padding:12px;display:grid;gap:4px}.fs-kpi span{font-size:12px;color:var(--text-muted)}.fs-kpi strong{font-size:17px}
        .fs-verde{--fs-tom:var(--green,#16a34a)}.fs-vermelho{--fs-tom:var(--red,#dc2626)}.fs-pendente{--fs-tom:var(--yellow,#b45309)}.fs-neutro{--fs-tom:var(--text-muted,#64748b)}
        .fs-selo,.fs-valor,.fs-kpi strong{color:color-mix(in srgb,var(--fs-tom,var(--text-primary)) 65%,var(--text-primary))}
        .fs-selo{display:inline-block;white-space:nowrap;border-radius:99px;font-size:11px;font-weight:700;padding:3px 9px;background:color-mix(in srgb,var(--fs-tom) 14%,var(--bg-card))}
        .fs-valor{white-space:nowrap;font-variant-numeric:tabular-nums;font-weight:650}
        .fs-kpi-filtro{font:inherit;text-align:left;cursor:pointer;color:inherit;border:1px solid var(--border)}
        .fs-kpi-filtro[aria-pressed="true"]{outline:2px solid var(--fs-tom);outline-offset:-2px}
        .fs-filtros{display:flex;gap:10px;flex-wrap:wrap}.fs-filtros label{display:flex;align-items:center;gap:6px;font-size:13px}
        .fs-resumo{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:8px 0 0}
        .fs-atrasado{margin-left:4px}
        .fs-lista,.fs-form{padding:14px;margin:14px 0}
        .fs tr.fs-editando td{background:color-mix(in srgb,var(--yellow,#b45309) 8%,transparent)}
        .fs tr.fs-linha-form>td{padding:0 0 8px}.fs tr.fs-linha-form .fs-form{margin:6px 0;max-width:calc(100vw - 48px);position:sticky;left:0}.fs-scroll{overflow:auto}
        .fs table{width:100%;border-collapse:collapse;font-size:13px;min-width:680px;margin-top:8px}.fs th,.fs td{padding:8px;text-align:left;border-bottom:1px solid var(--border)}
        .fs input,.fs select{color:var(--text-primary);background:var(--bg-card);border:1px solid var(--border);border-radius:7px;padding:7px;min-width:0}
        .fs-form-fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:8px;margin:10px 0}
        .fs-form label{display:grid;gap:4px;font-size:12px}
        </style></div>`;
      el.querySelector('[data-fs-mes]').onchange=e=>{if(!gravando&&mes(e.target.value)){m=e.target.value;carregar();}};
      const aplicarSituacao=(sit,rolar)=>{
        filtroSit=sit;
        const tipo=TIPO_DA_SITUACAO[sit];
        if(tipo&&filtro&&filtro!==tipo) filtro='';
        render();
        if(rolar) el.querySelector('.fs-lista')?.scrollIntoView({behavior:'smooth',block:'start'});
      };
      el.querySelector('[data-fs-filtro]').onchange=e=>{
        if(gravando)return;
        filtro=e.target.value;
        const tipo=TIPO_DA_SITUACAO[filtroSit];
        if(tipo&&filtro&&filtro!==tipo) filtroSit='';
        render();
      };
      el.querySelector('[data-fs-situacao]').onchange=e=>{if(!gravando)aplicarSituacao(e.target.value,false);};
      el.querySelectorAll('[data-fs-kpi]').forEach(b=>b.onclick=()=>{if(!gravando){const s=b.dataset.fsKpi;aplicarSituacao(filtroSit===s?'':s,filtroSit!==s);}});
      const limparF=el.querySelector('[data-fs-limpar]');
      if(limparF) limparF.onclick=()=>{if(!gravando){filtro='';filtroSit='';render();}};
      el.querySelector('[data-fs-novo]').onclick=()=>{if(!gravando){edit={data:hoje().slice(0,7)===m?hoje():m+'-01',tipo:'entrada',situacao:'pendente'};chaveNovo=crypto.randomUUID();render();el.querySelector('[data-fs-form]')?.scrollIntoView?.({behavior:'smooth',block:'nearest'});}};
      el.querySelectorAll('[data-fs-excluir]').forEach(b=>b.onclick=async()=>{
        if(gravando||!atual())return;
        const x=vis[Number(b.dataset.fsExcluir)];
        if(edit && edit.id!==x.id){root.alert('Salve ou feche o lançamento aberto antes de excluir outro.');return;}
        if(!root.confirm(`Excluir este lançamento de ${m.slice(5)}/${m.slice(0,4)}?\n\n${x.categoria} · ${moeda(x.valor_centavos)}\n${isoBr(x.data)} · ${status(x)}\n${x.descricao||''}\n\nEsta ação não pode ser desfeita.`))return;
        gravando=true;b.disabled=true;
        try{
          if(!socioAtivo||await permitido()!==socioAtivo||!atual()){limpar();esconderLink();return;}
          if(!await desbloqueado()){pedirPin();return;}
          if(!atual()||!b.isConnected)return;
          const {data,error}=await cofre.rpc('glr_fin_socios_excluir',{p_id:x.id,p_atualizado_em:x.atualizado_em});
          if(!atual())return;
          if(error)throw error;
          if(data!==true)root.alert('O lançamento foi alterado ou removido. Confira a lista atualizada.');
          await carregar(true);
        }catch{
          if(atual()){root.alert('Não foi possível confirmar a exclusão. Confira a lista atualizada.');await carregar(true);}
        }finally{gravando=false;b.disabled=false;}
      });
      el.querySelectorAll('[data-fs-editar]').forEach(b=>b.onclick=()=>{if(!gravando){edit=vis[Number(b.dataset.fsEditar)];chaveNovo=null;render();el.querySelector('.fs-linha-form')?.scrollIntoView?.({behavior:'smooth',block:'nearest'});}});
      form();
    }
    function form(){
      const slot=el.querySelector('[data-fs-form]');if(!slot)return;
      if(!edit){slot.innerHTML='';return;}
      const x=edit;
      slot.innerHTML=`<form class="card fs-form"><h2>${x.id?'Editar':'Novo'} lançamento</h2><div class="fs-form-fields">
      <label>Data (opcional)<input type="date" name="data" min="2000-01-01" max="2099-12-31" value="${esc(x.data)}"></label>
      <label>Movimentação<select name="tipo"><option value="entrada">Entrada</option><option value="saida"${x.tipo==='saida'?' selected':''}>Saída</option></select></label>
      <label>Plano de contas<input name="categoria" maxlength="100" required value="${esc(x.categoria)}"></label>
      <label>Descrição<input name="descricao" maxlength="300" value="${esc(x.descricao)}"></label>
      <label>Valor (R$)<input name="valor" inputmode="decimal" required value="${x.valor_centavos?esc(moeda(x.valor_centavos).replace(/^R\$\s*/,'')):''}"></label>
      <label>Situação<select name="situacao">${estados.map(v=>`<option value="${v}"${v===x.situacao?' selected':''}>${status({tipo:x.tipo,situacao:v})}</option>`).join('')}</select></label></div>
      <div class="fs-acoes"><button type="submit" class="btn btn-primary">Confirmar lançamento</button><button type="button" class="btn" data-fs-cancelar>Fechar</button></div><p role="status" data-fs-msg></p></form>`;
      slot.querySelector('[data-fs-cancelar]').onclick=()=>{if(!gravando){edit=null;render();}};
      const campoTipo=slot.querySelector('[name="tipo"]');
      const campoSituacao=slot.querySelector('[name="situacao"]');
      campoTipo.onchange=()=>{
        for(const op of campoSituacao.options){
          op.textContent=status({tipo:campoTipo.value,situacao:op.value});
        }
      };
      slot.querySelector('form').onsubmit=async e=>{
        e.preventDefault();if(gravando)return;
        const f=new FormData(e.target), v=valor(f.get('valor')), cat=String(f.get('categoria')).trim();
        if(!v||!cat){mensagem('Informe um valor positivo e o plano de contas. Ex.: 1.250,50.');return;}
        const dia=f.get('data') || null, competencia=dia ? dia.slice(0,7)+'-01' : m+'-01';
        const payload={data:dia,competencia,tipo:f.get('tipo'),categoria:cat,descricao:String(f.get('descricao')).trim(),valor_centavos:v,situacao:f.get('situacao')};
        const btn=e.target.querySelector('[type=submit]');btn.disabled=true;gravando=true;mensagem('Confirmando…');
        try{
          if(!socioAtivo || await permitido() !== socioAtivo || !atual() || edit !== x){limpar();esconderLink();return;}
          if(!await desbloqueado()){pedirPin();return;}
          if(!atual()||edit!==x)return;
          const t=cofre.from('glr_fin_socios_lancamentos');
          const q=x.id?t.update(payload).eq('id',x.id).eq('atualizado_em',x.atualizado_em):t.insert({...payload,id:chaveNovo});
          const {data,error}=await q.select('id').maybeSingle();
          if(!atual())return;
          if(error?.code==='23505'){mensagem('Este envio já pode ter sido registrado. Recarregue e confira antes de lançar de novo.');return;}
          if(error||!data){mensagem(x.id?'Não confirmei a edição. Reabra o lançamento e confira a versão salva.':'Não confirmei o lançamento. Confira antes de tentar de novo.');return;}
          const voltarPara=x.id||data.id;
          m=payload.competencia.slice(0,7);await carregar(String(voltarPara));
        }catch{mensagem('Não confirmei o salvamento. Confira o mês antes de repetir.');}
        finally{gravando=false;btn.disabled=false;}
      };
    }
    carregar();
  });
})(typeof window==='undefined'?globalThis:window);
