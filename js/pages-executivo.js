// ============================================================
// GLR Consultoria — Painel Executivo (Dono)
// ------------------------------------------------------------
// Receita recorrente (comissão dos últimos 30 dias fechados, a mesma conta da tela
// Rentabilidade) — com /api/adviser no ar, o card e a coluna usam a Receita GLR do Adviser
// (projeção do mês, só clientes com a comissão do mês lançada no Financeiro dos sócios), margem de cada cliente (retrato da Central), capacidade do time até 300
// clientes, execução autônoma e a ativação em lote no executor. O lote usa um modelo de
// regras editável e sempre entra em simulação: quem confere isso é o servidor
// (api/executor.js), não a tela.
// ============================================================
const GLRExecutivo = (function () {
  const esc = v => (typeof window !== 'undefined' && window.glrEsc ? window.glrEsc(v) : String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`));
  const META_CLIENTES = 300, POR_GESTOR = 100;
  const brl = v => (v == null ? '—' : `${v < 0 ? '−' : ''}R$ ${Math.abs(Math.round(v)).toLocaleString('pt-BR')}`), p1 = v => (v == null ? '—' : `${(Math.round(v * 10) / 10).toLocaleString('pt-BR')}%`), pl = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
  const CAMPOS = [['margem_minima_pct', 'Margem mínima (%)', '8'], ['verba_ads_mes_max', 'Teto de ADS no mês (R$)', 'sem teto'], ['tacos_max_pct', 'Teto de TACOS (%)', 'sem teto'],
    ['variacao_preco_max_pct', 'Mudança máxima de preço (%)', '8'], ['desconto_max_pct', 'Desconto máximo (%)', '15'], ['variacao_ads_max_pct', 'Mudança máxima de verba (%)', '20'], ['acoes_dia_max', 'Ações por dia', '25']];

  // Puro: margem do mês de um cliente do retrato da Central. Sem apuração completa, estima com os pedidos
  // que têm custo e a parte do ADS que cabe a eles; com menos da metade dos pedidos, não arrisca número.
  function margem(c) {
    if (c?.lucro != null) return { pct: c.mgPos, valor: c.lucro, tipo: 'apurada', cob: 100 };
    const a = c?.apuracao, lidos = (a?.cobertos || 0) + (a?.estimados || 0), cob = a?.pedidos ? Math.min(100, Math.round(lidos / a.pedidos * 100)) : 0;
    const base = (a?.bruto || 0) - (c?.semCusto || 0);
    if (cob < 50 || !(base > 0)) return { pct: null, valor: null, tipo: 'sem', cob };
    const lucro = (a.antesAds || 0) + (a.antesAdsEstimado || 0) - (a.ads || 0) * base / a.bruto;
    return { pct: lucro / base * 100, valor: lucro, tipo: 'estimada', cob };
  }
  // Puro: receita mensal agora e 30 dias antes; a variação compara só quem tem base nos dois períodos
  function receita({ clientes, vinculos, base, comissao, janelas, temComissao, minimo }) {
    const out = { total: 0, porCliente: new Map(), semBase: 0, semContrato: 0, varAgora: 0, varAntes: 0 };
    for (const c of clientes) {
      if (!temComissao(c)) { out.semContrato++; continue; }
      const ct = vinculos[String(c.id)] || [], a = comissao(base, c, ct, ...janelas.agora), b = comissao(base, c, ct, ...janelas.antes);
      const v = a.cobertas ? a.com : minimo(c); // sem base de vendas só dá para contar a parte fixa do contrato
      if (!a.cobertas) out.semBase++;
      out.total += v; out.porCliente.set(String(c.id), v);
      if (a.cobertas && b.cobertas === a.cobertas) { out.varAgora += a.com; out.varAntes += b.com; }
    }
    out.varPct = out.varAntes > 0 ? (out.varAgora / out.varAntes - 1) * 100 : null;
    return out;
  }
  // Puro: quantos clientes cada gestor tem e quanto falta para 100 por gestor e 300 no total
  function capacidade(clientes, gestores) {
    const n = new Map(); for (const c of clientes) n.set(String(c.gestorId ?? ''), (n.get(String(c.gestorId ?? '')) || 0) + 1);
    const ls = gestores.filter(g => n.get(String(g.id))).map(g => ({ id: String(g.id), nome: g.nome, n: n.get(String(g.id)), pct: Math.round(n.get(String(g.id)) / POR_GESTOR * 100) })).sort((a, b) => b.n - a.n);
    return { total: clientes.length, faltam: Math.max(0, META_CLIENTES - clientes.length), gestores: ls, semGestor: clientes.length - ls.reduce((s, g) => s + g.n, 0) };
  }

  const st = { el: null, d: null, erro: null, sel: new Set(), ocupado: null, ordem: 'com', falhas: [] };
  const iso = t => new Date(t - 3 * 3600e3).toISOString().slice(0, 10), DIA = 864e5;
  const janelas = (agora = Date.now()) => ({ agora: [iso(agora - 30 * DIA), iso(agora - DIA)], antes: [iso(agora - 60 * DIA), iso(agora - 31 * DIA)] });
  async function api(corpo) {
    const r = await window.glrApiFetch('/api/executor', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) }), j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`); return j;
  }
  const ler = async q => { const r = await q; if (r.error) throw new Error(r.error.message); return r.data; };
  // Receita GLR do mês, a mesma do Adviser e do Dashboard (/api/adviser): projeção do mês pelos
  // dias encerrados, só com os clientes com a comissão do mês lançada no Financeiro dos sócios.
  // Sem resposta: null, e o card volta para a comissão dos últimos 30 dias de todos os ativos.
  async function receitaAdviser() {
    try {
      const mes = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit' }).format(new Date());
      const r = await window.glrApiFetch(`/api/adviser?mes=${mes}`); if (!r.ok) return null;
      const rc = (await r.json())?.receita;
      return rc && rc.projetada != null ? rc : null;
    } catch (e) { return null; }
  }
  async function carregar() {
    const [base, cent, info, pols, ags, adv] = await Promise.all([BaseDados.carregar(), ler(_sb.from('glr_sync_estado').select('cursor').eq('marketplace', 'sistema').eq('conta_id', 'central').eq('recurso', 'carteira').maybeSingle()),
      api({ acao: 'painel' }), ler(_sb.from('glr_cliente_politica').select('cliente_id,ativo,dry_run,kill_switch,margem_ideal_pct')), ler(_sb.rpc('glr_torre_agentes', { p_dias: 30 })), receitaAdviser()]);
    let vinculos = {}; try { vinculos = JSON.parse(localStorage.getItem('glr_mc_vinculos') || '{}'); } catch (e) {}
    const clientes = (GLR.clientes || []).filter(c => !GLR.clienteInativo(c)), retrato = new Map((cent?.cursor?.clientes || []).map(c => [String(c.id), c]));
    st.d = { em: cent?.cursor?.em, info, pols: new Map((pols || []).map(p => [p.cliente_id, p])), cap: capacidade(clientes, GLR.gestores || []), auto: window.GLRTorre.autonomia(ags || []),
      adv,
      rec: adv ? { total: adv.projetada, porCliente: new Map((adv.detalhes || []).map(x => [String(x.clienteId), x.receitaProjetada])) } : receita({ clientes, vinculos, base, comissao: BaseDados.comissaoCliente, janelas: janelas(), temComissao: GLR.comissao.temComissao, minimo: c => GLR.comissao.estimar(c, 0, 0) }),
      linhas: clientes.map(c => ({ id: String(c.id), nome: c.nome, gestor: (GLR.gestores || []).find(g => String(g.id) === String(c.gestorId))?.nome || 'Sem gestor', fat: retrato.get(String(c.id))?.fat ?? null, m: margem(retrato.get(String(c.id))) })) };
  }

  // ── tela ──
  const kpi = (t, v, s) => `<div class="ct-kpi"><span class="ct-kpi-t">${t}</span><span class="ct-kpi-v ct-num">${v}</span><span class="ct-kpi-s">${s}</span></div>`;
  const situacao = p => (!p?.ativo ? ['Fora do executor', 'ct-c-tar'] : p.kill_switch ? ['Parado', 'ct-c-queda'] : p.dry_run ? ['Simulação', 'ct-c-concil'] : ['Automático', 'ct-c-ag']);
  function margensHTML(d) {
    const com = l => d.rec.porCliente.get(l.id) ?? null, ord = { com: (a, b) => (com(b) ?? -1) - (com(a) ?? -1), margem: (a, b) => (a.m.pct ?? 999) - (b.m.pct ?? 999), fat: (a, b) => (b.fat ?? -1) - (a.fat ?? -1) }[st.ordem];
    const ap = d.linhas.filter(l => l.m.tipo === 'apurada').length, es = d.linhas.filter(l => l.m.tipo === 'estimada').length;
    return `<section class="ct-card"><div class="ct-h"><h2>Margem por cliente</h2>${[['com', 'Maior receita'], ['margem', 'Menor margem'], ['fat', 'Maior faturamento']].map(([k, t]) => `<button class="ct-fl ${st.ordem === k ? 'on' : ''}" onclick="GLRExecutivo.ordenar('${k}')">${t}</button>`).join('')}</div>
      <span class="ct-sub">Margem do cliente no mês, depois de custo, taxas, comissão da GLR e ADS. ${pl(ap, 'cliente tem', 'clientes têm')} apuração completa e ${es} ${es === 1 ? 'tem' : 'têm'} estimativa com os pedidos que já têm custo. O custo interno da GLR para atender cada cliente não está cadastrado, então ele não entra aqui.</span>
      <div class="ag-rola"><table class="ag-tab tc-tab" data-todas-colunas><thead><tr><th scope="col">Cliente</th><th scope="col">Receita da GLR/mês</th><th scope="col">Faturamento no mês</th><th scope="col">Margem</th><th scope="col">Lucro no mês</th></tr></thead><tbody>
      ${d.linhas.slice().sort(ord).map(l => `<tr><th scope="row">${esc(l.nome)}<small class="ct-sub">${esc(l.gestor)}</small></th><td>${brl(com(l))}</td><td>${brl(l.fat)}</td><td class="${l.m.pct < 0 && l.m.pct != null ? 'ct-neg' : ''}">${l.m.pct == null ? 'falta custo ou repasse' : p1(l.m.pct)}${l.m.tipo === 'estimada' ? `<small>estimada, ${l.m.cob}% dos pedidos</small>` : ''}</td><td class="${l.m.valor < 0 ? 'ct-neg' : ''}">${brl(l.m.valor)}</td></tr>`).join('')}</tbody></table></div></section>`;
  }
  function capHTML(c) {
    return `<section class="ct-card"><h2>Capacidade do time</h2><span class="ct-sub">${pl(c.total, 'cliente ativo', 'clientes ativos')} de ${META_CLIENTES}. Cada gestor técnico comporta cerca de ${POR_GESTOR}.</span><div class="tc-lista">${c.gestores.map(g => `<div class="tc-item"><span class="ch-tit"><b>${esc(g.nome)}</b><span class="pe-cap" role="img" aria-label="${g.pct}% da capacidade"><i style="width:${Math.min(100, g.pct)}%"></i></span></span><span class="ct-num">${g.n} de ${POR_GESTOR}</span></div>`).join('')}${c.semGestor ? `<div class="tc-item"><span class="ch-tit"><b>Sem gestor</b><small>Defina o gestor no cadastro do cliente.</small></span><span class="ct-num">${c.semGestor}</span></div>` : ''}</div></section>`;
  }
  function loteHTML(d) {
    const m = d.info.modelo, off = st.ocupado ? 'disabled' : '', ls = d.linhas.slice().sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')), fora = ls.filter(l => !d.pols.get(l.id)?.ativo);
    return `<section class="ct-card"><h2>Ativar clientes no executor em lote</h2><span class="ct-sub">Os clientes entram em simulação: os agentes registram o que fariam e nada muda nas contas. O automático continua sendo ligado manualmente, cliente a cliente, com a margem ideal combinada.</span>
      <form class="ch-campos" id="pe-modelo" onsubmit="event.preventDefault();GLRExecutivo.salvarModelo()"><h3>Modelo de regras</h3><small class="ct-sub">A margem ideal fica fora do modelo porque é combinada com cada cliente, no Painel dos Agentes.</small>
        <div class="fl-g">${CAMPOS.map(([k, t, ph]) => `<label>${t}<input name="${k}" inputmode="decimal" placeholder="${ph}" value="${m[k] == null ? '' : esc(String(Number(m[k])).replace('.', ','))}"></label>`).join('')}</div>
        <div class="ag-agentes">${d.info.agentes.map(a => `<label class="ag-agente"><input type="checkbox" name="ag" value="${a.id}" ${m.agentes.includes(a.id) ? 'checked' : ''}><span><b>${esc(a.nome)}</b></span></label>`).join('')}</div>
        <div class="ag-bts"><button class="ct-bt" ${off}>${st.ocupado === 'modelo' ? 'Salvando…' : 'Salvar modelo'}</button></div></form>
      <div class="ct-h"><h3>Clientes</h3><button class="ct-bt" ${off} onclick="GLRExecutivo.marcarFora()">Marcar os ${fora.length} fora do executor</button><button class="ct-bt" ${off} onclick="GLRExecutivo.limpar()">Limpar</button></div>
      <div class="pe-esc">${ls.map(l => { const [t, c] = situacao(d.pols.get(l.id)); return `<label class="pe-cli"><input type="checkbox" value="${esc(l.id)}" ${st.sel.has(l.id) ? 'checked' : ''} ${off} onchange="GLRExecutivo.marcar(this.value,this.checked)"><span class="ch-tit"><b>${esc(l.nome)}</b><small>${esc(l.gestor)}</small></span><span class="ct-chip ${c}">${t}</span></label>`; }).join('')}</div>
      ${st.falhas.length ? `<div class="ct-forte">Não entraram: ${st.falhas.map(f => `${esc(f.nome || f.id)} (${esc(f.erro)})`).join('; ')}</div>` : ''}
      <div class="ag-bts"><button class="ct-bt pri" id="pe-ativar" ${off || (st.sel.size ? '' : 'disabled')} onclick="GLRExecutivo.ativar()">${rotulo()}</button></div>
      <small class="ct-sub">Quem já está no executor recebe os limites do modelo, mas mantém a margem ideal, o teto de verba e o teto de TACOS que já tinha. Cada cliente ligado consome leituras da Tiops a cada hora, então comece com um grupo pequeno.</small></section>`;
  }
  const rotulo = () => (st.ocupado === 'lote' ? 'Aplicando…' : st.sel.size ? `Aplicar o modelo em ${pl(st.sel.size, 'cliente', 'clientes')}` : 'Escolha os clientes');
  function html(d) {
    const ativos = [...d.pols.values()].filter(p => p.ativo), r = d.rec;
    return `<div class="ct tc"><div class="ct-kpis ch-kpis">
        ${d.adv ? kpi('Receita mensal da GLR', brl(r.total), `projeção do mês, a mesma do Adviser: ${brl(d.adv.base)} até o dia ${d.adv.dias || 0}${d.adv.lancadas && !d.adv.lancadas.semLancamento ? `, ${pl(d.adv.lancadas.clientes, 'cliente', 'clientes')} com a comissão do mês lançada` : ''}${d.adv.instavel ? '. Começo do mês: ainda oscila bastante' : ''}`)
          : kpi('Receita mensal da GLR', brl(r.total), `${r.varPct == null ? 'sem comparação com o período anterior' : `${r.varPct >= 0 ? '+' : ''}${p1(r.varPct)} contra os 30 dias anteriores`}${r.semBase ? `. ${pl(r.semBase, 'cliente entra', 'clientes entram')} só com a parte fixa` : ''}`)}
        ${kpi('Clientes ativos', `${d.cap.total} de ${META_CLIENTES}`, `faltam ${d.cap.faltam}${r.semContrato ? `. ${r.semContrato} sem comissão cadastrada` : ''}`)}
        ${kpi('Execução autônoma', d.auto.pct == null ? '—' : `${Math.round(d.auto.pct)}%`, `${d.auto.sozinho.toLocaleString('pt-BR')} ajustes sem ninguém apertar botão em 30 dias`)}
        ${kpi('Clientes no executor', ativos.length, `${ativos.filter(p => p.dry_run).length} em simulação e ${ativos.filter(p => !p.dry_run).length} no automático`)}</div>
      ${capHTML(d.cap)}${margensHTML(d)}${loteHTML(d)}</div>`;
  }
  const vivo = () => st.el && document.body.contains(st.el);
  function render() {
    const r = vivo() && st.el.querySelector('#pe-root'); if (!r) return;
    const rola = r.querySelector('.pe-esc')?.scrollTop || 0;
    r.innerHTML = st.erro ? `<div class="ct-card">${GLR.estado('erro', { erro: st.erro, oque: 'o Painel Executivo' })}</div>` : st.d ? html(st.d) : '<div class="ct-card">Somando a carteira…</div>';
    const n = r.querySelector('.pe-esc'); if (n) n.scrollTop = rola;
  }
  async function recarregar() { try { await carregar(); st.erro = null; } catch (e) { st.erro = e.message || String(e); } render(); }
  function lerModelo() {
    const f = document.getElementById('pe-modelo'), m = {};
    for (const [k, t] of CAMPOS) { const v = f.elements[k].value.trim(); if (!v) { m[k] = null; continue; } const n = Number(v.includes(',') ? v.replace(/\./g, '').replace(',', '.') : v); if (!Number.isFinite(n)) throw new Error(`Confira o campo ${t}.`); m[k] = n; }
    for (const [k, , ph] of CAMPOS) if (m[k] == null && /^\d+$/.test(ph)) m[k] = Number(ph); // campo obrigatório vazio volta ao padrão mostrado
    m.agentes = [...f.querySelectorAll('[name=ag]:checked')].map(x => x.value); return m;
  }
  async function salvarModelo(avisar = true) {
    if (st.ocupado) return false;
    try { const modelo = lerModelo(); st.ocupado = 'modelo'; const r = await api({ acao: 'modelo', modelo }); st.d.info.modelo = r.modelo; if (avisar) GLR.avisar?.('Modelo salvo.', 'sucesso'); return true; }
    catch (e) { GLR.avisar?.(e.message || String(e), 'erro'); return false; } finally { st.ocupado = null; if (avisar) render(); }
  }
  async function ativar() {
    const ids = [...st.sel]; if (!ids.length || st.ocupado) return;
    const autos = ids.filter(i => { const p = st.d.pols.get(i); return p?.ativo && !p.dry_run; }).length;
    if (!(await GLR.confirmar(`Aplicar o modelo em ${pl(ids.length, 'cliente', 'clientes')}? ${autos ? `${pl(autos, 'já está', 'já estão')} no automático e ${autos === 1 ? 'passa' : 'passam'} a trabalhar com estes limites na hora.` : 'Todos ficam em simulação.'}`, { ok: 'Aplicar', cancelar: 'Cancelar' }))) return;
    if (!(await salvarModelo(false))) return; // aplica o que está na tela, não uma versão antiga
    st.ocupado = 'lote'; st.falhas = []; render();
    try {
      for (let i = 0; i < ids.length; i += 50) { const r = await api({ acao: 'lote', clientes: ids.slice(i, i + 50) }); for (const x of r.resultados) if (x.ok) st.sel.delete(x.id); else st.falhas.push(x); }
      const n = ids.length - st.falhas.length; GLR.avisar?.(`Modelo aplicado em ${pl(n, 'cliente', 'clientes')}.`, st.falhas.length ? 'info' : 'sucesso');
    } catch (e) { GLR.avisar?.(e.message || String(e), 'erro'); }
    st.ocupado = null; await recarregar();
  }
  // marcar cliente não redesenha a tela: o modelo que a pessoa está digitando fica como está
  function botao() { const b = document.getElementById('pe-ativar'); if (b) { b.textContent = rotulo(); b.disabled = !st.sel.size; } }
  function selecionar(ids) { st.sel = new Set(ids); document.querySelectorAll('.pe-cli input').forEach(i => { i.checked = st.sel.has(i.value); }); botao(); }

  if (typeof Router !== 'undefined') Router.register('painel-executivo', (params, el) => {
    st.el = el; st.sel = new Set(); st.falhas = []; el.innerHTML = '<div class="page"><header class="ch-head"><div><p>Receita, margem por cliente, capacidade do time e o avanço dos agentes.</p></div></header><div id="pe-root"></div></div>';
    render(); GLR.quandoClientes(recarregar);
  });
  return { margem, receita, capacidade, janelas, salvarModelo, ativar, ordenar: k => { st.ordem = k; const m = document.querySelector('.tc-tab')?.closest('section'); if (m) m.outerHTML = margensHTML(st.d); },
    marcar: (id, on) => { on ? st.sel.add(id) : st.sel.delete(id); botao(); }, marcarFora: () => selecionar(st.d.linhas.filter(l => !st.d.pols.get(l.id)?.ativo).map(l => l.id)), limpar: () => selecionar([]) };
})();
if (typeof window !== 'undefined') window.GLRExecutivo = GLRExecutivo;
if (typeof module !== 'undefined') module.exports = GLRExecutivo;
