'use strict';
// ============================================================
// GLR — Agente Operacional Executor: política e portão de escrita
// ------------------------------------------------------------
// Toda escrita automática dos agentes (Ads Shopee e ML, estoque, promoções,
// respostas a compradores) já passa por um portão antes de ir ao marketplace
// (decidirGestorIA). Este módulo é esse portão para todos os clientes:
//   1. botão de emergência global e por cliente: nenhuma escrita;
//   2. modo do cliente: 'atual' (agentes como sempre), 'simulacao' (só
//      registra o que faria, com antes → depois e motivo) ou 'real' (executa
//      dentro dos limites; acima deles vai para aprovação na Caixa de decisões);
//   3. frentes ligadas por cliente e limites: subida máxima de orçamento,
//      teto de orçamento diário por campanha, variação máxima de ROAS e de
//      preço, piso de margem;
//   4. o que é sempre da equipe: reclamação, mediação, devolução, reembolso,
//      disputa e reputação — o agente nunca executa sozinho.
// As regras da Zion (piloto em R$, _gestor-ia-comando) continuam valendo antes.
// A política de cada cliente fica na tabela glr_cliente_politica (api/_executor-politica.js),
// a mesma dos agentes novos; quem não tem linha ativa lá segue o que estava em glr_storage
// 'glr_executor', que também guarda o botão de emergência geral. ADS que já rodava
// sozinho só muda de modo se a política disser (campo ads_atual).
// O registro é o glr_agente_log (origem 'executor'): simulado e segurado ficam lá, e o que
// pede aprovação usa o mesmo formato das sugestões, então a Caixa de decisões aprova e executa.
// ============================================================
const CHAVE = 'glr_executor';
const MODOS = ['atual', 'simulacao', 'real'];
const FRENTES = ['ads', 'preco', 'promocoes', 'estoque', 'atendimento', 'anuncios'];
const LIMITES = { orcamento_subida_max_pct: 20, orcamento_dia_max: null, roas_variacao_max_pct: 40, preco_variacao_max_pct: 10, margem_minima_pct: 8 };
const ESCALAR = new Set(['reclamacao', 'mediacao', 'devolucao', 'reembolso', 'disputa', 'reputacao', 'cancelamento']);
const FRENTE_DA_ACAO = {
  orcamento: 'ads', roas: 'ads', pausar: 'ads', retomar: 'ads',
  pausar_anuncio: 'ads', pausar_campanha: 'ads', ativar_anuncio: 'ads', ativar_campanha: 'ads', subir_roas: 'ads', baixar_roas: 'ads', subir_orcamento: 'ads', baixar_orcamento: 'ads',
  preco: 'preco', promocao_rascunho: 'promocoes', promocao: 'promocoes', estoque_espelho: 'estoque',
  responder_pergunta: 'atendimento', mensagem_pos_venda: 'atendimento', anuncio: 'anuncios',
};
const NOMES = { ads: 'Ads', preco: 'Preço', promocoes: 'Promoções', estoque: 'Estoque', atendimento: 'Pré-venda', anuncios: 'Anúncios' };
const num = v => (typeof v === 'number' || (typeof v === 'string' && v.trim())) && Number.isFinite(Number(v)) ? Number(v) : null;
const brl = v => 'R$ ' + Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pct = v => String(Math.round(v * 10) / 10).replace('.', ',') + '%';

