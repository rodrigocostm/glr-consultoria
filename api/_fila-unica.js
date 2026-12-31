// ============================================================
// GLR Consultoria — Fila Única de Exceções
// ------------------------------------------------------------
// Junta tudo que pede uma pessoa (carteira da Central, sugestões e exceções dos agentes,
// score, conexões, reclamações com prazo, saldo de ADS, implantação e retenção)
// em UMA exceção por assunto e cliente, com o R$ em jogo e quem resolve:
//   • tecnico      — gestor técnico (meta: 10 a 15 por dia);
//   • comercial    — Comercial/CS: tudo que depende de falar com o cliente;
//   • operacional  — Gestor Operacional: conexões.
// "Em jogo" é sempre a mesma medida, para dar para comparar: lucro estimado em um
// mês. Faturamento vira lucro pela margem apurada do cliente (sem apuração, 10%).
// O que não dá para calcular fica sem valor na tela e entra na ordem por um peso.
// Funções puras; quem lê e grava é rodar(). Nada aqui altera marketplace.
// ============================================================
const SC = require('../js/score-contas.js');
const { tipoDe } = require('../js/acoes-agente.js');
const { mktDe } = require('./_central-rentabilidade');

const POR_GESTOR = 15, SEMANAS_MES = 4.3, MARGEM_PADRAO = 0.10;
const SCORE_BAIXO = 50, SCORE_QUEDA = 15, H = 3600e3, DIA = 24 * H;
// Saldo: o valor certo da recarga e a mensagem pronta para o gestor mandar ao cliente
const SA = require('./_saldo-ads');
function pedidoSaldo(logs) {
  const ult = new Map(); for (const l of logs) ult.set(String(l.conta_id), l); // um por loja, o mais novo
  const p = SA.pedido([...ult.values()].map(l => ({ nome: String(l.cliente_nome || l.titulo || '').slice(0, 60), nivel: l.dados?.nivel, recarga: l.dados?.recarga_sugerida })));
  if (!p) return { recomendacao: 'Peça ao cliente a recarga do saldo de ADS na Shopee.', dados: { ir: 'agente' } };
  return { recomendacao: `Peça ao cliente a recarga de R$ ${p.total.toLocaleString('pt-BR')} na Shopee. Mensagem pronta: ${p.texto}`, dados: { ir: 'agente', recarga: p.total, mensagem: p.texto } };
}
const SETOR = { conexao: 'operacional', cruzadas: 'operacional', saldo: 'comercial', custo: 'comercial', retencao: 'comercial', onboarding: 'comercial' };
const NOME = { ml: 'Mercado Livre', shopee: 'Shopee', tiktok: 'TikTok Shop', amazon: 'Amazon', magalu: 'Magalu', shein: 'Shein' };
const num = v => { const n = parseFloat(v); return Number.isFinite(n) ? n : 0; };
const r0 = v => Math.round(v || 0);
const brl = v => 'R$ ' + r0(v).toLocaleString('pt-BR');
const pl = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
const data = iso => { const d = new Date(Date.parse(iso) - 3 * H).toISOString(); return `${d.slice(8, 10)}/${d.slice(5, 7)} às ${d.slice(11, 16).replace(':', 'h')}`; };

// score de cada loja hoje (último registro) e uma semana antes
function notas(registros, cfgSalva) {
  const cfg = SC.config(cfgSalva), dias = Object.keys(registros || {}).sort(), ult = dias[dias.length - 1], saida = {};
  if (!ult) return saida;
  const alvo = SC.diaMenos(ult, 7), antes = dias.filter(d => d <= alvo).pop();
  const nota = (dia, loja) => { const m = dia && SC.metricasDoRegistro(registros[dia], loja); return m ? SC.deMetricas(m, cfg) : null; };
  for (const loja of Object.keys(registros[ult].lojas || {})) {
    const r = nota(ult, loja); if (r?.score == null) continue;
    const a = nota(antes, loja)?.score ?? null;
    saida[loja] = { score: r.score, antes: a, fracos: SC.fracos(r, cfg).slice(0, 3).map(f => f.nome) };
  }
  return saida;
}

