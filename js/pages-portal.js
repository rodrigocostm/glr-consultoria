// ============================================================
// GLR — Portal do Cliente (Dashboard | Vendas | Curva ABC)
// ============================================================

const _PORTAL_CFG_KEY = 'glr_portal_configs';

// ── Utilitários ───────────────────────────────────────────────
const _pR$ = v => 'R$ ' + (parseFloat(v)||0).toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2});
const _pN  = (v,d=0) => (parseFloat(v)||0).toLocaleString('pt-BR',{minimumFractionDigits:d,maximumFractionDigits:d});
const _pPad = n => String(n).padStart(2,'0');
const _pCorMargem = m => m >= 15 ? 'var(--green)' : m >= 5 ? 'var(--yellow)' : 'var(--red)';

// Cache próprio do portal (por acesso de cliente) — populado pela busca real na API,
// scoped somente às contas vinculadas a esse cliente
const PORTAL_CACHE_VERSION = 11; // incrementar invalida cache de todos os clientes
function _portalCacheKey() {
  const cfg = window._portalConfig;
  return cfg ? `glr_portal_vendas_v${PORTAL_CACHE_VERSION}_${cfg.id || cfg.email}` : null;
}

function _portalCache() {
  const key = _portalCacheKey();
  if (!key) return null;
  try { return JSON.parse(localStorage.getItem(key)||'null'); } catch(e) { return null; }
}

function _portalFinCache() {
  try { return JSON.parse(localStorage.getItem('glr_fin_cache')||'null'); } catch(e) { return null; }
}

// Busca custo/imposto/linhas extras lançados no admin (página Vendas) direto do Supabase —
// o portal do cliente não roda o sync geral do admin (isolamento de segurança), então
// precisa puxar essas chaves especificamente pra calcular o mesmo lucro que o admin vê.
async function _portalSincronizarCustos() {
  const cfg = window._portalConfig;
  const cli = String(cfg?.clienteId ?? '');
  if (!cli) return;
  try {
    const { data, error } = await _sb.from('glr_cliente_colecao').select('colecao, dados').eq('cliente_id', cli);
    if (cfg !== window._portalConfig) return;
    if (error || !data) throw new Error(error?.message || 'sem resposta');
    const mapa = { custos: 'glr_vendas_custos', custo_catalogo: 'glr_vendas_custo_catalogo', custo_historico: 'glr_vendas_custo_historico', aliquotas: 'glr_aliquotas', vendas_linhas: 'glr_vendas_linhas' };
    const colecoes = Object.fromEntries(data.map(row => [row.colecao,row.dados]));
    // Somente os custos de anúncios deste cliente e das lojas do acesso atual.
    // O alias por id conserva compatibilidade com as telas antigas do portal.
    // O histórico de custo (custo a partir de uma data) segue a mesma regra.
    const prefixo = 'pv:' + encodeURIComponent(cli) + ':';
    const permitidas = new Set((cfg.contaIds||[]).map(String));
    const soDoCliente = origem => {
      const mapaC = {...(origem && typeof origem === 'object' && !Array.isArray(origem) ? origem : {})};
      const aliases = new Map();
      for(const [k,v] of Object.entries(mapaC))if(k.startsWith('pv:')){
        const partes=k.split(':');
        if(!k.startsWith(prefixo)||partes.length!==5||!permitidas.has(partes[3])){delete mapaC[k];continue;}
        let id=partes[4]; try{id=decodeURIComponent(id);}catch(e){} // nome da Magalu vem codificado na chave
        if(!aliases.has(id))aliases.set(id,[]);
        aliases.get(id).push(v);
      }
      // Custo único: a chave simples ("id"/"id#var") é a mesma da equipe e manda. A do portal
      // só preenche o que não tem chave simples, e as telas que leem a chave do portal veem o mesmo valor.
      for(const [id,valores] of aliases)if(valores.length===1&&!Object.hasOwn(mapaC,id))mapaC[id]=valores[0];
      for(const k of Object.keys(mapaC))if(k.startsWith(prefixo)){
        let id=k.split(':')[4]; try{id=decodeURIComponent(id);}catch(e){}
        if(Object.hasOwn(mapaC,id)&&aliases.get(id)?.length===1)mapaC[k]=mapaC[id];
      }
      return mapaC;
    };
    colecoes.custo_catalogo=soDoCliente(colecoes.custo_catalogo);
    colecoes.custo_historico=soDoCliente(colecoes.custo_historico);
    for(const [nome,chave] of Object.entries(mapa)) localStorage.setItem(chave,JSON.stringify(colecoes[nome] ?? (nome==='vendas_linhas'?[]:{})));
    // Cadastro de produtos da GLR (custo, custo extra, custo por variação): o mesmo que a tela
    // Produtos mostra. Sem ele, Dashboard e Pedidos davam "sem custo" para produto com custo.
    try {
      const r = await MarketplaceAPI.call('glr_portal_produtos', {});
      if (cfg === window._portalConfig && Array.isArray(r?.produtos)) localStorage.setItem('glr_portal_produtos_cad', JSON.stringify(r.produtos));
    } catch (e) { console.warn('[portal] cadastro de produtos indisponível', e?.message || e); }
    window._portalCustosErro = null;
  } catch(e) {
    // sem os custos o lucro sai alto demais: avisa na tela em vez de seguir calado
    window._portalCustosErro = 'Não consegui carregar os custos dos produtos agora. O lucro pode aparecer maior do que é. Atualize a página em instantes.';
    console.warn('[portal] custos indisponíveis', e?.message || e);
  }
}

function _portalCustos() {
  try { return JSON.parse(localStorage.getItem('glr_vendas_custos')||'{}'); } catch(e) { return {}; }
}

// Catálogo de custo por produto (lançado na página Vendas) — vale para todos os pedidos do mesmo produto
// Chamada para cada pedido: só decodifica de novo quando o catálogo muda (e mantém os índices de BaseDados)
let _portalCatRaw = null, _portalCat = {};
function _portalCatalogoCusto() {
  try {
    const raw = localStorage.getItem('glr_vendas_custo_catalogo') || '{}';
    if (raw !== _portalCatRaw) { _portalCat = JSON.parse(raw); _portalCatRaw = raw; }
    return _portalCat;
  } catch(e) { return {}; }
}
// Custo dos produtos do pedido = custo unitário (lançado no pedido ou do catálogo) × quantidade, item a item
function _portalCustoProdutos(p, custoManual) {
  const itens = (p.itens && p.itens.length ? p.itens : [{ nome: p.produto, qtd: p.qtd }])
    .map(i => ({ item_id: i.itemId || i.shopeeItemId || '', variacao_id: i.variacaoId || '', nome: i.nome, qtd: i.qtd, sku: i.sku || '' }));
  if (window.BaseDados?.custoProdutosPedido)
    return BaseDados.custoProdutosPedido(p.plataforma === 'Mercado Livre' ? 'ml' : 'outro', itens, custoManual, _portalCatalogoCusto(), p.id, p.dataTs);
  return (parseFloat(custoManual) || 0) * (parseInt(p.qtd) || 1);
}

function _portalAliquotas() {
  try { return JSON.parse(localStorage.getItem('glr_aliquotas')||'{}'); } catch(e) { return {}; }
}

function _portalLinhasExtras() {
  try { return JSON.parse(localStorage.getItem('glr_vendas_linhas')||'[]'); } catch(e) { return []; }
}

// ── Contas selecionadas (filtro multi-select) — Set vazio = todas ──
function _portalContasSelecionadas() {
  try {
    const raw = JSON.parse(localStorage.getItem('glr_portal_contas_sel')||'[]');
    return new Set(Array.isArray(raw) ? raw.map(String) : []);
  } catch { return new Set(); }
}
window._portalSetContasSelecionadas = function(novoSet) {
  localStorage.setItem('glr_portal_contas_sel', JSON.stringify([...novoSet]));
  if (typeof Router !== 'undefined' && Router.resolve) Router.resolve();
};

// ── Filtro de data (compartilhado entre as páginas do portal) ─
function _portalFiltroDefault() {
  const hoje = new Date();
  const ate  = hoje.toISOString().slice(0,10);
  const d30  = new Date(hoje); d30.setDate(d30.getDate()-29);
  const de   = d30.toISOString().slice(0,10);
  return { de, ate };
}

function _portalFiltroData() {
  try {
    const f = JSON.parse(localStorage.getItem('glr_portal_filtro_data')||'null');
    if (f && f.de && f.ate) return f;
  } catch {}
  return _portalFiltroDefault();
}

// Ontem em ISO (YYYY-MM-DD) — usado pra nunca confiar cegamente no cache
// pros últimos dias, mesmo que a data salva alegue já cobrir esse período.
function _portalOntemIso() {
  const pad = n => String(n).padStart(2,'0');
  const hoje = new Date();
  const ontem = new Date(hoje); ontem.setDate(hoje.getDate()-1);
  return `${ontem.getFullYear()}-${pad(ontem.getMonth()+1)}-${pad(ontem.getDate())}`;
}

// Verifica se o período pedido já está totalmente coberto pelo cache atual —
// se estiver, não precisa chamar a API de novo, só filtrar localmente (instantâneo).
// Ontem/hoje NUNCA são considerados cobertos só pela data salva — sempre reconfere
// na API, pra vendas recentes não sumirem por qualquer atraso/edge case no merge.
function _portalRangeCoberto(de, ate) {
  const cache = _portalCache();
  if (!cache?.pedidos || cache.erro) return false;
  if (!cache.dataFrom || !cache.dataTo) return false;
  if (ate >= _portalOntemIso()) return false;
  return cache.dataFrom <= de && cache.dataTo >= ate;
}

const _portalAddDia = iso => { const [y,m,d] = iso.split('-').map(Number); return new Date(Date.UTC(y,m-1,d+1)).toISOString().slice(0,10); };
const _portalSubDia = iso => { const [y,m,d] = iso.split('-').map(Number); return new Date(Date.UTC(y,m-1,d-1)).toISOString().slice(0,10); };

// Retorna só os pedaços de [de,ate] que NÃO estão cobertos pelo cache — evita
// re-buscar meses já baixados só porque o usuário pediu uma data fora do range
function _portalSegmentosFaltantes(de, ate) {
  const cache = _portalCache();
  if (!cache?.pedidos || cache.erro || !cache.dataFrom || !cache.dataTo) return [{ de, ate }];
  const segs = [];
  if (de < cache.dataFrom) {
    const antesAte = _portalSubDia(cache.dataFrom);
    if (de <= antesAte) segs.push({ de, ate: antesAte });
  }
  if (ate > cache.dataTo) {
    const depoisDe = _portalAddDia(cache.dataTo);
    if (depoisDe <= ate) segs.push({ de: depoisDe, ate });
  }
  // Ontem/hoje: sempre reconfere na API, mesmo que o cache alegue já cobrir —
  // evita venda recente sumir por edge case no merge incremental.
  const ontemIso = _portalOntemIso();
  if (ate >= ontemIso) {
    const inicioRecente = de > ontemIso ? de : ontemIso;
    const jaCoberto = segs.some(s => s.de <= inicioRecente && s.ate >= ate);
    if (!jaCoberto) segs.push({ de: inicioRecente, ate });
  }
  return segs;
}

window._portalAplicarFiltro = async function(de, ate, forcar = false) {
  localStorage.setItem('glr_portal_filtro_data', JSON.stringify({ de, ate }));
  if (!forcar && _portalRangeCoberto(de, ate)) {
    // Já temos esses dados em cache — filtra na hora, sem chamar a API
    if (typeof Router !== 'undefined' && Router.resolve) Router.resolve();
    return;
  }
  // Busca só o que falta (antes e/ou depois do que já está em cache) — nunca
  // refaz a busca de um período que já tínhamos só porque a data pedida é mais ampla
  const segmentos = forcar ? [{ de, ate }] : _portalSegmentosFaltantes(de, ate);
  for (const seg of segmentos) {
    await _portalBuscarVendas(seg.de, seg.ate, true); // incremental: mescla pedidos por id, sem duplicar
  }
  if (typeof Router !== 'undefined' && Router.resolve) Router.resolve();
};

