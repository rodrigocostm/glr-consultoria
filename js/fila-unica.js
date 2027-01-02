// ============================================================
// GLR Consultoria — Fila Única de Exceções (bloco da Central de operação)
// ------------------------------------------------------------
// Lê glr_fila_excecoes, que o servidor monta de hora em hora (api/_fila-unica.js):
// uma linha por assunto e cliente, da maior para a menor em R$ em jogo. Mostra até
// 15 por gestor por dia (o que ele já resolveu hoje conta); o resto fica em "ficou
// para depois". Resolver, adiar e descartar gravam na hora, uma linha por vez, então
// duas pessoas podem trabalhar juntas sem apagar a decisão uma da outra.
// Sugestão pronta é aprovada aqui mesmo, pela mesma regra da Caixa (js/acoes-agente.js).
// ============================================================
window.GLRFila = (function () {
  const POR_GESTOR = 15;
  const esc = v => (window.glrEsc ? window.glrEsc(v) : String(v ?? ''));
  const TIPOS = { chamado: ['Chamado', 'ct-c-concil'], vendas: ['Vendas', 'ct-c-queda'], ads: ['ADS', 'ct-c-ads'], estoque: ['Estoque', 'ct-c-est'], custo: ['Sem custo', 'ct-c-custo'], aprovar: ['Aprovar', 'ct-c-ag'], ajuste: ['Ajustar', 'ct-c-meta'], executor: ['Agentes', 'ct-c-ag'],
    saldo: ['Saldo de ADS', 'ct-c-queda'], conexao: ['Conexão', 'ct-c-queda'], reclamacao: ['Reclamação', 'ct-c-queda'], score: ['Score', 'ct-c-meta'], retencao: ['Risco de sair', 'ct-c-queda'], onboarding: ['Implantação', 'ct-c-concil'], cruzadas: ['Venda no cliente errado', 'ct-c-queda'] };
  const SETORES = [['tecnico', 'Gestor técnico'], ['comercial', 'Falar com o cliente'], ['operacional', 'Conexões']];
  const TELAS = { vendas: 'Ver vendas', 'plano-acao': 'Ver plano do mês', agente: 'Ver campanhas', 'estoque-margem': 'Ver estoque', produtos: 'Cadastrar custos', decisoes: 'Abrir na Caixa', integracoes: 'Reconectar', atendimento: 'Responder', 'score-operacao': 'Ver score', retencao: 'Ver cliente', onboarding: 'Ver implantação' };
  const st = { itens: [], hoje: [], erro: null, setor: 'tecnico', resto: false, aberto: null, logs: {}, ocupado: null, aoMudar: () => {} };
  const primeiro = n => String(n || 'Sem gestor').split(' ')[0];
  const brl = v => 'R$ ' + Math.round(v).toLocaleString('pt-BR');
  const inicioHoje = () => new Date(new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10) + 'T00:00:00-03:00').toISOString();
  const CAMPOS = 'id,chave,tipo,setor,cliente_id,cliente_nome,gestor_nome,titulo,detalhe,recomendacao,impacto,prioridade,topo,humano,dados,aberta_em';

  async function carregar() {
    const [a, b, ch] = await Promise.all([
      _sb.from('glr_fila_excecoes').select(CAMPOS).eq('status', 'aberta').order('topo', { ascending: false }).order('prioridade', { ascending: false }).limit(1000),
      _sb.from('glr_fila_excecoes').select('setor,gestor_nome,status').in('status', ['resolvida', 'descartada', 'adiada']).gte('atualizada_em', inicioHoje()).limit(1000),
      GLRChamados.lerVivos().catch(e => { GLR.avisar?.('Não consegui ler os chamados: ' + (e.message || e), 'erro'); return []; })]);
    st.erro = a.error ? a.error.message : null;
    // chamado do Comercial entra na mesma lista: atrasado ou urgente no topo, os outros logo abaixo
    st.chamados = ch;
    st.itens = [...ch.map(c => GLRChamados.naFila(c)), ...(a.data || [])].sort((x, y) => !!y.topo - !!x.topo || !!y.chamado - !!x.chamado); st.hoje = b.data || [];
  }

  // Puro: separa o que cabe hoje do que fica para depois, por gestor
  function separar(itens, feitas, { gestor = 'Todos', setor = 'tecnico' } = {}) {
    const meu = x => x.setor === setor && (gestor === 'Todos' || primeiro(x.gestor_nome) === gestor), usados = new Map(), hoje = [], depois = [];
    for (const f of feitas.filter(meu)) if (f.status !== 'adiada') usados.set(f.gestor_nome, (usados.get(f.gestor_nome) || 0) + 1);
    const feitasHoje = [...usados.values()].reduce((s, n) => s + n, 0);
    for (const i of itens.filter(meu)) {
      const n = usados.get(i.gestor_nome) || 0;
      if (setor !== 'tecnico' || n < POR_GESTOR) { usados.set(i.gestor_nome, n + 1); hoje.push(i); } else depois.push(i);
    }
    return { hoje, depois, feitasHoje };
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
  // exceções dos agentes executores (glr_acao_fila): a decisão passa pelo servidor, que relê limites e emergência
  function acoesHTML(i) {
    const ls = st.logs[i.id], off = st.ocupado ? 'disabled' : '', bt = (rot, acao, id, pri) => `<button class="ct-bt ${pri ? 'pri' : ''}" ${off} onclick="GLRFila.decidir('${esc(i.id)}','${acao}',${Number(id)})">${rot}</button>`;
    if (!ls) return '<small class="ct-sub">Carregando as exceções…</small>';
    if (!ls.length) return '<small class="ct-sub">Essas exceções já foram resolvidas ou venceram.</small>';
    return `<div class="fu-sugs">${ls.map(a => `<div class="fu-sug"><div><b>${esc(a.rotulo || a.tipo)}</b><small>${esc(a.motivo)}</small>${fotosHTML(a)}${a.antes?.pergunta ? `<small>Pergunta: ${esc(a.antes.pergunta)}</small>` : ''}${a.trava ? `<small>Parou aqui: ${esc(a.trava)}</small>` : ''}${a._erro ? `<small class="ct-neg">Não executou: ${esc(a._erro)}</small>` : ''}</div>
      ${a.payload ? bt('Aprovar', 'aprovar', a.id, true) + bt('Recusar', 'recusar', a.id) : bt('Já tratei', 'aprovar', a.id, true)}</div>`).join('')}</div>`;
  }
  function sugestoesHTML(i) {
    if (i.tipo === 'executor') return acoesHTML(i);
    const ls = st.logs[i.id];
    if (!ls) return '<small class="ct-sub">Carregando as sugestões…</small>';
    if (!ls.length) return '<small class="ct-sub">Essas sugestões já foram resolvidas ou venceram.</small>';
    return `<div class="fu-sugs">${ls.map(l => `<div class="fu-sug"><div><b>${esc(l.titulo)}</b><small>${esc(l.explicacao || '')}</small>${l._erro ? `<small class="ct-neg">Não executou: ${esc(l._erro)}</small>` : ''}</div>
      <button class="ct-bt pri" ${st.ocupado ? 'disabled' : ''} onclick="GLRFila.aprovar('${esc(i.id)}','${esc(l.id)}')">Aprovar</button>
      <button class="ct-bt" ${st.ocupado ? 'disabled' : ''} onclick="GLRFila.recusar('${esc(i.id)}','${esc(l.id)}')">Recusar</button></div>`).join('')}
      ${ls.length > 1 ? `<div><button class="ct-bt pri" ${st.ocupado ? 'disabled' : ''} onclick="GLRFila.aprovar('${esc(i.id)}')">${st.ocupado ? 'Executando…' : `Aprovar as ${ls.length}`}</button></div>` : ''}</div>`;
  }
  function linhaHTML(i) {
    const [rot, cor] = TIPOS[i.tipo] || ['Aviso', 'ct-c-tar'], id = esc(i.id), aberto = st.aberto === i.id, ir = i.dados?.ir;
    return `<div class="fu-item ${i.topo ? 'topo' : ''}">
      <div class="fu-cli"><span class="ct-chip ${cor}">${rot}</span><button class="fu-nome" onclick="_ctAbrir('${esc(i.cliente_id)}')">${esc(i.cliente_nome)}</button><small>${esc(primeiro(i.gestor_nome))}</small></div>
      <div class="fu-txt"><b>${esc(i.titulo)}</b>${i.detalhe ? `<span>${esc(i.detalhe)}</span>` : ''}<span class="fu-rec">${i.humano ? 'Só com uma pessoa. ' : ''}${esc(i.recomendacao || '')}</span></div>
      <div class="fu-val">${i.impacto ? `<b class="ct-num">${brl(i.impacto)}</b><small>de lucro/mês em jogo</small>` : i.chamado ? '' : '<small>sem valor calculado</small>'}</div>
      ${i.chamado ? `<div class="fu-acoes"><button class="ct-bt pri" onclick="Router.navigate('chamados',{id:'${esc(i.chamado)}'})">Abrir chamado</button><button class="ct-bt" onclick="GLRFila.resolverChamado('${esc(i.chamado)}')">Resolver</button></div></div>` : `<div class="fu-acoes">${['aprovar', 'executor'].includes(i.tipo) ? `<button class="ct-bt pri" aria-expanded="${aberto}" onclick="GLRFila.abrir('${id}')">${aberto ? 'Fechar' : i.tipo === 'executor' ? 'Ver e decidir' : 'Ver e aprovar'}</button>` : ir && TELAS[ir] ? `<button class="ct-bt pri" onclick="_ctIr('${esc(i.cliente_id)}','${esc(ir)}')">${TELAS[ir]}</button>` : ''}
        <button class="ct-bt" onclick="GLRFila.fechar('${id}','resolvida')">Resolvido</button><button class="ct-bt" onclick="GLRFila.fechar('${id}','adiada')">Amanhã</button><button class="ct-bt" onclick="GLRFila.fechar('${id}','descartada')">Não se aplica</button></div>
      ${aberto ? sugestoesHTML(i) : ''}</div>`}`;
  }
  function html(gestor) {
    if (st.erro) return `<section class="ct-card"><h2>Fila de exceções</h2><span class="ct-neg">Não consegui ler a fila: ${esc(st.erro)}</span></section>`;
    const { hoje, depois, feitasHoje } = separar(st.itens, st.hoje, { gestor, setor: st.setor });
    const n = s => separar(st.itens, st.hoje, { gestor, setor: s }).hoje.length;
    const lista = st.resto ? [...hoje, ...depois] : hoje;
    return `<section class="ct-card fu"><div class="ct-h"><h2>Fila de exceções</h2>
      ${SETORES.map(([id, t]) => `<button class="ct-fl ${st.setor === id ? 'on' : ''}" onclick="GLRFila.setor('${id}')">${t} · ${n(id)}</button>`).join('')}
      <span class="ct-sub" style="margin-left:auto">${feitasHoje ? `${feitasHoje} ${feitasHoje === 1 ? 'resolvida' : 'resolvidas'} hoje` : 'urgentes primeiro, depois as maiores em R$'}</span></div>
      ${lista.map(linhaHTML).join('') || `<div class="ct-ok">${feitasHoje ? 'Fila do dia concluída.' : 'Nada pedindo atenção agora.'}</div>`}
      ${depois.length ? `<div><button class="ct-bt" onclick="GLRFila.resto()">${st.resto ? 'Mostrar só as de hoje' : `Ver as ${depois.length} que ficaram para depois`}</button></div>` : ''}</section>`;
  }

  const achar = id => st.itens.find(x => x.id === id);
  async function gravar(i, patch) {
    // só fecha o que ainda está aberto: se outra pessoa resolveu antes, a decisão dela fica
    const { data, error } = await _sb.from('glr_fila_excecoes').update({ ...patch, atualizada_em: new Date().toISOString() }).eq('id', i.id).eq('status', 'aberta').select('id');
    if (error) throw error;
    return (data || []).length > 0;
  }
  async function fechar(id, status) {
    const i = achar(id); if (!i) return;
    const amanha = new Date(Date.parse(inicioHoje()) + 30 * 3600e3).toISOString(); // 6h da manhã seguinte
    try {
      const foi = await gravar(i, status === 'adiada' ? { status, adiada_ate: amanha } : { status });
      st.itens = st.itens.filter(x => x.id !== id);
      if (foi) st.hoje.push({ setor: i.setor, gestor_nome: i.gestor_nome, status });
      GLR.avisar?.(!foi ? 'Outra pessoa já tinha resolvido esta.' : status === 'adiada' ? 'Volta amanhã às 6h.' : status === 'resolvida' ? 'Resolvida.' : 'Tirada da fila por 7 dias.', foi ? 'sucesso' : 'info');
    } catch (e) { GLR.avisar?.('Não consegui gravar: ' + (e.message || e), 'erro'); }
    st.aoMudar();
  }
  async function abrir(id) {
    st.aberto = st.aberto === id ? null : id; st.aoMudar();
    const i = achar(id); if (!i || st.aberto !== id) return;
    if (i.tipo === 'executor') {
      const { data, error } = await _sb.from('glr_acao_fila').select('id,cliente_nome,tipo,rotulo,motivo,trava,impacto,antes,payload').in('id', i.dados?.acao_ids || []).eq('status', 'escalada').order('impacto', { ascending: false, nullsFirst: false });
      if (error) GLR.avisar?.('Não consegui ler as exceções: ' + error.message, 'erro');
      st.logs[id] = data || []; return st.aoMudar();
    }
    const { data, error } = await _sb.from('glr_agente_log').select('id,conta_id,cliente_nome,titulo,explicacao,dados').in('id', i.dados?.log_ids || []).eq('resultado', 'so_alerta');
    if (error) GLR.avisar?.('Não consegui ler as sugestões: ' + error.message, 'erro');
    const ordem = i.dados?.log_ids || []; st.logs[id] = (data || []).filter(l => GLRAcoes.tipoDe(l.dados)).sort((a, b) => ordem.indexOf(a.id) - ordem.indexOf(b.id));
    st.aoMudar();
  }
  const semMais = async id => { if (!st.logs[id]?.length) { st.aberto = null; await fechar(id, 'resolvida'); } };
  async function aprovar(id, logId) {
    const i = achar(id), ls = (st.logs[id] || []).filter(l => !logId || l.id === logId); if (!i || !ls.length || st.ocupado) return;
    if (!(await GLR.confirmar(ls.length === 1 ? `Executar agora na conta da ${i.cliente_nome}: ${ls[0].titulo}?` : `Executar agora ${ls.length} mudanças na conta da ${i.cliente_nome}? Elas valem na hora.`, { ok: 'Executar', cancelar: 'Cancelar' }))) return;
    st.ocupado = id; st.aoMudar(); let ok = 0;
    for (const l of ls) {
      try { await GLRAcoes.executar(l, i.cliente_nome); ok++; st.logs[id] = st.logs[id].filter(x => x.id !== l.id); }
      catch (e) { l._erro = e.message || String(e); }
      st.aoMudar();
    }
    st.ocupado = null;
    GLR.avisar?.(ok === ls.length ? `${ok === 1 ? 'Mudança executada' : ok + ' mudanças executadas'} na conta.` : `${ok} de ${ls.length} executadas. As outras ficaram na lista com o motivo.`, ok === ls.length ? 'sucesso' : 'erro');
    st.aoMudar(); await semMais(id);
  }
  async function recusar(id, logId) {
    const l = (st.logs[id] || []).find(x => x.id === logId); if (!l) return;
    try { await GLRAcoes.marcar(l, 'descartado'); st.logs[id] = st.logs[id].filter(x => x.id !== logId); } catch (e) { GLR.avisar?.('Não consegui recusar: ' + (e.message || e), 'erro'); }
    st.aoMudar(); await semMais(id);
  }
  async function decidir(id, acao, acaoId) {
    const i = achar(id), a = (st.logs[id] || []).find(x => x.id === acaoId); if (!i || !a || st.ocupado) return;
    if (acao === 'aprovar' && a.payload && !(await GLR.confirmar(`Executar agora na conta da ${i.cliente_nome}: ${a.rotulo || a.tipo}?`, { ok: 'Executar', cancelar: 'Cancelar' }))) return;
    st.ocupado = id; st.aoMudar();
    try {
      const r = await window.glrApiFetch('/api/executor', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ acao, ids: [acaoId] }) }), j = await r.json().catch(() => ({})), x = j.resultados?.[0];
      if (!r.ok || !x?.ok) throw new Error(j.error || x?.erro || `HTTP ${r.status}`);
      st.logs[id] = st.logs[id].filter(y => y.id !== acaoId); GLR.avisar?.(acao === 'recusar' ? 'Recusada.' : a.payload ? 'Executada na conta.' : 'Marcada como tratada.', 'sucesso');
    } catch (e) { a._erro = e.message || String(e); GLR.avisar?.('Não consegui concluir: ' + a._erro, 'erro'); }
    st.ocupado = null; st.aoMudar(); await semMais(id);
  }
  async function resolverChamado(id) {
    const c = (st.chamados || []).find(x => x.id === id); if (!c || !(await GLRChamados.mudar(id, 'resolvido', c))) return;
    st.itens = st.itens.filter(x => x.chamado !== id); st.hoje.push({ setor: 'tecnico', gestor_nome: c.gestor_nome, status: 'resolvida' }); st.aoMudar();
  }
  return { carregar, resolverChamado, html, separar, abrir, decidir, aprovar, recusar, fechar, setor: s => { st.setor = s; st.resto = false; st.aoMudar(); }, resto: () => { st.resto = !st.resto; st.aoMudar(); }, ligar: f => { st.aoMudar = f; } };
})();
if (typeof module !== 'undefined') module.exports = window.GLRFila;
