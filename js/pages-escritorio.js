// ============================================================
// GLR Consultoria — Painel dos agentes (executor)
// ------------------------------------------------------------
// Comando por cliente e por agente: liga, dry-run, limites, ações e desfazer.
// O quadro abaixo fica só para o teste do delta em tempo real e para o mesmo
// leitor de SSE do chat. A planta decorativa saiu.
// ============================================================
const RECURSOS_SYNC = ['pedidos', 'ads', 'resumo', 'precos', 'oportunidades'];
function contasDoFoco(clienteId, vinculos) {
  const cid = String(clienteId || '');
  if (!cid) return null;
  const ids = [];
  for (const ct of ((vinculos || {})[cid] || [])) {
    for (const v of [ct?.param_to_use?.shopId, ct?.param_to_use?.meliUserId, ct?.external_id]) {
      if (v != null && String(v) !== '' && !ids.includes(String(v))) ids.push(String(v));
    }
  }
  return { cid, ids };
}
function cabeNoFoco(row, foco) {
  if (!foco) return true;
  const conta = String(row?.conta_id || '');
  if (row?.recurso === 'plano' || conta.startsWith('cliente:')) return conta === `cliente:${foco.cid}`;
  if (row?.marketplace === 'sistema' && row?.recurso === 'agenda') return true;
  if (!foco.ids.length) return false;
  return foco.ids.includes(conta);
}
function upsertLista(lista, row, chave) {
  const k = chave(row);
  const i = lista.findIndex(x => chave(x) === k);
  if (i >= 0) lista[i] = { ...lista[i], ...row };
  else lista.unshift(row);
}
function linhaEstado(row) {
  const c = row.cursor || {};
  return {
    marketplace: row.marketplace, conta_id: String(row.conta_id || ''), recurso: row.recurso,
    ultimo_sucesso: row.ultimo_sucesso, ultima_tentativa: row.ultima_tentativa, ultimo_erro: row.ultimo_erro, registros: row.registros,
    resumo: c.resumo, destaques: c.destaques, cliente: c.cliente, semaforo: c.semaforo, acoes: c.acoes,
  };
}
function aplicarDelta(state, tabela, payload, foco) {
  const ev = payload.eventType || payload.event || 'UPDATE';
  const row = ev === 'DELETE' ? payload.old : payload.new;
  if (!row) return false;
  if (tabela === 'glr_agente_relatorios') {
    if (ev !== 'DELETE' && !cabeNoFoco(row, foco)) return true;
    if (ev === 'DELETE') state.rels = state.rels.filter(r => r.id !== row.id);
    else upsertLista(state.rels, row, r => r.id);
    return true;
  }
  if (tabela === 'glr_agente_log') {
    const pendia = r => !!(r && r.tipo === 'alerta' && r.resultado === 'so_alerta' && cabeNoFoco(r, foco));
    if (pendia(payload.old) && !(ev !== 'DELETE' && pendia(row))) state.pendentes = Math.max(0, (state.pendentes || 0) - 1);
    if (!pendia(payload.old) && ev !== 'DELETE' && pendia(row)) state.pendentes = (state.pendentes || 0) + 1;
    if (!cabeNoFoco(row, foco)) { state.logs = state.logs.filter(l => l.id !== row.id); return true; }
    if (ev === 'DELETE') state.logs = state.logs.filter(l => l.id !== row.id);
    else upsertLista(state.logs, row, l => l.id);
    return true;
  }
  if (tabela !== 'glr_sync_estado') return false;
  if (row.recurso === 'chat_job') return true;
  if (row.recurso === 'agenda' && String(row.conta_id) === 'agente') { state.agenda = row.cursor?.rodadas || {}; return true; }
  if (row.recurso === 'chat' && String(row.conta_id || '').includes(':escritorio')) {
    if (state.uid && !String(row.conta_id).startsWith(`chat:${state.uid}:`)) return true;
    const agente = String(row.cursor?.agente || '').replace(/^esc:/, '');
    if (!agente) return true;
    const desde = Date.now() - 48 * 3600e3;
    const msgs = (row.cursor?.msgs || []).filter(m => Date.parse(m.em) >= desde).map(m => ({ r: m.r, t: m.t, em: m.em, criadas: m.criadas || 0 }));
    const i = state.direto.findIndex(c => c.agente === agente);
    const item = { agente, msgs };
    if (i >= 0) state.direto[i] = item; else state.direto.push(item);
    return true;
  }
  const destino = row.recurso === 'sinais' ? 'sinais' : row.recurso === 'reputacao' ? 'repu' : row.recurso === 'qualidade' ? 'quali' : row.recurso === 'plano' ? 'planos' : RECURSOS_SYNC.includes(row.recurso) ? 'sync' : null;
  if (!destino) return true;
  const chave = destino === 'sync' ? (x => `${x.marketplace}|${x.conta_id}|${x.recurso || ''}`) : (x => `${x.marketplace || ''}|${x.conta_id || x.cliente?.id || ''}`);
  const linha = linhaEstado(row);
  if (ev === 'DELETE' || !cabeNoFoco(row, foco)) { state[destino] = state[destino].filter(x => chave(x) !== chave(linha)); return true; }
  upsertLista(state[destino], linha, chave);
  return true;
}
globalThis.GLRQuadro = { contasDoFoco, cabeNoFoco, aplicarDelta, RECURSOS_SYNC };
// A conversa direta com um agente chega por SSE: o texto e a ferramenta em uso
// aparecem na bolha e na mesa enquanto a resposta ainda está sendo escrita.
// ============================================================
// GLR-SSE-INICIO
function consumirSSE(buffer, onEvent) {
  const partes = String(buffer || '').replace(/\r\n/g, '\n').split('\n\n');
  const resto = partes.pop() || '';
  for (const raw of partes) {
    if (!raw.trim() || raw.trim().startsWith(':')) continue;
    let ev = 'message', data = '';
    for (const line of raw.split('\n')) {
      if (line.startsWith('event:')) ev = line.slice(6).trim();
      else if (line.startsWith('data:')) data += line.slice(5).trim();
    }
    if (!data) continue;
    try { onEvent(ev, JSON.parse(data)); } catch (e) { /* ignora evento malformado */ }
  }
  return resto;
}
// GLR-SSE-FIM
Router.register('escritorio', (_params, el) => {
  if (window._portalConfig) { Router.navigate('meu-dashboard'); return; }
  const st = { politicas: [], cliente: '', detalhe: null, filtro: 'abertas', erro: '', aviso: '', carregando: true };
  const E = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const money = v => Number.isFinite(Number(v)) ? Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) : '—';
  const quando = v => Number.isFinite(Date.parse(v)) ? new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' }).format(new Date(v)) : 'ainda não rodou';
  const valor = o => { if (!o || typeof o !== 'object') return '—'; if (o.preco != null) return money(o.preco); if (o.titulo) return o.titulo; if (o.valor != null) return String(o.valor); if (o.pergunta) return o.pergunta; return Object.values(o).filter(x => x != null && x !== '').slice(0, 2).join(' · ') || '—'; };
  const rotuloStatus = { dry_run: 'Dry-run', pendente: 'Na fila', executada: 'Executada', erro: 'Erro', bloqueada: 'Bloqueada', escalada: 'Com a equipe', aprovada: 'Aprovada', rejeitada: 'Rejeitada', desfeita: 'Desfeita', ciente: 'Registrada', executando: 'Executando' };

  const style = E('style');
  style.textContent = '.ex{max-width:1180px;margin:0 auto;display:grid;gap:12px}.ex h1,.ex h2,.ex p{margin:0}.ex h1{font-size:1.6rem}.ex-card{background:var(--bg-card);border:1px solid var(--border);border-radius:12px;padding:14px}.ex-row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}.ex-agentes{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:10px}.ex-agente{display:grid;gap:6px;border-top:3px solid var(--accent);background:var(--bg-card);border:1px solid var(--border);border-radius:12px;padding:12px}.ex-mini{color:var(--text-secondary);font-size:.84rem}.ex-banner{padding:12px 14px;border-radius:12px;background:#fff6df;color:#5c4300}.ex-banner.live{background:#e5f6ee;color:#145c3a}.ex-acao{display:grid;gap:6px;padding:10px 0;border-top:1px solid var(--border)}.ex-limites{display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:8px}.ex-limites label{display:grid;gap:4px;font-size:.8rem}.ex input,.ex select{background:var(--bg-base);color:inherit;border:1px solid var(--border);border-radius:8px;padding:7px 8px}';
  el.replaceChildren(style, E('div', 'ex', ''));
  const root = el.querySelector('.ex');

  async function api(op, body) {
    const r = await window.glrApiFetch('/api/executor' + (op ? '' : (st.cliente ? '?cliente_id=' + encodeURIComponent(st.cliente) : '')), op ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'Falha ao falar com o executor.');
    return j;
  }
  function banner(p) {
    const b = E('div', 'ex-banner' + (p && !p.dry_run && !p.kill_switch ? ' live' : ''));
    if (!p) b.textContent = st.aviso || 'Nenhum cliente no executor.';
    else if (p.kill_switch) b.textContent = 'Kill switch ligado. Nenhuma ação nova é executada.';
    else if (p.dry_run) b.textContent = 'Dry-run: o executor só registra o que faria. Nada vai para o marketplace até você mudar para Ao vivo.';
    else b.textContent = 'Ao vivo: ações dentro dos limites são enviadas ao marketplace. Desfazer continua disponível em cada linha.';
    return b;
  }
  function desenhar() {
    const d = st.detalhe, p = d?.politica;
    root.replaceChildren(E('h1', '', 'Painel dos agentes'));
    root.append(E('p', 'ex-mini', 'Comando por cliente e por agente. A Zion entra em simulação. O plano em sombra continua no Gestor de IA.'));
    const topo = E('div', 'ex-row');
    const sel = E('select');
    sel.append(new Option('Escolha o cliente', ''));
    for (const c of st.politicas) sel.append(new Option(c.cliente_nome + (c.dry_run ? ' · dry-run' : ' · ao vivo'), c.cliente_id));
    sel.value = st.cliente;
    sel.onchange = () => { st.cliente = sel.value; carregar(); };
    const atualizar = E('button', 'btn btn-secondary', 'Atualizar'); atualizar.type = 'button'; atualizar.onclick = carregar;
    const gestor = E('a', 'btn btn-secondary', 'Gestor de IA'); gestor.href = '#gestor-ia';
    topo.append(sel, atualizar, gestor);
    root.append(topo);
    if (st.erro) root.append(E('p', 'ex-mini', st.erro));
    if (st.aviso) root.append(E('p', 'ex-mini', st.aviso));
    if (!p) { root.append(banner(null)); return; }
    root.append(banner(p));
    const modos = E('div', 'ex-row');
    const seco = (txt, fn) => { const b = E('button', 'btn btn-secondary', txt); b.type = 'button'; b.onclick = fn; return b; };
    modos.append(
      seco(p.dry_run ? 'Mudar para Ao vivo' : 'Voltar para Dry-run', () => salvar({ dry_run: !p.dry_run })),
      seco(p.kill_switch ? 'Desligar kill switch' : 'Ligar kill switch', () => salvar({ kill_switch: !p.kill_switch })),
      seco(p.ativo ? 'Pausar cliente' : 'Reativar cliente', () => salvar({ ativo: !p.ativo })),
      seco('Rodar agora', rodar)
    );
    root.append(modos);
    root.append(roi(d.roi));
    root.append(agentes(d));
    root.append(limites(p, d.limites || {}));
    root.append(custos());
    root.append(acoes(d.acoes || []));
  }
  function roi(r) {
    const box = E('section', 'ex-card');
    box.append(E('h2', '', 'ROI'));
    if (!r?.pronto) { box.append(E('p', 'ex-mini', r?.motivo || 'Sem comparação ainda.')); return box; }
    const g = E('div', 'ex-agentes');
    for (const [nome, valor] of [['Vendas antes', money(r.vendas_base)], ['Vendas depois', money(r.vendas_atual)], ['Variação', r.vendas_var_pct == null ? '—' : r.vendas_var_pct + '%'], ['Margem antes', r.margem_base == null ? '—' : r.margem_base + '%'], ['Margem depois', r.margem_atual == null ? '—' : r.margem_atual + '%'], ['ROAS antes', r.roas_base ?? '—'], ['ROAS depois', r.roas_atual ?? '—'], ['Repasse antes', money(r.repasse_base)], ['Repasse depois', money(r.repasse_atual)], ['IA estimada', r.ia_usd_estimado == null ? '—' : 'US$ ' + r.ia_usd_estimado]]) {
      const c = E('div', 'ex-card'); c.append(E('span', 'ex-mini', nome), E('strong', '', String(valor))); g.append(c);
    }
    box.append(g, E('p', 'ex-mini', `Janela de ${r.dias} dia(s). ${r.aviso || ''}`));
    return box;
  }
  function agentes(d) {
    const box = E('section', 'ex-agentes');
    for (const a of d.agentes || []) {
      const card = E('article', 'ex-agente');
      const ligado = d.politica[a.campo] === true;
      const ult = d.rodadas?.[a.id];
      const hoje = (d.acoes || []).filter(x => x.agente === a.id).length;
      card.append(E('strong', '', a.nome), E('p', 'ex-mini', a.texto), E('p', 'ex-mini', (ligado ? 'Ligado' : 'Desligado') + ' · última rodada ' + quando(ult?.iniciado_em) + ' · ' + hoje + ' na lista'));
      const b = E('button', 'btn btn-secondary', ligado ? 'Desligar' : 'Ligar'); b.type = 'button';
      b.onclick = () => salvar({ [a.campo]: !ligado });
      card.append(b); box.append(card);
    }
    return box;
  }
  function limites(p, spec) {
    const box = E('section', 'ex-card');
    box.append(E('h2', '', 'Limites'));
    const form = E('form', 'ex-limites');
    const campos = { piloto_inicio: 'Início do piloto', ...Object.fromEntries(Object.keys(spec).map(k => [k, k.replaceAll('_', ' ')])) };
    const inputs = {};
    for (const [k, nome] of Object.entries(campos)) {
      const lab = E('label', '', nome);
      const inp = E('input'); inp.name = k; inp.value = p[k] ?? '';
      if (k === 'piloto_inicio') inp.type = 'date'; else { inp.type = 'number'; inp.step = '0.1'; if (spec[k]) { inp.min = spec[k].min; inp.max = spec[k].max; } }
      inputs[k] = inp; lab.append(inp); form.append(lab);
    }
    const b = E('button', 'btn btn-primary', 'Salvar limites'); b.type = 'submit';
    form.onsubmit = ev => { ev.preventDefault(); const patch = {}; for (const [k, inp] of Object.entries(inputs)) patch[k] = k === 'piloto_inicio' ? (inp.value || null) : Number(inp.value); salvar(patch); };
    form.append(b); box.append(form); return box;
  }
  function custos() {
    const box = E('section', 'ex-card');
    box.append(E('h2', '', 'Custo dos SKUs'), E('p', 'ex-mini', 'CSV ou planilha do Gestor Seller (SKU Interno, Título, Custo Unitário Médio). Sem custo conhecido, preço e promoção pulam o SKU.'));
    const arq = E('input'); arq.type = 'file'; arq.accept = '.csv,.xlsx,text/csv';
    const b = E('button', 'btn btn-secondary', 'Importar custos'); b.type = 'button';
    b.onclick = async () => {
      const f = arq.files?.[0]; if (!f) return;
      try {
        let linhas;
        if (/\.xlsx?$/i.test(f.name) && window.GLRCustoPlanilha) {
          const matriz = await window.GLRCustoPlanilha.lerXlsx(new Uint8Array(await f.arrayBuffer()));
          const col = window.GLRCustoPlanilha.acharColunas(matriz[0] || []);
          linhas = matriz.slice(1).map(l => ({ sku: col.sku >= 0 ? l[col.sku] : '', titulo: col.titulo >= 0 ? l[col.titulo] : '', item_id: col.anuncio >= 0 ? String(l[col.anuncio] || '').split(':').pop() : '', custo: window.GLRCustoPlanilha.num(l[col.custo]) }));
        } else {
          const texto = await f.text();
          const matriz = window.GLRCustoPlanilha.lerCsv(texto);
          const col = window.GLRCustoPlanilha.acharColunas(matriz[0] || []);
          linhas = matriz.slice(1).map(l => ({ sku: col.sku >= 0 ? l[col.sku] : '', titulo: col.titulo >= 0 ? l[col.titulo] : '', custo: window.GLRCustoPlanilha.num(l[col.custo]) }));
        }
        const j = await api(true, { op: 'importar_custos', cliente_id: st.cliente, linhas });
        st.aviso = j.gravados + ' custos gravados.';
        await carregar();
      } catch (e) { st.erro = e.message; desenhar(); }
    };
    const linha = E('div', 'ex-row'); linha.append(arq, b); box.append(linha); return box;
  }
  function acoes(lista) {
    const box = E('section', 'ex-card');
    box.append(E('h2', '', 'Ações'));
    const filtros = E('div', 'ex-row');
    for (const [id, nome] of [['abertas', 'Em aberto'], ['executada', 'Executadas'], ['dry_run', 'Dry-run'], ['escalada', 'Escaladas'], ['todas', 'Todas']]) {
      const b = E('button', 'btn btn-secondary', nome); b.type = 'button'; b.onclick = () => { st.filtro = id; desenhar(); }; filtros.append(b);
    }
    box.append(filtros);
    const vis = lista.filter(a => st.filtro === 'todas' || (st.filtro === 'abertas' ? ['escalada', 'pendente', 'erro', 'bloqueada'].includes(a.status) : a.status === st.filtro));
    if (!vis.length) box.append(E('p', 'ex-mini', 'Nenhuma ação neste filtro.'));
    for (const a of vis) {
      const card = E('article', 'ex-acao');
      card.append(E('strong', '', (a.rotulo || a.tipo) + ' · ' + (rotuloStatus[a.status] || a.status)), E('p', 'ex-mini', a.motivo || ''), E('p', '', valor(a.antes) + ' → ' + valor(a.depois)), E('p', 'ex-mini', quando(a.criado_em) + (a.erro ? ' · ' + a.erro : '')));
      const botoes = E('div', 'ex-row');
      if (a.status === 'executada' && a.tipo !== 'resumo') botoes.append(botao('Desfazer', () => agir('desfazer', a.id)));
      if (a.status === 'escalada') {
        botoes.append(botao('Aprovar', () => agir('aprovar', a.id)));
        botoes.append(botao('Rejeitar', () => agir('rejeitar', a.id)));
      }
      if (a.status === 'dry_run') botoes.append(botao('Rejeitar', () => agir('rejeitar', a.id)));
      card.append(botoes); box.append(card);
    }
    return box;
  }
  function botao(txt, fn) { const b = E('button', 'btn btn-primary', txt); b.type = 'button'; b.onclick = fn; return b; }
  async function salvar(patch) {
    try { await api(true, { op: 'politica', cliente_id: st.cliente, patch }); await carregar(); }
    catch (e) { st.erro = e.message; desenhar(); }
  }
  async function agir(op, id) {
    try { const j = await api(true, { op, id, cliente_id: st.cliente }); st.aviso = j.aviso || ''; await carregar(); }
    catch (e) { st.erro = e.message; desenhar(); }
  }
  async function rodar() {
    try { st.aviso = 'Rodando…'; desenhar(); const j = await api(true, { op: 'rodar', cliente_id: st.cliente }); st.aviso = 'Rodada feita. Propostas: ' + (j.propostas ?? 0) + '. Aplicadas: ' + (j.aplicadas ?? 0) + '.'; await carregar(); }
    catch (e) { st.erro = e.message; desenhar(); }
  }
  async function carregar() {
    st.carregando = true; st.erro = '';
    try {
      const j = await api(false);
      st.politicas = j.politicas || [];
      st.aviso = j.aviso || st.aviso;
      if (!st.cliente) st.cliente = (st.politicas.find(p => /zion/i.test(p.cliente_nome)) || st.politicas[0] || {}).cliente_id || '';
      st.detalhe = st.cliente && !j.politica ? await api(false) : (j.politica ? j : null);
      if (j.politica) st.detalhe = j;
    } catch (e) { st.erro = e.message; }
    desenhar();
  }
  carregar();
});