// Mesmos presets da página Vendas do admin — consistência entre as duas telas
function _portalPeriodoParaDatas(preset) {
  const pad = n => String(n).padStart(2,'0');
  const fmt = d => `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;
  const hoje = new Date();
  const ontem = new Date(hoje); ontem.setDate(hoje.getDate()-1);
  const y = hoje.getFullYear(), m = hoje.getMonth();
  switch (preset) {
    case 'hoje':  return { de: fmt(hoje),  ate: fmt(hoje) };
    case 'ontem': return { de: fmt(ontem), ate: fmt(ontem) };
    case 'mes':          return { de: fmt(new Date(y, m, 1)), ate: fmt(hoje) };
    case 'mes-passado':  return { de: fmt(new Date(y, m-1, 1)), ate: fmt(new Date(y, m, 0)) };
    case 'ano':          return { de: fmt(new Date(y, 0, 1)), ate: fmt(hoje) };
    case 'tudo': return { de: '2020-01-01', ate: fmt(hoje) };
    default: {
      const dias = parseInt(preset) || 30;
      const d = new Date(hoje); d.setDate(d.getDate()-(dias-1));
      return { de: fmt(d), ate: fmt(hoje) };
    }
  }
}

function _portalPresetSelecionado() {
  try { return localStorage.getItem('glr_portal_filtro_preset') || '30'; } catch { return '30'; }
}

window._portalFiltroRapido = function(preset) {
  localStorage.setItem('glr_portal_filtro_preset', preset);
  if (preset === 'custom') {
    // Só revela os campos de data — não aplica nada até o usuário clicar em "Aplicar"
    if (typeof Router !== 'undefined' && Router.resolve) Router.resolve();
    return;
  }
  const { de, ate } = _portalPeriodoParaDatas(preset);
  window._portalAplicarFiltro(de, ate);
};

function _portalFiltroBar(pageAtual) {
  const f = _portalFiltroData();
  const cache = _portalCache();
  const presetSel = _portalPresetSelecionado();
  const contasSel = _portalContasSelecionadas();

  // Seletor de contas (checkbox multi-select) — só aparece se há mais de uma conta
  const contas = cache?.contasInfo || [];
  const qtdSel = contasSel.size;
  const contaEscolhida = qtdSel === 1 ? contas.find(c=>contasSel.has(c.id))?.nome : null;
  const textoBotaoConta = qtdSel === 0 ? 'Todas as contas' : contaEscolhida || `${qtdSel} contas selecionadas`;
  const seletorContas = contas.length > 1 ? `
    <div style="position:relative;">
      <button type="button" onclick="event.stopPropagation();const p=this.nextElementSibling;document.querySelectorAll('.pf-conta-panel').forEach(x=>{if(x!==p)x.style.display='none'});p.style.display=p.style.display==='none'?'block':'none';"
        style="font-size:11px;border-radius:8px;padding:7px 12px;cursor:pointer;border:1px solid var(--border);background:var(--bg-base);color:var(--text-primary);display:flex;align-items:center;gap:6px;">
        ${textoBotaoConta} <span style="font-size:9px;opacity:0.6;">▾</span>
      </button>
      <div class="pf-conta-panel" onclick="event.stopPropagation()" style="display:none;position:absolute;top:calc(100% + 4px);left:0;z-index:50;background:var(--bg-card);border:1px solid var(--border);border-radius:8px;box-shadow:0 8px 24px rgba(0,0,0,0.25);min-width:200px;padding:6px;">
        ${contas.map(c => `
          <label style="display:flex;align-items:center;gap:8px;padding:6px 8px;border-radius:6px;cursor:pointer;font-size:13px;color:var(--text-primary);">
            <input type="checkbox" value="${c.id}" ${contasSel.has(c.id)?'checked':''}
              onchange="const s=_portalContasSelecionadas(); this.checked?s.add('${c.id}'):s.delete('${c.id}'); window._portalSetContasSelecionadas(s);"
              style="width:14px;height:14px;accent-color:var(--accent);">
            ${c.marketplace?.includes('shopee')?'🟠':'🟡'} ${c.nome}
          </label>`).join('')}
        <div style="border-top:1px solid var(--border);margin-top:4px;padding-top:4px;">
          <button type="button" onclick="window._portalSetContasSelecionadas(new Set())" style="width:100%;font-size:11px;padding:5px;background:var(--bg-card-hover);border:none;border-radius:5px;color:var(--text-secondary);cursor:pointer;">Limpar (todas)</button>
        </div>
      </div>
    </div>` : '';
  const erroShopee = (cache?.resumoContas||[]).find(r => r.erro)?.erro;
  const avisoErro = erroShopee
    ? `<div style="width:100%;margin-top:8px;padding:8px 12px;background:rgba(239,68,68,0.08);border:1px solid rgba(239,68,68,0.25);border-radius:8px;font-size:11px;color:var(--red);">⚠️ Shopee: ${erroShopee}</div>`
    : '';

  const status = cache?.at
    ? `<span style="font-size:11px;color:var(--text-secondary);">Atualizado às ${new Date(cache.at).toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'})} | ${cache.pedidos?.length||0} pedidos no cache</span>`
    : `<span style="font-size:11px;color:var(--yellow);">⚠️ Clique em Aplicar para buscar os dados</span>`;

  const mostrarDatas = presetSel === 'custom';
  return `
    <div style="background:var(--bg-surface);border:1px solid var(--border);border-radius:12px;padding:14px 18px;margin-bottom:20px;display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
      <span style="font-size:12px;font-weight:700;color:var(--text-secondary);">Período:</span>
      <select onchange="window._portalFiltroRapido(this.value)" style="padding:7px 10px;border:1px solid var(--border);border-radius:8px;background:var(--bg-base);color:var(--text-primary);font-size:12px;">
        <option value="hoje" ${presetSel==='hoje'?'selected':''}>Hoje</option>
        <option value="ontem" ${presetSel==='ontem'?'selected':''}>Ontem</option>
        <option value="7" ${presetSel==='7'?'selected':''}>Últimos 7 dias</option>
        <option value="15" ${presetSel==='15'?'selected':''}>Últimos 15 dias</option>
        <option value="30" ${presetSel==='30'?'selected':''}>Últimos 30 dias</option>
        <option value="mes" ${presetSel==='mes'?'selected':''}>Esse mês</option>
        <option value="mes-passado" ${presetSel==='mes-passado'?'selected':''}>Mês passado</option>
        <option value="ano" ${presetSel==='ano'?'selected':''}>Esse ano</option>
        <option value="tudo" ${presetSel==='tudo'?'selected':''}>Tudo</option>
        <option value="custom" ${presetSel==='custom'?'selected':''}>Personalizado</option>
      </select>
      <div style="display:${mostrarDatas?'flex':'none'};align-items:center;gap:6px;">
        <input type="date" id="pf-de" value="${f.de}" style="padding:7px 10px;border:1px solid var(--border);border-radius:8px;background:var(--bg-base);color:var(--text-primary);font-size:12px;">
        <span style="color:var(--text-secondary);font-size:12px;">até</span>
        <input type="date" id="pf-ate" value="${f.ate}" style="padding:7px 10px;border:1px solid var(--border);border-radius:8px;background:var(--bg-base);color:var(--text-primary);font-size:12px;">
        <button id="pf-btn-aplicar" onclick="window._portalAplicarFiltroUI()"
          style="background:var(--primary);color:#fff;border:none;border-radius:8px;padding:7px 16px;font-size:12px;font-weight:600;cursor:pointer;">Aplicar</button>
      </div>
      ${status}
      <div style="margin-left:auto;"></div>
      ${seletorContas}
      ${avisoErro}
    </div>`;
}

// Fecha o dropdown de contas ao clicar fora — registra só uma vez
if (!window._portalContaPanelCloseListener) {
  window._portalContaPanelCloseListener = true;
  document.addEventListener('click', () => {
    document.querySelectorAll('.pf-conta-panel').forEach(p => p.style.display = 'none');
  });
}

window._portalAplicarFiltroUI = function() {
  const btn = document.getElementById('pf-btn-aplicar');
  if (btn) { btn.disabled = true; btn.textContent = '⏳ Buscando...'; }
  window._portalAplicarFiltro(document.getElementById('pf-de').value, document.getElementById('pf-ate').value);
};

// Chama o proxy serverless /api/mcp — API key fica no servidor, nunca no browser do cliente
// Timeout garante que uma chamada travada não trava a busca inteira para sempre
async function _portalMcCall(action, params = {}, timeoutMs = 20000) {
  if (typeof MarketplaceAPI !== 'undefined') MarketplaceAPI._recusarDesconectada(params); // loja desconectada: não gasta ação
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    // O proxy exige o login: o servidor confere e só deixa consultar as contas deste cliente
    const { data: sess } = await _sb.auth.getSession();
    const token = sess?.session?.access_token || '';
    const resp = await fetch('/api/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ action, params }),
      signal: ctrl.signal,
    });
    if (!resp.ok) {
      const err = await resp.json().catch(()=>({}));
      throw new Error(err.error || `HTTP ${resp.status}`);
    }
    return await resp.json();
  } catch(e) {
    if (e.name === 'AbortError') throw new Error(`Timeout (${timeoutMs}ms) em ${action}`);
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

// Executa promessas com concorrência limitada — evita disparar centenas de
// requisições simultâneas (183 pedidos × 3 chamadas = ~550 fetches travava tudo)
async function _portalMapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let idx = 0;
  async function worker() {
    while (idx < items.length) {
      const i = idx++;
      try { results[i] = await fn(items[i], i); } catch(e) { results[i] = undefined; }
    }
  }
  const workers = Array.from({ length: Math.min(limit, items.length) }, worker);
  await Promise.all(workers);
  return results;
}

// ML paginado via proxy — lógica idêntica ao MarketplaceAPI.mlOrders do admin
async function _portalMlOrders(meliId, dataFrom, dataTo) {
  const PAGE = 50;
  let offset = 0, all = [], pagingTotal = null, completo = true;
  do {
    let r = null;
    for (let t = 0; t < 3; t++) {
      try {
        r = await _portalMcCall('list_orders_detail', { meliUserId: meliId, date_from: dataFrom, date_to: dataTo, limit: PAGE, offset });
        break;
      } catch(e) { if (t >= 2) break; await new Promise(res=>setTimeout(res, 1500*(t+1))); }
    }
    if (!r) { completo = false; break; } // 3 tentativas falharam — busca ficou incompleta, não pode marcar range como coberto
    const results = r.data?.results || [];
    const paging  = r.data?.paging  || {};
    if (offset === 0) {
      if (paging.total > 0) pagingTotal = paging.total;
      window._diagMlP0 = `meliId=${meliId} de=${dataFrom} ate=${dataTo} | p0=${results.length} | paging.total=${paging.total??'?'} | resp=${JSON.stringify(r).slice(0,200)}`;
    }
    all = all.concat(results);
    if (results.length < PAGE) break;
    if (pagingTotal !== null && all.length >= pagingTotal) break;
    offset += PAGE;
  } while (true);
  window._diagMlTotal = `total=${all.length} pedidos ML | paging.total=${pagingTotal??'?'}`;
  return { orders: all, completo };
}

// Shopee: lista SNs paginado via proxy
// Retorna { sns, erro, diagRaw }
async function _portalShopeeSns(shopId, tsFrom, tsTo) {
  const STATUSES = ['COMPLETED','READY_TO_SHIP','RETRY_SHIP','SHIPPED','TO_CONFIRM_RECEIVE',
    'PROCESSED','INVOICE_PENDING','CANCELLED','IN_CANCEL','TO_RETURN','UNPAID'];
  const CHUNK = 14 * 24 * 3600;
  const sid = isNaN(Number(shopId)) ? shopId : Number(shopId);
  const out = [];
  const seen = new Set();
  let primeiroErro = null;
  let primeiraResposta = null;

  // Estratégia 1: com order_status
  for (let cFrom = tsFrom; cFrom < tsTo; cFrom += CHUNK) {
    const cTo = Math.min(cFrom + CHUNK - 1, tsTo);
    for (const st of STATUSES) {
      let cursor = '';
      do {
        const params = { shopId: sid, time_range_field:'create_time', time_from:cFrom, time_to:cTo, page_size:100, order_status:st };
        if (cursor) params.cursor = cursor;
        let r = null, ultimoErro = null;
        for (let t = 0; t < 2; t++) {
          try { r = await _portalMcCall('shopee_list_orders', params); break; }
          catch(e) { ultimoErro = e; if (t < 1) await new Promise(res=>setTimeout(res, 1000)); }
        }
        if (!r) { if (!primeiroErro) primeiroErro = ultimoErro?.message || 'erro desconhecido'; break; }
        if (!primeiraResposta) primeiraResposta = JSON.stringify(r).slice(0,300);
        const apiErr = r?.error || r?.message || r?.error_msg;
        if (apiErr && !r?.data?.response?.order_list) {
          if (!primeiroErro) primeiroErro = `${apiErr}`;
          break;
        }
        const resp = r?.data?.response || {};
        const orders = resp.order_list || [];
        for (const o of orders) {
          if (!seen.has(o.order_sn)) { seen.add(o.order_sn); out.push({ sn: o.order_sn }); }
        }
        cursor = resp.more ? (resp.next_cursor || '') : '';
      } while (cursor);
    }
  }

  // Estratégia 2: sem order_status (apenas 1 chunk para diagnóstico se vazio)
  if (out.length === 0 && !primeiroErro) {
    const cTo = Math.min(tsFrom + CHUNK - 1, tsTo);
    let r;
    try {
      r = await _portalMcCall('shopee_list_orders', { shopId: sid, time_range_field:'create_time', time_from:tsFrom, time_to:cTo, page_size:50 });
      if (!primeiraResposta) primeiraResposta = JSON.stringify(r).slice(0,300);
      const resp = r?.data?.response || {};
      const orders = resp.order_list || [];
      for (const o of orders) {
        if (!seen.has(o.order_sn)) { seen.add(o.order_sn); out.push({ sn: o.order_sn }); }
      }
      // Se ainda vazio, tenta todos os chunks
      if (out.length === 0) {
        for (let cFrom = tsFrom + CHUNK; cFrom < tsTo; cFrom += CHUNK) {
          const cTo2 = Math.min(cFrom + CHUNK - 1, tsTo);
          try {
            const r2 = await _portalMcCall('shopee_list_orders', { shopId: sid, time_range_field:'create_time', time_from:cFrom, time_to:cTo2, page_size:50 });
            const orders2 = r2?.data?.response?.order_list || [];
            for (const o of orders2) {
              if (!seen.has(o.order_sn)) { seen.add(o.order_sn); out.push({ sn: o.order_sn }); }
            }
          } catch(e) {}
        }
      }
    } catch(e) {}
  }

  // Zero pedidos é uma resposta válida da API (a loja pode simplesmente não ter
  // vendido nada no período) — só reporta como erro se a chamada realmente falhou.
  return { sns: out, erro: primeiroErro };
}

// ── Busca real na API (ML + Shopee), via proxy — API key nunca chega ao browser do cliente ──
// incremental=true: mescla novos pedidos ao cache existente (não substitui tudo)
// incremental=false: substitui o cache completamente (full refresh)
// ── Pedidos da base automática (glr_pedidos), no mesmo formato da busca pela API ──
// O acesso do portal só enxerga as contas dele (regra do banco). Imagens dos produtos
// não ficam na base: vêm do cache local e são completadas em segundo plano.
const PORTAL_THUMBS = 'glr_portal_thumbs';
function _portalThumbs() { try { return JSON.parse(localStorage.getItem(PORTAL_THUMBS) || '{}') || {}; } catch (e) { return {}; } }
const _portalChaveThumb = (plataforma, it) => plataforma === 'Shopee' ? (it.shopeeItemId ? `s:${it.shopeeItemId}` : '') : (it.itemId || '');

