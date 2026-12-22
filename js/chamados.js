// ============================================================
// GLR Consultoria — Chamados (Comercial/CS → time técnico)
// ------------------------------------------------------------
// O Comercial abre o pedido com cliente, assunto, prioridade e descrição; o gestor
// técnico do cliente recebe na Fila Única (js/fila-unica.js), com prazo em horas
// úteis. Quem abriu acompanha aqui, sem precisar chamar ninguém. Prazo, autor e
// horários são carimbados pelo banco (supabase-chamados.sql), não pela tela.
// GLRChamados.abrir({ cliente }) abre o formulário de qualquer tela.
// ============================================================
const GLRChamados = (function () {
  const esc = v => (typeof window !== 'undefined' && window.glrEsc ? window.glrEsc(v) : String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`));
  const TIPOS = { ads: 'ADS e campanhas', preco: 'Preço e promoção', anuncio: 'Anúncio', estoque: 'Estoque', conexao: 'Conexão da loja', custo: 'Custos e margem', financeiro: 'Financeiro e repasse', reputacao: 'Reputação e reclamação', outro: 'Outro assunto' };
  const PRIO = { urgente: ['Urgente', '4 horas úteis', 'ct-c-queda'], alta: ['Alta', '1 dia útil', 'ct-c-ads'], normal: ['Normal', '2 dias úteis', 'ct-c-meta'], baixa: ['Baixa', '5 dias úteis', 'ct-c-tar'] };
  const STATUS = { aberto: 'Aberto', em_andamento: 'Em andamento', aguardando_comercial: 'Esperando o Comercial', resolvido: 'Resolvido', cancelado: 'Cancelado' };
  const VIVOS = ['aberto', 'em_andamento', 'aguardando_comercial'];
  const CAMPOS = 'id,numero,cliente_id,cliente_nome,gestor_id,gestor_nome,tipo,prioridade,titulo,descricao,status,prazo,aberto_por,aberto_em,primeira_resposta_em,resolvido_em,resolvido_por,solucao';
  const H = 3600e3;
  const vivo = c => VIVOS.includes(c.status);
  const quando = iso => { const d = new Date(Date.parse(iso) - 3 * H).toISOString(); return `${d.slice(8, 10)}/${d.slice(5, 7)} às ${d.slice(11, 13)}h${d.slice(14, 16)}`; };
  const duracao = ms => { const h = Math.floor(ms / H); return h >= 48 ? `${Math.floor(h / 24)} dias` : h >= 1 ? `${h}h` : `${Math.max(1, Math.round(ms / 60000))} min`; };

  // Puro: situação do prazo. Esperando o Comercial não conta contra o técnico.
  function prazo(c, agora = Date.now()) {
    const p = Date.parse(c.prazo);
    if (!vivo(c)) { const noPrazo = Date.parse(c.resolvido_em) <= p; return { id: noPrazo ? 'ok' : 'fora', texto: c.status === 'cancelado' ? 'Cancelado' : noPrazo ? 'Resolvido no prazo' : 'Resolvido fora do prazo' }; }
    if (c.status === 'aguardando_comercial') return { id: 'espera', texto: 'Esperando o Comercial' };
    if (p < agora) return { id: 'atrasado', texto: `Atrasado há ${duracao(agora - p)}` };
    return { id: p - agora < 4 * H ? 'perto' : 'ok', texto: `Prazo: ${quando(c.prazo)}` };
  }
  // Puro: números de atendimento. Cancelado não entra; espera do Comercial não é atraso.
  function resumo(lista, agora = Date.now()) {
    const vs = lista.filter(vivo), fim = lista.filter(c => c.status === 'resolvido'), no = fim.filter(c => prazo(c, agora).id === 'ok').length;
    return { abertos: vs.length, atrasados: vs.filter(c => prazo(c, agora).id === 'atrasado').length, resolvidos: fim.length, noPrazoPct: fim.length ? Math.round(no / fim.length * 100) : null };
  }
  // Puro: chamado vivo → linha da Fila Única (o técnico trabalha numa lista só)
  function naFila(c, agora = Date.now()) {
    const p = prazo(c, agora);
    return { id: `ch-${c.id}`, chamado: c.id, tipo: 'chamado', setor: c.status === 'aguardando_comercial' ? 'comercial' : 'tecnico', cliente_id: c.cliente_id, cliente_nome: c.cliente_nome, gestor_nome: c.gestor_nome,
      titulo: `Chamado ${c.numero}: ${c.titulo}`, detalhe: String(c.descricao || '').slice(0, 220), recomendacao: `${p.texto}. Prioridade ${(PRIO[c.prioridade] || PRIO.normal)[0].toLowerCase()}.`,
      impacto: null, topo: p.id === 'atrasado' || c.prioridade === 'urgente', prioridade: 0, humano: false, dados: {} };
  }

  async function lerVivos() {
    const { data, error } = await _sb.from('glr_chamados').select(CAMPOS).in('status', VIVOS).order('prazo', { ascending: true }).limit(500);
    if (error) throw error;
    return data || [];
  }
  async function doCliente(cid, desde) {
    const { data, error } = await _sb.from('glr_chamados').select(CAMPOS).eq('cliente_id', String(cid)).gte('aberto_em', desde).order('aberto_em', { ascending: false }).limit(100);
    if (error) throw error;
    return data || [];
  }

  const st = { lista: [], filtro: 'abertos', busca: '', erro: null, sel: null, msgs: [], carregando: true };
  const clientes = () => ((typeof GLR !== 'undefined' && GLR.clientes) || []).filter(c => !/inativ|cancel|encerr/i.test(String(c.status || ''))).sort((a, b) => String(a.nome).localeCompare(String(b.nome), 'pt-BR'));
  const aviso = (t, tipo) => GLR.avisar?.(t, tipo);
  let aoMudar = () => {};

  async function carregar() {
    const desde = new Date(Date.now() - 60 * 24 * H).toISOString();
    const { data, error } = await _sb.from('glr_chamados').select(CAMPOS).or(`status.in.(${VIVOS.join(',')}),aberto_em.gte.${desde}`).order('prazo', { ascending: true }).limit(1000);
    st.erro = error ? error.message : null; st.lista = data || []; st.carregando = false;
  }

  // ── formulário ──
  function abrir({ cliente = '', titulo = '', descricao = '', tipo = 'outro' } = {}) {
    document.getElementById('ch-form')?.remove();
    const d = document.createElement('div'); d.id = 'ch-form';
    d.innerHTML = `<div class="ct-gaveta-fundo" data-fechar></div><aside class="ct-gaveta ch-gaveta" role="dialog" aria-modal="true" aria-label="Novo chamado">
      <div class="ct-gaveta-topo"><div class="ct-gaveta-tit"><div><h2>Novo chamado</h2><div class="ct-sub-c">Vai para a fila do gestor técnico do cliente.</div></div><button class="ct-fechar" data-fechar>Fechar</button></div></div>
      <form class="ct-gaveta-corpo ch-campos">
        <label>Cliente<select name="cliente" required><option value="">Escolha o cliente</option>${clientes().map(c => `<option value="${esc(c.id)}" ${String(c.id) === String(cliente) ? 'selected' : ''}>${esc(c.nome)}</option>`).join('')}</select></label>
        <label>Assunto<select name="tipo">${Object.entries(TIPOS).map(([k, v]) => `<option value="${k}" ${k === tipo ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
        <label>O que o cliente precisa<input name="titulo" required minlength="3" maxlength="160" value="${esc(titulo)}" placeholder="Ex.: baixar o preço da mesa branca no Mercado Livre"></label>
        <label>Detalhes para resolver sem perguntar de volta<textarea name="descricao" rows="5" maxlength="6000" placeholder="Loja, código do anúncio, o que o cliente já tentou e até quando ele precisa.">${esc(descricao)}</textarea></label>
        <fieldset><legend>Prioridade</legend>${Object.entries(PRIO).map(([k, [n, p]]) => `<label class="ch-radio"><input type="radio" name="prioridade" value="${k}" ${k === 'normal' ? 'checked' : ''}><span><b>${n}</b><small>${p}</small></span></label>`).join('')}</fieldset>
        <button class="btn btn-primary" type="submit">Abrir chamado</button></form></aside>`;
    d.addEventListener('click', e => { if (e.target.closest('[data-fechar]')) d.remove(); });
    d.addEventListener('keydown', e => { if (e.key === 'Escape') d.remove(); });
    d.querySelector('form').addEventListener('submit', async e => {
      e.preventDefault();
      const f = Object.fromEntries(new FormData(e.target)), bt = e.target.querySelector('[type=submit]'), c = clientes().find(x => String(x.id) === f.cliente);
      const g = (GLR.gestores || []).find(x => String(x.id) === String(c?.gestorId));
      bt.disabled = true;
      const { data, error } = await _sb.from('glr_chamados').insert({ cliente_id: String(c.id), cliente_nome: c.nome, gestor_id: g ? String(g.id) : null, gestor_nome: g?.nome || null, tipo: f.tipo, prioridade: f.prioridade, titulo: f.titulo.trim(), descricao: f.descricao.trim() }).select('numero,prazo').single();
      if (error) { bt.disabled = false; aviso('Não consegui abrir o chamado: ' + error.message, 'erro'); return; }
      d.remove(); aviso(`Chamado ${data.numero} aberto. Prazo: ${quando(data.prazo)}.`, 'sucesso');
      await aoMudar();
    });
    document.body.appendChild(d); d.querySelector(cliente ? '[name=titulo]' : '[name=cliente]').focus();
  }

  // ── tela ──
  function visiveis() {
    const q = st.busca.trim().toLowerCase(), foco = GLR.ctx?.cliente?.();
    return st.lista.filter(c => (st.filtro === 'todos' || (st.filtro === 'abertos' ? vivo(c) : st.filtro === 'atrasados' ? prazo(c).id === 'atrasado' : c.status === 'resolvido'))
      && (!foco || String(c.cliente_id) === String(foco)) && (!q || `${c.numero} ${c.titulo} ${c.cliente_nome} ${c.gestor_nome}`.toLowerCase().includes(q)));
  }
  function linha(c) {
    const p = prazo(c), pr = PRIO[c.prioridade] || PRIO.normal;
    return `<button class="ch-linha" onclick="GLRChamados.ver('${esc(c.id)}')"><span class="ch-num">${c.numero}</span>
      <span class="ch-tit"><b>${esc(c.titulo)}</b><small>${esc(c.cliente_nome)} · ${esc(TIPOS[c.tipo] || c.tipo)} · ${c.gestor_nome ? 'com ' + esc(String(c.gestor_nome).split(' ')[0]) : 'sem gestor no cadastro'}</small></span>
      <span class="ct-chip ${pr[2]}">${pr[0]}</span><span class="ch-st">${STATUS[c.status]}</span><span class="ch-prazo ch-${p.id}">${esc(p.texto)}</span></button>`;
  }
  function gaveta() {
    const c = st.lista.find(x => x.id === st.sel); if (!c) return '';
    const p = prazo(c), bt = (s, t, pri) => `<button class="ct-bt ${pri ? 'pri' : ''}" onclick="GLRChamados.mudar('${esc(c.id)}','${s}')">${t}</button>`;
    return `<div class="ct-gaveta-fundo" onclick="GLRChamados.ver(null)"></div><aside class="ct-gaveta ch-gaveta" role="dialog" aria-label="Chamado ${c.numero}">
      <div class="ct-gaveta-topo"><div class="ct-gaveta-tit"><div><h2>${esc(c.titulo)}</h2><div class="ct-sub-c">Chamado ${c.numero} · ${esc(c.cliente_nome)} · ${esc(TIPOS[c.tipo] || '')}</div></div><button class="ct-fechar" onclick="GLRChamados.ver(null)">Fechar</button></div></div>
      <div class="ct-gaveta-corpo"><div class="ch-fatos"><span class="ch-prazo ch-${p.id}">${esc(p.texto)}</span><span>${STATUS[c.status]}</span><span>${c.gestor_nome ? 'Com ' + esc(c.gestor_nome) : 'Sem gestor no cadastro'}</span></div>
        <p class="ch-desc">${esc(c.descricao || 'Sem detalhes.')}</p><small class="ct-sub">Aberto por ${esc(c.aberto_por)} em ${quando(c.aberto_em)}</small>
        ${st.msgs.map(m => `<div class="ch-msg"><small>${esc(m.autor)} · ${quando(m.criado_em)}</small><p>${esc(m.texto)}</p></div>`).join('')}
        ${c.solucao && !vivo(c) ? `<div class="ch-msg"><small>O que foi feito · ${esc(c.resolvido_por || '')}</small><p>${esc(c.solucao)}</p></div>` : ''}
        <label class="ch-campos"><span>Mensagem</span><textarea id="ch-msg" rows="3" maxlength="6000" placeholder="Escreva para quem abriu ou para quem está resolvendo."></textarea></label>
        <div class="ch-acoes"><button class="ct-bt" onclick="GLRChamados.escrever('${esc(c.id)}')">Enviar mensagem</button>
          ${vivo(c) ? `${c.status !== 'em_andamento' ? bt('em_andamento', c.status === 'aberto' ? 'Assumir' : 'Retomar') : ''}${c.status !== 'aguardando_comercial' ? bt('aguardando_comercial', 'Falta informação do cliente') : ''}${bt('resolvido', 'Resolver', true)}${bt('cancelado', 'Cancelar')}` : bt('em_andamento', 'Reabrir')}</div></div></aside>`;
  }
  function render() {
    const root = document.getElementById('ch-root'); if (!root) return;
    if (st.carregando) { root.innerHTML = '<div class="ct-card">Carregando os chamados…</div>'; return; }
    if (st.erro) { root.innerHTML = `<div class="ct-card">${GLR.estado('erro', { erro: st.erro, oque: 'os chamados' })}</div>`; return; }
    const r = resumo(st.lista), ls = visiveis();
    const rasc = document.getElementById('ch-msg')?.value;
    root.innerHTML = `<div class="ct"><div class="ct-kpis ch-kpis">${[['Abertos', r.abertos], ['Atrasados', r.atrasados], ['Resolvidos em 60 dias', r.resolvidos], ['Resolvidos no prazo', r.noPrazoPct == null ? '—' : r.noPrazoPct + '%']].map(([t, v]) => `<div class="ct-kpi"><div class="ct-kpi-t">${t}</div><div class="ct-num ct-kpi-v">${v}</div></div>`).join('')}</div>
      <section class="ct-card"><div class="ct-h">${[['abertos', 'Abertos'], ['atrasados', 'Atrasados'], ['resolvidos', 'Resolvidos'], ['todos', 'Todos']].map(([id, t]) => `<button class="ct-fl ${st.filtro === id ? 'on' : ''}" onclick="GLRChamados.filtrar('${id}')">${t}</button>`).join('')}
        <input class="ct-busca" type="search" aria-label="Buscar chamado" placeholder="Buscar chamado ou cliente" value="${esc(st.busca)}" oninput="GLRChamados.buscar(this.value)"></div>
        <div id="ch-lista">${listaHTML(ls)}</div></section></div>`;
    // no corpo da página: dentro da área de conteúdo a gaveta ficaria presa ao tamanho da lista
    let g = document.getElementById('ch-gaveta'); if (!g) { g = document.createElement('div'); g.id = 'ch-gaveta'; document.body.appendChild(g); }
    g.innerHTML = gaveta();
    if (rasc && document.getElementById('ch-msg')) document.getElementById('ch-msg').value = rasc;
  }
  if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('hashchange', () => { document.getElementById('ch-gaveta')?.remove(); document.getElementById('ch-form')?.remove(); });
  const listaHTML = ls => ls.map(linha).join('') || '<div class="ct-ok">Nenhum chamado aqui.</div>';

  async function ver(id) {
    st.sel = id; st.msgs = []; render(); if (!id) return;
    const { data, error } = await _sb.from('glr_chamado_mensagens').select('autor,texto,criado_em').eq('chamado_id', id).order('criado_em').limit(200);
    if (error) aviso('Não consegui ler a conversa: ' + error.message, 'erro');
    if (st.sel === id) { st.msgs = data || []; render(); }
  }
  async function escrever(id) {
    const campo = document.getElementById('ch-msg'), texto = campo?.value.trim(); if (!texto) return;
    const { error } = await _sb.from('glr_chamado_mensagens').insert({ chamado_id: id, texto });
    if (error) return aviso('Não consegui enviar: ' + error.message, 'erro');
    campo.value = ''; await ver(id);
  }
  // só muda se o chamado ainda está como a tela mostra: duas pessoas não se atropelam
  async function mudar(id, status, deFora) {
    const c = st.lista.find(x => x.id === id) || deFora; if (!c) return false;
    const patch = { status };
    if (status === 'resolvido') { const s = await GLR.perguntar('O que foi feito? O Comercial usa este texto para responder ao cliente.', { valor: '', ok: 'Resolver' }); if (s === null) return false; if (!s.trim()) { aviso('Escreva em uma linha o que foi feito.', 'erro'); return false; } patch.solucao = s.trim().slice(0, 3000); }
    if (status === 'cancelado' && !(await GLR.confirmar(`Cancelar o chamado ${c.numero}?`, { perigo: true }))) return false;
    const { data, error } = await _sb.from('glr_chamados').update(patch).eq('id', id).eq('status', c.status).select(CAMPOS);
    if (error) { aviso('Não consegui gravar: ' + error.message, 'erro'); return false; }
    if (!data?.length) { aviso('Outra pessoa já mexeu neste chamado. Atualizei a tela.', 'info'); await aoMudar(); return false; }
    st.lista = st.lista.map(x => x.id === id ? data[0] : x); aviso(`Chamado ${c.numero}: ${STATUS[status].toLowerCase()}.`, 'sucesso'); render(); return true;
  }

  if (typeof Router !== 'undefined') Router.register('chamados', async (params, el) => {
    st.sel = null; st.carregando = true; aoMudar = async () => { await carregar(); render(); };
    el.innerHTML = `<div class="page"><header class="ch-head"><div><p>Pedidos do Comercial para o time técnico, com prazo em horas úteis (segunda a sexta, 9h às 18h).</p></div><button class="btn btn-primary" onclick="GLRChamados.abrir({cliente:GLR.ctx?.cliente?.()||''})">Novo chamado</button></header><div id="ch-root"></div></div>`;
    render(); await aoMudar(); if (params?.id) ver(params.id);
  });
  return { TIPOS, PRIO, STATUS, CAMPOS, prazo, resumo, naFila, lerVivos, doCliente, abrir, ver, escrever, mudar, quando,
    filtrar: f => { st.filtro = f; render(); }, buscar: v => { st.busca = v; const l = document.getElementById('ch-lista'); if (l) l.innerHTML = listaHTML(visiveis()); } };
})();
if (typeof window !== 'undefined') window.GLRChamados = GLRChamados;
if (typeof module !== 'undefined') module.exports = GLRChamados;