function montar({ carteira, clientes = [], gestores = [], logs = [], scores = {}, conexoes = {}, reclamacoes = [], acoes = [], cruzadas = [], agora = Date.now() }) {
  const gestorDe = new Map(gestores.map(g => [String(g.id), g.nome])), cadastro = new Map(clientes.map(c => [String(c.id), c]));
  const donos = new Map(), porCli = new Map(), itens = [];
  for (const c of carteira?.clientes || []) {
    porCli.set(String(c.id), { c, logs: [], quedas: [], saldo: [], conexoes: [], reclamacoes: [], notas: [], acoes: [], cruzadas: null });
    for (const ct of c.contas || []) donos.set(`${mktDe(ct.mp)}:${ct.id}`, String(c.id));
  }
  const doDono = (mkt, conta) => porCli.get(donos.get(`${mktDe(mkt)}:${conta}`));
  for (const l of logs) {
    const d = l.dados || {}, ficha = d.cliente_id && porCli.get(String(d.cliente_id)) || doDono(d.marketplace === 'ml' ? 'ml' : 'shopee', l.conta_id) || doDono('ml', l.conta_id);
    if (!ficha) continue;
    if (d.acao === 'saldo_ads') ficha.saldo.push(l);
    else if (d.acao === 'retencao' || d.acao === 'onboarding') ficha[d.acao] = l;
    else if (d.acao === 'abc_queda' || d.tendencia) ficha.quedas.push(l);
    else ficha.logs.push(l);
  }
  for (const x of Object.values(conexoes || {})) if (['erro', 'ads'].includes(x?.status)) doDono(x.mkt, x.id)?.conexoes.push(x);
  for (const r of reclamacoes) { const f = doDono(r.marketplace, r.conta_id); if (f) f.reclamacoes.push(...(r.itens || []).map(x => ({ ...x, mkt: r.marketplace }))); }
  for (const a of acoes) porCli.get(String(a.cliente_id))?.acoes.push(a);
  for (const x of cruzadas) { const f = porCli.get(String(x.cliente_id)); if (f) f.cruzadas = x; } // venda no cliente errado (api/_vendas-cruzadas.js)
  for (const [loja, n] of Object.entries(scores)) { const [mkt, ...id] = loja.split(':'); doDono(mkt, id.join(':'))?.notas.push({ ...n, mkt, loja }); }

  for (const [cid, f] of porCli) {
    const c = f.c, m = c.mg > 0 ? c.mg / 100 : MARGEM_PADRAO, al = Object.fromEntries((c.al || []).map(a => [a.k, a]));
    const cad = cadastro.get(cid) || {}, gid = c.gestorId ?? cad.gestorId ?? null, lucroMes = num(c.fat) * m;
    // peso: lugar na ordem quando não há R$ calculado (fração do lucro do mês do cliente)
    const por = (tipo, x) => itens.push({ chave: `${tipo}:${cid}`, tipo, setor: SETOR[tipo] || 'tecnico', cliente_id: cid, cliente_nome: c.nome,
      gestor_id: gid == null ? null : String(gid), gestor_nome: gestorDe.get(String(gid)) || null, topo: false, humano: false, ...x,
      impacto: x.impacto > 0 ? r0(x.impacto) : null, prioridade: r0(Math.max(x.impacto || 0, (x.peso || 0) * lucroMes)), peso: undefined });

    if (al.queda || al.meta) {
      const q = al.queda, mt = al.meta, top = [...f.quedas].sort((a, b) => num(a.dados.perda_semana) - num(b.dados.perda_semana)).slice(0, 3).map(l => String(l.titulo).replace(/^Curva A[^—]*— /, ''));
      por('vendas', { impacto: Math.max(q ? q.v * SEMANAS_MES : 0, mt ? mt.v : 0) * m,
        titulo: q ? `Vendas da semana ${q.semana}% contra a anterior` : `Projeção do mês em ${mt.pm}% da meta`,
        detalhe: [q && mt && `Projeção em ${mt.pm}% da meta.`, q && `${brl(q.v)} a menos na semana.`, !q && `Faltam ${brl(mt.v)} no ritmo atual.`, top.length && `Produtos que mais caíram: ${top.join('; ')}.`].filter(Boolean).join(' '),
        recomendacao: top.length ? 'Confira estoque, preço e campanha desses produtos primeiro.' : 'Abra Vendas e veja qual loja e qual produto puxou a queda.', dados: { ir: q ? 'vendas' : 'plano-acao' } });
    }
    if (al.ads || al.agente) por('ads', { impacto: (al.ads?.v || 0) + (al.agente?.v || 0),
      titulo: al.ads ? `ADS em ${String(al.ads.adsPct).replace('.', ',')}% do faturamento, teto de ${String(al.ads.teto).replace('.', ',')}%` : 'Mudanças do agente de ADS com resultado negativo no mês',
      detalhe: [al.ads && `${brl(al.ads.v)} acima do teto no mês.`, al.agente && `As mudanças do agente somam ${brl(al.agente.v)} negativos no mês (estimado).`].filter(Boolean).join(' '),
      recomendacao: 'Comece pelas campanhas que mais gastam sem venda.', dados: { ir: 'agente' } });
    if (c.nEst) por('estoque', { peso: Math.min(0.3, 0.03 * c.nEst), titulo: `${pl(c.nEst, 'anúncio vendendo', 'anúncios vendendo')} com estoque crítico ou zerado`,
      detalhe: (c.est || []).slice(0, 3).map(e => `${e.n}: ${pl(r0(e.e), 'unidade', 'unidades')}, vendeu ${e.u} em 14 dias`).join('; '),
      recomendacao: 'Avise a reposição e tire a verba de ADS do que vai zerar.', dados: { ir: 'estoque-margem' } });
    const semCusto = al.custo; if (semCusto) por('custo', { peso: 0.3 * Math.min(1, semCusto.v / Math.max(1, num(c.fat))), titulo: `${pl(semCusto.n, 'anúncio vendeu', 'anúncios venderam')} sem custo cadastrado`,
      detalhe: `${brl(semCusto.v)} vendidos no mês sem saber a margem.`, recomendacao: 'Peça os custos ao cliente. Ele mesmo pode preencher no portal, em Produtos.', dados: { ir: 'produtos' } });

    const prontas = f.logs.filter(l => tipoDe(l.dados)), mao = f.logs.filter(l => !tipoDe(l.dados) && l.dados?.acao !== 'informativa');
    const ganho = ls => ls.reduce((s, l) => s + Math.max(0, num(l.dados?.impacto)), 0) * SEMANAS_MES;
    const maiores = ls => [...ls].sort((a, b) => num(b.dados?.impacto) - num(a.dados?.impacto));
    if (prontas.length) por('aprovar', { impacto: ganho(prontas), peso: 0.02, titulo: pl(prontas.length, 'sugestão pronta para aprovar', 'sugestões prontas para aprovar'),
      detalhe: maiores(prontas).slice(0, 3).map(l => String(l.titulo).replace(/^Sugestão(:| de) ?/, '')).join('; '), recomendacao: 'Aprovar executa na hora, na conta do cliente.',
      dados: { ir: 'decisoes', log_ids: maiores(prontas).slice(0, 40).map(l => l.id) } });
    if (mao.length) por('ajuste', { impacto: ganho(mao), peso: 0.01, titulo: pl(mao.length, 'ajuste para fazer no painel do marketplace', 'ajustes para fazer no painel do marketplace'),
      detalhe: maiores(mao).slice(0, 3).map(l => l.titulo).join('; '), recomendacao: 'O passo a passo de cada um está na Caixa de decisões.', dados: { ir: 'decisoes', log_ids: maiores(mao).slice(0, 40).map(l => l.id) } });

    // o que os agentes executores não fazem sozinhos: passou do limite do cliente ou é assunto de pessoa
    if (f.acoes.length) { const as = [...f.acoes].sort((a, b) => num(b.impacto) - num(a.impacto)), perguntas = as.filter(a => a.agente === 'prevenda').length;
      por('executor', { humano: as.every(a => !a.payload), impacto: as.reduce((s, a) => s + num(a.impacto), 0), peso: perguntas ? 0.1 : 0.05, titulo: pl(as.length, 'exceção dos agentes espera decisão', 'exceções dos agentes esperam decisão'),
        detalhe: as.slice(0, 3).map(a => a.rotulo || a.motivo).join('; '), recomendacao: perguntas ? `${pl(perguntas, 'pergunta de comprador precisa', 'perguntas de compradores precisam')} de resposta sua no Mercado Livre.` : 'Abra, leia o motivo e decida cada uma.', dados: { acao_ids: as.slice(0, 40).map(a => a.id) } }); }

    const zerado = f.saldo.filter(l => l.dados.nivel === 'zerado');
    if (f.saldo.length) por('saldo', { peso: zerado.length ? 0.25 : 0.08, topo: zerado.length > 0 && num(c.fat) >= 20000, titulo: zerado.length ? `Anúncios parados: ${pl(zerado.length, 'loja', 'lojas')} sem saldo de ADS` : 'Saldo de ADS da Shopee acabando',
      detalhe: f.saldo.slice(0, 3).map(l => String(l.titulo)).join('; '), ...pedidoSaldo(f.saldo) });
    if (f.cruzadas) por('cruzadas', { peso: 0.6, topo: true, impacto: null, titulo: f.cruzadas.titulo, detalhe: f.cruzadas.detalhe + (f.cruzadas.impacto > 0 ? ` Total fora do lugar: ${brl(f.cruzadas.impacto)}.` : ''),
      recomendacao: f.cruzadas.recomendacao, dados: { ir: 'integracoes', chaves: f.cruzadas.chaves } });
    if (f.conexoes.length) por('conexao', { peso: 0.5, topo: true, titulo: f.conexoes.length === 1 ? `${f.conexoes[0].nome} (${NOME[f.conexoes[0].mkt] || f.conexoes[0].mkt}) com problema na conexão` : `${f.conexoes.length} lojas com problema na conexão`,
      detalhe: f.conexoes.map(x => `${x.nome}: ${x.acao || 'reconecte a conta'}`).join(' '), recomendacao: 'Sem a conexão, vendas, preço e ADS desta loja ficam no escuro.', dados: { ir: 'integracoes' } });

    // reclamação, mediação e devolução: nunca automático, sempre com uma pessoa
    const urg = f.reclamacoes.filter(x => x.acao && x.prazo && Date.parse(x.prazo) > agora - DIA && Date.parse(x.prazo) < agora + 3 * DIA).sort((a, b) => Date.parse(a.prazo) - Date.parse(b.prazo));
    if (urg.length) por('reclamacao', { humano: true, peso: 0.2, topo: Date.parse(urg[0].prazo) < agora + DIA, titulo: `${pl(urg.length, 'reclamação espera', 'reclamações esperam')} resposta, a primeira até ${data(urg[0].prazo)}`,
      detalhe: urg.slice(0, 3).map(x => `Pedido ${x.pedido}: ${x.produto || 'produto não informado'}`).join('; '),
      recomendacao: ({ send_message_to_mediator: 'Responda ao mediador com fotos e o histórico do pedido.', send_attachments: 'Envie as provas pedidas pelo marketplace.', refund: 'Decida o reembolso com o cliente.' })[urg[0].acao] || 'Abra a reclamação e responda antes do prazo.', dados: { ir: 'atendimento' } });

    const baixas = f.notas.filter(n => n.score < SCORE_BAIXO), quedas = f.notas.filter(n => n.antes != null && n.antes - n.score >= SCORE_QUEDA), ruins = [...new Set([...baixas, ...quedas])].sort((a, b) => a.score - b.score);
    if (ruins.length) { const p = ruins[0];
      por('score', { peso: 0.35, topo: true, titulo: ruins.length === 1 ? `Score da loja ${NOME[p.mkt] || p.mkt} em ${p.score}${p.antes != null && p.antes !== p.score ? ` (era ${p.antes} há 7 dias)` : ''}` : `${ruins.length} lojas com score baixo ou em queda, a pior com ${p.score}`,
        detalhe: ruins.slice(0, 3).map(n => `${NOME[n.mkt] || n.mkt} ${n.score}: ${n.fracos.join(', ') || 'sem ponto fraco isolado'}`).join('; '), recomendacao: p.fracos[0] ? `Comece por ${p.fracos[0].toLowerCase()}.` : 'Abra o score e veja o que caiu.', dados: { ir: 'score-operacao', lojas: ruins.map(n => ({ loja: n.loja, score: n.score, antes: n.antes })) } }); }
    if (f.retencao) por('retencao', { peso: 0.6, topo: num(f.retencao.dados.score) >= 70, titulo: `Cliente em risco de cancelar (${num(f.retencao.dados.score)}/100)`, detalhe: (f.retencao.dados.motivos || []).slice(0, 3).join('; '), recomendacao: 'Marque uma conversa e leve o dossiê do cliente.', dados: { ir: 'retencao' } });
    if (f.onboarding) por('onboarding', { peso: 0.2, titulo: `Implantação travada em ${num(f.onboarding.dados.pct)}%`, detalhe: `Falta: ${(f.onboarding.dados.faltam || []).join(', ')}`, recomendacao: 'Cobre do cliente o que falta para começar.', dados: { ir: 'onboarding' } });
  }
  return itens.map(({ peso, ...x }) => x).sort((a, b) => b.topo - a.topo || b.prioridade - a.prioridade);
}