function _portalPedidoDaBase(mkt, r, contaId, thumbs) {
  const ts = Date.parse(r.criado_em);
  const valor = parseFloat(r.valor_bruto) || 0;
  const liq = r.liquido != null ? parseFloat(r.liquido) : null;
  const status = r.situacao === 'devolvido' ? 'devolvido' : (r.status_original || '');
  const brutos = Array.isArray(r.itens) ? r.itens : [];
  const data = Number.isFinite(ts) ? new Date(ts).toLocaleDateString('pt-BR') : '—';
  if (mkt === 'shopee') {
    const itens = brutos.map(i => ({ nome: i.nome || '—', qtd: parseInt(i.qtd) || 1, shopeeItemId: i.item_id, variacaoId: i.variacao_id ? String(i.variacao_id) : '',
      preco: parseFloat(i.preco) || 0, imagem: thumbs[`s:${i.item_id}`] || '' }));
    return { id: String(r.pedido_id), plataforma: 'Shopee', contaId, data, dataTs: ts || 0,
      produto: itens.length > 1 ? `${itens[0].nome} (+${itens.length - 1})` : (itens[0]?.nome || String(r.pedido_id)), imagem: itens[0]?.imagem || '',
      qtd: itens.reduce((t, i) => t + i.qtd, 0) || 1, valor, status, itens,
      taxas: liq != null && r.taxas ? { ...r.taxas, liquido: liq } : null, _base: true };
  }
  const tarifa = parseFloat(r.taxas?.tarifa_venda) || 0;
  const itens = brutos.map(i => ({ nome: i.nome || '—', qtd: parseInt(i.qtd) || 1, preco: parseFloat(i.preco) || 0, imagem: thumbs[i.item_id] || '',
    itemId: i.item_id || '', variacaoId: i.variacao_id ? String(i.variacao_id) : '' }));
  return { id: String(r.pedido_id), plataforma: 'Mercado Livre', contaId, data, dataTs: ts || 0,
    produto: itens[0]?.nome || '—', imagem: itens[0]?.imagem || '', qtd: itens.reduce((t, i) => t + i.qtd, 0) || 1, valor, status,
    paymentId: r.taxas?.payment_id || null, itens,
    taxas: { ...window.GLRPedidoBase.valoresML(r),
      // itens do "Informações da venda" do ML, como na tela Vendas da equipe
      freteComprador: parseFloat(r.taxas?.ml_frete_conciliado?.frete_comprador ?? r.taxas?.ml_frete_comprador) || 0,
      cupomVendedor: parseFloat(r.taxas?.ml_cupom_vendedor) || 0, parcelamento: parseFloat(r.taxas?.ml_parcelamento) || 0,
      bonificacaoTarifa: parseFloat(r.taxas?.ml_bonificacao_tarifa) || 0 },
    _base: true };
}

async function _portalPedidosDaBase(mkt, idBase, contaId, dataFrom, dataTo) {
  const ini = new Date(`${dataFrom}T00:00:00-03:00`).toISOString();
  const fim = new Date(new Date(`${dataTo}T00:00:00-03:00`).getTime() + 86400000).toISOString();
  const thumbs = _portalThumbs(), lista = [];
  for (let off = 0; off < 200000; off += 1000) {
    const { data, error } = await _sb.from('glr_pedidos')
      .select('pedido_id,criado_em,status_original,situacao,valor_bruto,frete,liquido,taxas,itens')
      .eq('marketplace', mkt).eq('conta_id', idBase).gte('criado_em', ini).lt('criado_em', fim)
      .order('criado_em').order('pedido_id').range(off, off + 999);
    if (error) throw error;
    for (const r of (data || [])) lista.push(_portalPedidoDaBase(mkt, r, contaId, thumbs));
    if (!data || data.length < 1000) break;
  }
  return lista;
}

// Imagens que faltam nos pedidos vindos da base: busca só as que nunca foram buscadas
// (as mais vendidas primeiro, até 200), guarda no aparelho e redesenha a tela.
let _portalBuscandoImagens = false;
async function _portalCompletarImagens(cacheKey, cfg, contas) {
  if (_portalBuscandoImagens) return;
  const cache = _portalCache();
  if (!cache?.pedidos || window._portalConfig !== cfg) return;
  const thumbs = _portalThumbs(), falta = new Map();
  const contaDe = Object.fromEntries((contas || []).map(c => [String(c.external_id), c]));
  for (const p of cache.pedidos) {
    if (!p._base) continue;
    const conta = contaDe[String(p.contaId)];
    if (!conta) continue;
    for (const it of (p.itens || [])) {
      const k = _portalChaveThumb(p.plataforma, it);
      if (!k || thumbs[k] !== undefined) continue;
      const f = falta.get(k) || { plataforma: p.plataforma, conta, id: p.plataforma === 'Shopee' ? it.shopeeItemId : it.itemId, fat: 0 };
      f.fat += (it.preco || 0) * (it.qtd || 1); falta.set(k, f);
    }
  }
  if (!falta.size) return;
  _portalBuscandoImagens = true;
  try {
    const grupos = {};
    for (const [k, f] of [...falta.entries()].sort((a, b) => b[1].fat - a[1].fat).slice(0, 200)) (grupos[`${f.plataforma}|${f.conta.external_id}`] = grupos[`${f.plataforma}|${f.conta.external_id}`] || []).push([k, f]);
    for (const itens of Object.values(grupos)) {
      const { plataforma, conta } = itens[0][1];
      const tam = plataforma === 'Shopee' ? 50 : 20;
      for (let i = 0; i < itens.length; i += tam) {
        if (window._portalConfig !== cfg) return;
        const lote = itens.slice(i, i + tam);
        try {
          if (plataforma === 'Shopee') {
            const rd = await _portalMcCall('shopee_get_items_batch', { shopId: conta.param_to_use?.shopId || conta.external_id, item_id_list: lote.map(([, f]) => f.id) });
            const det = rd?.data?.response?.item_list || rd?.data?.item_list || [];
            const porId = Object.fromEntries(det.map(d => [String(d.item_id), d.image?.image_url_list?.[0] || '']));
            lote.forEach(([k, f]) => { thumbs[k] = porId[String(f.id)] || ''; });
          } else {
            const r = await _portalMcCall('get_items', { meliUserId: conta.param_to_use?.meliUserId || conta.external_id, ids: lote.map(([, f]) => f.id) });
            const arr = Array.isArray(r?.data) ? r.data : (Array.isArray(r) ? r : []);
            const porId = {};
            arr.forEach(e => { const b = e?.body || e; if (b?.id) porId[b.id] = (b.secure_thumbnail || b.thumbnail || b.pictures?.[0]?.secure_url || '').replace(/^http:/, 'https:'); });
            lote.forEach(([k, f]) => { thumbs[k] = porId[f.id] || ''; });
          }
        } catch (e) { /* tenta de novo numa próxima abertura */ }
      }
    }
    try { localStorage.setItem(PORTAL_THUMBS, JSON.stringify(thumbs)); } catch (e) {}
    const atual = _portalCache();
    if (!atual?.pedidos || window._portalConfig !== cfg || _portalCacheKey() !== cacheKey) return;
    for (const p of atual.pedidos) {
      if (!p._base) continue;
      (p.itens || []).forEach(it => { const k = _portalChaveThumb(p.plataforma, it); if (k && thumbs[k]) it.imagem = thumbs[k]; });
      p.imagem = p.itens?.[0]?.imagem || p.imagem || '';
    }
    try { localStorage.setItem(cacheKey, JSON.stringify(atual)); } catch (e) {}
    const foco = document.activeElement; // não redesenha por cima de quem está digitando
    if (foco && /^(INPUT|TEXTAREA|SELECT)$/.test(foco.tagName)) return;
    if (typeof Router !== 'undefined' && Array.isArray(window.PORTAL_ROTAS) && window.PORTAL_ROTAS.includes(Router.currentPage)) Router.resolve();
  } finally { _portalBuscandoImagens = false; }
}

