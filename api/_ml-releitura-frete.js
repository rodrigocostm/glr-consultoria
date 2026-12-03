const { conciliarFreteCompartilhado } = require('./_ml-frete');
const id = v => /^\d{1,20}$/.test(String(v ?? ''));
const cent = v => v != null && String(v).trim() !== '' && Number.isFinite(Number(v)) ? Math.round(Number(v)*100) : null;
const dados = r => r?.data ?? r;
function validarLote(conta, pedidos) {
  return typeof conta === 'string' && id(conta) && Array.isArray(pedidos) && pedidos.length > 0 &&
    pedidos.length <= 8 && pedidos.every(p => typeof p === 'string' && id(p)) && new Set(pedidos).size === pedidos.length;
}
async function auditarPedido(p, consultar) {
  const base = { pedido_id: String(p.pedido_id), repasse_base: p.liquido, frete_base: p.frete };
  let etapa = 'pedido';
  const fim = (status, extra) => ({ ...base, status, ...extra });
  try {
    const raw = dados(await consultar('/orders/' + p.pedido_id));
    const ordem = raw?.order || raw;
    if (!ordem || String(ordem.id) !== String(p.pedido_id) || String(ordem.seller?.id) !== String(p.conta_id)) return fim('pedido_nao_validado');
    if (ordem.status !== 'paid' || cent(ordem.total_amount) !== cent(p.valor_bruto)) return fim('pedido_alterado');
    let envio = ordem.shipping?.id;
    if (id(ordem.pack_id)) {
      etapa = 'pacote';
      const rp = dados(await consultar('/packs/' + ordem.pack_id));
      const pack = rp?.pack || rp;
      if (!Array.isArray(pack?.orders)) return fim('pacote_nao_validado');
      if (pack.orders.length !== 1 || String(pack.orders[0]?.id) !== String(p.pedido_id)) return fim('pacote_sem_rateio');
      if (envio && pack.shipment?.id && String(envio) !== String(pack.shipment.id)) return fim('envio_divergente');
      envio = envio || pack.shipment?.id;
    }
    if (!id(envio)) return fim('sem_envio');
    etapa = 'custos_envio';
    const ce = dados(await consultar('/shipments/' + envio + '/costs'));
    const custos = ce?.costs || ce;
    const s = custos?.senders;
    if (!Array.isArray(s) || s.length !== 1 || String(s[0]?.user_id) !== String(p.conta_id)) return fim('custos_nao_validados');
    const comprador = cent(custos.receiver?.cost), vendedor = cent(s[0]?.cost);
    if (!(comprador >= 0) || comprador === null || !(vendedor >= 0) || vendedor === null) return fim('custos_nao_validados');
    const valores = { frete_comprador: comprador/100, frete_vendedor: vendedor/100 };
    if (comprador === 0) return fim('sem_frete_comprador',valores);
    // O endpoint de custos é a fonte da parcela paga pelo comprador; a ordem
    // pode omitir o campo nos packs. A checagem independente é com /collections
    // e, para detectar divergência, com a composição já salva na GLR.
    const ids = [...new Set((ordem.payments || []).filter(x => x?.status === 'approved' && id(x.id)).map(x => String(x.id)))];
    if (!ids.length || ids.length > 4) return fim('pagamentos_nao_validados',valores);
    etapa = 'pagamentos';
    let repasse = 0;
    for (const pid of ids) {
      const c = dados(await consultar('/collections/' + pid));
      const liq = cent(c?.net_received_amount ?? c?.collection?.net_received_amount ?? c?.transaction?.net_received_amount);
      if (liq === null) return fim('pagamentos_nao_validados',valores);
      repasse += liq;
    }
    const c = conciliarFreteCompartilhado({ liquido: repasse/100, valor: p.valor_bruto, tarifa: p.taxas?.tarifa_venda,
      compradorInformado: comprador/100, custos, vendedorId: p.conta_id });
    if (c) return fim(cent(p.liquido) === cent(c.liquido) ? 'ja_corrigido' : (cent(p.liquido) === repasse && cent(p.frete) === comprador + vendedor ? 'erro_confirmado' : 'repasse_base_divergente'),
      { ...valores, repasse_origem: repasse/100, repasse_conciliado: c.liquido });
    const tarifa = cent(p.taxas?.tarifa_venda), bruto = cent(p.valor_bruto);
    if (tarifa !== null && bruto - tarifa - repasse === vendedor && repasse === cent(p.liquido)) return fim('frete_correto', { ...valores, repasse_origem: repasse/100 });
    return fim('composicao_nao_fechou',{ ...valores, repasse_origem: repasse/100 });
  } catch (e) {
    return fim('fonte_indisponivel', { etapa, motivo: /limite|quota|429/i.test(e.message) ? 'limite_integracao'
      : /não suportad|not supported|not allowed|unsupported|unknown action|invalid path/i.test(e.message) ? 'rota_indisponivel'
      : e.name === 'TimeoutError' ? 'tempo_esgotado' : 'falha_integracao' });
  }
}
module.exports = { validarLote, auditarPedido };
