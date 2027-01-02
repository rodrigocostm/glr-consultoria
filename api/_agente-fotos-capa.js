'use strict';
// ============================================================
// GLR Consultoria — Agente de Fotos de capa + conferente (executor, Shopee)
// ------------------------------------------------------------
// 1. Avaliador (Claude Haiku, visão): dá nota de 0 a 10 para a capa de cada anúncio ativo como
//    capa de marketplace (produto inteiro e nítido, luz, fundo limpo, sem colagem, print ou
//    texto demais). A nota fica guardada e só é refeita quando as fotos mudam ou depois de 30 dias.
// 2. Recorte (desde 02/01/2027, a pedido do usuário: a capa desenhada pelo Gemini ficava "com cara de IA"):
//    Claude Haiku escolhe a foto real do anúncio que mostra só o produto, inteiro; o Gemini devolve só a
//    máscara do produto; o sharp recorta os pixels originais e monta a capa em fundo branco, centralizada,
//    com sombra leve. Nada do produto é redesenhado.
// 3. Conferente (Claude Sonnet, visão, outro modelo): compara a capa nova com as fotos reais e
//    reprova qualquer diferença no produto (formato, cor, peças, proporção, quantidade, texto
//    ou marca nova). Reprovou: tenta uma vez mais com as diferenças apontadas; reprovou de novo,
//    não propõe nada.
// A troca é sempre de uma pessoa: a ação mostra a capa atual e a nova lado a lado. Enquanto
// FOTO.liberado for false, a troca fica só como simulação, em qualquer cliente (mesmo no automático).
// Cache em glr_sync_estado (recurso 'fotos_capa'). Arquivo com "_" na frente: não vira rota.
// ============================================================
const SUPA = 'https://rrodqlejqyaoomutriiw.supabase.co', BUCKET = 'fabrica';
// 02/01/2027: gemini-2.5-flash deixou de atender contas novas; tenta os modelos que fazem máscara e, sem eles, pede a silhueta ao modelo de imagem
const MODELOS_MASCARA = ['gemini-robotics-er-1.5-preview', 'gemini-flash-latest', 'gemini-2.5-flash'], GEMINI_IMAGEM = 'gemini-3.1-flash-image', AVALIADOR = 'claude-haiku-5-5', CONFERENTE = 'claude-sonnet-5-5';
// liberado (02/01/2027, usuário: "Não precisa da aprovação manual. Pode subir direto"): no cliente no automático a troca sai direto, com desfazer; em simulação continua só registrada
const FOTO = { liberado: true, notaRuim: 6, notaFiel: 8, porLoja: 3, avaliarPorRodada: 40, reavaliarDias: 30, refs: 9, lado: 1000, ocupa: 0.86 };
const DIA = 864e5, enc = encodeURIComponent, dado = r => r?.data ?? r;
const SEM_CREDITO = /credit|billing|quota|RESOURCE_EXHAUSTED/i;
const TRAVA = 'Troca de foto sempre passa por uma pessoa, que vê a capa atual e a nova antes.';

