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
    const { data, error } = await _sb.from('glr_storage').select('dados,atualizado_em').eq('chave', CHAVE).maybeSingle();
    if (error) throw new Error('Não consegui ler os prazos guardados: ' + error.message);
    return data;
  }
  // Grava só se ninguém tiver alterado o registro desde a leitura. Na dúvida,
  // mantém o backup e avisa; nunca sobrescreve prazos guardados por outra sessão.
  async function atualizarGuardado(mudar) {
    const atual = await lerGuardado();
    const dados = { ...(atual?.dados || {}) };
    mudar(dados);
    const payload = { chave: CHAVE, dados, atualizado_em: new Date(Math.max(Date.now(), (Date.parse(atual?.atualizado_em) || 0) + 1)).toISOString() };
    const tabela = _sb.from('glr_storage');
    const query = atual
      ? (atual.atualizado_em == null ? tabela.update(payload).eq('chave', CHAVE).is('atualizado_em', null) : tabela.update(payload).eq('chave', CHAVE).eq('atualizado_em', atual.atualizado_em))
      : tabela.insert(payload);
    const { data, error } = await query.select('chave').maybeSingle();
    if (error || !data) throw new Error('Não consegui salvar os prazos guardados. Recarregue a tela e confira antes de tentar de novo.');
    st.guardado = dados;
  }
  async function carregar() {
    try {
      const lista = await MarketplaceAPI.listAccounts();
      const inativas = (() => { try { return JSON.parse(localStorage.getItem('glr_contas_inativas') || '{}'); } catch (e) { return {}; } })();
      st.contas = (lista || []).map(c => { const mkt = MKT_DE(c.marketplace); return { mkt, id: String(mkt === 'ml' ? (c.param_to_use?.meliUserId || c.external_id) : (c.param_to_use?.shopId || c.external_id)), conectada: c.connected !== false }; })
        .filter(c => c.mkt && c.conectada && !inativas[`${c.mkt}:${c.id}`]).map(c => ({ ...c, nome: nomeConta(c.mkt, c.id) }))
        .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
      st.guardado = (await lerGuardado())?.dados || {};
    } catch (e) { st.erro = e.message || String(e); }
    st.carregando = false; render();
  }
  const chaveDe = c => `${c.mkt}:${c.id}`;
  const diasNum = () => { const n = parseInt(st.dias, 10); return Number.isInteger(n) && n > 0 ? n : null; };
  function planoDe(k) {
    const l = st.lidas[k]; if (!l?.itens || l.lendo || l.erro) return [];
    if (st.modo !== 'voltar') return P.planejar(l.itens, st.modo, diasNum());
    const g = st.guardado[k];
    return l.itens.filter(it => !it.full && Object.hasOwn(g?.itens || {}, it.id)).map(it => ({
      id: it.id, titulo: it.titulo, de: it.prazo ?? null, dias: g.itens[it.id],
      esperado: Object.hasOwn(g.temporarios || {}, it.id) ? g.temporarios[it.id] : (it.prazo ?? null),
    }));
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
    if (st.rodando || st.carregando || st.erro) return;
    const modo = st.modo;
    const dias = diasNum();
    const contas = st.contas.filter(c => st.sel.has(chaveDe(c)) && planoDe(chaveDe(c)).length);
    const lotes = contas.map(c => ({ c, plano: planoDe(chaveDe(c)), versao: st.guardado[chaveDe(c)]?.em }));
    const total = lotes.reduce((s, { plano }) => s + plano.length, 0);
    if (!total) return GLR.avisar(modo === 'voltar' ? 'Nenhum anúncio elegível na lista atual. Os prazos guardados não foram apagados.' : 'Nenhum anúncio muda com essa escolha. Leia as contas primeiro.', 'info');
    const acao = modo === 'por' ? `pôr ${dias} dias de prazo de despacho` : modo === 'tirar' ? 'tirar o prazo de despacho' : 'conferir e restaurar o prazo original';
    st.rodando = 'confirmar'; render();
    try {
      const ok = await GLR.confirmar(`Vou ${acao} em até ${total} anúncio(s) de ${contas.length} conta(s): ${contas.map(c => c.nome).join(', ')}. Isso pode mudar os anúncios no marketplace agora. Continuar?`, { ok: 'Confirmar', perigo: true });
      if (!ok) return;
      st.rodando = 'aplicar'; st.resultado = { ok: 0, ja: 0, pendentes: 0, erros: [] }; render();
      for (const { c, plano, versao } of lotes) {
        const k = chaveDe(c);
        const okIds = [];
        const erro = (p, motivo) => st.resultado.erros.push({ conta: c.nome, id: p?.id || '', titulo: p?.titulo, erro: motivo });
        try {
          if (modo === 'voltar') {
            const atual = (await lerGuardado())?.dados?.[k];
            if (!atual || atual.em !== versao) throw new Error('O backup mudou em outra sessão. Recarregue antes de restaurar.');
          } else {
            await atualizarGuardado(g => {
              const originais = P.guardarAnteriores(g[k]?.itens, plano);
              const temporarios = { ...(g[k]?.temporarios || {}) };
              for (const p of plano) temporarios[p.id] = p.dias;
              g[k] = { em: new Date(Math.max(Date.now(), (Date.parse(g[k]?.em) || 0) + 1)).toISOString(), itens: originais, temporarios };
            });
          }
        } catch (e) { erro(null, e.message); continue; }
        for (let i = 0; i < plano.length; i += 10) {
          const lote = plano.slice(i, i + 10);
          st.progresso = `${c.nome}: ${Math.min(i + 10, plano.length)} de ${plano.length}`; render();
          try {
            const r = await MarketplaceAPI.call('glr_prazo_aplicar', { mkt: c.mkt, conta: c.id, itens: lote.map(p => ({
              id: p.id, dias: p.dias, ...(modo === 'voltar' ? { esperado: p.esperado } : {}),
            })) });
            const resultados = Array.isArray(r?.resultados) ? r.resultados : [];
            for (const p of lote) {
              const recibos = resultados.filter(x => String(x?.id) === String(p.id));
              const x = recibos.length === 1 ? recibos[0] : null;
              if (x?.ok === true && x.prazo === p.dias) {
                if (x.ja) st.resultado.ja++; else st.resultado.ok++;
                okIds.push(p.id);
                const it = st.lidas[k].itens.find(y => y.id === p.id);
                if (it) it.prazo = x.prazo;
              } else erro(p, x?.erro || 'O marketplace não confirmou o prazo deste anúncio.');
            }
          } catch (e) { lote.forEach(p => erro(p, e.message || String(e))); }
        }
        if (modo === 'voltar' && okIds.length) {
          try {
            await atualizarGuardado(g => {
              if (g[k]?.em !== versao) throw new Error('Os prazos foram conferidos, mas o backup mudou. Recarregue para preservar as alterações.');
              const itens = { ...g[k].itens }, temporarios = { ...g[k].temporarios };
              for (const id of okIds) { delete itens[id]; delete temporarios[id]; }
              if (Object.keys(itens).length) g[k] = { ...g[k], itens, temporarios };
              else delete g[k];
            });
          } catch (e) { erro(null, e.message); }
        }
      }
      if (modo === 'voltar') st.resultado.pendentes = st.contas.filter(c => st.sel.has(chaveDe(c)))
        .reduce((n, c) => n + Object.keys(st.guardado[chaveDe(c)]?.itens || {}).length, 0);
      try { window.registrarLog?.('Prazo de despacho em lote', `${acao}: ${st.resultado.ok} anúncio(s) em ${contas.map(c => c.nome).join(', ')}`); } catch (e) {}
      const r = st.resultado;
      GLR.avisar(`${r.ok} prazo(s) alterado(s) e conferido(s)${r.ja ? `, ${r.ja} já no prazo original` : ''}${r.pendentes ? `, ${r.pendentes} ainda guardado(s) para revisão` : ''}${r.erros.length ? `, ${r.erros.length} com erro` : ''}.`, r.pendentes || r.erros.length ? 'info' : 'sucesso');
    } catch (e) {
      GLR.avisar('Não consegui concluir: ' + (e.message || String(e)), 'erro');
    } finally { st.rodando = null; st.progresso = ''; render(); }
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
        info = `${l.itens.length} ativos · ${com} com prazo${full ? ` · ${full} no Full (fica de fora)` : ''} · <b>${muda} ${st.modo === 'voltar' ? 'a conferir' : 'mudam'}</b>${l.aviso ? ` · ${h(l.aviso)}` : ''}`;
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
        <div style="font-size:11.5px;color:var(--text-muted);margin-top:6px;">No Mercado Livre, o prazo de disponibilidade inclui fins de semana e feriados. Na restauração, anúncios ausentes, no Full ou sem confirmação mantêm o prazo original guardado. Na Shopee, pré-venda tem limite por loja: o que a Shopee recusar aparece na lista de erros.</div>
        <div style="display:flex;gap:10px;margin-top:14px;flex-wrap:wrap;">
          <button class="btn btn-ghost" ${st.rodando ? 'disabled' : ''} onclick="_prazoLer()">Ler anúncios das ${marcadas.length || ''} conta(s) marcada(s)</button>
          <button class="btn btn-primary" ${st.rodando ? 'disabled' : ''} onclick="_prazoAplicar()">Aplicar</button>
          ${st.progresso ? `<span style="font-size:12.5px;color:var(--text-secondary);align-self:center;">${h(st.progresso)}</span>` : ''}
        </div>
      </div>
      ${res ? `<div class="card" style="padding:14px 20px;margin-bottom:16px;">
        <div style="font-weight:700;font-size:13px;">${res.ok} prazo(s) alterado(s) e conferido(s)${res.ja ? `, ${res.ja} já no prazo original` : ''}${res.pendentes ? `, ${res.pendentes} ainda guardado(s) para revisão` : ''}${res.erros.length ? `, ${res.erros.length} com erro` : ''}</div>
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
