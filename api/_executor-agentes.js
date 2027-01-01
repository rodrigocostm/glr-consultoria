'use strict';
// ============================================================
// GLR Consultoria — Agentes executores: o que cada um propõe
// ------------------------------------------------------------
// Funções puras: recebem o que o sistema já leu e devolvem ações
//   { agente, tipo, marketplace, conta_id, item_id, rotulo, chave, motivo,
//     antes{valor…}, depois{valor, margem, desconto…}, impacto, payload, rollback, escalar }
// Quem decide se pode é api/_executor-politica.js; quem envia é api/_executor-aplicar.js.
// payload.k diz o caminho de envio; ação com escalar nunca é enviada sozinha.
// Trava humana (regra do dono): reclamação, mediação, devolução, reembolso, reputação e
// disputa financeira só viram exceção para uma pessoa.
// ============================================================
const PT = require('./_agente-preco-titulo');
const { num } = require('./_executor-politica');
const PN = require('./_produto-novo');

const SENSIVEL = /reembols|estorn|devol|troca\b|trocar|defeit|quebr|avaria|falt(ou|ando)|reclam|procon|processo|advogad|jur[ií]dic|golpe|fraude|chargeback|cancel|n[aã]o chegou|n[aã]o recebi|atras|meu dinheiro|produto errado|veio errad/i;
const r1 = v => Math.round(v * 10) / 10, r2 = v => Math.round(v * 100) / 100;
const brl = v => 'R$ ' + Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pct = v => String(r1(v)).replace('.', ',') + '%';
const nome = s => String(s?.n || s || '').slice(0, 90);


// ── Preço ──
function preco({ mkt, conta, dia, itens, promos = {}, p, tacos = null }) {
  const maxPct = Math.min(10, Math.floor(p.variacao_preco_max_pct)), cfg = { ...PT.CFG.preco, max_pct: maxPct, passo_pct: Math.min(PT.CFG.preco.passo_pct, maxPct) }, out = [];
  for (const [id, s] of Object.entries(itens || {})) {
    const d = PT.decidirPreco(s, { margemMin: num(p.margem_minima_pct), margemIdeal: num(p.margem_ideal_pct), tacos, cfg }); if (!d) continue;
    const antes = s.p * s.m / 100, depois = d.para * (d.margemDepois ?? s.m) / 100;
    out.push({ agente: 'preco', tipo: d.pct > 0 ? 'subir_preco' : 'baixar_preco', marketplace: mkt, conta_id: conta, item_id: id, rotulo: nome(s), chave: `preco:${conta}:${id}:${dia}`,
      motivo: `${d.motivo} ${d.pct > 0 ? 'Subo' : 'Baixo'} ${pct(Math.abs(d.pct))}, e a margem vai para ${d.margemDepois == null ? 'valor não calculado' : pct(d.margemDepois)}.`,
      // ganho por mês se a venda ficar igual; na descida o ganho vem do volume, que não dá para prometer
      impacto: d.pct > 0 ? r2((depois - antes) * (s.u30 || 0)) : null,
      antes: { valor: d.de, margem: s.m, custo: s.c ?? null, rz: s.rz ?? null, tacos }, depois: { valor: d.para, margem: d.margemDepois },
      bloqueio: promos[id]?.emPromo ? 'O anúncio está em promoção: o preço só muda dentro dela, por uma pessoa.' : null,
      payload: { k: 'preco', pct: d.pct }, rollback: { k: 'preco_volta', de: d.para, para: d.de } });
  }
  return out.sort((a, b) => (b.impacto || 0) - (a.impacto || 0)).slice(0, PT.CFG.preco.por_conta);
}

