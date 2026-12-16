// ============================================================
// GLR Consultoria — Central de Promoções
// Mercado Livre aqui; a Shopee (descontos, relâmpago e cupons) fica em
// js/promocoes-shopee.js, aberta pelo seletor de marketplace no topo.
// ============================================================
(function() {

let contasSel  = [];   // contas ML carregadas
let contaAtual = null; // conta selecionada
let promocoes  = [];   // últimas promoções buscadas

const lerPref = chave => { try { return localStorage.getItem(chave); } catch { return null; } };
const salvarPref = (chave, valor) => { try { localStorage.setItem(chave, valor); } catch {} };
const escPM = valor => String(valor ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
let mktPromo = 'ml', abaPromo = 'agente';
let paginaPromo = 0;
let campReq = 0;

function carregarAbaML() {
  if (mktPromo !== 'ml') return;
  if (abaPromo === 'agente' && !window._portalConfig) return carregarAgentePromo();
  if (!contaAtual) { renderVazio(); PM.limpar(); return; }
  if (abaPromo === 'camp') return buscarPromocoes();
  if (abaPromo === 'auto') return PM.carregar(false);
}

function renderPage(params, container) {
  paginaPromo++;
  campReq++;
  const portal = !!window._portalConfig;
  const aba = lerPref('glr_promo_aba');
  mktPromo = !portal && lerPref('glr_promo_mkt') === 'shopee' ? 'shopee' : 'ml';
  abaPromo = portal ? 'auto' : ['auto','camp'].includes(aba) ? aba : 'agente';
  contaAtual = null;
  promocoes = [];
  container.innerHTML = `<div id="promo-root" style="padding:24px;max-width:1400px;margin:0 auto;"></div>`;
  renderShell();
  PM.limpar();
  if (mktPromo === 'ml') abrirML();
  else abrirShopee();
}

function abrirShopee() {
  if (window.PromoShopee) window.PromoShopee.abrir();
  else document.getElementById('pm-shopee').textContent = 'A aba Shopee não carregou. Atualize a página para tentar novamente.';
}

function abrirML() {
  if (abaPromo === 'agente') carregarAgentePromo();
  else void carregarAbaML();
  if (document.getElementById('promo-sel-conta')?.dataset.pronto !== '1') carregarContas();
}

window._pmMkt = m => {
  if (!['ml','shopee'].includes(m) || window._portalConfig || m === mktPromo) return;
  mktPromo = m; salvarPref('glr_promo_mkt', m);
  const ml = document.getElementById('pm-ml'), sh = document.getElementById('pm-shopee');
  if (ml) ml.style.display = m === 'ml' ? '' : 'none';
  if (sh) sh.style.display = m === 'shopee' ? '' : 'none';
  document.querySelectorAll('.pm-mkt button').forEach(b => b.classList.toggle('on', b.dataset.mkt === m));
  if (m === 'shopee') abrirShopee();
  else abrirML();
};

function renderShell() {
  const root = document.getElementById('promo-root');
  if (!root) return;
  root.innerHTML = `
    ${window._portalConfig ? '' : `<div class="pm-mkt" role="tablist" aria-label="Marketplace">
      <button data-mkt="ml" class="${mktPromo === 'ml' ? 'on' : ''}" onclick="window._pmMkt('ml')">${GLR.iconeMkt ? GLR.iconeMkt('ml') : ''}<span class="mkt-sem-icone">Mercado Livre</span></button>
      <button data-mkt="shopee" class="${mktPromo === 'shopee' ? 'on' : ''}" onclick="window._pmMkt('shopee')">${GLR.iconeMkt ? GLR.iconeMkt('shopee') : ''}<span class="mkt-sem-icone">Shopee</span></button>
    </div>
    <style>.pm-mkt{display:inline-flex;gap:4px;padding:4px;border:1px solid var(--border);border-radius:99px;background:var(--bg-card);margin-bottom:16px}.pm-mkt button{display:inline-flex;align-items:center;gap:6px;border:none;background:none;color:var(--text-secondary);border-radius:99px;padding:7px 16px;font-size:13px;font-weight:700;cursor:pointer;font-family:inherit}.pm-mkt button.on{background:var(--text-primary);color:var(--bg-card)}</style>`}
    <div id="pm-shopee" style="${mktPromo === 'shopee' ? '' : 'display:none'}"></div>
    <div id="pm-ml" style="${mktPromo === 'ml' ? '' : 'display:none'}">
    <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:12px;margin-bottom:24px;">
      <div class="ajuda">Mercado Livre — promoções por anúncio com margem antes de Ads, campanhas e cupons.</div>
      <select id="promo-sel-conta" class="form-input" style="border-radius:99px;padding:7px 14px;min-width:200px;">
        <option value="">Carregando contas...</option>
      </select>
      <span id="pm-contas-erro" role="alert" hidden>Falha ao buscar contas. <button class="btn btn-secondary btn-sm" onclick="window._pmRecarregarContas()">Tentar de novo</button></span>
    </div>
    <div class="pm-abas">
      ${window._portalConfig ? '' : `<button id="pm-aba-agente" class="pm-aba ${abaPromo === 'agente' ? 'on' : ''}" onclick="window._pmAba('agente')">Sugestões do agente</button>`}
      <button id="pm-aba-auto" class="pm-aba ${abaPromo === 'auto' ? 'on' : ''}" onclick="window._pmAba('auto')">Promoções por anúncio</button>
      ${window._portalConfig ? '' : `<button id="pm-aba-camp" class="pm-aba ${abaPromo === 'camp' ? 'on' : ''}" onclick="window._pmAba('camp')">Campanhas e cupons</button>`}
    </div>
    <style>.pm-abas{display:flex;gap:6px;margin-bottom:16px;flex-wrap:wrap}.pm-aba{border:1px solid var(--border);background:var(--bg-card);color:var(--text-secondary);border-radius:99px;padding:7px 14px;font-size:13px;font-weight:600;cursor:pointer;font-family:inherit}.pm-aba.on{background:var(--accent);border-color:var(--accent);color:#fff}</style>
    <div id="pm-agente" style="${abaPromo === 'agente' ? '' : 'display:none'}"></div>
    <div id="pm-auto" style="${abaPromo === 'auto' ? '' : 'display:none'}"></div>
    <div id="promo-body" style="${abaPromo === 'camp' ? '' : 'display:none'}">
      <div style="text-align:center;padding:80px;color:var(--text-secondary);">
        <div style="font-size:48px;margin-bottom:12px;">🏷️</div>
        <div style="font-size:16px;font-weight:600;">Selecione uma conta Mercado Livre</div>
      </div>
    </div>
    </div>
  `;
}

async function carregarContas() {
  const sel = document.getElementById('promo-sel-conta');
  if (!sel || sel.dataset.pronto === '1' || sel.dataset.carregando) return;
  const pagina = paginaPromo;
  const erro = document.getElementById('pm-contas-erro');
  sel.dataset.carregando = '1';
  if (erro) erro.hidden = true;
  try {
    const contas = await MarketplaceAPI.listAccounts();
    if (pagina !== paginaPromo || document.getElementById('promo-sel-conta') !== sel) return;
    if (!Array.isArray(contas)) throw new Error('Resposta inválida da integração.');
    contasSel = contas.filter(c => ['mercadolivre','ml','meli'].includes(c.marketplace));
    const nicks = (() => { try { return JSON.parse(localStorage.getItem('glr_mc_nicknames')||'{}') || {}; } catch { return {}; } })();
    const nomeConta = c => nicks[c.external_id] || c.tags?.[0]?.name || c.nickname || c.name || c.external_id;
    sel.innerHTML = `<option value="">${contasSel.length ? '— Selecione a conta —' : 'Nenhuma conta Mercado Livre disponível'}</option>` +
      contasSel.map((c, i) => `<option value="${i}">${escPM(nomeConta(c))}</option>`).join('');
    const ativar = (idx, manual) => {
      contaAtual = idx === '' ? null : contasSel[Number(idx)] || null;
      campReq++;
      promocoes = [];
      PM.limpar();
      if (contaAtual && manual) {
        salvarPref('glr_promo_ultima_conta', contaAtual.external_id);
        GLR.ctx?.definirPorConta('ml', contaAtual.external_id);
      }
      if (abaPromo !== 'agente') void carregarAbaML();
    };
    const ajuste = GLR.ctx?.ajustarSeletor?.(sel, { conta: op => {
      const c = op.value === '' ? null : contasSel[Number(op.value)];
      return c ? { mkt:'ml', id:c.external_id } : null;
    }, disparar:false, vazio:'Este cliente não tem conta do Mercado Livre' });
    if (!ajuste || ajuste.n) {
      const anterior = contasSel.findIndex(c => String(c.external_id) === lerPref('glr_promo_ultima_conta'));
      if (anterior >= 0 && [...sel.options].some(op => op.value === String(anterior))) sel.value = String(anterior);
      else if (!ajuste && contasSel.length === 1) sel.value = '0';
    }
    sel.addEventListener('change', e => ativar(e.target.value, true));
    sel.dataset.pronto = '1';
    ativar(sel.value, false);
  } catch (e) {
    if (pagina !== paginaPromo || document.getElementById('promo-sel-conta') !== sel) return;
    sel.innerHTML = '<option value="">Não foi possível carregar as contas</option>';
    if (erro) erro.hidden = false;
  } finally { delete sel.dataset.carregando; }
}
window._pmRecarregarContas = carregarContas;


// ============================================================
// Promoções por anúncio, batendo na margem
// ------------------------------------------------------------
// Para cada anúncio ativo: promoções em que ele pode entrar (ml_item_promotions,
// com faixa de preço permitida e preço sugerido pelo ML), preço, "você recebe"
// e margem antes de Ads, considerando os custos de Vendas:
//   recebe = preço − tarifa de venda do ML naquele preço (ml_listing_fees) − frete
//   lucro  = recebe − custo do produto − imposto da conta − despesas extras de Vendas
// Custo: catálogo de Vendas (glr_vendas_custo_catalogo, chave = id do anúncio);
// se faltar, a linha pede o custo e salva no MESMO catálogo (vale em Vendas).
// Frete: o custo EXATO que o ML cobra do vendedor naquele preço
// (/users/{id}/shipping_options/free?item_id&item_price) — varia por faixa de
// preço (ex.: R$ 10,05 a R$ 40, R$ 49,75 a R$ 100, R$ 70,95 a R$ 212), então é
// consultado em cada preço avaliado. Sem média, sem estimativa.
// ============================================================
const PM = (() => {
  const TIPO = { LIGHTNING: 'Relâmpago', PRICE_DISCOUNT: 'Desconto próprio', DEAL: 'Campanha ML', SELLER_CAMPAIGN: 'Campanha própria', SMART: 'Oferta inteligente', PRICE_MATCHING: 'Preço competitivo', DOD: 'Oferta do dia', MARKETPLACE_CAMPAIGN: 'Campanha ML', UNHEALTHY_STOCK: 'Estoque parado', VOLUME: 'Desconto por volume', PRE_NEGOTIATED: 'Pré-negociada', SELLER_COUPON_CAMPAIGN: 'Cupom do vendedor', SMART_LIGHTNING: 'Relâmpago co-participado', BANK: 'Desconto no Pix' };
  const PRECO_FIXO = new Set(['SMART', 'PRICE_MATCHING', 'PRE_NEGOTIATED', 'UNHEALTHY_STOCK']); // preço definido pelo ML
  let st = { conta: null, carregando: false, progresso: '', itens: [], erro: null, filtro: 'todos', escolha: {}, aplicando: {}, resultado: {}, emLote: false, sel: {}, massaAlvo: 'escolhida', massaMargem: '', massa: null };
  let geracaoPM = 0;
  const taxaCache = {}; // `${cat}|${tipo}|${preço<79 ? preço : 'pct'}` → { pct, fixo }
  const freteCache = {}; // `${item}|${preço}` → custo do frete para o vendedor
  const R = v => (parseFloat(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const h = t => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const lerJSON = (k, d) => { try { return JSON.parse(localStorage.getItem(k) || '') ?? d; } catch (e) { return d; } };
  const meliDe = c => String(c.param_to_use?.meliUserId || c.external_id);
  const margemMin = () => { const v = parseFloat(lerJSON('glr_promo_margem_min', {})[contaAtual?.external_id]); return isNaN(v) ? 15 : v; };
  async function tentar(fn, n = 3) {
    for (let i = 0; ; i++) {
      try { return await fn(); }
      catch (e) { if (i >= n - 1 || /404|not.?found/i.test(e.message)) throw e; await new Promise(r => setTimeout(r, 700 * (i + 1))); }
    }
  }
  async function mapLimit(lista, lim, fn) {
    let i = 0;
    await Promise.all(Array.from({ length: Math.min(lim, lista.length) }, async () => { while (i < lista.length) { const k = i++; await fn(lista[k], k); } }));
  }

  // Tarifa de venda do ML num preço: % (por categoria/tipo de anúncio) + fixo (abaixo de R$ 79)
  async function taxa(it, preco) {
    const k = `${it.cat}|${it.tipo}|${preco < 79 ? preco.toFixed(2) : 'pct'}`;
    if (!taxaCache[k]) {
      const r = await tentar(() => MarketplaceAPI.call('ml_listing_fees', { meliUserId: st.meli, price: preco, category_id: it.cat, listing_type_id: it.tipo }));
      const d = r?.data || r || {};
      taxaCache[k] = { pct: parseFloat(d.sale_fee_details?.percentage_fee) || 0, fixo: parseFloat(d.sale_fee_details?.fixed_fee) || 0 };
    }
    return taxaCache[k];
  }

  // Frete exato cobrado do vendedor no preço (anúncio fora do Mercado Envios = 0)
  async function frete(it, preco) {
    if (!it.mercadoEnvios) return 0;
    const k = `${it.id}|${preco.toFixed(2)}`;
    if (freteCache[k] == null) {
      let v;
      if (window._portalConfig) v = parseFloat((await apiPromos({ acao: 'frete', conta: st.meli, item_id: it.id, preco: preco.toFixed(2) })).frete);
      else { const r = await tentar(() => MarketplaceAPI.call('raw', { method: 'GET', path: `/users/${st.meli}/shipping_options/free?item_id=${it.id}&item_price=${preco.toFixed(2)}`, meliUserId: st.meli })); v = parseFloat((r?.data || r)?.coverage?.all_country?.list_cost); }
      if (isNaN(v)) throw new Error('o ML não informou o frete deste anúncio');
      freteCache[k] = v;
    }
    return freteCache[k];
  }
  // Busca rápida no servidor (api/promos.js): anúncios + promoções + tarifas + fretes, guardados até 6 h
  async function apiPromos(corpo) {
    const r = await window.glrApiFetch('/api/promos', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
    const j = await r.json().catch(() => ({ error: `HTTP ${r.status}` }));
    if (!r.ok || j.error) throw new Error(j.error || `HTTP ${r.status}`);
    return j;
  }
  async function custosNoPreco(it, preco) { const [tx, fr] = await Promise.all([taxa(it, preco), frete(it, preco)]); return { tx, fr }; }

  // Despesas que Vendas aplica a todo pedido (imposto da conta + linhas extras)
  function despesas() {
    const aliq = parseFloat(lerJSON('glr_aliquotas', {})[contaAtual.external_id]) || 0;
    let pct = 0, fixo = 0;
    for (const l of lerJSON('glr_vendas_linhas', [])) { if (l.tipo === 'pct') pct += parseFloat(l.valor) || 0; else fixo += parseFloat(l.valor) || 0; }
    return { imp: aliq, extraPct: pct, extraFixo: fixo };
  }
  function custoDe(id) { const v = parseFloat(lerJSON('glr_vendas_custo_catalogo', {})[id]); return v > 0 ? v : null; }

  // Conta completa num preço (síncrona: a tarifa já foi buscada antes)
  function conta(it, preco, tx, frete) {
    const tarifa = preco * tx.pct / 100 + tx.fixo;
    const recebe = preco - tarifa - frete;
    const d = despesas();
    const custo = custoDe(it.id);
    if (custo == null) return { preco, tarifa, frete, recebe, custo: null, lucro: null, margem: null };
    // O TACOS da loja não é custo deste anúncio: a margem da promoção é antes de Ads.
    const lucro = recebe - custo - preco * (d.imp + d.extraPct) / 100 - d.extraFixo;
    return { preco, tarifa, frete, recebe, custo, lucro, margem: preco > 0 ? lucro / preco * 100 : null };
  }
  // Menor preço que bate a margem m, com a tarifa e o frete DAQUELE preço:
  // resolve, consulta tarifa/frete no novo preço e repete até estabilizar.
  async function precoParaMargem(it, m, inicial) {
    const custo = custoDe(it.id); if (custo == null) return null;
    const d = despesas();
    let preco = inicial;
    for (let i = 0; i < 5; i++) {
      const { tx, fr } = await custosNoPreco(it, preco);
      const den = 1 - (tx.pct + d.imp + d.extraPct + m) / 100;
      if (den <= 0) return Infinity;
      const novo = Math.ceil((custo + fr + tx.fixo + d.extraFixo) / den * 100) / 100;
      if (Math.abs(novo - preco) < 0.01) return novo;
      preco = novo;
    }
    return preco;
  }

  // Avalia cada promoção candidata: preço recomendado e se bate a margem
  async function avaliar(it) {
    const m = margemMin();
    it.opcoes = [];
    // sem custo não há margem: usa só tarifa/frete já guardados (sem consultar o ML anúncio por anúncio)
    const semCusto = custoDe(it.id) == null;
    const doCache = pr => {
      const tx = taxaCache[`${it.cat}|${it.tipo}|${pr < 79 ? pr.toFixed(2) : 'pct'}`], fr = it.mercadoEnvios ? freteCache[`${it.id}|${pr.toFixed(2)}`] : 0;
      return tx && fr != null ? conta(it, pr, tx, fr) : { preco: pr, tarifa: null, frete: null, recebe: null, custo: null, lucro: null, margem: null };
    };
    for (const p of it.promos.filter(p => p.status === 'candidate')) {
      const { min, max } = window.GLRPromoML.faixa(p, it.preco);
      const fixo = PRECO_FIXO.has(p.type) && parseFloat(p.price) > 0;
      if (/COUPON/.test(p.type)) {
        // Cupom: o preço do anúncio não muda; o comprador ganha o desconto no carrinho, sobre o
        // preço que estiver valendo, e quem paga é o vendedor. A margem é nesse valor pago.
        const vigente = Math.min(it.preco, ...it.promos.filter(x => x.status === 'started' && parseFloat(x.price) > 0).map(x => parseFloat(x.price)));
        const pago = Math.round((p.sub_type === 'FIXED_AMOUNT' ? vigente - (parseFloat(p.fixed_amount) || 0) : vigente * (1 - (parseFloat(p.fixed_percentage) || 0) / 100)) * 100) / 100;
        const rc = await (semCusto ? doCache(pago) : custosNoPreco(it, pago).then(({ tx, fr }) => conta(it, pago, tx, fr)));
        it.opcoes.push({ promo: p, preco: pago, ...rc, bate: rc.margem != null && rc.margem >= m - 0.01, motivo: 'cupom no carrinho, sobre o preço em vigor', desconto: it.preco > 0 ? (1 - pago / it.preco) * 100 : 0 });
        continue;
      }
      if (window.GLRPromoML.ehPix(p.type)) {
        // Desconto no Pix: o anúncio segue no mesmo preço; no Pix o comprador ganha meli% + vendedor%
        // e o vendedor banca a parte dele. A margem é a da venda no Pix: o preço em vigor menos
        // tarifa e frete nesse preço, menos a parte do vendedor (11/12, Mais Casa: 12,6% do vendedor
        // e a tela mostrava a margem como se o desconto fosse de graça).
        const vigente = Math.min(it.preco, ...it.promos.filter(x => x.status === 'started' && parseFloat(x.price) > 0).map(x => parseFloat(x.price)));
        const { meli, vendedor } = window.GLRPromoML.pctPix(p);
        const rc = await (semCusto ? doCache(vigente) : custosNoPreco(it, vigente).then(({ tx, fr }) => conta(it, vigente, tx, fr)));
        const parte = Math.round(vigente * vendedor) / 100;
        const r = { ...rc };
        if (r.recebe != null) r.recebe -= parte;
        if (r.lucro != null) { r.lucro -= parte; r.margem = vigente > 0 ? r.lucro / vigente * 100 : null; }
        const noPix = Math.round(vigente * (1 - (meli + vendedor) / 100) * 100) / 100;
        const pc = v => String(Math.round(v * 100) / 100).replace('.', ',');
        it.opcoes.push({ promo: p, ...r, preco: noPix, precoAnuncio: vigente, partePix: parte, bate: r.margem != null && r.margem >= m - 0.01,
          motivo: `no Pix o comprador ganha ${pc(meli + vendedor)}%: o ML paga ${pc(meli)}% e você ${pc(vendedor)}% (${R(parte)} por venda no Pix)`, desconto: meli + vendedor });
        continue;
      }
      // nunca acima do teto aceito (no relâmpago o sugerido pode passar do preço que o ML aceita)
      const sug = fixo ? parseFloat(p.price) : Math.min(max, parseFloat(p.suggested_discounted_price) || parseFloat(p.price) || max);
      const avaliarEm = async pr => { if (semCusto) return doCache(pr); const { tx, fr } = await custosNoPreco(it, pr); return conta(it, pr, tx, fr); };
      let preco = sug, r = await avaliarEm(sug), motivo = 'preço sugerido pelo ML';
      if (!fixo && r.margem != null && r.margem < m) {
        const alvo = await precoParaMargem(it, m, sug);
        if (alvo != null && alvo <= max) {
          preco = Math.max(min, alvo);
          r = await avaliarEm(preco);
          // faixa de frete pode subir no preço novo: sobe de 1% em 1% até bater (sem passar do máximo)
          for (let i = 0; i < 6 && r.margem < m && preco < max; i++) { preco = Math.min(max, Math.ceil(preco * 1.01 * 100) / 100); r = await avaliarEm(preco); }
          motivo = 'ajustado para bater a margem';
        }
        if (!(r.margem >= m)) {
          // Não deu para bater: mostra o preço com a MELHOR margem possível nessa promoção.
          // O frete muda por faixa (ex.: R$ 11,45 abaixo de R$ 79 e R$ 49,75 acima), então
          // testa também logo abaixo da virada — o menor desconto nem sempre é o melhor.
          const testes = [{ preco, r, motivo }, { preco: sug, r: await avaliarEm(sug), motivo: 'preço sugerido pelo ML' }, { preco: max, r: await avaliarEm(max), motivo: 'menor desconto permitido' }];
          if (78.99 >= min && 78.99 <= max) testes.push({ preco: 78.99, r: await avaliarEm(78.99), motivo: 'abaixo de R$ 79 (frete menor)' });
          const melhorT = testes.reduce((a, t) => (t.r.margem ?? -Infinity) > (a.r.margem ?? -Infinity) ? t : a);
          ({ preco, r } = melhorT); motivo = `${melhorT.motivo} — melhor margem possível, abaixo da mínima`;
        }
      }
      it.opcoes.push({ promo: p, preco, ...r, bate: r.margem != null && r.margem >= m - 0.01, motivo, desconto: it.preco > 0 ? (1 - preco / it.preco) * 100 : 0 });
      // Relâmpago: o candidato traz em price o preço que o ML propõe, em geral mais baixo que o
      // sugerido. Fica como opção para quando o ML recusa o sugerido por credibilidade.
      const proposto = parseFloat(p.price);
      if (window.GLRPromoML.ehRelampago(p.type) && proposto > 0 && proposto >= min && proposto <= max && Math.abs(proposto - preco) > 0.005) {
        const rp = await avaliarEm(proposto);
        it.opcoes.push({ promo: p, preco: proposto, ...rp, bate: rp.margem != null && rp.margem >= m - 0.01, motivo: 'preço que o ML propõe para o relâmpago', desconto: it.preco > 0 ? (1 - proposto / it.preco) * 100 : 0 });
      }
    }
    // Em vigor
    // com duas em vigor (ex.: campanha do ML e desconto próprio) o comprador paga a de menor preço
    const ativa = it.promos.filter(p => p.status === 'started' && parseFloat(p.price) > 0).sort((a, b) => parseFloat(a.price) - parseFloat(b.price))[0];
    if (ativa) { const pr = parseFloat(ativa.price); if (semCusto) it.ativa = { promo: ativa, ...doCache(pr) }; else { const { tx, fr } = await custosNoPreco(it, pr); it.ativa = { promo: ativa, ...conta(it, pr, tx, fr) }; } } else it.ativa = null;
    // Padrão: a que bate a margem com o menor preço (mais competitiva); depois a de maior margem
    const ordem = [...it.opcoes].sort((a, b) => (b.bate - a.bate) || (a.bate ? a.preco - b.preco : (b.margem ?? -999) - (a.margem ?? -999)));
    it.melhor = ordem[0] || null;
    if (st.escolha[it.id] == null || !it.opcoes[st.escolha[it.id]]) st.escolha[it.id] = it.melhor ? it.opcoes.indexOf(it.melhor) : -1;
  }

  async function carregar(forcar) {
    if (!contaAtual) return;
    const meli = meliDe(contaAtual);
    if (!forcar && st.conta === meli && (st.carregando || (st.buscadoEm && !st.erro))) return;
    if (st.emLote && st.conta === meli) return; // não troca a lista no meio da aplicação em massa
    const minha = ++geracaoPM;
    const atual = () => minha === geracaoPM && contaAtual && meliDe(contaAtual) === meli;
    const quem = (await _sb.auth.getSession().catch(() => null))?.data?.session?.user?.id || 'anon';
    if (!atual()) return;
    const chave = `glr_promo_cache2_${quem}_${meli}`; // por usuário: o cache de um login não vale para outro
    st.chaveCache = chave;
    try { Object.keys(localStorage).filter(k => k.startsWith('glr_promo_cache_')).forEach(k => localStorage.removeItem(k)); } catch (e) {} // formato antigo (não separava usuário e guardava erro)
    if (!forcar) {
      const c = lerJSON(chave, null);
      if (c && Array.isArray(c.itens) && Date.now() - c.em < 30 * 60000 && st.conta !== meli) {
        Object.assign(st, { conta: meli, meli, itens: c.itens, erro: null, escolha: {}, resultado: {}, sel: {}, massa: null });
        if (!atual()) return;
        Object.assign(taxaCache, c.taxas || {}); Object.assign(freteCache, c.fretes || {});
        await mapLimit(st.itens, 4, async it => { if (!atual()) return; try { await avaliar(it); } catch (e) { it.erroPromo = e.message; it.opcoes = []; } });
        if (atual()) { st.buscadoEm = c.em; st.guardado = true; render(); }
        return;
      }
    }
    Object.assign(st, { conta: meli, meli, carregando: true, erro: null, itens: [], escolha: {}, resultado: {}, sel: {}, massa: null, progresso: 'listando anúncios ativos…' });
    render();

    try {
      // 1) anúncios + promoções de cada um, buscados no servidor em paralelo (e guardados para os próximos)
      st.progresso = forcar ? 'buscando no Mercado Livre todos os anúncios e as promoções de cada um…' : 'carregando anúncios e promoções…'; render();
      const t0 = Date.now();
      const r = await apiPromos({ acao: 'carregar', conta: meli, forcar: !!forcar });
      if (!atual()) return;
      st.itens = (r.itens || []).map(it => ({ ...it, promos: it.promos || [] }));
      Object.assign(taxaCache, r.taxas || {}); Object.assign(freteCache, r.fretes || {});
      st.buscadoEm = r.em; st.guardado = !!r.guardado; st.falhas = r.falhas || 0; st.tempoBusca = Math.round((Date.now() - t0) / 1000);
      st.progresso = 'calculando margens…'; render();
      await mapLimit(st.itens, 4, async it => { if (!atual()) return; try { await avaliar(it); } catch (e) { it.erroPromo = e.message; it.opcoes = []; } });
      if (!atual()) return;
      if (!st.itens.some(x => x.erroPromo)) { try { localStorage.setItem(chave, JSON.stringify({ em: Date.now(), itens: st.itens.map(({ opcoes, melhor, ativa, erroPromo, ...x }) => x), taxas: taxaCache, fretes: freteCache })); } catch (e) {} }
    } catch (e) { if (!atual()) return; st.erro = e.message || String(e); }
    st.carregando = false;
    render();
  }

  // Aplica a promoção escolhida de um anúncio
  // opDireto: opção vinda da aplicação em massa (pode não ser a escolhida na linha).
  // esperas: releituras no ML depois de enviar (no lote, menos e mais curtas).
  async function aplicar(id, silencioso, opDireto, esperas) {
    const it = st.itens.find(x => x.id === id); if (!it) return false;
    const op = opDireto || it.opcoes[st.escolha[id]]; if (!op) return false;
    const p = op.promo;
    st.aplicando[id] = true; if (!silencioso) render();
    try {
      const ML = window.GLRPromoML;
      const params = ML.parametros(p, id, op.preco, st.meli, new Date(), { estoque: it.estoque });
      const antes = (it.promos || []).map(x => ({ ...x }));
      const reler = () => apiPromos({ acao: 'item', conta: st.meli, item_id: id }).then(l => Array.isArray(l?.promos) ? l.promos : null);
      let res = {}, erroML = null;
      try {
        const r = await MarketplaceAPI.call(ML.acao(p), params);
        res = (r?.results || r?.data?.results || [])[0] || {};
        if (res.error || res.erro) erroML = String(res.error || res.erro);
      } catch (e) { erroML = e.message || String(e); }
      let aplicado = parseFloat(res.aplicado?.price) || op.preco;
      const pix = ML.ehPix(p.type), cupom = ML.ehCupom(p.type) || pix;
      const nomeCupom = pix ? ` (${String(Math.round(op.desconto * 100) / 100).replace('.', ',')}% no Pix, você paga ${R(op.partePix)} por venda no Pix)` : cupom && p.fixed_percentage ? ` de ${p.fixed_percentage}% no carrinho` : '';
      // Relê no ML o que ficou no anúncio (e corrige o guardado da equipe: sem isso a tela
      // reabria com o estado de antes por até 6 h). O ML leva alguns segundos para mostrar
      // a promoção, então relê algumas vezes antes de concluir. Mesmo com erro relê: o
      // ML/Tiops às vezes devolve erro com o desconto já no anúncio.
      st.resultado[id] = { ok: true, txt: erroML ? 'O ML devolveu um aviso, conferindo no anúncio…' : 'Enviado ao ML, conferindo no anúncio…' }; if (!silencioso) render();
      const conf = await ML.conferir(reler, p, erroML ? [2000, 4000] : esperas, undefined, antes);
      if (Array.isArray(conf.promos)) it.promos = conf.promos;
      if (erroML && !conf.entrou) throw new Error(erroML);
      let txt, aviso = false;
      if (conf.entrou) {
        const entrou = conf.entrou;
        if (!cupom) aplicado = parseFloat(entrou.price);
        const menor = it.promos.filter(x => x.status === 'started' && parseFloat(x.price) > 0).sort((a, b) => parseFloat(a.price) - parseFloat(b.price))[0];
        txt = `${entrou.status === 'pending' ? 'Agendado' : 'Aplicado'}: ${TIPO[p.type] || p.type}` + (cupom ? nomeCupom : ` a ${R(aplicado)}`)
          + (!cupom && menor && parseFloat(menor.price) < aplicado - 0.005 ? ` — o comprador paga ${R(menor.price)} (${TIPO[menor.type] || menor.type} em vigor, mais barata)` : '');
      } else {
        // O ML aceitou o pedido mas ainda não mostra: não é recusa, só falta aparecer
        aviso = true;
        txt = `Enviado: o ML aceitou ${TIPO[p.type] || p.type}${cupom ? nomeCupom : ` a ${R(aplicado)}`}, mas ainda não aparece no anúncio. Confira em alguns minutos com Atualizar.`;
      }
      st.resultado[id] = { ok: true, aviso, txt: txt + (res.atencao ? ` — ${res.atencao}` : '') };
      try { const c = lerJSON(st.chaveCache, null); const x = c?.itens?.find(y => y.id === id); if (x) { x.promos = it.promos; localStorage.setItem(st.chaveCache, JSON.stringify(c)); } } catch (e) {}
      await avaliar(it);
      return true;
    } catch (e) {
      let txt = `Não aplicou: ${window.GLRPromoML.explicarErro(e.message, p, op.preco, R)}`;
      // Credibilidade no relâmpago: já deixa escolhida a opção no preço que o ML propõe
      const proposto = parseFloat(p.price);
      if (/CREDIBILITY/i.test(String(e.message)) && proposto > 0) {
        const k = it.opcoes.findIndex(o => o.promo === p && Math.abs(o.preco - proposto) < 0.005);
        if (k >= 0 && k !== st.escolha[id]) { st.escolha[id] = k; txt += ' Já deixei essa opção escolhida.'; }
      }
      st.resultado[id] = { ok: false, txt };
      return false;
    } finally { st.aplicando[id] = false; if (!silencioso) render(); }
  }

  // ── Aplicar em massa (11/12/2026) ──
  // Marca os anúncios na lista, escolhe a promoção (a escolhida em cada linha, Desconto
  // próprio ou uma campanha do ML, com % opcional), revisa o que vai e o que fica de fora
  // (margem mínima, sem custo, já em promoção, relâmpago) e só então envia, um por vez.
  const Lote = () => window.GLRPromoLote;
  async function revisarMassa() {
    const marcados = st.itens.filter(it => st.sel[it.id]);
    if (!marcados.length) { GLR.avisar('Marque na lista os anúncios que vão receber a promoção.', 'info'); return; }
    const chave = st.massaAlvo || 'escolhida', m = margemMin();
    const alvo = Lote().alvos(marcados).find(a => a.chave === chave) || { chave: 'escolhida' };
    // Margem antes de Ads desejada (11/12, Fatima Calçados: no lugar do % de desconto). Em cada
    // anúncio, o menor preço — o maior desconto — que ainda deixa essa margem, com a tarifa e o
    // frete do ML naquele preço, dentro da faixa que o ML aceita para a promoção.
    const alvoM = alvo.pct ? parseFloat(String(st.massaMargem || '').replace(',', '.')) : NaN;
    const usaMargem = isFinite(alvoM);
    const pc = v => String(Math.round(v * 10) / 10).replace('.', ',');
    if (usaMargem && (alvoM < m - 0.001 || alvoM >= 100)) { GLR.avisar(alvoM >= 100 ? 'A margem precisa ficar abaixo de 100%.' : `A margem pedida (${pc(alvoM)}%) fica abaixo da margem mínima da tela (${pc(m)}%). Para ir abaixo, mude a margem mínima no topo.`, 'info'); return; }
    const minha = geracaoPM;
    const ops = new Map();
    if (usaMargem) {
      const calc = marcados.filter(it => !it.ativa && !it.erroPromo);
      let feitos = 0;
      const txt = () => `calculando o preço de cada anúncio para ${pc(alvoM)}% de margem antes de Ads (${feitos}/${calc.length})…`;
      st.massa = { etapa: 'calculando', chave, txt: txt() }; render();
      await mapLimit(calc, 4, async it => {
        if (minha !== geracaoPM) return;
        const cand = (it.promos || []).find(p => p.status === 'candidate' && Lote().chaveDe(p) === chave);
        if (cand) {
          if (custoDe(it.id) == null) ops.set(it.id, { promo: cand, preco: it.preco, margem: null });
          else {
            try {
              const { min, max } = window.GLRPromoML.faixa(cand, it.preco);
              const em = async pr => { const { tx, fr } = await custosNoPreco(it, pr); return conta(it, pr, tx, fr); };
              let preco = await precoParaMargem(it, alvoM, max);
              let r = null;
              if (isFinite(preco) && preco <= max + 0.005) {
                preco = Math.min(max, Math.max(min, preco));
                r = await em(preco);
                // o frete muda por faixa de preço: sobe de 1% em 1% até chegar na margem (sem passar do máximo)
                for (let i = 0; i < 6 && r.margem < alvoM - 0.01 && preco < max; i++) { preco = Math.min(max, Math.ceil(preco * 1.01 * 100) / 100); r = await em(preco); }
              }
              if (!r || !(r.margem >= alvoM - 0.01)) {
                const noMax = await em(max);
                ops.set(it.id, { erro: `não chega a ${pc(alvoM)}% nem com o menor desconto que o ML aceita (${R(max)}): ali a margem é ${noMax.margem == null ? '—' : pc(noMax.margem) + '%'}`, tipoErro: 'margem', promo: cand });
              } else ops.set(it.id, { promo: cand, ...r, bate: r.margem >= m - 0.01, motivo: `preço para ${pc(alvoM)}% de margem`, desconto: it.preco > 0 ? (1 - preco / it.preco) * 100 : 0 });
            } catch (e) { ops.set(it.id, { erro: `não deu para calcular o frete/tarifa: ${e.message}`, tipoErro: 'erro', promo: cand }); }
          }
        }
        feitos++; if (st.massa?.etapa === 'calculando') { st.massa.txt = txt(); render(); }
      });
      if (minha !== geracaoPM) return;
    }
    const opcaoDe = it => usaMargem ? ops.get(it.id) || null : Lote().opcaoDoAlvo(it, chave, st.escolha[it.id]);
    const { vai, fora } = Lote().conferencia(marcados, chave, opcaoDe, m);
    st.massa = { etapa: 'conferir', chave, margemAlvo: usaMargem ? alvoM : null, rot: alvo.rot || '', vai, fora, verFora: false };
    render();
    document.getElementById('pm-massa-conf')?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  }
  async function enviarMassa() {
    const ms = st.massa; if (!ms || ms.etapa !== 'conferir' || !ms.vai.length || st.emLote) return;
    const minha = geracaoPM;
    ms.etapa = 'enviando'; ms.parar = false; ms.prog = { i: 0, n: ms.vai.length, ok: 0, av: 0, f: 0 }; st.emLote = true; render();
    const r = await Lote().rodar(ms.vai, async ({ it, op }) => {
      const ok = await aplicar(it.id, true, op, [2500, 5000]);
      const res = st.resultado[it.id] || {};
      return { ok, aviso: !!res.aviso, txt: res.txt };
    }, { pausaMs: 1200, maxFalhasSeguidas: 5, parar: () => ms.parar || minha !== geracaoPM,
      onProgresso: (i, n, rr) => { ms.prog = { i, n, ok: rr.aplicados.length, av: rr.avisos.length, f: rr.falhas.length }; if (minha === geracaoPM) render(); } });
    st.emLote = false;
    if (minha !== geracaoPM) return;
    ms.etapa = 'fim'; ms.res = r;
    for (const x of [...r.aplicados, ...r.avisos]) delete st.sel[x.it.id];
    render();
  }
  function htmlMassa(itens, lista, batem) {
    const L = Lote(); if (!L) return '';
    const marcados = itens.filter(it => st.sel[it.id]), n = marcados.length;
    const alvos = L.alvos(n ? marcados : itens);
    if (!alvos.some(a => a.chave === st.massaAlvo)) st.massaAlvo = 'escolhida';
    const alvo = alvos.find(a => a.chave === st.massaAlvo);
    const ocupado = st.carregando || st.emLote || st.massa?.etapa === 'calculando';
    const ms = st.massa;
    let conf = '';
    if (ms?.etapa === 'calculando') conf = `<div class="pm-prog">⏳ ${h(ms.txt)}</div>`;
    else if (ms && ['conferir', 'enviando', 'fim'].includes(ms.etapa)) {
      const res = ms.res, prog = ms.prog;
      const grupos = L.resumoFora(ms.fora);
      const linhaVai = ({ it, op }) => `<tr><td>${h(it.titulo.slice(0, 70))}<div class="pm-mut">${h(it.id)} · hoje ${R(it.preco)}</div></td><td>${h(TIPO[op.promo.type] || op.promo.type)}${op.promo.name ? ' · ' + h(op.promo.name) : ''}</td><td class="pm-n"><b>${R(op.preco)}</b> <span class="pm-mut">−${(it.preco > 0 ? (1 - op.preco / it.preco) * 100 : 0).toFixed(0)}%</span></td><td class="pm-n" style="color:var(--green)">${op.margem.toFixed(1).replace('.', ',')}%</td></tr>`;
      conf = `<div class="card pm-conf" id="pm-massa-conf">
        <div class="pm-conf-top"><b>${ms.etapa === 'fim' ? 'Resultado da aplicação em massa' : ms.etapa === 'enviando' ? 'Aplicando em massa…' : 'Confira antes de enviar ao Mercado Livre'}</b>
          ${ms.etapa !== 'enviando' ? `<button class="pm-link" onclick="window._pmMassaFechar()">fechar</button>` : ''}</div>
        <div class="pm-mut" style="margin:2px 0 8px">${h(ms.margemAlvo != null ? `${ms.rot} · preço de cada anúncio para ${String(Math.round(ms.margemAlvo * 10) / 10).replace('.', ',')}% de margem antes de Ads` : ms.rot)} · margem mínima ${margemMin()}% antes de Ads</div>
        ${ms.etapa === 'conferir' ? `
          <div class="pm-conf-num"><span style="--c:var(--green)"><b>${ms.vai.length}</b> vão receber</span>${ms.fora.length ? `<span style="--c:var(--yellow)"><b>${ms.fora.length}</b> ficam de fora: ${grupos.map(g => `${g.n} ${h(g.rot)}`).join(' · ')}</span>` : ''}</div>
          ${ms.vai.length ? `<div class="pm-conf-lista"><table class="pm-tab"><thead><tr><th>Anúncio</th><th>Promoção</th><th class="pm-n">Preço na promoção</th><th class="pm-n">Margem antes de Ads</th></tr></thead><tbody>${ms.vai.map(linhaVai).join('')}</tbody></table></div>` : '<div class="pm-mut" style="padding:10px 0">Nenhum dos anúncios marcados bate a margem nessa promoção.</div>'}
          ${ms.fora.length ? `<button class="pm-link" style="padding:6px 0" onclick="window._pmMassaVerFora()">${ms.verFora ? 'esconder' : 'ver'} os que ficam de fora e por quê</button>${ms.verFora ? `<div class="pm-conf-lista">${ms.fora.map(f => `<div class="pm-fora"><span>${h(f.it.titulo.slice(0, 60))} <span class="pm-mut">${h(f.it.id)}</span></span><span class="pm-mut">${h(f.txt)}</span></div>`).join('')}</div>` : ''}` : ''}
          <div class="pm-conf-pe"><span class="pm-mut">Envia um anúncio por vez, com pausa entre eles, e confere no ML se entrou. Para sozinho se 5 seguidos falharem.</span>
            <button class="btn btn-secondary btn-sm" onclick="window._pmMassaFechar()">Voltar</button>
            <button class="btn btn-primary btn-sm" ${ms.vai.length ? '' : 'disabled'} onclick="window._pmMassaEnviar()">Aplicar em ${ms.vai.length} anúncio(s)</button></div>`
        : ms.etapa === 'enviando' ? `
          <div class="pm-barra"><i style="width:${prog.n ? Math.round(prog.i / prog.n * 100) : 0}%"></i></div>
          <div class="pm-conf-pe"><span>⏳ ${prog.i} de ${prog.n} · <b style="color:var(--green)">${prog.ok} aplicados</b>${prog.av ? ` · <b style="color:var(--yellow)">${prog.av} enviados, ainda não aparecem</b>` : ''}${prog.f ? ` · <b style="color:var(--red)">${prog.f} falharam</b>` : ''}</span>
            <button class="btn btn-secondary btn-sm" ${ms.parar ? 'disabled' : ''} onclick="window._pmMassaParar()">${ms.parar ? 'Parando depois deste…' : 'Parar'}</button></div>`
        : `
          <div class="pm-conf-num"><span style="--c:var(--green)"><b>${res.aplicados.length}</b> aplicados</span>${res.avisos.length ? `<span style="--c:var(--yellow)"><b>${res.avisos.length}</b> enviados, ainda não aparecem no anúncio (confira com Atualizar)</span>` : ''}${res.falhas.length ? `<span style="--c:var(--red)"><b>${res.falhas.length}</b> falharam</span>` : ''}${res.pendentes.length ? `<span style="--c:var(--text-muted)"><b>${res.pendentes.length}</b> não enviados</span>` : ''}</div>
          ${res.parouPor === 'falhas' ? '<div style="color:var(--red);font-size:12.5px;margin-bottom:6px">Parei depois de 5 falhas seguidas: pode ser limite do Mercado Livre ou um problema na conta. Veja o motivo abaixo antes de tentar de novo.</div>' : res.parouPor === 'voce' ? '<div class="pm-mut" style="margin-bottom:6px">Parado por você.</div>' : ''}
          ${res.falhas.length ? `<div class="pm-conf-lista">${res.falhas.map(f => `<div class="pm-fora"><span>${h(f.it.titulo.slice(0, 60))} <span class="pm-mut">${h(f.it.id)}</span></span><span style="color:var(--red);font-size:11.5px">${h(f.txt)}</span></div>`).join('')}</div>` : ''}
          ${ms.fora.length ? `<div class="pm-mut" style="margin-top:6px">${ms.fora.length} ficaram de fora na conferência (${grupos.map(g => `${g.n} ${h(g.rot)}`).join(' · ')}).</div>` : ''}
          ${res.falhas.length || res.pendentes.length ? `<div class="pm-conf-pe"><span></span><button class="btn btn-secondary btn-sm" onclick="window._pmMassaDeNovo()">Revisar de novo os ${res.falhas.length + res.pendentes.length} que não entraram</button></div>` : ''}`}
      </div>`;
    }
    return `<div class="card pm-massa">
        <b>Aplicar em massa</b>
        <span class="pm-mut">${n ? `<b style="color:var(--text-primary)">${n}</b> anúncio(s) marcado(s)` : 'marque os anúncios na lista (a caixa do topo marca todos deste filtro)'}</span>
        ${batem.length ? `<button class="pm-link" ${ocupado ? 'disabled' : ''} onclick="window._pmMassaMarcarBatem()">marcar os ${batem.length} que batem a margem</button>` : ''}
        ${n ? `<button class="pm-link" ${ocupado ? 'disabled' : ''} onclick="window._pmMassaLimpar()">desmarcar</button>` : ''}
        <span style="flex:1"></span>
        <label class="pm-mut">Promoção <select class="pm-sel" ${ocupado ? 'disabled' : ''} onchange="window._pmMassaAlvo(this.value)">${alvos.map(a => `<option value="${h(a.chave)}" ${a.chave === st.massaAlvo ? 'selected' : ''}>${h(a.rot)}${a.chave !== 'escolhida' && n ? ` — ${a.n} de ${n}` : ''}</option>`).join('')}</select></label>
        ${alvo?.pct ? `<label class="pm-mut">Margem antes de Ads <input class="pm-pct" inputmode="decimal" placeholder="recomendado" value="${h(st.massaMargem)}" ${ocupado ? 'disabled' : ''} onchange="window._pmMassaMargem(this.value)">%</label>` : ''}
        <button class="btn btn-primary btn-sm" ${!n || ocupado ? 'disabled' : ''} onclick="window._pmMassaRevisar()">Revisar ${n || ''} anúncio(s)</button>
        ${alvo?.pct ? `<div class="pm-mut" style="flex-basis:100%">Vazio: cada anúncio vai no preço recomendado da linha. Com uma margem: o sistema calcula, em cada anúncio, o maior desconto que ainda deixa essa margem antes de Ads; quem não chega nela fica de fora.</div>` : ''}
      </div>${conf}`;
  }

  function salvarCusto(id, valor) {
    const v = parseFloat(String(valor).replace(/\./g, '').replace(',', '.'));
    const cat = lerJSON('glr_vendas_custo_catalogo', {}); // relê antes de gravar: não apaga custo salvo em outra tela
    if (isNaN(v) || v <= 0) delete cat[id]; else cat[id] = v;
    localStorage.setItem('glr_vendas_custo_catalogo', JSON.stringify(cat)); // espelha no banco → vale em Vendas
    const it = st.itens.find(x => x.id === id);
    if (it) avaliar(it).catch(e => { it.erroPromo = e.message; }).then(render);
  }

  function render() {
    const box = document.getElementById('pm-auto');
    if (!box) return;
    if (!contaAtual) { box.innerHTML = '<div class="card" style="padding:24px">Selecione uma conta do Mercado Livre para ver as promoções por anúncio.</div>'; return; }
    if (st.conta == null) { box.innerHTML = '<div class="card" style="padding:24px">Carregando promoções da conta…</div>'; return; }
    if (st.erro) { box.innerHTML = `<div class="card" style="padding:24px;color:var(--red);">Erro: ${h(st.erro)} <button class="btn btn-secondary btn-sm" onclick="window._pmAtualizar()">Tentar de novo</button></div>`; return; }
    const m = margemMin(), d = despesas();
    const itens = st.itens;
    const semCusto = itens.filter(it => custoDe(it.id) == null);
    const batem = itens.filter(it => it.melhor?.bate && !it.ativa);
    const emPromo = itens.filter(it => it.ativa);
    const abaixo = itens.filter(it => custoDe(it.id) != null && it.opcoes?.length && !it.melhor?.bate);
    const F = { todos: itens, batem, abaixo, semcusto: semCusto, ativa: emPromo };
    const lista = (F[st.filtro] || itens).slice().sort((a, b) => (b.vendidos || 0) - (a.vendidos || 0));
    const corM = mg => mg == null ? 'var(--text-muted)' : mg >= m ? 'var(--green)' : mg >= 0 ? 'var(--yellow)' : 'var(--red)';
    const chipM = mg => mg == null ? '<span class="pm-chip" style="--c:var(--text-muted)">sem custo</span>' : `<span class="pm-chip" style="--c:${corM(mg)}">${mg.toFixed(1).replace('.', ',')}%</span>`;
    const card = (k, rot, n, sub, cor) => `<button class="pm-card ${st.filtro === k ? 'on' : ''}" style="--c:${cor}" onclick="window._pmFiltro('${k}')"><span class="pm-rot">${rot}</span><b>${n}</b><span class="pm-sub">${sub}</span></button>`;

    box.innerHTML = `
      <div class="pm-config card">
        <label>Margem mínima <input id="pm-mmin" type="number" step="0.5" value="${m}" onchange="window._pmMargem(this.value)">%</label>
        <span class="pm-mut">Imposto da conta: <b>${d.imp ? d.imp.toString().replace('.', ',') + '%' : 'não definido'}</b>${d.extraPct || d.extraFixo ? ` · despesas extras de Vendas: ${d.extraPct ? d.extraPct + '%' : ''}${d.extraPct && d.extraFixo ? ' + ' : ''}${d.extraFixo ? R(d.extraFixo) + '/pedido' : ''}` : ''}</span>
        <span class="pm-mut" style="flex:1">Margem antes de Ads = (preço − tarifa ML − frete do ML naquele preço − custo − imposto − despesas) ÷ preço</span>
        <button class="btn btn-secondary btn-sm" ${st.carregando || st.emLote ? 'disabled' : ''} onclick="window._pmAtualizar()" title="Busca de novo no Mercado Livre todos os anúncios e as promoções de cada um">Atualizar</button>
      </div>
      ${st.carregando || st.emLote ? `<div class="pm-prog">⏳ ${h(st.progresso)}${st.progresso.startsWith('buscando') ? ' (pode levar até 1 minuto em contas grandes)' : ''}</div>` : st.buscadoEm ? `<div class="pm-mut" style="margin:-4px 0 10px">Promoções buscadas no ML ${(() => { const m = Math.round((Date.now() - st.buscadoEm) / 60000); return m < 1 ? 'agora' : m < 60 ? `há ${m} min` : `há ${Math.round(m / 60)} h`; })()}${st.guardado ? ' (guardadas para a equipe — abre na hora)' : st.tempoBusca ? ` em ${st.tempoBusca} s` : ''}${st.falhas ? ` · ${st.falhas} anúncio(s) sem resposta do ML: clique em Atualizar para tentar de novo` : ''}. Atualizar busca de novo.</div>` : ''}
      ${itens.length ? `
      <div class="pm-cards">
        ${card('todos', 'Anúncios ativos', itens.length, 'com promoções avaliadas', 'var(--accent)')}
        ${card('batem', 'Batem a margem', batem.length, `promoção disponível ≥ ${m}%`, 'var(--green)')}
        ${card('abaixo', 'Abaixo da margem', abaixo.length, 'nenhuma promoção dá a margem', 'var(--yellow)')}
        ${card('semcusto', 'Sem custo', semCusto.length, 'cadastre para ver a margem', 'var(--red)')}
        ${card('ativa', 'Em promoção', emPromo.length, 'promoção em vigor', 'var(--text-muted)')}
      </div>
      ${window._portalConfig ? '<div class="card pm-mut" style="padding:10px 14px;margin-bottom:10px">Aqui você simula o preço e a margem de cada promoção. Para aplicar, fale com a GLR.</div>' : htmlMassa(itens, lista, batem)}
      <div class="pm-acoes">
        <span class="pm-mut">${lista.length} anúncio(s) · ordenado por vendas</span>
      </div>
      <div class="card" style="padding:0;overflow:hidden;"><div style="overflow-x:auto;">
        <table class="pm-tab">
          <thead><tr>${window._portalConfig ? '<th class="pm-ck"></th>' : `<th class="pm-ck"><input type="checkbox" title="Marcar todos deste filtro" ${lista.length && lista.every(it => st.sel[it.id]) ? 'checked' : ''} ${st.emLote ? 'disabled' : ''} onchange="window._pmMarcarTodos(this.checked)"></th>`}<th>Anúncio</th><th>Custo do produto</th><th>Em vigor</th><th>Promoção (preço recomendado)</th><th class="pm-n">Você recebe</th><th class="pm-n">Margem antes de Ads</th><th></th></tr></thead>
          <tbody>${lista.map(it => {
            const custo = custoDe(it.id), op = it.opcoes?.[st.escolha[it.id]], res = st.resultado[it.id];
            return `<tr class="${st.sel[it.id] ? 'pm-on' : ''}">
              <td class="pm-ck">${window._portalConfig ? '' : `<input type="checkbox" ${st.sel[it.id] ? 'checked' : ''} ${st.emLote ? 'disabled' : ''} onchange="window._pmMarcar('${it.id}',this.checked)">`}</td>
              <td class="pm-anuncio"><img src="${h(it.foto)}" alt="" loading="lazy"><div><a href="${h(it.link)}" target="_blank" rel="noopener">${h(it.titulo)}</a>
                <div class="pm-mut">${h(it.id)} · ${R(it.preco)} · ${it.estoque ?? '—'} em estoque · ${it.vendidos || 0} vendidos</div>
                <div class="pm-mut">${it.mercadoEnvios ? 'Frete: valor exato do ML no preço da promoção' : 'Fora do Mercado Envios: sem frete do ML'}</div></div></td>
              <td>${custo != null
                ? `<div class="pm-custo"><b>${R(custo)}</b>${window._portalConfig ? '' : `<button class="pm-lapis" title="Alterar custo" onclick="window._pmEditarCusto('${it.id}')">✎</button>`}</div>`
                : window._portalConfig ? `<div class="pm-sem">⚠️ sem custo</div><div class="pm-mut">cadastre o custo em Produtos</div>`
                : `<div class="pm-sem">⚠️ sem custo<input class="pm-inp" placeholder="R$ custo" onkeydown="if(event.key==='Enter')window._pmCusto('${it.id}',this.value)" onchange="window._pmCusto('${it.id}',this.value)"></div><div class="pm-mut">salva também em Vendas</div>`}</td>
              <td>${it.ativa ? `<div class="pm-mut">${h(TIPO[it.ativa.promo.type] || it.ativa.promo.type)}</div><b>${R(it.ativa.preco)}</b> ${chipM(it.ativa.margem)}` : '<span class="pm-mut">—</span>'}</td>
              <td>${it.erroPromo ? `<span class="pm-mut" style="color:var(--red)">erro ao buscar: ${h(it.erroPromo)}</span>` : it.opcoes?.length ? `<select class="pm-sel" onchange="window._pmEscolha('${it.id}',this.value)">${it.opcoes.map((o, i) => `<option value="${i}" ${i === st.escolha[it.id] ? 'selected' : ''}>${o.bate ? '✅' : o.margem == null ? '•' : '⚠️'} ${h(TIPO[o.promo.type] || o.promo.type)}${o.promo.name && o.promo.name !== TIPO[o.promo.type] ? ' · ' + h(o.promo.name) : ''} — ${R(o.preco)} (−${o.desconto.toFixed(0)}%)</option>`).join('')}</select>${op ? `<div class="pm-mut">${h(op.motivo)}${op.promo.finish_date ? ` · até ${new Date(op.promo.finish_date).toLocaleDateString('pt-BR')}` : ''}</div>` : ''}` : '<span class="pm-mut">sem promoção disponível</span>'}</td>
              <td class="pm-n">${op && op.recebe != null ? `<b>${R(op.recebe)}</b><div class="pm-mut">tarifa ${R(op.tarifa)}${op.frete ? ` · frete ${R(op.frete)}` : ''}${op.partePix ? ` · sua parte no Pix ${R(op.partePix)}` : ''}</div>` : '—'}</td>
              <td class="pm-n">${op ? chipM(op.margem) + (op.lucro != null ? `<div class="pm-mut">lucro ${R(op.lucro)}</div>` : '') : '—'}</td>
              <td>${op && !window._portalConfig ? `<button class="btn btn-sm ${op.bate ? 'btn-primary' : 'btn-secondary'}" ${st.aplicando[it.id] || st.emLote ? 'disabled' : ''} onclick="window._pmAplicar('${it.id}')" title="${op.bate ? 'Bate a margem mínima' : 'Fica abaixo da margem mínima'}">${st.aplicando[it.id] ? '⏳' : 'Aplicar'}</button>` : ''}
                ${res ? `<div class="pm-res" style="color:${!res.ok ? 'var(--red)' : res.aviso ? 'var(--yellow)' : 'var(--green)'}">${h(res.txt)}</div>` : ''}</td>
            </tr>`;
          }).join('') || '<tr><td colspan="8" class="pm-mut" style="padding:24px;text-align:center">Nada neste filtro.</td></tr>'}</tbody>
        </table>
      </div></div>` : st.carregando ? '' : '<div class="card pm-mut" style="padding:30px;text-align:center">Nenhum anúncio ativo encontrado.</div>'}
      <style>
        .pm-abas{display:flex;gap:6px;margin-bottom:16px;}
        .pm-aba{border:1px solid var(--border);background:var(--bg-card);color:var(--text-secondary);border-radius:99px;padding:7px 14px;font-size:13px;font-weight:600;cursor:pointer;}
        .pm-aba.on{background:var(--accent);border-color:var(--accent);color:#fff;}
        .pm-mut{font-size:11.5px;color:var(--text-muted);}
        .pm-config{display:flex;gap:16px;align-items:center;flex-wrap:wrap;padding:12px 16px;margin-bottom:14px;font-size:13px;color:var(--text-secondary);}
        .pm-config input{width:64px;margin:0 4px;background:var(--bg-card-hover);border:1px solid var(--border);border-radius:7px;color:var(--text-primary);padding:4px 6px;font-weight:700;}
        .pm-prog{font-size:13px;color:var(--text-secondary);margin-bottom:12px;}
        .pm-cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px;margin-bottom:12px;}
        .pm-card{text-align:left;background:var(--bg-card);border:1px solid var(--border);border-left:4px solid var(--c);border-radius:12px;padding:10px 14px;cursor:pointer;display:flex;flex-direction:column;gap:1px;}
        .pm-card.on{box-shadow:0 0 0 2px var(--c);}
        .pm-card b{font-size:22px;color:var(--text-primary);font-variant-numeric:tabular-nums;}
        .pm-rot{font-size:11px;text-transform:none;letter-spacing:0;color:var(--text-muted);font-weight:600;}
        .pm-sub{font-size:11.5px;color:var(--text-muted);}
        .pm-acoes{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:10px;}
        .pm-tab{width:100%;border-collapse:collapse;font-size:12.5px;}
        .pm-tab th{padding:10px;text-align:left;font-size:10.5px;text-transform:none;color:var(--text-secondary);background:var(--bg-card-hover);white-space:nowrap;}
        .pm-tab td{padding:10px;border-bottom:1px solid var(--border);vertical-align:top;color:var(--text-secondary);}
        .pm-n{text-align:right !important;white-space:nowrap;font-variant-numeric:tabular-nums;}
        .pm-anuncio{display:flex;gap:10px;min-width:300px;max-width:420px;}
        .pm-anuncio img{width:48px;height:48px;border-radius:8px;object-fit:cover;flex:none;background:var(--bg-card-hover);}
        .pm-anuncio a{color:var(--text-primary);font-weight:600;text-decoration:none;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;}
        .pm-chip{display:inline-block;font-weight:700;font-size:12px;color:var(--c);background:color-mix(in srgb,var(--c) 12%,transparent);padding:2px 8px;border-radius:99px;}
        .pm-sem{color:var(--red);font-weight:700;font-size:12px;display:flex;flex-direction:column;gap:4px;}
        .pm-inp{width:110px;background:var(--bg-card-hover);border:1px solid var(--red);border-radius:7px;color:var(--text-primary);padding:5px 7px;font-size:12.5px;}
        .pm-custo{display:flex;align-items:center;gap:6px;} .pm-custo b{color:var(--text-primary);}
        .pm-lapis{background:none;border:none;color:var(--text-muted);cursor:pointer;font-size:13px;}
        .pm-sel{max-width:330px;background:var(--bg-card-hover);border:1px solid var(--border);border-radius:8px;color:var(--text-primary);padding:6px 8px;font-size:12px;}
        .pm-res{font-size:11.5px;margin-top:4px;max-width:200px;}
        .pm-link{background:none;border:none;color:var(--accent);font-size:12px;font-weight:600;cursor:pointer;padding:0 0 0 4px;text-decoration:underline;}
        .pm-massa{display:flex;gap:12px;align-items:center;flex-wrap:wrap;padding:12px 16px;margin-bottom:12px;font-size:13px;}
        .pm-pct{width:84px;margin:0 4px;background:var(--bg-card-hover);border:1px solid var(--border);border-radius:7px;color:var(--text-primary);padding:5px 7px;font-weight:700;}
        .pm-ck{width:28px;text-align:center !important;} .pm-ck input{width:16px;height:16px;cursor:pointer;}
        .pm-tab tr.pm-on td{background:color-mix(in srgb,var(--accent) 6%,transparent);}
        .pm-conf{padding:14px 16px;margin-bottom:12px;border-left:4px solid var(--accent);}
        .pm-conf-top{display:flex;justify-content:space-between;align-items:center;font-size:14px;}
        .pm-conf-num{display:flex;gap:16px;flex-wrap:wrap;font-size:13px;margin-bottom:8px;} .pm-conf-num span{color:var(--c);} .pm-conf-num b{font-size:18px;}
        .pm-conf-lista{max-height:300px;overflow:auto;border:1px solid var(--border);border-radius:8px;margin-bottom:8px;}
        .pm-fora{display:flex;justify-content:space-between;gap:12px;padding:6px 10px;border-bottom:1px solid var(--border);font-size:12px;color:var(--text-secondary);}
        .pm-conf-pe{display:flex;gap:10px;align-items:center;justify-content:flex-end;flex-wrap:wrap;margin-top:8px;} .pm-conf-pe > span:first-child{flex:1;font-size:12.5px;}
        .pm-barra{height:8px;background:var(--bg-card-hover);border-radius:99px;overflow:hidden;margin:6px 0;} .pm-barra i{display:block;height:100%;background:var(--accent);transition:width .3s;}
      </style>`;
  }

  window._pmAba = a => {
    if (!['agente','auto','camp'].includes(a) || (a !== 'auto' && window._portalConfig)) return;
    abaPromo = a; try { localStorage.setItem('glr_promo_aba', a); } catch (e) {}
    document.getElementById('pm-auto').style.display = a === 'auto' ? '' : 'none';
    document.getElementById('promo-body').style.display = a === 'camp' ? '' : 'none';
    const ag = document.getElementById('pm-agente'); if (ag) ag.style.display = a === 'agente' ? '' : 'none';
    document.getElementById('pm-aba-auto').classList.toggle('on', a === 'auto');
    document.getElementById('pm-aba-camp').classList.toggle('on', a === 'camp');
    document.getElementById('pm-aba-agente')?.classList.toggle('on', a === 'agente');
    void carregarAbaML();
  };
  window._pmFiltro = f => { st.filtro = f; render(); };
  window._pmAtualizar = () => carregar(true);
  // Trocar a opção apaga o resultado da tentativa anterior: senão o erro do preço antigo
  // ficava na linha e parecia ser do preço novo (08/12, Rack Cantinho do Café).
  window._pmEscolha = (id, i) => { st.escolha[id] = parseInt(i); delete st.resultado[id]; render(); };
  window._pmAplicar = async id => {
    const it = st.itens.find(x => x.id === id), op = it?.opcoes[st.escolha[id]];
    if (!op) return;
    const aviso = op.margem == null ? '\n\n⚠️ Sem custo cadastrado: a margem não foi calculada.' : !op.bate ? `\n\n⚠️ Margem de ${op.margem.toFixed(1)}% antes de Ads fica ABAIXO da mínima (${margemMin()}%).` : '';
    const ML = window.GLRPromoML, relampago = ML.ehRelampago(op.promo.type), qtd = relampago ? ML.estoqueRelampago(op.promo, it.estoque) : null;
    if (relampago && qtd == null) { GLR.avisar(`Este anúncio tem ${it.estoque || 0} unidade(s), abaixo do mínimo de ${op.promo.stock?.min} da oferta relâmpago.`, 'info'); return; }
    const reserva = relampago ? `\n\nReserva ${qtd} unidade(s) para a oferta relâmpago (o ML aceita de ${op.promo.stock?.min ?? 1} a ${op.promo.stock?.max ?? qtd}); a oferta acaba quando elas venderem.` : '';
    const pixTxt = ML.ehPix(op.promo.type) ? `\n\nO anúncio continua a ${R(op.precoAnuncio)}. Quem pagar no Pix paga ${R(op.preco)}; você banca ${R(op.partePix)} de cada venda no Pix e o ML banca o resto.` : '';
    if (!(await GLR.confirmar(`Aplicar ${TIPO[op.promo.type] || op.promo.type}${op.promo.name ? ' (' + op.promo.name + ')' : ''} em "${it.titulo.slice(0, 60)}" ${ML.ehPix(op.promo.type) ? '' : `a ${R(op.preco)}`}?${pixTxt}${reserva}${aviso}`))) return;
    aplicar(id);
  };
  // Aplicação em massa no meio (conferência aberta ou enviando): a atualização automática espera
  (window.glrTrabalhoAberto = window.glrTrabalhoAberto || new Set()).add(() =>
    st.emLote ? 'a aplicação de promoções em massa' : ['calculando', 'conferir'].includes(st.massa?.etapa) ? 'a conferência das promoções em massa' : Object.values(st.aplicando).some(Boolean) ? 'a promoção sendo aplicada' : null);
  window._pmMarcar = (id, on) => { if (st.emLote) return; if (on) st.sel[id] = true; else delete st.sel[id]; render(); };
  window._pmMarcarTodos = on => {
    if (st.emLote) return;
    const F = { batem: it => it.melhor?.bate && !it.ativa, abaixo: it => custoDe(it.id) != null && it.opcoes?.length && !it.melhor?.bate, semcusto: it => custoDe(it.id) == null, ativa: it => it.ativa };
    for (const it of st.itens.filter(F[st.filtro] || (() => true))) { if (on) st.sel[it.id] = true; else delete st.sel[it.id]; }
    render();
  };
  window._pmMassaMarcarBatem = () => { if (st.emLote) return; for (const it of st.itens) if (it.melhor?.bate && !it.ativa) st.sel[it.id] = true; render(); };
  window._pmMassaLimpar = () => { if (st.emLote) return; st.sel = {}; if (st.massa?.etapa !== 'fim') st.massa = null; render(); };
  window._pmMassaAlvo = v => { st.massaAlvo = v; st.massa = null; render(); };
  window._pmMassaMargem = v => { st.massaMargem = String(v || '').trim(); st.massa = null; render(); };
  window._pmMassaRevisar = () => { if (!st.emLote) revisarMassa().catch(e => { st.massa = null; render(); GLR.avisar(`Não deu para montar a conferência: ${e.message}`, 'erro'); }); };
  window._pmMassaEnviar = () => enviarMassa();
  window._pmMassaParar = () => { if (st.massa) { st.massa.parar = true; render(); } };
  window._pmMassaFechar = () => { if (st.emLote) return; st.massa = null; render(); };
  window._pmMassaVerFora = () => { if (st.massa) { st.massa.verFora = !st.massa.verFora; render(); } };
  window._pmMassaDeNovo = () => { const r = st.massa?.res; if (!r || st.emLote) return; st.sel = {}; for (const x of [...r.falhas, ...r.pendentes]) st.sel[x.it.id] = true; window._pmMassaRevisar(); };
  window._pmCusto = (id, v) => salvarCusto(id, v);
  window._pmEditarCusto = async id => { const atual = custoDe(id); const v = (await GLR.perguntar('Custo do produto (R$) — salva também em Vendas:', { valor: atual != null ? String(atual).replace('.', ',') : '' })); if (v != null) salvarCusto(id, v); };
  window._pmMargem = v => {
    const mm = lerJSON('glr_promo_margem_min', {}); mm[contaAtual.external_id] = parseFloat(String(v).replace(',', '.')) || 0;
    localStorage.setItem('glr_promo_margem_min', JSON.stringify(mm));
    mapLimit(st.itens, 4, it => avaliar(it).catch(e => { it.erroPromo = e.message; })).then(render);
  };
  return { carregar, limpar: () => { geracaoPM++; Object.assign(st, { conta:null, meli:null, itens:[], erro:null, buscadoEm:null, carregando:false, escolha:{}, resultado:{}, sel:{}, massa:null, emLote:false }); render(); } };
})();

function renderVazio() {
  const body = document.getElementById('promo-body');
  if (!body) return;
  body.innerHTML = `
    <div style="text-align:center;padding:80px;color:var(--text-secondary);">
      <div style="font-size:48px;margin-bottom:12px;">🏷️</div>
      <div style="font-size:16px;font-weight:600;">Selecione uma conta Mercado Livre</div>
    </div>`;
}

function fmtData(iso) {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString('pt-BR');
}

function fmtR(v) {
  return (parseFloat(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

const TIPO_LABEL = {
  LIGHTNING: 'Oferta Relâmpago', BANK: 'Desconto no Pagamento', PRICE_MATCHING: 'Price Matching',
  SMART: 'Oferta Inteligente', DEAL: 'Oferta do Dia', SELLER_CAMPAIGN: 'Campanha Própria',
  SELLER_COUPON_CAMPAIGN: 'Cupom Próprio', PRICE_DISCOUNT: 'Desconto de Preço', DOD: 'Deal of the Day',
  MARKETPLACE_CAMPAIGN: 'Campanha do ML',
};

function campanhasML(r) {
  const camadas = [r?.data?.response, r?.response, r?.data, r];
  for (const d of camadas) {
    if (!d) continue;
    if (d.error && String(d.error).trim()) throw new Error(d.message || d.error);
    const lista = Array.isArray(d) ? d : d.results ?? d.promotions;
    if (Array.isArray(lista)) return lista.filter(p => p && typeof p === 'object');
  }
  throw new Error('O Mercado Livre não devolveu a lista de campanhas em um formato reconhecido.');
}

async function buscarPromocoes() {
  const body = document.getElementById('promo-body');
  if (!body || !contaAtual) return;
  body.innerHTML = `<div style="text-align:center;padding:60px;color:var(--text-secondary);">
    <div style="font-size:32px;margin-bottom:12px;animation:spin 1s linear infinite;display:inline-block;">⟳</div>
    <div style="font-size:15px;font-weight:600;">Buscando promoções...</div>
  </div>
  <style>@keyframes spin{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}</style>`;

  const minha = ++campReq;
  const vivo = () => minha === campReq && body === document.getElementById('promo-body');
  const meliId = contaAtual.param_to_use?.meliUserId || contaAtual.external_id;
  try {
    const r = await MarketplaceAPI.call('ml_list_promotions', { meliUserId: meliId, limit: 50 });
    if (!vivo()) return;
    promocoes = campanhasML(r);
  } catch(e) {
    if (!vivo()) return;
    promocoes = [];
    body.innerHTML = `<div style="background:var(--red-bg);border:1px solid color-mix(in srgb,var(--red) 28%,transparent);border-radius:12px;padding:24px;text-align:center;color:var(--red);">
      <div style="font-weight:600;">Erro ao buscar promoções: ${escPM(e.message)} <button class="btn btn-secondary btn-sm" onclick="window._pmAba('camp')">Tentar de novo</button></div>
    </div>`;
    return;
  }
  renderConteudo();
}

function renderConteudo() {
  const body = document.getElementById('promo-body');
  if (!body) return;

  const ativas = promocoes.filter(p => p.status === 'started' || p.status === 'candidate');
  const outras = promocoes.filter(p => !(p.status === 'started' || p.status === 'candidate'));

  const linhaPromo = p => `
    <div class="card" style="padding:16px 18px;margin-bottom:10px;">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;">
        <div style="flex:1;min-width:200px;">
          <div style="font-size:14px;font-weight:700;color:var(--text-primary);">${p.name || p.id}</div>
          <div style="font-size:12px;color:var(--text-secondary);margin-top:2px;">
            ${TIPO_LABEL[p.type] || p.type}${p.sub_type ? ' · ' + p.sub_type : ''} · ${fmtData(p.start_date)} → ${fmtData(p.finish_date)}
          </div>
        </div>
        <div style="display:flex;align-items:center;gap:8px;">
          <span class="badge ${p.status==='started'?'badge-green':'badge-yellow'}" style="font-size:11px;">${p.status==='started'?'ativa':p.status}</span>
          <button class="btn btn-secondary btn-sm" onclick="window._promoVerItens('${p.id}','${p.type}')">Ver itens</button>
        </div>
      </div>
      <div id="promo-itens-${p.id.replace(/[^a-zA-Z0-9]/g,'')}" style="margin-top:10px;"></div>
    </div>`;

  body.innerHTML = `
    <!-- Promoções ativas -->
    <div style="margin-bottom:28px;">
      <div class="section-title" style="font-size:15px;margin-bottom:12px;">Promoções Ativas (${ativas.length})</div>
      ${ativas.length ? ativas.map(linhaPromo).join('') : `<div style="padding:24px;text-align:center;color:var(--text-secondary);font-size:13px;background:var(--bg-card);border-radius:12px;">Nenhuma promoção ativa nessa conta agora.</div>`}
      ${outras.length ? `
        <details style="margin-top:12px;">
          <summary style="cursor:pointer;font-size:12.5px;color:var(--text-secondary);">Ver ${outras.length} encerradas/outras</summary>
          <div style="margin-top:10px;">${outras.map(linhaPromo).join('')}</div>
        </details>` : ''}
    </div>

    <!-- Criar desconto em item -->
    <div class="card" style="padding:20px;margin-bottom:20px;">
      <div class="section-title" style="font-size:15px;margin-bottom:4px;">Criar Desconto em Item</div>
      <p style="font-size:12.5px;color:var(--text-secondary);margin:0 0 16px;">Desconto de preço (PRICE_DISCOUNT) pontual num anúncio — até 14 dias de duração.</p>
      <div style="display:grid;--cols:1fr 1fr;gap:12px;">
        <div class="form-group">
          <label class="form-label">ID do Anúncio (MLB...)</label>
          <input class="form-input" id="pd-item" placeholder="MLB1234567890">
        </div>
        <div class="form-group">
          <label class="form-label">Preço Promocional (R$)</label>
          <input class="form-input" id="pd-preco" type="number" step="0.01" min="0" placeholder="0,00">
        </div>
        <div class="form-group">
          <label class="form-label">Início</label>
          <input class="form-input" id="pd-inicio" type="datetime-local">
        </div>
        <div class="form-group">
          <label class="form-label">Fim (máx. 14 dias do início)</label>
          <input class="form-input" id="pd-fim" type="datetime-local">
        </div>
      </div>
      <button class="btn btn-primary" style="margin-top:12px;" onclick="window._promoCriarDesconto()">Aplicar Desconto</button>
      <div id="pd-resultado" style="margin-top:10px;font-size:13px;"></div>
    </div>

    <!-- Criar cupom -->
    <div class="card" style="padding:20px;">
      <div class="section-title" style="font-size:15px;margin-bottom:4px;">Criar Cupom de Vendedor</div>
      <p style="font-size:12.5px;color:var(--text-secondary);margin:0 0 16px;">Cupom válido pra loja inteira, com código próprio.</p>
      <div style="display:grid;--cols:1fr 1fr;gap:12px;">
        <div class="form-group" style="grid-column:1/-1;">
          <label class="form-label">Nome do Cupom</label>
          <input class="form-input" id="cp-nome" placeholder="Ex: Black Friday 10%">
        </div>
        <div class="form-group">
          <label class="form-label">Tipo</label>
          <select class="form-select" id="cp-tipo">
            <option value="FIXED_PERCENTAGE">% de desconto</option>
            <option value="FIXED_AMOUNT">R$ fixo de desconto</option>
          </select>
        </div>
        <div class="form-group">
          <label class="form-label">Valor</label>
          <input class="form-input" id="cp-valor" type="number" step="0.01" min="0" placeholder="Ex: 10 (para 10%) ou 20.00">
        </div>
        <div class="form-group">
          <label class="form-label">Compra Mínima (R$)</label>
          <input class="form-input" id="cp-minimo" type="number" step="0.01" min="0" placeholder="0,00">
        </div>
        <div class="form-group">
          <label class="form-label">Orçamento Total (R$)</label>
          <input class="form-input" id="cp-orcamento" type="number" step="0.01" min="0" placeholder="0,00">
        </div>
        <div class="form-group">
          <label class="form-label">Usos por Cliente</label>
          <input class="form-input" id="cp-redeems" type="number" min="1" placeholder="1">
        </div>
        <div class="form-group">
          <label class="form-label">Início</label>
          <input class="form-input" id="cp-inicio" type="datetime-local">
        </div>
        <div class="form-group">
          <label class="form-label">Fim</label>
          <input class="form-input" id="cp-fim" type="datetime-local">
        </div>
      </div>
      <button class="btn btn-primary" style="margin-top:12px;" onclick="window._promoCriarCupom()">Criar Cupom</button>
      <div id="cp-resultado" style="margin-top:10px;font-size:13px;"></div>
    </div>
  `;
}

// Formata "2026-09-08T14:30" (datetime-local) pro formato que o ML espera: sem Z, sem offset.
function _promoDataML(inputId) {
  const v = document.getElementById(inputId).value;
  if (!v) return null;
  return v.length === 16 ? v + ':00' : v;
}

window._promoVerItens = async function(promotionId, promotionType) {
  const safeId = promotionId.replace(/[^a-zA-Z0-9]/g,'');
  const el = document.getElementById(`promo-itens-${safeId}`);
  if (!el || !contaAtual) return;
  if (el.dataset.aberto === '1') { el.innerHTML = ''; el.dataset.aberto = '0'; return; }

  el.innerHTML = `<div style="font-size:12px;color:var(--text-secondary);">Carregando itens...</div>`;
  const meliId = contaAtual.param_to_use?.meliUserId || contaAtual.external_id;
  try {
    const r = await MarketplaceAPI.call('ml_promotion_items', { meliUserId: meliId, promotion_id: promotionId, promotion_type: promotionType, limit: 20 });
    const itens = r?.data?.results || r?.results || [];
    if (!itens.length) { el.innerHTML = `<div style="font-size:12px;color:var(--text-secondary);">Nenhum item participante encontrado.</div>`; return; }
    el.innerHTML = `<table style="width:100%;border-collapse:collapse;margin-top:6px;">
      <thead><tr style="font-size:10.5px;color:var(--text-muted);text-transform:none;">
        <th style="text-align:left;padding:4px 8px;">Item</th><th style="text-align:right;padding:4px 8px;">De</th><th style="text-align:right;padding:4px 8px;">Por</th><th style="text-align:right;padding:4px 8px;">Desconto</th>
      </tr></thead>
      <tbody>${itens.map(it => {
        const de = it.original_price || 0, por = it.price || 0;
        const desc = de > 0 ? ((1 - por/de) * 100).toFixed(0) : 0;
        return `<tr style="border-top:1px solid var(--border);">
          <td style="padding:4px 8px;font-size:12px;"><a href="https://produto.mercadolivre.com.br/${it.id}" target="_blank" rel="noopener" style="color:var(--primary);">${it.id}</a></td>
          <td style="padding:4px 8px;font-size:12px;text-align:right;color:var(--text-muted);text-decoration:line-through;">${fmtR(de)}</td>
          <td style="padding:4px 8px;font-size:12px;text-align:right;font-weight:600;">${fmtR(por)}</td>
          <td style="padding:4px 8px;font-size:12px;text-align:right;color:var(--green);">-${desc}%</td>
        </tr>`;
      }).join('')}</tbody>
    </table>`;
    el.dataset.aberto = '1';
  } catch(e) {
    el.innerHTML = `<div style="font-size:12px;color:var(--red);">Erro: ${e.message}</div>`;
  }
};

window._promoCriarDesconto = async function() {
  if (!contaAtual) { GLR.avisar('Selecione uma conta primeiro.', 'info'); return; }
  const item = document.getElementById('pd-item').value.trim().toUpperCase();
  const preco = parseFloat(document.getElementById('pd-preco').value);
  const inicio = _promoDataML('pd-inicio');
  const fim = _promoDataML('pd-fim');
  const resDiv = document.getElementById('pd-resultado');

  if (!item || !item.startsWith('MLB')) { GLR.avisar('Informe o ID do anúncio (formato MLB1234567890).', 'info'); return; }
  if (!preco || preco <= 0) { GLR.avisar('Informe o preço promocional.', 'info'); return; }
  if (!inicio || !fim) { GLR.avisar('Informe início e fim do desconto.', 'info'); return; }

  resDiv.innerHTML = '⏳ Aplicando desconto...';
  const meliId = contaAtual.param_to_use?.meliUserId || contaAtual.external_id;
  try {
    const res = await window.GLRPromoML.aplicarConferindo((a, q) => MarketplaceAPI.call(a, q), {
      meliUserId: meliId, promotion_type: 'PRICE_DISCOUNT',
      items: [item], deal_price: preco, start_date: inicio, finish_date: fim,
    }, { type: 'PRICE_DISCOUNT' });
    if (res?.conferido) {
      resDiv.innerHTML = `<span style="color:var(--green);">✅ Desconto no anúncio — preço ${fmtR(res.conferido.price)}</span>`;
    } else if (res?.aplicado) {
      resDiv.innerHTML = `<span style="color:var(--green);">✅ Desconto aplicado — preço efetivo: ${fmtR(res.aplicado.price)} (original ${fmtR(res.aplicado.original_price)})${res.atencao ? '<br><span style="color:var(--yellow);">⚠️ ' + res.atencao + '</span>' : ''}</span>`;
    } else {
      resDiv.innerHTML = `<span style="color:var(--green);">✅ Desconto enviado.</span>`;
    }
  } catch(e) {
    resDiv.innerHTML = `<span style="color:var(--red);">❌ Erro: ${e.message}</span>`;
  }
};

window._promoCriarCupom = async function() {
  if (!contaAtual) { GLR.avisar('Selecione uma conta primeiro.', 'info'); return; }
  const nome = document.getElementById('cp-nome').value.trim();
  const tipo = document.getElementById('cp-tipo').value;
  const valor = parseFloat(document.getElementById('cp-valor').value);
  const minimo = parseFloat(document.getElementById('cp-minimo').value) || undefined;
  const orcamento = parseFloat(document.getElementById('cp-orcamento').value) || undefined;
  const redeems = parseInt(document.getElementById('cp-redeems').value) || undefined;
  const inicio = _promoDataML('cp-inicio');
  const fim = _promoDataML('cp-fim');
  const resDiv = document.getElementById('cp-resultado');

  if (!nome) { GLR.avisar('Informe o nome do cupom.', 'info'); return; }
  if (!valor || valor <= 0) { GLR.avisar('Informe o valor do desconto.', 'info'); return; }

  resDiv.innerHTML = '⏳ Criando cupom...';
  const meliId = contaAtual.param_to_use?.meliUserId || contaAtual.external_id;
  const payload = {
    meliUserId: meliId, name: nome, sub_type: tipo,
    min_purchase_amount: minimo, budget: orcamento, redeems_per_user: redeems,
    start_date: inicio, finish_date: fim,
  };
  if (tipo === 'FIXED_PERCENTAGE') payload.fixed_percentage = valor;
  else payload.fixed_amount = valor;

  try {
    const r = await MarketplaceAPI.call('ml_create_coupon', payload);
    const id = r?.data?.id || r?.id;
    resDiv.innerHTML = `<span style="color:var(--green);">✅ Cupom criado${id ? ' — ID ' + id : ''}.</span>`;
  } catch(e) {
    resDiv.innerHTML = `<span style="color:var(--red);">❌ Erro: ${e.message}</span>`;
  }
};

// ── Sugestões do Agente de Promoções (api/_promocoes.js, 1x por dia por loja) ──
// A margem do agente é estimada pelo repasse médio do produto; o "Aplicar" do ML
// usa a mesma chamada da aba "Promoções por anúncio". Shopee: só orienta.
const pa = { contas: [], conta: (() => { try { return localStorage.getItem('glr_pa_conta') || ''; } catch (e) { return ''; } })(), dados: null, carregando: false, erro: null, feito: {}, aplicando: {} };
const paH = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const paR = v => v == null ? '—' : 'R$ ' + (parseFloat(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const paP = v => v == null ? '—' : `${String(Math.round(v * 10) / 10).replace('.', ',')}%`;
async function carregarAgentePromo(forcarConta) {
  const el = document.getElementById('pm-agente'); if (!el || window._portalConfig) return;
  pa.erro = null;
  pa.adsMes = null;
  pa.carregando = true; renderAgentePromo();
  try {
    if (!pa.contas.length || forcarConta) {
      const { data, error } = await _sb.from('glr_sync_estado').select('marketplace,conta_id,ultimo_sucesso,ultimo_erro,resumo:cursor->resumo').eq('recurso', 'promocoes');
      if (error) throw error;
      let vinc = {}; try { vinc = JSON.parse(localStorage.getItem('glr_mc_vinculos') || '{}'); } catch (e) {}
      const nomes = new Map();
      for (const c of ((typeof GLR !== 'undefined' && GLR.clientes) || [])) for (const ct of (vinc[String(c.id)] || [])) [ct.external_id, ct.param_to_use?.shopId, ct.param_to_use?.meliUserId].filter(Boolean).forEach(i => nomes.set(String(i), `${c.nome} · ${ct.nickname || ct.external_id}`));
      pa.contas = (data || []).map(r => ({ ...r, nome: GLR.nomeConta(r.marketplace, r.conta_id) }))
        .sort((a, b) => (b.resumo?.sugeridas || 0) - (a.resumo?.sugeridas || 0) || a.nome.localeCompare(b.nome));
      if (!pa.contas.some(c => `${c.marketplace}:${c.conta_id}` === pa.conta)) pa.conta = pa.contas[0] ? `${pa.contas[0].marketplace}:${pa.contas[0].conta_id}` : '';
      { const cli = GLR.ctx?.cliente?.(); const doCli = cli ? pa.contas.find(c => GLR.ctx.clienteDaConta(c.marketplace, c.conta_id) === cli) : null; if (doCli && GLR.ctx.clienteDaConta(...pa.conta.split(':')) !== cli) pa.conta = `${doCli.marketplace}:${doCli.conta_id}`; } // cliente em foco
      GLR.quandoClientes(() => { pa.contas.forEach(c => { c.nome = GLR.nomeConta(c.marketplace, c.conta_id); }); renderAgentePromo(); });
    }
    pa.dados = null;
    if (pa.conta) {
      const [mkt, id] = pa.conta.split(':');
      const chaveConta = pa.conta;
      const [{ data, error }, ads] = await Promise.all([
        _sb.from('glr_sync_estado').select('cursor').eq('recurso', 'promocoes').eq('marketplace', mkt).eq('conta_id', id).limit(1),
        window.GLRPromoAds?.lerMes(window.BaseDados, mkt, [id]),
      ]);
      if (chaveConta !== pa.conta) return;
      if (error) throw error;
      pa.adsMes = ads;
      pa.dados = data?.[0]?.cursor || null;
    }
    pa.erro = null;
  } catch (e) { pa.erro = e.message || String(e); }
  pa.carregando = false; renderAgentePromo();
}
function renderAgentePromo() {
  const el = document.getElementById('pm-agente'); if (!el) return;
  if (pa.carregando && !pa.dados) { el.innerHTML = '<div class="pa-sub" style="padding:30px">Carregando sugestões…</div>'; return; }
  if (pa.erro) { el.innerHTML = `<div class="card" role="alert" style="padding:22px">Não consegui carregar as sugestões: ${paH(pa.erro)} <button class="btn btn-secondary btn-sm" onclick="window._paTentar()">Tentar de novo</button></div>`; return; }
  if (!pa.contas.length) { el.innerHTML = `<div class="card" style="padding:22px"><b>O Agente de Promoções ainda não rodou.</b><div class="pa-sub" style="margin-top:6px">Ele analisa cada loja uma vez por dia, depois das 06:00, usando o cálculo de estoque e margem (tela Estoque e margem). Sem custo cadastrado, o produto fica de fora.</div>${pa.erro ? `<div class="pa-sub" style="color:var(--red)">${paH(pa.erro)}</div>` : ''}</div>`; return; }
  const d = pa.dados, mkt = d?.mkt;
  const itens = d ? Object.entries(d.itens || {}).map(([id, x]) => ({ id, ...x })) : [];
  const zion = (mkt==='ml'&&String(d?.conta)==='3295870160')||(mkt==='shopee'&&String(d?.conta)==='1784778033');
  const sug = itens.filter(x => x.melhor && (!zion || Number.isFinite(x.melhor.m)&&x.melhor.m>=11)).sort((a, b) => (b.parado - a.parado) || (b.melhor.m - a.melhor.m));
  const emPromo = itens.filter(x => x.emPromo).sort((a, b) => (a.emPromo.m ?? 999) - (b.emPromo.m ?? 999));
  const mMin = zion ? 8 : (d?.margem_minima ?? 5);
  const quando = d?.em ? new Date(d.em).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—';
  const link = x => mkt === 'ml' ? `https://produto.mercadolivre.com.br/${String(x.id).replace(/^MLB/, 'MLB-')}` : `https://shopee.com.br/product/${paH(d.conta)}/${paH(x.id)}`;
  const est = x => x.e == null ? '—' : `${x.e} un.${x.d != null ? ` · ${x.d > 365 ? '+1 ano' : Math.round(x.d) + ' d'}` : ''}`;
  const fim = s => s ? new Date(s).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }) : '';
  el.innerHTML = `
    <div class="card pa-topo">
      <select class="form-control" style="max-width:340px" onchange="window._paConta(this.value)">
        ${pa.contas.map(c => { const k = `${c.marketplace}:${c.conta_id}`; return `<option value="${paH(k)}" ${k === pa.conta ? 'selected' : ''}>${paH(c.nome)}${c.resumo?.sugeridas ? ` — ${c.resumo.sugeridas} sugestão(ões)` : ''}</option>`; }).join('')}
      </select>
      <span class="pa-sub">analisado em ${quando} · margem mínima ${paP(mMin)} + 3 pontos de folga para o ADS · margem antes de Ads estimada pelo repasse médio do produto</span>
      ${pa.massa ? '' : '<button class="btn btn-secondary btn-sm" onclick="window._paMassaAbrir()">Aplicar em várias lojas</button>'}
      <span class="pa-sub">${pa.adsMes ? `Ads no mês: ${paR(pa.adsMes.valor)} · TACOS ${paP(pa.adsMes.pct)} (informativo, fora da margem)` : 'Ads do mês sem dados suficientes'}</span>
    </div>
    ${htmlMassaLojas()}
    ${!d ? '<div class="pa-sub" style="padding:20px">Sem dados desta conta.</div>' : `
    <div class="card pa-card">
      <div class="pa-tit">Promoções que cabem na margem <span class="pa-sub">${sug.length} produto(s) · estoque parado primeiro</span></div>
      ${sug.length ? `<div style="overflow-x:auto"><table class="pa-tab"><thead><tr><th>Produto</th><th>Estoque</th><th>Promoção sugerida</th><th>Preço</th><th>Desconto</th><th>Você recebe</th><th>Margem estimada</th><th>ACOS alvo na promoção</th><th></th></tr></thead><tbody>
        ${sug.map(x => { const o = x.melhor, f = pa.feito[x.id]; return `<tr>
          <td class="pa-prod"><a href="${link(x)}" target="_blank" rel="noopener">${paH(x.n)}</a><div class="pa-sub">${paH(x.id)}${x.parado ? ' · <b style="color:var(--yellow)">estoque parado</b>' : ''}</div></td>
          <td>${est(x)}</td>
          <td>${paH(o.rot)}${o.nome ? `<div class="pa-sub">${paH(o.nome)}${o.fim ? ` · até ${fim(o.fim)}` : ''}</div>` : ''}</td>
          <td><b>${paR(o.preco)}</b><div class="pa-sub">de ${paR(x.p)}</div></td><td>${paP(o.desconto)}</td><td>${paR(o.recebido)}${o.recebido > o.preco + 0.01 ? '<div class="pa-sub">o ML banca parte</div>' : ''}</td>
          <td>${paP(o.m)}</td><td>${paP(o.aa)}</td>
          <td>${mkt === 'ml' && o.tipo === 'SMART_LIGHTNING' ? '<span class="pa-sub">relâmpago co-participado: aplique na aba “Promoções por anúncio”</span>' : mkt === 'ml' ? (f ? `<span class="pa-sub" style="color:${f.ok ? 'var(--green)' : 'var(--red)'}">${paH(f.txt)}</span>` : `<button class="btn btn-primary btn-sm" ${pa.aplicando[x.id] ? 'disabled' : ''} onclick="window._paAplicar('${paH(x.id)}')">${pa.aplicando[x.id] ? 'Aplicando…' : 'Aplicar'}</button>`) : '<span class="pa-sub">coloque num desconto da loja na Shopee</span>'}</td>
        </tr>`; }).join('')}
      </tbody></table></div>` : '<div class="pa-sub" style="padding:10px 0">Nenhuma promoção nova cabe na margem hoje.</div>'}
      ${(d.colab || []).length ? `<div class="pa-sub" style="margin-top:10px">Com o agente de Estoque: ${(d.colab || []).slice(0, 5).map(c => paH(c.texto)).join(' · ')}</div>` : ''}
    </div>
    <div class="card pa-card">
      <div class="pa-tit">Já em promoção <span class="pa-sub">margem no preço atual — o ADS usa o ACOS alvo abaixo enquanto a promoção durar</span></div>
      ${emPromo.length ? `<div style="overflow-x:auto"><table class="pa-tab"><thead><tr><th>Produto</th><th>Promoção</th><th>Preço</th><th>Você recebe</th><th>Margem estimada</th><th>ACOS alvo</th></tr></thead><tbody>
        ${emPromo.map(x => { const p = x.emPromo, baixa = p.m != null && p.m < mMin; return `<tr><td class="pa-prod"><a href="${link(x)}" target="_blank" rel="noopener">${paH(x.n)}</a></td><td>${paH(p.tipo)}${p.fim ? `<div class="pa-sub">até ${fim(p.fim)}</div>` : ''}</td><td>${paR(p.preco)}</td><td>${paR(p.recebido)}</td><td style="color:${baixa ? 'var(--red)' : 'inherit'}">${paP(p.m)}${baixa ? '<div class="pa-sub" style="color:var(--red)">abaixo da mínima</div>' : ''}</td><td>${paP(p.aa)}</td></tr>`; }).join('')}
      </tbody></table></div>` : '<div class="pa-sub" style="padding:10px 0">Nenhum produto analisado está em promoção.</div>'}
    </div>`}
    <style>
      .pa-sub{font-size:12px;color:var(--text-muted)} .pa-topo{display:flex;gap:14px;align-items:center;flex-wrap:wrap;padding:12px 16px;margin-bottom:14px}
      .pa-card{padding:14px 16px;margin-bottom:14px} .pa-tit{font-weight:650;font-size:14px;margin-bottom:10px;display:flex;gap:10px;align-items:baseline;flex-wrap:wrap}
      .pa-tab{width:100%;border-collapse:collapse;font-size:12.5px;font-variant-numeric:tabular-nums} .pa-tab th,.pa-tab td{padding:8px;border-bottom:1px solid var(--border);text-align:left;white-space:nowrap;vertical-align:middle}
      .pa-prod{white-space:normal!important;min-width:220px;max-width:360px} .pa-prod a{color:var(--text-primary);text-decoration:none;font-weight:550} .pa-prod a:hover{text-decoration:underline}
    </style>`;
}
window._paTentar = () => carregarAgentePromo(true);
window._paConta = k => { pa.conta = k; try { localStorage.setItem('glr_pa_conta', k); } catch (e) {} GLR.ctx?.definirPorConta(...k.split(':')); carregarAgentePromo(); };
window._paAplicar = async id => {
  const d = pa.dados, x = d?.itens?.[id], o = x?.melhor; if (!o || d.mkt !== 'ml') return;
  if(String(d.conta)==='3295870160'&&(!Number.isFinite(o.m)||o.m<11))return;
  if (!(await GLR.confirmar(`Aplicar "${o.rot}${o.nome ? ' — ' + o.nome : ''}" em ${x.n.slice(0, 60)} por ${paR(o.preco)} (${paP(o.desconto)} de desconto)?

Margem estimada ${paP(o.m)}. O valor exato (tarifa e frete no preço novo) aparece na aba "Promoções por anúncio".`))) return;
  pa.aplicando[id] = true; renderAgentePromo();
  try {
    const aplicado = await paAplicarSugestao(d.conta, id, x, o);
    pa.feito[id] = { ok: true, txt: `Aplicado a ${paR(aplicado.preco)}${aplicado.atencao ? ` — ${aplicado.atencao}` : ''}` };
  } catch (e) { pa.feito[id] = { ok: false, txt: `Não aplicou: ${e.message || e}` }; }
  pa.aplicando[id] = false; renderAgentePromo();
};
// Mesmo formato da aba "Promoções por anúncio". Relâmpago co-participado não entra (aplica na outra aba).
function paParams(conta, id, o) {
  if (o.tipo === 'SMART_LIGHTNING') return null;
  const base = { meliUserId: conta, promotion_type: o.tipo };
  if (o.tipo === 'PRICE_DISCOUNT') {
    const fmt = dt => dt.toISOString().slice(0, 19);
    const ini = new Date(Date.now() - 3 * 3600000 + 5 * 60000), fimD = new Date(ini.getTime() + 13 * 86400000);
    return { ...base, items: [id], deal_price: o.preco, start_date: fmt(ini), finish_date: fmt(fimD) };
  }
  if (['SMART', 'PRICE_MATCHING', 'PRE_NEGOTIATED', 'UNHEALTHY_STOCK'].includes(o.tipo)) return { ...base, promotion_id: o.id, items: [{ id, offer_id: o.ref }] };
  return { ...base, promotion_id: o.id, items: [{ id, deal_price: o.preco, ...(o.ref ? { offer_id: o.ref } : {}) }] };
}
async function paAplicarSugestao(conta, id, x, o) {
  const params = paParams(conta, id, o);
  if (!params) throw new Error('relâmpago co-participado: aplique na aba "Promoções por anúncio"');
  const res = await window.GLRPromoML.aplicarConferindo((a, q) => MarketplaceAPI.call(a, q), params, { type: o.tipo, id: o.id });
  const aplicado = parseFloat(res.conferido?.price) || parseFloat(res.aplicado?.price) || o.preco;
  _sb.from('glr_agente_log').insert({ conta_id: String(conta), tipo: 'decisao', origem: 'analista', resultado: 'executado',
    titulo: `Promoção aplicada — ${String(x.n || '').slice(0, 70)}`, explicacao: `${o.rot}${o.nome ? ' "' + o.nome + '"' : ''} a ${paR(aplicado)} (${paP(o.desconto)} de desconto), sugerida pelo Agente de Promoções com margem estimada de ${paP(o.m)}.`,
    dados: { agente: 'promocoes', marketplace: 'ml', item_id: id, preco: aplicado, tipo_promocao: o.tipo } }).then(() => {}, () => {});
  return { preco: aplicado, atencao: res.atencao };
}
// Sugestões que cabem na margem de uma conta (a mesma regra da tabela)
function paSugestoes(d) {
  const zion = (d?.mkt === 'ml' && String(d?.conta) === '3295870160') || (d?.mkt === 'shopee' && String(d?.conta) === '1784778033');
  return Object.entries(d?.itens || {}).map(([id, x]) => ({ id, ...x }))
    .filter(x => x.melhor && (!zion || Number.isFinite(x.melhor.m) && x.melhor.m >= 11) && x.melhor.tipo !== 'SMART_LIGHTNING');
}
// ── Várias lojas de uma vez (Mercado Livre): aplica todas as sugestões que cabem na margem
//    das contas marcadas, depois de uma confirmação com o total por conta. ──
window._paMassaAbrir = () => { pa.massa = { sel: new Set(), rodando: false, prog: '', res: null }; renderAgentePromo(); };
window._paMassaFechar = () => { if (!pa.massa?.rodando) { pa.massa = null; renderAgentePromo(); } };
window._paMassaMarcar = (k, v) => { v ? pa.massa.sel.add(k) : pa.massa.sel.delete(k); renderAgentePromo(); };
window._paMassaAplicar = async () => {
  const m = pa.massa; if (!m || m.rodando) return;
  const contas = pa.contas.filter(c => c.marketplace === 'ml' && m.sel.has(`ml:${c.conta_id}`));
  if (!contas.length) return GLR.avisar('Marque as lojas.', 'erro');
  const { data, error } = await _sb.from('glr_sync_estado').select('conta_id,cursor').eq('recurso', 'promocoes').eq('marketplace', 'ml').in('conta_id', contas.map(c => c.conta_id));
  if (error) return GLR.avisar('Não consegui ler as sugestões: ' + error.message, 'erro');
  const plano = (data || []).map(r => ({ conta: r.conta_id, nome: GLR.nomeConta('ml', r.conta_id), d: r.cursor, sug: paSugestoes(r.cursor) })).filter(p => p.sug.length);
  const total = plano.reduce((s, p) => s + p.sug.length, 0);
  if (!total) return GLR.avisar('Nenhuma sugestão que cabe na margem nessas lojas hoje.', 'info');
  if (!(await GLR.confirmar(`Aplicar ${total} promoção(ões) sugeridas pelo agente (todas dentro da margem mínima) em ${plano.length} loja(s) do Mercado Livre?\n\n${plano.map(p => `${p.nome}: ${p.sug.length}`).join('\n')}\n\nOs preços promocionais entram no ar agora.`, { ok: 'Aplicar promoções', perigo: true }))) return;
  m.rodando = true; m.res = { ok: 0, erros: [] }; renderAgentePromo();
  let n = 0;
  for (const p of plano) for (const x of p.sug) {
    m.prog = `${p.nome}: ${++n} de ${total}`; renderAgentePromo();
    try { await paAplicarSugestao(p.conta, x.id, x, x.melhor); m.res.ok++; if (`ml:${p.conta}` === pa.conta) pa.feito[x.id] = { ok: true, txt: 'Aplicado (várias lojas)' }; }
    catch (e) { m.res.erros.push(`${p.nome} · ${String(x.n || x.id).slice(0, 50)}: ${e.message || e}`); }
  }
  m.rodando = false; m.prog = ''; renderAgentePromo();
  GLR.avisar(`${m.res.ok} promoção(ões) aplicadas${m.res.erros.length ? `, ${m.res.erros.length} com erro` : ''}.`, m.res.erros.length ? 'info' : 'sucesso');
};
function htmlMassaLojas() {
  const m = pa.massa; if (!m) return '';
  const ml = pa.contas.filter(c => c.marketplace === 'ml' && (c.resumo?.sugeridas || 0) > 0);
  return `<div class="card pa-card">
    <div class="pa-tit">Aplicar em várias lojas <span class="pa-sub">Mercado Livre · só as sugestões que cabem na margem mínima · relâmpago co-participado fica de fora</span></div>
    ${ml.length ? `<div style="display:flex;flex-wrap:wrap;gap:6px 18px;margin-bottom:10px;">${ml.map(c => { const k = `ml:${c.conta_id}`; return `<label style="font-size:12.5px;display:flex;gap:6px;align-items:center;"><input type="checkbox" ${m.sel.has(k) ? 'checked' : ''} onchange="window._paMassaMarcar('${paH(k)}',this.checked)">${paH(c.nome)} <span class="pa-sub">(${c.resumo.sugeridas})</span></label>`; }).join('')}</div>` : '<div class="pa-sub">Nenhuma loja do Mercado Livre com sugestão hoje.</div>'}
    <div style="display:flex;gap:10px;align-items:center;">
      <button class="btn btn-primary btn-sm" ${m.rodando ? 'disabled' : ''} onclick="window._paMassaAplicar()">Aplicar nas ${m.sel.size} loja(s) marcada(s)</button>
      <button class="btn btn-ghost btn-sm" ${m.rodando ? 'disabled' : ''} onclick="window._paMassaFechar()">Fechar</button>
      ${m.prog ? `<span class="pa-sub">${paH(m.prog)}</span>` : ''}
    </div>
    ${m.res ? `<div style="margin-top:8px;font-size:12.5px;"><b>${m.res.ok} aplicada(s)</b>${m.res.erros.length ? `, ${m.res.erros.length} com erro:<div style="max-height:160px;overflow:auto;">${m.res.erros.map(e => `<div class="pa-sub">${paH(e)}</div>`).join('')}</div>` : ''}</div>` : ''}
  </div>`;
}

if (typeof Router !== 'undefined') {
  Router.register('promocoes', renderPage);
}

})();
