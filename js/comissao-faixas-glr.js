(function (raiz) {
  const limites = Object.freeze({D:100000,C:250000,B:400000});
  const centavos = v => Number.isFinite(v) ? Math.round(v * 100) : null;
  function faixa(valor) {
    const c = centavos(valor);
    return c == null ? null : c <= limites.D ? 'D' : c <= limites.C ? 'C' : c <= limites.B ? 'B' : 'A';
  }
  function resumo(linhas) {
    const faixas = {A:0,B:0,C:0,D:0}, valores = {A:0,B:0,C:0,D:0};
    let totalCentavos = 0, semBase = 0, semComissao = 0;
    for (const {valor,motivo} of linhas) {
      const f = faixa(valor);
      if (f) { const c = centavos(valor); faixas[f]++; valores[f] += c; totalCentavos += c; }
      else if (motivo === 'sem-comissao') semComissao++;
      else semBase++;
    }
    const distribuicao = Object.entries(faixas).map(([letra,clientes]) => ({
      letra, clientes, valor:valores[letra] / 100,
      participacao:totalCentavos > 0 ? valores[letra] / totalCentavos : null,
    }));
    return {faixas,semBase,semComissao,total:totalCentavos / 100,distribuicao};
  }
  function apurar(comissao, cliente, dados) {
    const m = comissao.modelo(cliente);
    if (!comissao.temComissao(cliente)) return {valor:null,motivo:'sem-comissao'};
    if ((m.modelo === 'fixo' && m.excedente <= 0) || (m.modelo === 'misto' && m.valor <= 0)) {
      return {valor:m.fixo,motivo:'contrato'};
    }
    if (dados?.vinculadas > 0 && dados.contas === 0) return {valor:comissao.estimar(cliente,0,0),motivo:'contrato'};
    if (!dados?.dias || !dados?.contas || dados.cobertas !== dados.contas || (m.modelo === 'ticket' && dados.ticketCompleto !== true)) {
      return {valor:null,motivo:'sem-base'};
    }
    const f = dados.diasMes / dados.dias;
    const v = m.modelo === 'ticket' ? dados.comTicket * f : comissao.estimar(cliente, (m.modelo === 'fixo' ? dados.pedidos : dados.unidades) * f, dados.faturamento * f);
    return Number.isFinite(v) ? {valor:centavos(v)/100,motivo:'base'} : {valor:null,motivo:'sem-base'};
  }
  const api = {faixa,resumo,apurar};
  raiz.GLRFaixasComissao = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
