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
module.exports = { conciliarFreteCompartilhado, conferirFreteCompartilhado, compradorNaOrdem };
