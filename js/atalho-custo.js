// Atalho do custo (Pedidos → Produtos): a tela de Pedidos guarda qual produto do pedido abrir e
// a tela Produtos acha a linha (e a variação vendida) para pôr o campo de custo em foco.
// Funções puras: testadas em tests/atalho-custo.test.js.
(function (root) {
  const txt = v => String(v ?? '').trim();

  // Pedido da tela Vendas/Pedidos → alvo em Produtos.
  // Magalu: o id do item muda a cada pedido, então o produto é o nome e a variação (cor) é o SKU.
  function alvoDoPedido(p, { idxItem, mkt } = {}) {
    const itens = (p?.itens || []).filter(Boolean);
    const it = itens[Number.isInteger(idxItem) && idxItem >= 0 ? idxItem : 0] || {};
    const nomeItem = txt(it.nome);
    const nomeCompleto = nomeItem && nomeItem !== '—' ? nomeItem : txt(p?.produto);
    const nome = nomeCompleto.slice(0, 200);
    const sku = txt(it.sku);
    const idItem = txt(it.itemId || it.shopeeItemId || it.item_id);
    const magalu = mkt === 'magalu';
    return {
      mkt: mkt || '',
      conta: txt(p?.shopId || p?.meliUserId || p?.contaId),
      id: magalu ? nomeCompleto : idItem,
      variacao: magalu ? sku : txt(it.variacaoId || it.variacao_id),
      sku,
      nome,
    };
  }

  // Linha de Produtos que tem o anúncio do pedido: a da mesma conta primeiro, depois qualquer conta.
  function acharLinha(rows, foco) {
    if (!foco || !foco.id || !foco.mkt) return null;
    const casa = a => a && a.mkt === foco.mkt && String(a.id) === String(foco.id);
    const lista = rows || [];
    return lista.find(r => (r.anuncios || []).some(a => casa(a) && (!foco.conta || String(a.conta) === String(foco.conta))))
      || lista.find(r => (r.anuncios || []).some(casa))
      || null;
  }

  // Variação vendida dentro das variações da linha: pelo id; se o id não bate (TikTok), pelo SKU quando só uma tem esse SKU.
  function acharVariacao(lista, foco) {
    if (!foco || !foco.variacao) return null;
    const doAnuncio = (lista || []).filter(v => v && v.a && v.a.mkt === foco.mkt && String(v.a.id) === String(foco.id));
    const base = doAnuncio.length ? doAnuncio : (lista || []);
    const porId = base.find(v => String(v.id) === String(foco.variacao));
    if (porId) return porId;
    const sku = txt(foco.sku).toUpperCase();
    if (!sku) return null;
    const porSku = base.filter(v => txt(v.sku).toUpperCase() === sku);
    return porSku.length === 1 ? porSku[0] : null;
  }

  const api = { alvoDoPedido, acharLinha, acharVariacao };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GLRAtalhoCusto = api;
})(globalThis);
