// ============================================================
// GLR Consultoria — O que o portal mostra pronto para cada cliente
// ------------------------------------------------------------
// Grava em glr_portal_publicado (o banco só entrega ao dono do acesso):
//   • portal_status — implantação e pendências que dependem do cliente: lojas
//     conectadas, permissão de ADS, saldo e custos (de hora em hora);
//   • relatorios    — os últimos 12 relatórios semanais (toda segunda).
// Só entra texto escrito para o cliente ler: nada de comissão, meta interna, gestor
// ou mensagem técnica. O acesso que mostra só parte das lojas recebe só essa parte.
// ============================================================
const SA = require('./_saldo-ads');
const NOME = { shopee: 'Shopee', ml: 'Mercado Livre', amazon: 'Amazon', tiktok: 'TikTok Shop', magalu: 'Magalu', shein: 'Shein' };
const mk = m => ({ meli: 'ml', mercadolivre: 'ml', tiktok_shop: 'tiktok', tiktokshop: 'tiktok' })[String(m || '').toLowerCase()] || String(m || '').toLowerCase();
const idDe = ct => String(ct.param_to_use?.shopId || ct.param_to_use?.meliUserId || ct.param_to_use?.amazon_account_id || ct.param_to_use?.magalu_account_id || ct.param_to_use?.shein_supplier_id || ct.external_id || '');

// cliente → lojas que TODOS os acessos ativos dele podem ver (ids de vínculo e externo)
function contasPorCliente(portais) {
  const m = new Map();
  for (const p of portais || []) {
    if (p.ativo === false || !p.clienteId) continue;
    const c = String(p.clienteId), ids = new Set((p.contaIds || []).map(String));
    m.set(c, m.has(c) ? new Set([...m.get(c)].filter(x => ids.has(x))) : ids);
  }
  return m;
}
const visivel = (ids, ct) => ids.has(String(ct.id)) || ids.has(String(ct.ext));

// Puro: situação das lojas e lista de passos, em linguagem de cliente
function status({ contas, conexoes, onboarding, semCusto = 0, aprovar = 0, saldo = null, agora = new Date().toISOString() }) {
  const porId = new Map(Object.values(conexoes || {}).map(x => [String(x.id), x]));
  const lojas = contas.map(ct => { const x = porId.get(ct.id) || porId.get(ct.ext); return { mkt: ct.mkt, nome: x?.nome || ct.nome || NOME[ct.mkt] || ct.mkt, canal: NOME[ct.mkt] || ct.mkt, situacao: x?.status === 'erro' ? 'caiu' : x?.status === 'ads' ? 'sem_ads' : x ? 'ok' : 'conferindo' }; });
  const caidas = lojas.filter(l => l.situacao === 'caiu'), semAds = lojas.filter(l => l.situacao === 'sem_ads'), nomes = ls => ls.map(l => `${l.nome} (${l.canal})`).join(', ');
  const feito = id => (onboarding?.passos || []).find(p => p.id === id);
  const passos = [];
  const add = (id, titulo, ok, texto, tela, botao) => passos.push({ id, titulo, ok: !!ok, texto, ...(ok ? {} : { tela, botao }) });
  add('contas', 'Lojas vinculadas', contas.length, contas.length ? `${contas.length} ${contas.length === 1 ? 'loja ligada' : 'lojas ligadas'} à GLR.` : 'Nenhuma loja ligada ainda. O time da GLR vai conectar com você.');
  add('conexao', 'Lojas conectadas', contas.length && !caidas.length, caidas.length ? `Perdemos o acesso a ${nomes(caidas)}. Chame a GLR para reconectar: leva poucos minutos e precisa do login da loja.` : 'Todas as lojas respondendo.');
  if (contas.some(c => c.mkt === 'shopee' || c.mkt === 'ml')) add('ads', 'Permissão de anúncios', !semAds.length, semAds.length ? `Falta liberar a permissão de anúncios em ${nomes(semAds)}. Sem ela não conseguimos cuidar das campanhas.` : 'Permissão liberada.');
  if (contas.some(c => c.mkt === 'shopee')) {
    // com o monitor de saldo: zerado ou acabando hoje, com o valor da recarga; sem ele, o passo de implantação
    const lojasSaldo = saldo ? contas.filter(c => c.mkt === 'shopee').map(c => saldo[c.id] || saldo[c.ext]).filter(Boolean) : [];
    const p = lojasSaldo.length ? SA.pedido(lojasSaldo) : null, s = feito('saldo');
    if (p) add('saldo', 'Saldo de anúncios na Shopee', false, p.texto, 'meus-ads', 'Ver saldo');
    else if (lojasSaldo.length) add('saldo', 'Saldo de anúncios na Shopee', !lojasSaldo.some(l => l.nivel === 'zerado'), lojasSaldo.some(l => l.nivel === 'zerado') ? 'Há loja com saldo zerado e os anúncios estão parados. Recarregue em Marketing, Anúncios Shopee.' : 'Com saldo.', 'meus-ads', 'Ver saldo');
    else if (s) add('saldo', 'Saldo de anúncios na Shopee', s.ok, s.ok ? 'Com saldo.' : 'Há loja com saldo zerado e os anúncios estão parados. Recarregue em Marketing, Anúncios Shopee.', 'meus-ads', 'Ver saldo');
  }
  const c = feito('custos'), temVenda = !!c && !/^sem vendas/.test(c.detalhe || ''); // sem venda lida não há o que cobrar
  if (temVenda || semCusto) add('custos', 'Custo dos produtos', c?.ok && !semCusto, semCusto ? `${semCusto} ${semCusto === 1 ? 'produto vendeu' : 'produtos venderam'} sem custo cadastrado. Com o custo, você vê o lucro de verdade.` : c.ok ? 'Custos preenchidos.' : 'Faltam custos em parte do que você vende. Com eles, você vê o lucro de verdade.', 'produtos', 'Preencher custos');
  if (aprovar) add('aprovar', 'Anúncios para aprovar', false, `${aprovar} ${aprovar === 1 ? 'anúncio espera' : 'anúncios esperam'} o seu ok para ser${aprovar === 1 ? '' : 'em'} publicado${aprovar === 1 ? '' : 's'}.`, 'enviar-produtos', 'Ver anúncios');
  const pct = Math.round(passos.filter(p => p.ok).length / passos.length * 100);
  return { em: agora, lojas, passos, pct, pendentes: passos.filter(p => !p.ok).length };
}

