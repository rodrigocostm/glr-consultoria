// ============================================================
// GLR Consultoria — Orquestração dos agentes (Growth Engine, Fase 4)
// ------------------------------------------------------------
// O Gerente de Conta vira o agente de crescimento: depois de montar as
// oportunidades do dia (js/growth-engine.js), cruza com o que os outros agentes
// sugeriram e ainda espera aprovação na Caixa (glr_agente_log so_alerta), com
// os testes do Laboratório em andamento e com a idade dos dados de cada agente.
// Quando dois agentes pedem coisas opostas para o mesmo produto, a regra decide
// quem vence, nesta ordem:
//   1. corrigir   prejuízo, risco de estoque, proteger a margem (Growth Engine)
//   2. teste      experimento do Laboratório rodando no produto (não mexer)
//   3. conter     ADS sugerindo retirar, pausar, apertar ROAS ou cortar verba
//   4. acelerar   escala / dar exposição (Growth Engine), ADS sugerindo subir
//                 verba, afrouxar ROAS ou colocar o produto; promoção pela meta
// A oportunidade que perde fica "segurada" (com o motivo e quem venceu), sai da
// Caixa e vai para o fim da fila. A sugestão de outro agente que perde não é
// apagada nem alterada: entra na lista de conflitos para a equipe ver.
// Puro: sem rede, sem IA. Nada muda em anúncio, preço ou campanha.
// ============================================================
(function (root) {
  const CORRIGIR = ['operacao_prejuizo', 'risco_estoque', 'defesa_rentabilidade'];
  const ACELERAR = ['escala_agressiva', 'escala_moderada', 'potencial_inexplorado'];
  const MEXE_NO_ANUNCIO = [...ACELERAR, 'otimizacao_conversao', 'recuperacao'];
  // idade máxima dos dados de cada agente antes de virar alerta (horas)
  const VALIDADE_H = { sinais: 48, qualidade: 8 * 24, funil: 8 * 24, oportunidades: 8 * 24, crescimento: 4 * 24, reputacao: 4 * 24, promocoes: 8 * 24 };
  const NOME_AGENTE = { sinais: 'Estoque e Margem', qualidade: 'Qualidade', funil: 'Funil', oportunidades: 'Produtos fora do ADS', crescimento: 'Motor de escala do ADS (ML)', reputacao: 'Reputação', promocoes: 'Promoções' };
  const num = v => v != null && v !== '' && Number.isFinite(+v) ? +v : null;
  const dataBR = iso => String(iso || '').slice(0, 10).split('-').reverse().join('/');

  // sentido de uma sugestão pendente de ADS/promoção: 'conter' | 'acelerar' | null
  function sentido(d) {
    const a = d?.acao;
    if (['retirar_produto', 'pausar', 'estoque_minimo'].includes(a)) return 'conter';
    if (['adicionar_produto', 'criar_campanha', 'mover_produto'].includes(a)) return 'acelerar';
    if (a === 'roas_target' && num(d.para) != null && num(d.de) != null) return +d.para > +d.de ? 'conter' : 'acelerar';
    if (a === 'orcamento' && num(d.para) != null && num(d.de) != null) return +d.para < +d.de ? 'conter' : 'acelerar';
    if (d?.promo_aprovar || /promo/i.test(String(a || ''))) return 'acelerar';
    return null;
  }

  // entrada: { lojas: [{mkt, conta, nome, crescimento, idade: {recurso: ultimo_sucesso}}], growth (saída do motor),
  //            pendentes: [glr_agente_log so_alerta], experimentos: [glr_growth_experimentos], agora }
  function orquestrar(e) {
    const agora = e.agora || Date.now(), hoje = new Date(agora - 3 * 3600e3).toISOString().slice(0, 10);
    const lojas = e.lojas || [], g = e.growth || { oportunidades: [] };
    const contas = new Set(lojas.map(L => String(L.conta)));
    // produtos de cada campanha do ML (para ligar a sugestão por campanha aos produtos)
    const itensCamp = new Map();
    for (const L of lojas) for (const f of L.crescimento?.familias || []) {
      const k = `${L.conta}:${f.campanha_id}`; const s = itensCamp.get(k) || new Set();
      (f.item_ids || []).forEach(x => s.add(String(x))); itensCamp.set(k, s);
    }
    // sinais por produto "conta:item": o que cada fonte quer
    const sinais = new Map();
    const add = (conta, item, s) => { const k = `${conta}:${item}`; const l = sinais.get(k) || []; l.push(s); sinais.set(k, l); };
    for (const l of e.pendentes || []) {
      const conta = String(l.conta_id); if (!contas.has(conta)) continue;
      const d = l.dados || {}, sent = sentido(d); if (!sent) continue;
      const itens = d.item_id ? [String(d.item_id)] : (d.item_ids || []).length ? d.item_ids.map(String) : d.campaign_id != null ? [...(itensCamp.get(`${conta}:${d.campaign_id}`) || [])] : [];
      const agente = d.promo_aprovar ? 'Promoções pela meta' : `ADS ${d.marketplace === 'shopee' ? 'Shopee' : 'ML'}`;
      for (const it of itens) add(conta, it, { fonte: 'agente', agente, sentido: sent, titulo: String(l.titulo || '').slice(0, 120), em: l.criado_em });
    }
    for (const x of e.experimentos || []) {
      if (x.status !== 'ativo' || !x.produto_id || !contas.has(String(x.conta_id))) continue;
      if (x.fim && String(x.fim).slice(0, 10) < hoje) continue;
      add(String(x.conta_id), String(x.produto_id), { fonte: 'teste', agente: 'Laboratório de conversão', sentido: 'teste', titulo: String(x.mudanca || 'teste em andamento').slice(0, 120), fim: x.fim || null });
    }

    const conflitos = [];
    for (const o of g.oportunidades || []) {
      if (!o.produto_id) continue;
      const ss = sinais.get(`${o.conta}:${o.produto_id}`) || []; if (!ss.length) continue;
      const teste = ss.find(s => s.sentido === 'teste'), conter = ss.find(s => s.sentido === 'conter'), acel = ss.filter(s => s.sentido === 'acelerar');
      let segura = null;
      if (CORRIGIR.includes(o.tipo)) {
        // a correção vence: sugestões de acelerar o mesmo produto ficam como conflito para a equipe não aprovar
        for (const s of acel) conflitos.push({ produto_id: o.produto_id, conta: o.conta, produto: o.produto, vence: o.tipoTxt, perde: `${s.agente}: ${s.titulo}`, regra: 'Corrigir prejuízo, estoque ou margem vem antes de acelerar', acao: 'Não aprovar a sugestão de acelerar enquanto a correção não for feita' });
        if (teste) o.aviso_teste = `Há teste no Laboratório neste produto${teste.fim ? ` até ${dataBR(teste.fim)}` : ''}: a correção vira interferência no resultado.`;
      } else if (teste && MEXE_NO_ANUNCIO.includes(o.tipo)) {
        segura = { vence: 'Laboratório de conversão', motivo: `Teste em andamento no produto${teste.fim ? ` até ${dataBR(teste.fim)}` : ''} (${teste.titulo}): mudar agora estraga a medição.`, regra: 'Teste em andamento vem antes de outras mudanças no anúncio' };
      } else if (conter && ACELERAR.includes(o.tipo)) {
        segura = { vence: conter.agente, motivo: `${conter.agente} sugere conter este produto (${conter.titulo}).`, regra: 'Conter gasto que não se paga vem antes de acelerar' };
      }
      if (segura) {
        o.segurada = segura; o.naCaixa = false; o.prioridade = 0;
        conflitos.push({ produto_id: o.produto_id, conta: o.conta, produto: o.produto, vence: segura.vence, perde: `Growth Engine: ${o.titulo}`, regra: segura.regra, acao: 'Oportunidade segurada até o conflito acabar' });
      }
    }
    if (conflitos.length) (g.oportunidades || []).sort((a, b) => (b.prioridade || 0) - (a.prioridade || 0));

    // dados velhos ou ausentes de cada agente (baixa a confiança do que sai deles)
    const agentes = [];
    for (const L of lojas) for (const [rec, h] of Object.entries(VALIDADE_H)) {
      if (rec === 'crescimento' && L.mkt !== 'ml') continue;
      const em = L.idade?.[rec], idadeH = em ? (agora - Date.parse(em)) / 3600e3 : null;
      if (idadeH == null) { if (rec !== 'crescimento') agentes.push({ agente: NOME_AGENTE[rec], recurso: rec, mkt: L.mkt, conta: String(L.conta), loja: L.nome || '', situacao: 'sem leitura' }); }
      else if (idadeH > h) agentes.push({ agente: NOME_AGENTE[rec], recurso: rec, mkt: L.mkt, conta: String(L.conta), loja: L.nome || '', situacao: 'atrasado', dias: Math.floor(idadeH / 24) });
    }
    const resumo = { conflitos: conflitos.length, seguradas: (g.oportunidades || []).filter(o => o.segurada).length, suprimidas: (g.suprimidas || []).length, agentes_atrasados: agentes.length };
    return { em: agora, resumo, conflitos: conflitos.slice(0, 40), agentes: agentes.slice(0, 40) };
  }

  const api = { orquestrar, sentido, VALIDADE_H };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.GLROrquestrador = api;
})(typeof window !== 'undefined' ? window : null);