// ── Promoções ──
// novosHoje: descontos de entrada já criados hoje nesta loja (até PN.NOVO.porLojaDia)
// emEspera(id): anúncio que não pode receber desconto de entrada agora (fica fora antes do limite do dia)
function promocao({ mkt, conta, dia, itens, promos = {}, p, novosHoje = 0, emEspera = null }) {
  const min = num(p.margem_minima_pct), maxD = num(p.desconto_max_pct), out = [], ruins = [];
  const vagasNovo = Math.max(0, PN.NOVO.porLojaDia - novosHoje), novos = [];
  for (const [id, x] of Object.entries(promos)) {
    const s = itens?.[id] || {}, op = x.melhor, novo = !!(x.novo && op?.novo);
    if (x.emPromo?.m != null && x.emPromo.m < min && (s.u30 || 0) > 0) ruins.push({ id, x, s });
    // sem custo não há margem para conferir; variação sem custo próprio (vt) também não
    const custo = s.c > 0 ? s.c : novo ? x.c : null;
    if (!op || !(custo > 0) || op.m == null || op.m < min || op.desconto == null || op.desconto > maxD) continue;
    const propria = op.tipo === 'PRICE_DISCOUNT' || op.tipo === 'SHOPEE_DISCOUNT';
    if (mkt === 'shopee' && ((s.vt || 0) > 0 || !propria)) continue;
    if (novo) {
      if (mkt !== 'shopee' || op.m < min + PN.NOVO.folgaAds || emEspera?.(id)) continue;
      const dias = x.criado > 0 ? Math.max(0, Math.floor((Date.now() - x.criado) / 864e5)) : null;
      novos.push({ agente: 'promocao', tipo: 'desconto_entrada', marketplace: mkt, conta_id: conta, item_id: id, rotulo: nome(x), chave: `promo-novo:${conta}:${id}:${dia}`,
        motivo: `Produto novo (${dias == null ? 'recém-publicado' : `${dias} dia${dias === 1 ? '' : 's'} no ar`}, ${x.u30 || 0} venda${x.u30 === 1 ? '' : 's'} em 30 dias). Desconto de entrada de ${pct(op.desconto)} por ${PN.NOVO.duracaoDias} dias: ${brl(x.p)} → ${brl(op.preco)}, margem estimada de ${pct(op.m)} pela tabela de taxas da Shopee, acima da mínima de ${pct(min)} + ${PN.NOVO.folgaAds} pontos para o Ads.`,
        antes: { valor: x.p, margem: x.m ?? null }, depois: { valor: op.preco, margem: op.m, desconto: op.desconto },
        payload: { k: 'promo_shopee', desconto: op.desconto, novo: true, dias: PN.NOVO.duracaoDias }, rollback: null, parado: false });
      continue;
    }
    out.push({ agente: 'promocao', tipo: propria ? 'desconto_proprio' : 'campanha_oficial', marketplace: mkt, conta_id: conta, item_id: id, rotulo: nome(x), chave: `promo:${conta}:${id}:${dia}`,
      motivo: `${x.parado ? 'O estoque está parado. ' : ''}${op.rot || op.tipo} a ${brl(op.preco)} (${pct(op.desconto)} de desconto) deixa margem de ${pct(op.m)}, acima da mínima de ${pct(min)}.`,
      antes: { valor: x.p, margem: s.m ?? null }, depois: { valor: op.preco, margem: op.m, desconto: op.desconto },
      payload: mkt === 'shopee' ? { k: 'promo_shopee', desconto: op.desconto } : { k: 'promo_ml', tipo: op.tipo, id: op.id || null, preco: op.preco },
      rollback: null, parado: !!x.parado }); // o desfazer só existe depois que o canal devolve o número da promoção
  }
  out.sort((a, b) => b.parado - a.parado || b.depois.margem - a.depois.margem);
  // produtos novos: os de mais margem depois do desconto primeiro, até as vagas do dia
  novos.sort((a, b) => b.depois.margem - a.depois.margem);
  const acoes = [...out.slice(0, 5), ...novos.slice(0, vagasNovo)].map(({ parado, ...a }) => a);
  if (ruins.length) {
    ruins.sort((a, b) => (b.s.u30 * (min - b.x.emPromo.m) * b.x.emPromo.preco) - (a.s.u30 * (min - a.x.emPromo.m) * a.x.emPromo.preco));
    acoes.push({ agente: 'promocao', tipo: 'promocao_abaixo_da_margem', escalar: true, marketplace: mkt, conta_id: conta, item_id: null, rotulo: `${ruins.length} ${ruins.length === 1 ? 'promoção' : 'promoções'} abaixo da margem mínima`, chave: `promo-ruim:${conta}:${dia.slice(0, 7)}:${Math.ceil(Number(dia.slice(8)) / 7)}`,
      motivo: `${ruins.slice(0, 5).map(r => `${nome(r.x).slice(0, 50)} a ${brl(r.x.emPromo.preco)} com margem de ${pct(r.x.emPromo.m)}`).join('; ')}. Tirar uma promoção que já vende é decisão de uma pessoa.`,
      impacto: r2(ruins.reduce((t, r) => t + r.s.u30 * r.x.emPromo.preco * (min - r.x.emPromo.m) / 100, 0)), antes: { itens: ruins.slice(0, 20).map(r => r.id) }, depois: {} });
  }
  return acoes;
}