async function _portalBuscarVendas(dataFrom, dataTo, incremental = false) {
  const cfg = window._portalConfig;
  const cacheKey = _portalCacheKey();
  if (!cfg || !cacheKey) return;

  try {
    const contasResp = await _portalMcCall('list_accounts', {});
    const ids = (cfg.contaIds||[]).map(String);
    const todasContas = contasResp.data?.accounts || contasResp.data || [];
    if (!Array.isArray(todasContas) || todasContas.length === 0) {
      throw new Error(`Nenhuma conta retornada pela API (list_accounts). Resp: ${JSON.stringify(contasResp).slice(0,200)}`);
    }
    const contas = todasContas.filter(c => ids.includes(String(c.external_id)));
    if (contas.length === 0) {
      const idsDisp = todasContas.map(c=>c.external_id).join(', ');
      throw new Error(`Contas do portal [${ids.join(', ')}] não encontradas na API. Disponíveis: [${idsDisp}]`);
    }
    // Salva info de diagnóstico para exibir na UI
    window._portalDiagContas = contas.map(c=>`${c.external_id}→"${c.marketplace}"`).join(' | ');

    const novosPedidos = [];
    const resumoContas = [];
    const pendenciasTaxasML = []; // { mlPedidos, meliId } — enriquecidas em segundo plano depois do render
    // Se qualquer lote de pedidos falhar de vez (mesmo após retry), a busca fica
    // incompleta — não pode marcar o período como "totalmente coberto" no cache,
    // senão os pedidos perdidos nunca mais são tentados de novo.
    let fetchIncompleto = false;
    const contasInfo = contas.map(c => {
      const mp = (c.marketplace||'').toLowerCase();
      const nomeBase = mp.includes('shopee') ? 'Shopee' : 'Mercado Livre';
      return {
        id: String(c.external_id),
        nome: nomeBase, // usa sempre o nome do marketplace — o nickname do MCP já contém o ID
        marketplace: mp,
      };
    });

    // Base automática primeiro: conta cujo histórico já cobre o período vem do banco
    // (instantâneo, sem gastar a Tiops). Só o que a base não cobre segue pela API.
    let baseInfo = null;
    try { baseInfo = window.BaseDados ? await BaseDados.carregar() : null; } catch (e) { console.warn('[Portal] base indisponível:', e.message); }
    let viaBase = 0;

    for (const conta of contas) {
      const mpLower = (conta.marketplace||'').toLowerCase();
      const mktBase = window.BaseDados ? BaseDados.mktDe(mpLower) : null;
      const idBase = String(conta.param_to_use?.shopId || conta.param_to_use?.meliUserId || conta.external_id);
      if (baseInfo && (mktBase === 'shopee' || mktBase === 'ml') && BaseDados.cobre(baseInfo[BaseDados.chave(mktBase, idBase)], dataFrom)) {
        try {
          const lista = await _portalPedidosDaBase(mktBase, idBase, String(conta.external_id), dataFrom, dataTo);
          novosPedidos.push(...lista);
          resumoContas.push({ mp: mktBase === 'shopee' ? 'Shopee' : 'Mercado Livre', qtd: lista.length });
          viaBase++;
          continue;
        } catch (e) { console.warn('[Portal] base falhou para a conta, seguindo pela API:', e.message); }
      }
      // ── Mercado Livre ──
      if (!mpLower.includes('shopee')) {
        const meliId = conta.param_to_use?.meliUserId || conta.external_id;
        const { orders, completo: mlCompleto } = await _portalMlOrders(meliId, dataFrom, dataTo);
        if (!mlCompleto) fetchIncompleto = true;

        const mlPedidos = orders.map(o => {
          const itens = (o.order_items||o.items||[]).map(i => ({
            nome: i.item?.title || '—', qtd: i.quantity||1,
            preco: parseFloat(i.unit_price)||0, imagem: '',
            itemId: i.item?.id || '', variacaoId: i.item?.variation_id ? String(i.item.variation_id) : '',
          }));
          const totalAmount = parseFloat(o.total_amount)||0;
          const comissaoML = itens.reduce((s,i) => s+((parseFloat(i.sale_fee)||0)*(i.qtd||1)), 0);
          return {
            id: String(o.id), plataforma:'Mercado Livre', contaId: conta.external_id,
            data: o.date_created ? new Date(o.date_created).toLocaleDateString('pt-BR') : '—',
            dataTs: new Date(o.date_created||0).getTime(),
            produto: itens[0]?.nome||'—', imagem:'',
            qtd: itens.reduce((s,i)=>s+i.qtd,0)||1,
            valor: totalAmount, status: o.status||'',
            paymentId: o.payments?.[0]?.id||null, shippingId: o.shipping?.id||null,
            itens,
            taxas: { liquido:null, comissao:comissaoML, taxaServico:0, imposto:0, frete:null, voucher:0 },
          };
        });

        const itemIdsUnicos = [...new Set(mlPedidos.flatMap(p=>p.itens.map(i=>i.itemId)).filter(Boolean))];
        const thumbMap = {};
        const CONCURRENCY = 8;

        // Bloqueante: só as imagens dos produtos (poucas dezenas de chamadas) —
        // essencial pra UI não ficar sem foto. Líquido/frete (183+183 chamadas)
        // vão pro background depois do render, senão a busca demora minutos.
        await _portalMapLimit(itemIdsUnicos, CONCURRENCY, async itemId => {
          try {
            const r = await _portalMcCall('get_item', { itemId, meliUserId: meliId });
            const thumb = r.data?.thumbnail || r.data?.pictures?.[0]?.secure_url || r.data?.pictures?.[0]?.url || '';
            if (thumb) thumbMap[itemId] = thumb;
          } catch(e) {}
        });

        for (const p of mlPedidos) {
          const firstItemId = p.itens[0]?.itemId;
          if (firstItemId && thumbMap[firstItemId]) {
            p.imagem = thumbMap[firstItemId];
            p.itens.forEach(i => { i.imagem = thumbMap[i.itemId] || ''; });
          }
          // Estimativa até o valor preciso chegar via enriquecimento em background
          if (p.taxas.comissao > 0) p.taxas.liquido = p.valor - p.taxas.comissao;
        }
        novosPedidos.push(...mlPedidos);
        resumoContas.push({ mp:'Mercado Livre', qtd: mlPedidos.length });
        pendenciasTaxasML.push({ mlPedidos, meliId, concorrencia: CONCURRENCY });
      }

      // ── Shopee ──
      if (mpLower.includes('shopee')) {
        const shopId = conta.param_to_use?.shopId || conta.external_id;
        const tsFrom = Math.floor(new Date(`${dataFrom}T00:00:00`).getTime()/1000);
        const tsTo   = Math.floor(new Date(`${dataTo}T23:59:59`).getTime()/1000);
        const { sns, erro: shopeeErro } = await _portalShopeeSns(shopId, tsFrom, tsTo);
        if (shopeeErro) resumoContas.push({ mp:'Shopee', qtd: 0, erro: shopeeErro });

        const uniq = [], detMap = {};
        let loteFalhou = false; // se algum lote de detalhes falhar de vez, marca a busca como incompleta
        for (let i=0; i<sns.length; i+=50) {
          const lote = sns.slice(i,i+50).map(o=>o.sn);
          let rd = null;
          for (let t = 0; t < 3; t++) {
            try { rd = await _portalMcCall('shopee_get_order_detail', { shopId, order_sn_list: lote }); break; }
            catch(e) { if (t < 2) await new Promise(res=>setTimeout(res, 1000*(t+1))); }
          }
          if (!rd) { loteFalhou = true; continue; } // 3 tentativas falharam — não perde o lote em silêncio, sinaliza incompleto
          const lista = rd.data?.response?.order_list || [];
          for (const ord of lista) {
            // Blindagem: descarta pedido fora do período pedido (create_time real) —
            // status tipo READY_TO_SHIP não é confiável no filtro de data da API
            // em contas com volume alto (confirmado com pedido real).
            if (ord.create_time && (ord.create_time < tsFrom || ord.create_time > tsTo)) continue;
            const itens = (ord.item_list||[]).map(it => ({
              nome: it.item_name||'—', qtd: it.model_quantity_purchased||1, shopeeItemId: it.item_id, variacaoId: it.model_id ? String(it.model_id) : '',
              preco: parseFloat(it.model_discounted_price)||0, imagem: it.image_info?.image_url||'',
            }));
            detMap[ord.order_sn] = { itens, imagem: itens[0]?.imagem||'', produto: itens.length>1?`${itens[0].nome} (+${itens.length-1})`:(itens[0]?.nome||'—') };
            const dt = ord.create_time ? new Date(ord.create_time*1000) : null;
            const totalPedido = parseFloat(ord.total_amount)||0;
            const subtotal = itens.reduce((s,it)=>s+it.preco*it.qtd,0);
            uniq.push({
              id: ord.order_sn, plataforma:'Shopee', contaId: conta.external_id,
              data: dt ? dt.toLocaleDateString('pt-BR') : '—', dataTs: (ord.create_time||0)*1000,
              produto:'…', imagem:'', qtd: itens.reduce((s,it)=>s+it.qtd,0)||1,
              valor: subtotal>0 ? subtotal : totalPedido, status: ord.order_status||'', itens:[], taxas:{},
            });
          }
        }
        if (loteFalhou) fetchIncompleto = true;

        const escrowMap = {};
        const parseEscrow = oi => {
          const n = v => parseFloat(v)||0;
          const freteVendedor = Math.max(0, n(oi.actual_shipping_fee)-n(oi.buyer_paid_shipping_fee)-n(oi.shopee_shipping_rebate));
          return {
            liquido: n(oi.escrow_amount), comissao: n(oi.commission_fee), taxaServico: n(oi.service_fee),
            imposto: n(oi.seller_transaction_fee)+n(oi.buyer_tax_amount)+n(oi.seller_coin_cash_back),
            frete: freteVendedor+n(oi.shipping_seller_protection_fee_amount), voucher: n(oi.voucher_from_shopee),
          };
        };
        for (let i=0; i<uniq.length; i+=50) {
          const snsLote = uniq.slice(i,i+50).map(o=>o.id);
          try {
            const re = await _portalMcCall('shopee_get_escrow_detail_batch', { shopId, order_sn_list: snsLote });
            const lista = re.data?.response || re.data?.result_list || [];
            lista.forEach((item, idx) => {
              const oi = item.escrow_detail?.order_income || item.order_income || {};
              const sn = snsLote[idx];
              if (sn) escrowMap[sn] = parseEscrow(oi);
            });
          } catch(e) {}
        }

        for (const o of uniq) {
          const d = detMap[o.id]||{};
          o.produto = d.produto||o.id; o.imagem = d.imagem||''; o.itens = d.itens||[];
          o.taxas = escrowMap[o.id]||null;
          novosPedidos.push(o);
        }
        resumoContas.push({ mp:'Shopee', qtd: uniq.length });
      }
    }

    // ADS não é mais buscado/acumulado aqui — é calculado sob demanda, sempre
    // escopado ao período do filtro atual, em _portalAdsInvestimentoPeriodo()

    // Merge incremental ou substituição completa
    let pedidosFinal;
    const cacheAtual = _portalCache();
    if (incremental && cacheAtual?.pedidos) {
      // Atualiza pedidos existentes + adiciona novos, sem apagar os que ficaram fora do range
      const mapaExistente = {};
      cacheAtual.pedidos.forEach(p => { mapaExistente[p.id] = p; });
      novosPedidos.forEach(p => { mapaExistente[p.id] = p; }); // sobrescreve/adiciona
      pedidosFinal = Object.values(mapaExistente);
    } else {
      pedidosFinal = novosPedidos;
    }

    pedidosFinal.sort((a,b) => (b.dataTs||0)-(a.dataTs||0));
    // dataFrom/dataTo recebidos aqui cobrem só o segmento buscado nesta chamada
    // (não necessariamente a união inteira) — expande a cobertura salva
    const temCacheValido = incremental && cacheAtual?.dataFrom && cacheAtual?.dataTo && !cacheAtual.erro;
    // Se algum lote falhou de vez (fetchIncompleto), NÃO marca este segmento como
    // coberto — senão os pedidos que se perderam no lote com falha nunca mais
    // seriam re-buscados (ficariam faltando pra sempre, mesmo já tendo os outros
    // pedidos mesclados no cache). Volta a cobertura pro que já era confiável antes.
    const dataFromFinal = fetchIncompleto ? (temCacheValido ? cacheAtual.dataFrom : null)
      : (temCacheValido && cacheAtual.dataFrom < dataFrom ? cacheAtual.dataFrom : dataFrom);
    const dataToFinal = fetchIncompleto ? (temCacheValido ? cacheAtual.dataTo : null)
      : (temCacheValido && cacheAtual.dataTo > dataTo ? cacheAtual.dataTo : dataTo);
    const payload = {
      pedidos: pedidosFinal,
      dataFrom: dataFromFinal,
      dataTo:   dataToFinal,
      resumoContas,
      contasInfo,
      at: Date.now(),
    };
    if(window._portalConfig!==cfg)return;
    const payloadStr = JSON.stringify(payload);
    try {
      localStorage.setItem(cacheKey, payloadStr);
      window._diagCacheSaved = `OK key=${cacheKey} | ${payload.pedidos.length} pedidos | ${Math.round(payloadStr.length/1024)}KB`;
    } catch(qe) {
      // QuotaExceededError — limpa entradas antigas e tenta de novo
      const keysToClean = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith('glr_portal_vendas_v') && k !== cacheKey) keysToClean.push(k);
      }
      keysToClean.forEach(k => localStorage.removeItem(k));
      try {
        localStorage.setItem(cacheKey, payloadStr);
        window._diagCacheSaved = `OK (após limpar ${keysToClean.length} entradas antigas) | ${payload.pedidos.length} pedidos`;
      } catch(qe2) {
        window._diagCacheSaved = `ERRO quota: ${qe2.message}`;
      }
    }
    // Dispara em segundo plano — não trava o retorno da função nem o render.
    // Quando terminar, atualiza o cache com valores precisos e re-renderiza.
    pendenciasTaxasML.forEach(job => _portalEnriquecerTaxasML(job.mlPedidos, job.meliId, job.concorrencia, cacheKey, cfg));
    if (viaBase) _portalCompletarImagens(cacheKey, cfg, contas);
  } catch(e) {
    console.warn('[Portal] Erro ao buscar vendas:', e.message);
    if(window._portalConfig!==cfg)return;
    window._diagCacheSaved = `ERRO fetch: ${e.message}`;
    try {
      const ck = _portalCacheKey();
      if (ck && !_portalCache()) {
        localStorage.setItem(ck, JSON.stringify({ pedidos:[], erro: e.message, at: Date.now() }));
      }
    } catch(_) {}
  }
}

// Busca líquido (collections) e frete (shipments) por pedido ML SEM travar a UI —
// roda depois que o dashboard já está de pé com a estimativa (valor - comissão).
// Ao terminar, grava os valores precisos no cache e re-renderiza se ainda estiver no portal.
async function _portalEnriquecerTaxasML(mlPedidos, meliId, concorrencia, cacheKey, cfg) {
  const collectionsMap = {}, freteMap = {};
  await Promise.all([
    _portalMapLimit(mlPedidos.filter(p=>p.paymentId), concorrencia, async p => {
      try {
        const r = await _portalMcCall('raw', { method:'GET', path:`/collections/${p.paymentId}`, meliUserId: meliId });
        const net = parseFloat(r.data?.net_received_amount);
        if (!isNaN(net)) collectionsMap[p.paymentId] = net;
      } catch(e) {}
    }),
    _portalMapLimit(mlPedidos.filter(p=>p.shippingId), concorrencia, async p => {
      try {
        const r = await _portalMcCall('raw', { method:'GET', path:`/shipments/${p.shippingId}`, meliUserId: meliId });
        const s = r.data || {};
        const listCost = parseFloat(s.shipping_option?.list_cost);
        const baseCost = parseFloat(s.base_cost);
        freteMap[p.shippingId] = !isNaN(listCost) ? listCost : (!isNaN(baseCost) ? baseCost : 0);
      } catch(e) {}
    }),
  ]);

  if(window._portalConfig!==cfg)return;
  let cache;
  try { cache = JSON.parse(localStorage.getItem(cacheKey)||'null'); } catch(e) { return; }
  if (!cache?.pedidos) return;
  let mudou = false;
  cache.pedidos.forEach(p => {
    if (p.paymentId && collectionsMap[p.paymentId] != null) { p.taxas.liquido = collectionsMap[p.paymentId]; mudou = true; }
    if (p.shippingId && freteMap[p.shippingId] != null) { p.taxas.frete = freteMap[p.shippingId]; mudou = true; }
  });
  if (!mudou) return;
  try { localStorage.setItem(cacheKey, JSON.stringify(cache)); } catch(e) { return; }
  // Re-renderiza se o cliente ainda estiver numa página do portal
  const hash = window.location.hash.replace('#','');
  if (hash.startsWith('portal-') && typeof Router !== 'undefined' && Router.resolve) Router.resolve();
}

function _portalPedidos() {
  const cfg = window._portalConfig;
  if (!cfg) return [];
  const cache = _portalCache();
  if (!cache?.pedidos) return [];
  const ids = (cfg.contaIds||[]).map(String);
  const contasSel = _portalContasSelecionadas();
  const f = _portalFiltroData();
  const deTs  = f.de  ? new Date(`${f.de}T00:00:00`).getTime()  : -Infinity;
  const ateTs = f.ate ? new Date(`${f.ate}T23:59:59`).getTime() : Infinity;
  return cache.pedidos.filter(p =>
    ids.includes(String(p.contaId)) &&
    (contasSel.size === 0 || contasSel.has(String(p.contaId))) &&
    (!p.dataTs || (p.dataTs >= deTs && p.dataTs <= ateTs))
  );
}

const _isCancelPortal = s => {
  const v = (s||'').toLowerCase();
  return v.includes('cancel')||v.includes('refund')||v.includes('devol')||v==='invalid'||v.includes('return');
};

// Explode pedidos em itens individuais (nome do produto, qtd, valor proporcional)
// — essencial para a Curva ABC agrupar corretamente por produto, não por pedido
function _portalItens(pedidos) {
  const out = [];
  for (const p of pedidos) {
    const itens = p.itens && p.itens.length ? p.itens : null;
    if (itens) {
      const totalQtd = itens.reduce((s,i)=>s+(i.qtd||1), 0) || 1;
      for (const it of itens) {
        const fracao = (it.qtd||1) / totalQtd;
        out.push({
          nome:   it.nome || p.produto || `Pedido ${p.id}`,
          qtd:    it.qtd || 1,
          valor:  (it.preco != null ? it.preco * (it.qtd||1) : (parseFloat(p.valor)||0) * fracao),
          imagem: it.imagem || p.imagem || '',
          status: p.status, dataTs: p.dataTs, contaId: p.contaId, plataforma: p.plataforma,
        });
      }
    } else {
      out.push({
        nome: p.produto || `Pedido ${p.id}`, qtd: p.qtd || 1, valor: parseFloat(p.valor)||0,
        imagem: p.imagem || '',
        status: p.status, dataTs: p.dataTs, contaId: p.contaId, plataforma: p.plataforma,
      });
    }
  }
  return out;
}

// Investimento em ADS sempre escopado ao período do filtro atual — busca sob
// demanda (com cache pequeno por período) em vez de usar um total acumulado
// da vida inteira do cache principal, que ficava muito maior que o filtro pedia.
function _portalAdsCacheKey(de, ate) {
  const cfg = window._portalConfig;
  if (!cfg) return null;
  const contasSel = [..._portalContasSelecionadas()].sort().join(',') || 'todas';
  return `glr_portal_ads_${cfg.id || cfg.email}_${de}_${ate}_${contasSel}`;
}

