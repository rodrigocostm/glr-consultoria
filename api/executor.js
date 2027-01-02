// ============================================================
// GLR Consultoria — Painel de Comando dos Agentes (só equipe)
// ------------------------------------------------------------
// POST { acao, ... }. A tela lê as tabelas direto (RLS da equipe); tudo que muda algo passa aqui.
//   painel                              → agentes, limites, data da trava e emergência geral
//   modelo     { modelo }               → salva o modelo de regras usado na ativação em lote
//   lote       { clientes }             → aplica o modelo e coloca os clientes em simulação
//   politica   { cliente_id, patch }    → regras do cliente (cria a linha na primeira vez)
//   emergencia { ligar }                → para ou libera todos os agentes de todos os clientes
//   rodar      { cliente_id, agente? }  → roda agora todos os agentes ligados do cliente (ou só um)
//   aprovar    { ids }                  → executa a exceção; a que é só para uma pessoa vira "ciente"
//   recusar    { ids }
//   parecer    { id, valor }            → "certo" ou "errado" em ação simulada
//   desfazer   { id }
// ============================================================
const P = require('./_executor-politica');
const X = require('./_executor-aplicar');

const MODELO = 'glr_executor_modelo'; // chave própria: salvar o modelo nunca regrava o botão de emergência
function criarHandler({ ambiente = () => require('./_executor-ambiente').criar(), auth = require('./_auth') } = {}) {
  return async (req, res) => {
    if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST.' });
    const user = await auth.requireStaff(req, res); if (!user) return;
    const h = ambiente(), b = req.body || {}, quem = String(user.email || user.id), agora = () => new Date(h.agora()).toISOString(), ruim = (m, s = 400) => res.status(s).json({ error: m });
    // cria ou muda as regras de um cliente e deixa registrado quem mudou o quê
    const gravar = async (cli, atual, entrada) => {
      const cid = String(cli.id), v = P.validar(entrada, atual || {}, h.agora()); if (v.erro) return { erro: v.erro, s: 400 };
      const patch = { ...v.patch, atualizado_em: agora(), atualizado_por: quem };
      if (patch.ativo && !atual?.piloto_inicio && !patch.piloto_inicio) patch.piloto_inicio = agora().slice(0, 10); // o placar compara a partir daqui
      const [linha] = atual ? await h.mudar('glr_cliente_politica', `cliente_id=eq.${encodeURIComponent(cid)}`, patch)
        : await h.inserirNovas('glr_cliente_politica', [{ cliente_id: cid, cliente_nome: cli.nome, ...patch }], 'cliente_id');
      if (!linha) return { erro: 'Outra pessoa acabou de criar as regras deste cliente. Abra de novo.', s: 409 };
      await h.sbInsert('glr_agente_log', { conta_id: 'sistema', cliente_nome: cli.nome, tipo: 'sistema', titulo: `Regras dos agentes alteradas — ${cli.nome}`.slice(0, 200), explicacao: `Por ${quem}.`, resultado: 'executado', origem: 'executor',
        dados: { cliente_id: cid, frente: 'politica', antes: atual ? Object.fromEntries(Object.keys(v.patch).map(k => [k, k === 'margem_ideal_pct' ? P.manualDe(atual) : atual[k]])) : null, depois: v.patch } });
      return { linha };
    };
    try {
      if (b.acao === 'painel') return res.status(200).json({ agentes: P.AGENTES, limites: P.LIMITES, libera_em: P.LIBERA_EM, travado: P.travado(h.agora()), emergencia: await X.emergencia(h), modelo: P.modelo(await h.lerStorage(MODELO)) });

      // Modelo de regras e ativação em lote: sempre em simulação. O automático liga cliente a cliente, na ação 'politica'.
      if (b.acao === 'modelo') {
        const m = P.validarModelo(b.modelo); if (m.erro) return ruim(m.erro);
        await h.sbUpsert('glr_storage', [{ chave: MODELO, dados: { ...m.modelo, por: quem, em: agora() }, atualizado_em: agora() }], 'chave');
        return res.status(200).json({ ok: true, modelo: m.modelo });
      }
      if (b.acao === 'lote') {
        const ids = [...new Set((Array.isArray(b.clientes) ? b.clientes : []).map(String))]; if (!ids.length) return ruim('Escolha pelo menos um cliente.');
        if (ids.length > 100) return ruim('São até 100 clientes por vez.');
        const [clientes, pols, salvo] = await Promise.all([h.lerStorage('glr_clientes'), P.ler(h.sbSelect), h.lerStorage(MODELO)]), modelo = P.modelo(salvo), out = [];
        for (const id of ids) {
          const cli = (clientes || []).find(c => String(c.id) === id && c.status !== 'inativo'), atual = pols.find(p => p.cliente_id === id);
          if (!cli) { out.push({ id, ok: false, erro: 'Cliente não encontrado ou inativo.' }); continue; }
          const r = await gravar(cli, atual, P.patchDoLote(modelo, atual)).catch(e => ({ erro: e.message }));
          out.push({ id, nome: cli.nome, ok: !r.erro, ...(r.erro ? { erro: r.erro } : {}) });
        }
        return res.status(200).json({ ok: out.every(x => x.ok), resultados: out });
      }

      if (b.acao === 'emergencia') {
        if (typeof b.ligar !== 'boolean') return ruim('Valor inválido.');
        const doc = await h.lerStorage('glr_executor') || {};
        await h.sbUpsert('glr_storage', [{ chave: 'glr_executor', dados: { ...doc, em: h.agora(), global: { ...doc.global, kill: b.ligar, por: quem, em: agora() } }, atualizado_em: agora() }], 'chave');
        return res.status(200).json({ ok: true, emergencia: b.ligar });
      }

      const cid = String(b.cliente_id ?? '');
      if (b.acao === 'politica') {
        const cli = (await h.lerStorage('glr_clientes') || []).find(c => String(c.id) === cid); if (!cli || cli.status === 'inativo') return ruim('Cliente não encontrado ou inativo.', 404);
        const [atual] = await P.ler(h.sbSelect, cid), r = await gravar(cli, atual, b.patch); if (r.erro) return ruim(r.erro, r.s);
        return res.status(200).json({ ok: true, politica: r.linha });
      }
      if (b.acao === 'rodar') {
        // agente: roda só ele (ex.: 'fotos'), sem repetir os outros agentes do cliente
        const so = b.agente ? String(b.agente) : null; if (so && !require('./_executor-politica').IDS.includes(so)) return ruim('Agente desconhecido.');
        const r = await require('./_executor-rodada').rodar(h, { clienteId: cid, forcar: true, limiteMs: 240000, so }); await h.gravarConsumo?.();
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