// ── Produto novo depois do desconto de entrada (14 dias) ──
// entradas = descontos de entrada executados nesta loja; itens = mural de sinais (só lista quem vendeu)
function novosSemVenda({ mkt, conta, itens, entradas = [], agora = Date.now() }) {
  const out = [];
  for (const a of entradas) {
    const desde = Date.parse(a.executado_em || a.criado_em);
    if (!(desde > 0) || agora - desde < PN.NOVO.duracaoDias * 864e5 || agora - desde > 30 * 864e5) continue;
    if ((itens?.[a.item_id]?.u30 || 0) > 0) continue; // vendeu: 3+ sai da regra; 1-2 segue sem aviso
    out.push({ agente: 'promocao', tipo: 'produto_novo_sem_venda', escalar: true, marketplace: mkt, conta_id: conta, item_id: a.item_id, rotulo: String(a.rotulo || a.item_id).slice(0, 90), chave: `novo-sem-venda:${conta}:${a.item_id}:${a.id}`,
      motivo: `Terminou o desconto de entrada de ${PN.NOVO.duracaoDias} dias sem nenhuma venda em 30 dias. Vale rever foto, título e preço com uma pessoa.`, antes: {}, depois: {} });
  }
  return out;
}
// Sugestão de Ads de validação (nunca executa): cliente com Ads zerado e produtos novos com desconto
function adsValidacao({ cliente, mkt, conta, dia, novos = [] }) {
  if (!novos.length) return [];
  const semana = `${dia.slice(0, 7)}:${Math.ceil(Number(dia.slice(8)) / 7)}`;
  return [{ agente: 'promocao', tipo: 'ads_validacao', escalar: true, marketplace: mkt, conta_id: conta, item_id: null, rotulo: `Ads de validação para ${novos.length} produto${novos.length === 1 ? '' : 's'} novo${novos.length === 1 ? '' : 's'}`,
    chave: `ads-validacao:${cliente}:${conta}:${semana}`,
    motivo: `Este cliente está sem Ads e ${novos.length === 1 ? 'há 1 produto novo' : `há ${novos.length} produtos novos`} com desconto de entrada (${novos.slice(0, 3).map(x => String(x.rotulo || x.item_id).slice(0, 50)).join('; ')}${novos.length > 3 ? '…' : ''}). Uma campanha pequena de validação ajuda a ter as primeiras visitas. Ligar Ads é decisão de uma pessoa.`,
    antes: { itens: novos.slice(0, 20).map(x => x.item_id) }, depois: {} }];
}

// ── Estoque: só a verba de ADS. Comprar continua com uma pessoa ──
// campanhas (Shopee) = [{ id, nome, status, orcamento, roas, itens[] }]; grupos (ML) = [{ id, item_id, nome, status }]
// abertas = reduções que este agente fez e ainda não devolveu
function estoque({ mkt, conta, dia, itens, campanhas = [], grupos = [], abertas = [], p }) {
  const out = [], corte = num(p.variacao_ads_max_pct), mexidas = new Set(abertas.map(a => String(a.antes?.campanha || a.antes?.grupo || '')));
  const base = (id, s, tipo, x) => ({ agente: 'estoque', tipo, marketplace: mkt, conta_id: conta, item_id: id, rotulo: nome(s), ...x });
  const camp = { shopId: conta };
  for (const c of campanhas) {
    if (c.itens.length !== 1 || c.status !== 'ongoing' || mexidas.has(String(c.id))) continue;
    const id = String(c.itens[0]), s = itens?.[id]; if (!s) continue;
    if (s.ne === 'zerado') out.push(base(id, s, 'pausar_ads', { chave: `est:${conta}:${c.id}:${dia}`, motivo: `O estoque zerou e a campanha continua gastando. Pauso até a reposição.`,
      antes: { campanha: String(c.id), situacao: 'ativa' }, depois: { situacao: 'pausada' },
      payload: { k: 'tiops', acao: 'shopee_ads_pause_campaign', params: { ...camp, campaign_id: c.id } }, rollback: { k: 'tiops', acao: 'shopee_ads_resume_campaign', params: { ...camp, campaign_id: c.id } } }));
    else if (s.ne === 'critico' && s.d != null) {
      const quanto = `Restam ${s.e} unidades, cerca de ${String(r1(s.d)).replace('.', ',')} dias no ritmo atual.`;
      if (c.orcamento > 0) {
        const novo = r2(c.orcamento * (1 - corte / 100)), ed = v => ({ k: 'tiops', acao: 'shopee_ads_edit_campaign', params: editarVerba(conta, c.id, v) });
        out.push(base(id, s, 'baixar_orcamento', { chave: `est:${conta}:${c.id}:${dia}`, motivo: `${quanto} Baixo a verba da campanha em ${pct(corte)} para não acelerar a ruptura.`,
          antes: { campanha: String(c.id), valor: c.orcamento }, depois: { valor: novo }, payload: ed(novo), rollback: ed(c.orcamento) }));
      } else if (c.roas > 0 && c.roas < 50) {
        const novo = r1(Math.min(50, c.roas * (1 + corte / 100))), ed = v => ({ k: 'tiops', acao: 'shopee_ads_roi_target', params: { ...camp, campaign_id: c.id, roas_target: v } });
        out.push(base(id, s, 'subir_roas', { chave: `est:${conta}:${c.id}:${dia}`, motivo: `${quanto} A campanha não tem verba fixa, então subo a meta de ROAS em ${pct(corte)} para gastar menos.`,
          antes: { campanha: String(c.id), valor: c.roas }, depois: { valor: novo }, payload: ed(novo), rollback: ed(c.roas) }));
      }
    }
  }
  for (const g of grupos) {
    const s = itens?.[g.item_id]; if (!s || s.ne !== 'zerado' || g.status !== 'active' || mexidas.has(String(g.id))) continue;
    out.push(base(g.item_id, s, 'pausar_ads', { chave: `est:${conta}:${g.id}:${dia}`, motivo: 'O estoque zerou e o anúncio continua em campanha. Pauso o ADS dele até a reposição.',
      antes: { grupo: String(g.id), situacao: 'ativo' }, depois: { situacao: 'pausado' },
      payload: { k: 'adman', acao: { acao: 'pausar_anuncio', adgroup_id: String(g.id) } }, rollback: { k: 'adman', acao: { acao: 'pausar_anuncio', adgroup_id: String(g.id), desfazer: true } } }));
  }
  for (const a of abertas) {
    const s = itens?.[a.item_id]; if (!s || s.ne !== 'ok' || !(s.e > 0) || !a.rollback) continue;
    out.push(base(a.item_id, s, a.tipo === 'pausar_ads' ? 'reativar_ads' : 'voltar_verba', { chave: `est-volta:${a.id}`, volta_de: a.id, motivo: `O estoque voltou (${s.e} unidades). Devolvo o ADS ao que era antes do corte.`,
      antes: { ...a.depois, campanha: a.antes?.campanha, grupo: a.antes?.grupo }, depois: { valor: a.antes?.valor, situacao: a.antes?.situacao }, payload: a.rollback, rollback: a.payload }));
  }
  return out;
}
const editarVerba = (conta, id, v) => { const c = { campaign_id: id, budget: v, edit_action: 'change_budget', reference_id: `glr-${id}-${Date.now()}` }; return { shopId: conta, ...c, params: c }; };