// linha = glr_cliente_politica do cliente; frente = 'ads' usa o modo próprio do ADS atual
function politicaCliente(doc, cli, linha = null, frente = null) {
  const p = doc?.padrao || {}, c = (doc?.clientes || {})[String(cli)] || {};
  const modo = MODOS.includes(c.modo) ? c.modo : MODOS.includes(p.modo) ? p.modo : 'atual';
  const frentes = Object.fromEntries(FRENTES.map(f => [f, (c.frentes || {})[f] ?? (p.frentes || {})[f] ?? true]));
  const limites = { ...LIMITES };
  for (const k of Object.keys(LIMITES)) { const v = num((c.limites || {})[k]) ?? num((p.limites || {})[k]); if (v != null) limites[k] = v; }
  const base = { modo, kill: !!c.kill || !!linha?.kill_switch, frentes, limites, global_kill: !!doc?.global?.kill };
  if (!linha?.ativo) return base;
  if (frente === 'ads') return { ...base, modo: linha.ads_atual === 'simulacao' ? 'simulacao' : 'atual' };
  const tem = a => (linha.agentes || []).includes(a);
  return { ...base, modo: linha.dry_run === false ? 'real' : 'simulacao',
    frentes: { ...frentes, preco: tem('preco'), promocoes: tem('promocao'), atendimento: tem('prevenda'), anuncios: tem('anuncio') },
    limites: { ...limites, preco_variacao_max_pct: num(linha.variacao_preco_max_pct) ?? limites.preco_variacao_max_pct, margem_minima_pct: num(linha.margem_minima_pct) ?? limites.margem_minima_pct } };
}

// Decide uma escrita. Devolve { ok, estado, codigo, motivo }:
// estado 'legado' (agentes de sempre), 'executar', 'simulado', 'aprovacao' ou 'bloqueado'.
function decidir(pol, { acao, de, para, margemDepois, categoria } = {}) {
  const r = (ok, estado, codigo, motivo) => ({ ok, estado, codigo, motivo });
  if (pol.global_kill) return r(false, 'bloqueado', 'kill_global', 'Botão de emergência geral ligado: nenhuma escrita nas contas.');
  if (pol.kill) return r(false, 'bloqueado', 'kill_conta', 'Botão de emergência deste cliente ligado: nenhuma escrita na conta.');
  if (pol.modo === 'atual') return r(true, 'legado', 'modo_atual', 'Cliente fora do executor: agentes seguem as regras de sempre.');
  const frente = FRENTE_DA_ACAO[acao];
  if (!frente) return r(false, 'aprovacao', 'acao_desconhecida', 'Ação que o executor não conhece: vai para a equipe.');
  if (!pol.frentes[frente]) return r(false, 'bloqueado', 'frente_desligada', `A frente ${NOMES[frente]} está desligada para este cliente.`);
  if (ESCALAR.has(categoria)) return r(false, 'aprovacao', 'escalar', 'Reclamação, mediação, devolução, reembolso, disputa ou reputação: sempre com a equipe.');
  if (pol.modo === 'simulacao') return r(false, 'simulado', 'simulacao', 'Modo simulação: registrado, nada foi alterado na conta.');
  const L = pol.limites, a = num(de), b = num(para);
  if (acao === 'orcamento' || acao === 'subir_orcamento' || acao === 'baixar_orcamento') {
    if (a == null || b == null || a <= 0 || b <= 0) return r(false, 'aprovacao', 'valores_sem_base', 'Orçamento atual ou proposto sem valor válido.');
    if (b > a && (b - a) / a * 100 > L.orcamento_subida_max_pct) return r(false, 'aprovacao', 'subida_acima', `Sobe ${pct((b - a) / a * 100)}, acima do limite de ${pct(L.orcamento_subida_max_pct)} por vez.`);
    if (b > a && L.orcamento_dia_max != null && b > L.orcamento_dia_max) return r(false, 'aprovacao', 'teto_dia', `Orçamento de ${brl(b)} por dia passa do teto de ${brl(L.orcamento_dia_max)} por campanha.`);
  }
  if (acao === 'roas' || acao === 'subir_roas' || acao === 'baixar_roas') {
    if (a == null || b == null || a <= 0 || b <= 0) return r(false, 'aprovacao', 'valores_sem_base', 'ROAS atual ou proposto sem valor válido.');
    if (Math.abs(b - a) / a * 100 > L.roas_variacao_max_pct) return r(false, 'aprovacao', 'roas_acima', `Muda o ROAS em ${pct(Math.abs(b - a) / a * 100)}, acima do limite de ${pct(L.roas_variacao_max_pct)}.`);
  }
  if (acao === 'preco') {
    if (a == null || b == null || a <= 0 || b <= 0) return r(false, 'aprovacao', 'valores_sem_base', 'Preço atual ou proposto sem valor válido.');
    if (Math.abs(b - a) / a * 100 > L.preco_variacao_max_pct) return r(false, 'aprovacao', 'preco_acima', `Muda o preço em ${pct(Math.abs(b - a) / a * 100)}, acima do limite de ${pct(L.preco_variacao_max_pct)}.`);
  }
  if (acao === 'preco' || acao === 'promocao' || acao === 'promocao_rascunho') {
    const m = num(margemDepois);
    if (m == null) return r(false, 'aprovacao', 'margem_sem_base', 'Sem custo cadastrado para confirmar a margem: vai para a equipe.');
    if (m < L.margem_minima_pct) return r(false, 'aprovacao', 'margem_abaixo', `A margem ficaria em ${pct(m)}, abaixo do piso de ${pct(L.margem_minima_pct)}.`);
  }
  if (acao === 'estoque_espelho') return r(false, 'aprovacao', 'estoque_humano', 'Mudança de estoque na conta pede confirmação da equipe.');
  return r(true, 'executar', 'dentro_dos_limites', 'Dentro da política e dos limites do cliente.');
}

