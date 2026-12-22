// ============================================================
// GLR Consultoria — Vigia dos chamados (a cada 15 min, dentro da rodada "monitor")
// ------------------------------------------------------------
// Avisa a equipe em dois casos, uma vez cada: chamado urgente que acabou de abrir e
// chamado que passou do prazo. O resto aparece só na Fila Única, sem aviso no celular.
// ============================================================
const VIVOS = 'status=in.(aberto,em_andamento)';

async function vigiar({ sbSelect, sbUpdate, avisar }, agora = new Date().toISOString()) {
  const [novos, vencidos] = await Promise.all([
    sbSelect('glr_chamados', `${VIVOS}&prioridade=eq.urgente&avisado_em=is.null&select=id,numero,titulo,cliente_nome,gestor_nome&limit=50`),
    sbSelect('glr_chamados', `${VIVOS}&prazo=lt.${encodeURIComponent(agora)}&atraso_avisado_em=is.null&select=id,numero,titulo,cliente_nome,gestor_nome&limit=50`),
  ]);
  const linha = c => `${c.numero} · ${c.cliente_nome || 'Cliente'}: ${c.titulo}${c.gestor_nome ? ` (${String(c.gestor_nome).split(' ')[0]})` : ''}`;
  // marca antes de avisar: se o aviso falhar, o chamado continua no topo da fila, e ninguém recebe repetido
  for (const [lista, campo, um, varios, tag] of [[novos, 'avisado_em', 'Chamado urgente', 'chamados urgentes', 'chamado-urgente'], [vencidos, 'atraso_avisado_em', 'Chamado fora do prazo', 'chamados fora do prazo', 'chamado-atraso']]) {
    if (!lista.length) continue;
    await sbUpdate('glr_chamados', `id=in.(${lista.map(c => c.id).join(',')})`, { [campo]: agora });
    await avisar(lista.length === 1 ? um : `${lista.length} ${varios}`, lista.map(linha).join('\n'), tag);
  }
  return { urgentes: novos.length, vencidos: vencidos.length };
}
module.exports = { vigiar };
