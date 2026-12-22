'use strict';
// ============================================================
// GLR Consultoria — Agentes executores: envio e desfazer
// ------------------------------------------------------------
// enviar(h, acao, payload) faz UMA mudança no canal pelos mesmos caminhos conferidos das telas
// e só devolve { rollback?, resultado } depois que o canal confirmou. Falha = exceção.
// executar() e desfazer() reservam a linha antes (troca de status), releem a política e o botão
// de emergência e registram o resultado. Nenhum dos dois envia nada em simulação.
// ============================================================
const P = require('./_executor-politica');
const PT = require('./_agente-preco-titulo');
const Tim = require('./_tim-execucao');

const dado = r => r?.data ?? r, limpo = e => String(e?.message || e).slice(0, 400);
const TABELA = 'glr_acao_fila';

async function enviar(h, a, p) {
  const { t } = h, mkt = a.marketplace, conta = a.conta_id;
  if (!p?.k) throw new Error('Esta ação é só para uma pessoa resolver.');
  if (p.k === 'preco') {
    const cli = (await h.lerStorage('glr_clientes') || []).find(c => String(c.id) === String(a.cliente_id)); if (!cli) throw new Error('Cliente não encontrado.');
    const conferir = require('./_preco-trava').criar({ sbSelect: h.sbSelect, lerStorage: h.lerStorage, t })({ mkt, conta, item: a.item_id, cliente: cli });
    const r = await PT.aplicarMudanca(t, mkt, conta, a.item_id, { acao: 'preco', pct: p.pct }, conferir);
    if (!r.ok) throw new Error(r.erro);
    return { resultado: { de: r.de, para: r.para, linhas: r.linhas }, rollback: { k: 'preco_volta', de: r.para, para: r.de, linhas: r.linhas } };
  }
  if (p.k === 'preco_volta') {
    // só volta se o preço ainda for o que o agente deixou; se alguém mexeu depois, uma pessoa decide
    const era = new Map((p.linhas || []).map(v => [String(v.variacao), v])), conferir = linhas => linhas.every(v => { const x = era.get(String(v.variacao)); return x && Math.abs(x.para - v.de) < 0.005 && Math.abs(x.de - v.para) < 0.03; }) ? { ok: true } : { ok: false, erro: 'O preço mudou depois do ajuste do agente. Volte pelo painel do marketplace.' };
    const r = await require('./_preco-lote').aplicarGuardado(t, { mkt, conta, id: a.item_id, pct: (p.para / p.de - 1) * 100 }, conferir);
    if (!r.ok) throw new Error(r.erro);
    return { resultado: { de: r.de, para: r.para } };
  }
  if (p.k === 'titulo') {
    const r = await PT.aplicarMudanca(t, mkt, conta, a.item_id, { acao: 'anuncio', para: p.para });
    if (!r.ok) throw new Error(r.erro);
    return { resultado: { titulo: p.para } };
  }
  if (p.k === 'descricao') {
    await t('update_description', { meliUserId: conta, item_id: a.item_id, plain_text: p.texto });
    const lido = dado(await t('get_description', { meliUserId: conta, item_id: a.item_id }));
    const n = s => String(s || '').replace(/\s+/g, ' ').trim();
    if (n(lido?.plain_text) !== n(p.texto)) throw new Error('O Mercado Livre não mostrou a descrição nova.');
    return { resultado: { tamanho: p.texto.length } };
  }
  if (p.k === 'ficha') {
    await t('raw_write', { method: 'PUT', path: `/items/${a.item_id}`, meliUserId: conta, body: { attributes: p.attributes } });
    const lido = dado(await t('raw_read', { method: 'GET', path: `/items/${a.item_id}?attributes=id,attributes`, meliUserId: conta })), v = id => lido?.attributes?.find(x => x.id === id)?.value_id ?? null;
    if (!p.attributes.every(x => String(v(x.id) ?? '') === String(x.value_id ?? ''))) throw new Error('O Mercado Livre não mostrou a ficha nova.');
    return { resultado: { campos: p.attributes.length } };
  }
  if (p.k === 'promo_ml') {
    // relê a oferta: a faixa de preço e a campanha podem ter mudado desde a análise
    const { item, promos } = await Tim.lerML(t, conta, a.item_id), propria = p.tipo === 'PRICE_DISCOUNT';
    const promo = propria ? { type: p.tipo } : promos.find(x => x.type === p.tipo && x.status === 'candidate' && String(x.id) === String(p.id));
    if (!promo) throw new Error('Essa campanha não está mais disponível para o anúncio.');
    if (item.status !== 'active' || Math.abs(Number(item.price) - Number(a.antes?.valor)) > 0.01) throw new Error('O preço do anúncio mudou desde a análise.');
    const M = require('../js/promocoes-ml-aplicar'), f = M.faixa(promo, Number(item.price)), fixo = M.PRECO_FIXO.has(p.tipo) ? Number(promo.price) : null;
    if (fixo != null ? Math.abs(fixo - p.preco) > 0.01 : p.preco < f.min - 0.005 || p.preco > f.max + 0.005) throw new Error('O Mercado Livre mudou o preço aceito nessa campanha.');
    const r = await Tim.executarML(t, { meli: conta, item_id: a.item_id, preco: p.preco, estoque: item.available_quantity ?? null, promo });
    if (!r.ok) throw new Error(r.texto);
    return { resultado: { texto: r.texto, aviso: !!r.aviso }, rollback: { k: 'promo_ml_sair', tipo: p.tipo, id: p.id || null } };
  }
  if (p.k === 'promo_ml_sair') {
    await t('raw_write', { method: 'DELETE', path: `/seller-promotions/items/${a.item_id}?app_version=v2&promotion_type=${encodeURIComponent(p.tipo)}${p.id ? `&promotion_id=${encodeURIComponent(p.id)}` : ''}`, meliUserId: conta });
    const { promos } = await Tim.lerML(t, conta, a.item_id);
    if (promos.some(x => x.type === p.tipo && (!p.id || String(x.id) === String(p.id)) && ['started', 'pending'].includes(x.status))) throw new Error('A promoção ainda aparece no anúncio. Confira em alguns minutos.');
    return { resultado: { saiu: true } };
  }
  if (p.k === 'promo_shopee') {
    const x = await Tim.lerShopee(t, conta, a.item_id); if (x.modelos.length) throw new Error('O anúncio tem variações sem custo próprio conferido.');
    const cheio = x.item.cheio; if (!cheio || x.item.atual !== cheio || Math.abs(cheio / 100 - Number(a.antes?.valor)) > 0.01) throw new Error('O preço mudou ou já existe desconto no anúncio.');
    const r = await Tim.executarShopee(t, { shopId: conta, item_id: Number(a.item_id), confirmado: true, limite: 0, model_id: 0, preco_cheio_centavos: cheio, preco_centavos: Math.round(cheio * (1 - p.desconto / 100)), nome: `GLR ${a.id}`, dias: 7 });
    if (!r.ok) throw new Error(r.texto);
    return { resultado: { texto: r.texto }, rollback: { k: 'promo_shopee_sair', discount_id: r.discount_id, ini: r.ini } };
  }
  if (p.k === 'promo_shopee_sair') {
    await t(Date.now() / 1000 < p.ini ? 'shopee_delete_discount' : 'shopee_end_discount', { shopId: conta, discount_id: Number(p.discount_id) });
    return { resultado: { encerrado: p.discount_id } };
  }
  if (p.k === 'tiops') { await t(p.acao, p.params); return { resultado: { ok: true } }; }
  if (p.k === 'adman') {
    const ad = await h.adman(); if (!ad) throw new Error('A Adman não está conectada.');
    const x = p.acao;
    if (x.desfazer && /^pausar/.test(x.acao)) {
      const [acao, campo, id] = x.adgroup_id ? ['update_adgroup_status', 'adgroupId', x.adgroup_id] : ['update_campaign_status', 'campaignId', x.campaign_id];
      await ad.chamar(acao, { marketplace: 'meli', custId: conta, [campo]: id, body: { status: 'active' } });
    } else await require('./_agente-ml-adman').aplicar(ad, conta, x);
    return { resultado: { ok: true } };
  }
  if (p.k === 'responder') { await t('ml_answer_question', { meliUserId: conta, question_id: p.question_id, text: p.texto }); return { resultado: { enviada: true } }; }
  if (p.k === 'fabrica') {
    const fotos = await fotosDe(t, p.fonte); if (!fotos.length) throw new Error('Não consegui ler as fotos do anúncio original.');
    const [linha] = await h.inserirNovas('glr_fabrica_itens', [{ cliente_id: String(a.cliente_id), origem: 'equipe', lote: 'Agente de expansão', entrada: { ...p.entrada, obs: `Copiado do anúncio ${p.fonte.item_id}.` }, fotos, destinos: [p.destino] }], 'id');
    return { resultado: { fabrica_id: linha.id }, rollback: { k: 'fabrica_descartar', id: linha.id } };
  }
  if (p.k === 'fabrica_descartar') {
    const r = await h.mudar('glr_fabrica_itens', `id=eq.${p.id}&status=in.(recebido,revisar,aprovacao,ajuste,erro)`, { status: 'descartado' });
    if (!r.length) throw new Error('O item já foi publicado ou está em andamento na Fábrica. Resolva por lá.');
    return { resultado: { descartado: p.id } };
  }
  throw new Error('Tipo de ação desconhecido.');
}

