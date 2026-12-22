// ============================================================
// GLR Consultoria — Fábrica em lote (equipe) e Enviar produtos (portal)
// ------------------------------------------------------------
// Equipe (#fabrica-lote): recebe os envios dos clientes, cadastra ou cola da planilha,
//   gera em lote, revisa um a um e publica os prontos. Motor em js/fabrica-lote.js.
// Cliente (#enviar-produtos): manda produto com foto e dados, acompanha e aprova.
// Publicar sempre pede confirmação e, por padrão, cria fora do ar para conferir.
// ============================================================
window.GLRFabLote = (function () {
  const F = window.GLRFabricaLote, P = window.GLRPublicar;
  const esc = v => (window.glrEsc ? window.glrEsc(v) : String(v ?? ''));
  const brl = v => v == null ? '—' : 'R$ ' + (+v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const lerJSON = (k, d) => { try { return JSON.parse(localStorage.getItem(k) || '') ?? d; } catch (e) { return d; } };
  const aviso = (t, tipo = 'info') => GLR.avisar(t, tipo);
  const agora = () => new Date().toISOString();
  const CANAIS = { meli: 'ml', ml: 'ml', mercadolivre: 'ml', shopee: 'shopee', tiktok: 'tiktok', tiktok_shop: 'tiktok' };
  const META = 150;
  const st = { lista: [], sel: new Set(), filtro: 'fazer', aberto: null, carregando: true, erro: '', rodando: null, margem: 15, fotos: new Set(['fundo_branco', 'ambientada', 'detalhe']), pausado: true, meta: null, email: '' };
  const GRUPOS = { fazer: ['Para gerar', ['recebido', 'gerando', 'ajuste']], revisar: ['Para revisar', ['revisar', 'erro', 'publicando']], cliente: ['Com o cliente', ['aprovacao']], publicar: ['Aprovados', ['aprovado']], publicado: ['Publicados', ['publicado']], fora: ['Descartados', ['descartado']] };

  // ── lojas ──
  function lojasDe(cid) {
    const v = lerJSON('glr_mc_vinculos', {})[String(cid)] || [], inat = lerJSON('glr_contas_inativas', {});
    return v.map(c => { const mkt = CANAIS[String(c.marketplace || '').toLowerCase()]; if (!mkt) return null;
      const id = String(mkt === 'ml' ? (c.param_to_use?.meliUserId || c.external_id) : mkt === 'shopee' ? (c.param_to_use?.shopId || c.external_id) : c.external_id); return { d: `${mkt}:${id}`, mkt, id }; }).filter(x => x && !inat[x.d]);
  }
  const nomeLoja = d => { const { mkt, conta } = F.partes(d); let n = ''; try { n = GLR.nomeConta(mkt, conta) || ''; } catch (e) {} const m = P.MKTS[mkt]?.nome || mkt; return n && n !== conta ? (n.includes(m) ? n : `${m} · ${n}`) : `${m} · ${conta}`; };
  // sem escolha, uma loja por canal: replicar em todas as lojas é decisão de quem revisa
  const padrao = cid => { const vis = new Set(); return lojasDe(cid).filter(l => !vis.has(l.mkt) && vis.add(l.mkt)).map(l => l.d); };
  const nomeCli = id => (GLR.clientes || []).find(c => String(c.id) === String(id))?.nome || 'Cliente';

  // ── arquivos e chamadas ──
  function reduzir(url, max = 1280) {
    return new Promise(ok => { const im = new Image(); im.crossOrigin = 'anonymous';
      im.onload = () => { try { const k = Math.min(1, max / Math.max(im.width, im.height)), c = document.createElement('canvas'); c.width = Math.round(im.width * k); c.height = Math.round(im.height * k); const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(im, 0, 0, c.width, c.height); ok(c.toDataURL('image/jpeg', 0.88)); } catch (e) { ok(null); } };
      im.onerror = () => ok(null); im.src = url; });
  }
  async function subir(cid, dataUrl) {
    if (!dataUrl) throw new Error('Não consegui ler esta foto. Use JPEG ou PNG.');
    const blob = await (await fetch(dataUrl)).blob(), nome = `${cid}/${crypto.randomUUID()}.jpg`;
    const { error } = await _sb.storage.from('fabrica').upload(nome, blob, { contentType: 'image/jpeg', cacheControl: '31536000' });
    if (error) throw new Error('A foto não subiu: ' + error.message);
    return _sb.storage.from('fabrica').getPublicUrl(nome).data.publicUrl;
  }
  async function subirArquivos(cid, files, max = 9) {
    const out = [];
    for (const f of [...files].filter(f => f.type.startsWith('image/')).slice(0, max)) { const u = URL.createObjectURL(f); try { out.push({ url: await subir(cid, await reduzir(u, 1600)) }); } finally { URL.revokeObjectURL(u); } }
    return out;
  }
  async function api(rota, corpo) {
    const r = await window.glrApiFetch(rota, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) }), j = await r.json().catch(() => ({}));
    if (!r.ok || j.error) throw new Error(j.error || `HTTP ${r.status}`); return j;
  }
  const call = (a, p) => MarketplaceAPI.call(a, p);
  let arvore = null;
  async function categoria(m, conta, termo, prod) {
    const dado = r => r?.data ?? r;
    if (m === 'ml') { const r = dado(await call('search_categories', { q: termo, meliUserId: conta })), c = (Array.isArray(r) ? r : r?.items || [])[0]; return c ? { id: c.category_id, nome: c.category_name } : null; }
    if (m === 'shopee') {
      const r = dado(await call('shopee_recommend_category', { item_name: prod.titulo, shopId: conta })), id = (r?.response?.category_id || r?.category_id || [])[0]; if (!id) return null;
      if (!arvore) { const a = dado(await call('shopee_get_categories', { shopId: conta, language: 'pt-br' })); arvore = a?.response?.category_list || a?.category_list || []; }
      const c = arvore.find(x => x.category_id === id); return { id, nome: c?.display_category_name || c?.original_category_name || `Categoria ${id}` };
    }
    const d = dado(await call('tiktok_recommend_category', { open_id: conta, body: { product_title: prod.titulo, description: String(prod.descricao || '').slice(0, 500) || undefined } })), cam = d?.categories || [], fo = cam.find(c => c.id === d?.leaf_category_id) || cam[cam.length - 1];
    return fo ? { id: d.leaf_category_id || fo.id, nome: fo.name || fo.local_name } : null;
  }

  // ── banco ──
  const acha = id => st.lista.find(x => x.id === id);
  async function gravar(it, mud, so) {
    let q = _sb.from('glr_fabrica_itens').update({ ...mud, atualizado_em: agora() }).eq('id', it.id); if (so) q = q.in('status', so);
    const { data, error } = await q.select().maybeSingle();
    if (error) throw new Error('Não salvei: ' + error.message);
    if (!data) throw new Error('Outra pessoa mexeu neste item. Atualize a lista.');
    Object.assign(it, data); return it;
  }
  async function carregar() {
    const desde = new Date(Date.now() - 45 * 864e5).toISOString(), mes = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 7);
    const [r, m, u] = await Promise.all([_sb.from('glr_fabrica_itens').select('*').or(`status.not.in.(publicado,descartado),atualizado_em.gte.${desde}`).order('criado_em', { ascending: false }).limit(1000),
      _sb.from('glr_fabrica_itens').select('publicado_por,publicado').gte('publicado_em', `${mes}-01T03:00:00Z`).limit(3000), _sb.auth.getUser().catch(() => null)]);
    st.email = u?.data?.user?.email || ''; st.erro = r.error?.message || ''; st.lista = r.data || []; st.carregando = false;
    st.meta = contarMes(m.data || []); render();
  }
  // anúncio publicado = uma loja que confirmou
  function contarMes(ls) { const o = {}; for (const l of ls) { const n = Object.values(l.publicado || {}).filter(p => p.status === 'ok').length; if (n) o[l.publicado_por || 'equipe'] = (o[l.publicado_por || 'equipe'] || 0) + n; } return o; }

  // ── ações ──
  async function emFila(ids, n, fn) { const f = ids.slice(); await Promise.all(Array.from({ length: n }, async () => { while (f.length) await fn(f.shift()); })); }
  async function gerarVarios(ids) {
    if (st.rodando) return; const its = ids.map(acha).filter(i => i && ['recebido', 'ajuste', 'revisar', 'erro'].includes(i.status) && !Object.keys(i.publicado || {}).length);
    if (!its.length) return aviso('Escolha itens que ainda não foram publicados.', 'erro');
    st.rodando = { txt: `Gerando 0 de ${its.length}`, passo: {} }; let ok = 0, ruim = 0; render();
    await emFila(its.map(i => i.id), 2, async id => {
      const it = acha(id), antes = it.status;
      try {
        const destinos = it.destinos.length ? it.destinos : padrao(it.cliente_id); if (!destinos.length) throw new Error('Cliente sem loja do Mercado Livre, Shopee ou TikTok vinculada.');
        const custo = F.num(it.entrada.custo) > 0 ? it.entrada.custo : F.custoDoGLR(lerJSON('glr_produtos', []), it.cliente_id, it.entrada.sku);
        await gravar(it, { status: 'gerando', erro: null, destinos, entrada: { ...it.entrada, custo: custo ?? it.entrada.custo, margem: it.entrada.margem ?? st.margem } }, [antes]); render();
        const al = lerJSON('glr_aliquotas', {});
        const g = await F.gerar(it, { api, call, reduzir, categoria, subir: u => subir(it.cliente_id, u), aliquota: d => F.num(al[F.partes(d).conta]) || 0, contasML: lojasDe(it.cliente_id).filter(l => l.mkt === 'ml').map(l => l.id), aoAndar: t => { st.rodando.passo[id] = t; pintarPasso(id, t); } }, { fotos: [...st.fotos] });
        await gravar(it, { ...g, status: 'revisar', aprovacao: null }); ok++;
      } catch (e) { ruim++; await gravar(it, { status: antes === 'gerando' ? 'recebido' : antes, erro: String(e.message || e).slice(0, 300) }).catch(() => {}); }
      st.rodando.txt = `Gerando ${ok + ruim} de ${its.length}`; render();
    });
    st.rodando = null; st.sel.clear(); aviso(`${ok} ${ok === 1 ? 'anúncio pronto' : 'anúncios prontos'} para revisar.${ruim ? ` ${ruim} com problema, veja o motivo na lista.` : ''}`, ruim ? 'erro' : 'sucesso'); if (ok) st.filtro = 'revisar'; render();
  }
  function pintarPasso(id, t) { const e = document.querySelector(`[data-passo="${id}"]`); if (e) e.textContent = t; }
  async function publicarVarios(ids) {
    if (st.rodando) return; const its = ids.map(acha).filter(i => i && ['revisar', 'aprovado', 'erro'].includes(i.status) && F.destinosLivres(i).length), bons = its.filter(F.pronto);
    if (!bons.length) return aviso(its.length ? `Falta completar: ${F.pendencias(its[0]).filter(p => !p.leve).map(p => p.t).join('; ')}` : 'Escolha anúncios revisados.', 'erro');
    const total = bons.reduce((s, i) => s + F.destinosLivres(i).length, 0), neg = bons.filter(i => F.destinosLivres(i).some(d => F.margemCanal(i, d)?.margem < 0));
    if (neg.length) return aviso(`Preço com prejuízo em: ${neg.map(i => i.entrada.nome).join(', ')}. Ajuste antes de publicar.`, 'erro');
    const linhas = bons.slice(0, 12).map(i => `• ${i.entrada.nome} (${nomeCli(i.cliente_id)}): ${F.destinosLivres(i).map(nomeLoja).join(', ')}`).join('\n');
    if (!(await GLR.confirmar(`Criar ${total} ${total === 1 ? 'anúncio' : 'anúncios'} ${st.pausado ? 'fora do ar, para conferir no canal' : 'já no ar'}?\n\n${linhas}${bons.length > 12 ? `\n• e mais ${bons.length - 12}` : ''}${its.length > bons.length ? `\n\n${its.length - bons.length} ficam de fora por falta de dados.` : ''}`, { ok: 'Publicar' }))) return;
    st.rodando = { txt: `Publicando 0 de ${bons.length}`, passo: {} }; render(); let n = 0, ok = 0;
    for (const it of bons) {
      const antes = it.status;
      try {
        await gravar(it, { status: 'publicando', erro: null }, [antes]); // só um aparelho passa daqui
        const res = await F.publicar(it, { call, reduzir,
          reservar: async d => { await gravar(it, { publicado: { ...it.publicado, [d]: { status: 'enviando', em: agora() } } }, ['publicando']); return true; },
          gravar: (d, r) => gravar(it, { publicado: { ...it.publicado, [d]: r } }) }, { pausado: st.pausado });
        const fim = F.statusFinal(it), oks = Object.values(it.publicado).filter(r => r.status === 'ok'), ruins = Object.entries(res).filter(([, r]) => r.status !== 'ok'); ok += oks.length;
        await gravar(it, { status: fim, erro: ruins.map(([d, r]) => `${nomeLoja(d)}: ${r.msg}`).join(' | ').slice(0, 600) || null, ...(oks.length ? { publicado_por: st.email, publicado_em: it.publicado_em || agora() } : {}) });
        guardarCusto(it);
      } catch (e) { await gravar(it, { status: 'erro', erro: String(e.message || e).slice(0, 300) }).catch(() => {}); }
      n++; if (st.rodando) st.rodando.txt = `Publicando ${n} de ${bons.length}`; render();
    }
    st.rodando = null; st.sel.clear(); aviso(`${ok} ${ok === 1 ? 'anúncio criado' : 'anúncios criados'}.${ok < total ? ' Os que falharam estão em Para revisar, com o motivo.' : ''}`, ok < total ? 'erro' : 'sucesso'); carregar();
  }
  // o anúncio novo já nasce com custo, para o lucro sair certo na primeira venda
  function guardarCusto(it) {
    const custo = F.num(it.entrada.custo); if (!(custo > 0)) return; const cat = lerJSON('glr_vendas_custo_catalogo', null); if (!cat) return; let mudou = false;
    for (const r of Object.values(it.publicado)) for (const id of r.status === 'ok' ? r.ids || [] : []) if (cat[id] == null) { cat[id] = custo; mudou = true; }
    if (mudou) localStorage.setItem('glr_vendas_custo_catalogo', JSON.stringify(cat));
  }
  const tentar = fn => async (...a) => { try { await fn(...a); } catch (e) { aviso(e.message || String(e), 'erro'); } render(); };
  const mudarStatus = tentar(async (id, s) => {
    const it = acha(id);
    if (s === 'aprovacao') { if (!F.pronto(it)) throw new Error('Complete o anúncio antes de mandar para o cliente.'); }
    if (s === 'descartado' && !(await GLR.confirmar('Descartar este item? Ele sai da fila, mas continua guardado em Descartados.', { ok: 'Descartar' }))) return;
    await gravar(it, { status: s, ...(s === 'aprovacao' ? { aprovacao: null } : {}) }); if (s !== 'revisar') st.aberto = null;
  });
  const editar = tentar(async (id, caminho, v) => {
    const it = acha(id), [k, d, campo] = caminho;
    if (k === 'entrada') await gravar(it, { entrada: { ...it.entrada, [d]: v } });
    else if (k === 'criacao') await gravar(it, { criacao: { ...it.criacao, [d]: v } });
    else { const cn = JSON.parse(JSON.stringify(it.criacao.canais[d])); if (k === 'ficha') { const a = [...cn.req, ...cn.opt].find(x => String(x.id) === campo); if (a) { if (v === '') delete cn.vals[a.id]; else if (a.tipo === 'lista') cn.vals[a.id] = v; else if (a.tipo === 'multi') cn.vals[a.id] = [v]; else F.aplicarValores(cn, { [a.id]: v }); } } else cn[campo] = v;
      await gravar(it, { criacao: { ...it.criacao, canais: { ...it.criacao.canais, [d]: cn } }, ...(it.status === 'aprovado' ? { status: 'revisar' } : {}) }); }
  });
  const foto = tentar(async (id, i, ac) => { const it = acha(id), fs = it.fotos.slice(); if (ac === 'tirar') fs.splice(i, 1); else fs.unshift(fs.splice(i, 1)[0]); if (!fs.length) throw new Error('O anúncio precisa de pelo menos uma foto.'); await gravar(it, { fotos: fs }); });
  const maisFotos = tentar(async (id, files) => { const it = acha(id), novas = await subirArquivos(it.cliente_id, files, 10 - it.fotos.length); await gravar(it, { fotos: [...it.fotos, ...novas] }); });
  const loja = tentar(async (id, d) => { const it = acha(id); if (it.publicado?.[d]) throw new Error('Esta loja já recebeu o anúncio.'); const on = it.destinos.includes(d); await gravar(it, { destinos: on ? it.destinos.filter(x => x !== d) : [...it.destinos, d], ...(on || it.criacao?.canais?.[d] || !it.criacao ? {} : { erro: 'Loja nova: gere de novo para montar a ficha dela.' }) }); });
  const conferido = tentar(async (id, d) => {
    const it = acha(id), cod = await GLR.perguntar('Confira a loja no canal. Se o anúncio existe, informe o código dele. Se não existe, deixe em branco para liberar um novo envio.', { valor: (it.publicado[d].ids || []).join(', ') }); if (cod === null) return;
    const ids = String(cod).split(/[\s,;]+/).filter(Boolean), pub = { ...it.publicado }; if (ids.length) pub[d] = { ...pub[d], status: 'ok', ids, msg: 'conferido por ' + st.email }; else pub[d] = { status: 'erro', msg: 'Conferido: não existe no canal. Pode enviar de novo.' };
    await gravar(it, { publicado: pub }); await gravar(it, { status: F.statusFinal(it), ...(ids.length ? { erro: null, publicado_por: it.publicado_por || st.email, publicado_em: it.publicado_em || agora() } : {}) });
  });

  // ── formulário (equipe e portal) ──
  const CAMPO = (n, r, ex = '') => `<label>${r}<input name="${n}" ${ex}></label>`;
  function camposProduto(portal) {
    return `<label>Nome do produto<input name="nome" required maxlength="160" placeholder="Ex.: Mesa de cabeceira 2 gavetas branca"></label>
      <label>Fotos reais do produto (até 9)<input name="fotos" type="file" accept="image/*" multiple required></label>
      <div class="fl-g">${CAMPO('custo', `${portal ? 'Seu custo' : 'Custo'} (R$)`, 'inputmode="decimal" placeholder="45,90"' + (portal ? ' required' : ''))}${CAMPO('estoque', 'Estoque', 'inputmode="numeric" required')}${CAMPO('sku', 'Código (SKU)', 'maxlength="60"')}${CAMPO('marca', 'Marca', 'maxlength="60"')}${CAMPO('gtin', 'Código de barras', 'inputmode="numeric" maxlength="14"')}${CAMPO('preco', 'Preço de venda (opcional)', 'inputmode="decimal"')}</div>
      <div class="fl-g">${CAMPO('peso', 'Peso com embalagem (kg)', 'inputmode="decimal" required')}${CAMPO('compr', 'Comprimento (cm)', 'inputmode="decimal" required')}${CAMPO('larg', 'Largura (cm)', 'inputmode="decimal" required')}${CAMPO('alt', 'Altura (cm)', 'inputmode="decimal" required')}</div>
      <label>Material, medidas do produto e o que vem na caixa<textarea name="descricao" rows="4" maxlength="3000" required></textarea></label>
      <label>Algum cuidado com as fotos ou o texto? (opcional)<textarea name="obs" rows="2" maxlength="800" placeholder="Ex.: não mudar a cor dos puxadores"></textarea></label>`;
  }
  function formulario({ portal, aoSalvar }) {
    document.getElementById('fl-form')?.remove(); const d = document.createElement('div'); d.id = 'fl-form';
    const foco = GLR.ctx?.cliente?.() || '';
    d.innerHTML = `<div class="ct-gaveta-fundo" data-fechar></div><aside class="ct-gaveta ch-gaveta" role="dialog" aria-modal="true" aria-label="Novo produto"><div class="ct-gaveta-topo"><div class="ct-gaveta-tit"><div><h2>Novo produto</h2><div class="ct-sub-c">${portal ? 'A GLR monta o anúncio e avisa quando estiver pronto.' : 'Uma variação por item. Cor ou tamanho com estoque próprio vai pelo Criar anúncio.'}</div></div><button class="ct-fechar" data-fechar>Fechar</button></div></div>
      <form class="ct-gaveta-corpo ch-campos">${portal ? '' : `<label>Cliente<select name="cliente" required><option value="">Escolha</option>${(GLR.clientes || []).slice().sort((a, b) => String(a.nome).localeCompare(b.nome, 'pt-BR')).map(c => `<option value="${esc(c.id)}" ${String(c.id) === String(foco) ? 'selected' : ''}>${esc(c.nome)}</option>`).join('')}</select></label>`}
      ${camposProduto(portal)}<div role="status" class="ct-sub" id="fl-msg"></div><button class="btn btn-primary" type="submit">${portal ? 'Enviar para a GLR' : 'Salvar na fila'}</button></form></aside>`;
    d.addEventListener('click', e => { if (e.target.closest('[data-fechar]')) d.remove(); }); d.addEventListener('keydown', e => { if (e.key === 'Escape') d.remove(); });
    d.querySelector('form').addEventListener('submit', async e => {
      e.preventDefault(); const f = new FormData(e.target), msg = d.querySelector('#fl-msg'), bt = d.querySelector('[type=submit]'), cid = portal ? String(window._portalConfig.clienteId) : f.get('cliente'), en = {};
      for (const k of ['nome', 'custo', 'estoque', 'sku', 'marca', 'gtin', 'preco', 'peso', 'compr', 'larg', 'alt', 'descricao', 'obs']) { const v = String(f.get(k) || '').trim(); if (v) en[k] = ['custo', 'estoque', 'preco', 'peso', 'compr', 'larg', 'alt'].includes(k) ? F.num(v) : v; }
      const ruim = ['custo', 'peso', 'compr', 'larg', 'alt'].find(k => en[k] !== undefined && !(en[k] > 0)); if (ruim || en.estoque == null || en.estoque < 0) { msg.textContent = 'Confira os números: custo, peso e medidas precisam ser maiores que zero.'; return; }
      bt.disabled = true; msg.textContent = 'Enviando as fotos…';
      try {
        const fotos = await subirArquivos(cid, f.getAll('fotos')); if (!fotos.length) throw new Error('Escolha pelo menos uma foto.');
        const { error } = await _sb.from('glr_fabrica_itens').insert({ cliente_id: cid, origem: portal ? 'portal' : 'equipe', entrada: en, fotos }); if (error) throw new Error(error.message);
        d.remove(); aviso(portal ? 'Produto enviado. Você acompanha por aqui.' : 'Produto na fila.', 'sucesso'); await aoSalvar();
      } catch (x) { bt.disabled = false; msg.textContent = 'Não consegui salvar: ' + (x.message || x); }
    });
    document.body.appendChild(d); d.querySelector('input,select').focus();
  }
  function colar() {
    const cid = GLR.ctx?.cliente?.(); if (!cid) return aviso('Escolha o cliente no topo da tela antes de colar.', 'erro');
    document.getElementById('fl-form')?.remove(); const d = document.createElement('div'); d.id = 'fl-form';
    d.innerHTML = `<div class="ct-gaveta-fundo" data-fechar></div><aside class="ct-gaveta ch-gaveta" role="dialog" aria-modal="true" aria-label="Colar da planilha"><div class="ct-gaveta-topo"><div class="ct-gaveta-tit"><div><h2>Colar da planilha</h2><div class="ct-sub-c">${esc(nomeCli(cid))}. Uma linha por produto, com a linha de títulos.</div></div><button class="ct-fechar" data-fechar>Fechar</button></div></div>
      <form class="ct-gaveta-corpo ch-campos"><p class="ct-sub">Colunas aceitas: nome, sku, marca, código de barras, custo, preço, estoque, peso, comprimento, largura, altura, descrição, observação e fotos (links https separados por espaço). Sem link, as fotos entram depois em cada item.</p><label>Linhas da planilha<textarea name="t" rows="12" required></textarea></label><div id="fl-msg" role="status" class="ct-sub"></div><button class="btn btn-primary" type="submit">Pôr na fila</button></form></aside>`;
    d.addEventListener('click', e => { if (e.target.closest('[data-fechar]')) d.remove(); });
    const ta = d.querySelector('textarea'), msg = d.querySelector('#fl-msg'); ta.oninput = () => { const r = F.lerColado(ta.value); msg.textContent = r.erro || `${r.itens.length} ${r.itens.length === 1 ? 'produto lido' : 'produtos lidos'}, ${r.itens.filter(i => i.fotos.length).length} com foto.`; };
    d.querySelector('form').addEventListener('submit', async e => { e.preventDefault(); const r = F.lerColado(ta.value); if (r.erro || !r.itens.length) return; if (r.itens.length > 200) { msg.textContent = 'Cole até 200 produtos por vez.'; return; }
      const lote = agora().slice(0, 16), { error } = await _sb.from('glr_fabrica_itens').insert(r.itens.map(i => ({ cliente_id: String(cid), origem: 'equipe', lote, entrada: i.entrada, fotos: i.fotos })));
      if (error) { msg.textContent = 'Não consegui salvar: ' + error.message; return; } d.remove(); aviso(`${r.itens.length} produtos na fila.`, 'sucesso'); carregar(); });
    document.body.appendChild(d); ta.focus();
  }

  // ── tela da equipe ──
  const visiveis = () => { const foco = GLR.ctx?.cliente?.(); return st.lista.filter(i => GRUPOS[st.filtro][1].includes(i.status) && (!foco || String(i.cliente_id) === String(foco))); };
  function linha(i) {
    const f = i.fotos?.find(x => !x.fora), pend = i.criacao ? F.pendencias(i).filter(p => !p.leve).map(p => p.t) : F.faltaEntrada(i.entrada, i.fotos), passo = st.rodando?.passo?.[i.id];
    const mg = Object.keys(i.criacao?.canais || {}).map(d => F.margemCanal(i, d)?.margem).filter(x => x != null), min = mg.length ? Math.min(...mg) : null;
    return `<div class="fl-linha"><input type="checkbox" aria-label="Marcar ${esc(i.entrada.nome)}" ${st.sel.has(i.id) ? 'checked' : ''} onchange="GLRFabLote.marcar('${i.id}')">${f ? `<img src="${esc(f.url)}" alt="" loading="lazy">` : '<span class="fl-sem">sem foto</span>'}
      <button type="button" class="fl-abre" onclick="GLRFabLote.ver('${i.id}')"><b>${esc(i.criacao?.titulo || i.entrada.nome)}</b><small>${esc(nomeCli(i.cliente_id))}${i.origem === 'portal' ? ' · enviado pelo cliente' : ''} · ${i.destinos.length ? `${i.destinos.length} ${i.destinos.length === 1 ? 'loja' : 'lojas'}` : 'lojas a definir'}</small>
      <small class="${i.erro || i.status === 'ajuste' ? 'ct-neg' : 'ct-at'}" data-passo="${i.id}">${esc(i.status === 'gerando' ? passo || 'gerando' : i.erro || (i.status === 'ajuste' ? `Cliente: ${i.aprovacao?.nota || 'pediu ajuste'}` : pend.length && i.status !== 'publicado' ? `Falta: ${pend.join(', ')}` : ''))}</small></button>
      <span class="fl-mg ${min == null ? '' : min < 0 ? 'ct-neg' : min < (F.num(i.entrada.margem) ?? 15) - 0.5 ? 'ct-at' : 'ct-pos'}">${min == null ? '' : `margem ${String(min).replace('.', ',')}%`}</span><span class="ct-sub">${F.STATUS[i.status]}</span></div>`;
  }
  function gaveta() {
    const i = acha(st.aberto); if (!i) return ''; const c = i.criacao, trav = ['publicando', 'publicado', 'gerando', 'aprovacao'].includes(i.status), dis = trav ? 'disabled' : '', id = i.id;
    const campo = (rot, val, cam, tipo = 'input') => `<label>${rot}${tipo === 'area' ? `<textarea rows="9" ${dis} data-ed='${esc(JSON.stringify(cam))}'>${esc(val)}</textarea>` : `<input ${dis} value="${esc(val)}" data-ed='${esc(JSON.stringify(cam))}'>`}</label>`;
    const canal = d => { const cn = c.canais[d], m = F.partes(d).mkt, mg = F.margemCanal(i, d), p = i.publicado?.[d], vaz = [...cn.req].filter(a => !P.preenchido(cn, a));
      return `<fieldset class="fl-canal"><legend>${esc(nomeLoja(d))}</legend>${p ? `<div class="${p.status === 'ok' ? 'ct-ok' : 'ct-neg'}">${esc(p.msg || p.status)} ${p.link ? `<a href="${esc(p.link)}" target="_blank" rel="noopener">abrir</a>` : ''}${p.status === 'conferir' || (p.status === 'enviando' && i.status !== 'publicando') ? ` <button class="ct-bt" type="button" onclick="GLRFabLote.conferido('${id}','${esc(d)}')">Já conferi no canal</button>` : ''}</div>` : ''}
        ${campo(`Título <em>${String(cn.titulo || c.titulo).length} de ${P.MKTS[m].tituloMax}</em>`, cn.titulo || c.titulo, ['canal', d, 'titulo'])}
        <div class="fl-g">${campo('Preço (R$)', F.num(cn.preco) > 0 ? F.num(cn.preco).toFixed(2).replace('.', ',') : '', ['canal', d, 'preco'])}<div class="fl-conta">${mg ? `<b class="${mg.margem < 0 ? 'ct-neg' : 'ct-pos'}">${brl(mg.lucro)} por venda, ${String(mg.margem).replace('.', ',')}%</b><small>Já desconta custo ${brl(F.num(i.entrada.custo))}, comissão ${String(Math.round(mg.comissao * 10) / 10).replace('.', ',')}%${mg.fixa ? `, taxa ${brl(mg.fixa)}` : ''}${cn.conta?.frete ? `, frete ${brl(cn.conta.frete)}` : ''}${cn.conta?.aliquota ? `, imposto ${cn.conta.aliquota}%` : ''}${mg.estimada ? ' (taxa estimada)' : ''}. Sem ADS.</small>` : '<small>Informe preço e custo.</small>'}</div></div>
        <small class="ct-sub">${cn.cat ? `Categoria: ${esc(cn.cat.nome)}` : 'Sem categoria: gere de novo ou use o Criar anúncio.'}${cn.aviso ? `. ${esc(cn.aviso)}` : ''}</small>
        ${vaz.length ? `<div class="fl-g">${vaz.map(a => `<label>${esc(a.nome)}${a.opcoes?.length ? `<select ${dis} data-ed='${esc(JSON.stringify(['ficha', d, String(a.id)]))}'><option value="">Escolha</option>${a.opcoes.map(o => `<option value="${esc(o.id)}">${esc(o.nome)}</option>`).join('')}</select>` : `<input ${dis} data-ed='${esc(JSON.stringify(['ficha', d, String(a.id)]))}' placeholder="${esc(a.unidade || '')}">`}</label>`).join('')}</div>` : ''}
        ${cn.marcaObrig && !cn.marcaId ? `<label>Marca na Shopee<select ${dis} data-ed='${esc(JSON.stringify(['canal', d, 'marcaId']))}'><option value="">Escolha</option>${(cn.marcas || []).map(b => `<option value="${esc(b.brand_id)}">${esc(b.original_brand_name)}</option>`).join('')}</select></label>` : ''}</fieldset>`; };
    return `<div class="ct-gaveta-fundo" onclick="GLRFabLote.ver(null)"></div><aside class="ct-gaveta fl-gaveta" role="dialog" aria-label="Revisar anúncio"><div class="ct-gaveta-topo"><div class="ct-gaveta-tit"><div><h2>${esc(i.entrada.nome)}</h2><div class="ct-sub-c">${esc(nomeCli(i.cliente_id))} · ${F.STATUS[i.status]}</div></div><button class="ct-fechar" onclick="GLRFabLote.ver(null)">Fechar</button></div></div>
      <div class="ct-gaveta-corpo ch-campos">${i.erro ? `<div class="ct-neg">${esc(i.erro)}</div>` : ''}${i.aprovacao ? `<div class="ch-msg"><small>${i.aprovacao.ok ? 'Cliente aprovou' : 'Cliente pediu ajuste'}</small><p>${esc(i.aprovacao.nota || '')}</p></div>` : ''}
        <div class="fl-fotos">${i.fotos.map((f, n) => `<figure><a href="${esc(f.url)}" target="_blank" rel="noopener"><img src="${esc(f.url)}" alt="Foto ${n + 1}"></a><figcaption>${n === 0 ? 'Capa' : ''}${f.ia ? ' IA' : ' Real'}</figcaption>${trav ? '' : `<span>${n ? `<button type="button" onclick="GLRFabLote.foto('${id}',${n},'capa')">Capa</button>` : ''}<button type="button" onclick="GLRFabLote.foto('${id}',${n},'tirar')">Tirar</button></span>`}</figure>`).join('')}${trav || i.fotos.length > 9 ? '' : `<label class="fl-add">Adicionar<input type="file" accept="image/*" multiple onchange="GLRFabLote.maisFotos('${id}',this.files)"></label>`}</div>
        ${i.fotos.some(f => f.ia) ? '<small class="ct-sub">Compare as fotos com IA com a real antes de aprovar: cor, formato e peças precisam ser iguais.</small>' : ''}
        <div class="ct-chips">${lojasDe(i.cliente_id).map(l => `<button type="button" class="ct-fl ${i.destinos.includes(l.d) ? 'on' : ''}" aria-pressed="${i.destinos.includes(l.d)}" ${dis} onclick="GLRFabLote.loja('${id}','${esc(l.d)}')">${esc(nomeLoja(l.d))}</button>`).join('')}</div>
        <div class="fl-g">${[['custo', 'Custo (R$)'], ['margem', 'Margem desejada (%)'], ['estoque', 'Estoque'], ['peso', 'Peso (kg)'], ['compr', 'Comprimento (cm)'], ['larg', 'Largura (cm)'], ['alt', 'Altura (cm)'], ['sku', 'SKU']].map(([k, t]) => campo(t, String(i.entrada[k] ?? (k === 'margem' ? st.margem : '')).replace('.', ','), ['entrada', k])).join('')}</div>
        ${c ? `${(c.avisos || []).map(a => `<div class="ct-at">${esc(a)}</div>`).join('')}${c.faltam?.length ? `<div class="ct-sub">A IA não afirmou por falta de informação: ${esc(c.faltam.join('; '))}</div>` : ''}${i.destinos.filter(d => c.canais[d]).map(canal).join('')}${campo('Descrição', c.descricao, ['criacao', 'descricao'], 'area')}` : campo('Descrição do cliente', i.entrada.descricao || '', ['entrada', 'descricao'], 'area')}
        <div class="ch-acoes">${trav ? '' : c ? `<button class="btn btn-primary" onclick="GLRFabLote.publicar(['${id}'])">Aprovar e publicar</button><button class="ct-bt" onclick="GLRFabLote.status('${id}','aprovacao')">Pedir aprovação do cliente</button>` : ''}${trav || Object.keys(i.publicado || {}).length ? '' : `<button class="ct-bt ${c ? '' : 'pri'}" onclick="GLRFabLote.gerar(['${id}'])">${c ? 'Gerar de novo' : 'Gerar anúncio'}</button>`}${i.status === 'aprovacao' ? `<button class="ct-bt" onclick="GLRFabLote.status('${id}','revisar')">Trazer de volta</button>` : ''}${i.status === 'gerando' && !st.rodando ? `<button class="ct-bt" onclick="GLRFabLote.status('${id}','recebido')">Destravar</button>` : ''}${['publicado', 'descartado', 'publicando', 'gerando'].includes(i.status) ? '' : `<button class="ct-bt" onclick="GLRFabLote.status('${id}','descartado')">Descartar</button>`}${i.status === 'descartado' ? `<button class="ct-bt" onclick="GLRFabLote.status('${id}','recebido')">Voltar para a fila</button>` : ''}${i.status === 'publicando' && !st.rodando ? `<button class="ct-bt" onclick="GLRFabLote.status('${id}','erro')">Destravar</button>` : ''}</div></div></aside>`;
  }
  function render() {
    const root = document.getElementById('fl-root'); if (!root) return;
    if (st.carregando) { root.innerHTML = '<div class="ct-card">Carregando a fila…</div>'; return; }
    if (st.erro) { root.innerHTML = `<div class="ct-card">${GLR.estado('erro', { erro: st.erro, oque: 'a fábrica' })}</div>`; return; }
    const ls = visiveis(), foco = GLR.ctx?.cliente?.(), base = st.lista.filter(i => !foco || String(i.cliente_id) === String(foco)), n = st.sel.size, m = Object.entries(st.meta || {}).sort((a, b) => b[1] - a[1]), rod = st.rodando ? 'disabled' : '';
    root.innerHTML = `<div class="ct"><section class="ct-card"><div class="ct-h"><button class="btn btn-primary btn-sm" onclick="GLRFabLote.novo()">Novo produto</button><button class="btn btn-secondary btn-sm" onclick="GLRFabLote.colar()">Colar da planilha</button><span class="ct-sub">Publicados neste mês: ${m.length ? m.map(([q, v]) => `${esc(q.split('@')[0])} ${v} de ${META}`).join(' · ') : `nenhum ainda (meta de ${META} por criador)`}</span></div></section>
      <section class="ct-card"><div class="ct-h">${Object.entries(GRUPOS).map(([k, [t, s]]) => `<button class="ct-fl ${st.filtro === k ? 'on' : ''}" onclick="GLRFabLote.filtrar('${k}')">${t} ${base.filter(i => s.includes(i.status)).length}</button>`).join('')}</div>
      ${['fazer', 'revisar', 'publicar'].includes(st.filtro) ? `<div class="fl-barra"><button class="ct-bt" onclick="GLRFabLote.todos()">${n ? 'Desmarcar' : 'Marcar todos'}</button>${st.filtro === 'fazer' ? `<label>Margem <input class="ct-busca" style="width:60px" inputmode="decimal" value="${st.margem}" onchange="GLRFabLote.op('margem',this.value)">%</label>${Object.entries(F.FOTOS).map(([k, t]) => `<label><input type="checkbox" ${st.fotos.has(k) ? 'checked' : ''} onchange="GLRFabLote.op('foto','${k}')"> ${t}</label>`).join('')}<button class="ct-bt pri" ${rod} onclick="GLRFabLote.gerar()">${st.rodando?.txt || `Gerar ${n || ''}`}</button>` : `<label><input type="checkbox" ${st.pausado ? 'checked' : ''} onchange="GLRFabLote.op('pausado')"> Criar fora do ar para conferir</label><button class="ct-bt pri" ${rod} onclick="GLRFabLote.publicar()">${st.rodando?.txt || `Publicar ${n || ''}`}</button>`}</div>` : ''}
      ${st.rodando ? '<small class="ct-sub">Deixe esta aba aberta até terminar.</small>' : ''}<div>${ls.map(linha).join('') || '<div class="ct-ok">Nada nesta etapa.</div>'}</div></section></div>`;
    let g = document.getElementById('fl-gaveta'); if (!g) { g = document.createElement('div'); g.id = 'fl-gaveta'; g.addEventListener('change', e => { const c = e.target.dataset.ed; if (c) editar(st.aberto, JSON.parse(c), ['preco', 'custo', 'margem', 'estoque', 'peso', 'compr', 'larg', 'alt'].includes(JSON.parse(c).at(-1)) ? String(F.num(e.target.value) ?? '') : e.target.value.trim()); }); document.body.appendChild(g); }
    const topo = g.querySelector('.ct-gaveta')?.scrollTop || 0; g.innerHTML = gaveta(); const a = g.querySelector('.ct-gaveta'); if (a) a.scrollTop = topo;
  }

  // ── tela do cliente ──
  const PORTAL_ST = { recebido: 'Recebido', gerando: 'Em produção', revisar: 'Em produção', erro: 'Em produção', publicando: 'Em produção', aprovado: 'Aprovado, vai ser publicado', ajuste: 'Ajustando', aprovacao: 'Esperando você', publicado: 'Publicado', descartado: 'Não vai seguir' };
  const pt = { lista: [] };
  function itemPortal(i) {
    const c = i.criacao, ap = i.status === 'aprovacao', precos = c ? i.destinos.filter(d => c.canais?.[d]).map(d => `${P.MKTS[F.partes(d).mkt]?.nome}: ${brl(F.num(c.canais[d].preco))}`) : [];
    return `<section class="card pc-card"><div class="pc-loja" style="border:0;padding:0"><span><b>${esc(ap || i.status === 'publicado' ? c?.titulo || i.entrada.nome : i.entrada.nome)}</b><small>Enviado em ${new Date(i.criado_em).toLocaleDateString('pt-BR')}</small></span><span class="pc-sit ${i.status === 'publicado' ? 'ok' : ap ? 'at' : ''}">${PORTAL_ST[i.status]}</span></div>
      ${ap ? `<div class="fl-fotos">${i.fotos.map((f, n) => `<figure><a href="${esc(f.url)}" target="_blank" rel="noopener"><img src="${esc(f.url)}" alt="Foto ${n + 1}"></a></figure>`).join('')}</div><div>${esc(precos.join(' · '))}</div><details><summary>Ler a descrição</summary><p class="pc-txt" style="padding:8px 0">${esc(c.descricao)}</p></details><div class="ch-acoes"><button class="btn btn-primary btn-sm" onclick="GLRFabLote.responder('${i.id}',true)">Aprovar</button><button class="btn btn-secondary btn-sm" onclick="GLRFabLote.responder('${i.id}',false)">Pedir ajuste</button></div>` : ''}</section>`;
  }
  async function carregarPortal() {
    const { data, error } = await _sb.from('glr_fabrica_itens').select('id,status,entrada,fotos,destinos,criacao,criado_em').order('criado_em', { ascending: false }).limit(200);
    const r = document.getElementById('fl-portal'); if (!r) return; if (error) { r.innerHTML = GLR.estado('erro', { erro: error.message, oque: 'seus produtos' }); return; }
    pt.lista = (data || []).sort((a, b) => (b.status === 'aprovacao') - (a.status === 'aprovacao')); r.innerHTML = pt.lista.map(itemPortal).join('') || '<div class="card pc-card">Nenhum produto enviado ainda. Mande as fotos e os dados, e a GLR cria o anúncio para você.</div>';
  }
  async function responder(id, ok) {
    const nota = ok ? '' : await GLR.perguntar('O que precisa mudar?', { valor: '' }); if (nota === null) return;
    if (ok && !(await GLR.confirmar('Aprovar este anúncio? A GLR publica nas suas lojas.', { ok: 'Aprovar' }))) return;
    const { error } = await _sb.rpc('glr_fabrica_responder', { p_id: id, p_ok: ok, p_nota: nota }); aviso(error ? error.message : ok ? 'Aprovado.' : 'Pedido enviado.', error ? 'erro' : 'sucesso'); carregarPortal();
  }

  Router.register('fabrica-lote', (p, el) => { if (window._portalConfig) return; el.innerHTML = '<div class="page"><div id="fl-root"></div></div>'; st.aberto = p?.id || null; render(); carregar(); GLR.quandoClientes?.(() => render()); });
  Router.register('enviar-produtos', (p, el) => { el.innerHTML = '<div class="page pc"><div class="pc-root"><div><button class="btn btn-primary" onclick="GLRFabLote.novoPortal()">Enviar produto</button></div><div id="fl-portal" class="pc-root">Carregando…</div></div></div>'; carregarPortal(); });
  if (window.addEventListener) window.addEventListener('hashchange', () => { document.getElementById('fl-gaveta')?.remove(); document.getElementById('fl-form')?.remove(); });
  return { novo: () => formulario({ aoSalvar: carregar }), novoPortal: () => formulario({ portal: true, aoSalvar: carregarPortal }), colar, responder, conferido, foto, maisFotos, loja, status: mudarStatus,
    gerar: ids => gerarVarios(ids || [...st.sel]), publicar: ids => publicarVarios(ids || [...st.sel]), ver: id => { st.aberto = id; render(); }, filtrar: k => { st.filtro = k; st.sel.clear(); render(); },
    marcar: id => { st.sel.has(id) ? st.sel.delete(id) : st.sel.add(id); render(); }, todos: () => { if (st.sel.size) st.sel.clear(); else visiveis().forEach(i => st.sel.add(i.id)); render(); },
    op: (k, v) => { if (k === 'margem') st.margem = Math.min(60, Math.max(0, F.num(v) ?? 15)); else if (k === 'foto') st.fotos.has(v) ? st.fotos.delete(v) : st.fotos.add(v); else st.pausado = !st.pausado; render(); }, _st: st, _itemPortal: itemPortal };
})();
