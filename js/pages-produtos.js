// ============================================================
// GLR Consultoria — Gerenciamento de Produtos
// ------------------------------------------------------------
// Produtos por cliente (SKU interno, foto, título, custo, custo extra) e
// ASSOCIAÇÃO dos anúncios de cada marketplace a eles — mesma lógica do Gestor
// Seller. Ao escolher o cliente a lista monta sozinha a partir dos anúncios:
//  • produtos já cadastrados (glr_produtos);
//  • anúncios ainda sem produto, agrupados pelo SKU que já têm (sem SKU = uma
//    linha por anúncio) — viram produto cadastrado quando o custo é lançado;
//  • custo atual = o do produto ou, se não tiver, o já lançado no anúncio
//    (glr_vendas_custo_catalogo, o mesmo de Vendas/Financeiro/DRE/Promoções).
// O custo do produto (custo + custo extra) é gravado no catálogo de custos na
// chave de cada anúncio associado: ML = id do anúncio; Shopee = id e nome.
// No portal, custo de anúncio próprio é editável e validado no servidor.
// Variações (cor/tamanho): anúncio com variação abre a lista delas (ML vem no
// próprio anúncio; Shopee lê os modelos ao abrir). Cada uma tem custo próprio,
// guardado no produto (custosVariacao["idAnúncio#idVariação"]) e no catálogo
// nessa mesma chave. Variação sem custo usa o custo do produto.
// ============================================================
// Só anúncios do marketplace: em memória desta aba, vinculados à configuração da sessão.
const _prCachePortal = new WeakMap();
const _prValidadePortal = 30 * 60e3;
const _prMaxAntigoPortal = 6 * 3600e3;
const _prRepetirPortal = 2 * 60e3;
const _prEscopoPortal = cfg => JSON.stringify([String(cfg.clienteId), [...new Set((cfg.contaIds || []).map(String))].sort()]);

