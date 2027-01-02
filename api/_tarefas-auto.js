// ============================================================
// GLR Consultoria — Tarefas automáticas para os gestores
// ------------------------------------------------------------
// Os gestores lançavam à mão "Lojas B3L - Analisar a queda do Mercado Livre",
// "Lojas 3B - Regular ads", "Otimização ADS Shopee X" e só depois descobriam
// o motivo (ex.: o gabinete que mais vendia estava sem estoque). Todo dia às
// 08:00 (junto do resumo da manhã) o sistema olha a semana de cada cliente e
// cria a tarefa já com o motivo provável, no nome do gestor do cliente:
//   • Queda de vendas: últimos 7 dias × os 7 anteriores, por marketplace,
//     queda ≥ 30% sobre pelo menos R$ 1.500. Motivo pelos dados que já existem:
//     produto que vendia e zerou o estoque, ADS cortado, saldo de ADS da Shopee
//     zerado, conexão com problema.
//   • ADS acima da meta: TACOS dos 7 dias 20% acima da meta de TACOS do
//     cliente, com pelo menos R$ 150 de ADS. Diz se o agente está ligado.
// Não repete: a mesma tarefa (cliente + tipo + marketplace) só volta 7 dias
// depois da anterior. Nada vai ao marketplace: é só a tarefa na lista.
// Dono da tarefa: o gestor do cliente pelo gestorId do cadastro (é o que o
// formulário de editar cliente grava; o campo texto c.gestor só existe em
// clientes antigos). Cliente sem gestor, ou no nome de quem cuida só do
// financeiro (Gabriel, sócio), sai sem responsável e com o aviso na nota.
// ============================================================
const MKT = m => { m = String(m || '').toLowerCase(); return m === 'shopee' ? 'shopee' : ['meli', 'ml', 'mercadolivre'].includes(m) ? 'ml' : m === 'amazon' ? 'amazon' : ['tiktok', 'tiktok_shop', 'tiktokshop'].includes(m) ? 'tiktok' : m === 'magalu' ? 'magalu' : m === 'shein' ? 'shein' : null; };
const NOME_MKT = { shopee: 'Shopee', ml: 'Mercado Livre', amazon: 'Amazon', tiktok: 'TikTok Shop', magalu: 'Magalu', shein: 'Shein' };
const R$ = v => 'R$ ' + Math.round(parseFloat(v) || 0).toLocaleString('pt-BR');
const pct = v => `${(Math.round(v * 10) / 10).toString().replace('.', ',')}%`;
const isoBRT = (diasAtras = 0, agora = Date.now()) => { const d = new Date(agora - 3 * 3600e3); d.setUTCDate(d.getUTCDate() - diasAtras); return d.toISOString().slice(0, 10); };
const isoMais = (iso, n) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

const MAX_POR_DIA = 15; // as de maior impacto em R$ primeiro; o resto volta no dia seguinte
// quem aparece como gestor no cadastro mas não toca a operação (primeiro nome, minúsculo)
const SO_FINANCEIRO = ['gabriel'];
const primeiroNome = n => String(n || '').trim().split(/\s+/)[0].toLowerCase();
function gestorDoCliente(c, gestores) {
  const g = (gestores || []).find(x => x && c.gestorId != null && c.gestorId !== '' && String(x.id) === String(c.gestorId));
  const nome = String(g?.nome || c.gestor || '').trim();
  if (!nome) return { nome: '', aviso: 'Cliente sem gestor no cadastro: escolha quem cuida e defina o gestor do cliente.' };
  if (SO_FINANCEIRO.includes(primeiroNome(nome))) return { nome: '', aviso: `No cadastro o cliente está com ${nome}, que cuida só do financeiro: escolha quem cuida da operação.` };
  return { nome, aviso: '' };
}
const QUEDA_MIN = 0.30, BASE_MIN = 1500, ADS_MIN = 150, FOLGA_TACOS = 1.2, REPETE_DIAS = 7;

function somar(dias, de, ate) {
  const t = { fat: 0, ads: 0 };
  for (const [d, v] of Object.entries(dias || {})) { if (d < de || d > ate) continue; t.fat += parseFloat(v.faturamento) || 0; t.ads += parseFloat(v.ads) || 0; }
  return t;
}
const contasDoCliente = (vinc, cid) => (vinc[String(cid)] || []).map(ct => ({
  mkt: MKT(ct.marketplace),
  id: String(ct.param_to_use?.shopId || ct.param_to_use?.meliUserId || ct.param_to_use?.amazon_account_id || ct.param_to_use?.magalu_account_id || ct.param_to_use?.shein_supplier_id || ct.external_id),
  ext: String(ct.external_id || ''),
})).filter(x => x.mkt);

