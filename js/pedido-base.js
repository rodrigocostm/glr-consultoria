// ============================================================
// Pedido da base (glr_pedidos) no formato das telas de venda — regra única.
// Vendas, Dashboard e Projeção (lucro por conta) usam a mesma leitura de líquido,
// taxas e itens. thumbs: miniaturas guardadas por item (opcional).
// ============================================================
(function () {
  const diaBR = ts => new Date(ts).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
  function mapear(mkt, r, contaId, thumbs) {
    thumbs = thumbs || {};
      const valor = parseFloat(r.valor_bruto) || 0;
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
          ...(mkt === 'tiktok' ? { descontoPlataforma: Math.max(0, (parseFloat(r.valor_itens) || 0) - valor) } : {}) };
      }
      if (mkt === 'shopee') {
        // Shopee: chave de produto = nome (igual à busca antiga — preserva custos já salvos)
        const itens = brutos.map(i => ({ nome: i.nome || '—', qtd: parseInt(i.qtd) || 1, preco: parseFloat(i.preco) || 0, imagem: thumbs[`s:${i.item_id}`] || '', sku: i.sku || '', shopeeItemId: i.item_id }));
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
        // Sem recebimento ainda → líquido estimado = valor − tarifa (mesma regra da busca antiga e do Financeiro)
        taxas: { liquido: liq != null ? liq : valor - tarifa, comissao: tarifa, taxaServico: 0, imposto: 0, frete: liq != null ? (parseFloat(r.frete) || 0) : null, voucher: 0,
          // sem recebimento do ML ainda: o frete não é conhecido e o líquido é só uma estimativa
          ...(liq == null ? { estimado: true, fretePendente: true } : {}),
          // envio pago pelo comprador: o conferido no custo do envio vale mais que o da ordem
          freteComprador: parseFloat(r.taxas?.ml_frete_conciliado?.frete_comprador ?? r.taxas?.ml_frete_comprador) || 0,
          // itens do "Informações da venda" do ML (gravados pela sincronização quando existem)
          cupomVendedor: parseFloat(r.taxas?.ml_cupom_vendedor) || 0, parcelamento: parseFloat(r.taxas?.ml_parcelamento) || 0,
          bonificacaoTarifa: parseFloat(r.taxas?.ml_bonificacao_tarifa) || 0 },
        _base: true };
  }
  const api = { mapear };
  if (typeof window !== 'undefined') window.GLRPedidoBase = api;
  if (typeof module !== 'undefined') module.exports = api;
})();