function _portalAdsInvestimentoPeriodo(de, ate) {
  const key = _portalAdsCacheKey(de, ate);
  if (!key) return 0;
  let cache;
  try { cache = JSON.parse(localStorage.getItem(key)||'null'); } catch(e) { cache = null; }
  if (cache && cache.at) return parseFloat(cache.valor) || 0;

  // Sem cache pra esse período/conta — dispara a busca em segundo plano e
  // re-renderiza quando terminar (não bloqueia o render atual)
  if (window._portalAdsBuscando === key) return 0;
  window._portalAdsBuscando = key;
  _portalBuscarAdsPeriodo(de, ate).then(valor => {
    try { localStorage.setItem(key, JSON.stringify({ valor, at: Date.now() })); } catch(e) {}
    window._portalAdsBuscando = null;
    const hash = window.location.hash.replace('#','');
    if (hash.startsWith('portal-') && typeof Router !== 'undefined' && Router.resolve) Router.resolve();
  }).catch(() => { window._portalAdsBuscando = null; });
  return 0;
}

async function _portalBuscarAdsPeriodo(de, ate) {
  const cfg = window._portalConfig;
  if (!cfg) return 0;
  try {
    const contasResp = await _portalMcCall('list_accounts', {});
    const ids = (cfg.contaIds||[]).map(String);
    const contasSel = _portalContasSelecionadas();
    const todasContas = contasResp.data?.accounts || contasResp.data || [];
    const contas = todasContas.filter(c => ids.includes(String(c.external_id)) && (contasSel.size===0 || contasSel.has(String(c.external_id))));
    const toShopeeDate = iso => iso.split('-').reverse().join('-');
    const addDaysIso = (iso, n) => { const [y,m,d] = iso.split('-').map(Number); return new Date(Date.UTC(y,m-1,d+n)).toISOString().slice(0,10); };
    let total = 0;
    for (const conta of contas) {
      try {
        if (!conta.marketplace?.toLowerCase().includes('shopee')) {
          const meliId = conta.param_to_use?.meliUserId || conta.external_id;
          let off = 0;
          while (true) {
            const ra = await _portalMcCall('ml_ads_campaigns', { meliUserId: meliId, date_from: de, date_to: ate, limit: 50, offset: off });
            const res = ra.data?.results || [];
            total += res.reduce((s,c) => s + (parseFloat(c.metrics?.cost)||0), 0);
            if (res.length < 50) break;
            off += 50;
          }
        } else {
          const shopId = conta.param_to_use?.shopId || conta.external_id;
          let cur = de;
          while (cur <= ate) {
            const chunkEnd = addDaysIso(cur, 29) > ate ? ate : addDaysIso(cur, 29);
            try {
              const r = await _portalMcCall('shopee_ads_daily_performance', { shopId, start_date: toShopeeDate(cur), end_date: toShopeeDate(chunkEnd) });
              const dias = r?.data?.response || [];
              if (Array.isArray(dias)) total += dias.reduce((s,d) => s + (parseFloat(d.expense)||0), 0);
            } catch(e) {}
            cur = addDaysIso(chunkEnd, 1);
          }
        }
      } catch(e) {}
    }
    return total;
  } catch(e) { return 0; }
}

// ── Inicializar portal cliente ────────────────────────────────
window._initPortalCliente = async function(cfg) {
  if (window._portalConfig !== cfg && typeof _limparDadosPortal === 'function') _limparDadosPortal();
  window._portalConfig = cfg;
  // Nada da equipe pode aparecer para o cliente: o seletor "Cliente" da barra de cima
  // pode ter sido montado antes de saber que é portal, e o navegador pode guardar o
  // cache de quem da equipe usou este computador (lista de clientes, vínculos, metas…).
  document.querySelectorAll('.ctx-box').forEach(b => b.remove());
  window.GLRNav?.desligarTopo?.(); // o menu do topo (estilo UpSeller) é só da equipe: o portal segue com o menu lateral
  try {
    (typeof GLR_KEYS !== 'undefined' ? GLR_KEYS : []).forEach(k => localStorage.removeItem(k));
    ['glr_ctx_cliente', 'glr_fin_empresa', 'glr_fin_conta'].forEach(k => localStorage.removeItem(k));
    if (typeof GLR !== 'undefined') ['clientes', 'gestores', 'tarefas', 'acoes', 'alertas', 'oportunidades'].forEach(k => { if (Array.isArray(GLR[k])) GLR[k] = []; });
  } catch (e) {}
  _configurarSidebarCliente(cfg);

  // A chave do Tiops fica só no servidor. As telas chamam /api/mcp com a sessão.
  // Portal sem botões de carregar: as telas buscam sozinhas (ao abrir e ao mudar filtro)
  document.body.classList.add('modo-portal');
  _portalConfigurarMenuResponsivo();
  if (!document.getElementById('portal-sem-botoes')) {
    const st = document.createElement('style'); st.id = 'portal-sem-botoes';
    st.textContent = 'body.modo-portal #btn-buscar, body.modo-portal #fin-btn-atualizar, body.modo-portal #fin-btn-reprocessar, body.modo-portal #op-manual-wrap, body.modo-portal .pm-config .btn, body.modo-portal #conc-btn-buscar, body.modo-portal #fin-sel-empresa, body.modo-portal #vendas-abas, body.modo-portal #vendas-config-custo { display: none !important; }';
    document.head.appendChild(st);
  }
  // Custos lançados no admin (mesmo lucro que a equipe vê)
  await _portalSincronizarCustos();
  if(window._portalConfig!==cfg)return;
  // O portal usa as MESMAS telas da equipe, lendo da base automática (só as contas
  // do cliente — garantido pelo banco e pelo /api/mcp): abre na hora, sem "Aplicar".
  try { localStorage.setItem('glr_promo_aba', 'auto'); } catch (e) {}
  const atual = (window.location.hash || '').replace('#', '').split('?')[0];
  if (typeof Router !== 'undefined') {
    if (window.PORTAL_ROTAS.includes(atual) && atual !== 'vendas') Router.resolve(); else Router.navigate(await window.GLRPortalConta?.primeiroAcesso(cfg) ? 'minha-conta' : 'meu-dashboard');
  }
  // custos lançados pela GLR chegam sozinhos (a cada 5 min)
  if (_portalAutoRefreshTimer) clearInterval(_portalAutoRefreshTimer);
  _portalAutoRefreshTimer = setInterval(_portalSincronizarCustos, 5 * 60 * 1000);
};

// Telas liberadas para o cliente do portal (o router bloqueia o resto)
// Módulos liberados por acesso (Portal Clientes, como o Chat IA): a tela só entra no menu e nas
// rotas permitidas quando o acesso tem a chave ligada (cfg.financeiro / cfg.notas). Desligado:
// quem abre o endereço direto cai no Dashboard (e o servidor recusa as ações de nota fiscal).
window.PORTAL_MODULOS = { financeiro: 'financeiro', notas: 'notas', 'minha-projecao': 'projecao' }; // rota → chave no acesso
const _PORTAL_ROTAS_BASE = ['meu-dashboard', 'vendometro', 'meus-pedidos', 'minha-curva-abc', 'produtos', 'promocoes', 'criar-anuncio', 'anuncios-ml', 'anuncios-shopee', 'financeiro', 'notas', 'meu-estoque', 'vendas', 'atendimento-ia', 'meus-ads', 'meu-analitico', 'minha-projecao', 'meus-reembolsos', 'calculadora', 'meu-chat', 'minha-conta', 'meus-relatorios', 'enviar-produtos'];
Object.defineProperty(window, 'PORTAL_ROTAS', { configurable: true, get() { const cfg = window._portalConfig || {}; return _PORTAL_ROTAS_BASE.filter(r => !(r in window.PORTAL_MODULOS) || cfg[window.PORTAL_MODULOS[r]] === true); } });

function _portalMostrarLoading(msg) {
  const el = document.getElementById('page-content');
  if (!el) return;
  el.innerHTML = `
    <div style="display:flex;flex-direction:column;align-items:center;justify-content:center;height:60vh;gap:16px;color:var(--text-secondary);">
      <div style="font-size:36px;animation:spin 1s linear infinite;display:inline-block;">⟳</div>
      <div style="font-size:15px;font-weight:600;">${msg || 'Carregando...'}</div>
      <div style="font-size:12px;">Buscando seus pedidos nas plataformas...</div>
    </div>
    <style>@keyframes spin{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}</style>
  `;
}

function _portalOcultarLoading() {
  // A re-navegação após busca substituirá o conteúdo automaticamente
}

let _portalAutoRefreshTimer = null;

function _iniciarAutoRefreshPortal() {
  if (_portalAutoRefreshTimer) clearInterval(_portalAutoRefreshTimer);
  _portalAutoRefreshTimer = setInterval(async () => {
    const cfg = window._portalConfig;
    if (!cfg) return;

    await _portalSincronizarCustos(); // pega custos lançados no admin desde a última checagem

    const agora = new Date();
    const hora = agora.getHours();

    if (hora === 3) {
      // Full refresh às 3h — substitui o cache completamente
      const f = _portalFiltroData();
      await _portalBuscarVendas(f.de, f.ate, false);
    } else {
      // Incremental: só hoje, mesclando novos pedidos sem apagar os anteriores
      const hoje = agora.toISOString().slice(0, 10);
      await _portalBuscarVendas(hoje, hoje, true);
    }
    // Atualiza UI silenciosamente sem navegar (apenas re-renderiza a página atual)
    if (typeof Router !== 'undefined' && Router.resolve) Router.resolve();
  }, 60 * 1000); // 1 minuto
}

// O drawer reaproveita os controles do app, mas administra foco só no portal.
function _portalConfigurarMenuResponsivo() {
  const sidebar = document.getElementById('sidebar');
  const toggle = document.getElementById('sidebar-toggle');
  if (!sidebar || !toggle || toggle.dataset.portalMenu === '1') return;
  toggle.dataset.portalMenu = '1';
  const mobile = window.matchMedia('(max-width: 1100px)');
  const portal = () => document.body.classList.contains('modo-portal');
  const sync = () => {
    if (!portal()) {
      sidebar.inert = false;
      toggle.removeAttribute('aria-controls');
      toggle.removeAttribute('aria-expanded');
      return;
    }
    const open = mobile.matches && sidebar.classList.contains('open');
    sidebar.inert = mobile.matches && !open;
    toggle.setAttribute('aria-controls', 'sidebar');
    toggle.setAttribute('aria-expanded', String(open));
  };
  const close = () => {
    sidebar.classList.remove('open');
    toggle.focus();
  };
  new MutationObserver(sync).observe(sidebar, { attributes: true, attributeFilter: ['class'] });
  new MutationObserver(sync).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  mobile.addEventListener('change', sync);
  toggle.addEventListener('click', () => {
    if (!portal() || !mobile.matches) return;
    sync();
    if (sidebar.classList.contains('open')) {
      (sidebar.querySelector('#portal-nav .nav-item.active') || sidebar.querySelector('#portal-nav .nav-item'))?.focus();
    }
  });
  sidebar.addEventListener('click', event => {
    if (portal() && mobile.matches && event.target.closest('#portal-nav .nav-item')) close();
  });
  document.getElementById('sidebar-backdrop')?.addEventListener('click', () => {
    if (portal() && mobile.matches) toggle.focus();
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && portal() && mobile.matches && sidebar.classList.contains('open')) {
      event.preventDefault();
      close();
    }
  });
  sync();
}