// Compara o que vale agora com o que já está na tabela.
//   vivas = linhas abertas/adiadas; fechadas = resolvidas/descartadas nos últimos 7 dias
// O que a equipe resolveu fica quieto por 7 dias, a não ser que piore 50% ou chegue sugestão nova.
function conciliar(itens, vivas, fechadas, agora = Date.now()) {
  const viva = new Map(vivas.map(x => [x.chave, x])), fechada = new Map(), atuais = new Set(itens.map(x => x.chave)), iso = new Date(agora).toISOString();
  for (const x of fechadas) if (x.status !== 'normalizada' && !(Date.parse(fechada.get(x.chave)?.fechada_em) > Date.parse(x.fechada_em))) fechada.set(x.chave, x);
  const novas = [], atualizar = [];
  for (const i of itens) {
    const v = viva.get(i.chave), f = fechada.get(i.chave);
    if (v) { atualizar.push({ ...i, id: v.id, atualizada_em: iso }); continue; }
    if (f && agora - Date.parse(f.fechada_em) < 7 * DIA) {
      const ids = d => d?.log_ids || d?.acao_ids, vistos = new Set(ids(f.dados) || []), novidade = (ids(i.dados) || []).some(id => !vistos.has(id));
      const lista = !!ids(i.dados);
      if (lista ? !novidade : !(num(i.prioridade) > num(f.prioridade) * 1.5)) continue;
    }
    novas.push(i);
  }
  return { novas, atualizar, normalizadas: vivas.filter(x => !atuais.has(x.chave)).map(x => x.id),
    voltam: vivas.filter(x => x.status === 'adiada' && atuais.has(x.chave) && Date.parse(x.adiada_ate) <= agora).map(x => x.id) };
}

