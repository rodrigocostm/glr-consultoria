'use strict';
(() => {
  // Atalho para a rodada já autorizada. Nunca roda na abertura ou só por interpretar texto.
  const endpoint = '/api/agente-cron?rodada=gestor-ia-comando';
  const conta = '1784778033'; // Zion Shopee
  const estados = new Map();
  const E = (tag, texto, cls) => { const e=document.createElement(tag);if(texto)e.textContent=texto;if(cls)e.className=cls;return e; };
  const botao = (texto, funcao, primario=false) => {
    const b=E('button',texto,'btn '+(primario?'btn-primary':'btn-secondary'));
    b.type='button';b.onclick=funcao;return b;
  };
  const numero = v => Number.isSafeInteger(v)&&v>=0?v:null;
  const moeda = v => new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(v);
  function montar(host,{vigente,verResultados}){
    const email=String(window._glrEmailEquipe||'').toLowerCase();
    if(!email||!vigente()||!window.glrApiFetch)return;
    const atual=()=>host.isConnected&&vigente()&&String(window._glrEmailEquipe||'').toLowerCase()===email;
    const state=estados.get(email)||{modo:'pronto'};
    estados.set(email,state);
    state.atualizar=()=>{if(atual())pintar()};
    const set = (modo,resposta) => {state.modo=modo;state.resposta=resposta;state.atualizar?.();};
    const status = E('p','','tr-note');status.setAttribute('role','status');
    const botoes = E('div','','tr-controls');
    const automatico=E('p','','tr-note');host.append(automatico,status,botoes);
    async function ler(){
      const r=await window.glrApiFetch(endpoint,{method:'GET'});
      const j=await r.json();
      if(!r.ok||!j.ok)return null;
      state.operacao=j;
      state.atualizar?.();
      return j;
    }
    async function checar(){
      const j=await ler();
      return j?.modo==='corte_limitado'&&j.rodada?.estado!=='rodando';
    }
    async function preparar(){
      if(!atual()||!['pronto','concluida','bloqueada'].includes(state.modo))return;
      set('checando');
      try{set(await checar()?'confirmacao':'bloqueada');}
      catch(_){set('bloqueada');}
    }
    async function executar(){
      if(!atual()||state.modo!=='confirmacao')return;
      set('rodando');
      try{
        if(!await checar()||!atual()){set('bloqueada');return;}
      }catch(_){set('bloqueada');return;}
      try{
        const r=await window.glrApiFetch(endpoint,{method:'POST'});
        const j=await r.json(),z=j?.resultado;
        const recibo=String(z?.conta_id||'')===conta?z.recibo_corte:null;
        if(r.status===409){set('ocupada');return;}
        if(recibo?.estado==='incerto'){set('incerta');return;}
        if(recibo?.estado==='confirmado'&&Number.isFinite(recibo.de)&&Number.isFinite(recibo.para)&&recibo.para<recibo.de){
          set('concluida',{campanhas:numero(z.campanhas),recibo,parcial:!r.ok||!j.ok});return;
        }
        if(!r.ok||!j.ok||String(z?.conta_id||'')!==conta||numero(z?.campanhas)==null||numero(z?.decisoes)!==0){set('incerta');return;}
        set('concluida',{campanhas:numero(z.campanhas)});
      }catch(_){set('incerta');}
    }
    function pintar(){
      const r=state.resposta, c=r?.recibo, n=r?.campanhas;
      host.dataset.modo=state.modo;
      botoes.replaceChildren();
      const op=state.operacao, rodada=op?.rodada;
      automatico.textContent=op?.modo==='corte_limitado'
        ? rodada?.estado==='rodando'?'Ads da Zion: rodada em andamento.':'Zion Shopee: cortes automáticos limitados ativos. A revisão manual é opcional.'
        : '';
      automatico.hidden=!automatico.textContent;

      const msg={
        pronto:'',checando:'Tim está conferindo se pode rodar a revisão da Zion.',
        confirmacao:'Somente Zion Shopee. Se houver uma campanha elegível, a revisão pode reduzir o orçamento de até uma campanha em até 15%. Não aumenta verba, pausa campanha nem muda ROAS.',
        rodando:'Tim está revisando os Ads da Zion na Shopee.',
        bloqueada:'Não consegui liberar a revisão neste momento. Nenhuma rodada foi disparada por aqui.',
        ocupada:'Já há uma rodada da Zion em andamento. Não disparei outra.',
        incerta:'A revisão ou o ajuste não foi confirmado. Confira Resultados antes de tentar novamente.',
        concluida:c
          ?'Shopee confirmou o corte em '+c.campanha+': '+moeda(c.de)+' → '+moeda(c.para)+'/dia. '+(r.parcial?'A revisão não terminou. ':'')+'O impacto no lucro ainda não foi medido.'
          :n===0?'A revisão retornou sem campanhas analisadas. Nenhum corte registrado.'
            :n+' '+(n===1?'campanha revisada':'campanhas revisadas')+'. Nenhum corte registrado.'
      };
      status.textContent=msg[state.modo]||'';
      status.hidden=!status.textContent;
      if(state.modo==='confirmacao'){
        botoes.append(botao('Confirmar revisão da Zion',executar,true),botao('Cancelar',()=>{if(atual())set('pronto')}));
      }else if(['pronto','bloqueada'].includes(state.modo)){
        botoes.append(botao('Revisar Ads da Zion',preparar,true));
      }else if(['concluida','incerta','ocupada'].includes(state.modo)){
        botoes.append(botao('Ver histórico e confirmação',verResultados));
        if(state.modo==='concluida')botoes.append(botao('Preparar nova revisão',preparar));
      }
    }
    pintar();
    if(!state.leitura){
      state.leitura=true;
      void ler().catch(()=>{});
    }
  }
  window.GLRTimRevisao={montar};
})();