function _configurarSidebarCliente(cfg) {
  const sidebar = document.getElementById('sidebar');
  if (!sidebar) return;

  // Esconde toda a navegação admin
  sidebar.querySelectorAll('.sidebar-section').forEach(s => s.style.display='none');

  // Injeta menu do portal
  const logo = sidebar.querySelector('.sidebar-logo');
  const contexto = logo?.querySelector('.logo-text span');
  if (contexto) contexto.textContent = 'Portal do cliente';
  const nav = document.createElement('div');
  nav.id = 'portal-nav';
  nav.innerHTML = `
    <div class="sidebar-section" style="display:block!important;">
      <div class="sidebar-section-title">Meu Painel</div>
      <button class="nav-item" data-page="meu-dashboard" onclick="Router.navigate('meu-dashboard')">
        <svg class="nav-icon" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/></svg>
        Dashboard
      </button>
      <button class="nav-item" data-page="minha-conta" onclick="Router.navigate('minha-conta')">
        <svg class="nav-icon" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8.5 9l2 2 4.5-4.5"/><path d="M8.5 16.5h7"/></svg>
        Minha conta <span id="portal-pendencias" class="pc-badge" hidden></span>
      </button>
      <button class="nav-item" data-page="meus-relatorios" onclick="Router.navigate('meus-relatorios')">
        <svg class="nav-icon" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><path d="M14 2v6h6M8 13h8M8 17h5"/></svg>
        Relatórios
      </button>
      <button class="nav-item" data-page="vendometro" onclick="Router.navigate('vendometro')">
        <svg class="nav-icon" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path d="M12 14l4-4"/><path d="M3.3 17a9 9 0 1117.4 0"/><circle cx="12" cy="14" r="1.5"/></svg>
        Vendômetro
      </button>
      <button class="nav-item" data-page="meus-pedidos" onclick="Router.navigate('meus-pedidos')">
        <svg class="nav-icon" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path d="M6 2L3 6v14a2 2 0 002 2h14a2 2 0 002-2V6l-3-4z"/><line x1="3" y1="6" x2="21" y2="6"/><path d="M16 10a4 4 0 01-8 0"/></svg>
        Pedidos
      </button>
      <button class="nav-item" data-page="minha-curva-abc" onclick="Router.navigate('minha-curva-abc')">
        <svg class="nav-icon" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg>
        Curva ABC
      </button>
      <button class="nav-item" data-page="produtos" onclick="Router.navigate('produtos')">
        <svg class="nav-icon" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path d="M21 8l-9-5-9 5v8l9 5 9-5V8z"/><path d="M3 8l9 5 9-5M12 13v8"/></svg>
        Produtos
      </button>
      <button class="nav-item" data-page="promocoes" onclick="Router.navigate('promocoes')">
        <svg class="nav-icon" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path d="M20.59 13.41l-7.17 7.17a2 2 0 01-2.83 0L2 12V2h10l8.59 8.59a2 2 0 010 2.82z"/><line x1="7" y1="7" x2="7.01" y2="7"/></svg>
        Promoções
      </button>
      <div class="sidebar-section-title" style="margin-top:10px;">Anúncios</div>
      <button class="nav-item" data-page="criar-anuncio" onclick="Router.navigate('criar-anuncio')">
        <svg class="nav-icon" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="3"/><path d="M12 8v8M8 12h8"/></svg>
        Criar anúncio
      </button>
      <button class="nav-item" data-page="enviar-produtos" onclick="Router.navigate('enviar-produtos')">
        <svg class="nav-icon" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 16v4h16v-4"/></svg>
        Enviar produtos
      </button>
      <div class="sidebar-section-title" style="margin-top:10px;">Envios</div>
      ${!cfg.notas ? '' : `<button class="nav-item" data-page="notas" onclick="Router.navigate('notas')">
        <svg class="nav-icon" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><path d="M14 2v6h6M9 13h6M9 17h4"/></svg>
        Notas e etiquetas
      </button>`}
      <button class="nav-item" data-page="meu-estoque" onclick="Router.navigate('meu-estoque')">
        <svg class="nav-icon" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path d="M21 8l-9-5-9 5 9 5 9-5z"/><path d="M3 8v8l9 5 9-5V8"/><path d="M12 13v8"/></svg>
        Estoque
      </button>
      <div class="sidebar-section-title" style="margin-top:10px;">Análises</div>
      <button class="nav-item" data-page="meus-ads" onclick="Router.navigate('meus-ads')">
        <svg class="nav-icon" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path d="M3 11l18-8-8 18-2-8-8-2z"/></svg>
        ADS
      </button>
      <button class="nav-item" data-page="meu-analitico" onclick="Router.navigate('meu-analitico')">
        <svg class="nav-icon" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path d="M3 3v18h18"/><path d="M7 15l4-4 3 3 5-6"/></svg>
        Analítico
      </button>
      ${!cfg.projecao ? '' : `<button class="nav-item" data-page="minha-projecao" onclick="Router.navigate('minha-projecao')">
        <svg class="nav-icon" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path d="M3 20h18"/><path d="M6 16V10M11 16V6M16 16v-4"/><path d="M15 6l3-3 3 3"/></svg>
        Projeção do mês
      </button>`}
      <button class="nav-item" data-page="meus-reembolsos" onclick="Router.navigate('meus-reembolsos')">
        <svg class="nav-icon" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path d="M3 12a9 9 0 109-9"/><path d="M3 4v5h5"/><path d="M12 8v4l3 2"/></svg>
        Reembolsos
      </button>
      <button class="nav-item" data-page="calculadora" onclick="Router.navigate('calculadora')">
        <svg class="nav-icon" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><rect x="5" y="2" width="14" height="20" rx="2"/><path d="M8 6h8M8 11h2M12 11h2M8 15h2M12 15h2M8 19h8"/></svg>
        Calculadora
      </button>
      ${cfg.chatIA ? `<button class="nav-item" data-page="meu-chat" onclick="Router.navigate('meu-chat')">
        <svg class="nav-icon" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z"/><path d="M8 9h8M8 13h5"/></svg>
        Chat com IA
      </button>` : ''}
      ${cfg.atendimentoIA ? `<div class="sidebar-section-title" style="margin-top:10px;">Clientes</div>
      <button class="nav-item" data-page="atendimento-ia" onclick="Router.navigate('atendimento-ia')">
        <svg class="nav-icon" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z"/><path d="M8 9h8M8 13h5"/></svg>
        Atendimento
      </button>` : ''}
      ${!cfg.financeiro ? '' : `<div class="sidebar-section-title" style="margin-top:10px;">Financeiro</div>
      <button class="nav-item" data-page="financeiro" onclick="Router.navigate('financeiro')">
        <svg class="nav-icon" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><line x1="12" y1="1" x2="12" y2="23"/><path d="M17 5H9.5a3.5 3.5 0 000 7h5a3.5 3.5 0 010 7H6"/></svg>
        Financeiro
      </button>`}
      </div>
  `;
  if (logo) logo.after(nav); else sidebar.prepend(nav);

  // Atualiza info do usuário na sidebar
  const nome = sidebar.querySelector('.user-info strong');
  const cargo = sidebar.querySelector('.user-info span');
  if (nome)  nome.textContent  = cfg.clienteNome || 'Cliente';
  if (cargo) cargo.textContent = 'Portal do Cliente';
}

// ── Kpi card helper ───────────────────────────────────────────
// Cor só nos rótulos que carregam um sinal real (lucro/margem/cancelamento/roas) —
// o resto fica neutro, sem cada card vindo de uma cor diferente sem motivo
function _pKpi(label, valor, sub, cor='var(--accent)') {
  const semantico = /lucro|margem|cancelamento|roas|tacos/i.test(label);
  const corLabel = semantico ? cor : 'var(--text-secondary)';
  return `
    <div style="background:var(--bg-surface);border:1px solid var(--border);border-radius:12px;padding:16px 18px;">
      <div style="font-size:11px;font-weight:600;color:${corLabel};text-transform:none;letter-spacing:0;margin-bottom:6px;">${label}</div>
      <div style="font-size:20px;font-weight:700;color:var(--text-primary);">${valor}</div>
      ${sub ? `<div style="font-size:12px;color:var(--text-secondary);margin-top:4px;">${sub}</div>` : ''}
    </div>`;
}

// ─────────────────────────────────────────────────────────────
// PÁGINA: Dashboard de Vendas
// ─────────────────────────────────────────────────────────────
Router.register('portal-dashboard', (params, el) => {
  const cfg   = window._portalConfig || {};

  // Fetch é feito pelo _initPortalCliente antes de navegar aqui

  // Mostra erro se a busca falhou
  const cache = _portalCache();
  if (cache?.erro) {
    el.innerHTML = `
      <div style="padding:40px;max-width:600px;margin:60px auto;text-align:center;">
        <div style="font-size:48px;margin-bottom:16px;">⚠️</div>
        <div style="font-size:18px;font-weight:700;color:var(--text-primary);margin-bottom:8px;">Erro ao carregar dados</div>
        <div style="font-size:13px;color:var(--text-secondary);margin-bottom:24px;">${cache.erro}</div>
        <button onclick="window._portalRecarregar()" style="background:var(--primary);color:#fff;border:none;border-radius:99px;padding:12px 28px;font-size:14px;font-weight:600;cursor:pointer;">Tentar novamente</button>
      </div>`;
    window._portalRecarregar = async () => {
      localStorage.removeItem(_portalCacheKey());
      await window._initPortalCliente(cfg);
    };
    return;
  }

  const finCache = _portalFinCache();
  const custos = _portalCustos();
  const todos = _portalPedidos();
  const ativos = todos.filter(p => !_isCancelPortal(p.status));
  const filtro = _portalFiltroData();

  const fat      = ativos.reduce((s,p) => s+(parseFloat(p.valor)||0), 0);
  const qtd      = ativos.length;
  const ticket   = qtd > 0 ? fat/qtd : 0;
  const unidades = ativos.reduce((s,p) => s+(parseFloat(p.qtd)||1), 0);
  const cancelados = todos.filter(p => _isCancelPortal(p.status)).length;
  const txCancel = todos.length > 0 ? (cancelados/todos.length*100) : 0;

  // Líquido do marketplace — casa pelo ID do pedido com glr_fin_cache (que tem taxas.liquido)
  const finPorId = {};
  (finCache?.pedidos||[]).forEach(p => { finPorId[String(p.id)] = p; });
  let liquido = 0, temLiquido = false;
  for (const p of ativos) {
    const fp = finPorId[String(p.id)];
    const liq = fp?.taxas?.liquido ?? p?.taxas?.liquido;
    if (liq != null) { liquido += parseFloat(liq)||0; temLiquido = true; }
  }
  if (!temLiquido) liquido = fat; // fallback se ainda não processado no financeiro

  // Custo de produto + imposto (mesma fórmula do admin) → lucro bruto
  let lucroBruto = 0, custoTotal = 0, temCusto = false;
  for (const p of ativos) {
    const l = _portalCalcLucro(p, custos);
    lucroBruto += l.lucro;
    custoTotal += l.custo;
    if (l.custo > 0) temCusto = true;
  }
  const margem = fat > 0 ? (lucroBruto/fat*100) : 0;

  // ADS — investimento no período (buscado sob demanda, sempre no range do filtro
  // atual — não usa mais um total acumulado da vida inteira do cache) + margem pós-ADS
  const adsInvestimento = _portalAdsInvestimentoPeriodo(filtro.de, filtro.ate);
  const tacos = fat > 0 ? (adsInvestimento/fat*100) : 0;
  const lucroPosAds = lucroBruto - adsInvestimento;
  const margemPosAds = fat > 0 ? (lucroPosAds/fat*100) : 0;

  // Top 5 produtos — agrupado por ITEM real (corrige pedidos com múltiplos produtos)
  const itensAtivos = _portalItens(ativos);
  const prodMap = {};
  for (const it of itensAtivos) {
    if (!prodMap[it.nome]) prodMap[it.nome] = {fat:0, qtd:0};
    prodMap[it.nome].fat += it.valor;
    prodMap[it.nome].qtd += it.qtd;
  }
  const top5 = Object.entries(prodMap).sort((a,b)=>b[1].fat-a[1].fat).slice(0,5);

  // Gráfico diário
  const diaMap = {};
  for (const p of ativos) {
    const d = p.dataTs ? new Date(p.dataTs).toLocaleDateString('pt-BR') : '?';
    diaMap[d] = (diaMap[d]||0) + (parseFloat(p.valor)||0);
  }
  const dias = Object.entries(diaMap).sort(([a],[b]) => {
    const [da,ma,ya] = a.split('/'); const [db,mb,yb] = b.split('/');
    return new Date(`${ya}-${ma}-${da}`) - new Date(`${yb}-${mb}-${db}`);
  }).slice(-30);
  const maxDia = Math.max(...dias.map(([,v])=>v), 0.01);

  const bars = dias.map(([d,v]) => {
    const h = Math.max(Math.round((v/maxDia)*100), 2);
    return `<div style="display:flex;flex-direction:column;align-items:center;justify-content:flex-end;flex:1;min-width:0;height:100px;" title="${d}: ${_pR$(v)}">
      <div style="width:100%;background:var(--accent);border-radius:3px 3px 0 0;height:${h}px;opacity:.8;"></div>
    </div>`;
  }).join('');

  el.innerHTML = `
    <div style="padding:24px;max-width:1200px;margin:0 auto;">
      <div style="margin-bottom:16px;">
        <h2 style="font-size:20px;font-weight:700;margin:0 0 4px;color:var(--text-primary);">Dashboard de Vendas</h2>
        <div style="font-size:13px;color:var(--text-secondary);">${cfg.clienteNome || 'Minha Conta'}</div>
      </div>

      ${_portalFiltroBar()}

      <!-- KPIs principais -->
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,180px),1fr));gap:16px;margin-bottom:16px;">
        ${_pKpi('Faturamento', _pR$(fat), `${_pN(qtd)} pedidos`, 'var(--green)')}
        ${_pKpi('Líq. do Marketplace', _pR$(liquido), temLiquido?'após taxas':'estimado', 'var(--cyan)')}
        ${_pKpi('Lucro Bruto', _pR$(lucroBruto), temCusto?'líquido − custo produto':'sem custo cadastrado', lucroBruto>=0?'var(--green)':'var(--red)')}
        ${_pKpi('Margem', _pN(margem,1)+'%', 'lucro bruto / faturamento', _pCorMargem(margem))}
      </div>

      <!-- KPIs ADS -->
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,180px),1fr));gap:16px;margin-bottom:16px;">
        ${_pKpi('Investimento em ADS', _pR$(adsInvestimento), 'no período selecionado', 'var(--purple)')}
        ${_pKpi('TACoS', adsInvestimento>0?_pN(tacos,1)+'%':'—', 'investido em ADS / faturamento', tacos>0&&tacos<=10?'var(--green)':tacos<=20?'var(--yellow)':'var(--red)')}
        ${_pKpi('Lucro Pós-ADS', _pR$(lucroPosAds), 'lucro bruto − investimento ADS', lucroPosAds>=0?'var(--green)':'var(--red)')}
        ${_pKpi('Margem Pós-ADS', _pN(margemPosAds,1)+'%', 'considerando o gasto com anúncios', _pCorMargem(margemPosAds))}
      </div>

      <!-- KPIs secundários -->
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,180px),1fr));gap:16px;margin-bottom:24px;">
        ${_pKpi('Número de Vendas', _pN(qtd), '', 'var(--accent)')}
        ${_pKpi('Unidades Vendidas', _pN(unidades), 'itens despachados', 'var(--purple)')}
        ${_pKpi('Ticket Médio', _pR$(ticket), 'por pedido', 'var(--cyan)')}
      </div>

      <div style="display:grid;--cols:1fr 1fr;gap:20px;margin-bottom:24px;">
        <!-- Gráfico diário -->
        <div style="background:var(--bg-surface);border:1px solid var(--border);border-radius:12px;padding:20px;">
          <h3 style="font-size:14px;font-weight:700;margin:0 0 16px;color:var(--text-primary);">Faturamento Diário</h3>
          ${dias.length > 0 ? `
            <div style="display:flex;align-items:flex-end;gap:2px;height:100px;">${bars}</div>
            <div style="display:flex;justify-content:space-between;margin-top:6px;font-size:10px;color:var(--text-secondary);">
              <span>${dias[0]?.[0]||''}</span><span>Total: ${_pR$(fat)}</span><span>${dias[dias.length-1]?.[0]||''}</span>
            </div>` : `<div style="text-align:center;padding:40px;color:var(--text-secondary);font-size:13px;">Nenhum dado no período</div>`}
        </div>

        <!-- Top produtos -->
        <div style="background:var(--bg-surface);border:1px solid var(--border);border-radius:12px;padding:20px;">
          <h3 style="font-size:14px;font-weight:700;margin:0 0 16px;color:var(--text-primary);">Top 5 Produtos</h3>
          ${top5.length > 0 ? top5.map(([nome,d],i) => {
            const pct = fat > 0 ? (d.fat/fat*100) : 0;
            const cores = ['var(--accent)','var(--purple)','var(--cyan)','var(--green)','var(--yellow)'];
            return `
              <div style="margin-bottom:12px;">
                <div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:4px;">
                  <span style="color:var(--text-primary);font-weight:600;max-width:70%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${nome}">${i+1}. ${nome}</span>
                  <span style="color:var(--text-secondary);">${_pR$(d.fat)}</span>
                </div>
                <div style="background:var(--border);border-radius:99px;height:4px;">
                  <div style="background:${cores[i]};border-radius:99px;height:4px;width:${pct}%;"></div>
                </div>
              </div>`;
          }).join('') : `<div style="text-align:center;padding:40px;color:var(--text-secondary);font-size:13px;">Nenhum dado</div>`}
        </div>
      </div>

      ${ativos.length === 0 ? `
        <div style="background:var(--bg-surface);border:1px solid var(--border);border-radius:12px;padding:48px;text-align:center;color:var(--text-secondary);">
          <div style="font-size:40px;margin-bottom:12px;">📦</div>
          <div style="font-size:15px;font-weight:600;margin-bottom:6px;">Nenhum dado disponível no período</div>
          <div style="font-size:13px;">Tente ampliar o período ou aguarde a atualização dos dados pela consultoria.</div>
        </div>` : ''}

      ${!temCusto && ativos.length > 0 ? `
        <div style="background:var(--yellow-bg);border:1px solid color-mix(in srgb,var(--yellow) 28%,transparent);border-radius:10px;padding:12px 16px;margin-top:16px;font-size:12px;color:var(--yellow);">
          ℹ️ Lucro Bruto e Margem ficam mais precisos quando o custo dos produtos é cadastrado na página Vendas.
        </div>` : ''}
    </div>
  `;
});

