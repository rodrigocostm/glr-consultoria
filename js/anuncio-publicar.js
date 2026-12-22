// ============================================================
// GLR Consultoria — Publicação de anúncios (motor comum)
// ------------------------------------------------------------
// Antes ficava dentro do Criador de anúncios (js/pages-criador-anuncio.js).
// Agora o Criador e a tela Copiar anúncios (js/pages-copiar-anuncios.js) usam o
// mesmo motor: recebem o "estado" do anúncio no formato do Criador
//   { p: {titulo, descricao, marca, sku, gtin, condicao, peso, compr, larg, alt, estoque, garantia},
//     fotos: [{url, pub}], vars: {ativo, eixos:[{nome, valores}], linhas:{chave:{sku, preco, estoque, foto}}},
//     canal: { ml|shopee|tiktok: {cat, req, opt, vals, preco, titulo, tipo, mapaEixo, marcas, marcaId} } }
// e criam o anúncio na conta pedida. Nada aqui pergunta nada: quem chama confirma antes.
// pausado = true: o anúncio nasce fora do ar para revisão no canal
//   • TikTok: salvo como rascunho (save_mode AS_DRAFT) — não vai ao ar.
//   • Mercado Livre: criado e pausado logo em seguida (o ML não tem rascunho pela API).
//   • Shopee: criado e despublicado logo em seguida (a Shopee não tem rascunho pela API).
// ============================================================
(function (raiz) {
  const MKTS = {
    ml: { nome: 'Mercado Livre', tituloMax: 60, fotosMax: 10 },
    shopee: { nome: 'Shopee', tituloMax: 120, fotosMax: 9 },
    tiktok: { nome: 'TikTok Shop', tituloMax: 255, fotosMax: 9 },
  };
  const num = v => { const n = parseFloat(String(v ?? '').replace(',', '.')); return isFinite(n) ? n : null; };
  const h = t => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const dado = r => r?.data ?? r;

  function combos(st) {
    if (!st.vars?.ativo) return [];
    const eixos = st.vars.eixos.filter(e => String(e.nome || '').trim() && e.valores.length);
    if (!eixos.length) return [];
    let out = [[]];
    for (const e of eixos) out = out.flatMap(c => e.valores.map(v => [...c, v]));
    return out.map(vs => ({ chave: vs.join(' | '), valores: vs, eixos: eixos.map(e => e.nome), ...(st.vars.linhas?.[vs.join(' | ')] || {}) }));
  }
  // Foto de cada opção do 1º eixo (ex.: cada cor): índice em st.fotos ou null.
  // Shopee e TikTok mostram uma foto por opção do 1º eixo; o ML usa a foto de cada variação.
  function fotosDoEixo(st) {
    const cs = combos(st); if (!cs.length) return [];
    const e0 = st.vars.eixos.find(e => String(e.nome || '').trim() && e.valores.length);
    return e0.valores.map(v => { const c = cs.find(x => x.valores[0] === v && x.foto != null && x.foto !== '' && st.fotos[parseInt(x.foto)]); return { valor: v, foto: c ? parseInt(c.foto) : null }; });
  }
  const estoqueTotal = st => { const cs = combos(st); return cs.length ? cs.reduce((s, c) => s + (parseInt(c.estoque) || 0), 0) : parseInt(st.p.estoque) || 0; };
  const preenchido = (cn, a) => { const v = cn.vals?.[a.id]; if (v == null || v === '') return false; if (Array.isArray(v)) return v.length > 0; if (typeof v === 'object') return !!v.num; return true; };
  const nomeOpcao = (a, x) => (a.opcoes || []).find(o => String(o.id) === String(x))?.nome || String(x);
  const tituloDe = (st, m) => String(st.canal[m].titulo || st.p.titulo || '').trim().slice(0, MKTS[m].tituloMax);
  const precoVar = (st, m, c) => num(c.preco) || num(st.canal[m].preco);
  // 'max' das fichas antigas da Shopee era o número de opções selecionáveis, não de letras.
  function limiteTexto(m, a) {
    if (m !== 'ml' || a?.tipo !== 'texto' || !['number', 'string'].includes(typeof a.max)) return 0;
    const n = Number(a.max);
    return Number.isSafeInteger(n) && n > 0 ? n : 0;
  }
  function excessosFicha(m, cn) {
    if (!cn?.cat) return [];
    return [...(cn.req || []), ...(cn.opt || [])].flatMap(a => {
      const max = limiteTexto(m, a);
      return max && String(cn.vals?.[a.id] ?? '').length > max
        ? [`${MKTS[m].nome}: ${a.nome} deve ter até ${max} caracteres`] : [];
    });
  }

  function valsML(cn) {
    const out = [];
    for (const a of [...(cn.req || []), ...(cn.opt || [])]) {
      if (!preenchido(cn, a)) continue; const v = cn.vals[a.id];
      if (a.tipo === 'numero') out.push({ id: a.id, value_name: `${v.num} ${v.unit || ''}`.trim() });
      else if (a.tipo === 'lista') out.push({ id: a.id, value_name: nomeOpcao(a, v) });
      else if (a.tipo === 'multi') out.push({ id: a.id, value_name: (Array.isArray(v) ? v : [v]).map(x => nomeOpcao(a, x)).join(', ') });
      else out.push({ id: a.id, value_name: String(v) });
    }
    return out;
  }
  function valsShopee(cn) {
    const out = [];
    for (const a of [...(cn.req || []), ...(cn.opt || [])]) {
      if (!preenchido(cn, a)) continue; const v = cn.vals[a.id];
      if (a.tipo === 'lista') out.push({ attribute_id: a.id, attribute_value_list: [{ value_id: parseInt(v, 10) }] });
      else if (a.tipo === 'multi') out.push({ attribute_id: a.id, attribute_value_list: (Array.isArray(v) ? v : [v]).map(x => ({ value_id: parseInt(x, 10) })) });
      else if (a.tipo === 'numero') out.push({ attribute_id: a.id, attribute_value_list: [{ value_unit: v.unit, original_value_name: String(v.num) }] });
      else out.push({ attribute_id: a.id, attribute_value_list: [{ original_value_name: String(v) }] });
    }
    return out;
  }
  function valsTikTok(cn) {
    const out = [];
    for (const a of [...(cn.req || []), ...(cn.opt || [])]) {
      if (!preenchido(cn, a)) continue; const v = cn.vals[a.id];
      if (a.tipo === 'lista') out.push({ id: a.id, values: [{ id: String(v), name: nomeOpcao(a, v) }] });
      else if (a.tipo === 'multi') out.push({ id: a.id, values: (Array.isArray(v) ? v : [v]).map(x => ({ id: String(x), name: nomeOpcao(a, x) })) });
      else out.push({ id: a.id, values: [{ name: String(v) }] });
    }
    return out;
  }

  // O que impede publicar (leve = recomendado, o marketplace pode recusar)
  function pendencias(st, mkts) {
    const out = [], cs = combos(st), med = [st.p.peso, st.p.compr, st.p.larg, st.p.alt].every(x => num(x) > 0);
    if (!st.fotos.length) out.push({ passo: 1, t: 'Adicione pelo menos uma foto' });
    if (!String(st.p.titulo || '').trim()) out.push({ passo: 1, t: 'Escreva o título' });
    if (!String(st.p.descricao || '').trim()) out.push({ passo: 1, t: 'Escreva a descrição' });
    if (st.vars?.ativo && !cs.length) out.push({ passo: 2, t: 'Informe os valores das variações (ou desligue)' });
    if (!st.vars?.ativo && String(st.p.estoque ?? '').trim() === '') out.push({ passo: 1, t: 'Informe o estoque' });
    for (const m of mkts) {
      const cn = st.canal[m], M = MKTS[m];
      if (!cn.cat) out.push({ passo: 3, t: `${M.nome}: escolha a categoria` });
      else if ((cn.req || []).some(a => !preenchido(cn, a))) out.push({ passo: 3, t: `${M.nome}: ${cn.req.filter(a => !preenchido(cn, a)).length} campo(s) obrigatório(s) da ficha`, leve: true });
      for (const t of excessosFicha(m, cn)) out.push({ passo: 3, t });
      if (!(num(cn.preco) > 0)) out.push({ passo: 4, t: `${M.nome}: informe o preço` });
      if (m === 'ml' && cn.cat && cs.length && st.vars.eixos.some((e, i) => e.valores.length && !cn.mapaEixo?.[i])) out.push({ passo: 3, t: 'Mercado Livre: ligue cada variação a um campo do ML (ex.: Cor → Cor)' });
      if (m === 'shopee' && cn.cat && cn.marcaObrig && !cn.marcaId) out.push({ passo: 3, t: 'Shopee: escolha a marca (obrigatória nessa categoria)' });
      if (m === 'shopee' && String(st.p.descricao || '').trim() && String(st.p.descricao).trim().length < 10) out.push({ passo: 1, t: 'Shopee: a descrição precisa ter pelo menos 10 caracteres' });
      if (m === 'tiktok' || m === 'shopee') {
        const fe = fotosDoEixo(st), com = fe.filter(x => x.foto != null).length;
        if (com && com < fe.length) out.push({ passo: 2, t: `${M.nome}: ponha foto em todas as opções de ${st.vars.eixos[0].nome} ou em nenhuma (faltam ${fe.length - com}); senão as fotos das opções não vão`, leve: true });
      }
      if ((m === 'tiktok' || m === 'shopee') && !med) out.push({ passo: 1, t: `${M.nome}: peso e medidas da embalagem são obrigatórios` });
    }
    return out;
  }

  // ── Taxas por marketplace ─────────────────────────────────────
  function shopeeFaixa(v) {
    if (v < 8) return { c: 50, f: 0 };
    if (v < 80) return { c: 20, f: 4 };
    if (v < 100) return { c: 14, f: 16 };
    if (v < 200) return { c: 14, f: 20 };
    return { c: 14, f: 26 };
  }
  // ML: % e taxa fixa da API (última consulta para esse preço); sem ela, 12% (+ R$ 6,25 abaixo de R$ 79) estimado
  function taxaCanal(mkt, preco, cn) {
    if (!(preco > 0)) return { c: 0, f: 0, est: true };
    if (mkt === 'shopee') { const x = shopeeFaixa(preco); return { c: x.c, f: x.f, est: false }; }
    if (mkt === 'tiktok') return { c: 12, f: 5, est: false };
    const api = cn.taxaApi && Math.abs(cn.taxaApi.preco - preco) < 0.01 ? cn.taxaApi : null;
    if (api) return { c: api.c, f: api.f, est: false };
    return { c: cn.taxaApi?.c ?? 12, f: preco < 79 ? 6.25 : 0, est: true };
  }

  // Ficha técnica da categoria no canal: { req, opt, varAttrs, marcas?, marcaObrig? } com cada campo
  // { id, nome, obrig, tipo: lista|multi|numero|texto, opcoes:[{id,nome}], unidades, unidade }
  const FICHA = {
    async ml(conta, cat, call) {
      const r = await call('category_attributes', { categoryId: cat.id, meliUserId: conta });
      const d = dado(r), todos = Array.isArray(d) ? d : d?.items || r.items || [];
      const norm = a => ({ id: a.id, nome: a.name, obrig: !!(a.tags?.required || a.tags?.catalog_required), tipo: Array.isArray(a.values) && a.values.length ? (a.tags?.multivalued ? 'multi' : 'lista') : (a.value_type === 'number_unit' || a.value_type === 'number') ? 'numero' : 'texto',
        opcoes: (a.values || []).map(v => ({ id: v.id, nome: v.name })), unidades: (a.allowed_units || []).map(u => u.id), unidade: a.default_unit, dica: a.tooltip || a.hint || '', max: a.value_max_length });
      const ok = todos.filter(a => !a.tags?.hidden && !a.tags?.read_only && !['SELLER_SKU', 'GTIN', 'EMPTY_GTIN_REASON'].includes(a.id));
      const ehVar = a => a.tags?.variation_attribute || (a.tags?.allow_variations && !/^PACKAGE_/.test(a.id));
      const obrig = a => a.tags?.required || a.tags?.catalog_required;
      return { req: ok.filter(a => !ehVar(a) && obrig(a)).map(norm), opt: ok.filter(a => !ehVar(a) && !obrig(a)).map(norm), varAttrs: ok.filter(ehVar).map(norm) };
    },
    async shopee(conta, cat, call) {
      const [ra, rb] = await Promise.allSettled([
        call('shopee_get_attributes', { shopId: conta, category_id: cat.id }),
        call('shopee_get_brand_list', { shopId: conta, category_id: cat.id, offset: 0, page_size: 100, status: 1 }),
      ]);
      if (ra.status === 'rejected') throw ra.reason;
      const arv = dado(ra.value)?.response?.list?.[0]?.attribute_tree || ra.value.response?.list?.[0]?.attribute_tree || [];
      const pt = (x, d) => x?.multi_lang?.find(m => m.language === 'pt-BR')?.value || d;
      const norm = a => { const ops = (a.attribute_value_list || []).map(v => ({ id: v.value_id, nome: pt(v, v.name) })); const un = a.attribute_info?.attribute_unit_list || [];
        return { id: a.attribute_id, nome: pt(a, a.name), obrig: !!a.mandatory, tipo: ops.length ? (a.attribute_info?.input_type === 5 ? 'multi' : 'lista') : un.length ? 'numero' : 'texto', opcoes: ops, unidades: un, unidade: un[0], maxSelecoes: a.attribute_info?.max_value_count }; };
      const b = rb.status === 'fulfilled' ? (dado(rb.value)?.response || rb.value.response || {}) : {};
      return { req: arv.filter(a => a.mandatory).map(norm), opt: arv.filter(a => !a.mandatory).map(norm), varAttrs: [], marcas: b.brand_list || [], marcaObrig: !!b.is_mandatory };
    },
    async tiktok(conta, cat, call) {
      const r = await call('tiktok_listing_schemas', { category_ids: cat.id, open_id: conta });
      const sc = (dado(r)?.listing_schemas || r.listing_schemas || [])[0];
      const todos = (sc?.fields || []).find(f => f.id === 'product_attribute')?.complex_values || [];
      const obrig = a => a.rules?.some(x => x.type === 'REQUIRED' && x.value === 'true');
      const norm = a => ({ id: a.id, nome: a.name, obrig: !!obrig(a), tipo: a.options?.length ? (a.rules?.some(x => x.type === 'MULTI_INPUT' && x.value === 'true') ? 'multi' : 'lista') : 'texto', opcoes: (a.options || []).map(o => ({ id: o.id, nome: o.name })) });
      return { req: todos.filter(obrig).map(norm), opt: todos.filter(a => !obrig(a)).map(norm), varAttrs: [] };
    },
  };
  const ficha = (m, conta, cat, call) => FICHA[m](String(conta), cat, call || ((a, p) => raiz.MarketplaceAPI.call(a, p)));

  // deps: { call(acao, params), fotosPublicas() -> [url], reduzir(url, max) -> base64 | null, pausado }
  const registro = async (d, id) => {
    if (id == null || String(id).trim() === '' || String(id) === '0') throw new Error('O canal não confirmou o ID criado. Confira a loja de destino.');
    await d.registrarCriado?.(id);
  };
  const enviarCriacao = async (d, acao, params) => { await d.antesCriar?.(); return d.call(acao, params); };
  async function confirmarPausaML(d, conta, id) {
    const p = { meliUserId: conta, item_id: id };
    try { await d.call('pause_item', p); } catch (e) { /* a leitura abaixo confirma o estado real */ }
    try {
      const r = dado(await d.call('get_item', p));
      return String(r?.id) === String(id) && String(r?.status).toLowerCase() === 'paused';
    } catch (e) { return false; }
  }
  const PUB = {
    async ml(st, conta, d) {
      const cn = st.canal.ml, base = { meliUserId: conta, category_id: cn.cat.id, condition: st.p.condicao, listing_type_id: cn.tipo || 'gold_special', description: st.p.descricao, ...(st.p.garantia ? { warranty: st.p.garantia } : {}) };
      const attrsBase = valsML(cn);
      attrsBase.push(String(st.p.gtin || '').trim() ? { id: 'GTIN', value_name: String(st.p.gtin).trim() } : { id: 'EMPTY_GTIN_REASON', value_name: 'O produto não tem código cadastrado' });
      // contas no modelo de user products exigem family_name; as antigas, title
      const criar = async corpo => {
        try { return dado(await enviarCriacao(d, 'create_item', { ...corpo, family_name: tituloDe(st, 'ml') })); }
        catch (e) { if (/\bfamily_name\b.{0,45}(?:not allowed|not supported|invalid|não permitido)|\btitle\b.{0,45}(?:required|obrigatório)/i.test(e.message)) return dado(await enviarCriacao(d, 'create_item', { ...corpo, title: tituloDe(st, 'ml') })); throw e; }
      };
      const fotos = (await d.fotosPublicas()).slice(0, MKTS.ml.fotosMax), cs = combos(st);
      const pics = l => l.slice(0, MKTS.ml.fotosMax).map(u => ({ source: u }));
      const fotoDaVar = c => { const i = parseInt(c.foto); return isFinite(i) && st.fotos[i] ? st.fotos[i].pub || null : null; };
      const ids = [], semPausa = []; let link = null;
      const registrar = async r => {
        if (!r?.id) throw new Error('O Mercado Livre não confirmou o ID criado. Confira a loja de destino.');
        ids.push(r.id); link = link || r.permalink;
        try { await registro(d, r.id); } finally {
          if (r.id && d.pausado && !(await confirmarPausaML(d, conta, r.id))) semPausa.push(r.id);
        }
      };
      if (!cs.length) {
        const r = await criar({ ...base, price: num(cn.preco), available_quantity: parseInt(st.p.estoque) || 0, pictures: pics(fotos), attributes: [...attrsBase, ...(st.p.sku ? [{ id: 'SELLER_SKU', value_name: st.p.sku }] : [])] });
        await registrar(r);
      } else {
        for (const c of cs) {
          if (d.antesCriar && semPausa.length) throw new Error('Pausa não confirmada no Mercado Livre: ' + semPausa.join(', '));
          const va = c.valores.map((v, i) => cn.mapaEixo?.[i] ? { id: cn.mapaEixo[i], value_name: v } : null).filter(Boolean);
          const capa = fotoDaVar(c);
          const r = await criar({ ...base, price: precoVar(st, 'ml', c), available_quantity: parseInt(c.estoque) || 0, pictures: pics(capa ? [capa, ...fotos.filter(u => u !== capa)] : fotos), attributes: [...attrsBase, ...va, ...(c.sku ? [{ id: 'SELLER_SKU', value_name: c.sku }] : [])] });
          await registrar(r);
        }
      }
      const foraDoAr = !!d.pausado && ids.length > 0 && !semPausa.length;
      const pausa = !d.pausado ? '' : foraDoAr ? ' — pausa confirmada pelo Mercado Livre' : ` — pausa não confirmada para ${semPausa.join(', ')}. Confira a loja no Mercado Livre.`;
      const txt = ids.length > 1 ? `${ids.length} anúncios da mesma família (${ids.join(', ')})` : String(ids[0]);
      return { id: ids[0], ids, link, txt: txt + pausa, aviso: !!semPausa.length, foraDoAr };
    },
    async shopee(st, conta, d) {
      const cn = st.canal.shopee, cs = combos(st);
      const marca = (cn.marcas || []).find(b => String(b.brand_id) === String(cn.marcaId));
      // Shopee: cada foto sobe na loja de destino (shopee_upload_image) e vira image_id
      const urls = await d.fotosPublicas(), ids = [];
      for (const u of urls.slice(0, MKTS.shopee.fotosMax)) {
        const up = dado(await d.call('shopee_upload_image', { shopId: conta, image_url: u }));
        const id = up?.response?.image_info?.image_id || up?.image_info?.image_id || up?.image_id || up?.response?.image_id;
        if (id) ids.push(id);
      }
      if (!ids.length) throw new Error('a Shopee não aceitou nenhuma foto');
      const body = { shopId: conta, item_name: tituloDe(st, 'shopee'), description: st.p.descricao, category_id: parseInt(cn.cat.id, 10), original_price: num(cn.preco), stock: estoqueTotal(st), condition: st.p.condicao === 'used' ? 'USED' : 'NEW', image: { image_id_list: ids } };
      if (st.p.sku) body.item_sku = st.p.sku; if (String(st.p.gtin || '').trim()) body.gtin_code = String(st.p.gtin).trim();
      if (num(st.p.peso)) body.weight = num(st.p.peso);
      if ([st.p.compr, st.p.larg, st.p.alt].every(x => num(x) > 0)) body.dimension = { package_length: num(st.p.compr), package_width: num(st.p.larg), package_height: num(st.p.alt) };
      body.brand = marca ? { brand_id: marca.brand_id, original_brand_name: marca.original_brand_name } : { brand_id: 0, original_brand_name: 'NoBrand' };
      const at = valsShopee(cn); if (at.length) body.attribute_list = at;
      const r = dado(await enviarCriacao(d, 'shopee_create_item', body));
      const itemId = r?.response?.item_id || r?.item_id;
      const link = itemId ? `https://shopee.com.br/product/${conta}/${itemId}` : null;
      let txt = String(itemId), aviso = false, foraDoAr = false;
      try { await registro(d, itemId); } finally {
        // Tenta despublicar antes de configurar as variações e confirma pela leitura do item.
        if (d.pausado && itemId) {
          try { await d.call('shopee_unlist_item', { shopId: conta, params: { item_list: [{ item_id: Number(itemId), unlist: true }] } }); } catch (e) {}
          try {
            const info = dado(await d.call('shopee_get_items_batch', { shopId: conta, item_id_list: [Number(itemId)] }));
            const item = (info?.response?.item_list || info?.item_list || []).find(i => String(i.item_id) === String(itemId));
            foraDoAr = String(item?.item_status || '').toUpperCase() === 'UNLIST';
          } catch (e) {}
        }
      }
      if (cs.length && itemId) {
        const eixos = st.vars.eixos.filter(e => String(e.nome || '').trim() && e.valores.length);
        // foto de cada opção do 1º eixo (a Shopee mostra a foto ao escolher a cor); ela quer foto em todas ou em nenhuma
        const urlOpcao = v => { const c = cs.find(x => x.valores[0] === v && x.foto != null && x.foto !== ''); const i = c ? parseInt(c.foto) : NaN; return isFinite(i) ? st.fotos[i]?.pub || null : null; };
        try {
          const us = eixos[0].valores.map(urlOpcao), imgs = [];
          if (us.every(Boolean)) for (const u of us) {
            try { const up = dado(await d.call('shopee_upload_image', { shopId: conta, image_url: u })); imgs.push(up?.response?.image_info?.image_id || up?.image_info?.image_id || null); } catch (e) { imgs.push(null); }
          }
          const todas = imgs.length === us.length && imgs.every(Boolean);
          const opc0 = eixos[0].valores.map((v, k) => ({ option: String(v).slice(0, 20), ...(todas ? { image: { image_id: imgs[k] } } : {}) }));
          const varRes = dado(await d.call('shopee_init_variation', { shopId: conta, params: {
            item_id: itemId,
            tier_variation: eixos.map((e, k) => ({ name: e.nome.slice(0, 14), option_list: k === 0 ? opc0 : e.valores.map(v => ({ option: String(v).slice(0, 20) })) })),
            model: cs.map(c => ({ tier_index: c.valores.map((v, i) => eixos[i].valores.indexOf(v)), original_price: precoVar(st, 'shopee', c), model_sku: c.sku || '', seller_stock: [{ stock: parseInt(c.estoque) || 0 }] })),
          } }));
          if (varRes?.error || varRes?.response?.failure_list?.length) throw new Error('A Shopee recusou a configuração das variações.');
          txt = `${itemId} · ${cs.length} variações`;
        } catch (e) { txt = `${itemId} — criado, mas as variações falharam: ${e.message}. Ajuste no painel da Shopee.`; aviso = true; }
      }
      if (d.pausado) {
        txt += foraDoAr ? ' — despublicação confirmada pela Shopee' : ' — despublicação não confirmada. Confira a loja na Shopee.';
        aviso ||= !foraDoAr;
      }
      return { id: itemId, ids: [itemId], link, txt, aviso, foraDoAr };
    },
    async tiktok(st, conta, d) {
      const cn = st.canal.tiktok, cs = combos(st);
      const wr = dado(await d.call('tiktok_get_warehouses', { open_id: conta }));
      const vend = (wr?.warehouses || []).filter(w => w.type === 'SALES_WAREHOUSE'); const wh = (vend.find(w => w.is_default) || vend[0])?.id;
      if (!wh) throw new Error('a loja não tem armazém de vendas ativo');
      const imagens = [];
      for (const u of (await d.fotosPublicas()).slice(0, MKTS.tiktok.fotosMax)) {
        let up = await d.call('tiktok_upload_image', { open_id: conta, image_url: u, use_case: 'MAIN_IMAGE' }).then(dado).catch(() => null);
        if (!up?.uri && d.reduzir) { const f = st.fotos.find(x => x.pub === u); const b64 = f ? await d.reduzir(f.url, 1200) : null; if (b64) up = dado(await d.call('tiktok_upload_image', { open_id: conta, image_base64: b64, use_case: 'MAIN_IMAGE' })); }
        if (up?.uri) imagens.push({ uri: up.uri });
      }
      if (!imagens.length) throw new Error('nenhuma foto foi aceita');
      const gtin = String(st.p.gtin || '').trim();
      // foto de cada opção do 1º eixo (sku_img): o TikTok quer em todas as opções ou em nenhuma
      const imgOpcao = {};
      const fe = fotosDoEixo(st);
      if (fe.length && fe.every(x => x.foto != null)) {
        const porUrl = {};
        for (const x of fe) {
          const u = st.fotos[x.foto]?.pub; if (!u) continue;
          if (!porUrl[u]) porUrl[u] = await d.call('tiktok_upload_image', { open_id: conta, image_url: u, use_case: 'ATTRIBUTE_IMAGE' }).then(dado).catch(() => null);
          if (porUrl[u]?.uri) imgOpcao[x.valor] = porUrl[u].uri;
        }
        if (Object.keys(imgOpcao).length !== fe.length) for (const k of Object.keys(imgOpcao)) delete imgOpcao[k];
      }
      const sku = (c, preco, q) => ({ seller_sku: c?.sku || st.p.sku || undefined, price: { amount: String(preco), currency: 'BRL' }, inventory: [{ warehouse_id: wh, quantity: q }], ...(gtin && !c ? { identifier_code: { code: gtin } } : {}),
        ...(c ? { sales_attributes: c.valores.map((v, i) => ({ name: c.eixos[i], value_name: v, ...(i === 0 && imgOpcao[v] ? { sku_img: { uri: imgOpcao[v] } } : {}) })) } : {}) });
      const body = { title: tituloDe(st, 'tiktok'), description: h(st.p.descricao).replace(/\n/g, '<br>'), category_id: cn.cat.id, main_images: imagens,
        package_weight: { value: String(num(st.p.peso) || 0), unit: 'KILOGRAM' }, package_dimensions: { length: String(num(st.p.compr) || 0), width: String(num(st.p.larg) || 0), height: String(num(st.p.alt) || 0), unit: 'CENTIMETER' },
        skus: cs.length ? cs.map(c => sku(c, precoVar(st, 'tiktok', c), parseInt(c.estoque) || 0)) : [sku(null, num(cn.preco), parseInt(st.p.estoque) || 0)] };
      const at = valsTikTok(cn); if (at.length) body.product_attributes = at;
      if (d.pausado) body.save_mode = 'AS_DRAFT';
      const r = dado(await enviarCriacao(d, 'tiktok_create_product', { open_id: conta, body }));
      await registro(d, r?.product_id);
      return { rascunhoCanal: !!d.pausado, id: r?.product_id, ids: r?.product_id ? [r.product_id] : [], link: null, txt: String(r?.product_id || 'criado') + (d.pausado ? ' — salvo como rascunho no TikTok' : '') };
    },
  };
  async function publicar(m, conta, st, deps) {
    if (!PUB[m]) throw new Error('canal sem publicação');
    const [excesso] = excessosFicha(m, st.canal[m]);
    if (excesso) throw new Error(excesso);
    return PUB[m](st, String(conta), { call: (a, p) => raiz.MarketplaceAPI.call(a, p), ...deps });
  }

  const api = { MKTS, taxaCanal, ficha, combos, fotosDoEixo, estoqueTotal, preenchido, nomeOpcao, valsML, valsShopee, valsTikTok, limiteTexto, excessosFicha, pendencias, publicar, _PUB: PUB };
  raiz.GLRPublicar = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
