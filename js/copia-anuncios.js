// ============================================================
// GLR Consultoria — Cópia de anúncios entre lojas e canais (regras puras)
// ------------------------------------------------------------
// A tela Copiar anúncios (js/pages-copiar-anuncios.js) lê o anúncio de origem
// e usa estas funções para:
//   1. deML / deShopee / deTikTok: transformar o anúncio do canal num produto neutro
//      (título, descrição, fotos, marca, SKU, EAN, peso e medidas, preço, estoque,
//      categoria, ficha técnica e variações com SKU/preço/estoque/foto);
//   2. paraEstado: montar o rascunho no formato do Criador de anúncios para a loja
//      de destino (título no limite do canal, ajuste de preço, estoque);
//   3. casarFicha: preencher a ficha da categoria de destino com o que a origem tem
//      (mesmo canal: pelo id do campo e do valor; outro canal: pelo nome);
//   4. compactarCanal: guardar só o necessário (a ficha completa pode ter milhares
//      de opções; o rascunho guarda os campos e as opções escolhidas).
// Rascunhos ficam em glr_copias_anuncio (sincronizado com o banco, a equipe toda vê).
// Nada aqui chama marketplace: quem publica é js/anuncio-publicar.js, depois da confirmação.
// ============================================================
(function (raiz) {
  const K = 'glr_copias_anuncio';
  const TITULO_MAX = { ml: 60, shopee: 120, tiktok: 255 };
  const FOTOS_MAX = { ml: 10, shopee: 9, tiktok: 9 };
  const num = v => { const n = parseFloat(String(v ?? '').replace(',', '.')); return isFinite(n) ? n : null; };
  const norm = t => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const arred = v => Math.round(v * 100) / 100;

  // HTML do TikTok → texto com quebras de linha
  function textoPlano(html) {
    return String(html || '')
      .replace(/<\s*br\s*\/?>/gi, '\n').replace(/<\/\s*(p|div|li|h\d)\s*>/gi, '\n').replace(/<li[^>]*>/gi, '• ')
      .replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
      .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  }
  // corta no limite sem partir palavra
  function cortarTitulo(t, max) {
    t = String(t || '').replace(/\s+/g, ' ').trim();
    if (t.length <= max) return t;
    const c = t.slice(0, max + 1), i = c.lastIndexOf(' ');
    return (i > max * 0.6 ? c.slice(0, i) : t.slice(0, max)).trim();
  }
  const fotoIdx = (fotos, url) => { if (!url) return ''; let i = fotos.indexOf(url); if (i < 0) { fotos.push(url); i = fotos.length - 1; } return String(i); };

  // ── Origem: Mercado Livre (get_item + get_description) ───────
  function deML(b, desc) {
    b = b || {};
    const attrs = b.attributes || [];
    const at = id => attrs.find(a => a.id === id);
    const medida = id => { // "115 cm", "36400 g" → cm / kg
      const m = String(at(id)?.value_name || '').replace(',', '.').match(/([\d.]+)\s*(mm|cm|m|g|kg)?/i); if (!m) return '';
      const v = +m[1], u = (m[2] || '').toLowerCase();
      return String(u === 'mm' ? v / 10 : u === 'm' ? v * 100 : u === 'g' ? Math.round(v / 10) / 100 : v);
    };
    const p = {
      mkt: 'ml', itemId: String(b.id || ''), titulo: b.title || b.family_name || '', descricao: desc?.plain_text || desc?.text || '',
      marca: at('BRAND')?.value_name || '', sku: at('SELLER_SKU')?.value_name || b.seller_custom_field || '', gtin: at('GTIN')?.value_name || '',
      condicao: b.condition === 'used' ? 'used' : 'new', preco: num(b.price), estoque: num(b.available_quantity) ?? 0,
      categoria: { id: b.category_id || '', nome: b.category_name || '' }, link: b.permalink || '',
      fotos: (b.pictures || []).map(x => (x.secure_url || x.url || '').replace(/^http:/, 'https:')).filter(Boolean),
      peso: '', compr: '', larg: '', alt: '', tipoML: b.listing_type_id || '',
    };
    const dim = String(b.shipping?.dimensions || '').match(/^(\d+)x(\d+)x(\d+),(\d+)/); // "CxLxA,gramas"
    if (dim) Object.assign(p, { compr: dim[1], larg: dim[2], alt: dim[3], peso: String(Math.round(+dim[4] / 10) / 100) });
    else Object.assign(p, { compr: medida('SELLER_PACKAGE_LENGTH'), larg: medida('SELLER_PACKAGE_WIDTH'), alt: medida('SELLER_PACKAGE_HEIGHT'), peso: medida('SELLER_PACKAGE_WEIGHT') });
    const FORA = /^(SELLER_SKU|GTIN|EMPTY_GTIN_REASON|ITEM_CONDITION|SELLER_PACKAGE_.*|PRODUCT_FEATURES|IS_.*_ELIGIBLE)$/;
    p.atributos = attrs.filter(a => !FORA.test(a.id) && (a.value_name || a.values?.length)).map(a => ({
      id: a.id, nome: a.name || a.id,
      valores: (a.values?.length ? a.values : [{ id: a.value_id, name: a.value_name, struct: a.value_struct }]).filter(v => v.name != null || v.id != null)
        .map(v => ({ id: v.id ?? null, nome: v.name ?? '', ...(v.struct?.number != null ? { numero: v.struct.number, unidade: v.struct.unit } : {}) })),
    }));
    const vs = (b.variations || []).filter(v => v && (v.attribute_combinations || []).length);
    p.vars = { ativo: false, eixos: [], linhas: {}, eixosIds: [] };
    if (vs.length) {
      const base = vs[0].attribute_combinations;
      p.vars.eixos = base.map(c => ({ nome: c.name || c.id, valores: [] }));
      p.vars.eixosIds = base.map(c => c.id);
      const picUrl = id => { const x = (b.pictures || []).find(pp => pp.id === id); return x ? (x.secure_url || x.url || '').replace(/^http:/, 'https:') : ''; };
      for (const v of vs) {
        const valores = p.vars.eixosIds.map(id => String((v.attribute_combinations.find(c => c.id === id) || {}).value_name || '').trim());
        if (valores.some(x => !x)) continue;
        valores.forEach((x, i) => { if (!p.vars.eixos[i].valores.includes(x)) p.vars.eixos[i].valores.push(x); });
        p.vars.linhas[valores.join(' | ')] = {
          sku: (v.attributes || []).find(a => a.id === 'SELLER_SKU')?.value_name || v.seller_custom_field || '',
          preco: String(v.price ?? p.preco ?? ''), estoque: String(v.available_quantity ?? 0), foto: fotoIdx(p.fotos, picUrl((v.picture_ids || [])[0])),
        };
      }
      p.vars.ativo = Object.keys(p.vars.linhas).length > 0;
      if (p.vars.ativo) p.estoque = Object.values(p.vars.linhas).reduce((s, l) => s + (parseInt(l.estoque) || 0), 0);
    }
    return p;
  }

  // ── Origem: Shopee (get_items_batch + get_models) ─────────────
  function deShopee(b, modelos) {
    b = b || {};
    const fotos = (b.image?.image_url_list || []).slice();
    const marca = b.brand && Number(b.brand.brand_id) !== 0 && !/^no ?brand$/i.test(b.brand.original_brand_name || '') ? b.brand.original_brand_name : '';
    const preco0 = num(b.price_info?.[0]?.original_price) ?? num(b.price_min) ?? null;
    const p = {
      mkt: 'shopee', itemId: String(b.item_id || ''), titulo: b.item_name || '', descricao: b.description || '',
      marca, marcaId: b.brand?.brand_id || 0, sku: b.item_sku || '', gtin: b.gtin_code || '',
      condicao: String(b.condition || '').toUpperCase() === 'USED' ? 'used' : 'new', preco: preco0,
      estoque: num(b.total_stock) ?? num(b.stock_info_v2?.summary_info?.total_available_stock) ?? 0,
      categoria: { id: b.category_id ? String(b.category_id) : '', nome: '' }, link: b.item_url || '',
      fotos, peso: b.weight ? String(b.weight) : '', compr: String(b.dimension?.package_length || ''), larg: String(b.dimension?.package_width || ''), alt: String(b.dimension?.package_height || ''),
    };
    p.atributos = (b.attribute_list || []).map(a => ({
      id: a.attribute_id, nome: a.original_attribute_name || String(a.attribute_id),
      valores: (a.attribute_value_list || []).map(v => ({ id: v.value_id || null, nome: v.original_value_name || '', ...(v.value_unit ? { unidade: v.value_unit, numero: num(v.original_value_name) } : {}) })),
    }));
    p.vars = { ativo: false, eixos: [], linhas: {} };
    const m = modelos?.response || modelos || {};
    const tiers = m.tier_variation || [], lista = m.model || b.models || [];
    if (tiers.length && lista.length) {
      p.vars.eixos = tiers.map(t => ({ nome: t.name || 'Variação', valores: (t.option_list || []).map(o => String(o.option || '').trim()) }));
      for (const md of lista) {
        if (md.model_status && md.model_status !== 'MODEL_NORMAL') continue;
        const valores = (md.tier_index || []).map((ix, i) => p.vars.eixos[i]?.valores[ix]);
        if (valores.length !== p.vars.eixos.length || valores.some(x => !x)) continue;
        const img = tiers[0]?.option_list?.[md.tier_index[0]]?.image?.image_url;
        p.vars.linhas[valores.join(' | ')] = {
          sku: md.model_sku || '', preco: String(num(md.price_info?.[0]?.original_price) ?? preco0 ?? ''),
          estoque: String(md.stock_info_v2?.summary_info?.total_available_stock ?? md.stock_info_v2?.seller_stock?.[0]?.stock ?? 0), foto: fotoIdx(p.fotos, img),
        };
      }
      // opção sem modelo ativo sai do eixo (a cópia não cria variação vazia)
      const usados = p.vars.eixos.map((e, i) => new Set(Object.keys(p.vars.linhas).map(k => k.split(' | ')[i])));
      p.vars.eixos.forEach((e, i) => { e.valores = e.valores.filter(v => usados[i].has(v)); });
      p.vars.ativo = Object.keys(p.vars.linhas).length > 0;
      if (p.vars.ativo) p.estoque = Object.values(p.vars.linhas).reduce((s, l) => s + (parseInt(l.estoque) || 0), 0);
    }
    return p;
  }

  // ── Origem: TikTok Shop (tiktok_get_product) ──────────────────
  function deTikTok(b) {
    b = b || {};
    const urlDe = img => (img?.urls || [])[0] || '';
    const fotos = (b.main_images || []).map(urlDe).filter(Boolean);
    const skus = b.skus || [];
    const kg = w => { const v = num(w?.value); if (v == null) return ''; return String(/GRAM/i.test(w?.unit || '') && !/KILO/i.test(w.unit) ? Math.round(v / 10) / 100 : v); };
    const folha = (b.category_chains || []).find(c => c.is_leaf) || (b.category_chains || []).slice(-1)[0] || {};
    const precoSku = k => num(k?.price?.sale_price) ?? num(k?.price?.tax_exclusive_price);
    const estSku = k => (k?.inventory || []).reduce((s, i) => s + (parseInt(i.quantity) || 0), 0);
    const p = {
      mkt: 'tiktok', itemId: String(b.id || ''), titulo: b.title || '', descricao: textoPlano(b.description),
      marca: b.brand?.name || '', sku: skus.length === 1 ? (skus[0].seller_sku || '') : '', gtin: skus[0]?.identifier_code?.code || '',
      condicao: b.is_pre_owned ? 'used' : 'new', preco: precoSku(skus[0]), estoque: skus.reduce((s, k) => s + estSku(k), 0),
      categoria: { id: folha.id || '', nome: folha.local_name || '' }, link: '',
      fotos, peso: kg(b.package_weight), compr: String(b.package_dimensions?.length || ''), larg: String(b.package_dimensions?.width || ''), alt: String(b.package_dimensions?.height || ''),
    };
    p.atributos = (b.product_attributes || []).map(a => ({ id: a.id, nome: a.name || String(a.id), valores: (a.values || []).map(v => ({ id: v.id || null, nome: v.name || '' })) }));
    p.vars = { ativo: false, eixos: [], linhas: {} };
    const comAttr = skus.filter(k => (k.sales_attributes || []).length);
    if (comAttr.length) {
      const nomes = comAttr[0].sales_attributes.map(a => a.name || 'Variação');
      p.vars.eixos = nomes.map(n => ({ nome: n, valores: [] }));
      for (const k of comAttr) {
        const valores = nomes.map(n => String((k.sales_attributes.find(a => (a.name || 'Variação') === n) || {}).value_name || '').trim());
        if (valores.some(x => !x)) continue;
        valores.forEach((x, i) => { if (!p.vars.eixos[i].valores.includes(x)) p.vars.eixos[i].valores.push(x); });
        const img = (k.sales_attributes.find(a => a.sku_img) || {}).sku_img;
        p.vars.linhas[valores.join(' | ')] = { sku: k.seller_sku || '', preco: String(precoSku(k) ?? ''), estoque: String(estSku(k)), foto: fotoIdx(p.fotos, urlDe(img)) };
      }
      p.vars.ativo = Object.keys(p.vars.linhas).length > 0;
    }
    return p;
  }

  // ── Rascunho do Criador para a loja de destino ────────────────
  // op: { ajuste: % sobre o preço (ex.: 10 = +10%), estoque: 'origem' | número }
  function paraEstado(prod, m, op = {}) {
    const fator = 1 + (num(op.ajuste) || 0) / 100;
    const preco = v => { const n = num(v); return n == null ? '' : String(arred(n * fator)); };
    const est = v => (op.estoque === 'origem' || op.estoque == null || op.estoque === '') ? String(v ?? '') : String(parseInt(op.estoque) || 0);
    const linhas = {};
    for (const [k, l] of Object.entries(prod.vars?.linhas || {})) linhas[k] = { ...l, preco: preco(l.preco), estoque: est(l.estoque) };
    const titulo = cortarTitulo(prod.titulo, TITULO_MAX[m] || 120);
    return {
      p: { titulo, descricao: String(prod.descricao || '').slice(0, m === 'shopee' ? 5000 : 50000), marca: prod.marca || '', sku: prod.sku || '', gtin: prod.gtin || '', condicao: prod.condicao || 'new',
        peso: prod.peso || '', compr: prod.compr || '', larg: prod.larg || '', alt: prod.alt || '', estoque: est(prod.estoque), custo: '', garantia: '' },
      fotos: (prod.fotos || []).map(url => ({ url })),
      vars: { ativo: !!prod.vars?.ativo, eixos: (prod.vars?.eixos || []).map(e => ({ nome: e.nome, valores: e.valores.slice() })), linhas },
      canal: { [m]: { preco: preco(prod.preco), titulo: '', tipo: m === 'ml' ? (prod.mkt === 'ml' && prod.tipoML ? prod.tipoML : 'gold_special') : undefined } },
    };
  }

  // Mercado Livre: Clássico (gold_special) ↔ Premium (gold_pro). Outro tipo (grátis etc.) vira Premium.
  const tipoOposto = t => t === 'gold_pro' ? 'gold_special' : 'gold_pro';

  // nomes iguais em português e inglês (a Shopee devolve o nome do campo em inglês)
  const SINONIMOS = [['marca', 'brand'], ['cor', 'color', 'cores', 'colour'], ['material', 'materiais'], ['modelo', 'model'], ['altura', 'height'], ['largura', 'width'],
    ['profundidade', 'depth'], ['comprimento', 'length'], ['peso', 'weight'], ['voltagem', 'voltage', 'tensao'], ['tamanho', 'size'], ['garantia', 'warranty duration', 'tempo de garantia'],
    ['montagem', 'assembly', 'requer montagem'], ['estilo', 'style'], ['acabamento', 'finish'], ['quantidade', 'quantity'], ['formato', 'shape']];
  const chaveNome = t => { const n = norm(t); const g = SINONIMOS.find(s => s.includes(n)); return g ? g[0] : n; };

  // Preenche a ficha de destino com a origem. Devolve { vals, mapaEixo, marcaId, casados }
  function casarFicha(prod, m, ficha, mesmoCanal) {
    const vals = {}, campos = [...(ficha.req || []), ...(ficha.opt || [])];
    const origem = prod.atributos || [];
    let casados = 0;
    for (const a of campos) {
      let o = mesmoCanal ? origem.find(x => String(x.id) === String(a.id)) : null;
      if (!o) o = origem.find(x => chaveNome(x.nome) === chaveNome(a.nome));
      let v = null;
      if (o && o.valores.length) {
        if (a.tipo === 'lista' || a.tipo === 'multi') {
          const achar = val => (a.opcoes || []).find(op => (mesmoCanal && val.id != null && String(op.id) === String(val.id)) || norm(op.nome) === norm(val.nome));
          const ach = o.valores.map(achar).filter(Boolean).map(op => String(op.id));
          if (ach.length) v = a.tipo === 'multi' ? [...new Set(ach)] : ach[0];
        } else if (a.tipo === 'numero') {
          const val = o.valores[0], mm = String(val.nome || '').replace(',', '.').match(/(-?[\d.]+)\s*([a-zA-Z"]*)/);
          const n = val.numero ?? (mm ? num(mm[1]) : null), u = val.unidade || (mm ? mm[2] : '');
          if (n != null) v = { num: String(n), unit: (a.unidades || []).find(x => x.toLowerCase() === String(u).toLowerCase()) || a.unidade || (a.unidades || [])[0] };
        } else {
          const t = o.valores.map(x => x.nome).filter(Boolean).join(', ');
          if (t) v = a.max ? t.slice(0, a.max) : t;
        }
      }
      // marca e embalagem vêm do produto quando a origem não tem o campo
      if (v == null && (/^BRAND$/i.test(String(a.id)) || chaveNome(a.nome) === 'marca') && prod.marca) {
        if (a.tipo === 'texto') v = prod.marca; else { const op = (a.opcoes || []).find(op => norm(op.nome) === norm(prod.marca)); if (op) v = String(op.id); }
      }
      const med = { PACKAGE_HEIGHT: prod.alt, PACKAGE_WIDTH: prod.larg, PACKAGE_LENGTH: prod.compr };
      if (v == null && a.tipo === 'numero' && med[a.id] && num(med[a.id])) v = { num: String(num(med[a.id])), unit: (a.unidades || []).includes('cm') ? 'cm' : a.unidade };
      if (v == null && a.tipo === 'numero' && a.id === 'PACKAGE_WEIGHT' && num(prod.peso)) { const k = (a.unidades || []).includes('kg'); v = { num: String(k ? num(prod.peso) : Math.round(num(prod.peso) * 1000)), unit: k ? 'kg' : 'g' }; }
      if (v != null) { vals[a.id] = v; casados++; }
    }
    // ML: cada eixo de variação ligado a um campo de variação do ML
    const mapaEixo = {};
    if (m === 'ml' && prod.vars?.ativo) {
      (prod.vars.eixos || []).forEach((e, i) => {
        const idOrig = mesmoCanal ? prod.vars.eixosIds?.[i] : null;
        let a = idOrig ? (ficha.varAttrs || []).find(x => x.id === idOrig) : null;
        if (!a) {
          const n = chaveNome(e.nome);
          const re = n === 'cor' ? /COLOR|^cor/i : n === 'tamanho' ? /SIZE|tamanho/i : n === 'voltagem' ? /VOLTAGE|volt/i : null;
          a = (ficha.varAttrs || []).find(x => (re && (re.test(x.id) || re.test(x.nome))) || chaveNome(x.nome) === n);
        }
        if (a) mapaEixo[i] = a.id;
      });
    }
    // Shopee: marca da lista da categoria (mesmo id na mesma Shopee, senão pelo nome)
    let marcaId = '';
    if (m === 'shopee' && (ficha.marcas || []).length) {
      const b = (ficha.marcas || []).find(x => (mesmoCanal && prod.marcaId && String(x.brand_id) === String(prod.marcaId)) || (prod.marca && norm(x.original_brand_name || x.display_brand_name) === norm(prod.marca)));
      if (b) marcaId = String(b.brand_id);
    }
    return { vals, mapaEixo, marcaId, casados };
  }

  // Guarda só o necessário da ficha: os obrigatórios (sem a lista inteira de opções) e os campos preenchidos
  function compactarCanal(cn) {
    const so = a => { const v = cn.vals?.[a.id]; const esc = v == null ? [] : (Array.isArray(v) ? v : [v]).map(String);
      return { id: a.id, nome: a.nome, obrig: !!a.obrig, tipo: a.tipo, opcoes: (a.opcoes || []).filter(o => esc.includes(String(o.id))), unidades: a.unidades, unidade: a.unidade, max: a.max }; };
    const temVal = a => cn.vals?.[a.id] != null && cn.vals[a.id] !== '';
    const marca = (cn.marcas || []).find(b => String(b.brand_id) === String(cn.marcaId));
    return {
      cat: cn.cat || null, preco: cn.preco ?? '', titulo: cn.titulo || '', tipo: cn.tipo, vals: cn.vals || {}, mapaEixo: cn.mapaEixo || {},
      req: (cn.req || []).map(so), opt: (cn.opt || []).filter(temVal).map(so), varAttrs: (cn.varAttrs || []).filter(a => Object.values(cn.mapaEixo || {}).includes(a.id)).map(so),
      marcas: marca ? [marca] : [], marcaId: cn.marcaId || '', marcaObrig: !!cn.marcaObrig, fichaCompacta: true,
    };
  }

  // ── Rascunhos guardados ──────────────────────────────────────
  const ler = () => { try { const d = JSON.parse(raiz.localStorage?.getItem(K) || ''); return Array.isArray(d?.itens) ? d : { itens: [] }; } catch (e) { return { itens: [] }; } };
  const gravar = d => { try { raiz.localStorage?.setItem(K, JSON.stringify({ itens: d.itens.slice(-400) })); return true; } catch (e) { return false; } };
  const exigeConferencia = r => !!r && (
    !!r.envio?.iniciado || (r.status === 'erro' && !r.semLeitura && !r.erroAntesDoEnvio)
  );
  const textoConferencia = r => {
    const ids = r?.envio?.ids || [];
    return (ids.length ? `Criação parcial ou não concluída. IDs confirmados: ${ids.join(', ')}. ` : 'Não foi possível confirmar se houve criação. ')
      + 'O reenvio está bloqueado. Confira a loja de destino pelo ID ou SKU.';
  };
  function marcarPublicado(id, res, pausado) {
    const d = ler(), r = d.itens.find(x => x.id === id); if (!r) return false;
    Object.assign(r, { status: 'publicado', resultado: { ids: res?.ids || (res?.id ? [res.id] : []), link: res?.link || null, txt: res?.txt || '',
      pausado: !!pausado, foraDoAr: res?.foraDoAr === true, rascunhoCanal: res?.rascunhoCanal === true, aviso: !!res?.aviso, em: Date.now() } });
    delete r.erro; delete r.envio; delete r.erroAntesDoEnvio;
    return gravar(d);
  }
  // A mesma proteção vale no lote e no Criador. Uma resposta ambígua nunca é repetida automaticamente.
  async function publicarRascunho(id, mkt, conta, executar, pausado) {
    const rodar = async () => {
      const db = typeof _sb !== 'undefined' ? _sb : null;
      const chave = 'glr_copia_envio:' + id;
      const prazo = q => q.abortSignal ? q.abortSignal(AbortSignal.timeout(12000)) : q;
      const lerLinha = () => {
        const d = ler(), r = d.itens.find(x => x.id === id);
        if (!r || r.status === 'publicado' || r.semLeitura || r.destino.mkt !== mkt || String(r.destino.conta) !== String(conta)) {
          throw new Error('Este rascunho não pode ser enviado para essa conta ou já foi enviado.');
        }
        return { d, r };
      };
      const inicial = lerLinha().r;
      if (exigeConferencia(inicial)) throw new Error(textoConferencia(inicial));
      let iniciou = false, ids = [];
      try {
        const res = await executar({
          async antesCriar() {
            const {d, r} = lerLinha();
            if (!iniciou && exigeConferencia(r)) throw new Error(textoConferencia(r));
            r.envio = { iniciado: true, ids: [...ids] };
            if (!gravar(d)) throw new Error('Não consegui guardar o controle da cópia. Nada novo foi enviado.');
            if (!iniciou && (db || typeof window !== 'undefined')) {
              if (!db || raiz._portalConfig) throw new Error('Não consegui reservar a cópia no servidor. Nada novo foi enviado.');
              // Chave única permanente da tentativa; outro dispositivo não pode repetir o mesmo rascunho.
              const {error} = await prazo(db.from('glr_storage').insert({chave, dados: { ids: [] }, atualizado_em: new Date().toISOString()}));
              if (error) {
                if (error.code === '23505') {
                  const {data} = await prazo(db.from('glr_storage').select('dados').eq('chave', chave).maybeSingle());
                  const atual = lerLinha();
                  atual.r.envio = { iniciado: true, ids: Array.isArray(data?.dados?.ids) ? data.dados.ids : [] };
                  gravar(atual.d);
                }
                throw new Error('Não consegui reservar esta cópia no servidor. Nenhum novo anúncio foi enviado por esta tentativa.');
              }
            }
            iniciou = true;
          },
          async registrarCriado(idCriado) {
            const {d, r} = lerLinha();
            ids = [...new Set([...ids, String(idCriado)])];
            r.envio = { iniciado: true, ids: [...ids] };
            if (!gravar(d)) throw new Error('Não consegui guardar o ID confirmado: ' + idCriado);
            if (db) {
              const {data,error} = await prazo(db.from('glr_storage').update({dados:{ids:[...ids]}, atualizado_em:new Date().toISOString()})
                .eq('chave',chave).select('chave').maybeSingle());
              if (error || !data) throw new Error('O servidor não confirmou que guardou o ID: ' + idCriado);
            }
          }
        });
        if (!iniciou || !ids.length || !marcarPublicado(id, res, pausado)) throw new Error('Não consegui confirmar e salvar o resultado da cópia.');
        return res;
      } catch (e) {
        const {d, r} = lerLinha();
        r.status = 'erro'; r.erro = String(e.message || e).slice(0, 300); r.erroEm = Date.now();
        r.erroAntesDoEnvio = !iniciou && !r.envio?.iniciado;
        if (iniciou) r.envio = { iniciado: true, ids };
        gravar(d);
        if (exigeConferencia(r)) throw new Error(`${textoConferencia(r)} Motivo: ${r.erro}`);
        throw e;
      }
    };
    return raiz.navigator?.locks ? raiz.navigator.locks.request('glr-copia:' + id, rodar) : rodar();
  }

  // O Criador grava de volta no rascunho as mudanças feitas ao revisar (fotos das variações, ficha, preço…)
  function atualizar(id, estado, pend) {
    const d = ler(), r = d.itens.find(x => x.id === id); if (!r || r.status === 'publicado' || exigeConferencia(r)) return false;
    r.estado = estado; if (pend) r.pend = pend.map(x => ({ t: x.t, leve: !!x.leve })); r.editado = Date.now();
    if (r.status === 'erro') { r.status = 'rascunho'; delete r.erro; }
    return gravar(d);
  }
  // fotos de cada opção do 1º eixo, para a lista de rascunhos
  function fotosOpcoes(estado) {
    const e0 = (estado.vars?.eixos || [])[0]; if (!estado.vars?.ativo || !e0) return [];
    const ls = Object.entries(estado.vars.linhas || {});
    return e0.valores.map(v => { const l = ls.find(([k, x]) => k.split(' | ')[0] === v && x.foto !== '' && x.foto != null); const i = l ? parseInt(l[1].foto) : NaN; return { valor: v, url: isFinite(i) ? estado.fotos[i]?.url || null : null }; });
  }

  // falha ao criar no marketplace: o motivo fica no rascunho (aba Rascunhos → Com erro)
  function marcarErro(id, msg) {
    const d = ler(), r = d.itens.find(x => x.id === id); if (!r || r.status === 'publicado') return;
    Object.assign(r, { status: 'erro', erro: String(msg || 'erro').slice(0, 300), erroEm: Date.now() });
    gravar(d);
  }

  const api = { K, tipoOposto, atualizar, marcarErro, exigeConferencia, textoConferencia, publicarRascunho, fotosOpcoes, TITULO_MAX, FOTOS_MAX, norm, textoPlano, cortarTitulo, deML, deShopee, deTikTok, paraEstado, casarFicha, compactarCanal, ler, gravar, marcarPublicado };
  raiz.GLRCopia = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