// fontes que falharam não podem fechar exceção por engano: sem leitura completa, a rodada para com erro
async function rodar({ sbSelect, sbInsert, sbUpdate, sbUpsert, lerStorage }, { simular = false, agora = Date.now() } = {}) {
  const paginar = async (t, qs) => { const out = []; for (let o = 0; o < 20000; o += 1000) { const p = await sbSelect(t, `${qs}&limit=1000&offset=${o}`); out.push(...p); if (p.length < 1000) break; } return out; };
  const hoje = SC.hojeBRT(agora), enc = encodeURIComponent, dez = enc(new Date(agora - 10 * DIA).toISOString());
  const [central, clientes, gestores, logs, regs, cfg, con, rec, vivas, fechadas, acoes, cruz] = await Promise.all([
    sbSelect('glr_sync_estado', 'marketplace=eq.sistema&conta_id=eq.central&recurso=eq.carteira&select=cursor,ultimo_sucesso'), lerStorage('glr_clientes'), lerStorage('glr_gestores'),
    paginar('glr_agente_log', `tipo=eq.alerta&resultado=eq.so_alerta&criado_em=gte.${dez}&select=id,conta_id,cliente_nome,titulo,dados,criado_em&order=criado_em.desc,id`),
    sbSelect('glr_storage', `chave=gte.${SC.CHAVE_DIA}${SC.diaMenos(hoje, 9)}&chave=lte.${SC.CHAVE_DIA}${hoje}&select=chave,dados`), lerStorage('glr_dc_score').catch(() => null),
    sbSelect('glr_sync_estado', 'marketplace=eq.sistema&conta_id=eq.conexoes&recurso=eq.todas&select=cursor'),
    paginar('glr_sync_estado', 'recurso=eq.reputacao&select=marketplace,conta_id,itens:cursor->reclamacoes&order=marketplace,conta_id'),
    paginar('glr_fila_excecoes', 'status=in.(aberta,adiada)&select=id,chave,status,adiada_ate&order=id'),
    paginar('glr_fila_excecoes', `status=in.(resolvida,descartada)&fechada_em=gte.${enc(new Date(agora - 7 * DIA).toISOString())}&select=chave,status,fechada_em,prioridade,dados&order=id`),
    paginar('glr_acao_fila', 'status=eq.escalada&select=id,cliente_id,agente,rotulo,motivo,impacto,payload&order=id'),
    sbSelect('glr_sync_estado', 'marketplace=eq.sistema&conta_id=eq.vendas_cruzadas&recurso=eq.diaria&select=cursor').catch(() => [])]);
  const carteira = central[0]?.cursor;
  if (!carteira?.clientes?.length) throw new Error('A Central ainda não tem o retrato da carteira; a fila ficou como estava.');
  const registros = Object.fromEntries(regs.filter(r => r.dados?.lojas).map(r => [r.chave.slice(SC.CHAVE_DIA.length), r.dados]));
  const itens = montar({ carteira, clientes: clientes || [], gestores: gestores || [], logs, scores: notas(registros, cfg), conexoes: con[0]?.cursor?.contas, reclamacoes: rec.map(r => ({ ...r, itens: Array.isArray(r.itens) ? r.itens : [] })), acoes,
    cruzadas: Date.parse(cruz[0]?.cursor?.em) > agora - 3 * DIA ? (cruz[0].cursor.fila || []) : [], agora }); // conferência de mais de 3 dias não vale mais
  const p = conciliar(itens, vivas, fechadas, agora);
  const resumo = { excecoes: itens.length, novas: p.novas.length, atualizadas: p.atualizar.length, normalizadas: p.normalizadas.length, voltaram: p.voltam.length };
  if (simular) return { simulacao: true, ...resumo, itens };
  const lotes = (l, n) => Array.from({ length: Math.ceil(l.length / n) }, (_, i) => l.slice(i * n, i * n + n));
  for (const l of lotes(p.atualizar, 200)) await sbUpsert('glr_fila_excecoes', l, 'id'); // sem status: quem resolveu no meio da rodada não perde a decisão
  for (const l of lotes(p.novas, 200)) await sbInsert('glr_fila_excecoes', l);
  for (const l of lotes(p.voltam, 100)) await sbUpdate('glr_fila_excecoes', `id=in.(${l.join(',')})&status=eq.adiada`, { status: 'aberta', adiada_ate: null });
  for (const l of lotes(p.normalizadas, 100)) await sbUpdate('glr_fila_excecoes', `id=in.(${l.join(',')})&status=in.(aberta,adiada)`, { status: 'normalizada', nota: 'O sistema não vê mais este problema.' });
  return resumo;
}

module.exports = { montar, notas, conciliar, rodar, POR_GESTOR };
