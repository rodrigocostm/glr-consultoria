// ============================================================
// GLR Consultoria — Prazo de despacho em lote
// ------------------------------------------------------------
// Para recesso de fim de ano, falta de estoque ou produto sob encomenda: muda o
// prazo de despacho de todos os anúncios ativos das contas marcadas de uma vez
// (Mercado Livre: "disponibilidade de estoque"; Shopee: "pré-venda"), em vez de
// anúncio por anúncio. Antes de mudar, guarda o prazo de cada anúncio em
// glr_storage 'glr_prazo_anterior' para "Voltar ao prazo anterior" depois.
// Nada vai ao marketplace sem a confirmação que mostra quantos anúncios mudam.
// O servidor (api/_prazo-despacho.js) relê cada anúncio e só conta o que o canal mostrou.
// ============================================================
(function (raiz) {
  // Puro (testável): quais anúncios mudam e para quanto.
  // modo 'por' = pôr N dias; 'tirar' = sem prazo; 'voltar' = o prazo guardado (null = sem prazo).
  function planejar(itens, modo, dias, guardado) {
    const plano = [];
    for (const it of itens || []) {
      if (it.full) continue;
      let alvo;
      if (modo === 'por') alvo = dias;
      else if (modo === 'tirar') alvo = null;
      else if (modo === 'voltar') { if (!guardado || !(it.id in guardado)) continue; alvo = guardado[it.id]; }
      else continue;
      if ((it.prazo ?? null) === (alvo ?? null)) continue;
      plano.push({ id: it.id, titulo: it.titulo, de: it.prazo ?? null, dias: alvo ?? null });
    }
    return plano;
  }
  // Guarda o prazo de ANTES só na primeira mudança: aplicar o recesso duas vezes
  // não pode trocar o prazo original pelo do recesso.
  function guardarAnteriores(guardado, plano) {
    const novo = { ...(guardado || {}) };
    for (const p of plano) if (!(p.id in novo)) novo[p.id] = p.de;
    return novo;
  }
  raiz.GLRPrazo = { planejar, guardarAnteriores };
})(typeof window !== 'undefined' ? window : globalThis);

