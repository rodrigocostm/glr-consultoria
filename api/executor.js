'use strict';
// Painel: leitura, limites, simulação/ao vivo, desfazer, aprovar e custo.
const { requireStaff } = require('./_auth');
const regras = require('./_executor-regras');
const fila = require('./_executor-fila');
const motor = require('./_executor-aplicar');

function num(v) { const n = Number(v); return Number.isFinite(n) ? n : 0; }

async function somarPedidos(contas, ini, fim, custos) {
  if (!contas.length) return { vendas: 0, repasse: 0, margem: null, cobertura: 0 };
  const ids = contas.map(c => encodeURIComponent(c.id)).join(',');
  let off = 0, vendas = 0, repasse = 0, margemNum = 0, margemDen = 0, itens = 0, comCusto = 0;
  while (off < 8000) {
    const rows = await fila.select('glr_pedidos', `conta_id=in.(${ids})&situacao=eq.valido&criado_em=gte.${encodeURIComponent(ini)}&criado_em=lt.${encodeURIComponent(fim)}&select=valor_bruto,liquido,itens&limit=1000&offset=${off}`);
    for (const p of rows) {
      vendas += num(p.valor_bruto);
      if (p.liquido != null) repasse += num(p.liquido);
      for (const it of p.itens || []) {
        itens++;
        const custo = custos?.porId?.[String(it.item_id || '')] || custos?.porSku?.[String(it.sku || '').trim().toUpperCase()];
        const qtd = num(it.qtd) || 1;
        const receita = num(it.preco) * qtd;
        if (!(custo > 0) || p.liquido == null || !(p.valor_bruto > 0) || !(receita > 0)) continue;
        comCusto++;
        margemNum += num(p.liquido) * (receita / num(p.valor_bruto)) - custo * qtd;
        margemDen += receita;
      }
    }
    if (rows.length < 1000) break;
    off += 1000;
  }
  return { vendas: Math.round(vendas), repasse: Math.round(repasse), margem: margemDen > 0 ? Math.round(margemNum / margemDen * 1000) / 10 : null, cobertura: itens ? Math.round(comCusto / itens * 100) : 0 };
}

async function somarAds(contas, ini, fim) {
  if (!contas.length) return { gasto_ads: 0, gmv_ads: 0 };
  const ids = contas.map(c => encodeURIComponent(c.id)).join(',');
  const rows = await fila.select('glr_ads_diario', `conta_id=in.(${ids})&data=gte.${ini.slice(0, 10)}&data=lt.${fim.slice(0, 10)}&select=gasto,gmv_ads&limit=5000`).catch(() => []);
  return { gasto_ads: Math.round(rows.reduce((s, r) => s + num(r.gasto), 0)), gmv_ads: Math.round(rows.reduce((s, r) => s + num(r.gmv_ads), 0)) };
}

async function somarIa(contas, ini, fim) {
  const ids = contas.map(c => encodeURIComponent(c.id)).join(',');
  const filtro = ids ? `or=(conta_id.in.(${ids}),origem.eq.executor)&` : 'origem=eq.executor&';
  const rows = await fila.select('glr_ia_uso', `${filtro}criado_em=gte.${encodeURIComponent(ini)}&criado_em=lt.${encodeURIComponent(fim)}&select=entrada,saida,cache_leitura,cache_escrita&limit=5000`).catch(() => []);
  const ia = { entrada: 0, saida: 0, cache_leitura: 0, cache_escrita: 0, tokens: 0 };
  for (const r of rows || []) {
    ia.entrada += num(r.entrada); ia.saida += num(r.saida); ia.cache_leitura += num(r.cache_leitura); ia.cache_escrita += num(r.cache_escrita);
  }
  ia.tokens = ia.entrada + ia.saida + ia.cache_leitura + ia.cache_escrita;
  return ia;
}