// ─────────────────────────────────────────────────────────────
// PÁGINA: Minhas Vendas — mesmo padrão detalhado da Central (somente leitura)
// ─────────────────────────────────────────────────────────────
const _PORTAL_PLAT_COR = { 'Shopee':'#f97316', 'Mercado Livre':'#fbbf24' };
let _portalVendasExpandido = null;

// Replica exatamente a lógica de calcLucro do admin (pages-vendas.js) para o
// portal chegar no mesmo número: imposto por escrow > manual por pedido > alíquota da conta
function _portalCalcLucro(p, custos) {
  const receita = parseFloat(p.valor) || 0;
  const tx      = p.taxas || {};
  // Recarga de ADS tirada do repasse volta para o líquido: o gasto de ADS já entra inteiro no ADS
  const liquido = tx.liquido != null ? parseFloat(tx.liquido) + (window.BaseDados?.recargaAdsDoRepasse ? BaseDados.recargaAdsDoRepasse(tx) : 0) : null;
  const c       = custos[p.id] || {};
  // Custo: unitário (lançado no pedido ou do catálogo) × quantidade — mesma regra do admin
  const custo   = _portalCustoProdutos(p, c.custo);
  const outros  = parseFloat(c.outros) || 0;

  const aliquotas = _portalAliquotas();
  const impAPIRaw = tx.imposto != null ? parseFloat(tx.imposto) : null;
  const impManual = parseFloat(c.imposto) || 0;
  const impAliq   = parseFloat(aliquotas[p.contaId] || 0);
  const impPct    = impManual || impAliq;
  const impDeEscrow = (impAPIRaw != null && impAPIRaw > 0);
  const impVal    = impDeEscrow ? impAPIRaw : (receita * impPct / 100);

  let extra = 0;
  for (const l of _portalLinhasExtras())
    extra += l.tipo==='pct' ? receita*(parseFloat(l.valor)||0)/100 : (parseFloat(l.valor)||0);

  const base = liquido != null ? liquido : receita;
  const impSubtrair = impDeEscrow ? 0 : impVal; // se veio do escrow já está deduzido do líquido
  const lucro  = base - custo - impSubtrair - outros - extra;
  const margem = receita > 0 ? (lucro/receita*100) : 0;
  return { receita, liquido, custo, impVal, impPct, impDeEscrow, outros, extra, lucro, margem };
}

Router.register('portal-vendas', (params, el) => {
  const cfg = window._portalConfig || {};
  const custos = _portalCustos();
  const todos = _portalPedidos();

  const fat = todos.filter(p=>!_isCancelPortal(p.status)).reduce((s,p)=>s+(parseFloat(p.valor)||0),0);

  el.innerHTML = `
    <div style="padding:24px;max-width:1300px;margin:0 auto;">
      <div style="margin-bottom:16px;">
        <h2 style="font-size:20px;font-weight:700;margin:0 0 4px;color:var(--text-primary);">Minhas Vendas</h2>
        <div style="font-size:13px;color:var(--text-secondary);">${todos.length} pedidos · Faturamento: ${_pR$(fat)}</div>
      </div>

      ${_portalFiltroBar()}

      <div id="portal-vendas-lista"></div>
    </div>
  `;

  _renderPortalVendasLista(todos, custos);
});

function _renderPortalVendasLista(todos, custos) {
  const cont = document.getElementById('portal-vendas-lista');
  if (!cont) return;

  if (!todos.length) {
    cont.innerHTML = `
      <div style="background:var(--bg-surface);border:1px solid var(--border);border-radius:12px;padding:60px;text-align:center;color:var(--text-secondary);">
        <div style="font-size:40px;margin-bottom:12px;">📦</div>
        <div style="font-size:15px;font-weight:600;">Nenhuma venda no período</div>
      </div>`;
    return;
  }

  // Agrupa por data (campo p.data já vem formatado de glr_vendas_cache)
  const grupos = {};
  for (const p of todos) { const k = p.data || '—'; if (!grupos[k]) grupos[k] = []; grupos[k].push(p); }

  // Ordena grupos por data desc
  const gruposOrdenados = Object.entries(grupos).sort(([,a],[,b]) => (b[0]?.dataTs||0)-(a[0]?.dataTs||0));

  cont.innerHTML = `<div style="background:var(--bg-surface);border:1px solid var(--border);border-radius:12px;overflow:hidden;">
    ${gruposOrdenados.map(([data, peds]) => {
      const fatGrupo = peds.filter(p=>!_isCancelPortal(p.status)).reduce((s,p)=>s+(parseFloat(p.valor)||0),0);
      const lucroGrupo = peds.filter(p=>!_isCancelPortal(p.status)).reduce((s,p)=>s+_portalCalcLucro(p,custos).lucro,0);
      const margemGrupo = fatGrupo > 0 ? (lucroGrupo/fatGrupo*100) : 0;
      return `
      <div>
        <div style="display:flex;align-items:center;gap:12px;padding:10px 16px;background:var(--bg-base);border-bottom:1px solid var(--border);">
          <span style="font-size:13px;font-weight:700;color:var(--text-primary);">${data}</span>
          <span style="font-size:11px;color:var(--text-secondary);">${peds.length} pedidos</span>
          <span style="margin-left:auto;font-size:12px;color:var(--cyan);font-weight:600;">${_pR$(fatGrupo)}</span>
          <span style="font-size:12px;font-weight:700;color:${_pCorMargem(margemGrupo)};">Lucro ${_pR$(lucroGrupo)} · ${_pN(margemGrupo,1)}%</span>
        </div>
        <div style="display:grid;--cols:2fr 50px 105px 105px 90px 90px;padding:6px 16px;background:var(--bg-base);border-bottom:1px solid var(--border);">
          ${['ITEM','QTD','TOTAL','LÍQ. MP','LUCRO','MARGEM'].map((h,i)=>
            `<div style="font-size:10px;color:var(--text-secondary);font-weight:700;text-align:${i<=1?'left':'right'};white-space:nowrap;">${h}</div>`).join('')}
        </div>
        ${peds.map(p => _renderPortalVendaRow(p, custos)).join('')}
      </div>`;
    }).join('')}
  </div>`;

  cont.querySelectorAll('.portal-row-click').forEach(row => {
    row.addEventListener('click', () => {
      const id = row.dataset.id;
      _portalVendasExpandido = _portalVendasExpandido === id ? null : id;
      _renderPortalVendasLista(todos, custos);
    });
  });
}

function _renderPortalVendaRow(p, custos) {
  const l = _portalCalcLucro(p, custos);
  const exp = _portalVendasExpandido === p.id;
  const cor = _PORTAL_PLAT_COR[p.plataforma] || 'var(--text-muted)';
  const isCancelled = _isCancelPortal(p.status);
  const img = p.imagem
    ? `<img src="${p.imagem}" style="width:40px;height:40px;object-fit:cover;border-radius:6px;flex-shrink:0;" onerror="this.style.display='none'">`
    : `<div style="width:40px;height:40px;background:var(--bg-base);border-radius:6px;flex-shrink:0;display:flex;align-items:center;justify-content:center;font-size:18px;">${p.plataforma==='Shopee'?'🟠':'🟡'}</div>`;

  return `
  <div style="border-bottom:1px solid var(--border);">
    <div class="portal-row-click" data-id="${p.id}" style="display:grid;--cols:2fr 50px 105px 105px 90px 90px;padding:10px 16px;align-items:center;cursor:pointer;">
      <div style="display:flex;align-items:center;gap:10px;min-width:0;">
        ${img}
        <div style="min-width:0;">
          <div style="font-size:12px;font-weight:600;color:var(--text-primary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:280px;" title="${(p.produto||'').replace(/"/g,'&quot;')}">${p.produto||'—'}</div>
          <div style="font-size:10px;color:var(--text-secondary);margin-top:2px;display:flex;gap:6px;align-items:center;">
            <span style="color:${cor};font-weight:600;">${p.plataforma}</span>
            <span>${p.id}</span>
            ${isCancelled ? '<span style="background:var(--red-bg);color:var(--red);padding:1px 6px;border-radius:8px;font-size:9px;font-weight:600;">● Cancelado</span>' : ''}
          </div>
        </div>
      </div>
      <div style="text-align:left;font-size:13px;color:var(--text-secondary);">${p.qtd||1}</div>
      <div style="text-align:right;font-size:13px;font-weight:700;color:var(--cyan);">${_pR$(l.receita)}</div>
      <div style="text-align:right;font-size:13px;font-weight:700;color:var(--purple);">${l.liquido!=null?_pR$(l.liquido):'—'}</div>
      <div style="text-align:right;font-size:13px;font-weight:700;color:${_pCorMargem(l.margem)};">${_pR$(l.lucro)}</div>
      <div style="text-align:right;">
        <span style="background:color-mix(in srgb,${_pCorMargem(l.margem)} 13%,transparent);color:${_pCorMargem(l.margem)};padding:3px 8px;border-radius:20px;font-size:11px;font-weight:700;">${_pN(l.margem,1)}%</span>
      </div>
    </div>
    ${exp ? _renderPortalVendaDetalhe(p, l) : ''}
  </div>`;
}

