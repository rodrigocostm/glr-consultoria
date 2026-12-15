// Valores monetários do Mercado Livre são comparados em centavos.
function centavos(valor) {
  if (typeof valor !== 'number' && (typeof valor !== 'string' || !valor.trim())) return null;
  const n = Number(valor);
  return Number.isFinite(n) ? Math.round(n * 100) : null;
}
function dados(resposta) { return resposta?.data ?? resposta; }

// Apenas corrige a assinatura exata deste erro: o recebimento subtraiu o
// envio inteiro, mas o endpoint de custos confirma quanto coube a cada lado.
function conciliarFreteCompartilhado({ liquido, valor, tarifa, compradorInformado, custos, vendedorId }) {
  const net = centavos(liquido), bruto = centavos(valor), fee = centavos(tarifa);
  const comprador = centavos(custos?.receiver?.cost);
  const senders = custos?.senders;
  if (!Array.isArray(senders) || senders.length !== 1) return null;
  const remetente = senders[0];
  if (remetente?.user_id == null || String(remetente.user_id) !== String(vendedorId)) return null;
  const vendedor = centavos(remetente.cost);
  if (net == null || !(bruto > 0) || fee == null || fee < 0 || !(comprador > 0) || !(vendedor > 0)) return null;
  if (centavos(compradorInformado) !== comprador || bruto - fee - net !== comprador + vendedor) return null;
  return { liquido: (net + comprador) / 100, frete: vendedor / 100, comprovacao: {
    fonte: 'custos_mercado_envios', frete_total: (comprador + vendedor) / 100,
    frete_comprador: comprador / 100, frete_vendedor: vendedor / 100, liquido_anterior: net / 100,
  } };
}

async function conferirFreteCompartilhado(pedido, liquido, consultar) {
  const taxas = pedido.taxas || {};
  const comprador = centavos(taxas.ml_frete_comprador);
  const bruto = centavos(pedido.valor_bruto), tarifa = centavos(taxas.tarifa_venda), net = centavos(liquido);
  if (!/^\d+$/.test(String(taxas.ml_envio_id || '')) || !(comprador > 0) || tarifa == null || net == null || bruto - tarifa - net <= comprador) return null;
  // Um único envio pode servir a vários pedidos de um pack. Sem rateio
  // comprovado, não reclassificamos o frete nem reaproveitamos o crédito.
  if (taxas.pack_id) {
    if (!/^\d+$/.test(String(taxas.pack_id))) return null;
    const pack = dados(await consultar('/packs/' + taxas.pack_id));
    if (pack?.orders?.length !== 1 || String(pack.orders[0]?.id) !== String(pedido.pedido_id)) return null;
  }
  const custos = dados(await consultar('/shipments/' + taxas.ml_envio_id + '/costs'));
  return conciliarFreteCompartilhado({ liquido, valor: pedido.valor_bruto, tarifa: taxas.tarifa_venda,
    compradorInformado: taxas.ml_frete_comprador, custos, vendedorId: pedido.conta_id });
}

