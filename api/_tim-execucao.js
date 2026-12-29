'use strict';
// ============================================================
// GLR Consultoria — Tim executa promoções pedidas no chat
// ------------------------------------------------------------
// O analista pede no chat do Tim ("coloca 10% no anúncio X da Zion"). O Tim:
//  1. lê o anúncio e as promoções disponíveis (promocoes_disponiveis);
//  2. prepara a execução (preparar_promocao): o servidor relê o anúncio,
//     valida faixa de preço, loja da carteira e margem, e guarda o plano
//     exato. NADA muda no marketplace nesse passo;
//  3. a tela mostra um cartão "Confirmar e executar". Só esse clique, da
//     mesma pessoa, em até 30 min, executa (acao 'executar' em
//     api/chat-central.js), pelos mesmos fluxos conferidos da tela de
//     Promoções: ML com js/promocoes-ml-aplicar.js (relê o anúncio depois)
//     e Shopee com api/_shopee-discount-create.js (relê a campanha).
// Margem: piso = margem mínima das Regras do cliente (8% se o cliente não tem regras) depois do desconto quando há custo cadastrado
// (mesma regra da Zion para preço e promoção). Sem custo, avisa e deixa a
// decisão com quem confirma. Cada execução vai para glr_agente_log.
// Planos em glr_sync_estado (marketplace 'sistema', recurso 'tim_exec',
// conta_id 'exec:<usuário>:<id>').
// ============================================================
const PromoML = require('../js/promocoes-ml-aplicar');
const shopeeDesc = require('./_shopee-discount-create');
const Prazo = require('./_prazo-despacho');
const estoqueMargem = require('./_estoque-margem');
const margemPolitica = require('./_margem-politica');

const PISO_MARGEM = 8;
const VALIDADE_MS = 30 * 60e3;
const MAX_POR_RESPOSTA = 10;
const TIPOS_ML = { LIGHTNING: 'Relâmpago', PRICE_DISCOUNT: 'Desconto próprio', DEAL: 'Campanha ML', SELLER_CAMPAIGN: 'Campanha própria', SMART: 'Oferta inteligente', PRICE_MATCHING: 'Preço competitivo', DOD: 'Oferta do dia', MARKETPLACE_CAMPAIGN: 'Campanha ML', UNHEALTHY_STOCK: 'Estoque parado', VOLUME: 'Desconto por volume', PRE_NEGOTIATED: 'Pré-negociada', SELLER_COUPON_CAMPAIGN: 'Cupom do vendedor', SMART_LIGHTNING: 'Relâmpago co-participado', BANK: 'Desconto no Pix' };

