// ============================================================
// GLR Consultoria — Painel de Comando dos Agentes (só equipe)
// ------------------------------------------------------------
// POST { acao, ... }. A tela lê as tabelas direto (RLS da equipe); tudo que muda algo passa aqui.
//   painel                              → agentes, limites, data da trava e emergência geral
//   politica   { cliente_id, patch }    → regras do cliente (cria a linha na primeira vez)
//   emergencia { ligar }                → para ou libera todos os agentes de todos os clientes
//   rodar      { cliente_id }           → roda agora todos os agentes ligados do cliente
//   aprovar    { ids }                  → executa a exceção; a que é só para uma pessoa vira "ciente"
//   recusar    { ids }
//   parecer    { id, valor }            → "certo" ou "errado" em ação simulada
//   desfazer   { id }
// ============================================================
const P = require('./_executor-politica');
const X = require('./_executor-aplicar');

function criarHandler({ ambiente = () => require('./_executor-ambiente').criar(), auth = require('./_auth') } = {}) {
  return async (req, res) => {
    if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST.' });
    const user = await auth.requireStaff(req, res); if (!user) return;
    const h = ambiente(), b = req.body || {}, quem = String(user.email || user.id), agora = () => new Date(h.agora()).toISOString(), ruim = (m, s = 400) => res.status(s).json({ error: m });
    try {
      if (b.acao === 'painel') return res.status(200).json({ agentes: P.AGENTES, limites: P.LIMITES, libera_em: P.LIBERA_EM, travado: P.travado(h.agora()), emergencia: await X.emergencia(h) });

      if (b.acao === 'emergencia') {
        if (typeof b.ligar !== 'boolean') return ruim('Valor inválido.');
        const doc = await h.lerStorage('glr_executor') || {};
        await h.sbUpsert('glr_storage', [{ chave: 'glr_executor', dados: { ...doc, em: h.agora(), global: { ...doc.global, kill: b.ligar, por: quem, em: agora() } }, atualizado_em: agora() }], 'chave');
        return res.status(200).json({ ok: true, emergencia: b.ligar });
      }

      const cid = String(b.cliente_id ?? '');
      if (b.acao === 'politica') {
        const cli = (await h.lerStorage('glr_clientes') || []).find(c => String(c.id) === cid); if (!cli) return ruim('Cliente não encontrado.', 404);
        const [atual] = await P.ler(h.sbSelect, cid), v = P.validar(b.patch, atual || {}, h.agora()); if (v.erro) return ruim(v.erro);
        const patch = { ...v.patch, atualizado_em: agora(), atualizado_por: quem };
        if (patch.ativo && !atual?.piloto_inicio && !patch.piloto_inicio) patch.piloto_inicio = agora().slice(0, 10); // o placar compara a partir daqui
        const [linha] = atual ? await h.mudar('glr_cliente_politica', `cliente_id=eq.${encodeURIComponent(cid)}`, patch)
          : await h.inserirNovas('glr_cliente_politica', [{ cliente_id: cid, cliente_nome: cli.nome, ...patch }], 'cliente_id');
        if (!linha) return ruim('Outra pessoa acabou de criar as regras deste cliente. Abra de novo.', 409);
        await h.sbInsert('glr_agente_log', { conta_id: 'sistema', cliente_nome: cli.nome, tipo: 'sistema', titulo: `Regras dos agentes alteradas — ${cli.nome}`.slice(0, 200), explicacao: `Por ${quem}.`, resultado: 'executado', origem: 'executor',
          dados: { cliente_id: cid, frente: 'politica', antes: atual ? Object.fromEntries(Object.keys(v.patch).map(k => [k, atual[k]])) : null, depois: v.patch } });
        return res.status(200).json({ ok: true, politica: linha });
      }
      if (b.acao === 'rodar') {
        const r = await require('./_executor-rodada').rodar(h, { clienteId: cid, forcar: true, limiteMs: 240000 }); await h.gravarConsumo?.();
        return r.clientes ? res.status(200).json({ ok: true, ...r }) : ruim('O cliente não está ativo no executor.');
      }

      if (['aprovar', 'recusar'].includes(b.acao)) {
        const ids = [...new Set((Array.isArray(b.ids) ? b.ids : []).map(Number).filter(n => Number.isSafeInteger(n) && n > 0))].slice(0, 20); if (!ids.length) return ruim('Escolha pelo menos uma ação.');
        const out = [];
        for (const id of ids) {
          const a = await X.lerAcao(h, id); if (a?.status !== 'escalada') { out.push({ id, ok: false, erro: 'Já foi resolvida.' }); continue; }
          if (b.acao === 'aprovar' && a.payload) { out.push({ id, ...(await X.executar(h, a, { de: 'escalada', quem })) }); continue; }
          const [l] = await h.mudar('glr_acao_fila', `id=eq.${id}&status=eq.escalada`, { status: b.acao === 'aprovar' ? 'ciente' : 'rejeitada', decidido_por: quem, decidido_em: agora() });
          out.push({ id, ok: !!l, ...(l ? {} : { erro: 'Já foi resolvida.' }) });
        }
        return res.status(200).json({ ok: out.every(x => x.ok), resultados: out });
      }
      if (b.acao === 'parecer') {
        if (!['certo', 'errado', null].includes(b.valor)) return ruim('Valor inválido.');
        const [l] = await h.mudar('glr_acao_fila', `id=eq.${Number(b.id) || 0}&status=in.(dry_run,executada)`, { parecer: b.valor, decidido_por: quem, decidido_em: agora() });
        return l ? res.status(200).json({ ok: true }) : ruim('Ação não encontrada.', 404);
      }
      if (b.acao === 'desfazer') {
        const a = await X.lerAcao(h, b.id); if (!a) return ruim('Ação não encontrada.', 404);
        const r = await X.desfazer(h, a, quem); return r.ok ? res.status(200).json(r) : ruim(r.erro, 409);
      }
      return ruim('Ação desconhecida.');
    } catch (e) { console.error('[executor]', b.acao, e); return ruim(e.message || String(e), 500); }
  };
}
module.exports = criarHandler();
module.exports.criarHandler = criarHandler;