function compradorNaOrdem(ordem) {
  const top = centavos(ordem.shipping_cost);
  if (top > 0) return top / 100;
  // Em packs, shipping_cost no pedido pode vir nulo. Não multiplique o
  // frete pelos pagamentos: o valor abaixo só é aceito se o envio o confirmar.
  const valores = new Set((ordem.payments || []).filter(p => p && String(p.status || 'approved') === 'approved')
    .map(p => centavos(p.shipping_cost)).filter(v => v > 0));
  if (valores.size === 1) return valores.values().next().value / 100;
  if (valores.size > 1) return null;
  const pago = centavos(ordem.paid_amount), bruto = centavos(ordem.total_amount);
  return pago != null && bruto != null && pago > bruto ? (pago - bruto) / 100 : null;
}
// Frete pago pelo comprador cobrado à parte: o pagamento do produto vem com o envio
// inteiro descontado (o que o comprador pagou + o que cabe ao vendedor), e o que o
// comprador pagou entra em outro pagamento, fora do pedido. O endpoint de custos do
// envio diz quanto coube a cada lado. membros: pedidos que dividem esse frete (um
// pedido, um carrinho, ou a venda dividida em pacotes); custos: um por envio.
// Devolve { status, linhas } com liquido, frete e taxas novos de cada membro.
// cupom: parte do vendedor nos cupons do pedido (/orders/{id}/discounts, tipo coupon). O ML
// também tira o cupom do recebimento; sem ele a conta não fechava e o frete ficava com o envio
// do comprador + o cupom (pedido 2000020226622412: repasse 87,68 no lugar de 167,67).
function abaterFreteComprador(membros, custos, vendedorId, cupom = 0) {
  if (!Array.isArray(membros) || !membros.length || !Array.isArray(custos) || !custos.length) return null;
  let comprador = 0, vendedor = 0;
  for (const c of custos) {
    const senders = c?.senders;
    if (!Array.isArray(senders) || senders.length !== 1 || String(senders[0]?.user_id) !== String(vendedorId)) return null;
    const rc = centavos(c?.receiver?.cost ?? 0), sc = centavos(senders[0].cost ?? 0);
    if (rc == null || sc == null || rc < 0 || sc < 0) return null;
    comprador += rc; vendedor += sc;
  }
  const lista = [...membros].sort((a, b) => String(a.pedido_id).localeCompare(String(b.pedido_id)));
  if (lista.some(p => centavos(p.liquido) == null)) return null;
  const fretes = lista.map(p => Math.max(0, centavos(p.frete) || 0));
  const total = fretes.reduce((s, v) => s + v, 0);
  const cup = Math.max(0, centavos(cupom) || 0);
  const perto = (a, b) => Math.abs(a - b) <= 1;
  const marcar = status => lista.map(p => ({ pedido_id: p.pedido_id, liquido: p.liquido, frete: p.frete, taxas: { ...(p.taxas || {}), ml_custos: status } }));
  const semCompradorOk = perto(total, vendedor) || (cup > 0 && perto(total, vendedor + cup));
  if (!(comprador > 0) || !perto(total, comprador + vendedor + cup) || total <= 0)
    return { status: semCompradorOk ? 'ok' : 'nao_fechou', linhas: marcar(semCompradorOk ? 'ok' : 'nao_fechou') };
  // tira a parte do comprador do frete de cada membro (e o cupom, que não é frete),
  // na proporção do frete de cada um. O cupom continua fora do líquido, como no ML.
  let resto = comprador, restoCup = cup;
  const comprovacao = { fonte: 'custos_mercado_envios', frete_total: total / 100, frete_comprador: comprador / 100, frete_vendedor: vendedor / 100, ...(cup ? { cupom_vendedor: cup / 100 } : {}) };
  const linhas = lista.map((p, i) => {
    const ult = i === lista.length - 1;
    const tira = ult ? resto : Math.round(comprador * fretes[i] / total);
    const tiraCup = ult ? restoCup : Math.round(cup * fretes[i] / total);
    resto -= tira; restoCup -= tiraCup;
    return { pedido_id: p.pedido_id, liquido: (centavos(p.liquido) + tira) / 100, frete: (fretes[i] - tira - tiraCup) / 100,
      taxas: { ...(p.taxas || {}), ml_custos: 'corrigido', ...(tiraCup ? { ml_cupom_vendedor: tiraCup / 100 } : {}), ml_frete_conciliado: { ...comprovacao, liquido_anterior: centavos(p.liquido) / 100 } } };
  });
  return { status: 'corrigido', linhas };
}
// Soma a parte do vendedor nos cupons (resposta de /orders/{id}/discounts). Desconto de
// campanha (funding sale_fee etc.) já está no preço e não entra.
function cupomVendedor(resposta) {
  const d = dados(resposta);
  let total = 0;
  for (const det of (Array.isArray(d?.details) ? d.details : [])) {
    if (det?.type !== 'coupon') continue;
    for (const it of (Array.isArray(det.items) ? det.items : [])) { const v = centavos(it?.amounts?.seller); if (v > 0) total += v; }
  }
  return total / 100;
}
module.exports = { cupomVendedor, conciliarFreteCompartilhado, conferirFreteCompartilhado, compradorNaOrdem, abaterFreteComprador };
