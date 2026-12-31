// ============================================================
// GLR Consultoria — Agente de Vendas no Cliente Errado
// ------------------------------------------------------------
// Uma vez por dia (agente-cron ?rodada=cruzadas, disparado pela sincronização às 07h30)
// confere, em todos os canais, se a venda de um cliente está aparecendo no perfil de outro:
//   • loja ligada a mais de um cliente cadastrado;
//   • o mesmo pedido gravado em mais de uma loja;
//   • o mesmo anúncio vendendo em mais de uma loja (anúncio é de um vendedor só);
//   • pedido da Magalu de outro vendedor gravado na loja (assim entraram 405 pedidos de
//     Carrefour e outros na Expresso em dez/2026);
//   • portal do cliente com loja que é de outro cliente;
//   • o que as travas barraram nas últimas 24 h (glr_pedidos_barrados: a sincronização e o
//     banco não gravam pedido de outra loja — supabase-travas-vendas-cruzadas.sql).
// Só lê e avisa: grava o retrato em glr_sync_estado (sistema / vendas_cruzadas) e a Fila
// Única mostra uma exceção por cliente, na aba Conexões, no topo. Não apaga nada.
// Loja ligada a cliente que não existe mais (ex.: a De Carli, hoje dentro da LD - Rafa)
// não conta como "dois clientes".
// ============================================================
const MKT = m => { m = String(m || '').toLowerCase(); return m === 'shopee' ? 'shopee' : ['meli', 'ml', 'mercadolivre'].includes(m) ? 'ml' : m === 'amazon' ? 'amazon' : ['tiktok', 'tiktok_shop', 'tiktokshop'].includes(m) ? 'tiktok' : m === 'magalu' ? 'magalu' : m === 'shein' ? 'shein' : null; };
const idConta = c => String(c?.param_to_use?.shopId || c?.param_to_use?.meliUserId || c?.param_to_use?.amazon_account_id || c?.param_to_use?.magalu_account_id || c?.param_to_use?.shein_supplier_id || c?.external_id || '');
const NOME = { ml: 'Mercado Livre', shopee: 'Shopee', tiktok: 'TikTok Shop', amazon: 'Amazon', magalu: 'Magalu', shein: 'Shein' };
const brl = v => 'R$ ' + Math.round(parseFloat(v) || 0).toLocaleString('pt-BR');
const dt = d => d ? `${String(d).slice(8, 10)}/${String(d).slice(5, 7)}` : '';
const pl = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;

