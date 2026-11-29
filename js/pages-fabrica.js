// ============================================================
// GLR Consultoria — Fábrica de novos produtos e anúncios (Growth Engine, Fase 3)
// ------------------------------------------------------------
// Pipeline de 11 etapas por cliente (tabela glr_growth_produtos, regras em
// js/fabrica-produtos.js). Sugestões vêm do Agente de Expansão e do Radar de
// concorrência; a equipe também cadastra ideias à mão. Depois do lançamento, o
// Gerente de Conta mede todo dia o faturamento e o lucro dos anúncios ligados.
// Nada aqui publica ou altera anúncio: o cadastro é feito pela equipe.
// ============================================================
Router.register('fabrica', (params, el) => {
  const F = GLRFabrica;
  const h = t => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const R$ = v => v == null ? '<span class="fb-sd">sem dados</span>' : 'R$ ' + Math.round(v).toLocaleString('pt-BR');
  const hojeISO = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
  const st = { cli: GLR.ctx?.cliente() || '', lista: [], carregando: true, erro: null, semTabela: false, sug: null, novo: false, abertos: new Set(), email: null };
  try { _sb.auth.getUser().then(r => { st.email = r?.data?.user?.email || null; }).catch(() => {}); } catch (e) {}
  const nomeCli = cid => (GLR.clientes || []).find(c => String(c.id) === String(cid))?.nome || 'Cliente';
  const canaisDoCliente = cid => { let v = {}; try { v = JSON.parse(localStorage.getItem('glr_mc_vinculos') || '{}'); } catch (e) {} return new Set((v[String(cid)] || []).map(c => String(c.marketplace || '').toLowerCase().replace(/^(meli|mercadolivre)$/, 'ml'))).size || 1; };

  async function carregar() {
    st.carregando = true; st.erro = null; render();
    const { data, error } = await _sb.from('glr_growth_produtos').select('*').order('atualizado_em', { ascending: false }).limit(2000);
    if (error) { if (/does not exist|schema cache|42P01/i.test(error.message || '')) st.semTabela = true; else st.erro = error.message; }
    st.lista = data || []; st.carregando = false; render();
    if (st.cli) carregarSugestoes();
  }
  async function carregarSugestoes() {
    const cid = st.cli; if (!cid) return;
    st.sug = { carregando: true }; render();
    const [ex, cc] = await Promise.all([
      _sb.from('glr_sync_estado').select('cursor').eq('marketplace', 'sistema').eq('recurso', 'expansao').eq('conta_id', `cliente:${cid}`).maybeSingle(),
      _sb.from('glr_sync_estado').select('conta_id,cursor').eq('marketplace', 'ml').eq('recurso', 'concorrencia').limit(500),
    ]);
    if (cid !== st.cli) return;
    const conc = (cc.data || []).filter(r => GLR.ctx?.clienteDaConta('ml', r.conta_id) === String(cid));
    st.sug = { lista: F.sugestoes({ expansao: ex.data?.cursor, concorrencia: conc, existentes: st.lista.filter(p => String(p.cliente_id) === String(cid)).map(p => p.origem_ref) }) };
    render();
  }

  const meus = () => st.lista.filter(p => !st.cli || String(p.cliente_id) === String(st.cli));
  function linha(p) {
    const i = F.idx(p.etapa), ab = st.abertos.has(p.id), mb = F.margemBruta(p), r = p.resultado;
    return `<div class="fb-linha"><button type="button" class="fb-cab" aria-expanded="${ab}" onclick="window._fbAbrir('${p.id}')">
      <span class="fb-tit"><b>${h(p.titulo)}</b><small>${h(F.TIPOS[p.tipo] || p.tipo)}${p.marketplace ? ` · ${h(F.MKT[p.marketplace] || p.marketplace)}` : ''}${!st.cli ? ` · ${h(nomeCli(p.cliente_id))}` : ''}${p.responsavel ? ` · ${h(p.responsavel)}` : ''}</small></span>
      <span class="fb-etapa"><i style="--p:${(i + 1) / 11 * 100}%"></i>${i + 1}/11 · ${h(F.ETAPAS[i]?.t || p.etapa)}</span>
      <span class="fb-num">${r ? `${R$(r.faturamento)}<small>${r.unidades} un.</small>` : p.status !== 'ativo' ? `<small>${h(p.status)}</small>` : ''}</span></button>
      ${ab ? `<div class="fb-det">
        ${p.descricao ? `<p>${h(p.descricao)}</p>` : ''}
        <p class="fb-sub">Origem: ${h({ manual: 'cadastro manual', expansao: 'Agente de Expansão', concorrencia: 'Radar de concorrência', central: 'Central de oportunidades' }[p.origem] || p.origem)}${p.lancado_em ? ` · lançado em ${h(p.lancado_em.split('-').reverse().join('/'))}` : ''}</p>
        <div class="fb-campos"><label>Custo unitário<input type="number" step="0.01" min="0" value="${p.custo_unit ?? ''}" onchange="window._fbCampo('${p.id}','custo_unit',this.value)"></label>
          <label>Preço alvo<input type="number" step="0.01" min="0" value="${p.preco_alvo ?? ''}" onchange="window._fbCampo('${p.id}','preco_alvo',this.value)"></label>
          <label>Margem bruta<input disabled value="${mb == null ? '—' : String(mb).replace('.', ',') + '%'}"></label>
          <label>Responsável<input value="${h(p.responsavel || '')}" onchange="window._fbCampo('${p.id}','responsavel',this.value)"></label>
          <label class="fb-largo">Anúncios publicados (códigos, separados por vírgula)<input value="${h((p.item_ids || []).join(', '))}" placeholder="MLB123…, 2345…" onchange="window._fbCampo('${p.id}','item_ids',this.value)"></label></div>
        ${r ? `<table class="fb-tab"><tr><th>Desde o lançamento (${r.dias} dias)</th><th>Últimos 30 dias</th><th>Lucro</th></tr><tr><td>${R$(r.faturamento)} · ${r.unidades} un. · ${r.pedidos} pedidos</td><td>${R$(r.faturamento30)} · ${r.unidades30} un.</td><td>${r.lucro == null ? '<span class="fb-sd">sem dados de custo</span>' : R$(r.lucro)}</td></tr></table>` : p.lancado_em ? '<p class="fb-sub">O faturamento aparece depois da próxima rodada do Gerente (todo dia de manhã).</p>' : ''}
        <div class="fb-acoes">${p.status === 'ativo' && i < 10 ? `<button class="btn btn-primary btn-sm" onclick="window._fbMover('${p.id}','${F.ETAPAS[i + 1].id}')">Avançar para ${h(F.ETAPAS[i + 1].t)}</button>` : ''}
          ${i > 0 && p.status === 'ativo' ? `<select onchange="if(this.value)window._fbMover('${p.id}',this.value)"><option value="">Voltar para…</option>${F.ETAPAS.slice(0, i).map(e => `<option value="${e.id}">${h(e.t)}</option>`).join('')}</select>` : ''}
          ${p.status === 'ativo' ? `<button class="btn btn-secondary btn-sm" onclick="window._fbStatus('${p.id}','pausado')">Pausar</button><button class="btn btn-secondary btn-sm" onclick="window._fbStatus('${p.id}','descartado')">Descartar</button>` : `<button class="btn btn-secondary btn-sm" onclick="window._fbStatus('${p.id}','ativo')">Reativar</button>`}</div>
        ${(p.historico || []).length ? `<details class="fb-hist"><summary>Histórico</summary><ul>${p.historico.slice().reverse().map(x => `<li>${h(new Date(x.em).toLocaleDateString('pt-BR'))} · ${h(x.por || '')} · ${h(x.acao || '')}${x.nota ? ` — ${h(x.nota)}` : ''}</li>`).join('')}</ul></details>` : ''}
      </div>` : ''}</div>`;
  }

  function render() {
    const root = el.querySelector('#fb-root'); if (!root) return;
    if (st.carregando) { root.innerHTML = '<div class="card fb-vazio">Carregando…</div>'; return; }
    if (st.semTabela) { root.innerHTML = '<div class="card fb-vazio">A tabela da Fábrica ainda não foi criada no banco (supabase-growth-produtos.sql).</div>'; return; }
    if (st.erro) { root.innerHTML = `<div class="card">${GLR.estado('erro', { erro: st.erro, oque: 'a fábrica' })}</div>`; return; }
    const lista = meus(), res = F.resumo(lista), m = st.cli ? F.meta(lista, { canaisComConta: canaisDoCliente(st.cli), hoje: hojeISO() }) : null;
    const clientes = (GLR.clientes || []).slice().sort((a, b) => String(a.nome).localeCompare(String(b.nome)));
    root.innerHTML = `
      <div class="fb-filtros"><label class="fb-sel">Cliente<select onchange="window._fbCli(this.value)"><option value="">Todos</option>${clientes.map(c => `<option value="${h(c.id)}" ${String(st.cli) === String(c.id) ? 'selected' : ''}>${h(c.nome)}</option>`).join('')}</select></label>
        ${st.cli ? `<button class="btn btn-primary btn-sm" onclick="window._fbNovo(true)">Nova ideia</button>` : '<span class="fb-sub">Escolha um cliente para ver sugestões e cadastrar ideias.</span>'}</div>
      <div class="card fb-resumo"><div><span>Em andamento</span><b>${res.ativos}</b></div><div><span>Lançados</span><b>${res.lancados}</b></div>
        <div><span>Faturamento dos lançados</span><b>${R$(res.faturamento)}</b></div><div><span>Lucro dos lançados</span><b>${res.lucro == null ? '<span class="fb-sd">sem dados de custo</span>' : R$(res.lucro)}</b></div>
        ${m ? `<div><span>Meta de lançamentos (90 dias)</span><b>${m.lancamentos_90d}${m.referencia ? ' <small>referência</small>' : ''}</b><small>${h(m.texto)}</small></div>` : ''}</div>
      ${m?.cheio ? '<div class="fb-aviso">Há muito mais ideias em andamento do que a capacidade de lançamento deste cliente. Vale descartar ou pausar as mais fracas.</div>' : ''}
      <div class="card fb-funil">${F.ETAPAS.map((e, i) => `<div><small>${i + 1}</small><b>${res.porEtapa[e.id]}</b><span>${h(e.t)}</span></div>`).join('')}</div>
      ${st.novo ? `<div class="card fb-form"><div class="fb-campos">
        <label>Tipo<select id="fb-n-tipo">${Object.entries(F.TIPOS).map(([k, v]) => `<option value="${k}">${h(v)}</option>`).join('')}</select></label>
        <label class="fb-largo">Produto ou ideia<input id="fb-n-tit" maxlength="140" placeholder="Ex.: Kit 2 mesas de cabeceira com rodinhas"></label>
        <label>Canal alvo<select id="fb-n-mkt"><option value="">—</option>${Object.entries(F.MKT).map(([k, v]) => `<option value="${k}">${h(v)}</option>`).join('')}</select></label>
        <label class="fb-todo">Por quê (evidência)<textarea id="fb-n-desc" rows="2"></textarea></label></div>
        <div class="fb-acoes"><button class="btn btn-primary btn-sm" onclick="window._fbCriar()">Cadastrar</button><button class="btn btn-secondary btn-sm" onclick="window._fbNovo(false)">Cancelar</button></div></div>` : ''}
      ${st.cli ? `<div class="card fb-sug"><b>Sugestões do sistema</b> <small class="fb-sub">do Agente de Expansão e do Radar de concorrência, com a fonte</small>
        ${!st.sug || st.sug.carregando ? '<p class="fb-sub">Carregando…</p>' : !st.sug.lista.length ? '<p class="fb-sub">Nenhuma sugestão nova para este cliente agora.</p>' : `<ul>${st.sug.lista.map((s, i) => `<li><div><b>${h(s.titulo)}</b><p>${h(s.descricao)}</p><small class="fb-sub">Fonte: ${h(s.fonte)}</small></div><button class="btn btn-secondary btn-sm" onclick="window._fbAdotar(${i})">Pôr no pipeline</button></li>`).join('')}</ul>`}</div>` : ''}
      <div class="card fb-lista">${lista.length ? lista.sort((a, b) => (a.status === 'ativo' ? 0 : 1) - (b.status === 'ativo' ? 0 : 1) || F.idx(b.etapa) - F.idx(a.etapa)).map(linha).join('') : '<div class="fb-vazio">Nenhuma ideia no pipeline ainda.</div>'}</div>`;
  }

  const quem = () => st.email || 'equipe';
  async function salvar(p, mud, acao, nota) {
    const historico = [...(p.historico || []), { em: new Date().toISOString(), por: quem(), acao, ...(nota ? { nota } : {}) }];
    const { data, error } = await _sb.from('glr_growth_produtos').update({ ...mud, historico, atualizado_em: new Date().toISOString() }).eq('id', p.id).select().maybeSingle();
    if (error) { GLR.avisar(`Não salvei: ${error.message}`, 'erro'); return false; }
    Object.assign(p, data || mud, { historico }); render(); return true;
  }
  window._fbCli = v => { st.cli = v; st.sug = null; render(); if (v) carregarSugestoes(); };
  window._fbAbrir = id => { st.abertos.has(id) ? st.abertos.delete(id) : st.abertos.add(id); render(); };
  window._fbNovo = v => { st.novo = v; render(); };
  window._fbCriar = async () => {
    const titulo = el.querySelector('#fb-n-tit')?.value.trim(); if (!titulo) return GLR.avisar('Escreva o produto ou a ideia.', 'erro');
    const row = { cliente_id: String(st.cli), tipo: el.querySelector('#fb-n-tipo').value, titulo, marketplace: el.querySelector('#fb-n-mkt').value || null, descricao: el.querySelector('#fb-n-desc').value.trim() || null,
      origem: 'manual', historico: [{ em: new Date().toISOString(), por: quem(), acao: 'cadastrada' }] };
    const { data, error } = await _sb.from('glr_growth_produtos').insert(row).select().maybeSingle();
    if (error) return GLR.avisar(`Não salvei: ${error.message}`, 'erro');
    st.lista.unshift(data); st.novo = false; render(); GLR.avisar('Ideia cadastrada.', 'sucesso');
  };
  window._fbAdotar = async i => {
    const s = st.sug?.lista?.[i]; if (!s) return;
    const row = { cliente_id: String(st.cli), tipo: s.tipo, titulo: s.titulo.slice(0, 140), descricao: `${s.descricao} Fonte: ${s.fonte}.`, origem: s.origem, origem_ref: s.origem_ref, marketplace: s.marketplace || null, conta_id: s.conta_id || null,
      historico: [{ em: new Date().toISOString(), por: quem(), acao: 'veio das sugestões' }] };
    const { data, error } = await _sb.from('glr_growth_produtos').insert(row).select().maybeSingle();
    if (error) return GLR.avisar(/duplicate|unique/i.test(error.message) ? 'Essa sugestão já está no pipeline.' : `Não salvei: ${error.message}`, 'erro');
    st.lista.unshift(data); st.sug.lista.splice(i, 1); render();
  };
  window._fbCampo = async (id, k, v) => {
    const p = st.lista.find(x => x.id === id); if (!p) return;
    const val = k === 'item_ids' ? [...new Set(String(v).split(/[\s,;]+/).map(x => x.trim().toUpperCase()).filter(Boolean))].slice(0, 20)
      : ['custo_unit', 'preco_alvo'].includes(k) ? (v === '' ? null : Math.max(0, parseFloat(String(v).replace(',', '.')) || 0)) : String(v).trim() || null;
    await salvar(p, { [k]: val }, `editou ${{ custo_unit: 'o custo', preco_alvo: 'o preço alvo', responsavel: 'o responsável', item_ids: 'os anúncios' }[k] || k}`);
  };
  window._fbMover = async (id, para) => {
    const p = st.lista.find(x => x.id === id); if (!p) return;
    const volta = F.idx(para) < F.idx(p.etapa), precisaNota = volta || p.etapa === 'aprovacao';
    const nota = precisaNota ? await GLR.perguntar(volta ? 'Por que voltou de etapa?' : 'Como o cliente aprovou? (quem e quando)', { valor: '' }) : '';
    if (nota === null) return;
    const ok = F.mover(p, para, nota); if (!ok.ok) return GLR.avisar(ok.motivo, 'erro');
    const nome = F.ETAPAS[F.idx(para)].t;
    await salvar(p, { etapa: para, ...(ok.lancar && !p.lancado_em ? { lancado_em: hojeISO() } : {}) }, `${volta ? 'voltou' : 'avançou'} para ${nome}`, nota || null);
  };
  window._fbStatus = async (id, status) => {
    const p = st.lista.find(x => x.id === id); if (!p) return;
    const nota = status === 'descartado' ? await GLR.perguntar('Motivo do descarte', { valor: '' }) : '';
    if (nota === null) return;
    await salvar(p, { status }, { pausado: 'pausou', descartado: 'descartou', ativo: 'reativou' }[status], nota || null);
  };

  el.innerHTML = `<div class="page fb">
    <header class="fb-head"><div><h1>Fábrica de novos produtos</h1><p>Da ideia à escala em 11 etapas, por cliente. Sugestões do Agente de Expansão e do Radar de concorrência; o faturamento dos lançados é medido todo dia. Nada aqui publica anúncio.</p></div>
      <button class="btn btn-secondary btn-sm" onclick="window._fbRecarregar()">Atualizar</button></header>
    <div id="fb-root"></div></div>
  <style>
    .fb-head{display:flex;justify-content:space-between;gap:16px;flex-wrap:wrap;align-items:flex-end;margin-bottom:14px}
    .fb-head h1{margin:0;font-size:22px;font-weight:650;letter-spacing:-.02em} .fb-head p{margin:4px 0 0;font-size:13px;color:var(--text-secondary);max-width:760px}
    .fb-filtros{display:flex;gap:12px;align-items:flex-end;flex-wrap:wrap;margin-bottom:10px} .fb-sel{display:flex;flex-direction:column;gap:4px;font-size:12px;color:var(--text-secondary)}
    .fb-resumo{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:4px;padding:14px 18px;margin-bottom:12px}
    .fb-resumo div{display:flex;flex-direction:column;gap:3px;padding:4px 12px;border-left:1px solid var(--border)} .fb-resumo div:first-child{border-left:none;padding-left:0}
    .fb-resumo span{font-size:12.5px;color:var(--text-secondary)} .fb-resumo b{font-size:20px;font-variant-numeric:tabular-nums} .fb-resumo small{font-size:11.5px;color:var(--text-muted);font-weight:400}
    .fb-funil{display:grid;grid-template-columns:repeat(11,minmax(0,1fr));gap:4px;padding:10px 12px;margin-bottom:12px;overflow-x:auto}
    .fb-funil div{display:flex;flex-direction:column;align-items:center;text-align:center;gap:2px;min-width:70px} .fb-funil b{font-size:17px} .fb-funil span{font-size:11px;color:var(--text-secondary);line-height:1.2} .fb-funil small{font-size:10.5px;color:var(--text-muted)}
    .fb-form,.fb-sug{padding:14px 16px;margin-bottom:12px;font-size:13px} .fb-sug ul{list-style:none;margin:8px 0 0;padding:0} .fb-sug li{display:flex;justify-content:space-between;gap:12px;align-items:center;padding:8px 0;border-top:1px solid var(--border)} .fb-sug p{margin:2px 0}
    .fb-campos{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin:8px 0} .fb-campos label{display:flex;flex-direction:column;gap:4px;font-size:12px;color:var(--text-secondary)}
    .fb-campos input,.fb-campos select,.fb-campos textarea{font:inherit;font-size:13px;padding:7px 9px;border:1px solid var(--border);border-radius:8px;background:var(--bg-card);color:var(--text)}
    .fb-largo{grid-column:span 2} .fb-todo{grid-column:1/-1}
    .fb-lista{padding:0;overflow:hidden} .fb-linha{border-bottom:1px solid var(--border)} .fb-linha:last-child{border-bottom:none}
    .fb-cab{width:100%;display:grid;grid-template-columns:minmax(0,1fr) 240px 110px;gap:10px;align-items:center;border:none;background:none;font:inherit;color:inherit;text-align:left;padding:10px 14px;cursor:pointer}
    .fb-cab:hover{background:color-mix(in srgb,var(--accent) 5%,transparent)} .fb-cab:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}
    .fb-tit{display:flex;flex-direction:column;min-width:0} .fb-tit b{font-size:13.5px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap} .fb-tit small{font-size:12px;color:var(--text-muted)}
    .fb-etapa{font-size:12px;color:var(--text-secondary);display:flex;flex-direction:column;gap:4px} .fb-etapa i{display:block;height:4px;border-radius:4px;background:linear-gradient(90deg,var(--accent) var(--p),var(--border) var(--p))}
    .fb-num{text-align:right;font-size:13px;display:flex;flex-direction:column} .fb-num small{font-size:11.5px;color:var(--text-muted)}
    .fb-det{padding:2px 14px 14px;font-size:13px;line-height:1.5} .fb-det p{margin:6px 0} .fb-sub{font-size:12px;color:var(--text-muted)} .fb-sd{color:var(--text-muted);font-size:12px}
    .fb-tab{width:100%;max-width:720px;border-collapse:collapse;font-size:12.5px;margin:8px 0} .fb-tab th{text-align:left;font-weight:600;color:var(--text-secondary);padding:5px 8px;border-bottom:1px solid var(--border)} .fb-tab td{padding:5px 8px}
    .fb-acoes{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:8px} .fb-acoes select{font:inherit;font-size:12.5px;padding:5px 8px;border:1px solid var(--border);border-radius:8px;background:var(--bg-card);color:var(--text)}
    .fb-hist ul{margin:4px 0;padding-left:18px;color:var(--text-secondary)} details summary{cursor:pointer;font-size:12.5px;color:var(--text-secondary)}
    .fb-aviso{padding:8px 12px;border-radius:10px;background:color-mix(in srgb,#d9a400 12%,transparent);font-size:12.5px;margin-bottom:12px}
    .fb-vazio{padding:22px;text-align:center;color:var(--text-secondary);font-size:13px}
    @media (max-width:760px){.fb-cab{grid-template-columns:minmax(0,1fr) auto}.fb-cab .fb-etapa{display:none}.fb-largo{grid-column:auto}.fb-sug li{flex-direction:column;align-items:flex-start}}
  </style>`;
  window._fbRecarregar = () => { st.sug = null; carregar(); };
  GLR.quandoClientes(() => render());
  carregar();
});