async function roiDe(politica, contas) {
  if (!politica.piloto_inicio) return { pronto: false, motivo: 'Defina a data de início do piloto para comparar o antes e o depois.' };
  const tab = await fila.select('glr_sku_custo', `cliente_id=eq.${encodeURIComponent(politica.cliente_id)}&select=item_id,sku,custo&limit=5000`).catch(() => []);
  const custos = { porId: {}, porSku: {} };
  for (const r of tab || []) {
    if (r.item_id) custos.porId[r.item_id] = num(r.custo);
    if (r.sku) custos.porSku[String(r.sku).toUpperCase()] = num(r.custo);
  }
  const inicio = new Date(`${politica.piloto_inicio}T03:00:00.000Z`);
  const dias = Math.min(30, Math.max(1, Math.round((Date.now() - inicio.getTime()) / 864e5)));
  const fim = new Date();
  const baseFim = inicio;
  const baseIni = new Date(inicio.getTime() - dias * 864e5);
  const [antesP, agoraP, antesA, agoraA, ia] = await Promise.all([
    somarPedidos(contas, baseIni.toISOString(), baseFim.toISOString(), custos),
    somarPedidos(contas, inicio.toISOString(), fim.toISOString(), custos),
    somarAds(contas, baseIni.toISOString(), baseFim.toISOString()),
    somarAds(contas, inicio.toISOString(), fim.toISOString()),
    somarIa(contas, inicio.toISOString(), fim.toISOString()),
  ]);
  return { pronto: true, dias, ...regras.calcularRoi({ baseline: { ...antesP, ...antesA }, atual: { ...agoraP, ...agoraA }, ia }), aviso: 'Gasto de IA é estimativa (US$ 3 / US$ 15 por milhão de tokens de entrada/saída, referência de Sonnet), não a fatura. Margem de produto só aparece depois do custo importado cobrir os pedidos; aqui o repasse é o líquido do marketplace.' , repasse_aviso: true };
}

async function detalhe(politica) {
  const { vinc } = await fila.politicasEVinculos();
  const contas = regras.contasDoCliente(vinc, politica.cliente_id);
  const [acoes, rodadas, custos, roi] = await Promise.all([
    fila.select('glr_acao_fila', `cliente_id=eq.${encodeURIComponent(politica.cliente_id)}&select=id,agente,tipo,status,motivo,rotulo,marketplace,conta_id,item_id,antes,depois,criado_em,executado_em,erro,origem&order=criado_em.desc&limit=80`),
    fila.select('glr_executor_rodada', `cliente_id=eq.${encodeURIComponent(politica.cliente_id)}&select=agente,status,resumo,iniciado_em&order=iniciado_em.desc&limit=40`),
    fila.select('glr_sku_custo', `cliente_id=eq.${encodeURIComponent(politica.cliente_id)}&select=id&limit=1`),
    roiDe(politica, contas),
  ]);
  const ultima = {};
  for (const r of rodadas || []) if (!ultima[r.agente]) ultima[r.agente] = r;
  return { politica, contas, acoes: acoes || [], rodadas: ultima, custos: (custos || []).length ? 'importado' : 'vazio', roi, agentes: regras.AGENTES, limites: regras.LIMITES };
}