// ── GMV Max da Loja (Shopee): tira da campanha o produto que gasta e não vende ──
// O agente antigo de ADS só acompanha o GMV Max. Este corta o gasto sem retorno, produto a produto.
// GMS.liberado false: fica só como simulação, em qualquer cliente (mesmo no automático). Ligado em 01/01/2027 a pedido do usuário.
const GMS = { liberado: true, gastoMin: 15, cliquesMin: 40, porLoja: 2, dias: 30 };
// itens = [{ item_id, gasto, cliques, pedidos }] do GMV Max nos últimos GMS.dias
function gmvMax({ conta, dia, campanha, itens = [], nomes = {}, tacos = null }) {
  if (!campanha) return [];
  const ed = (acao, id) => { const c = { campaign_id: Number(campanha), edit_action: acao, item_id_list: [Number(id)] }; return { k: 'tiops', acao: 'shopee_ads_gms_edit_items', params: { shopId: conta, ...c, params: c } }; };
  return itens.filter(x => num(x.gasto) >= GMS.gastoMin && num(x.cliques) >= GMS.cliquesMin && !(num(x.pedidos) > 0))
    .sort((a, b) => b.gasto - a.gasto).slice(0, GMS.porLoja)
    .map(x => ({ agente: 'ads_shopee', tipo: 'tirar_do_gmv_max', marketplace: 'shopee', conta_id: conta, item_id: String(x.item_id), rotulo: nome(nomes[String(x.item_id)] || x.item_id),
      chave: `gms:${conta}:${x.item_id}:${dia.slice(0, 7)}`, so_simular: !GMS.liberado, trava: GMS.liberado ? null : 'O agente do GMV Max ainda está só em simulação.',
      motivo: `No GMV Max da loja gastou ${brl(x.gasto)} em ${GMS.dias} dias, com ${x.cliques} cliques e nenhuma venda${tacos != null ? `. O ADS da loja está em ${pct(tacos)} da venda` : ''}. Tiro o produto da campanha para a verba ir para o que vende.`,
      antes: { campanha: String(campanha), gasto: x.gasto, cliques: x.cliques, situacao: 'no GMV Max' }, depois: { situacao: 'fora do GMV Max' }, payload: ed('delete', x.item_id), rollback: ed('add', x.item_id) }));
}

