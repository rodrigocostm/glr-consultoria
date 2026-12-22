// ============================================================
// GLR Consultoria — Fábrica de Anúncios em lote (motor)
// ------------------------------------------------------------
// Um item = um produto a anunciar em uma ou mais lojas (glr_fabrica_itens).
//   envio (cliente no portal ou equipe) → gerar → revisar → [cliente aprova] → publicar
// gerar: título por canal e descrição com SEO (api/anuncio-seo), categoria e ficha de
//   cada canal, preço pela margem desejada sobre o custo do GLR e fotos com IA a partir
//   da foto real (api/generate-photo). Foto que falha não trava o item: seguem as reais.
// publicar: mesmo motor do Criador (js/anuncio-publicar.js). Cada loja é reservada no
//   banco antes do envio, e uma loja que já recebeu envio nunca é reenviada sozinha:
//   se o canal não confirmar, ela fica "conferir".
// Nada aqui decide sozinho: a tela chama gerar e publicar depois do clique da equipe.
// ============================================================
(function (raiz) {
  const P = raiz.GLRPublicar || (typeof require !== 'undefined' ? require('./anuncio-publicar') : null);
  const STATUS = { recebido: 'Recebido', gerando: 'Gerando', revisar: 'Para revisar', aprovacao: 'Com o cliente', ajuste: 'Cliente pediu ajuste', aprovado: 'Aprovado', publicando: 'Publicando', publicado: 'Publicado', erro: 'Com erro', descartado: 'Descartado' };
  const FOTOS = { fundo_branco: 'Capa com fundo branco', ambientada: 'Ambientada', detalhe: 'Detalhe de perto', angulo: 'Outro ângulo', uso: 'Em uso' };
  const num = v => { if (typeof v === 'number') return isFinite(v) ? v : null; let s = String(v ?? '').replace(/[R$\s]/g, ''); if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.'); const n = parseFloat(s); return isFinite(n) ? n : null; };
  const norm = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  const dado = r => r?.data ?? r;
  const partes = d => { const i = String(d).indexOf(':'); return { mkt: d.slice(0, i), conta: d.slice(i + 1) }; };

  // ── Entrada ──
  function faltaEntrada(e, fotos) {
    const f = [];
    if (!String(e?.nome || '').trim()) f.push('nome do produto');
    if (!(fotos || []).length) f.push('pelo menos uma foto');
    if (!(num(e?.custo) > 0)) f.push('custo');
    if (num(e?.estoque) == null) f.push('estoque');
    if (![e?.peso, e?.compr, e?.larg, e?.alt].every(x => num(x) > 0)) f.push('peso e medidas da embalagem');
    return f;
  }
  // Colar da planilha: 1ª linha com os nomes das colunas; uma linha por produto
  const COLUNAS = { nome: /^(nome|produto|titulo)/, sku: /^(sku|codigo)/, marca: /^marca/, gtin: /^(ean|gtin|codigo de barras)/, custo: /^custo/, preco: /^preco/, estoque: /^(estoque|qtd|quantidade)/, peso: /^peso/, compr: /^compr/, larg: /^larg/, alt: /^alt/, descricao: /^(descr|detalhe)/, obs: /^obs/, fotos: /^(foto|imagem|imagens)/ };
  function lerColado(txt) {
    const ls = String(txt || '').split(/\r?\n/).filter(l => l.trim()); if (ls.length < 2) return { itens: [], erro: 'Cole a linha de títulos e pelo menos um produto.' };
    const sep = ls[0].includes('\t') ? '\t' : ';', cab = ls[0].split(sep).map(norm), idx = {}, usadas = new Set();
    // "código de barras" antes de "código", para não cair no SKU
    for (const k of ['gtin', ...Object.keys(COLUNAS).filter(k => k !== 'gtin')]) { const i = cab.findIndex((c, n) => !usadas.has(n) && COLUNAS[k].test(c)); if (i >= 0) { idx[k] = i; usadas.add(i); } }
    if (idx.nome == null) return { itens: [], erro: 'Não achei a coluna do nome do produto.' };
    return { itens: ls.slice(1).map(l => { const c = l.split(sep), e = {}; for (const [k, i] of Object.entries(idx)) if (k !== 'fotos') e[k] = String(c[i] ?? '').trim();
      return { entrada: e, fotos: idx.fotos == null ? [] : String(c[idx.fotos] || '').split(/[\s,|]+/).filter(u => /^https:\/\//.test(u)).slice(0, 9).map(url => ({ url })) }; }).filter(x => x.entrada.nome) };
  }
  // custo já cadastrado no GLR: mesmo cliente e mesmo SKU; dois custos diferentes para o SKU = não escolhe
  function custoDoGLR(produtos, clienteId, sku) {
    const s = norm(sku); if (!s) return null;
    const v = [...new Set((produtos || []).filter(p => String(p.clienteId) === String(clienteId) && norm(p.sku) === s && num(p.custo) > 0).map(p => Math.round((num(p.custo) + (num(p.custoExtra) || 0)) * 100) / 100))];
    return v.length === 1 ? v[0] : null;
  }

  // ── Preço ──
  function contaPreco({ mkt, preco, custo, aliquota = 0, frete = 0, taxaApi }) {
    const t = P.taxaCanal(mkt, preco, { taxaApi });
    const lucro = preco - preco * (t.c + aliquota) / 100 - t.f - frete - custo;
    return { lucro: Math.round(lucro * 100) / 100, margem: Math.round(lucro / preco * 1000) / 10, comissao: t.c, fixa: t.f, estimada: t.est };
  }
  // menor preço terminado em ,90 que dá a margem; testa de verdade porque a taxa muda por faixa
  function precoParaMargem({ mkt, custo, aliquota = 0, frete = 0, margem, taxaApi }) {
    if (!(custo > 0)) return null;
    const c = taxaApi?.c ?? 0, dem = 1 - ((mkt === 'shopee' ? 14 : mkt === 'tiktok' ? 12 : c || 12) + aliquota + margem) / 100;
    if (dem <= 0.02) return null;
    for (let p = Math.max(1, Math.floor(custo)) + 0.9, n = 0; n < 20000 && p < custo / dem * 3 + 300; p += 1, n++) {
      const pr = Math.round(p * 100) / 100, fr = mkt === 'ml' && pr < 79 ? 0 : frete;
      if (contaPreco({ mkt, preco: pr, custo, aliquota, frete: fr, taxaApi: taxaApi ? { ...taxaApi, preco: pr, f: pr < 79 ? taxaApi.f || 6.25 : 0 } : null }).margem >= margem) return pr;
    }
    return null;
  }

  // ── Ficha técnica ──
  const unidadeBoa = a => { const u = a.unidades || []; return u.find(x => x === 'cm') || u.find(x => x === 'kg') || a.unidade || u[0]; };
  function aplicarValores(cn, valores) {
    let n = 0; const todos = [...(cn.req || []), ...(cn.opt || [])];
    for (const [id, v] of Object.entries(valores || {})) {
      const a = todos.find(x => String(x.id) === String(id)); if (!a || v == null || v === '') continue;
      if (a.tipo === 'lista' || a.tipo === 'multi') { const o = (a.opcoes || []).find(o => norm(o.nome) === norm(v)); if (!o) continue; cn.vals[a.id] = a.tipo === 'multi' ? [String(o.id)] : String(o.id); }
      else if (a.tipo === 'numero') { const m = String(v).trim().match(/^(-?[\d.,]+)\s*(.*)$/); if (!m || num(m[1]) == null) continue; cn.vals[a.id] = { num: String(num(m[1])), unit: (a.unidades || []).find(u => norm(u) === norm(m[2])) || unidadeBoa(a) }; }
      else { const max = P.limiteTexto('ml', a); if (max && String(v).length > max) continue; cn.vals[a.id] = String(v); }
      n++;
    }
    return n;
  }
  function preencherConhecidos(m, cn, e) {
    const v = {};
    for (const a of [...cn.req, ...cn.opt]) {
      if (e.marca && (/^BRAND$/i.test(String(a.id)) || /^marca$/i.test(a.nome))) v[a.id] = e.marca;
      const med = { PACKAGE_HEIGHT: e.alt, PACKAGE_WIDTH: e.larg, PACKAGE_LENGTH: e.compr }[a.id];
      if (num(med) > 0) v[a.id] = `${num(med)} cm`;
      if (a.id === 'PACKAGE_WEIGHT' && num(e.peso) > 0) v[a.id] = a.unidades?.includes('kg') ? `${num(e.peso)} kg` : `${Math.round(num(e.peso) * 1000)} g`;
    }
    aplicarValores(cn, v);
    if (m === 'shopee' && e.marca && !cn.marcaId) { const b = (cn.marcas || []).find(b => norm(b.original_brand_name || b.display_brand_name) === norm(e.marca)); if (b) cn.marcaId = String(b.brand_id); }
  }
  // guarda só o necessário: campo vazio obrigatório mantém as opções para a revisão escolher
  function compactar(cn) {
    const val = a => cn.vals?.[a.id], so = a => { const v = val(a), esc = v == null ? null : (Array.isArray(v) ? v : [v]).map(String); return { id: a.id, nome: a.nome, obrig: !!a.obrig, tipo: a.tipo, unidades: a.unidades, unidade: a.unidade, max: a.max, opcoes: esc ? (a.opcoes || []).filter(o => esc.includes(String(o.id))) : (a.opcoes || []).slice(0, 150) }; };
    const marca = (cn.marcas || []).find(b => String(b.brand_id) === String(cn.marcaId));
    return { cat: cn.cat, preco: cn.preco ?? '', titulo: cn.titulo || '', tipo: cn.tipo, vals: cn.vals, req: (cn.req || []).map(so), opt: (cn.opt || []).filter(a => P.preenchido(cn, a)).map(so), mapaEixo: {},
      marcas: marca ? [marca] : cn.marcaObrig ? (cn.marcas || []).slice(0, 100).map(b => ({ brand_id: b.brand_id, original_brand_name: b.original_brand_name })) : [], marcaId: cn.marcaId || '', marcaObrig: !!cn.marcaObrig, conta: cn.conta || null, aviso: cn.aviso || '' };
  }

  // estado no formato do motor de publicação, para uma loja
  function estadoDe(item, destino) {
    const e = item.entrada || {}, cr = item.criacao || {}, { mkt } = partes(destino), s = v => String(num(v) ?? '');
    return { p: { titulo: cr.titulo || e.nome || '', descricao: cr.descricao || '', marca: e.marca || '', sku: e.sku || '', gtin: e.gtin || '', condicao: 'new', peso: s(e.peso), compr: s(e.compr), larg: s(e.larg), alt: s(e.alt), estoque: s(e.estoque), garantia: e.garantia || '' },
      fotos: (item.fotos || []).filter(f => !f.fora).map(f => ({ url: f.url, pub: f.url })), vars: { ativo: false, eixos: [], linhas: {} }, canal: { [mkt]: { cat: null, req: [], opt: [], vals: {}, preco: '', ...(cr.canais?.[destino] || {}) } } };
  }
  function pendencias(item) {
    if (!(item.destinos || []).length) return [{ t: 'Escolha as lojas' }];
    if (!item.criacao) return [{ t: 'Gere o anúncio' }];
    const vistos = new Set();
    return item.destinos.flatMap(d => P.pendencias(estadoDe(item, d), [partes(d).mkt])).filter(x => !vistos.has(x.t) && vistos.add(x.t));
  }
  const pronto = item => !pendencias(item).some(p => !p.leve);
  // lojas que ainda podem receber: quem já teve envio iniciado não volta sozinho
  const destinosLivres = item => (item.destinos || []).filter(d => !['enviando', 'ok', 'conferir'].includes(item.publicado?.[d]?.status));

  // ── Gerar ──
  // deps: { api(rota, corpo), call(acao, params), reduzir(url, max), subir(dataUrl), aliquota(destino), categoria(m, conta, termo, item), contasML, aoAndar(txt) }
  async function gerar(item, d, op = {}) {
    const e = item.entrada, andar = d.aoAndar || (() => {}), avisos = [];
    const falta = faltaEntrada(e, item.fotos).filter(x => x !== 'estoque' && !/peso/.test(x)); if (falta.length) throw new Error(`Falta ${falta.join(' e ')}.`);
    if (!item.destinos.length) throw new Error('Escolha as lojas.');
    const reais = item.fotos.filter(f => !f.ia), ref = await d.reduzir(reais[0]?.url || item.fotos[0].url, 1280);
    andar('título e descrição');
    const seo = await d.api('/api/anuncio-seo', { titulo: e.nome, descricao: [e.descricao, e.obs].filter(Boolean).join('\n'), marca: e.marca, foto: ref, contas: d.contasML || [],
      extras: [num(e.compr) > 0 && `embalagem ${num(e.compr)}x${num(e.larg)}x${num(e.alt)} cm`, num(e.peso) > 0 && `${num(e.peso)} kg`, e.garantia && `garantia ${e.garantia}`].filter(Boolean).join('; ') });
    const canais = {}, porMkt = {};
    for (const dest of item.destinos) {
      const { mkt, conta } = partes(dest); andar(`ficha e preço: ${P.MKTS[mkt]?.nome || mkt}`);
      const cn = { cat: null, req: [], opt: [], vals: {}, tipo: 'gold_special', titulo: mkt === 'ml' ? seo.titulos?.ml : seo.titulos?.[mkt] || '', preco: '' }, notas = [];
      try {
        cn.cat = porMkt[mkt]?.cat || await d.categoria(mkt, conta, seo.palavra_principal || e.nome, { titulo: cn.titulo || e.nome, descricao: seo.descricao });
        if (cn.cat) {
          Object.assign(cn, await P.ficha(mkt, conta, cn.cat, d.call));
          preencherConhecidos(mkt, cn, e);
          if (porMkt[mkt]) cn.vals = { ...porMkt[mkt].vals, ...cn.vals };
          else {
            const vazios = [...cn.req, ...cn.opt].filter(a => !P.preenchido(cn, a)).slice(0, 40);
            if (vazios.length) { const r = await d.api('/api/anuncio-seo', { acao: 'ficha', titulo: seo.titulos?.ml || e.nome, marca: e.marca, descricao: `${e.descricao || ''}\n${e.obs || ''}\n${seo.descricao || ''}`, embalagem: `${e.compr || '?'}x${e.larg || '?'}x${e.alt || '?'} cm, ${e.peso || '?'} kg`,
              campos: vazios.map(a => `${a.id} | ${a.nome}${a.tipo === 'numero' ? ` | número em ${a.unidades?.join('/') || a.unidade || ''}` : ''}${a.opcoes?.length ? ` | opções: ${a.opcoes.slice(0, 40).map(o => o.nome).join('; ')}` : ''}`).join('\n') }).catch(x => { notas.push(`Ficha não preenchida pela IA: ${x.message}`); return {}; }); aplicarValores(cn, r.valores); }
            porMkt[mkt] = { cat: cn.cat, vals: cn.vals };
          }
        } else notas.push('Categoria não encontrada');
      } catch (x) { notas.push(x.message); }
      const pr = await precificar(mkt, conta, cn, e, d);
      Object.assign(cn, { preco: pr.preco ?? '', conta: pr.conta, aviso: [...notas, ...(pr.aviso ? [pr.aviso] : [])].join('. ') });
      canais[dest] = compactar(cn);
    }
    const fotos = item.fotos.slice(), tipos = (op.fotos || []).filter(t => FOTOS[t] && !fotos.some(f => f.tipo === t));
    if (tipos.length) {
      andar(`${tipos.length} ${tipos.length === 1 ? 'foto' : 'fotos'} com IA`);
      const rs = await Promise.allSettled(tipos.map(async tipo => { const j = await d.api('/api/generate-photo', { image_base64: ref, product_name: e.nome, details: String(e.descricao || '').slice(0, 600), instrucoes: e.obs || '', stage: 'tipo', tipo }); const u = j.images?.[0]?.url; if (!u) throw new Error('sem imagem'); return { url: await d.subir(await d.reduzir(u, 1600)), ia: true, tipo }; }));
      rs.forEach((r, i) => { if (r.status === 'fulfilled') r.value.tipo === 'fundo_branco' ? fotos.unshift(r.value) : fotos.push(r.value); else avisos.push(`Foto "${FOTOS[tipos[i]]}" não saiu: ${r.reason?.message || r.reason}`); });
    }
    return { criacao: { em: new Date().toISOString(), titulo: seo.titulos?.ml || e.nome, descricao: seo.descricao || '', palavras: seo.palavras_chave || [], faltam: seo.faltam || [], canais, avisos }, fotos: fotos.slice(0, 10) };
  }
  // ML: taxa e frete grátis reais do canal no preço calculado; sem eles, estimativa avisada
  async function precificar(mkt, conta, cn, e, d) {
    const custo = num(e.custo), aliquota = d.aliquota(`${mkt}:${conta}`) || 0, margem = num(e.margem) ?? 15; let taxaApi = null, frete = 0, aviso = '';
    let preco = num(e.preco) > 0 ? num(e.preco) : precoParaMargem({ mkt, custo, aliquota, margem });
    if (mkt === 'ml' && preco > 0) for (let i = 0; i < 2; i++) {
      try {
        const r = dado(await d.call('ml_listing_fees', { price: preco, ...(cn.cat ? { category_id: cn.cat.id } : {}), listing_type_id: cn.tipo, meliUserId: conta, shipping_mode: 'me2', logistic_type: 'drop_off' }));
        const l = Array.isArray(r) ? r : r?.items || r?.results || [r], x = l.find(i => i?.listing_type_id === cn.tipo) || l[0], det = x?.sale_fee_details || {};
        if (x?.sale_fee_amount != null) { const f = num(det.fixed_fee) || 0; taxaApi = { preco, c: num(det.percentage_fee) ?? (num(x.sale_fee_amount) - f) / preco * 100, f }; }
      } catch (x) { aviso = 'Taxa do Mercado Livre estimada'; }
      const dims = [e.alt, e.larg, e.compr].map(num), g = Math.round((num(e.peso) || 0) * 1000);
      if (preco >= 79) {
        if (dims.every(x => x > 0) && g) try { const r = dado(await d.call('ml_shipping_options_free', { meliUserId: conta, dimensions: `${dims.join('x')},${g}`, item_price: preco, listing_type_id: cn.tipo, mode: 'me2', condition: 'new', free_shipping: true, ...(cn.cat ? { category_id: cn.cat.id } : {}) })); const v = num(r?.coverage?.all_country?.list_cost ?? r?.list_cost); if (v != null) frete = v; else aviso = 'Frete grátis do Mercado Livre não veio, confira a margem'; } catch (x) { aviso = 'Frete grátis do Mercado Livre não veio, confira a margem'; }
        else aviso = 'Sem peso e medidas o frete grátis não entrou na conta';
      } else frete = 0;
      if (num(e.preco) > 0) break;
      const novo = precoParaMargem({ mkt, custo, aliquota, margem, frete, taxaApi }); if (!novo || novo === preco) { preco = novo; break; } preco = novo;
    }
    if (!preco) return { preco: null, conta: null, aviso: `Não há preço que dê ${margem}% de margem com este custo` };
    const c = contaPreco({ mkt, preco, custo, aliquota, frete: mkt === 'ml' && preco < 79 ? 0 : frete, taxaApi: taxaApi ? { ...taxaApi, preco } : null });
    return { preco: String(preco), conta: { ...c, frete, aliquota, custo, ...(taxaApi ? { taxaApi: { c: taxaApi.c, f: taxaApi.f } } : {}) }, aviso };
  }
  // margem ao vivo quando a revisão muda o preço
  function margemCanal(item, destino) {
    const cn = item.criacao?.canais?.[destino], preco = num(cn?.preco), custo = num(item.entrada?.custo); if (!(preco > 0) || !(custo > 0)) return null;
    const c = cn.conta || {}, { mkt } = partes(destino);
    return contaPreco({ mkt, preco, custo, aliquota: c.aliquota || 0, frete: mkt === 'ml' && preco < 79 ? 0 : c.frete || 0, taxaApi: c.taxaApi ? { ...c.taxaApi, preco } : null });
  }

  // ── Publicar ──
  // deps: { call, reduzir, reservar(destino) → true só para quem conseguiu, gravar(destino, resultado) }
  async function publicar(item, d, { pausado = true } = {}) {
    if (!pronto(item)) throw new Error(pendencias(item).filter(p => !p.leve).map(p => p.t).join('; '));
    const out = {};
    for (const dest of destinosLivres(item)) {
      const { mkt, conta } = partes(dest), st = estadoDe(item, dest); let ids = [], enviou = false, r;
      if (!(await d.reservar(dest))) { out[dest] = { status: 'conferir', msg: 'Outra pessoa já está publicando este anúncio.' }; continue; }
      try {
        const res = await P.publicar(mkt, conta, st, { call: d.call, reduzir: d.reduzir, pausado, fotosPublicas: async () => st.fotos.map(f => f.pub),
          antesCriar: async () => { enviou = true; }, registrarCriado: async id => { ids = [...new Set([...ids, String(id)])]; await d.gravar(dest, { status: 'enviando', ids }); } });
        r = { status: 'ok', ids, link: res.link || null, msg: res.txt, pausado, ...(res.aviso ? { aviso: true } : {}) };
      } catch (e) {
        // com ID criado: publicou e algo depois falhou. Enviou sem ID: o canal pode ter criado, só uma pessoa confere.
        const recusa = !ids.length && enviou && /inv[aá]lid|invalid|required|obrigat|validation|recus|not allowed|HTTP 4\d\d|\b400\b/i.test(e.message || '');
        r = { status: ids.length || (enviou && !recusa) ? 'conferir' : 'erro', ids, msg: String(e.message || e).slice(0, 300) };
      }
      out[dest] = { ...r, em: new Date().toISOString() }; await d.gravar(dest, out[dest]);
    }
    return out;
  }
  function statusFinal(item) {
    const v = (item.destinos || []).map(d => item.publicado?.[d]?.status);
    return v.length && v.every(s => s === 'ok') ? 'publicado' : 'erro';
  }
  const api = { STATUS, FOTOS, num, partes, faltaEntrada, lerColado, custoDoGLR, contaPreco, precoParaMargem, aplicarValores, compactar, estadoDe, pendencias, pronto, destinosLivres, gerar, margemCanal, publicar, statusFinal };
  raiz.GLRFabricaLote = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