module.exports = async function handler(req, res) {
  const user = await requireStaff(req, res);
  if (!user) return;
  try {
    if (req.method === 'GET') {
      const { politicas } = await fila.politicasEVinculos();
      const id = String(req.query?.cliente_id || '');
      if (!id) return res.status(200).json({ politicas, agentes: regras.AGENTES });
      const politica = (politicas || []).find(p => String(p.cliente_id) === id);
      if (!politica) return res.status(404).json({ error: 'Este cliente não está no executor.' });
      return res.status(200).json({ politicas, ...(await detalhe(politica)) });
    }
    if (req.method !== 'POST') return res.status(405).json({ error: 'Método inválido.' });
    const b = req.body || {};
    const { politicas } = await fila.politicasEVinculos();
    const politica = (politicas || []).find(p => String(p.cliente_id) === String(b.cliente_id || ''));
    if (!politica && b.op !== 'desfazer' && b.op !== 'aprovar' && b.op !== 'rejeitar') return res.status(404).json({ error: 'Este cliente não está no executor. Outros clientes não são ligados por esta tela.' });
    if (b.op === 'politica') {
      const v = regras.validarPatch(b.patch || {});
      if (!v.ok) return res.status(400).json({ error: v.erro });
      const [row] = await fila.patch('glr_cliente_politica', `cliente_id=eq.${encodeURIComponent(politica.cliente_id)}`, { ...v.patch, atualizado_em: new Date().toISOString(), atualizado_por: user.email || user.id });
      fila.limparCache();
      return res.status(200).json({ politica: row });
    }
    if (b.op === 'rodar') {
      const out = await require('./_executor-rodada').rodarCliente(politica);
      return res.status(200).json(out);
    }
    if (b.op === 'importar_custos') {
      const linhas = regras.normalizarCustos(b.linhas);
      if (!linhas.length) return res.status(400).json({ error: 'Nenhuma linha com SKU ou anúncio e custo válido.' });
      const rows = linhas.map(l => ({ cliente_id: politica.cliente_id, marketplace: l.marketplace || '', conta_id: '', item_id: l.item_id || '', sku: l.sku || '', titulo: l.titulo || null, custo: l.custo, fonte: 'csv', atualizado_em: new Date().toISOString() }));
      await fila.rest('glr_sku_custo?on_conflict=cliente_id,marketplace,item_id,sku', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(rows) });
      return res.status(200).json({ gravados: rows.length });
    }
    const id = Number(b.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Ação inválida.' });
    const [acao] = await fila.select('glr_acao_fila', `id=eq.${id}&select=*`);
    if (!acao) return res.status(404).json({ error: 'Ação não encontrada.' });
    const dona = (politicas || []).find(p => String(p.cliente_id) === String(acao.cliente_id));
    if (!dona) return res.status(403).json({ error: 'Ação fora do executor.' });
    if (dona.kill_switch && b.op !== 'rejeitar') return res.status(409).json({ error: 'Kill switch ligado. Desligue-o antes de executar ou desfazer.' });
    if (b.op === 'rejeitar') {
      if (!['escalada', 'dry_run', 'pendente', 'bloqueada'].includes(acao.status)) return res.status(409).json({ error: 'Esta ação não está mais em aberto.' });
      const [row] = await fila.patch('glr_acao_fila', `id=eq.${id}`, { status: 'rejeitada', decidido_em: new Date().toISOString(), decidido_por: user.email || user.id });
      return res.status(200).json({ acao: row });
    }
    if (b.op === 'aprovar') {
      if (acao.status === 'dry_run') return res.status(409).json({ error: 'Em dry-run nada é enviado. Mude o cliente para ao vivo para a próxima rodada executar.' });
      if (acao.status !== 'escalada') return res.status(409).json({ error: 'Só dá para aprovar o que está com a equipe.' });
      if (acao.payload?.acao == null || acao.payload?.acao === 'espelho' || !acao.payload?.acao) {
        const [row] = await fila.patch('glr_acao_fila', `id=eq.${id}`, { status: 'ciente', decidido_em: new Date().toISOString(), decidido_por: user.email || user.id, resultado: { ciencia: true } });
        return res.status(200).json({ acao: row, aviso: 'Registrado para a equipe. Esta ação não tem chamada de marketplace.' });
      }
      const marcada = { ...acao, status: 'aprovada', decidido_por: user.email || user.id };
      const gate = await require('./_executor-rodada').gateAds?.(marcada);
      if (gate && gate.ok === false) {
        const [row] = await fila.patch('glr_acao_fila', `id=eq.${id}`, { status: 'bloqueada', erro: `Gestor IA: ${gate.motivo}`, decidido_em: new Date().toISOString(), decidido_por: user.email || user.id });
        return res.status(409).json({ error: row?.erro || gate.motivo });
      }
      let adman = null;
      if (acao.payload?.acao === 'adman') {
        const mod = require('./_adman');
        if (!(await mod.disponivel())) return res.status(409).json({ error: 'Adman não conectada.' });
        adman = mod.criarCliente();
      }
      try {
        const resultado = await motor.aplicar(marcada, require('./_executor-rodada').mcp, adman);
        const [row] = await fila.patch('glr_acao_fila', `id=eq.${id}`, { status: 'executada', resultado: resultado || {}, erro: null, executado_em: new Date().toISOString(), decidido_em: new Date().toISOString(), decidido_por: user.email || user.id });
        return res.status(200).json({ acao: row });
      } catch (e) {
        const [row] = await fila.patch('glr_acao_fila', `id=eq.${id}`, { status: 'erro', erro: String(e.message || e).slice(0, 400), decidido_por: user.email || user.id });
        return res.status(409).json({ error: row?.erro || 'A marketplace recusou a ação.' });
      }
    }
    if (b.op === 'desfazer') {
      if (acao.status !== 'executada') return res.status(409).json({ error: 'Só uma ação executada pode ser desfeita.' });
      try {
        let adman = null;
        if (acao.rollback?.acao === 'adman') {
          const mod = require('./_adman');
          if (!(await mod.disponivel())) return res.status(409).json({ error: 'Adman não conectada.' });
          adman = mod.criarCliente();
        }
        const resultado = await motor.desfazer(acao, require('./_executor-rodada').mcp, adman);
        const [row] = await fila.patch('glr_acao_fila', `id=eq.${id}`, { status: 'desfeita', desfeito_em: new Date().toISOString(), decidido_por: user.email || user.id, resultado: { desfeito: resultado || true } });
        return res.status(200).json({ acao: row });
      } catch (e) {
        return res.status(409).json({ error: e.message || 'Não consegui desfazer.' });
      }
    }
    return res.status(400).json({ error: 'Operação desconhecida.' });
  } catch (e) {
    if (e.semTabela) return res.status(200).json({ politicas: [], pendente: true, aviso: 'As tabelas do executor ainda não existem. Rode supabase-executor-zion.sql no SQL Editor do Supabase e não publique antes disso.' });
    console.error('[executor]', e.message);
    return res.status(500).json({ error: 'Não consegui falar com o executor.' });
  }
};
