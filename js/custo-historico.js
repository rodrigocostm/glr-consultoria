// ============================================================
// GLR Consultoria — Histórico de custo do produto (custo a partir de uma data)
// ------------------------------------------------------------
// glr_vendas_custo_historico: { [chave do catálogo]: [[dia, valor], ...] } em ordem de dia.
//  • dia 'AAAA-MM-DD' (horário de Brasília): a partir desse dia vale o valor;
//  • dia '' = o custo de antes da primeira mudança (gravado na primeira mudança datada,
//    0 quando o produto ainda não tinha custo).
// Venda de um dia coberto pelo histórico usa o valor daquele dia; sem histórico na chave,
// vale o catálogo de custos como sempre (custo sem data = vale para todas as vendas).
// O catálogo (glr_vendas_custo_catalogo) continua com o custo de hoje, para as telas de
// preço e promoção.
// ============================================================
(function (root) {
  const FUSO = 'America/Sao_Paulo';
  const DIA = /^\d{4}-\d{2}-\d{2}$/;
  const fmt = typeof Intl !== 'undefined' ? new Intl.DateTimeFormat('en-CA', { timeZone: FUSO, year: 'numeric', month: '2-digit', day: '2-digit' }) : null;
  // Dia da venda no horário de Brasília
  function dia(ts) {
    const n = typeof ts === 'number' ? ts : Date.parse(ts);
    if (!Number.isFinite(n) || !fmt) return '';
    return fmt.format(new Date(n));
  }
  const valido = d => d === '' || (DIA.test(d) && !Number.isNaN(Date.parse(d + 'T12:00:00Z')));
  const lista = (hist, chave) => {
    const l = hist && typeof hist === 'object' ? hist[chave] : null;
    return Array.isArray(l) ? l.filter(e => Array.isArray(e) && valido(String(e[0])) && Number.isFinite(Number(e[1]))) : null;
  };
  // Valor da chave no dia da venda; undefined = a chave não tem histórico (use o catálogo).
  function valorNaData(hist, chave, ts) {
    const l = lista(hist, chave);
    if (!l || !l.length) return undefined;
    const d = dia(ts);
    if (!d) return undefined; // venda sem data: segue o catálogo (custo de hoje)
    let v;
    for (const [de, valor] of l) if (de <= d) v = Number(valor); // '' vem antes de qualquer dia
    return v; // undefined: venda anterior à primeira mudança e sem custo anterior registrado
  }
  // Registra "a partir de dia, a chave custa valor". anterior = custo que valia até então (vira o '' na
  // primeira mudança). Devolve a lista nova, ordenada e sem dias repetidos.
  function registrar(hist, chave, dia0, valor, anterior) {
    if (!DIA.test(dia0)) throw new Error('Data inválida');
    const v = Math.round(Number(valor) * 100) / 100;
    if (!(v >= 0) || v > 1e6) throw new Error('Custo inválido');
    const atual = lista(hist, chave) || [];
    const l = atual.length ? atual.map(e => [String(e[0]), Number(e[1])]) : [['', Math.max(0, Math.round((Number(anterior) || 0) * 100) / 100)]];
    const sem = l.filter(([d]) => d !== dia0);
    sem.push([dia0, v]);
    sem.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    hist[chave] = sem;
    return sem;
  }
  // Custo que vale hoje pela lista (para atualizar o catálogo quando a data já chegou)
  const valorHoje = (hist, chave) => valorNaData(hist, chave, Date.now());
  const api = { dia, valorNaData, registrar, valorHoje, DIA };
  if (typeof module !== 'undefined') module.exports = api;
  root.GLRCustoHist = api;
})(typeof window !== 'undefined' ? window : globalThis);
