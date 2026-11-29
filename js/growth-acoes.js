// ============================================================
// GLR Consultoria — Growth Engine: status das oportunidades
// ------------------------------------------------------------
// Uma regra só para guardar o que a equipe decidiu sobre cada oportunidade
// (Central de oportunidades e Caixa de decisões chamam daqui):
// nova → aprovada → em execução → executada → validada / sem efeito, ou
// descartada. Ao aprovar ou executar, grava a linha de base do produto (para
// medir depois) e cada mudança entra no histórico (quem, quando, de → para).
// Guarda em glr_growth_acoes (supabase-growth-acoes.sql). Enquanto a tabela
// não existir, guarda só neste navegador e a tela avisa (st.local).
// ============================================================
(function (root) {
  const K_LOCAL = 'glr_growth_status_v1';
  const STATUS = {
    nova: 'Nova', aprovada: 'Aprovada', em_execucao: 'Em execução', executada: 'Executada',
    validada: 'Resultado comprovado', sem_efeito: 'Sem efeito', descartada: 'Descartada',
  };
  const ABERTOS = ['nova', 'aprovada', 'em_execucao'];
  const st = { local: false, mapa: new Map(), carregado: 0 };
  const lerLocal = () => { try { return JSON.parse(localStorage.getItem(K_LOCAL) || '{}') || {}; } catch (e) { return {}; } };
  const gravarLocal = m => { try { localStorage.setItem(K_LOCAL, JSON.stringify(m)); } catch (e) {} };
  const tabelaFalta = e => /42P01|PGRST205|does not exist|Could not find the table/i.test(String(e?.code || '') + ' ' + String(e?.message || ''));

  async function carregar(forcar) {
    if (!forcar && st.carregado && Date.now() - st.carregado < 60000) return st.mapa;
    const mapa = new Map();
    try {
      const { data, error } = await _sb.from('glr_growth_acoes').select('*').order('atualizado_em', { ascending: false }).limit(5000);
      if (error) throw error;
      for (const r of data || []) mapa.set(r.id, r);
      st.local = false;
    } catch (e) {
      if (!tabelaFalta(e)) console.warn('[growth] status:', e.message || e);
      st.local = true;
      for (const [id, r] of Object.entries(lerLocal())) mapa.set(id, r);
    }
    st.mapa = mapa; st.carregado = Date.now();
    return mapa;
  }

  const statusDe = id => st.mapa.get(id)?.status || 'nova';

  // op: oportunidade do motor (ou o registro salvo, quando ela já saiu do cálculo do dia)
  async function salvar(op, para, extra = {}) {
    const atual = st.mapa.get(op.id), de = atual?.status || 'nova';
    let por = null;
    try { por = (await _sb.auth.getUser())?.data?.user?.email || null; } catch (e) {}
    const agora = new Date().toISOString();
    const historico = [...(atual?.historico || []), { em: agora, por, de, para, nota: extra.nota || null }].slice(-50);
    const linhaBase = atual?.linha_base || (['aprovada', 'em_execucao', 'executada'].includes(para) ? { ...(op.linha_base || {}), registrada_em: agora } : null);
    const reg = {
      id: op.id, cliente_id: String(op.cliente_id || atual?.cliente_id || ''), marketplace: op.mkt || atual?.marketplace || null, conta_id: op.conta || atual?.conta_id || null,
      produto_id: op.produto_id ?? atual?.produto_id ?? null, tipo: op.tipo || atual?.tipo, titulo: op.titulo || op.acao_titulo || atual?.titulo || null,
      status: para, responsavel: extra.responsavel ?? atual?.responsavel ?? null, prazo: extra.prazo ?? atual?.prazo ?? null,
      potencial_faturamento: op.potencial_faturamento ?? atual?.potencial_faturamento ?? null, potencial_lucro: op.potencial_lucro ?? atual?.potencial_lucro ?? null,
      linha_base: linhaBase, resultado: extra.resultado ?? atual?.resultado ?? null, historico, atualizado_em: agora,
    };
    if (!st.local) {
      const { error } = await _sb.from('glr_growth_acoes').upsert(reg, { onConflict: 'id' });
      if (error) { if (!tabelaFalta(error)) throw error; st.local = true; }
    }
    if (st.local) { const m = lerLocal(); m[reg.id] = reg; gravarLocal(m); }
    st.mapa.set(reg.id, reg);
    return reg;
  }

  const api = { STATUS, ABERTOS, carregar, salvar, statusDe, estado: st };
  if (root) root.GLRGrowthAcoes = api;
})(typeof window !== 'undefined' ? window : null);
