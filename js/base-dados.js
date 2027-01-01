// ============================================================
// GLR Consultoria — Base sincronizada (leitura compartilhada pelas telas)
// ------------------------------------------------------------
// O motor do servidor (api/sync-dados.js) grava a cada 15 min, por loja
// Shopee e Mercado Livre, um resumo por dia (pedidos, faturamento válido,
// unidades, cancelados, devolvidos, líquido) em glr_sync_estado, recurso
// "resumo". As telas leem daqui em vez de buscar pedido a pedido na API.
//
// Regra = a mesma da tela de Vendas: faturamento válido sem cancelados e sem
// devoluções aceitas. Uma loja só é usada para um período se o histórico dela
// já cobre o início desse período (senão a tela cai na busca antiga pela API).
//
// Quando uma sincronização termina, o Supabase avisa em tempo real e as telas
// recebem o evento "glr-base-atualizada" para se redesenhar sozinhas.
// ============================================================
const BaseDados = (() => {
  const TTL_MS = 60 * 1000;
  let cache = null, cacheEm = 0, emAndamento = null, avisoTimer = null, canal = null;

  const mktDe = m => { m = String(m || '').toLowerCase(); return m === 'shopee' ? 'shopee' : ['meli', 'ml', 'mercadolivre'].includes(m) ? 'ml' : m === 'amazon' ? 'amazon' : ['tiktok', 'tiktok_shop', 'tiktokshop'].includes(m) ? 'tiktok' : m === 'magalu' ? 'magalu' : m === 'shein' ? 'shein' : null; };
  const chave = (mkt, id) => `${mktDe(mkt)}:${id}`;
  const inicioDiaBRT = iso => new Date(`${iso}T00:00:00-03:00`).getTime() / 1000;

  // { "shopee:123": { dias: {AAAA-MM-DD: {...}}, historicoAte (unix), ultimoSucesso, erro, resumoEm } }
  async function carregar(forcar = false) {
    if (!forcar && cache && Date.now() - cacheEm < TTL_MS) return cache;
    if (emAndamento) return emAndamento;
    emAndamento = (async () => {
      const [res, ped, ads] = await Promise.all([
        _sb.from('glr_sync_estado').select('marketplace,conta_id,cursor,ultimo_sucesso').eq('recurso', 'resumo'),
        _sb.from('glr_sync_estado').select('marketplace,conta_id,cursor,ultimo_sucesso,ultimo_erro').eq('recurso', 'pedidos'),
        _sb.from('glr_sync_estado').select('marketplace,conta_id,cursor,ultimo_sucesso').eq('recurso', 'ads'),
      ]);
      if (res.error) throw res.error;
      if (ped.error) throw ped.error;
      const mapa = {};
      for (const e of (ped.data || [])) {
        mapa[`${e.marketplace}:${e.conta_id}`] = { dias: {}, historicoAte: e.cursor?.historico_ate || null, ultimoSucesso: e.ultimo_sucesso, erro: e.ultimo_erro || null };
      }
      for (const e of (res.data || [])) {
        const k = `${e.marketplace}:${e.conta_id}`;
        mapa[k] = mapa[k] || { historicoAte: null };
        mapa[k].dias = e.cursor?.dias || {};
        mapa[k].resumoEm = e.ultimo_sucesso;
      }
      // ADS: até onde o histórico diário (Shopee já com GMV Max) foi gravado
      for (const e of (ads.data || [])) {
        const k = `${e.marketplace}:${e.conta_id}`;
        if (mapa[k] && e.ultimo_sucesso) mapa[k].adsHistAte = e.cursor?.hist_ate || null;
      }
      cache = mapa; cacheEm = Date.now();
      return mapa;
    })().finally(() => { emAndamento = null; });
    return emAndamento;
  }

  // A loja tem na base TODOS os pedidos a partir do dia `desdeIso`?
  function cobre(info, desdeIso) {
    return !!(info && info.historicoAte && info.resumoEm && info.historicoAte <= inicioDiaBRT(desdeIso));
  }

  // Loja desconectada no conector (a sincronização gravou o erro de conexão e não tem
  // histórico): as telas não devem tentar buscá-la pela API — cada tentativa gasta
  // ações da Tiops e volta com erro. Lê só o cache já carregado (sem esperar a rede).
  const ERRO_DESCONECTADA = /desconectad|renovar token|refresh_token|reconect/i;
  function desconectada(id) {
    if (!cache || id == null || id === '') return false;
    const fim = ':' + String(id);
    for (const [k, info] of Object.entries(cache)) {
      if (k.endsWith(fim) && info && !info.historicoAte && ERRO_DESCONECTADA.test(String(info.erro || ''))) return true;
    }
    return false;
  }

  // O ADS por dia da loja (Shopee: ADS + GMV Max) cobre a partir de `desdeIso`?
  function cobreAds(info, desdeIso) {
    return !!(info && info.adsHistAte && info.resumoEm && info.adsHistAte <= inicioDiaBRT(desdeIso));
  }

  // Soma o resumo diário de uma loja entre duas datas (inclusive).
  function somar(info, deIso, ateIso) {
    const t = { pedidos: 0, faturamento: 0, unidades: 0, cancelados: 0, valor_cancelado: 0, devolvidos: 0, valor_devolvido: 0, liquido: 0, com_liquido: 0, ads: 0, ads_gmv: 0 };
    for (const [dia, v] of Object.entries(info?.dias || {})) {
      if (dia < deIso || dia > ateIso) continue;
      for (const c of Object.keys(t)) t[c] += parseFloat(v[c]) || 0;
    }
    return t;
  }

  // Comissão da GLR de um cliente entre duas datas, em ritmo de 30 dias. Só soma lojas cuja base cobre o
  // período. É a conta única das telas Rentabilidade e Painel Executivo.
  function comissaoCliente(base, cliente, contas, de, ate) {
    const r = { fat: 0, ped: 0, fatCom: 0, unidCom: 0, cobertas: 0, contas: (contas || []).length }, escala = 30 / (Math.round((Date.parse(ate) - Date.parse(de)) / 864e5) + 1);
    for (const ct of (contas || [])) {
      const mkt = mktDe(ct.marketplace), id = String(ct.param_to_use?.shopId || ct.param_to_use?.meliUserId || ct.contaId || ct.external_id);
      const info = mkt ? base[chave(mkt, id)] : null;
      if (!info || !cobre(info, de)) continue;
      r.cobertas++;
      const t = somar(info, de, ate);
      r.fat += t.faturamento; r.ped += t.pedidos;
      if (GLR.contaGeraComissao(ct)) { r.fatCom += t.faturamento; r.unidCom += GLR.vendasComissao(ct, t.unidades, t.pedidos); }
    }
    return { ...r, fat: r.fat * escala, ped: r.ped * escala, com: GLR.comissao.temComissao(cliente) ? GLR.comissao.estimar(cliente, r.unidCom * escala, r.fatCom * escala) : 0 };
  }

  // Chave do produto no catálogo de custo (glr_vendas_custo_catalogo) para um pedido
  // da base — mesma regra de pedidoDaBaseVendas (pages-vendas.js), que é onde o
  // custo é lançado: ML usa o item_id; demais usam o nome do produto.
  function chaveProduto(mkt, itensBrutos, pedidoId) {
    const itens = Array.isArray(itensBrutos) ? itensBrutos : [];
    if (mkt === 'ml') return String(itens[0]?.item_id || itens[0]?.nome || '—');
    const nomes = itens.map(i => i.nome || '—');
    return nomes.length > 1 ? `${nomes[0]} (+${nomes.length - 1})` : (nomes[0] || String(pedidoId || ''));
  }

  // Todas as chaves a tentar no catálogo, em ordem: a da página Vendas e, na Shopee,
  // também o id do anúncio (a página Produtos grava id E nome) — cobre anúncio
  // renomeado e pedido com vários itens ("Nome (+1)").
  function chavesProduto(mkt, itensBrutos, pedidoId) {
    const itens = Array.isArray(itensBrutos) ? itensBrutos : [];
    const ks = [chaveProduto(mkt, itens, pedidoId)];
    if (mkt !== 'ml' && itens[0]?.item_id) ks.push(String(itens[0].item_id));
    return [...new Set(ks.filter(Boolean))];
  }

  // Custo dos produtos de UM pedido = custo unitário × quantidade, item a item.
  // O custo do catálogo (página Produtos/Vendas) é por unidade, e o lançado no pedido
  // pela página Vendas (custo por produto / "Aplicar a todos") também grava o valor
  // de uma unidade — por isso os dois são multiplicados pela quantidade.
  //   itens: [{ item_id, nome, qtd }]   custoManual: glr_vendas_custos[pedido].custo
  // Nome do produto quase igual ao cadastrado (o título do anúncio muda um pouco): ignora maiúsculas,
  // acentos, pontuação e "P/" × "para"; aceita UMA palavra a mais/a menos só se houver um único
  // produto assim no cadastro (CJ nov/2026: "Mesa Escrivaninha Game Mdf…" × "Mesa Escrivaninha Game…").
  // Custo direto do cadastro de Produtos (glr_produtos): anúncio associado → custo + custo extra.
  // O catálogo de custos (glr_vendas_custo_catalogo) é um objeto só, sincronizado inteiro; quando uma
  // cópia antiga é salva por cima, perde chaves (Compra Comprador 30/11/2026: produto cadastrado com
  // custo e 230 vendas contadas com custo zero). O cadastro vira a segunda fonte.
  // Leitura do navegador guardada só durante o cálculo em andamento (solta na microtarefa seguinte): o
  // cadastro tem ~3,5 MB e era copiado e comparado inteiro a cada pedido do mês.
  let _lidos = null;
  function lerUmaVez(k) {
    if (!_lidos) { _lidos = new Map(); Promise.resolve().then(() => { _lidos = null; }); }
    if (!_lidos.has(k)) { let v = null; try { v = localStorage.getItem(k); } catch (e) {} _lidos.set(k, v); }
    return _lidos.get(k);
  }
  let _pmRaw = null, _pm = {};
  function mapaCustoProdutos() {
    // portal: o cadastro vem do servidor (só os produtos e anúncios do cliente), na memória da aba
    const raw = lerUmaVez(window._portalConfig ? 'glr_portal_produtos_cad' : 'glr_produtos');
    if (!raw) return {};
    if (raw === _pmRaw) return _pm;
    const m = {};
    try {
      for (const p of JSON.parse(raw) || []) {
        const base = (parseFloat(p.custo) || 0) + (parseFloat(p.custoExtra) || 0);
        for (const a of (p.anuncios || [])) {
          if (base > 0) { if (a.id != null && !(String(a.id) in m)) m[String(a.id)] = base; if (a.nome && !(a.nome in m)) m[a.nome] = base; }
        }
        for (const [k, vc] of Object.entries(p.custosVariacao || {})) { const v = (parseFloat(vc) || 0) + (parseFloat(p.custoExtra) || 0); if (v > 0 && !(k in m)) m[k] = v; } // chave "idAnúncio#idVariação"
      }
    } catch (e) { return {}; }
    _pmRaw = raw; _pm = m;
    return m;
  }

  const _idxAprox = new WeakMap();
  const normNome = t => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/\bp\s*\/\s*/g, 'para ').replace(/[^a-z0-9]+/g, ' ').trim();
  function custoAproximado(cat, nome) {
    let idx = _idxAprox.get(cat);
    if (!idx) {
      idx = { exato: new Map(), lista: [], achados: new Map() };
      for (const [k, v] of Object.entries(cat)) {
        const c = parseFloat(v) || 0; if (!(c > 0) || /^\d|#/.test(k)) continue; // só chaves de nome
        const n = normNome(k); if (!n) continue;
        if (!idx.exato.has(n)) idx.exato.set(n, c);
        idx.lista.push({ toks: n.split(' '), c });
      }
      _idxAprox.set(cat, idx);
    }
    // A varredura do catálogo (~25 mil chaves) é feita uma vez por nome, não uma vez por pedido
    const guardado = idx.achados.get(nome);
    if (guardado !== undefined) return guardado;
    const custo = buscarAproximado(idx, nome);
    idx.achados.set(nome, custo);
    return custo;
  }
  function buscarAproximado(idx, nome) {
    const n = normNome(nome); if (!n) return 0;
    if (idx.exato.has(n)) return idx.exato.get(n);
    const t = n.split(' ');
    if (t.length < 4) return 0;
    const umaDif = (a, b) => { // b = a com uma palavra a mais
      if (b.length !== a.length + 1) return false;
      let i = 0, j = 0, pulou = 0;
      while (i < a.length && j < b.length) { if (a[i] === b[j]) { i++; j++; } else { j++; if (++pulou > 1) return false; } }
      return true;
    };
    const achados = idx.lista.filter(x => umaDif(x.toks, t) || umaDif(t, x.toks));
    const custos = [...new Set(achados.map(x => x.c))];
    return custos.length === 1 ? custos[0] : 0;
  }

  // Custo lançado pelo cliente no portal: fica no catálogo só na chave da loja,
  // "pv:<cliente>:<mkt>:<conta>:<id>[#variação]" (id codificado). As telas da equipe procuravam
  // só "id"/"nome" e davam a venda como sem custo, enquanto Produtos mostrava o custo
  // (Lojas MM dez/2026: 2.446 vendas). Índice id[#variação] → chaves pv; entra DEPOIS das
  // chaves da equipe (preenche o que falta, não troca o custo que a equipe lançou).
  const _idxPortal = new WeakMap();
  function chavesPortal(cat, id) {
    if (!cat || id == null || id === '') return [];
    let idx = _idxPortal.get(cat);
    if (!idx) {
      idx = new Map();
      for (const k of Object.keys(cat)) {
        if (!k.startsWith('pv:')) continue;
        const p = k.split(':'); if (p.length !== 5) continue;
        const i = p[4].indexOf('#');
        let id0 = i < 0 ? p[4] : p[4].slice(0, i); try { id0 = decodeURIComponent(id0); } catch (e) {}
        const ch = i < 0 ? id0 : id0 + p[4].slice(i);
        if (!idx.has(ch)) idx.set(ch, []);
        idx.get(ch).push(k);
      }
      _idxPortal.set(cat, idx);
    }
    return idx.get(String(id)) || [];
  }

  // Produto com custo só por variação (sem custo no anúncio) e pedido que não diz qual variação vendeu:
  // usa a média do custo das variações daquele anúncio (em vez de custo zero).
  const _idxVariacoes = new WeakMap(); // fonte → Map(idAnúncio → custos das variações)
  function custosVariacoes(fonte, itemId) {
    if (!fonte) return [];
    let idx = _idxVariacoes.get(fonte);
    if (!idx) {
      idx = new Map();
      for (const [k, v] of Object.entries(fonte)) {
        const i = k.indexOf('#'), c = parseFloat(v) || 0;
        if (i < 1 || !(c > 0)) continue;
        const id = k.slice(0, i);
        if (!idx.has(id)) idx.set(id, []);
        idx.get(id).push(c);
      }
      _idxVariacoes.set(fonte, idx);
    }
    return idx.get(String(itemId)) || [];
  }
  function mediaVariacoes(cat, prodMap, itemId) {
    if (!itemId) return 0;
    const doCatalogo = custosVariacoes(cat, itemId), vs = doCatalogo.length ? doCatalogo : custosVariacoes(prodMap, itemId);
    return vs.length ? vs.reduce((a, b) => a + b, 0) / vs.length : 0;
  }

  // Histórico de custo (custo a partir de uma data — js/custo-historico.js)
  let _hRaw = null, _h = null;
  function historicoCusto() {
    const raw = lerUmaVez('glr_vendas_custo_historico');
    if (!raw) return null;
    if (raw === _hRaw) return _h;
    try { const h = JSON.parse(raw); _h = h && typeof h === 'object' && !Array.isArray(h) ? h : null; } catch (e) { _h = null; }
    _hRaw = raw; return _h;
  }
  // dataTs (opcional): dia da venda. Chave com histórico usa o custo daquele dia.
  function custoProdutosPedido(mkt, itensBrutos, custoManual, catalogo, pedidoId, dataTs) {
    const itens = Array.isArray(itensBrutos) ? itensBrutos : [];
    const qtdDe = i => parseInt(i?.qtd) || 1;
    const qtdTotal = itens.reduce((s, i) => s + qtdDe(i), 0) || 1;
    // custoManual (custo digitado no pedido) não conta mais: o custo vem só do cadastro de produtos
    const cat = catalogo || {};
    const prodMap = mapaCustoProdutos();
    const hist = dataTs != null && window.GLRCustoHist ? historicoCusto() : null;
    // Chave com histórico decide pelo dia da venda; antes dela, vale a chave mais específica com custo
    const naData = keys => {
      if (!hist || !keys.some(k => Array.isArray(hist[k]))) return undefined;
      for (const k of keys) {
        const h = GLRCustoHist.valorNaData(hist, k, dataTs);
        if (h !== undefined) return h;
        const v = (parseFloat(cat[k]) || 0) || (prodMap[k] || 0);
        if (v > 0) return v;
      }
      return undefined;
    };
    const unit = keys => {
      const h = naData(keys); if (h !== undefined) return h;
      for (const k of keys) { const v = parseFloat(cat[k]) || 0; if (v > 0) return v; }
      for (const k of keys) { const v = prodMap[k] || 0; if (v > 0) return v; } // cadastro de Produtos (se o catálogo perdeu a chave)
      return 0;
    };
    let total = 0;
    for (const it of itens) {
      // custo da variação (tela Produtos grava "idDoAnúncio#idDaVariação") vem antes do custo do anúncio
      const varKey = it.item_id && it.variacao_id ? `${it.item_id}#${it.variacao_id}` : '';
      // Magalu: o id do item muda a cada pedido; a variação (cor) fica em "nome#SKU"
      const skuKey = !it.variacao_id && it.sku && it.nome ? `${String(it.nome).trim()}#${it.sku}` : '';
      const keys0 = [varKey, skuKey, ...(mkt === 'ml' ? [it.item_id, it.nome] : [it.nome, it.item_id])].filter(Boolean).map(String);
      const keys = [...keys0, ...keys0.flatMap(k => chavesPortal(cat, k))];
      const h = naData(keys); // dia sem custo no histórico = sem custo (não cai no custo de hoje)
      total += (h !== undefined ? h : (unit(keys) || (it.nome ? custoAproximado(cat, it.nome) : 0) || (it.variacao_id ? 0 : mediaVariacoes(cat, prodMap, it.item_id)))) * qtdDe(it); // variação vendida sem custo = sem custo (não usa a média)
    }
    if (total > 0) return total;
    // Pedido sem itens, ou custo gravado só na chave do pedido inteiro ("Nome (+1)")
    return unit([chavesProduto(mkt, itens, pedidoId)].filter(Boolean)) * qtdTotal;
  }

  // Recarga de ADS que a Shopee tira do repasse do pedido (escrow) para o saldo de ADS.
  // Não é taxa: o gasto de ADS já entra inteiro em "Investimento em ADS" — descontar
  // também do líquido contava o mesmo dinheiro duas vezes (comparado com o Gestor Seller,
  // Zion nov/2026: R$ 4.097,84). As telas somam isto de volta ao líquido.
  function recargaAdsDoRepasse(taxas) {
    return parseFloat(taxas?.detalhes?.ads_escrow_top_up_fee_or_technical_support_fee) || 0;
  }

  // Taxa média real de cada conta (1 − Σlíquido/Σvalor) a partir dos pedidos que já têm a
  // taxa do marketplace. Usada no lugar de "líquido = valor cheio" dos pedidos que ainda
  // não têm (lucro aparecia inflado). Precisa de pelo menos 10 pedidos com taxa real.
  //   lista: [{ conta, valor, liquido }] (só pedidos com taxa real)
  // TikTok sem acerto (o repasse só vem semanas depois): estimativa por pedido.
  //   taxa da tabela da plataforma por item (desde 15/07/2026: 6% + R$ 6 por item de R$ 50 ou
  //   mais; 10% + R$ 4 abaixo) + o "extra" da conta (afiliado, taxa de serviço e o que mais
  //   o TikTok tira), medido nos pedidos já acertados da própria conta.
  //   O extra padrão (12% da base) é a mediana das contas da carteira de set a dez/2026,
  //   para conta com menos de 10 pedidos acertados. Antes era 14,98% fixo de tudo, que
  //   deixava a taxa baixa (Compra Comprador dez/2026: 14% estimado × 22,9% real).
  const TIKTOK_EXTRA_PADRAO = 0.12;
  function taxaFixaPorPlataforma(plataforma) {
    const mkt = mktDe(String(plataforma || '').replace(/\s+/g, ''));
    return mkt === 'tiktok' ? TIKTOK_EXTRA_PADRAO : null;
  }
  // Tabela do TikTok por item (preço já com o desconto do vendedor). null sem itens com preço.
  function tabelaTikTok(itens) {
    let t = 0, ok = false;
    for (const i of Array.isArray(itens) ? itens : []) {
      const preco = parseFloat(i?.preco), q = parseInt(i?.qtd) || 1;
      if (!(preco > 0)) continue;
      ok = true;
      t += (preco >= 50 ? preco * 0.06 + 6 : preco * 0.10 + 4) * q;
    }
    return ok ? Math.round(t * 100) / 100 : null;
  }
  // Extra de cada conta TikTok = (Σbase − Σlíquido − Σtabela) / Σbase nos pedidos acertados.
  //   lista: [{ conta, base, liquido, itens }] — base = valor dos itens (bruto + cupom da TikTok)
  function taxaExtraTikTokPorConta(lista) {
    const soma = {};
    for (const x of lista || []) {
      const b = parseFloat(x.base) || 0, l = parseFloat(x.liquido), t = tabelaTikTok(x.itens);
      if (b <= 0 || !Number.isFinite(l) || l <= 0 || t == null) continue; // devolvido depois do repasse não é taxa
      const s = soma[x.conta] = soma[x.conta] || { b: 0, l: 0, t: 0, n: 0 };
      s.b += b; s.l += l; s.t += t; s.n++;
    }
    const out = {};
    for (const [c, s] of Object.entries(soma)) if (s.n >= 10) out[c] = Math.min(0.5, Math.max(0, (s.b - s.l - s.t) / s.b));
    return out;
  }

  // Repasse que a própria TikTok estima para o pedido ainda sem acerto (gravado pelo servidor
  // 1x/hora em taxas.repasse_estimado). Quando existe, vale antes da tabela + extra da conta.
  function repasseEstimadoTikTok(taxas) {
    const e = taxas?.repasse_estimado;
    const l = parseFloat(e?.liquido), rec = parseFloat(e?.receita);
    return e && Number.isFinite(l) && rec > 0 ? l : null;
  }

  // Só para repasses pendentes. O comprador paga menos, mas o cupom do
  // TikTok recompõe a base do vendedor. O desconto da loja já saiu dos itens.
  //   TikTok: taxa = extra da conta (ou o padrão) e itens = itens do pedido (tabela por item).
  //   Sem itens, a tabela entra pela média da carteira (9,5% da base).
  function estimarRepasse(plataforma, valor, taxa, credito = 0, itens = null) {
    if (taxaFixaPorPlataforma(plataforma) == null) return valor * (1 - taxa);
    const base = Math.round((valor + Math.max(0, Number(credito) || 0)) * 100);
    const tab = tabelaTikTok(itens);
    const extra = Number.isFinite(+taxa) ? +taxa : TIKTOK_EXTRA_PADRAO;
    const taxaCents = tab != null ? Math.round(tab * 100) + Math.round(base * extra) : Math.round(base * (extra + 0.095));
    return (base - taxaCents) / 100;
  }

  function taxaMediaPorConta(lista) {
    const soma = {};
    for (const x of lista || []) {
      const v = parseFloat(x.valor) || 0, l = parseFloat(x.liquido);
      if (v <= 0 || !Number.isFinite(l) || l <= 0) continue; // devolvido depois do repasse (líquido ≤ 0) não é taxa
      const s = soma[x.conta] = soma[x.conta] || { v: 0, l: 0, n: 0 };
      s.v += v; s.l += l; s.n++;
    }
    const out = {};
    for (const [c, s] of Object.entries(soma)) if (s.n >= 10 && s.v > 0) out[c] = Math.min(0.9, Math.max(0, 1 - s.l / s.v));
    return out;
  }

  // Pedidos já acertados dos últimos 90 dias de cada conta (TikTok, Amazon, Shopee), para a
  // taxa média: o TikTok só informa a taxa semanas depois, e sem ela o lucro saía alto demais.
  // contaDe: { idNaBase: id da conta nas telas }. Guardado 10 min por conta.
  const _histTaxas = new Map();
  async function historicoTaxas(mkt, contaDe, fimISO) {
    if (!['tiktok', 'amazon', 'shopee'].includes(mkt) || typeof _sb === 'undefined') return [];
    const ids = Object.keys(contaDe || {});
    if (!ids.length) return [];
    const k = mkt + '|' + ids.sort().join(',') + '|' + String(fimISO).slice(0, 10);
    const hit = _histTaxas.get(k);
    if (hit && Date.now() - hit.em < 10 * 60 * 1000) return hit.lista;
    const d90 = new Date(new Date(fimISO).getTime() - 90 * 86400000).toISOString();
    const { data, error } = await _sb.from('glr_pedidos').select(mkt === 'tiktok' ? 'conta_id,valor_bruto,valor_itens,liquido,taxas,itens' : 'conta_id,valor_bruto,liquido,taxas')
      .eq('marketplace', mkt).eq('situacao', 'valido').in('conta_id', ids).not('liquido', 'is', null)
      .gte('criado_em', d90).lt('criado_em', fimISO).order('criado_em', { ascending: false }).limit(3000);
    if (error) throw error;
    const lista = (data || []).filter(r => !r.taxas?.estimado).map(r => ({ conta: contaDe[r.conta_id], valor: parseFloat(r.valor_bruto) || 0, liquido: parseFloat(r.liquido) + recargaAdsDoRepasse(r.taxas),
      ...(mkt === 'tiktok' ? { base: parseFloat(r.valor_itens) || parseFloat(r.valor_bruto) || 0, itens: (r.itens || []).map(i => ({ preco: i.preco, qtd: i.qtd })) } : {}) }));
    _histTaxas.set(k, { em: Date.now(), lista });
    return lista;
  }

  // Carteira Shopee (shopee_get_wallet_transactions) → o que entra e sai DEPOIS do repasse
  // do pedido e não aparece nele (ex.: devolução aprovada depois do repasse, multa, ajuste)
  // e os créditos que a Shopee paga por fora (item perdido/danificado, compensação).
  // Fora: saque/PIX, renda de pedido (já está no líquido do pedido), recarga de ADS
  // (SPM_DEDUCT, já contada em ADS) e Shopee Acelera (FAST_ESCROW_*: adiantamento da renda
  // dos pedidos e o desconto dele — não é custo nem receita nova).
  const CARTEIRA_NAO_CUSTO = /^(PIX_TRANSFER|WITHDRAWAL|ESCROW_VERIFIED_ADD|ESCROW_VERIFIED_MINUS|ESCROW_ADD|TRANSFER_TO_BANK|AUTO_WITHDRAWAL|SPM_|FAST_ESCROW)/i;
  // Recarga (e devolução) do saldo de ADS paga pela carteira: o gasto já sai em Investimento em ADS.
  // A Shopee nem sempre manda como SPM_DEDUCT (Zion dez/2026: "Pagamento no Saldo da Carteira Recarga
  // Ads", 47 × R$ 100 descontados no Lucro Bruto e de novo no ADS). Reconhece pelo tipo ou pelo texto.
  const CARTEIRA_ADS_TIPO = /(^|_)(SPM|PAID_ADS|ADS)(_|$)|ADS_?TOP_?UP|TOP_?UP_?ADS/i;
  const CARTEIRA_ADS_TEXTO = /recarga\s*(de\s*)?(saldo\s*(de\s*)?)?(ads|an[uú]ncios)|\b(ads|an[uú]ncios)\b[^\n]{0,40}\brecarga|saldo\s*(de\s*)?(ads|an[uú]ncios)|shopee\s*ads|top.?up[^\n]{0,20}\bads\b/i;
  const recargaAdsCarteira = t => CARTEIRA_ADS_TIPO.test(String(t.transaction_type || '')) || CARTEIRA_ADS_TEXTO.test(`${t.description || ''} ${t.reason || ''}`);
  // Crédito que conta: só lançamento de ajuste (aba "Ajustes" da carteira) ou tipo de compensação
  const CARTEIRA_CREDITO = /(ADJUSTMENT_CENTER_ADD|COMPENSAT|LOST_PARCEL)/;
  const CARTEIRA_ROTULOS = {
    ADJUSTMENT_FOR_RR_AFTER_ESCROW_VERIFIED: 'Devolução descontada depois do repasse',
    ADJUSTMENT_CENTER_DEDUCT: 'Débito de ajuste da Shopee (ex.: DIFAL de ICMS)',
    ADJUSTMENT_CENTER_ADD: 'Crédito da Shopee (item perdido, danificado ou disputa)',
    RETURN_COMPENSATION_SERVICE_ADD: 'Compensação de logística na devolução',
    SELLER_COMPENSATE_ADD: 'Compensação da Shopee ao vendedor',
    LOST_PARCEL_SELLER_ADD: 'Compensação por pacote extraviado',
    PRODUTO_PERDIDO: 'Custo do produto perdido (pedido cancelado com crédito da Shopee)',
  };
  // Pedido do lançamento: order_sn ou, no crédito do Ajuste, o número no fim do motivo
  const snDoLancamento = t => String(t.order_sn || (String(t.reason || t.description || '').match(/\b(\d{6}[0-9A-Z]{8})\b/) || [])[1] || '');
  //   devolvidos: Set de order_sn que a base já trata como devolvidos (débito não conta de novo)
  //   perdidos:   Map order_sn → custo dos produtos, dos pedidos que a base tem como CANCELADOS
  //               (crédito por item perdido vem em pedido cancelado: o produto saiu e não voltou)
  // total = cobranças − créditos (negativo quando a Shopee pagou mais do que cobrou)
  function cobrancasCarteiraShopee(lista, devolvidos, perdidos) {
    const porTipo = {};
    let total = 0;
    const somar = (tipo, rotulo, valor) => {
      const x = porTipo[tipo] = porTipo[tipo] || { valor: 0, n: 0, rotulo };
      x.valor = Math.round((x.valor + valor) * 100) / 100; x.n++;
      total += valor;
    };
    const perdidoContado = new Set();
    const recargaAds = { valor: 0, n: 0 }; // informativo: fica fora do total
    for (const t of lista || []) {
      const v = parseFloat(t.amount) || 0;
      if (!v || (t.status && t.status !== 'COMPLETED')) continue;
      const tipo = String(t.transaction_type || 'SEM_TIPO');
      if (recargaAdsCarteira(t)) { recargaAds.valor = Math.round((recargaAds.valor - v) * 100) / 100; recargaAds.n++; continue; }
      if (CARTEIRA_NAO_CUSTO.test(tipo)) continue;
      const sn = snDoLancamento(t);
      const rotulo = CARTEIRA_ROTULOS[tipo] || t.description || tipo;
      if (v < 0) {
        if (sn && devolvidos?.has(sn)) continue;
        somar(tipo, rotulo, -v);
        continue;
      }
      if (t.transaction_tab_type !== 'wallet_adjustment_filter' && !CARTEIRA_CREDITO.test(tipo)) continue;
      somar(tipo, rotulo, -v);
      const custoPerdido = sn && perdidos?.get(sn);
      if (custoPerdido > 0 && !perdidoContado.has(sn)) { perdidoContado.add(sn); somar('PRODUTO_PERDIDO', CARTEIRA_ROTULOS.PRODUTO_PERDIDO, custoPerdido); }
    }
    return { total: Math.round(total * 100) / 100, porTipo, recargaAds };
  }

  function invalidar() { cache = null; }

  function iniciarTempoReal() {
    if (canal || typeof _sb === 'undefined') return;
    // Um aviso por rodada da sincronização (glr_sync_aviso, linha única gravada no fim da rodada).
    // Antes ouvia cada gravação de glr_sync_estado (~57 mil por dia): o cache era zerado o tempo
    // todo e as telas recarregavam a base inteira várias vezes por rodada.
    canal = _sb.channel('glr_base_sync')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'glr_sync_aviso' }, () => {
        cache = null;
        clearTimeout(avisoTimer);
        // Alguém digitando num campo: as telas que se redesenham com o aviso apagariam o que está
        // sendo digitado. Espera o campo perder o foco (no máx. 10 min) antes de avisar.
        const digitando = () => { const a = document.activeElement; return !!a && (/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) || a.isContentEditable); };
        const avisar = (tentativas = 0) => {
          if (digitando() && tentativas < 60) { avisoTimer = setTimeout(() => avisar(tentativas + 1), 10000); return; }
          window.dispatchEvent(new CustomEvent('glr-base-atualizada'));
        };
        avisoTimer = setTimeout(() => avisar(), 3000);
      })
      .subscribe();
  }

  return { carregar, cobre, cobreAds, desconectada, somar, comissaoCliente, invalidar, iniciarTempoReal, mktDe, chave, chaveProduto, chavesProduto, custoProdutosPedido, historicoCusto, recargaAdsDoRepasse, taxaFixaPorPlataforma, tabelaTikTok, taxaExtraTikTokPorConta, repasseEstimadoTikTok, estimarRepasse, taxaMediaPorConta, historicoTaxas, cobrancasCarteiraShopee, snDoLancamento };
})();
window.BaseDados = BaseDados;
BaseDados.iniciarTempoReal();
