// ============================================================
// GLR Consultoria — Painel de Comando dos Agentes
// ------------------------------------------------------------
// Uma tela para mandar nos agentes executores (api/executor.js): quem está ligado, o que
// cada agente fez ou faria, os limites do cliente, desfazer, emergência e o placar antes e
// depois. Lê glr_cliente_politica, glr_acao_fila e glr_executor_rodada (só a equipe enxerga);
// toda mudança passa pelo servidor, que confere os limites e a ativação manual por cliente.
//   #painel-agentes            → clientes no executor
//   #painel-agentes?cliente=11 → um cliente
// ============================================================
window.GLRAgentes = (function () {
  const esc = v => (window.glrEsc ? window.glrEsc(v) : String(v ?? ''));
  const n1 = v => (v == null ? '—' : Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 1 })), brl = v => (v == null ? '—' : Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })), pct = v => (v == null ? '—' : n1(v) + '%');
  const quando = iso => (iso ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' }) : '—'), dia = d => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : '—');
  const pl = (n, um, varios) => `${n} ${n === 1 ? um : varios}`, hoje = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
  const MKT = { ml: 'Mercado Livre', shopee: 'Shopee', tiktok: 'TikTok Shop', amazon: 'Amazon', magalu: 'Magalu', shein: 'Shein' };
  const EST = { dry_run: ['Simulada', 'ct-c-concil'], executada: ['Executada', 'ct-c-ag'], escalada: ['Espera decisão', 'ct-c-meta'], pendente: ['Na fila', 'ct-c-tar'], executando: ['Executando', 'ct-c-tar'], erro: ['Falhou', 'ct-c-queda'], desfeita: ['Desfeita', 'ct-c-tar'], rejeitada: ['Recusada', 'ct-c-tar'], ciente: ['Tratada', 'ct-c-tar'], expirada: ['Venceu', 'ct-c-tar'] };
  const FILTROS = [['todas', 'Todas', null], ['decidir', 'Esperam decisão', ['escalada']], ['feitas', 'Executadas', ['executada', 'desfeita']], ['simuladas', 'Simuladas', ['dry_run']], ['confirmar', 'Aguardando confirmação', ['executando']], ['erros', 'Com falha', ['erro']]];
  const CAMPOS = [['margem_ideal_pct', 'Margem ideal depois do ADS (%)', 'automática'], ['margem_minima_pct', 'Margem mínima (%)', '8'], ['verba_ads_mes_max', 'Teto de ADS no mês (R$)', 'sem teto'], ['tacos_max_pct', 'Teto de TACOS (%)', 'sem teto'],
    ['variacao_preco_max_pct', 'Mudança máxima de preço (%)', '8'], ['desconto_max_pct', 'Desconto máximo (%)', '15'], ['variacao_ads_max_pct', 'Mudança máxima de verba (%)', '20'], ['acoes_dia_max', 'Ações por dia', '25']];
  const st = { el: null, info: null, pols: [], rodadas: new Map(), esperam: new Map(), cid: null, acoes: [], filtro: 'todas', agente: '', ocupado: null, erro: null };
  const pol = id => st.pols.find(p => p.cliente_id === String(id));

  async function api(corpo) {
    const r = await window.glrApiFetch('/api/executor', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) }), j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
    return j;
  }
  const ler = async q => { const { data, error } = await q; if (error) throw error; return data || []; };
  async function carregar() {
    const [info, pols, rod, esc_] = await Promise.all([api({ acao: 'painel' }), ler(_sb.from('glr_cliente_politica').select('*').order('cliente_nome')),
      ler(_sb.from('glr_executor_rodada').select('*').gte('dia', new Date(Date.now() - 3 * 864e5).toISOString().slice(0, 10)).order('dia', { ascending: false })), ler(_sb.from('glr_acao_fila').select('cliente_id').eq('status', 'escalada').limit(1000))]);
    st.info = info; st.pols = pols; st.rodadas = new Map(); st.esperam = new Map();
    for (const r of rod) if (!st.rodadas.has(r.cliente_id)) st.rodadas.set(r.cliente_id, r);
    for (const a of esc_) st.esperam.set(a.cliente_id, (st.esperam.get(a.cliente_id) || 0) + 1);
  }
  const carregarAcoes = async () => { st.acoes = await ler(_sb.from('glr_acao_fila').select('id,marketplace,conta_id,agente,tipo,status,item_id,rotulo,motivo,trava,impacto,antes,depois,payload,rollback,resultado,erro,parecer,criado_em,executado_em,desfeito_em,decidido_por').eq('cliente_id', st.cid).gte('criado_em', new Date(Date.now() - 30 * 864e5).toISOString()).order('id', { ascending: false }).limit(300)); };

  // ── Peças puras ──
  // margem ideal automática (api/_margem-ideal-auto.js): vale enquanto o campo da margem ideal ficar vazio
  function idealAutoHTML(p) {
    const b = p.margem_ideal_auto_base || {}, em = p.margem_ideal_auto_em ? ` Calculada em ${quando(p.margem_ideal_auto_em)}.` : '';
    if (p.margem_ideal_auto_pct == null) return p.margem_ideal_auto_em ? `<small class="ct-sub">Margem ideal automática: não calculada. ${esc(b.motivo || '')}${em}</small>` : '<small class="ct-sub">Margem ideal automática: o sistema calcula na próxima rodada.</small>';
    const auto = Math.max(Number(p.margem_ideal_auto_pct), Number(p.margem_minima_pct ?? 8));
    return `<small class="ct-sub">Margem ideal automática: ${pct(auto)}${p.margem_ideal_pct != null ? ' (não vale, porque a margem ideal acima foi preenchida)' : ', usada pelos agentes enquanto o campo acima ficar vazio'}. Base dos últimos 30 dias: margem antes do ADS ${pct(b.margem_antes)}, ADS ${pct(b.tacos)} da venda, margem depois do ADS ${pct(b.margem_pos)}; entre a mínima e 15%.${em}</small>`;
  }
  const situacao = (p, emergencia) => (!p?.ativo ? ['Fora do executor', 'ct-c-tar'] : emergencia || p.kill_switch ? ['Parado', 'ct-c-queda'] : p.dry_run ? ['Simulação', 'ct-c-concil'] : ['Automático', 'ct-c-ag']);
  function mudanca(a) {
    const de = a.antes?.valor, para = a.depois?.valor, f = /roas/.test(a.tipo) ? n1 : brl, partes = [];
    if (de != null && para != null) partes.push(`${f(de)} → ${f(para)}`);
    if (a.depois?.desconto != null) partes.push(`${pct(a.depois.desconto)} de desconto`);
    if (a.depois?.margem != null) partes.push(`margem ${a.antes?.margem != null ? `${pct(a.antes.margem)} → ` : ''}${pct(a.depois.margem)}`);
    return partes.join(' · ');
  }
  function placarHTML(p, rod) {
    const x = rod?.placar; if (!x) return '<section class="ct-card"><h3>Placar de retorno</h3><span class="ct-sub">O placar sai uma vez por dia, na primeira rodada depois das 6h.</span></section>';
    const A = x.antes || {}, D = x.depois, linha = (nome, k, f, bom) => { const a = A[k], d = D?.[k], dif = a != null && d != null ? d - a : null; return `<tr><th scope="row">${nome}</th><td>${f(a)}</td><td>${D ? f(d) : '—'}</td><td class="${!dif || !bom ? '' : (dif > 0) === (bom > 0) ? 'ct-pos' : 'ct-neg'}">${dif == null ? '—' : (dif > 0 ? '+ ' : dif < 0 ? '− ' : '') + f(Math.abs(dif))}</td></tr>`; };
    const pronta = new Date(Date.parse(`${x.inicio || hoje()}T12:00:00Z`) + 7 * 864e5).toISOString().slice(0, 10), ia = x.ia || {};
    return `<section class="ct-card"><div class="ct-h"><h3>Placar de retorno</h3><span class="ct-sub">${pl(x.janela, 'dia', 'dias')} antes de ${dia(x.inicio)} contra ${D ? `os últimos ${pl(x.janela, 'dia', 'dias')}` : 'o período com os agentes'}</span></div>
      <div class="ag-rola"><table class="ag-tab"><thead><tr><th scope="col">No período</th><th scope="col">Antes</th><th scope="col">Com os agentes</th><th scope="col">Diferença</th></tr></thead><tbody>
      ${linha('Faturamento', 'faturamento', brl, 1)}${linha('Lucro depois do ADS', 'lucro', brl, 1)}${linha('Margem líquida', 'margem', pct, 1)}${linha('Gasto de ADS', 'ads', brl, 0)}${linha('ROAS', 'roas', n1, 1)}${linha('TACOS', 'tacos', pct, -1)}
      </tbody></table></div>
      <div class="ag-ia"><b>US$ ${Number(ia.total || 0).toFixed(2).replace('.', ',')}</b><span>de IA desde ${dia(ia.desde)}: US$ ${Number(ia.direto || 0).toFixed(2).replace('.', ',')} direto deste cliente e US$ ${Number(ia.rateio || 0).toFixed(2).replace('.', ',')} da parte dele no uso geral.</span></div>
      <small class="ct-sub">${D ? '' : `O comparativo aparece a partir de ${dia(pronta)}, com 7 dias completos. `}Lucro e margem usam os ${A.coberto ?? 0}% da venda com custo cadastrado. ${p.dry_run ? 'Em simulação os agentes não mudam nada, então este placar ainda não mede o efeito deles. ' : ''}Época do ano e campanhas também mexem nos números.</small></section>`;
  }
  // capa atual e capa nova lado a lado (agente de Fotos de capa)
  const fotoOk = u => /^https:\/\/[^\s"'<>]+$/.test(String(u || ''));
  const fotosHTML = a => {
    const lado = (x, t, n) => `<figure style="margin:0;text-align:center"><a href="${esc(x.foto)}" target="_blank" rel="noopener"><img src="${esc(x.foto)}" alt="${t}" loading="lazy" style="width:160px;height:160px;object-fit:contain;background:#fff;border:1px solid #ddd;border-radius:6px"></a><figcaption><small>${t}${x.nota != null ? ` · ${n} ${esc(x.nota)}/10` : ''}</small></figcaption></figure>`;
    const fila = (ls, t) => `<div><small>${t}</small><div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:2px">${ls.filter(fotoOk).map(u => `<a href="${esc(u)}" target="_blank" rel="noopener"><img src="${esc(u)}" alt="" loading="lazy" style="width:72px;height:72px;object-fit:contain;background:#fff;border:1px solid #ddd;border-radius:4px"></a>`).join('')}</div></div>`;
    if (!fotoOk(a.antes?.foto) || !fotoOk(a.depois?.foto)) return '';
    const todas = Array.isArray(a.depois.fotos) && a.depois.fotos.length > 1;
    return `<div style="display:flex;gap:10px;flex-wrap:wrap;margin:6px 0">${lado(a.antes, 'Capa atual', 'nota')}${lado(a.depois, 'Capa nova', 'fidelidade')}</div>${todas ? `<div style="display:grid;gap:6px;margin:4px 0">${fila(a.antes.fotos || [], 'Fotos de hoje')}${fila(a.depois.fotos, 'Fotos propostas')}</div>` : ''}`;
  };
  function acaoHTML(a) {
    const [rot, cor] = a.resultado?.confirmacao_pendente ? ['Aguardando confirmação', 'ct-c-meta'] : EST[a.status] || ['Registro', 'ct-c-tar'], nome = st.info.agentes.find(x => x.id === a.agente)?.nome || a.agente, off = st.ocupado ? 'disabled' : '', bt = (t, f, c = '') => `<button class="ct-bt ${c}" ${off} onclick="GLRAgentes.${f}">${t}</button>`;
    const texto = a.antes?.texto || a.depois?.texto || a.antes?.pergunta, med = a.resultado?.medicao;
    const acoes = a.status === 'escalada' ? (a.payload ? bt('Aprovar', `decidir('aprovar',${a.id})`, 'pri') + bt('Recusar', `decidir('recusar',${a.id})`) : bt('Já tratei', `decidir('aprovar',${a.id})`, 'pri'))
      : a.status === 'executada' && a.rollback ? bt('Desfazer', `desfazer(${a.id})`)
        : a.status === 'dry_run' ? bt('Faria igual', `parecer(${a.id},'certo')`, a.parecer === 'certo' ? 'pri' : '') + bt('Não faria', `parecer(${a.id},'errado')`, a.parecer === 'errado' ? 'pri' : '') : '';
    return `<div class="ag-acao"><div class="ag-acao-topo"><span class="ct-chip ${cor}">${rot}</span><b>${esc(a.rotulo || a.tipo)}</b><small>${esc(nome)} · ${esc(MKT[a.marketplace] || a.marketplace)} · ${quando(a.criado_em)}</small></div>
      ${mudanca(a) ? `<div class="ct-num ag-mud">${esc(mudanca(a))}</div>` : ''}<div>${esc(a.motivo)}</div>${fotosHTML(a)}
      ${a.trava ? `<small class="ct-at">${a.status === 'dry_run' ? 'No automático, iria para uma pessoa: ' : 'Parou aqui: '}${esc(a.trava)}</small>` : ''}${a.erro ? `<small class="ct-neg">${esc(a.erro)}</small>` : ''}
      ${a.resultado?.confirmacao_pendente ? `<small class="ct-sub">${esc(a.resultado.texto || 'O marketplace ainda não confirmou. Não será reenviada.')}</small>` : ''}
      ${med ? `<small class="ct-sub">Uma semana depois: ${brl(med.lucro)} de lucro no anúncio contra a semana anterior.</small>` : ''}
      ${texto ? `<details><summary>${a.antes?.pergunta ? 'Ver pergunta e resposta' : 'Ver antes e depois'}</summary><div class="ag-textos"><p>${esc(a.antes?.pergunta || a.antes?.texto || 'Vazio')}</p><p>${esc(a.depois?.texto || 'Sem texto proposto')}</p></div></details>` : ''}
      <div class="ag-acao-pe">${a.impacto ? `<small class="ct-sub">${brl(a.impacto)} em jogo no mês</small>` : ''}${a.decidido_por ? `<small class="ct-sub">por ${esc(String(a.decidido_por).split('@')[0])}</small>` : ''}<span class="ag-bts">${acoes}</span></div></div>`;
  }
  function acoesHTML() {
    const tipo = FILTROS.find(f => f[0] === st.filtro)[2], base = st.acoes.filter(a => !st.agente || a.agente === st.agente), ls = base.filter(a => !tipo || tipo.includes(a.status));
    return `<div class="ct-h"><h3>Ações dos últimos 30 dias</h3>${FILTROS.map(([id, t, s]) => `<button class="ct-fl ${st.filtro === id ? 'on' : ''}" onclick="GLRAgentes.filtrar('${id}')">${t} · ${base.filter(a => !s || s.includes(a.status)).length}</button>`).join('')}
      <select class="ag-sel" aria-label="Agente" onchange="GLRAgentes.porAgente(this.value)"><option value="">Todos os agentes</option>${st.info.agentes.map(a => `<option value="${a.id}" ${st.agente === a.id ? 'selected' : ''}>${esc(a.nome)}</option>`).join('')}</select></div>
      ${ls.slice(0, 100).map(acaoHTML).join('') || '<div class="ct-sub">Nenhuma ação aqui.</div>'}${ls.length > 100 ? '<small class="ct-sub">Mostrando as 100 mais recentes.</small>' : ''}`;
  }

  // ── Telas ──
  function listaHTML() {
    const e = st.info.emergencia, ativos = st.pols.filter(p => p.ativo), feitas = p => Object.values(st.rodadas.get(p.cliente_id)?.dia === hoje() ? st.rodadas.get(p.cliente_id).agentes || {} : {}).reduce((s, x) => s + (x.hoje || 0), 0), soma = f => ativos.reduce((s, p) => s + f(p), 0);
    const fora = ((typeof GLR !== 'undefined' && GLR.clientes) || []).filter(c => c.status !== 'inativo' && !pol(c.id)?.ativo).sort((a, b) => String(a.nome).localeCompare(b.nome, 'pt-BR'));
    const kpi = (t, v, s) => `<div class="ct-kpi"><span class="ct-kpi-t">${t}</span><span class="ct-kpi-v ct-num">${v}</span><span class="ct-kpi-s">${s}</span></div>`;
    return `<div class="ch-head"><div><h1>Painel de Comando dos Agentes</h1><p>O que os agentes fazem em cada cliente, até onde podem ir e como voltar atrás.</p></div>
      <button class="ct-bt ${e ? 'pri' : 'perigo'}" onclick="GLRAgentes.emergencia()">${e ? 'Religar todos os agentes' : 'Parar todos os agentes'}</button></div>
      ${e ? '<div class="ct-forte">Emergência geral ligada: nenhum agente escreve em nenhuma conta, nem o de ADS.</div>' : ''}
      <div class="ag-aviso">O automático só é ligado manualmente, cliente a cliente, com a margem ideal preenchida. Os demais continuam em simulação.</div>
      <div class="ct-kpis ch-kpis">${kpi('Clientes no executor', ativos.length, `${ativos.filter(p => p.dry_run).length} em simulação`)}${kpi('No automático', ativos.filter(p => !p.dry_run).length, 'executam dentro dos limites')}${kpi('Ações hoje', soma(feitas), 'simuladas ou executadas')}${kpi('Esperam decisão', soma(p => st.esperam.get(p.cliente_id) || 0), 'também estão na Fila Única')}</div>
      <section class="ct-card"><div class="ct-h"><h2>Clientes</h2></div>
        ${ativos.map(p => { const [t, c] = situacao(p, e), r = st.rodadas.get(p.cliente_id), m = r?.placar?.depois?.margem ?? r?.placar?.antes?.margem, falhas = Object.values(r?.agentes || {}).filter(x => x.ok === false).length, esp = st.esperam.get(p.cliente_id) || 0;
      return `<button class="ag-linha" onclick="Router.navigate('painel-agentes',{cliente:'${esc(p.cliente_id)}'})"><span class="ct-chip ${c}">${t}</span><span class="ch-tit"><b>${esc(p.cliente_nome)}</b><small>${pl((p.agentes || []).length, 'agente ligado', 'agentes ligados')} · última rodada ${quando(r?.ultima_em)}${falhas ? ` · ${pl(falhas, 'agente com falha', 'agentes com falha')}` : ''}</small></span><span><b>${feitas(p)}</b><small>hoje</small></span><span><b>${esp}</b><small>esperam decisão</small></span><span><b>${pct(m)}</b><small>margem, mínima ${pct(p.margem_minima_pct)}</small></span></button>`; }).join('') || '<div class="ct-sub">Nenhum cliente no executor.</div>'}
      </section>
      <section class="ct-card"><h3>Colocar um cliente em simulação</h3><span class="ct-sub">Os agentes passam a registrar o que fariam, sem mudar nada na conta. O ADS que já roda sozinho continua igual.</span>
        <div class="ct-nova"><select id="ag-novo" class="ag-sel" aria-label="Cliente">${fora.map(c => `<option value="${esc(c.id)}">${esc(c.nome)}</option>`).join('')}</select><button class="ct-bt pri" ${st.ocupado || !fora.length ? 'disabled' : ''} onclick="GLRAgentes.adicionar()">Colocar em simulação</button></div></section>`;
  }
  function clienteHTML() {
    const p = pol(st.cid), r = st.rodadas.get(st.cid), e = st.info.emergencia;
    if (!p) return `<button class="ct-bt" onclick="Router.navigate('painel-agentes')">Voltar</button><section class="ct-card"><h2>${esc(nomeDe(st.cid))}</h2><span>Este cliente ainda não está no executor. Os agentes de sempre seguem como hoje.</span><div class="ag-bts"><button class="ct-bt pri" onclick="GLRAgentes.adicionar('${esc(st.cid)}')">Colocar em simulação</button><button class="ct-bt perigo" onclick="GLRAgentes.parar()">Parar todos os agentes neste cliente</button></div></section>`;
    const [t, c] = situacao(p, e), hojeR = r?.dia === hoje() ? r : null, off = st.ocupado ? 'disabled' : '';
    return `<div class="ch-head"><div><button class="ct-bt" onclick="Router.navigate('painel-agentes')">Voltar</button><h1>${esc(p.cliente_nome)} <span class="ct-chip ${c}">${t}</span></h1><p>Última rodada ${quando(r?.ultima_em)}. A próxima é aos 10 minutos de cada hora.</p></div>
      <div class="ag-bts">${p.ativo ? `<button class="ct-bt pri" ${off} onclick="GLRAgentes.rodar()">${st.ocupado === 'rodar' ? 'Rodando, leva até 4 minutos…' : 'Rodar agora'}</button>${(p.agentes || []).includes('fotos') ? `<button class="ct-bt" ${off} onclick="GLRAgentes.rodar('fotos')">Rodar só Fotos agora</button>` : ''}` : `<button class="ct-bt pri" ${off} onclick="GLRAgentes.salvar({ativo:true})">Voltar ao executor</button>`}
        <button class="ct-bt ${p.kill_switch ? 'pri' : 'perigo'}" ${off} onclick="GLRAgentes.parar()">${p.kill_switch ? 'Religar os agentes' : 'Parar tudo neste cliente'}</button></div></div>
      ${e ? '<div class="ct-forte">Emergência geral ligada: nada roda em nenhum cliente.</div>' : p.kill_switch ? '<div class="ct-forte">Emergência ligada neste cliente: nenhum agente escreve nas contas dele, nem o de ADS.</div>' : ''}${r?.erro ? `<div class="ag-aviso">${esc(r.erro)}</div>` : ''}
      ${placarHTML(p, r)}
      ${r?.agentes?._tim ? `<section class="ct-card"><div class="ct-h"><h3>Tim · Coordenação de IA</h3><span class="ct-chip ${r.agentes._tim.ok ? 'ct-c-ag':'ct-c-queda'}">${r.agentes._tim.ok?'Coordenação concluída':'Coordenação indisponível'}</span></div><div>${esc(r.agentes._tim.diagnostico||'')}</div><small class="ct-sub">${r.agentes._tim.modelo?esc(r.agentes._tim.modelo)+' · ':''}${r.agentes._tim.selecionadas??0} ações selecionadas · ${r.agentes._tim.conflitos??0} conflitos evitados. Seleção não significa execução.</small></section>` : ''}
      <form class="ct-card ch-campos" id="ag-form" onsubmit="event.preventDefault();GLRAgentes.salvarRegras()"><h3>Regras deste cliente</h3>
        <div class="ct-ag"><div><b>Modo</b><small>${p.dry_run ? 'Simulação: os agentes registram o que fariam e nada muda na conta.' : 'Automático: dentro dos limites o agente executa; acima deles, vai para a Fila Única.'}${p.dry_run && p.margem_ideal_pct == null && p.margem_ideal_auto_pct == null ? ' Preencha e salve a margem ideal, ou espere o cálculo automático, antes de ligar.' : ''}</small></div>
          <div class="ct-segs"><button type="button" class="ct-seg ${p.dry_run ? 'on' : ''}" ${off} onclick="GLRAgentes.modo(true)">Simulação</button><button type="button" class="ct-seg ${p.dry_run ? '' : 'on'}" ${off || (!p.ativo ? 'disabled' : '')} onclick="GLRAgentes.modo(false)">Automático</button></div></div>
        <div class="fl-g">${CAMPOS.map(([k, rot, ph]) => `<label>${rot}<input name="${k}" inputmode="decimal" placeholder="${k === 'margem_ideal_pct' && p.margem_ideal_auto_pct != null ? 'automática: ' + esc(n1(Math.max(Number(p.margem_ideal_auto_pct), Number(p.margem_minima_pct ?? 8)))) : ph}" value="${p[k] == null ? '' : esc(String(Number(p[k])).replace('.', ','))}"></label>`).join('')}</div>
        ${idealAutoHTML(p)}
        <div class="ag-agentes">${st.info.agentes.map(a => { const x = hojeR?.agentes?.[a.id]; return `<label class="ag-agente"><input type="checkbox" name="ag" value="${a.id}" ${(p.agentes || []).includes(a.id) ? 'checked' : ''}><span><b>${esc(a.nome)}</b><small>${esc(a.texto)}</small>${x ? `<small class="${x.ok === false ? 'ct-neg' : 'ct-escuro'}">Hoje às ${quando(x.em).slice(-5)}: ${x.ok === false ? 'falhou' : pl(x.hoje || 0, 'ação', 'ações')}.${x.nota ? ` ${esc(x.nota)}` : ''}</small>${x.ia?.diagnostico ? `<small class="ct-sub">Claude: ${esc(x.ia.diagnostico)}${x.ia.reutilizada?' (análise anterior, base igual)':''}</small>` : ''}${x.execucoes ? `<small class="ct-escuro">${x.execucoes.registradas||0} enviadas/registradas · ${x.execucoes.pendentes||0} aguardando · ${x.execucoes.bloqueadas||0} bloqueadas</small>` : ''}` : ''}</span></label>`; }).join('')}</div>
        <label class="ag-check"><input type="checkbox" name="ads_atual" ${p.ads_atual === 'simulacao' ? 'checked' : ''}> Deixar também em simulação o ADS da Shopee que já roda sozinho</label>
        <div class="ag-bts"><button class="ct-bt pri" ${off}>Salvar regras</button>${p.ativo ? `<button type="button" class="ct-bt" ${off} onclick="GLRAgentes.tirar()">Tirar do executor</button>` : ''}</div>
        <small class="ct-sub">Reclamação, mediação, devolução, reembolso, reputação e disputa nunca são executadas por agente: vão para a Fila Única.</small></form>
      <section class="ct-card" id="ag-acoes">${acoesHTML()}</section>`;
  }
  const nomeDe = id => pol(id)?.cliente_nome || ((typeof GLR !== 'undefined' && GLR.clientes) || []).find(c => String(c.id) === String(id))?.nome || 'Cliente';
  const vivo = () => st.el && document.body.contains(st.el);
  function render() { if (vivo()) st.el.innerHTML = `<div class="ct ag">${st.erro ? `<section class="ct-card"><b>Não consegui abrir o painel.</b><span class="ct-neg">${esc(st.erro)}</span><div><button class="ct-bt pri" onclick="GLRAgentes.recarregar()">Tentar de novo</button></div></section>` : st.cid ? clienteHTML() : listaHTML()}</div>`; }
  function renderAcoes() { const x = vivo() && st.el.querySelector('#ag-acoes'); if (x) x.innerHTML = acoesHTML(); } // não toca no formulário que a pessoa está preenchendo
  async function recarregar() { const cid = st.cid; try { await Promise.all([carregar(), cid ? carregarAcoes() : null]); st.erro = null; } catch (e) { st.erro = e.message || String(e); } if (cid === st.cid) render(); }

  // ── Comandos ──
  async function mandar(corpo, { ok, chave = 'x', acoes = false } = {}) {
    if (st.ocupado) return null; st.ocupado = chave; (acoes ? renderAcoes : render)(); let r = null;
    try { r = await api(corpo); const ruim = r.resultados?.find(x => !x.ok); if (ruim) throw new Error(ruim.erro); if (ok) GLR.avisar?.(ok, 'sucesso'); }
    catch (e) { r = null; GLR.avisar?.(e.message || String(e), 'erro'); }
    st.ocupado = null;
    if (acoes) { await carregarAcoes().catch(() => {}); renderAcoes(); } else await recarregar();
    return r;
  }
  const confirmar = (t, ok) => GLR.confirmar(t, { ok, cancelar: 'Cancelar' });
  const salvar = (patch, ok = 'Regras salvas.') => mandar({ acao: 'politica', cliente_id: st.cid, patch }, { ok });
  async function salvarRegras() {
    const f = st.el.querySelector('#ag-form'), patch = { agentes: [...f.querySelectorAll('[name=ag]:checked')].map(x => x.value), ads_atual: f.elements.ads_atual.checked ? 'simulacao' : 'atual' };
    for (const [k, rot] of CAMPOS) { const v = f.elements[k].value.trim(), n = v ? Number(v.includes(',') ? v.replace(/\./g, '').replace(',', '.') : v) : null; if (v && !Number.isFinite(n)) return GLR.avisar?.(`Confira o número em ${rot}.`, 'info'); patch[k] = n; }
    // manda antes de redesenhar: se o servidor recusar, o que a pessoa digitou continua na tela
    if (st.ocupado) return; st.ocupado = 'regras';
    try { await api({ acao: 'politica', cliente_id: st.cid, patch }); GLR.avisar?.('Regras salvas. Valem na próxima rodada.', 'sucesso'); st.ocupado = null; await recarregar(); }
    catch (e) { st.ocupado = null; GLR.avisar?.(e.message || String(e), 'erro'); }
  }
  return {
    situacao, mudanca, recarregar, salvar, salvarRegras,
    filtrar: f => { st.filtro = f; renderAcoes(); }, porAgente: a => { st.agente = a; renderAcoes(); },
    async emergencia() { const e = st.info.emergencia; if (await confirmar(e ? 'Todos os agentes voltam a trabalhar conforme as regras de cada cliente, inclusive o de ADS da Shopee.' : 'Nenhum agente vai escrever em nenhuma conta até alguém religar. Isso inclui o ADS que já roda sozinho.', e ? 'Religar' : 'Parar agora')) await mandar({ acao: 'emergencia', ligar: !e }, { ok: e ? 'Agentes religados.' : 'Todos os agentes parados.' }); },
    async parar() { const k = pol(st.cid)?.kill_switch; if (await confirmar(k ? `Os agentes da ${nomeDe(st.cid)} voltam a trabalhar conforme as regras.` : `Nenhum agente vai escrever nas contas da ${nomeDe(st.cid)}, nem o de ADS, até alguém religar.`, k ? 'Religar' : 'Parar agora')) await salvar({ kill_switch: !k }, k ? 'Agentes religados.' : 'Agentes parados neste cliente.'); },
    async tirar() { if (await confirmar(`A ${nomeDe(st.cid)} sai do executor. Os agentes de sempre voltam a funcionar como antes e o histórico fica guardado.`, 'Tirar')) await salvar({ ativo: false }, 'Cliente fora do executor.'); },
    async modo(sim) { const p = pol(st.cid); if (p.dry_run === sim) return; if (!sim && p.margem_ideal_pct == null && p.margem_ideal_auto_pct == null) return GLR.avisar?.('Preencha e salve a margem ideal deste cliente, ou espere o cálculo automático, antes de ligar o automático.', 'info'); if (sim || await confirmar(`Os agentes passam a mudar preço, promoção, anúncio e ADS nas contas da ${p.cliente_nome}, dentro dos limites salvos.`, 'Ligar o automático')) await salvar({ dry_run: sim }, sim ? 'Voltou para simulação.' : 'Automático ligado.'); },
    async adicionar(id = document.getElementById('ag-novo')?.value) { if (!id) return; const r = await mandar({ acao: 'politica', cliente_id: id, patch: { ativo: true, agentes: pol(id)?.agentes?.length ? pol(id).agentes : st.info.agentes.map(a => a.id) } }, { ok: 'Cliente em simulação. A primeira rodada sai na próxima hora.' }); if (r) Router.navigate('painel-agentes', { cliente: id }); },
    async rodar(agente) { const r = await mandar({ acao: 'rodar', cliente_id: st.cid, ...(agente ? { agente } : {}) }, { chave: 'rodar' }), x = r?.feitos?.[0]; if (r) GLR.avisar?.(!x ? 'O cliente não está ativo ou não tem loja vinculada.' : x.erro && x.propostas == null ? x.erro : `Rodada concluída: ${pl(x.propostas || 0, 'ação nova', 'ações novas')}.`, x && !x.erro ? 'sucesso' : 'info'); },
    async decidir(acao, id) { const a = st.acoes.find(x => x.id === id); if (!a || (acao === 'aprovar' && a.payload && !(await confirmar(`Executar agora na conta: ${a.rotulo || a.tipo}?`, 'Executar')))) return; await mandar({ acao, ids: [id] }, { acoes: true, ok: acao === 'recusar' ? 'Recusada.' : a.payload ? 'Executada na conta.' : 'Marcada como tratada.' }); },
    async desfazer(id) { const a = st.acoes.find(x => x.id === id); if (a && await confirmar(`Voltar atrás na conta: ${a.rotulo || a.tipo}?`, 'Desfazer')) await mandar({ acao: 'desfazer', id }, { acoes: true, ok: 'Desfeita na conta.' }); },
    parecer: (id, valor) => mandar({ acao: 'parecer', id, valor: st.acoes.find(x => x.id === id)?.parecer === valor ? null : valor }, { acoes: true }),
    abrir(params, el) { st.el = el; st.cid = params?.cliente ? String(params.cliente) : null; st.filtro = 'todas'; st.agente = ''; st.acoes = []; el.innerHTML = '<div class="card" style="padding:24px">Carregando os agentes…</div>'; return recarregar(); },
  };
})();
if (typeof Router !== 'undefined') Router.register('painel-agentes', (params, el) => GLRAgentes.abrir(params, el));
// O endereço salvo abre o escritório no dashboard, sem duplicar o menu.
if (typeof Router !== 'undefined') Router.register('escritorio', () => Router.navigate('dashboard',{tim:'escritorio'}));
if (typeof module !== 'undefined') module.exports = window.GLRAgentes;