async function publicarStatus({ sbSelect, sbUpsert, lerStorage }) {
  const um = async (conta, recurso) => (await sbSelect('glr_sync_estado', `marketplace=eq.sistema&conta_id=eq.${conta}&recurso=eq.${recurso}&select=cursor`))[0]?.cursor || null;
  const [portais, vinc, con, onb, sc, sa] = await Promise.all([lerStorage('glr_portal_configs'), lerStorage('glr_mc_vinculos'), um('conexoes', 'todas'), um('onboarding', 'todas'), um('sem_custo', 'todas').catch(() => null), um('saldo_ads', 'shopee').catch(() => null)]);
  const fila = await sbSelect('glr_fabrica_itens', 'status=eq.aprovacao&select=cliente_id,destinos&limit=2000').catch(() => []);
  const permitidas = contasPorCliente(Array.isArray(portais) ? portais : []); let n = 0;
  for (const [cid, ids] of permitidas) {
    const contas = ((vinc || {})[cid] || []).map(ct => ({ mkt: mk(ct.marketplace), id: idDe(ct), ext: String(ct.external_id || ''), nome: ct.nickname || '' })).filter(ct => ct.id && visivel(ids, ct));
    const semCusto = Object.values(sc?.itens || {}).filter(x => contas.some(ct => ct.mkt === x.mkt && (ct.id === x.conta || ct.ext === x.conta))).length;
    const aprovar = fila.filter(i => String(i.cliente_id) === cid && (i.destinos || []).every(d => ids.has(d.slice(d.indexOf(':') + 1)))).length;
    await sbUpsert('glr_portal_publicado', { cliente_id: cid, colecao: 'portal_status', dados: status({ contas, conexoes: con?.contas, onboarding: onb?.clientes?.[cid], semCusto, aprovar, saldo: sa?.lojas || null }), atualizado_em: new Date().toISOString() }, 'cliente_id,colecao');
    n++;
  }
  return { clientes: n };
}

// Guarda o relatório da semana sem perder os anteriores; a mesma semana refeita troca de lugar
function juntarRelatorios(anteriores, novo, max = 12) {
  return [novo, ...(Array.isArray(anteriores) ? anteriores : []).filter(r => r?.semana_de !== novo.semana_de)].sort((a, b) => String(b.semana_de).localeCompare(String(a.semana_de))).slice(0, max);
}
async function publicarRelatorio({ sbSelect, sbUpsert }, cid, r) {
  const ant = (await sbSelect('glr_portal_publicado', `cliente_id=eq.${encodeURIComponent(cid)}&colecao=eq.relatorios&select=dados`))[0]?.dados;
  const t = r.numeros.total || {};
  const novo = { em: r.em, semana_de: r.semana_de, semana_ate: r.semana_ate, texto: r.texto, fat: t.fat || 0, fat0: t.fat0 || 0, pedidos: t.ped || 0, ads: t.ads || 0 };
  await sbUpsert('glr_portal_publicado', { cliente_id: cid, colecao: 'relatorios', dados: juntarRelatorios(ant, novo), atualizado_em: new Date().toISOString() }, 'cliente_id,colecao');
}
// Aviso no portal: um por semana e cliente, só com as lojas que o acesso enxerga
function eventosRelatorio(linhas, portais, agora = Date.now()) {
  const permitidas = contasPorCliente(portais), out = [];
  for (const l of linhas || []) {
    const r = l.dados?.[0], ids = permitidas.get(String(l.cliente_id));
    if (!r || !ids?.size || !(agora - r.em < 48 * 3600e3)) continue;
    const dm = s => s.split('-').reverse().slice(0, 2).join('/');
    out.push({ chave: `relatorio:${l.cliente_id}:${r.semana_de}`, categoria: 'relatorio', contas: [...ids], em: new Date(r.em).toISOString(), titulo: 'Relatório da semana', texto: `O resumo de ${dm(r.semana_de)} a ${dm(r.semana_ate)} está pronto.` });
  }
  return out;
}
module.exports = { contasPorCliente, visivel, status, publicarStatus, juntarRelatorios, publicarRelatorio, eventosRelatorio };