// Puro: junta o retrato da base (rpc glr_conferir_vendas_cruzadas) com quem é dono de cada loja
function montar({ conferencia = {}, vinculos = {}, clientes = [], portais = [], barrados = [] }) {
  const existe = new Map(clientes.map(c => [String(c.id), c.nome || `Cliente ${c.id}`]));
  const donos = new Map(), rotulo = new Map();
  for (const [cid, lista] of Object.entries(vinculos || {})) {
    if (!existe.has(String(cid))) continue; // cliente apagado não disputa a loja
    for (const c of Array.isArray(lista) ? lista : []) {
      const mkt = MKT(c.marketplace), id = idConta(c); if (!mkt || !id) continue;
      const k = `${mkt}:${id}`; if (!donos.has(k)) donos.set(k, new Set());
      donos.get(k).add(String(cid));
      if (!rotulo.has(k)) rotulo.set(k, (c.tags || []).find(t => t && t.name)?.name || c.nickname || c.label || id);
    }
  }
  const dono = (mkt, id) => [...(donos.get(`${MKT(mkt)}:${id}`) || [])];
  const loja = (mkt, id) => `${rotulo.get(`${MKT(mkt)}:${id}`) || id} (${NOME[MKT(mkt)] || mkt})`;
  const problemas = [];
  const add = (cid, p) => problemas.push({ cliente_id: String(cid), cliente_nome: existe.get(String(cid)) || `Cliente ${cid}`, ...p });

  // 1. loja ligada a mais de um cliente
  for (const [k, set] of donos) if (set.size > 1) {
    const [mkt, ...r] = k.split(':'), id = r.join(':'), nomes = [...set].map(c => existe.get(c));
    for (const cid of set) add(cid, { tipo: 'loja_dupla', chave: `loja:${k}`, titulo: `A loja ${loja(mkt, id)} está ligada a ${set.size} clientes`,
      detalhe: `Ligada a ${nomes.join(' e ')}. As vendas dela aparecem no perfil de todos.`, recomendacao: 'Deixe a loja só no cliente dono dela em Integrações.' });
  }
  // 2. mesmo pedido em mais de uma loja / 3. mesmo anúncio em mais de uma loja
  for (const [lista, tipo] of [[conferencia.pedidos_repetidos, 'pedido_repetido'], [conferencia.anuncios_repetidos, 'anuncio_repetido']]) for (const g of lista || []) {
    const contas = (g.contas || []).map(String), cids = [...new Set(contas.flatMap(c => dono(g.marketplace, c)))];
    const lojas = contas.map(c => loja(g.marketplace, c)).join(' e ');
    const titulo = tipo === 'pedido_repetido' ? `${pl(g.pedidos, 'pedido aparece', 'pedidos aparecem')} em ${contas.length} lojas ao mesmo tempo` : `${pl(g.anuncios, 'anúncio vende', 'anúncios vendem')} em ${contas.length} lojas ao mesmo tempo`;
    const detalhe = `${lojas}${cids.length > 1 ? `, de clientes diferentes (${cids.map(c => existe.get(c)).join(' e ')})` : ''}.` +
      (tipo === 'pedido_repetido' ? ` ${brl(g.bruto)} em vendas válidas contados mais de uma vez, de ${dt(g.de)} a ${dt(g.ate)}. Exemplo: pedido ${g.exemplo}.` : ` ${pl(g.pedidos, 'pedido', 'pedidos')}. Exemplo: pedido ${g.exemplo}.`);
    const alvo = cids.length ? cids : [];
    for (const cid of alvo) add(cid, { tipo, chave: `${tipo}:${g.marketplace}:${contas.join('|')}`, titulo, detalhe, impacto: tipo === 'pedido_repetido' ? g.bruto : null,
      recomendacao: 'Confira em qual loja o pedido é de verdade. A sincronização está gravando vendas de uma loja na outra.' });
  }
  // 4. Magalu: pedido de outro vendedor
  for (const g of conferencia.magalu_outro_vendedor || []) for (const cid of dono('magalu', g.conta_id))
    add(cid, { tipo: 'outro_vendedor', chave: `outro_vendedor:magalu:${g.conta_id}`, impacto: g.bruto,
      titulo: `${pl(g.pedidos, 'pedido de outro vendedor', 'pedidos de outros vendedores')} na loja ${loja('magalu', g.conta_id)}`,
      detalhe: `A loja é ${g.vendedor_da_loja}, mas há pedidos de ${(g.outros_vendedores || []).join(', ')}. ${brl(g.bruto)} em vendas que não são do cliente, de ${dt(g.de)} a ${dt(g.ate)}. Exemplo: pedido ${g.exemplo}.`,
      recomendacao: 'Esses pedidos não são do cliente e inflam vendas, projeção e portal. Peça a limpeza à equipe técnica.' });
  // 5. portal com loja de outro cliente
  for (const p of portais || []) {
    const cid = String(p?.clienteId ?? ''); if (!existe.has(cid) || p.ativo === false) continue;
    const estranhas = (p.contaIds || []).map(String).filter(c => { const ds = [...donos].filter(([k]) => k.split(':').slice(1).join(':') === c).flatMap(([, s]) => [...s]); return ds.length && !ds.includes(cid); });
    if (estranhas.length) add(cid, { tipo: 'portal_outra_loja', chave: `portal:${cid}`, titulo: `O portal do cliente mostra ${pl(estranhas.length, 'loja', 'lojas')} de outro cliente`,
      detalhe: `Lojas no portal que são de outro cliente: ${estranhas.join(', ')}. O cliente vê as vendas delas.`, recomendacao: 'Tire essas lojas do portal do cliente na configuração do portal.' });
  }
  // 6. o que as travas barraram nas últimas 24 h (não entrou nas vendas; avisa para a equipe ver a conexão)
  const MOTIVO = { conta_trocada: 'a Tiops respondeu por outra loja', outro_vendedor: 'pedido de outro vendedor', pedido_em_outra_loja: 'pedido que já é de outra loja', anuncio_de_outra_loja: 'anúncio que vende por outra loja', sku_de_outro_cliente: 'SKU que vende pela loja de outro cliente' };
  const grupos = new Map();
  for (const b of barrados || []) { const k = `${MKT(b.marketplace)}:${b.conta_id}:${b.motivo}`; if (!grupos.has(k)) grupos.set(k, []); grupos.get(k).push(b); }
  for (const [k, bs] of grupos) {
    const [mkt, ...r] = k.split(':'), motivo = r.pop(), id = r.join(':'), b = bs[0];
    for (const cid of dono(mkt, id)) add(cid, { tipo: 'barrado', chave: `barrado:${k}`,
      titulo: b.motivo === 'conta_trocada' ? `A sincronização da loja ${loja(mkt, id)} recebeu dados de outra loja e não gravou` : `${pl(bs.length, 'pedido barrado', 'pedidos barrados')} na loja ${loja(mkt, id)}`,
      detalhe: `Motivo: ${MOTIVO[motivo] || motivo}${b.outra_conta ? ` (${b.outra_conta})` : ''}. Nada disso entrou nas vendas do cliente.${b.motivo !== 'conta_trocada' ? ` Exemplo: pedido ${b.pedido_id}.` : ''}`,
      recomendacao: 'Se repetir por mais de um dia, confira a conexão da loja na Tiops.' });
  }
  return problemas;
}

