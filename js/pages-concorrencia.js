// ============================================================
// GLR Consultoria — Radar de concorrência (Growth Engine, Fase 3)
// ------------------------------------------------------------
// Mostra o radar semanal de cada conta do Mercado Livre (api/_concorrencia.js):
// produtos curva A × 20 mais vendidos da categoria e termos em alta, com a
// fonte e a data de cada consulta. Nada aqui muda anúncio, preço ou campanha;
// os achados mais fortes também vão para a Caixa de decisões como informativo.
// Estado lido: glr_sync_estado ml / <conta> / concorrencia.
// ============================================================
Router.register('concorrencia', (params, el) => {
  const h = t => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const R$ = v => v == null ? '—' : 'R$ ' + (+v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const dataBR = iso => iso ? new Date(iso).toLocaleDateString('pt-BR') : '—';
  const st = { linhas: [], carregando: true, erro: null, cli: GLR.ctx?.cliente() || '', abertos: new Set() };
  const nomeCli = cid => (GLR.clientes || []).find(c => String(c.id) === String(cid))?.nome || '';
  const nomeLoja = id => (typeof GLR.nomeConta === 'function' ? GLR.nomeConta('ml', id) : '') || `ML ${id}`;
  const ROT = { no_top: 'No top 20', preco_acima: 'Preço acima dos líderes', termo_em_alta: 'Termo em alta' };

  async function carregar() {
    st.carregando = true; st.erro = null; render();
    const { data, error } = await _sb.from('glr_sync_estado').select('conta_id,ultimo_sucesso,cursor').eq('marketplace', 'ml').eq('recurso', 'concorrencia').limit(500);
    st.carregando = false; st.erro = error?.message || null;
    st.linhas = (data || []).map(r => ({ conta: String(r.conta_id), cli: GLR.ctx?.clienteDaConta('ml', r.conta_id) || '', c: r.cursor || {} }));
    render();
  }

  function render() {
    const root = el.querySelector('#rc-root'); if (!root) return;
    if (st.carregando) { root.innerHTML = '<div class="card rc-vazio">Carregando o radar…</div>'; return; }
    if (st.erro) { root.innerHTML = `<div class="card">${GLR.estado('erro', { erro: st.erro, oque: 'o radar' })}</div>`; return; }
    const linhas = st.linhas.filter(l => !st.cli || l.cli === String(st.cli)).sort((a, b) => (b.c.resumo?.preco_acima || 0) - (a.c.resumo?.preco_acima || 0) || nomeLoja(a.conta).localeCompare(nomeLoja(b.conta)));
    const clis = [...new Set(st.linhas.map(l => l.cli).filter(Boolean))].map(id => ({ id, nome: nomeCli(id) || id })).sort((a, b) => a.nome.localeCompare(b.nome));
    const soma = k => linhas.reduce((s, l) => s + (l.c.resumo?.[k] || 0), 0);
    root.innerHTML = `
      <div class="rc-filtros"><label class="rc-sel">Cliente<select onchange="window._rcCli(this.value)"><option value="">Todos</option>${clis.map(c => `<option value="${h(c.id)}" ${String(st.cli) === c.id ? 'selected' : ''}>${h(c.nome)}</option>`).join('')}</select></label></div>
      <div class="card rc-resumo"><div><span>Contas no radar</span><b>${linhas.length}</b></div><div><span>Produtos curva A lidos</span><b>${soma('analisados')}</b></div>
        <div><span>No top 20 da categoria</span><b>${soma('no_top')}</b></div><div><span>Preço acima dos líderes</span><b>${soma('preco_acima')}</b></div><div><span>Termos em alta sem uso</span><b>${soma('termos')}</b></div></div>
      ${!linhas.length ? '<div class="card rc-vazio">O radar ainda não rodou para estas contas. Ele roda de madrugada e lê cada conta do Mercado Livre uma vez por semana.</div>' : linhas.map(l => {
        const prods = l.c.produtos || [], ab = st.abertos.has(l.conta);
        return `<div class="card rc-conta"><button type="button" class="rc-cab" aria-expanded="${ab}" onclick="window._rcAbrir('${h(l.conta)}')">
          <div><b>${h(nomeLoja(l.conta))}</b><small>${h(nomeCli(l.cli))} · consulta de ${h(dataBR(l.c.em))} · ${h(l.c.fonte || 'Tiops / Mercado Livre')}</small></div>
          <span class="rc-chips">${l.c.resumo?.no_top ? `<i class="rc-ok">${l.c.resumo.no_top} no top</i>` : ''}${l.c.resumo?.preco_acima ? `<i class="rc-al">${l.c.resumo.preco_acima} acima</i>` : ''}${l.c.resumo?.termos ? `<i>${l.c.resumo.termos} termo(s)</i>` : ''}<span>${prods.length} produto(s)</span></span></button>
          ${ab ? `<div class="rc-det">${!prods.length ? `<p class="rc-sub">${(l.c.erros || []).length ? `Não consegui ler os anúncios: ${h(l.c.erros[0].erro)}` : 'Sem produto curva A com venda suficiente (3+ unidades em 30 dias).'}</p>` : prods.map(p => `<div class="rc-prod">
            <div class="rc-p-t">${p.foto ? `<img src="${h(p.foto)}" alt="" loading="lazy">` : ''}<div><b>${p.link ? `<a href="${h(p.link)}" target="_blank" rel="noopener">${h(p.produto?.titulo || p.produto?.id)}</a>` : h(p.produto?.titulo || p.produto?.id)}</b>
              <small>${h(p.categoria?.nome || p.categoria?.id || '')} · ${R$(p.produto?.preco)} · ${p.produto?.u30 ?? '—'} un. em 30 dias${p.posicao ? ` · <b>${p.posicao}º</b> no top 20` : ''}${p.mediana_lideres ? ` · mediana dos líderes ${R$(p.mediana_lideres)} (${p.lideres_com_preco})` : ''}</small></div></div>
            ${(p.achados || []).length ? `<ul class="rc-ach">${p.achados.map(a => `<li><span class="rc-tag rc-t-${h(a.tipo)}">${h(ROT[a.tipo] || a.tipo)}</span> ${h(a.texto)} <small>Fonte: ${h(a.fonte)}${a.link ? ` · <a href="${h(a.link)}" target="_blank" rel="noopener">ver busca</a>` : ''}</small></li>`).join('')}</ul>` : '<p class="rc-sub">Nenhum achado nesta semana.</p>'}
            ${(p.lideres || []).length ? `<details><summary>Líderes com preço</summary><ol class="rc-lid">${p.lideres.map(x => `<li value="${x.pos}"><a href="${h(x.link)}" target="_blank" rel="noopener">${h(x.nome || 'Produto de catálogo')}</a> · ${R$(x.preco)}</li>`).join('')}</ol></details>` : ''}
            ${p.tendencias_de ? `<p class="rc-sub">Termos em alta da categoria de cima (${h(p.tendencias_de.nome || p.tendencias_de.id)}), porque a do produto veio vazia.</p>` : ''}
          </div>`).join('')}</div>` : ''}</div>`;
      }).join('')}`;
  }
  window._rcCli = v => { st.cli = v; render(); };
  window._rcAbrir = c => { st.abertos.has(c) ? st.abertos.delete(c) : st.abertos.add(c); render(); };

  el.innerHTML = `<div class="page rc">
    <header class="rc-head"><div><h1>Radar de concorrência</h1><p>Produtos curva A do Mercado Livre × mais vendidos e buscas em alta da categoria. Atualiza 1x por semana, só leitura: nada muda no anúncio.</p></div>
      <button class="btn btn-secondary btn-sm" onclick="window._rcRecarregar()">Atualizar</button></header>
    <div id="rc-root"></div></div>
  <style>
    .rc-head{display:flex;justify-content:space-between;gap:16px;flex-wrap:wrap;align-items:flex-end;margin-bottom:14px}
    .rc-head h1{margin:0;font-size:22px;font-weight:650;letter-spacing:-.02em} .rc-head p{margin:4px 0 0;font-size:13px;color:var(--text-secondary);max-width:720px}
    .rc-filtros{margin-bottom:10px} .rc-sel{display:inline-flex;flex-direction:column;gap:4px;font-size:12px;color:var(--text-secondary)}
    .rc-resumo{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:4px;padding:14px 18px;margin-bottom:12px}
    .rc-resumo div{display:flex;flex-direction:column;gap:3px;padding:4px 12px;border-left:1px solid var(--border)} .rc-resumo div:first-child{border-left:none;padding-left:0}
    .rc-resumo span{font-size:12.5px;color:var(--text-secondary)} .rc-resumo b{font-size:20px;font-variant-numeric:tabular-nums}
    .rc-conta{padding:0;margin-bottom:8px;overflow:hidden}
    .rc-cab{width:100%;display:flex;justify-content:space-between;gap:10px;align-items:center;border:none;background:none;font:inherit;color:inherit;text-align:left;padding:12px 14px;cursor:pointer}
    .rc-cab:hover{background:color-mix(in srgb,var(--accent) 5%,transparent)} .rc-cab:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}
    .rc-cab div{display:flex;flex-direction:column;min-width:0} .rc-cab b{font-size:14px} .rc-cab small{font-size:12px;color:var(--text-muted)}
    .rc-chips{display:flex;gap:6px;align-items:center;flex-wrap:wrap;justify-content:flex-end;font-size:12px;color:var(--text-secondary)}
    .rc-chips i{font-style:normal;padding:2px 8px;border-radius:999px;background:color-mix(in srgb,var(--accent) 10%,transparent)}
    .rc-ok{background:color-mix(in srgb,#1f9d74 14%,transparent)!important} .rc-al{background:color-mix(in srgb,#d9a400 18%,transparent)!important}
    .rc-det{padding:0 14px 12px} .rc-prod{border-top:1px solid var(--border);padding:10px 0;font-size:13px;line-height:1.5}
    .rc-p-t{display:flex;gap:10px;align-items:flex-start} .rc-p-t img{width:44px;height:44px;object-fit:cover;border-radius:8px;flex:none}
    .rc-p-t div{display:flex;flex-direction:column;min-width:0} .rc-p-t small{color:var(--text-muted);font-size:12px}
    .rc-ach{margin:6px 0;padding-left:18px} .rc-ach li{margin:4px 0} .rc-ach small{display:block;color:var(--text-muted);font-size:11.5px}
    .rc-tag{font-size:11px;padding:1px 7px;border-radius:999px;background:color-mix(in srgb,var(--accent) 10%,transparent)}
    .rc-t-no_top{background:color-mix(in srgb,#1f9d74 14%,transparent)} .rc-t-preco_acima{background:color-mix(in srgb,#d9a400 18%,transparent)}
    .rc-lid{margin:4px 0;padding-left:22px;font-size:12.5px} details summary{cursor:pointer;font-size:12.5px;color:var(--text-secondary)}
    .rc-sub{font-size:12px;color:var(--text-muted);margin:4px 0} .rc-vazio{padding:22px;text-align:center;color:var(--text-secondary);font-size:13px}
  </style>`;
  window._rcRecarregar = carregar;
  GLR.quandoClientes(() => render());
  carregar();
});
