// ============================================================
// GLR Consultoria — Piloto em R$ de lucro (tela)
// ------------------------------------------------------------
// Um número por cliente do piloto: lucro do mês depois do ADS contra a meta
// de lucro, e o placar de cada agente em R$. Lê o estado que o cron grava toda
// manhã (glr_sync_estado sistema/piloto_lucro/piloto:<cliente>, ver
// api/_piloto-lucro.js e atualizarPilotoLucro em api/agente-cron.js) e a
// configuração do piloto (glr_storage 'glr_piloto_lucro'). Só leitura: ligar
// etapas continua sendo decisão da GLR, fora desta tela.
// ============================================================
Router.register('piloto-lucro', async (params, el) => {
  const h = t => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const R$ = v => v == null ? '—' : (v < 0 ? '− ' : '') + 'R$ ' + Math.abs(Math.round(v)).toLocaleString('pt-BR');
  const pct = (v, d = 1) => v == null ? '—' : (v * 100).toLocaleString('pt-BR', { maximumFractionDigits: d }) + '%';
  const ETAPAS = [['medicao', 'Medição em R$'], ['ads', 'ADS com travas'], ['preco', 'Preço'], ['promocoes', 'Promoções'], ['estoque', 'Estoque'], ['relatorio', 'Relatório no portal']];
  el.innerHTML = '<div class="card" style="padding:24px">Carregando o piloto…</div>';
  let estados = [], cfgDoc = null, clientes = [];
  try {
    const [est, cfg] = await Promise.all([
      _sb.from('glr_sync_estado').select('conta_id,cursor').eq('marketplace', 'sistema').eq('recurso', 'piloto_lucro'),
      _sb.from('glr_storage').select('dados').eq('chave', 'glr_piloto_lucro').maybeSingle(),
    ]);
    if (est.error) throw est.error;
    estados = est.data || []; cfgDoc = cfg.data?.dados || null;
    clientes = (typeof GLR !== 'undefined' && GLR.clientes) || [];
  } catch (e) {
    el.innerHTML = `<div class="card" style="padding:24px">Não consegui ler o piloto: ${h(e.message || e)}</div>`; return;
  }
  const ids = Object.keys(cfgDoc?.clientes || {});
  if (!ids.length) { el.innerHTML = '<div class="card" style="padding:24px">Nenhum cliente no piloto em R$ de lucro ainda.</div>'; return; }
  const nomeCli = id => (clientes.find(c => String(c.id) === String(id)) || {}).nome || `Cliente ${id}`;
  const sel = params?.cliente && ids.includes(String(params.cliente)) ? String(params.cliente) : ids[0];
  const cfg = cfgDoc.clientes[sel] || {}, et = cfg.etapas || {};
  const c = (estados.find(r => r.conta_id === 'piloto:' + sel) || {}).cursor || null;

  const abas = ids.length > 1 ? `<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px">${ids.map(id => `<button class="btn ${id === sel ? 'btn-primary' : 'btn-secondary'}" onclick="Router.navigate('piloto-lucro',{cliente:'${h(id)}'})">${h(nomeCli(id))}</button>`).join('')}</div>` : '';
  const etapas = `<div style="display:flex;gap:6px;flex-wrap:wrap">${ETAPAS.map(([k, t]) => `<span style="font-size:12px;font-weight:600;border-radius:999px;padding:4px 10px;${et[k] ? 'background:#DCFCE7;color:#166534' : 'background:var(--bg-subtle);color:var(--text-secondary)'}">${t}: ${et[k] ? 'ligado' : 'desligado'}</span>`).join('')}</div>`;
  if (!c) {
    el.innerHTML = `${abas}<div class="card" style="padding:24px;display:flex;flex-direction:column;gap:12px"><h2 style="margin:0">${h(nomeCli(sel))}</h2>${etapas}<div>O primeiro cálculo do lucro sai na revisão das 07h, depois que a medição em R$ for ligada.</div></div>`;
    return;
  }
  const ads = c.agentes?.ads || {}, meta = c.meta_lucro;
  const metaPct = meta && c.lucro_projetado != null ? c.lucro_projetado / meta : null;
  const linhaPlacar = p => p && p.n ? `${p.n} medidas · ${p.ganhou} deram lucro, ${p.perdeu} deram prejuízo · saldo <strong>${R$(p.saldo)}</strong>` : 'nenhuma medida ainda';
  el.innerHTML = `${abas}
  <div style="display:flex;flex-direction:column;gap:16px;max-width:1000px">
    <div class="card" style="padding:20px;display:flex;flex-direction:column;gap:10px">
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap"><h2 style="margin:0">${h(nomeCli(sel))}</h2><span style="font-size:13px;color:var(--text-secondary)">${h((c.periodo?.de || '').split('-').reverse().join('/'))} a ${h((c.periodo?.ate || '').split('-').reverse().join('/'))}</span></div>
      <div style="font-size:13px;color:var(--text-secondary)">Lucro depois do ADS</div>
      <div style="font-size:40px;font-weight:700;line-height:1;color:${c.lucro != null && c.lucro < 0 ? 'var(--red)' : 'var(--text-primary)'}">${R$(c.lucro)}</div>
      <div style="font-size:14px">${c.faturamento ? pct(c.lucro / c.faturamento) + ' do faturamento · ' : ''}projeção do mês ${R$(c.lucro_projetado)}${meta ? ` · meta ${R$(meta)} (${pct(metaPct, 0)})` : ' · meta de lucro não definida'}</div>
      <div style="font-size:13px;color:var(--text-secondary)">Faturamento ${R$(c.faturamento)} · margem antes do ADS ${R$(c.margem_antes_ads)} (${pct(c.margem_loja)}) · ADS ${R$(c.ads)}${c.margem_antes_ads ? ` (${pct(c.ads / c.margem_antes_ads, 0)} da margem)` : ''} · custo cadastrado em ${pct(c.cobertura_custo, 0)} do faturamento</div>
      ${etapas}
    </div>
    <div class="card" style="padding:20px;display:flex;flex-direction:column;gap:8px">
      <h3 style="margin:0">Agente de ADS: ${ads.modo === 'avisa' ? '<span style="color:var(--red)">só avisa (placar negativo)</span>' : 'executa'}</h3>
      <div style="font-size:14px">Sozinho, últimos 14 dias: ${linhaPlacar(ads.sozinho_14d)}</div>
      <div style="font-size:14px">Aprovadas pela equipe, últimos 14 dias: ${linhaPlacar(ads.aprovadas_14d)}</div>
      <div style="font-size:13px;color:var(--text-secondary)">Últimos 31 dias: ${linhaPlacar(ads.mes)}</div>
      ${(c.maiores || []).length ? `<table style="width:100%;font-size:13px;margin-top:6px"><tbody>${c.maiores.map(m => `<tr><td style="padding:6px 8px 6px 0;font-weight:700;white-space:nowrap;color:${m.lucro < 0 ? 'var(--red)' : 'var(--green, #15803d)'}">${R$(m.lucro)}</td><td style="padding:6px 0">${h(m.titulo)}${m.equipe ? ' <span style="color:var(--text-secondary)">(equipe)</span>' : ''}</td></tr>`).join('')}</tbody></table>` : ''}
    </div>
    <div class="card" style="padding:20px;display:flex;flex-direction:column;gap:8px">
      <h3 style="margin:0">Até quanto de ACOS cada produto dá lucro</h3>
      <div style="overflow-x:auto"><table style="width:100%;font-size:13px"><thead><tr><th style="text-align:left;padding:6px 8px 6px 0">Produto</th><th style="text-align:right;padding:6px">Faturamento</th><th style="text-align:right;padding:6px">ACOS máximo</th></tr></thead><tbody>
        ${(c.produtos || []).slice(0, 15).map(p => `<tr><td style="padding:6px 8px 6px 0">${h(p.nome)}</td><td style="text-align:right;padding:6px">${R$(p.faturamento)}</td><td style="text-align:right;padding:6px;font-weight:600">${p.acos_limite == null ? 'sem custo' : String(p.acos_limite).replace('.', ',') + '%'}</td></tr>`).join('')}
      </tbody></table></div>
    </div>
    ${(c.sem_custo || []).length ? `<div class="card" style="padding:20px;display:flex;flex-direction:column;gap:8px">
      <h3 style="margin:0">Vendendo sem custo cadastrado</h3>
      <div style="font-size:13px;color:var(--text-secondary)">Esses produtos entram no lucro pela margem média da loja até o custo ser cadastrado em Produtos.</div>
      <ul style="margin:0;padding-left:18px;font-size:14px">${c.sem_custo.map(x => `<li>${h(x.nome)} · ${R$(x.faturamento)} em ${x.unidades} un. <span style="color:var(--text-secondary)">(anúncio ${h(x.item_id)})</span></li>`).join('')}</ul>
    </div>` : ''}
  </div>`;
});
