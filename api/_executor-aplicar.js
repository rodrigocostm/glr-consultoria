'use strict';
// Aplica ou desfaz uma ação já autorizada. Não decide política.

const regras = require('./_executor-regras');

function erroMl(r) {
  const lista = r?.results || r?.data?.results || [];
  const res = lista[0] || {};
  const msg = res.error || res.erro || r?.error;
  if (msg) throw new Error(typeof msg === 'string' ? msg : JSON.stringify(msg).slice(0, 240));
}

async function aplicarAdman(adman, custId, spec) {
  const ad = require('./_agente-ml-adman');
  if (spec.desfazer && /pausar/.test(spec.acao || '')) {
    const nome = spec.adgroup_id ? 'update_adgroup_status' : 'update_campaign_status';
    const chave = spec.adgroup_id ? 'adgroupId' : 'campaignId';
    return adman.chamar(nome, { marketplace: 'meli', custId: String(custId), [chave]: spec.adgroup_id || spec.campaign_id, body: { status: 'active' } });
  }
  return ad.aplicar(adman, custId, spec);
}

async function aplicarShopeeDesconto(params, chamar) {
  const agora = Math.floor(Date.now() / 1000);
  const r = await require('./_shopee-discount-create').criar((acao, p) => chamar(acao, p), {
    shopId: String(params.shopId), item_id: String(params.item_id), model_id: '0', confirmado: true,
    nome: String(params.nome || 'GLR').slice(0, 32), ini: agora + 2 * 3600, fim: agora + 2 * 3600 + 13 * 86400,
    preco_centavos: Math.round(Number(params.preco) * 100), preco_cheio_centavos: Math.round(Number(params.preco_cheio) * 100), limite: 0,
  }, agora);
  if (!r?.ok) throw new Error(r?.mensagem || 'A Shopee não confirmou o desconto.');
  return r;
}

async function aplicar(acao, chamar, adman) {
  const p = acao.payload || {};
  if (acao.agente === 'anuncio') {
    const erro = regras.validarAnuncio(p);
    if (erro) throw new Error(erro);
    return chamar('update_item', { meliUserId: p.params.meliUserId, item_id: p.params.item_id, title: p.params.title });
  }
  if (p.acao === 'adman') {
    if (!adman) throw new Error('Adman não conectada.');
    return aplicarAdman(adman, acao.conta_id, p.adman);
  }
  if (p.acao === 'shopee_desconto') return aplicarShopeeDesconto(p.params, chamar);
  if (p.acao === 'ml_add_promotion_items' && p.params?.promotion_type === 'PRICE_DISCOUNT' && !p.params.start_date) {
    const fmt = x => new Date(x.getTime() - 3 * 3600e3).toISOString().slice(0, 19);
    const ini = new Date(Date.now() + 5 * 60e3);
    p.params.start_date = fmt(ini);
    p.params.finish_date = fmt(new Date(ini.getTime() + (p.params.dias || 13) * 864e5));
  }
  if (!p.acao || p.acao === 'espelho') throw new Error('Esta ação não tem chamada para repetir.');
  const r = await chamar(p.acao, p.params);
  if (p.acao === 'ml_add_promotion_items') erroMl(r);
  return r;
}

async function desfazer(acao, chamar, adman) {
  if (!acao.rollback) throw new Error('Esta ação não tem desfazer automático.');
  return aplicar({ ...acao, agente: acao.agente === 'anuncio' ? 'anuncio' : 'desfazer', payload: acao.rollback }, chamar, adman);
}

module.exports = { aplicar, desfazer, aplicarAdman };