// Uma exceção por cliente para a Fila Única (aba Conexões, no topo)
function paraFila(problemas = []) {
  const por = new Map();
  for (const p of problemas) { if (!por.has(p.cliente_id)) por.set(p.cliente_id, []); por.get(p.cliente_id).push(p); }
  return [...por.entries()].map(([cid, ps]) => ({ cliente_id: cid, cliente_nome: ps[0].cliente_nome,
    titulo: ps.length === 1 ? `Venda no cliente errado: ${ps[0].titulo}` : `Venda no cliente errado: ${ps.length} problemas`,
    detalhe: ps.slice(0, 3).map(p => `${p.titulo}. ${p.detalhe}`).join(' '), recomendacao: ps[0].recomendacao,
    impacto: ps.reduce((s, p) => s + (parseFloat(p.impacto) || 0), 0) || null, chaves: ps.map(p => p.chave) }));
}

async function rodada({ sbSelect, sbUpsert, lerStorage, rpc, avisar }, { simular = false, dias = 120 } = {}) {
  const [conferencia, vinculos, clientes, portais, antes, barrados] = await Promise.all([
    rpc('glr_conferir_vendas_cruzadas', { p_dias: dias }), lerStorage('glr_mc_vinculos'), lerStorage('glr_clientes'), lerStorage('glr_portal_configs').catch(() => []),
    sbSelect('glr_sync_estado', 'marketplace=eq.sistema&conta_id=eq.vendas_cruzadas&recurso=eq.diaria&select=cursor').catch(() => []),
    sbSelect('glr_pedidos_barrados', `em=gte.${encodeURIComponent(new Date(Date.now() - 24 * 3600e3).toISOString())}&select=marketplace,conta_id,pedido_id,motivo,outra_conta&order=em.desc&limit=2000`).catch(() => [])]);
  if (!conferencia || !Array.isArray(conferencia.pedidos_repetidos)) throw new Error('A conferência da base não respondeu; nada foi gravado.');
  if (!Array.isArray(clientes) || !clientes.length) throw new Error('Não consegui ler a lista de clientes; nada foi gravado.');
  const problemas = montar({ conferencia, vinculos: vinculos || {}, clientes, portais: Array.isArray(portais) ? portais : [], barrados: Array.isArray(barrados) ? barrados : [] });
  const resumo = { problemas: problemas.length, clientes: new Set(problemas.map(p => p.cliente_id)).size };
  if (simular) return { simulacao: true, ...resumo, problemas };
  const em = new Date().toISOString();
  await sbUpsert('glr_sync_estado', [{ marketplace: 'sistema', conta_id: 'vendas_cruzadas', recurso: 'diaria', ultima_tentativa: em, ultimo_sucesso: em, ultimo_erro: null, registros: problemas.length,
    cursor: { em, dias, problemas, fila: paraFila(problemas) } }], 'marketplace,conta_id,recurso');
  // aviso para a equipe só quando aparece problema novo (o mesmo não toca todo dia)
  const vistos = new Set((antes?.[0]?.cursor?.problemas || []).map(p => `${p.cliente_id}|${p.chave}`));
  const novos = problemas.filter(p => !vistos.has(`${p.cliente_id}|${p.chave}`));
  if (novos.length && avisar) await avisar(novos.length === 1 ? `🔀 Venda no cliente errado — ${novos[0].cliente_nome}` : `🔀 ${novos.length} problemas de venda no cliente errado`,
    novos.slice(0, 4).map(p => `${p.cliente_nome}: ${p.titulo}`).join('\n') + (novos.length > 4 ? `\n+${novos.length - 4} na Fila` : ''), 'vendas-cruzadas').catch(() => {});
  return { ...resumo, novos: novos.length };
}

module.exports = { montar, paraFila, rodada, MKT, idConta };
