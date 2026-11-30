// ============================================================
// GLR Consultoria — Growth Score dos clientes (Growth Engine, Fase 4)
// ------------------------------------------------------------
// Visão "Clientes" da página Score da operação (#score-operacao). Só lê o que
// o Gerente de Conta gravou (glr_sync_estado sistema/cliente:<id>/growthscore,
// cálculo em js/growth-score.js): nota 0–100 por cliente em 10 dimensões, a
// justificativa de cada uma, as dimensões com dados insuficientes (fora da
// nota) e o histórico diário. Nada é recalculado aqui.
// ============================================================
(function (root) {
  const h = t => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  // GLR é declarado com const em js/data.js: não vira window.GLR, então lemos o global direto
  const G = () => (typeof GLR !== 'undefined' ? GLR : root.GLR) || {};
  const st = { linhas: null, erro: null, carregando: false, em: 0, abertos: new Set() };

  async function carregar(forcar, depois) {
    if (st.carregando || (!forcar && st.linhas && Date.now() - st.em < 5 * 60e3)) return;
    st.carregando = true; st.erro = null;
    const { data, error } = await _sb.from('glr_sync_estado').select('conta_id,cursor').eq('marketplace', 'sistema').eq('recurso', 'growthscore');
    st.carregando = false; st.em = Date.now();
    if (error) st.erro = error.message; else st.linhas = (data || []).map(r => ({ ...r.cursor, cid: String(r.conta_id).replace(/^cliente:/, '') }));
    if (depois) depois();
  }

  const fmtD = v => v == null ? '<span class="so-mut">—</span>' : `<span style="color:${v > 0 ? 'var(--green)' : v < 0 ? 'var(--red)' : 'inherit'}">${v > 0 ? '+' : ''}${v}</span>`;

  function spark(hist, dias, cfg, cor) {
    const pts = hist.slice(-dias).filter(p => p.s != null);
    if (pts.length < 2) return '<span class="so-mut">histórico começa hoje</span>';
    const W = 120, H = 28, x = i => (i / (pts.length - 1)) * W, y = v => H - (v / 100) * H;
    return `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Evolução do Growth Score"><polyline fill="none" stroke="${cor || 'var(--accent)'}" stroke-width="1.6" points="${pts.map((p, i) => `${x(i).toFixed(1)},${y(p.s).toFixed(1)}`).join(' ')}"/></svg>`;
  }

  // root: elemento onde desenhar; f: { gestor, dias }; SC: GLRScoreContas (faixas e cores); refazer: callback quando os dados chegam
  function render(alvo, f, SC, cfg, refazer) {
    if (!st.linhas && !st.erro) { alvo.innerHTML = '<div class="card so-vazio">Carregando o Growth Score dos clientes…</div>'; carregar(false, refazer); return; }
    if (st.linhas && Date.now() - st.em > 30 * 60e3) carregar(false, refazer); // aba aberta há muito tempo: relê em segundo plano
    if (st.erro) { alvo.innerHTML = `<div class="card so-aviso">Não consegui ler o Growth Score: ${h(st.erro)}</div>`; return; }
    const badge = (v, cls) => v == null ? '<span class="so-mut">dados insuficientes</span>' : `<span class="${cls}" style="background:${SC.cor(v, cfg)};color:${v >= cfg.faixas.limites[0] && v < cfg.faixas.limites[1] ? '#111827' : '#fff'}">${v}</span>`;
    const foco = G().ctx?.cliente?.();
    const cliDe = cid => (G().clientes || []).find(c => String(c.id) === String(cid));
    const lista = st.linhas.filter(l => {
      const c = cliDe(l.cid); if (!c || /inativ|cancel|encerr/i.test(String(c.status || ''))) return false;
      if (foco && String(c.id) !== String(foco)) return false;
      if (f.gestor === 'todos') return true;
      return f.gestor === 'sem' ? !c.gestorId : String(c.gestorId) === String(f.gestor);
    }).sort((a, b) => (a.score ?? 999) - (b.score ?? 999));
    const com = lista.filter(l => l.score != null);
    const media = com.length ? Math.round(com.reduce((s, l) => s + l.score, 0) / com.length) : null;
    const dims = (root.GLRGrowthScore?.DIMENSOES || []);
    // dimensão mais fraca da carteira (média das notas)
    const fracaCart = dims.map(d => { const ns = com.map(l => l.dimensoes?.find(x => x.id === d.id)?.nota).filter(v => v != null); return { d, n: ns.length, m: ns.length ? Math.round(ns.reduce((s, v) => s + v, 0) / ns.length) : null }; }).filter(x => x.m != null).sort((a, b) => a.m - b.m);
    const em = lista.reduce((m, l) => Math.max(m, l.em || 0), 0);
    alvo.innerHTML = `
      <div class="so-resumo card">
        <div><span>Growth Score médio</span><b>${badge(media, 'so-nota so-nota-g')}</b></div>
        <div><span>Clientes com score</span><b>${com.length}</b></div>
        <div title="Menos de ${root.GLRGrowthScore?.MIN_DIMENSOES || 5} dimensões com dado"><span>Dados insuficientes</span><b>${lista.length - com.length}</b></div>
        ${fracaCart[0] ? `<div title="Média da dimensão nos clientes com score"><span>Dimensão mais fraca da carteira</span><b style="font-size:14px">${h(fracaCart[0].d.nome)} · ${fracaCart[0].m}</b></div>` : ''}
      </div>
      <div class="so-sub">Nota de 0 a 100 por cliente em 10 dimensões, calculada todo dia pelo Gerente de Conta${em ? ` (último cálculo ${new Date(em).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })})` : ''}. Dimensão sem dado não entra na nota e aparece como "dados insuficientes". Clique no cliente para ver a justificativa de cada dimensão.</div>
      ${lista.length ? `<div class="card so-cli"><div class="so-scroll"><table class="so-tab gs-tab">
        <thead><tr><th>Cliente</th><th class="num">Score</th><th class="num">7 dias</th><th class="num">30 dias</th><th>Evolução (${f.dias} dias)</th><th>Dimensões (nota)</th><th class="num">Dados</th></tr></thead>
        <tbody>${lista.map(l => linha(l, f, badge, cfg, SC)).join('')}</tbody></table></div></div>` : '<div class="card so-vazio">Nenhum cliente com Growth Score ainda. O Gerente de Conta calcula na rodada das 08:00.</div>'}`;
  }

  function linha(l, f, badge, cfg, SC) {
    const c = (G().clientes || []).find(x => String(x.id) === l.cid), aberto = st.abertos.has(l.cid);
    const ds = l.dimensoes || [];
    const chips = ds.filter(d => d.nota != null).sort((a, b) => a.nota - b.nota).map(d => `<span class="so-fraco" style="border-color:${SC.cor(d.nota, cfg)}" title="${h(d.justificativa || d.ajuda)}">${h(d.nome)} <b>${d.nota}</b></span>`).join('');
    const det = aberto ? `<tr class="so-det"><td colspan="7">
      ${(l.alavancas || []).length ? `<p><b>O que mais sobe o score:</b> ${l.alavancas.map(a => `${h(a.nome)} (nota ${a.nota}, até +${a.pontos} pontos)`).join(' · ')}</p>` : ''}
      <table class="gs-dims"><thead><tr><th>Dimensão</th><th class="num">Peso</th><th class="num">Nota</th><th>Justificativa</th></tr></thead><tbody>
      ${ds.map(d => `<tr><td title="${h(d.ajuda)}">${h(d.nome)}</td><td class="num">${d.peso}</td><td class="num">${d.nota == null ? '<span class="so-mut">—</span>' : badge(d.nota, 'so-nota so-nota-p')}</td><td>${d.nota == null ? `<span class="so-mut">Dados insuficientes: ${h(d.insuficiente)}</span>` : h(d.justificativa)}</td></tr>`).join('')}
      </tbody></table></td></tr>` : '';
    return `<tr><td><button class="gs-cli" onclick="window._gsAbrir('${h(l.cid)}')" aria-expanded="${aberto}"><b>${h(c?.nome || l.cliente?.nome || 'Cliente')}</b></button></td>
      <td class="num">${badge(l.score, 'so-nota so-nota-p')}</td><td class="num">${fmtD(l.var7)}</td><td class="num">${fmtD(l.var30)}</td>
      <td>${spark(l.historico || [], f.dias, cfg, l.score != null ? SC.cor(l.score, cfg) : null)}</td>
      <td class="so-fracos">${chips || '<span class="so-mut">—</span>'}</td><td class="num">${l.usados ?? 0}/${l.total ?? 10}</td></tr>${det}`;
  }

  root.GLRGrowthScoreTela = { render, carregar, estado: st };
})(typeof window !== 'undefined' ? window : globalThis);