// ── ADS que outro agente já fez: entra aqui como espelho, com desfazer ──
function rollbackShopee(conta, l) {
  const d = l.dados || {}, id = d.campaign_id; if (!id) return null;
  if (num(d.roas_de) > 0 && num(d.roas_para) > 0) return { k: 'tiops', acao: 'shopee_ads_roi_target', params: { shopId: conta, campaign_id: id, roas_target: num(d.roas_de) } };
  if (num(d.budget_de) > 0 && num(d.budget_para) > 0) return { k: 'tiops', acao: 'shopee_ads_edit_campaign', params: editarVerba(conta, id, num(d.budget_de)) };
  if (/pausad/i.test(l.titulo)) return { k: 'tiops', acao: 'shopee_ads_resume_campaign', params: { shopId: conta, campaign_id: id } };
  if (/retomad|reativad/i.test(l.titulo)) return { k: 'tiops', acao: 'shopee_ads_pause_campaign', params: { shopId: conta, campaign_id: id } };
  return null;
}
function tipoAds(l) {
  const d = l.dados || {}, t = l.titulo || '', de = num(d.roas_de ?? d.budget_de ?? d.antes), para = num(d.roas_para ?? d.budget_para ?? d.depois);
  const verba = d.budget_de != null || /or[cç]amento|verba/i.test(t);
  if (/pausa/i.test(t)) return ['pausar_ads', null, null];
  if (/retomad|reativ/i.test(t)) return ['reativar_ads', null, null];
  if (de == null || para == null) return ['ajuste_ads', de, para];
  return [`${para > de ? 'subir' : 'baixar'}_${verba ? 'orcamento' : 'roas'}`, de, para];
}
function espelho({ agente, mkt, conta, logs }) {
  return (logs || []).filter(l => !l.dados?.acao_id && ['executado', 'simulado'].includes(l.resultado) && (l.origem === 'adman' || l.dados?.campaign_id || ['ads', 'pausas'].includes(l.dados?.frente))).map(l => {
    const [tipo, de, para] = tipoAds(l), feito = l.resultado === 'executado', d = l.dados || {};
    const volta = !feito || d.desfeito_em ? null : l.origem === 'adman' ? desfazerAdman(d) : rollbackShopee(conta, l);
    return { agente, tipo, marketplace: mkt, conta_id: conta, item_id: null, rotulo: String(l.titulo).replace(/^\[?Simula[^\]:—]*[\]:—]\s*/i, '').slice(0, 120), chave: `log:${l.id}`, log_id: String(l.id), criado_em: l.criado_em, espelho: feito ? 'executada' : 'dry_run',
      motivo: String(l.explicacao || l.titulo).slice(0, 900), antes: { valor: de, campanha: d.campaign_id ? String(d.campaign_id) : null }, depois: { valor: para }, payload: null, rollback: volta };
  });
}

// ── ADS do Mercado Livre pela Adman ──
const desfazerAdman = a => a.acao ? { k: 'adman', acao: { acao: ({ subir_roas: 'baixar_roas', baixar_roas: 'subir_roas', subir_orcamento: 'baixar_orcamento', baixar_orcamento: 'subir_orcamento' })[a.acao] || a.acao, campaign_id: a.campaign_id, adgroup_id: a.adgroup_id || null, antes: a.depois, depois: a.antes, desfazer: true } } : null;
const deAdman = (conta, dia, a) => ({ agente: 'ads_ml', tipo: a.acao, marketplace: 'ml', conta_id: conta, item_id: null, rotulo: nome(a.nome || a.campanha), chave: `ads-ml:${conta}:${a.entidade}:${dia}`, motivo: a.motivo, metricas:a.metricas,
  antes: { valor: num(a.antes), entidade: a.entidade, campanha: a.campaign_id, situacao: num(a.antes) == null ? a.antes : undefined }, depois: { valor: num(a.depois), situacao: num(a.depois) == null ? a.depois : undefined },
  payload: { k: 'adman', acao: { acao: a.acao, campaign_id: a.campaign_id, adgroup_id: a.adgroup_id || null, antes: a.antes, depois: a.depois } }, rollback: desfazerAdman(a) });

