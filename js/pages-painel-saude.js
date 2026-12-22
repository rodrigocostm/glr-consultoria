// ============================================================
// GLR Consultoria — Painel de Saúde (aba de Sistema)
// ------------------------------------------------------------
// O que está quebrado agora: conta desconectada, rotina automática que não rodou
// ou deu erro, crédito de IA e assinatura da Adman. Quem apura é o servidor, a
// cada 15 min (api/_saude-sistema.js), que também avisa no celular quando algo
// muda. Esta tela só lê glr_sync_estado (saude_sistema) e glr_rodadas.
// ============================================================
Router.register('painel-saude', (params, el) => {
  const h = t => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const NOMES = { completa: 'Revisão diária dos ADS', gerente: 'Gerente de Conta', resumo: 'Resumo da manhã', relatorio: 'Relatório semanal', retencao: 'Retenção', onboarding: 'Onboarding', blog: 'Blog', adman: 'ADS ML pela Adman',
    precos: 'Rastreamento de preços', score: 'Score diário', acompanhamento: 'Acompanhamento dos ADS', saldo: 'Saldo de ADS Shopee', 'saude-api': 'Conferência de pedidos', custos: 'Vendidos sem custo', perguntas: 'Perguntas ML', monitor: 'Este painel',
    fotos: 'Agente de Fotos', expansao: 'Expansão de canais', conversao: 'Conversão ML', concorrencia: 'Concorrência ML' };
  const AREAS = [['servico', 'Serviços e créditos'], ['rotina', 'Rotinas automáticas'], ['conexao', 'Contas de marketplace']];
  const st = { estado: null, rodadas: [], erro: null, carregando: true, conferindo: false };
  const hora = v => v ? new Date(v).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' }) : '—';

  async function carregar() {
    try {
      const [a, b] = await Promise.all([
        _sb.from('glr_sync_estado').select('cursor').eq('marketplace', 'sistema').eq('conta_id', 'saude_sistema').eq('recurso', 'todas').maybeSingle(),
        _sb.from('glr_rodadas').select('rodada,iniciada_em,terminada_em,status,erro').gte('iniciada_em', new Date(Date.now() - 8 * 864e5).toISOString()).order('iniciada_em', { ascending: false }).limit(1000),
      ]);
      if (a.error) throw a.error; if (b.error) throw b.error;
      st.estado = a.data?.cursor || null; st.rodadas = b.data || []; st.erro = null;
    } catch (e) { st.erro = e.message || String(e); }
    st.carregando = false; render();
  }
  async function conferir() {
    st.conferindo = true; render();
    try {
      const r = await window.glrApiFetch('/api/agente-cron?rodada=monitor&agora=1'), j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
    } catch (e) { GLR.avisar('Não consegui conferir agora: ' + (e.message || e), 'erro'); }
    st.conferindo = false; await carregar();
  }

  function render() {
    const root = el.querySelector('#ps-root'); if (!root) return;
    if (st.carregando) { root.innerHTML = '<div class="card ps-vazio">Carregando…</div>'; return; }
    if (st.erro) { root.innerHTML = `<div class="card ps-vazio">${GLR.estado('erro', { erro: st.erro })}</div>`; return; }
    const itens = Object.values(st.estado?.itens || {}), atraso = st.estado?.em ? Date.now() - st.estado.em > 45 * 60000 : true;
    const bt = `<button class="btn btn-secondary btn-sm" data-conferir ${st.conferindo ? 'disabled' : ''}>${st.conferindo ? 'Conferindo…' : 'Conferir agora'}</button>`;
    const ultimas = new Map(); for (const r of st.rodadas) if (!ultimas.has(r.rodada)) ultimas.set(r.rodada, r);
    root.innerHTML = `
      <div class="ps-topo"><div class="ps-num ${itens.length ? 'ruim' : 'bom'}"><b>${itens.length}</b><span>${itens.length === 1 ? 'problema aberto' : 'problemas abertos'}</span></div>
        <div class="ps-sub">${st.estado?.em ? `Conferido em ${hora(st.estado.em)}. Roda a cada 15 minutos.` : 'A primeira conferência ainda não rodou.'}</div>${bt}</div>
      ${st.estado && atraso ? '<div class="card ps-aviso" role="alert">A conferência automática está atrasada. O que aparece abaixo pode estar desatualizado.</div>' : ''}
      ${st.estado && !itens.length ? '<div class="card ps-vazio">Tudo funcionando.</div>' : ''}
      ${AREAS.map(([id, nome]) => { const xs = itens.filter(x => x.area === id).sort((a, b) => (a.nivel === 'critico' ? 0 : 1) - (b.nivel === 'critico' ? 0 : 1) || String(a.desde).localeCompare(String(b.desde)));
        return xs.length ? `<section class="card ps-area"><h2>${nome} <small>${xs.length}</small></h2>${xs.map(x => `<div class="ps-item ${x.nivel}"><b>${h(x.titulo)}</b><span class="ps-sub">desde ${hora(x.desde)}</span><p>${h(x.detalhe)}</p>${x.acao ? `<p class="ps-acao">${h(x.acao)}</p>` : ''}</div>`).join('')}</section>` : ''; }).join('')}
      <section class="card ps-area"><h2>Última vez de cada rotina</h2><div style="overflow-x:auto"><table class="ps-tab"><thead><tr><th>Rotina</th><th>Começou</th><th>Situação</th></tr></thead><tbody>
        ${[...ultimas.values()].map(r => { const presa = r.status === 'rodando' && Date.now() - Date.parse(r.iniciada_em) > 20 * 60000;
          return `<tr><td>${h(NOMES[r.rodada] || r.rodada)}</td><td>${hora(r.iniciada_em)}</td><td>${r.status === 'ok' ? '<span class="ps-ok">Terminou bem</span>' : r.status === 'erro' ? `<span class="ps-erro">Erro</span> <span class="ps-sub">${h(String(r.erro || '').slice(0, 160))}</span>` : presa ? '<span class="ps-erro">Parou no meio</span>' : 'Rodando'}</td></tr>`; }).join('') || '<tr><td colspan="3" class="ps-vazio">Nenhum registro ainda.</td></tr>'}
      </tbody></table></div></section>
      ${(st.estado?.ultimos_resolvidos || []).length ? `<section class="card ps-area"><h2>Resolvidos há pouco</h2>${st.estado.ultimos_resolvidos.slice(0, 8).map(x => `<div class="ps-res">${h(x.titulo)} <span class="ps-sub">${hora(x.em)}</span></div>`).join('')}</section>` : ''}`;
    root.querySelector('[data-conferir]').onclick = conferir;
  }
  el.innerHTML = `<div class="page"><div id="ps-root"></div></div><style>
    .ps-sub{font-size:12.5px;color:var(--text-muted)} .ps-vazio{padding:24px;text-align:center;color:var(--text-muted);margin-bottom:14px}
    .ps-topo{display:flex;gap:16px;align-items:center;flex-wrap:wrap;margin-bottom:16px} .ps-topo .btn{margin-left:auto}
    .ps-num{display:flex;flex-direction:column;line-height:1.2} .ps-num b{font-size:26px;font-variant-numeric:tabular-nums} .ps-num span{font-size:12.5px;color:var(--text-muted)} .ps-num.ruim b,.ps-erro{color:var(--red)} .ps-num.bom b,.ps-ok{color:var(--green)}
    .ps-aviso{padding:14px 18px;margin-bottom:14px;border-color:var(--yellow)}
    .ps-area{padding:18px 20px;margin-bottom:16px} .ps-area h2{font-size:15px;margin:0 0 12px} .ps-area h2 small{color:var(--text-muted);font-weight:500}
    .ps-item{padding:10px 0;border-top:1px solid var(--border)} .ps-item b{margin-right:8px} .ps-item.critico b{color:var(--red)} .ps-item p{margin:4px 0 0;font-size:13.5px;overflow-wrap:anywhere} .ps-item .ps-acao{color:var(--text-secondary)}
    .ps-tab{width:100%;border-collapse:collapse;font-size:13.5px} .ps-tab th{text-align:left;font-size:12px;color:var(--text-muted);padding:6px 10px 6px 0} .ps-tab td{padding:8px 10px 8px 0;border-top:1px solid var(--border);vertical-align:top}
    .ps-res{padding:6px 0;font-size:13.5px}
  </style>`;
  carregar();
});