Router.register('produtos', (params, el) => {
  const R$ = v => 'R$ ' + (parseFloat(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const h = t => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const lerJSON = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k) || 'null'); return v ?? d; } catch (e) { return d; } };
  const normSku = s => String(s || '').trim().toUpperCase();
  const num = v => { const x = parseFloat(String(v ?? '').replace(/\s/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.')); return isNaN(x) ? 0 : x; };
  const dec = v => (num(v) > 0 ? num(v).toFixed(2).replace('.', ',') : '');
  const clone = o => JSON.parse(JSON.stringify(o));
  const MKT = { shein:{nome:'Shein',cor:'#333',sigla:'SHEIN'}, ml: { nome: 'Mercado Livre', cor: '#d9a400', sigla: 'ML' }, shopee: { nome: 'Shopee', cor: '#eb6834', sigla: 'SH' }, tiktok: { nome: 'TikTok Shop', cor: '#111111', sigla: 'TT' }, amazon: { nome: 'Amazon', cor: '#232f3e', sigla: 'AMZ' }, magalu: { nome: 'Magalu', cor: '#0086ff', sigla: 'MGL' } };
  const mktDe = m => { m = String(m || '').toLowerCase(); return m.includes('shein') ? 'shein' : m.includes('shopee') ? 'shopee' : m.startsWith('tiktok') ? 'tiktok' : m.startsWith('amazon') ? 'amazon' : m.startsWith('magalu') ? 'magalu' : (['meli', 'ml', 'mercadolivre'].includes(m) ? 'ml' : null); };
  // Amazon e Magalu: a lista vem das vendas dos últimos 90 dias (não há lista de anúncios por aqui).
  // Na Magalu o id do item muda a cada pedido, então o produto é o nome (o mesmo de Vendas/Financeiro).
  const SO_VENDAS = new Set(['amazon', 'magalu','shein']);
  const idConta = c => String(c.param_to_use?.shopId || c.param_to_use?.meliUserId || c.param_to_use?.amazon_account_id || c.param_to_use?.magalu_account_id || c.param_to_use?.shein_supplier_id || c.external_id);
  const POR_PAGINA = 25;
  const cfgPortal = window._portalConfig || null;
  const portal = !!cfgPortal;
  const contasPortal = new Set((cfgPortal?.contaIds||[]).map(String));
  const escopoPortal = portal ? _prEscopoPortal(cfgPortal) : null;
  const sessaoPortalAtual = () => portal && window._portalConfig === cfgPortal && _prEscopoPortal(cfgPortal) === escopoPortal;
  let raiz;
  const telaAtual = () => !!raiz?.isConnected && (portal ? sessaoPortalAtual() : !window._portalConfig);
  const camposCusto = {ml:'meliUserId',shopee:'shopId',tiktok:'open_id',amazon:'amazon_account_id',magalu:'magalu_account_id',shein:'shein_supplier_id'};
  const podeEditarCustoPortal = r => !!r?.anuncios?.length && r.anuncios.every(a => Object.hasOwn(camposCusto,a.mkt) && contasPortal.has(String(a.conta)));
  const custoChave = a => 'pv:'+encodeURIComponent(String(st.cliente))+':'+a.mkt+':'+a.conta+':'+encodeURIComponent(String(a.id)); // id codificado: nome da Magalu pode ter ":"

  const st = {
    cliente: portal ? String(cfgPortal.clienteId) : (GLR.ctx?.cliente?.() || (() => { try { return localStorage.getItem('glr_prod_cliente') || ''; } catch (e) { return ''; } })()), // cliente em foco (barra de cima) primeiro
    busca: '', pagina: 0, filtro: 'todos', conta: '', carregando: false, progresso: '', anuncios: [], contas: [], erro: null, modal: null,
    rows: [], materializados: {}, // linha virtual -> id do produto criado ao lançar o custo
    abertos: new Set(), // linhas com a lista de variações aberta
  };

  // Dashboard pediu para abrir um cliente no filtro "sem custo com venda" (ou conferir todos)
  if (['comvenda', 'semcusto'].includes(params?.filtro)) st.filtro = params.filtro; // aviso "produto vendido sem custo"
  let _abrir = null; try { _abrir = JSON.parse(sessionStorage.getItem('glr_prod_abrir') || 'null'); sessionStorage.removeItem('glr_prod_abrir'); } catch (e) {}
  if (!portal && _abrir?.cliente) { st.cliente = String(_abrir.cliente); st.filtro = _abrir.filtro || 'todos'; if (_abrir.busca) { st.busca = String(_abrir.busca); st.abrirVar = !!_abrir.abrirVar; } try { localStorage.setItem('glr_prod_cliente', st.cliente); } catch (e) {} }
  // Veio de Pedidos pelo custo de um pedido: procura o anúncio, abre a variação vendida e põe o campo de custo em foco
  if (_abrir?.foco?.id && _abrir.foco.mkt && (portal || _abrir.cliente)) {
    st.foco = { ..._abrir.foco }; st.busca = String(_abrir.foco.id); st.filtro = 'todos'; st.conta = '';
  }

  // ── Dados ──
  const todos = () => lerJSON('glr_produtos', []);
  // portal: os produtos cadastrados pela equipe chegam pelo servidor (só os do cliente)
  const doCliente = () => portal ? (st.prodsPortal || []) : todos().filter(p => String(p.clienteId) === String(st.cliente));
  function salvarTodos(lista) { localStorage.setItem('glr_produtos', JSON.stringify(lista)); } // sync item a item (supabase-init)
  function salvarProduto(prod, anterior) {
    const lista = todos();
    const i = lista.findIndex(p => p.id === prod.id);
    prod.atualizadoEm = new Date().toISOString();
    if (i >= 0) lista[i] = prod; else lista.push(prod);
    salvarTodos(lista);
    sincronizarCatalogo(prod, anterior);
  }
  function excluirProduto(prod) {
    salvarTodos(todos().filter(p => p.id !== prod.id));
    sincronizarCatalogo(null, prod);
  }
  const novoId = () => Date.now() * 100 + Math.floor(Math.random() * 100);

  // Chaves do catálogo de custos para um anúncio (as que Vendas/Promoções procuram)
  const chavesCatalogo = a => a.mkt === 'ml' ? [String(a.id)] : [...new Set([String(a.id), a.nome].filter(Boolean))];
  const custoTotal = p => (num(p.custo) + num(p.custoExtra));
  // Grava o custo do produto em cada anúncio associado; tira dos que saíram
  // (só se o valor ainda for o do produto — não apaga custo lançado à mão)
  // catExterno: grava no objeto recebido e não salva (importação em lote salva uma vez só)
  // Só grava no catálogo o que mudou nesta edição (comparado com o produto antes dela) ou o que o
  // catálogo ainda não tem: o custo que o cliente lançou pelo portal em outra variação ou anúncio fica.
  const _baseCusto = new WeakMap();
  function sincronizarCatalogo(prod, anterior, catExterno) {
    const cat = catExterno || lerJSON('glr_vendas_custo_catalogo', {});
    let mudou = false;
    const antes = (prod && _baseCusto.get(prod)) || anterior;
    const difere = (a, b) => !(Math.abs(num(a) - num(b)) < 0.005);
    const novo = prod ? new Set(prod.anuncios.flatMap(chavesCatalogo)) : new Set();
    if (anterior) {
      const vAnt = custoTotal(anterior);
      for (const k of anterior.anuncios.flatMap(chavesCatalogo)) if (!novo.has(k) && Math.abs(num(cat[k]) - vAnt) < 0.005) { delete cat[k]; mudou = true; }
    }
    if (prod && custoTotal(prod) > 0) {
      const v = Math.round(custoTotal(prod) * 100) / 100;
      const chavesAntes = new Set(antes ? (antes.anuncios || []).flatMap(chavesCatalogo) : []);
      const mudouValor = !antes || difere(custoTotal(antes), v);
      for (const k of novo) if (cat[k] !== v && (mudouValor || !chavesAntes.has(k) || !(num(cat[k]) > 0))) { cat[k] = v; mudou = true; }
    }
    // custo de cada variação (+ custo extra do produto) na chave "idAnúncio#idVariação"
    const varsNovo = prod ? custosVarCatalogo(prod) : {};
    const varsAntes = antes ? custosVarCatalogo(antes) : {};
    if (anterior) for (const [k, v] of Object.entries(custosVarCatalogo(anterior))) if (!(k in varsNovo) && Math.abs(num(cat[k]) - v) < 0.005) { delete cat[k]; mudou = true; }
    for (const [k, v] of Object.entries(varsNovo)) if (cat[k] !== v && (!(k in varsAntes) || difere(varsAntes[k], v) || !(num(cat[k]) > 0))) { cat[k] = v; mudou = true; }
    if (mudou && !catExterno) localStorage.setItem('glr_vendas_custo_catalogo', JSON.stringify(cat));
    return mudou;
  }

  // Só variações de anúncios ainda associados ao produto
  function custosVarCatalogo(p) {
    const ids = new Set((p.anuncios || []).map(a => String(a.id))), out = {};
    for (const [k, v] of Object.entries(p.custosVariacao || {})) if (num(v) > 0 && ids.has(k.slice(0, k.lastIndexOf('#')))) out[k] = Math.round((num(v) + num(p.custoExtra)) * 100) / 100;
    return out;
  }
  // Variações do anúncio do ML (vêm no próprio list_items). Sem o dado, fica sem lista.
  const variacoesML = b => (Array.isArray(b.variations) ? b.variations : []).filter(v => v && v.id).map(v => ({
    id: String(v.id), nome: (v.attribute_combinations || []).map(x => x.value_name).filter(Boolean).join(' / ') || '',
    sku: (v.attributes || []).find(a => a.id === 'SELLER_SKU')?.value_name || v.seller_custom_field || '',
  }));

  // ── Contas e anúncios do cliente (cache de 6 h) ──
  async function obterContas() {
    if (portal) {
      const ids = new Set((cfgPortal.contaIds || []).map(String));
      const lista = await MarketplaceAPI.listAccounts();
      if (!Array.isArray(lista)) throw new Error('Não foi possível conferir as contas.');
      return lista.filter(c => ids.has(String(c.external_id))).map(c => ({
        mkt: mktDe(c.marketplace), id: idConta(c), nome: c.nickname || c.external_id,
      })).filter(c => c.mkt && ids.has(c.id));
    }
    const vinc = lerJSON('glr_mc_vinculos', {});
    return (vinc[String(st.cliente)] || []).map(c => ({
      mkt: mktDe(c.marketplace), id: idConta(c), nome: c.tags?.[0]?.name || c.nickname || c.external_id,
    })).filter(c => c.mkt);
  }
  async function tentar(fn, n = 3) {
    for (let i = 0; ; i++) { try { return await fn(); } catch (e) { if (i >= n - 1) throw e; await new Promise(r => setTimeout(r, 700 * (i + 1))); } }
  }
  async function buscarAnunciosConta(c) {
    const out = [];
    const anunciar = msg => { if (!portal) { st.progresso = msg; render(); } };
    const ler = (acao, args) => tentar(() => {
      if (portal && !sessaoPortalAtual()) throw new Error('Sessão alterada');
      return MarketplaceAPI.call(acao, args);
    });
    if (SO_VENDAS.has(c.mkt)) return out; // entram pelas vendas de 90 dias (somarVendidosSemAnuncio / carregarVendasPortal)
    if (c.mkt === 'ml') {
      // O ML recusa offset + limit acima de 1.050 ("Invalid limit and offset values", bad_request).
      // Até 1.050 anúncios lê por páginas sem passar desse teto; conta maior lê pelo modo scan (scroll_id).
      // Antes a página de offset 1000 com limit 100 quebrava a conta inteira (Doce Festa, 1.047 anúncios, 23/12/2026).
      const TETO_ML = 1050, vistos = new Set();
      const pagina = async extra => {
        const r = await ler('list_items', { meliUserId: c.id, status: 'active', com_atributos: true, ...extra });
        const lote = r?.results || r?.data?.results;
        if (r?.error || r?.data?.error || !Array.isArray(lote)) throw new Error('Lista de anúncios indisponível.');
        const total = Number(r?.paging?.total ?? r?.data?.paging?.total);
        return { lote, total: Number.isFinite(total) ? total : null, scroll: r?.scroll_id || r?.data?.scroll_id || '' };
      };
      const juntar = lote => {
        for (const e of lote) {
          const b = e && typeof e === 'object' ? (e.body || e) : null; if (!b?.id || vistos.has(String(b.id))) continue;
          vistos.add(String(b.id));
          const skuAttr = (b.attributes || []).find(a => a.id === 'SELLER_SKU')?.value_name;
          const vars = variacoesML(b);
          out.push({ mkt: 'ml', conta: c.id, contaNome: c.nome, id: String(b.id), nome: b.title, sku: skuAttr || b.seller_custom_field || '', imagem: (b.thumbnail || '').replace(/^http:/, 'https:'), preco: b.price, ...(vars.length ? { variacoes: vars } : {}) });
        }
      };
      anunciar(`${c.nome}: anúncios 0…`);
      let pg = await pagina({ limit: 100, offset: 0 }), lim = 100;
      juntar(pg.lote);
      if (pg.total > TETO_ML) {
        let sc = await pagina({ limit: 100, search_type: 'scan' });
        for (let i = 0; ; i++) {
          juntar(sc.lote);
          if (!sc.scroll || !sc.lote.length) break;
          if (i >= 100) throw new Error('Catálogo excedeu o limite de leitura; conferência incompleta.');
          anunciar(`${c.nome}: anúncios ${vistos.size}…`);
          sc = await pagina({ limit: 100, scroll_id: sc.scroll });
        }
      } else {
        for (let off = 100; off < TETO_ML && pg.lote.length >= lim && !(pg.total != null && off >= pg.total); off += 100) {
          anunciar(`${c.nome}: anúncios ${off}…`);
          lim = Math.min(100, TETO_ML - off);
          pg = await pagina({ limit: lim, offset: off });
          juntar(pg.lote);
        }
      }
    } else if (c.mkt === 'tiktok') {
      let token = '';
      for (let pg = 0; pg < 60; pg++) {
        anunciar(`${c.nome}: produtos ${out.length}…`);
        const r = await ler('tiktok_search_products', { open_id: c.id, page_size: 100, status: 'ACTIVATE', ...(token ? { page_token: token } : {}) });
        const d = r?.data || r || {};
        if (r?.error || d.error || (!Array.isArray(d.products) && d.total_count !== 0)) throw new Error('Lista de anúncios indisponível.');
        for (const p of (d.products || [])) {
          const skus = p.skus || [];
          const vars = skus.length > 1 ? skus.map(k => ({ id: String(k.id), sku: k.seller_sku || '', nome: String(k.seller_sku || k.id).trim() })) : null;
          out.push({ mkt: 'tiktok', conta: c.id, contaNome: c.nome, id: String(p.id), nome: p.title, sku: skus.length === 1 ? (skus[0].seller_sku || '') : '', imagem: '', preco: parseFloat(skus[0]?.price?.tax_exclusive_price) || null, ...(vars ? { variacoes: vars } : {}) });
        }
        token = d.next_page_token || '';
        if (!token || !(d.products || []).length) break;
        if (pg === 59) throw new Error('Catálogo excedeu o limite de leitura; conferência incompleta.');
      }
    } else {
      const ids = [];
      for (let off = 0; off < 5000; off += 100) {
        anunciar(`${c.nome}: itens ${off}…`);
        const r = await ler('shopee_list_items', { shopId: c.id, item_status: 'NORMAL', offset: off, page_size: 100 });
        const resp = r?.data?.response || r?.response || {};
        if (r?.error || r?.data?.error || resp.error || (!Array.isArray(resp.item) && resp.has_next_page !== false)) throw new Error('Lista de anúncios indisponível.');
        (resp.item || []).forEach(i => ids.push(i.item_id));
        if (!resp.has_next_page) break;
        if (off === 4900) throw new Error('Catálogo excedeu o limite de leitura; conferência incompleta.');
      }
      for (let i = 0; i < ids.length; i += 50) {
        anunciar(`${c.nome}: detalhes ${i}/${ids.length}…`);
        const r = await ler('shopee_get_items_batch', { shopId: c.id, item_id_list: ids.slice(i, i + 50) });
        const itens = r?.data?.response?.item_list || r?.response?.item_list || r?.data?.item_list;
        if (r?.error || r?.data?.error || r?.data?.response?.error || r?.response?.error || !Array.isArray(itens)) throw new Error('Detalhes dos anúncios indisponíveis.');
        for (const d of (itens || [])) {
          out.push({ mkt: 'shopee', conta: c.id, contaNome: c.nome, id: String(d.item_id), nome: d.item_name, sku: d.item_sku || '', imagem: d.image?.image_url_list?.[0] || '', preco: d.price_info?.[0]?.current_price ?? null, ...(d.has_model ? { temVariacao: true } : {}) });
        }
      }
    }
    return out;
  }
  let geracao = 0;
  const chaveVendaPortal = a => JSON.stringify([String(a.mkt),String(a.conta),String(a.id)]);
  async function carregarVendasPortal() {
    if(!portal || st.carregandoVendasPortal || st.vendas90 || window._portalConfig!==cfgPortal)return;
    st.carregandoVendasPortal=true;
    st.erroVendasPortal='';
    render();
    try {
      const {data,error}=await _sb.rpc('glr_portal_produtos_vendidos');
      if(window._portalConfig!==cfgPortal || !el.isConnected)return;
      if(error || !Array.isArray(data))throw new Error('Não foi possível consultar as vendas. Toque no filtro para tentar novamente.');
      aplicarVendas(data,contasPortal);
    } catch(e) {
      if(window._portalConfig===cfgPortal) st.erroVendasPortal=e.message;
    } finally {
      st.carregandoVendasPortal=false;
      if(window._portalConfig===cfgPortal&&el.isConnected)render();
    }
  }

  // Magalu: o nome da cor de cada SKU vem do cadastro do SKU (magalu_get_sku), guardado por 30 dias.
  const SKU_MAGALU = /^[A-Za-z0-9._-]{1,100}$/;
  const COR_LS = 'glr_prod_mgl_cor_v1';
  async function nomearVariacoesMagalu(anuncios) {
    const cache = lerJSON(COR_LS, {}), lim = Date.now() - 30 * 864e5, fila = [];
    for (const a of anuncios || []) for (const v of a.variacoes || []) {
      const k = a.conta + '|' + v.id, c = cache[k];
      if (c?.em > lim) v.nome = c.cor; else fila.push({ a, v, k });
    }
    let mudou = false;
    const uma = async ({ a, v, k }) => {
      try {
        const r = await MarketplaceAPI.call('magalu_get_sku', { magalu_account_id: a.conta, sku: v.id });
        const d = r?.data || r || {};
        const cor = [...(d.attributes || []), ...(d.datasheet || [])].find(x => /^(color|cor)$/i.test(String(x?.name || '')))?.value;
        v.nome = String(cor || '').slice(0, 60); cache[k] = { em: Date.now(), cor: v.nome }; mudou = true;
      } catch (e) { /* sem o nome da cor a variação aparece pelo SKU */ }
    };
    for (let i = 0; i < fila.length; i += 4) await Promise.all(fila.slice(i, i + 4).map(uma));
    if (mudou) try { localStorage.setItem(COR_LS, JSON.stringify(cache)); } catch (e) {}
  }

  // Produto que VENDEU nos últimos 90 dias mas não tem mais anúncio ativo (pausado, excluído ou com outro
  // título): sem ele aqui não dava para lançar o custo, e o Financeiro contava a venda com custo zero.
  function aplicarVendas(data,permitidas) {
      const lojas = new Map(st.contas.map(c=>[c.mkt+':'+String(c.id),c.nome]));
      const vendas = new Map();
      const itens = [], vendasVariacoes=new Map();
      for(const r of data){
        const conta=String(r.conta_id??''), mkt=String(r.marketplace??''), id=String(r.id??''), qtd=Number(r.unidades);
        if(!permitidas.has(conta)||!Object.hasOwn(MKT,mkt)||!id||!(qtd>0))continue;
        const soVendas=SO_VENDAS.has(mkt);
        const produto={mkt,conta,id,nome:String(r.nome||id),sku:String(r.sku||''),contaNome:lojas.get(mkt+':'+conta)||conta,semAnuncio:true,...(soVendas?{soVendas:true}:{}),vendidos90:qtd};
        vendas.set(chaveVendaPortal(produto),qtd);
        if(mkt!=='amazon'&&!(portal&&mkt==='shein')&&Array.isArray(r.variacoes))vendasVariacoes.set(chaveVendaPortal(produto),r.variacoes);

        itens.push(produto);
      }
      st.itensVendidosPortal=itens;
      st.vendasVariacoesPortal=vendasVariacoes;
      // Magalu: nome da cor de cada SKU vendido
      const mgl=itens.filter(a=>a.mkt==='magalu'&&vendasVariacoes.has(chaveVendaPortal(a))).map(a=>({conta:a.conta,variacoes:vendasVariacoes.get(chaveVendaPortal(a))}));
      if(portal&&mgl.length)void nomearVariacoesMagalu(mgl).then(()=>{if(window._portalConfig===cfgPortal&&el.isConnected)render();});
      st.vendas90=vendas;
  }
  async function somarVendidosSemAnuncio(minha) {
    const lojas = st.contas.map(c=>String(c.id));
    if (!lojas.length) throw new Error('Sem contas para conferir.');
    const {data,error}=await _sb.rpc('glr_conferencia_vendas',{lojas});
    if (minha!==geracao || !telaAtual()) return;
    if(error || !Array.isArray(data)) throw new Error('Não foi possível carregar todas as vendas. Tente atualizar.');
    aplicarVendas(data,new Set(lojas));
    const ativos=new Set(st.anuncios.map(chaveVendaPortal));
    const extras=st.itensVendidosPortal.filter(a=>!ativos.has(chaveVendaPortal(a)));
    st.anuncios.push(...extras);
  }
  // Cada loja tem sua própria validade; uma falha não apaga o último catálogo concluído.
  // A tarefa é da sessão (não do DOM), então sair e voltar durante uma consulta reaproveita a mesma leitura.
  function estadoCachePortal() {
    let cache = _prCachePortal.get(cfgPortal);
    if (cache?.escopo !== escopoPortal) {
      cache = { escopo: escopoPortal, contas: [], contasEm: 0, conferirEm: 0, lojas: new Map(), tarefa: null, erro: '' };
      _prCachePortal.set(cfgPortal, cache);
    }
    return cache;
  }
  const contaCache = c => JSON.stringify([c.mkt, c.id]);
  const faltamAnunciosPortal = (cache, agora) => cache.contas.some(c => {
    const anterior = cache.lojas.get(contaCache(c));
    return !SO_VENDAS.has(c.mkt) && (!anterior || agora >= anterior.tentarEm);
  });
  async function atualizarCachePortal(cache, forcar) {
    const agora = Date.now();
    if (forcar || agora >= cache.conferirEm) {
      try {
        const contas = await obterContas();
        if (!sessaoPortalAtual()) return;
        cache.contas = [...new Map(contas.map(c => [contaCache(c), c])).values()];
        cache.contasEm = Date.now();
        cache.conferirEm = cache.contasEm + _prValidadePortal;
        const ativas = new Set(cache.contas.map(contaCache));
        for (const k of cache.lojas.keys()) if (!ativas.has(k)) cache.lojas.delete(k);
        cache.erro = '';
      } catch (e) {
        if (!sessaoPortalAtual()) return;
        cache.conferirEm = Date.now() + _prRepetirPortal;
        cache.erro = 'Não foi possível atualizar as contas.';
        return;
      }
    }
    for (const c of cache.contas) {
      if (!sessaoPortalAtual()) return;
      if (SO_VENDAS.has(c.mkt)) continue;
      const k = contaCache(c), anterior = cache.lojas.get(k);
      if (!forcar && anterior?.tentarEm > Date.now()) continue;
      try {
        const lista = await buscarAnunciosConta(c);
        if (!sessaoPortalAtual()) return;
        const em = Date.now();
        cache.lojas.set(k, { lista, em, tentarEm: em + _prValidadePortal, erro: '' });
      } catch (e) {
        if (!sessaoPortalAtual()) return;
        // A autorização enviada pelo servidor prevalece sobre o retrato anterior.
        const negado = /conta não vinculada ao seu acesso|acesso não autorizado/i.test(String(e.message));
        cache.lojas.set(k, { ...(negado ? {} : anterior), tentarEm: Date.now() + _prRepetirPortal, erro: c.nome + ': ' + e.message });
      }
    }
  }
  function aplicarCachePortal(cache) {
    st.contas = cache.contas;
    const desde = Date.now() - _prMaxAntigoPortal;
    // A interface pode enriquecer a cópia com modelos; não altera o retrato compartilhado.
    st.anuncios = cache.contas.flatMap(c => {
      const loja = cache.lojas.get(contaCache(c));
      return loja?.em >= desde ? loja.lista.map(a => ({ ...a, contaNome: c.nome })) : [];
    });
    aplicarVariacoesGuardadas(st.anuncios);
    st.erro = [cache.erro, ...cache.contas.map(c => cache.lojas.get(contaCache(c))?.erro)].filter(Boolean).join(' · ');
  }

  let renderDepois;
  function renderPortalEmFundo() {
    clearTimeout(renderDepois);
    if (!telaAtual()) return;
    // Não troca a tabela debaixo do cursor enquanto o cliente digita um custo ou NCM.
    if (st.modal || (raiz.contains(document.activeElement) && document.activeElement.matches('input, textarea, select'))) {
      renderDepois = setTimeout(renderPortalEmFundo, 300);
      return;
    }
    render();
  }
  let consultaNcm = 0;
  function carregarNcmPortal() {
    if (!st.anuncios.length) return;
    const leitura = ++consultaNcm;
    MarketplaceAPI.call('glr_portal_ncm', { itens: st.anuncios.filter(a => a.mkt === 'ml' || a.mkt === 'shopee').map(a => ({ id: a.id, conta: a.conta, mkt: a.mkt })) })
      .then(r => {
        if (!telaAtual() || leitura !== consultaNcm) return;
        st.ncmPortal = r.ncm || {};
        for (const [id, n] of st.ncmEditados || []) { if (n) st.ncmPortal[id] = n; else delete st.ncmPortal[id]; }
        renderPortalEmFundo();
      }).catch(() => {});
  }
  async function carregarAnunciosPortal(forcar) {
    if (!telaAtual() || st.carregando) return;
    const cache = estadoCachePortal();
    const agora = Date.now();
    const atualizar = forcar || agora >= cache.conferirEm || faltamAnunciosPortal(cache, agora);
    const tarefa = cache.tarefa || (atualizar ? (cache.tarefa = atualizarCachePortal(cache, forcar).finally(() => { cache.tarefa = null; })) : null);
    aplicarCachePortal(cache);
    st.carregando = !!tarefa;
    render();

    if (forcar || !st.prodsPortal) {
      const produtos = cache.produtosLendo || (cache.produtosLendo = MarketplaceAPI.call('glr_portal_produtos', {})
        .finally(() => { cache.produtosLendo = null; }));
      void produtos.then(r => {
        if (!telaAtual()) return;
        if(!Array.isArray(r?.produtos)) throw new Error('Cadastro indisponível');
        st.erroCadastro=''; st.prodsPortal = r.produtos;
        renderPortalEmFundo();
      }).catch(() => {
        if (!telaAtual()) return;
        st.erroCadastro='Cadastro de custos indisponível. Atualize os anúncios.'; st.prodsPortal ||= [];
        renderPortalEmFundo();
      });
    }
    if (cache.contasEm && !tarefa) void carregarVendasPortal();
    if (tarefa) await tarefa;
    if (!telaAtual()) return;
    if (tarefa) {
      aplicarCachePortal(cache);
      st.carregando = false;
      renderPortalEmFundo();
      void carregarVendasPortal();
    }
    carregarNcmPortal();
  }

  // Painel: mantém o carregamento e a associação de produtos atuais.
  async function carregarAnuncios(forcar) {
    if (portal) return carregarAnunciosPortal(forcar);
    const minha = ++geracao;
    st.vendas90 = null; st.vendasVariacoesPortal = new Map(); st.itensVendidosPortal=[];
    st.conferindoVar = false; st.tarefaVariacoes = null;
    if (!st.cliente) { st.carregando = false; render(); return; }
    const chave = `glr_prod_anuncios_${st.cliente}`;
    const cache = lerJSON(chave, null);
    st.carregando = true; st.erro = null; render();
    try {
      st.contas = await obterContas();
      if (minha !== geracao) return;
      if (!forcar && cache && cache.v === 3 && Date.now() - cache.em < 6 * 3600000) { st.anuncios = cache.lista.filter(a=>!a.semAnuncio); aplicarVariacoesGuardadas(st.anuncios); await somarVendidosSemAnuncio(minha); return; } // v3: somente catálogos carregados sem erro
      const lista = [];
      for (const c of st.contas) {
        try { lista.push(...await buscarAnunciosConta(c)); }
        catch (e) { if (minha === geracao) st.erro = `${c.nome}: ${e.message}`; }
        if (minha !== geracao) return;
      }
      st.anuncios = lista;
      try { if (!st.erro) localStorage.setItem(chave, JSON.stringify({ v: 3, em: Date.now(), lista })); } catch (e) {}
      await somarVendidosSemAnuncio(minha);
    } catch (e) { if (minha === geracao) st.erro = e.message; }
    finally {
      if (minha === geracao && telaAtual()) { st.carregando = false; st.progresso = ''; associarPeloSku(); render(); }
    }
  }

  // ── Associação ──
  const chaveAnuncio = a => portal ? chaveVendaPortal(a) : encodeURIComponent(chaveVendaPortal(a)).replace(/'/g,'%27');
  // Cliente com empresas diferentes em cada conta (ex.: Mega Facil: EAP × MEGA): custo separado por conta —
  // o mesmo SKU em contas diferentes vira produtos diferentes, cada um com o próprio custo.
  const contaDe = a => `${a.mkt}:${a.conta}`;
  const cfgProdutos = () => lerJSON('glr_produtos_cfg', {});
  const porConta = () => !portal && !!cfgProdutos()[String(st.cliente)]?.porConta;
  function mapaAssociados() {
    const m = new Map();
    for (const p of doCliente()) for (const a of (p.anuncios || [])) m.set(chaveAnuncio(a), p);
    return m;
  }
  const enxuto = a => ({ mkt: a.mkt, conta: a.conta, contaNome: a.contaNome, id: a.id, nome: a.nome, sku: a.sku, imagem: a.imagem });

  // Anúncio novo com o SKU de um produto já cadastrado entra nele sozinho
  function associarPeloSku() {
    if (portal || st.erro) return;
    const prods = doCliente(); if (!prods.length) return;
    const assoc = mapaAssociados();
    const separar = porConta();
    const porSku = new Map();
    for (const p of prods.filter(p => normSku(p.sku))) { const k = normSku(p.sku); if (!porSku.has(k)) porSku.set(k, []); porSku.get(k).push(p); }
    const novos = new Map();
    for (const a of st.anuncios) {
      const cands = porSku.get(normSku(a.sku)) || [];
      const candidatos = separar ? cands.filter(x => (x.anuncios || []).some(y => contaDe(y) === contaDe(a))) : cands;
      if (candidatos.length !== 1 || (a.semAnuncio && st.vendasVariacoesPortal?.get(chaveVendaPortal(a))?.some(v=>v.id))) continue;
      const p = candidatos[0];
      if (!p || assoc.has(chaveAnuncio(a))) continue;
      if (!novos.has(p.id)) novos.set(p.id, []);
      novos.get(p.id).push(a);
    }
    if (!novos.size) return;
    const lista = todos();
    for (const [id, ans] of novos) {
      const p = lista.find(x => x.id === id); const ant = clone(p);
      p.anuncios = [...(p.anuncios || []), ...ans.map(enxuto)]; p.atualizadoEm = new Date().toISOString();
      sincronizarCatalogo(p, ant);
    }
    salvarTodos(lista);
  }

  // Separa cada produto que junta anúncios de contas diferentes em um produto por conta (mesmo SKU, nome e
  // custo de partida — depois cada conta recebe o custo próprio). Devolve quantos produtos foram separados.
  function separarProdutosPorConta() {
    const lista = todos(); let n = 0;
    for (const p of lista.filter(x => String(x.clienteId) === String(st.cliente))) {
      const grupos = new Map();
      for (const a of p.anuncios || []) { const k = contaDe(a); if (!grupos.has(k)) grupos.set(k, []); grupos.get(k).push(a); }
      if (grupos.size < 2) continue;
      const ant = clone(p), [primeiro, ...resto] = [...grupos.values()];
      const varDe = ans => Object.fromEntries(Object.entries(p.custosVariacao || {}).filter(([k]) => ans.some(a => String(a.id) === k.split('#')[0])));
      p.anuncios = primeiro; p.custosVariacao = varDe(primeiro); p.atualizadoEm = new Date().toISOString();
      sincronizarCatalogo(p, ant);
      for (const ans of resto) {
        const novo = { ...clone(ant), id: novoId() + lista.length + n, anuncios: ans, custosVariacao: varDe(ans), atualizadoEm: new Date().toISOString() };
        lista.push(novo); sincronizarCatalogo(novo, null);
      }
      n++;
    }
    if (n) salvarTodos(lista);
    return n;
  }
  async function alternarPorConta(on) {
    if (on) {
      const juntos = doCliente().filter(p => new Set((p.anuncios || []).map(contaDe)).size > 1).length;
      const ok = await GLR.confirmar(`Custo separado por conta: o mesmo SKU em contas diferentes vira um produto para cada conta, cada um com o próprio custo.${juntos ? ` ${juntos} produto(s) que hoje juntam contas diferentes serão separados (cada um começa com o custo atual).` : ''}`, { ok: 'Separar por conta' });
      if (!ok) { render(); return; }
    }
    const cfg = cfgProdutos(); cfg[String(st.cliente)] = { ...(cfg[String(st.cliente)] || {}), porConta: !!on };
    localStorage.setItem('glr_produtos_cfg', JSON.stringify(cfg));
    const n = on ? separarProdutosPorConta() : 0;
    if (on) GLR.avisar(n ? `${n} produto(s) separados por conta. Ajuste o custo de cada conta.` : 'Custo separado por conta ligado.', 'sucesso');
    render();
  }
  window._prPorConta = alternarPorConta;

  // Cadastro com o custo do catálogo quando todos os anúncios concordam num valor diferente
  // (e cada variação com o seu). Só para mostrar: salvar o produto grava esse mesmo valor.
  function custoUnicoDoCatalogo(p, cat, cats) {
    const extra = num(p.custoExtra), out = { ...p, custosVariacao: { ...(p.custosVariacao || {}) } };
    const todos = (p.anuncios || []).length && cats.length === p.anuncios.length && new Set(cats).size === 1;
    if (todos && Math.abs(cats[0] - custoTotal(p)) > 0.005 && cats[0] - extra > 0) out.custo = Math.round((cats[0] - extra) * 100) / 100;
    for (const k of Object.keys(out.custosVariacao)) {
      const v = num(cat[k]);
      if (v > 0 && Math.abs(v - (num(out.custosVariacao[k]) + extra)) > 0.005 && v - extra > 0) out.custosVariacao[k] = Math.round((v - extra) * 100) / 100;
    }
    return out;
  }

  // ── Linhas da tabela: produtos cadastrados + anúncios ainda sem produto ──
  function montarLinhas(conferencia = ['comvenda','semvinculo'].includes(st.filtro)) {
    const cat = lerJSON('glr_vendas_custo_catalogo', {});
    st.catalogoPortal=cat;
    const custoDoAnuncio = a => { for (const k of [String(a.id),custoChave(a)]) { const v = num(cat[k]); if (v > 0) return v; } return 0; };
    const prods = doCliente();
    const chaveAgrupamento = portal ? chaveVendaPortal : chaveAnuncio;
    const assoc = new Set(prods.flatMap(p => (p.anuncios || []).map(chaveAgrupamento)));
    const rows = prods.map(p => {
      let proprio = custoTotal(p) > 0;
      const cats = (p.anuncios || []).map(custoDoAnuncio).filter(v => v > 0);
      // Custo único: o que vale em todo o sistema é o do catálogo (portal e equipe gravam nele).
      // Se o cliente mudou pelo portal, a equipe vê o mesmo valor, não o antigo do cadastro.
      p = custoUnicoDoCatalogo(p, cat, cats);
      proprio = custoTotal(p) > 0;
      // custo alterado direto no anúncio (Vendas ou portal do cliente) depois do produto
      const diverge = proprio ? cats.some(v => Math.abs(v - custoTotal(p)) > 0.005) : new Set(cats).size > 1;
      return { id: String(p.id), sku: p.sku, nome: p.nome, imagem: p.imagem, anuncios: p.anuncios || [], custosVariacao: { ...(p.custosVariacao || {}) },
        // portal não tem a coluna Custo extra: mostra o custo total (produto + extra), o que entra na margem
        custo: portal && (p.anuncios||[]).some(a=>Object.hasOwn(cat,custoChave(a))) ? (p.anuncios||[]).map(a=>num(cat[custoChave(a)])).find(v=>v>0) || 0 : proprio ? num(p.custo) + (portal ? num(p.custoExtra) : 0) : (cats[0] || 0), custoExtra: proprio && !portal ? num(p.custoExtra) : 0,
        origem: proprio ? 'produto' : (cats.length ? 'anuncio' : ''), diverge, custosAnuncios: [...new Set(cats)], custoBasePortal: proprio, custosPorLoja: new Map((p.anuncios||[]).map(a=>[chaveVendaPortal(a),custoDoAnuncio(a)])) };
    });
    const grupos = new Map();
    const fonte = [...st.anuncios];
    if(portal){
      // Amazon e Magalu só existem pelas vendas: aparecem em qualquer filtro
      const presentes = new Set([...fonte,...prods.flatMap(p=>p.anuncios||[])].map(chaveVendaPortal));
      const doFoco=a=>st.foco&&a.mkt===st.foco.mkt&&String(a.id)===String(st.foco.id);
      for(const a of (st.itensVendidosPortal||[]))if((conferencia||a.soVendas||doFoco(a))&&!presentes.has(chaveVendaPortal(a)))fonte.push(a);
    }
    for (const a of fonte) {
      if (assoc.has(chaveAgrupamento(a))) continue;
      const k = portal || conferencia ? 'an:'+chaveVendaPortal(a) : normSku(a.sku) ? (porConta() ? contaDe(a) + '|' : '') + 'sku:' + normSku(a.sku) : 'an:' + chaveAnuncio(a);
      if (!grupos.has(k)) grupos.set(k, []);
      grupos.get(k).push(a);
    }
    for (const [k, ans] of grupos) {
      const base = ans.find(a => a.imagem) || ans[0];
      const cats = ans.map(custoDoAnuncio).filter(v => v > 0);
      rows.push({ id: 'v:' + k, virtual: true, sku: normSku(ans[0].sku) ? String(ans[0].sku).trim() : '', nome: base.nome, imagem: base.imagem, anuncios: ans, custosVariacao: {},
        custo: cats[0] || 0, custoExtra: 0, origem: cats.length ? 'anuncio' : '', diverge: new Set(cats).size > 1, custosPorLoja: new Map(ans.map(a=>[chaveVendaPortal(a),custoDoAnuncio(a)])) });
    }
    return rows.sort((a, b) => (a.sku ? 0 : 1) - (b.sku ? 0 : 1) || String(a.sku || a.nome).localeCompare(String(b.sku || b.nome), 'pt-BR', { numeric: true }));
  }
  // Com custo: o produto (pai) tem custo, OU todas as variações conhecidas têm custo próprio.
  // Só parte das variações com custo e o pai vazio = continua sem custo (faltam variações).
  const temCusto = r => {
    if (r.custo + r.custoExtra > 0) return true;
    if(portal || st.vendas90){
      const {lista,pendentes}=variacoesDaLinha(r);
      // Variações da Shopee ainda não lidas: vale o que já se conhece (como na equipe). Antes o portal
      // contava o produto como sem custo até alguém clicar em "Ler as variações" (contagens diferentes).
      if(pendentes&&(portal||Object.values(r.custosVariacao||{}).some(v=>num(v)>0)))return lista.length>0&&lista.every(v=>custoVariacaoPortal(r,v.a,v.id)>0);
      return !pendentes&&lista.length>0&&lista.every(v=>custoVariacaoPortal(r,v.a,v.id)>0);
    }
    const cv = r.custosVariacao || {}; if (!Object.values(cv).some(v => num(v) > 0)) return false;
    const { lista, pendentes } = variacoesDaLinha(r);
    // Variações ainda não lidas da Shopee: o custo por variação já lançado vale até a conferência terminar
    // (antes contava como "sem custo" e o contador pulava de 14 para 101 a cada recarga — Expresso, 02/12/2026).
    if (pendentes) return lista.every(v => num(cv[v.chave]) > 0);
    return lista.length > 0 && lista.every(v => num(cv[v.chave]) > 0);
  };
  const materializar = r => ({ id: novoId(), clienteId: st.cliente, sku: r.sku, nome: r.nome, imagem: r.imagem, custo: r.custo, custoExtra: r.custoExtra,
    anuncios: r.anuncios.map(enxuto), criadoEm: new Date().toISOString() });
  const linha = i => st.rows[i]; // índice em st.rows (refeito a cada render)
  const prodPorId = id => todos().find(p => String(p.id) === String(id));
  // Produto cadastrado da linha (cria na hora se a linha ainda é só anúncio)
  // O produto parte do custo mais recente do catálogo (o cliente pode ter mudado pelo portal depois do
  // cadastro): sem isso, salvar qualquer campo regravava o custo antigo do cadastro em todas as variações
  // e apagava o que o cliente lançou (Expresso, dez/2026). _baseCusto guarda como o produto estava antes
  // desta edição: só o que mudar nela vai para o catálogo.
  function produtoDaLinha(r) {
    const idReal = r.virtual ? st.materializados[r.id] : r.id;
    const salvo = idReal ? prodPorId(idReal) : null;
    if (salvo) {
      const p = alinharComCatalogo(salvo, lerJSON('glr_vendas_custo_catalogo', {}));
      _baseCusto.set(p, clone(p));
      return { p, ant: clone(salvo) };
    }
    const p = materializar(r);
    _baseCusto.set(p, clone(p));
    return { p, ant: null };
  }
  function alinharComCatalogo(salvo, cat) {
    const cats = (salvo.anuncios || []).map(a => num(cat[String(a.id)])).filter(v => v > 0);
    const p = custoUnicoDoCatalogo(salvo, cat, cats);
    // variação com custo lançado só no catálogo (portal): entra no cadastro com esse valor
    const extra = num(p.custoExtra), ids = new Set((p.anuncios || []).map(a => String(a.id)));
    for (const [k, v] of Object.entries(cat)) {
      const i = k.lastIndexOf('#');
      if (i <= 0 || k.startsWith('pv:') || !ids.has(k.slice(0, i)) || k in p.custosVariacao) continue;
      if (num(v) - extra > 0) p.custosVariacao[k] = Math.round((num(v) - extra) * 100) / 100;
    }
    return p;
  }

  // ── Planilha ──
  // Planilha de custo: uma linha por produto (com a CONTA de cada anúncio — cliente com várias lojas
  // tem o mesmo SKU em contas diferentes) e, logo abaixo, uma linha por VARIAÇÃO (custo próprio; vazio =
  // usa o do produto). As colunas "anuncio" e "codigo da variacao" fazem a importação casar sem dúvida.
  // so: 'comvenda' → só os produtos sem custo que venderam nos últimos 90 dias (mais vendidos primeiro)
  async function exportarCsv(so) {
    if (so==='comvenda' && (st.erro || st.conferindoVar)) { GLR.avisar('Conferência incompleta. Aguarde ou atualize os anúncios.', 'info'); return; }
    if (st.carregando) { GLR.avisar('Espere os anúncios do cliente terminarem de carregar.', 'info'); return; }
    if (so === 'comvenda' && !st.vendas90) { GLR.avisar('Espere terminar de ler as vendas dos últimos 90 dias e tente de novo.', 'info'); return; }
    const filtrar = rs => so === 'comvenda' ? rs.filter(F.comvenda).sort((a, b) => vendidosDaLinha(b) - vendidosDaLinha(a)) : rs;
    const rowsAntes = filtrar(montarLinhas(so==='comvenda'));
    if (so === 'comvenda' && !rowsAntes.length) { GLR.avisar('Nenhum produto sem custo com venda nos últimos 90 dias.', 'info'); return; }
    const pend = rowsAntes.filter(r => variacoesDaLinha(r).pendentes);
    if (pend.length) {
      GLR.avisar(`Lendo as variações de ${pend.length} produto(s) da Shopee antes de exportar…`, 'info');
      for (const r of pend) { try { await carregarVariacoesShopee(r); } catch (e) {} }
    }
    const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const d = v => num(v) > 0 ? num(v).toFixed(2).replace('.', ',') : '';
    const nomeMkt = m => m === 'ml' ? 'Mercado Livre' : m === 'shopee' ? 'Shopee' : m === 'tiktok' ? 'TikTok Shop' : (MKT[m]?.sigla || m);
    const linhas = [['tipo', 'conta', 'marketplace', 'sku', 'titulo', 'variacao', 'anuncio', 'codigo da variacao', 'custo', 'custo extra', 'vendidos 90 dias'].join(';')];
    for (const r of filtrar(montarLinhas(so==='comvenda'))) {
      const ans = r.anuncios || [];
      const contas = [...new Set(ans.map(a => a.contaNome || a.conta).filter(Boolean))].join(' + ');
      const mkts = [...new Set(ans.map(a => nomeMkt(a.mkt)))].join(' + ');
      linhas.push(['produto', q(contas), q(mkts), q(r.sku), q(r.nome), '', q(ans.map(a => `${a.mkt}:${a.id}`).join(' ')), '', d(r.custo), d(r.custoExtra), st.vendas90 ? vendidosDaLinha(r) : ''].join(';'));
      for (const v of variacoesDaLinha(r).lista)
        linhas.push(['variacao', q(v.a.contaNome || v.a.conta), q(nomeMkt(v.a.mkt)), q(v.sku || r.sku), q(r.nome), q(v.nome || 'Variação sem nome'), q(`${v.a.mkt}:${v.a.id}`), q(v.chave), d(r.custosVariacao?.[v.chave]), '', ''].join(';'));
    }
    const blob = new Blob(['\ufeff' + linhas.join('\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
    a.download = `produtos_${so === 'comvenda' ? 'sem_custo_com_venda_' : ''}${(GLR.clientes.find(c => String(c.id) === String(st.cliente))?.nome || st.cliente).replace(/\s+/g, '_')}.csv`; a.click();
  }
  // Importar planilha (.xlsx ou .csv): casa cada linha com um produto e mostra a
  // pré-visualização; só grava o custo das linhas marcadas, depois do "Aplicar".
  // Linha sem correspondência, ambígua ou em conflito fica de fora (sem custo).
  async function importarPlanilha(arquivo) {
    const CP = window.GLRCustoPlanilha;
    if (!CP) { GLR.avisar('Recarregue a página para importar a planilha.', 'info'); return; }
    if (st.carregando) { GLR.avisar('Espere os anúncios do cliente terminarem de carregar e importe de novo.', 'info'); return; }
    let linhas;
    try {
      linhas = /\.xlsx$/i.test(arquivo.name) ? await CP.lerXlsx(await arquivo.arrayBuffer()) : CP.lerCsv(await arquivo.text());
    } catch (e) { GLR.avisar('Não consegui ler a planilha: ' + e.message + '. Salve como .xlsx ou .csv e tente de novo.', 'erro'); return; }
    const alvos = montarLinhas();
    const res = CP.casar(linhas, alvos);
    if (res.erro) { GLR.avisar(res.erro, 'info'); return; }
    res.linhas.forEach((r, i) => { r.i = i; r.marcado = r.status === 'muda'; });
    st.modal = { tipo: 'importar', arquivo: arquivo.name, res, aba: res.resumo.muda ? 'muda' : 'erro' };
    render();
  }
  // Grava tudo em memória e salva a lista de produtos e o catálogo UMA vez cada.
  // (Antes salvava produto a produto: cada gravação relia e reenviava a lista
  // inteira de produtos e o catálogo ao banco, e a tela travava.)
  function aplicarImportacao() {
    const m = st.modal; if (!m || m.tipo !== 'importar' || m.aplicando) return;
    const sel = m.res.linhas.filter(r => r.status === 'muda' && r.marcado);
    if (!sel.length) { GLR.avisar('Nenhuma linha marcada para atualizar.', 'info'); return; }
    m.aplicando = true;
    const btn = document.getElementById('pr-imp-aplicar'); if (btn) { btn.disabled = true; btn.textContent = 'Aplicando…'; }
    setTimeout(() => { // deixa o botão mostrar "Aplicando…" antes do trabalho
      try {
        const lista = todos(), porId = new Map(lista.map(p => [String(p.id), p]));
        const cat = lerJSON('glr_vendas_custo_catalogo', {});
        const agora = new Date().toISOString();
        let n = 0, catMudou = false;
        for (const r of sel) {
          const idReal = r.alvo.virtual ? st.materializados[r.alvo.id] : r.alvo.id;
          let p = idReal ? porId.get(String(idReal)) : null;
          const ant = p ? clone(p) : null;
          if (!p) { p = materializar(r.alvo); p.id += n; lista.push(p); porId.set(String(p.id), p); if (r.alvo.virtual) st.materializados[r.alvo.id] = p.id; }
          else if (!(custoTotal(ant) > 0) && !r.chaveVar) p.custoExtra = num(r.alvo.custoExtra);
          if (r.chaveVar) { p.custosVariacao = { ...(p.custosVariacao || {}), [r.chaveVar]: r.custo }; } // custo só desta variação
          else {
            p.custo = r.custo;
            if (r.extra != null && !isNaN(r.extra)) p.custoExtra = r.extra;
          }
          p.atualizadoEm = agora;
          if (sincronizarCatalogo(p, ant, cat)) catMudou = true;
          n++;
        }
        salvarTodos(lista);
        if (catMudou) localStorage.setItem('glr_vendas_custo_catalogo', JSON.stringify(cat));
        const pend = m.res.resumo.erro;
        st.modal = null; render();
        GLR.avisar(`Custo atualizado em ${n} produto(s).${pend ? ` ${pend} linha(s) ficaram sem custo para lançar à mão.` : ''}`, 'sucesso');
      } catch (e) {
        m.aplicando = false; render();
        GLR.avisar('Não consegui aplicar os custos: ' + e.message, 'erro');
      }
    }, 30);
  }
  function exportarPendencias() {
    const m = st.modal; if (!m) return;
    const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const linhas = [['linha', 'sku', 'titulo', 'custo', 'motivo'].join(';')];
    for (const r of m.res.linhas.filter(r => r.status === 'erro')) linhas.push([r.linha, q(r.sku), q(r.titulo), isNaN(r.custo) ? '' : String(r.custo).replace('.', ','), q(r.motivo)].join(';'));
    const blob = new Blob(['\ufeff' + linhas.join('\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'custos_pendentes.csv'; a.click();
  }

  // ── Telas ──
  // ── Custo a partir de uma data (js/custo-historico.js) ──
  // As vendas antes da data continuam com o custo anterior; o custo sem data (campo da tabela) vale para todas.
  const HIST_CUSTO = 'glr_vendas_custo_historico';
  const Hist = () => window.GLRCustoHist;
  const diaBR = d => d ? d.split('-').reverse().join('/') : '';
  // Chaves que a mudança datada cobre: as do produto (todos os anúncios) ou a da variação
  function chavesCustoData(r, v) {
    if (v) return [portal ? custoChave(v.a) + '#' + v.id : v.chave];
    return (r.anuncios || []).flatMap(a => portal ? [custoChave(a)] : chavesCatalogo(a));
  }
  function historicoDe(r, v) {
    const hist = lerJSON(HIST_CUSTO, {});
    for (const k of chavesCustoData(r, v)) if (Array.isArray(hist[k]) && hist[k].length) return hist[k];
    return null;
  }
  // "desde 15/12: R$ 226 · antes: R$ 200" (as duas últimas faixas)
  function notaHistorico(r, v) {
    const l = historicoDe(r, v); if (!l) return '';
    const ult = l.slice(-2).reverse().map(([d, val]) => `${d ? 'desde ' + diaBR(d) : 'antes'}: ${num(val) > 0 ? R$(val) : 'sem custo'}`);
    return `<div class="pr-nota pr-hist" title="Custo por data: cada venda usa o custo do dia em que foi feita">${h(ult.join(' · '))}</div>`;
  }
  const botaoCustoData = (idx, pos) => `<button type="button" class="pr-data-btn" title="Mudar o custo a partir de uma data (as vendas de antes mantêm o custo anterior)" onclick="window._prCustoData(${idx},${pos})">📅 a partir de uma data</button>`;
  function renderCustoData(m) {
    const r = linha(m.idx); if (!r) return '';
    const v = m.pos >= 0 ? variacoesDaLinha(r).lista[m.pos] : null;
    const l = historicoDe(r, v) || [];
    const extra = !portal && num(r.custoExtra) > 0 ? num(r.custoExtra) : 0;
    return `<div class="pr-fundo" onclick="if(event.target===this)window._prFechar()"><div class="pr-modal">
      <div class="pr-modal-t">Custo a partir de uma data</div>
      <div class="pr-mut">${h(r.nome)}${v ? ' · ' + h(v.nome || v.sku || 'variação') : ''}</div>
      <div class="pr-campos">
        <label>${portal ? 'Novo custo (R$)' : 'Novo custo do produto (R$)'}<input id="pr-cd-valor" inputmode="decimal" placeholder="0,00" value="${h(m.valor || '')}"></label>
        <label>A partir de<input id="pr-cd-dia" type="date" value="${h(m.dia || Hist().dia(Date.now()))}" max="${h(Hist().dia(Date.now() + 365 * 864e5))}"></label>
      </div>
      ${extra ? `<div class="pr-mut">O custo extra de ${R$(extra)} continua somado.</div>` : ''}
      <div class="pr-mut">As vendas antes dessa data continuam com o custo anterior. Para mudar o custo de todas as vendas, use o campo de custo da tabela.</div>
      ${l.length ? `<div class="pr-mut"><b>Custo por data</b><br>${l.map(([d, val]) => `${d ? 'desde ' + diaBR(d) : 'antes'}: ${num(val) > 0 ? R$(val) : 'sem custo'}`).map(h).join('<br>')}</div>` : ''}
      ${m.erro ? `<div class="pr-mut" style="color:var(--red)">${h(m.erro)}</div>` : ''}
      <div class="pr-modal-b"><button class="btn btn-secondary" onclick="window._prFechar()">Cancelar</button><button class="btn btn-primary" ${m.salvando ? 'disabled' : ''} onclick="window._prSalvarCustoData()">${m.salvando ? 'Salvando…' : 'Salvar'}</button></div>
    </div></div>`;
  }

  function renderModal() {
    const m = st.modal; if (!m) return '';
    if (m.tipo === 'custoData') return renderCustoData(m);
    if (m.tipo === 'editar') {
      const p = m.prod;
      return `<div class="pr-fundo" onclick="if(event.target===this)window._prFechar()"><div class="pr-modal">
        <div class="pr-modal-t">${m.novo ? 'Novo produto' : 'Editar produto'}</div>
        <div class="pr-campos">
          <label>SKU interno<input id="pr-sku" value="${h(p.sku)}" placeholder="ex.: JC-002"></label>
          <label class="pr-larga">Título<input id="pr-nome" value="${h(p.nome)}" placeholder="Nome do produto"></label>
          <label>Custo do produto (R$)<input id="pr-custo" inputmode="decimal" value="${dec(p.custo)}" placeholder="0,00"></label>
          <label>Custo extra (R$)<input id="pr-extra" inputmode="decimal" value="${dec(p.custoExtra)}" placeholder="embalagem, etiqueta…"></label>
          <label class="pr-larga">Foto (link)<input id="pr-img" value="${h(p.imagem)}" placeholder="https://…"></label>
        </div>
        <div class="pr-mut">O custo + custo extra vale para todos os anúncios associados (Vendas, Financeiro, DRE, Promoções e portal).</div>
        <div class="pr-modal-b"><button class="btn btn-secondary" onclick="window._prFechar()">Cancelar</button><button class="btn btn-primary" onclick="window._prSalvarEdicao()">Salvar</button></div>
      </div></div>`;
    }
    if (m.tipo === 'importar') return renderImportar(m);
    // associar
    const p = m.prod, assoc = mapaAssociados(), sel = new Set(m.sel);
    const q = (m.q || '').toLowerCase();
    const livres = st.anuncios.filter(a => !sel.has(chaveAnuncio(a)) && (!assoc.has(chaveAnuncio(a)) || assoc.get(chaveAnuncio(a)).id === p.id))
      .filter(a => !q || `${a.nome} ${a.sku} ${a.id}`.toLowerCase().includes(q))
      .sort((a, b) => (normSku(b.sku) === normSku(p.sku)) - (normSku(a.sku) === normSku(p.sku)));
    const dosSel = m.sel.map(k => st.anuncios.find(a => chaveAnuncio(a) === k) || p.anuncios.find(a => chaveAnuncio(a) === k)).filter(Boolean);
    const card = (a, acao) => `<div class="pr-an"><img src="${h(a.imagem)}" alt="" loading="lazy"><div><div class="pr-an-n">${h(a.nome)}</div>
      <div class="pr-mut"><span class="pr-mkt" style="--c:${MKT[a.mkt].cor}">${MKT[a.mkt].sigla}</span> ${h(a.contaNome || '')} · ${h(a.id)}${a.sku ? ` · SKU ${h(a.sku)}` : ''}</div></div>${acao}</div>`;
    return `<div class="pr-fundo" onclick="if(event.target===this)window._prFechar()"><div class="pr-modal pr-modal-g">
      <div class="pr-modal-t">Associar anúncios</div>
      <div class="pr-prod">${p.imagem ? `<img src="${h(p.imagem)}" alt="">` : ''}<div><b>${h(p.nome)}</b><div class="pr-mut">SKU interno: ${h(p.sku || '—')}</div></div></div>
      <div class="pr-assoc">
        <div><div class="pr-col-t">Anúncios não associados ${st.carregando ? '⏳' : `(${livres.length})`}</div>
          <input class="pr-busca" placeholder="Pesquisar por título, SKU ou código…" value="${h(m.q || '')}" oninput="window._prBuscaAssoc(this.value)">
          <div class="pr-lista">${livres.slice(0, 200).map(a => card(a, `<button class="btn btn-sm btn-secondary" onclick="window._prMarcar('${chaveAnuncio(a)}')">Associar</button>`)).join('') || `<div class="pr-mut" style="padding:16px">${st.anuncios.length ? 'Nada encontrado.' : 'Nenhum anúncio carregado — confira as contas vinculadas ao cliente.'}</div>`}</div></div>
        <div><div class="pr-col-t">Anúncios associados (${dosSel.length})</div>
          <div class="pr-lista">${dosSel.map(a => card(a, `<button class="btn btn-sm pr-des" onclick="window._prDesmarcar('${chaveAnuncio(a)}')">Desassociar</button>`)).join('') || '<div class="pr-mut" style="padding:16px">Nenhum anúncio associado.</div>'}</div></div>
      </div>
      <div class="pr-modal-b"><button class="btn btn-secondary" onclick="window._prFechar()">Fechar</button><button class="btn btn-primary" onclick="window._prConfirmarAssoc()">Confirmar</button></div>
    </div></div>`;
  }

  function renderImportar(m) {
    const { res } = m, rs = res.resumo;
    const nMarc = res.linhas.filter(r => r.status === 'muda' && r.marcado).length;
    const aba = (k, t, n) => `<button class="pr-chip ${m.aba === k ? 'on' : ''}" onclick="window._prImpAba('${k}')">${t} <b>${n}</b></button>`;
    const lista = res.linhas.filter(r => m.aba === 'iguais' ? (r.status === 'igual' || r.status === 'repetida') : r.status === m.aba);
    const varNome = r => { if (!r.chaveVar || !r.alvo) return ''; const v = variacoesDaLinha(r.alvo).lista.find(x => x.chave === r.chaveVar); return v ? (v.nome || 'variação') : `variação ${r.chaveVar.split('#')[1] || ''}`; };
    const contaDe = r => { if (!r.alvo) return ''; const ans = r.chaveVar ? (r.alvo.anuncios || []).filter(a => String(a.id) === r.chaveVar.split('#')[0]) : (r.alvo.anuncios || []); return [...new Set(ans.map(a => a.contaNome || a.conta).filter(Boolean))].join(' + '); };
    const cabProd = r => r.alvo ? `${h(r.alvo.nome)}${r.chaveVar ? `<div><span class="pr-mut">↳</span> <b>${h(varNome(r))}</b></div>` : ''}<div class="pr-mut">${h(r.alvo.sku ? 'SKU ' + r.alvo.sku : 'anúncio sem SKU')}${contaDe(r) ? ' · ' + h(contaDe(r)) : ''}${r.alvo.virtual ? '' : ' · cadastrado'}</div>` : '';
    let tab;
    if (m.aba === 'erro') {
      tab = `<table class="pr-tab"><thead><tr><th>Linha</th><th>SKU na planilha</th><th>Título na planilha</th><th class="pr-n">Custo</th><th>Por que ficou de fora</th></tr></thead><tbody>${lista.map(r => `<tr>
        <td>${r.linha}</td><td class="pr-sku pr-imp-sku">${h(r.sku || '—')}</td><td style="min-width:220px">${h(r.titulo)}</td><td class="pr-n">${isNaN(r.custo) ? '—' : R$(r.custo)}</td>
        <td style="color:var(--red)">${h(r.motivo)}${r.opcoes ? `<div class="pr-mut">${r.opcoes.slice(0, 4).map(h).join(' · ')}</div>` : ''}</td></tr>`).join('')}</tbody></table>`;
    } else {
      const editavel = m.aba === 'muda';
      tab = `<table class="pr-tab"><thead><tr>${editavel ? `<th><input type="checkbox" ${nMarc === rs.muda ? 'checked' : ''} onchange="window._prImpTodos(this.checked)"></th>` : ''}<th>Linha</th><th>SKU na planilha</th><th>Produto no sistema</th><th>Casou por</th><th class="pr-n">Custo atual</th><th class="pr-n">Custo novo</th></tr></thead><tbody>${lista.map(r => `<tr>
        ${editavel ? `<td><input type="checkbox" ${r.marcado ? 'checked' : ''} onchange="window._prImpMarcar(${r.i}, this.checked)"></td>` : ''}
        <td>${r.linha}</td><td class="pr-sku pr-imp-sku">${h(r.sku || '—')}</td><td class="pr-tit">${cabProd(r)}</td>
        <td>${r.via === 'titulo' ? '<span style="color:var(--yellow)">título</span>' : r.via === 'anuncio' ? (r.chaveVar ? 'variação' : 'anúncio') : 'SKU'}</td>
        <td class="pr-n">${r.custoAntigo > 0 ? R$(r.custoAntigo) : '<span class="pr-sem">sem custo</span>'}</td>
        <td class="pr-n"><b>${R$(r.custo)}</b>${r.status === 'repetida' ? `<div class="pr-nota">${h(r.motivo)}</div>` : ''}</td></tr>`).join('')}</tbody></table>`;
    }
    return `<div class="pr-fundo"><div class="pr-modal pr-modal-g">
      <div class="pr-modal-t">Atualizar custo pela planilha</div>
      <div class="pr-mut" style="margin-bottom:10px">${h(m.arquivo)} · ${rs.total} linha(s). Nada foi gravado ainda. Confira e clique em <b>Aplicar</b>. As linhas com erro ficam sem custo, para lançar à mão.${rs.peloTitulo ? ` <span style="color:var(--yellow)">${rs.peloTitulo} casaram só pelo título: confira antes.</span>` : ''}</div>
      <div class="pr-info">
        ${st.erroCadastro?`<span role="alert">${h(st.erroCadastro)}</span>`:''}${aba('muda', 'Vão mudar', rs.muda)}${aba('erro', 'Com erro', rs.erro)}${aba('iguais', 'Já iguais', rs.igual + rs.repetida)}</div>
      <div style="max-height:52vh;overflow:auto;border:1px solid var(--border);border-radius:10px">${lista.length ? tab : '<div class="pr-mut" style="padding:20px;text-align:center">Nenhuma linha aqui.</div>'}</div>
      <div class="pr-modal-b">${rs.erro ? '<button class="btn btn-secondary" onclick="window._prImpPendencias()">Baixar linhas com erro</button>' : ''}<span style="flex:1"></span>
        <button class="btn btn-secondary" onclick="window._prFechar()">Cancelar</button>
        <button class="btn btn-primary" id="pr-imp-aplicar" onclick="window._prImpAplicar()">Aplicar em <span id="pr-imp-n">${nMarc}</span> produto(s)</button></div>
    </div></div>`;
  }

  // unidades vendidas em 90 dias pelos anúncios da linha (pelo id; Shopee também pelo título)
  function vendidosDaLinha(r, apenasSemCusto=false) {
    {
      if(apenasSemCusto&&r.custoBasePortal)return 0;
      const chaves=new Set((r.anuncios||[]).map(chaveVendaPortal));
      return [...chaves].reduce((s,k)=>{
        const total=st.vendas90?.get(k)||0;
        if(!apenasSemCusto)return s+total;
        if(r.custosPorLoja?.get(k)>0)return s;
        const a=r.anuncios.find(x=>chaveVendaPortal(x)===k);
        const detalhes=st.vendasVariacoesPortal?.get(k);
        if(!a || !detalhes?.length)return s+total;
        // Venda sem o código da variação: Vendas/Financeiro usam a média das variações do anúncio,
        // então só falta custo se alguma variação conhecida dele estiver sem custo (Puff Bouclé, 17/12)
        let todas;
        const todasComCusto=()=>{
          // só com a lista de variações já lida (antes disso a venda pode ser de uma variação ainda desconhecida)
          if(todas===undefined){const {lista,pendentes}=variacoesDaLinha(r),conhecidas=lista.filter(x=>chaveVendaPortal(x.a)===k);
            todas=!pendentes&&conhecidas.length>0&&conhecidas.every(x=>custoVariacaoPortal(r,x.a,x.id)>0);}
          return todas;
        };
        return s+detalhes.reduce((n,v)=>{
          const id=resolverVariacaoVendida(a,v);
          return n+((id?custoVariacaoPortal(r,a,id)>0:todasComCusto())?0:Number(v.unidades)||0);
        },0);
      },0);
    }
  }
  const F = { todos: () => true, semcusto: r => !temCusto(r), comcusto: temCusto, semanuncio: r => !r.anuncios.length,
    semvinculo: r => r.virtual && vendidosDaLinha(r)>0, comvenda: r => vendidosDaLinha(r,true)>0, semvenda: r => !temCusto(r) && !vendidosDaLinha(r) };
  function renderChips() {
    const rows = st.rows;
    const chip = (k, t, n) => `<button class="pr-chip ${st.filtro === k ? 'on' : ''}" onclick="window._prFiltro('${k}')">${t} <b>${n}</b></button>`;
    if (portal && !st.prodsPortal) return chip('todos', 'Todos', rows.length) + '<span class="pr-mut" role="status">Conferindo custos…</span>';
    const semAn = rows.filter(F.semanuncio).length;
    const variacoesPendentes = !portal && rows.some(r => !(r.custo + r.custoExtra > 0) && Object.values(r.custosVariacao || {}).some(v => num(v) > 0) && (alvosVariacao(r).length || (r.anuncios || []).some(a => st.porChave?.get(chaveAnuncio(a))?.varErro)));
    const conferencia=st.vendas90 ? montarLinhas(true).filter(r=>!st.conta || r.anuncios.some(a=>contaDe(a)===st.conta)) : [];
    const nCV = !st.erroCadastro && !st.erroVendasPortal && st.vendas90 && (!portal || st.prodsPortal) && !st.carregando && !st.conferindoVar && !st.erro && !variacoesPendentes ? conferencia.filter(F.comvenda).length : null;
    return chip('todos', 'Todos', rows.length)
      + (st.vendas90 || portal || st.carregando ? `<button class="pr-chip pr-chip-pri ${st.filtro === 'comvenda' ? 'on' : ''}" onclick="window._prFiltro('comvenda')" title="Sem custo e com venda nos últimos 90 dias — os que mais vendem primeiro">Sem custo com venda ${nCV===null?((st.erro||st.erroCadastro||st.erroVendasPortal)?'· consulta incompleta':'<span role="status">· conferindo…</span>'):`<b>${nCV}</b>`}</button>` : '')
      + (nCV!==null ? chip('semvinculo','Sem associação com venda',conferencia.filter(F.semvinculo).length) : '')
      + chip('semcusto', 'Sem custo', rows.filter(F.semcusto).length) + chip('comcusto', 'Com custo', rows.filter(F.comcusto).length) + (semAn ? chip('semanuncio', 'Sem anúncio', semAn) : '');
  }
  const rascunhosCusto = new Map(), custosEnviando = new Set();
  const chaveRascunho = (id, variacao) => JSON.stringify([id,variacao||'']);
  function valorCustoDigitado(texto){
    const t=String(texto??'').trim();
    if(!/^(?:\d+(?:[,.]\d{1,2})?|\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?)$/.test(t))return 0;
    const v=num(t);
    return Number.isFinite(v)&&v>=0.01&&v<=1e6?v:0;
  }
  function campoConfirmarCusto(r,variacao,valor,placeholder){
    if (portal && !st.prodsPortal) return '<span class="pr-mut">—</span>';
    const v=variacao?.chave||'', k=chaveRascunho(r.id,v);
    const rascunho=rascunhosCusto.get(k), salvando=custosEnviando.has(k);
    return `<div class="pr-confirma-custo" data-produto="${h(r.id)}" data-variacao="${h(v)}">
      <input class="pr-in ${valor>0?'':'vazio'}" inputmode="decimal" aria-label="${v?'Custo da variação':'Preço de custo'}"
        placeholder="${h(placeholder)}" value="${h(rascunho??dec(valor))}" ${salvando?'disabled':''} oninput="window._prRascunhoCusto(this)" onkeydown="if(event.key==='Enter')event.preventDefault()">
      <button type="button" class="btn btn-secondary btn-sm" ${salvando||!valorCustoDigitado(rascunho)?'disabled':''}
        onclick="window._prConfirmarCusto(this)">${salvando?'Salvando…':'Confirmar custo'}</button>
    </div>`;
  }
  function celulaCusto(r, campo, i) {
    const v = r[campo];
    if(portal && !podeEditarCustoPortal(r))return `<span>${v?R$(v):'—'}</span><div class="pr-nota">Vincule um anúncio para editar</div>`;
    // Portal: o custo da variação está no catálogo (a chave da variação no portal é outra), não no cadastro
    const custoVar = v => portal ? custoVariacaoPortal(r, v.a, v.id) : num(r.custosVariacao?.[v.chave]);
    const temVar = campo === 'custo' && !(num(r.custo) > 0) && (Object.values(r.custosVariacao || {}).some(x => num(x) > 0) || (portal && variacoesDaLinha(r).lista.some(v => custoVar(v) > 0)));
    const soVar = temVar && temCusto(r); // todas as variações com custo: o pai não precisa
    const faltam = temVar && !soVar ? (() => { const { lista } = variacoesDaLinha(r); return lista.filter(v => !(custoVar(v) > 0)).length; })() : 0;
    if(portal)return campoConfirmarCusto(r,null,v,soVar?'por variação':faltam?`faltam ${faltam} var.`:'sem custo')+notaHistorico(r,null)+botaoCustoData(st.rows.indexOf(r),-1);
    if(campo==='custo')return celulaCustoInterna(r,campo,i,v,soVar,faltam)+notaHistorico(r,null)+botaoCustoData(st.rows.indexOf(r),-1);
    return celulaCustoInterna(r,campo,i,v,soVar,faltam);
  }
  function celulaCustoInterna(r,campo,i,v,soVar,faltam){
    return `<input class="pr-in ${campo === 'custo' && !temCusto(r) ? 'vazio' : ''}" id="pr-${campo}-${i}" inputmode="decimal" placeholder="${campo === 'custo' ? (soVar ? 'por variação' : faltam ? `faltam ${faltam} var.` : 'sem custo') : '0,00'}" title="${soVar ? 'O custo está nas variações — não precisa preencher o do produto' : faltam ? `${faltam} variação(ões) sem custo: preencha nelas ou coloque o custo do produto (vale para as que faltam)` : ''}" value="${dec(v)}"
      onchange="window._prCusto(${st.rows.indexOf(r)},'${campo}',this)" onkeydown="if(event.key==='Enter')this.blur()">`;
  }

  // ── Variações: lista por linha, a partir dos anúncios carregados agora ──
  function custoVariacaoPortal(r,a,id) {
    const cat=st.catalogoPortal||{};
    return num(cat[a.id+'#'+id]) || num(cat[custoChave(a)+'#'+id]) || num(r.custosVariacao?.[a.id+'#'+id]);
  }
  function resolverVariacaoVendida(a,v){
    if(a.mkt==='magalu')return SKU_MAGALU.test(String(v.id||''))?String(v.id):'';
    if(/^[0-9]{1,30}$/.test(String(v.id||'')))return String(v.id);
    // Pedido sem o código da variação (pedidos antigos da Shopee, ML e TikTok): acha pelo SKU vendido,
    // primeiro nas variações do anúncio e, se ainda não foram lidas, nas outras vendas do mesmo anúncio
    // que vieram com código. Sem isso a venda contava como "sem custo" mesmo com todas as variações custeadas.
    const sku=String(v.sku||'').trim();
    if(a.mkt==='amazon'||!sku)return '';
    const unico=ids=>{const u=[...new Set(ids)];return u.length===1?u[0]:'';};
    const vivo=st.porChave?.get(chaveAnuncio(a))||a;
    const pelaLista=unico((vivo.variacoes||[]).filter(x=>String(x.sku||'').trim()===sku).map(x=>String(x.id)));
    if(pelaLista)return pelaLista;
    return unico((st.vendasVariacoesPortal?.get(chaveVendaPortal(a))||[])
      .filter(x=>/^[0-9]{1,30}$/.test(String(x.id||''))&&String(x.sku||'').trim()===sku).map(x=>String(x.id)));
  }
  function qtdVariacao(a,id){
    return (st.vendasVariacoesPortal?.get(chaveVendaPortal(a))||[]).reduce((n,v)=>n+(resolverVariacaoVendida(a,v)===String(id)?Number(v.unidades)||0:0),0);
  }
  const varAbertas = r => st.abertos.has(r.id) || (st.filtro==='comvenda'&&vendidosDaLinha(r,true)>0&&!st.varFechadas?.has(r.id));
  function variacoesDaLinha(r) {
    const vivos = st.porChave || new Map(), lista = [], erros = [];
    let pendentes = 0;
    for (const a0 of r.anuncios || []) {
      const a = vivos.get(chaveAnuncio(a0)) || a0;
      const vars=new Map((a.variacoes||[]).map(v=>[String(v.id),v]));
      for(const hist of st.vendasVariacoesPortal?.get(chaveVendaPortal(a))||[]){
        const id=resolverVariacaoVendida(a,hist);
        if(id&&!vars.has(id))vars.set(id,{id,sku:hist.sku,nome:hist.nome||'Variação '+id});
      }
      for (const v of vars.values()) lista.push({ ...v, a, chave: portal ? custoChave(a)+'#'+v.id : `${a.id}#${v.id}` });
      if (!a.variacoes?.length && a.temVariacao && !a.varErro) pendentes++;
      if (a.varErro) erros.push(a.varErro);
    }
    return { lista, pendentes, erros };
  }
  function botaoVariacoes(r, idx) {
    const { lista, pendentes, erros } = variacoesDaLinha(r);
    if (!lista.length && !pendentes && !erros.length) return '';
    const aberto = varAbertas(r);
    const comCusto = lista.filter(v => custoVariacaoPortal(r,v.a,v.id) > 0).length;
    const txt = lista.length ? `${lista.length} variaç${lista.length === 1 ? 'ão' : 'ões'}${comCusto ? ` · ${comCusto} com custo` : ''}${pendentes ? ' +' : ''}` : 'ver variações';
    return `<button class="pr-var-btn" onclick="window._prVar(${idx})">${aberto ? '▾' : '▸'} ${txt}</button>`;
  }
  function linhasVariacoes(r, idx, multiConta) {
    if (!varAbertas(r)) return '';
    const { lista, pendentes, erros } = variacoesDaLinha(r);
    if(!lista.length&&!pendentes&&!erros.length&&!st.abertos.has(r.id))return '';
    const cols = portal?6:8;
    const aviso = t => `<tr class="pr-var"><td></td><td colspan="${cols - 1}" class="pr-mut">${t}</td></tr>`;
    if (st.carregandoVar === r.id) return aviso('⏳ Lendo as variações na Shopee…');
    const base = r.custo + r.custoExtra;
    // "Sem custo com venda": mostra só as variações vendidas que faltam custo. Se nenhuma falta
    // (a venda veio sem dizer a variação), mostra todas, para a lista nunca abrir vazia.
    const faltando = st.filtro==='comvenda'
      ? lista.filter(v=>qtdVariacao(v.a,v.id)>0&&!(custoVariacaoPortal(r,v.a,v.id)>0)&&!r.custoBasePortal&&!(r.custosPorLoja?.get(chaveVendaPortal(v.a))>0))
      : [];
    const visiveis = faltando.length ? faltando : lista;
    const linhas = visiveis.map(v => {
      const c = portal ? custoVariacaoPortal(r,v.a,v.id) : num(r.custosVariacao?.[v.chave]) || Math.max(0,custoVariacaoPortal(r,v.a,v.id)-r.custoExtra);
      const qtd = qtdVariacao(v.a,v.id);
      const pos = lista.indexOf(v);
      return `<tr class="pr-var"${st.destaque?.var === v.chave && st.destaque.linha === r.id ? ' data-pr-alvo="1"' : ''}>
        <td class="pr-sku">${h(v.sku || '—')}</td><td></td>
        <td class="pr-tit"><span class="pr-mut">↳</span> ${h(v.nome || 'Variação sem nome')}${qtd?` <span class="pr-mut">· vendeu ${qtd} un.</span>`:''}<div class="pr-nota">${MKT[v.a.mkt].sigla} ${h(v.a.id)} · var. ${h(v.id)}${multiConta ? ' · ' + h(v.a.contaNome || v.a.conta) : ''}</div></td>
        <td class="pr-n">${portal?campoConfirmarCusto(r,v,c,base>0?'usa custo do produto':'sem custo'):`<input class="pr-in" inputmode="decimal" placeholder="${base > 0 ? '= produto' : 'sem custo'}" value="${dec(c)}"
          title="Vazio = usa o custo do produto" onchange="window._prVarCusto(${idx},${pos},this)" onkeydown="if(event.key==='Enter')this.blur()">`}
          <div class="pr-nota" id="pr-vn-${h(v.chave.replace('#', '-'))}">${c > 0 ? (r.custoExtra > 0 ? `+ extra ${R$(r.custoExtra)}` : 'custo próprio') : base > 0 ? `usa ${R$(base)}` : ''}</div>${notaHistorico(r, v)}${botaoCustoData(idx, pos)}</td>
        <td></td><td></td>${portal?'':'<td></td><td></td>'}</tr>`;
    }).join('');
    return linhas
      + (pendentes ? aviso(st.conferindoVar || st.lendoVariacoes ? '⏳ Lendo as variações na Shopee…' : `<a href="#" onclick="window._prVarCarregar(${idx});return false;">Ler as variações de ${pendentes} anúncio(s) da Shopee</a>`) : '')
      + (erros.length ? aviso(`<span style="color:var(--yellow)">⚠ ${h(erros[0])}. A lista ficou incompleta; o custo do produto segue valendo.</span>
        <button type="button" class="pr-var-btn" onclick="window._prVarCarregar(${idx}, true)">Tentar novamente</button>`) : '')
      + (!lista.length && !pendentes && !erros.length ? aviso('O marketplace não devolveu variações para este anúncio.') : '');
  }
  // Variações já lidas ficam guardadas (memória da aba + chave compacta própria): recarregar a tela não
  // apaga a lista nem obriga a ler tudo de novo na Shopee. "Atualizar anúncios" lê de novo.
  const VAR_MEM = portal ? new Map() : (window._glrVarMem || (window._glrVarMem = new Map()));
  const VAR_LS = 'glr_prod_var_v1';
  function lembrarVariacoes(a) {
    if (!a?.variacoes?.length) return;
    VAR_MEM.set(chaveAnuncio(a), a.variacoes);
    try {
      const m = lerJSON(VAR_LS, {}), lim = Date.now() - 7 * 864e5;
      for (const k of Object.keys(m)) if (!(m[k]?.em > lim)) delete m[k];
      m[chaveAnuncio(a)] = { em: Date.now(), v: a.variacoes.map(v => [v.id, v.sku || '', String(v.nome || '').slice(0, 60)]) };
      // Guarda no máximo 400 anúncios (os mais recentes): a lista de todos os anúncios enchia o espaço do
      // navegador e os custos e produtos deixavam de caber (celular, 17/12/2026)
      const ks = Object.keys(m); if (ks.length > 400) ks.sort((x, y) => m[x].em - m[y].em).slice(0, ks.length - 400).forEach(k => delete m[k]);
      localStorage.setItem(VAR_LS, JSON.stringify(m));
    } catch (e) {}
  }
  function aplicarVariacoesGuardadas(lista) {
    const m = lerJSON(VAR_LS, {}), lim = Date.now() - 7 * 864e5;
    for (const a of lista || []) {
      if (a.mkt !== 'shopee' || !a.temVariacao || a.variacoes?.length) continue;
      const k = chaveAnuncio(a);
      const v = VAR_MEM.get(k) || (m[k]?.em > lim ? m[k].v.map(([id, sku, nome]) => ({ id, sku, nome })) : null);
      if (v?.length) { a.variacoes = v; delete a.varErro; VAR_MEM.set(k, v); }
    }
  }
  // Shopee: modelos de cada anúncio com variação (shopee_get_models). Sem dado = sem lista, nunca custo zero.
  const alvosVariacao = r => { const vivos = st.porChave || new Map(); return (r.anuncios || []).map(a => vivos.get(chaveAnuncio(a))).filter(a => a && a.mkt === 'shopee' && a.temVariacao && !a.variacoes && !a.varErro); };
  async function carregarVariacoesShopee(r, silencioso, tentarDeNovo = false) {
    if (!silencioso && st.carregandoVar === r.id) return;
    if (tentarDeNovo) {
      for (const a0 of r.anuncios || []) {
        const a = st.porChave?.get(chaveAnuncio(a0));
        if (a?.mkt === 'shopee' && a.varErro) { delete a.varErro; delete a.variacoes; }
      }
    }
    const minha = geracao;
    const alvos = alvosVariacao(r);
    if (!alvos.length) return;
    if (!silencioso) { st.carregandoVar = r.id; render(); }
    for (const a of alvos) {
      try {
        const resp = await tentar(() => MarketplaceAPI.call('shopee_get_models', { shopId: a.conta, item_id: Number(a.id) }), portal ? 1 : 3);
        if (minha !== geracao || !telaAtual()) return;
        const d = resp?.data?.response || resp?.response || {};
        const tiers = d.tier_variation || [];
        a.variacoes = (d.model || []).filter(m => m && m.model_id && m.model_status !== 'MODEL_DELETED').map(m => ({
          id: String(m.model_id), sku: m.model_sku || '',
          nome: m.model_name || (m.tier_index || []).map((t, j) => tiers[j]?.option_list?.[t]?.option).filter(Boolean).join(' / '),
        }));
        delete a.varErro;
        lembrarVariacoes(a);
        if (!a.variacoes.length) a.varErro = `A Shopee não devolveu as variações do anúncio ${a.id}`;
      } catch (e) { a.varErro = `Não consegui ler as variações do anúncio ${a.id} (${e.message})`; }
    }
    if (minha !== geracao || !telaAtual()) return;
    if (!silencioso) st.carregandoVar = null;
    if (!silencioso && !portal && !st.erro) try { localStorage.setItem(`glr_prod_anuncios_${st.cliente}`, JSON.stringify({ v: 3, em: Date.now(), lista: st.anuncios.filter(a=>!a.semAnuncio) })); } catch (e) {}
    if (!silencioso) render();
  }
  // Produto com custo por variação: sem a lista de variações da Shopee a tela não sabe se TODAS têm custo e
  // devolvia o produto para "sem custo" depois de recarregar (D&V, 01/12/2026). Lê sozinha as variações
  // desses produtos (um anúncio por vez) e redesenha uma vez no fim.
  // Monitor "sem custo com venda": a contagem desta tela (a mesma do botão) vai para glr_sem_custo_venda,
  // que o dashboard lê para avisar quais clientes ainda têm produto vendido sem custo.
  function gravarPendencias() {
    if (portal || !telaAtual() || !st.cliente || !st.vendas90 || st.carregando || st.conferindoVar || st.erro) return false;
    if ((st.rows || []).some(r => !(r.custo + r.custoExtra > 0) && Object.values(r.custosVariacao || {}).some(v => num(v) > 0) && (r.anuncios || []).some(a => st.porChave?.get(chaveAnuncio(a))?.varErro))) return false;
    if ((st.rows || []).some(r => !(r.custo + r.custoExtra > 0) && Object.values(r.custosVariacao || {}).some(v => num(v) > 0) && alvosVariacao(r).length)) return false; // ainda conferindo variações
    const conferidas = montarLinhas(true);
    const pend = conferidas.filter(F.comvenda).map(r => ({ nome: r.nome || r.sku || '', sku: r.sku || '', un: vendidosDaLinha(r,true) })).sort((a, b) => b.un - a.un);
    const mapa = lerJSON('glr_sem_custo_venda', {}), atual = mapa[String(st.cliente)];
    const novo = { versao: 2, semVinculo: conferidas.filter(F.semvinculo).length, n: pend.length, un: pend.reduce((t, x) => t + x.un, 0), top: pend.slice(0, 5), em: new Date().toISOString() };
    if (atual?.versao===2 && atual.semVinculo===novo.semVinculo && JSON.stringify(atual.top)===JSON.stringify(novo.top) && atual.n === novo.n && atual.un === novo.un && Date.now() - new Date(atual.em).getTime() < 3600e3) return true;
    mapa[String(st.cliente)] = novo;
    try { localStorage.setItem('glr_sem_custo_venda', JSON.stringify(mapa)); return true; } catch (e) { return false; }
  }
  // "Conferir todos": abre cliente por cliente e espera a contagem ficar pronta (como abrir na mão)
  async function conferirTodos() {
    if (portal || st.varredura) return;
    const vinc = lerJSON('glr_mc_vinculos', {});
    const lista = [...(GLR.clientes || [])].filter(c => (vinc[String(c.id)] || []).length).sort((a, b) => String(a.nome).localeCompare(String(b.nome)));
    const original = st.cliente;
    const varredura = { i: 0, total: lista.length, nome: '', parar: false, concluidos: 0, falhas: [] };
    st.varredura = varredura;
    for (const c of lista) {
      if (varredura.parar || !telaAtual()) break;
      varredura.i++; varredura.nome = c.nome;
      // Aguardar as tarefas reais: um catálogo grande pode levar mais de três minutos.
      const carregamento = window._prCliente(String(c.id), true);
      const minha = geracao;
      await carregamento;
      if (varredura.parar || !telaAtual() || minha !== geracao || String(st.cliente) !== String(c.id)) { varredura.parar = true; break; }
      await conferirVariacoesComCusto();
      if (varredura.parar || !telaAtual() || minha !== geracao) { varredura.parar = true; break; }
      if (gravarPendencias()) varredura.concluidos++;
      else varredura.falhas.push(c.nome);
    }
    const parou = varredura.parar || !telaAtual();
    st.varredura = null;
    if (!telaAtual()) return;
    if (original) void window._prCliente(original); else render();
    const resumo = `${varredura.concluidos} de ${lista.length} cliente(s) conferido(s).`;
    GLR.avisar(`${parou ? 'Conferência interrompida.' : 'Conferência finalizada.'} ${resumo}${varredura.falhas.length ? ' Não foi possível concluir: ' + varredura.falhas.join(', ') + '. Atualize os anúncios e tente novamente; o último resultado foi preservado.' : ''}`, parou || varredura.falhas.length ? 'info' : 'sucesso');
  }
  window._prConferirTodos = conferirTodos;
  window._prPararConferir = () => { if (st.varredura) st.varredura.parar = true; };
  // Lê sozinha as variações da Shopee de TODOS os anúncios com variação, em todas as contas do cliente
  // (portal e equipe), sem precisar clicar em "Ler as variações" (pedido 17/12/2026). Primeiro os que
  // mudam a conta de "sem custo" (equipe: custo por variação; portal: venda sem custo) segurando o
  // "conferindo…"; depois o resto, em segundo plano. Cada leitura fica guardada 7 dias (glr_prod_var_v1).
  // Sem isso a venda antiga que veio sem o código da variação contava como sem custo mesmo com todas as
  // variações custeadas (Puff Narciso, Expresso: 17 un. de set/out, anúncio com 10 variações custeadas).
  function conferirVariacoesComCusto() {
    const precisaLerNoPortal = r => !(r.custo + r.custoExtra > 0) && alvosVariacao(r).length > 0 && (st.vendas90 ? vendidosDaLinha(r, true) > 0 : false);
    const precisaLerNaEquipe = r => !(r.custo + r.custoExtra > 0) && Object.values(r.custosVariacao || {}).some(v => num(v) > 0) && alvosVariacao(r).length > 0;
    async function lerVariacoesDe(rows, minha, renderACada) {
      for (let i = 0; i < rows.length; i += 4) {
        if (minha !== geracao || !telaAtual()) return false;
        await Promise.all(rows.slice(i, i + 4).map(r => carregarVariacoesShopee(r, true).catch(() => {})));
        if (renderACada && (i + 4) % renderACada === 0 && minha === geracao && telaAtual()) render();
      }
      return minha === geracao && telaAtual();
    }
    if (st.carregando) return Promise.resolve();
    if (portal && (!st.prodsPortal || !st.vendas90 || st.carregandoVendasPortal)) return Promise.resolve();
    if (st.tarefaVariacoes) return st.tarefaVariacoes;
    const todas = (st.rows || []).filter(r => alvosVariacao(r).length > 0);
    if (!todas.length) return Promise.resolve();
    const primeiro = todas.filter(portal ? precisaLerNoPortal : precisaLerNaEquipe);
    const resto = todas.filter(r => !primeiro.includes(r));
    const cliente = st.cliente, minha = geracao;
    const guardarLista = () => { if (!portal) try { if (!st.erro) localStorage.setItem(`glr_prod_anuncios_${cliente}`, JSON.stringify({ v: 3, em: Date.now(), lista: st.anuncios.filter(a=>!a.semAnuncio) })); } catch (e) {} };
    if (primeiro.length) st.conferindoVar = true;
    st.tarefaVariacoes = (async () => {
      try {
        if (primeiro.length) {
          try { if (!(await lerVariacoesDe(primeiro, minha))) return; guardarLista(); }
          finally { if (minha === geracao) { st.conferindoVar = false; render(); } }
        }
        if (resto.length && minha === geracao && telaAtual()) {
          st.lendoVariacoes = resto.length;
          try { if (await lerVariacoesDe(resto, minha, 40)) guardarLista(); }
          finally { if (minha === geracao) st.lendoVariacoes = 0; }
        }
      } finally {
        if (minha === geracao) { st.tarefaVariacoes = null; if (resto.length && telaAtual()) render(); }
      }
    })();
    return st.tarefaVariacoes;
  }

  // ── NCM (nota fiscal): por anúncio, em glr_ncm_catalogo — equipe grava aqui; portal pelo servidor ──
  const ncmCat = () => portal ? (st.ncmPortal || {}) : lerJSON('glr_ncm_catalogo', {});
  const ncmDe = r => { const c = ncmCat(); for (const a of r.anuncios || []) if (c[String(a.id)]) return c[String(a.id)]; return ''; };
  function celulaNcm(r, i) {
    // portal: NCM só vale para ML e Shopee (as notas da GLR são dessas duas)
    if (portal && !(r.anuncios || []).some(a => a.mkt === 'ml' || a.mkt === 'shopee')) return '<span class="pm-mut" title="O NCM é usado nas notas do Mercado Livre e da Shopee">—</span>';
    const v = ncmDe(r);
    return `<input class="pr-in pr-ncm ${v ? '' : 'vazio'}" id="pr-ncm-${i}" inputmode="numeric" maxlength="10" placeholder="NCM" value="${h(v)}" title="8 dígitos — obrigatório para emitir a nota"
      onchange="window._prNcm(${st.rows.indexOf(r)}, this)" onkeydown="if(event.key==='Enter')this.blur()">`;
  }
  window._prNcm = async (idx, inp) => {
    const r = st.rows[idx]; if (!r) return;
    const n = String(inp.value || '').replace(/\D/g, '');
    if (n && n.length !== 8) { inp.classList.add('erro'); GLR.avisar('O NCM tem 8 dígitos (ex.: 9403.60.00 → 94036000).', 'info'); return; }
    inp.classList.remove('erro', 'ok');
    if (!portal) {
      const c = lerJSON('glr_ncm_catalogo', {});
      for (const a of r.anuncios || []) { if (n) c[String(a.id)] = n; else delete c[String(a.id)]; }
      localStorage.setItem('glr_ncm_catalogo', JSON.stringify(c)); // sincroniza (supabase-init)
    } else {
      inp.disabled = true;
      try {
        const porConta = new Map();
        for (const a of (r.anuncios || []).filter(a => a.mkt === 'ml' || a.mkt === 'shopee')) { const k = `${a.mkt}:${a.conta}`; if (!porConta.has(k)) porConta.set(k, { a, itens: [] }); porConta.get(k).itens.push({ id: a.id, ncm: n }); }
        for (const { a, itens } of porConta.values()) await MarketplaceAPI.call('glr_portal_salvar_ncm', { [a.mkt === 'ml' ? 'meliUserId' : 'shopId']: a.conta, itens });
        st.ncmPortal ||= {};
        st.ncmEditados ||= new Map();
        for (const a of r.anuncios || []) {
          const id = String(a.id);
          st.ncmEditados.set(id, n);
          if (n) st.ncmPortal[id] = n; else delete st.ncmPortal[id];
        }
      } catch (e) { inp.classList.add('erro'); GLR.avisar('Não consegui salvar o NCM: ' + e.message, 'erro'); inp.disabled = false; return; }
      inp.disabled = false;
    }
    inp.value = n; inp.classList.add('ok'); inp.classList.toggle('vazio', !n);
  };

  // ── Atalho vindo de Pedidos: linha (e variação) do pedido em destaque e campo de custo em foco ──
  function resolverFoco(lista) {
    const f = st.foco; if (!f || (portal && !st.prodsPortal)) return false;
    const At = window.GLRAtalhoCusto;
    const r = At && At.acharLinha(lista, f);
    const carregando = st.carregando || st.carregandoVendasPortal || (portal && !st.vendas90 && !st.erroVendasPortal);
    if (!r) {
      if (carregando) return false; // a linha pode chegar com as vendas de 90 dias
      st.foco = null;
      if (f.nome && f.nome !== f.id) {
        st.busca = f.nome; st.pagina = 0;
        setTimeout(() => { render(); GLR.avisar?.('O anúncio deste pedido não apareceu em Produtos; busquei pelo nome do produto.', 'info'); }, 0);
      } else GLR.avisar?.('O anúncio deste pedido não apareceu em Produtos.', 'info');
      return false;
    }
    let v = null;
    if (f.variacao) {
      v = At.acharVariacao(variacoesDaLinha(r).lista, f);
      if (!v && alvosVariacao(r).length && !st.focoVarLida) { // variações da Shopee ainda não lidas: lê e volta aqui
        st.focoVarLida = true; st.abertos.add(r.id);
        setTimeout(() => carregarVariacoesShopee(r), 0);
        return false;
      }
      if (!v && (carregando || st.carregandoVar === r.id || (st.focoVarLida && alvosVariacao(r).length))) return false;
    }
    if (v) st.abertos.add(r.id);
    const idx = lista.indexOf(r); if (idx >= 0) st.pagina = Math.floor(idx / POR_PAGINA);
    st.destaque = { linha: r.id, var: v ? v.chave : null };
    st.foco = null;
    return true;
  }
  function campoDestacadoAtivo(box) {
    const ativo = document.activeElement;
    if (!st.destaque || !ativo || !box.contains(ativo) || !ativo.classList?.contains('pr-in') || ativo.classList.contains('pr-ncm') || !ativo.closest('tr[data-pr-alvo="1"]')) return null;
    return { valor: ativo.value, ini: ativo.selectionStart, fim: ativo.selectionEnd };
  }
  function focarCampoDestacado(box, agora, digitando) {
    if (!agora && !digitando) return;
    const tr = box.querySelector('tr[data-pr-alvo="1"]'); if (!tr) return;
    if (agora) tr.scrollIntoView({ block: 'center' });
    const inp = tr.querySelector('input.pr-in:not(.pr-ncm):not([disabled])'); // campo de custo (nunca o NCM)
    if (!inp) return;
    if (digitando && inp.value !== digitando.valor) { inp.value = digitando.valor; if (portal) window._prRascunhoCusto?.(inp); }
    try { inp.focus({ preventScroll: !agora }); } catch (e) { inp.focus(); }
    if (agora) inp.select();
    else if (digitando?.ini != null) try { inp.setSelectionRange(digitando.ini, digitando.fim); } catch (e) {}
  }

  function render() {
    if (!telaAtual()) return;
    const box = raiz;
    const clientes = [...(GLR.clientes || [])].sort((a, b) => String(a.nome).localeCompare(String(b.nome)));
    const vinc = lerJSON('glr_mc_vinculos', {});
    const selCliente = portal ? '' : `<select class="pr-sel" onchange="window._prCliente(this.value)"><option value="">— Escolha o cliente —</option>${clientes.map(c => `<option value="${c.id}" ${String(c.id) === String(st.cliente) ? 'selected' : ''}>${h(c.nome)}${(vinc[String(c.id)] || []).length ? '' : ' (sem contas)'}</option>`).join('')}</select>`;
    if (!st.cliente) { box.innerHTML = `<div class="card pr-vazio">Escolha o cliente para carregar os produtos dele.${selCliente}</div>`; return; }

    if(portal)st.catalogoPortal = lerJSON('glr_vendas_custo_catalogo',{});
    st.rows = montarLinhas(); st.materializados = {};
    st.porChave = new Map(st.anuncios.map(a => [chaveAnuncio(a), a]));
    const q = st.busca.toLowerCase();
    const multiConta = st.contas.length > 1;
    const chaveConta = a => `${a.mkt}:${a.conta}`;
    if (st.conta && !st.contas.some(c => `${c.mkt}:${c.id}` === st.conta)) st.conta = '';
    const lista = st.rows.filter(F[st.filtro] || F.todos).filter(r => !st.conta || r.anuncios.some(a => chaveConta(a) === st.conta)).filter(r => !q || `${r.sku} ${r.nome} ${r.anuncios.map(a => a.id + ' ' + a.sku).join(' ')}`.toLowerCase().includes(q));
    // Veio de "Vendas com prejuízo" pelo nome do produto: abre as variações da linha encontrada (custo errado pode estar nelas)
    if (st.abrirVar && !st.carregando && st.vendas90) {
      st.abrirVar = false;
      if (lista.length && lista.length <= 3) for (const r of lista) {
        if (!variacoesDaLinha(r).lista.length && !alvosVariacao(r).length) continue;
        st.abertos.add(r.id);
        if (alvosVariacao(r).length) setTimeout(() => carregarVariacoesShopee(r), 0);
      }
    }
    if (st.filtro === 'comvenda') lista.sort((a, b) => vendidosDaLinha(b,true) - vendidosDaLinha(a,true));
    const focarAgora = resolverFoco(lista);
    const pags = Math.max(1, Math.ceil(lista.length / POR_PAGINA)); st.pagina = Math.min(st.pagina, pags - 1);
    const pagina = lista.slice(st.pagina * POR_PAGINA, (st.pagina + 1) * POR_PAGINA);
    const carregandoVazio = st.carregando && !st.anuncios.length;
    const faixaVarredura = st.varredura ? `<div class="pr-varre" role="status">Conferindo os produtos sem custo com venda de todos os clientes: <b>${st.varredura.i} de ${st.varredura.total}</b> · ${h(st.varredura.nome)} <button type="button" class="btn btn-ghost btn-sm" onclick="window._prPararConferir()">Parar</button></div>` : '';
    const digitando = campoDestacadoAtivo(box);
    box.innerHTML = `${faixaVarredura}
      <div class="pr-topo">
        ${selCliente}
        <input class="pr-busca" style="max-width:320px" placeholder="Pesquisar SKU, título ou anúncio…" value="${h(st.busca)}" oninput="window._prBusca(this.value)">
        <span style="flex:1"></span>
        ${portal ? '' : `<button class="btn btn-secondary btn-sm" onclick="document.getElementById('pr-arquivo').click()">Importar planilha</button>
        <button class="btn btn-secondary btn-sm" onclick="window._prExportar()">Exportar</button>
        <button class="btn btn-secondary btn-sm" onclick="window._prExportar('comvenda')" title="Planilha só com os produtos sem custo que venderam nos últimos 90 dias, os que mais vendem primeiro. Preencha o custo e importe de volta.">Exportar sem custo com venda</button>
        ${portal ? '' : `<button class="btn btn-secondary btn-sm" onclick="window._prConferirTodos()" ${st.varredura ? 'disabled' : ''} title="Abre cliente por cliente e atualiza no dashboard quantos produtos venderam e estão sem custo">Conferir todos os clientes</button>`}
        <button class="btn btn-primary btn-sm" onclick="window._prNovo()">+ Novo produto</button>
        <input type="file" id="pr-arquivo" accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" style="display:none" onchange="if(this.files[0])window._prImportar(this.files[0]);this.value=''">`}
      </div>
      <div class="pr-info">
        <span id="pr-chips" style="display:contents">${renderChips()}</span>
        ${portal&&st.filtro==='comvenda'?st.carregandoVendasPortal?'<span class="pr-mut" role="status">Conferindo vendas dos últimos 90 dias…</span>':st.erroVendasPortal?`<span class="pr-mut" role="alert">${h(st.erroVendasPortal)}</span>`:'<span class="pr-mut">Últimos 90 dias</span>':''}
        ${multiConta && !portal ? `<label class="pr-mut" style="display:inline-flex;gap:6px;align-items:center;cursor:pointer" title="Para cliente com empresas diferentes em cada conta: o mesmo SKU tem custo diferente em cada conta"><input type="checkbox" ${porConta() ? 'checked' : ''} onchange="window._prPorConta(this.checked)"> Custo separado por conta</label>` : ''}
        ${multiConta ? `<select class="pr-sel" style="padding:5px 10px;font-size:12px" onchange="window._prConta(this.value)"><option value="">Todas as contas</option>${(sfx => st.contas.map(c => `<option value="${c.mkt}:${h(c.id)}" ${st.conta === `${c.mkt}:${c.id}` ? 'selected' : ''}>${MKT[c.mkt].sigla} · ${h(c.nome)}${h(sfx(c))}</option>`).join(''))(window.glrSufixoIdRepetido ? glrSufixoIdRepetido(st.contas, c => `${c.mkt}:${c.nome}`, c => c.id) : () => '')}</select>` : ''}
        <span class="pr-mut">${portal && carregandoVazio ? '' : st.contas.length || st.carregando ? `${st.anuncios.length} anúncios em ${st.contas.length} conta(s)` : (portal ? 'nenhuma conta encontrada' : '⚠️ nenhuma conta vinculada a este cliente (vincule na Projeção)')}
        ${st.carregando ? (portal ? `<span role="status">${carregandoVazio ? 'Carregando anúncios…' : ' · Atualizando em segundo plano…'}</span>` : ` · ⏳ ${h(st.progresso || 'carregando…')}`) : ` · <a href="#" onclick="window._prRecarregar();return false;">atualizar anúncios</a>`}${st.erro ? ` · <span role="alert" style="color:var(--red)">${h(st.erro)}${portal && st.anuncios.length ? ' · Mostrando a última lista disponível.' : ''}</span>` : ''}</span>
      </div>
      <div class="card" style="padding:0;overflow:hidden"><div style="overflow-x:auto">
        <table class="pr-tab"><thead><tr><th>SKU interno</th><th>Imagem</th><th>Título</th><th class="pr-n">Preço de custo</th>${portal ? '' : '<th class="pr-n">Custo extra</th>'}<th title="Código fiscal do produto (8 dígitos) — obrigatório para emitir a nota fiscal">NCM</th><th>Marketplaces associados</th>${portal ? '' : '<th></th>'}</tr></thead>
        <tbody>${pagina.map((r, i) => {
          // Cliente com várias contas: o selo diz de qual conta é cada anúncio
          const por = new Map(); r.anuncios.forEach(a => { const k = multiConta ? chaveConta(a) : a.mkt; if (!por.has(k)) por.set(k, { a, n: 0 }); por.get(k).n++; });
          const qtdSemCusto = vendidosDaLinha(r,true);
          const nota = r.diverge ? `<div class="pr-nota" style="color:var(--yellow)" title="Custo nos anúncios: ${(r.custosAnuncios || []).map(R$).join(' / ')}">⚠ custo diferente em algum anúncio</div>`
            : r.virtual && r.origem === 'anuncio' && !portal ? '<div class="pr-nota">custo já lançado em Vendas</div>' : '';
          return `<tr data-pr-linha="${h(r.id)}"${st.destaque && !st.destaque.var && st.destaque.linha === r.id ? ' data-pr-alvo="1"' : ''}>
            <td class="pr-sku">${h(r.sku || '—')}${r.virtual && !r.sku ? '<div class="pr-nota">anúncio sem SKU</div>' : ''}</td>
            <td>${r.imagem ? `<img class="pr-img" src="${h(r.imagem)}" alt="" loading="lazy">` : '<span class="pr-img"></span>'}</td>
            <td class="pr-tit">${h(r.nome)}${r.virtual && st.filtro==='comvenda' ? `<div class="pr-nota">Sem associação · ${h(r.anuncios[0].id)}</div>` : ''}${qtdSemCusto && !(r.anuncios || []).every(a => a.semAnuncio) ? `<div class="pr-com-venda">sem custo · vendeu ${qtdSemCusto} un. em 90 dias</div>` : ''}${(r.anuncios || []).length && r.anuncios.every(a => a.soVendas) ? `<div class="pr-com-venda" title="Amazon e Magalu: a lista mostra os produtos que venderam nos últimos 90 dias. O custo lançado aqui vale para essas vendas em Vendas e no Financeiro.">vendeu ${r.anuncios.reduce((t, a) => t + (a.vendidos90 || 0), 0)} un. em 90 dias</div>` : (r.anuncios || []).length && r.anuncios.every(a => a.semAnuncio) ? `<div class="pr-sem-an" title="Vendeu nos últimos 90 dias, mas o anúncio não está mais ativo (pausado, excluído ou com outro título). O custo lançado aqui vale para essas vendas no Financeiro.">sem anúncio ativo · vendeu ${r.anuncios.reduce((t, a) => t + (a.vendidos90 || 0), 0)} un. em 90 dias</div>` : ''}${botaoVariacoes(r, st.rows.indexOf(r))}</td>
            <td class="pr-n">${celulaCusto(r, 'custo', i)}${nota}</td>
            ${portal ? '' : `<td class="pr-n">${celulaCusto(r, 'custoExtra', i)}</td>`}
            <td>${celulaNcm(r, i)}</td>
            <td class="pr-mkts">${por.size ? [...por.values()].map(({ a, n }) => `<span class="pr-mkt" style="--c:${MKT[a.mkt].cor}" title="${MKT[a.mkt].nome}${multiConta ? ' · ' + h(a.contaNome || a.conta) : ''}">${MKT[a.mkt].sigla}${multiConta ? ` · ${h(a.contaNome || a.conta)}` : ''} ${n}</span>`).join('') : '<span class="pr-mut">nenhum</span>'}</td>
            ${portal ? '' : `<td class="pr-acoes"><button title="Associar anúncios" onclick="window._prAssociar(${st.rows.indexOf(r)})">🔗</button><button title="Editar" onclick="window._prEditar(${st.rows.indexOf(r)})">✎</button>${r.virtual ? '' : `<button title="Excluir" onclick="window._prExcluir(${st.rows.indexOf(r)})">🗑</button>`}</td>`}
          </tr>${linhasVariacoes(r, st.rows.indexOf(r), multiConta)}`;
        }).join('') || `<tr><td colspan="7" class="pr-mut" style="padding:28px;text-align:center">${carregandoVazio ? '⏳ Carregando os produtos das contas…' : (portal&&st.erro && !st.rows.length ? 'Não foi possível carregar os anúncios. Tente atualizar.' : st.filtro==='comvenda' ? (st.erro||st.erroCadastro?'Consulta incompleta. Atualize os anúncios.':st.carregandoVendasPortal||st.carregando||st.conferindoVar?'Conferindo vendas…':st.erroVendasPortal?'Consulta indisponível.':'Nenhum produto sem custo com venda encontrado.') : st.rows.length ? 'Nada neste filtro.' : 'Nenhum anúncio ativo encontrado nas contas do cliente.')}</td></tr>`}</tbody></table>
      </div>
      ${pags > 1 ? `<div class="pr-pag"><button ${st.pagina === 0 ? 'disabled' : ''} onclick="window._prPagina(-1)">‹</button><span>${st.pagina + 1} de ${pags}</span><button ${st.pagina >= pags - 1 ? 'disabled' : ''} onclick="window._prPagina(1)">›</button></div>` : ''}
      </div>
      ${renderModal()}`;
    focarCampoDestacado(box, focarAgora, digitando);
    if (!st.conferindoVar) setTimeout(async () => { await conferirVariacoesComCusto(); gravarPendencias(); }, 0); // confere as variações dos produtos com custo por variação
  }

  // ── Ações ──
  window._prCliente = (v, forcar = false) => { if (!portal && v) GLR.ctx?.definir(String(v), true); st.cliente = v; st.anuncios = []; st.contas = []; st.pagina = 0; st.filtro = 'todos'; st.conta = ''; st.destaque = null; st.foco = null; st.vendas90 = null; st.erro = null; try { localStorage.setItem('glr_prod_cliente', v); } catch (e) {} return carregarAnuncios(forcar); };
  window._prBusca = v => { st.busca = v; st.pagina = 0; st.destaque = null; clearTimeout(window._prT); window._prT = setTimeout(() => { render(); const b = document.querySelector('.pr-topo .pr-busca'); if (b) { b.focus(); b.setSelectionRange(b.value.length, b.value.length); } }, 200); };
  window._prConta = v => { st.conta = v; st.pagina = 0; render(); };
  window._prFiltro = f => { st.filtro = f; st.pagina = 0; st.destaque = null; render(); if(portal&&f==='comvenda')void carregarVendasPortal(); };
  window._prPagina = d => { st.pagina += d; render(); };
  window._prRecarregar = async () => {
    if (st.carregando || !telaAtual()) return;
    if (portal && !st.carregandoVendasPortal) { st.vendas90 = null; st.itensVendidosPortal=[]; st.vendasVariacoesPortal=new Map(); }
    await carregarAnuncios(true);
  };
  window._prExportar = exportarCsv;
  window._prImportar = importarPlanilha;
  window._prImpAba = a => { st.modal.aba = a; render(); };
  window._prImpMarcar = (i, v) => { const r = st.modal?.res?.linhas[i]; if (r) r.marcado = v; const b = document.getElementById('pr-imp-n'); if (b) b.textContent = st.modal.res.linhas.filter(x => x.status === 'muda' && x.marcado).length; };
  window._prImpTodos = v => { st.modal.res.linhas.forEach(r => { if (r.status === 'muda') r.marcado = v; }); render(); };
  window._prImpAplicar = aplicarImportacao;
  window._prImpPendencias = exportarPendencias;
  window._prFechar = () => { st.modal = null; render(); };
  // Custo direto na tabela: salva sem redesenhar (o cursor segue para o próximo campo)
  window._prCusto = (id, campo, inp) => {
    const valor = inp.value;
    if (portal) return; // Portal grava somente pelo botão explícito.
    const r = linha(id); if (!r) return;
    const { p, ant } = produtoDaLinha(r);
    if (!ant || !(custoTotal(ant) > 0)) { p.custo = r.custo; p.custoExtra = r.custoExtra; } // parte do custo já lançado no anúncio
    p[campo] = num(valor); r[campo] = p[campo];
    salvarProduto(p, ant);
    if (r.virtual) st.materializados[r.id] = p.id;
    r.origem = 'produto'; r.diverge = false;
    inp.closest('tr')?.querySelector('[id^="pr-custo-"]')?.classList.toggle('vazio', !temCusto(r));
    gravarPendencias();
    const chips = document.getElementById('pr-chips'); if (chips) chips.innerHTML = renderChips();
  };
  // Variações: abre/fecha a lista; Shopee lê os modelos na primeira vez
  window._prVar = idx => {
    const r = linha(idx); if (!r) return;
    if(!st.varFechadas)st.varFechadas=new Set();
    if (varAbertas(r)) { st.abertos.delete(r.id); st.varFechadas?.add(r.id); render(); return; }
    st.varFechadas?.delete(r.id);
    st.abertos.add(r.id); render();
    if (variacoesDaLinha(r).pendentes) carregarVariacoesShopee(r);
  };
  window._prVarCarregar = (idx, retry = false) => { const r = linha(idx); if (r) carregarVariacoesShopee(r, false, retry); };
  // Custo da variação: vazio apaga (volta a usar o do produto). Salva sem redesenhar.
  window._prVarCusto = (idx, pos, inp) => {
    const r = linha(idx); if (!r) return;
    const variacao=variacoesDaLinha(r).lista[pos]; if(!variacao)return;
    if(portal)return; // Portal grava somente pelo botão explícito.
    const chave=variacao.chave;
    const { p, ant } = produtoDaLinha(r);
    if (!ant || !(custoTotal(ant) > 0)) { p.custo = r.custo; p.custoExtra = r.custoExtra; } // parte do custo já lançado no anúncio
    const v = Math.round(num(inp.value) * 100) / 100;
    p.custosVariacao = { ...(p.custosVariacao || {}) };
    if (v > 0) p.custosVariacao[chave] = v; else delete p.custosVariacao[chave];
    salvarProduto(p, ant);
    if (r.virtual) { st.materializados[r.id] = p.id; if (st.abertos.has(r.id)) st.abertos.add(String(p.id)); }
    r.custosVariacao = { ...p.custosVariacao };
    gravarPendencias();
    inp.value = dec(v);
    const base = r.custo + r.custoExtra, nota = document.getElementById('pr-vn-' + chave.replace('#', '-'));
    if (nota) nota.textContent = v > 0 ? (r.custoExtra > 0 ? `+ extra ${R$(r.custoExtra)}` : 'custo próprio') : base > 0 ? `usa ${R$(base)}` : '';
    const chips = document.getElementById('pr-chips'); if (chips) chips.innerHTML = renderChips();
  };
  window._prCustoData = (idx, pos) => {
    const r = linha(idx); if (!r) return;
    if (portal && !podeEditarCustoPortal(r) && pos < 0) { GLR.avisar('Vincule um anúncio para editar.', 'info'); return; }
    st.modal = { tipo: 'custoData', idx, pos }; render();
  };
  // Grava "a partir do dia X custa Y". Sistema: histórico local (sincroniza) e, se a data já chegou,
  // o custo de hoje do produto/variação. Portal: o servidor confere e grava.
  window._prSalvarCustoData = async () => {
    const m = st.modal; if (!m || m.tipo !== 'custoData' || m.salvando) return;
    const r = linha(m.idx); if (!r) return;
    const v = m.pos >= 0 ? variacoesDaLinha(r).lista[m.pos] : null;
    m.valor = document.getElementById('pr-cd-valor')?.value || ''; m.dia = document.getElementById('pr-cd-dia')?.value || '';
    const valor = valorCustoDigitado(m.valor), dia = m.dia, hoje = Hist().dia(Date.now());
    if (!valor) { m.erro = 'Informe o novo custo.'; render(); return; }
    if (!Hist().DIA.test(dia) || dia < '2020-01-01' || Date.parse(dia + 'T12:00:00Z') > Date.now() + 366 * 864e5) { m.erro = 'Informe a data a partir da qual vale o novo custo.'; render(); return; }
    m.erro = '';
    if (portal) {
      m.salvando = true; render();
      try { if (await gravarCustoConfirmado(r, v, valor, dia)) { st.modal = null; GLR.avisar(dia > hoje ? `Custo salvo para valer a partir de ${diaBR(dia)}.` : `Custo salvo a partir de ${diaBR(dia)}.`, 'sucesso'); } }
      catch (e) { m.erro = e.message; }
      finally { if (st.modal === m) m.salvando = false; render(); }
      return;
    }
    const extra = num(r.custoExtra), total = Math.round((valor + extra) * 100) / 100;
    const cat = lerJSON('glr_vendas_custo_catalogo', {}), hist = lerJSON(HIST_CUSTO, {});
    const base = num(r.custo) + extra;
    const custoVar = v ? num(r.custosVariacao?.[v.chave]) : 0;
    for (const k of chavesCustoData(r, v)) {
      const agora = Hist().valorHoje(hist, k);
      const anterior = agora !== undefined ? agora : (num(cat[k]) || (custoVar ? custoVar + extra : base));
      Hist().registrar(hist, k, dia, total, anterior);
    }
    localStorage.setItem(HIST_CUSTO, JSON.stringify(hist)); // sincroniza (supabase-init)
    // A data já chegou: o custo de hoje do produto também muda (preço, promoções e telas sem data)
    const hojeVale = Hist().valorHoje(hist, chavesCustoData(r, v)[0]);
    if (hojeVale !== undefined && dia <= hoje) {
      const { p, ant } = produtoDaLinha(r);
      if (!ant || !(custoTotal(ant) > 0)) { p.custo = r.custo; p.custoExtra = r.custoExtra; }
      const proprio = Math.max(0, Math.round((hojeVale - extra) * 100) / 100);
      if (v) { p.custosVariacao = { ...(p.custosVariacao || {}) }; if (proprio > 0) p.custosVariacao[v.chave] = proprio; else delete p.custosVariacao[v.chave]; r.custosVariacao = { ...p.custosVariacao }; }
      else { p.custo = proprio; r.custo = proprio; r.origem = 'produto'; r.diverge = false; }
      salvarProduto(p, ant);
      if (r.virtual) st.materializados[r.id] = p.id;
    }
    st.modal = null;
    GLR.avisar(dia > hoje ? `Custo salvo para valer a partir de ${diaBR(dia)}.` : `Custo salvo a partir de ${diaBR(dia)}. As vendas de antes mantêm o custo anterior.`, 'sucesso');
    render();
  };
  window._prRascunhoCusto = inp => {
    if(!portal||window._portalConfig!==cfgPortal)return;
    const caixa=inp.closest('.pr-confirma-custo');
    if(!caixa||!el.contains(caixa))return;
    const k=chaveRascunho(caixa.dataset.produto,caixa.dataset.variacao);
    rascunhosCusto.set(k,inp.value);
    caixa.querySelector('button').disabled=!valorCustoDigitado(inp.value)||custosEnviando.has(k);
  };
  window._prConfirmarCusto = async btn => {
    if(!portal||window._portalConfig!==cfgPortal)return;
    const caixa=btn.closest('.pr-confirma-custo');
    if(!caixa||!el.contains(caixa))return;
    const {produto,variacao}=caixa.dataset, k=chaveRascunho(produto,variacao);
    const inp=caixa.querySelector('input');
    const r=st.rows.find(x=>String(x.id)===produto);
    if(!r||!rascunhosCusto.has(k)||custosEnviando.has(k))return;
    const v=variacao?variacoesDaLinha(r).lista.find(x=>x.chave===variacao):null;
    if(variacao&&!v)return;
    const valor=valorCustoDigitado(rascunhosCusto.get(k));
    if(!valor)return;
    custosEnviando.add(k);
    inp.disabled=true; btn.disabled=true; btn.textContent='Salvando…';
    let confirmado=false;
    try{
      confirmado=await gravarCustoConfirmado(r,v,valor);
      if(confirmado&&window._portalConfig===cfgPortal){
        rascunhosCusto.delete(k);
        GLR.avisar(v?'Custo da variação salvo.':'Custo salvo.','sucesso');
      }
    }catch(e){
      if(window._portalConfig===cfgPortal)GLR.avisar(e.message,'erro');
    }finally{
      custosEnviando.delete(k);
      if(window._portalConfig===cfgPortal&&el.isConnected){
        if(confirmado || !el.contains(caixa))render();
        else {inp.disabled=false;btn.disabled=!valorCustoDigitado(inp.value);btn.textContent='Confirmar custo';}
      }
    }
  };
  // Portal: só aplica a mudança após o servidor confirmar as chaves esperadas.
  async function gravarCustoConfirmado(r,v,valor,aPartirDe){
    if(!v&&!podeEditarCustoPortal(r))throw new Error('Vincule um anúncio para editar.');
    const alvos=v?[v.a]:r.anuncios;
    const porConta=new Map();
    for(const a of alvos){
      if(!contasPortal.has(String(a.conta))||!Object.hasOwn(camposCusto,a.mkt))throw new Error('Loja não vinculada ao seu acesso.');
      const k=a.mkt+':'+a.conta;
      if(!porConta.has(k))porConta.set(k,{a,itens:[],chaves:[]});
      const g=porConta.get(k);
      g.itens.push({id:a.id,valor,...(v?{variacaoId:String(v.id)}:{})});
      g.chaves.push(custoChave(a)+(v?'#'+v.id:''));
    }
    const chavesSalvas={};
    let salvas=0;
    try{
      for(const {a,itens,chaves} of porConta.values()){
        if(window._portalConfig!==cfgPortal)return false;
        const resp=await MarketplaceAPI.call('glr_portal_salvar_custo',{[camposCusto[a.mkt]]:a.conta,itens,...(aPartirDe?{aPartirDe}:{})});
        const conferido=resp?.futuro
          ? chaves.every(k=>Array.isArray(resp.historico?.[k])&&resp.historico[k].some(([d,x])=>d===aPartirDe&&Number(x)===valor))
          : chaves.every(k=>Object.hasOwn(resp.chaves||{},k)&&Number(resp.chaves[k])===valor);
        if(!resp?.ok||!conferido)throw new Error(resp?.error||'Gravação não confirmada.');
        for(const k of chaves)if(Object.hasOwn(resp.chaves||{},k))chavesSalvas[k]=resp.chaves[k];
        salvas++;
      }
    }catch(e){
      if(salvas)throw new Error('Parte das lojas foi salva. O valor digitado foi mantido para tentar novamente. '+e.message);
      throw e;
    }
    if(window._portalConfig!==cfgPortal)return false;
    await _portalSincronizarCustos();
    if(window._portalConfig!==cfgPortal)return false;
    localStorage.setItem('glr_vendas_custo_catalogo',JSON.stringify({...lerJSON('glr_vendas_custo_catalogo',{}),...chavesSalvas}));
    return true;
  }
  window._prNovo = () => { st.modal = { tipo: 'editar', novo: true, prod: { id: novoId(), clienteId: st.cliente, sku: '', nome: '', imagem: '', custo: 0, custoExtra: 0, anuncios: [], criadoEm: new Date().toISOString() } }; render(); };
  window._prEditar = id => {
    const r = linha(id); if (!r) return;
    const { p, ant } = produtoDaLinha(r);
    if (!ant || !(custoTotal(ant) > 0)) { p.custo = r.custo; p.custoExtra = r.custoExtra; }
    st.modal = { tipo: 'editar', novo: !ant, prod: p, anterior: ant }; render();
  };
  window._prSalvarEdicao = () => {
    const p = st.modal.prod, v = id => document.getElementById(id)?.value?.trim() || '';
    p.sku = v('pr-sku'); p.nome = v('pr-nome'); p.custo = num(v('pr-custo')); p.custoExtra = num(v('pr-extra')); p.imagem = v('pr-img');
    if (!p.nome && !p.sku) { GLR.avisar('Preencha ao menos o SKU ou o título.', 'info'); return; }
    if (p.sku && doCliente().some(x => x.id !== p.id && normSku(x.sku) === normSku(p.sku))) { GLR.avisar('Já existe um produto com esse SKU neste cliente.', 'info'); return; }
    salvarProduto(p, st.modal.anterior || null); st.modal = null; render();
  };
  window._prExcluir = async i => { const p = st.rows[i] && prodPorId(st.rows[i].id); if (p && (await GLR.confirmar(`Excluir o produto "${p.nome}"? Os anúncios voltam a aparecer como anúncios sem produto.`, { perigo: true }))) { excluirProduto(p); render(); } };
  window._prAssociar = id => {
    const r = linha(id); if (!r) return;
    const { p, ant } = produtoDaLinha(r);
    if (!ant || !(custoTotal(ant) > 0)) { p.custo = r.custo; p.custoExtra = r.custoExtra; }
    st.modal = { tipo: 'assoc', prod: p, anterior: ant, sel: (p.anuncios || []).map(chaveAnuncio), q: '' }; render();
  };
  window._prBuscaAssoc = v => { st.modal.q = v; clearTimeout(window._prT2); window._prT2 = setTimeout(() => { render(); const b = document.querySelector('.pr-modal .pr-busca'); if (b) { b.focus(); b.setSelectionRange(b.value.length, b.value.length); } }, 200); };
  window._prMarcar = k => { if (!st.modal.sel.includes(k)) st.modal.sel.push(k); render(); };
  window._prDesmarcar = k => { st.modal.sel = st.modal.sel.filter(x => x !== k); render(); };
  window._prConfirmarAssoc = () => {
    const { prod, anterior } = st.modal;
    const p = clone(prod);
    p.anuncios = st.modal.sel.map(k => st.anuncios.find(a => chaveAnuncio(a) === k) || prod.anuncios.find(a => chaveAnuncio(a) === k)).filter(Boolean).map(enxuto);
    if (!p.imagem) p.imagem = p.anuncios.find(a => a.imagem)?.imagem || '';
    salvarProduto(p, anterior || null); st.modal = null; render();
  };

  el.innerHTML = `<div class="page">
    <div style="display:flex;align-items:baseline;gap:10px;flex-wrap:wrap;margin-bottom:4px"><div style="font-size:22px;font-weight:650;letter-spacing:-0.02em;color:var(--text-primary)">${portal ? 'Meus produtos' : 'Produtos'}</div></div>
    <div class="pr-mut" style="margin-bottom:16px;max-width:900px">${portal
      ? 'Seus produtos e o custo de cada um. Digite o custo (produto + embalagem) e clique em <b>Confirmar custo</b> — ele entra no cálculo de margem e lucro de Vendas, Financeiro e Promoções. Produto <b>sem custo</b> deixa a margem incompleta.'
      : 'Escolha o cliente: os produtos carregam das contas dele com o custo atual. Lance o custo direto na tabela — ele vale para todos os anúncios associados (Vendas, Financeiro, DRE, Promoções e portal do cliente).'}</div>
    <div id="pr-root"></div>
  </div>
  <style>
    .pr-mut{font-size:12px;color:var(--text-muted)}
    .pr-nota{font-size:10.5px;color:var(--text-muted);font-weight:400;margin-top:2px;white-space:nowrap}
    .pr-topo{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:12px}
    .pr-sel,.pr-busca{background:var(--bg-card);border:1px solid var(--border);border-radius:9px;color:var(--text-primary);padding:8px 11px;font-size:13px}
    .pr-busca{width:100%}
    .pr-info{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:12px}
    .pr-chip{border:1px solid var(--border);background:var(--bg-card);color:var(--text-secondary);border-radius:99px;padding:5px 12px;font-size:12px;cursor:pointer}
    .pr-chip.on{background:var(--accent);border-color:var(--accent);color:#fff}
    .pr-chip-pri{border-color:color-mix(in srgb,var(--red) 45%,var(--border));color:var(--red);font-weight:600} .pr-chip-pri.on{background:var(--red);border-color:var(--red);color:#fff}
    .pr-com-venda{display:inline-block;margin-top:4px;font-size:11px;font-weight:600;color:var(--red);background:color-mix(in srgb,var(--red) 10%,transparent);border-radius:5px;padding:1px 7px}
    .pr-tab{width:100%;border-collapse:collapse;font-size:13px}
    .pr-tab th{padding:10px 12px;text-align:left;font-size:10.5px;text-transform:none;color:var(--text-secondary);background:var(--bg-card-hover);white-space:nowrap}
    .pr-tab td{padding:9px 12px;border-bottom:1px solid var(--border);color:var(--text-secondary);vertical-align:middle}
    .pr-n{text-align:right!important;white-space:nowrap;font-variant-numeric:tabular-nums}
    .pr-sku{font-family:ui-monospace,monospace;font-size:12px;color:var(--text-primary)!important;white-space:nowrap}
    .pr-img{width:40px;height:40px;border-radius:8px;object-fit:cover;display:block;background:var(--bg-card-hover)}
    .pr-tit{color:var(--text-primary)!important;font-weight:600;min-width:240px}
    .pr-data-btn{display:block;margin-top:4px;background:none;border:0;padding:0;font-size:11px;color:var(--text-muted);cursor:pointer;text-decoration:underline dotted}
    .pr-data-btn:hover{color:var(--accent-light,var(--text-primary))}
    .pr-hist{color:var(--text-secondary)}
    .pr-sem-an{display:inline-block;margin-top:4px;font-size:11px;font-weight:600;color:var(--yellow);background:color-mix(in srgb,var(--yellow) 12%,transparent);border-radius:5px;padding:1px 7px}
    .pr-var-btn{display:block;margin-top:4px;background:none;border:0;padding:0;color:var(--accent);font-size:11.5px;font-weight:600;cursor:pointer}
    .pr-var td{background:var(--bg-card-hover);padding-top:6px!important;padding-bottom:6px!important}
    .pr-tab tr[data-pr-alvo="1"]>td{background:color-mix(in srgb,var(--accent) 12%,transparent)}
    .pr-tab tr[data-pr-alvo="1"]>td:first-child{box-shadow:inset 3px 0 0 var(--accent)}
    .pr-var .pr-tit{font-weight:500}
    .pr-in{width:96px;text-align:right;background:var(--bg-card-hover);border:1px solid var(--border);border-radius:7px;color:var(--text-primary);padding:6px 8px;font-size:13px;font-variant-numeric:tabular-nums}
    .pr-confirma-custo{display:flex;gap:6px;align-items:center;justify-content:flex-end;flex-wrap:wrap;min-width:125px}
    .pr-confirma-custo button{font-size:11px;white-space:nowrap}
    .pr-in:focus{outline:none;border-color:var(--accent)}
    .pr-in.vazio{border-color:var(--red)} .pr-ncm{width:96px;text-align:left} .pr-in.pr-ncm.vazio{border-color:var(--border)} .pr-in.pr-ncm.vazio::placeholder{color:var(--text-muted);font-weight:400}.pr-in.vazio::placeholder{color:var(--red);font-weight:700}
    .pr-sem{color:var(--red);font-weight:700}
    .pr-in.ok{border-color:var(--green)}.pr-in.erro{border-color:var(--red)}
    .pr-mkts{display:flex;flex-wrap:wrap;gap:4px;max-width:340px}
    .pr-mkt{display:inline-block;white-space:nowrap;font-size:11px;font-weight:700;color:var(--c);background:color-mix(in srgb,var(--c) 14%,transparent);padding:2px 7px;border-radius:6px}
    .pr-acoes{white-space:nowrap;text-align:right} .pr-acoes button{background:none;border:1px solid var(--border);border-radius:8px;width:30px;height:30px;margin-left:4px;cursor:pointer;color:var(--text-secondary)}
    .pr-acoes button:hover{border-color:var(--accent)}
    .pr-pag{display:flex;gap:10px;justify-content:center;align-items:center;padding:10px;font-size:13px;color:var(--text-secondary)} .pr-pag button{border:1px solid var(--border);background:var(--bg-card);border-radius:8px;width:30px;height:30px;cursor:pointer;color:var(--text-primary)}
    .pr-vazio{padding:40px;text-align:center;color:var(--text-muted);display:flex;flex-direction:column;gap:12px;align-items:center}
    .pr-fundo{position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:9999;display:flex;align-items:center;justify-content:center;padding:16px}
    .pr-modal{background:var(--bg-surface,var(--bg-card));border:1px solid var(--border);border-radius:14px;padding:20px 22px;width:100%;max-width:560px;max-height:90vh;overflow:auto;box-shadow:0 20px 60px rgba(0,0,0,.4)}
    .pr-modal-g{max-width:980px}
    .pr-modal-t{font-size:16px;font-weight:700;color:var(--text-primary);margin-bottom:12px}
    .pr-campos{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:10px}
    .pr-campos label{display:flex;flex-direction:column;gap:4px;font-size:12px;color:var(--text-secondary)} .pr-larga{grid-column:1/-1}
    .pr-campos input{background:var(--bg-card-hover);border:1px solid var(--border);border-radius:8px;color:var(--text-primary);padding:8px 10px;font-size:13px}
    .pr-modal-b{display:flex;justify-content:flex-end;gap:8px;margin-top:14px}
    .pr-prod{display:flex;gap:10px;align-items:center;margin-bottom:12px} .pr-prod img{width:44px;height:44px;border-radius:8px;object-fit:cover}
    .pr-assoc{display:grid;grid-template-columns:1fr 1fr;gap:14px}
    @media (max-width:760px){.pr-assoc,.pr-campos{grid-template-columns:1fr}}
    .pr-col-t{font-weight:700;font-size:13px;color:var(--text-primary);margin-bottom:6px}
    .pr-lista{border:1px solid var(--border);border-radius:10px;height:380px;overflow:auto;margin-top:6px;padding:6px}
    .pr-an{display:flex;gap:8px;align-items:center;padding:7px;border-bottom:1px solid var(--border)} .pr-an:last-child{border-bottom:none}
    .pr-an img{width:36px;height:36px;border-radius:6px;object-fit:cover;flex:none;background:var(--bg-card-hover)}
    .pr-an>div{flex:1;min-width:0} .pr-an-n{font-size:12.5px;font-weight:600;color:var(--text-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .pr-imp-sku{white-space:normal!important;word-break:break-word;max-width:200px}
    .pr-varre{display:flex;gap:10px;align-items:center;flex-wrap:wrap;padding:10px 14px;margin-bottom:12px;border-radius:10px;background:var(--bg-card-hover);font-size:13px}
    .pr-des{border:1px solid var(--red)!important;color:var(--red)!important;background:none!important}
  </style>`;
  raiz = el.querySelector('#pr-root');
  if (portal && st.cliente) void carregarAnunciosPortal(false);
  else {
    render();
    if (_abrir?.conferirTodos) setTimeout(conferirTodos, 300);
    else if (st.cliente) carregarAnuncios(false);
  }
});

