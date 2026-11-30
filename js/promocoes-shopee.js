// ============================================================
// GLR Consultoria — Promoções da Shopee (aba Promoções, seletor "Shopee")
// ------------------------------------------------------------
// Primeira versão: SÓ LEITURA. Nada aqui cria desconto, muda preço ou entra
// em campanha — mostra o que está rodando (ou vai rodar) e a margem de cada
// variação nesse preço, com a mesma conta da Central de Promoções do ML:
//   margem = (preço − taxa da Shopee − custo − imposto − despesas − ADS) ÷ preço
// Taxa da Shopee (comissão + taxa de serviço + frete):
//   • "medida": o que a loja recebe por real vendido daquele anúncio, medido
//     nos pedidos (agente de Estoque/Margem, glr_sync_estado recurso 'sinais').
//     É a fonte preferida: já traz a comissão real, o frete e a taxa de serviço.
//   • "tabela": sem vendas para medir, a tabela de comissão por faixa de preço
//     de 2026 (CNPJ) — a mesma do Criador de anúncios e da calculadora.
//   A Shopee não cobra frete à parte do vendedor nesse modelo (está na taxa).
// Custo: cadastro da tela Produtos (GLRProductCost) e, se faltar, o catálogo de
// Vendas (glr_vendas_custo_catalogo, por nome ou id do anúncio). Sem custo, a
// margem fica VAZIA ("sem custo") — nunca zero.
// Abas: Por anúncio (preço atual, se está em promoção e o maior desconto que
// ainda deixa a margem mínima), Descontos da loja, Oferta relâmpago e Cupons.
// Dados (Tiops, via /api/mcp, só equipe): shopee_list_items +
// shopee_get_items_batch, shopee_get_discount_list + shopee_get_discount,
// shopee_flash_sale_list + shopee_flash_sale_items, shopee_get_voucher_list.
// ============================================================
(function (root) {

// ── Conta (pura, testada em tests/promocoes-shopee.test.js) ──
// Tabela de comissão da Shopee 2026 por faixa de preço do item: % + R$ fixo por item vendido
const FAIXAS = [
  { ate: 8, c: 50, f: 0 },
  { ate: 80, c: 20, f: 4 },
  { ate: 100, c: 14, f: 16 },
  { ate: 200, c: 14, f: 20 },
  { ate: Infinity, c: 14, f: 26 },
];
const faixaDe = p => FAIXAS.find(x => p < x.ate) || FAIXAS[FAIXAS.length - 1];

// Taxa da Shopee num preço: medida nas vendas (rz = recebido ÷ preço) ou pela tabela
function taxaShopee(preco, rz) {
  if (!(preco > 0)) return null;
  if (rz != null && isFinite(rz) && rz > 0 && rz <= 1) return { valor: preco * (1 - rz), fonte: 'medida' };
  const x = faixaDe(preco);
  return { valor: preco * x.c / 100 + x.f, fonte: 'tabela' };
}

// d: { imp, extraPct, extraFixo, ads } (% do preço; extraFixo em R$ por pedido)
function margemNoPreco(preco, custo, rz, d) {
  const tx = taxaShopee(preco, rz);
  if (!tx) return null;
  const desp = preco * ((d.imp || 0) + (d.extraPct || 0) + (d.ads || 0)) / 100 + (d.extraFixo || 0);
  if (custo == null || !(custo > 0)) return { taxa: tx.valor, fonte: tx.fonte, despesas: desp, lucro: null, margem: null };
  const lucro = preco - tx.valor - custo - desp;
  return { taxa: tx.valor, fonte: tx.fonte, despesas: desp, lucro, margem: lucro / preco * 100 };
}

// Menor preço que ainda deixa a margem mínima m (%). null = nenhum preço deixa / sem custo.
function precoMinimo(custo, rz, d, m) {
  if (custo == null || !(custo > 0)) return null;
  const pctDesp = ((d.imp || 0) + (d.extraPct || 0) + (d.ads || 0) + m) / 100;
  const fixos = custo + (d.extraFixo || 0);
  if (rz != null && isFinite(rz) && rz > 0 && rz <= 1) {
    const den = rz - pctDesp;
    return den > 0 ? Math.ceil(fixos / den * 100) / 100 : null;
  }
  // tabela por faixa: dentro de cada faixa a margem sobe com o preço — o menor preço válido é o da faixa mais baixa que fecha
  let ant = 0;
  for (const x of FAIXAS) {
    const den = 1 - x.c / 100 - pctDesp;
    if (den > 0) {
      const p = Math.max(ant, Math.ceil((fixos + x.f) / den * 100) / 100);
      if (p < x.ate) return p;
    }
    ant = x.ate;
  }
  return null;
}

// Quanto um cupom tira do vendedor num pedido de 1 unidade a esse preço (R$). null = cupom não vale nesse preço.
// reward_type: 1 valor fixo, 2 porcentagem, 3 moedas de volta (bancadas pela loja)
function custoCupom(v, preco) {
  if (!(preco > 0)) return null;
  if (parseFloat(v.min_basket_price) > 0 && preco < parseFloat(v.min_basket_price)) return null;
  const teto = parseFloat(v.max_price) > 0 ? parseFloat(v.max_price) : Infinity;
  if (v.reward_type === 1) return Math.min(preco, parseFloat(v.discount_amount) || 0);
  if (v.reward_type === 2 || v.reward_type === 3) return Math.min(preco * (parseFloat(v.percentage) || 0) / 100, teto);
  return null;
}

const calc = { FAIXAS, taxaShopee, margemNoPreco, precoMinimo, custoCupom };
if (typeof module !== 'undefined' && module.exports) { module.exports = calc; return; }

// ── Tela ──
const h = t => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const R = v => v == null || !isFinite(v) ? '—' : (+v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const P = v => v == null || !isFinite(v) ? '—' : (+v).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + '%';
const lerJSON = (k, d) => { try { return JSON.parse(localStorage.getItem(k) || '') ?? d; } catch (e) { return d; } };
const dataBR = s => s ? new Date(s * 1000).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' }) : '—';
const foto = img => !img ? '' : /^https?:/.test(img) ? img : `https://down-br.img.susercontent.com/file/${img}`;

const st = {
  contas: [], conta: '', aba: lerJSON('glr_pms_aba', 'anuncio') || 'anuncio', filtro: 'todos', abertos: {},
  carregando: false, progresso: '', erro: null, avisos: [], buscadoEm: null,
  itens: {}, sinais: {}, descontos: [], flash: [], cupons: [],
};
let geracao = 0;

async function tentar(fn, n = 3) {
  for (let i = 0; ; i++) {
    try { return await fn(); } catch (e) { if (i >= n - 1 || /404|not.?found/i.test(e.message)) throw e; await new Promise(r => setTimeout(r, 700 * (i + 1))); }
  }
}
const resp = r => r?.response || r?.data?.response || r?.data || {};
const call = (a, p) => tentar(() => MarketplaceAPI.call(a, { shopId: st.conta, ...p })).then(resp);

const margemMin = () => { const v = parseFloat(lerJSON('glr_promo_margem_min', {})[st.conta]); return isNaN(v) ? 15 : v; };
function despesas() {
  const imp = parseFloat(lerJSON('glr_aliquotas', {})[st.conta]) || 0;
  let extraPct = 0, extraFixo = 0;
  for (const l of lerJSON('glr_vendas_linhas', [])) { if (l.tipo === 'pct') extraPct += parseFloat(l.valor) || 0; else extraFixo += parseFloat(l.valor) || 0; }
  const ads = parseFloat(lerJSON('glr_promo_ads_pct', {})[st.conta]) || 0;
  return { imp, extraPct, extraFixo, ads };
}
function custoDe(id, nome) {
  const cat = lerJSON('glr_vendas_custo_catalogo', {});
  if (window.GLRProductCost) {
    const r = GLRProductCost.resolve({ itens: [{ item_id: String(id), nome, qtd: 1 }], catalogo: cat, produtos: lerJSON('glr_produtos', []), clienteId: GLR.ctx?.clienteDaConta?.('shopee', st.conta) || '', mkt: 'shopee', contaId: st.conta });
    if (r?.total > 0) return r.total;
  }
  const v = parseFloat(cat[nome]) || parseFloat(cat[String(id)]);
  return v > 0 ? v : null;
}
const rzDe = id => { const v = st.sinais?.[String(id)]?.rz; return v != null && isFinite(v) ? v : null; };
const nomeDe = (id, alt) => st.itens[String(id)]?.nome || alt || `Anúncio ${id}`;
function avaliar(id, nome, preco) {
  const custo = custoDe(id, nomeDe(id, nome));
  return { custo, ...(margemNoPreco(preco, custo, rzDe(id), despesas()) || {}) };
}

// ── Contas Shopee ──
async function carregarContas() {
  let contas = [];
  try { contas = await MarketplaceAPI.listAccounts(); } catch (e) { contas = lerJSON('glr_mc_accounts', []); }
  const nicks = lerJSON('glr_mc_nicknames', {});
  st.contas = (contas || []).filter(c => c.marketplace === 'shopee').map(c => ({ id: String(c.param_to_use?.shopId || c.external_id), nome: nicks[c.external_id] || c.tags?.[0]?.name || c.nickname || c.name || c.external_id }))
    .sort((a, b) => String(a.nome).localeCompare(String(b.nome), 'pt-BR'));
  let atual = st.conta || lerJSON('glr_pms_conta', '') || '';
  if (GLR.ctx?.focarConta) atual = GLR.ctx.focarConta('shopee', st.contas.map(c => c.id), atual);
  if (!st.contas.some(c => c.id === String(atual))) atual = st.contas.length === 1 ? st.contas[0].id : '';
  st.conta = String(atual || '');
  render();
  if (st.conta) carregar();
}

// ── Carga ──
async function carregar() {
  if (!st.conta) return;
  const minha = ++geracao, vivo = () => minha === geracao;
  Object.assign(st, { carregando: true, erro: null, avisos: [], itens: {}, sinais: {}, descontos: [], flash: [], cupons: [], abertos: {} });
  const prog = t => { if (vivo()) { st.progresso = t; render(); } };
  const aviso = (o, e) => st.avisos.push(`${o}: ${String(e?.message || e).slice(0, 140)}`);
  render();
  const agora = Date.now() / 1000;
  try {
    // taxa medida nas vendas (agente de Estoque/Margem)
    try {
      const { data } = await _sb.from('glr_sync_estado').select('cursor').eq('marketplace', 'shopee').eq('conta_id', st.conta).eq('recurso', 'sinais').maybeSingle();
      st.sinais = data?.cursor?.itens || {};
    } catch (e) {}

    await Promise.all([
      // anúncios ativos (preço atual de cada variação)
      (async () => {
        try {
          const ids = [];
          for (let off = 0; off < 20000;) {
            const d = await call('shopee_list_items', { item_status: 'NORMAL', offset: off, page_size: 100 });
            (d.item || []).forEach(x => ids.push(Number(x.item_id)));
            if (!d.has_next_page || !(d.item || []).length) break;
            off = d.next_offset || off + 100;
          }
          for (let i = 0; i < ids.length && vivo(); i += 50) {
            prog(`anúncios ${Math.min(i + 50, ids.length)}/${ids.length}…`);
            const d = await call('shopee_get_items_batch', { item_id_list: ids.slice(i, i + 50) });
            for (const b of (d.item_list || [])) {
              const pi = b.price_info?.[0] || {};
              const modelos = (b.models || []).map(m => ({ id: m.model_id, nome: m.model_name || (m.tier_index || []).join('/'), atual: parseFloat(m.price_info?.[0]?.current_price), orig: parseFloat(m.price_info?.[0]?.original_price) })).filter(m => m.atual > 0);
              const atual = modelos.length ? Math.min(...modelos.map(m => m.atual)) : parseFloat(pi.current_price ?? b.price_min);
              const orig = modelos.length ? Math.min(...modelos.map(m => m.orig || m.atual)) : parseFloat(pi.original_price) || atual;
              st.itens[String(b.item_id)] = { id: String(b.item_id), nome: b.item_name, foto: b.image?.image_url_list?.[0] || '', atual, orig, modelos, promo: !!(b.has_promotion || (b.models || []).some(m => m.has_promotion) || (orig > 0 && atual < orig - 0.01)), estoque: b.stock_info_v2?.summary_info?.total_available_stock ?? null };
            }
          }
        } catch (e) { aviso('Anúncios', e); }
      })(),
      // descontos da loja (em andamento e programados) com os itens de cada um
      (async () => {
        try {
          for (const status of ['ongoing', 'upcoming']) {
            for (let pg = 1; pg <= 20; pg++) {
              const d = await call('shopee_get_discount_list', { discount_status: status, page_no: pg, page_size: 100 });
              for (const x of (d.discount_list || [])) st.descontos.push({ id: x.discount_id, nome: x.discount_name, status, ini: x.start_time, fim: x.end_time, itens: [] });
              if (!d.more) break;
            }
          }
          for (const ds of st.descontos) {
            if (!vivo()) return;
            prog(`descontos: ${ds.nome}…`);
            try {
              for (let pg = 1; pg <= 50; pg++) {
                const d = await call('shopee_get_discount', { discount_id: ds.id, page_no: pg, page_size: 100 });
                for (const it of (d.item_list || [])) {
                  const modelos = (it.model_list || []).length
                    ? it.model_list.map(m => ({ id: m.model_id, nome: m.model_name, orig: parseFloat(m.model_original_price), promo: parseFloat(m.model_promotion_price), estoque: m.model_promotion_stock || null }))
                    : [{ id: 0, nome: '', orig: parseFloat(it.item_original_price), promo: parseFloat(it.item_promotion_price), estoque: it.item_promotion_stock || null }];
                  ds.itens.push({ id: String(it.item_id), nome: it.item_name, limite: it.purchase_limit || null, modelos: modelos.filter(m => m.promo > 0) });
                }
                if (!d.more) break;
              }
            } catch (e) { ds.erro = String(e.message || e).slice(0, 140); }
          }
        } catch (e) { aviso('Descontos', e); }
      })(),
      // oferta relâmpago: campanhas que ainda não acabaram
      (async () => {
        try {
          const camp = [];
          for (let off = 0; off <= 1000; off += 100) {
            const d = await call('shopee_flash_sale_list', { type: 0, offset: off, limit: 100 });
            const l = d.flash_sale_list || [];
            for (const x of l) if (x.end_time > agora && x.status !== 0) camp.push(x);
            // a lista vem da mais nova para a mais antiga: parou de ter campanha viva, acabou
            if (l.length < 100 || !l.some(x => x.end_time > agora)) break;
          }
          camp.sort((a, b) => a.start_time - b.start_time);
          for (const c of camp) {
            if (!vivo()) return;
            prog(`oferta relâmpago de ${dataBR(c.start_time)}…`);
            const f = { id: c.flash_sale_id, ini: c.start_time, fim: c.end_time, status: c.status, ativos: c.enabled_item_count, total: c.item_count, cliques: c.click_count, lembretes: c.remindme_count, itens: [] };
            try {
              const porItem = {};
              for (let off = 0; off < 2000; off += 100) {
                const d = await call('shopee_flash_sale_items', { flash_sale_id: c.flash_sale_id, offset: off, limit: 100 });
                for (const i of (d.item_info || [])) porItem[i.item_id] = porItem[i.item_id] || { id: String(i.item_id), nome: i.item_name, foto: foto(i.image), modelos: [] };
                const ms = d.models || d.item_list || [];
                for (const m of ms) {
                  const it = porItem[m.item_id] = porItem[m.item_id] || { id: String(m.item_id), nome: '', modelos: [] };
                  it.modelos.push({ id: m.model_id, nome: m.model_name || '', orig: parseFloat(m.original_price), promo: parseFloat(m.input_promotion_price ?? m.promotion_price_with_tax), estoque: m.campaign_stock ?? null, limite: m.purchase_limit || null, ativo: m.status === 1, recusa: m.reject_reason || '' });
                }
                if (!ms.length || off + 100 >= (d.total_count || 0)) break;
              }
              f.itens = Object.values(porItem);
            } catch (e) { f.erro = String(e.message || e).slice(0, 140); }
            st.flash.push(f);
          }
        } catch (e) { aviso('Oferta relâmpago', e); }
      })(),
      // cupons em andamento e programados
      (async () => {
        try {
          for (const status of ['ongoing', 'upcoming']) {
            for (let pg = 1; pg <= 20; pg++) {
              const d = await call('shopee_get_voucher_list', { status, page_no: pg, page_size: 50 });
              for (const v of (d.voucher_list || [])) st.cupons.push({ ...v, _status: status });
              if (!d.more) break;
            }
          }
        } catch (e) { aviso('Cupons', e); }
      })(),
    ]);
  } catch (e) { if (vivo()) st.erro = e.message || String(e); }
  if (!vivo()) return;
  st.carregando = false; st.progresso = ''; st.buscadoEm = Date.now();
  render();
}

// ── Montagem das linhas ──
// pior variação de um item numa promoção (a de menor margem)
function linhaPromo(it) {
  const nome = nomeDe(it.id, it.nome);
  const ms = it.modelos.map(m => ({ ...m, ...avaliar(it.id, nome, m.promo), desc: m.orig > 0 ? (1 - m.promo / m.orig) * 100 : null }));
  const comM = ms.filter(m => m.margem != null);
  const pior = comM.length ? comM.reduce((a, b) => (b.margem < a.margem ? b : a)) : ms[0];
  return { ...it, nome, foto: it.foto || st.itens[it.id]?.foto || '', ms, pior, semCusto: !comM.length };
}
const situacao = (mg, m) => mg == null ? 'semcusto' : mg >= m ? 'bate' : 'abaixo';

function linhasAnuncio() {
  const m = margemMin(), d = despesas();
  const emDesc = new Set(st.descontos.flatMap(x => x.itens.map(i => i.id)));
  const emFlash = new Set(st.flash.flatMap(x => x.itens.map(i => i.id)));
  return Object.values(st.itens).map(it => {
    const a = avaliar(it.id, it.nome, it.atual);
    const pMin = precoMinimo(a.custo, rzDe(it.id), d, m);
    const folga = pMin != null && it.atual > 0 ? Math.max(0, (1 - pMin / it.atual) * 100) : null;
    const onde = [emDesc.has(it.id) && 'desconto', emFlash.has(it.id) && 'relâmpago'].filter(Boolean);
    if (!onde.length && it.promo) onde.push('com desconto');
    return { ...it, ...a, pMin, folga, onde, sit: situacao(a.margem, m) };
  });
}

// ── Render ──
function chip(mg, m) {
  const c = mg == null ? 'var(--text-muted)' : mg >= m ? 'var(--green)' : mg >= 0 ? 'var(--yellow)' : 'var(--red)';
  return `<span class="pm-chip" style="--c:${c}">${mg == null ? 'sem custo' : P(mg)}</span>`;
}
const fonteTxt = f => f === 'medida' ? '<span class="pm-mut" title="Comissão, taxa de serviço e frete medidos nos pedidos deste anúncio">medida nas vendas</span>' : f === 'tabela' ? '<span class="pm-mut" title="Sem vendas para medir: tabela de comissão da Shopee 2026 por faixa de preço">tabela 2026</span>' : '';
const anuncioCel = (id, nome, img) => `<div class="pm-anuncio">${img ? `<img src="${h(img)}" alt="" loading="lazy">` : ''}<div><a href="https://shopee.com.br/product/${h(st.conta)}/${h(id)}" target="_blank" rel="noopener">${h(nome)}</a><div class="pm-mut">${h(id)}</div></div></div>`;
const card = (k, rot, n, sub, cor, ativo) => `<button class="pm-card ${ativo ? 'on' : ''}" style="--c:${cor}" onclick="window._pmsFiltro('${k}')"><span class="pm-rot">${rot}</span><b>${n}</b><span class="pm-sub">${sub}</span></button>`;

function tabelaPromoItens(itens, chave, extraCols) {
  const m = margemMin();
  const linhas = itens.filter(i => i.modelos.length).map(linhaPromo).sort((a, b) => (a.pior?.margem ?? 999) - (b.pior?.margem ?? 999));
  if (!linhas.length) return '<div class="pm-mut" style="padding:10px">Nenhum produto nesta promoção.</div>';
  return `<div style="overflow-x:auto"><table class="pm-tab"><thead><tr><th>Produto</th><th class="pm-n">Preço cheio</th><th class="pm-n">Preço na promoção</th><th class="pm-n">Desconto</th><th class="pm-n">Taxa Shopee</th><th class="pm-n">Custo</th><th class="pm-n">Lucro</th><th>Margem</th>${extraCols ? '<th>Na campanha</th>' : ''}</tr></thead><tbody>
    ${linhas.map(l => {
      const k = `${chave}|${l.id}`, aberto = st.abertos[k], p = l.pior || {};
      const precos = l.ms.map(x => x.promo), pmin = Math.min(...precos), pmax = Math.max(...precos);
      const abaixo = l.ms.filter(x => x.margem != null && x.margem < m).length;
      const linhaM = (x, sub) => `<tr${sub ? ' class="pm-subl"' : ''}>
        <td>${sub ? `<span class="pm-mut">↳ ${h(x.nome || 'variação')}</span>` : `${anuncioCel(l.id, l.nome, l.foto)}${l.ms.length > 1 ? `<button class="pm-link" onclick="window._pmsAbrir('${h(k)}')">${aberto ? 'esconder' : 'ver'} ${l.ms.length} variações</button>${abaixo ? ` <span class="pm-mut" style="color:var(--yellow)">${abaixo} abaixo da margem</span>` : ''}` : ''}`}</td>
        <td class="pm-n">${R(x.orig)}</td>
        <td class="pm-n"><b>${sub || l.ms.length === 1 ? R(x.promo) : pmin === pmax ? R(pmin) : `${R(pmin)} a ${R(pmax)}`}</b></td>
        <td class="pm-n">${x.desc == null ? '—' : x.desc < 0 ? `<span style="color:var(--red)" title="Preço da promoção acima do preço cheio">+${P(-x.desc)}</span>` : '−' + P(x.desc)}</td>
        <td class="pm-n">${R(x.taxa)}<br>${fonteTxt(x.fonte)}</td>
        <td class="pm-n">${x.custo == null ? '<span class="pm-mut" style="color:var(--red)">sem custo</span>' : R(x.custo)}</td>
        <td class="pm-n">${x.lucro == null ? '—' : `<span style="color:${x.lucro >= 0 ? 'var(--green)' : 'var(--red)'}">${R(x.lucro)}</span>`}</td>
        <td>${chip(x.margem, m)}${!sub && l.ms.length > 1 && x.margem != null ? '<div class="pm-mut">pior variação</div>' : ''}</td>
        ${extraCols ? `<td class="pm-mut">${extraCols(x, sub)}</td>` : ''}
      </tr>`;
      return linhaM({ ...p, nome: p.nome }, false) + (aberto ? l.ms.map(x => linhaM(x, true)).join('') : '');
    }).join('')}
  </tbody></table></div>`;
}

function htmlAnuncio() {
  const m = margemMin(), todas = linhasAnuncio();
  const F = { todos: todas, promo: todas.filter(x => x.onde.length), folga: todas.filter(x => !x.onde.length && x.folga != null && x.folga >= 5), abaixo: todas.filter(x => x.sit === 'abaixo'), semcusto: todas.filter(x => x.sit === 'semcusto') };
  const lista = (F[st.filtro] || todas).slice().sort((a, b) => (b.folga ?? -1) - (a.folga ?? -1));
  if (!todas.length) return `<div class="card pm-vazio">${st.carregando ? '⏳ Buscando os anúncios…' : 'Nenhum anúncio ativo encontrado nesta loja.'}</div>`;
  return `
    <div class="pm-cards">
      ${card('todos', 'Anúncios ativos', todas.length, 'margem no preço de hoje', 'var(--accent)', st.filtro === 'todos')}
      ${card('promo', 'Em promoção', F.promo.length, 'desconto ou relâmpago', 'var(--text-muted)', st.filtro === 'promo')}
      ${card('folga', 'Cabem num desconto', F.folga.length, `fora de promoção, folga ≥ 5% acima de ${P(m)}`, 'var(--green)', st.filtro === 'folga')}
      ${card('abaixo', 'Abaixo da margem', F.abaixo.length, `menos de ${P(m)} já no preço de hoje`, 'var(--yellow)', st.filtro === 'abaixo')}
      ${card('semcusto', 'Sem custo', F.semcusto.length, 'cadastre em Produtos para ver a margem', 'var(--red)', st.filtro === 'semcusto')}
    </div>
    <div class="pm-mut" style="margin-bottom:8px">${lista.length} anúncio(s) · ordenado pelo maior desconto que ainda cabe na margem · preço = a variação mais barata</div>
    <div class="card" style="padding:0;overflow-x:auto"><table class="pm-tab"><thead><tr><th>Anúncio</th><th class="pm-n">Preço hoje</th><th class="pm-n">Taxa Shopee</th><th class="pm-n">Custo</th><th class="pm-n">Lucro</th><th>Margem hoje</th><th>Promoção</th><th class="pm-n" title="Maior desconto sobre o preço de hoje que ainda deixa a margem mínima">Desconto máximo na margem</th></tr></thead><tbody>
      ${lista.slice(0, 300).map(x => `<tr>
        <td>${anuncioCel(x.id, x.nome, x.foto)}</td>
        <td class="pm-n"><b>${R(x.atual)}</b>${x.orig > x.atual + 0.01 ? `<div class="pm-mut"><s>${R(x.orig)}</s></div>` : ''}</td>
        <td class="pm-n">${R(x.taxa)}<br>${fonteTxt(x.fonte)}</td>
        <td class="pm-n">${x.custo == null ? '<span class="pm-mut" style="color:var(--red)">sem custo</span>' : R(x.custo)}</td>
        <td class="pm-n">${x.lucro == null ? '—' : `<span style="color:${x.lucro >= 0 ? 'var(--green)' : 'var(--red)'}">${R(x.lucro)}</span>`}</td>
        <td>${chip(x.margem, m)}</td>
        <td>${x.onde.length ? x.onde.map(o => `<span class="pm-tag">${h(o)}</span>`).join(' ') : '<span class="pm-mut">nenhuma</span>'}</td>
        <td class="pm-n">${x.custo == null ? '—' : x.pMin == null ? '<span class="pm-mut">nenhum preço fecha</span>' : x.folga < 0.5 ? '<span style="color:var(--yellow)">sem folga</span>' : `<b style="color:var(--green)">até −${P(Math.floor(x.folga))}</b><div class="pm-mut">piso ${R(x.pMin)}</div>`}</td>
      </tr>`).join('')}
    </tbody></table>${lista.length > 300 ? `<div class="pm-mut" style="padding:10px">Mostrando 300 de ${lista.length}. Use os filtros acima.</div>` : ''}</div>`;
}

function htmlDescontos() {
  if (!st.descontos.length) return `<div class="card pm-vazio">${st.carregando ? '⏳ Buscando os descontos…' : 'Nenhum desconto da loja em andamento ou programado.'}</div>`;
  const m = margemMin();
  return st.descontos.map(ds => {
    const abaixo = ds.itens.map(linhaPromo).filter(l => l.ms.some(x => x.margem != null && x.margem < m)).length;
    return `<div class="card pm-bloco">
      <div class="pm-bloco-top"><div><b>${h(ds.nome || 'Desconto')}</b> <span class="pm-tag" style="--c:${ds.status === 'ongoing' ? 'var(--green)' : 'var(--accent)'}">${ds.status === 'ongoing' ? 'em andamento' : 'programado'}</span></div>
      <span class="pm-mut">${dataBR(ds.ini)} até ${dataBR(ds.fim)} · ${ds.itens.length} produto(s)${abaixo ? ` · <b style="color:var(--yellow)">${abaixo} com variação abaixo de ${P(m)}</b>` : ''}</span></div>
      ${ds.erro ? `<div class="pm-mut" style="color:var(--red)">Não consegui ler os produtos: ${h(ds.erro)}</div>` : tabelaPromoItens(ds.itens, 'd' + ds.id)}
    </div>`;
  }).join('');
}

function htmlFlash() {
  if (!st.flash.length) return `<div class="card pm-vazio">${st.carregando ? '⏳ Buscando as ofertas relâmpago…' : 'Nenhuma oferta relâmpago da loja em andamento ou programada.'}</div>`;
  const agora = Date.now() / 1000;
  return st.flash.map(f => {
    const rodando = f.ini <= agora && f.fim > agora;
    return `<div class="card pm-bloco">
      <div class="pm-bloco-top"><div><b>Oferta relâmpago ${dataBR(f.ini)} até ${dataBR(f.fim)}</b> <span class="pm-tag" style="--c:${rodando ? 'var(--green)' : f.status === 1 ? 'var(--accent)' : 'var(--text-muted)'}">${rodando ? 'no ar agora' : f.status === 1 ? 'programada' : f.status === 2 ? 'desativada' : 'recusada pela Shopee'}</span></div>
      <span class="pm-mut">${f.ativos ?? '—'} de ${f.total ?? '—'} produto(s) ativos${f.cliques != null ? ` · ${f.cliques} clique(s)` : ''}${f.lembretes ? ` · ${f.lembretes} lembrete(s)` : ''}</span></div>
      ${f.erro ? `<div class="pm-mut" style="color:var(--red)">Não consegui ler os produtos: ${h(f.erro)}</div>` : tabelaPromoItens(f.itens, 'f' + f.id, x => `${x.estoque != null ? `${x.estoque} un. reservadas` : ''}${x.limite ? ` · máx. ${x.limite}/cliente` : ''}${x.ativo === false ? ' · <span style="color:var(--yellow)">desativado</span>' : ''}${x.recusa ? ` · <span style="color:var(--red)">${h(x.recusa)}</span>` : ''}`)}
    </div>`;
  }).join('');
}

const TIPO_CUPOM = { 1: 'Valor fixo', 2: 'Porcentagem', 3: 'Moedas de volta' };
function htmlCupons() {
  if (!st.cupons.length) return `<div class="card pm-vazio">${st.carregando ? '⏳ Buscando os cupons…' : 'Nenhum cupom em andamento ou programado.'}</div>`;
  const m = margemMin(), anuncios = linhasAnuncio().filter(x => x.margem != null);
  return `<div class="pm-mut" style="margin-bottom:8px">O cupom sai do que a loja recebe. "Caem abaixo da margem" = anúncios que hoje batem ${P(m)} e deixam de bater se o cliente usar o cupom numa compra de 1 unidade. Cupom de produtos vale só para os produtos escolhidos nele na Shopee; a conta abaixo considera todos.</div>
  <div class="card" style="padding:0;overflow-x:auto"><table class="pm-tab"><thead><tr><th>Cupom</th><th>Tipo</th><th class="pm-n">Desconto</th><th class="pm-n">Compra mínima</th><th class="pm-n">Usos</th><th>Período</th><th>Caem abaixo da margem</th></tr></thead><tbody>
    ${st.cupons.map(v => {
      const desc = v.reward_type === 1 ? R(parseFloat(v.discount_amount)) : `${P(parseFloat(v.percentage))}${parseFloat(v.max_price) > 0 ? `<div class="pm-mut">até ${R(parseFloat(v.max_price))}</div>` : ''}`;
      const caem = anuncios.filter(x => { if (x.margem < m) return false; const c = custoCupom(v, x.atual); return c != null && (x.lucro - c) / x.atual * 100 < m; });
      return `<tr>
        <td><b>${h(v.voucher_name)}</b><div class="pm-mut">${h(v.voucher_code)}${v.voucher_type === 2 ? ' · cupom de produtos' : ' · loja toda'}</div></td>
        <td>${TIPO_CUPOM[v.reward_type] || '—'} <span class="pm-tag" style="--c:${v._status === 'ongoing' ? 'var(--green)' : 'var(--accent)'}">${v._status === 'ongoing' ? 'em andamento' : 'programado'}</span></td>
        <td class="pm-n"><b>${desc}</b></td>
        <td class="pm-n">${parseFloat(v.min_basket_price) > 0 ? R(parseFloat(v.min_basket_price)) : 'sem mínimo'}</td>
        <td class="pm-n">${v.current_usage ?? '—'} / ${v.usage_quantity ?? '—'}</td>
        <td class="pm-mut">${dataBR(v.start_time)} até ${dataBR(v.end_time)}</td>
        <td>${!anuncios.length ? '<span class="pm-mut">cadastre custos para calcular</span>' : caem.length ? `<b style="color:var(--yellow)">${caem.length} anúncio(s)</b><div class="pm-mut">${caem.slice(0, 3).map(x => h(String(x.nome).slice(0, 40))).join('<br>')}${caem.length > 3 ? '<br>…' : ''}</div>` : '<span style="color:var(--green)">nenhum</span>'}</td>
      </tr>`;
    }).join('')}
  </tbody></table></div>`;
}

function render() {
  const box = document.getElementById('pm-shopee'); if (!box) return;
  const m = margemMin(), d = despesas();
  const abas = [['anuncio', 'Por anúncio'], ['desc', `Descontos${st.descontos.length ? ` (${st.descontos.length})` : ''}`], ['flash', `Oferta relâmpago${st.flash.length ? ` (${st.flash.length})` : ''}`], ['cupom', `Cupons${st.cupons.length ? ` (${st.cupons.length})` : ''}`]];
  box.innerHTML = `
    <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:12px;margin-bottom:16px;">
      <div class="ajuda">Shopee — descontos da loja, oferta relâmpago e cupons com a margem de cada variação. Só leitura: nada aqui muda preço ou promoção.</div>
      <select id="pms-conta" class="form-input" style="border-radius:99px;padding:7px 14px;min-width:220px;" onchange="window._pmsConta(this.value)">
        <option value="">${st.contas.length ? '— Selecione a loja Shopee —' : 'Carregando lojas…'}</option>
        ${st.contas.map(c => `<option value="${h(c.id)}" ${c.id === st.conta ? 'selected' : ''}>🟠 ${h(c.nome)}</option>`).join('')}
      </select>
    </div>
    ${!st.conta ? `<div class="card pm-vazio"><div style="font-size:40px;margin-bottom:8px">🏷️</div><b>Selecione uma loja Shopee</b></div>` : `
    <div class="pm-abas">${abas.map(([k, t]) => `<button class="pm-aba ${st.aba === k ? 'on' : ''}" onclick="window._pmsAba('${k}')">${t}</button>`).join('')}</div>
    <div class="pm-config card">
      <label>Margem mínima <input type="number" step="0.5" value="${m}" onchange="window._pmsMargem(this.value)">%</label>
      <label title="Investimento em ADS como % do preço — entra na margem (margem pós-ADS)">ADS <input type="number" step="0.1" min="0" value="${d.ads || ''}" placeholder="0" onchange="window._pmsAds(this.value)">%</label>
      <span class="pm-mut">Imposto da conta: <b>${d.imp ? P(d.imp) : 'não definido'}</b>${d.extraPct || d.extraFixo ? ` · despesas extras de Vendas: ${d.extraPct ? P(d.extraPct) : ''}${d.extraPct && d.extraFixo ? ' + ' : ''}${d.extraFixo ? R(d.extraFixo) + '/pedido' : ''}` : ''}</span>
      <span class="pm-mut" style="flex:1">Margem${d.ads ? ' pós-ADS' : ''} = (preço − taxa da Shopee − custo − imposto − despesas${d.ads ? ' − ADS' : ''}) ÷ preço. Taxa medida nas vendas do anúncio; sem vendas, tabela 2026.</span>
      <button class="btn btn-secondary btn-sm" ${st.carregando ? 'disabled' : ''} onclick="window._pmsAtualizar()">Atualizar</button>
    </div>
    ${st.carregando ? `<div class="pm-prog">⏳ Buscando na Shopee… ${h(st.progresso)}</div>` : st.buscadoEm ? `<div class="pm-mut" style="margin:-4px 0 10px">Buscado na Shopee às ${new Date(st.buscadoEm).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</div>` : ''}
    ${st.erro ? `<div class="card" style="padding:14px;color:var(--red);margin-bottom:10px">Erro: ${h(st.erro)}</div>` : ''}
    ${st.avisos.length ? `<div class="card" style="padding:10px 14px;margin-bottom:10px;font-size:12.5px;color:var(--yellow)">⚠️ A Shopee não respondeu uma parte: ${st.avisos.map(h).join(' · ')}</div>` : ''}
    ${st.aba === 'desc' ? htmlDescontos() : st.aba === 'flash' ? htmlFlash() : st.aba === 'cupom' ? htmlCupons() : htmlAnuncio()}`}
    <style>
      #pm-shopee .pm-abas{display:flex;gap:6px;margin-bottom:12px;flex-wrap:wrap}
      #pm-shopee .pm-aba{border:1px solid var(--border);background:var(--bg-card);color:var(--text-secondary);border-radius:99px;padding:6px 13px;font-size:12.5px;font-weight:600;cursor:pointer;font-family:inherit}
      #pm-shopee .pm-aba.on{background:#ee4d2d;border-color:#ee4d2d;color:#fff}
      #pm-shopee .pm-mut{font-size:11.5px;color:var(--text-muted)}
      #pm-shopee .pm-vazio{text-align:center;padding:48px;color:var(--text-secondary)}
      #pm-shopee .pm-config{display:flex;gap:16px;align-items:center;flex-wrap:wrap;padding:12px 16px;margin-bottom:14px;font-size:13px;color:var(--text-secondary)}
      #pm-shopee .pm-config input{width:64px;margin:0 4px;background:var(--bg-card-hover);border:1px solid var(--border);border-radius:7px;color:var(--text-primary);padding:4px 6px;font-weight:700}
      #pm-shopee .pm-prog{font-size:13px;color:var(--text-secondary);margin-bottom:12px}
      #pm-shopee .pm-cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px;margin-bottom:12px}
      #pm-shopee .pm-card{text-align:left;background:var(--bg-card);border:1px solid var(--border);border-left:4px solid var(--c);border-radius:12px;padding:10px 14px;cursor:pointer;display:flex;flex-direction:column;gap:1px;font-family:inherit}
      #pm-shopee .pm-card.on{box-shadow:0 0 0 2px var(--c)}
      #pm-shopee .pm-card b{font-size:22px;color:var(--text-primary);font-variant-numeric:tabular-nums}
      #pm-shopee .pm-rot{font-size:11px;color:var(--text-muted);font-weight:600}
      #pm-shopee .pm-sub{font-size:11.5px;color:var(--text-muted)}
      #pm-shopee .pm-tab{width:100%;border-collapse:collapse;font-size:12.5px}
      #pm-shopee .pm-tab th{padding:10px;text-align:left;font-size:10.5px;color:var(--text-secondary);background:var(--bg-card-hover);white-space:nowrap}
      #pm-shopee .pm-tab td{padding:9px 10px;border-bottom:1px solid var(--border);vertical-align:top;color:var(--text-secondary)}
      #pm-shopee .pm-subl td{background:color-mix(in srgb,var(--bg-card-hover) 50%,transparent);padding-top:6px;padding-bottom:6px}
      #pm-shopee .pm-n{text-align:right !important;white-space:nowrap;font-variant-numeric:tabular-nums}
      #pm-shopee .pm-anuncio{display:flex;gap:10px;min-width:260px;max-width:420px}
      #pm-shopee .pm-anuncio img{width:44px;height:44px;border-radius:8px;object-fit:cover;flex:none;background:var(--bg-card-hover)}
      #pm-shopee .pm-anuncio a{color:var(--text-primary);font-weight:600;text-decoration:none;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
      #pm-shopee .pm-chip{display:inline-block;font-weight:700;font-size:12px;color:var(--c);background:color-mix(in srgb,var(--c) 12%,transparent);padding:2px 8px;border-radius:99px;white-space:nowrap}
      #pm-shopee .pm-tag{display:inline-block;font-size:11px;font-weight:600;color:var(--c,var(--text-secondary));background:color-mix(in srgb,var(--c,var(--text-muted)) 12%,transparent);padding:1px 7px;border-radius:99px;white-space:nowrap}
      #pm-shopee .pm-link{background:none;border:none;color:var(--accent);font-size:12px;font-weight:600;cursor:pointer;padding:4px 0 0;text-decoration:underline;font-family:inherit}
      #pm-shopee .pm-bloco{padding:14px 16px;margin-bottom:12px}
      #pm-shopee .pm-bloco-top{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:10px}
    </style>`;
}

window._pmsConta = id => {
  st.conta = String(id || ''); try { localStorage.setItem('glr_pms_conta', JSON.stringify(st.conta)); } catch (e) {}
  if (st.conta) { GLR.ctx?.definirPorConta?.('shopee', st.conta); carregar(); } else { geracao++; render(); }
};
window._pmsAba = a => { st.aba = a; st.filtro = 'todos'; try { localStorage.setItem('glr_pms_aba', JSON.stringify(a)); } catch (e) {} render(); };
window._pmsFiltro = f => { st.filtro = f; render(); };
window._pmsAbrir = k => { st.abertos[k] = !st.abertos[k]; render(); };
window._pmsAtualizar = () => carregar();
const salvarPorConta = (chave, v, min) => { const mm = lerJSON(chave, {}); const n = parseFloat(String(v).replace(',', '.')); mm[st.conta] = isNaN(n) ? 0 : Math.max(min ?? -Infinity, n); try { localStorage.setItem(chave, JSON.stringify(mm)); } catch (e) {} render(); };
window._pmsMargem = v => salvarPorConta('glr_promo_margem_min', v);
window._pmsAds = v => salvarPorConta('glr_promo_ads_pct', v, 0);

root.PromoShopee = {
  // abre a visão Shopee dentro de #pm-shopee (a tela de Promoções cria o contêiner)
  abrir() { render(); if (!st.contas.length) carregarContas(); else if (st.conta && !st.buscadoEm && !st.carregando) carregar(); },
  calc,
};

})(typeof window !== 'undefined' ? window : globalThis);
