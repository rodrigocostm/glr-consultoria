'use strict';
// ============================================================
// GLR Consultoria — Cartão "Confirmar e executar" do Tim
// ------------------------------------------------------------
// O Tim prepara a promoção no chat (api/_tim-execucao.js) e a resposta traz
// `execucoes`. Este cartão mostra o que vai mudar e só executa no clique de
// Confirmar (acao 'executar' em /api/chat-central). Usado no chat
// (js/pages-chat.js, também no painel lateral) e no Tim do dashboard
// (js/pages-oraculo.js).
// ============================================================
(() => {
  const E = (tag, cls, texto) => { const e = document.createElement(tag); if (cls) e.className = cls; if (texto != null) e.textContent = texto; return e; };
  const ROT = { pendente: 'Aguardando sua confirmação', executando: 'Executando…', executada: 'Executado', falhou: 'Não executado', cancelada: 'Cancelado', expirada: 'Expirado', nao_confirmada: 'Pausa não confirmada', ja_pausada: 'Já pausado' };

  async function chamar(corpo) {
    let r;
    if (window.glrApiFetch) r = await window.glrApiFetch('/api/chat-central', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
    else {
      const { data } = await _sb.auth.getSession();
      r = await fetch('/api/chat-central', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${data?.session?.access_token || ''}` }, body: JSON.stringify(corpo) });
    }
    const j = await r.json().catch(() => ({}));
    return { ok: r.ok && j.ok !== false, ...j, texto: j.texto || j.error || `HTTP ${r.status}` };
  }

  // x: { id, titulo, linhas, aviso, expira_em, status, resultado } — é atualizado no lugar
  function cartao(x) {
    const box = E('div', 'tim-exec');
    box.setAttribute('role', 'group'); box.setAttribute('aria-label', 'Execução preparada pelo Tim');
    const pintar = () => {
      const st = x.status === 'pendente' && Date.parse(x.expira_em) < Date.now() ? 'expirada' : (x.status || 'pendente');
      box.dataset.status = st;
      box.replaceChildren();
      const topo = E('div', 'tim-exec-topo');
      topo.append(E('b', null, x.titulo || 'Promoção'), E('span', 'tim-exec-st', (x.tipo === 'shopee_pausa_anuncio' && st === 'executada') ? 'Pausado' : (ROT[st] || st)));
      const ul = E('ul', 'tim-exec-linhas');
      for (const l of x.linhas || []) ul.append(E('li', null, l));
      box.append(topo, ul);
      if (x.aviso && st === 'pendente') box.append(E('p', 'tim-exec-aviso', x.aviso));
      if (x.resultado) { const p = E('p', 'tim-exec-res', x.resultado); p.setAttribute('role', 'status'); box.append(p); }
      if (st === 'pendente') {
        const acoes = E('div', 'tim-exec-acoes');
        const ok = E('button', 'btn btn-primary btn-sm', 'Confirmar e executar'), nao = E('button', 'btn btn-secondary btn-sm', 'Cancelar');
        ok.type = nao.type = 'button';
        ok.onclick = async () => {
          ok.disabled = nao.disabled = true; x.status = 'executando'; pintar();
          try { const r = await chamar({ acao: 'executar', execucao_id: x.id }); x.status = r.status || (r.ok ? 'executada' : 'falhou'); x.resultado = r.texto; }
          catch (e) { x.status = 'falhou'; x.resultado = 'Não consegui falar com o servidor. Confira no anúncio antes de tentar de novo.'; }
          pintar();
        };
        nao.onclick = async () => {
          ok.disabled = nao.disabled = true;
          const r = await chamar({ acao: 'cancelar_execucao', execucao_id: x.id }).catch(() => ({ ok: false }));
          if (r.ok) { x.status = 'cancelada'; x.resultado = 'Nada foi alterado.'; }
          pintar();
        };
        acoes.append(ok, nao, E('small', 'tim-exec-nota', 'Nada muda no marketplace até você confirmar.'));
        box.append(acoes);
      }
    };
    pintar();
    return box;
  }
  function montar(host, execucoes) {
    for (const x of execucoes || []) if (x && x.id) host.append(cartao(x));
  }
  // Chat em HTML: troca os marcadores <div class="tim-execs" data-i="n"> pelos cartões
  function hidratar(root, msgs) {
    root?.querySelectorAll('.tim-execs[data-i]').forEach(slot => { slot.replaceChildren(); montar(slot, msgs[+slot.dataset.i]?.execucoes); });
  }
  if (!document.getElementById('tim-exec-css')) {
    const s = document.createElement('style'); s.id = 'tim-exec-css';
    s.textContent = '.tim-exec{margin-top:8px;padding:12px 14px;border:1px solid color-mix(in srgb,var(--accent,#6d51dd) 45%,var(--border));border-radius:12px;background:color-mix(in srgb,var(--accent,#6d51dd) 7%,var(--bg-card,transparent));display:grid;gap:8px}'
      + '.tim-exec-topo{display:flex;justify-content:space-between;gap:10px;align-items:baseline;flex-wrap:wrap}.tim-exec-st{font-size:12px;color:var(--text-secondary)}'
      + '.tim-exec[data-status="executada"] .tim-exec-st{color:var(--green)}.tim-exec[data-status="falhou"] .tim-exec-st{color:var(--red)}'
      + '.tim-exec-linhas{margin:0;padding-left:18px;font-size:13px;display:grid;gap:2px}.tim-exec-aviso{margin:0;font-size:12.5px;color:var(--orange,#c77700)}.tim-exec-res{margin:0;font-size:13px}'
      + '.tim-exec-acoes{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.tim-exec-nota{color:var(--text-secondary);font-size:12px}';
    document.head.append(s);
  }
  window.GLRTimExec = { montar, hidratar, cartao };
})();