async function fotosDe(t, f) {
  const urls = f.mkt === 'ml'
    ? (dado(await t('raw_read', { method: 'GET', path: `/items/${f.item_id}?attributes=id,pictures`, meliUserId: f.conta }))?.pictures || []).map(x => x.secure_url || x.url)
    : ((r => r?.response || r)(dado(await t('shopee_get_items_batch', { shopId: f.conta, item_id_list: [Number(f.item_id)] })))?.item_list?.[0]?.image?.image_url_list || []);
  return urls.filter(u => /^https:\/\//.test(u || '')).slice(0, 9).map(url => ({ url, fora: true }));
}

const lerAcao = async (h, id) => (await h.sbSelect(TABELA, `id=eq.${Number(id) || 0}&select=*`))[0] || null;
const emergencia = async h => !!(await h.lerStorage('glr_executor'))?.global?.kill;
const contaDoCliente = async (h, a) => {
  const { contasAtivas } = require('./_central-rentabilidade');
  const [clientes, vinc, inativas] = await Promise.all([h.lerStorage('glr_clientes'), h.lerStorage('glr_mc_vinculos'), h.lerStorage('glr_contas_inativas')]);
  return String(contasAtivas(clientes, vinc, inativas || {}).get(`${a.marketplace}:${a.conta_id}`)?.cliente.id) === String(a.cliente_id);
};

// Executa uma ação da fila. de = status esperado ('pendente' na rodada, 'escalada' quando uma pessoa aprova).
async function executar(h, a, { de = 'pendente', quem = 'agente' } = {}) {
  const [p] = await P.ler(h.sbSelect, a.cliente_id), pessoa = de === 'escalada';
  const nao = !p?.ativo ? 'O cliente está fora do executor.' : p.kill_switch || await emergencia(h) ? 'O botão de emergência está ligado.'
    : p.dry_run !== false || P.travado(h.agora()) ? 'O cliente está em simulação: nada é enviado ao marketplace.'
      : !pessoa && !(p.agentes || []).includes(a.agente) ? 'O agente está desligado neste cliente.' : !(await contaDoCliente(h, a)) ? 'A loja não está mais vinculada a este cliente.' : null;
  if (nao) return { ok: false, erro: nao };
  const agora = () => new Date(h.agora()).toISOString();
  const [minha] = await h.mudar(TABELA, `id=eq.${a.id}&status=eq.${de}`, { status: 'executando', executado_em: agora(), ...(pessoa ? { decidido_por: quem, decidido_em: agora() } : {}) });
  if (!minha) return { ok: false, erro: 'Esta ação já foi resolvida por outra pessoa ou pela rodada.' };
  try {
    const r = await enviar(h, minha, minha.payload);
    await h.mudar(TABELA, `id=eq.${a.id}`, { status: 'executada', resultado: r.resultado || null, erro: null, ...(r.rollback ? { rollback: r.rollback } : {}) });
    await registrar(h, minha, 'executado', minha.motivo);
    return { ok: true };
  } catch (e) {
    await h.mudar(TABELA, `id=eq.${a.id}`, { status: 'erro', erro: limpo(e) });
    return { ok: false, erro: limpo(e) };
  }
}

async function desfazer(h, a, quem) {
  if (a.status !== 'executada' || !a.rollback || a.desfeito_em) return { ok: false, erro: 'Esta ação não tem desfazer.' };
  if (!(await contaDoCliente(h, a))) return { ok: false, erro: 'A loja não está mais vinculada a este cliente.' };
  const em = new Date(h.agora()).toISOString();
  const [minha] = await h.mudar(TABELA, `id=eq.${a.id}&status=eq.executada&desfeito_em=is.null`, { desfeito_em: em });
  if (!minha) return { ok: false, erro: 'Outra pessoa já desfez esta ação.' };
  try { await enviar(h, minha, minha.rollback); }
  catch (e) { await h.mudar(TABELA, `id=eq.${a.id}`, { desfeito_em: null, erro: `Não desfiz: ${limpo(e)}` }); return { ok: false, erro: limpo(e) }; }
  await h.mudar(TABELA, `id=eq.${a.id}`, { status: 'desfeita', decidido_por: quem, decidido_em: em, erro: null });
  if (minha.log_id) { const [l] = await h.sbSelect('glr_agente_log', `id=eq.${minha.log_id}&select=dados`); if (l) await h.mudar('glr_agente_log', `id=eq.${minha.log_id}`, { dados: { ...l.dados, desfeito_em: em, desfeito_por: quem } }); }
  await registrar(h, minha, 'executado', `Desfeito por ${quem}. Motivo da ação original: ${minha.motivo}`, 'Desfeito: ');
  return { ok: true };
}

const TIPO = { subir_preco: 'Preço subiu', baixar_preco: 'Preço baixou', desconto_proprio: 'Desconto aplicado', campanha_oficial: 'Entrou em campanha', pausar_ads: 'ADS pausado', reativar_ads: 'ADS reativado', voltar_verba: 'Verba devolvida', baixar_orcamento: 'Verba reduzida', subir_orcamento: 'Verba aumentada',
  subir_roas: 'Meta de ROAS subiu', baixar_roas: 'Meta de ROAS baixou', pausar_anuncio: 'Anúncio pausado no ADS', pausar_campanha: 'Campanha pausada', titulo: 'Título melhorado', descricao: 'Descrição melhorada', ficha: 'Ficha completada', responder: 'Pergunta respondida', criar_anuncio: 'Enviado para a Fábrica' };
// entra no histórico comum (Dossiê, relatório semanal); acao_id evita que volte como espelho
const registrar = (h, a, resultado, explicacao, pre = '') => h.sbInsert('glr_agente_log', { conta_id: a.conta_id, cliente_nome: a.cliente_nome, tipo: 'decisao', titulo: `${pre}${TIPO[a.tipo] || a.tipo} — ${a.rotulo || ''}`.slice(0, 200), explicacao, resultado, origem: 'executor',
  dados: { acao_id: a.id, cliente_id: a.cliente_id, agente: a.agente, tipo: a.tipo, marketplace: a.marketplace, item_id: a.item_id, antes: a.antes, depois: a.depois, ...(a.decidido_por ? { aprovado_por: a.decidido_por } : {}) } }).catch(e => console.warn('[executor] histórico:', e.message));

module.exports = { enviar, executar, desfazer, lerAcao, emergencia, TIPO };
