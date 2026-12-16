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
// cupom: total do cupom do vendedor na unidade (número) ou por pedido ({ pedido_id: valor }).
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
  // cupom de cada pedido: o informado por pedido; sem ele, o total repartido pelo frete
  let cups;
  if (cupom && typeof cupom === 'object') cups = lista.map(p => Math.max(0, centavos(cupom[p.pedido_id]) || 0));
  else {
    const cupT = Math.max(0, centavos(cupom) || 0);
    let restoC = cupT;
    cups = lista.map((p, i) => { const v = i === lista.length - 1 ? restoC : Math.round(total > 0 ? cupT * fretes[i] / total : 0); restoC -= v; return v; });
  }
  if (cups.some((v, i) => v > fretes[i])) return { status: 'nao_fechou', linhas: lista.map(p => ({ pedido_id: p.pedido_id, liquido: p.liquido, frete: p.frete, taxas: { ...(p.taxas || {}), ml_custos: 'nao_fechou' } })) };
  const cup = cups.reduce((s, v) => s + v, 0);
  const perto = (a, b) => Math.abs(a - b) <= 1;
  const marcar = status => lista.map(p => ({ pedido_id: p.pedido_id, liquido: p.liquido, frete: p.frete, taxas: { ...(p.taxas || {}), ml_custos: status } }));
  const comprovacao = { fonte: 'custos_mercado_envios', frete_total: total / 100, frete_comprador: comprador / 100, frete_vendedor: vendedor / 100, ...(cup ? { cupom_vendedor: cup / 100 } : {}) };
  // Fecha sem o envio do comprador no repasse: nada muda no líquido. Com cupom, ele sai
  // do frete e fica em linha própria (o frete passa a ser só o envio do vendedor).
  if (total > 0 && perto(total, vendedor + cup) && (cup > 0 || !(comprador > 0) || !perto(total, comprador + vendedor + cup))) {
    if (!cup) return { status: 'ok', linhas: marcar('ok') };
    return { status: 'ok', linhas: lista.map((p, i) => ({ pedido_id: p.pedido_id, liquido: p.liquido, frete: (fretes[i] - cups[i]) / 100,
      taxas: { ...(p.taxas || {}), ml_custos: 'ok', ...(cups[i] ? { ml_cupom_vendedor: cups[i] / 100 } : {}), ml_frete_conciliado: { ...comprovacao, comprador_no_repasse: false, liquido_anterior: centavos(p.liquido) / 100 } } })) };
  }
  if (!(comprador > 0) || !perto(total, comprador + vendedor + cup) || total <= 0) return { status: 'nao_fechou', linhas: marcar('nao_fechou') };
  // tira a parte do comprador do frete de cada membro (e o cupom, que não é frete),
  // na proporção do envio de cada um. O cupom continua fora do líquido, como no ML.
  const envios = fretes.map((f, i) => f - cups[i]), totalEnv = envios.reduce((s, v) => s + v, 0);
  let resto = comprador;
  const linhas = lista.map((p, i) => {
    const tira = i === lista.length - 1 ? resto : Math.round(totalEnv > 0 ? comprador * envios[i] / totalEnv : comprador / lista.length);
    resto -= tira;
    return { pedido_id: p.pedido_id, liquido: (centavos(p.liquido) + tira) / 100, frete: (envios[i] - tira) / 100,
      taxas: { ...(p.taxas || {}), ml_custos: 'corrigido', ...(cups[i] ? { ml_cupom_vendedor: cups[i] / 100 } : {}), ml_frete_conciliado: { ...comprovacao, liquido_anterior: centavos(p.liquido) / 100 } } };
  });
  if (linhas.some(l => l.frete < 0)) return { status: 'nao_fechou', linhas: marcar('nao_fechou') };
  return { status: 'corrigido', linhas };
}
// Descontos do pedido (resposta de /orders/{id}/discounts): parte do vendedor nos cupons e a
// bonificação da tarifa (desconto de campanha bancado pelo ML com redução da tarifa de
// venda: total − parte do vendedor). O desconto de campanha em si já está no preço.
function descontosML(resposta) {
  const d = dados(resposta);
  let cupom = 0, bonificacao = 0;
  for (const det of (Array.isArray(d?.details) ? d.details : [])) {
    const itens = Array.isArray(det?.items) ? det.items : [];
    if (det?.type === 'coupon') for (const it of itens) { const v = centavos(it?.amounts?.seller); if (v > 0) cupom += v; }
    else if (det?.type === 'discount' && det?.supplier?.funding_mode === 'sale_fee')
      for (const it of itens) { const t = centavos(it?.amounts?.total), v = centavos(it?.amounts?.seller); if (t > 0 && v >= 0 && t > v) bonificacao += t - v; }
  }
  return { cupom: cupom / 100, bonificacao: bonificacao / 100 };
}
const cupomVendedor = resposta => descontosML(resposta).cupom;
// Somente custo do remetente. Nunca lançar o custo integral em cada item de um carrinho.
async function freteDoEnvioML(p, consultar) {
  const { ml_envio_id, pack_id } = p.taxas || {};
  if (!/^\d+$/.test(ml_envio_id || '')) return null;
  if (pack_id) {
    if (!/^\d+$/.test(pack_id)) return null;
    const pack = dados(await consultar('/packs/' + pack_id));
    if (pack?.orders?.length !== 1 || String(pack.orders[0]?.id) !== String(p.pedido_id)) return null;
  }
  const remetentes = dados(await consultar('/shipments/' + ml_envio_id + '/costs'))?.senders;
  if (!Array.isArray(remetentes) || remetentes.length !== 1 || !p.conta_id ||
      String(remetentes[0]?.user_id) !== String(p.conta_id)) return null;
  const custo = centavos(remetentes[0].cost);
  return custo != null && custo >= 0 ? custo / 100 : null;
}

function freteHistoricoML(p, historico) {
  function chave(r) {
    const i = r.itens?.[0];
    if (!r.conta_id || !i?.item_id || !i.qtd || r.itens.length !== 1 || r.taxas?.pack_id ||
        !r.taxas?.ml_envio_id || r.taxas.ml_frete_comprador > 0 || r.taxas.ml_frete_rateado) return null;
    return JSON.stringify([String(r.conta_id), i.item_id, String(i.variacao_id || ''), +i.qtd, centavos(r.valor_bruto)]);
  }
  const k = chave(p);
  if (!k) return null;
  const valores = historico.filter(r => chave(r) === k && r.liquido != null && !r.taxas.estimado).map(r => centavos(r.frete));
  return valores.length >= 3 && valores[0] > 0 && valores.every(v => v === valores[0]) ? valores[0] / 100 : null;
}

module.exports = { freteDoEnvioML, freteHistoricoML, descontosML, cupomVendedor, conciliarFreteCompartilhado, conferirFreteCompartilhado, compradorNaOrdem, abaterFreteComprador };
