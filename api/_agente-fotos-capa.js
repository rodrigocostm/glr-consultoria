'use strict';
// ============================================================
// GLR Consultoria — Agente de Fotos de capa + conferente (executor, Shopee)
// ------------------------------------------------------------
// 1. Avaliador (Claude Haiku, visão): dá nota de 0 a 10 para a capa de cada anúncio ativo como
//    capa de marketplace (produto inteiro e nítido, luz, fundo limpo, sem colagem, print ou
//    texto demais). A nota fica guardada e só é refeita quando as fotos mudam ou depois de 30 dias.
// 2. Gerador (Gemini, imagem): para a capa com nota baixa, faz uma capa nova usando TODAS as fotos
//    reais do anúncio como referência. A foto real manda em formato, cor, peças e proporção;
//    a IA muda só fundo, luz e enquadramento.
// 3. Conferente (Claude Sonnet, visão, outro modelo): compara a capa nova com as fotos reais e
//    reprova qualquer diferença no produto (formato, cor, peças, proporção, quantidade, texto
//    ou marca nova). Reprovou: tenta uma vez mais com as diferenças apontadas; reprovou de novo,
//    não propõe nada.
// A troca é sempre de uma pessoa: a ação mostra a capa atual e a nova lado a lado. Enquanto
// FOTO.liberado for false, a troca fica só como simulação, em qualquer cliente (mesmo no automático).
// Cache em glr_sync_estado (recurso 'fotos_capa'). Arquivo com "_" na frente: não vira rota.
// ============================================================
const SUPA = 'https://rrodqlejqyaoomutriiw.supabase.co', BUCKET = 'fabrica';
const GEMINI = 'gemini-3.1-flash-image', AVALIADOR = 'claude-haiku-5-5', CONFERENTE = 'claude-sonnet-5-5';
const FOTO = { liberado: false, notaRuim: 6, notaFiel: 8, porLoja: 3, avaliarPorRodada: 40, reavaliarDias: 30, refs: 4 };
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
function candidatos(itens, cache, recentes = new Set()) {
  return itens.map(i => ({ ...i, av: cache[i.id] })).filter(i => i.av && i.av.assin === assinatura(i.ids) && Number(i.av.nota) < FOTO.notaRuim && i.urls.length && !recentes.has(String(i.id)))
    .sort((a, b) => a.av.nota - b.av.nota).slice(0, FOTO.porLoja);
}
function precisaAvaliar(item, av, agora) {
  return !av || av.assin !== assinatura(item.ids) || agora - Date.parse(av.em || 0) > FOTO.reavaliarDias * DIA;
}
function acaoDe({ conta, dia, item, av, nova, cf, refs }) {
  return { agente: 'fotos', tipo: 'trocar_capa', marketplace: 'shopee', conta_id: String(conta), item_id: String(item.id), rotulo: String(item.n).slice(0, 90),
    chave: `foto:${conta}:${item.id}:${dia}`, escalar: true, so_simular: !FOTO.liberado, trava: TRAVA,
    motivo: `A capa atual tirou ${av.nota}/10${(av.problemas || []).length ? `: ${av.problemas.slice(0, 3).join('; ')}` : ''}. Fiz uma capa nova a partir das ${refs} fotos reais do anúncio. O conferente comparou com essas fotos e deu ${cf.nota}/10 de fidelidade: mesmo formato, cor, peças e proporção.`,
    antes: { foto: item.urls[0], fotos: item.urls.slice(0, FOTO.refs), nota: av.nota }, depois: { foto: nova, nota: cf.nota },
    payload: { k: 'foto_capa', url: nova, ids_antes: item.ids }, rollback: { k: 'foto_capa_volta', ids: item.ids } };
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
const SIS_CONFERE = `Você é o conferente de fotos de uma loja da Shopee. As primeiras imagens são as FOTOS REAIS do produto. A última imagem é uma CAPA NOVA feita por IA a partir delas.
Sua única tarefa é dizer se a capa nova mostra EXATAMENTE o mesmo produto que o comprador vai receber. Compare formato, cor e tom, peças e acessórios, quantidade de itens, proporção e tamanho relativo, acabamento, estampas e o texto ou marca impressos no próprio produto.
Separe o que você achar em dois grupos:
- diferencas_graves: o comprador receberia algo diferente do que a capa mostra. Exemplos: formato diferente, cor ou tom diferente, peça ou acessório a mais ou a menos, quantidade diferente, proporção visivelmente diferente, estampa diferente, texto ou logotipo que não existe ou mudou, luz acesa ou efeito que as fotos reais não mostram.
- detalhes: o que não muda o produto. Exemplos: parte escondida pelo ângulo, fundo, luz, sombra, reflexo, nitidez, texto miúdo que ficou menos legível mas é o mesmo do original, variação que você mesmo acha imperceptível.
Na dúvida se algo é grave, é grave.
Responda só JSON: {"mesmo_produto":true,"nota":0,"diferencas_graves":["curta, em português; vazio se não houver"],"detalhes":["curto; vazio se não houver"],"texto_ou_marca_nova":false}
nota = fidelidade ao produto real, de 0 a 10.`;
const PROMPT_CAPA = (nome, feedback) => [
  'Crie a FOTO DE CAPA de um anúncio de marketplace (Shopee Brasil) para o MESMO produto das imagens enviadas, que são fotos reais dele.',
  'O produto precisa ficar IDÊNTICO ao das fotos reais: mesmo formato, mesmas cores e tons, mesmas peças e acessórios, mesma quantidade, mesma proporção e os mesmos detalhes e estampas. Não acrescente, não tire e não redesenhe nada no produto.',
  'Mude só a apresentação: fundo branco liso ou levemente claro, produto inteiro, centralizado e nítido, ocupando cerca de 80% do quadro, ângulo frontal em 3/4, luz de estúdio suave, sombra de contato leve.',
  'Sem nenhum texto, selo, logotipo, marca d\'água, moldura, seta ou objeto que não esteja nas fotos reais. Formato quadrado.',
  nome ? `Produto: ${String(nome).slice(0, 120)}.` : '',
  feedback ? `Uma tentativa anterior foi REPROVADA pelo conferente por estas diferenças, que precisam ser corrigidas: ${feedback}.` : '',
].filter(Boolean).join(' ');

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
  const r = await claude(h, CONFERENTE, SIS_CONFERE, [...refs.map((x, i) => ({ ...x, rotulo: `Foto real ${i + 1}` })), { ...nova, rotulo: 'CAPA NOVA (feita por IA)' }], `Produto: ${String(item.n).slice(0, 120)}`, extra);
  if (!r) throw new Error('Conferente sem resposta válida.');
  return lerConferente(r);
}
async function gerar(h, item, refs, feedback) {
  if (!h.geminiKey) throw new Error('GEMINI_API_KEY não configurada no servidor.');
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${GEMINI}:generateContent`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': h.geminiKey },
    body: JSON.stringify({ contents: [{ parts: [{ text: PROMPT_CAPA(item.n, feedback) }, ...refs.map(x => ({ inlineData: { mimeType: x.mimeType, data: x.data } }))] }], generationConfig: { responseModalities: ['IMAGE'], imageConfig: { aspectRatio: '1:1' } } }),
    signal: AbortSignal.timeout(90000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error?.message || `Gemini HTTP ${r.status}`);
  const part = (j.candidates?.[0]?.content?.parts || []).find(x => x.inlineData || x.inline_data), inl = part?.inlineData || part?.inline_data;
  if (!inl?.data) throw new Error(`Gemini não devolveu imagem (${j.candidates?.[0]?.finishReason || 'sem imagem'}).`);
  return { mimeType: inl.mimeType || 'image/png', data: inl.data };
}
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
const IA = { avaliar, conferir, gerar, guardar, baixar };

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
  const recentes = new Set(c.passadas.filter(a => a.agente === 'fotos' && a.conta_id === String(ct.id) && c.agora - Date.parse(a.criado_em) < 30 * DIA && a.status !== 'erro').map(a => String(a.item_id)));
  // capa que o conferente reprovou há menos de 7 dias não volta a ser gerada (cada tentativa custa)
  for (const [id, av] of Object.entries(cache)) if (av?.conferente && !av.conferente.aprovada && c.agora - Date.parse(av.conferente.em || 0) < 7 * DIA) recentes.add(String(id));
  const out = [];
  for (const item of candidatos(itens, cache, recentes)) {
    if (c.acabou() || c.prazoMs() < 100000) break;
    try {
      const refs = (await Promise.all(item.urls.slice(0, FOTO.refs).map(u => ia.baixar(u).catch(() => null)))).filter(Boolean);
      if (!refs.length) continue;
      let nova = null, cf = null, feedback = null;
      for (let tentativa = 0; tentativa < 2 && !aprovada(cf); tentativa++) {
        nova = await ia.gerar(c.h, item, refs, feedback);
        cf = await ia.conferir(c.h, item, refs, nova, extra);
        feedback = cf.diferencas.join('; ') || (cf.texto_ou_marca_nova ? 'apareceu texto ou marca que não existe no produto' : 'o produto não ficou igual ao das fotos reais');
      }
      cache[item.id] = { ...cache[item.id], conferente: { aprovada: aprovada(cf), nota: cf.nota, diferencas: cf.diferencas, detalhes: cf.detalhes || [], em: new Date(c.agora).toISOString() } };
      if (!aprovada(cf)) { avisos.push(`Capa nova de "${String(item.n).slice(0, 40)}" reprovada pelo conferente: ${feedback}.`); continue; }
      out.push(acaoDe({ conta: ct.id, dia: c.dia, item, av: cache[item.id], nova: await ia.guardar(nova, ct.id, item.id), cf, refs: refs.length }));
    } catch (e) {
      avisos.push(String(e.message || e).slice(0, 160));
      if (SEM_CREDITO.test(String(e.message || e))) break; // sem crédito de geração: as outras também falhariam
    }
  }
  const iso = new Date(c.agora).toISOString(), notas = Object.values(cache).filter(x => Number.isFinite(x.nota));
  await c.h.sbUpsert('glr_sync_estado', [{ marketplace: 'shopee', conta_id: String(ct.id), recurso: 'fotos_capa', ultima_tentativa: iso, ultimo_sucesso: iso, ultimo_erro: avisos[0] || null, registros: notas.length,
    cursor: { em: iso, itens: cache, avaliados, ruins: notas.filter(x => x.nota < FOTO.notaRuim).length, propostas: out.length } }], 'marketplace,conta_id,recurso').catch(() => {});
  if (avisos.length && c.avisos) c.avisos.fotos = [...new Set([c.avisos.fotos, ...avisos].filter(Boolean))].slice(0, 4).join(' ');
  return out;
}

module.exports = { lerConferente, FOTO, TRAVA, propor, candidatos, aprovada, precisaAvaliar, acaoDe, assinatura, json, PROMPT_CAPA, anunciosAtivos };
