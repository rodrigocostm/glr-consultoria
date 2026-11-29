// ============================================================
// GLR Consultoria — Fábrica de novos produtos e anúncios (Growth Engine, Fase 3)
// ------------------------------------------------------------
// Pipeline de 11 etapas por cliente (tabela glr_growth_produtos), da oportunidade
// à escala. Este módulo é puro (tela e Gerente usam):
//  • ETAPAS e as travas de cada uma (custos pede custo e preço; aprovação pede a
//    nota do cliente; cadastro pede o anúncio publicado);
//  • sugestoes: ideias prontas a partir do que o sistema já mede, sem inventar:
//    Agente de Expansão (produto que vende e falta num canal) e Radar de
//    concorrência (termo em alta na categoria de um produto curva A);
//  • resultado: faturamento, unidades e lucro dos anúncios lançados (glr_pedidos);
//    lucro só com margem conhecida;
//  • meta de lançamentos pela capacidade real do cliente (ritmo dos últimos 180
//    dias; sem histórico, uma referência marcada como tal).
// Nada aqui publica anúncio: o cadastro é feito pela equipe (Central de Anúncios).
// ============================================================
(function (root) {
  const ETAPAS = [
    { id: 'oportunidade', t: 'Oportunidade identificada' }, { id: 'mercado', t: 'Análise de mercado' },
    { id: 'viabilidade', t: 'Validação de viabilidade' }, { id: 'custos', t: 'Custos e margem' },
    { id: 'aprovacao', t: 'Aprovação do cliente' }, { id: 'desenvolvimento', t: 'Desenvolvimento do produto' },
    { id: 'conteudo', t: 'Imagens e conteúdo' }, { id: 'cadastro', t: 'Cadastro do anúncio' },
    { id: 'lancamento', t: 'Lançamento' }, { id: 'validacao', t: 'Validação comercial' }, { id: 'escala', t: 'Escala' },
  ];
  const TIPOS = { novo: 'Produto novo', exclusivo: 'Produto exclusivo', kit: 'Kit', combinacao: 'Combinação', variacao: 'Variação', cor: 'Nova cor', medida: 'Nova medida',
    faixa_preco: 'Nova faixa de preço', marketplace: 'Outro marketplace', complementar: 'Produto complementar', demanda: 'Demanda crescente' };
  const MKT = { ml: 'Mercado Livre', shopee: 'Shopee', tiktok: 'TikTok Shop', amazon: 'Amazon', magalu: 'Magalu', shein: 'Shein' };
  const idx = id => ETAPAS.findIndex(e => e.id === id);
  const r2 = v => Math.round(v * 100) / 100, r1 = v => Math.round(v * 10) / 10;
  const diaBRT = iso => new Date(Date.parse(iso) - 3 * 3600e3).toISOString().slice(0, 10);

  // margem bruta (%) pelo custo e preço informados, antes de taxas e ADS
  const margemBruta = p => p?.custo_unit > 0 && p?.preco_alvo > 0 ? r1((1 - p.custo_unit / p.preco_alvo) * 100) : null;

  // pode mudar de etapa? avança uma por vez; volta para qualquer anterior (com nota)
  function mover(p, para, nota) {
    const de = idx(p?.etapa), a = idx(para);
    if (de < 0 || a < 0) return { ok: false, motivo: 'Etapa inválida.' };
    if (a === de) return { ok: false, motivo: 'Já está nesta etapa.' };
    if (a < de) return String(nota || '').trim() ? { ok: true } : { ok: false, motivo: 'Diga por que voltou de etapa.' };
    if (a > de + 1) return { ok: false, motivo: 'Avance uma etapa por vez.' };
    if (p.etapa === 'custos' && margemBruta(p) == null) return { ok: false, motivo: 'Informe o custo unitário e o preço alvo para fechar a análise de custos.' };
    if (p.etapa === 'aprovacao' && !String(nota || '').trim()) return { ok: false, motivo: 'Registre como o cliente aprovou (quem e quando).' };
    if (p.etapa === 'cadastro' && !(p.item_ids || []).length) return { ok: false, motivo: 'Ligue o anúncio publicado (código do anúncio) antes de lançar.' };
    return { ok: true, lancar: para === 'lancamento' };
  }

  // ideias a partir das medições do sistema; `existentes` = origem_ref já no pipeline
  function sugestoes({ expansao, concorrencia = [], existentes = [] } = {}) {
    const ja = new Set(existentes.filter(Boolean)), out = [];
    for (const o of (expansao?.oportunidades || []).slice(0, 12)) {
      const ref = `exp:${o.alvo}:${o.fonte?.item_id || o.nome}`; if (ja.has(ref)) continue;
      out.push({ origem: 'expansao', origem_ref: ref, tipo: 'marketplace', titulo: `${String(o.nome).slice(0, 80)} no ${MKT[o.alvo] || o.alvo}`, marketplace: o.alvo,
        descricao: `Vendeu ${o.unid30} un. (R$ ${Math.round(o.receita30).toLocaleString('pt-BR')}) em 30 dias nos canais atuais e ainda não está no ${MKT[o.alvo] || o.alvo}. Estimativa do Agente de Expansão: ~${String(o.unid_est).replace('.', ',')} un./mês${o.temConta ? '' : ' (o cliente ainda não tem conta nesse canal)'}.`,
        fonte: `Agente de Expansão de canais, ${expansao.em ? new Date(expansao.em).toLocaleDateString('pt-BR') : ''}`, peso: o.receita_est || 0 });
    }
    for (const c of concorrencia) for (const p of c.cursor?.produtos || []) for (const a of p.achados || []) {
      if (a.tipo !== 'termo_em_alta') continue;
      const ref = `conc:${String(a.termo).toLowerCase()}`; if (ja.has(ref) || out.some(x => x.origem_ref === ref)) continue;
      out.push({ origem: 'concorrencia', origem_ref: ref, tipo: 'demanda', titulo: `Demanda crescente: "${a.termo}"`, marketplace: 'ml', conta_id: c.conta_id,
        descricao: `Busca em alta na categoria de "${String(p.produto?.titulo || '').slice(0, 70)}", produto curva A do cliente. Avaliar variação, medida ou produto novo que atenda esse termo.`,
        fonte: `${a.fonte}, consulta de ${new Date(a.consultado_em).toLocaleDateString('pt-BR')}`, peso: (p.produto?.receita30 || 0) * 0.1 });
    }
    return out.sort((a, b) => b.peso - a.peso).slice(0, 10);
  }

  // faturamento dos anúncios lançados: pedidos = [{ criado_em, itens: [{ item_id, qtd, preco }] }]
  function resultado(p, pedidos, { margem = null, hoje } = {}) {
    if (!p?.lancado_em || !(p.item_ids || []).length) return null;
    const ids = new Set(p.item_ids.map(String)), d30 = hoje ? new Date(Date.parse(`${hoje}T12:00:00Z`) - 30 * 864e5).toISOString().slice(0, 10) : null;
    let un = 0, fat = 0, ped = 0, un30 = 0, fat30 = 0;
    for (const o of pedidos || []) {
      const d = diaBRT(o.criado_em); if (d < p.lancado_em) continue;
      let tem = false;
      for (const it of o.itens || []) {
        if (!ids.has(String(it.item_id))) continue;
        const q = parseInt(it.qtd) || 1, v = (parseFloat(it.preco) || 0) * q; un += q; fat += v; tem = true;
        if (d30 && d > d30) { un30 += q; fat30 += v; }
      }
      if (tem) ped++;
    }
    const dias = hoje ? Math.max(1, Math.round((Date.parse(`${hoje}T12:00:00Z`) - Date.parse(`${p.lancado_em}T12:00:00Z`)) / 864e5)) : null;
    return { desde: p.lancado_em, dias, pedidos: ped, unidades: un, faturamento: r2(fat), unidades30: un30, faturamento30: r2(fat30),
      margem, lucro: margem == null ? null : r2(fat * margem / 100), sem_custo: margem == null };
  }

  // meta de lançamentos para os próximos 90 dias pela capacidade real do cliente
  function meta(produtos, { canaisComConta = 1, hoje } = {}) {
    const ref = Date.parse(`${hoje || new Date().toISOString().slice(0, 10)}T12:00:00Z`);
    const lancados180 = (produtos || []).filter(p => p.lancado_em && ref - Date.parse(`${p.lancado_em}T12:00:00Z`) <= 180 * 864e5).length;
    const andamento = (produtos || []).filter(p => p.status === 'ativo' && idx(p.etapa) < idx('lancamento')).length;
    const ritmo = lancados180 / 2; // por 90 dias
    const alvo = lancados180 ? Math.max(1, Math.ceil(ritmo * 1.2)) : Math.min(3, Math.max(1, canaisComConta));
    return { lancamentos_90d: alvo, referencia: !lancados180, ritmo_90d: r1(ritmo), lancados_180d: lancados180, em_andamento: andamento,
      texto: lancados180 ? `Ritmo dos últimos 180 dias: ${String(r1(ritmo)).replace('.', ',')} lançamento(s) a cada 90 dias. Meta: ${alvo} (20% acima do ritmo).`
        : `Sem lançamento registrado nos últimos 180 dias. Referência inicial: ${alvo} (1 por canal com conta, até 3), para ajustar com o cliente.`,
      cheio: andamento > alvo * 3 };
  }

  function resumo(produtos) {
    const ativos = (produtos || []).filter(p => p.status === 'ativo');
    const porEtapa = Object.fromEntries(ETAPAS.map(e => [e.id, ativos.filter(p => p.etapa === e.id).length]));
    const lancados = (produtos || []).filter(p => p.lancado_em);
    return { ativos: ativos.length, porEtapa, lancados: lancados.length, faturamento: r2(lancados.reduce((s, p) => s + (p.resultado?.faturamento || 0), 0)),
      lucro: lancados.some(p => p.resultado?.lucro != null) ? r2(lancados.reduce((s, p) => s + (p.resultado?.lucro || 0), 0)) : null };
  }

  const api = { ETAPAS, TIPOS, MKT, idx, margemBruta, mover, sugestoes, resultado, meta, resumo };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.GLRFabrica = api;
})(typeof window !== 'undefined' ? window : null);