// ── Catálogo e Buy Box do Mercado Livre ──
// conv = estado 'conversao' da loja (api/_conversao.js, 1x por dia): perdendo = anúncios de catálogo que perdem a
// Buy Box, com o preço que ganha; elegiveis = anúncios que podem entrar no catálogo e não estão.
// itens = mural de sinais (custo, repasse, margem). folga = pontos de margem reservados para o Ads (TACOS da loja).
// Preço: só anúncio sem promoção e sem variação, com custo, e com a margem no preço novo acima da mínima + folga.
// Entrada no catálogo: só quem vende (2+ em 30 dias); o ML cria a publicação de catálogo com o mesmo preço.
// quedaMax: preço que ganha muito abaixo do nosso costuma ser outro produto ou kit no mesmo catálogo; fica de fora
const CAT = { porContaPreco: 3, porContaOptin: 2, folgaPadrao: 3, quedaMax: 15 };
const BOOST = { free_installments: 'parcelamento sem juros', fulfillment: 'Full', same_day_shipping: 'envio no mesmo dia', free_shipping: 'frete grátis', shipping_collect: 'coleta' };
function margemNoPrecoNovo(s, preco) {
  if (!s || !(s.c > 0) || !(s.rz > 0) || s.m == null || !(s.p > 0) || !(preco > 0)) return null;
  const aliq = s.rz - s.c / s.p - s.m / 100; // a alíquota sai da margem que o agente de Margem já calculou
  return r1((s.rz - s.c / preco - aliq) * 100);
}
function catalogo({ conta, dia, conv, itens = {}, p, tacos = null }) {
  const min = num(p.margem_minima_pct) ?? 8, folga = tacos == null ? CAT.folgaPadrao : Math.max(0, tacos), out = [];
  const precos = [];
  for (const x of conv?.perdendo || []) {
    const s = itens[x.item_id], atual = num(x.preco), ptw = num(x.preco_ganhar);
    if (x.promo || x.tem_variacao || !(atual > 0) || !(ptw > 0) || ptw >= atual || !((x.u30 || 0) >= 1)) continue;
    const queda = r1((1 - ptw / atual) * 100), u30 = x.u30 || 0;
    if (queda > CAT.quedaMax) continue;
    const m = margemNoPrecoNovo(s, ptw);
    if (m == null || m < min + folga) continue;
    precos.push({ agente: 'catalogo', tipo: 'baixar_preco_buybox', marketplace: 'ml', conta_id: conta, item_id: x.item_id, rotulo: nome(x.titulo), chave: `buybox:${conta}:${x.item_id}:${dia}`,
      motivo: `Perde a Buy Box do catálogo: ${brl(atual)} hoje, o Mercado Livre diz que ganha a ${brl(ptw)} (−${pct(queda)}). Nesse preço a margem fica em ${pct(m)}, acima da mínima de ${pct(min)} + ${pct(folga)} reservados para o Ads. Vendeu ${u30} em 30 dias sem a vitrine.${(x.boosts || []).length ? ` O ML também ajuda a ganhar com: ${x.boosts.map(b => BOOST[b] || b).join(', ')}.` : ''}`,
      impacto: null, antes: { valor: atual, margem: s.m ?? null, custo: s.c ?? null, rz: s.rz ?? null, tacos }, depois: { valor: ptw, margem: m },
      payload: { k: 'preco', pct: (ptw / atual - 1) * 100 }, rollback: { k: 'preco_volta', de: ptw, para: atual }, _ordem: (x.receita30 || 0) });
  }
  precos.sort((a, b) => b._ordem - a._ordem);
  out.push(...precos.slice(0, CAT.porContaPreco));
  const optins = (conv?.elegiveis || []).filter(x => x.item_id && x.catalog_product_id && (x.u30 || 0) >= 2).sort((a, b) => (b.receita30 || 0) - (a.receita30 || 0)).slice(0, CAT.porContaOptin);
  for (const x of optins) out.push({ agente: 'catalogo', tipo: 'entrar_catalogo', marketplace: 'ml', conta_id: conta, item_id: x.item_id, rotulo: nome(x.titulo), chave: `catalogo:${conta}:${x.item_id}`,
    motivo: `Pode entrar no catálogo do Mercado Livre e ainda não está. Vendeu ${x.u30} em 30 dias fora da vitrine do catálogo. O ML cria a publicação de catálogo ligada a este anúncio, com o mesmo preço, e dá para pausar depois.`,
    impacto: null, antes: { valor: num(x.preco), catalogo: false }, depois: { valor: num(x.preco), catalogo: true },
    payload: { k: 'catalogo_optin', product_id: String(x.catalog_product_id) }, rollback: null });
  return out.map(({ _ordem, ...a }) => a);
}

