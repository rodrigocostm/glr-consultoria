// ============================================================
// GLR Consultoria — Portal: Minha conta e Relatórios
// ------------------------------------------------------------
// Minha conta: o que falta para a conta render (lojas conectadas, permissão e saldo
// de anúncios, custos), com o botão que resolve cada coisa. É também a primeira tela
// de quem acabou de receber o acesso. Relatórios: a semana fechada, toda segunda.
// Lê glr_portal_publicado (api/_portal-cliente.js), que o banco só entrega ao dono.
// ============================================================
window.GLRPortalConta = (function () {
  const esc = v => (window.glrEsc ? window.glrEsc(v) : String(v ?? ''));
  const brl = v => 'R$ ' + Math.round(v || 0).toLocaleString('pt-BR');
  const dm = iso => iso ? iso.split('-').reverse().slice(0, 2).join('/') : '';
  const SIT = { ok: ['Conectada', 'ok'], sem_ads: ['Sem permissão de anúncios', 'at'], caiu: ['Desconectada', 'mal'], conferindo: ['Em conferência', ''] };
  async function ler(colecao) {
    const cli = String(window._portalConfig?.clienteId ?? ''); if (!cli) return null;
    const { data, error } = await _sb.from('glr_portal_publicado').select('dados').eq('cliente_id', cli).eq('colecao', colecao).maybeSingle();
    if (error) throw new Error(error.message);
    return data?.dados || null;
  }
  function badge(s) { const b = document.getElementById('portal-pendencias'); if (b) { b.hidden = !s?.pendentes; b.textContent = s?.pendentes || ''; } }
  // primeira visita com pendência abre em Minha conta; depois, no Dashboard de sempre
  async function primeiroAcesso(cfg) {
    let s = null; try { s = await ler('portal_status'); } catch (e) { return false; }
    badge(s);
    const chave = `glr_portal_visto_${cfg.id}`; let visto = true;
    try { visto = !!localStorage.getItem(chave); localStorage.setItem(chave, '1'); } catch (e) {}
    return !visto && s?.pendentes > 0;
  }
  function contaHTML(s) {
    if (!s) return '<div class="card pc-card">Estamos preparando o resumo da sua conta. Ele aparece aqui em até uma hora.</div>';
    const falta = s.passos.filter(p => !p.ok), feito = s.passos.filter(p => p.ok);
    return `<section class="card pc-card"><h2>${falta.length ? `${falta.length === 1 ? 'Falta 1 item' : `Faltam ${falta.length} itens`} para sua conta render tudo` : 'Está tudo em ordem com a sua conta'}</h2>
        <div class="pc-barra" role="progressbar" aria-valuenow="${s.pct}" aria-valuemin="0" aria-valuemax="100" aria-label="Conta preparada"><i style="width:${s.pct}%"></i></div>
        ${falta.map(p => `<div class="pc-passo"><div><b>${esc(p.titulo)}</b><p>${esc(p.texto)}</p></div>${p.tela ? `<button class="btn btn-primary btn-sm" onclick="Router.navigate('${esc(p.tela)}')">${esc(p.botao)}</button>` : ''}</div>`).join('')}
        ${feito.length ? `<details class="pc-feitos" ${falta.length ? '' : 'open'}><summary>${feito.length} ${feito.length === 1 ? 'item pronto' : 'itens prontos'}</summary>${feito.map(p => `<div class="pc-ok"><b>${esc(p.titulo)}</b><span>${esc(p.texto)}</span></div>`).join('')}</details>` : ''}</section>
      <section class="card pc-card"><h2>Suas lojas</h2>${s.lojas.map(l => { const [t, c] = SIT[l.situacao] || SIT.conferindo; return `<div class="pc-loja"><span><b>${esc(l.nome)}</b><small>${esc(l.canal)}</small></span><span class="pc-sit ${c}">${t}</span></div>`; }).join('') || '<p>Nenhuma loja ligada ainda.</p>'}</section>`;
  }
  function relatoriosHTML(ls, aberto) {
    if (!ls?.length) return '<div class="card pc-card">Seu primeiro relatório chega na próxima segunda-feira de manhã.</div>';
    return ls.map(r => { const v = r.fat0 > 0 ? (r.fat / r.fat0 - 1) * 100 : null, ab = aberto === r.semana_de;
      return `<section class="card pc-rel"><button type="button" aria-expanded="${ab}" onclick="GLRPortalConta.abrir('${esc(r.semana_de)}')"><b>${dm(r.semana_de)} a ${dm(r.semana_ate)}</b><span>${brl(r.fat)} em ${r.pedidos} pedidos</span><span class="${v == null ? '' : v >= 0 ? 'pc-mais' : 'pc-menos'}">${v == null ? '' : `${v > 0 ? '+' : ''}${v.toFixed(1).replace('.', ',')}%`}</span></button>${ab ? `<p class="pc-txt">${esc(r.texto)}</p>` : ''}</section>`; }).join('');
  }
  const st = { rel: null, aberto: null };
  async function tela(el, colecao, desenhar) {
    el.innerHTML = '<div class="page pc"><div id="pc-root" class="pc-root"><div class="card pc-card">Carregando…</div></div></div>';
    const root = el.querySelector('#pc-root');
    try { desenhar(root, await ler(colecao)); } catch (e) { root.innerHTML = `<div class="card pc-card">${GLR.estado('erro', { erro: e.message, oque: 'esta tela' })}</div>`; }
  }
  Router.register('minha-conta', (p, el) => tela(el, 'portal_status', (root, s) => { badge(s); root.innerHTML = contaHTML(s); }));
  Router.register('meus-relatorios', (p, el) => tela(el, 'relatorios', (root, ls) => { st.rel = ls; st.aberto = ls?.[0]?.semana_de || null; root.innerHTML = relatoriosHTML(ls, st.aberto); }));
  return { primeiroAcesso, contaHTML, relatoriosHTML, abrir: s => { st.aberto = st.aberto === s ? null : s; const r = document.getElementById('pc-root'); if (r) r.innerHTML = relatoriosHTML(st.rel, st.aberto); } };
})();
if (typeof module !== 'undefined') module.exports = window.GLRPortalConta;
