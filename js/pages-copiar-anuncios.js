// ============================================================
// GLR Consultoria — Copiar anúncios (entre lojas e entre canais)
// ------------------------------------------------------------
// Como a Migração de anúncios do UpSeller, em três passos:
//   1. Loja de origem → lista dos anúncios ativos (busca por nome, SKU ou ID) → marca os que quer.
//   2. "Copiar para lojas": escolhe uma ou várias lojas de destino (Mercado Livre, Shopee,
//      TikTok Shop — mesmo canal ou outro), ajuste de preço e estoque.
//   3. O sistema lê cada anúncio de origem (fotos, título, descrição, ficha, variações com
//      SKU/preço/estoque, peso e medidas) e cria RASCUNHOS no sistema — nada vai ao marketplace.
//      Mesmo canal: mesma categoria e ficha. Outro canal: categoria sugerida pelo canal e ficha
//      casada pelo nome do campo (o que não casar fica para revisar).
// Rascunhos (aba Rascunhos, glr_copias_anuncio, a equipe toda vê):
//   • "Revisar" abre o Criador de anúncios já preenchido (categoria, ficha, preço, variações).
//   • "Publicar selecionados" só para os prontos, depois da confirmação que lista cada cópia.
//     Padrão: criar FORA DO AR (ML pausado, Shopee despublicado, TikTok em rascunho) para o
//     gestor conferir no canal antes de ativar.
// Amazon, Magalu e Shein ainda não recebem cópia (ficam para a próxima etapa).
// ============================================================
Router.register('copiar-anuncios', (params, el) => {
  if (window._portalConfig) { el.innerHTML = '<div class="page"><p>Esta tela é só da equipe GLR.</p></div>'; return; }
  const h = t => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const R$ = v => v == null || !isFinite(v) ? '—' : 'R$ ' + (+v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const num = v => { const n = parseFloat(String(v ?? '').replace(',', '.')); return isFinite(n) ? n : null; };
  const dado = r => r?.data ?? r;
  const C = window.GLRCopia, P = window.GLRPublicar;
  const NOME = { ml: 'Mercado Livre', shopee: 'Shopee', tiktok: 'TikTok Shop' };
  const COR = { ml: '#d9a400', shopee: '#ee4d2d', tiktok: '#111827' };
  const MKT_DE = m => ({ meli: 'ml', ml: 'ml', mercadolivre: 'ml', shopee: 'shopee', tiktok_shop: 'tiktok', tiktok: 'tiktok' })[String(m || '').toLowerCase()] || null;
  const FORA = { amazon: 'Amazon', magalu: 'Magalu', shein: 'Shein' };
  const idConta = c => { const m = MKT_DE(c.marketplace); return String(m === 'ml' ? (c.param_to_use?.meliUserId || c.external_id) : m === 'shopee' ? (c.param_to_use?.shopId || c.external_id) : c.external_id); };
  const POR_PAG = 50;

  const st = window._cpSt && window._cpSt.el === el ? window._cpSt : {
    aba: 'copiar', contas: [], carregandoContas: true, erroContas: '',
    origem: '', itens: [], carregando: false, progresso: '', erroLista: '', busca: '', pag: 0, sel: new Set(),
    destinoAberto: false, destinos: new Set(), ajuste: '0', estoqueModo: 'origem', estoqueFixo: '',
    criando: null, filtro: 'todos', selR: new Set(), pausado: true, publicando: null,
  };
  st.el = el; window._cpSt = st;
  const detalhes = new Map(); // itemId → corpo já lido (Shopee vem na lista)

  // ── Contas ──
  const nomeConta = (m, id) => { try { const n = GLR.nomeConta(m, id); if (n) return String(n).replace(/ \(sem cliente\)$/, ''); } catch (e) {} const c = st.contas.find(x => x.mkt === m && x.id === String(id)); return c?.nome || id; };
  async function carregarContas() {
    try {
      const lista = await MarketplaceAPI.listAccounts();
      const inativas = (() => { try { return JSON.parse(localStorage.getItem('glr_contas_inativas') || '{}'); } catch (e) { return {}; } })();
      st.contas = (lista || []).map(c => ({ mkt: MKT_DE(c.marketplace), mktBruto: String(c.marketplace || '').toLowerCase(), id: idConta(c), nome: (c.tags?.[0]?.name || c.nickname || c.external_id), conectada: c.connected !== false }))
        .filter(c => c.conectada && !inativas[`${c.mkt}:${c.id}`]);
      for (const c of st.contas) if (c.mkt) c.nome = nomeConta(c.mkt, c.id);
      st.contas.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
      if (!st.origem) {
        const cli = GLR.ctx?.cliente?.();
        const dele = cli ? st.contas.find(c => c.mkt && GLR.ctx.clienteDaConta(c.mkt, c.id) === cli) : null;
        if (dele) st.origem = `${dele.mkt}:${dele.id}`;
      }
    } catch (e) { st.erroContas = e.message || String(e); }
    st.carregandoContas = false; render();
    if (st.origem && !st.itens.length) carregarLista();
  }
  const contaOrigem = () => { const [m, id] = st.origem.split(':'); return m ? { mkt: m, id } : null; };

  // ── Lista de anúncios da loja de origem (mesmas leituras da tela Produtos) ──
  const kLista = o => `glr_copia_lista_${o.mkt}_${o.id}`;
  async function tentar(fn, n = 3) { for (let i = 0; ; i++) { try { return await fn(); } catch (e) { if (i >= n - 1) throw e; await new Promise(r => setTimeout(r, 700 * (i + 1))); } } }
  async function carregarLista(forcar) {
    const o = contaOrigem(); if (!o) return;
    st.sel = new Set(); st.pag = 0; st.erroLista = '';
    if (!forcar) {
      try { const c = JSON.parse(localStorage.getItem(kLista(o)) || 'null'); if (c && Date.now() - c.ts < 6 * 3600e3 && Array.isArray(c.itens)) { st.itens = c.itens; st.listaEm = c.ts; render(); return; } } catch (e) {}
    }
    st.carregando = true; st.itens = []; render();
    const out = [], aviso = t => { st.progresso = t; const p = el.querySelector('#cp-prog'); if (p) p.textContent = t; };
    try {
      if (o.mkt === 'ml') {
        for (let off = 0; off < 3000; off += 100) {
          aviso(`Lendo anúncios ${off}…`);
          const r = await tentar(() => MarketplaceAPI.call('list_items', { meliUserId: o.id, status: 'active', limit: 100, offset: off }));
          const lote = r?.results || r?.data?.results || [];
          for (const e of lote) { const b = e && typeof e === 'object' ? (e.body || e) : null; if (!b?.id) continue;
            out.push({ id: String(b.id), nome: b.title || b.family_name || b.id, sku: (b.attributes || []).find(a => a.id === 'SELLER_SKU')?.value_name || b.seller_custom_field || '', imagem: (b.thumbnail || '').replace(/^http:/, 'https:'), preco: b.price, estoque: b.available_quantity, vars: (b.variations || []).length }); }
          if (lote.length < 100) break;
        }
      } else if (o.mkt === 'tiktok') {
        let token = '';
        for (let pg = 0; pg < 60; pg++) {
          aviso(`Lendo produtos ${out.length}…`);
          const r = await tentar(() => MarketplaceAPI.call('tiktok_search_products', { open_id: o.id, page_size: 100, status: 'ACTIVATE', ...(token ? { page_token: token } : {}) }));
          const d = r?.data || r || {};
          for (const p of (d.products || [])) { const skus = p.skus || [];
            out.push({ id: String(p.id), nome: p.title, sku: skus.length === 1 ? (skus[0].seller_sku || '') : '', imagem: '', preco: num(skus[0]?.price?.sale_price) ?? num(skus[0]?.price?.tax_exclusive_price), estoque: skus.reduce((s, k) => s + (k.inventory || []).reduce((a, i) => a + (parseInt(i.quantity) || 0), 0), 0), vars: skus.length > 1 ? skus.length : 0 }); }
          token = d.next_page_token || ''; if (!token || !(d.products || []).length) break;
        }
      } else {
        const ids = [];
        for (let off = 0; off < 5000; off += 100) {
          aviso(`Lendo itens ${off}…`);
          const r = await tentar(() => MarketplaceAPI.call('shopee_list_items', { shopId: o.id, item_status: 'NORMAL', offset: off, page_size: 100 }));
          const resp = r?.data?.response || r?.response || {};
          (resp.item || []).forEach(i => ids.push(i.item_id));
          if (!resp.has_next_page) break;
        }
        for (let i = 0; i < ids.length; i += 50) {
          aviso(`Detalhes ${i}/${ids.length}…`);
          const r = await tentar(() => MarketplaceAPI.call('shopee_get_items_batch', { shopId: o.id, item_id_list: ids.slice(i, i + 50) }));
          for (const d of (r?.data?.response?.item_list || r?.response?.item_list || [])) {
            detalhes.set(`shopee:${o.id}:${d.item_id}`, d);
            out.push({ id: String(d.item_id), nome: d.item_name, sku: d.item_sku || '', imagem: d.image?.image_url_list?.[0] || '', preco: num(d.price_info?.[0]?.original_price) ?? num(d.price_min), estoque: d.total_stock ?? d.stock_info_v2?.summary_info?.total_available_stock ?? null, vars: d.has_model ? (d.models || []).length || 1 : 0 });
          }
        }
      }
      st.itens = out; st.listaEm = Date.now();
      try { localStorage.setItem(kLista(o), JSON.stringify({ ts: st.listaEm, itens: out })); } catch (e) {}
    } catch (e) { st.erroLista = e.message || String(e); }
    st.carregando = false; render();
  }
  function filtrados() {
    const q = C.norm(st.busca);
    if (!q) return st.itens;
    return st.itens.filter(i => C.norm(`${i.nome} ${i.sku} ${i.id}`).includes(q));
  }

  // ── Leitura completa do anúncio de origem ──
  async function lerOrigem(o, item) {
    if (o.mkt === 'ml') {
      const [it, ds] = await Promise.all([MarketplaceAPI.call('get_item', { meliUserId: o.id, item_id: item.id }), MarketplaceAPI.call('get_description', { meliUserId: o.id, item_id: item.id }).catch(() => null)]);
      const corpo = r => r?.data?.body || r?.body || r?.data || r;
      return C.deML(corpo(it) || {}, corpo(ds) || {});
    }
    if (o.mkt === 'shopee') {
      let b = detalhes.get(`shopee:${o.id}:${item.id}`);
      if (!b) { const r = await MarketplaceAPI.call('shopee_get_items_batch', { shopId: o.id, item_id_list: [Number(item.id)] }); b = (r?.data?.response?.item_list || r?.response?.item_list || [])[0]; }
      if (!b) throw new Error('a Shopee não devolveu o anúncio');
      const mods = b.has_model ? dado(await MarketplaceAPI.call('shopee_get_models', { shopId: o.id, item_id: Number(item.id) })) : null;
      const p = C.deShopee(b, mods);
      const arv = await arvoreShopee(o.id);
      const cat = arv.find(c => String(c.category_id) === p.categoria.id); if (cat) p.categoria.nome = cat.display_category_name || cat.original_category_name || '';
      return p;
    }
    const r = await MarketplaceAPI.call('tiktok_get_product', { open_id: o.id, product_id: item.id });
    return C.deTikTok(dado(r));
  }

  // Árvore de categorias da Shopee (só para mostrar o nome): a mesma cópia local do Criador, renovada a cada 7 dias
  let arvP = null;
  function arvoreShopee(conta) {
    try { const c = JSON.parse(localStorage.getItem('glr_shopee_categorias_pt') || 'null'); if (c?.lista?.length && (!c.ts || Date.now() - c.ts < 7 * 864e5)) return Promise.resolve(c.lista); } catch (e) {}
    if (!arvP) arvP = MarketplaceAPI.call('shopee_get_categories', { shopId: conta, language: 'pt-br' }).then(r => {
      const lista = dado(r)?.response?.category_list || r?.response?.category_list || [];
      try { localStorage.setItem('glr_shopee_categorias_pt', JSON.stringify({ ts: Date.now(), lista })); } catch (e) {}
      return lista;
    }).catch(() => { arvP = null; return []; });
    return arvP;
  }

  // ── Categoria sugerida no canal de destino (outro canal) ──
  async function sugerirCategoria(m, conta, prod) {
    const q = prod.titulo;
    if (m === 'ml') {
      const r = dado(await MarketplaceAPI.call('search_categories', { q, meliUserId: conta }));
      const l = Array.isArray(r) ? r : r?.items || []; const c = l[0];
      return c ? { id: c.category_id, nome: c.category_name, extra: c.domain_name || '' } : null;
    }
    if (m === 'shopee') {
      const r = dado(await MarketplaceAPI.call('shopee_recommend_category', { item_name: q, shopId: conta }));
      const id = (r?.response?.category_id || [])[0]; if (!id) return null;
      const arv = await arvoreShopee(conta);
      const c = arv.find(x => x.category_id === id);
      return { id, nome: c ? (c.display_category_name || c.original_category_name) : `Categoria ${id}` };
    }
    const d = dado(await MarketplaceAPI.call('tiktok_recommend_category', { open_id: conta, body: { product_title: q, description: String(prod.descricao || '').slice(0, 500) || undefined } }));
    const cam = d?.categories || [], folha = cam.find(c => c.id === d?.leaf_category_id) || cam[cam.length - 1];
    return folha ? { id: d.leaf_category_id || folha.id, nome: folha.name || folha.local_name, extra: cam.slice(0, -1).map(c => c.name || c.local_name).join(' › ') } : null;
  }
  const fichas = new Map();
  async function fichaDe(m, conta, cat) {
    const k = m === 'shopee' ? `${m}:${conta}:${cat.id}` : `${m}:${cat.id}`; // ficha do ML e do TikTok é igual em todas as lojas; marca da Shopee é por loja
    if (!fichas.has(k)) fichas.set(k, P.ficha(m, conta, cat).catch(e => { fichas.delete(k); throw e; }));
    return fichas.get(k);
  }

  // ── Criar rascunhos ──
  // tentativa que não virou rascunho fica registrada com o motivo, para a equipe ver depois
  function registroErro(o, item, d, msg) {
    return { id: `cp${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`, criado: Date.now(), status: 'erro', semLeitura: true, erro: String(msg).slice(0, 300),
      origem: { mkt: o.mkt, conta: o.id, contaNome: nomeConta(o.mkt, o.id), itemId: item.id, titulo: item.nome, capa: item.imagem || '', link: '' },
      destino: { mkt: d.mkt, conta: d.conta, contaNome: d.nome }, estado: { p: { titulo: item.nome }, fotos: [], vars: {}, canal: { [d.mkt]: {} } }, pend: [] };
  }
  async function criarRascunhos() {
    try { await criarRascunhosDe(); }
    catch (e) {
      const msg = e.message || String(e);
      try { const o = contaOrigem(), b = C.ler(); for (const i of st.itens.filter(i => st.sel.has(i.id)).slice(0, 20)) for (const k of st.destinos) { const [m, id] = k.split(':'); b.itens.push(registroErro(o, i, { mkt: m, conta: id, nome: nomeConta(m, id) }, 'erro ao montar a cópia: ' + msg)); } C.gravar(b); } catch (e2) {}
      st.criando = null; st.aba = 'rascunhos'; render();
      GLR.avisar?.('Não consegui montar as cópias: ' + msg, 'erro');
      try { window.registrarLog?.('Cópia de anúncio com erro', `ao montar rascunhos: ${msg.slice(0, 200)}`); } catch (e2) {}
    }
  }
  async function criarRascunhosDe() {
    const o = contaOrigem(); if (!o || st.criando) return;
    const itens = st.itens.filter(i => st.sel.has(i.id));
    const destinos = [...st.destinos].map(k => { const [m, id] = k.split(':'); return { mkt: m, conta: id, nome: nomeConta(m, id) }; }).filter(d => !(d.mkt === o.mkt && d.conta === o.id) || o.mkt === 'ml');
    if (!itens.length || !destinos.length) return;
    const op = { ajuste: st.ajuste, estoque: st.estoqueModo === 'fixo' ? (st.estoqueFixo || '0') : 'origem' };
    st.criando = { total: itens.length * destinos.length, feitos: 0, erros: [] }; render();
    const base = C.ler();
    for (const item of itens) {
      let prod;
      try { prod = await lerOrigem(o, item); }
      catch (e) {
        const msg = `não consegui ler o anúncio de origem: ${e.message || e}`;
        st.criando.erros.push(`${item.nome}: ${msg}`);
        for (const d of destinos) base.itens.push(registroErro(o, item, d, msg));
        C.gravar(base); st.criando.feitos += destinos.length; render(); continue;
      }
      for (const d of destinos) {
        const m = d.mkt, mesmo = m === prod.mkt;
        const estado = C.paraEstado(prod, m, op), cn = estado.canal[m];
        // "Dobrar anúncio" no ML: na mesma conta a cópia sai no outro tipo (Clássico ↔ Premium).
        const duplicar = m === 'ml' && o.mkt === 'ml' && String(d.conta) === String(o.id);
        if (duplicar) cn.tipo = C.tipoOposto(prod.tipoML);
        let aviso = '';
        try {
          const cat = mesmo && prod.categoria.id ? { id: prod.categoria.id, nome: prod.categoria.nome || `Categoria ${prod.categoria.id}` } : await sugerirCategoria(m, d.conta, prod);
          if (cat) {
            const f = await fichaDe(m, d.conta, cat);
            Object.assign(cn, { cat, req: f.req, opt: f.opt, varAttrs: f.varAttrs || [], marcas: f.marcas || [], marcaObrig: !!f.marcaObrig });
            const c = C.casarFicha(prod, m, f, mesmo);
            Object.assign(cn, { vals: c.vals, mapaEixo: c.mapaEixo, marcaId: c.marcaId });
          } else { Object.assign(cn, { cat: null, req: [], opt: [], vals: {}, mapaEixo: {} }); aviso = 'Não achei a categoria — escolha ao revisar.'; }
        } catch (e) { Object.assign(cn, { cat: cn.cat || null, req: cn.req || [], opt: cn.opt || [], vals: cn.vals || {}, mapaEixo: cn.mapaEixo || {} }); aviso = 'Não consegui ler a ficha do canal: ' + (e.message || e); }
        const pend = P.pendencias(estado, [m]);
        estado.canal[m] = C.compactarCanal(cn);
        const reg = {
          id: `cp${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`, criado: Date.now(), status: 'rascunho',
          origem: { mkt: o.mkt, conta: o.id, contaNome: nomeConta(o.mkt, o.id), itemId: prod.itemId, titulo: prod.titulo, capa: prod.fotos[0] || item.imagem || '', link: prod.link || '' },
          destino: { mkt: m, conta: d.conta, contaNome: d.nome },
          estado, catSugerida: !mesmo, pend: pend.map(x => ({ t: x.t, leve: !!x.leve })), aviso: duplicar ? [`Duplicado na mesma conta como ${cn.tipo === 'gold_pro' ? 'Premium' : 'Clássico'}.`, aviso].filter(Boolean).join(' ') : aviso,
        };
        // Não substitui uma cópia inconclusiva da mesma origem para o mesmo destino.
        const mesma = x => x.origem.mkt === reg.origem.mkt && String(x.origem.conta) === String(reg.origem.conta) && x.origem.itemId === reg.origem.itemId && x.destino.mkt === m && String(x.destino.conta) === String(d.conta);
        const atuais = C.ler().itens;
        if (atuais.some(x => mesma(x) && C.exigeConferencia(x))) {
          st.criando.erros.push('Já há uma tentativa que precisa ser conferida para ' + d.nome + '. Veja a aba Rascunhos.');
          continue;
        }
        base.itens = base.itens.filter(x => !(x.status !== 'publicado' && mesma(x)));
        base.itens.push(reg);
        st.criando.feitos++; render();
      }
      if (!C.gravar(base)) { st.criando.erros.push('Sem espaço para guardar mais rascunhos: publique ou exclua alguns.'); break; }
    }
    C.gravar(base);
    const erros = st.criando.erros;
    st.criando = null; st.sel = new Set(); st.destinoAberto = false; st.aba = 'rascunhos'; st.filtro = 'todos';
    try { window.registrarLog?.('Rascunhos de cópia de anúncio criados', `${itens.length} anúncio(s) de ${nomeConta(o.mkt, o.id)} para ${destinos.map(d => d.nome).join(', ')}`); } catch (e) {}
    render();
    if (erros.length) GLR.avisar?.(erros.slice(0, 3).join(' · '), 'erro');
  }

  // ── Rascunhos ──
  // campo obrigatório da ficha vazio também manda revisar: o marketplace recusaria
  const bloqueado = r => C.exigeConferencia(r) || !!r.semLeitura || (r.pend || []).some(p => !p.leve || /obrigat/i.test(p.t));
  const situacao = r => r.status === 'publicado' ? 'publicado' : (r.status === 'erro' || C.exigeConferencia(r)) ? 'erro' : bloqueado(r) ? 'pendente' : 'pronto';
  function rascunhosFiltrados() {
    const l = C.ler().itens.slice().reverse();
    return st.filtro === 'todos' ? l : l.filter(r => situacao(r) === st.filtro);
  }
  function revisar(id, passo) {
    const r = C.ler().itens.find(x => x.id === id); if (!r) return;
    if (C.exigeConferencia(r)) { GLR.avisar?.(C.textoConferencia(r), 'erro'); return; }
    window._caSt = null;
    window._glrRascunhoAnuncio = { estado: r.estado, alvo: r.destino.mkt, conta: r.destino.conta, copia: r.id, pausado: st.pausado, passo: passo || 5, origem: `${NOME[r.origem.mkt]} · ${r.origem.itemId} (${r.origem.contaNome})` };
    Router.navigate('criar-anuncio');
  }
  async function excluir(ids) {
    ids = ids.filter(id => !C.exigeConferencia(C.ler().itens.find(r => r.id === id)));
    if (!ids.length || st.publicando) return;
    if (!(await GLR.confirmar(`Excluir ${ids.length} rascunho(s) de cópia? Os anúncios já publicados não mudam.`, { perigo: true, ok: 'Excluir' }))) return;
    const d = C.ler(); d.itens = d.itens.filter(x => !ids.includes(x.id) || C.exigeConferencia(x)); C.gravar(d);
    ids.forEach(i => st.selR.delete(i)); render();
  }
  async function publicarSelecionados() {
    if (st.publicando) return;
    const todos = C.ler().itens, lista = todos.filter(r => st.selR.has(r.id) && r.status !== 'publicado' && !bloqueado(r));
    const fora = [...st.selR].length - lista.length;
    const pausado = st.pausado;
    if (!lista.length) { GLR.avisar?.('Nenhum rascunho pronto entre os selecionados. Os que têm pendência abrem em Revisar.', 'erro'); return; }
    const linhas = lista.slice(0, 15).map(r => `• ${NOME[r.destino.mkt]} — ${r.destino.contaNome}: ${String(r.estado.p.titulo).slice(0, 60)}`).join('\n');
    const leves = lista.filter(r => (r.pend || []).length).length;
    const ok = await GLR.confirmar(`Criar ${lista.length} anúncio(s) nas lojas abaixo?\n\n${linhas}${lista.length > 15 ? `\n… e mais ${lista.length - 15}` : ''}${fora ? `\n\n${fora} selecionado(s) ficam de fora (já publicados ou com pendência).` : ''}${leves ? `\n\n${leves} com campo recomendado vazio: o marketplace pode recusar.` : ''}\n\n${pausado ? 'Mercado Livre e Shopee podem exibir o anúncio entre a criação e a pausa. O GLR tenta retirar do ar e confere o status. Se não puder ficar visível nem por instantes, mantenha o rascunho no GLR. No TikTok, o envio é como rascunho.' : 'Eles entram no ar assim que forem criados.'}`, { ok: 'Criar anúncios' });
    if (!ok || st.publicando) return;
    st.publicando = { total: lista.length, feitos: 0, ok: 0, falhas: 0, seguidas: 0, parar: false, atual: '' }; render();
    for (const r of lista) {
      if (st.publicando.parar) break;
      st.publicando.atual = `${NOME[r.destino.mkt]} — ${r.destino.contaNome}`; render();
      const estado = JSON.parse(JSON.stringify(r.estado));
      try {
        const res = await C.publicarRascunho(r.id, r.destino.mkt, r.destino.conta, controle =>
          P.publicar(r.destino.mkt, r.destino.conta, estado, { fotosPublicas: async () => estado.fotos.map(f => (f.pub = f.pub || f.url)), reduzir: null, pausado, ...controle }), pausado);
        if (res.aviso) { st.publicando.parar = true; GLR.avisar?.('Lote interrompido: confira o resultado na loja de destino.', 'erro'); }
        st.publicando.ok++; st.publicando.seguidas = 0;
      } catch (e) {
        if (C.exigeConferencia(C.ler().itens.find(x => x.id === r.id))) {
          st.publicando.parar = true; GLR.avisar?.('Lote interrompido: confira a cópia na loja antes de repetir.', 'erro');
        }
        try { window.registrarLog?.('Cópia de anúncio com erro', `${NOME[r.destino.mkt]} ${r.destino.contaNome}: ${String(r.estado.p.titulo).slice(0, 60)} — ${String(e.message || e).slice(0, 200)}`); } catch (e2) {}
        st.publicando.falhas++; st.publicando.seguidas++;
        if (st.publicando.seguidas >= 5) { st.publicando.parar = true; GLR.avisar?.('Parei depois de 5 falhas seguidas. Veja o motivo em cada rascunho.', 'erro'); }
      }
      st.publicando.feitos++; render();
      await new Promise(ok2 => setTimeout(ok2, 800));
    }
    const p = st.publicando; st.publicando = null; st.selR = new Set();
    try { window.registrarLog?.('Cópias de anúncio publicadas', `${p.ok} criada(s)${p.falhas ? `, ${p.falhas} com erro` : ''}`); } catch (e) {}
    render();
  }

  // ── Render ──
  function telaCopiar() {
    if (st.carregandoContas) return '<div class="cp-vazio">Carregando lojas…</div>';
    if (st.erroContas) return `<div class="cp-erro">Não consegui ler as lojas: ${h(st.erroContas)}</div>`;
    const grupos = ['ml', 'shopee', 'tiktok'].map(m => `<optgroup label="${NOME[m]}">${st.contas.filter(c => c.mkt === m).map(c => `<option value="${m}:${h(c.id)}" ${st.origem === `${m}:${c.id}` ? 'selected' : ''}>${h(c.nome)}</option>`).join('')}</optgroup>`).join('');
    const fl = filtrados(), pags = Math.max(1, Math.ceil(fl.length / POR_PAG)); st.pag = Math.min(st.pag, pags - 1);
    const pagina = fl.slice(st.pag * POR_PAG, (st.pag + 1) * POR_PAG);
    const todosPag = pagina.length && pagina.every(i => st.sel.has(i.id));
    const o = contaOrigem();
    return `<div class="cp-barra">
        <label class="cp-f"><span>Loja de origem</span><select class="form-select" onchange="_cp.origem(this.value)"><option value="">Escolha a loja…</option>${grupos}</select></label>
        <label class="cp-f cp-busca"><span>Buscar</span><input class="form-input" placeholder="Nome, SKU ou ID do anúncio" value="${h(st.busca)}" oninput="_cp.buscar(this.value)"></label>
        ${o ? `<button class="btn btn-secondary btn-sm" ${st.carregando ? 'disabled' : ''} onclick="_cp.recarregar()">Atualizar lista</button>` : ''}
      </div>
      ${st.carregando ? `<div class="cp-vazio" id="cp-prog">${h(st.progresso || 'Lendo anúncios…')}</div>` : st.erroLista ? `<div class="cp-erro">Não consegui ler os anúncios: ${h(st.erroLista)}</div>` : !o ? '<div class="cp-vazio">Escolha a loja de onde quer copiar.</div>' : `
      <div class="cp-acoes"><span><b>${st.sel.size}</b> selecionado(s) · ${fl.length} anúncio(s) ativo(s)${st.listaEm ? ` · lista de ${new Date(st.listaEm).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}` : ''}</span>
        <span class="cp-dir">${st.sel.size ? '<button class="btn btn-ghost btn-sm" onclick="_cp.limparSel()">Limpar seleção</button>' : ''}<button class="btn btn-primary btn-sm" ${st.sel.size ? '' : 'disabled'} onclick="_cp.abrirDestino()">Copiar para lojas</button></span></div>
      ${st.destinoAberto ? telaDestino(o) : ''}
      <div class="cp-tab-wrap"><table class="cp-tab"><thead><tr><th class="cp-ck"><input type="checkbox" aria-label="Marcar a página" ${todosPag ? 'checked' : ''} onchange="_cp.marcarPag(this.checked)"></th><th>Anúncio</th><th>SKU / ID</th><th class="n">Preço</th><th class="n">Estoque</th></tr></thead>
        <tbody>${pagina.map(i => `<tr class="${st.sel.has(i.id) ? 'on' : ''}"><td class="cp-ck"><input type="checkbox" aria-label="Marcar ${h(i.nome)}" ${st.sel.has(i.id) ? 'checked' : ''} onchange="_cp.marcar('${h(i.id)}',this.checked)"></td>
          <td><div class="cp-item">${i.imagem ? `<img src="${h(i.imagem)}" alt="" loading="lazy">` : '<span class="cp-semfoto"></span>'}<div><b>${h(i.nome)}</b>${i.vars ? `<small>${i.vars} variações</small>` : ''}</div></div></td>
          <td><small>${h(i.sku || '—')}</small><br><small class="cp-mut">${h(i.id)}</small></td><td class="n">${R$(num(i.preco))}</td><td class="n">${i.estoque ?? '—'}</td></tr>`).join('') || '<tr><td colspan="5" class="cp-vazio">Nenhum anúncio com essa busca.</td></tr>'}</tbody></table></div>
      ${pags > 1 ? `<div class="cp-pag"><button class="btn btn-ghost btn-sm" ${st.pag ? '' : 'disabled'} onclick="_cp.pag(-1)">‹</button><span>${st.pag + 1} / ${pags}</span><button class="btn btn-ghost btn-sm" ${st.pag < pags - 1 ? '' : 'disabled'} onclick="_cp.pag(1)">›</button></div>` : ''}`}`;
  }
  function telaDestino(o) {
    const cliO = GLR.ctx?.clienteDaConta?.(o.mkt, o.id) || '';
    const mesmoCli = c => cliO && GLR.ctx.clienteDaConta(c.mkt, c.id) === cliO;
    // Mesma conta só no Mercado Livre ("dobrar": a cópia sai no outro tipo, Clássico ↔ Premium).
    // Na Shopee e no TikTok anúncio repetido na mesma loja é proibido.
    const caixa = c => { const k = `${c.mkt}:${c.id}`, eu = c.mkt === o.mkt && c.id === o.id, dobra = eu && c.mkt === 'ml', off = eu && !dobra; return `<label class="cp-conta${st.destinos.has(k) ? ' on' : ''}${off ? ' off' : ''}"><input type="checkbox" ${off ? 'disabled' : ''} ${st.destinos.has(k) ? 'checked' : ''} onchange="_cp.destino('${h(k)}',this.checked)">${h(c.nome)}${dobra ? ' <em>(mesma conta: dobrar no outro tipo, Clássico ↔ Premium)</em>' : eu ? ' <em>(origem)</em>' : ''}</label>`; };
    const col = m => { const l = st.contas.filter(c => c.mkt === m).sort((a, b) => (mesmoCli(b) - mesmoCli(a)) || a.nome.localeCompare(b.nome, 'pt-BR'));
      const meus = l.filter(mesmoCli), outros = l.filter(c => !mesmoCli(c));
      return `<div class="cp-col"><h5 style="--c:${COR[m]}">${NOME[m]}${m !== o.mkt ? ' <em>outro canal</em>' : ''}</h5>${meus.map(caixa).join('')}${outros.length ? `<details ${meus.length ? '' : 'open'}><summary>${meus.length ? 'Outras lojas' : 'Lojas'} (${outros.length})</summary>${outros.map(caixa).join('')}</details>` : ''}</div>`; };
    const n = st.sel.size * [...st.destinos].filter(k => k !== st.origem || o.mkt === 'ml').length;
    const foraCanais = [...new Set(st.contas.filter(c => !c.mkt && FORA[c.mktBruto]).map(c => FORA[c.mktBruto]))];
    return `<section class="cp-destino"><h4>Para quais lojas copiar ${st.sel.size} anúncio(s)?</h4>
      <div class="cp-cols">${['ml', 'shopee', 'tiktok'].map(col).join('')}</div>
      ${foraCanais.length ? `<p class="cp-dica">${foraCanais.join(', ')} ainda não recebem cópia.</p>` : ''}
      <div class="cp-op">
        <label class="cp-f"><span>Ajuste de preço (%)</span><input class="form-input" inputmode="decimal" value="${h(st.ajuste)}" oninput="_cp.campo('ajuste',this.value)"><small>0 = mesmo preço; 10 = 10% mais caro; −5 = 5% mais barato</small></label>
        <label class="cp-f"><span>Estoque</span><select class="form-select" onchange="_cp.campo('estoqueModo',this.value,true)"><option value="origem" ${st.estoqueModo === 'origem' ? 'selected' : ''}>Igual ao da origem</option><option value="fixo" ${st.estoqueModo === 'fixo' ? 'selected' : ''}>Mesmo número em todos</option></select></label>
        ${st.estoqueModo === 'fixo' ? `<label class="cp-f"><span>Quantidade</span><input class="form-input" inputmode="numeric" value="${h(st.estoqueFixo)}" oninput="_cp.campo('estoqueFixo',this.value)"></label>` : ''}
      </div>
      ${st.criando ? `<div class="cp-prog"><div style="width:${Math.round(st.criando.feitos / st.criando.total * 100)}%"></div></div><p class="cp-dica">Montando rascunhos ${st.criando.feitos} de ${st.criando.total}…</p>` : `
      <div class="cp-acoes"><span class="cp-dica">Cria ${n} rascunho(s) no sistema. Nada vai para o marketplace agora: você revisa e publica na aba Rascunhos.</span>
        <span class="cp-dir"><button class="btn btn-ghost btn-sm" onclick="_cp.fecharDestino()">Cancelar</button><button class="btn btn-primary btn-sm" ${n ? '' : 'disabled'} onclick="_cp.criar()">Criar ${n} rascunho(s)</button></span></div>`}
    </section>`;
  }
  // miniaturas da foto de cada opção (ex.: cada cor); clicar abre o Criador na etapa Variações para trocar
  function fotosVar(r) {
    const fo = C.fotosOpcoes(r.estado); if (!fo.length) return '';
    const sem = fo.filter(x => !x.url).length, pub = r.status === 'publicado' || C.exigeConferencia(r);
    return `<div class="cp-vfotos">${fo.slice(0, 8).map(x => x.url ? `<img src="${h(x.url)}" alt="${h(x.valor)}" title="${h(x.valor)}" loading="lazy">` : `<span title="${h(x.valor)}: sem foto">?</span>`).join('')}${fo.length > 8 ? `<em>+${fo.length - 8}</em>` : ''}
      ${pub ? '' : `<button class="btn btn-ghost btn-sm" onclick="_cp.revisar('${r.id}',2)">${sem ? `Fotos das variações (${sem} sem foto)` : 'Trocar fotos das variações'}</button>`}</div>`;
  }
  function telaRascunhos() {
    const todos = C.ler().itens, l = rascunhosFiltrados();
    const conta = k => todos.filter(r => situacao(r) === k).length;
    const ROT = { pronto: 'Pronto', pendente: 'Revisar', publicado: 'Publicado', erro: 'Erro' };
    const chip = r => { const s = situacao(r);
      if (s === 'publicado') {
        const res = r.resultado || {}, alerta = res.aviso || (res.pausado && !res.foraDoAr && !res.rascunhoCanal);
        const rotulo = alerta ? 'Confira no destino' : res.rascunhoCanal ? 'Rascunho no TikTok' : res.foraDoAr ? 'Criado fora do ar' : 'Publicado';
        const detalhe = alerta && res.ids?.length ? `IDs: ${res.ids.join(', ')}. ` : '';
        return `<span class="cp-st ${alerta ? 'pend' : 'ok'}">${rotulo}</span>${detalhe || res.txt ? `<small>${h(detalhe + (res.txt || ''))}</small>` : ''}`;
      }
      if (C.exigeConferencia(r)) return `<span class="cp-st pend">Conferir antes de reenviar</span><small>${h(C.textoConferencia(r))}${r.erro ? ' ' + h(r.erro) : ''}</small>`;
      if (s === 'erro') return `<span class="cp-st erro">Erro antes do envio</span><small>${h(r.erro || '')}</small>`;
      if (s === 'pendente') return `<span class="cp-st pend">Revisar</span><small>${h((r.pend || []).filter(p => !p.leve).map(p => p.t).join(' · '))}</small>`;
      return `<span class="cp-st pronto">Pronto</span>${(r.pend || []).length ? `<small>${h(r.pend.map(p => p.t).join(' · '))} (recomendado)</small>` : ''}`; };
    const todosMarc = l.length && l.filter(r => r.status !== 'publicado' && !C.exigeConferencia(r)).every(r => st.selR.has(r.id));
    return `<div class="cp-barra">
        <div class="cp-filtros">${[['todos', 'Todos', todos.length], ['pronto', 'Prontos', conta('pronto')], ['pendente', 'Revisar', conta('pendente')], ['erro', 'Com erro', conta('erro')], ['publicado', 'Publicados', conta('publicado')]].map(([k, t, n]) => `<button class="${st.filtro === k ? 'on' : ''}" onclick="_cp.filtro('${k}')">${t} <b>${n}</b></button>`).join('')}</div>
      </div>
      ${st.publicando ? `<section class="cp-destino"><h4>Criando anúncios ${st.publicando.feitos} de ${st.publicando.total}</h4><div class="cp-prog"><div style="width:${Math.round(st.publicando.feitos / st.publicando.total * 100)}%"></div></div><p class="cp-dica">${h(st.publicando.atual)} · ${st.publicando.ok} criado(s)${st.publicando.falhas ? ` · ${st.publicando.falhas} com erro` : ''}</p><button class="btn btn-secondary btn-sm" onclick="_cp.parar()">Parar depois deste</button></section>` : `
      <div class="cp-acoes"><span><b>${st.selR.size}</b> selecionado(s)</span>
        <span class="cp-dir"><label class="cp-pausado"><input type="checkbox" ${st.pausado ? 'checked' : ''} onchange="_cp.pausado(this.checked)"> Solicitar que fique fora do ar</label>
        <button class="btn btn-ghost btn-sm" ${st.selR.size ? '' : 'disabled'} onclick="_cp.excluirSel()">Excluir</button>
        <button class="btn btn-primary btn-sm" ${st.selR.size ? '' : 'disabled'} onclick="_cp.publicar()">Publicar selecionados</button></span></div>`}
      <div class="cp-tab-wrap"><table class="cp-tab"><thead><tr><th class="cp-ck"><input type="checkbox" aria-label="Marcar todos" ${todosMarc ? 'checked' : ''} onchange="_cp.marcarTodosR(this.checked)"></th><th>Anúncio</th><th>De → Para</th><th>Categoria no destino</th><th class="n">Preço</th><th>Situação</th><th></th></tr></thead>
      <tbody>${l.map(r => { const cn = r.estado.canal[r.destino.mkt] || {}, pub = r.status === 'publicado', conferir = C.exigeConferencia(r), vs = Object.keys(r.estado.vars?.linhas || {}).length;
        return `<tr><td class="cp-ck">${pub || conferir ? '' : `<input type="checkbox" aria-label="Marcar" ${st.selR.has(r.id) ? 'checked' : ''} onchange="_cp.marcarR('${r.id}',this.checked)">`}</td>
          <td><div class="cp-item">${r.origem.capa ? `<img src="${h(r.origem.capa)}" alt="" loading="lazy">` : '<span class="cp-semfoto"></span>'}<div><b>${h(r.estado.p.titulo)}</b><small>${vs ? `${vs} variações · ` : ''}${r.estado.fotos.length} fotos${r.aviso ? ` · ${h(r.aviso)}` : ''}</small>${fotosVar(r)}</div></div></td>
          <td><span class="cp-mkt" style="--c:${COR[r.origem.mkt]}">${NOME[r.origem.mkt]}</span> ${h(r.origem.contaNome)}<br>→ <span class="cp-mkt" style="--c:${COR[r.destino.mkt]}">${NOME[r.destino.mkt]}</span> ${h(r.destino.contaNome)}</td>
          <td>${cn.cat ? `${h(cn.cat.nome || cn.cat.id)}${r.catSugerida ? '<br><small class="cp-mut">sugerida pelo canal</small>' : ''}` : '<span class="cp-mut">—</span>'}</td>
          <td class="n">${R$(num(cn.preco))}</td><td class="cp-sit">${chip(r)}</td>
          <td class="n cp-bts">${pub ? (r.resultado?.link ? `<a class="btn btn-secondary btn-sm" href="${h(r.resultado.link)}" target="_blank" rel="noopener">Abrir</a>` : '') : (r.semLeitura || conferir) ? '' : `<button class="btn btn-secondary btn-sm" onclick="_cp.revisar('${r.id}')">Revisar</button>`}${conferir ? '' : `<button class="btn btn-ghost btn-sm" title="Excluir rascunho" aria-label="Excluir rascunho" onclick="_cp.excluir('${r.id}')">✕</button>`}</td></tr>`; }).join('') || `<tr><td colspan="7" class="cp-vazio">${todos.length ? 'Nada neste filtro.' : 'Nenhum rascunho ainda. Escolha anúncios na aba Copiar.'}</td></tr>`}</tbody></table></div>`;
  }
  function render() {
    const nR = C.ler().itens.filter(r => r.status !== 'publicado').length;
    el.innerHTML = `<div class="page cp">
      <div class="cp-head"><div><h1>Copiar anúncios</h1><p>Escolha anúncios de uma loja e copie para outras lojas, no mesmo canal ou em outro (Mercado Livre, Shopee, TikTok Shop). A cópia vira rascunho aqui no sistema; você revisa e só então cria no marketplace.</p></div></div>
      <div class="cp-abas" role="tablist"><button role="tab" class="${st.aba === 'copiar' ? 'on' : ''}" onclick="_cp.aba('copiar')">1. Escolher e copiar</button><button role="tab" class="${st.aba === 'rascunhos' ? 'on' : ''}" onclick="_cp.aba('rascunhos')">2. Rascunhos <b>${nR}</b></button></div>
      ${st.aba === 'copiar' ? telaCopiar() : telaRascunhos()}
      <style>
        .cp-head h1{margin:0;font-size:22px;letter-spacing:-.02em}.cp-head p{margin:4px 0 14px;color:var(--text-secondary);font-size:13px;max-width:90ch}
        .cp-abas{display:flex;gap:6px;margin-bottom:14px;border-bottom:1px solid var(--border)}.cp-abas button{background:none;border:none;border-bottom:2px solid transparent;padding:8px 12px;font:inherit;font-size:13.5px;color:var(--text-secondary);cursor:pointer}.cp-abas button.on{color:var(--text-primary);border-bottom-color:var(--accent);font-weight:600}.cp-abas b{background:var(--bg-subtle);border-radius:99px;padding:0 7px;font-size:11px;margin-left:4px}
        .cp-barra{display:flex;gap:12px;align-items:flex-end;flex-wrap:wrap;margin-bottom:10px}.cp-f{display:flex;flex-direction:column;gap:4px;min-width:220px}.cp-f>span{font-size:12px;font-weight:600;color:var(--text-secondary)}.cp-f small{font-size:11px;color:var(--text-muted)}.cp-busca{flex:1;min-width:240px}
        .cp-acoes{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin:8px 0;font-size:13px}.cp-dir{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
        .cp-tab-wrap{overflow-x:auto;background:var(--bg-card);border:1px solid var(--border);border-radius:12px}.cp-tab{width:100%;border-collapse:collapse;font-size:13px}.cp-tab th{text-align:left;font-size:11.5px;color:var(--text-muted);font-weight:600;padding:8px 10px;border-bottom:1px solid var(--border)}.cp-tab td{padding:8px 10px;border-bottom:1px solid var(--border);vertical-align:middle}.cp-tab tr.on td{background:color-mix(in srgb,var(--accent) 6%,transparent)}.cp-tab .n{text-align:right;white-space:nowrap}.cp-ck{width:32px}
        .cp-item{display:flex;gap:10px;align-items:center;min-width:260px}.cp-item img,.cp-semfoto{width:42px;height:42px;border-radius:8px;object-fit:cover;border:1px solid var(--border);background:var(--bg-subtle);flex:none}.cp-item b{display:block;font-weight:500;line-height:1.3}.cp-item small,.cp-sit small{display:block;color:var(--text-muted);font-size:11.5px;margin-top:2px}
        .cp-mut{color:var(--text-muted)}.cp-vazio{padding:24px;text-align:center;color:var(--text-muted);font-size:13px}.cp-erro{padding:12px;color:var(--red);font-size:13px}.cp-dica{font-size:12px;color:var(--text-muted);margin:6px 0}
        .cp-pag{display:flex;gap:8px;justify-content:center;align-items:center;margin:10px 0;font-size:13px}
        .cp-destino{background:var(--bg-card);border:1px solid var(--accent);border-radius:14px;padding:14px 16px;margin:10px 0}.cp-destino h4{margin:0 0 10px;font-size:14px}
        .cp-cols{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px}.cp-col h5{margin:0 0 6px;font-size:12.5px;border-left:3px solid var(--c);padding-left:6px}.cp-col h5 em{font-style:normal;font-weight:400;color:var(--text-muted);font-size:11px}.cp-col details summary{font-size:12px;color:var(--text-secondary);cursor:pointer;margin:6px 0}
        .cp-conta{display:flex;gap:6px;align-items:center;font-size:12.5px;padding:3px 0;cursor:pointer}.cp-conta.off{opacity:.5;cursor:default}.cp-conta em{font-style:normal;color:var(--text-muted)}
        .cp-op{display:flex;gap:12px;flex-wrap:wrap;margin-top:12px}.cp-op .cp-f{min-width:180px;max-width:260px}
        .cp-prog{height:6px;background:var(--bg-subtle);border-radius:99px;overflow:hidden;margin:8px 0}.cp-prog div{height:100%;background:var(--accent);transition:width .3s}
        .cp-filtros{display:flex;gap:6px;flex-wrap:wrap}.cp-filtros button{border:1px solid var(--border);background:var(--bg-card);border-radius:99px;padding:5px 12px;font:inherit;font-size:12.5px;cursor:pointer;color:var(--text-secondary)}.cp-filtros button.on{border-color:var(--accent);color:var(--text-primary)}.cp-filtros b{font-weight:600;margin-left:3px}
        .cp-mkt{display:inline-block;font-size:10.5px;font-weight:600;padding:1px 6px;border-radius:99px;color:#fff;background:var(--c)}
        .cp-st{display:inline-block;font-size:11px;font-weight:600;padding:2px 8px;border-radius:99px}.cp-st.ok{background:color-mix(in srgb,var(--green) 16%,transparent);color:var(--green)}.cp-st.pronto{background:color-mix(in srgb,var(--accent) 14%,transparent);color:var(--accent)}.cp-st.pend{background:color-mix(in srgb,var(--yellow) 20%,transparent);color:var(--text-primary)}.cp-st.erro{background:color-mix(in srgb,var(--red) 14%,transparent);color:var(--red)}
        .cp-sit{max-width:300px}.cp-vfotos{display:flex;gap:4px;align-items:center;flex-wrap:wrap;margin-top:5px}.cp-vfotos img,.cp-vfotos span{width:26px;height:26px;border-radius:5px;object-fit:cover;border:1px solid var(--border);display:grid;place-items:center;font-size:11px;color:var(--text-muted);background:var(--bg-subtle)}.cp-vfotos em{font-style:normal;font-size:11px;color:var(--text-muted)}.cp-bts{display:flex;gap:4px;justify-content:flex-end}.cp-pausado{display:flex;gap:6px;align-items:center;font-size:12.5px;cursor:pointer}
      </style></div>`;
  }

  window._cp = {
    aba(a) { st.aba = a; render(); },
    origem(v) { st.origem = v; st.itens = []; st.destinos = new Set(); st.destinoAberto = false; const o = contaOrigem(); if (o) GLR.ctx?.definirPorConta?.(o.mkt, o.id); render(); if (v) carregarLista(); },
    recarregar() { carregarLista(true); },
    buscar(v) { st.busca = v; st.pag = 0; clearTimeout(st._tb); st._tb = setTimeout(() => { render(); const i = el.querySelector('.cp-busca input'); if (i) { i.focus(); i.setSelectionRange(v.length, v.length); } }, 250); },
    marcar(id, on) { on ? st.sel.add(id) : st.sel.delete(id); render(); },
    marcarPag(on) { const fl = filtrados().slice(st.pag * POR_PAG, (st.pag + 1) * POR_PAG); fl.forEach(i => on ? st.sel.add(i.id) : st.sel.delete(i.id)); render(); },
    limparSel() { st.sel = new Set(); render(); },
    pag(d) { st.pag += d; render(); window.scrollTo({ top: 0, behavior: 'smooth' }); },
    abrirDestino() { st.destinoAberto = true; render(); },
    fecharDestino() { if (!st.criando) { st.destinoAberto = false; render(); } },
    destino(k, on) { on ? st.destinos.add(k) : st.destinos.delete(k); render(); },
    campo(k, v, re) { st[k] = v; if (re) render(); },
    criar: criarRascunhos,
    filtro(k) { st.filtro = k; render(); },
    marcarR(id, on) { on ? st.selR.add(id) : st.selR.delete(id); render(); },
    marcarTodosR(on) { rascunhosFiltrados().filter(r => r.status !== 'publicado' && !C.exigeConferencia(r)).forEach(r => on ? st.selR.add(r.id) : st.selR.delete(r.id)); render(); },
    pausado(v) { st.pausado = !!v; },
    revisar, excluir: id => excluir([id]), excluirSel: () => excluir([...st.selR]),
    publicar: publicarSelecionados,
    parar() { if (st.publicando) st.publicando.parar = true; },
  };
  render();
  if (!st.contas.length) carregarContas(); else if (st.origem && !st.itens.length && !st.carregando) carregarLista();
});