// Puro: dados já lidos → tarefas sugeridas (sem olhar a lista atual).
function sugerir({ clientes, gestores, vinc, bases, alertas, conex, saldo, metasTacos, agentes, inativas, ontem }) {
  const fim = ontem, ini = isoMais(fim, -6), antFim = isoMais(ini, -1), antIni = isoMais(antFim, -6);
  const saida = [];
  for (const c of clientes || []) {
    if (!c || c.status === 'inativo') continue;
    const porMkt = {};
    for (const ct of contasDoCliente(vinc || {}, c.id)) {
      if (inativas?.[`${ct.mkt}:${ct.id}`]) continue;
      const dias = bases.get(`${ct.mkt}:${ct.id}`) || bases.get(`${ct.mkt}:${ct.ext}`); if (!dias) continue;
      const a = somar(dias, ini, fim), b = somar(dias, antIni, antFim);
      const m = porMkt[ct.mkt] = porMkt[ct.mkt] || { fat: 0, ads: 0, fat0: 0, ads0: 0, contas: [] };
      m.fat += a.fat; m.ads += a.ads; m.fat0 += b.fat; m.ads0 += b.ads; m.contas.push(ct);
    }
    const dono = gestorDoCliente(c, gestores); // 'responsavel' do cliente é o contato na loja, não o gestor
    const base = { clienteId: c.id, cliente: c.nome || '', responsavel: dono.nome, aviso: dono.aviso };
    for (const [mkt, m] of Object.entries(porMkt)) {
      const ids = new Set(m.contas.flatMap(x => [x.id, x.ext]));
      // ── queda de vendas ──
      if (m.fat0 >= BASE_MIN && m.fat < m.fat0 * (1 - QUEDA_MIN)) {
        const queda = (1 - m.fat / m.fat0) * 100, motivos = [];
        const zerados = (alertas || []).filter(x => x.mkt === mkt && ids.has(String(x.conta)) && x.t === 'ruptura' && x.ne === 'zerado').sort((a, b) => (b.rd || 0) - (a.rd || 0));
        if (zerados.length) motivos.push(`sem estoque: ${zerados.slice(0, 3).map(x => x.n).join('; ')}${zerados.length > 3 ? ` e mais ${zerados.length - 3}` : ''}`);
        if (m.ads0 >= 100 && m.ads < m.ads0 * 0.6) motivos.push(`ADS caiu ${pct((1 - m.ads / m.ads0) * 100)} (${R$(m.ads0)} → ${R$(m.ads)})`);
        if (mkt === 'shopee') for (const ct of m.contas) { const s = saldo?.lojas?.[ct.id]; if (s && s.nivel === 'zerado') motivos.push('saldo de ADS da Shopee zerado (anúncios parados)'); }
        const cx = Object.values(conex?.contas || {}).filter(x => (x.status === 'erro' || x.status === 'ads') && ids.has(String(x.id)));
        if (cx.length) motivos.push('conexão com o marketplace com problema');
        saida.push({ ...base, chave: `queda:${c.id}:${mkt}`, categoria: 'Queda de vendas', prioridade: queda >= 50 ? 'alta' : 'media', peso: m.fat0 - m.fat,
          titulo: `${c.nome} - Queda de ${pct(queda)} no ${NOME_MKT[mkt]}`,
          notas: `Automática: ${R$(m.fat)} nos últimos 7 dias × ${R$(m.fat0)} nos 7 anteriores. ${motivos.length ? `Motivo provável: ${motivos.join('; ')}.` : 'Nenhum motivo claro nos dados (estoque, ADS e conexão ok): ver preço, concorrência e reputação.'}` });
      }
      // ── ADS acima da meta ──
      const meta = parseFloat((metasTacos || {})[String(c.id)]);
      if (meta > 0 && m.ads >= ADS_MIN && m.fat > 0 && ['shopee', 'ml'].includes(mkt)) {
        const tacos = m.ads / m.fat * 100;
        if (tacos > meta * FOLGA_TACOS) {
          const ligados = m.contas.filter(ct => (agentes || []).some(a => a.marketplace === mkt && String(a.conta_id) === ct.id && a.ativo)).length;
          saida.push({ ...base, chave: `ads:${c.id}:${mkt}`, categoria: 'ADS', prioridade: tacos > meta * 1.5 ? 'alta' : 'media', peso: m.ads - m.fat * meta / 100,
            titulo: `${c.nome} - ADS ${NOME_MKT[mkt]} acima da meta (TACOS ${pct(tacos)} × meta ${pct(meta)})`,
            notas: `Automática: ${R$(m.ads)} de ADS para ${R$(m.fat)} de venda nos últimos 7 dias. ${ligados ? 'O agente de ADS está ligado nessa conta: confira na Caixa de decisões o que ele sugeriu antes de mexer à mão.' : 'O agente de ADS está desligado nessa conta.'}` });
        }
      }
    }
  }
  return saida.sort((a, b) => b.peso - a.peso);
}