// ── Puras ──
const assinatura = ids => (ids || []).join(',');
function json(texto) {
  const s = String(texto || ''), i = s.indexOf('{'), f = s.lastIndexOf('}');
  if (i < 0 || f <= i) return null;
  try { return JSON.parse(s.slice(i, f + 1)); } catch (e) { return null; }
}
// conferente aprova só se for o mesmo produto, sem diferença no produto e sem texto/marca nova
function aprovada(cf) {
  return !!cf && cf.mesmo_produto === true && Number(cf.nota) >= FOTO.notaFiel && !cf.texto_ou_marca_nova && !(cf.diferencas || []).length;
}
// anúncios que precisam de capa nova: nota baixa, sem troca proposta nos últimos 30 dias, pior nota primeiro
function candidatos(itens, cache, recentes = new Set(), limite = FOTO.porLoja) {
  return itens.map(i => ({ ...i, av: cache[i.id] })).filter(i => i.av && i.av.assin === assinatura(i.ids) && Number(i.av.nota) < FOTO.notaRuim && i.urls.length && !recentes.has(String(i.id)))
    .sort((a, b) => a.av.nota - b.av.nota).slice(0, limite);
}
function precisaAvaliar(item, av, agora) {
  return !av || av.assin !== assinatura(item.ids) || agora - Date.parse(av.em || 0) > FOTO.reavaliarDias * DIA;
}
// ordem nova: a capa (melhor foto do produto) primeiro, depois as outras na ordem de hoje
function plano(classes, capa, n, capaRuim = false) {
  // a capa de hoje tirou nota ruim: ela nunca fica como está. Se o classificador a chamou de limpa, recorta;
  // e a nova capa vem de outra foto limpa ou recortável, quando houver
  if (capaRuim) {
    classes = [...classes];
    if (classes[0] === 'limpa') classes[0] = 'recortar';
    if (!Number.isInteger(capa) || capa <= 0 || capa >= n || !['recortar', 'limpa'].includes(classes[capa])) {
      const outra = t => classes.findIndex((c, i) => i > 0 && c === t);
      capa = outra('limpa') > 0 ? outra('limpa') : outra('recortar') > 0 ? outra('recortar') : classes[0] === 'recortar' ? 0 : -1;
    }
  }
  if (!Number.isInteger(capa) || capa < 0 || capa >= n || !['recortar', 'limpa'].includes(classes[capa])) return null;
  const ordem = [capa, ...Array.from({ length: n }, (_, i) => i).filter(i => i !== capa)];
  const passos = ordem.map(i => ({ i, recortar: classes[i] === 'recortar' }));
  return passos.some(p => p.recortar) || capa !== 0 ? passos : null;
}
function acaoDe({ conta, dia, item, av, fotos, recortadas, mantidas, nota }) {
  const antes = item.urls.slice(0, fotos.length);
  return { agente: 'fotos', tipo: 'trocar_fotos', marketplace: 'shopee', conta_id: String(conta), item_id: String(item.id), rotulo: String(item.n).slice(0, 90),
    chave: `foto:${conta}:${item.id}:${dia}`, direto: FOTO.liberado, so_simular: !FOTO.liberado, ...(FOTO.liberado ? {} : { escalar: true, trava: TRAVA }),
    motivo: `A capa atual tirou ${av.nota}/10${(av.problemas || []).length ? `: ${av.problemas.slice(0, 3).join('; ')}` : ''}. Recortei ${recortadas} ${recortadas === 1 ? 'foto' : 'fotos'} do próprio anúncio em fundo branco, sem redesenhar nada, e mantive ${mantidas} que já estavam limpas ou trazem medidas, detalhes ou o produto em uso. O conferente deu no mínimo ${nota}/10 de fidelidade.`,
    antes: { foto: antes[0], fotos: antes, nota: av.nota }, depois: { foto: fotos[0].url, fotos: fotos.map(f => f.url), nota },
    payload: { k: 'fotos_lista', itens: fotos.map(f => f.id ? { id: f.id } : { url: f.url }), ids_antes: item.ids }, rollback: { k: 'foto_capa_volta', ids: item.ids } };
}

// só o que muda o produto reprova; o resto fica anotado como detalhe
function lerConferente(r) {
  const lista = x => (Array.isArray(x) ? x : []).map(String).filter(Boolean).slice(0, 5);
  return { mesmo_produto: r.mesmo_produto === true, nota: Number(r.nota) || 0, diferencas: lista(r.diferencas_graves ?? r.diferencas), detalhes: lista(r.detalhes), texto_ou_marca_nova: !!r.texto_ou_marca_nova };
}

