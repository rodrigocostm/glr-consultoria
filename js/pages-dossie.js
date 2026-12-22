// ============================================================
// GLR Consultoria — Dossiê de Reunião (Comercial/CS)
// ------------------------------------------------------------
// Uma tela por cliente com o que a reunião pede: vendas de 12 semanas, score das
// lojas, margem, o que os agentes fizeram, o que depende do cliente e os próximos
// passos. Tudo já medido pelo sistema (carteira da Central, base diária de vendas,
// registro do score, Fila Única, registro dos agentes, chamados); número que não
// foi apurado aparece como não apurado. Só lê. O que faltar vira chamado.
// ============================================================
const GLRDossie = (function () {
  const esc = v => (typeof window !== 'undefined' && window.glrEsc ? window.glrEsc(v) : String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`));
  const NOME = { ml: 'Mercado Livre', shopee: 'Shopee', tiktok: 'TikTok Shop', amazon: 'Amazon', magalu: 'Magalu', shein: 'Shein' };
  const mk = m => ({ meli: 'ml', mercadolivre: 'ml', tiktok_shop: 'tiktok', tiktokshop: 'tiktok' })[String(m || '').toLowerCase()] || String(m || '').toLowerCase();
  const brl = v => v == null ? 'não apurado' : `${v < 0 ? '−' : ''}R$ ${Math.abs(Math.round(v)).toLocaleString('pt-BR')}`;
  const p1 = v => v == null ? '—' : `${String(Math.round(v * 10) / 10).replace('.', ',')}%`;
  const mais = v => `${v > 0 ? '+' : ''}${p1(v)}`;
  const dm = iso => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
  const isoMais = (iso, n) => new Date(Date.parse(iso + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);

  // Puro: soma as lojas em semanas fechadas de 7 dias, terminando ontem
  function semanas(bases, ontem, n = 12) {
    const out = [];
    for (let i = n - 1; i >= 0; i--) {
      const ate = isoMais(ontem, -7 * i), de = isoMais(ate, -6); let fat = 0, ped = 0, tem = false;
      for (const dias of bases) for (const [d, v] of Object.entries(dias || {})) if (d >= de && d <= ate) { tem = true; fat += parseFloat(v.faturamento) || 0; ped += parseInt(v.pedidos) || 0; }
      out.push({ de, ate, fat: tem ? fat : null, ped });
    }
    return out;
  }
  // Puro: o que os agentes fizeram, com o resultado só do que já foi medido
  function acoes(logs) {
    const feitas = logs.filter(l => !/^Acompanhamento|^Rodada/i.test(l.titulo || '')), med = feitas.filter(l => l.medicao?.veredito);
    const quais = v => med.filter(l => l.medicao.veredito === v).length;
    const top = med.filter(l => l.medicao.veredito === 'melhorou' && l.medicao.lucro > 0).sort((a, b) => b.medicao.lucro - a.medicao.lucro).slice(0, 4);
    return { total: feitas.length, medidas: med.length, melhorou: quais('melhorou'), piorou: quais('piorou'), top };
  }
  const res = a => `${a.melhorou} ${a.melhorou === 1 ? 'melhorou' : 'melhoraram'} e ${a.piorou} ${a.piorou === 1 ? 'piorou' : 'pioraram'}`;
  // Puro: frases de abertura e passos, na ordem em que valem ser ditos
  function montar({ cli, sem, notas, fila, chamados, tarefas, ac }) {
    const ab = [], pontos = [];
    if (cli) {
      ab.push(`Vendeu ${brl(cli.fat)} no mês até agora${cli.vsAnt != null ? `, ${mais(cli.vsAnt)} contra o mesmo período do mês passado` : ''}.`);
      if (cli.proj) ab.push(cli.meta ? `No ritmo atual fecha em ${brl(cli.proj)}, ${cli.pm}% da meta de ${brl(cli.meta)}.` : `No ritmo atual fecha em ${brl(cli.proj)}. Não há meta cadastrada.`);
    }
    const u = sem[sem.length - 1], a = sem[sem.length - 2];
    if (u?.fat != null && a?.fat > 0) ab.push(`Nos últimos 7 dias vendeu ${brl(u.fat)}, ${mais((u.fat / a.fat - 1) * 100)} contra os 7 dias anteriores.`);
    const pior = notas[0]; if (pior) ab.push(pior.score < 50 ? `A loja que mais pede atenção é ${pior.nome}, com score ${pior.score}.` : `Todas as lojas com nota estão acima de 50 no score.`);
    if (ac.total) ab.push(`Os agentes fizeram ${ac.total} ${ac.total === 1 ? 'ajuste' : 'ajustes'} em 30 dias${ac.medidas ? `; de ${ac.medidas} já medidos, ${res(ac)}` : ''}.`);
    const doCliente = fila.filter(f => f.setor === 'comercial'), nossos = fila.filter(f => f.setor !== 'comercial');
    for (const f of doCliente) pontos.push({ quem: 'Cliente', texto: f.titulo, passo: f.recomendacao });
    for (const f of nossos.slice(0, 6)) pontos.push({ quem: 'GLR', texto: f.titulo, passo: f.recomendacao });
    for (const c of chamados.filter(c => ['aberto', 'em_andamento', 'aguardando_comercial'].includes(c.status))) pontos.push({ quem: c.status === 'aguardando_comercial' ? 'Cliente' : 'GLR', texto: `Chamado ${c.numero}: ${c.titulo}`, passo: null });
    for (const t of (tarefas || []).slice(0, 5)) pontos.push({ quem: 'GLR', texto: t.t, passo: t.prazo ? `Prazo ${dm(t.prazo)}` : null });
    return { abertura: ab, pontos };
  }
  // Puro: texto para colar na pauta (sem dado interno: sem comissão nem nome de cliente vizinho)
  function texto(d) {
    return [`Reunião: ${d.nome} (${new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10).split('-').reverse().join('/')})`, '', ...d.m.abertura, '', 'Margem', d.margem, '', 'Próximos passos',
      ...(d.m.pontos.length ? d.m.pontos.map(p => `• ${p.quem}: ${p.texto}${p.passo ? `. ${p.passo}` : ''}`) : ['• Nenhuma pendência aberta.'])].join('\n');
  }
  function margemTxt(c) {
    if (!c) return 'Este cliente ainda não está no retrato da Central.';
    if (c.lucro != null) return `Lucro de ${brl(c.lucro)} no mês depois de ADS e comissão, ${p1(c.mgPos ?? c.mg)} do faturamento.`;
    const falta = c.apuracao?.falta || [], a = c.apuracao;
    return `Lucro ainda não apurado${a?.pedidos ? `: ${a.cobertos || 0} de ${a.pedidos} pedidos estão completos` : ''}.${falta.length ? ` Falta: ${falta.join(', ').toLowerCase()}.` : ''}`;
  }

  // Uma série só: barras finas na cor da marca, valor escrito na maior e na última, detalhe ao passar o mouse e tabela embaixo
  function grafico(sem) {
    const vs = sem.map(s => s.fat || 0), max = Math.max(...vs); if (!(max > 0)) return '<p class="ct-sub">Sem vendas registradas nas últimas 12 semanas.</p>';
    const W = 720, A = 150, passo = W / sem.length, larg = Math.min(36, passo - 14), iMax = vs.indexOf(max), curto = v => v >= 1e6 ? `${(v / 1e6).toFixed(1).replace('.', ',')} mi` : v >= 1e3 ? `${Math.round(v / 1e3)} mil` : String(Math.round(v));
    return `<svg class="ds-graf" viewBox="0 0 ${W} 200" role="img" aria-label="Vendas por semana, da mais antiga para a mais nova"><line x1="0" x2="${W}" y1="172" y2="172" class="ds-eixo"/>
      ${sem.map((s, i) => { const h = Math.max(s.fat ? 3 : 0, vs[i] / max * A), x = i * passo + (passo - larg) / 2, y = 172 - h, r = Math.min(4, h);
        return `<g class="ds-b"><title>${dm(s.de)} a ${dm(s.ate)}: ${s.fat == null ? 'sem dados' : brl(s.fat)}, ${s.ped} pedidos</title><rect x="${i * passo}" y="0" width="${passo}" height="190" fill="transparent"/>
          ${h ? `<path d="M${x} 172V${y + r}Q${x} ${y} ${x + r} ${y}H${x + larg - r}Q${x + larg} ${y} ${x + larg} ${y + r}V172Z"/>` : ''}
          ${i === iMax || i === sem.length - 1 ? `<text x="${x + larg / 2}" y="${y - 6}" class="ds-val">${curto(vs[i])}</text>` : ''}<text x="${x + larg / 2}" y="190" class="ds-dia">${dm(s.ate)}</text></g>`; }).join('')}</svg>
      <details class="ds-tab"><summary>Ver em tabela</summary><table><tr><th>Semana</th><th>Vendas</th><th>Pedidos</th></tr>${sem.map(s => `<tr><td>${dm(s.de)} a ${dm(s.ate)}</td><td>${s.fat == null ? 'sem dados' : brl(s.fat)}</td><td>${s.ped}</td></tr>`).join('')}</table></details>`;
  }

  async function ler(cid) {
    const SC = window.GLRScoreContas, hoje = SC.hojeBRT(), ontem = SC.diaMenos(hoje, 1), d30 = new Date(Date.now() - 30 * 864e5).toISOString();
    const ok = r => { if (r.error) throw new Error(r.error.message); return r.data; };
    const cent = ok(await _sb.from('glr_sync_estado').select('cursor').eq('marketplace', 'sistema').eq('conta_id', 'central').eq('recurso', 'carteira').maybeSingle())?.cursor;
    const cli = (cent?.clientes || []).find(c => String(c.id) === String(cid)) || null, nome = cli?.nome || (GLR.clientes || []).find(c => String(c.id) === String(cid))?.nome || 'Cliente';
    let contas = cli?.contas || [];
    if (!contas.length) { let v = {}; try { v = JSON.parse(localStorage.getItem('glr_mc_vinculos') || '{}'); } catch (e) {} contas = (v[String(cid)] || []).map(x => ({ id: String(x.param_to_use?.shopId ?? x.param_to_use?.meliUserId ?? x.external_id), mp: x.marketplace })); }
    const ids = [...new Set(contas.map(c => String(c.id)))], vazio = { data: [] };
    const [bases, logs, fila, ch, regs, cfg] = await Promise.all([
      ids.length ? _sb.from('glr_sync_estado').select('marketplace,conta_id,dias:cursor->dias').eq('recurso', 'resumo').in('conta_id', ids) : vazio,
      ids.length ? _sb.from('glr_agente_log').select('titulo,criado_em,medicao:dados->medicao').in('conta_id', ids).eq('tipo', 'decisao').eq('resultado', 'executado').gte('criado_em', d30).order('criado_em', { ascending: false }).limit(1000) : vazio,
      _sb.from('glr_fila_excecoes').select('setor,tipo,titulo,recomendacao,topo,prioridade').eq('cliente_id', String(cid)).eq('status', 'aberta').order('topo', { ascending: false }).order('prioridade', { ascending: false }),
      GLRChamados.doCliente(cid, d30), SC.historico(SC.diaMenos(hoje, 31), hoje), _sb.from('glr_storage').select('dados').eq('chave', 'glr_dc_score').maybeSingle()]);
    const dias = Object.keys(regs).sort(), ult = dias[dias.length - 1], antes = dias.filter(d => d <= SC.diaMenos(ult || hoje, 30)).pop() || dias[0], conf = SC.config(cfg.data?.dados), notas = [];
    const nota = (d, ch2) => { const m = d && SC.metricasDoRegistro(regs[d], ch2); return m ? SC.deMetricas(m, conf) : null; };
    for (const c of contas) { const loja = `${mk(c.mp)}:${c.id}`, r = nota(ult, loja); if (r?.score == null) continue;
      notas.push({ loja, score: r.score, antes: antes !== ult ? nota(antes, loja)?.score ?? null : null, desde: antes, fracos: SC.fracos(r, conf).slice(0, 2).map(f => f.nome), nome: `${NOME[mk(c.mp)] || c.mp} ${String(GLR.nomeConta?.(mk(c.mp), c.id) || '').replace(`${nome} · `, '')}`.trim() }); }
    notas.sort((a, b) => a.score - b.score);
    const d = { cid, nome, cli, em: cent?.em, sem: semanas(ok(bases).map(b => b.dias), ontem), notas, ac: acoes(ok(logs)), fila: ok(fila), chamados: ch, contas };
    d.m = montar({ cli, sem: d.sem, notas, fila: d.fila, chamados: ch, tarefas: cli?.tar, ac: d.ac }); d.margem = margemTxt(cli);
    return d;
  }

  const st = { d: null, erro: null, carregando: false, cid: '' };
  function render(el) {
    const root = el.querySelector('#ds-root'); if (!root) return;
    if (!st.cid) { root.innerHTML = '<div class="ct-card">Escolha o cliente da reunião.</div>'; return; }
    if (st.carregando) { root.innerHTML = '<div class="ct-card">Montando o dossiê…</div>'; return; }
    if (st.erro) { root.innerHTML = `<div class="ct-card">${GLR.estado('erro', { erro: st.erro, oque: 'o dossiê' })}</div>`; return; }
    const d = st.d, grupo = q => d.m.pontos.filter(p => p.quem === q);
    const pts = (q, t, vazio) => `<section class="ct-card"><h2>${t}</h2>${grupo(q).map(p => `<div class="ds-ponto"><b>${esc(p.texto)}</b>${p.passo ? `<span>${esc(p.passo)}</span>` : ''}</div>`).join('') || `<div class="ct-ok">${vazio}</div>`}</section>`;
    root.innerHTML = `<div class="ct ds"><section class="ct-card ds-abre"><h2>${esc(d.nome)}</h2>${d.m.abertura.map(t => `<p>${esc(t)}</p>`).join('') || '<p>Ainda não há números para este cliente.</p>'}${d.em ? `<small class="ct-sub">Números da Central de ${GLRChamados.quando(new Date(d.em).toISOString())}.</small>` : ''}</section>
      <section class="ct-card"><h2>Vendas por semana</h2>${grafico(d.sem)}</section>
      <div class="ds-duas"><section class="ct-card"><h2>Score das lojas</h2>${d.notas.map(n => `<div class="ds-nota"><span class="ds-n ${n.score < 50 ? 'mal' : ''}">${n.score}</span><div><b>${esc(n.nome)}</b><small>${n.antes != null && n.antes !== n.score ? `Era ${n.antes} em ${dm(n.desde)}. ` : ''}${n.fracos.length ? `Melhorar: ${esc(n.fracos.join(', ').toLowerCase())}.` : ''}</small></div></div>`).join('') || '<p class="ct-sub">Nenhuma loja com dados suficientes para nota.</p>'}</section>
        <section class="ct-card"><h2>Margem</h2><p>${esc(d.margem)}</p>${d.cli?.adsPct != null ? `<p>ADS em ${p1(d.cli.adsPct)} do faturamento${d.cli.teto ? `, com teto de ${p1(d.cli.teto)}` : ', sem teto combinado'}.</p>` : ''}${d.cli?.semCustoItens ? `<p>${d.cli.semCustoItens} ${d.cli.semCustoItens === 1 ? 'produto vendeu' : 'produtos venderam'} sem custo cadastrado.</p>` : ''}</section></div>
      <section class="ct-card"><h2>O que os agentes fizeram em 30 dias</h2><p>${d.ac.total ? `${d.ac.total} ${d.ac.total === 1 ? 'ajuste' : 'ajustes'} nas campanhas. ${d.ac.medidas ? `${d.ac.medidas} já ${d.ac.medidas === 1 ? 'foi medido' : 'foram medidos'}: ${res(d.ac)}.` : 'Nenhum foi medido ainda.'}` : 'Nenhum ajuste automático no período.'}</p>
        ${d.ac.top.map(l => `<div class="ds-ponto"><b>${esc(String(l.titulo).replace(/^Aprovado manualmente — /, ''))}</b><span>${esc(String(l.medicao.resumo || '').replace(/→/g, 'para').replace('ACOS ∞', 'ACOS sem venda'))}</span></div>`).join('')}</section>
      <div class="ds-duas">${pts('Cliente', 'Combinar com o cliente', 'Nada depende do cliente agora.')}${pts('GLR', 'O que a GLR está fazendo', 'Nenhuma pendência aberta do nosso lado.')}</div>
      ${d.chamados.filter(c => c.status === 'resolvido').length ? `<section class="ct-card"><h2>Chamados resolvidos em 30 dias</h2>${d.chamados.filter(c => c.status === 'resolvido').map(c => `<div class="ds-ponto"><b>${esc(c.titulo)}</b><span>${esc(c.solucao || '')}</span></div>`).join('')}</section>` : ''}</div>`;
  }

  if (typeof Router !== 'undefined') Router.register('dossie', (params, el) => {
    const foco = String(params?.cliente || GLR.ctx?.cliente?.() || '');
    const ops = () => (GLR.clientes || []).filter(c => !/inativ|cancel|encerr/i.test(String(c.status || ''))).sort((a, b) => String(a.nome).localeCompare(String(b.nome), 'pt-BR')).map(c => `<option value="${esc(c.id)}" ${String(c.id) === st.cid ? 'selected' : ''}>${esc(c.nome)}</option>`).join('');
    async function carregar(cid) {
      st.cid = String(cid || ''); st.d = null; st.erro = null; st.carregando = !!cid; render(el); if (!cid) return;
      try { const d = await ler(cid); if (st.cid === String(cid)) st.d = d; } catch (e) { st.erro = e.message || String(e); }
      st.carregando = false; if (st.cid === String(cid)) render(el);
    }
    st.cid = foco;
    el.innerHTML = `<div class="page"><header class="ch-head ds-nao-imprime"><div><p>Tudo do cliente numa tela só, pronto para a conversa.</p></div>
      <div class="ds-topo"><select id="ds-cli" aria-label="Cliente" onchange="GLRDossie.trocar(this.value)"><option value="">Escolha o cliente</option>${ops()}</select>
      <button class="btn btn-secondary" onclick="GLRDossie.copiar()">Copiar resumo</button><button class="btn btn-secondary" onclick="window.print()">Imprimir</button><button class="btn btn-primary" onclick="GLRChamados.abrir({cliente:document.getElementById('ds-cli').value})">Abrir chamado</button></div></header><div id="ds-root"></div></div>`;
    GLRDossie.trocar = carregar;
    GLR.quandoClientes?.(() => { const s = el.querySelector('#ds-cli'); if (s) s.innerHTML = `<option value="">Escolha o cliente</option>${ops()}`; });
    carregar(foco);
  });
  return { semanas, acoes, montar, texto, margemTxt, trocar: () => {}, copiar: async () => { if (!st.d) return; try { await navigator.clipboard.writeText(texto(st.d)); GLR.avisar('Resumo copiado.', 'sucesso'); } catch (e) { GLR.avisar('O navegador não deixou copiar.', 'erro'); } } };
})();
if (typeof window !== 'undefined') window.GLRDossie = GLRDossie;
if (typeof module !== 'undefined') module.exports = GLRDossie;