// Formato da sugestão que a Caixa de decisões já sabe aprovar (js/acoes-agente.js)
function dadosSugestao(input) {
  const d = { executor: true, marketplace: input.mkt, proposta: input.acao, alvo: String(input.alvo ?? '').slice(0, 60) };
  const cid = /^\d{1,16}$/.test(String(input.alvo ?? '')) ? Number(input.alvo) : null;
  if (input.mkt === 'shopee' && cid != null) {
    d.campaign_id = cid;
    if (input.acao === 'orcamento') Object.assign(d, { budget_atual: num(input.de), budget_sugerido: num(input.para) });
    if (input.acao === 'roas') Object.assign(d, { roas_atual: num(input.de), roas_sugerido: num(input.para) });
    if (input.acao === 'pausar') d.pausar = true;
    if (input.acao === 'retomar') d.retomar = true;
  }
  if (input.acao === 'preco' && input.item_id) Object.assign(d, { item_id: input.item_id, model_id: input.model_id, preco_atual: num(input.de), preco_sugerido: num(input.para) });
  return d;
}

// Portão para os agentes. base = portão anterior (regras da Zion); deps leem a base.
function criarPortao({ sbSelect, sbInsert, base = null, agora = () => Date.now() }) {
  let cacheDoc = null, cacheVinc = null, cachePol = null;
  // Sem conseguir ler a política (duas tentativas), nada é escrito: é ela que guarda o botão de emergência.
  const lerLinha = async cli => {
    if (!cachePol || agora() - cachePol.em > 60e3) {
      const ler = () => require('./_executor-politica').ler(sbSelect);
      cachePol = { em: agora(), v: new Map((await ler().catch(ler)).map(p => [String(p.cliente_id), p])) };
    }
    return cachePol.v.get(String(cli)) || null;
  };
  const lerDoc = async () => {
    if (!cacheDoc || agora() - cacheDoc.em > 60e3) cacheDoc = { em: agora(), v: (await sbSelect('glr_storage', `chave=eq.${CHAVE}&select=dados`).catch(() => []))[0]?.dados || null };
    return cacheDoc.v;
  };
  const clienteDa = async conta => {
    if (!cacheVinc || agora() - cacheVinc.em > 5 * 60e3) {
      const v = (await sbSelect('glr_storage', 'chave=eq.glr_mc_vinculos&select=dados').catch(() => []))[0]?.dados || {};
      const m = new Map();
      for (const [cli, arr] of Object.entries(v)) for (const c of arr || []) for (const id of [c.external_id, c.param_to_use?.shopId, c.param_to_use?.meliUserId]) if (id != null) m.set(String(id), { cli, nome: c.nome || null });
      cacheVinc = { em: agora(), m };
    }
    return cacheVinc.m.get(String(conta)) || null;
  };
  const vistos = new Set();
  return async input => {
    const anterior = base ? await base(input) : { ok: true };
    if (!anterior.ok) return anterior; // a regra mais estrita vence
    const doc = await lerDoc(), cli = await clienteDa(input.conta);
    if (!cli) return anterior; // conta sem cliente: nada muda
    let linha;
    try { linha = await lerLinha(cli.cli); }
    catch (_) { cachePol = null; return { ok: false, piloto: anterior.piloto, executor: 'bloqueado', codigo: 'politica_indisponivel', motivo: 'Não consegui ler a política do cliente: por segurança, nada foi alterado.' }; }
    if (!doc && !linha) return anterior; // sem política gravada: nada muda
    const pol = politicaCliente(doc, cli.cli, linha, FRENTE_DA_ACAO[input.acao]), d = decidir(pol, input);
    if (d.estado === 'legado' || d.estado === 'executar') return { ...anterior, ok: true, executor: d.estado, motivo: d.estado === 'executar' ? d.motivo : anterior.motivo };
    if (!input.simular) {
      const chave = ['executor', input.conta, input.acao, input.alvo ?? '-', input.para ?? '-', d.codigo].join(':');
      const dia = new Date(agora() - 3 * 36e5).toISOString().slice(0, 10);
      if (!vistos.has(chave)) {
        vistos.add(chave);
        try {
          const ja = await sbSelect('glr_agente_log', `conta_id=eq.${encodeURIComponent(input.conta)}&origem=eq.executor&criado_em=gte.${encodeURIComponent(dia + 'T03:00:00Z')}&dados->>chave=eq.${encodeURIComponent(chave)}&select=id&limit=1`);
          if (!Array.isArray(ja) || !ja.length) {
            const frente = NOMES[FRENTE_DA_ACAO[input.acao]] || 'Agente';
            const oQue = descrever(input);
            await sbInsert('glr_agente_log', {
              conta_id: String(input.conta), cliente_nome: input.cliente_nome || null,
              tipo: d.estado === 'aprovacao' ? 'alerta' : 'sistema',
              titulo: (d.estado === 'simulado' ? `Simulação ${frente}: faria ` : d.estado === 'aprovacao' ? `Sugestão de ${frente}: ` : `Segurado ${frente}: `) + oQue,
              explicacao: [input.motivo, d.motivo].filter(Boolean).join(' '),
              resultado: d.estado === 'aprovacao' ? 'so_alerta' : d.estado === 'simulado' ? 'simulado' : 'bloqueado', origem: 'executor',
              dados: { ...dadosSugestao(input), chave, cliente_id: cli.cli, frente: FRENTE_DA_ACAO[input.acao] || null, estado: d.estado, politica: d.codigo, antes: input.de ?? null, depois: input.para ?? null, modo: pol.modo },
            });
          }
        } catch (_) { /* sem o registro, a escrita continua segurada */ }
      }
    }
    return { ok: false, piloto: anterior.piloto, executor: d.estado, codigo: d.codigo, motivo: d.motivo };
  };
}

