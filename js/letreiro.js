// ============================================================
// GLR Consultoria — Letreiro de faturamento no menu do topo
// ------------------------------------------------------------
// Logo depois da aba "Mais" (só versão interna, no computador): o faturamento de
// hoje da GLR fica fixo e, ao lado, os clientes com venda hoje vão trocando um a um,
// como um painel de aeroporto. Mesma conta do Vendômetro e do card do Dashboard
// (window.GLRVendometro.hojePorCliente: pedidos válidos das contas vinculadas, só dos clientes com a
// comissão do mês lançada no Financeiro dos sócios), lida
// uma vez e guardada; relê a cada 5 min com a aba visível. Mouse em cima pausa.
// O portal do cliente não tem #topnav, então nada disto aparece lá.
// ============================================================
window.GLRLetreiro = (() => {
  const TROCA = 3500, RELER = 5 * 60e3;
  const esc = t => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const R$ = v => 'R$ ' + Math.round(v || 0).toLocaleString('pt-BR');
  let el = null, dados = null, idx = 0, pausado = false, tTroca = 0, tReler = 0, lendo = false;
  const semMovimento = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

  function linhaCliente(c) {
    return `<span class="ltr-nome" title="${esc(c.nome)}">${esc(c.nome)}</span><b class="ltr-val">${R$(c.fat)}</b>`;
  }
  function pintar() {
    if (!el || !dados) return;
    el.hidden = false;
    el.querySelector('.ltr-total-val').textContent = R$(dados.fat);
    const cl = dados.clientes;
    const vaga = el.querySelector('.ltr-vaga');
    vaga.hidden = !cl.length;
    if (!cl.length) return;
    idx %= cl.length;
    const atual = vaga.querySelector('.ltr-linha:not(.ltr-sai)');
    if (atual) atual.innerHTML = linhaCliente(cl[idx]);
    else vaga.innerHTML = `<span class="ltr-linha">${linhaCliente(cl[idx])}</span>`;
    vaga.setAttribute('aria-label', `${cl[idx].nome}: ${R$(cl[idx].fat)} hoje`);
  }
  // troca de cliente: a linha atual sobe e some, a próxima entra de baixo (efeito painel de aeroporto)
  function trocar() {
    if (!el || !dados || pausado || document.hidden || dados.clientes.length < 2) return;
    idx = (idx + 1) % dados.clientes.length;
    const vaga = el.querySelector('.ltr-vaga'), velha = vaga.querySelector('.ltr-linha:not(.ltr-sai)');
    const nova = document.createElement('span');
    nova.className = 'ltr-linha' + (semMovimento() ? '' : ' ltr-entra');
    nova.innerHTML = linhaCliente(dados.clientes[idx]);
    vaga.setAttribute('aria-label', `${dados.clientes[idx].nome}: ${R$(dados.clientes[idx].fat)} hoje`);
    if (velha && !semMovimento()) { velha.classList.add('ltr-sai'); setTimeout(() => velha.remove(), 450); } else velha?.remove();
    vaga.appendChild(nova);
  }
  async function ler() {
    if (lendo || !el || !window.GLRVendometro || typeof _sb === 'undefined') return;
    if (document.hidden && dados) return;
    lendo = true;
    try {
      const r = await window.GLRVendometro.hojePorCliente();
      if (!r.contas) { setTimeout(ler, 15e3); return; } // vínculos de contas ainda não carregaram
      const antes = dados?.clientes[idx]?.id;
      dados = r;
      const i = antes ? r.clientes.findIndex(c => c.id === antes) : -1;
      idx = i >= 0 ? i : 0;
      pintar();
    } catch (e) { console.warn('[Letreiro] faturamento de hoje:', e.message); setTimeout(ler, 60e3); }
    finally { lendo = false; }
  }
  function montar() {
    const bar = document.getElementById('topnav'); if (!bar || bar.querySelector('.topnav-letreiro')) return;
    el = document.createElement('button');
    el.type = 'button'; el.className = 'topnav-letreiro'; el.hidden = true;
    el.title = 'Faturamento de hoje (pedidos válidos). Clique para abrir o Vendômetro';
    el.innerHTML = '<span class="ltr-total"><span class="ltr-ponto" aria-hidden="true"></span><span class="ltr-rot">Hoje GLR</span><b class="ltr-total-val">—</b></span><span class="ltr-vaga" role="status" aria-live="off"></span>';
    const abas = bar.querySelector('.topnav-abas');
    abas ? abas.after(el) : bar.appendChild(el);
    el.addEventListener('mouseenter', () => { pausado = true; });
    el.addEventListener('mouseleave', () => { pausado = false; });
    el.addEventListener('focus', () => { pausado = true; });
    el.addEventListener('blur', () => { pausado = false; });
    el.addEventListener('click', () => Router.navigate('vendometro'));
    clearInterval(tTroca); clearInterval(tReler);
    tTroca = setInterval(trocar, TROCA);
    tReler = setInterval(ler, RELER);
    document.addEventListener('visibilitychange', () => { if (!document.hidden && dados && Date.now() - dados.em > RELER) ler(); });
    if (typeof GLR !== 'undefined' && GLR.quandoClientes) GLR.quandoClientes(ler); else ler();
  }
  if (typeof document !== 'undefined') document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', () => setTimeout(montar, 0)) : setTimeout(montar, 0);
  return { montar, ler };
})();
