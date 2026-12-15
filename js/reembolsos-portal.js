// GLR — Reembolsos do portal: soma por produto e guarda os pedidos devolvidos.
// Recebe as linhas de glr_pedidos (situacao valido/devolvido/reembolsado) e
// devolve, por produto (loja + anúncio), as unidades vendidas e reembolsadas,
// o faturamento, o valor reembolsado e a lista dos pedidos devolvidos/
// reembolsados com o ID de cada um, para a tela abrir o campo com os IDs.
// Usado no navegador (pages-portal-extra.js) e nos testes.
(function (root) {
  'use strict';

  const ehDevolvido = sit => sit === 'devolvido' || sit === 'reembolsado';

  // rótulo do status para o cliente: "Devolvido", "Reembolsado" ou o status do marketplace
  function rotuloStatus(p) {
    const st = root.GLRStatusPedido;
    if (st && st.classificar) {
      const r = st.classificar(p).rotulo;
      if (r) return r;
    }
    return p.situacao === 'devolvido' ? 'Devolvido' : 'Reembolsado';
  }

  function agrupar(linhas, lojaDe) {
    lojaDe = lojaDe || {};
    const prod = new Map();
    let pedDev = 0, valDev = 0, valTot = 0, pedTot = 0;
    for (const p of linhas || []) {
      const dev = ehDevolvido(p.situacao), vb = +p.valor_bruto || 0;
      pedTot++; valTot += vb; if (dev) { pedDev++; valDev += vb; }
      const itens = (p.itens || []).length ? p.itens : [{ item_id: '?', nome: 'Pedido sem item identificado', qtd: 1, preco: vb }];
      const totalItens = itens.reduce((s, it) => s + (+it.preco || 0) * (+it.qtd || 1), 0) || 1;
      for (const it of itens) {
        const k = `${p.conta_id}:${it.item_id}`;
        const x = prod.get(k) || { chave: k, nome: it.nome || it.item_id, sku: it.sku || '', loja: lojaDe[p.conta_id], vendidas: 0, reemb: 0, fat: 0, valReemb: 0, pedidos: [] };
        const q = +it.qtd || 1, v = vb * ((+it.preco || 0) * q / totalItens);
        x.vendidas += q; x.fat += v;
        if (dev) {
          x.reemb += q; x.valReemb += v;
          if (p.pedido_id != null && p.pedido_id !== '') {
            x.pedidos.push({ id: String(p.pedido_id), mkt: p.marketplace || x.loja?.mkt || '', criado_em: p.criado_em || null, situacao: p.situacao, status: rotuloStatus(p), qtd: q, valor: v });
          }
        }
        prod.set(k, x);
      }
    }
    const lista = [...prod.values()].filter(x => x.reemb > 0).sort((a, b) => b.valReemb - a.valReemb);
    for (const x of lista) x.pedidos.sort((a, b) => String(b.criado_em || '').localeCompare(String(a.criado_em || '')));
    return { pedTot, pedDev, valTot, valDev, lista };
  }

  // busca por nome, SKU ou ID de pedido devolvido
  function filtrar(lista, busca) {
    const q = String(busca || '').trim().toLowerCase();
    if (!q) return lista;
    return lista.filter(x => `${x.nome} ${x.sku}`.toLowerCase().includes(q) || x.pedidos.some(p => p.id.toLowerCase().includes(q)));
  }

  const api = Object.freeze({ agrupar, filtrar, ehDevolvido });
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GLRReembolsos = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
