// ============================================================
// GLR Consultoria — Gestores + Performance (página unificada)
// ============================================================

// Carrega gestores do localStorage ao iniciar
(function() {
  try { const s = localStorage.getItem('glr_gestores'); if (s) GLR.gestores = JSON.parse(s); } catch(e) {}
  try { const s = localStorage.getItem('glr_clientes'); if (s) GLR.clientes = JSON.parse(s); } catch(e) {}
})();

Router.register('gestores', (params, el) => {
  if (window._portalConfig) { el.textContent = 'Área exclusiva da equipe GLR.'; return; }
  const Faixas = window.GLRFaixasComissao;
  const moedaCom = new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'});
  const hCom = v => String(v ?? '').replace(/[&<>"']/g, t => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[t]));
  let faixaSelecionada = '';
  let gestorNota = null;
  const storageKey = 'glr_gestores';
  const cores = ['#6366f1','#8b5cf6','#06b6d4','#10b981','#f59e0b','#f97316','#ef4444','#ec4899','#84cc16','#14b8a6'];
  const meses = ['Janeiro','Fevereiro','Março','Abril','Maio','Junho',
                 'Julho','Agosto','Setembro','Outubro','Novembro','Dezembro'];
  const hoje  = new Date();

  function salvarGestores() {
    localStorage.setItem(storageKey, JSON.stringify(GLR.gestores));
    if (typeof atualizarBadges === 'function') atualizarBadges();
  }
  function iniciais(nome) {
    return nome.trim().split(/\s+/).slice(0,2).map(p=>p[0]?.toUpperCase()||'').join('') || '?';
  }
  function fmtR(v) {
    return new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL',maximumFractionDigits:0}).format(v||0);
  }
  // Meta é exibida em BRL e continua persistida como número, sem arredondar centavos.
  const fmtMeta = v => Number(v).toLocaleString('pt-BR', {minimumFractionDigits:2, maximumFractionDigits:2});
  function lerMeta(valor) {
    const texto = String(valor ?? '').replace(/R\$/g, '').replace(/\s/g, '');
    if (!texto) return 0;
    const normal = texto.includes(',') ? texto.replace(/\./g, '').replace(',', '.')
      : /^\d{1,3}(\.\d{3})+$/.test(texto) ? texto.replace(/\./g, '') : texto;
    return /^\d+(\.\d{0,2})?$/.test(normal) ? Number(normal) : NaN;
  }
  window.formatarMetaInput = inp => {
    const antes = inp.value, pos = inp.selectionStart ?? antes.length;
    const direita = antes.length - pos;
    let texto = antes.replace(/R\$/g, '').replace(/[^\d,.]/g, '');
    // Formato brasileiro: vírgula decimal; pontos separam milhares.
    const partes = texto.replace(/\./g, '').split(',');
    const inteiro = partes[0].replace(/^0+(?=\d)/, '').replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    inp.value = inteiro + (partes.length > 1 ? ',' + partes.slice(1).join('').slice(0, 2) : '');
    const cursor = Math.max(0, inp.value.length - direita);
    inp.setSelectionRange(cursor, cursor);
  };
  function fmtPct(v) { return (v>=0?'+':'')+(v||0).toFixed(1)+'%'; }

  // ── Base automática (sincronizada a cada 15 min) ──────────────────────────
  // Faturamento sem cancelados, ADS, unidades e meses fechados de TODAS as
  // contas vinculadas ao cliente (glr_mc_vinculos, o mesmo vínculo da
  // Projeção). Sem depender de abrir a Projeção nem de lançar DRE à mão.
  let baseG = null;
  const pad2 = n => String(n).padStart(2, '0');
  const isoD = d => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  const ontemG = new Date(hoje); ontemG.setDate(hoje.getDate() - 1);
  // Mês escolhido no seletor ('AAAA-MM'). Padrão: o mês de ontem — o mês atual,
  // exceto no dia 1, quando o mês que acabou de fechar é o que interessa.
  const mesTrabalho = GLR.metasMes.mesDe(ontemG);
  let mesSel = mesTrabalho;
  // Período do mês escolhido: do dia 1 até ontem (mês aberto) ou até o último dia (mês fechado)
  function periodo(mes) {
    const [a, m] = mes.split('-').map(Number);
    const ini = new Date(a, m - 1, 1), fim = new Date(a, m, 0);
    const ate = fim < ontemG ? fim : ontemG;
    const diasDec = ate >= ini ? ate.getDate() : 0;
    return { mes, ano: a, mesIdx: m - 1, de: isoD(ini), ate: isoD(ate), diasDec, diasMes: fim.getDate(), fechado: fim <= ontemG, trabalho: mes === mesTrabalho };
  }
  const mesOff = (mes, off) => { const [a, m] = mes.split('-').map(Number); return GLR.metasMes.mesDe(new Date(a, m - 1 - off, 1)); };
  const mesFechado = off => { const p = periodo(mesOff(mesSel, off)); return { de: p.de, ate: p.ate }; };
  // Comissão por faixa de ticket: precisa do valor de cada pedido (o resumo diário só tem totais).
  // { mes, porConta: { 'shopee:123': [{ dia, valor }] } } das contas comissão de clientes "ticket".
  let ticketG = null, ticketCarregando = null, ticketReq = 0;
  function carregarTicket(mes, forcar) {
    if (typeof _sb === 'undefined' || !window.BaseDados || !GLR.clientes.length || (!forcar && ticketG && ticketG.mes === mes) || ticketCarregando === mes) return;
    let vinculos = {};
    try { vinculos = JSON.parse(localStorage.getItem('glr_mc_vinculos') || '{}'); } catch (e) {}
    const contas = [];
    for (const c of GLR.clientes.filter(c => GLR.clienteNosTotais(c) && GLR.comissao.modelo(c).modelo === 'ticket'))
      for (const ct of (vinculos[String(c.id)] || []).filter(ct => GLR.contaGeraComissao(ct))) {
        const mkt = BaseDados.mktDe(ct.marketplace);
        if (mkt) contas.push({ mkt, id: String(ct.param_to_use?.shopId || ct.param_to_use?.meliUserId || ct.contaId || ct.external_id) });
      }
    if (!contas.length) { ticketG = { mes, porConta: {} }; return; }
    const P = periodo(mes);
    if (!P.diasDec) return;
    ticketCarregando = mes;
    const req = ++ticketReq;
    const ini = new Date(`${P.de}T00:00:00-03:00`).toISOString(), fim = new Date(new Date(`${P.ate}T00:00:00-03:00`).getTime() + 864e5).toISOString();
    (async () => {
      const porConta = {};
      for (const ct of contas) {
        const lista = porConta[`${ct.mkt}:${ct.id}`] = [];
        for (let off = 0; off < 50000; off += 1000) {
          const { data, error } = await _sb.from('glr_pedidos').select('criado_em,valor_bruto,situacao,status_original').eq('marketplace', ct.mkt).eq('conta_id', ct.id).eq('situacao', 'valido')
            .gte('criado_em', ini).lt('criado_em', fim).order('pedido_id').range(off, off + 999);
          if (error) throw error;
          for (const p of data || []) {
            if (window.GLRStatusPedido && !GLRStatusPedido.valido(p)) continue;
            lista.push({ dia: new Date(new Date(p.criado_em).getTime() - 3 * 3600e3).toISOString().slice(0, 10), valor: p.valor_bruto });
          }
          if (!data || data.length < 1000) break;
          if (off === 49000) throw new Error('Volume acima da cobertura carregada');
        }
      }
      return porConta;
    })().then(porConta => {
      if (ticketReq !== req) return;
      ticketG = { mes, porConta }; ticketCarregando = null;
      if (Router.currentPage === 'gestores' && el.isConnected) montar();
    }).catch(e => { if (ticketReq !== req) return; ticketCarregando = null; console.warn('[Gestores] pedidos da comissão por ticket indisponíveis:', e.message); });
  }

  function baseDoCliente(c) {
    if (!baseG || !window.BaseDados) return null;
    const P = periodo(mesSel);
    const ticket = GLR.comissao.modelo(c).modelo === 'ticket' && ticketG?.mes === mesSel ? ticketG.porConta : null;
    let vinculos = {};
    try { vinculos = JSON.parse(localStorage.getItem('glr_mc_vinculos') || '{}'); } catch (e) {}
    const contas = vinculos[String(c.id)] || [];
    const dadosCom = {contas:0,cobertas:0,pedidos:0,unidades:0,faturamento:0,ticketCompleto:true};
    const vistasCom = new Set();
    const r = { dadosCom, fat: 0, ads: 0, temAds: false, m: [0, 0, 0, 0], contas: contas.length, cobertas: 0, ids: new Set(), comTicket: ticket ? 0 : null };
    for (const ct of contas) {
      const mkt = BaseDados.mktDe(ct.marketplace);
      const id = String(ct.param_to_use?.shopId || ct.param_to_use?.meliUserId || ct.contaId || ct.external_id);
      const chave = mkt ? BaseDados.chave(mkt,id) : null;
      const info = chave ? baseG[chave] : null;
      const chaveCom = chave || `${ct.marketplace}:${id}`;
      const contaCom = GLR.contaGeraComissao(ct) && !vistasCom.has(chaveCom);
      if (contaCom) { vistasCom.add(chaveCom); dadosCom.contas++; }
      if (!info || !BaseDados.cobre(info, P.de)) continue;
      r.cobertas++; r.ids.add(id);
      const t = P.diasDec ? BaseDados.somar(info, P.de, P.ate) : { faturamento: 0, unidades: 0, pedidos: 0, ads: 0 };
      r.fat += t.faturamento;
      if (contaCom) {
        const limite = new Date(P.ate + 'T00:00:00-03:00').getTime() + 864e5;
        if (Date.parse(info.resumoEm) >= limite) dadosCom.cobertas++;
        dadosCom.pedidos += Number(t.pedidos) || 0;
        dadosCom.unidades += GLR.vendasComissao(ct,t.unidades,t.pedidos);
        dadosCom.faturamento += Number(t.faturamento) || 0;
        if (!Array.isArray(ticket?.[chave])) dadosCom.ticketCompleto = false;
      }
      if (GLR.contaGeraComissao(ct)) {
        if (ticket && contaCom) r.comTicket += GLR.comissao.dePedidos(c, (ticket[BaseDados.chave(mkt, id)] || []).filter(p => p.dia >= P.de && p.dia <= P.ate).map(p => p.valor));
      }
      if (BaseDados.cobreAds(info, P.de)) { r.ads += t.ads; r.temAds = true; }
      for (const off of [1, 2, 3]) { const mf = mesFechado(off); if (BaseDados.cobre(info, mf.de)) r.m[off] += BaseDados.somar(info, mf.de, mf.ate).faturamento; }
    }
    return r.cobertas || (contas.length && !dadosCom.contas) ? r : null;
  }

  // Dados de performance de um cliente no mês escolhido (mesSel)
  function perfCliente(c) {
    const P = periodo(mesSel);
    let projecoes = [], dres = [];
    try { projecoes = JSON.parse(localStorage.getItem('glr_projecoes')||'[]'); } catch(e) {}
    try { dres      = JSON.parse(localStorage.getItem('glr_dre')||'[]');       } catch(e) {}

    // A Projeção salva é sempre do mês em andamento: só vale quando ele está escolhido
    const proj  = P.trabalho ? projecoes.find(p => parseInt(p.chave) === c.id) : null;
    const plats = proj?.plataformas || [];
    const dd    = Math.max(parseInt(proj?.diasDecorridos)||1, 1);
    const dm    = Math.max(parseInt(proj?.diasNoMes)||30, 1);
    const calcP = base => base ? (parseFloat(base)/dd)*dm : 0;

    const fatBase  = plats.reduce((s,p)=>s+(parseFloat(p.fatBase)||0),0);
    let adsBase  = plats.reduce((s,p)=>s+(parseFloat(p.adsBase)||0),0);
    let fatProj  = plats.reduce((s,p)=>s+calcP(p.fatBase),0);
    let adsProj  = plats.reduce((s,p)=>s+calcP(p.adsBase),0);
    let pctADS   = fatBase > 0 ? (adsBase/fatBase)*100 : 0;
    let pctADSProj = fatProj > 0 ? (adsProj/fatProj)*100 : 0;

    const dresMes = dres.filter(d =>
      parseInt(d.clienteId)===c.id &&
      d.mes===P.mesIdx && d.ano===P.ano
    );
    const fatReal = dresMes.reduce((s,d)=>s+(parseFloat(d.valores?.faturamento)||0),0);
    const adsReal = dresMes.reduce((s,d)=>s+(parseFloat(d.valores?.ads)||0),0);
    if (!P.trabalho && fatReal > 0) { fatProj = fatReal; adsProj = adsReal; adsBase = adsReal; pctADS = pctADSProj = adsReal / fatReal * 100; }

    // Meses anteriores ao escolhido — busca no DRE primeiro, depois no historico
    function fatOffset(off) {
      const d    = new Date(P.ano, P.mesIdx-off, 1);
      const nome = meses[d.getMonth()]+' '+d.getFullYear();
      // 1) Tenta DRE do mês
      const dreOff = dres.filter(x =>
        parseInt(x.clienteId)===c.id && x.mes===d.getMonth() && x.ano===d.getFullYear()
      );
      if (dreOff.length) return dreOff.reduce((s,x)=>s+(parseFloat(x.valores?.faturamento)||0),0);
      // 2) Tenta historico
      const h = (c.historico||[]).find(x=>x.mes===nome);
      if (h) return parseFloat(h.faturamento)||0;
      return 0;
    }
    let fatM1 = fatOffset(1), fatM2 = fatOffset(2), fatM3 = fatOffset(3);

    // Base automática tem prioridade: mês até ontem (projeção linear) ou o mês fechado inteiro
    const b = baseDoCliente(c);
    let fatMes = null, viaBase = false;
    if (b?.cobertas) {
      viaBase = true; fatMes = b.fat;
      const fator = P.diasDec ? P.diasMes / P.diasDec : 0; // mês fechado: 1 (projeção = realizado)
      fatProj = b.fat * fator;
      if (b.temAds) { adsBase = b.ads; adsProj = b.ads * fator; pctADS = b.fat > 0 ? b.ads / b.fat * 100 : 0; pctADSProj = pctADS; }
      // loja vinculada que a base ainda não cobre no mês (histórico incompleto, token vencido):
      // entra pelo valor salvo na Projeção em vez de contar zero
      for (const p of plats) {
        if (!p.contaId || b.ids.has(String(p.contaId))) continue;
        const f = parseFloat(p.fatBase) || 0, a = parseFloat(p.adsBase) || 0;
        fatMes += f; fatProj += calcP(f); adsProj += calcP(a);
      }
      if (b.temAds) pctADSProj = fatProj > 0 ? adsProj / fatProj * 100 : 0;
      if (b.m[1] > 0) fatM1 = b.m[1]; if (b.m[2] > 0) fatM2 = b.m[2]; if (b.m[3] > 0) fatM3 = b.m[3];
    }

    // Meta do mês escolhido (glr_metas_mes; o mês sem meta própria herda a vigente).
    // Sem meta: no mês em andamento usa a base da Projeção, como antes.
    const metaManual = GLR.metasMes.doMes(mesSel, c.id);
    const metaFinal  = metaManual !== null ? metaManual : fatBase;

    // Mês em andamento: meta e "vs mês anterior" comparam a PROJEÇÃO do mês (não o parcial).
    // Mês fechado: comparam o realizado.
    const fatRef    = viaBase ? fatProj : (fatReal || fatProj);
    const pctMeta   = metaFinal>0 ? (fatRef/metaFinal)*100 : null;
    const faltaMeta = metaFinal>0 ? metaFinal-fatRef : null;
    const compM1    = fatM1>0 && P.diasDec ? ((fatRef-fatM1)/fatM1)*100 : null;
    return { fatBase, metaFinal, adsBase, pctADS, fatProj, adsProj, pctADSProj,
             fatReal: viaBase ? fatMes : fatReal, adsReal, fatM1, fatM2, fatM3, viaBase, semVinculo: !b,
             pctMeta, faltaMeta, compM1,
             categoriaCom: Faixas.apurar(GLR.comissao,c,b && {...b.dadosCom,comTicket:b.comTicket,vinculadas:b.contas,dias:P.diasDec,diasMes:P.diasMes}) };
  }

  function corMeta(pct) {
    if (pct===null) return {bg:'transparent',text:'var(--text-muted)'};
    if (pct>=100)   return {bg:'#10b98120',text:'#10b981'};
    if (pct>=85)    return {bg:'#f59e0b20',text:'#f59e0b'};
    return               {bg:'#ef444420',text:'#ef4444'};
  }
  function corComp(v) {
    if (v===null) return 'var(--text-muted)';
    return v>=0 ? '#10b981' : '#ef4444';
  }

  function mesAbrev(off) {
    const P = periodo(mesSel);
    const d = new Date(P.ano, P.mesIdx-off, 1);
    return meses[d.getMonth()].substring(0,3).toUpperCase();
  }

  function renderTabelaGestor(rows, gid) {
    const clientes = rows.map(r=>r.c);
    if (!clientes.length) return `
      <div style="padding:24px 20px;color:var(--text-muted);font-size:13px;text-align:center;">
        Nenhum cliente atribuído. Vá em <strong>Carteira de Clientes</strong> e selecione este gestor nos cadastros.
      </div>`;

    const resumoCom = Faixas.resumo(rows.map(r=>r.d.categoriaCom));
    const P = periodo(mesSel);
    const tot = {
      metaFinal: rows.reduce((s,r)=>s+r.d.metaFinal,0),
      fatProj:   rows.reduce((s,r)=>s+r.d.fatProj,0),
      fatReal:   rows.reduce((s,r)=>s+r.d.fatReal,0),
      adsProj:   rows.reduce((s,r)=>s+r.d.adsProj,0),
      fatM1:     rows.reduce((s,r)=>s+r.d.fatM1,0),
      fatM2:     rows.reduce((s,r)=>s+r.d.fatM2,0),
      fatM3:     rows.reduce((s,r)=>s+r.d.fatM3,0),
    };
    const totRef = rows.some(r=>r.d.viaBase) ? tot.fatProj : (tot.fatReal||tot.fatProj);
    const totPct = tot.metaFinal>0 ? (totRef/tot.metaFinal)*100 : null;
    const totM1  = tot.fatM1>0 ? ((totRef-tot.fatM1)/tot.fatM1)*100 : null;
    const corTot = corMeta(totPct);

    return `
    <div style="overflow-x:auto;">
    <table style="width:100%;border-collapse:collapse;font-size:12px;min-width:980px;">
      <thead>
        <tr style="background:var(--bg-base);border-bottom:2px solid var(--border);">
          ${['Empresa','Meta do mês','ADS%',P.fechado?'Fechou em':'Projeção',P.fechado?'Faturado no mês':'Fat. até ontem','vs Mês Ant.','Falta p/ Meta','% Meta',P.fechado?'ADS':'ADS Proj.','%ADS',P.fechado?'Comissão GLR':'Comissão GLR (proj.)',mesAbrev(3),mesAbrev(2),mesAbrev(1)]
            .map((h,i)=>`<th style="padding:8px ${i===0?'14px':'8px'};text-align:${i===0?'left':'right'};color:var(--text-muted);font-weight:600;font-size:10px;text-transform:none;letter-spacing:0;white-space:nowrap;">${h}</th>`).join('')}
        </tr>
      </thead>
      <tbody>
        ${rows.map(({c,d},i)=>{
          const cor = corMeta(d.pctMeta);
          return `
          <tr style="background:${i%2===0?'var(--bg-surface)':'var(--bg-card)'};">
            <td style="padding:10px 14px;font-weight:600;border-left:3px solid ${cor.text};cursor:pointer;"
                onclick="Router.navigate('cliente-perfil',{id:${c.id}})">
              ${c.nome} ${badgeCom(d.categoriaCom)}
              <div style="font-size:10px;color:var(--text-muted);font-weight:400;">${GLR.statusLabel?.[c.status]||c.status||''}</div>
            </td>
            <td style="padding:6px 8px;text-align:right;">
              <div style="display:flex;align-items:center;gap:4px;justify-content:flex-end;">
                <span aria-hidden="true" style="font-size:12px;color:var(--text-secondary)">R$</span>
                <input type="text" inputmode="decimal" aria-label="Meta do mês em reais" id="inp-meta-${c.id}"
                  value="${d.metaFinal>0?fmtMeta(d.metaFinal):''}"
                  placeholder="${d.fatBase>0?fmtMeta(d.fatBase):'0,00'}"
                  data-fat-ref="${Math.round((d.viaBase ? d.fatProj : (d.fatReal||d.fatProj))||0)}"
                  data-gestor-id="${gid}"
                  onclick="event.stopPropagation()"
                  oninput="formatarMetaInput(this);previewMeta(${c.id},this.value,this.dataset.fatRef)"
                  onchange="salvarMeta(${c.id},this.value,this.dataset.fatRef,this.dataset.gestorId)"
                  style="width:140px;background:var(--bg-base);border:1px solid var(--border);border-radius:6px;
                         padding:5px 8px;color:var(--text-primary);font-size:12px;text-align:right;outline:none;"
                  onfocus="this.style.borderColor='var(--accent)'" onblur="this.style.borderColor='var(--border)'">
                <button title="Salvar meta" onclick="event.stopPropagation();(function(){var inp=document.getElementById('inp-meta-${c.id}');salvarMeta(${c.id},inp.value,inp.dataset.fatRef,inp.dataset.gestorId);})()"
                  style="background:var(--accent);border:none;border-radius:5px;padding:5px 7px;cursor:pointer;color:white;font-size:11px;flex-shrink:0;">✓</button>
              </div>
            </td>
            <td style="padding:10px 8px;text-align:right;color:${d.pctADS>20?'var(--red)':d.pctADS>15?'var(--yellow)':'var(--text-secondary)'};">${d.pctADS>0?d.pctADS.toFixed(1)+'%':'—'}</td>
            <td style="padding:10px 8px;text-align:right;font-weight:600;color:var(--accent-light);">${d.fatProj>0?fmtR(d.fatProj):'—'}</td>
            <td style="padding:10px 8px;text-align:right;font-weight:${d.fatReal>0?700:400};color:${d.fatReal>0?'var(--text-primary)':'var(--text-muted)'};">${d.fatReal>0?fmtR(d.fatReal):`<span style="font-size:10px;" title="Vincule as contas do cliente na Carteira/Projeção para os números virem da base">${d.viaBase?'R$ 0':'sem conta vinculada'}</span>`}</td>
            <td style="padding:10px 8px;text-align:right;font-weight:600;color:${corComp(d.compM1)};">${d.compM1!==null?fmtPct(d.compM1):'—'}</td>
            <td id="cell-falta-${c.id}" style="padding:10px 8px;text-align:right;color:${d.faltaMeta!==null?(d.faltaMeta<=0?'var(--green)':'#f97316'):'var(--text-muted)'};">${d.faltaMeta!==null?(d.faltaMeta<=0?'✅ Batida':fmtR(d.faltaMeta)):'—'}</td>
            <td id="cell-pct-${c.id}" style="padding:10px 8px;text-align:center;">${d.pctMeta!==null?`<span style="background:${cor.bg};color:${cor.text};font-weight:700;padding:2px 9px;border-radius:99px;font-size:11px;">${d.pctMeta.toFixed(1)}%</span>`:'<span style="color:var(--text-muted)">—</span>'}</td>
            <td style="padding:10px 8px;text-align:right;color:var(--text-secondary);">${d.adsProj>0?fmtR(d.adsProj):'—'}</td>
            <td style="padding:10px 8px;text-align:right;color:${d.pctADSProj>20?'var(--red)':d.pctADSProj>15?'var(--yellow)':'var(--text-secondary)'};">${d.pctADSProj>0?d.pctADSProj.toFixed(1)+'%':'—'}</td>
            <td style="padding:10px 8px;text-align:right;color:var(--green);font-weight:600;">${d.categoriaCom.valor == null ? '—' : moedaCom.format(d.categoriaCom.valor)}</td>
            <td style="padding:10px 8px;text-align:right;color:var(--text-muted);font-size:11px;">${d.fatM3>0?fmtR(d.fatM3):'—'}</td>
            <td style="padding:10px 8px;text-align:right;color:var(--text-muted);font-size:11px;">${d.fatM2>0?fmtR(d.fatM2):'—'}</td>
            <td style="padding:10px 8px;text-align:right;color:var(--text-muted);font-size:11px;">${d.fatM1>0?fmtR(d.fatM1):'—'}</td>
          </tr>`;
        }).join('')}
      </tbody>
      <tfoot>
        <tr style="background:var(--bg-subtle);font-weight:700;border-top:2px solid var(--border);">
          <td style="padding:10px 14px;">Total · ${clientes.length} cliente${clientes.length!==1?'s':''}</td>
          <td style="padding:10px 8px;text-align:right;">${tot.metaFinal>0?fmtR(tot.metaFinal):'—'}</td>
          <td style="padding:10px 8px;text-align:right;">${tot.fatProj>0&&tot.adsProj>0?((tot.adsProj/tot.fatProj)*100).toFixed(1)+'%':'—'}</td>
          <td style="padding:10px 8px;text-align:right;color:var(--accent-light);">${tot.fatProj>0?fmtR(tot.fatProj):'—'}</td>
          <td style="padding:10px 8px;text-align:right;">${tot.fatReal>0?fmtR(tot.fatReal):'—'}</td>
          <td style="padding:10px 8px;text-align:right;color:${corComp(totM1)};">${totM1!==null?fmtPct(totM1):'—'}</td>
          <td></td>
          <td style="padding:10px 8px;text-align:center;">${totPct!==null?`<span style="background:${corTot.bg};color:${corTot.text};font-weight:700;padding:2px 9px;border-radius:99px;font-size:11px;">${totPct.toFixed(1)}%</span>`:'—'}</td>
          <td style="padding:10px 8px;text-align:right;">${tot.adsProj>0?fmtR(tot.adsProj):'—'}</td>
          <td></td>
          <td style="padding:10px 8px;text-align:right;color:var(--green);">${moedaCom.format(resumoCom.total)}${resumoCom.semBase ? ' (parcial)' : ''}</td>
          <td style="padding:10px 8px;text-align:right;font-size:11px;">${tot.fatM3>0?fmtR(tot.fatM3):'—'}</td>
          <td style="padding:10px 8px;text-align:right;font-size:11px;">${tot.fatM2>0?fmtR(tot.fatM2):'—'}</td>
          <td style="padding:10px 8px;text-align:right;font-size:11px;">${tot.fatM1>0?fmtR(tot.fatM1):'—'}</td>
        </tr>
      </tfoot>
    </table>
    </div>
    <div style="padding:8px 16px 10px;border-top:1px solid var(--border);display:flex;gap:16px;flex-wrap:wrap;font-size:11px;color:var(--text-muted);">
      <span style="display:flex;align-items:center;gap:5px;"><span style="width:8px;height:8px;background:var(--green);border-radius:2px;"></span>Batendo meta ≥100%</span>
      <span style="display:flex;align-items:center;gap:5px;"><span style="width:8px;height:8px;background:var(--yellow);border-radius:2px;"></span>Quase lá 85–99%</span>
      <span style="display:flex;align-items:center;gap:5px;"><span style="width:8px;height:8px;background:var(--red);border-radius:2px;"></span>Abaixo &lt;85%</span>
      <span style="margin-left:auto;">Clique no cliente para abrir o perfil →</span>
    </div>`;
  }

  const etiquetaCom = item => item.motivo === 'sem-comissao' ? 'Sem comissão' : 'Sem base';
  function badgeCom(item) {
    const f = Faixas.faixa(item.valor);
    return f ? `<span class="gcom-faixa gcom-${f}" title="Faixa ${f} pela comissão GLR">Faixa ${f}</span>`
      : `<span class="gcom-mudo">${etiquetaCom(item)}</span>`;
  }
  const textoFaixas = 'D até R$ 1.000 · C de R$ 1.000,01 a R$ 2.500 · B de R$ 2.500,01 a R$ 4.000 · A acima de R$ 4.000';
  const origemCom = x => x.motivo === 'contrato' ? 'Contrato fixo cadastrado' : x.motivo === 'base' ? 'Modelo cadastrado e vendas cobertas' : etiquetaCom(x);
  function carteiraCom() {
    return GLR.clientes.filter(c => GLR.clienteNosTotais(c)).map(c => {
      const g = GLR.gestores.find(x => clienteDoGestor(c,x));
      const d = perfCliente(c);
      return { c, g, d, ...d.categoriaCom };
    });
  }
  function tabelaCom(rows, mostrarGestor) {
    return `<div class="gcom-scroll"><table class="gcom-tabela">
      <thead><tr><th>Cliente</th>${mostrarGestor ? '<th>Gestor atual</th>' : ''}<th>Faixa</th><th>Comissão GLR</th><th>Base</th></tr></thead>
      <tbody>${rows.length ? rows.map(x => `<tr><td>${hCom(x.c.nome)}</td>${mostrarGestor ? `<td>${hCom(x.g?.nome || 'Sem gestor')}</td>` : ''}<td>${badgeCom(x)}</td><td>${x.valor == null ? '—' : moedaCom.format(x.valor)}</td><td>${origemCom(x)}</td></tr>`).join('') :
        `<tr><td colspan="${mostrarGestor ? 5 : 4}">Nenhum cliente nesta seleção.</td></tr>`}</tbody></table></div>`;
  }
  const pctCom = new Intl.NumberFormat('pt-BR',{style:'percent',maximumFractionDigits:2});
  function distribuicaoCom(r, porGestor = false) {
    const base = porGestor ? 'da comissão apurada do gestor' : 'da comissão total apurada da GLR';
    return `<ul class="gcom-distribuicao" aria-label="Comissão e clientes por faixa">
      ${r.distribuicao.map(x => `<li class="gcom-grupo" data-faixa="${x.letra}">
        <div class="gcom-grupo-top"><span class="gcom-faixa gcom-${x.letra}">Faixa ${x.letra}</span><span>${x.clientes} ${x.clientes === 1 ? 'cliente' : 'clientes'}</span></div>
        <strong>${moedaCom.format(x.valor)}</strong>
        <small>${x.participacao == null ? 'Sem total para calcular o percentual' : `${pctCom.format(x.participacao)} ${base}`}</small>
      </li>`).join('')}
    </ul>`;
  }
  function painelCom(rows) {
    const r = Faixas.resumo(rows), filtradas = rows.filter(x => !faixaSelecionada || (Faixas.faixa(x.valor) || 'sem') === faixaSelecionada);
    const P = periodo(mesSel);
    const gestores = GLR.gestores.map((g,i) => ({g,i,sub:Faixas.resumo(rows.filter(x => x.g === g))}));
    return `<section class="card gcom-painel" aria-labelledby="gest-com-titulo">
      <div class="gcom-top"><div><h2 id="gest-com-titulo">Comissões da carteira GLR</h2>
      <p>${P.fechado ? 'Mês fechado: comissão calculada com as vendas do período.' : 'Mês aberto: comissão projetada com os dias já fechados.'} Usa o contrato cadastrado hoje. Não indica recebimento.</p></div>
      <label>Filtrar faixa <select id="gest-com-filtro" class="form-select" onchange="_gestFaixa(this.value)">
      ${[['','Todas'],['A','A'],['B','B'],['C','C'],['D','D'],['sem','Sem classificação']].map(([v,t])=>`<option value="${v}"${faixaSelecionada === v ? ' selected' : ''}>${t}</option>`).join('')}</select></label></div>
      <p>${textoFaixas}</p>
      <div class="gcom-resumo"><strong>${r.semBase ? 'Total parcial' : 'Total classificado'}: ${moedaCom.format(r.total)}</strong>
      ${r.semBase ? `<span>${r.semBase} sem base completa</span>` : ''}${r.semComissao ? `<span>${r.semComissao} sem comissão cadastrada</span>` : ''}</div>
      ${distribuicaoCom(r)}
      <details class="gcom-detalhes"${faixaSelecionada ? ' open' : ''}><summary>Ver classificação dos clientes (${filtradas.length})</summary>${tabelaCom(filtradas,true)}</details>
      <h3>Demonstrativo por gestor</h3>
      <div class="gcom-notas">${gestores.length ? gestores.map(({g,i,sub}) => `<button type="button" class="btn btn-secondary" onclick="_gestNota(${i})">${hCom(g.nome)} · ${moedaCom.format(sub.total)}${sub.semBase?' (parcial)':''}</button>`).join('') : '<span>Nenhum gestor cadastrado.</span>'}</div>
    </section>`;
  }
  function demonstrativoCom(rows) {
    const g = GLR.gestores[gestorNota];
    if (gestorNota == null || !g) return '';
    const sub = rows.filter(x => x.g === g), r = Faixas.resumo(sub), P = periodo(mesSel);
    return `<section id="gest-nota" class="card gcom-painel" aria-labelledby="gest-nota-titulo">
      <div class="gcom-top"><div><h2 id="gest-nota-titulo">Demonstrativo de comissão GLR</h2>
      <p>${hCom(g.nome)} · ${meses[P.mesIdx]} de ${P.ano} · ${P.fechado ? 'Mês fechado' : 'Projeção'} · Carteira atual do gestor</p></div>
      <div class="gcom-notas gcom-nao-imprimir"><button class="btn btn-secondary" onclick="window.print()">Imprimir / salvar PDF</button><button class="btn btn-ghost" onclick="_gestNota(null)">Fechar</button></div></div>
      <div class="gcom-resumo"><strong>${r.semBase ? 'Total parcial' : 'Total classificado'}: ${moedaCom.format(r.total)}</strong><span>${sub.length} cliente(s)</span>
      ${r.semBase ? `<span>${r.semBase} sem base completa</span>` : ''}</div>
      ${distribuicaoCom(r,true)}
      ${tabelaCom(sub,false)}
      <p>Receita de comissão da GLR gerada pela carteira. Não é pagamento ao gestor, recibo ou nota fiscal.</p>
    </section>`;
  }
  window._gestFaixa = v => { if (['','A','B','C','D','sem'].includes(v)) { faixaSelecionada = v; montar(); el.querySelector('#gest-com-filtro')?.focus(); } };
  window._gestNota = i => { gestorNota = i; montar(); if (i != null) el.querySelector('#gest-nota')?.scrollIntoView({block:'start'}); };

  // Últimos 12 meses até o mês atual (o mais recente primeiro)
  function opcoesMes() {
    const out = [];
    for (let i = 0; i < 12; i++) out.push(GLR.metasMes.mesDe(new Date(hoje.getFullYear(), hoje.getMonth() - i, 1)));
    return out;
  }
  function legendaPeriodo() {
    const P = periodo(mesSel);
    if (!P.diasDec) return 'Mês ainda sem dia fechado — números a partir de amanhã';
    if (P.fechado) return 'Mês fechado · comissão e meta pelo realizado do mês';
    return `Até ontem (${P.diasDec} de ${P.diasMes} dias) · comissão e meta pela projeção do mês`;
  }
  window._gestMes = m => { if (/^\d{4}-\d\d$/.test(m)) { mesSel = m; montar(); carregarTicket(m); } };

  // ── Render principal ───────────────────────────────────────────
  function montar() {
  const carteira = carteiraCom();
  el.innerHTML = `<div class="page gcom-page">

    <!-- Header -->
    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:24px;flex-wrap:wrap;gap:12px;">
      <div>
        <div class="section-title" style="font-size:20px;">Gestores — Performance ${meses[periodo(mesSel).mesIdx]} ${periodo(mesSel).ano}</div>
        <div class="section-subtitle">${GLR.gestores.length} gestor${GLR.gestores.length!==1?'es':''} cadastrado${GLR.gestores.length!==1?'s':''} · ${legendaPeriodo()}</div>
      </div>
      <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;">
        <label style="display:flex;align-items:center;gap:6px;font-size:12px;color:var(--text-secondary);">Mês
          <select id="gest-mes" aria-label="Mês da comissão e das metas" onchange="_gestMes(this.value)"
            style="background:var(--bg-card);border:1px solid var(--border);border-radius:8px;padding:7px 10px;color:var(--text-primary);font-size:13px;">
            ${opcoesMes().map(m=>`<option value="${m}"${m===mesSel?' selected':''}>${meses[+m.slice(5)-1]} ${m.slice(0,4)}</option>`).join('')}
          </select>
        </label>
        <button class="btn" style="background:var(--bg-card);border:1px solid var(--border);" onclick="window.print()">
          <svg width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><polyline points="6 9 6 2 18 2 18 9"/><path d="M6 18H4a2 2 0 01-2-2v-5a2 2 0 012-2h16a2 2 0 012 2v5a2 2 0 01-2 2h-2"/><rect x="6" y="14" width="12" height="8"/></svg>
          Imprimir
        </button>
        <button class="btn btn-primary" onclick="abrirModalGestor()">
          <svg width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>
          Novo Gestor
        </button>
      </div>
    </div>

    ${painelCom(carteira)}
    ${demonstrativoCom(carteira)}

    ${!GLR.gestores.length ? `
    <div style="text-align:center;padding:80px 24px;color:var(--text-muted);">
      <div style="font-size:40px;margin-bottom:12px;">👤</div>
      <div style="font-size:16px;font-weight:700;margin-bottom:8px;">Nenhum gestor cadastrado</div>
      <div style="font-size:13px;margin-bottom:20px;">Cadastre gestores para visualizar a performance da equipe.</div>
      <button class="btn btn-primary" onclick="abrirModalGestor()">+ Cadastrar primeiro gestor</button>
    </div>` : `

    <!-- Um bloco por gestor -->
    ${GLR.gestores.map(g => {
      const rows    = carteira.filter(x => x.g === g);
      const cli     = rows.map(r => r.c);
      const totRef  = rows.reduce((s,r)=>s+(r.d.viaBase ? r.d.fatProj : (r.d.fatReal||r.d.fatProj)),0);
      const totMeta = rows.reduce((s,r)=>s+r.d.metaFinal,0); // usa metaFinal (manual ou fatBase)
      const recGestor = Faixas.resumo(rows);
      const totPct  = totMeta>0?(totRef/totMeta)*100:null;
      const corTot  = corMeta(totPct);
      const gid     = g.id || GLR.gestores.indexOf(g); // id estável para IDs de DOM
      return `
      <div class="card" style="padding:0;overflow:hidden;margin-bottom:24px;" data-gestor-id="${gid}">

        <!-- Header do gestor -->
        <div style="padding:16px 20px;background:var(--bg-subtle);border-bottom:1px solid var(--border);display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:12px;">
          <div style="display:flex;align-items:center;gap:14px;">
            <div style="width:48px;height:48px;border-radius:50%;background:${g.cor||'#4f46e5'}30;border:2px solid ${g.cor||'#4f46e5'}60;display:flex;align-items:center;justify-content:center;font-weight:700;color:${g.cor||'var(--accent)'};font-size:16px;">${iniciais(g.nome)}</div>
            <div>
              <div style="font-size:17px;font-weight:700;color:var(--text-primary);">${g.nome}</div>
              <div style="font-size:12px;color:var(--text-muted);">${g.cargo||'Gestor de Contas'} · ${cli.length} cliente${cli.length!==1?'s':''}</div>
            </div>
          </div>
          <div style="display:flex;align-items:center;gap:20px;flex-wrap:wrap;">
            <div style="text-align:center;">
              <div style="font-size:10px;color:var(--text-muted);margin-bottom:2px;">META</div>
              <div id="hdr-meta-${gid}" style="font-size:14px;font-weight:700;color:var(--text-primary);">${totMeta>0?fmtR(totMeta):'—'}</div>
            </div>
            ${totRef>0?`<div style="text-align:center;"><div style="font-size:10px;color:var(--text-muted);margin-bottom:2px;">${periodo(mesSel).fechado?'REALIZADO':'PROJEÇÃO'}</div><div style="font-size:14px;font-weight:700;color:var(--accent-light);">${fmtR(totRef)}</div></div>`:''}
            <div style="text-align:center;">
              <div style="font-size:10px;color:var(--text-muted);margin-bottom:2px;">% META</div>
              <div id="hdr-pct-${gid}" style="font-size:18px;font-weight:700;color:${totPct!==null?corTot.text:'var(--text-muted)'};">${totPct!==null?totPct.toFixed(0)+'%':'—'}</div>
            </div>
            ${cli.length?`<div style="text-align:center;"><div style="font-size:10px;color:var(--text-muted);margin-bottom:2px;">COMISSÃO GLR ${recGestor.semBase ? '(PARCIAL)' : ''}</div><div style="font-size:14px;font-weight:700;color:var(--green);">${moedaCom.format(recGestor.total)}</div></div>`:''}
            <div style="display:flex;align-items:center;gap:6px;margin-left:8px;">
              ${g.loginCriado ? `<span title="Login criado em ${g.loginCriadoEm ? new Date(g.loginCriadoEm).toLocaleDateString('pt-BR') : ''}" style="font-size:10px;background:rgba(16,185,129,0.2);color:var(--green);padding:3px 8px;border-radius:99px;font-weight:700;">✅ Login criado</span>` : ''}
              <button class="btn btn-ghost btn-sm" style="color:var(--text-secondary);border:1px solid var(--border);" onclick="abrirModalLoginGestor(${GLR.gestores.indexOf(g)})">${g.loginCriado ? 'Acesso' : 'Criar Login'}</button>
              <button class="btn btn-ghost btn-sm" style="color:var(--text-secondary);border:1px solid var(--border);" onclick="editarGestor(${GLR.gestores.indexOf(g)})">Editar</button>
              <button class="btn btn-ghost btn-sm" style="color:var(--red);border:1px solid rgba(248,113,113,0.3);" onclick="removerGestor(${GLR.gestores.indexOf(g)})">🗑️</button>
            </div>
          </div>
        </div>

        <!-- Tabela de performance -->
        ${renderTabelaGestor(rows, gid)}
      </div>`;
    }).join('')}
    `}

    <style>
      .gcom-painel{margin-bottom:20px;padding:16px}
      .gcom-painel h2,.gcom-painel h3{margin:0;font-size:16px}
      .gcom-painel h3{margin:16px 0 8px;font-size:14px}
      .gcom-painel p,.gcom-mudo{color:var(--text-muted);font-size:12px;margin:6px 0}
      .gcom-top,.gcom-resumo,.gcom-notas{display:flex;align-items:center;gap:8px 14px;flex-wrap:wrap}
      .gcom-top{justify-content:space-between}.gcom-top label{display:flex;align-items:center;gap:8px;font-size:12px}
      .gcom-top select{width:auto}
      .gcom-resumo{margin:12px 0;font-size:12px}
      .gcom-distribuicao{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,190px),1fr));gap:8px;list-style:none;padding:0;margin:0 0 12px}
      .gcom-grupo{display:grid;gap:5px;min-width:0;border:1px solid var(--border);border-radius:10px;padding:10px 12px;break-inside:avoid}
      .gcom-grupo-top{display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:12px}
      .gcom-grupo>strong{font-size:17px;font-variant-numeric:tabular-nums}
      .gcom-grupo>small{color:var(--text-muted);font-size:11px}
      .gcom-faixa{display:inline-flex;white-space:nowrap;border-radius:99px;padding:2px 8px;font-weight:700;font-size:11px;color:var(--text-primary);background:var(--bg-hover);border:1px solid var(--border)}
      .gcom-A{background:color-mix(in srgb,var(--green) 20%,var(--bg-card))}
      .gcom-B{background:color-mix(in srgb,var(--accent) 18%,var(--bg-card))}
      .gcom-C{background:color-mix(in srgb,var(--yellow) 20%,var(--bg-card))}
      .gcom-detalhes summary{cursor:pointer;font-size:13px;font-weight:600}
      .gcom-scroll{overflow:auto}
      .gcom-tabela{width:100%;border-collapse:collapse;font-size:12px;margin-top:8px}
      .gcom-tabela th,.gcom-tabela td{text-align:left;padding:8px;border-bottom:1px solid var(--border)}
      .gcom-tabela td:nth-last-child(2){white-space:nowrap;font-variant-numeric:tabular-nums}
      @media print {
        .gcom-page:has(#gest-nota)>:not(#gest-nota), .gcom-nao-imprimir{display:none!important}
        #gest-nota{color:#000!important;background:#fff!important;box-shadow:none!important}
        #gest-nota *{color:#000!important}
        #gest-nota .gcom-scroll{overflow:visible}
        #gest-nota tr{break-inside:avoid}

        #sidebar,#header{display:none!important;}
        #main{margin-left:0!important;}
        #page-content{padding:0!important;}
        .page>div:first-child{display:none!important;}
      }
    </style>
  </div>`;
  }
  montar();
  // Base automática: carrega e redesenha; atualiza sozinha quando a base sincroniza
  if (window.BaseDados) {
    const recarregar = forcar => BaseDados.carregar(forcar).then(b => { baseG = b; if (Router.currentPage === 'gestores' && el.isConnected) montar(); carregarTicket(mesSel, forcar); }).catch(e => console.warn('[Gestores] base indisponível:', e.message));
    recarregar(false);
    const aoAtualizar = () => { if (!el.isConnected || Router.currentPage !== 'gestores') { window.removeEventListener('glr-base-atualizada', aoAtualizar); return; } recarregar(true); };
    window.addEventListener('glr-base-atualizada', aoAtualizar);
    BaseDados.iniciarTempoReal();
  }

  // ── Salvar meta manual por cliente ──────────────────────────
  // Atualiza as células visuais sem re-renderizar a página
  function atualizarCelulasMeta(clienteId, meta, fatRef) {
    const falta    = meta > 0 ? meta - fatRef : null;
    const pct      = meta > 0 && fatRef >= 0 ? (fatRef / meta) * 100 : null;
    const faltaEl  = document.getElementById(`cell-falta-${clienteId}`);
    const pctEl    = document.getElementById(`cell-pct-${clienteId}`);
    if (faltaEl) {
      if (falta === null) {
        faltaEl.style.color = 'var(--text-muted)';
        faltaEl.textContent = '—';
      } else if (falta <= 0) {
        faltaEl.style.color = '#10b981';
        faltaEl.textContent = '✅ Batida';
      } else {
        faltaEl.style.color = '#f97316';
        faltaEl.textContent = fmtR(falta);
      }
    }
    if (pctEl) {
      if (pct === null) {
        pctEl.innerHTML = '<span style="color:var(--text-muted)">—</span>';
      } else {
        const cor = corMeta(pct);
        pctEl.innerHTML = `<span style="background:${cor.bg};color:${cor.text};font-weight:700;padding:2px 9px;border-radius:99px;font-size:11px;">${pct.toFixed(1)}%</span>`;
      }
    }
  }

  // Preview ao digitar (antes de salvar)
  window.previewMeta = (clienteId, valor, fatRefStr) => {
    const meta   = lerMeta(valor) || 0;
    const fatRef = parseFloat(fatRefStr) || 0;
    atualizarCelulasMeta(clienteId, meta, fatRef);
  };

  window.salvarMeta = (clienteId, valor, fatRefStr, gestorId) => {
    const v      = lerMeta(valor);
    if (!Number.isFinite(v)) return;
    const fatRef = parseFloat(fatRefStr) || 0;
    // Meta do mês escolhido; no mês atual ela também vira a meta vigente (glr_metas)
    GLR.metasMes.salvar(mesSel, clienteId, v, hoje);

    // Atualiza células visuais da linha
    atualizarCelulasMeta(clienteId, v > 0 ? v : 0, fatRef);

    // Recalcula e atualiza cabeçalho do gestor
    if (gestorId !== undefined && gestorId !== null) {
      // Soma todos os inputs de meta do bloco deste gestor
      const blocoEl = document.querySelector(`[data-gestor-id="${gestorId}"]`);
      if (blocoEl) {
        let totalMeta = 0;
        let totalRef  = 0;
        blocoEl.querySelectorAll('input[data-gestor-id]').forEach(inp => {
          const metaVal = lerMeta(inp.value) || 0;
          const refVal  = parseFloat(inp.dataset.fatRef) || 0;
          totalMeta += metaVal;
          totalRef  += refVal;
        });
        const pct = totalMeta > 0 ? (totalRef / totalMeta) * 100 : null;
        const hdrMeta = document.getElementById(`hdr-meta-${gestorId}`);
        const hdrPct  = document.getElementById(`hdr-pct-${gestorId}`);
        if (hdrMeta) hdrMeta.textContent = totalMeta > 0 ? fmtR(totalMeta) : '—';
        if (hdrPct) {
          const cor = corMeta(pct);
          hdrPct.textContent = pct !== null ? pct.toFixed(0) + '%' : '—';
          hdrPct.style.color = pct !== null ? cor.text : 'var(--text-muted)';
        }
      }
    }

    // Feedback visual no botão ✓
    const inp = document.getElementById(`inp-meta-${clienteId}`);
    if (inp) {
      inp.value = v > 0 ? fmtMeta(v) : '';
      const btn = inp.nextElementSibling;
      if (btn) {
        btn.textContent = '✓ Salvo';
        btn.style.background = '#10b981';
        setTimeout(() => { btn.textContent = '✓'; btn.style.background = 'var(--accent)'; }, 1500);
      }
    }
  };

  // ── Modal novo/editar gestor ─────────────────────────────────
  window.abrirModalGestor = (idx=null) => {
    const g = idx!==null ? GLR.gestores[idx] : null;
    const corAtual = g?.cor || cores[GLR.gestores.length % cores.length];
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML = `<div class="modal">
      <div class="modal-header">
        <div class="modal-title">${g?'Editar Gestor':'Novo Gestor'}</div>
        <button class="btn btn-ghost btn-sm" onclick="this.closest('.modal-overlay').remove()">✕</button>
      </div>
      <div style="display:flex;justify-content:center;margin-bottom:20px;">
        <div id="avatar-preview" style="width:64px;height:64px;border-radius:50%;background:${corAtual}20;border:3px solid ${corAtual}60;display:flex;align-items:center;justify-content:center;font-size:22px;font-weight:650;letter-spacing:-0.02em;color:${corAtual};">
          ${g?iniciais(g.nome):'?'}
        </div>
      </div>
      <div class="form-group"><label class="form-label">Nome Completo *</label>
        <input class="form-input" id="g-nome" placeholder="Ex: Ana Souza" value="${g?.nome||''}" oninput="atualizarAvatar(this.value)">
      </div>
      <div class="form-group"><label class="form-label">Cargo</label>
        <input class="form-input" id="g-cargo" list="g-cargos" placeholder="Escolha ou escreva" title="O cargo define o menu que a pessoa vê" value="${g?.cargo||''}"><datalist id="g-cargos">${['Dono','Gestor Operacional','Gestor Técnico','Criador de Anúncios','Comercial e CS'].map(x=>`<option value="${x}">`).join('')}</datalist>
      </div>
      <div class="grid-2" style="gap:12px;">
        <div class="form-group"><label class="form-label">E-mail</label>
          <input class="form-input" id="g-email" type="email" placeholder="nome@glr.com.br" value="${g?.email||''}">
        </div>
        <div class="form-group"><label class="form-label">Telefone</label>
          <input class="form-input" id="g-telefone" placeholder="(11) 99999-9999" value="${g?.telefone||''}">
        </div>
      </div>
      <div class="form-group"><label class="form-label">Cor de identificação</label>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          ${cores.map(c=>`<div onclick="selecionarCor('${c}')" data-cor="${c}" role="button" tabindex="0" aria-label="Cor ${c}" aria-pressed="${c===corAtual}"
            style="width:28px;height:28px;border-radius:50%;background:${c};cursor:pointer;transition:all .15s;
            border:3px solid ${c===corAtual?'white':'transparent'};box-shadow:${c===corAtual?`0 0 0 2px ${c}`:'none'};"></div>`).join('')}
        </div>
        <input type="hidden" id="g-cor" value="${corAtual}">
      </div>
      <div style="display:flex;gap:10px;justify-content:flex-end;margin-top:8px;">
        <button class="btn btn-secondary" onclick="this.closest('.modal-overlay').remove()">Cancelar</button>
        <button class="btn btn-primary" onclick="salvarGestor(${idx})">${g?'Salvar alterações':'Cadastrar Gestor'}</button>
      </div>
    </div>`;
    document.body.appendChild(overlay);
    overlay.addEventListener('click', e=>{ if(e.target===overlay) overlay.remove(); });
  };

  window.atualizarAvatar = nome => {
    const el = document.getElementById('avatar-preview');
    if (!el) return;
    el.textContent = nome.trim().split(/\s+/).slice(0,2).map(p=>p[0]?.toUpperCase()||'').join('')||'?';
  };

  window.selecionarCor = cor => {
    document.getElementById('g-cor').value = cor;
    document.querySelectorAll('[data-cor]').forEach(el => {
      const c = el.dataset.cor;
      el.style.border     = `3px solid ${c===cor?'white':'transparent'}`;
      el.style.boxShadow  = c===cor?`0 0 0 2px ${c}`:'none';
      el.setAttribute('aria-pressed', String(c===cor));
    });
    const p = document.getElementById('avatar-preview');
    if (p) { p.style.background=cor+'20'; p.style.borderColor=cor+'60'; p.style.color=cor; }
  };

  window.salvarGestor = idx => {
    const nome = document.getElementById('g-nome').value.trim();
    if (!nome) { GLR.avisar('Informe o nome do gestor.', 'info'); return; }
    const gestor = {
      id:       idx!==null ? GLR.gestores[idx].id : GLR.nextId(GLR.gestores),
      nome,
      cargo:    document.getElementById('g-cargo').value.trim(),
      email:    document.getElementById('g-email').value.trim(),
      telefone: document.getElementById('g-telefone').value.trim(),
      cor:      document.getElementById('g-cor').value,
      avatar:   iniciais(nome),
    };
    if (idx!==null) GLR.gestores[idx] = gestor;
    else GLR.gestores.push(gestor);
    salvarGestores();
    document.querySelector('.modal-overlay')?.remove();
    Router.navigate('gestores');
  };

  window.editarGestor  = idx => abrirModalGestor(idx);
  window.removerGestor = async idx => {
    const g   = GLR.gestores[idx];
    const cli = GLR.clientes.filter(c => clienteDoGestor(c, g)).length; // também protege os vínculos dos inativos
    const msg = cli>0 ? `"${g.nome}" possui ${cli} cliente(s). Remover mesmo assim?` : `Remover "${g.nome}"?`;
    if (!(await GLR.confirmar(msg, { perigo: true, ok: 'Remover' }))) return;
    GLR.gestores.splice(idx,1);
    salvarGestores();
    Router.navigate('gestores');
  };

  // ── Login individual por gestor ───────────────────────────────
  // Mesmo padrão já usado no Portal do Cliente (_sb.auth.signUp direto).
  // IMPORTANTE: hoje o sistema só tem dois níveis — cliente do portal (email
  // cadastrado em Portal Clientes) ou admin completo (qualquer outro login).
  // Não existe um papel "gestor" com acesso restrito — criar login aqui dá ao
  // gestor o MESMO acesso total que a conta admin atual tem. É só pra sair de
  // uma senha única compartilhada pra logins individuais.
  window.abrirModalLoginGestor = idx => {
    const g = GLR.gestores[idx];
    const overlay = document.createElement('div');
    overlay.id = 'login-gestor-modal';
    overlay.className = 'modal-overlay';
    overlay.innerHTML = `<div class="modal">
      <div class="modal-header">
        <div class="modal-title">Login de ${g.nome}</div>
        <button class="btn btn-ghost btn-sm" onclick="this.closest('.modal-overlay').remove()">✕</button>
      </div>
      <div style="background:rgba(99,102,241,0.08);border:1px solid rgba(99,102,241,0.25);border-radius:8px;padding:10px 12px;margin-bottom:18px;font-size:12px;color:var(--text-secondary);line-height:1.5;">
        ⚠️ Esse login dá acesso <strong>completo</strong> ao sistema (igual ao acesso do admin) — hoje não existe um nível de permissão restrito só pra gestores.
      </div>
      <div class="form-group"><label class="form-label">E-mail de acesso</label>
        <input class="form-input" id="lg-email" type="email" placeholder="nome@glr.com.br" value="${g.loginEmail || g.email || ''}">
      </div>
      <div class="form-group"><label class="form-label">Senha ${g.loginCriado ? '(deixe em branco pra não alterar)' : ''}</label>
        <input class="form-input" id="lg-senha" type="password" placeholder="Mínimo 8 caracteres">
      </div>
      <div id="lg-msg" style="margin-bottom:12px;font-size:12px;text-align:center;"></div>
      <div style="display:flex;gap:10px;justify-content:flex-end;">
        <button class="btn btn-secondary" onclick="this.closest('.modal-overlay').remove()">Cancelar</button>
        <button class="btn btn-primary" id="lg-btn-salvar" onclick="_criarLoginGestor(${idx})">${g.loginCriado ? 'Atualizar' : 'Criar Login'}</button>
      </div>
    </div>`;
    document.body.appendChild(overlay);
    overlay.addEventListener('click', e=>{ if(e.target===overlay) overlay.remove(); });
    setTimeout(() => document.getElementById('lg-email')?.focus(), 50);
  };

  window._criarLoginGestor = async idx => {
    const g     = GLR.gestores[idx];
    const msg   = document.getElementById('lg-msg');
    const btn   = document.getElementById('lg-btn-salvar');
    // Remove espaços comuns e também caracteres invisíveis (zero-width space, NBSP,
    // BOM) que às vezes vêm de copiar/colar e o GoTrue rejeita com uma mensagem
    // genérica "invalid format" sem indicar o motivo real.
    const emailBruto = document.getElementById('lg-email')?.value || '';
    const email = emailBruto.trim().replace(/[​-‍﻿ ]/g, '');
    const senha = document.getElementById('lg-senha')?.value;
    const regexEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

    if (!email) { msg.textContent = '⚠️ Informe o e-mail.'; msg.style.color = '#dc2626'; return; }
    if (!regexEmail.test(email)) {
      msg.textContent = `⚠️ E-mail parece inválido: "${email}" (${email.length} caracteres). Apague o campo e digite de novo sem colar de outro lugar.`;
      msg.style.color = '#dc2626';
      return;
    }
    if (!g.loginCriado && !senha) { msg.textContent = '⚠️ Informe a senha pra criar o login.'; msg.style.color = '#dc2626'; return; }
    if (senha && senha.length < 8) { msg.textContent = '⚠️ Senha deve ter no mínimo 8 caracteres.'; msg.style.color = '#dc2626'; return; }

    if (btn) { btn.disabled = true; btn.textContent = 'Salvando...'; }
    msg.textContent = 'Criando usuário...';
    msg.style.color = 'var(--text-secondary)';

    try {
      {
        // pelo servidor: login já confirmado + cadastro na equipe (glr_staff), sem o qual o
        // sistema recusa a entrada; se já existir, troca a senha (se informada) e libera
        const { data: sess } = await _sb.auth.getSession();
        const resp = await fetch('/api/mcp', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sess?.session?.access_token || ''}` }, body: JSON.stringify({ action: 'glr_login_portal', params: { tipo: 'equipe', email, senha: senha || undefined } }) });
        const jr = await resp.json().catch(() => ({}));
        const error = !resp.ok || jr.error ? { message: jr.error || `HTTP ${resp.status}` } : null;
        if (error) {
          msg.textContent = '❌ Erro ao criar usuário: ' + error.message;
          msg.style.color = '#dc2626';
          if (btn) { btn.disabled = false; btn.textContent = g.loginCriado ? 'Atualizar' : 'Criar Login'; }
          return;
        }
      }

      g.loginEmail   = email;
      g.loginCriado  = true;
      g.loginCriadoEm = g.loginCriadoEm || new Date().toISOString();
      salvarGestores();

      if (!msg.textContent.startsWith('⚠️')) {
        msg.textContent = '✅ Login salvo com sucesso!';
        msg.style.color = '#16a34a';
      }
      setTimeout(() => {
        document.getElementById('login-gestor-modal')?.remove();
        Router.navigate('gestores');
      }, 1600);
    } catch(e) {
      msg.textContent = '❌ Erro: ' + e.message;
      msg.style.color = '#dc2626';
      if (btn) { btn.disabled = false; btn.textContent = g.loginCriado ? 'Atualizar' : 'Criar Login'; }
    }
  };
});