if (typeof Router !== 'undefined') Router.register('prazo-despacho', (params, el) => {
  if (window._portalConfig) { el.innerHTML = '<div class="page"><p>Esta tela é só da equipe GLR.</p></div>'; return; }
  const h = t => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const MKT_DE = m => ({ meli: 'ml', ml: 'ml', mercadolivre: 'ml', shopee: 'shopee' })[String(m || '').toLowerCase()] || null;
  const NOME = { ml: 'Mercado Livre', shopee: 'Shopee' };
  const CHAVE = 'glr_prazo_anterior';
  const P = window.GLRPrazo;
  const st = { contas: [], carregando: true, erro: '', busca: '', sel: new Set(), modo: 'por', dias: '10', lidas: {}, rodando: null, resultado: null, guardado: {} };

  const nomeConta = (m, id) => { try { const n = GLR.nomeConta(m, id); if (n) return String(n).replace(/ \(sem cliente\)$/, ''); } catch (e) {} return id; };
  async function lerGuardado() {
    try { const { data } = await _sb.from('glr_storage').select('dados').eq('chave', CHAVE).maybeSingle(); return data?.dados || {}; } catch (e) { return {}; }
  }
  async function gravarGuardado(chaveConta, itens) {
    const atual = await lerGuardado();
    atual[chaveConta] = { em: new Date().toISOString(), itens };
    const { error } = await _sb.from('glr_storage').upsert({ chave: CHAVE, dados: atual, atualizado_em: new Date().toISOString() }, { onConflict: 'chave' });
    if (error) throw new Error('não consegui guardar o prazo anterior: ' + error.message);
    st.guardado = atual;
  }
  async function carregar() {
    try {
      const lista = await MarketplaceAPI.listAccounts();
      const inativas = (() => { try { return JSON.parse(localStorage.getItem('glr_contas_inativas') || '{}'); } catch (e) { return {}; } })();
      st.contas = (lista || []).map(c => { const mkt = MKT_DE(c.marketplace); return { mkt, id: String(mkt === 'ml' ? (c.param_to_use?.meliUserId || c.external_id) : (c.param_to_use?.shopId || c.external_id)), conectada: c.connected !== false }; })
        .filter(c => c.mkt && c.conectada && !inativas[`${c.mkt}:${c.id}`]).map(c => ({ ...c, nome: nomeConta(c.mkt, c.id) }))
        .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
      st.guardado = await lerGuardado();
    } catch (e) { st.erro = e.message || String(e); }
    st.carregando = false; render();
  }
  const chaveDe = c => `${c.mkt}:${c.id}`;
  const diasNum = () => { const n = parseInt(st.dias, 10); return Number.isInteger(n) && n > 0 ? n : null; };
  function planoDe(k) {
    const l = st.lidas[k]; if (!l || !l.itens) return [];
    return P.planejar(l.itens, st.modo, diasNum(), st.guardado[k]?.itens);
  }

  async function lerContas() {
    const marcadas = st.contas.filter(c => st.sel.has(chaveDe(c)));
    if (!marcadas.length) return GLR.avisar('Marque pelo menos uma conta.', 'erro');
    st.rodando = 'ler'; st.resultado = null; render();
    for (const c of marcadas) {
      const k = chaveDe(c);
      st.lidas[k] = { lendo: true, itens: [] }; render();
      try {
        let offset = 0, total = 0;
        do {
          const r = await MarketplaceAPI.call('glr_prazo_ler', { mkt: c.mkt, conta: c.id, offset });
          st.lidas[k].itens.push(...(r.itens || [])); total = r.total; offset = r.proximo;
          st.lidas[k].total = total; render();
        } while (offset != null);
        st.lidas[k].lendo = false;
        if (c.mkt === 'ml' && total > 1100) st.lidas[k].aviso = 'O Mercado Livre só lista os primeiros 1.100 anúncios por esta busca.';
      } catch (e) { st.lidas[k] = { erro: e.message || String(e) }; }
      render();
    }
    st.rodando = null; render();
  }

  async function aplicar() {
    if (st.modo === 'por' && !diasNum()) return GLR.avisar('Informe quantos dias de prazo.', 'erro');
    const contas = st.contas.filter(c => st.sel.has(chaveDe(c)) && planoDe(chaveDe(c)).length);
    const total = contas.reduce((s, c) => s + planoDe(chaveDe(c)).length, 0);
    if (!total) return GLR.avisar('Nenhum anúncio muda com essa escolha. Leia as contas primeiro.', 'info');
    const acao = st.modo === 'por' ? `pôr ${diasNum()} dias de prazo de despacho` : st.modo === 'tirar' ? 'tirar o prazo de despacho' : 'voltar ao prazo que cada anúncio tinha antes';
    const ok = await GLR.confirmar(`Vou ${acao} em ${total} anúncio(s) de ${contas.length} conta(s): ${contas.map(c => c.nome).join(', ')}. Isso muda os anúncios no marketplace agora. Continuar?`, { ok: 'Mudar o prazo', perigo: true });
    if (!ok) return;
    st.rodando = 'aplicar'; st.resultado = { ok: 0, erros: [] }; render();
    for (const c of contas) {
      const k = chaveDe(c), plano = planoDe(k);
      try {
        if (st.modo !== 'voltar') await gravarGuardado(k, P.guardarAnteriores(st.guardado[k]?.itens, plano));
      } catch (e) { st.resultado.erros.push({ conta: c.nome, id: '', erro: e.message }); continue; }
      for (let i = 0; i < plano.length; i += 10) {
        const lote = plano.slice(i, i + 10);
        st.progresso = `${c.nome}: ${Math.min(i + 10, plano.length)} de ${plano.length}`; render();
        try {
          const r = await MarketplaceAPI.call('glr_prazo_aplicar', { mkt: c.mkt, conta: c.id, itens: lote.map(x => ({ id: x.id, dias: x.dias })) });
          for (const x of (r.resultados || [])) {
            const it = st.lidas[k].itens.find(y => y.id === x.id);
            if (x.ok) { st.resultado.ok++; if (it) it.prazo = x.prazo ?? null; }
            else st.resultado.erros.push({ conta: c.nome, id: x.id, titulo: it?.titulo, erro: x.erro });
          }
        } catch (e) { lote.forEach(x => st.resultado.erros.push({ conta: c.nome, id: x.id, titulo: x.titulo, erro: e.message || String(e) })); }
      }
      if (st.modo === 'voltar' && !st.resultado.erros.some(e => e.conta === c.nome)) {
        try { const g = await lerGuardado(); delete g[k]; await _sb.from('glr_storage').upsert({ chave: CHAVE, dados: g, atualizado_em: new Date().toISOString() }, { onConflict: 'chave' }); st.guardado = g; } catch (e) {}
      }
    }
    try { window.registrarLog?.('Prazo de despacho em lote', `${acao}: ${st.resultado.ok} anúncio(s) em ${contas.map(c => c.nome).join(', ')}`); } catch (e) {}
    st.rodando = null; st.progresso = ''; render();
    GLR.avisar(`${st.resultado.ok} anúncio(s) com o prazo novo${st.resultado.erros.length ? `, ${st.resultado.erros.length} com erro (lista abaixo)` : ''}.`, st.resultado.erros.length ? 'info' : 'sucesso');
  }

  function render() {
    const filtro = st.busca.trim().toLowerCase();
    const visiveis = st.contas.filter(c => !filtro || c.nome.toLowerCase().includes(filtro) || c.id.includes(filtro));
    const marcadas = st.contas.filter(c => st.sel.has(chaveDe(c)));
    const fmt = d => d == null ? 'sem prazo' : `${d} dia${d !== 1 ? 's' : ''}`;
    const linhaConta = c => {
      const k = chaveDe(c), l = st.lidas[k], g = st.guardado[k];
      let info = '';
      if (l?.erro) info = `<span style="color:var(--red);">${h(l.erro)}</span>`;
      else if (l?.lendo) info = `lendo… ${l.itens.length}${l.total ? ` de ${l.total}` : ''}`;
      else if (l) {
        const com = l.itens.filter(x => x.prazo != null).length, full = l.itens.filter(x => x.full).length, muda = planoDe(k).length;
        info = `${l.itens.length} ativos · ${com} com prazo${full ? ` · ${full} no Full (fica de fora)` : ''} · <b>${muda} mudam</b>${l.aviso ? ` · ${h(l.aviso)}` : ''}`;
      }
      return `<label style="display:flex;align-items:center;gap:10px;padding:8px 12px;border-bottom:1px solid var(--border);cursor:pointer;">
        <input type="checkbox" ${st.sel.has(k) ? 'checked' : ''} onchange="_prazoMarcar('${h(k)}',this.checked)" style="accent-color:var(--accent);">
        <span style="flex:1;min-width:0;"><span style="font-weight:600;font-size:13px;">${h(c.nome)}</span> <span style="font-size:11px;color:var(--text-muted);">${NOME[c.mkt]}</span>
          ${g ? `<span style="font-size:10.5px;color:var(--orange);margin-left:6px;" title="Prazo anterior guardado em ${new Date(g.em).toLocaleString('pt-BR')}">prazo anterior guardado (${Object.keys(g.itens || {}).length})</span>` : ''}
          <div style="font-size:11.5px;color:var(--text-secondary);">${info}</div></span>
      </label>`;
    };
    const res = st.resultado;
    el.innerHTML = `<div class="page">
      <div class="card" style="padding:16px 20px;margin-bottom:16px;">
        <div style="font-size:13px;color:var(--text-secondary);line-height:1.5;">Muda o prazo de despacho de todos os anúncios ativos das contas marcadas de uma vez: <b>Mercado Livre</b> (disponibilidade de estoque) e <b>Shopee</b> (pré-venda). Use no recesso de fim de ano, em falta de estoque ou produto sob encomenda. O prazo que cada anúncio tinha fica guardado para <b>voltar ao prazo anterior</b> depois. Anúncios no Full não aceitam prazo.</div>
        <div style="display:flex;gap:16px;align-items:center;flex-wrap:wrap;margin-top:14px;">
          <label style="display:flex;align-items:center;gap:6px;font-size:13px;"><input type="radio" name="pz-modo" ${st.modo === 'por' ? 'checked' : ''} onchange="_prazoModo('por')"> Pôr prazo de
            <input type="number" min="1" max="45" value="${h(st.dias)}" onchange="_prazoDias(this.value)" style="width:64px;" class="filter-select"> dias</label>
          <label style="display:flex;align-items:center;gap:6px;font-size:13px;"><input type="radio" name="pz-modo" ${st.modo === 'voltar' ? 'checked' : ''} onchange="_prazoModo('voltar')"> Voltar ao prazo anterior</label>
          <label style="display:flex;align-items:center;gap:6px;font-size:13px;"><input type="radio" name="pz-modo" ${st.modo === 'tirar' ? 'checked' : ''} onchange="_prazoModo('tirar')"> Tirar o prazo</label>
        </div>
        <div style="font-size:11.5px;color:var(--text-muted);margin-top:6px;">Os dias contam como o marketplace conta (dias úteis no Mercado Livre). Na Shopee, pré-venda tem limite por loja: o que a Shopee recusar aparece na lista de erros.</div>
        <div style="display:flex;gap:10px;margin-top:14px;flex-wrap:wrap;">
          <button class="btn btn-ghost" ${st.rodando ? 'disabled' : ''} onclick="_prazoLer()">Ler anúncios das ${marcadas.length || ''} conta(s) marcada(s)</button>
          <button class="btn btn-primary" ${st.rodando ? 'disabled' : ''} onclick="_prazoAplicar()">Aplicar</button>
          ${st.progresso ? `<span style="font-size:12.5px;color:var(--text-secondary);align-self:center;">${h(st.progresso)}</span>` : ''}
        </div>
      </div>
      ${res ? `<div class="card" style="padding:14px 20px;margin-bottom:16px;">
        <div style="font-weight:700;font-size:13px;">${res.ok} anúncio(s) conferidos com o prazo novo${res.erros.length ? `, ${res.erros.length} com erro` : ''}</div>
        ${res.erros.length ? `<div style="max-height:220px;overflow:auto;margin-top:8px;font-size:12px;">${res.erros.map(e => `<div style="padding:3px 0;border-bottom:1px solid var(--border);"><b>${h(e.conta)}</b> ${h(e.id)} ${h(e.titulo || '')}: <span style="color:var(--red);">${h(e.erro)}</span></div>`).join('')}</div>` : ''}
      </div>` : ''}
      <div class="card" style="padding:0;overflow:hidden;">
        <div style="padding:10px 12px;border-bottom:1px solid var(--border);display:flex;gap:10px;align-items:center;">
          <input class="filter-select" placeholder="Buscar conta ou cliente" value="${h(st.busca)}" oninput="_prazoBusca(this.value)" style="flex:1;">
          <span style="font-size:12px;color:var(--text-muted);">${marcadas.length} marcada(s)</span>
        </div>
        ${st.carregando ? '<div style="padding:16px;">Carregando contas…</div>' : st.erro ? `<div style="padding:16px;color:var(--red);">${h(st.erro)}</div>` : visiveis.map(linhaConta).join('') || '<div style="padding:16px;">Nenhuma conta.</div>'}
      </div>
    </div>`;
    const busca = el.querySelector('input[placeholder="Buscar conta ou cliente"]');
    if (busca && window._prazoFocoBusca) { busca.focus(); busca.setSelectionRange(busca.value.length, busca.value.length); window._prazoFocoBusca = false; }
  }

  window._prazoMarcar = (k, v) => { v ? st.sel.add(k) : st.sel.delete(k); render(); };
  window._prazoModo = m => { st.modo = m; render(); };
  window._prazoDias = v => { st.dias = v; render(); };
  window._prazoBusca = v => { st.busca = v; window._prazoFocoBusca = true; render(); };
  window._prazoLer = lerContas;
  window._prazoAplicar = aplicar;
  render();
  carregar();
});