// ── Cancelamento pela loja (Shopee) ──
// detalhes = [{ order_sn, cancel_by, cancel_reason, pay_time }] dos pedidos cancelados; pedidos = linhas de glr_pedidos.
// Não pago e desistência do comprador antes de pagar não pedem nada. Cancelado pela loja ou pelo sistema porque a loja
// não enviou pune a conta: vira exceção para uma pessoa, uma por loja e semana.
const DA_LOJA = /seller did not ship|out of stock|seller.*(cancel|request)|sem estoque|n[aã]o enviou/i;
function cancelamento({ conta, dia, detalhes = [], pedidos = [] }) {
  const daLoja = detalhes.filter(d => d.cancel_by === 'seller' || (d.cancel_by === 'system' && DA_LOJA.test(d.cancel_reason || '')) || DA_LOJA.test(d.cancel_reason || ''));
  if (!daLoja.length) return [];
  const porId = new Map(pedidos.map(p => [String(p.pedido_id), p])), valor = daLoja.reduce((t, d) => t + (Number(porId.get(String(d.order_sn))?.valor_bruto) || 0), 0);
  const produtos = {}; for (const d of daLoja) for (const i of porId.get(String(d.order_sn))?.itens || []) produtos[i.nome || i.item_id] = (produtos[i.nome || i.item_id] || 0) + (Number(i.qtd) || 1);
  const motivos = {}; for (const d of daLoja) motivos[d.cancel_reason || 'sem motivo'] = (motivos[d.cancel_reason || 'sem motivo'] || 0) + 1;
  const TRAD = { 'Seller did not Ship': 'a loja não enviou no prazo', 'Out of Stock': 'sem estoque' }, top = Object.entries(produtos).sort((a, b) => b[1] - a[1]).slice(0, 3);
  return [{ agente: 'cancelamento', tipo: 'cancelamento_loja', escalar: true, marketplace: 'shopee', conta_id: conta, item_id: null,
    rotulo: `${daLoja.length} ${daLoja.length === 1 ? 'pedido cancelado' : 'pedidos cancelados'} por culpa da loja`, chave: `canc:${conta}:${dia.slice(0, 7)}:${Math.ceil(Number(dia.slice(8)) / 7)}`,
    motivo: `${Object.entries(motivos).map(([m, n]) => `${n} porque ${TRAD[m] || m}`).join('; ')}, somando ${brl(valor)}. Esse cancelamento pesa na saúde da loja na Shopee e pode tirar exposição.${top.length ? ` Produtos: ${top.map(([n, q]) => `${String(n).slice(0, 50)} (${q})`).join('; ')}.` : ''} Confira prazo de envio e estoque com o cliente.`,
    impacto: r2(valor), antes: { pedidos: daLoja.slice(0, 40).map(d => String(d.order_sn)) }, depois: {} }];
}

// ── Expansão: manda para a Fábrica, onde o criador revisa e publica ──
function expansao({ oportunidades, sinais = {}, contas }) {
  return (oportunidades || []).filter(o => o.temConta && !o.confere && ['ml', 'shopee', 'tiktok'].includes(o.alvo) && ['ml', 'shopee'].includes(o.fonte?.mkt) && o.fonte.item_id).slice(0, 3).map(o => {
    const f = o.fonte, s = sinais[f.conta]?.[f.item_id] || {}, alvo = contas.find(c => c.mkt === o.alvo);
    return { agente: 'expansao', tipo: 'criar_anuncio', marketplace: o.alvo, conta_id: alvo.id, item_id: String(f.item_id), rotulo: nome(o.nome), chave: `exp:${o.alvo}:${f.conta}:${f.item_id}`,
      motivo: `Vende ${o.unid30} unidades por mês em outro canal e não está neste. Estimativa de ${Math.round(o.unid_est)} por mês. Mando para a Fábrica com os dados e as fotos do anúncio original.`,
      impacto: s.m > 0 ? r2(o.receita_est * s.m / 100) : null, antes: { origem: `${f.mkt}:${f.conta}` }, depois: { valor: num(f.preco) },
      payload: { k: 'fabrica', fonte: { mkt: f.mkt, conta: f.conta, item_id: String(f.item_id) }, destino: `${o.alvo}:${alvo.id}`, entrada: { nome: o.nome, sku: f.sku || '', custo: num(s.c), preco: num(f.preco) } }, rollback: null };
  });
}

