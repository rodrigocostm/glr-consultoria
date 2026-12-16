// ============================================================
// GLR Consultoria — Reajuste de preço em lote
// ------------------------------------------------------------
// "IB Móveis - Subir 6%", "Meu Toque de Madeira - Ajustar preços": escolhe a
// conta (Mercado Livre ou Shopee), o percentual e os anúncios, vê o de → para
// e aplica depois da confirmação. O servidor (api/_preco-lote.js) relê o preço
// de cada anúncio na hora, reajusta sobre o preço sem promoção e confere.
// Na Shopee com variação, cada variação sobe pelo mesmo percentual.
// ============================================================
if (typeof Router !== 'undefined') Router.register('preco-lote', (params, el) => {
  if (window._portalConfig) { el.innerHTML = '<div class="page"><p>Esta tela é só da equipe GLR.</p></div>'; return; }
  const h = t => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const R$ = v => v == null ? '—' : 'R$ ' + (+v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const MKT_DE = m => ({ meli: 'ml', ml: 'ml', mercadolivre: 'ml', shopee: 'shopee' })[String(m || '').toLowerCase()] || null;
  const NOME = { ml: 'Mercado Livre', shopee: 'Shopee' };
  const st = { contas: [], conta: '', pct: '', final90: false, itens: [], sel: new Set(), busca: '', lendo: false, rodando: false, progresso: '', resultado: null, erro: '' };
  const nomeConta = (m, id) => { try { const n = GLR.nomeConta(m, id); if (n) return String(n).replace(/ \(sem cliente\)$/, ''); } catch (e) {} return id; };
  const pctNum = () => { const n = parseFloat(String(st.pct).replace(',', '.')); return Number.isFinite(n) && n !== 0 ? n : null; };
  const previa = base => {
    const p = pctNum(); if (!(base > 0) || p == null) return null;
    const v = base * (1 + p / 100);
    if (!st.final90) return Math.round(v * 100) / 100;
    return Math.round((Math.round(v + 0.1) - 0.1) * 100) / 100;
  };
  const contaSel = () => st.contas.find(c => `${c.mkt}:${c.id}` === st.conta);

  async function carregar() {
    try {
      const lista = await MarketplaceAPI.listAccounts();
      const inativas = (() => { try { return JSON.parse(localStorage.getItem('glr_contas_inativas') || '{}'); } catch (e) { return {}; } })();
      st.contas = (lista || []).map(c => { const mkt = MKT_DE(c.marketplace); return { mkt, id: String(mkt === 'ml' ? (c.param_to_use?.meliUserId || c.external_id) : (c.param_to_use?.shopId || c.external_id)), ok: c.connected !== false }; })
        .filter(c => c.mkt && c.ok && !inativas[`${c.mkt}:${c.id}`]).map(c => ({ ...c, nome: nomeConta(c.mkt, c.id) })).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
    } catch (e) { st.erro = e.message || String(e); }
    render();
  }
  async function ler() {
    const c = contaSel(); if (!c) return GLR.avisar('Escolha a conta.', 'erro');
    st.lendo = true; st.itens = []; st.sel = new Set(); st.resultado = null; render();
    try {
      let offset = 0;
      do {
        const r = await MarketplaceAPI.call('glr_preco_ler', { mkt: c.mkt, conta: c.id, offset });
        st.itens.push(...(r.itens || [])); offset = r.proximo; st.progresso = `${st.itens.length} de ${r.total}`; render();
      } while (offset != null);
      st.itens.forEach(i => st.sel.add(i.id));
    } catch (e) { GLR.avisar('Não consegui ler os anúncios: ' + (e.message || e), 'erro'); }
    st.lendo = false; st.progresso = ''; render();
  }
  async function aplicar() {
    const c = contaSel(), p = pctNum();
    if (!c || p == null) return GLR.avisar('Escolha a conta e o percentual (ex.: 6 ou −5).', 'erro');
    if (p < -50 || p > 100) return GLR.avisar('O reajuste vai de −50% a +100%.', 'erro');
    const ids = st.itens.filter(i => st.sel.has(i.id)).map(i => i.id);
    if (!ids.length) return GLR.avisar('Marque os anúncios.', 'erro');
    const ok = await GLR.confirmar(`Vou ${p > 0 ? 'subir' : 'baixar'} ${String(Math.abs(p)).replace('.', ',')}% o preço de ${ids.length} anúncio(s) de ${c.nome} (${NOME[c.mkt]})${st.final90 ? ', terminando em ,90' : ''}. O preço muda no marketplace agora. Continuar?`, { ok: 'Mudar os preços', perigo: true });
    if (!ok) return;
    st.rodando = true; st.resultado = { ok: 0, erros: [] }; render();
    for (let i = 0; i < ids.length; i += 10) {
      st.progresso = `${Math.min(i + 10, ids.length)} de ${ids.length}`; render();
      try {
        const r = await MarketplaceAPI.call('glr_preco_aplicar', { mkt: c.mkt, conta: c.id, pct: p, final90: st.final90, itens: ids.slice(i, i + 10) });
        for (const x of (r.resultados || [])) {
          const it = st.itens.find(y => y.id === x.id);
          if (x.ok) { st.resultado.ok++; if (it && it.preco != null && !it.variacoes) it.preco = x.para; if (it) it.feito = true; }
          else st.resultado.erros.push({ id: x.id, titulo: it?.titulo, erro: x.erro });
        }
      } catch (e) { ids.slice(i, i + 10).forEach(id => st.resultado.erros.push({ id, titulo: st.itens.find(y => y.id === id)?.titulo, erro: e.message || String(e) })); }
    }
    try { window.registrarLog?.('Reajuste de preço em lote', `${p}% em ${st.resultado.ok} anúncio(s) de ${c.nome}`); } catch (e) {}
    st.rodando = false; st.progresso = ''; render();
    GLR.avisar(`${st.resultado.ok} anúncio(s) com o preço novo${st.resultado.erros.length ? `, ${st.resultado.erros.length} com erro` : ''}.`, st.resultado.erros.length ? 'info' : 'sucesso');
  }

  function render() {
    const f = st.busca.trim().toLowerCase();
    const vis = st.itens.filter(i => !f || i.titulo.toLowerCase().includes(f) || i.id.includes(f));
    const res = st.resultado;
    el.innerHTML = `<div class="page">
      <div class="card" style="padding:16px 20px;margin-bottom:16px;">
        <div style="font-size:13px;color:var(--text-secondary);line-height:1.5;">Sobe ou baixa o preço de vários anúncios de uma conta pelo mesmo percentual. O reajuste é sobre o preço sem promoção; anúncio em promoção pode ser recusado pelo canal (aparece na lista de erros). Na Shopee, cada variação muda pelo mesmo percentual.</div>
        <div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin-top:14px;">
          <select class="filter-select" onchange="_plConta(this.value)" style="min-width:260px;">
            <option value="">Escolha a conta</option>
            ${st.contas.map(c => `<option value="${h(c.mkt + ':' + c.id)}" ${st.conta === c.mkt + ':' + c.id ? 'selected' : ''}>${h(c.nome)} · ${NOME[c.mkt]}</option>`).join('')}
          </select>
          <label style="font-size:13px;display:flex;align-items:center;gap:6px;">Reajuste <input class="filter-select" style="width:80px;" inputmode="decimal" placeholder="6" value="${h(st.pct)}" onchange="_plPct(this.value)"> %</label>
          <label style="font-size:13px;display:flex;align-items:center;gap:6px;"><input type="checkbox" ${st.final90 ? 'checked' : ''} onchange="_plFinal(this.checked)"> terminar em ,90</label>
          <button class="btn btn-ghost" ${st.lendo || st.rodando ? 'disabled' : ''} onclick="_plLer()">Ler anúncios</button>
          <button class="btn btn-primary" ${st.lendo || st.rodando || !st.itens.length ? 'disabled' : ''} onclick="_plAplicar()">Aplicar em ${st.sel.size}</button>
          ${st.progresso ? `<span style="font-size:12.5px;color:var(--text-secondary);">${h(st.progresso)}</span>` : ''}
        </div>
      </div>
      ${res ? `<div class="card" style="padding:14px 20px;margin-bottom:16px;"><div style="font-weight:700;font-size:13px;">${res.ok} anúncio(s) conferidos com o preço novo${res.erros.length ? `, ${res.erros.length} com erro` : ''}</div>
        ${res.erros.length ? `<div style="max-height:220px;overflow:auto;margin-top:8px;font-size:12px;">${res.erros.map(e => `<div style="padding:3px 0;border-bottom:1px solid var(--border);">${h(e.id)} ${h(e.titulo || '')}: <span style="color:var(--red);">${h(e.erro)}</span></div>`).join('')}</div>` : ''}</div>` : ''}
      ${st.itens.length ? `<div class="card" style="padding:0;overflow:hidden;">
        <div style="padding:10px 12px;border-bottom:1px solid var(--border);display:flex;gap:10px;align-items:center;">
          <input type="checkbox" ${st.sel.size === st.itens.length ? 'checked' : ''} onchange="_plTodos(this.checked)" title="Marcar todos">
          <input class="filter-select" placeholder="Buscar anúncio" value="${h(st.busca)}" onchange="_plBusca(this.value)" style="flex:1;">
          <span style="font-size:12px;color:var(--text-muted);">${st.sel.size} de ${st.itens.length} marcados</span>
        </div>
        <div class="table-wrapper"><table><thead><tr><th></th><th>Anúncio</th><th>Preço hoje</th><th>Novo preço</th></tr></thead><tbody>
          ${vis.slice(0, 300).map(i => `<tr><td style="width:30px;"><input type="checkbox" ${st.sel.has(i.id) ? 'checked' : ''} onchange="_plMarcar('${h(i.id)}',this.checked)"></td>
            <td style="font-size:12.5px;">${h(i.titulo)} <span style="color:var(--text-muted);font-size:11px;">${h(i.id)}${i.promo ? ' · em promoção' : ''}${i.feito ? ' · <b style="color:var(--green);">feito</b>' : ''}</span></td>
            <td style="white-space:nowrap;">${i.preco == null ? (i.variacoes ? 'por variação' : '—') : R$(i.preco)}</td>
            <td style="white-space:nowrap;font-weight:600;">${i.preco == null ? (i.variacoes && pctNum() != null ? `cada variação ${pctNum() > 0 ? '+' : ''}${String(pctNum()).replace('.', ',')}%` : '—') : R$(previa(i.preco))}</td></tr>`).join('')}
        </tbody></table></div>
        ${vis.length > 300 ? `<div style="padding:8px 12px;font-size:12px;color:var(--text-muted);">Mostrando 300 de ${vis.length}. Use a busca para achar os outros (todos os marcados entram no reajuste).</div>` : ''}
      </div>` : st.lendo ? '<div class="card" style="padding:16px;">Lendo anúncios…</div>' : ''}
    </div>`;
  }
  window._plConta = v => { st.conta = v; st.itens = []; st.sel = new Set(); st.resultado = null; render(); };
  window._plPct = v => { st.pct = v; render(); };
  window._plFinal = v => { st.final90 = v; render(); };
  window._plBusca = v => { st.busca = v; render(); };
  window._plMarcar = (id, v) => { v ? st.sel.add(id) : st.sel.delete(id); render(); };
  window._plTodos = v => { st.sel = v ? new Set(st.itens.map(i => i.id)) : new Set(); render(); };
  window._plLer = ler;
  window._plAplicar = aplicar;
  render();
  carregar();
});
