// ============================================================
// GLR Consultoria — Gestão por impacto (Growth Engine, Fase 4)
// ------------------------------------------------------------
// Por cliente, separa três coisas que não podem ser somadas:
//   comprovado  resultado MEDIDO de ações que a equipe validou: ações da
//               Central "resultado comprovado" (produto hoje × linha de base,
//               observacional) e testes do Laboratório "funcionou" sem
//               interferência (antes × depois ajustado pela loja). Ritmo mensal.
//   estimado    potencial das ações aprovadas, em execução ou executadas que
//               ainda não foram validadas (estimativa do motor, não resultado).
//   externo     variação do faturamento do mês (contra o mesmo período do mês
//               passado) que as ações comprovadas não explicam: mercado,
//               sazonalidade, ADS automático, ações não medidas.
// Roda no plano diário do Gerente (api/_gerente.js) e vai junto da Central
// (glr_sync_estado sistema/cliente:<id>/growth, campo impacto). A tela soma por
// gestor. Puro: sem rede, sem IA. Sem dado, o valor fica null ("sem dados").
// ============================================================
(function (root) {
  const ESTIMADAS = ['aprovada', 'em_execucao', 'executada'];
  const num = v => v != null && v !== '' && Number.isFinite(+v) ? +v : null;
  const r0 = v => v == null ? null : Math.round(v);
  const dia = iso => String(iso || '').slice(0, 10);

  // ganho mensal medido de uma ação validada: produto hoje × linha de base
  function ganhoAcao(a, P) {
    const b = a.linha_base || {};
    if (!P || num(b.vd) == null || num(P.vd) == null || num(P.p) == null) return null;
    const fat = (num(P.vd) - num(b.vd)) * num(P.p) * 30;
    const lucro = num(P.m) != null && num(b.m) != null && num(b.p) != null
      ? (num(P.vd) * num(P.p) * num(P.m) - num(b.vd) * num(b.p) * num(b.m)) / 100 * 30 : null;
    return { fat: r0(fat), lucro: r0(lucro) };
  }
  // ganho mensal medido de um teste que funcionou (variação ajustada pela loja quando houver)
  function ganhoTeste(e) {
    const m = e.medicao || {}, a = m.antes, v = m.variacao;
    if (!a || !v || (m.interferencias || []).length || !(num(a.faturamento) > 0) || !(num(m.dias) > 0)) return null;
    const pct = num(v.ajustada) ?? num(v.faturamento); if (pct == null) return null;
    const fatDia = num(a.faturamento) / num(m.dias);
    return { fat: r0(fatDia * pct / 100 * 30), lucro: num(a.lucro) != null && num(v.lucro) != null ? r0(num(a.lucro) / num(m.dias) * num(v.lucro) / 100 * 30) : null };
  }

  // entrada: { acoes, experimentos, produtos (growth.produtos), varFat (R$ mês × mesmo período), diasMes: dias decorridos, hoje }
  function build(e) {
    const hoje = e.hoje || new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
    const prod = new Map((e.produtos || []).map(p => [`${p.conta}:${p.id}`, p]));
    const comp = { fat: 0, lucro: 0, temLucro: false, itens: [] }, revisar = [];
    for (const a of e.acoes || []) {
      if (a.status !== 'validada' || !a.produto_id) continue;
      const g = ganhoAcao(a, prod.get(`${a.conta_id}:${a.produto_id}`));
      if (!g) { revisar.push({ titulo: a.titulo || a.tipo, motivo: 'Validada, mas o produto está fora do monitoramento de hoje: sem medição' }); continue; }
      if (g.fat <= 0) { revisar.push({ titulo: a.titulo || a.tipo, motivo: `Validada, mas a venda hoje está abaixo da linha de base (${g.fat.toLocaleString('pt-BR')} R$/mês)` }); continue; }
      comp.fat += g.fat; if (g.lucro != null) { comp.lucro += g.lucro; comp.temLucro = true; }
      comp.itens.push({ origem: 'Central', titulo: a.titulo || a.tipo, fat: g.fat, lucro: g.lucro });
    }
    for (const x of e.experimentos || []) {
      if (x.status !== 'concluido' || x.conclusao !== 'funcionou') continue;
      const g = ganhoTeste(x);
      if (!g || g.fat <= 0) continue;
      comp.fat += g.fat; if (g.lucro != null) { comp.lucro += g.lucro; comp.temLucro = true; }
      comp.itens.push({ origem: 'Laboratório', titulo: x.mudanca ? `Teste de ${x.mudanca}` : 'Teste', fat: g.fat, lucro: g.lucro });
    }
    const est = { fat: 0, lucro: 0, n: 0, semValor: 0 };
    let decididas = 0, atrasadas = 0;
    const cont = { aprovada: 0, em_execucao: 0, executada: 0, validada: 0, sem_efeito: 0, descartada: 0 };
    for (const a of e.acoes || []) {
      if (cont[a.status] != null) cont[a.status]++;
      if (['aprovada', 'em_execucao', 'executada', 'validada', 'sem_efeito'].includes(a.status)) decididas++;
      if (['aprovada', 'em_execucao'].includes(a.status) && a.prazo && dia(a.prazo) < hoje) atrasadas++;
      if (!ESTIMADAS.includes(a.status)) continue;
      est.n++;
      const f = num(a.potencial_faturamento), l = num(a.potencial_lucro);
      if (f == null && l == null) est.semValor++;
      if (f > 0) est.fat += f; if (l > 0) est.lucro += l;
    }
    // externo: variação do mês que as ações comprovadas não explicam (comprovado no mesmo número de dias)
    const varFat = num(e.varFat), dd = num(e.diasMes);
    const compPeriodo = dd > 0 ? comp.fat * dd / 30 : null;
    const externo = varFat == null || compPeriodo == null ? null : r0(varFat - compPeriodo);
    return {
      versao: 1, em: e.agora || Date.now(),
      comprovado: { fat: r0(comp.fat), lucro: comp.temLucro ? r0(comp.lucro) : null, n: comp.itens.length, itens: comp.itens.slice(0, 12) },
      estimado: { fat: r0(est.fat), lucro: r0(est.lucro), n: est.n, sem_valor: est.semValor },
      externo: { fat: externo, variacao_mes: varFat == null ? null : r0(varFat), dias: dd },
      acoes: { ...cont, decididas, atrasadas, no_prazo_pct: decididas ? Math.round((decididas - atrasadas) / decididas * 100) : null },
      a_revisar: revisar.slice(0, 10),
    };
  }

  // soma de vários clientes (tela, por gestor)
  function somar(lista) {
    const s = { clientes: 0, comprovado: { fat: 0, lucro: null, n: 0 }, estimado: { fat: 0, lucro: 0, n: 0 }, externo: { fat: null }, acoes: { decididas: 0, atrasadas: 0, validada: 0, executada: 0, sem_efeito: 0 } };
    for (const i of lista) {
      if (!i) continue; s.clientes++;
      s.comprovado.fat += i.comprovado?.fat || 0; s.comprovado.n += i.comprovado?.n || 0;
      if (i.comprovado?.lucro != null) s.comprovado.lucro = (s.comprovado.lucro || 0) + i.comprovado.lucro;
      s.estimado.fat += i.estimado?.fat || 0; s.estimado.lucro += i.estimado?.lucro || 0; s.estimado.n += i.estimado?.n || 0;
      if (i.externo?.fat != null) s.externo.fat = (s.externo.fat || 0) + i.externo.fat;
      for (const k of Object.keys(s.acoes)) s.acoes[k] += i.acoes?.[k] || 0;
    }
    s.acoes.no_prazo_pct = s.acoes.decididas ? Math.round((s.acoes.decididas - s.acoes.atrasadas) / s.acoes.decididas * 100) : null;
    return s;
  }

  const api = { build, somar, ganhoAcao, ganhoTeste };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.GLRImpacto = api;
})(typeof window !== 'undefined' ? window : null);
