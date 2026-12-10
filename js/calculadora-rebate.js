// Estimativa por unidade. Percentual incide sobre o preço de venda, não sobre
// o custo ou o valor em reais da comissão. Rebate nunca gera comissão negativa.
(function () {
  function rebatePedido(preco, rebate) {
    const raw = Number(rebate?.valor);
    const valor = Number.isFinite(raw) ? Math.max(0, raw) : 0;
    return rebate?.modo === 'percentual' ? preco * Math.min(100, valor) / 100 : valor;
  }

  function rebateAplicado(preco, comissao, rebate) {
    return Math.min(Math.max(0, preco * comissao), rebatePedido(preco, rebate));
  }

  function comissaoLiquida(preco, comissao, rebate) {
    return Math.max(0, preco * comissao - rebateAplicado(preco, comissao, rebate));
  }

  // Saldo da venda descontando os demais percentuais e o que sobrou da
  // comissão precisa cobrir o custo base. Retorna o menor preço praticável.
  function precoMinimo(custo, outros, comissao, rebate, min = 0, max = Infinity) {
    if (!Number.isFinite(custo) || custo <= 0 || !Number.isFinite(outros) || !Number.isFinite(comissao)) return null;
    const disponivel = 1 - outros, semComissao = custo / disponivel;
    if (!(disponivel > 0)) return null;
    let bruto;
    if (rebate?.modo === 'percentual') {
      const taxa = disponivel - comissaoLiquida(1, comissao, rebate);
      if (!(taxa > 0)) return null;
      bruto = custo / taxa;
    } else {
      const abatimento = rebatePedido(1, rebate);
      if (abatimento >= semComissao * comissao) bruto = semComissao;
      else {
        if (!(disponivel > comissao)) return null;
        bruto = (custo - abatimento) / (disponivel - comissao);
      }
    }
    const preco = Math.max(min, Math.ceil((bruto - 1e-9) * 100) / 100);
    if (!Number.isFinite(preco) || preco >= max) return null;
    return preco * disponivel - comissaoLiquida(preco, comissao, rebate) >= custo - 1e-7 ? preco : null;
  }

  // Faixas já existentes no GLR. Avalia cada faixa do preço de venda em
  // separado, inclusive os saltos de taxa fixa, sem oscilar perto das bordas.
  const SHOPEE = [
    { min: 0, max: 8, comissao: 50, taxafixa: 0, label: 'Abaixo de R$8' },
    { min: 8, max: 80, comissao: 20, taxafixa: 4, label: 'R$8 – R$79,99' },
    { min: 80, max: 100, comissao: 14, taxafixa: 16, label: 'R$80 – R$99,99' },
    { min: 100, max: 200, comissao: 14, taxafixa: 20, label: 'R$100 – R$199,99' },
    { min: 200, max: Infinity, comissao: 14, taxafixa: 26, label: 'A partir de R$200' },
  ];
  function shopeeFaixa(preco) { return SHOPEE.find(f => preco < f.max) || SHOPEE.at(-1); }
  function resolverShopee(custoProduto, outros, extras, rebate) {
    for (const faixa of SHOPEE) {
      const comissao = (faixa.comissao + extras.campanhaPct) / 100;
      const taxafixa = faixa.taxafixa + extras.cpfExtra;
      const preco = precoMinimo(custoProduto + taxafixa, outros, comissao, rebate, faixa.min, faixa.max);
      if (preco != null) return { faixa, comissao, taxafixa, preco };
    }
    return null;
  }
  const api = { rebatePedido, rebateAplicado, comissaoLiquida, precoMinimo, shopeeFaixa, resolverShopee };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.CalculadoraRebate = api;
})();