function descrever(i) {
  const alvo = i.nome || i.alvo || '';
  const ab = (u, f) => i.de != null && i.para != null ? ` ${f(i.de)} → ${f(i.para)}` : '';
  switch (i.acao) {
    case 'orcamento': case 'subir_orcamento': case 'baixar_orcamento': return `orçamento${ab(0, v => 'R$ ' + v)} — ${alvo}`;
    case 'roas': case 'subir_roas': case 'baixar_roas': return `ROAS${ab(0, v => v)} — ${alvo}`;
    case 'pausar': case 'pausar_campanha': case 'pausar_anuncio': return `pausar — ${alvo}`;
    case 'retomar': case 'ativar_campanha': case 'ativar_anuncio': return `retomar — ${alvo}`;
    case 'preco': return `preço${ab(0, v => brl(v))} — ${alvo}`;
    case 'promocao': case 'promocao_rascunho': return `promoção — ${alvo}`;
    case 'estoque_espelho': return `estoque — ${alvo}`;
    case 'responder_pergunta': return `responder pergunta — ${alvo}`;
    case 'mensagem_pos_venda': return `responder mensagem — ${alvo}`;
    case 'anuncio': return `título novo — ${alvo}`;
    default: return `${i.acao} — ${alvo}`;
  }
}

module.exports = { CHAVE, MODOS, FRENTES, LIMITES, ESCALAR, FRENTE_DA_ACAO, politicaCliente, decidir, dadosSugestao, criarPortao, descrever };
