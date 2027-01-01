// ============================================================
// GLR Consultoria — Analista GLR: módulo único de margem/lucro
// ============================================================
// Substitui as 3 implementações divergentes que existiam (js/pages-vendas.js
// calcLucro, js/pages-financeiro.js lucroPlat, js/pages-dre.js getAutoData) —
// mesma fórmula validada, um lugar só. Fundação do Decision Engine do
// Analista GLR (módulo de Rentabilidade cruza com Ads/Estoque em cima disto).
//
// Fórmula (idêntica à que já era usada em pages-vendas.js, só extraída):
// - líquido: vem da API quando disponível (Shopee escrow_amount, ML
//   net_received_amount); Magalu não devolve líquido pronto, calcula
//   receita - comissão - frete.
// - custo: vem do cadastro da tela Produtos; o catálogo por produto
//   (glr_vendas_custo_catalogo) cobre o que o cadastro não tem. Custo
//   digitado no pedido (glr_vendas_custos.custo) não é mais usado.
// - imposto: manual por pedido ou alíquota da conta (deduzido). O "imposto" do
//   escrow da Shopee (seller_transaction_fee) é taxa já dentro do líquido — não conta de novo.
// - frete do ML: o net_received_amount do /collections JÁ vem com o frete do
//   vendedor descontado (ex.: 579,90 − 65,65 tarifa − 116,85 frete = 397,40),
//   igual ao escrow da Shopee. O frete é só exibido, nunca subtraído de novo.
//   Quem estima o líquido sem recebimento precisa descontar o frete ali.
// - linhas extras (glr_vendas_linhas) sempre deduzidas, fixas ou % da receita.
function criarApuracaoGLR(ambiente = {}) {
  return {
  // pedido: { id, plataforma, valor, taxas:{comissao,taxaServico,frete,liquido,imposto}, contaId, itens[], produto }
  // contexto: { custos:{[pedidoId]:{custo,outros,imposto}}, catalogoCusto:{[produtoKey]:custoUnitario},
  //             linhasExt:[{tipo:'pct'|'fixo',valor}], aliquotas:{[contaId]:pct} }
  calcularLucroPedido(p, contexto) {
    const { BaseDados, GLRProductCost, GLR } = ambiente;
    const { custos = {}, catalogoCusto = {}, linhasExt = [], aliquotas = {} } = contexto || {};
    const produtoKey = p.itens?.[0]?.itemId || p.produto || '';

    const receita = parseFloat(p.valor) || 0;
    const tx = p.taxas || {};

    // Recarga de ADS tirada do repasse volta para o líquido: o gasto de ADS já entra inteiro no ADS
    let liquido = tx.liquido != null ? parseFloat(tx.liquido) + (BaseDados?.recargaAdsDoRepasse ? BaseDados.recargaAdsDoRepasse(tx) : 0) : null;
    if (liquido == null && p.plataforma === 'Magalu' && (tx.comissao || tx.frete)) {
      liquido = receita - (parseFloat(tx.comissao) || 0) - (parseFloat(tx.frete) || 0);
    }

    // Sem a taxa real ainda (o TikTok acerta semanas depois): taxa média da conta, a mesma
    // regra do Financeiro. Sem ela o líquido ficava vazio e o lucro saía como se não houvesse taxa.
    let liquidoEstimado = false;
    // TikTok: tabela por item + extra da conta (contexto.taxaExtraTikTok), ou o extra padrão
    const fixa = (p.plataforma === 'TikTok Shop' ? contexto?.taxaExtraTikTok?.[p.contaId] : undefined) ?? BaseDados?.taxaFixaPorPlataforma?.(p.plataforma);
    const taxaConta = fixa ?? contexto?.taxaMedia?.[p.contaId];
    if (liquido == null && p.plataforma === 'TikTok Shop' && p.repasseEstimado != null) {
      liquido = p.repasseEstimado; liquidoEstimado = true; // estimado pela própria TikTok
    }
    if (liquido == null && taxaConta != null && ['TikTok Shop', 'Amazon', 'Shopee'].includes(p.plataforma)) {
      const repasse = BaseDados?.estimarRepasse?.(p.plataforma, receita, taxaConta, p.descontoPlataforma, p.itens) ?? receita * (1 - taxaConta);
      liquido = Math.round(repasse * 100) / 100; liquidoEstimado = true;
    }

    const c = custos[p.id] || {};
    const custoPedido = 0; // custo digitado direto no pedido não conta mais: vale só o cadastro de produtos
    const custoCatalogo = parseFloat(catalogoCusto[produtoKey]) || 0;
    // Custo unitário × quantidade, item a item (BaseDados.custoProdutosPedido)
    const itensCusto = (p.itens && p.itens.length ? p.itens : [{ nome: p.produto, qtd: p.qtd }])
      .map(i => ({ item_id: i.itemId || i.shopeeItemId || i.item_id || '', variacao_id: i.variacaoId || i.variacao_id || '', nome: i.nome, qtd: i.qtd, sku: i.sku || '' }));
    // Regra antiga (catálogo pelo nome, chave do portal, nome parecido): vale quando o resolvedor não acha
    // nada. Desligá-la em 17/12/2026 deixou vendas com custo lançado como "sem custo" (Zion e outros).
    const calcularLegado = () => BaseDados?.custoProdutosPedido
      ? BaseDados.custoProdutosPedido(p.plataforma === 'Mercado Livre' ? 'ml' : 'outro', itensCusto, custoPedido, catalogoCusto, p.id, p.dataTs)
      : (custoPedido || custoCatalogo) * (parseInt(p.qtd) || 1);
    const mkt = ({'Mercado Livre':'ml','Shopee':'shopee','Amazon':'amazon','TikTok Shop':'tiktok','Magalu':'magalu','Shein':'shein'})[p.plataforma] || p.plataforma;
    const clienteId = contexto?.clienteId || (typeof GLR !== 'undefined' ? GLR.ctx?.clienteDaConta?.(mkt,String(p.contaId)) : null);
    const resolvido = GLRProductCost?.resolve({itens:itensCusto,catalogo:catalogoCusto,produtos:contexto?.produtos||[],porConta:!!contexto?.cfgProdutos?.[clienteId]?.porConta,clienteId,mkt,contaId:p.contaId,manual:custoPedido,dataTs:p.dataTs,historico:BaseDados?.historicoCusto?.()});
    const custoLegado = resolvido?.total>0 ? 0 : calcularLegado(); // só quando o resolvedor não achou nada
    const custo = resolvido?.total>0 ? resolvido.total : custoLegado;
    const custoCompleto = resolvido ? resolvido.completo || (resolvido.total===0 && custoLegado>0) : custo>0;
    const outros = parseFloat(c.outros) || 0;

    const impManual = parseFloat(c.imposto) || 0;
    const impAliq = parseFloat(aliquotas[p.contaId] || 0);
    const impPct = impManual || impAliq;
    const impVal = receita * impPct / 100;

    let extra = 0;
    for (const l of linhasExt) extra += l.tipo === 'pct' ? receita * (parseFloat(l.valor) || 0) / 100 : (parseFloat(l.valor) || 0);

    const base = liquido != null ? liquido : receita;
    const lucro = base - custo - impVal - outros - extra;
    const margem = receita > 0 ? (lucro / receita) * 100 : 0;
    const liquidoExibido = liquido;

    return {
      receita, liquido: liquidoExibido, liquidoBruto: liquido, liquidoEstimado, custo, custoOrigem: custoPedido ? 'pedido' : (custo>0 ? 'cadastro' : 'nenhum'),
      impVal, impPct, outros, extra, lucro, margem,
      comissao: tx.comissao || 0, taxaServico: tx.taxaServico || 0,
      frete: tx.frete || 0, voucher: tx.voucher || 0,
      temCusto: custo > 0, custoCompleto,
    };
  },

  // Agrega lucro/margem de uma lista de pedidos — mesmo contexto de
  // calcularLucroPedido, reaproveitado por Financeiro (lucroPlat) e pelo
  // Decision Engine (rentabilidade por conta/SKU).
  calcularLucroLista(pedidos, contexto) {
    let receita = 0, lucro = 0, custo = 0, impVal = 0, extra = 0, outros = 0, comSemCusto = 0;
    for (const p of pedidos) {
      const r = this.calcularLucroPedido(p, contexto);
      receita += r.receita; lucro += r.lucro; custo += r.custo;
      impVal += r.impVal; extra += r.extra; outros += r.outros;
      if (!r.temCusto) comSemCusto++;
    }
    return { receita, lucro, custo, impVal, extra, outros, margem: receita > 0 ? (lucro / receita) * 100 : 0, pedidosSemCusto: comSemCusto, totalPedidos: pedidos.length };
  },
};
}
if (typeof module !== 'undefined' && module.exports) module.exports = criarApuracaoGLR;
if (typeof window !== 'undefined') window.GLR_Margem = criarApuracaoGLR({
  get BaseDados() { return window.BaseDados; },
  get GLRProductCost() { return window.GLRProductCost; },
  get GLR() { return typeof GLR !== 'undefined' ? GLR : undefined; },
});