// ── IA ──
const SIS_AVALIA = `Você avalia a FOTO DE CAPA (primeira imagem) de um anúncio da Shopee Brasil. As outras imagens são as demais fotos do mesmo anúncio, só para você entender o produto.
Uma boa capa de marketplace: mostra o produto inteiro, nítido e centralizado, ocupando boa parte do quadro; luz boa; fundo limpo (branco ou ambiente simples); sem colagem confusa, sem print de tela, sem marca d'água, sem texto grande cobrindo o produto, sem foto escura, torta, cortada ou pixelada.
Dê nota de 0 a 10 só para a capa. Seja exigente: 8 a 10 é capa de loja grande; 6 a 7 aceitável; abaixo de 6 perde clique.
Responda só JSON: {"nota":0,"problemas":["até 3 problemas curtos em português"]}`;
const SIS_CONFERE = `Você é o conferente de fotos de uma loja da Shopee. As primeiras imagens são as FOTOS REAIS do produto. A última imagem é uma FOTO NOVA: o produto recortado de uma delas e posto em fundo branco.
Sua única tarefa é dizer se a foto nova mostra EXATAMENTE o mesmo produto que o comprador vai receber. Compare formato, cor e tom, peças e acessórios, quantidade de itens, proporção e tamanho relativo, acabamento, estampas e o texto ou marca impressos no próprio produto.
Separe o que você achar em dois grupos:
- diferencas_graves: o comprador receberia algo diferente do que a foto mostra. Exemplos: parte do produto cortada fora no recorte, pedaço do fundo ou de outro objeto grudado no produto, formato diferente, cor ou tom diferente, peça ou acessório a mais ou a menos, quantidade diferente, proporção visivelmente diferente, estampa diferente, texto ou logotipo que não existe ou mudou, luz acesa ou efeito que as fotos reais não mostram.
- detalhes: o que não muda o produto. Exemplos: parte escondida pelo ângulo, fundo, luz, sombra, reflexo, nitidez, texto miúdo que ficou menos legível mas é o mesmo do original, variação que você mesmo acha imperceptível.
Na dúvida se algo é grave, é grave.
Responda só JSON: {"mesmo_produto":true,"nota":0,"diferencas_graves":["curta, em português; vazio se não houver"],"detalhes":["curto; vazio se não houver"],"texto_ou_marca_nova":false}
nota = fidelidade ao produto real, de 0 a 10.`;
async function claude(h, modelo, sistema, imagens, texto, extra) {
  const sdk = require('@anthropic-ai/sdk'), Anthropic = sdk.default || sdk;
  const cli = require('./_ia-uso').medir(new Anthropic({ apiKey: h.anthropicKey }), 'agente-fotos', extra);
  const content = [...imagens.flatMap((img, i) => [{ type: 'text', text: img.rotulo || `Imagem ${i + 1}` }, { type: 'image', source: { type: 'base64', media_type: img.mimeType, data: img.data } }]), { type: 'text', text: texto }];
  const r = await cli.messages.create({ model: modelo, max_tokens: 600, system: sistema, messages: [{ role: 'user', content }] });
  return json((r.content || []).map(b => b.text || '').join(''));
}
async function avaliar(h, item, imgs, extra) {
  const r = await claude(h, AVALIADOR, SIS_AVALIA, imgs.map((x, i) => ({ ...x, rotulo: i ? `Outra foto do anúncio (${i + 1})` : 'CAPA ATUAL' })), `Anúncio: ${String(item.n).slice(0, 120)}`, extra);
  if (!r || !Number.isFinite(Number(r.nota))) throw new Error('Avaliador sem resposta válida.');
  return { nota: Math.max(0, Math.min(10, Math.round(Number(r.nota) * 10) / 10)), problemas: (r.problemas || []).map(String).slice(0, 3) };
}
async function conferir(h, item, refs, nova, extra) {
  const r = await claude(h, CONFERENTE, SIS_CONFERE, [...refs.map((x, i) => ({ ...x, rotulo: `Foto real ${i + 1}` })), { ...nova, rotulo: 'FOTO NOVA (recorte da foto real)' }], `Produto: ${String(item.n).slice(0, 120)}`, extra);
  if (!r) throw new Error('Conferente sem resposta válida.');
  return lerConferente(r);
}
const SIS_CLASSIFICA = `Você trata as fotos de um anúncio da Shopee. Para CADA foto, diga o que fazer:
- "recortar": o produto vendido aparece inteiro (ou quase inteiro) e o fundo NÃO é branco liso: ambiente, cenário, parque, quarto, fundo colorido, textos, selos ou ícones em volta. Também vale quando há várias peças do kit espalhadas, ou quando uma pessoa ou criança está perto ou tocando, desde que o produto não fique em boa parte escondido. Vai virar só o produto, com os pixels da própria foto, em fundo branco.
- "limpa": já mostra só o produto em fundo branco ou claro e liso, sem texto. Fica como está.
- "manter": só quando recortar tiraria o que a foto mostra: tabela de medidas ou de tamanhos, detalhe com setas e legendas, embalagem, ou o produto em boa parte escondido por uma pessoa. Fica como está.
O cliente quer todas as fotos tratadas: na dúvida entre "recortar" e "manter", escolha "recortar".
Escolha também "capa": o número da foto ("recortar" ou "limpa") que melhor mostra o produto inteiro, de frente ou 3/4. Só use -1 se nenhuma foto mostra o produto inteiro.
Responda só JSON: {"fotos":[{"i":0,"acao":"recortar"}],"capa":0}  (i começa em 0, uma entrada por foto)`;
async function classificar(h, item, imgs, extra) {
  const r = await claude(h, CONFERENTE, SIS_CLASSIFICA, imgs.map((x, i) => ({ ...x, rotulo: `Foto ${i}` })), `Produto: ${String(item.n).slice(0, 120)}`, extra);
  const classes = imgs.map((_, i) => { const a = (r?.fotos || []).find(f => Number(f.i) === i)?.acao; return ['recortar', 'limpa', 'manter'].includes(a) ? a : 'manter'; });
  return { classes, capa: Number(r?.capa) };
}
const PROMPT_MASCARA = nome => `Give the segmentation mask for the product being sold${nome ? ` (${String(nome).slice(0, 100)})` : ''}: the whole product with all its parts and accessories that are part of it. Exclude people, hands, text, badges, icons and background. Output a JSON list of segmentation masks where each entry contains the 2D bounding box in the key "box_2d", the segmentation mask in key "mask", and the text label in the key "label".`;
function lista(texto) {
  const s = String(texto || '').replace(/```json|```/g, ''), i = s.indexOf('['), f = s.lastIndexOf(']');
  if (i < 0 || f <= i) return [];
  try { const x = JSON.parse(s.slice(i, f + 1)); return Array.isArray(x) ? x : []; } catch (e) { return []; }
}
async function gemini(h, modelo, partes, config) {
  if (!h.geminiKey) throw new Error('GEMINI_API_KEY não configurada no servidor.');
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${modelo}:generateContent`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': h.geminiKey },
    body: JSON.stringify({ contents: [{ parts: partes }], generationConfig: config }), signal: AbortSignal.timeout(90000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error?.message || `Gemini HTTP ${r.status}`);
  return j.candidates?.[0]?.content?.parts || [];
}
// modelos que atendem a chave: os fixos primeiro e, se a lista do Google responder, os flash de texto mais novos
let MODELOS_VIVOS = null;
async function modelosMascara(h) {
  if (MODELOS_VIVOS) return MODELOS_VIVOS;
  let vivos = [];
  try {
    const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', { headers: { 'x-goog-api-key': h.geminiKey }, signal: AbortSignal.timeout(15000) });
    const j = await r.json().catch(() => ({}));
    vivos = (j.models || []).filter(m => (m.supportedGenerationMethods || []).includes('generateContent')).map(m => String(m.name).replace(/^models\//, ''));
  } catch (e) { vivos = []; }
  if (!vivos.length) return (MODELOS_VIVOS = MODELOS_MASCARA);
  const extra = vivos.filter(n => /flash|robotics/.test(n) && !/image|tts|audio|live|lite|embed|thinking-exp/.test(n) && !MODELOS_MASCARA.includes(n)).sort().reverse();
  return (MODELOS_VIVOS = [...MODELOS_MASCARA.filter(n => vivos.includes(n)), ...extra].slice(0, 4));
}
const PROMPT_SILHUETA = 'Return a black and white mask of this exact photo, with the same size, framing and position: the product being sold in pure white, and everything else (background, floor, people, hands, text, badges) in pure black. Do not move, resize, crop or redraw anything. Output only the mask image.';
async function mascara(h, img, nome) {
  let ultimo = null;
  for (const modelo of await modelosMascara(h)) {
    try {
      const partes = await gemini(h, modelo, [{ inlineData: { mimeType: img.mimeType, data: img.data } }, { text: PROMPT_MASCARA(nome) }], { temperature: 0.2, thinkingConfig: { thinkingBudget: 0 } });
      const ms = lista(partes.map(p => p.text || '').join('')).filter(m => Array.isArray(m.box_2d) && m.box_2d.length === 4 && typeof m.mask === 'string');
      if (ms.length) return ms;
    } catch (e) { if (SEM_CREDITO.test(String(e.message || e))) throw e; ultimo = e; }
  }
  // silhueta do modelo de imagem: só serve de máscara; os pixels da capa continuam os da foto real
  const partes = await gemini(h, GEMINI_IMAGEM, [{ text: PROMPT_SILHUETA }, { inlineData: { mimeType: img.mimeType, data: img.data } }], { responseModalities: ['IMAGE'] });
  const inl = partes.map(p => p.inlineData || p.inline_data).find(Boolean);
  if (!inl?.data) throw ultimo || new Error('Sem máscara do produto.');
  return [{ box_2d: [0, 0, 1000, 1000], mask: inl.data, label: 'silhueta' }];
}
// pixels originais do produto (máscara do Gemini) em fundo branco, centralizado, com sombra de contato leve
async function montarCapa(img, masks) {
  const sharp = require('sharp'), buf = Buffer.from(img.data, 'base64'), { width: W, height: H } = await sharp(buf).metadata();
  const alfa = Buffer.alloc(W * H); let partes = 0;
  for (const m of masks) {
    const [y0, x0, y1, x1] = m.box_2d.map(Number), L = Math.max(0, Math.round(x0 / 1000 * W)), T = Math.max(0, Math.round(y0 / 1000 * H));
    const w = Math.min(W - L, Math.round((x1 - x0) / 1000 * W)), hh = Math.min(H - T, Math.round((y1 - y0) / 1000 * H));
    if (w < 8 || hh < 8) continue;
    const png = Buffer.from(m.mask.replace(/^data:image\/\w+;base64,/, ''), 'base64');
    const px = await sharp(png).greyscale().resize(w, hh, { fit: 'fill' }).raw().toBuffer({ resolveWithObject: true });
    const ch = px.info.channels;
    for (let y = 0; y < hh; y++) for (let x = 0; x < w; x++) {
      const v = Math.max(0, Math.min(255, (px.data[(y * w + x) * ch] - 64) * 2)), i = (T + y) * W + L + x;
      if (v > alfa[i]) alfa[i] = v;
    }
    partes++;
  }
  if (!partes) throw new Error('Sem máscara do produto.');
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (alfa[y * W + x] > 40) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0 || (x1 - x0) * (y1 - y0) < W * H * 0.03) throw new Error('A máscara do produto ficou pequena demais.');
  let cheio = 0; for (let i = 0; i < alfa.length; i++) if (alfa[i] > 40) cheio++;
  if (cheio > W * H * 0.97) throw new Error('A máscara pegou a foto inteira.');
  // RGBA montado à mão: pixels originais + máscara, só na caixa do produto
  const rgb = await sharp(buf).removeAlpha().raw().toBuffer(), cw = x1 - x0 + 1, chh = y1 - y0 + 1, rgba = Buffer.alloc(cw * chh * 4);
  for (let y = 0; y < chh; y++) for (let x = 0; x < cw; x++) {
    const o = ((y0 + y) * W + x0 + x), d = (y * cw + x) * 4;
    rgba[d] = rgb[o * 3]; rgba[d + 1] = rgb[o * 3 + 1]; rgba[d + 2] = rgb[o * 3 + 2]; rgba[d + 3] = alfa[o];
  }
  const recorte = await sharp(rgba, { raw: { width: cw, height: chh, channels: 4 } }).png().toBuffer();
  const Lado = FOTO.lado, k = Math.min(Lado * FOTO.ocupa / (x1 - x0 + 1), Lado * FOTO.ocupa / (y1 - y0 + 1));
  const pw = Math.round((x1 - x0 + 1) * k), ph = Math.round((y1 - y0 + 1) * k), px = Math.round((Lado - pw) / 2), py = Math.round((Lado - ph) / 2 + Lado * 0.02);
  const produto = await sharp(recorte).resize(pw, ph).png().toBuffer(), base = py + ph;
  const sombra = Buffer.from(`<svg width="${Lado}" height="${Lado}" xmlns="http://www.w3.org/2000/svg"><defs><filter id="b"><feGaussianBlur stdDeviation="${Lado * 0.018}"/></filter></defs><ellipse cx="${Lado / 2}" cy="${base - Lado * 0.012}" rx="${pw * 0.41}" ry="${Lado * 0.018}" fill="#000" fill-opacity="0.3" filter="url(#b)"/></svg>`);
  const jpg = await sharp({ create: { width: Lado, height: Lado, channels: 3, background: '#ffffff' } }).composite([{ input: sombra }, { input: produto, left: px, top: py }]).jpeg({ quality: 90 }).toBuffer();
  return { mimeType: 'image/jpeg', data: jpg.toString('base64') };
}
async function recortar(h, item, img) { return montarCapa(img, await mascara(h, img, item.n)); }
// guarda em JPEG 1024 px no bucket público da Fábrica; a URL é a que a Shopee baixa na troca
async function guardar(img, conta, item) {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY; if (!key) throw new Error('Sem chave do armazenamento.');
  const jpg = await require('sharp')(Buffer.from(img.data, 'base64')).resize({ width: 1024, height: 1024, fit: 'contain', background: '#ffffff' }).flatten({ background: '#ffffff' }).jpeg({ quality: 88 }).toBuffer();
  const caminho = `agente-fotos/${String(conta).replace(/\D/g, '')}/${String(item).replace(/\D/g, '')}-${Date.now()}.jpg`;
  const r = await fetch(`${SUPA}/storage/v1/object/${BUCKET}/${caminho}`, { method: 'POST', headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'image/jpeg', 'x-upsert': 'true' }, body: jpg, signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`Não consegui guardar a foto (HTTP ${r.status}).`);
  return `${SUPA}/storage/v1/object/public/${BUCKET}/${caminho}`;
}
const baixar = url => require('./_imagem-segura').baixarImagem(url);
const IA = { avaliar, classificar, conferir, recortar, guardar, baixar };

// ── Leitura da loja ──
async function anunciosAtivos(t, conta) {
  const ids = [];
  for (let off = 0; off < 2000; off += 100) {
    const r = dado(await t('shopee_list_items', { shopId: conta, offset: off, page_size: 100, item_status: 'NORMAL' }));
    const lista = r?.response?.item || r?.item || [];
    ids.push(...lista.map(x => Number(x.item_id)));
    if (!(r?.response?.has_next_page ?? r?.has_next_page) || !lista.length) break;
  }
  const out = [];
  for (let i = 0; i < ids.length; i += 50) {
    const r = dado(await t('shopee_get_items_batch', { shopId: conta, item_id_list: ids.slice(i, i + 50) }));
    for (const b of (r?.response?.item_list || r?.item_list || [])) if (b.item_status === 'NORMAL') out.push({ id: String(b.item_id), n: b.item_name, ids: b.image?.image_id_list || [], urls: b.image?.image_url_list || [] });
  }
  return out;
}

// Propostas de uma loja Shopee. c = contexto da rodada (h, dia, agora, passadas, acabou, prazoMs)
async function propor(c, ct) {
  const ia = c.h.fotosIA || IA, extra = { conta_id: ct.id, cliente_id: c.cli?.id }, linha = (await c.h.sbSelect('glr_sync_estado', `marketplace=eq.shopee&conta_id=eq.${enc(ct.id)}&recurso=eq.fotos_capa&select=cursor`).catch(() => []))[0];
  const cache = { ...(linha?.cursor?.itens || {}) }, itens = await anunciosAtivos(c.h.t, ct.id), avisos = [];
  let avaliados = 0;
  const fila = itens.filter(i => i.urls.length && precisaAvaliar(i, cache[i.id], c.agora)).slice(0, FOTO.avaliarPorRodada);
  for (let i = 0; i < fila.length; i += 5) {
    if (c.acabou()) break;
    await Promise.all(fila.slice(i, i + 5).map(async item => {
      try {
        const imgs = (await Promise.all(item.urls.slice(0, 3).map(u => ia.baixar(u).catch(() => null)))).filter(Boolean);
        if (!imgs.length) return;
        cache[item.id] = { ...(await ia.avaliar(c.h, item, imgs, extra)), assin: assinatura(item.ids), em: new Date(c.agora).toISOString() }; avaliados++;
      } catch (e) { avisos.push(String(e.message || e).slice(0, 120)); }
    }));
  }
  const recentes = new Set(c.passadas.filter(a => a.agente === 'fotos' && a.conta_id === String(ct.id) && c.agora - Date.parse(a.criado_em) < 30 * DIA && !['erro', 'expirada'].includes(a.status)).map(a => String(a.item_id)));
  // capa que o conferente reprovou há menos de 7 dias não volta a ser gerada (cada tentativa custa)
  for (const [id, av] of Object.entries(cache)) if (av?.conferente && !av.conferente.aprovada && c.agora - Date.parse(av.conferente.em || 0) < 7 * DIA) recentes.add(String(id));
  const out = [];
  // botão "Rodar Fotos agora": todos os anúncios pendentes, 3 por vez, até o tempo acabar
  const fila2 = candidatos(itens, cache, recentes, c.so === 'fotos' ? 12 : FOTO.porLoja);
  let semCredito = false;
  const tratar = async item => {
    if (semCredito || c.acabou() || c.prazoMs() < 130000) return; // sobra tempo para subir na Shopee o que já ficou pronto
    try {
      const refs = (await Promise.all(item.urls.slice(0, FOTO.refs).map(u => ia.baixar(u).catch(() => null)))).filter(Boolean);
      if (!refs.length) return;
      const emIso = new Date(c.agora).toISOString(), nome = String(item.n).slice(0, 40), marca = (ok, x) => { cache[item.id] = { ...cache[item.id], conferente: { aprovada: ok, em: emIso, ...x } }; };
      const { classes, capa } = await ia.classificar(c.h, item, refs, extra), passos = plano(classes, capa, refs.length, Number(item.av?.nota) < FOTO.notaRuim);
      if (!passos) { marca(false, { nota: 0, diferencas: ['nenhuma foto do anúncio mostra só o produto'] }); avisos.push(`"${nome}": nenhuma foto do anúncio mostra só o produto para recortar.`); return; }
      // recorta 3 fotos por vez; recorte reprovado volta a ser a foto original naquela posição
      const fotos = [], notas = [], reprovadas = [];
      for (let k = 0; k < passos.length; k += 3) await Promise.all(passos.slice(k, k + 3).map(async (p, j) => {
        const pos = k + j, manter = () => { fotos[pos] = { id: item.ids[p.i], url: item.urls[p.i] }; };
        if (!p.recortar || (pos > 0 && c.prazoMs() < 90000)) return manter(); // sem tempo: as fotos de dentro ficam como estão e a troca sobe nesta rodada
        try {
          const nova = await ia.recortar(c.h, item, refs[p.i]), cf = await ia.conferir(c.h, item, [refs[p.i]], nova, extra);
          if (!aprovada(cf)) { reprovadas.push({ pos, motivo: cf.diferencas.join('; ') || 'produto diferente' }); return manter(); }
          notas.push(cf.nota); fotos[pos] = { url: await ia.guardar(nova, ct.id, `${item.id}${p.i}`) };
        } catch (e) { if (SEM_CREDITO.test(String(e.message || e))) throw e; reprovadas.push({ pos, motivo: String(e.message || e).slice(0, 80) }); manter(); }
      }));
      // a capa precisa ser foto limpa: se o recorte da capa foi reprovado e ela não era limpa, não propõe
      if (reprovadas.some(r => r.pos === 0) && passos[0].recortar) { marca(false, { nota: 0, diferencas: [`capa: ${reprovadas.find(r => r.pos === 0).motivo}`] }); avisos.push(`Capa de "${nome}" reprovada pelo conferente: ${reprovadas.find(r => r.pos === 0).motivo}.`); return; }
      const recortadas = fotos.filter(f => !f.id).length;
      if (!recortadas && passos[0].i === 0) { marca(false, { nota: 0, diferencas: ['nenhum recorte aprovado'] }); return; }
      const nota = notas.length ? Math.min(...notas) : 10;
      marca(true, { nota, recortadas, reprovadas: reprovadas.length, classes });
      out.push(acaoDe({ conta: ct.id, dia: c.dia, item, av: cache[item.id], fotos, recortadas, mantidas: fotos.length - recortadas, nota }));
    } catch (e) {
      avisos.push(String(e.message || e).slice(0, 160));
      if (SEM_CREDITO.test(String(e.message || e))) semCredito = true; // sem crédito de geração: as outras também falhariam
    }
  };
  for (let k = 0; k < fila2.length && !semCredito; k += 3) await Promise.all(fila2.slice(k, k + 3).map(tratar));
  const iso = new Date(c.agora).toISOString(), notas = Object.values(cache).filter(x => Number.isFinite(x.nota));
  await c.h.sbUpsert('glr_sync_estado', [{ marketplace: 'shopee', conta_id: String(ct.id), recurso: 'fotos_capa', ultima_tentativa: iso, ultimo_sucesso: iso, ultimo_erro: avisos[0] || null, registros: notas.length,
    cursor: { em: iso, itens: cache, avaliados, ruins: notas.filter(x => x.nota < FOTO.notaRuim).length, propostas: out.length } }], 'marketplace,conta_id,recurso').catch(() => {});
  if (avisos.length && c.avisos) c.avisos.fotos = [...new Set([c.avisos.fotos, ...avisos].filter(Boolean))].slice(0, 4).join(' ');
  return out;
}

module.exports = { plano, lerConferente, FOTO, TRAVA, propor, candidatos, aprovada, precisaAvaliar, acaoDe, assinatura, json, lista, montarCapa, anunciosAtivos };