// Junta com a lista atual: não repete a mesma chave por 7 dias. Devolve as novas.
function novasTarefas(sugeridas, atuais, agora = Date.now(), hoje = isoBRT(0, agora)) {
  const criadaEm = t => { const ms = Math.floor(Number(t?.id) / 100); return ms > Date.UTC(2020, 0, 1) ? ms : 0; };
  const recente = chave => (atuais || []).some(t => t?.auto === chave && (t.status !== 'concluida' || agora - criadaEm(t) < REPETE_DIAS * 864e5));
  return sugeridas.filter(s => !recente(s.chave)).slice(0, MAX_POR_DIA).map((s, i) => ({
    id: agora * 100 + 10 + i, titulo: s.titulo, cliente: s.cliente, clienteId: s.clienteId, responsavel: s.responsavel,
    status: 'pendente', prioridade: s.prioridade, prazo: isoMais(hoje, 1), categoria: s.categoria, notas: s.aviso ? `${s.notas} ${s.aviso}` : s.notas, auto: s.chave,
  }));
}

async function gerar({ sbSelect, gravarLinhas, lerStorage }, simular = false) {
  const ler = (marketplace, conta, recurso) => sbSelect('glr_sync_estado', `marketplace=eq.${marketplace}&conta_id=eq.${encodeURIComponent(conta)}&recurso=eq.${recurso}&select=cursor`).then(r => r[0]?.cursor || null).catch(() => null);
  const [clientes, gestores, vinc, metasTacos, inativas, resumos, sinais, conex, saldo, agentes] = await Promise.all([
    lerStorage('glr_clientes').then(x => x || []), lerStorage('glr_gestores').then(x => x || []).catch(() => []), lerStorage('glr_mc_vinculos').then(x => x || {}), lerStorage('glr_metas_tacos').then(x => x || {}),
    lerStorage('glr_contas_inativas').then(x => x || {}).catch(() => ({})),
    sbSelect('glr_sync_estado', 'recurso=eq.resumo&select=marketplace,conta_id,dias:cursor->dias').catch(() => []),
    sbSelect('glr_sync_estado', 'recurso=eq.sinais&select=marketplace,conta_id,alertas:cursor->alertas').catch(() => []),
    ler('sistema', 'todas', 'conexoes'), ler('sistema', 'shopee', 'saldo_ads'),
    sbSelect('glr_agente_config', 'select=conta_id,marketplace,ativo').catch(() => []),
  ]);
  const bases = new Map(resumos.map(r => [`${r.marketplace}:${r.conta_id}`, r.dias || {}]));
  const alertas = sinais.flatMap(r => (Array.isArray(r.alertas) ? r.alertas : []).map(a => ({ ...a, mkt: r.marketplace, conta: r.conta_id })));
  const sugeridas = sugerir({ clientes, gestores, vinc, bases, alertas, conex, saldo, metasTacos, agentes, inativas, ontem: isoBRT(1) });
  const atuais = (await lerStorage('glr_tarefas')) || [];
  const novas = novasTarefas(sugeridas, atuais);
  if (simular || !novas.length) return { sugeridas: sugeridas.length, novas: novas.length, simulacao: !!simular, titulos: novas.map(t => t.titulo), responsaveis: novas.map(t => t.responsavel || '(sem)') };
  // acrescenta só as novas (o banco junta): não mexe no que um gestor acabou de lançar
  await gravarLinhas('glr_tarefas', novas.map(t => ({ id: String(t.id), dados: t, novo: true })));
  return { sugeridas: sugeridas.length, novas: novas.length, titulos: novas.map(t => t.titulo) };
}

module.exports = { sugerir, novasTarefas, gerar, gestorDoCliente };
