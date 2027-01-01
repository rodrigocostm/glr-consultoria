// ============================================================
// Pedido da base (glr_pedidos) no formato das telas de venda — regra única.
// Vendas, Dashboard e Projeção (lucro por conta) usam a mesma leitura de líquido,
// taxas e itens. thumbs: miniaturas guardadas por item (opcional).
// ============================================================
(function () {
  const formatoDia = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo' });
  const diaBR = ts => Number.isFinite(ts) ? formatoDia.format(ts) : 'Invalid Date';
  function mapear(mkt, r, contaId, thumbs) {
    thumbs = thumbs || {};
      const valor = parseFloat(r.valor_bruto) || 0;
      // repasse que a TikTok estima (taxas.repasse_estimado) para pedido ainda sem acerto
      const repasseTT = tx => { const e = tx?.repasse_estimado, l = parseFloat(e?.liquido); return e && Number.isFinite(l) && parseFloat(e.receita) > 0 ? l : null; };
      const status = r.situacao === 'devolvido' ? 'devolvido' : (r.status_original || '');
      const ts = Date.parse(r.criado_em);
      const liq = r.liquido != null ? parseFloat(r.liquido) : null;
      const brutos = Array.isArray(r.itens) ? r.itens : [];
      if (mkt !== 'shopee' && mkt !== 'ml') {
        // Amazon/TikTok/Magalu/Shein: produto pelo nome (mesma chave da busca antiga da
        // Amazon/Magalu — preserva custos salvos). Taxas: Shein traz o líquido real;
        // Magalu traz a comissão (líquido = valor − comissão); Amazon/TikTok usam o acerto financeiro quando disponível.
        const ttEstimado = mkt === 'tiktok' && !!r.taxas?.estimado;
        const tarifa = ttEstimado ? 0 : parseFloat(r.taxas?.tarifa_venda ?? r.taxas?.comissao) || 0;
        const taxas = !ttEstimado && liq != null ? { componentes:r.taxas?.componentes, naoDiscriminado:r.taxas?.nao_discriminado, freteVendedor:r.taxas?.frete_vendedor, liquido: liq, comissao: tarifa, taxaServico: parseFloat(r.taxas?.taxa_servico) || 0, imposto: 0, frete: 0, voucher: 0, afiliado: parseFloat(r.taxas?.comissao_afiliado) || 0, estimado: !!r.taxas?.estimado }
          : tarifa > 0 ? { liquido: valor - tarifa, comissao: tarifa, taxaServico: 0, imposto: 0, frete: 0, voucher: 0, estimado: !!r.taxas?.estimado } : null;
        const itens = brutos.map(i => ({ nome: i.nome || '—', qtd: parseInt(i.qtd) || 1, preco: parseFloat(i.preco) || 0, imagem: i.imagem || '', itemId:i.item_id||'', variacaoId: i.variacao_id || '', sku: i.sku || '' }));
        return { id: r.pedido_id, plataforma: { amazon: 'Amazon', tiktok: 'TikTok Shop', magalu: 'Magalu', shein: 'Shein' }[mkt] || mkt, contaId, data: diaBR(ts), dataTs: ts,
          produto: itens.length > 1 ? `${itens[0].nome} (+${itens.length - 1})` : (itens[0]?.nome || r.pedido_id), imagem: itens[0]?.imagem || '',
          qtd: itens.reduce((t, i) => t + i.qtd, 0) || 1, valor, status, itens, taxas, taxasPendente:mkt==='tiktok' && (ttEstimado || liq==null) && !tarifa, _base: true,
          ...(mkt === 'tiktok' ? { descontoPlataforma: Math.max(0, (parseFloat(r.valor_itens) || 0) - valor), repasseEstimado: liq == null ? repasseTT(r.taxas) : null } : {}) };
      }
      if (mkt === 'shopee') {
        // Shopee: chave de produto = nome (igual à busca antiga — preserva custos já salvos)
        const itens = brutos.map(i => ({ nome: i.nome || '—', qtd: parseInt(i.qtd) || 1, preco: parseFloat(i.preco) || 0, imagem: thumbs[`s:${i.item_id}`] || '', sku: i.sku || '', shopeeItemId: i.item_id, variacaoId: i.variacao_id || '' }));
        // sem o valor a receber da Shopee ainda: NÃO inventa líquido = valor cheio (taxa zero) — fica pendente
        const taxas = liq != null && r.taxas ? { ...r.taxas, liquido: liq } : null;
        const taxasPendente = liq == null && r.situacao === 'valido';
        const frete = parseFloat(r.frete) || 0;
        return { id: r.pedido_id, plataforma: 'Shopee', contaId, shopId: r.conta_id, data: diaBR(ts), dataTs: ts,
          produto: itens.length > 1 ? `${itens[0].nome} (+${itens.length - 1})` : (itens[0]?.nome || r.pedido_id), imagem: itens[0]?.imagem || '',
          qtd: itens.reduce((t, i) => t + i.qtd, 0) || 1, valor, valorTotal: valor + frete, freteComprador: frete, status, itens, taxas, taxasPendente, _base: true };
      }
      const tarifa = parseFloat(r.taxas?.tarifa_venda) || 0;
      const itens = brutos.map(i => ({ nome: i.nome || '—', qtd: parseInt(i.qtd) || 1, preco: parseFloat(i.preco) || 0, imagem: thumbs[i.item_id] || '', itemId: i.item_id || '', variacaoId: i.variacao_id || '', sku: i.sku || '', saleFee: parseFloat(i.tarifa_venda) || 0 }));
      return { id: r.pedido_id, plataforma: 'Mercado Livre', contaId, meliUserId: r.conta_id, data: diaBR(ts), dataTs: ts,
        produto: itens[0]?.nome || '—', imagem: itens[0]?.imagem || '', qtd: itens.reduce((t, i) => t + i.qtd, 0), valor, status,
        paymentId: r.taxas?.payment_id || null, itens,
        taxas: { ...valoresML(r),
          // envio pago pelo comprador: o conferido no custo do envio vale mais que o da ordem
          freteComprador: parseFloat(r.taxas?.ml_frete_conciliado?.frete_comprador ?? r.taxas?.ml_frete_comprador) || 0,
          // itens do "Informações da venda" do ML (gravados pela sincronização quando existem)
          cupomVendedor: parseFloat(r.taxas?.ml_cupom_vendedor) || 0, parcelamento: parseFloat(r.taxas?.ml_parcelamento) || 0,
          bonificacaoTarifa: parseFloat(r.taxas?.ml_bonificacao_tarifa) || 0 },
        _base: true };
  }
  // O repasse já inclui o frete. A prévia vale somente enquanto falta o repasse.
  function valoresML(r) {
    const t = r.taxas || {}, comissao = Number(t.tarifa_venda) || 0;
    const base = { comissao, taxaServico: 0, imposto: 0, voucher: 0 };
    if (r.liquido != null) return { ...base, liquido: Number(r.liquido), frete: Number(r.frete) || 0 };
    const previa = t.ml_frete_previo;
    const custo = r.frete ?? previa?.valor;
    const frete = custo != null && Number.isFinite(+custo) && +custo >= 0 ? +custo : null;
    const liquido = Math.round((Number(r.valor_bruto) - comissao - (frete || 0) - (Number(t.ml_cupom_vendedor) || 0)) * 100) / 100;
    return { ...base, liquido, frete, estimado: true, fretePendente: frete == null,
      freteHistorico: r.frete == null && previa?.fonte === 'historico' };
  }
  const api = { mapear, valoresML };
  if (typeof window !== 'undefined') window.GLRPedidoBase = api;
  if (typeof module !== 'undefined') module.exports = api;
})();