function _renderPortalVendaDetalhe(p, l) {
  const tx = p.taxas || {};
  const hasEscrow = p.taxas != null;
  const n = v => parseFloat(v) || 0;
  const ml = p.plataforma === 'Mercado Livre' && hasEscrow;
  // ML: mesma ordem do "Informações da venda", fechando no "Total a receber"
  const cupom = ml ? n(tx.cupomVendedor) : 0, parc = ml ? n(tx.parcelamento) : 0, bonus = ml ? n(tx.bonificacaoTarifa) : 0;
  const freteComp = ml && tx.frete != null ? n(tx.freteComprador) : 0;
  const outrasML = ml && l.liquido != null && tx.frete != null ? (l.receita - l.liquido) - (n(tx.comissao) + n(tx.frete) + cupom) : 0;
  const linhas = ml ? [
    { label:'Produto', v: l.receita, cor:'var(--cyan)', sinal:'+' },
    parc>0  ? { label:'Acréscimo por parcelamento', v: parc, cor:'var(--green)', sinal:'+' } : null,
    parc>0  ? { label:'Taxa de parcelamento', v: -parc, cor:'var(--red)', sinal:'-' } : null,
    cupom>0 ? { label:'Desconto de cupom do vendedor', v: -cupom, cor:'var(--red)', sinal:'-' } : null,
    n(tx.comissao)+bonus>0 ? { label:'Tarifa de venda', v: -(n(tx.comissao) + bonus), cor:'var(--red)', sinal:'-' } : null,
    bonus>0 ? { label:'Bonificação da tarifa', v: bonus, cor:'var(--green)', sinal:'+' } : null,
    freteComp>0 ? { label:'Envio pago pelo comprador', v: freteComp, cor:'var(--green)', sinal:'+' } : null,
    freteComp>0 ? { label:'Envio do comprador repassado ao Mercado Envios', v: -freteComp, cor:'var(--orange)', sinal:'-' } : null,
    tx.frete>0 ? { label:tx.freteHistorico ? 'Frete estimado pelo histórico' : 'Envio por conta do vendedor', v: -n(tx.frete), cor:'var(--orange)', sinal:'-' } : null,
    Math.abs(outrasML)>0.01 ? { label: outrasML>0 ? 'Outras taxas ML' : 'Outros créditos ML', v: -outrasML, cor: outrasML>0?'var(--red)':'var(--green)', sinal: outrasML>0?'-':'+' } : null,
    l.liquido!=null ? { label: tx.fretePendente ? 'Parcial sem frete' : tx.estimado ? 'Líquido estimado' : 'Total a receber', v:l.liquido, cor:'var(--purple)', sinal:'=', bold:true } : null,
  ] : [
    { label:'Total do Pedido', v: l.receita, cor:'var(--cyan)', sinal:'+' },
    tx.comissao>0    ? { label:'Comissão',       v:-tx.comissao,    cor:'var(--red)', sinal:'-' } : null,
    tx.taxaServico>0 ? { label:'Taxa de Serviço', v:-tx.taxaServico, cor:'var(--red)', sinal:'-' } : null,
    tx.frete>0       ? { label:'Frete',           v:-Math.abs(tx.frete), cor:'var(--orange)', sinal:'-' } : null,
    tx.voucher>0     ? { label:'Voucher',         v: tx.voucher,     cor:'var(--green)', sinal:'+' } : null,
    l.liquido!=null  ? { label:'Líquido (após taxas)', v:l.liquido, cor:'var(--purple)', sinal:'=', bold:true } : null,
  ];
  linhas.push(
    { label:'Custo do Produto', v:-l.custo, cor:'var(--red)', sinal:'-' },
    l.impVal>0 ? { label:`Imposto${l.impDeEscrow?' (escrow)':l.impPct?` (${l.impPct}%)`:''}`, v:-l.impVal, cor:'var(--yellow)', sinal:'-' } : null,
    l.outros>0 ? { label:'Outros custos', v:-l.outros, cor:'var(--red)', sinal:'-' } : null,
    l.extra   ? { label:'Linhas extras', v:-l.extra, cor: l.extra>0?'var(--red)':'var(--green)', sinal: l.extra>0?'-':'+' } : null,
    { label:'✅ Lucro Bruto', v:l.lucro, cor:_pCorMargem(l.margem), sinal: l.lucro>=0?'+':'-', bold:true },
  );
  const linhasOk = linhas.filter(Boolean);

  return `
  <div style="display:flex;background:var(--bg-base);border-top:1px solid var(--border);flex-wrap:wrap;">
    <div style="flex:1;min-width:260px;padding:16px 20px;border-right:1px solid var(--border);">
      <div style="font-size:10px;color:var(--text-secondary);font-weight:700;text-transform:none;margin-bottom:10px;">Detalhes do Pedido</div>
      <div style="display:flex;gap:20px;flex-wrap:wrap;margin-bottom:14px;">
        <div><div style="font-size:10px;color:var(--text-secondary);">ID</div><div style="font-size:12px;color:var(--text-primary);">${p.id}</div></div>
        <div><div style="font-size:10px;color:var(--text-secondary);">Plataforma</div><div style="font-size:12px;color:var(--text-primary);font-weight:600;">${p.plataforma}</div></div>
        <div><div style="font-size:10px;color:var(--text-secondary);">Data</div><div style="font-size:12px;color:var(--text-primary);">${p.data}</div></div>
        <div><div style="font-size:10px;color:var(--text-secondary);">Status</div><div style="font-size:12px;color:var(--text-primary);">${p.status||'—'}</div></div>
      </div>
      ${p.itens && p.itens.length ? `
      <div style="font-size:10px;color:var(--text-secondary);font-weight:700;text-transform:none;margin-bottom:8px;">Itens</div>
      ${p.itens.map(it=>`
        <div style="display:flex;align-items:center;gap:8px;padding:6px 0;border-bottom:1px solid var(--border);">
          ${it.imagem?`<img src="${it.imagem}" style="width:32px;height:32px;object-fit:cover;border-radius:5px;flex-shrink:0;">` : ''}
          <div style="flex:1;font-size:12px;color:var(--text-secondary);min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${it.nome}</div>
          <div style="font-size:11px;color:var(--text-secondary);flex-shrink:0;">x${it.qtd}</div>
          <div style="font-size:12px;color:var(--cyan);font-weight:600;flex-shrink:0;">${_pR$(it.preco)}</div>
        </div>`).join('')}` : ''}
    </div>
    <div style="width:280px;flex-shrink:0;padding:16px 20px;">
      <div style="font-size:10px;color:var(--text-secondary);font-weight:700;text-transform:none;margin-bottom:10px;">
        Composição do Lucro ${hasEscrow ? '<span style="color:var(--purple);font-size:9px;background:#8b5cf622;padding:1px 6px;border-radius:8px;margin-left:4px;">dados da API</span>' : ''}
      </div>
      ${linhasOk.map(r=>`
        <div style="display:flex;justify-content:space-between;align-items:center;padding:6px 0;border-bottom:1px solid var(--border);">
          <span style="font-size:12px;${r.bold?'font-weight:700;color:var(--text-primary);':'color:var(--text-secondary);'}">${r.label}</span>
          <span style="font-size:13px;font-weight:${r.bold?'800':'600'};color:${r.cor};">${r.sinal==='='?'= ':r.sinal==='+'?'+':'-'}${_pR$(Math.abs(r.v))}</span>
        </div>`).join('')}
      <div style="margin-top:10px;padding-top:10px;border-top:2px solid var(--border);display:flex;justify-content:space-between;align-items:center;">
        <span style="font-size:12px;color:var(--text-secondary);">Margem s/ receita</span>
        <span style="font-size:18px;font-weight:700;color:${_pCorMargem(l.margem)};">${_pN(l.margem,1)}%</span>
      </div>
    </div>
  </div>`;
}

// ─────────────────────────────────────────────────────────────
// PÁGINA: Curva ABC
// ─────────────────────────────────────────────────────────────
Router.register('portal-abc', (params, el) => {
  const cfg   = window._portalConfig || {};
  const ativos = _portalPedidos().filter(p => !_isCancelPortal(p.status));

  // Agrupa por PRODUTO real (item a item) — corrige pedidos com múltiplos produtos
  const itens = _portalItens(ativos);
  const prodMap = {};
  for (const it of itens) {
    const nome = it.nome;
    if (!prodMap[nome]) prodMap[nome] = { fat:0, qtd:0, imagem:'' };
    prodMap[nome].fat += it.valor;
    prodMap[nome].qtd += it.qtd;
    if (!prodMap[nome].imagem && it.imagem) prodMap[nome].imagem = it.imagem;
  }

  const total = Object.values(prodMap).reduce((s,d)=>s+d.fat, 0);
  const sorted = Object.entries(prodMap).sort((a,b)=>b[1].fat-a[1].fat);

  // Classifica ABC
  let acum = 0;
  const classificados = sorted.map(([nome, d]) => {
    acum += d.fat;
    const pctAcum = total > 0 ? acum/total*100 : 0;
    const pctProd = total > 0 ? d.fat/total*100 : 0;
    const cls = pctAcum <= 80 ? 'A' : pctAcum <= 95 ? 'B' : 'C';
    return { nome, fat: d.fat, qtd: d.qtd, imagem: d.imagem, pctProd, pctAcum, cls };
  });

  const countA = classificados.filter(p=>p.cls==='A').length;
  const countB = classificados.filter(p=>p.cls==='B').length;
  const countC = classificados.filter(p=>p.cls==='C').length;
  const fatA   = classificados.filter(p=>p.cls==='A').reduce((s,p)=>s+p.fat,0);
  const fatB   = classificados.filter(p=>p.cls==='B').reduce((s,p)=>s+p.fat,0);
  const fatC   = classificados.filter(p=>p.cls==='C').reduce((s,p)=>s+p.fat,0);

  const clsCfg = {
    A: {cor:'var(--green)', bg:'var(--green-bg)', desc:'80% do faturamento'},
    B: {cor:'var(--yellow)', bg:'var(--yellow-bg)', desc:'15% do faturamento'},
    C: {cor:'var(--red)', bg:'var(--red-bg)', desc:'5% do faturamento'},
  };

  const rows = classificados.map((p, i) => {
    const c = clsCfg[p.cls];
    const img = p.imagem
      ? `<img src="${p.imagem}" style="width:32px;height:32px;object-fit:cover;border-radius:5px;flex-shrink:0;" onerror="this.style.display='none'">`
      : `<div style="width:32px;height:32px;background:var(--bg-base);border-radius:5px;flex-shrink:0;display:flex;align-items:center;justify-content:center;font-size:14px;">📦</div>`;
    return `
      <tr style="border-bottom:1px solid var(--border);">
        <td style="padding:10px 12px;text-align:center;font-size:13px;color:var(--text-secondary);">${i+1}</td>
        <td style="padding:10px 12px;font-size:12px;color:var(--text-primary);">
          <div style="display:flex;align-items:center;gap:8px;max-width:280px;">
            ${img}
            <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${p.nome}">${p.nome}</span>
          </div>
        </td>
        <td style="padding:10px 12px;text-align:right;font-size:12px;font-weight:600;color:var(--text-primary);">${_pR$(p.fat)}</td>
        <td style="padding:10px 12px;text-align:center;font-size:12px;color:var(--text-secondary);">${_pN(p.qtd)} un.</td>
        <td style="padding:10px 12px;text-align:center;font-size:12px;color:var(--text-secondary);">${_pN(p.pctProd,1)}%</td>
        <td style="padding:10px 12px;text-align:center;font-size:12px;color:var(--text-secondary);">${_pN(p.pctAcum,1)}%</td>
        <td style="padding:10px 12px;text-align:center;">
          <span style="background:${c.bg};color:${c.cor};border-radius:99px;padding:3px 14px;font-size:12px;font-weight:700;">${p.cls}</span>
        </td>
      </tr>`;
  }).join('');

  el.innerHTML = `
    <div style="padding:24px;max-width:1200px;margin:0 auto;">
      <div style="margin-bottom:16px;">
        <h2 style="font-size:20px;font-weight:700;margin:0 0 4px;color:var(--text-primary);">Curva ABC de Produtos</h2>
        <div style="font-size:13px;color:var(--text-secondary);">${sorted.length} produtos analisados · Faturamento total: ${_pR$(total)}</div>
      </div>

      ${_portalFiltroBar()}

      <!-- Resumo ABC -->
      <div style="display:grid;--cols:repeat(3,1fr);gap:16px;margin-bottom:24px;">
        <div style="background:var(--green-bg);border:1px solid color-mix(in srgb,var(--green) 28%,transparent);border-radius:12px;padding:20px;text-align:center;">
          <div style="font-size:32px;font-weight:700;color:var(--green);">A</div>
          <div style="font-size:13px;font-weight:700;color:var(--green);margin:4px 0;">${countA} produto(s)</div>
          <div style="font-size:18px;font-weight:700;color:var(--text-primary);">${_pR$(fatA)}</div>
          <div style="font-size:11px;color:var(--green);margin-top:4px;">Foco total — ${_pN(total>0?fatA/total*100:0,1)}% do faturamento</div>
        </div>
        <div style="background:var(--yellow-bg);border:1px solid color-mix(in srgb,var(--yellow) 28%,transparent);border-radius:12px;padding:20px;text-align:center;">
          <div style="font-size:32px;font-weight:700;color:var(--yellow);">B</div>
          <div style="font-size:13px;font-weight:700;color:var(--yellow);margin:4px 0;">${countB} produto(s)</div>
          <div style="font-size:18px;font-weight:700;color:var(--text-primary);">${_pR$(fatB)}</div>
          <div style="font-size:11px;color:var(--yellow);margin-top:4px;">Monitorar — ${_pN(total>0?fatB/total*100:0,1)}% do faturamento</div>
        </div>
        <div style="background:var(--red-bg);border:1px solid color-mix(in srgb,var(--red) 28%,transparent);border-radius:12px;padding:20px;text-align:center;">
          <div style="font-size:32px;font-weight:700;color:var(--red);">C</div>
          <div style="font-size:13px;font-weight:700;color:var(--red);margin:4px 0;">${countC} produto(s)</div>
          <div style="font-size:18px;font-weight:700;color:var(--text-primary);">${_pR$(fatC)}</div>
          <div style="font-size:11px;color:var(--red);margin-top:4px;">Revisar — ${_pN(total>0?fatC/total*100:0,1)}% do faturamento</div>
        </div>
      </div>

      <!-- Tabela -->
      <div style="background:var(--bg-surface);border:1px solid var(--border);border-radius:12px;overflow:hidden;">
        ${sorted.length > 0 ? `
          <div style="overflow-x:auto;">
            <table style="width:100%;border-collapse:collapse;">
              <thead>
                <tr style="background:var(--bg-base);border-bottom:2px solid var(--border);">
                  <th style="padding:10px 12px;text-align:center;font-size:11px;font-weight:700;color:var(--text-secondary);">#</th>
                  <th style="padding:10px 12px;text-align:left;font-size:11px;font-weight:700;color:var(--text-secondary);">PRODUTO</th>
                  <th style="padding:10px 12px;text-align:right;font-size:11px;font-weight:700;color:var(--text-secondary);">FATURAMENTO</th>
                  <th style="padding:10px 12px;text-align:center;font-size:11px;font-weight:700;color:var(--text-secondary);">QTD</th>
                  <th style="padding:10px 12px;text-align:center;font-size:11px;font-weight:700;color:var(--text-secondary);">% PRODUTO</th>
                  <th style="padding:10px 12px;text-align:center;font-size:11px;font-weight:700;color:var(--text-secondary);">% ACUMULADO</th>
                  <th style="padding:10px 12px;text-align:center;font-size:11px;font-weight:700;color:var(--text-secondary);">CLASSE</th>
                </tr>
              </thead>
              <tbody>${rows}</tbody>
            </table>
          </div>` : `
          <div style="text-align:center;padding:60px;color:var(--text-secondary);">
            <div style="font-size:40px;margin-bottom:12px;">📈</div>
            <div style="font-size:15px;font-weight:600;">Nenhum dado no período</div>
          </div>`}
      </div>

      <div style="margin-top:12px;font-size:11px;color:var(--text-secondary);">
        A = produtos que representam 80% do faturamento · B = próximos 15% · C = últimos 5%
      </div>
    </div>
  `;
});
