// ============================================================
// GLR Consultoria — Promoções da Shopee (aba Promoções, seletor "Shopee")
// ------------------------------------------------------------
// Leitura de descontos, oferta relâmpago e cupons, e CRIAÇÃO de oferta relâmpago
// (aba Oferta relâmpago, "+ Criar oferta relâmpago": só envia depois do diálogo de
// confirmação); descontos comuns podem ter o preço promocional editado. Cupons só leitura. Margem de cada variação
// com a mesma conta da Central de Promoções do ML:
//   margem = (preço − taxa da Shopee − custo − imposto − despesas) ÷ preço
// Taxa da Shopee (comissão + taxa de serviço + frete):
//   • "medida": o que a loja recebe por real vendido daquele anúncio, medido
//     nos pedidos (agente de Estoque/Margem, glr_sync_estado recurso 'sinais').
//     É a fonte preferida: já traz a comissão real, o frete e a taxa de serviço.
//   • "tabela": sem vendas para medir, a tabela de comissão por faixa de preço
//     de 2026 (CNPJ) — a mesma do Criador de anúncios e da calculadora.
//   A Shopee não cobra frete à parte do vendedor nesse modelo (está na taxa).
// Custo: cadastro da tela Produtos (GLRProductCost) e, se faltar, o catálogo de
// Vendas (glr_vendas_custo_catalogo, por nome ou id do anúncio). Sem custo, a
// margem fica VAZIA ("sem custo") — nunca zero.
// Abas: Por anúncio (preço atual, se está em promoção e o maior desconto que
// ainda deixa a margem mínima), Descontos da loja, Oferta relâmpago e Cupons.
// Dados (Tiops, via /api/mcp, só equipe): shopee_list_items +
// shopee_get_items_batch, shopee_get_discount_list + shopee_get_discount,
// shopee_flash_sale_list + shopee_flash_sale_items, shopee_get_voucher_list.
// ============================================================
(function (root) {

// ── Conta (pura, testada em tests/promocoes-shopee.test.js) ──
// Tabela de comissão da Shopee 2026 por faixa de preço do item: % + R$ fixo por item vendido
const FAIXAS = [
  { ate: 8, c: 50, f: 0 },
  { ate: 80, c: 20, f: 4 },
  { ate: 100, c: 14, f: 16 },
  { ate: 200, c: 14, f: 20 },
  { ate: Infinity, c: 14, f: 26 },
];
const faixaDe = p => FAIXAS.find(x => p < x.ate) || FAIXAS[FAIXAS.length - 1];

// Taxa da Shopee num preço: medida nas vendas (rz = recebido ÷ preço) ou pela tabela
function referenciaShopee(s) {
  if (!s?.taxaRef || !(s.rz > 0 && s.rz <= 1)) return null;
  const fonte = s.fr === 'conta' ? 'conta' : 'produto';
  return { razao:s.rz, fonte, ...s.taxaRef };
}
function taxaShopee(preco, rz) {
  if (rz?.razao && preco>0) {
    const partes = Object.fromEntries(Object.entries(rz.partes || {}).map(([k,v]) => [k,preco*v]));
    return { valor:preco*(1-rz.razao), fonte:rz.fonte, ref:{n:rz.n,estimada:rz.estimada,partes} };
  }
  if (!(preco > 0)) return null;
  if (rz != null && isFinite(rz) && rz > 0 && rz <= 1) return { valor: preco * (1 - rz), fonte: 'medida' };
  const x = faixaDe(preco);
  return { valor: preco * x.c / 100 + x.f, fonte: 'tabela' };
}

// Promoções sempre antes de Ads; d contém imposto e as demais despesas por pedido.
function margemNoPreco(preco, custo, rz, d) {
  const tx = taxaShopee(preco, rz);
  if (!tx) return null;
  const desp = preco * ((d.imp || 0) + (d.extraPct || 0)) / 100 + (d.extraFixo || 0);
  if (custo == null || !(custo > 0)) return { taxa: tx.valor, fonte: tx.fonte, ref: tx.ref, despesas: desp, lucro: null, margem: null };
  const lucro = preco - tx.valor - custo - desp;
  return { taxa: tx.valor, fonte: tx.fonte, ref: tx.ref, despesas: desp, lucro, margem: lucro / preco * 100 };
}

// Menor preço que ainda deixa a margem mínima m (%). null = nenhum preço deixa / sem custo.
function precoMinimo(custo, rz, d, m) {
  rz = rz?.razao ?? rz;
  if (custo == null || !(custo > 0)) return null;
  const pctDesp = ((d.imp || 0) + (d.extraPct || 0) + m) / 100;
  const fixos = custo + (d.extraFixo || 0);
  if (rz != null && isFinite(rz) && rz > 0 && rz <= 1) {
    const den = rz - pctDesp;
    return den > 0 ? Math.ceil(fixos / den * 100) / 100 : null;
  }
  // tabela por faixa: dentro de cada faixa a margem sobe com o preço — o menor preço válido é o da faixa mais baixa que fecha
  let ant = 0;
  for (const x of FAIXAS) {
    const den = 1 - x.c / 100 - pctDesp;
    if (den > 0) {
      const p = Math.max(ant, Math.ceil((fixos + x.f) / den * 100) / 100);
      if (p < x.ate) return p;
    }
    ant = x.ate;
  }
  return null;
}

// Quanto um cupom tira do vendedor num pedido de 1 unidade a esse preço (R$). null = cupom não vale nesse preço.
// reward_type: 1 valor fixo, 2 porcentagem, 3 moedas de volta (bancadas pela loja)
function custoCupom(v, preco) {
  if (!(preco > 0)) return null;
  if (parseFloat(v.min_basket_price) > 0 && preco < parseFloat(v.min_basket_price)) return null;
  const teto = parseFloat(v.max_price) > 0 ? parseFloat(v.max_price) : Infinity;
  if (v.reward_type === 1) return Math.min(preco, parseFloat(v.discount_amount) || 0);
  if (v.reward_type === 2 || v.reward_type === 3) return Math.min(preco * (parseFloat(v.percentage) || 0) / 100, teto);
  return null;
}

// ── Oferta relâmpago: regras da Shopee e montagem do envio (puras, testadas) ──
// Regra que vale para um produto: shopee_flash_sale_item_criteria devolve as regras (criteria)
// e a que categoria cada uma vale (pair_ids). Categoria 0 = "All". -1 nos números = sem limite.
function criterioDoItem(r, categoria) {
  const crits = r?.criteria || [], pares = r?.pair_ids || [];
  const porId = id => crits.find(c => c.criteria_id === id) || null;
  const doPar = f => { const p = pares.find(x => (x.category_list || []).some(f)); return p ? porId(p.criteria_id) : null; };
  return (categoria != null && doPar(c => String(c.category_id) === String(categoria))) || doPar(c => c.category_id === 0) || crits[0] || null;
}
const lim = v => v != null && isFinite(v) && v >= 0 ? +v : null; // -1 = sem limite

// Confere uma variação antes de enviar. bloqueios impedem o envio; alertas só avisam.
// x: { orig, atual, preco, estoqueDisp, estoque, margem, margemMin, temCusto }, crit: regra da Shopee (ou null)
function checarModeloFlash(x, crit) {
  const bloqueios = [], alertas = [];
  const preco = x.preco, est = x.estoque;
  if (!(preco > 0)) bloqueios.push('informe o preço da oferta');
  else if (x.orig > 0 && preco >= x.orig) bloqueios.push('precisa ser menor que o preço cheio');
  if (!(est > 0) || !Number.isInteger(est)) bloqueios.push('informe o estoque da oferta (inteiro)');
  else if (x.estoqueDisp != null && est > x.estoqueDisp) bloqueios.push(`maior que o estoque (${x.estoqueDisp})`);
  if (crit) {
    const desc = preco > 0 && x.orig > 0 ? (1 - preco / x.orig) * 100 : null;
    const dMin = lim(crit.min_discount), dMax = lim(crit.max_discount), pMin = lim(crit.min_discount_price), pMax = lim(crit.max_discount_price);
    if (desc != null && dMin != null && dMin > 0 && desc < dMin - 0.001) bloqueios.push(`desconto mínimo da Shopee: ${dMin}%`);
    if (desc != null && dMax != null && dMax > 0 && desc > dMax + 0.001) bloqueios.push(`desconto máximo da Shopee: ${dMax}%`);
    if (preco > 0 && pMin != null && pMin > 0 && preco < pMin) bloqueios.push(`preço mínimo da Shopee: R$ ${pMin}`);
    if (preco > 0 && pMax != null && pMax > 0 && preco > pMax) bloqueios.push(`preço máximo da Shopee: R$ ${pMax}`);
    const eMin = lim(crit.min_promo_stock), eMax = lim(crit.max_promo_stock);
    if (est > 0 && eMin != null && eMin > 0 && est < eMin) bloqueios.push(`estoque mínimo da Shopee: ${eMin}`);
    if (est > 0 && eMax != null && eMax > 0 && est > eMax) bloqueios.push(`estoque máximo da Shopee: ${eMax}`);
  } else alertas.push('regras da Shopee não carregadas: ela confere ao criar');
  if (preco > 0 && x.atual > 0 && preco >= x.atual) alertas.push('não fica mais barato que o preço de hoje');
  if (!x.temCusto) alertas.push('sem custo: margem desconhecida');
  else if (x.margem != null && x.margemMin != null && x.margem < x.margemMin) alertas.push(`abaixo da margem mínima (${x.margemMin}%)`);
  return { bloqueios, alertas };
}

// Itens no formato do shopee_flash_sale_add_items. Produto sem variação vai com item_input_promo_price/item_stock.
// sel: [{ item_id, limite, modelos: [{ model_id, preco, estoque }] }] (só as variações incluídas)
function montarItensFlash(sel) {
  return sel.filter(it => it.modelos.length).map(it => {
    const o = { item_id: Number(it.item_id), purchase_limit: it.limite > 0 ? Math.floor(it.limite) : 0 };
    const sem = it.modelos.length === 1 && !Number(it.modelos[0].model_id);
    if (sem) Object.assign(o, { item_input_promo_price: +(+it.modelos[0].preco).toFixed(2), item_stock: Math.floor(it.modelos[0].estoque) });
    else o.models = it.modelos.map(m => ({ model_id: Number(m.model_id), input_promo_price: +(+m.preco).toFixed(2), stock: Math.floor(m.estoque) }));
    return o;
  });
}

// Recusas da resposta do add_items (o formato varia: failed_items da Shopee ou recusados do Tiops)
function recusasFlash(r) {
  const l = r?.failed_items || r?.recusados || r?.rejected || r?.response?.failed_items || [];
  return (Array.isArray(l) ? l : []).map(x => ({ item_id: String(x.item_id ?? ''), model_id: x.model_id ?? null, motivo: x.err_msg || x.fail_message || x.motivo || x.reason || x.err_code || 'recusado' }));
}

// A ponte às vezes envolve a resposta Shopee em data/response. A Shopee
// também usa HTTP 200 para comunicar uma recusa no próprio corpo.
function respostaShopee(r) {
  const camadas = [r, r?.data, r?.response, r?.data?.response];
  for (const d of camadas) {
    if (!d || !d.error || String(d.error).trim() === '0') continue;
    throw new Error(d.message ? `${d.error}: ${d.message}` : String(d.error));
  }
  return r?.data?.response ?? r?.response ?? r?.data ?? r ?? {};
}
function janelasShopee(d, agora) {
  const lista = Array.isArray(d) ? d : d.time_slot_list ?? d.timeslot_list ?? d.time_slots ?? d.slots;
  if (!Array.isArray(lista)) throw new Error('A resposta não trouxe a lista de janelas.');
  return lista.map(x => ({...x, timeslot_id:x.timeslot_id ?? x.time_slot_id, start_time:Number(x.start_time), end_time:Number(x.end_time)}))
    .filter(x => Number(x.timeslot_id) > 0 && x.start_time > agora && x.end_time > x.start_time)
    .sort((a,b) => a.start_time - b.start_time);
}
function numeroOferta(r) {
  const d = respostaShopee(r);
  return [d.flash_sale_id,r?.data?.flash_sale_id,r?.flash_sale_id].find(x => /^\d+$/.test(String(x ?? '')) && Number(x) > 0) || null;
}

// Resposta não reconhecida não é lista vazia. O catálogo sinaliza promoção de
// qualquer origem; só get_discount confirma que a campanha é da loja e editável.
function listaDescontos(d) {
  const a = Array.isArray(d) ? d : d?.discount_list ?? d?.discounts;
  // Nesta integração, Shopee omite discount_list quando o último resultado é vazio.
  // Só aceita como vazio o envelope terminal sem outro conteúdo, não um erro solto.
  if (a == null && d?.more === false && Object.keys(d).every(k => ['discount_list','discounts','more','total_count'].includes(k)) && (d.total_count == null || Number(d.total_count) === 0)) return [];
  if (!Array.isArray(a)) throw new Error('A Shopee não retornou uma lista de descontos reconhecida.');
  return a;
}
function origensDasPromocoes(d, ids, agora) {
  if (!Array.isArray(d?.success_list)) throw new Error('A Shopee não identificou as promoções dos anúncios.');
  const permitidos = new Set(ids.map(String)), descontos = new Map(), origens = new Map();
  for (const item of d.success_list) {
    const itemId = String(item.item_id ?? '');
    if (!permitidos.has(itemId)) continue;
    if (!origens.has(itemId)) origens.set(itemId, new Set());
    for (const p of (Array.isArray(item.promotion) ? item.promotion : [])) {
      if (!p || !(Number(p.end_time) > agora) || !(Number(p.start_time) > 0)) continue;
      const tipo = String(p.promotion_type || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
      if (!tipo) continue;
      origens.get(itemId).add(tipo);
      const id = String(p.promotion_id ?? '');
      if (/^(discount|discount_promotion|discount_promotions|seller_discount)$/.test(tipo) && /^\d{1,16}$/.test(id) && Number.isSafeInteger(Number(id)) && Number(id) > 0) {
        if (!descontos.has(id)) descontos.set(id, {id:Number(id), ini:Number(p.start_time), fim:Number(p.end_time), status:Number(p.start_time)>agora?'upcoming':'ongoing', alvos:new Set()});
        descontos.get(id).alvos.add(itemId);
      }
    }
  }
  return {descontos,origens};
}

// Faixas de sugestão GLR, não são preços indicados pela Shopee. A margem
// é recalculada no valor proposto: a taxa de tabela pode mudar de faixa.
function opcoesDescontoShopee(modelo, custo, rz, d, minima) {
  const cheio=Number(modelo?.orig), atual=Number(modelo?.atual), alvo=Number(minima);
  if (!(cheio>0 && atual>0 && custo>0) || ![cheio,atual,custo,alvo].every(Number.isFinite) || (modelo?.estoque!=null && Number(modelo.estoque)===0)) return [];
  const base=Math.round(cheio*100), atualC=Math.round(atual*100);
  if (!Number.isSafeInteger(base) || !Number.isSafeInteger(atualC)) return [];
  const lim=Math.max(0,alvo);
  return [5,10,15].flatMap(faixa=>{
    // Arredonda para cima sem ultrapassar o desconto anunciado.
    const centavos=Math.ceil(base*(100-faixa)/100);
    if(centavos<=0 || centavos>=atualC || centavos>=base)return [];
    const preco=centavos/100, r=margemNoPreco(preco,custo,rz,d);
    if(!Number.isFinite(r?.margem)||r.margem+1e-8<lim)return [];
    return [{faixa,centavos,preco,desconto:(1-centavos/base)*100,margem:r.margem,lucro:r.lucro}];
  });
}
const opcaoRecomendadaShopee = opcoes => opcoes.find(x=>x.faixa===10) || opcoes.at(-1) || null;

// O que ainda impede o envio, em palavras (11/12, MR Moveis: o botão ficava apagado sem dizer por quê)
function faltasCria(c, l) {
  const slot = (c.slots || []).find(s => String(s.timeslot_id) === c.slot);
  const faltas = [];
  if (!slot) faltas.push({ onde: 'pmc-janela', txt: c.slotsErro ? 'a Shopee não devolveu as janelas (passo 1)' : c.slots == null ? 'as janelas ainda estão carregando (passo 1)' : !c.slots.length ? 'a Shopee não tem janela nos próximos 7 dias' : 'escolha a janela no passo 1' });
  if (!l.length) faltas.push({ onde: 'pmc-lista', txt: 'adicione ao menos um produto no passo 2' });
  const comErro = l.filter(x => x.e.chk.bloqueios.length);
  if (comErro.length) {
    const x = comErro[0];
    faltas.push({ onde: `pmc-${x.it.id}-${x.m.id}`, txt: `${comErro.length} variação(ões) com ✕: ${String(x.it.nome || x.it.id).slice(0, 40)}${x.m.nome ? ` (${x.m.nome})` : ''}: ${x.e.chk.bloqueios[0]}` });
  }
  return faltas;
}
const calc = { referenciaShopee, faltasCria, opcoesDescontoShopee, opcaoRecomendadaShopee, listaDescontos, origensDasPromocoes, FAIXAS, taxaShopee, margemNoPreco, precoMinimo, custoCupom, criterioDoItem, checarModeloFlash, montarItensFlash, recusasFlash, respostaShopee, janelasShopee, numeroOferta };
if (typeof module !== 'undefined' && module.exports) { module.exports = calc; return; }

// ── Tela ──
const h = t => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const R = v => v == null || !isFinite(v) ? '—' : (+v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const P = v => v == null || !isFinite(v) ? '—' : (+v).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + '%';
const lerJSON = (k, d) => { try { return JSON.parse(localStorage.getItem(k) || '') ?? d; } catch (e) { return d; } };
const dataBR = s => s ? new Date(s * 1000).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' }) : '—';
const foto = img => !img ? '' : /^https?:/.test(img) ? img : `https://down-br.img.susercontent.com/file/${img}`;

const st = {
  contas: [], conta: '', aba: lerJSON('glr_pms_aba', 'anuncio') || 'anuncio', filtro: 'todos', abertos: {},
  carregando: false, progresso: '', erro: null, avisos: [], buscadoEm: null,
  itens: {}, sinais: {}, descontos: [], flash: [], cupons: [], origensPromocoes: {},
  edicao: null, nova: null,
  cria: null, // painel "Criar oferta relâmpago" (null = fechado)
};
let geracao = 0;

async function tentar(fn, n = 3) {
  for (let i = 0; ; i++) {
    try { return await fn(); } catch (e) { if (i >= n - 1 || /404|not.?found/i.test(e.message)) throw e; await new Promise(r => setTimeout(r, 700 * (i + 1))); }
  }
}
const resp = respostaShopee;
const call = (a, p) => tentar(() => MarketplaceAPI.call(a, { shopId: st.conta, ...p })).then(resp);

const margemMin = () => { const v = parseFloat(lerJSON('glr_promo_margem_min', {})[st.conta]); return isNaN(v) ? 15 : v; };
function despesas() {
  const imp = parseFloat(lerJSON('glr_aliquotas', {})[st.conta]) || 0;
  let extraPct = 0, extraFixo = 0;
  for (const l of lerJSON('glr_vendas_linhas', [])) { if (l.tipo === 'pct') extraPct += parseFloat(l.valor) || 0; else extraFixo += parseFloat(l.valor) || 0; }
  return { imp, extraPct, extraFixo };
}
function contextoMargemShopee() {
  const clienteId=GLR.ctx?.clienteDaConta?.('shopee',st.conta)||'';
  const porItem=new Map();
  if(clienteId && window.GLRProductCost){
    const produtos=lerJSON('glr_produtos',[]);
    for(const p of (Array.isArray(produtos)?produtos:[])){
      if(!p||String(p.clienteId)!==String(clienteId))continue;
      for(const a of (p.anuncios||[])){
        if(a.mkt!=='shopee'||String(a.conta)!==String(st.conta))continue;
        const k=String(a.id);
        if(!porItem.has(k))porItem.set(k,[]);
        if(!porItem.get(k).includes(p))porItem.get(k).push(p);
      }
    }
  }
  return {clienteId,porItem,cat:lerJSON('glr_vendas_custo_catalogo',{}),d:despesas(),minima:margemMin()};
}
function custoDe(id, nome, modelo, ctx) {
  const c=ctx||contextoMargemShopee(), cat=c.cat;
  const variacao_id=Number(modelo)>0?String(modelo):'';
  if (window.GLRProductCost) {
    const r = GLRProductCost.resolve({ itens: [{ item_id: String(id), nome, qtd: 1, variacao_id }], catalogo:cat, produtos:c.porItem.get(String(id))||[], clienteId:c.clienteId, mkt:'shopee', contaId:st.conta });
    if (r?.total > 0) return r.total;
  }
  const v = (variacao_id ? parseFloat(cat[id+'#'+variacao_id]) : 0) || parseFloat(cat[nome]) || parseFloat(cat[String(id)]);
  return v > 0 ? v : null;
}
const rzDe = id => referenciaShopee(st.sinais?.[String(id)]);
const nomeDe = (id, alt) => st.itens[String(id)]?.nome || alt || `Anúncio ${id}`;
function avaliar(id, nome, preco, modelo, ctx) {
  const c=ctx||contextoMargemShopee();
  const custo = custoDe(id, nomeDe(id, nome), modelo, c);
  return { custo, ...(margemNoPreco(preco, custo, rzDe(id), c.d) || {}) };
}

// ── Contas Shopee ──
async function carregarContas() {
  let contas = [];
  try { contas = await MarketplaceAPI.listAccounts(); } catch (e) { contas = lerJSON('glr_mc_accounts', []); }
  const nicks = lerJSON('glr_mc_nicknames', {});
  st.contas = (contas || []).filter(c => c.marketplace === 'shopee').map(c => ({ id: String(c.param_to_use?.shopId || c.external_id), nome: nicks[c.external_id] || c.tags?.[0]?.name || c.nickname || c.name || c.external_id }))
    .sort((a, b) => String(a.nome).localeCompare(String(b.nome), 'pt-BR'));
  let atual = st.conta || lerJSON('glr_pms_conta', '') || '';
  if (GLR.ctx?.focarConta) atual = GLR.ctx.focarConta('shopee', st.contas.map(c => c.id), atual);
  if (!st.contas.some(c => c.id === String(atual))) atual = st.contas.length === 1 ? st.contas[0].id : '';
  st.conta = String(atual || '');
  render();
  if (st.conta) carregar();
}

// ── Carga ──
function lerItemDesconto(it) {
  const modelos = Array.isArray(it.model_list) && it.model_list.length
    ? it.model_list.map(m => ({ id:m.model_id, nome:m.model_name, orig:Number(m.model_original_price ?? m.original_price), promo:Number(m.model_promotion_price ?? m.promotion_price), estoque:m.model_promotion_stock ?? null }))
    : [{ id:0, nome:'', orig:Number(it.item_original_price ?? it.original_price), promo:Number(it.item_promotion_price ?? it.promotion_price), estoque:it.item_promotion_stock ?? null }];
  return { id:String(it.item_id), nome:it.item_name, limite:it.purchase_limit ?? null, modelos:modelos.filter(m=>m.promo>0) };
}
const temMaisDescontos = d => d?.more === true || d?.more === 1 || d?.more === 'true';
async function detalheDesconto(buscar, ds, vivo, confirmarId = false) {
  const dados = { ...ds, itens: [] };
  for (let pg=1; pg<=50 && vivo(); pg++) {
    const d = await buscar('shopee_get_discount', {discount_id:ds.id, page_no:pg, page_size:100});
    if (!vivo()) return null;
    if ((confirmarId || d.discount_id != null) && String(d.discount_id ?? '') !== String(ds.id)) {
      throw new Error('Não foi possível confirmar a identidade do desconto.');
    }
    const vazia=d.item_list==null && String(d.discount_id ?? '')===String(ds.id) && [false,0,'false'].includes(d.more) && (d.total_count==null || Number(d.total_count)===0);
    const itens=d.item_list ?? (vazia ? [] : null);
    if (!Array.isArray(itens)) throw new Error('A Shopee não retornou os produtos deste desconto.');
    if (d.discount_name) dados.nome=d.discount_name;
    if (Number(d.start_time)>0) dados.ini=Number(d.start_time);
    if (Number(d.end_time)>0) dados.fim=Number(d.end_time);
    if (d.status) dados.status=d.status;
    dados.itens.push(...itens.map(lerItemDesconto));
    if (!temMaisDescontos(d) && !(Number(d.total_count)>dados.itens.length)) return vivo() ? dados : null;
    if (!itens.length) break;
  }
  if (vivo()) throw new Error('A lista de produtos da campanha está incompleta.');
  return null;
}
async function localizarDescontosNosAnuncios(buscar, vivo, agora, aviso) {
  const comuns = new Set(st.descontos.flatMap(ds=>ds.itens.map(i=>i.id)));
  const ids = Object.values(st.itens).filter(x=>x.promo && !comuns.has(x.id) && idDesconto(x.id)).map(x=>Number(x.id)).slice(0,100);
  if (!ids.length) return;
  const candidatas = new Map(), origens = {};
  for (let i=0; i<ids.length && vivo(); i+=50) {
    try {
      const lote=ids.slice(i,i+50);
      const d = await buscar('shopee_get_item_promotion', {item_id_list:lote});
      if (!vivo()) return;
      const achou = origensDasPromocoes(d,lote,agora);
      for (const [item,tipos] of achou.origens) origens[item]=Array.from(tipos);
      for (const [k,dsc] of achou.descontos) {
        const anterior=candidatas.get(k);
        if (!anterior) candidatas.set(k,dsc);
        else for (const item of dsc.alvos) anterior.alvos.add(item);
      }
    } catch (e) { aviso('Origem das promoções dos anúncios',e); break; }
  }
  if (!vivo()) return;
  st.origensPromocoes=origens;
  // A confirmação vem do desconto da mesma conta, não do preço do catálogo.
  for (const [id,c] of Array.from(candidatas).slice(0,8)) {
    if (!vivo()) return;
    const idx=st.descontos.findIndex(ds=>String(ds.id)===id);
    if (idx>=0 && !st.descontos[idx].erro) continue;
    try {
      const ds=await detalheDesconto(buscar,c,vivo,true);
      if (!ds || !vivo()) return;
      if (ds.fim <= agora || !['ongoing','upcoming'].includes(ds.status) || !ds.itens.some(x=>c.alvos.has(x.id) && x.modelos.length)) continue;
      if (idx<0) st.descontos.push(ds); else st.descontos[idx]=ds;
    } catch (e) { aviso('Confirmação de desconto por anúncio',e); }
  }
}

async function carregar() {
  if (!st.conta) return;
  st.edicao = null; st.nova = null;
  const minha = ++geracao, vivo = () => minha === geracao;
  const conta = st.conta;
  const buscar = (a, p) => call(a, {...p, shopId:conta});
  Object.assign(st, { carregando: true, erro: null, avisos: [], itens: {}, sinais: {}, descontos: [], flash: [], cupons: [], origensPromocoes:{}, abertos: {} });
  const prog = t => { if (vivo()) { st.progresso = t; render(); } };
  const aviso = (o, e) => { if (vivo()) st.avisos.push(`${o}: ${String(e?.message || e).slice(0, 140)}`); };
  render();
  const agora = Date.now() / 1000;
  try {
    // taxa medida nas vendas (agente de Estoque/Margem)
    try {
      const { data } = await _sb.from('glr_sync_estado').select('cursor').eq('marketplace', 'shopee').eq('conta_id', conta).eq('recurso', 'sinais').maybeSingle();
      if (!vivo()) return;
      st.sinais = data?.cursor?.itens || {};
    } catch (e) {}

    await Promise.all([
      // anúncios ativos (preço atual de cada variação)
      (async () => {
        try {
          const ids = [];
          for (let off = 0; off < 20000;) {
            const d = await buscar('shopee_list_items', { item_status: 'NORMAL', offset: off, page_size: 100 });
            if (!vivo()) return;
            (d.item || []).forEach(x => ids.push(Number(x.item_id)));
            if (!d.has_next_page || !(d.item || []).length) break;
            off = d.next_offset || off + 100;
          }
          for (let i = 0; i < ids.length && vivo(); i += 50) {
            prog(`anúncios ${Math.min(i + 50, ids.length)}/${ids.length}…`);
            const d = await buscar('shopee_get_items_batch', { item_id_list: ids.slice(i, i + 50) });
            if (!vivo()) return;
            for (const b of (d.item_list || [])) {
              const pi = b.price_info?.[0] || {};
              const modelos = (Array.isArray(b.models)?b.models:[]).filter(m=>m?.model_status!=='MODEL_DELETED').map(m=>lerModeloDesconto(m||{},b.tier_variation)).filter(m=>m.atual>0);
              const temModelos=[true,1,'true'].includes(b.has_model)||(Array.isArray(b.models)&&b.models.some(m=>m?.model_id&&m.model_status!=='MODEL_DELETED'));
              const atual = modelos.length ? Math.min(...modelos.map(m => m.atual)) : parseFloat(pi.current_price ?? b.price_min);
              const orig = modelos.length ? Math.min(...modelos.map(m => m.orig || m.atual)) : parseFloat(pi.original_price) || atual;
              const precoReduzido = modelos.length ? modelos.some(m=>m.orig > m.atual + .009) : orig > atual + .009;
              const img=b.image?.image_url_list?.[0]||b.image?.image_id_list?.[0]||'';
              st.itens[String(b.item_id)] = { id: String(b.item_id), nome: b.item_name, foto: foto(img), atual, orig, modelos, temModelos, precoReduzido, promo: b.has_promotion === true || (Array.isArray(b.models)&&b.models.some(m => m?.has_promotion === true)) || precoReduzido, estoque: b.stock_info_v2?.summary_info?.total_available_stock ?? null, categoria: b.category_id ?? null };
            }
          }
        } catch (e) { aviso('Anúncios', e); }
      })(),
      // Descontos da loja, separados de campanhas da plataforma.
      (async () => {
        const lista = new Map();
        for (const status of ['ongoing','upcoming']) {
          try {
            for (let pg=1; pg<=20 && vivo(); pg++) {
              const d=await buscar('shopee_get_discount_list',{discount_status:status,page_no:pg,page_size:100});
              if (!vivo()) return;
              for (const x of listaDescontos(d)) if (idDesconto(x?.discount_id) && Number(x.discount_id)>0) lista.set(String(x.discount_id),{id:x.discount_id,nome:x.discount_name,status,ini:x.start_time,fim:x.end_time,itens:[]});
              if (!temMaisDescontos(d)) break;
            }
          } catch (e) { aviso('Descontos '+(status==='ongoing'?'em andamento':'programados'),e); }
        }
        for (const ds of lista.values()) {
          if (!vivo()) return;
          prog(`descontos: ${ds.nome}…`);
          try {
            const detalhe=await detalheDesconto(buscar,ds,vivo);
            if (detalhe && vivo()) st.descontos.push(detalhe);
          } catch(e) {
            if (vivo()) st.descontos.push({...ds,erro:String(e.message || e).slice(0,140)});
          }
        }
      })(),
      // oferta relâmpago: campanhas que ainda não acabaram
      (async () => {
        try {
          const camp = [];
          for (let off = 0; off <= 1000; off += 100) {
            const d = await buscar('shopee_flash_sale_list', { type: 0, offset: off, limit: 100 });
            if (!vivo()) return;
            const l = d.flash_sale_list || [];
            for (const x of l) if (x.end_time > agora && x.status !== 0) camp.push(x);
            // a lista vem da mais nova para a mais antiga: parou de ter campanha viva, acabou
            if (l.length < 100 || !l.some(x => x.end_time > agora)) break;
          }
          camp.sort((a, b) => a.start_time - b.start_time);
          for (const c of camp) {
            if (!vivo()) return;
            prog(`oferta relâmpago de ${dataBR(c.start_time)}…`);
            const f = { id: c.flash_sale_id, ini: c.start_time, fim: c.end_time, status: c.status, ativos: c.enabled_item_count, total: c.item_count, cliques: c.click_count, lembretes: c.remindme_count, itens: [] };
            try {
              const porItem = {};
              for (let off = 0; off < 2000; off += 100) {
                const d = await buscar('shopee_flash_sale_items', { flash_sale_id: c.flash_sale_id, offset: off, limit: 100 });
                if (!vivo()) return;
                for (const i of (d.item_info || [])) porItem[i.item_id] = porItem[i.item_id] || { id: String(i.item_id), nome: i.item_name, foto: foto(i.image), modelos: [] };
                const ms = d.models || d.item_list || [];
                for (const m of ms) {
                  const it = porItem[m.item_id] = porItem[m.item_id] || { id: String(m.item_id), nome: '', modelos: [] };
                  it.modelos.push({ id: m.model_id, nome: m.model_name || '', orig: parseFloat(m.original_price), promo: parseFloat(m.input_promotion_price ?? m.promotion_price_with_tax), estoque: m.campaign_stock ?? null, limite: m.purchase_limit || null, ativo: m.status === 1, recusa: m.reject_reason || '' });
                }
                if (!ms.length || off + 100 >= (d.total_count || 0)) break;
              }
              f.itens = Object.values(porItem);
            } catch (e) { f.erro = String(e.message || e).slice(0, 140); }
            if (vivo()) st.flash.push(f);
          }
        } catch (e) { aviso('Oferta relâmpago', e); }
      })(),
      // cupons em andamento e programados
      (async () => {
        try {
          for (const status of ['ongoing', 'upcoming']) {
            for (let pg = 1; pg <= 20; pg++) {
              const d = await buscar('shopee_get_voucher_list', { status, page_no: pg, page_size: 50 });
              if (!vivo()) return;
              for (const v of (d.voucher_list || [])) st.cupons.push({ ...v, _status: status });
              if (!d.more) break;
            }
          }
        } catch (e) { aviso('Cupons', e); }
      })(),
    ]);
    if (vivo()) await localizarDescontosNosAnuncios(buscar,vivo,agora,aviso);
  } catch (e) { if (vivo()) st.erro = e.message || String(e); }
  if (!vivo()) return;
  st.carregando = false; st.progresso = ''; st.buscadoEm = Date.now();
  render();
}

// ── Montagem das linhas ──
// pior variação de um item numa promoção (a de menor margem)
function linhaPromo(it, c = contextoMargemShopee()) {
  const nome = nomeDe(it.id, it.nome);
  const ms = it.modelos.map(m => ({ ...m, ...avaliar(it.id, nome, m.promo, m.id, c), desc: m.orig > 0 ? (1 - m.promo / m.orig) * 100 : null }));
  const comM = ms.filter(m => m.margem != null);
  const pior = comM.length ? comM.reduce((a, b) => (b.margem < a.margem ? b : a)) : ms[0];
  return { ...it, nome, foto: it.foto || st.itens[it.id]?.foto || '', ms, pior, semCusto: !comM.length };
}
const situacao = (mg, m) => mg == null ? 'semcusto' : mg >= m ? 'bate' : 'abaixo';

function linhasAnuncio() {
  const ctx = contextoMargemShopee(), m = ctx.minima, d = ctx.d;
  const emDesc = new Map();
  for (const ds of st.descontos) if (!ds.erro && idDesconto(ds.id)) {
    for (const i of ds.itens) if (i.modelos.length) {
      const campanhas=emDesc.get(i.id)||[];
      campanhas.push(String(ds.id)); emDesc.set(i.id,campanhas);
    }
  }
  const emFlash = new Set(st.flash.flatMap(x => x.itens.map(i => i.id)));
  return Object.values(st.itens).map(it => {
    const modelo = it.modelos?.find(x=>x.atual===it.atual);
    const a = avaliar(it.id, it.nome, it.atual, modelo?.id, ctx);
    const pMin = precoMinimo(a.custo, rzDe(it.id), d, m);
    const folga = pMin != null && it.atual > 0 ? Math.max(0, (1 - pMin / it.atual) * 100) : null;
    const onde = [emDesc.has(it.id) && 'desconto', emFlash.has(it.id) && 'relâmpago'].filter(Boolean);
    if (!onde.length && it.promo) {
      const tipos = st.origensPromocoes[it.id];
      if (tipos?.some(tipo=>/^(platform_|low_price|deep_discount)/.test(tipo))) onde.push('campanha da Shopee');
      else if (it.precoReduzido) onde.push('preço abaixo do original');
      else if (tipos?.length) onde.push('promoção não editável aqui');
      else if (!tipos) onde.push('promoção não confirmada');
    }
    return { ...it, ...a, pMin, folga, onde, descontos:emDesc.get(it.id)||[], sugestoes:onde.length?[]:sugestoesPorAnuncio(it,ctx), sit: situacao(a.margem, m) };
  });
}

// ── Render ──
function chip(mg, m) {
  const c = mg == null ? 'var(--text-muted)' : mg >= m ? 'var(--green)' : mg >= 0 ? 'var(--yellow)' : 'var(--red)';
  return `<span class="pm-chip" style="--c:${c}">${mg == null ? 'sem custo' : P(mg)}</span>`;
}
function fonteTxt(f,ref) {
  if (!ref) return f==='tabela' ? '<span class="pm-mut">estimativa da tabela 2026</span>' : '';
  const nomes = {comissao:'Comissão',taxaServico:'Serviço',frete:'Frete do vendedor',afiliado:'Afiliado',cupomVendedor:'Cupom do vendedor',imposto:'Tributos e transações',taxaCartao:'Cartão'};
  const origem = f === 'conta' ? 'média da conta' : 'do anúncio';
  const itens = Object.entries(nomes).filter(([k])=>ref.partes[k]).map(([k,n])=>n+' '+R(ref.partes[k]));
  return '<details class="pm-mut"><summary style="cursor:pointer">'+(ref.estimada?'Estimativa':'Concluídos')+' · '+origem+'</summary>'+
    ref.n+' pedido(s) em 30 dias<br>Valores proporcionais ao preço<br>'+itens.join('<br>')+'</details>';
}
const anuncioCel = (id, nome, img) => `<div class="pm-anuncio">${img ? `<img src="${h(img)}" alt="" loading="lazy">` : ''}<div><a href="https://shopee.com.br/product/${h(st.conta)}/${h(id)}" target="_blank" rel="noopener">${h(nome)}</a><div class="pm-mut">${h(id)}</div></div></div>`;
const card = (k, rot, n, sub, cor, ativo) => `<button class="pm-card ${ativo ? 'on' : ''}" style="--c:${cor}" onclick="window._pmsFiltro('${k}')"><span class="pm-rot">${rot}</span><b>${n}</b><span class="pm-sub">${sub}</span></button>`;

function descontoCel(x) {
  return x.desc == null ? '—' : x.desc < 0 ? `<span style="color:var(--red)" title="Preço da promoção acima do preço cheio">+${P(-x.desc)}</span>` : '−' + P(x.desc);
}
function taxaCel(x) {
  return R(x.taxa)+(x.fonte?'<br>'+fonteTxt(x.fonte,x.ref):'');
}
function statusLucroEdicao(x) {
  if(x.lucro==null)return {valor:null,rotulo:'Sem estimativa',cor:'var(--text-muted)'};
  const valor=Math.round(x.lucro*100)/100;
  return {valor,rotulo:valor<0?'Prejuízo':valor>0?'Com lucro':'Empate',cor:valor>0?'var(--green)':valor<0?'var(--red)':'var(--text-muted)'};
}
function lucroCel(x, editando=false) {
  const {valor,rotulo,cor}=statusLucroEdicao(x);
  const texto=valor==null?'—':`<span style="color:${cor}">${R(valor)}</span>`;
  return editando&&valor!=null?texto+`<small class="pm-mut pms-ed-sinal">${rotulo}</small>`:texto;
}
function lucroMovel(x) {
  const {valor,rotulo,cor}=statusLucroEdicao(x);
  return valor==null?'':`<b style="color:${cor}">${R(valor)} · ${rotulo}</b>`;
}
function precoEditavel(ds,item,m,txt,sub) {
  const nome=sub?(m.nome||'Variação '+m.id):item.nome;
  return `<button type="button" class="pms-ed-preco-link" title="Editar desconto na própria linha" aria-label="Editar preço promocional de ${h(nome)}" onclick="window._pmsAbrirEdicao('${h(ds.id)}','${h(item.id)}','${sub?h(m.id):''}')" ${edicaoOcupada()?'disabled':''}><b>${txt}</b> <span aria-hidden="true">✎</span></button>`;
}
function precoTodasEdicao(e,atual) {
  const trava=e.salvando||e.bloqueado;
  return `<div class="pms-ed-todas">
    <small class="pm-mut">Na Shopee: ${atual}</small>
    <label for="pms-ed-valor-todas">Mesmo preço para todas (R$)</label>
    <input id="pms-ed-valor-todas" class="form-input pms-ed-preco" type="text" inputmode="decimal" value="${h(e.precoTodas)}" autocomplete="off" placeholder="0,00" aria-describedby="pms-ed-aviso-todas" aria-invalid="${e.erroTodas?'true':'false'}" oninput="window._pmsCampoPrecoTodasEdicao(this.value)" ${trava?'disabled':''}>
    <button type="button" class="btn btn-secondary btn-sm" title="Preenche os preços para revisar, sem enviar à Shopee" onclick="window._pmsAplicarPrecoTodasEdicao()" ${trava?'disabled':''}>Aplicar a todas</button>
    <small id="pms-ed-aviso-todas" class="${e.erroTodas?'pms-ed-erro':'pm-mut'}" role="status">${h(e.avisoTodas||'')}</small>
  </div>`;
}
function acoesPrecoEdicao(c) {
  const linhas=precosEmEdicao(c), erro=linhas.find(x=>x.erro);
  const mudou=linhas.filter(x=>x.mudou).length, {e}=c;
  if (e.ok) return `<span class="pms-ed-confirmado" role="status">${h(e.msg)}</span>`;
  return `<div class="pms-ed-acoes"><button type="button" class="btn btn-primary btn-sm" id="pms-salvar-desconto" onclick="window._pmsSalvarEdicao()" ${erro||!mudou||e.salvando||e.bloqueado?'disabled':''}>${e.salvando?'Conferindo…':'Revisar preços'}</button>
    <button type="button" class="pm-link" onclick="window._pmsFecharEdicao()" ${e.salvando?'disabled':''}>${e.bloqueado?'Fechar':'Cancelar'}</button></div>
    <span id="pms-ed-contagem" class="pm-mut">${mudou?mudou+' preço(s) alterado(s)':'Nada alterado'}</span>
    ${e.msg?`<span class="pm-mut pms-ed-status" role="status">${h(e.msg)}</span>`:''}`;
}
function tabelaPromoItens(itens, chave, extraCols, desconto) {
  const m = margemMin();
  const c = contextoMargemShopee();
  const edit=desconto?estadoEdicao():null;
  const linhas = itens.filter(i => i.modelos.length).map(i=>linhaPromo(i,c)).sort((a, b) => (a.pior?.margem ?? 999) - (b.pior?.margem ?? 999));
  if (!linhas.length) return '<div class="pm-mut" style="padding:10px">Nenhum produto nesta promoção.</div>';
  return `<div class="pms-promotab" style="overflow-x:auto"><table class="pm-tab"><thead><tr><th>Produto</th><th class="pm-n">Preço cheio</th><th class="pm-n">Preço na promoção</th><th class="pm-n">Desconto</th><th class="pm-n">Taxas e descontos</th><th class="pm-n">Custo</th><th class="pm-n" title="Estimativa com o custo, as taxas e as despesas disponíveis">Lucro</th><th>Margem</th>${extraCols ? '<th>Na campanha</th>' : desconto ? '<th>Ações</th>' : ''}</tr></thead><tbody>
    ${linhas.map(l => {
      const k = `${chave}|${l.id}`, p = l.pior || {}, temVariacao=l.ms.length>1;
      const mesmo=edit?.ds===desconto && edit?.it.id===l.id;
      const editando=mesmo&&!edit.e.ok;
      const aberto=st.abertos[k]||editando;
      const editavel=desconto && !st.carregando && idDesconto(desconto.id) && idDesconto(l.id) && l.ms.every(x=>idDesconto(x.id)) && (!desconto.fim || Number(desconto.fim)>Date.now()/1000);
      const precos = l.ms.map(x => x.promo), pmin = Math.min(...precos), pmax = Math.max(...precos);
      const abaixo = l.ms.filter(x => x.margem != null && x.margem < m).length;
      const linhaM = (x, sub) => {
        const campo=editando&&(sub||!temVariacao), mid=campo?String(x.id):null;
        const px=campo?checarPrecoEdicao(edit,x,c):null;
        const met=px?.erro?{}:px||x;
        const attrs=k=>campo?` id="pms-ed-${k}-${h(mid)}"`:'';
        const txt=!sub&&temVariacao&&pmin!==pmax?`${R(pmin)} a ${R(pmax)}`:R(x.promo);
        const preco=campo?`<input id="pms-ed-preco-${h(mid)}" class="form-input pms-ed-preco" type="text" inputmode="decimal" value="${h(edit.e.valores[mid])}" autocomplete="off" aria-label="Preço na promoção de ${h(sub?(x.nome||'Variação '+mid):(x.nome||l.nome))}" aria-describedby="pms-ed-aviso-${h(mid)}" aria-invalid="${px?.erro?'true':'false'}" oninput="window._pmsPrecoEdicao('${h(mid)}',this.value)" ${edit.e.salvando||edit.e.bloqueado?'disabled':''}>
          <small class="pms-ed-mobile-lucro" id="pms-ed-movel-${h(mid)}">${lucroMovel(met)}</small><small class="pm-mut pms-ed-base">Na Shopee: ${R(x.promo)}</small><small class="pms-ed-erro" id="pms-ed-aviso-${h(mid)}" aria-live="polite">${h(px?.erro||'')}</small>`
          :editando&&!sub&&temVariacao?precoTodasEdicao(edit.e,txt)
          :editavel&&!editando?precoEditavel(desconto,l,x,txt,sub):`<b>${txt}</b>`;
        return `<tr${sub?' class="pm-subl"':desconto?` id="pms-anuncio-${h(desconto.id)}-${h(l.id)}" tabindex="-1"`:''}${campo?' data-pms-inline="true"':''}>
          <td>${sub?`<span class="pm-mut">↳ ${h(x.nome||'variação')}</span>`:`${anuncioCel(l.id,l.nome,l.foto)}${temVariacao?`<button class="pm-link" onclick="window._pmsAbrir('${h(k)}')" ${editando?'disabled':''}>${editando?'Editando':aberto?'esconder':'ver'} ${l.ms.length} variações</button>${abaixo?` <span class="pm-mut" style="color:var(--yellow)">${abaixo} abaixo da margem</span>`:''}` : ''}`}</td>
          <td class="pm-n">${R(x.orig)}</td>
          <td class="pm-n">${preco}</td>
          <td class="pm-n"${attrs('desc')}>${descontoCel(met)}</td>
          <td class="pm-n"${attrs('taxa')}>${taxaCel(met)}</td>
          <td class="pm-n">${x.custo==null?'<span class="pm-mut" style="color:var(--red)">sem custo</span>':R(x.custo)}</td>
          <td class="pm-n"${attrs('lucro')}>${lucroCel(met,campo)}</td>
          <td${attrs('margem')}>${px?.erro?'—':chip(met.margem,m)}${!sub&&temVariacao&&x.margem!=null?`<div class="pm-mut">${editando?'prévia nas variações':'pior variação'}</div>`:''}</td>
          ${extraCols?`<td class="pm-mut">${extraCols(x,sub)}</td>`:''}
          ${desconto?`<td>${!sub&&mesmo?acoesPrecoEdicao(edit):''}</td>`:''}
        </tr>`;
      };
      return linhaM(p,false)+(aberto&&temVariacao?l.ms.map(x=>linhaM(x,true)).join(''):'');
    }).join('')}
  </tbody></table></div>`;
}

// ── Desconto comum novo: separado de ofertas relâmpago e da edição ──
const dataInputDesconto = ms => new Date(ms).toLocaleString('sv-SE',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}).replace(' ','T');
const unixDesconto = s => /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(s) ? Math.floor(Date.parse(s+':00-03:00')/1000) : NaN;
function modelosNovoDesconto(it) {
  return it?.modelos?.length ? it.modelos : it&&!it.temModelos ? [{id:0,nome:'',orig:it.orig,atual:it.atual,estoque:it.estoque}] : [];
}
function campanhasParaIncluir() {
  const agora=Date.now()/1000;
  return st.descontos.filter(d=>!d.erro && idDesconto(d.id) && Number(d.id)>0 && ['ongoing','upcoming'].includes(d.status)
    && String(d.nome||'').trim() && Number(d.ini)>0 && Number(d.fim)>agora && Number(d.fim)>Number(d.ini))
    .sort((a,b)=>a.fim-b.fim);
}
function selectCampanhaDesconto(e,travado) {
  const listas=campanhasParaIncluir();
  const opcoes=listas.map(d=>`<option value="${h(d.id)}" ${String(d.id)===e.campanha?'selected':''}>${h(d.nome)} · ${d.status==='ongoing'?'em andamento':'programada'} · até ${dataBR(d.fim)} · nº ${h(d.id)}</option>`);
  if(e.campanha && !listas.some(d=>String(d.id)===e.campanha)) opcoes.unshift('<option value="" selected>Campanha indisponível. Escolha outra.</option>');
  return `<div class="pmc-glob"><label class="pms-campanha"><span>Campanha de desconto</span>
    <select class="form-input" id="pms-campanha-desconto" onchange="window._pmsSelecionarCampanha(this.value)" ${travado?'disabled':''}>
      <option value="">Criar nova campanha</option>${opcoes.join('')}
    </select></label>${!listas.length?'<span class="pm-mut">Nenhuma campanha comum ativa ou programada confirmada para esta loja.</span>':''}</div>`;
}
function calcNovoDesconto() {
  const e=st.nova, it=e && st.itens[e.item];
  const ds=e?.campanha ? campanhasParaIncluir().find(x=>String(x.id)===e.campanha) : null;
  const ini=e?.campanha?Number(ds?.ini):unixDesconto(e?.inicio), fim=e?.campanha?Number(ds?.fim):unixDesconto(e?.fim);
  const limite=e?.limite==='' ? 0 : (/^\d{1,4}$/.test(e?.limite??'') ? Number(e.limite):NaN);
  const c=contextoMargemShopee(), base=String(it?.nome||'');
  const linhas=(it&&e?.modelos||[]).map(m=>{
    const id=String(m.id), nome=m.nome || (id==='0'?'Produto sem variações':'Variação '+id);
    const cheio=m.orig>0?m.orig:m.atual, ref=Math.round(cheio*100), n=precoDesconto(e.precos[id]), valido=!!(n && ref>0 && n<ref && ref<=100000000);
    const res=valido?avaliar(it.id,base,n/100,m.id,c):{};
    return {m,id,nome,cheio,ref,n,valido,desconto:valido?(1-n/ref)*100:null,lucro:res.lucro,margem:res.margem,custo:res.custo};
  });
  const avisos=[];
  if(!it) avisos.push('Selecione um anúncio na lista.');
  else if(e.carregaModelos) avisos.push('Buscando todas as variações na Shopee…');
  else if(e.erroModelos || !linhas.length) avisos.push('A lista completa de variações não está disponível. Tente carregar de novo.');
  else if(linhas.length>100) avisos.push('A integração não aceita mais de 100 variações em um envio.');
  if(e?.campanha) {
    if(!ds) avisos.push('Esta campanha não está mais disponível. Selecione outra.');
    else if(it && ds.itens.some(x=>x.id===it.id)) avisos.push('Este anúncio já está nesta campanha. Para mudar o preço, use Editar desconto.');
  } else if(!e?.nome.trim()||e.nome.trim().length<2) avisos.push('Informe um nome para a campanha.');
  if(linhas.some(x=>!x.valido)) avisos.push('Informe um preço promocional menor que o preço cheio em todas as linhas.');
  if(!Number.isInteger(limite)) avisos.push('Informe um limite por comprador entre 0 e 9999.');
  if(!e?.campanha && (!(ini>=Math.floor(Date.now()/1000)+3600) || !(fim-ini>=3600) || !(fim-ini<180*86400))) avisos.push('O início deve ser daqui a pelo menos 1 hora. A duração mínima é 1 hora.');
  return {e,ds,it,linhas,ini,fim,limite,avisos};
}
const fotoAnuncioDesconto = (x) => {
  const src=/^https:\/\//i.test(String(x.foto||''))?x.foto:'';
  return `<span class="pms-prod-foto" aria-hidden="true">▧${src?`<img src="${h(src)}" alt="" loading="lazy" onerror="this.remove()">`:''}</span>`;
};
const normalizaBuscaDesconto = v=>String(v||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');
function sugestoesNovoDesconto(e) {
  const q=normalizaBuscaDesconto(e.busca.trim());
  const todos=Object.values(st.itens).filter(i=>idDesconto(i.id) && Number(i.id)>0 && (i.atual>0||i.temModelos) && (!q || normalizaBuscaDesconto(i.nome).includes(q)||i.id.includes(q)));
  if(!todos.length) return '<p class="pm-mut pms-prod-tip">Nenhum anúncio encontrado.</p>';
  return todos.slice(0,60).map(x=>`<button type="button" class="pms-prod-opcao" onclick="window._pmsItemNovoDesconto('${h(x.id)}')" ${x.id===e.item?'aria-current="true"':''}>
    ${fotoAnuncioDesconto(x)}<span><b>${h(x.nome||'Anúncio '+x.id)}</b><small class="pm-mut">${h(x.id)}${x.atual>0?' · '+R(x.atual):''}</small></span></button>`).join('')+
    (todos.length>60?'<p class="pm-mut pms-prod-tip">Mostrando 60 anúncios. Busque pelo nome ou código para filtrar.</p>':'');
}
function htmlProdutoDesconto(v,fixa) {
  const {e,it}=v;
  return `<div class="pms-prod-box">
    ${it?`<div class="pms-prod-escolha">${fotoAnuncioDesconto(it)}<div><b>${h(it.nome||'Anúncio '+it.id)}</b><div class="pm-mut">Anúncio ${h(it.id)}</div></div>
      <button type="button" class="btn btn-secondary btn-sm" onclick="window._pmsAbrirBuscaDesconto()" ${fixa?'disabled':''}>${e.escolhendo?'Fechar busca':'Trocar anúncio'}</button></div>`:''}
    ${e.escolhendo||!it?`<label class="pms-prod-busca">Buscar anúncio <input class="form-input" id="pms-buscar-anuncio" value="${h(e.busca)}" oninput="window._pmsBuscaNovoDesconto(this.value)" ${fixa?'disabled':''} placeholder="Nome ou código" autocomplete="off"></label>
      <div class="pms-prod-lista" id="pms-item-novo-desconto" role="group" aria-label="Anúncios da loja">${fixa?'':sugestoesNovoDesconto(e)}</div>`:''}
  </div>`;
}
const bloqueiaNovo = e=>!e || e.salvando || e.incerto || e.ok;
function textoMetricasDesconto(x) {
  return `<span><small>Desconto</small><b>${x.desconto==null?'—':'−'+P(x.desconto)}</b></span>
    <span><small>Custo</small><b>${x.valido&&x.custo==null?'Sem custo':R(x.custo)}</b></span>
    <span><small>Lucro estimado</small><b style="color:${x.lucro==null?'inherit':x.lucro>=0?'var(--green)':'var(--red)'}">${R(x.lucro)}</b></span>
    <span><small>Margem</small>${chip(x.margem,margemMin())}</span>`;
}
function htmlValoresDesconto(v,travado) {
  const {e,it,linhas}=v;
  if(!it) return '';
  if(e.carregaModelos) return '<p role="status" class="pm-mut">Buscando todas as variações na Shopee…</p>';
  if(e.erroModelos) return '<p role="status">Não consegui carregar todas as variações. <button type="button" class="btn btn-secondary btn-sm" onclick="window._pmsRecargaModelosDesconto()">Tentar de novo</button></p>';
  if(!linhas.length) return '';
  return `<div class="pms-precos">
    <div class="pm-bloco-top"><div><b>${linhas[0].id==='0'?'Preço do anúncio':`Todas as variações · ${linhas.length}`}</b>
      <div class="pm-mut">Sugestões da GLR quando houver margem. Você pode editar cada preço. Lucro e margem antes de Ads.</div></div>
      ${linhas.length>1?`<div class="pms-preco-todas"><label>Mesmo preço para todas (R$) <input class="form-input" id="pms-preco-todas-desconto" type="text" inputmode="decimal" value="${h(e.precoTodas||'')}" oninput="window._pmsPrecoTodasDesconto(this.value)" ${travado?'disabled':''}></label>
        <button type="button" class="btn btn-secondary btn-sm" onclick="window._pmsAplicarPrecoTodas()" ${travado?'disabled':''}>Aplicar a todas</button><small id="pms-aviso-preco-todas" class="pm-mut"></small></div>`:''}</div>
    ${linhas.map(x=>{
      const opcoes=!temDescOuPromocao(it.id)?sugestoesParaModelo(it,x.m):[];
      return `<div class="pms-preco-linha">
        <div class="pms-preco-identidade"><b>${h(x.nome)}</b><small class="pm-mut">Preço cheio: ${R(x.cheio)}</small></div>
        <label>Preço promocional (R$)<input class="form-input" id="pms-preco-novo-desconto${x.id==='0'?'':'-'+h(x.id)}" type="text" inputmode="decimal" aria-label="Preço promocional de ${h(x.nome)}" value="${h(e.precos[x.id]||'')}" placeholder="0,00" oninput="window._pmsPrecoNovoModelo('${h(x.id)}',this.value)" ${travado?'disabled':''}></label>
        <div class="pms-preco-metricas" id="pms-metricas-${h(x.id)}">${textoMetricasDesconto(x)}</div>
        ${!travado&&opcoes.length?`<div class="pms-sug-opcoes" aria-label="Sugestões de ${h(x.nome)}">${opcoes.map(o=>`<button type="button" class="btn btn-secondary btn-sm" onclick="window._pmsAplicarSugestao(${o.faixa},'${h(x.id)}')">−${P(o.desconto)} · ${R(o.preco)}</button>`).join('')}</div>`:''}
      </div>`;
    }).join('')}
  </div>`;
}
function htmlNovoDesconto() {
  const e=st.nova;
  if(!e || e.conta!==st.conta) return '';
  const v=calcNovoDesconto(), travado=bloqueiaNovo(e), fixa=travado||e.retomar;
  return `<div class="card pm-bloco pmc" id="pms-novo-desconto" role="region" aria-label="${e.campanha?'Adicionar anúncio a desconto existente':'Criar desconto comum na Shopee'}">
    <div class="pm-bloco-top"><div><b>${e.campanha?'Adicionar a desconto existente':e.retomar?'Completar desconto':'Criar desconto comum'}</b><div class="pm-mut">Loja: ${h(st.contas.find(x=>x.id===e.conta)?.nome || e.conta)} · horário de Brasília</div></div><button type="button" class="pm-link" onclick="window._pmsFecharNovoDesconto()" ${e.salvando?'disabled':''}>Fechar</button></div>
    ${e.retomar?'':selectCampanhaDesconto(e,travado)}
    ${e.campanha ? (v.ds ? `<p class="pm-mut">Período da campanha: ${dataBR(v.ini)} até ${dataBR(v.fim)}. O nome e as datas não serão alterados.</p>`:'') : `<div class="pmc-glob">
      <label>Nome da campanha <input class="form-input" style="width:min(235px,100%);text-align:left" maxlength="50" value="${h(e.nome)}" oninput="window._pmsCampoNovoDesconto('nome',this.value)" ${fixa?'disabled':''}></label>
      <label>Início <input class="form-input" type="datetime-local" style="width:auto;text-align:left" value="${h(e.inicio)}" onchange="window._pmsCampoNovoDesconto('inicio',this.value)" ${fixa?'disabled':''}></label>
      <label>Fim <input class="form-input" type="datetime-local" style="width:auto;text-align:left" value="${h(e.fim)}" onchange="window._pmsCampoNovoDesconto('fim',this.value)" ${fixa?'disabled':''}></label>
    </div>`}
    ${htmlProdutoDesconto(v,fixa)}
    ${htmlValoresDesconto(v,travado)}
    <div class="pmc-glob"><label>Limite por comprador <input class="form-input" type="text" inputmode="numeric" placeholder="Sem limite" value="${h(e.limite)}" oninput="window._pmsCampoNovoDesconto('limite',this.value)" ${travado?'disabled':''}></label></div>
    <p class="pm-mut" id="pms-valida-novo-desconto" aria-live="polite">${h(v.avisos[0] || '')}</p>
    ${e.msg ? `<p role="status">${h(e.msg)}</p>` : ''}
    <div class="pmc-rodape">${e.exibirCampanha
      ? '<button class="btn btn-primary btn-sm" type="button" onclick="window._pmsMostrarInclusao()">Ver anúncio na campanha</button>'
      : `<button class="btn btn-primary btn-sm" id="pms-enviar-novo-desconto" type="button" onclick="window._pmsEnviarNovoDesconto()" ${travado||v.avisos.length?'disabled':''}>${e.salvando?'Conferindo na Shopee…':e.campanha?'Revisar e adicionar':e.retomar?'Adicionar produto à campanha':'Revisar e criar'}</button><span class="pm-mut">${e.campanha?'Os preços só serão enviados depois da confirmação.':'A Shopee exige início com pelo menos 1 hora de antecedência.'}</span>`}</div>
  </div>`;
}
function lerModeloDesconto(m,tiers=[]) {
  const pi=m.price_info?.[0]||{};
  const atual=Number(pi.current_price),orig=Number(pi.original_price);
  return {id:m.model_id,originalInformado:orig>0,nome:m.model_name || (m.tier_index||[]).map((i,j)=>tiers[j]?.option_list?.[i]?.option).filter(Boolean).join(' / '),atual:atual>0?atual:orig,orig:orig>0?orig:atual,estoque:m.stock_info_v2?.summary_info?.total_available_stock??null};
}
function prepararPrecosDesconto(e,it,modelos,sug) {
  e.modelos=modelos;
  const c=contextoMargemShopee(), podeSugerir=!temDescOuPromocao(it.id);
  for(const m of modelos){
    const mid=String(m.id);
    if(Object.prototype.hasOwnProperty.call(e.precos,mid)) continue;
    const opcoes=podeSugerir?sugestoesParaModelo(it,m,c):[];
    const o=(sug?.modelo===mid && opcoes.find(x=>x.faixa===sug.faixa)) || opcaoRecomendadaShopee(opcoes);
    e.precos[mid]=o?o.preco.toFixed(2).replace('.',','):'';
  }
}
async function carregarModelosDesconto(e,it,sug) {
  const carga=Symbol();e.cargaModelos=carga;e.carregaModelos=true;e.erroModelos=false;render();
  try {
    const d=await call('shopee_get_models',{shopId:e.conta,item_id:Number(it.id)});
    if(e!==st.nova||e.item!==it.id||e.conta!==st.conta||e.cargaModelos!==carga)return;
    const ms=d?.model??d?.models;
    const modelos=Array.isArray(ms)?ms.filter(m=>m?.model_status!=='MODEL_DELETED').map(m=>lerModeloDesconto(m||{},d.tier_variation)):[];
    if((d.item_id!=null&&String(d.item_id)!==it.id)||temMaisDescontos({more:d.more??d.has_next_page})||!modelos.length||modelos.some(m=>!idDesconto(m.id)||Number(m.id)<1)||new Set(modelos.map(m=>Number(m.id))).size!==modelos.length){
      throw new Error('Lista incompleta');
    }
    for (const m of modelos) {
      const catalogo=it.modelos.find(x=>String(x.id)===String(m.id));
      if(catalogo) {
        if(!m.originalInformado && catalogo.originalInformado)m.orig=catalogo.orig;
        if(!(m.atual>0))m.atual=catalogo.atual;
        if(!m.nome)m.nome=catalogo.nome;
        if(m.estoque==null)m.estoque=catalogo.estoque;
      }
    }
    prepararPrecosDesconto(e,it,modelos,sug);
  } catch (_) {
    if(e===st.nova&&e.item===it.id&&e.cargaModelos===carga)e.erroModelos=true;
  } finally {
    if(e===st.nova&&e.item===it.id&&e.cargaModelos===carga){e.carregaModelos=false;render();}
  }
}
function selecionarProdutoDesconto(e,it,sug=null) {
  Object.assign(e,{item:it.id,modelos:[],precos:Object.create(null),precoTodas:'',escolhendo:false,erroModelos:false,carregaModelos:false,busca:'',msg:''});
  if(it.temModelos || it.modelos?.length) return carregarModelosDesconto(e,it,sug);
  prepararPrecosDesconto(e,it,modelosNovoDesconto(it),sug);render();
}
window._pmsNovoDesconto = (item='',sug=null,campanha='') => {
  if(!st.conta||st.carregando||st.nova?.salvando||st.edicao?.salvando) return;
  if(campanha&&!campanhasParaIncluir().some(d=>String(d.id)===campanha))return;
  const ini=Date.now()+90*60000,it=st.itens[item];
  const e=st.nova={conta:st.conta,campanha,item:'',modelos:[],precos:Object.create(null),nome:sug?.nome||'',busca:'',limite:'',inicio:dataInputDesconto(ini),fim:dataInputDesconto(ini+86400000)};
  if(it) void selecionarProdutoDesconto(e,it,sug); else render();
  document.getElementById('pms-novo-desconto')?.scrollIntoView?.({block:'nearest'});
};
window._pmsSelecionarCampanha = id => {
  const e=st.nova;
  if(bloqueiaNovo(e)||e.retomar||id&&!campanhasParaIncluir().some(d=>String(d.id)===id))return;
  Object.assign(e,{campanha:id,msg:''});render();
  document.getElementById('pms-campanha-desconto')?.focus?.();
};
window._pmsFecharNovoDesconto = () => { if(!st.nova?.salvando){st.nova=null;render();} };
window._pmsAbrirBuscaDesconto = () => {
  const e=st.nova;if(bloqueiaNovo(e)||e.retomar)return;
  e.escolhendo=!e.escolhendo;e.busca='';render();
  document.getElementById('pms-buscar-anuncio')?.focus?.();
};
window._pmsBuscaNovoDesconto = s => {
  const e=st.nova;if(bloqueiaNovo(e)||e.retomar)return;
  e.busca=s;
  const el=document.getElementById('pms-item-novo-desconto');
  if(el)el.innerHTML=sugestoesNovoDesconto(e);
};
window._pmsItemNovoDesconto = id => {
  const e=st.nova,it=idDesconto(id)&&st.itens[id];
  if(bloqueiaNovo(e)||e.retomar||!it)return;
  if(e.item===id){e.escolhendo=false;render();return;}
  void selecionarProdutoDesconto(e,it);
};
window._pmsRecargaModelosDesconto = () => {
  const e=st.nova,it=e&&st.itens[e.item];
  if(!bloqueiaNovo(e)&&it&&!e.carregaModelos)void carregarModelosDesconto(e,it);
};
function atualizarPreviaDesconto(mid) {
  const v=calcNovoDesconto();
  if(mid!=null){
    const x=v.linhas.find(l=>l.id===mid), el=document.getElementById('pms-metricas-'+mid);
    if(x&&el)el.innerHTML=textoMetricasDesconto(x);
  }
  const msg=document.getElementById('pms-valida-novo-desconto'), bt=document.getElementById('pms-enviar-novo-desconto');
  if(msg)msg.textContent=v.avisos[0]||'';
  if(bt)bt.disabled=!!v.avisos.length;
}
window._pmsCampoNovoDesconto = (k,s) => {
  const e=st.nova;
  if(k==='preco'){window._pmsPrecoNovoModelo('0',s);return;}
  if(bloqueiaNovo(e)||!['nome','inicio','fim','limite'].includes(k)||(e.retomar||e.campanha)&&k!=='limite')return;
  e[k]=s;atualizarPreviaDesconto();
};
window._pmsPrecoNovoModelo = (id,valor) => {
  const e=st.nova;
  if(bloqueiaNovo(e)||!e.modelos.some(m=>String(m.id)===id))return;
  e.precos[id]=valor;atualizarPreviaDesconto(id);
};
window._pmsPrecoTodasDesconto = valor => {const e=st.nova;if(!bloqueiaNovo(e))e.precoTodas=valor;};
window._pmsAplicarPrecoTodas = () => {
  const v=calcNovoDesconto(),e=v.e;
  if(bloqueiaNovo(e)||v.linhas.length<2)return;
  const n=precoDesconto(e.precoTodas), aviso=document.getElementById('pms-aviso-preco-todas');
  if(!n||v.linhas.some(x=>!(x.ref>n))){
    if(aviso)aviso.textContent='O valor precisa ser menor que o preço cheio de todas as variações.';
    return;
  }
  const valor=(n/100).toFixed(2).replace('.',',');
  for(const x of v.linhas)e.precos[x.id]=valor;
  render();
};
window._pmsMostrarInclusao = () => {
  const e=st.nova;
  if(!e?.ok || !e.exibirCampanha || e.conta!==st.conta) return;
  st.abertos['d'+e.campanha+'|'+e.item]=true;
  st.nova=null;
  window._pmsAba('desc');
  const linha=document.getElementById('pms-anuncio-'+e.campanha+'-'+e.item);
  linha?.scrollIntoView?.({block:'nearest'});
  linha?.focus?.({preventScroll:true});
};
window._pmsEnviarNovoDesconto = async () => {
  const v=calcNovoDesconto(), e=v.e;
  if (!e||e.salvando||e.incerto||e.ok||v.avisos.length||e.conta!==st.conta||st.edicao?.salvando||st.carregando||!['anuncio','desc'].includes(st.aba)) return;
  const g=geracao, loja=st.contas.find(x=>x.id===e.conta)?.nome||e.conta;
  e.salvando=true;render();
  const nome=v.ds?String(v.ds.nome).trim():e.nome.trim(), campanha=v.ds?.id||e.retomar;
  const usouAbaixo=v.linhas.some(x=>x.margem!=null&&x.margem<margemMin());
  const semMargem=v.linhas.some(x=>x.margem==null);
  const resumo=v.linhas.map(x=>`${x.nome}: ${R(x.cheio)} → ${R(x.n/100)} (−${P(x.desconto)}) · lucro ${R(x.lucro)} · margem ${P(x.margem)}`).join('\n');
  const avisos=(usouAbaixo?'\nHá preços abaixo da margem mínima.':'')+(semMargem?'\nHá preços sem margem calculada. Confira os custos.':'');
  const msg=`Loja: ${loja} (${e.conta})\nCampanha: ${nome}${campanha?' · nº '+campanha:''}\nProduto: ${v.it.nome || v.it.id}\nPeríodo: ${dataBR(v.ini)} até ${dataBR(v.fim)} (Brasília)\nLimite por comprador: ${v.limite||'sem limite'}\nPreços e estimativas antes de Ads:\n${resumo}${avisos}`;
  try {
    if(!(await GLR.confirmar(msg,{titulo:campanha?'Adicionar o produto ao desconto?':'Criar desconto comum na Shopee?',ok:campanha?'Adicionar na Shopee':'Criar na Shopee',perigo:true})))return;
    if(g!==geracao||e!==st.nova||e.conta!==st.conta||!['anuncio','desc'].includes(st.aba))return;
    const modelos=v.linhas.map(x=>({model_id:x.id,preco_centavos:x.n,preco_cheio_centavos:x.ref}));
    const precos=modelos[0].model_id==='0'?modelos[0]:{modelos};
    const params={shopId:e.conta,item_id:e.item,...precos,nome,ini:v.ini,fim:v.fim,limite:v.limite,confirmado:true};
    const r=v.ds
      ? await MarketplaceAPI._call('glr_shopee_adicionar_desconto',{...params,discount_id:String(v.ds.id)})
      : await MarketplaceAPI._call('glr_shopee_criar_desconto',{...params,retomar_id:e.retomar||null});
    if(e!==st.nova||g!==geracao)return;
    if(r?.ok===true&&idDesconto(r.discount_id)){
      e.ok=true;
      if(v.ds && String(r.discount_id)===String(v.ds.id) && String(r.item?.item_id)===String(e.item)){
        const confirmado=lerItemDesconto(r.item);
        if(confirmado.modelos.length && confirmado.modelos.length===v.linhas.length){
          confirmado.nome=confirmado.nome||v.it.nome;
          for(const m of confirmado.modelos) if(!m.nome && Number(m.id)>0) m.nome=v.linhas.find(x=>x.id===String(m.id))?.nome||'';
          v.ds.itens=[...v.ds.itens.filter(x=>x.id!==confirmado.id),confirmado];
          e.exibirCampanha=true;
        }
      }
      e.msg=v.ds
        ? (r.ja_incluso?'O anúncio já estava com estes preços na campanha nº ':'Anúncio adicionado ao desconto nº ')+r.discount_id+' e confirmado na Shopee.'
          +(v.ini>Date.now()/1000?' O preço entra em vigor no início da campanha.':'')
          +(e.exibirCampanha?'':' Atualize a lista para ver o resultado.')
        : 'Desconto nº '+r.discount_id+' confirmado na Shopee. Veja a campanha em Descontos depois de atualizar.';
      GLR.avisar?.(e.msg,'sucesso');
    } else {
      e.retomar=idDesconto(r?.retomar_id)?String(r.retomar_id):null;
      e.incerto=!!r?.incerto||(!e.retomar&&!r?.recusado);
      e.msg=r?.mensagem||'A Shopee não confirmou o desconto. Atualize antes de enviar novamente.';
    }
  } catch(err){
    if(e===st.nova){
      const m=String(err?.message||'Falha ao enviar o desconto.');
      const rede=/HTTP (502|503|504)|timeout|failed to fetch|network|connection|load failed/i.test(m);
      e.incerto=rede;e.msg=m+(rede?' Confira a lista de descontos antes de novo envio.':'');
    }
  } finally {e.salvando=false;if(e===st.nova)render();}
};
function sugestoesParaModelo(it,m,ctx) {
  if(!it || !m || st.carregando || !idDesconto(it.id) || !idDesconto(m.id) || m.estoque===0)return [];
  const c=ctx||contextoMargemShopee();
  return opcoesDescontoShopee(m,custoDe(it.id,it.nome,m.id,c),rzDe(it.id),c.d,c.minima);
}
function sugestoesPorAnuncio(it,ctx) {
  return modelosNovoDesconto(it).map(m=>{
    const opcoes=sugestoesParaModelo(it,m,ctx);
    return {m,opcoes,principal:opcaoRecomendadaShopee(opcoes)};
  }).filter(x=>x.principal)
    .sort((a,b)=>(b.principal.faixa===10)-(a.principal.faixa===10) || b.principal.margem-a.principal.margem || String(a.m.id).localeCompare(String(b.m.id)));
}
const temDescOuPromocao = id => st.descontos.some(d=>d.itens.some(i=>i.id===id)) || st.flash.some(f=>f.itens.some(i=>i.id===id)) || (st.itens[id]?.promo && (st.itens[id].precoReduzido || !st.origensPromocoes[id] || st.origensPromocoes[id].length));
window._pmsAplicarSugestao = (faixa,mid) => {
  const v=calcNovoDesconto(),e=v.e;
  if(bloqueiaNovo(e)||!v.it||temDescOuPromocao(v.it.id))return;
  const m=v.linhas.find(x=>x.id===String(mid??v.linhas[0]?.id));
  const x=m&&sugestoesParaModelo(v.it,m.m).find(o=>o.faixa===faixa);
  if(!x)return;
  const campo=document.getElementById('pms-preco-novo-desconto'+(m.id==='0'?'':'-'+m.id)), valor=x.preco.toFixed(2).replace('.',',');
  if(campo)campo.value=valor;
  window._pmsPrecoNovoModelo(m.id,valor);
};
function celulaSugestaoShopee(x) {
  const s=x.sugestoes[0], o=s?.principal;
  if(!o)return x.onde.length ? '<span class="pm-mut">Já em promoção ou a confirmar</span>' : '<span class="pm-mut">Sem sugestão dentro da margem</span>';
  return `<div class="pms-sug-cel"><b>${R(o.preco)}</b> <span class="pm-tag" style="--c:var(--green)">−${P(o.desconto)}</span>
    ${s.m.nome?`<div class="pm-mut">${h(s.m.nome)}</div>`:''}
    <div class="pm-mut">${P(o.margem)} de margem antes de Ads</div>
    <button type="button" class="btn btn-primary btn-sm" onclick="window._pmsUsarSugestao('${h(x.id)}','${h(s.m.id)}',${o.faixa})" ${st.nova?.salvando||st.edicao?.salvando?'disabled':''}>Usar sugestão</button></div>`;
}
window._pmsUsarSugestao = (item,modelo,faixa) => {
  if(!st.conta || st.carregando || st.nova?.salvando || st.edicao?.salvando || !idDesconto(item) || !idDesconto(modelo) || temDescOuPromocao(item))return;
  const it=st.itens[item], m=modelosNovoDesconto(it).find(x=>String(x.id)===modelo);
  const sug=sugestoesParaModelo(it,m).find(x=>x.faixa===faixa);
  if(!sug)return;
  window._pmsNovoDesconto(item,{modelo,faixa,nome:('Desconto '+(it.nome||it.id)).slice(0,50)});
};

const botaoNovoDesconto=(item='')=>`<button class="btn btn-primary btn-sm" type="button" onclick="window._pmsNovoDesconto('${h(item)}')" ${st.carregando||st.nova?.salvando||st.edicao?.salvando?'disabled':''}>+ Criar desconto</button>`;

function htmlAnuncio() {
  const m = margemMin(), todas = linhasAnuncio();
  const F = { todos: todas, promo: todas.filter(x => x.onde.length), folga: todas.filter(x => x.sugestoes.length), abaixo: todas.filter(x => x.sit === 'abaixo'), semcusto: todas.filter(x => x.sit === 'semcusto') };
  const lista = (F[st.filtro] || todas).slice().sort((a, b) => Number(!!b.sugestoes.length)-Number(!!a.sugestoes.length) || (b.folga ?? -1) - (a.folga ?? -1));
  if (!todas.length) return `<div class="card pm-vazio">${st.carregando ? '⏳ Buscando os anúncios…' : 'Nenhum anúncio ativo encontrado nesta loja.'}</div>`;
  return `
    ${htmlNovoDesconto()}
    <div class="pm-cards">
      ${card('todos', 'Anúncios ativos', todas.length, 'margem no preço de hoje', 'var(--accent)', st.filtro === 'todos')}
      ${card('promo', 'Em promoção', F.promo.length, 'desconto ou relâmpago', 'var(--text-muted)', st.filtro === 'promo')}
      ${card('folga', 'Com sugestão', F.folga.length, `preço novo mantendo margem de ${P(Math.max(0,m))}`, 'var(--green)', st.filtro === 'folga')}
      ${card('abaixo', 'Abaixo da margem', F.abaixo.length, `menos de ${P(m)} já no preço de hoje`, 'var(--yellow)', st.filtro === 'abaixo')}
      ${card('semcusto', 'Sem custo', F.semcusto.length, 'cadastre em Produtos para ver a margem', 'var(--red)', st.filtro === 'semcusto')}
    </div>
    <div class="pm-mut" style="margin-bottom:8px">${lista.length} anúncio(s) · sugestões da GLR primeiro · preço de hoje = variação mais barata. O preço sugerido é uma simulação, não uma campanha da Shopee.</div>
    <div class="card" style="padding:0;overflow-x:auto"><table class="pm-tab"><thead><tr><th>Anúncio</th><th class="pm-n">Preço hoje</th><th>Sugestão GLR</th><th class="pm-n">Taxas e descontos</th><th class="pm-n">Custo</th><th class="pm-n">Lucro</th><th>Margem hoje</th><th>Promoção</th><th class="pm-n" title="Maior desconto sobre o preço de hoje que ainda deixa a margem mínima">Desconto máximo na margem</th></tr></thead><tbody>
      ${lista.slice(0, 300).map(x => `<tr>
        <td>${anuncioCel(x.id, x.nome, x.foto)}</td>
        <td class="pm-n"><b>${R(x.atual)}</b>${x.orig > x.atual + 0.01 ? `<div class="pm-mut"><s>${R(x.orig)}</s></div>` : ''}</td>
        <td>${celulaSugestaoShopee(x)}</td>
        <td class="pm-n">${taxaCel(x)}</td>
        <td class="pm-n">${x.custo == null ? '<span class="pm-mut" style="color:var(--red)">sem custo</span>' : R(x.custo)}</td>
        <td class="pm-n">${x.lucro == null ? '—' : `<span style="color:${x.lucro >= 0 ? 'var(--green)' : 'var(--red)'}">${R(x.lucro)}</span>`}</td>
        <td>${chip(x.margem, m)}</td>
        <td>${x.onde.length ? x.onde.map(o => `<span class="pm-tag">${h(o)}</span>`).join(' ') : '<span class="pm-mut">nenhuma</span>'}${x.descontos.length === 1 && !st.carregando && idDesconto(x.id) ? `<div><button class="pm-link" type="button" onclick="window._pmsEditarPorAnuncio('${h(x.descontos[0])}','${h(x.id)}')">Editar desconto</button></div>` : ''}${!x.onde.length && idDesconto(x.id) && !st.carregando ? `<div style="margin-top:5px">${botaoNovoDesconto(x.id)}</div>` : ''}</td>
        <td class="pm-n">${x.custo == null ? '—' : x.pMin == null ? '<span class="pm-mut">nenhum preço fecha</span>' : x.folga < 0.5 ? '<span style="color:var(--yellow)">sem folga</span>' : `<b style="color:var(--green)">até −${P(Math.floor(x.folga))}</b><div class="pm-mut">piso ${R(x.pMin)}</div>`}</td>
      </tr>`).join('')}
    </tbody></table>${lista.length > 300 ? `<div class="pm-mut" style="padding:10px">Mostrando 300 de ${lista.length}. Use os filtros acima.</div>` : ''}</div>`;
}

// ── Editar preço de um item no desconto escolhido (só equipe) ──
const idDesconto = v => /^\d{1,16}$/.test(String(v ?? '')) && Number.isSafeInteger(Number(v));
function precoDesconto(v) {
  const s = String(v ?? '').trim();
  if (!/^\d{1,7}(?:[,.]\d{1,2})?$/.test(s)) return null;
  const n = Math.round(Number(s.replace(',', '.')) * 100);
  return n > 0 && n <= 100000000 ? n : null;
}
// ── Editar preços no próprio campo da tabela de descontos ──
function estadoEdicao() {
  const e=st.edicao;
  if(!e||e.conta!==st.conta)return null;
  const ds=st.descontos.find(x=>String(x.id)===e.desconto);
  const it=ds?.itens.find(x=>x.id===e.item);
  return ds&&it?{e,ds,it}:null;
}
function edicaoOcupada() {
  const c=estadoEdicao();
  return st.nova?.salvando||c?.e.salvando||!!(c&&!c.e.ok&&(c.e.bloqueado||c.it.modelos.some(m=>c.e.valores[String(m.id)]!==precoDigitavel(m.promo))));
}
const precoDigitavel=x=>Number(x).toFixed(2).replace('.',',');
function checarPrecoEdicao(c,m,ctx) {
  const mid=String(m.id), n=precoDesconto(c.e.valores[mid]), atual=Math.round(m.promo*100);
  const brutoAlterado=c.e.valores[mid]!==precoDigitavel(m.promo);
  if(!n)return {m,mid,erro:'Preço inválido.'};
  if(brutoAlterado&&(!(m.orig>0)||n>=Math.round(m.orig*100)))return {m,mid,erro:'Use um valor abaixo do preço cheio.'};
  const a=avaliar(c.it.id,c.it.nome,n/100,m.id,ctx);
  return {...a,m,mid,n,atual,mudou:n!==atual,desc:m.orig>0?(1-n/Math.round(m.orig*100))*100:null};
}
function precosEmEdicao(c) {
  const ctx=contextoMargemShopee();
  return c.it.modelos.map(m=>checarPrecoEdicao(c,m,ctx));
}
window._pmsAbrirEdicao = (desconto,item,modelo='') => {
  if(st.carregando||edicaoOcupada())return;
  const ds=st.descontos.find(x=>String(x.id)===desconto);
  const it=ds?.itens.find(x=>x.id===item), modelos=it?.modelos;
  if(!modelos?.length||ds.erro||!idDesconto(desconto)||!idDesconto(item)||modelos.some(m=>!idDesconto(m.id))||ds.fim>0&&ds.fim<=Date.now()/1000)return;
  const valores=Object.fromEntries(modelos.map(m=>[String(m.id),precoDigitavel(m.promo)]));
  const iguais=new Set(Object.values(valores)).size===1;
  const clicado=modelos.some(m=>String(m.id)===modelo);
  st.edicao={conta:st.conta,desconto,item,valores,precoTodas:clicado?valores[modelo]:iguais?valores[String(modelos[0].id)]:'',precoTodasManual:false};
  if(modelos.length>1)st.abertos['d'+desconto+'|'+item]=true;
  render();
  document.getElementById('pms-ed-preco-'+(clicado?modelo:modelos[0].id))?.focus?.();
};
window._pmsEditarPorAnuncio = (desconto,item) => {
  if(st.carregando||edicaoOcupada())return;
  window._pmsAba('desc');
  window._pmsAbrirEdicao(desconto,item);
};
window._pmsFecharEdicao = () => {if(!st.edicao?.salvando){st.edicao=null;render();}};
function atualizarLinhasEdicao(c,mid=null,preencher=false) {
  const ls=precosEmEdicao(c);
  for(const v of ls){
    if(mid!=null&&v.mid!==mid)continue;
    const met=v.erro?{}:v, dom=k=>document.getElementById('pms-ed-'+k+'-'+v.mid);
    const avisos=dom('aviso'),campo=dom('preco');
    if(avisos)avisos.textContent=v.erro||'';
    if(campo&&preencher)campo.value=c.e.valores[v.mid];
    campo?.setAttribute?.('aria-invalid',v.erro?'true':'false');
    for(const [k,html] of [['desc',descontoCel(met)],['taxa',taxaCel(met)],['lucro',lucroCel(met,true)],['movel',lucroMovel(met)],['margem',v.erro?'—':chip(v.margem,margemMin())]]){
      const el=dom(k);if(el)el.innerHTML=html;
    }
  }
  const mudou=ls.filter(x=>x.mudou).length;
  const btn=document.getElementById('pms-salvar-desconto'),contagem=document.getElementById('pms-ed-contagem');
  if(btn)btn.disabled=!mudou||ls.some(x=>x.erro);
  if(contagem)contagem.textContent=mudou?mudou+' preço(s) alterado(s)':'Nada alterado';
  const ocupado=edicaoOcupada();
  for(const outro of document.querySelectorAll?.('#pm-shopee .pms-ed-preco-link')||[]){
    outro.disabled=ocupado;
    outro.title=ocupado?'Revise ou cancele os preços em edição antes de abrir outro anúncio.':'Editar desconto na própria linha';
  }
  return mudou;
}
function mostrarPrecoTodasEdicao(e,txt='',erro=false) {
  Object.assign(e,{avisoTodas:txt,erroTodas:erro});
  const aviso=document.getElementById('pms-ed-aviso-todas');
  if(aviso){aviso.textContent=txt;aviso.className=erro?'pms-ed-erro':'pm-mut';}
  document.getElementById('pms-ed-valor-todas')?.setAttribute?.('aria-invalid',erro?'true':'false');
}
const edicaoTemLote = c => c?.it.modelos.length>1&&!c.e.salvando&&!c.e.bloqueado&&!c.e.ok&&st.aba==='desc';
window._pmsPrecoEdicao = (mid,valor) => {
  const c=estadoEdicao(), m=c?.it.modelos.find(x=>String(x.id)===mid);
  if(!m||c.e.salvando||c.e.bloqueado||c.e.ok)return;
  c.e.valores[mid]=valor;
  if(edicaoTemLote(c)) {
    if(!c.e.precoTodasManual){
      c.e.precoTodas=valor;
      const campo=document.getElementById('pms-ed-valor-todas');
      if(campo)campo.value=valor;
    }
    mostrarPrecoTodasEdicao(c.e);
  }
  atualizarLinhasEdicao(c,mid);
};
window._pmsCampoPrecoTodasEdicao = valor => {
  const c=estadoEdicao();if(!edicaoTemLote(c))return;
  c.e.precoTodas=valor;c.e.precoTodasManual=true;
  mostrarPrecoTodasEdicao(c.e);
};
window._pmsAplicarPrecoTodasEdicao = () => {
  const c=estadoEdicao();if(!edicaoTemLote(c))return;
  const {e,it}=c,n=precoDesconto(e.precoTodas);
  if(!n){mostrarPrecoTodasEdicao(e,'Informe um preço válido.',true);return;}
  const menor=Math.min(...it.modelos.map(m=>Math.round(m.orig*100)));
  if(!Number.isSafeInteger(menor)||menor<=0){mostrarPrecoTodasEdicao(e,'Preço cheio indisponível em uma variação. Atualize a campanha.',true);return;}
  if(n>=menor){mostrarPrecoTodasEdicao(e,'Use um valor abaixo de '+R(menor/100)+', o menor preço cheio.',true);return;}
  const valor=precoDigitavel(n/100);
  e.precoTodas=valor;
  const campo=document.getElementById('pms-ed-valor-todas');
  if(campo)campo.value=valor;
  for(const m of it.modelos)e.valores[String(m.id)]=valor;
  const mudou=atualizarLinhasEdicao(c,null,true);
  mostrarPrecoTodasEdicao(e,mudou?'Preço preenchido. Revise para salvar.':'As variações já têm esse preço.');
};
window._pmsSalvarEdicao = async () => {
  const c=estadoEdicao();
  if(!c||c.e.salvando||c.e.bloqueado||c.e.ok||st.carregando||st.aba!=='desc')return;
  const {e,ds,it}=c, g=geracao;
  const todos=precosEmEdicao(c),alterados=todos.filter(x=>x.mudou);
  if(!alterados.length||todos.some(x=>x.erro))return;
  const loja=st.contas.find(x=>x.id===e.conta)?.nome||e.conta;
  const valores=alterados.map(v=>`${v.m.nome||'Preço promocional'}: ${R(v.atual/100)} → ${R(v.n/100)} · lucro estimado antes de Ads ${R(v.lucro)} · margem ${P(v.margem)}`).join('\n');
  const aviso=alterados.some(v=>v.margem==null)?'\nHá preços sem margem estimada. Confira o custo.':'';
  const avisoMargem=alterados.some(v=>v.margem!=null&&v.margem<margemMin())?'\nHá preços abaixo da margem mínima.':'';
  e.salvando=true;render();
  try {
    const texto=`Loja: ${loja} (${e.conta})\nDesconto: ${ds.nome||ds.id}\nProduto: ${nomeDe(it.id,it.nome)} (${it.id})\n${valores}${aviso}${avisoMargem}`;
    if(!(await GLR.confirmar(texto,{titulo:'Alterar preços na Shopee?',perigo:true,ok:'Salvar na Shopee'})))return;
    if(g!==geracao||estadoEdicao()?.e!==e||st.aba!=='desc')return;
    const precos=alterados.map(v=>({model_id:v.mid,preco_atual_centavos:v.atual,preco_novo_centavos:v.n}));
    const um=precos.length===1;
    const r=await MarketplaceAPI._call('glr_shopee_editar_desconto',{shopId:e.conta,discount_id:e.desconto,item_id:e.item,confirmado:true,...(um?precos[0]:{precos})});
    if(g!==geracao||estadoEdicao()?.e!==e)return;
    const verificados=Array.isArray(r?.precos)?new Map(r.precos.map(x=>[String(x.model_id),x.preco_centavos])):null;
    if(!r?.ok||!(um?r.preco_centavos===alterados[0].n:alterados.every(x=>verificados?.get(x.mid)===x.n))){
      e.bloqueado=true;
      e.msg=r?.mensagem||'Preços não confirmados. Atualize os descontos antes de tentar novamente.';
      return;
    }
    for(const v of alterados)v.m.promo=v.n/100;
    e.ok=true;e.msg=um?'Preço promocional atualizado e confirmado na Shopee.':'Preços promocionais atualizados e confirmados na Shopee.';
    GLR.avisar?.(e.msg,'sucesso');
  } catch(err){
    if(estadoEdicao()?.e!==e)return;
    e.bloqueado=true;
    e.msg=String(err?.message||'A Shopee não confirmou a alteração.')+' Clique em Atualizar para consultar o estado atual.';
  } finally {e.salvando=false;if(estadoEdicao()?.e===e)render();}
};

function htmlDescontos() {
  const criar = `<div style="display:flex;justify-content:flex-end;margin-bottom:10px">${botaoNovoDesconto()}</div>${htmlNovoDesconto()}`;
  if (!st.descontos.length) return criar+`<div class="card pm-vazio">${st.carregando ? '⏳ Buscando os descontos…' : '<b>Nenhum desconto da loja confirmado para edição.</b><p>A Shopee não listou descontos comuns ativos ou programados para editar nesta loja. O preço do anúncio, por si só, não confirma que ele está em um desconto da loja.</p>'}</div>`;
  const m = margemMin(), custos = contextoMargemShopee();
  return criar+`<div class="pm-mut pms-ed-dica">Clique no preço da promoção para editar na tabela. Lucro e margem são estimativas antes de Ads.</div>`+st.descontos.map(ds => {
    const podeIncluir=!st.carregando && campanhasParaIncluir().includes(ds);
    const abaixo = ds.itens.map(i=>linhaPromo(i,custos)).filter(l => l.ms.some(x => x.margem != null && x.margem < m)).length;
    return `<div class="card pm-bloco">
      <div class="pm-bloco-top"><div><b>${h(ds.nome || 'Desconto')}</b> <span class="pm-tag" style="--c:${ds.status === 'ongoing' ? 'var(--green)' : 'var(--accent)'}">${ds.status === 'ongoing' ? 'em andamento' : 'programado'}</span></div>
      <span class="pm-mut">${dataBR(ds.ini)} até ${dataBR(ds.fim)} · ${ds.itens.length} produto(s)${abaixo ? ` · <b style="color:var(--yellow)">${abaixo} com variação abaixo de ${P(m)}</b>` : ''}</span></div>
      ${ds.erro ? `<div class="pm-mut" style="color:var(--red)">Não consegui ler os produtos: ${h(ds.erro)}</div>` : tabelaPromoItens(ds.itens, 'd' + ds.id, null, ds)}
      ${podeIncluir ? `<button type="button" class="btn btn-secondary btn-sm" style="margin-top:8px" onclick="window._pmsNovoDesconto('',null,'${h(ds.id)}')" ${st.nova?.salvando||st.edicao?.salvando?'disabled':''}>Adicionar anúncio</button>` : ''}
    </div>`;
  }).join('');
}

function htmlFlash() {
  if (!st.flash.length) return htmlCria() + `<div class="card pm-vazio">${st.carregando ? '⏳ Buscando as ofertas relâmpago…' : 'Nenhuma oferta relâmpago da loja em andamento ou programada.'}</div>`;
  const agora = Date.now() / 1000;
  return htmlCria() + st.flash.map(f => {
    const rodando = f.ini <= agora && f.fim > agora;
    return `<div class="card pm-bloco">
      <div class="pm-bloco-top"><div><b>Oferta relâmpago ${dataBR(f.ini)} até ${dataBR(f.fim)}</b> <span class="pm-tag" style="--c:${rodando ? 'var(--green)' : f.status === 1 ? 'var(--accent)' : 'var(--text-muted)'}">${rodando ? 'no ar agora' : f.status === 1 ? 'programada' : f.status === 2 ? 'desativada' : 'recusada pela Shopee'}</span></div>
      <span class="pm-mut">${f.ativos ?? '—'} de ${f.total ?? '—'} produto(s) ativos${f.cliques != null ? ` · ${f.cliques} clique(s)` : ''}${f.lembretes ? ` · ${f.lembretes} lembrete(s)` : ''}</span></div>
      ${f.erro ? `<div class="pm-mut" style="color:var(--red)">Não consegui ler os produtos: ${h(f.erro)}</div>` : tabelaPromoItens(f.itens, 'f' + f.id, x => `${x.estoque != null ? `${x.estoque} un. reservadas` : ''}${x.limite ? ` · máx. ${x.limite}/cliente` : ''}${x.ativo === false ? ' · <span style="color:var(--yellow)">desativado</span>' : ''}${x.recusa ? ` · <span style="color:var(--red)">${h(x.recusa)}</span>` : ''}`)}
    </div>`;
  }).join('');
}

const TIPO_CUPOM = { 1: 'Valor fixo', 2: 'Porcentagem', 3: 'Moedas de volta' };
function htmlCupons() {
  if (!st.cupons.length) return `<div class="card pm-vazio">${st.carregando ? '⏳ Buscando os cupons…' : 'Nenhum cupom em andamento ou programado.'}</div>`;
  const m = margemMin(), anuncios = linhasAnuncio().filter(x => x.margem != null);
  return `<div class="pm-mut" style="margin-bottom:8px">O cupom sai do que a loja recebe. "Caem abaixo da margem" = anúncios que hoje batem ${P(m)} e deixam de bater se o cliente usar o cupom numa compra de 1 unidade. Cupom de produtos vale só para os produtos escolhidos nele na Shopee; a conta abaixo considera todos.</div>
  <div class="card" style="padding:0;overflow-x:auto"><table class="pm-tab"><thead><tr><th>Cupom</th><th>Tipo</th><th class="pm-n">Desconto</th><th class="pm-n">Compra mínima</th><th class="pm-n">Usos</th><th>Período</th><th>Caem abaixo da margem</th></tr></thead><tbody>
    ${st.cupons.map(v => {
      const desc = v.reward_type === 1 ? R(parseFloat(v.discount_amount)) : `${P(parseFloat(v.percentage))}${parseFloat(v.max_price) > 0 ? `<div class="pm-mut">até ${R(parseFloat(v.max_price))}</div>` : ''}`;
      const caem = anuncios.filter(x => { if (x.margem < m) return false; const c = custoCupom(v, x.atual); return c != null && (x.lucro - c) / x.atual * 100 < m; });
      return `<tr>
        <td><b>${h(v.voucher_name)}</b><div class="pm-mut">${h(v.voucher_code)}${v.voucher_type === 2 ? ' · cupom de produtos' : ' · loja toda'}</div></td>
        <td>${TIPO_CUPOM[v.reward_type] || '—'} <span class="pm-tag" style="--c:${v._status === 'ongoing' ? 'var(--green)' : 'var(--accent)'}">${v._status === 'ongoing' ? 'em andamento' : 'programado'}</span></td>
        <td class="pm-n"><b>${desc}</b></td>
        <td class="pm-n">${parseFloat(v.min_basket_price) > 0 ? R(parseFloat(v.min_basket_price)) : 'sem mínimo'}</td>
        <td class="pm-n">${v.current_usage ?? '—'} / ${v.usage_quantity ?? '—'}</td>
        <td class="pm-mut">${dataBR(v.start_time)} até ${dataBR(v.end_time)}</td>
        <td>${!anuncios.length ? '<span class="pm-mut">cadastre custos para calcular</span>' : caem.length ? `<b style="color:var(--yellow)">${caem.length} anúncio(s)</b><div class="pm-mut">${caem.slice(0, 3).map(x => h(String(x.nome).slice(0, 40))).join('<br>')}${caem.length > 3 ? '<br>…' : ''}</div>` : '<span style="color:var(--green)">nenhum</span>'}</td>
      </tr>`;
    }).join('')}
  </tbody></table></div>`;
}

// ── Criar oferta relâmpago ──
// Fluxo: escolher a janela da Shopee (shopee_flash_sale_time_slots: não existe hora livre) →
// escolher anúncios e variações → preço e estoque da oferta com a margem de cada variação e as
// regras da Shopee (shopee_flash_sale_item_criteria) → confirmar → shopee_flash_sale_create
// (ou a campanha que a loja já tem nessa janela) + shopee_flash_sale_add_items.
// Nada vai para a Shopee sem o "Criar na Shopee" do diálogo de confirmação. Escrita não repete
// sozinha (sem tentar()), para não criar campanha em dobro.
// "1.234,56", "89,90" ou "89.90"
const num = v => { let t = String(v ?? '').trim().replace(/[R$\s]/g, ''); if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.'); const n = parseFloat(t); return isFinite(n) ? n : null; };
const r2 = v => Math.round(v * 100) / 100;
const dataSlot = s => new Date(s * 1000).toLocaleString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' });
const modelosDe = it => it.modelos?.length ? it.modelos : [{ id: 0, nome: '', atual: it.atual, orig: it.orig, estoque: it.estoque }];
const flashNaJanela = slot => slot && st.flash.find(f => f.ini === slot.start_time && f.fim > Date.now() / 1000);

function abrirCria() {
  st.cria = { slots: null, slotsErro: null, slot: '', busca: '', desc: '', limite: '', sel: {}, crit: {}, enviando: false, resultado: null };
  render();
  carregarSlots();
}
async function carregarSlots() {
  const c = st.cria, conta = st.conta; if (!c) return;
  const agora = Math.floor(Date.now() / 1000);
  try {
    const d = await call('shopee_flash_sale_time_slots', { start_time: agora + 60, end_time: agora + 7 * 86400 });
    if (st.cria !== c || st.conta !== conta) return;
    c.slots = janelasShopee(d, agora);
    c.slotsErro = null;
  } catch (e) {
    if (st.cria !== c) return;
    c.slotsErro = /not_meet_shop_criteria|shop criteria/i.test(e.message) ? 'A Shopee não libera oferta relâmpago para esta loja agora (a loja não cumpre os critérios dela, como avaliação, envio ou tempo de loja). Isso se vê na Central do Vendedor.' : `A Shopee não devolveu as janelas: ${String(e.message || e).slice(0, 160)}`;
    c.slots = [];
  }
  render();
}
async function carregarCriterio(id) {
  const c = st.cria; if (!c || c.crit[id] !== undefined) return;
  c.crit[id] = 'carregando';
  try {
    const d = await call('shopee_flash_sale_item_criteria', { item_id_list: [Number(id)] });
    c.crit[id] = criterioDoItem(d, st.itens[id]?.categoria) || null;
  } catch (e) { c.crit[id] = null; }
  if (st.cria === c) render();
}

function estadoModelo(it, m) {
  const c = st.cria, s = c.sel[it.id].modelos[m.id];
  const preco = num(s.preco), estoque = num(s.estoque);
  const a = avaliar(it.id, it.nome, preco > 0 ? preco : null);
  const crit = c.crit[it.id] && c.crit[it.id] !== 'carregando' ? c.crit[it.id] : null;
  const orig = m.orig > 0 ? m.orig : m.atual;
  const chk = checarModeloFlash({ orig, atual: m.atual, preco, estoque, estoqueDisp: m.estoque, margem: a.margem ?? null, margemMin: margemMin(), temCusto: a.custo != null }, crit);
  return { s, preco, estoque, orig, a, chk, desc: preco > 0 && orig > 0 ? (1 - preco / orig) * 100 : null };
}
function selecionados() {
  const out = [];
  for (const id of Object.keys(st.cria.sel)) {
    const it = st.itens[id]; if (!it) continue;
    for (const m of modelosDe(it)) if (st.cria.sel[id].modelos[m.id]?.on) out.push({ it, m, e: estadoModelo(it, m) });
  }
  return out;
}

function celulasCalc(e) {
  const m = margemMin();
  return `<td class="pm-n">${e.desc == null ? '—' : '−' + P(e.desc)}</td>
    <td class="pm-n">${e.preco > 0 ? taxaCel(e.a) : '—'}</td>
    <td class="pm-n">${e.a.custo == null ? '<span class="pm-mut" style="color:var(--red)">sem custo</span>' : R(e.a.custo)}</td>
    <td class="pm-n">${e.a.lucro == null ? '—' : `<span style="color:${e.a.lucro >= 0 ? 'var(--green)' : 'var(--red)'}">${R(e.a.lucro)}</span>`}</td>
    <td>${e.preco > 0 ? chip(e.a.margem ?? null, m) : '—'}</td>
    <td style="min-width:170px">${e.chk.bloqueios.map(b => `<div style="color:var(--red);font-size:11.5px">✕ ${h(b)}</div>`).join('')}${e.chk.alertas.map(b => `<div style="color:var(--yellow);font-size:11.5px">! ${h(b)}</div>`).join('')}${!e.chk.bloqueios.length && !e.chk.alertas.length ? '<span style="color:var(--green);font-size:11.5px">ok</span>' : ''}</td>`;
}
function htmlResumoCria() {
  const c = st.cria, l = selecionados();
  const abaixo = l.filter(x => x.e.a.margem != null && x.e.a.margem < margemMin()).length;
  const faltas = faltasCria(c, l);
  return `<span class="pm-mut" style="flex:1">${l.length} variação(ões) em ${new Set(l.map(x => x.it.id)).size} produto(s)${abaixo ? ` · <b style="color:var(--yellow)">${abaixo} abaixo da margem</b>` : ''}${faltas.length ? `<span style="display:block;margin-top:3px;color:var(--red);font-weight:600">Falta para enviar: ${faltas.map(f => h(f.txt)).join(' · ')}</span>` : ''}</span>
    <button class="btn btn-primary btn-sm" ${c.enviando ? 'disabled' : ''} onclick="window._pmcCriar()">${c.enviando ? 'Enviando…' : 'Revisar e criar na Shopee'}</button>`;
}
function htmlListaBusca() {
  const c = st.cria, q = c.busca.trim().toLowerCase();
  const todos = Object.values(st.itens).filter(it => !c.sel[it.id]);
  const l = (q ? todos.filter(it => String(it.nome).toLowerCase().includes(q) || it.id.includes(q)) : todos).sort((a, b) => String(a.nome).localeCompare(String(b.nome), 'pt-BR')).slice(0, 30);
  if (!Object.keys(st.itens).length) return `<div class="pm-mut" style="padding:8px">${st.carregando ? 'Buscando os anúncios…' : 'Nenhum anúncio ativo nesta loja.'}</div>`;
  if (!l.length) return '<div class="pm-mut" style="padding:8px">Nenhum anúncio com esse nome.</div>';
  return l.map(it => `<div class="pmc-opc">${anuncioCel(it.id, it.nome, it.foto)}<span class="pm-mut pm-n">${R(it.atual)}${it.estoque != null ? ` · ${it.estoque} em estoque` : ''}</span><button class="btn btn-secondary btn-sm" onclick="window._pmcAdd('${h(it.id)}')">Adicionar</button></div>`).join('');
}

function htmlCria() {
  const c = st.cria;
  if (!c) return `<div style="display:flex;justify-content:flex-end;margin-bottom:10px"><button class="btn btn-primary btn-sm" onclick="window._pmcAbrir()">+ Criar oferta relâmpago</button></div>`;
  const slot = (c.slots || []).find(s => String(s.timeslot_id) === c.slot), existente = flashNaJanela(slot);
  const ids = Object.keys(c.sel).filter(id => st.itens[id]);
  return `<div class="card pm-bloco pmc">
    <div class="pm-bloco-top"><b>Criar oferta relâmpago</b><button class="pm-link" onclick="window._pmcFechar()">fechar</button></div>
    ${c.resultado ? `<div class="pmc-res" style="--c:${c.resultado.ok ? 'var(--green)' : 'var(--red)'}">${c.resultado.html}</div>` : ''}
    <div class="pmc-passo" id="pmc-janela"><span class="pmc-n">1</span><div style="flex:1"><b>Janela</b> <span class="pm-mut">A Shopee só aceita oferta relâmpago dentro das janelas dela, nos próximos dias.</span><div style="margin-top:6px">
      ${c.slots == null ? '<span class="pm-mut">⏳ Buscando as janelas na Shopee…</span>' : c.slotsErro ? `<span style="color:var(--red);font-size:12.5px">${h(c.slotsErro)}</span> <button class="btn btn-secondary btn-sm" onclick="window._pmcTentarJanelas()">Tentar novamente</button>` : !c.slots.length ? '<span class="pm-mut">A Shopee não tem janela disponível nos próximos 7 dias para esta loja.</span>' : `
      <select class="form-input" style="max-width:420px" onchange="window._pmcSlot(this.value)"><option value="">— escolha a janela —</option>${c.slots.map(s => `<option value="${h(s.timeslot_id)}" ${String(s.timeslot_id) === c.slot ? 'selected' : ''}>${h(dataSlot(s.start_time))} até ${h(dataSlot(s.end_time))}${flashNaJanela(s) ? ' (já tem oferta)' : ''}</option>`).join('')}</select>
      ${existente ? '<div class="pm-mut" style="margin-top:4px">A loja já tem uma oferta relâmpago nessa janela: os produtos entram nela, sem criar outra.</div>' : ''}`}
    </div></div></div>
    <div class="pmc-passo"><span class="pmc-n">2</span><div style="flex:1;min-width:0"><b>Produtos</b>
      <input class="form-input" style="display:block;margin-top:6px;max-width:420px" placeholder="Buscar anúncio pelo nome ou ID" value="${h(c.busca)}" oninput="window._pmcBusca(this.value)">
      <div id="pmc-lista" class="pmc-lista">${htmlListaBusca()}</div>
    </div></div>
    <div class="pmc-passo"><span class="pmc-n">3</span><div style="flex:1;min-width:0"><b>Preço e estoque da oferta</b>
      ${!ids.length ? '<div class="pm-mut" style="margin-top:6px">Adicione produtos acima.</div>' : `
      <div class="pmc-glob"><label>Desconto sobre o preço cheio <input type="text" inputmode="decimal" value="${h(c.desc)}" oninput="window._pmcCampo('desc',this.value)" placeholder="ex.: 20">%</label><button class="btn btn-secondary btn-sm" onclick="window._pmcAplicarDesc()">Aplicar a todos</button>
      <label>Limite por cliente <input type="text" inputmode="numeric" value="${h(c.limite)}" oninput="window._pmcCampo('limite',this.value)" placeholder="sem limite"></label></div>
      <div style="overflow-x:auto"><table class="pm-tab"><thead><tr><th></th><th>Produto / variação</th><th class="pm-n">Preço cheio</th><th class="pm-n">Hoje</th><th class="pm-n" title="Menor preço que ainda deixa a margem mínima">Piso na margem</th><th class="pm-n">Preço da oferta</th><th class="pm-n">Estoque</th><th class="pm-n">Estoque na oferta</th><th class="pm-n">Desconto</th><th class="pm-n">Taxas e descontos</th><th class="pm-n">Custo</th><th class="pm-n">Lucro</th><th>Margem</th><th>Conferência</th></tr></thead><tbody>
      ${ids.map(id => {
        const it = st.itens[id], ms = modelosDe(it), cr = c.crit[id];
        return `<tr><td colspan="14" style="background:var(--bg-card-hover)"><div style="display:flex;justify-content:space-between;gap:10px;align-items:center">${anuncioCel(it.id, it.nome, it.foto)}<span class="pm-mut">${cr === 'carregando' ? 'conferindo as regras da Shopee…' : cr ? `regra da Shopee: desconto ${lim(cr.min_discount) ?? '—'}% a ${lim(cr.max_discount) ?? '—'}%, estoque ${lim(cr.min_promo_stock) ?? '—'} a ${lim(cr.max_promo_stock) ?? '—'}` : 'regras da Shopee não carregadas'}</span><button class="pm-link" onclick="window._pmcTirar('${h(id)}')">tirar</button></div></td></tr>` +
          ms.map(m => {
            const e = estadoModelo(it, m), k = `${id}-${m.id}`;
            const piso = precoMinimo(e.a.custo, rzDe(id), despesas(), margemMin());
            return `<tr id="pmc-${h(k)}" class="${e.s.on ? '' : 'pmc-off'}">
              <td><input type="checkbox" ${e.s.on ? 'checked' : ''} onchange="window._pmcOn('${h(id)}','${h(m.id)}',this.checked)" aria-label="Incluir variação"></td>
              <td>${h(m.nome || (ms.length > 1 ? 'variação' : 'sem variação'))}</td>
              <td class="pm-n">${R(e.orig)}</td><td class="pm-n">${R(m.atual)}</td>
              <td class="pm-n">${piso == null ? '—' : R(piso)}</td>
              <td class="pm-n"><input class="pmc-in" type="text" inputmode="decimal" value="${h(e.s.preco)}" placeholder="R$" oninput="window._pmcVal('${h(id)}','${h(m.id)}','preco',this.value)" ${e.s.on ? '' : 'disabled'}></td>
              <td class="pm-n">${m.estoque ?? '—'}</td>
              <td class="pm-n"><input class="pmc-in" type="text" inputmode="numeric" value="${h(e.s.estoque)}" placeholder="un." oninput="window._pmcVal('${h(id)}','${h(m.id)}','estoque',this.value)" ${e.s.on ? '' : 'disabled'}></td>
              ${e.s.on ? celulasCalc(e) : '<td colspan="6" class="pm-mut">fora da oferta</td>'}
            </tr>`;
          }).join('');
      }).join('')}
      </tbody></table></div>`}
    </div></div>
    <div id="pmc-resumo" class="pmc-rodape">${htmlResumoCria()}</div>
  </div>`;
}

// atualiza só as contas de uma linha e o rodapé (sem redesenhar: o campo não perde o foco)
function atualizarLinha(id, mid) {
  const it = st.itens[id], m = it && modelosDe(it).find(x => String(x.id) === String(mid));
  const tr = document.getElementById(`pmc-${id}-${mid}`);
  if (tr && m) { while (tr.cells.length > 8) tr.deleteCell(8); tr.insertAdjacentHTML('beforeend', celulasCalc(estadoModelo(it, m))); }
  const r = document.getElementById('pmc-resumo'); if (r) r.innerHTML = htmlResumoCria();
}

async function criarFlash() {
  const c = st.cria; if (!c || c.enviando) return;
  const slot = (c.slots || []).find(s => String(s.timeslot_id) === c.slot);
  const l = selecionados();
  const faltas = faltasCria(c, l);
  if (faltas.length) {
    // o botão não fica apagado: o clique diz o que falta e leva até lá
    document.getElementById(faltas[0].onde)?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    return GLR.avisar(`Antes de enviar: ${faltas.map(f => f.txt).join('; ')}.`, 'erro');
  }
  const existente = flashNaJanela(slot), conta = st.conta;
  const lim0 = num(c.limite);
  const porItem = {};
  for (const x of l) (porItem[x.it.id] = porItem[x.it.id] || { item_id: x.it.id, limite: lim0, modelos: [] }).modelos.push({ model_id: x.m.id, preco: x.e.preco, estoque: x.e.estoque });
  const itens = montarItensFlash(Object.values(porItem));
  const abaixo = l.filter(x => x.e.a.margem != null && x.e.a.margem < margemMin()).length, semCusto = l.filter(x => x.e.a.custo == null).length;
  const loja = st.contas.find(x => x.id === conta)?.nome || conta;
  const msg = `Loja: ${loja}\nJanela: ${dataSlot(slot.start_time)} até ${dataSlot(slot.end_time)}\n${existente ? 'Entra na oferta relâmpago que a loja já tem nessa janela.' : 'Cria uma oferta relâmpago nova nessa janela.'}\n${itens.length} produto(s), ${l.length} variação(ões)${lim0 > 0 ? `, até ${Math.floor(lim0)} por cliente` : ''}.` +
    `${abaixo ? `\n\n${abaixo} variação(ões) ficam abaixo da margem mínima de ${P(margemMin())}.` : ''}${semCusto ? `\n${semCusto} variação(ões) sem custo cadastrado (margem desconhecida).` : ''}` +
    `\n\nDurante a janela o cliente paga o preço da oferta na Shopee.`;
  if (!(await GLR.confirmar(msg, { titulo: 'Criar oferta relâmpago na Shopee?', perigo: true, ok: 'Criar na Shopee' }))) return;
  if (st.cria !== c || st.conta !== conta) return;
  c.enviando = true; c.resultado = null; render();
  let id = existente?.id || null, criou = false;
  try {
    if (!id) {
      const r = await MarketplaceAPI.call('shopee_flash_sale_create', { shopId: conta, timeslot_id: Number(slot.timeslot_id) });
      id = numeroOferta(r); criou = !!id;
      if (!id) throw new Error('a Shopee não devolveu o número da oferta');
    }
  } catch (e) {
    c.enviando = false;
    c.resultado = { ok: false, html: `Não consegui confirmar a criação: ${h(String(e.message || e).slice(0, 200))}. Confira a janela na Central do Vendedor antes de reenviar.` };
    render(); return;
  }
  try {
    const r = await MarketplaceAPI.call('shopee_flash_sale_add_items', { shopId: conta, flash_sale_id: Number(id), items: itens });
    const d = respostaShopee(r);
    const rec = [d, r?.data, r].map(recusasFlash).find(x => x.length) || [];
    const nomeRec = x => `${h(String(st.itens[x.item_id]?.nome || x.item_id).slice(0, 60))}${x.model_id ? ` (variação ${h(x.model_id)})` : ''}: ${h(x.motivo)}`;
    c.resultado = { ok: rec.length < l.length, html: `${criou ? `Oferta relâmpago criada (nº ${h(id)})` : `Produtos enviados para a oferta nº ${h(id)}`} para ${h(dataSlot(slot.start_time))}. ${l.length - rec.length} de ${l.length} variação(ões) aceitas pela Shopee.${rec.length ? `<div style="margin-top:6px"><b>Recusadas:</b><br>${rec.map(nomeRec).join('<br>')}</div>` : ''}` };
    if (rec.length < l.length) c.sel = {};
  } catch (e) {
    c.resultado = { ok: false, html: `${criou ? `A oferta nº ${h(id)} foi criada, mas` : 'Os'} produtos não entraram: ${h(String(e.message || e).slice(0, 200))}.${criou ? ' A oferta ficou vazia: dá para tentar de novo nesta mesma janela (os produtos entram nela) ou apagá-la na Central do Vendedor.' : ''}` };
  }
  c.enviando = false;
  GLR.avisar(c.resultado.ok ? 'Oferta relâmpago enviada para a Shopee.' : 'A Shopee não aceitou a oferta. Veja o detalhe na tela.', c.resultado.ok ? 'sucesso' : 'erro');
  carregar();
}

window._pmcAbrir = () => abrirCria();
// Oferta relâmpago montada e ainda não enviada: a atualização automática do sistema espera
// (sem isso, a publicação de uma versão nova recarregava a aba e apagava a oferta).
(root.glrTrabalhoAberto = root.glrTrabalhoAberto || new Set()).add(() => {
  const c = st.cria; if (!c) return null;
  if (c.enviando) return 'o envio da oferta relâmpago';
  return Object.keys(c.sel || {}).length ? 'a oferta relâmpago que está sendo montada' : null;
});
window._pmcTentarJanelas = () => { if (st.cria) { st.cria.slots = null; st.cria.slotsErro = null; render(); carregarSlots(); } };
window._pmcFechar = () => { st.cria = null; render(); };
window._pmcSlot = v => { st.cria.slot = String(v || ''); render(); };
window._pmcBusca = v => { st.cria.busca = v; const el = document.getElementById('pmc-lista'); if (el) el.innerHTML = htmlListaBusca(); };
window._pmcCampo = (k, v) => { st.cria[k] = v; if (k === 'limite') { const r = document.getElementById('pmc-resumo'); if (r) r.innerHTML = htmlResumoCria(); } };
window._pmcAdd = id => {
  const it = st.itens[id], c = st.cria; if (!it || !c) return;
  const d = num(c.desc), modelos = {};
  for (const m of modelosDe(it)) {
    const orig = m.orig > 0 ? m.orig : m.atual;
    modelos[m.id] = { on: m.estoque == null || m.estoque > 0, preco: d > 0 && d < 100 && orig > 0 ? String(r2(orig * (1 - d / 100))) : '', estoque: m.estoque > 0 ? String(m.estoque) : '' };
  }
  c.sel[id] = { modelos };
  render(); carregarCriterio(id);
};
window._pmcTirar = id => { delete st.cria.sel[id]; render(); };
window._pmcOn = (id, mid, on) => { st.cria.sel[id].modelos[mid].on = on; render(); };
window._pmcVal = (id, mid, k, v) => { st.cria.sel[id].modelos[mid][k] = v; atualizarLinha(id, mid); };
window._pmcAplicarDesc = () => {
  const c = st.cria, d = num(c.desc);
  if (!(d > 0 && d < 100)) return GLR.avisar('Informe um desconto entre 0 e 100%.', 'info');
  for (const id of Object.keys(c.sel)) { const it = st.itens[id]; if (!it) continue; for (const m of modelosDe(it)) { const s = c.sel[id].modelos[m.id], orig = m.orig > 0 ? m.orig : m.atual; if (s?.on && orig > 0) s.preco = String(r2(orig * (1 - d / 100))); } }
  render();
};
window._pmcCriar = () => criarFlash();

function render() {
  const box = document.getElementById('pm-shopee'); if (!box) return;
  const m = margemMin(), d = despesas();
  const abas = [['anuncio', 'Por anúncio'], ['desc', `Descontos${st.descontos.length ? ` (${st.descontos.length})` : ''}`], ['flash', `Oferta relâmpago${st.flash.length ? ` (${st.flash.length})` : ''}`], ['cupom', `Cupons${st.cupons.length ? ` (${st.cupons.length})` : ''}`]];
  box.innerHTML = `
    <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:12px;margin-bottom:16px;">
      <div class="ajuda">Shopee — descontos da loja, oferta relâmpago e cupons com a margem de cada variação. Crie descontos comuns e ofertas relâmpago ou edite o preço de descontos existentes. Os envios pedem confirmação.</div>
      <select id="pms-conta" class="form-input" style="border-radius:99px;padding:7px 14px;min-width:220px;" onchange="window._pmsConta(this.value)">
        <option value="">${st.contas.length ? '— Selecione a loja Shopee —' : 'Carregando lojas…'}</option>
        ${st.contas.map(c => `<option value="${h(c.id)}" ${c.id === st.conta ? 'selected' : ''}>${h(c.nome)}</option>`).join('')}
      </select>
    </div>
    ${!st.conta ? `<div class="card pm-vazio"><div style="font-size:40px;margin-bottom:8px">🏷️</div><b>Selecione uma loja Shopee</b></div>` : `
    <div class="pm-abas">${abas.map(([k, t]) => `<button class="pm-aba ${st.aba === k ? 'on' : ''}" onclick="window._pmsAba('${k}')">${t}</button>`).join('')}</div>
    <div class="pm-config card">
      <label>Margem mínima <input type="number" step="0.5" value="${m}" onchange="window._pmsMargem(this.value)">%</label>
      <span class="pm-mut">Imposto da conta: <b>${d.imp ? P(d.imp) : 'não definido'}</b>${d.extraPct || d.extraFixo ? ` · despesas extras de Vendas: ${d.extraPct ? P(d.extraPct) : ''}${d.extraPct && d.extraFixo ? ' + ' : ''}${d.extraFixo ? R(d.extraFixo) + '/pedido' : ''}` : ''}</span>
      <span class="pm-mut" style="flex:1">Margem antes de Ads = (preço − taxa da Shopee − custo − imposto − despesas) ÷ preço. Abra a origem para ver a composição projetada. Priorizamos pedidos concluídos e, na mesma situação, vendas sem cupom do vendedor. Sem referência do anúncio, usamos a média da conta ou a tabela.</span>
      <button class="btn btn-secondary btn-sm" ${st.carregando ? 'disabled' : ''} onclick="window._pmsAtualizar()">Atualizar</button>
    </div>
    ${st.carregando ? `<div class="pm-prog">⏳ Buscando na Shopee… ${h(st.progresso)}</div>` : st.buscadoEm ? `<div class="pm-mut" style="margin:-4px 0 10px">Buscado na Shopee às ${new Date(st.buscadoEm).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</div>` : ''}
    ${st.erro ? `<div class="card" style="padding:14px;color:var(--red);margin-bottom:10px">Erro: ${h(st.erro)}</div>` : ''}
    ${st.avisos.length ? `<div class="card" style="padding:10px 14px;margin-bottom:10px;font-size:12.5px;color:var(--yellow)">⚠️ A Shopee não respondeu uma parte: ${st.avisos.map(h).join(' · ')}</div>` : ''}
    ${st.aba === 'desc' ? htmlDescontos() : st.aba === 'flash' ? htmlFlash() : st.aba === 'cupom' ? htmlCupons() : htmlAnuncio()}`}
    <style>
      #pm-shopee .pm-abas{display:flex;gap:6px;margin-bottom:12px;flex-wrap:wrap}
      #pm-shopee .pm-aba{border:1px solid var(--border);background:var(--bg-card);color:var(--text-secondary);border-radius:99px;padding:6px 13px;font-size:12.5px;font-weight:600;cursor:pointer;font-family:inherit}
      #pm-shopee .pm-aba.on{background:#ee4d2d;border-color:#ee4d2d;color:#fff}
      #pm-shopee .pm-mut{font-size:11.5px;color:var(--text-muted)}
      #pm-shopee .pm-vazio{text-align:center;padding:48px;color:var(--text-secondary)}
      #pm-shopee .pm-config{display:flex;gap:16px;align-items:center;flex-wrap:wrap;padding:12px 16px;margin-bottom:14px;font-size:13px;color:var(--text-secondary)}
      #pm-shopee .pm-config input{width:64px;margin:0 4px;background:var(--bg-card-hover);border:1px solid var(--border);border-radius:7px;color:var(--text-primary);padding:4px 6px;font-weight:700}
      #pm-shopee .pm-prog{font-size:13px;color:var(--text-secondary);margin-bottom:12px}
      #pm-shopee .pm-cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px;margin-bottom:12px}
      #pm-shopee .pm-card{text-align:left;background:var(--bg-card);border:1px solid var(--border);border-left:4px solid var(--c);border-radius:12px;padding:10px 14px;cursor:pointer;display:flex;flex-direction:column;gap:1px;font-family:inherit}
      #pm-shopee .pm-card.on{box-shadow:0 0 0 2px var(--c)}
      #pm-shopee .pm-card b{font-size:22px;color:var(--text-primary);font-variant-numeric:tabular-nums}
      #pm-shopee .pm-rot{font-size:11px;color:var(--text-muted);font-weight:600}
      #pm-shopee .pm-sub{font-size:11.5px;color:var(--text-muted)}
      #pm-shopee .pm-tab{width:100%;border-collapse:collapse;font-size:12.5px}
      #pm-shopee .pm-tab th{padding:10px;text-align:left;font-size:10.5px;color:var(--text-secondary);background:var(--bg-card-hover);white-space:nowrap}
      #pm-shopee .pm-tab td{padding:9px 10px;border-bottom:1px solid var(--border);vertical-align:top;color:var(--text-secondary)}
      #pm-shopee .pm-subl td{background:color-mix(in srgb,var(--bg-card-hover) 50%,transparent);padding-top:6px;padding-bottom:6px}
      #pm-shopee .pm-n{text-align:right !important;white-space:nowrap;font-variant-numeric:tabular-nums}
      #pm-shopee .pm-anuncio{display:flex;gap:10px;min-width:260px;max-width:420px}
      #pm-shopee .pm-anuncio img{width:44px;height:44px;border-radius:8px;object-fit:cover;flex:none;background:var(--bg-card-hover)}
      #pm-shopee .pm-anuncio a{color:var(--text-primary);font-weight:600;text-decoration:none;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
      #pm-shopee .pm-chip{display:inline-block;font-weight:700;font-size:12px;color:var(--c);background:color-mix(in srgb,var(--c) 12%,transparent);padding:2px 8px;border-radius:99px;white-space:nowrap}
      #pm-shopee .pm-tag{display:inline-block;font-size:11px;font-weight:600;color:var(--c,var(--text-secondary));background:color-mix(in srgb,var(--c,var(--text-muted)) 12%,transparent);padding:1px 7px;border-radius:99px;white-space:nowrap}
      #pm-shopee .pm-link{background:none;border:none;color:var(--accent);font-size:12px;font-weight:600;cursor:pointer;padding:4px 0 0;text-decoration:underline;font-family:inherit}
      #pm-shopee .pm-bloco{padding:14px 16px;margin-bottom:12px}
      #pm-shopee .pmc{border:1px solid #ee4d2d55}
      #pm-shopee .pmc-passo{display:flex;gap:10px;padding:10px 0;border-top:1px solid var(--border);font-size:13px}
      #pm-shopee .pmc-n{flex:none;width:22px;height:22px;border-radius:50%;background:#ee4d2d;color:#fff;font-size:12px;font-weight:700;display:flex;align-items:center;justify-content:center}
      #pm-shopee .pmc-lista{max-height:260px;overflow:auto;margin-top:6px;border:1px solid var(--border);border-radius:10px}
      #pm-shopee .pmc-opc{display:flex;align-items:center;gap:10px;justify-content:space-between;padding:6px 10px;border-bottom:1px solid var(--border)}
      #pm-shopee .pmc-glob{display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin:8px 0;color:var(--text-secondary)}
      #pm-shopee .pmc-glob input,#pm-shopee .pmc-in{width:80px;margin:0 4px;background:var(--bg-card-hover);border:1px solid var(--border);border-radius:7px;color:var(--text-primary);padding:4px 6px;font-weight:700;text-align:right;font-family:inherit}
      #pm-shopee .pmc-off td{opacity:.55}
      #pm-shopee .pmc-rodape{display:flex;gap:12px;align-items:center;flex-wrap:wrap;padding-top:10px;border-top:1px solid var(--border)}
      #pm-shopee .pmc-res{padding:10px 12px;border-radius:10px;margin-bottom:8px;font-size:13px;color:var(--text-primary);background:color-mix(in srgb,var(--c) 12%,transparent);border:1px solid color-mix(in srgb,var(--c) 40%,transparent)}
      #pm-shopee .pms-sug-cel{min-width:180px;display:grid;gap:3px;justify-items:start}

      #pm-shopee .pms-ed-preco-link{font:inherit;color:var(--text-primary);border:1px solid transparent;border-radius:7px;padding:4px 7px;background:transparent;cursor:pointer;white-space:nowrap}
      #pm-shopee .pms-ed-preco-link span{color:var(--accent);padding-left:3px}
      #pm-shopee .pms-ed-preco-link:not(:disabled):hover,#pm-shopee .pms-ed-preco-link:focus-visible{border-color:var(--border);background:var(--bg-card-hover)}
      #pm-shopee .pms-ed-preco-link:disabled{cursor:default;opacity:.58}
      #pm-shopee input.pms-ed-preco{width:105px;min-width:88px;text-align:right;padding:5px 7px;font-weight:650}
      #pm-shopee tr[data-pms-inline]{background:var(--bg-card-hover)}
      #pm-shopee .pms-ed-base,#pm-shopee .pms-ed-erro,#pm-shopee .pms-ed-status,#pm-shopee .pms-ed-sinal{display:block;margin-top:3px}
      #pm-shopee .pms-ed-erro{color:var(--red);font-size:11px;white-space:normal}
      #pm-shopee .pms-ed-todas{display:grid;justify-items:end;gap:4px;white-space:normal}
      #pm-shopee .pms-ed-todas label{font-size:11px;color:var(--text-secondary)}
      #pm-shopee .pms-ed-todas .btn{white-space:nowrap}
      #pm-shopee .pms-ed-todas small{max-width:150px}
      #pm-shopee .pms-ed-acoes{display:flex;gap:5px;align-items:center;flex-wrap:wrap;min-width:115px}
      #pm-shopee .pms-ed-confirmado{font-size:11px;color:var(--green)}
      #pm-shopee .pms-ed-dica{margin-bottom:9px}
      #pm-shopee .pms-ed-mobile-lucro{display:none}
      @media(max-width:720px){#pm-shopee .pms-ed-mobile-lucro{display:block;margin-top:3px;font-size:11px}}
      #pm-shopee .pms-campanha{display:flex;gap:8px;align-items:center;flex-wrap:wrap;min-width:0;max-width:100%}
      #pm-shopee .pms-campanha select{width:clamp(210px,65vw,520px);max-width:100%;min-width:0}
      #pm-shopee .pms-prod-box{margin:12px 0}
      #pm-shopee .pms-prod-busca{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:8px 0}
      #pm-shopee .pms-prod-busca input{width:min(100%,340px)}
      #pm-shopee .pms-prod-lista{max-height:250px;overflow:auto;border:1px solid var(--border);border-radius:9px}
      #pm-shopee .pms-prod-opcao{display:flex;width:100%;align-items:center;gap:10px;border:0;border-bottom:1px solid var(--border);padding:7px 10px;text-align:left;background:var(--bg-card);color:var(--text-primary);font:inherit;cursor:pointer}
      #pm-shopee .pms-prod-opcao:hover,#pm-shopee .pms-prod-opcao:focus-visible{background:var(--bg-card-hover);outline-offset:-2px}
      #pm-shopee .pms-prod-opcao small,#pm-shopee .pms-preco-linha small{display:block}
      #pm-shopee .pms-prod-tip{padding:0 10px}
      #pm-shopee .pms-prod-foto{position:relative;display:grid;place-items:center;flex:0 0 44px;width:44px;height:44px;overflow:hidden;border-radius:8px;background:var(--bg-card-hover);color:var(--text-muted)}
      #pm-shopee .pms-prod-foto img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
      #pm-shopee .pms-prod-escolha{display:flex;align-items:center;gap:9px;flex-wrap:wrap;padding:8px 10px;border:1px solid var(--border);border-radius:9px}
      #pm-shopee .pms-prod-escolha>div{flex:1;min-width:120px}
      #pm-shopee .pms-precos{margin:12px 0}
      #pm-shopee .pms-preco-linha{display:grid;grid-template-columns:minmax(110px,1fr) 145px minmax(245px,2.5fr);gap:8px 12px;align-items:center;padding:9px 10px;border:1px solid var(--border);border-radius:9px;margin:6px 0}
      #pm-shopee .pms-preco-linha label{font-size:12px}
      #pm-shopee .pms-preco-linha input{display:block;width:100%;max-width:125px}
      #pm-shopee .pms-preco-metricas{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px;font-size:12px}
      #pm-shopee .pms-preco-metricas small{color:var(--text-muted)}
      #pm-shopee .pms-preco-linha .pms-sug-opcoes{grid-column:1/-1;margin:0}
      #pm-shopee .pms-preco-todas{display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:12px}
      #pm-shopee .pms-preco-todas input{width:96px}
      @media(max-width:720px){#pm-shopee .pms-preco-linha{grid-template-columns:minmax(100px,1fr) minmax(100px,145px)}#pm-shopee .pms-preco-metricas{grid-column:1/-1}}
      #pm-shopee .pms-sug-opcoes{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}
      #pm-shopee .pm-bloco-top{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:10px}
    </style>`;
}

window._pmsConta = id => {
  st.nova = null;
  st.edicao = null;
  st.cria = null;
  st.conta = String(id || ''); try { localStorage.setItem('glr_pms_conta', JSON.stringify(st.conta)); } catch (e) {}
  if (st.conta) { GLR.ctx?.definirPorConta?.('shopee', st.conta); carregar(); } else { geracao++; render(); }
};
window._pmsAba = a => { st.aba = a; st.filtro = 'todos'; try { localStorage.setItem('glr_pms_aba', JSON.stringify(a)); } catch (e) {} render(); };
window._pmsFiltro = f => { st.filtro = f; render(); };
window._pmsAbrir = k => { st.abertos[k] = !st.abertos[k]; render(); };
window._pmsAtualizar = () => { if (!st.edicao?.salvando && !st.nova?.salvando) carregar(); };
const salvarPorConta = (chave, v, min) => { const mm = lerJSON(chave, {}); const n = parseFloat(String(v).replace(',', '.')); mm[st.conta] = isNaN(n) ? 0 : Math.max(min ?? -Infinity, n); try { localStorage.setItem(chave, JSON.stringify(mm)); } catch (e) {} render(); };
window._pmsMargem = v => salvarPorConta('glr_promo_margem_min', v);

root.PromoShopee = {
  // abre a visão Shopee dentro de #pm-shopee (a tela de Promoções cria o contêiner)
  abrir() { render(); if (!st.contas.length) carregarContas(); else if (st.conta && !st.buscadoEm && !st.carregando) carregar(); },
  calc,
};

})(typeof window !== 'undefined' ? window : globalThis);
