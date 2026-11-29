// ============================================================
// GLR Consultoria — Inteligência coletiva (Growth Engine, Fase 2)
// ------------------------------------------------------------
// Biblioteca de estratégias montada com o resultado de toda a carteira, sem
// identificar ninguém. Três fontes, todas já medidas:
//  • Laboratório de conversão: experimentos concluídos pelo gestor
//    (glr_growth_experimentos), por tipo de mudança e marketplace;
//  • ajustes de ADS medidos pelos agentes (glr_agente_log, veredito do
//    antes × depois de 7 dias), por tipo de ajuste e marketplace;
//  • ações da Central marcadas como "resultado comprovado" ou "sem efeito"
//    (glr_growth_acoes), por tipo de oportunidade.
// Anonimato: a biblioteca guarda só contagens, taxas e efeito mediano em %,
// nunca cliente, loja, produto, custo, fornecedor ou R$. Os números só aparecem
// com resultado de pelo menos MIN_OPERACOES operações diferentes; abaixo disso a
// estratégia fica "em formação". Os aprendizados escritos pelos gestores entram
// só com o mínimo atingido e passam por um filtro que tira nomes de clientes e
// lojas, números de anúncio e valores em R$.
// Roda 1x por dia no Gerente de Conta (glr_sync_estado sistema/biblioteca) e
// alimenta o plano de 90 dias com o que funcionou na carteira.
// ============================================================
(function (root) {
  const MIN_OPERACOES = 3, MIN_DECISIVOS = 5;
  const MKT = { ml: 'Mercado Livre', shopee: 'Shopee' };
  const MUD = { foto: 'Trocar a foto', titulo: 'Reescrever o título', descricao: 'Melhorar a descrição', preco: 'Ajustar o preço', cupom: 'Oferecer cupom', kit: 'Montar kit', frete: 'Mexer no frete', variacao: 'Ajustar variações', ads: 'Colocar ou ajustar ADS', outro: 'Outra mudança' };
  const ADS = { orcamento_mais: 'Aumentar o orçamento de ADS', orcamento_menos: 'Reduzir o orçamento de ADS', roas_mais: 'Subir o ROAS alvo (mais rentável)', roas_menos: 'Baixar o ROAS alvo (mais alcance)' };
  const CENTRAL = { operacao_prejuizo: 'Corrigir produto vendendo com prejuízo', risco_estoque: 'Repor estoque de produto que vende', recuperacao: 'Recuperar produto que perdeu venda',
    defesa_rentabilidade: 'Defender a margem (ADS acima do limite)', otimizacao_conversao: 'Melhorar a conversão de anúncio com visita', escala_agressiva: 'Escalar vencedor',
    escala_moderada: 'Escalar com cuidado', potencial_inexplorado: 'Dar exposição a quem converte', custo_curva_a: 'Cadastrar o custo da curva A' };
  // onde testar: a classe do Growth Engine em que a estratégia se aplica
  const ALVO_MUD = { foto: ['otimizacao_conversao'], titulo: ['otimizacao_conversao', 'potencial_inexplorado'], descricao: ['otimizacao_conversao'], preco: ['otimizacao_conversao', 'recuperacao'],
    cupom: ['otimizacao_conversao', 'recuperacao'], kit: ['escala_moderada', 'otimizacao_conversao'], frete: ['otimizacao_conversao'], variacao: ['otimizacao_conversao'], ads: ['potencial_inexplorado', 'escala_moderada'], outro: [] };
  const ALVO_ADS = { orcamento_mais: ['escala_agressiva', 'escala_moderada'], orcamento_menos: ['defesa_rentabilidade'], roas_mais: ['defesa_rentabilidade'], roas_menos: ['escala_agressiva', 'potencial_inexplorado'] };
  const num = v => v != null && v !== '' && Number.isFinite(+v) ? +v : null;
  const mediana = l => { const a = l.filter(v => v != null).sort((x, y) => x - y); if (!a.length) return null; const m = a.length >> 1; return Math.round((a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2) * 10) / 10; };
  const esc = t => String(t).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  // tira o que identifica: nomes de clientes/lojas, ids longos, valores em R$
  function anonimizar(txt, nomes = []) {
    let s = String(txt || '').slice(0, 280);
    for (const n of nomes.filter(x => x && String(x).trim().length >= 3).sort((a, b) => String(b).length - String(a).length)) s = s.replace(new RegExp(esc(String(n).trim()), 'gi'), '[cliente]');
    return s.replace(/\bR\$\s?[\d.,]+/gi, '[valor]').replace(/\b(MLB|MLA)?\d{6,}\b/gi, '[anúncio]').replace(/\s+/g, ' ').trim();
  }

  function acaoAds(d) {
    const bd = num(d?.budget_de), bp = num(d?.budget_para), rd = num(d?.roas_de), rp = num(d?.roas_para);
    if (bd != null && bp != null && bp !== bd) return bp > bd ? 'orcamento_mais' : 'orcamento_menos';
    if (rd != null && rp != null && rp !== rd) return rp > rd ? 'roas_mais' : 'roas_menos';
    return null;
  }

  // entrada: { experimentos, medicoesAds, acoes, nomes, agora }
  function build(e) {
    const { experimentos = [], medicoesAds = [], acoes = [], nomes = [], agora = Date.now() } = e || {};
    const grupos = new Map();
    const grupo = (id, base) => { if (!grupos.has(id)) grupos.set(id, { id, ...base, unidades: new Set(), n: 0, funcionou: 0, sem_efeito: 0, piorou: 0, inconclusivo: 0, efeitos: [], aprendizados: [], origens: {} }); return grupos.get(id); };

    for (const x of experimentos) {
      if (x.status !== 'concluido' || !x.conclusao || !MUD[x.mudanca]) continue;
      const mk = MKT[x.marketplace] ? x.marketplace : 'outro';
      const g = grupo(`lab:${x.mudanca}:${mk}`, { fonte: 'laboratorio', titulo: `${MUD[x.mudanca]} (${MKT[mk] || 'outros canais'})`, mudanca: x.mudanca, marketplace: mk, alvo: ALVO_MUD[x.mudanca] || [],
        execucao: 'Uma mudança por vez no anúncio, medindo o mesmo número de dias antes e depois e descontando o movimento da loja.' });
      g.unidades.add(String(x.cliente_id)); g.n++; g[x.conclusao]++;
      const m = x.medicao, v = m?.variacao ? (m.metrica === 'conversao' ? m.variacao.conversao : m.variacao.ajustada ?? m.variacao.faturamento) : null;
      if (x.conclusao !== 'inconclusivo') g.efeitos.push(num(v));
      if (x.aprendizado && x.conclusao !== 'inconclusivo') g.aprendizados.push(x.aprendizado);
      const origem = String(x.op_id || '').split(':')[0]; if (origem) g.origens[origem] = (g.origens[origem] || 0) + 1;
    }
    for (const l of medicoesAds) {
      const d = l.dados || {}, ve = d.medicao?.veredito, ac = acaoAds(d);
      if (!ac || !['melhorou', 'piorou', 'neutro'].includes(ve)) continue;
      const mk = MKT[d.marketplace] ? d.marketplace : 'ml';
      const g = grupo(`ads:${ac}:${mk}`, { fonte: 'ads', titulo: `${ADS[ac]} (${MKT[mk]})`, marketplace: mk, alvo: ALVO_ADS[ac] || [],
        execucao: 'Ajuste feito pelos agentes de ADS dentro dos limites da conta, medido 7 dias antes × 7 dias depois.' });
      g.unidades.add(String(l.conta_id)); g.n++; g[{ melhorou: 'funcionou', piorou: 'piorou', neutro: 'sem_efeito' }[ve]]++;
    }
    for (const a of acoes) {
      if (!['validada', 'sem_efeito'].includes(a.status) || !CENTRAL[a.tipo]) continue;
      const g = grupo(`central:${a.tipo}`, { fonte: 'central', titulo: CENTRAL[a.tipo], alvo: [a.tipo], execucao: 'Ação recomendada pela Central de oportunidades, executada pela equipe e validada pelo gestor.' });
      g.unidades.add(String(a.cliente_id)); g.n++; g[a.status === 'validada' ? 'funcionou' : 'sem_efeito']++;
    }

    const estrategias = [...grupos.values()].map(g => {
      const operacoes = g.unidades.size, decisivos = g.funcionou + g.sem_efeito + g.piorou;
      const aberto = operacoes >= MIN_OPERACOES;
      const taxa = decisivos ? Math.round(g.funcionou / decisivos * 100) : null;
      const status = !aberto || decisivos < MIN_DECISIVOS ? 'em_formacao' : taxa >= 60 ? 'validada' : taxa <= 30 ? 'nao_recomendada' : 'mista';
      const limitacoes = [
        'Resultado observacional (antes × depois), sem grupo de controle aleatório.',
        g.fonte === 'central' ? 'A validação é a avaliação do gestor, não uma medição automática.' : null,
        g.fonte === 'ads' ? 'Mede a conta ou campanha inteira, não um produto.' : null,
        g.inconclusivo ? `${g.inconclusivo} teste(s) inconclusivo(s) ficaram fora da taxa.` : null,
        !aberto ? `Precisa de resultado em pelo menos ${MIN_OPERACOES} operações para mostrar os números.` : null,
      ].filter(Boolean);
      const base = { id: g.id, fonte: g.fonte, titulo: g.titulo, marketplace: g.marketplace || null, mudanca: g.mudanca || null, alvo: g.alvo, execucao: g.execucao, status, n: g.n, limitacoes };
      if (!aberto) return { ...base, operacoes: null, funcionou: null, sem_efeito: null, piorou: null, inconclusivo: null, taxa: null, efeito_mediano: null, contexto: null, aprendizados: [] };
      const origem = Object.entries(g.origens).sort((a, b) => b[1] - a[1])[0];
      return { ...base, operacoes, funcionou: g.funcionou, sem_efeito: g.sem_efeito, piorou: g.piorou, inconclusivo: g.inconclusivo, taxa, efeito_mediano: mediana(g.efeitos),
        contexto: origem ? `Mais testada em anúncios de "${CENTRAL[origem[0]] || origem[0]}".` : null,
        aprendizados: [...new Set(g.aprendizados.map(t => anonimizar(t, nomes)).filter(t => t.length >= 8))].slice(0, 3) };
    }).sort((a, b) => ({ validada: 0, mista: 1, nao_recomendada: 2, em_formacao: 3 }[a.status] - { validada: 0, mista: 1, nao_recomendada: 2, em_formacao: 3 }[b.status]) || (b.taxa ?? -1) - (a.taxa ?? -1) || b.n - a.n);

    return { versao: 1, em: agora, min_operacoes: MIN_OPERACOES, estrategias,
      resumo: { total: estrategias.length, validadas: estrategias.filter(s => s.status === 'validada').length, em_formacao: estrategias.filter(s => s.status === 'em_formacao').length,
        testes: estrategias.reduce((s, x) => s + x.n, 0) } };
  }

  // estratégias validadas que se aplicam às classes de produto de um cliente → texto para o plano
  function paraCliente(bib, classes) {
    const out = [];
    for (const s of bib?.estrategias || []) {
      if (s.status !== 'validada') continue;
      const alvo = (s.alvo || []).find(c => (classes?.[c] || 0) > 0);
      if (!alvo) continue;
      out.push({ id: s.id, titulo: s.titulo, classe: alvo, produtos: classes[alvo],
        texto: `${s.titulo}: funcionou em ${s.funcionou} de ${s.funcionou + s.sem_efeito + s.piorou} testes em ${s.operacoes} operações da carteira${s.efeito_mediano != null ? ` (efeito típico ${s.efeito_mediano > 0 ? '+' : ''}${String(s.efeito_mediano).replace('.', ',')}%)` : ''}. Testar em ${classes[alvo]} produto(s) deste cliente.` });
      if (out.length >= 4) break;
    }
    return out;
  }

  const api = { build, paraCliente, anonimizar, MIN_OPERACOES, MIN_DECISIVOS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.GLRColetiva = api;
})(typeof window !== 'undefined' ? window : null);