// ── Repasse: taxa muito diferente da normal da loja. Só avisa, uma vez por semana ──
function financeiro({ mkt, conta, dia, pedidos }) {
  const bons = (pedidos || []).filter(x => x.valor_bruto > 0 && x.liquido != null && !x.taxas?.estimado).map(x => ({ ...x, taxa: 1 - x.liquido / x.valor_bruto }));
  if (bons.length < 20) return [];
  const ord = bons.map(x => x.taxa).sort((a, b) => a - b), med = ord[Math.floor(ord.length / 2)];
  const fora = bons.filter(x => x.taxa - med >= 0.15), soma = fora.reduce((t, x) => t + (x.taxa - med) * x.valor_bruto, 0);
  if (fora.length < 3 || soma < 50) return [];
  fora.sort((a, b) => (b.taxa - med) * b.valor_bruto - (a.taxa - med) * a.valor_bruto);
  return [{ agente: 'financeiro', tipo: 'repasse_divergente', escalar: true, marketplace: mkt, conta_id: conta, item_id: null, rotulo: `${fora.length} pedidos com repasse abaixo do normal`, chave: `fin:${conta}:${dia.slice(0, 7)}:${Math.ceil(Number(dia.slice(8)) / 7)}`,
    motivo: `A loja costuma perder ${pct(med * 100)} em taxas e estes pedidos perderam pelo menos 15 pontos a mais, ${brl(soma)} no total. Os maiores: ${fora.slice(0, 5).map(x => `${x.pedido_id} (${pct(x.taxa * 100)})`).join(', ')}. Confira frete e taxa no painel antes de abrir contestação.`,
    impacto: r2(soma), antes: { pedidos: fora.slice(0, 40).map(x => x.pedido_id) }, depois: {} }];
}

// ── Pré-venda ──
// g = { acao, texto, motivo } da IA; sensível nunca chega nela
function prevenda({ conta, q, produto, g }) {
  const base = { agente: 'prevenda', marketplace: 'ml', conta_id: conta, item_id: String(q.item_id || ''), rotulo: nome(produto || q.item_id), chave: `pv:${q.id}`, antes: { pergunta: String(q.text || '').slice(0, 600) } };
  if (SENSIVEL.test(q.text || '')) return { ...base, tipo: 'pergunta_sensivel', escalar: true, motivo: 'A pergunta fala de troca, reclamação, atraso ou dinheiro. Responde uma pessoa.', depois: {} };
  if (g?.acao === 'responder' && g.texto) return { ...base, tipo: 'responder', motivo: 'Dúvida simples, respondida só com o que está no anúncio. Resposta enviada não tem desfazer.', depois: { texto: g.texto }, payload: { k: 'responder', question_id: String(q.id), texto: g.texto }, rollback: null };
  if (g?.acao === 'humano') return { ...base, tipo: 'pergunta', escalar: true, motivo: g.motivo ? `A resposta não está no anúncio: ${g.motivo}` : 'A resposta não está no anúncio.', depois: { texto: g.texto || null } };
  return null;
}

// ── Ficha e descrição do Mercado Livre: só com o que já está escrito no anúncio ──
const norm = s => ' ' + String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim() + ' ';
// atributos da categoria em lista, vazios no anúncio, cujo valor aparece uma única vez no texto
function fichaDoTexto(attrsCategoria, attrsItem, texto) {
  const tem = new Set((attrsItem || []).filter(a => a.value_name || a.value_id).map(a => a.id)), t = norm(texto), out = [];
  for (const a of attrsCategoria || []) {
    if (tem.has(a.id) || a.tags?.hidden || a.tags?.read_only || a.tags?.variation_attribute || a.tags?.allow_variations || !Array.isArray(a.values) || a.values.length < 2) continue;
    if (/^(BRAND|MODEL|GTIN|SELLER_SKU|EMPTY_GTIN_REASON|WARRANTY)/.test(a.id)) continue;
    const vs = a.values.filter(v => v.name && norm(v.name).trim().length >= 4 && !/^(sim|nao|outro|outros|outra)$/.test(norm(v.name).trim()) && t.includes(norm(v.name)));
    // o nome do campo também precisa estar no texto: "madeira" sozinho não diz se é o tampo ou o pé
    if (vs.length === 1 && t.includes(norm(a.name))) out.push({ id: a.id, nome: a.name, value_id: vs[0].id, value_name: vs[0].name });
  }
  return out.slice(0, 8);
}
// A IA só pode reorganizar: todo número do texto novo precisa existir no original
function validarDescricao(novo, fonte, atual) {
  const t = String(novo || '').trim();
  if (t.length < 200 || t.length > 5000 || t.length < String(atual || '').length * 0.8) return null;
  if (/https?:|www\.|@|whats|<[a-z]/i.test(t) || SENSIVEL.test(t) && !SENSIVEL.test(fonte)) return null;
  const nums = s => new Set((String(s).match(/\d+(?:[.,]\d+)?/g) || []).map(x => x.replace(',', '.')));
  const ok = nums(fonte); for (const n of nums(t)) if (!ok.has(n)) return null;
  return t;
}

module.exports = { GMS, gmvMax, preco, catalogo, cancelamento, margemNoPrecoNovo, CAT, promocao, novosSemVenda, adsValidacao, estoque, espelho, deAdman, desfazerAdman, rollbackShopee, expansao, financeiro, prevenda, fichaDoTexto, validarDescricao, editarVerba, SENSIVEL };
