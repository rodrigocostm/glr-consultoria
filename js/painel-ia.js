// ============================================================
// GLR Consultoria — Painel único de IA (lateral)
// ------------------------------------------------------------
// Chat, Adviser, Segundo Cérebro e Escritório ficam na Central Hoje. O chat usa a mesma conversa em SSE de /api/chat-central e recebe o
// cliente em foco (seletor do topo) e a tela em que a pessoa está.
// Os endereços antigos (#chat, #adviser, #segundo-cerebro, #ia) abrem o painel
// em Hoje, nunca sobre outras páginas. O portal do cliente não usa este painel.
// ============================================================
(function () {
  if (typeof Router === 'undefined') return;
  const ABAS = [
    { id: 'chat', nome: 'Chat', largo: false },
    { id: 'adviser', nome: 'Adviser', largo: true },
    { id: 'segundo-cerebro', nome: 'Segundo Cérebro', largo: true },
    { id: 'escritorio', nome: 'Escritório', largo: true },
  ];
  Router.embutiveis = Router.embutiveis || {};
  ABAS.forEach(a => { if (Router.routes[a.id]) Router.embutiveis[a.id] = Router.embutiveis[a.id] || Router.routes[a.id]; });

  let painel = null, aba = null, voltarFoco = null, quadro = 0;
  const compacto = window.matchMedia('(max-width: 860px)');
  function ajustarJanela(){
    if(!painel || painel.hidden)return;
    painel.setAttribute('aria-modal',String(compacto.matches));
    const v=window.visualViewport;
    if(!compacto.matches || !v || Math.abs(v.scale-1)>.01){
      painel.style.removeProperty('--tim-vv-altura');
      painel.style.removeProperty('--tim-vv-topo');
    } else {
      painel.style.setProperty('--tim-vv-altura',Math.round(v.height)+'px');
      painel.style.setProperty('--tim-vv-topo',Math.max(0,Math.round(v.offsetTop))+'px');
    }
  }
  function agendarJanela(){
    if(!painel||painel.hidden||quadro)return;
    quadro=requestAnimationFrame(()=>{quadro=0;ajustarJanela();});
  }
  window.visualViewport?.addEventListener('resize',agendarJanela);
  window.visualViewport?.addEventListener('scroll',agendarJanela);
  compacto.addEventListener?.('change',agendarJanela);
  const esc = t => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  // a tela em que a pessoa está (vai junto com a pergunta do chat)
  function telaAtual() {
    const t = document.getElementById('page-title')?.textContent?.trim() || '';
    const p = Router.currentPage || '';
    const sub = document.querySelector('.perfil-sub.on, .tela-unida-abas .active')?.textContent?.trim();
    return [t || p, sub].filter(Boolean).join(' › ').slice(0, 80);
  }
  window.glrTelaAtual = telaAtual;

  function montar() {
    if (painel) return painel;
    painel = document.createElement('aside');
    painel.id = 'glr-painel-ia';
    painel.className = 'painel-ia';
    painel.setAttribute('role', 'dialog');
    painel.setAttribute('aria-label', 'Assistente de IA');
    painel.setAttribute('aria-modal', 'false');
    painel.hidden = true;
    painel.innerHTML = `<div class="painel-ia-topo">
        <div class="tabs painel-ia-abas" role="tablist" aria-label="Assistentes">${ABAS.map(a => `<button type="button" role="tab" class="tab-btn" data-aba="${a.id}">${esc(a.nome)}</button>`).join('')}</div>
        <span class="painel-ia-ctx" aria-live="polite"></span>
        <button type="button" class="icon-btn painel-ia-expandir" aria-pressed="false" aria-label="Abrir o chat em tela cheia" title="Tela cheia">⤢</button>
        <button type="button" class="icon-btn painel-ia-fechar" aria-label="Fechar o painel de IA" title="Fechar (Esc)">✕</button>
      </div>
      <div class="painel-ia-corpo"></div>`;
    document.body.appendChild(painel);
    painel.querySelectorAll('.painel-ia-abas [data-aba]').forEach(b => { b.onclick = () => abrir(b.dataset.aba); });
    painel.querySelector('.painel-ia-fechar').onclick = fechar;
    // tela cheia: o chat ocupa a tela inteira, com a lista de conversas ao lado (lembrado)
    const exp = painel.querySelector('.painel-ia-expandir');
    const cheio = on => {
      painel.classList.toggle('cheio', on); document.body.classList.toggle('painel-ia-cheio', on && !painel.hidden);
      exp.setAttribute('aria-pressed', String(on)); exp.textContent = on ? '⤡' : '⤢';
      exp.setAttribute('aria-label', on ? 'Voltar o chat para o lado da tela' : 'Abrir o chat em tela cheia');
      try { localStorage.setItem('glr_painel_ia_cheio', on ? '1' : '0'); } catch (e) {}
    };
    exp.onclick = () => cheio(!painel.classList.contains('cheio'));
    try { if (localStorage.getItem('glr_painel_ia_cheio') === '1') cheio(true); } catch (e) {}
    // Esc fecha (menos quando há um diálogo ou a busca ⌘K por cima)
    document.addEventListener('keydown', e => {
      if (e.key !== 'Escape' || e.defaultPrevented || painel.hidden) return;
      if (document.querySelector('.glr-dialogo, .cmdk.on, .modal-overlay')) return;
      fechar();
    });
    return painel;
  }

  function contexto() {
    const el = painel?.querySelector('.painel-ia-ctx');
    if (!el) return;
    const foco = (typeof GLR !== 'undefined' && GLR.ctx?.cliente?.()) || '';
    const nome = foco ? ((typeof GLR !== 'undefined' && GLR.clientes) || []).find(c => String(c.id) === foco)?.nome : '';
    el.textContent = [nome || 'Carteira toda', telaAtual()].filter(Boolean).join(' · ');
  }

  const rotaAtual = () => (window.location.hash.slice(1) || 'dashboard').split('?')[0];
  let abrirEmHoje = null;
  function abrir(id) {
    if (window._portalConfig) return;
    const a = ABAS.find(x => x.id === id) || ABAS[0];
    if (Router.currentPage !== 'dashboard' || rotaAtual() !== 'dashboard') {
      abrirEmHoje = a.id;
      window.location.replace('#dashboard');
      return;
    }
    montar();
    const jaAberto = !painel.hidden;
    if (!jaAberto) voltarFoco = document.activeElement;
    painel.hidden = false;
    painel.dataset.aba = a.id;
    ajustarJanela();
    document.body.classList.add('com-painel-ia');
    document.body.classList.toggle('painel-ia-cheio', painel.classList.contains('cheio'));
    painel.classList.toggle('largo', a.largo);
    document.body.classList.toggle('painel-ia-largo', a.largo);
    painel.querySelectorAll('.painel-ia-abas [data-aba]').forEach(b => { const on = b.dataset.aba === a.id; b.classList.toggle('active', on); b.setAttribute('aria-selected', String(on)); });
    contexto();
    if (a.id === 'chat' && window._glrChatAgente) aba = null; // "Conversar com o Adviser" abre o chat de novo, já no Adviser
    if (aba !== a.id || !painel.querySelector('.painel-ia-corpo').childElementCount) {
      aba = a.id;
      const corpo = painel.querySelector('.painel-ia-corpo');
      corpo.innerHTML = '';
      const tela = Router.embutiveis[a.id];
      if (tela) {
        try { tela({ embed: true, painel: true }, corpo); }
        catch (e) { console.error('[painel-ia]', a.id, e); corpo.innerHTML = typeof GLR !== 'undefined' && GLR.estado ? GLR.estado('erro', { erro: e, oque: a.nome }) : ''; }
      }
    }
    // no chat o foco vai para a caixa de mensagem; nas outras abas, para a própria aba
    if (!jaAberto) setTimeout(() => {
      if(painel.hidden)return;
      const alvo=compacto.matches ? painel.querySelector('.painel-ia-fechar') :
        (a.id==='chat'&&painel.querySelector('.painel-ia-corpo textarea'))||painel.querySelector('.painel-ia-abas .active');
      alvo?.focus({preventScroll:true});
    },0);
  }

  function fechar(restaurarFoco = true) {
    if (!painel || painel.hidden) return;
    painel.hidden = true;
    document.body.classList.remove('com-painel-ia', 'painel-ia-largo', 'painel-ia-cheio');
    if (restaurarFoco && voltarFoco && voltarFoco.isConnected) voltarFoco.focus();
    voltarFoco = null;
  }
  const alternar = id => (painel && !painel.hidden && (!id || id === aba)) ? fechar() : abrir(id || aba || 'chat');

  window.GLRPainelIA = { abrir, fechar, alternar, telaAtual, aberto: () => !!painel && !painel.hidden };

  // Links antigos continuam válidos, mas abrem dentro de Hoje.
  const abrirPorEndereco = id => (params, el) => {
    if (window._portalConfig) { el.innerHTML = ''; return; }
    abrir(id);
  };
  ABAS.forEach(a => { if (Router.embutiveis[a.id]) Router.register(a.id, abrirPorEndereco(a.id)); });
  Router.register('ia', abrirPorEndereco('chat'));

  window.addEventListener('glr:cliente', () => { if (painel && !painel.hidden) contexto(); });
  window.addEventListener('hashchange', () => {
    if (rotaAtual() !== 'dashboard') {
      fechar(false);
      return;
    }
    setTimeout(() => {
      if (rotaAtual() !== 'dashboard' || Router.currentPage !== 'dashboard') return;
      if (abrirEmHoje) {
        const id = abrirEmHoje; abrirEmHoje = null;
        abrir(id);
      } else if (painel && !painel.hidden) contexto();
    }, 0);
  });
})();
