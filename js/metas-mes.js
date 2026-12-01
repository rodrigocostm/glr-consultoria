// ============================================================
// Meta de faturamento por MÊS (Gestores)
// glr_metas_mes = { 'AAAA-MM': { clienteId: valor } }
// glr_metas continua sendo a meta VIGENTE (Meta diária, Plano de ação,
// Data combinada e o servidor leem dela). Mês sem meta própria herda a
// vigente a partir de INICIO (nov/2026, quando a meta passou a ser por mês);
// antes disso fica sem meta. Antes de a meta vigente de um cliente mudar,
// `congelar` grava o valor antigo nos meses que ainda herdavam, para a meta
// de um mês passado não mudar quando a do mês seguinte for lançada.
// ============================================================
(function (raiz) {
  // data.js declara `const GLR` (global léxico, fora do window)
  const G = typeof GLR !== 'undefined' ? GLR : (raiz.GLR = raiz.GLR || {});
  const INICIO = '2026-11';
  const lerJ = (k, d) => { try { const v = JSON.parse(raiz.localStorage.getItem(k) || 'null'); return v && typeof v === 'object' ? v : d; } catch (e) { return d; } };
  const gravarJ = (k, v) => { try { raiz.localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
  const pad2 = n => String(n).padStart(2, '0');
  const mesDe = d => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
  const proximo = mes => { const [a, m] = mes.split('-').map(Number); return mesDe(new Date(a, m, 1)); };
  const num = v => { const n = parseFloat(v); return Number.isFinite(n) && n > 0 ? n : null; };

  // Meta do cliente no mês (número > 0) ou null
  function doMes(mes, cid) {
    const m = lerJ('glr_metas_mes', {})[mes];
    if (m && Object.prototype.hasOwnProperty.call(m, String(cid))) return num(m[cid]);
    if (mes < INICIO) return null;
    return num(lerJ('glr_metas', {})[cid]);
  }

  // Guarda a meta vigente atual do cliente nos meses [INICIO, ateMes) que ainda herdavam dela
  function congelar(cid, ateMes) {
    const atual = num(lerJ('glr_metas', {})[cid]);
    if (atual == null) return;
    const todas = lerJ('glr_metas_mes', {});
    let mudou = false;
    for (let mes = INICIO; mes < ateMes; mes = proximo(mes)) {
      const m = todas[mes] = todas[mes] || {};
      if (!Object.prototype.hasOwnProperty.call(m, String(cid))) { m[cid] = atual; mudou = true; }
    }
    if (mudou) gravarJ('glr_metas_mes', todas);
  }

  // Salva a meta do mês. No mês corrente também vira a meta vigente (glr_metas).
  // v <= 0 tira a meta do mês (fica registrado como 0 para não voltar a herdar).
  function salvar(mes, cid, v, hoje) {
    const corrente = mesDe(hoje || new Date());
    const valor = num(v) || 0;
    if (mes === corrente) congelar(cid, mes);
    const todas = lerJ('glr_metas_mes', {});
    todas[mes] = todas[mes] || {};
    todas[mes][cid] = valor;
    gravarJ('glr_metas_mes', todas);
    if (mes === corrente) {
      const vig = lerJ('glr_metas', {});
      if (valor > 0) vig[cid] = valor; else delete vig[cid];
      gravarJ('glr_metas', vig);
    }
  }

  G.metasMes = { INICIO, doMes, congelar, salvar, mesDe };
})(typeof window !== 'undefined' ? window : globalThis);