const corpo = r => r?.data?.response ?? r?.response ?? (r?.data && typeof r.data === 'object' && !Array.isArray(r.data) ? r.data : r);
const listaPromos = r => r?.items || r?.data?.items || (Array.isArray(r?.data) ? r.data : Array.isArray(r) ? r : []);
const r2 = n => Math.round(n * 100) / 100;
const r1 = n => Math.round(n * 10) / 10;
const cp = v => { const n = Number(v); return n > 0 && Number.isFinite(n) ? Math.round(n * 100) : null; };
const R = v => 'R$ ' + Number(v).toFixed(2).replace('.', ',');
const idItemML = v => { const s = String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); return /^MLB\d{6,14}$/.test(s) ? s : null; };
const idNum = v => { const s = String(v ?? '').trim(); return /^\d{1,16}$/.test(s) && Number(s) > 0 ? s : null; };
const limpa = (s, n = 120) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);
const dataBRT = seg => new Date(seg * 1000 - 3 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');

const TOOLS = [
  { name: 'promocoes_disponiveis', description: 'LÊ (ao vivo) um anúncio de uma loja do cliente e as promoções que dá para aplicar nele: no Mercado Livre, campanhas candidatas com faixa de preço aceita, mais o Desconto próprio (PRICE_DISCOUNT); na Shopee, preço cheio de cada variação e os descontos da loja em andamento ou programados. Traz a margem atual quando há custo. Use antes de preparar_promocao. Para achar o item_id pelo nome, use estoque_margem ou produtos.', input_schema: { type: 'object', properties: { conta_id: { type: 'string', description: 'conta da loja (meliUserId ou shopId) da carteira' }, item_id: { type: 'string', description: 'MLB… no ML; número do item na Shopee' } }, required: ['conta_id', 'item_id'] } },
  { name: 'preparar_promocao', description: 'PREPARA uma promoção para executar (nada muda agora). O servidor relê o anúncio, confere a faixa de preço e a margem (piso = margem mínima das Regras do cliente, 8% sem regras, depois do desconto quando há custo) e guarda o plano. A pessoa vê um cartão "Confirmar e executar" abaixo da sua resposta: só esse clique aplica no marketplace. Use quando pedirem para aplicar/colocar/fazer promoção ou desconto. Mercado Livre: promotion_type (e promotion_id quando não for PRICE_DISCOUNT) + preco OU desconto_pct (cupom, Pix e preço fixo não pedem preço). Shopee: desconto_pct (aplica em todas as variações) ou preco (anúncio sem variação) + discount_id de um desconto existente OU nova_campanha. Até 10 por resposta. Depois diga o que foi preparado e que falta confirmar no cartão; nunca diga que já aplicou.', input_schema: { type: 'object', properties: {
    conta_id: { type: 'string' }, item_id: { type: 'string' },
    promotion_type: { type: 'string', description: 'ML: tipo da promoção (ex.: PRICE_DISCOUNT, DEAL, LIGHTNING, SMART, BANK)' },
    promotion_id: { type: 'string', description: 'ML: id da campanha candidata' },
    preco: { type: 'number', description: 'preço final em R$' },
    desconto_pct: { type: 'number', description: '% de desconto sobre o preço cheio (1 a 80)' },
    discount_id: { type: 'string', description: 'Shopee: desconto da loja em andamento/programado para incluir o anúncio' },
    nova_campanha: { type: 'object', description: 'Shopee: criar desconto novo (começa no mínimo 1 h depois)', properties: { nome: { type: 'string' }, dias: { type: 'integer', description: 'duração, 1 a 30 (padrão 7)' } } },
  }, required: ['conta_id', 'item_id'] } },
  { name: 'preparar_pausa_anuncio', description: 'PREPARA desativar um anúncio de produto da Shopee (retirar da vitrine, sem excluir). Não serve para campanhas de Ads. Resolva o anúncio e a loja pelo contexto ou ferramentas antes de chamar; se houver dúvida, pergunte. Não pede escrita no marketplace até a pessoa confirmar no cartão do chat.', input_schema: { type: 'object', properties: {
    conta_id: { type: 'string', description: 'shopId da loja Shopee da conversa' },
    item_id: { type: 'string', description: 'ID exato do anúncio do produto na Shopee' },
  }, required: ['conta_id', 'item_id'] } },
  { name: 'preparar_prazo', description: 'PREPARA a mudança do prazo de postagem/despacho de um anúncio (nada muda agora). Shopee: liga a pré-venda com N dias de prazo (1 a 30; a faixa real depende da categoria, ex.: 3 a 15, e o servidor confere). Mercado Livre: prazo de fabricação/disponibilidade de N dias (1 a 45; anúncio no Full não aceita). dias = 0 tira o prazo (volta ao normal). O servidor relê o anúncio e guarda o plano; a pessoa vê o cartão "Confirmar e executar" e só esse clique muda o anúncio, que é relido depois. Use quando pedirem para colocar, mudar ou tirar prazo, pré-venda ou prazo de fabricação. Até 10 por resposta. Nunca diga que já mudou.', input_schema: { type: 'object', properties: {
    conta_id: { type: 'string' }, item_id: { type: 'string', description: 'MLB… no ML; número do item na Shopee' },
    dias: { type: 'integer', description: 'novo prazo em dias; 0 tira o prazo' },
  }, required: ['conta_id', 'item_id', 'dias'] } },
];

const GUIA = `\nEXECUTAR PROMOÇÕES: quando pedirem para fazer, aplicar ou colocar promoção/desconto, você mesmo prepara: ache o anúncio (estoque_margem ou produtos), leia as opções (promocoes_disponiveis) e chame preparar_promocao para cada anúncio. A execução só acontece quando a pessoa clicar em "Confirmar e executar" no cartão que aparece abaixo da sua resposta. Responda curto: o que preparou (anúncio, preço de/para, margem estimada) e que falta confirmar. Se a margem bloquear, diga o menor desconto que respeita o piso. Nunca diga que já aplicou.
PRAZO DE POSTAGEM / PRÉ-VENDA: quando pedirem para colocar, mudar ou tirar prazo (ex.: "coloca 9 dias de prazo"), chame preparar_prazo com o anúncio da conversa. Não crie ação informativa na Caixa para isso e não mande a pessoa ao Seller Centre: o cartão "Confirmar e executar" faz a mudança.
PAUSAR ANÚNCIO SHOPEE: quando a pessoa pedir para pausar, tirar do ar ou desativar um anúncio de produto da Shopee, identifique loja e item pelo contexto ou busque pelas ferramentas. Se a loja ou o item estiverem ambíguos, pergunte; não adivinhe. Chame preparar_pausa_anuncio para cada item solicitado e deixe a confirmação no cartão do próprio chat. Não use propor_acao, não mande à Caixa, não trate como campanha de Ads e não diga que pausou antes da confirmação. Se a ferramenta não preparar, explique o bloqueio sem gerar sugestão no lugar.
APLICAR SUGESTÃO DA CAIXA: se a sugestão for para pausar anúncio de produto Shopee, use preparar_pausa_anuncio no chat, seguindo as regras acima. se pedirem para aplicar uma sugestão informativa que seja de promoção ou de prazo, prepare você mesmo com preparar_promocao ou preparar_prazo (com o anúncio e o valor da sugestão) em vez de mandar a pessoa ao painel do marketplace.`;

// ── Apoio ──
function lojaDe(S, conta_id) {
  const c = String(conta_id || '').trim();
  const clientes = S.foco ? [S.foco] : S.carteira;
  for (const cli of clientes) {
    const loja = cli.lojas.find(l => l.conta_id === c && ['ml', 'shopee'].includes(l.marketplace));
    if (loja) return { loja, cliente: cli };
  }
  throw new Error(`A loja ${c} não é do cliente desta conversa (ou não é Mercado Livre/Shopee). Use o conta_id das ferramentas.`);
}
async function sinalDe(S, loja, item) {
  const rows = await S.sbSelect('glr_sync_estado', `recurso=eq.sinais&marketplace=eq.${loja.marketplace}&conta_id=eq.${encodeURIComponent(loja.conta_id)}&select=cursor`).catch(() => []);
  let cur = rows?.[0]?.cursor;
  if (cur?.itens?.[item] && !(cur.itens[item].c > 0)) { // custo salvo depois da última rodada do agente
    const custos = await estoqueMargem.lerCustosAoVivo(S.sbSelect).catch(() => null);
    if (custos) cur = estoqueMargem.completarCustos({ ...cur, itens: { [item]: cur.itens[item] } }, custos, loja.marketplace, String(loja.conta_id));
  }
  const x = cur?.itens?.[item];
  return x ? { preco: x.p ?? null, custo: x.c ?? null, margem: x.m ?? null } : null;
}
// Margem depois do desconto: o lucro cai pelo que o preço caiu (conservador:
// a tarifa em % também cai, então a margem real tende a ficar um pouco acima).
function margemApos(sinal, precoAtual, novo, partePix = 0) {
  if (!sinal || !(sinal.custo > 0) || sinal.margem == null) return null;
  const base = sinal.preco > 0 ? sinal.preco : precoAtual;
  if (!(base > 0) || !(novo > 0)) return null;
  const lucro = sinal.margem / 100 * base - Math.max(0, base - novo) - partePix;
  return r1(lucro / novo * 100);
}
// Piso da loja: margem mínima das Regras do cliente; sem regras, PISO_MARGEM
async function pisoDe(S, loja, cliente) {
  if (!cliente?.id || typeof S.sbSelect !== 'function') return PISO_MARGEM;
  const rows = await S.sbSelect('glr_cliente_politica', `cliente_id=eq.${encodeURIComponent(cliente.id)}&ativo=eq.true&select=margem_minima_pct`).catch(() => []);
  return margemPolitica.pisoDaPolitica(loja.marketplace, loja.conta_id, cliente.id, rows?.[0]?.margem_minima_pct) ?? PISO_MARGEM;
}
const pctTxt = v => String(v).replace('.', ',') + '%';
function checarMargem(m, piso = PISO_MARGEM) {
  if (m != null && m < piso) throw new Error(`Margem estimada depois do desconto: ${pctTxt(m)}, abaixo do piso de ${pctTxt(piso)}. Nada foi preparado. Proponha um desconto menor.`);
  return m == null ? 'Sem custo cadastrado: margem desconhecida. Confira antes de confirmar.' : null;
}

async function lerML(t, conta, item_id) {
  const item = corpo(await t('get_item', { meliUserId: conta, item_id }));
  if (!item || String(item.id || '').toUpperCase() !== item_id) throw new Error('Não consegui ler esse anúncio no Mercado Livre.');
  if (item.seller_id != null && String(item.seller_id) !== String(conta)) throw new Error('Esse anúncio não é desta conta do Mercado Livre.');
  const promos = listaPromos(await t('ml_item_promotions', { meliUserId: conta, item_id }));
  return { item, promos: Array.isArray(promos) ? promos : [] };
}
async function lerShopee(t, shopId, item_id) {
  const d = corpo(await t('shopee_get_items_batch', { shopId, item_id_list: [Number(item_id)] }));
  const it = (d?.item_list || []).find(x => String(x?.item_id) === item_id);
  if (!it) throw new Error('Não consegui ler esse anúncio na Shopee.');
  if (it.item_status && it.item_status !== 'NORMAL') throw new Error('O anúncio não está ativo na Shopee.');
  let modelos = [];
  if ([true, 1, 'true'].includes(it.has_model)) {
    const m = corpo(await t('shopee_get_models', { shopId, item_id: Number(item_id) }));
    modelos = (m?.model || m?.models || []).filter(x => x?.model_status !== 'MODEL_DELETED');
    if (!modelos.length) throw new Error('Não consegui ler as variações desse anúncio na Shopee.');
  }
  const preco = x => { const pi = x?.price_info?.[0] || {}; return { cheio: cp(pi.original_price) || cp(pi.current_price), atual: cp(pi.current_price) }; };
  return { nome: limpa(it.item_name, 90), item: preco(it), modelos: modelos.map(m => ({ model_id: Number(m.model_id), nome: limpa(m.model_name, 40), ...preco(m) })) };
}
async function descontosShopee(t, shopId) {
  const out = [];
  for (const status of ['ongoing', 'upcoming']) {
    const d = corpo(await t('shopee_get_discount_list', { shopId, discount_status: status, page_no: 1, page_size: 50 }).catch(() => null));
    for (const x of d?.discount_list || []) if (idNum(x?.discount_id)) out.push({ discount_id: String(x.discount_id), nome: limpa(x.discount_name, 60), inicio: Number(x.start_time), fim: Number(x.end_time), status });
  }
  return out;
}

// ── Ferramenta 1: ler ──
async function promocoesDisponiveis(S, i) {
  const { loja, cliente } = lojaDe(S, i.conta_id), t = S.tiops;
  if (loja.marketplace === 'ml') {
    const item_id = idItemML(i.item_id); if (!item_id) throw new Error('item_id do ML inválido (ex.: MLB1234567890).');
    const [{ item, promos }, sinal, piso] = await Promise.all([lerML(t, loja.conta_id, item_id), sinalDe(S, loja, item_id), pisoDe(S, loja, cliente)]);
    const preco = Number(item.price);
    return { loja: loja.nome, marketplace: 'Mercado Livre', item: { id: item_id, titulo: limpa(item.title, 90), preco, estoque: item.available_quantity ?? null, status: item.status },
      margem_atual_pct: sinal?.margem ?? null, custo_cadastrado: sinal?.custo > 0, piso_margem_pct: piso,
      em_vigor: promos.filter(p => p.status === 'started').map(p => ({ tipo: p.type, nome: TIPOS_ML[p.type] || p.type, preco: Number(p.price) || null })),
      disponiveis: [{ promotion_type: 'PRICE_DISCOUNT', nome: 'Desconto próprio (13 dias)', faixa: { min: null, max: r2(preco - 0.01) } },
        ...promos.filter(p => p.status === 'candidate').map(p => {
          const f = PromoML.faixa(p, preco);
          return { promotion_type: p.type, promotion_id: p.id, nome: `${TIPOS_ML[p.type] || p.type}${p.name ? ' — ' + limpa(p.name, 50) : ''}`,
            preco_fixo: PromoML.PRECO_FIXO.has(p.type) ? Number(p.price) || null : undefined, faixa: PromoML.PRECO_FIXO.has(p.type) || PromoML.ehCupom(p.type) || PromoML.ehPix(p.type) ? undefined : { min: f.min || null, max: f.max || null },
            sugerido: Number(p.suggested_discounted_price) || undefined, pix: PromoML.ehPix(p.type) ? PromoML.pctPix(p) : undefined, cupom_pct: PromoML.ehCupom(p.type) ? p.fixed_percentage ?? null : undefined };
        })] };
  }
  const item_id = idNum(i.item_id); if (!item_id) throw new Error('item_id da Shopee inválido.');
  const [prod, descontos, sinal, piso] = await Promise.all([lerShopee(t, loja.conta_id, item_id), descontosShopee(t, loja.conta_id), sinalDe(S, loja, item_id), pisoDe(S, loja, cliente)]);
  return { loja: loja.nome, marketplace: 'Shopee', item: { id: item_id, titulo: prod.nome, preco_cheio: prod.item.cheio / 100 || null, preco_atual: prod.item.atual / 100 || null,
    variacoes: prod.modelos.slice(0, 30).map(m => ({ nome: m.nome, preco_cheio: m.cheio / 100, preco_atual: m.atual / 100 })) },
    margem_atual_pct: sinal?.margem ?? null, custo_cadastrado: sinal?.custo > 0, piso_margem_pct: piso,
    descontos_da_loja: descontos.map(d => ({ ...d, inicio: dataBRT(d.inicio), fim: dataBRT(d.fim) })),
    regra: 'Para incluir num desconto existente use discount_id; para um novo, nova_campanha (começa em 1 h). desconto_pct vale para todas as variações.' };
}

// ── Ferramenta 2: preparar (não altera nada no marketplace) ──
function precoAlvo(i, cheio) {
  if (i.preco != null) { const p = Number(i.preco); if (!(p > 0)) throw new Error('Preço inválido.'); return r2(p); }
  const pct = Number(i.desconto_pct);
  if (!(pct >= 1 && pct <= 80)) throw new Error('Informe preco ou desconto_pct (1 a 80).');
  return r2(cheio * (1 - pct / 100));
}
async function prepararPromocao(S, i) {
  if ((S.execucoes || []).length >= MAX_POR_RESPOSTA) throw new Error(`Limite de ${MAX_POR_RESPOSTA} preparos por resposta.`);
  const { loja, cliente } = lojaDe(S, i.conta_id), t = S.tiops;
  let plano;
  if (loja.marketplace === 'ml') {
    const item_id = idItemML(i.item_id); if (!item_id) throw new Error('item_id do ML inválido.');
    const [{ item, promos }, sinal, piso] = await Promise.all([lerML(t, loja.conta_id, item_id), sinalDe(S, loja, item_id), pisoDe(S, loja, cliente)]);
    if (item.status && item.status !== 'active') throw new Error('O anúncio não está ativo no Mercado Livre.');
    const tipo = String(i.promotion_type || 'PRICE_DISCOUNT').toUpperCase(), atual = Number(item.price);
    let promo, preco = null, partePix = 0;
    if (tipo === 'PRICE_DISCOUNT') {
      promo = { type: 'PRICE_DISCOUNT' };
      preco = precoAlvo(i, atual);
      if (!(preco < atual)) throw new Error(`O preço com desconto precisa ficar abaixo de ${R(atual)}.`);
    } else {
      promo = promos.find(p => p.type === tipo && p.status === 'candidate' && (!i.promotion_id || String(p.id) === String(i.promotion_id)));
      if (!promo) throw new Error('Essa campanha não está disponível para o anúncio agora. Leia de novo com promocoes_disponiveis.');
      if (PromoML.ehPix(tipo)) { const { vendedor } = PromoML.pctPix(promo); partePix = r2(atual * vendedor / 100); }
      else if (PromoML.ehCupom(tipo)) preco = null;
      else if (PromoML.PRECO_FIXO.has(tipo)) preco = Number(promo.price);
      else {
        const f = PromoML.faixa(promo, atual);
        preco = i.preco == null && i.desconto_pct == null ? Math.min(f.max, Number(promo.suggested_discounted_price) || Number(promo.price) || f.max) : precoAlvo(i, atual);
        if ((f.min && preco < f.min - 0.005) || (f.max && preco > f.max + 0.005)) throw new Error(`O ML aceita nessa campanha entre ${R(f.min || 0)} e ${R(f.max)}.`);
      }
      if (PromoML.ehRelampago(tipo) && PromoML.estoqueRelampago(promo, item.available_quantity) == null) throw new Error(`O anúncio tem ${item.available_quantity || 0} unidade(s), abaixo do mínimo da oferta relâmpago.`);
    }
    const efetivo = preco || (PromoML.ehCupom(tipo) && promo.fixed_percentage ? atual * (1 - Number(promo.fixed_percentage) / 100) : atual);
    const margem = margemApos(sinal, atual, efetivo, partePix), aviso = checarMargem(margem, piso);
    const nome = TIPOS_ML[tipo] || tipo;
    plano = { tipo: 'ml_promocao', titulo: `${nome} em ${limpa(item.title, 60)}`,
      linhas: [`Loja: ${loja.nome} (Mercado Livre)`, `Anúncio: ${item_id}`, preco ? `Preço: ${R(atual)} → ${R(preco)} (${r1((1 - preco / atual) * 100)}% off)` : partePix ? `Pix: a loja banca ${R(partePix)} por venda no Pix` : `Cupom de ${promo.fixed_percentage ?? '?'}% no carrinho`, margem != null ? `Margem estimada depois: ${String(margem).replace('.', ',')}%` : null].filter(Boolean),
      margem, aviso, exec: { meli: loja.conta_id, item_id, preco, estoque: item.available_quantity ?? null, promo: { id: promo.id, type: promo.type, ref_id: promo.ref_id, price: promo.price, stock: promo.stock, fixed_percentage: promo.fixed_percentage, meli_percentage: promo.meli_percentage, seller_percentage: promo.seller_percentage } } };
  } else {
    const item_id = idNum(i.item_id); if (!item_id) throw new Error('item_id da Shopee inválido.');
    const [prod, sinal, piso] = await Promise.all([lerShopee(t, loja.conta_id, item_id), sinalDe(S, loja, item_id), pisoDe(S, loja, cliente)]);
    let modelos;
    if (prod.modelos.length) {
      if (i.desconto_pct == null) throw new Error('Anúncio com variações: informe desconto_pct (vale para todas).');
      modelos = prod.modelos.map(m => ({ model_id: m.model_id, preco_cheio_centavos: m.cheio, preco_centavos: Math.round(m.cheio * (1 - Number(i.desconto_pct) / 100)) }));
      if (!(i.desconto_pct >= 1 && i.desconto_pct <= 80)) throw new Error('desconto_pct vai de 1 a 80.');
    } else {
      const cheio = prod.item.cheio; if (!cheio) throw new Error('Não consegui ler o preço cheio do anúncio.');
      modelos = [{ model_id: 0, preco_cheio_centavos: cheio, preco_centavos: Math.round(precoAlvo(i, cheio / 100) * 100) }];
    }
    if (modelos.some(m => !m.preco_cheio_centavos || !(m.preco_centavos > 0) || m.preco_centavos >= m.preco_cheio_centavos)) throw new Error('O preço promocional precisa ficar abaixo do preço cheio em todas as variações.');
    const pior = modelos.reduce((a, m) => Math.max(a, 1 - m.preco_centavos / m.preco_cheio_centavos), 0);
    const atual = sinal?.preco || modelos[0].preco_cheio_centavos / 100;
    const margem = margemApos(sinal, atual, atual * (1 - pior)), aviso = checarMargem(margem, piso);
    const base = { shopId: loja.conta_id, item_id: Number(item_id), confirmado: true, limite: 0, ...(prod.modelos.length ? { modelos } : modelos[0]) };
    let campanha;
    if (i.discount_id) {
      const d = (await descontosShopee(t, loja.conta_id)).find(x => x.discount_id === String(i.discount_id));
      if (!d) throw new Error('Esse desconto não está em andamento nem programado na loja. Leia de novo com promocoes_disponiveis.');
      campanha = { discount_id: Number(d.discount_id), nome: d.nome, ini: d.inicio, fim: d.fim };
    } else {
      const dias = Math.min(Math.max(parseInt(i.nova_campanha?.dias) || 7, 1), 30);
      const ini = Math.floor((Date.now() + 70 * 60e3) / 1000);
      const nome = limpa(i.nova_campanha?.nome, 50) || `Tim ${dataBRT(ini).slice(8, 10)}/${dataBRT(ini).slice(5, 7)} ${limpa(prod.nome, 30)}`.slice(0, 50);
      campanha = { nome: nome.length >= 2 ? nome : 'Desconto Tim', ini, fim: ini + dias * 86400, dias };
    }
    const faixa = modelos.length > 1 ? `${modelos.length} variações com ${r1(Number(i.desconto_pct))}% off` : `${R(modelos[0].preco_cheio_centavos / 100)} → ${R(modelos[0].preco_centavos / 100)}`;
    plano = { tipo: campanha.discount_id ? 'shopee_desconto_existente' : 'shopee_desconto_novo', titulo: `Desconto Shopee em ${prod.nome}`,
      linhas: [`Loja: ${loja.nome} (Shopee)`, `Anúncio: ${item_id}`, `Preço: ${faixa}`, campanha.discount_id ? `No desconto "${campanha.nome}" (até ${dataBRT(campanha.fim)})` : `Desconto novo "${campanha.nome}": ${dataBRT(campanha.ini)} até ${dataBRT(campanha.fim)}`, margem != null ? `Margem estimada depois: ${String(margem).replace('.', ',')}%` : null].filter(Boolean),
      margem, aviso, exec: { ...base, ...campanha } };
  }
  return guardarPlano(S, loja, cliente, plano);
}

// ── Ferramenta 3: preparar prazo de postagem (não altera nada no marketplace) ──
async function prepararPrazo(S, i) {
  if ((S.execucoes || []).length >= MAX_POR_RESPOSTA) throw new Error(`Limite de ${MAX_POR_RESPOSTA} preparos por resposta.`);
  const { loja, cliente } = lojaDe(S, i.conta_id), t = S.tiops, ml = loja.marketplace === 'ml';
  const n = Number(i.dias);
  if (!Number.isInteger(n) || n < 0) throw new Error('Informe dias: número inteiro de dias (0 tira o prazo).');
  const dias = Prazo.validarDias(loja.marketplace, n === 0 ? null : n);
  let item_id, titulo, atual;
  if (ml) {
    item_id = idItemML(i.item_id); if (!item_id) throw new Error('item_id do ML inválido (ex.: MLB1234567890).');
    const b = corpo(await t('raw_read', { method: 'GET', path: `/items/${item_id}?attributes=id,title,status,seller_id,sale_terms,shipping`, meliUserId: loja.conta_id }));
    if (!b || String(b.id || '').toUpperCase() !== item_id) throw new Error('Não consegui ler esse anúncio no Mercado Livre.');
    if (b.seller_id != null && String(b.seller_id) !== String(loja.conta_id)) throw new Error('Esse anúncio não é desta conta do Mercado Livre.');
    if (b.shipping?.logistic_type === 'fulfillment') throw new Error('O anúncio está no Full, e o Mercado Livre não aceita prazo nele.');
    titulo = limpa(b.title, 70); atual = Prazo.prazoML(b);
  } else {
    item_id = idNum(i.item_id); if (!item_id) throw new Error('item_id da Shopee inválido.');
    const b = (await Prazo.baseShopee(t, loja.conta_id, [item_id])).find(x => String(x?.item_id) === item_id);
    if (!b) throw new Error('Não consegui ler esse anúncio na Shopee.');
    if (b.item_status && b.item_status !== 'NORMAL') throw new Error('O anúncio não está ativo na Shopee.');
    titulo = limpa(b.item_name, 70); atual = Prazo.prazoShopee(b);
    const fora = Prazo.foraDaFaixa(await Prazo.faixaShopee(t, loja.conta_id, b.category_id), dias);
    if (fora) throw new Error(fora.charAt(0).toUpperCase() + fora.slice(1) + '.');
  }
  if (atual === dias) throw new Error(dias ? `O anúncio já está com ${dias} dias de prazo. Nada a fazer.` : 'O anúncio já está sem prazo. Nada a fazer.');
  const txt = d => d ? `${d} dias${ml ? '' : ' (pré-venda)'}` : 'sem prazo';
  const plano = { tipo: 'prazo', titulo: `${dias ? `Prazo de ${dias} dias` : 'Tirar o prazo'} em ${titulo}`,
    linhas: [`Loja: ${loja.nome} (${ml ? 'Mercado Livre' : 'Shopee'})`, `Anúncio: ${item_id}`, `Prazo de postagem: ${txt(atual)} → ${txt(dias)}`],
    margem: null, aviso: dias && !ml ? 'Com pré-venda a Shopee mostra o prazo maior ao comprador e pode limitar quantos anúncios da loja ficam em pré-venda.' : null,
    exec: { mkt: loja.marketplace, conta: loja.conta_id, item_id, dias, anterior: atual } };
  return guardarPlano(S, loja, cliente, plano);
}

// Pausa de um anúncio da vitrine (não mexe em Ads, estoque nem preço).
async function estadoPausa(t, conta, id) {
  const lista = await Prazo.baseShopee(t, conta, [id]);
  const item = lista.find(x => String(x?.item_id) === id);
  if (!item?.item_status || (item.shop_id != null && String(item.shop_id) !== conta)) {
    throw new Error('Não consegui confirmar o anúncio e o status nesta loja da Shopee.');
  }
  return item;
}
async function prepararPausaAnuncio(S, i) {
  if (S.escopoTurno) throw new Error('A pausa de anúncios está disponível na conversa do Tim.');
  if ((S.execucoes || []).length >= MAX_POR_RESPOSTA) throw new Error(`Limite de ${MAX_POR_RESPOSTA} preparos por resposta.`);
  const conta = String(i.conta_id ?? '').trim();
  const clientes = S.foco ? [S.foco] : S.carteira;
  const vinculos = clientes.flatMap(cliente => cliente.lojas
    .filter(loja => loja.marketplace === 'shopee' && loja.conta_id === conta).map(loja => ({ loja, cliente })));
  if (vinculos.length !== 1) throw new Error('A loja Shopee não é única nesta conversa. Confirme o cliente e a loja.');
  const { loja, cliente } = vinculos[0];
  const item_id = idNum(i.item_id);
  if (!item_id || !Number.isSafeInteger(Number(item_id)) || String(Number(item_id)) !== item_id) throw new Error('ID do anúncio Shopee inválido.');
  const b = await estadoPausa(S.tiops, conta, item_id);
  if (b.item_status === 'UNLIST') return { ok: true, texto: 'Este anúncio já está desativado na Shopee. Nada foi alterado.' };
  if (b.item_status !== 'NORMAL') throw new Error('O anúncio não está ativo para pausa. Nada foi alterado.');
  const duplicado = (S.execucoes || []).find(x => x.tipo === 'shopee_pausa_anuncio' && x.linhas.includes(`Anúncio: ${item_id}`));
  if (duplicado) return { ok: true, preparado: duplicado.titulo, falta: 'Confirme no cartão já preparado. Nada foi alterado.' };
  return guardarPlano(S, loja, cliente, {
    tipo: 'shopee_pausa_anuncio', titulo: `Pausar: ${limpa(b.item_name, 85) || item_id}`,
    linhas: [`Cliente: ${cliente.nome}`, `Loja: ${loja.nome} (Shopee · ${conta})`, `Anúncio: ${item_id}`, 'Status: ativo → desativado'],
    aviso: 'O produto sai da vitrine após a confirmação. O anúncio não é excluído.',
    exec: { conta, item_id, cliente_id: cliente.id, anterior: 'NORMAL', novo: 'UNLIST' },
  });
}

const ESPERAS_PAUSA = [0, 1200, 2400];
async function executarPausa(deps, e) {
  if (!await deps.validarLojaPausa?.(e.cliente_id, e.conta)) throw new Error('A loja não está mais vinculada ao cliente. Nada foi alterado.');
  const antes = await estadoPausa(deps.t, e.conta, e.item_id);
  if (antes.item_status === 'UNLIST') return { ok: true, jaPausado: true, texto: 'A Shopee já mostra o anúncio desativado. Nenhuma nova alteração foi feita.' };
  if (antes.item_status !== e.anterior) throw new Error('O status do anúncio mudou antes da confirmação. Nada foi alterado.');
  let rejeicao = null;
  try {
    const r = await deps.t('shopee_unlist_item', { shopId: e.conta, params: { item_list: [{ item_id: Number(e.item_id), unlist: true }] } });
    const d = corpo(r);
    const falha = d?.failure_list?.find?.(x => String(x?.item_id) === e.item_id);
    const erro = r?.error || r?.data?.error || d?.error || (r?.ok === false && (r.message || 'solicitação rejeitada'));
    if (falha || erro) rejeicao = limpa(falha?.fail_message || falha?.message || falha?.failed_reason || falha?.reason || r?.message || r?.data?.message || erro || 'item rejeitado', 200);
  } catch (e) {
    // Uma falha pode ocorrer depois do envio. Relê, mas não repete a escrita.
    rejeicao = null;
  }
  for (const ms of (deps.esperasPausa || ESPERAS_PAUSA)) {
    if (ms) await new Promise(resolve => setTimeout(resolve, ms));
    const depois = await estadoPausa(deps.t, e.conta, e.item_id).catch(() => null);
    if (depois?.item_status === 'UNLIST') return { ok: true, texto: 'Anúncio pausado. Conferi na Shopee: está desativado.' };
  }
  if (rejeicao) return { ok: false, texto: `A Shopee recusou a pausa: ${rejeicao}.` };
  return { ok: false, incerto: true, texto: 'A Shopee ainda não confirmou a pausa. Confira o anúncio antes de tentar de novo.' };
}

async function guardarPlano(S, loja, cliente, plano) {
  const agora = Date.now(), id = `${agora.toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  const registro = { ...plano, id, uid: S.uid, usuario: S.usuario, status: 'pendente', cliente: cliente.nome, conta_id: loja.conta_id, marketplace: loja.marketplace, conversa_id: S.conversaId || null, criado_em: new Date(agora).toISOString(), expira_em: new Date(agora + VALIDADE_MS).toISOString() };
  await salvar(S.sbUpsert, registro);
  const cartao = { id, ...(registro.tipo === 'shopee_pausa_anuncio' ? { tipo: registro.tipo } : {}), titulo: registro.titulo, linhas: registro.linhas, aviso: registro.aviso, expira_em: registro.expira_em, status: 'pendente' };
  (S.execucoes = S.execucoes || []).push(cartao);
  return { ok: true, preparado: registro.titulo, detalhes: registro.linhas, aviso: registro.aviso, falta: 'A pessoa precisa clicar em "Confirmar e executar" no cartão abaixo da sua resposta. Nada foi alterado ainda.' };
}

// ── Guardar e executar ──
const chave = (uid, id) => `exec:${uid}:${id}`;
async function salvar(sbUpsert, r) {
  const agora = new Date().toISOString();
  await sbUpsert('glr_sync_estado', [{ marketplace: 'sistema', recurso: 'tim_exec', conta_id: chave(r.uid, r.id), cursor: r, ultima_tentativa: agora, ultimo_sucesso: agora, registros: 1 }], 'marketplace,conta_id,recurso');
}
async function ler(sbSelect, uid, id) {
  return (await sbSelect('glr_sync_estado', `marketplace=eq.sistema&recurso=eq.tim_exec&conta_id=eq.${encodeURIComponent(chave(uid, id))}&select=cursor`).catch(() => []))[0]?.cursor || null;
}
// Troca pendente → executando só se ainda estiver pendente (dois cliques não executam duas vezes).
async function reservar(sbPatch, r, alteracao = { status: 'executando', iniciado_em: new Date().toISOString() }) {
  const filtro = `marketplace=eq.sistema&recurso=eq.tim_exec&conta_id=eq.${encodeURIComponent(chave(r.uid, r.id))}&cursor->>status=eq.pendente`;
  const linhas = await sbPatch('glr_sync_estado', filtro, { cursor: { ...r, ...alteracao } });
  return Array.isArray(linhas) && linhas.length === 1;
}

async function executarML(t, e) {
  const promo = e.promo;
  const call = (a, q) => a === 'glr_ml_aderir_pix' ? require('./_ml-pix').aderir(t, q) : t(a, q);
  const params = PromoML.parametros(promo, e.item_id, e.preco, e.meli, new Date(), { estoque: e.estoque });
  const ler = () => t('ml_item_promotions', { meliUserId: e.meli, item_id: e.item_id }).then(listaPromos);
  const antes = await ler().catch(() => null);
  const res = await PromoML.aplicarConferindo(call, params, promo);
  if (res?.conferido) return { ok: true, texto: `Aplicado e conferido no anúncio${e.preco ? ' a ' + R(Number(res.conferido.price) || e.preco) : ''}.` };
  const conf = await PromoML.conferir(ler, promo, [2000, 3500, 5000], undefined, antes);
  if (conf.entrou) return { ok: true, texto: `${conf.entrou.status === 'pending' ? 'Agendado' : 'Aplicado'} e conferido no anúncio${e.preco ? ' a ' + R(Number(conf.entrou.price) || e.preco) : ''}.` };
  return { ok: true, aviso: true, texto: 'O ML aceitou o pedido, mas a promoção ainda não aparece no anúncio. Confira em alguns minutos na tela de Promoções.' };
}
async function executarShopee(t, e) {
  // Desconto novo: a Shopee exige início com 1 h de antecedência, então o período
  // conta a partir do clique em Confirmar (o preparo pode ter sido até 30 min antes).
  if (!e.discount_id) { const ini = Math.floor((Date.now() + 65 * 60e3) / 1000); e = { ...e, ini, fim: ini + (e.dias || 7) * 86400 }; }
  const r = e.discount_id ? await shopeeDesc.adicionarExistente(t, e) : await shopeeDesc.criar(t, e);
  if (r?.ok) return { ok: true, texto: e.discount_id ? `Incluído no desconto nº ${e.discount_id} e conferido na Shopee.` : `Desconto nº ${r.discount_id} criado e conferido na Shopee (começa ${dataBRT(e.ini)}).`, discount_id: String(e.discount_id || r.discount_id), ini: e.ini };
  return { ok: false, texto: r?.mensagem || 'A Shopee não confirmou a inclusão.' };
}

// Mesmo fluxo da tela Prazo de despacho: grava e relê o anúncio.
async function executarPrazo(t, e) {
  const { resultados } = await Prazo.aplicar(t, { mkt: e.mkt, conta: e.conta, itens: [{ id: e.item_id, dias: e.dias }] });
  const x = resultados?.[0];
  if (x?.ok) return { ok: true, texto: e.dias ? `Prazo de ${e.dias} dias gravado e conferido no anúncio.` : 'Prazo retirado e conferido no anúncio.' };
  return { ok: false, texto: `Não mudou o prazo: ${x?.erro || 'o canal não confirmou'}.` };
}

// deps: { t, sbSelect, sbUpsert, sbPatch, registrar }
async function executar(deps, uid, id) {
  const r = await ler(deps.sbSelect, uid, id);
  if (!r || r.uid !== uid) return { ok: false, status: 404, texto: 'Execução não encontrada.' };
  if (r.status !== 'pendente') return { ok: ['executada', 'ja_pausada'].includes(r.status), status: 409, texto: r.resultado?.texto || `Esta execução já está ${r.status}.`, plano: r };
  if (Date.parse(r.expira_em) < Date.now()) { await salvar(deps.sbUpsert, { ...r, status: 'expirada' }); return { ok: false, status: 410, texto: 'Passaram 30 minutos. Peça ao Tim para preparar de novo.' }; }
  if (!(await reservar(deps.sbPatch, r))) return { ok: false, status: 409, texto: 'Esta execução já foi iniciada.' };
  let resultado;
  try { resultado = r.tipo === 'shopee_pausa_anuncio' ? await executarPausa(deps, r.exec) : r.tipo === 'prazo' ? await executarPrazo(deps.t, r.exec) : r.tipo === 'ml_promocao' ? await executarML(deps.t, r.exec) : await executarShopee(deps.t, r.exec); }
  catch (e) { resultado = { ok: false, texto: (r.tipo === 'ml_promocao' ? 'Não aplicou: ' + PromoML.explicarErro(e.message, r.exec.promo, r.exec.preco, R) : 'Não aplicou: ' + String(e.message || e)).slice(0, 400) }; }
  const final = { ...r, status: resultado.incerto ? 'nao_confirmada' : resultado.jaPausado ? 'ja_pausada' : resultado.ok ? 'executada' : 'falhou', resultado, concluido_em: new Date().toISOString() };
  await salvar(deps.sbUpsert, final).catch(() => {});
  if (deps.registrar) await deps.registrar(final).catch(() => {});
  return { ok: resultado.ok, aviso: !!resultado.aviso, texto: resultado.texto, plano: final };
}
async function cancelar(deps, uid, id) {
  const r = await ler(deps.sbSelect, uid, id);
  if (!r || r.uid !== uid) return { ok: false, texto: 'Execução não encontrada.' };
  if (r.status !== 'pendente') return { ok: false, texto: `Esta execução já está ${r.status}.` };
  if (!await reservar(deps.sbPatch, r, { status: 'cancelada', concluido_em: new Date().toISOString() })) return { ok: false, texto: 'A execução não está mais pendente.' };
  return { ok: true, texto: 'Cancelado. Nada foi alterado.', conversaId: r.conversa_id };
}
// Linha de auditoria em glr_agente_log (aparece no histórico dos agentes e nos Resultados).
const logDe = r => ({ conta_id: r.conta_id, cliente_nome: r.cliente, tipo: 'decisao', titulo: `Tim: ${r.titulo}`.slice(0, 200),
  explicacao: `${r.linhas.join(' · ')}. ${r.resultado.texto} (pedido no chat por ${r.usuario}, confirmado na tela)`.slice(0, 1500),
  dados: { via: 'tim', execucao_id: r.id, tipo: r.tipo, marketplace: r.marketplace, item_id: r.exec.item_id, preco: r.exec.preco ?? null, ...(r.tipo === 'shopee_pausa_anuncio' ? { status_antes: r.exec.anterior, status_pedido: r.exec.novo, confirmada: r.resultado.ok, ja_pausado: !!r.resultado.jaPausado } : {}), ...(r.tipo === 'prazo' ? { dias: r.exec.dias, dias_antes: r.exec.anterior } : {}), margem: r.margem ?? null, ok: r.resultado.ok },
  resultado: r.resultado.ok && !r.resultado.jaPausado ? 'executado' : 'so_alerta', origem: 'analista' });

module.exports = { lerML, lerShopee, executarML, executarShopee, TOOLS, GUIA, EXEC: { promocoes_disponiveis: promocoesDisponiveis, preparar_promocao: prepararPromocao, preparar_prazo: prepararPrazo, preparar_pausa_anuncio: prepararPausaAnuncio }, ROTULO: { promocoes_disponiveis: 'promoções do anúncio', preparar_promocao: 'execução preparada', preparar_prazo: 'prazo preparado', preparar_pausa_anuncio: 'pausa de anúncio preparada' },
  executar, cancelar, logDe, margemApos, PISO_MARGEM, VALIDADE_MS };
