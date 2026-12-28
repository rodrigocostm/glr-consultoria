// ============================================================
// GLR — Central de operação (snapshot da carteira)
// ------------------------------------------------------------
// Monta, uma vez por rodada, o que a tela "Central de operação" mostra: por
// cliente ativo o faturamento do mês, a meta e a projeção, o lucro depois do
// Ads, o Ads contra o teto, a semana contra a anterior, o que o agente de Ads
// fez em R$, estoque em risco, vendas sem custo, vendas sem repasse e tarefas.
// Funções puras: o cron (api/agente-cron.js atualizarCentral) lê a base e grava
// o resultado em glr_sync_estado sistema/central/carteira; a tela só lê.
// A margem confirmada vem da apuração por pedido. Medições do agente
// continuam separadas, com os próprios registros do piloto.
// ============================================================
const piloto = require('./_piloto-lucro');
const {mktDe} = require('./_central-rentabilidade');

const num = v => { const n = typeof v === 'string' ? parseFloat(v.replace(',', '.')) : v; return Number.isFinite(n) ? n : null; };
const r0 = v => Math.round(v || 0);
const r1 = v => Math.round(v * 10) / 10;
const isoMais = (iso, n) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9&]/g, '');
const ddmm = iso => iso ? iso.slice(8, 10) + '/' + iso.slice(5, 7) : '';

// Contas de um cliente (o mesmo id que o motor de dados usa para conta_id)
const contasDoCliente = (vinc, cli) => ((vinc || {})[cli] || []).map(v => ({ id: String(v.param_to_use?.shopId || v.param_to_use?.meliUserId || v.param_to_use?.amazon_account_id || v.param_to_use?.magalu_account_id || v.param_to_use?.shein_supplier_id || v.external_id), mp: mktDe(v.marketplace) })).filter(c => c.id && c.id !== 'undefined');

// Tarefa → cliente: pelo clienteId; sem ele (o Centro de Tarefas grava "Interno"),
// pelo nome do cliente no título ("Zion - ...") ou pelo começo do título antes do " - ".
function clienteDaTarefa(t, clientes) {
  if (t?.clienteId != null && clientes.some(c => String(c.id) === String(t.clienteId))) return String(t.clienteId);
  const tit = norm(t?.titulo), pre = String(t?.titulo || '').includes(' - ') ? norm(String(t.titulo).split(' - ')[0]) : '';
  let melhor = null;
  for (const c of clientes) {
    const n = norm(c.nome), primeiro = norm(String(c.nome).split(/\s+/)[0]);
    const casa = (n.length >= 3 && tit.includes(n)) || (pre && primeiro.length >= 3 && pre.startsWith(primeiro));
    if (casa && (!melhor || n.length > melhor.n)) melhor = { id: String(c.id), n: n.length };
  }
  return melhor ? melhor.id : null;
}

// Modo do agente de Ads Shopee do cliente: o contrato fixo vale; senão o nível
// que a autonomia automática decidiu; sem nada, executa (o mesmo de contratoDaConta).
function modoAdsShopee(contrato, autoCli) {
  const nivel = k => (!(contrato?.fixo || contrato?.travar?.[k]) && autoCli?.[k]?.nivel) || (contrato?.autonomia?.[k] === 'sugerir' ? 'sugerir' : 'executar');
  const ks = ['ajuste', 'pausar', 'desfazer'].map(nivel);
  return { modo: ks.every(x => x === 'sugerir') ? 'avisa' : ks.every(x => x === 'executar') ? 'executa' : 'misto', fixo: !!contrato?.fixo };
}

function montarCarteira({ clientes, gestores, metas, tetos, vinc, resumos, margens, sinais, logs, tarefas, contratos, autonomia, pilotoDoc, pilotoEstados, hoje, adsVerificados = [], historicoPedidos = [], inativas = {} }) {
  const ontem = isoMais(hoje, -1), ini = ontem.slice(0, 8) + '01';
  const dias = Math.max(1, parseInt(ontem.slice(8, 10), 10));
  const diasMes = new Date(Date.UTC(+ontem.slice(0, 4), +ontem.slice(5, 7), 0)).getUTCDate();
  const iniAnt = isoMais(ini, -1).slice(0, 8) + '01', fimAnt = iniAnt.slice(0, 8) + String(Math.min(dias, new Date(Date.UTC(+iniAnt.slice(0, 4), +iniAnt.slice(5, 7), 0)).getUTCDate())).padStart(2, '0');
  const sem0 = isoMais(ontem, -6), semA0 = isoMais(ontem, -13), semA1 = isoMais(ontem, -7);
  const nomeGestor = id => (gestores || []).find(g => String(g.id) === String(id))?.nome?.split(' ')[0] || 'Sem gestor';
  const ativos = (clientes || []).filter(c => c && c.status !== 'inativo');
  const key = (mp,id) => `${mktDe(mp)}:${id}`;
  const resumoDe = new Map((resumos || []).map(r => [key(r.marketplace,r.conta_id), r.dias || {}]));
  const margemDe = new Map((margens || []).map(m => [key(m.marketplace,m.conta_id), m]));
  const adsDe = new Map(adsVerificados);
  const historicoDe = new Map(historicoPedidos.map(h => [key(h.marketplace,h.conta_id),h]));
  const desdeUnix = Date.parse(ini+'T00:00:00-03:00') / 1000;
  const ateMs = Date.parse(hoje+'T00:00:00-03:00');
  const sinaisDe = new Map((sinais || []).map(s => [String(s.conta_id), s]));
  const logsDe = new Map(); for (const l of logs || []) { const k = String(l.conta_id); if (!logsDe.has(k)) logsDe.set(k, []); logsDe.get(k).push(l); }
  const tarefasDe = new Map();
  for (const t of tarefas || []) {
    if (['concluida', 'cancelada'].includes(t?.status)) continue;
    const cli = clienteDaTarefa(t, ativos); if (!cli) continue;
    if (!tarefasDe.has(cli)) tarefasDe.set(cli, []);
    tarefasDe.get(cli).push({ id: t.id, t: String(t.titulo || '').slice(0, 140), r: String(t.responsavel || '').split(' ')[0], prazo: t.prazo || null, st: t.status || 'pendente', pr: t.prioridade || 'media', atr: !!(t.prazo && t.prazo < hoje) });
  }

  const out = [];
  for (const c of ativos) {
    const cid = String(c.id), contas = [...new Map(contasDoCliente(vinc, cid).filter(ct=>!inativas[key(ct.mp,ct.id)]).map(ct=>[key(ct.mp,ct.id),ct])).values()];
    let fat = 0, ads = 0, ped = 0, fatAnt = 0, f7 = 0, f7a = 0, temAnt = false;
    for (const ct of contas) for (const [d, v] of Object.entries(resumoDe.get(key(ct.mp,ct.id)) || {})) {
      const fv = num(v?.faturamento) || 0;
      if (d >= ini && d <= ontem) { fat += fv; ads += num(v?.ads) || 0; ped += num(v?.pedidos) || 0; }
      if (d >= iniAnt && d <= fimAnt) { fatAnt += fv; temAnt = true; }
      if (d >= sem0 && d <= ontem) f7 += fv;
      if (d >= semA0 && d <= semA1) f7a += fv;
    }
    if (!fat && !contas.length) continue;
    const meta = num((metas || {})[cid]) || null, teto = num((tetos || {})[cid]) || null;
    const proj = r0(fat / dias * diasMes), pm = meta ? Math.round(proj / meta * 100) : null;
    const semana = f7a > 1500 ? Math.round((f7 / f7a - 1) * 100) : null;
    const adsPct = fat > 0 ? r1(ads / fat * 100) : null;

    // Nenhuma extrapolação: a parte coberta e o pós-Ads são valores distintos.
    let bruto = 0, coberto = 0, lucroCob = 0, glr = 0, semCusto = 0, semCustoItens = 0, semLiq = 0;
    let nBase = 0, nCoberto = 0, estimados = 0, lucroEstimado = 0, comissaoEstimada = 0, adsBase = 0, pedidosIncompletos = false, adsIncompleto = false;
    const topSc = [];
    for (const ct of contas) {
      const k = key(ct.mp,ct.id), m = margemDe.get(k), a = adsDe.get(k), h = historicoDe.get(k);
      if (!m || !h?.historico_ate || h.historico_ate > desdeUnix || !(Date.parse(h.ultimo_sucesso) >= ateMs)) pedidosIncompletos = true;
      if (!a?.completo) adsIncompleto = true;
      adsBase += a?.gasto || 0;
      if (!m) continue;
      bruto += num(m.bruto) || 0; coberto += num(m.coberto) || 0; lucroCob += num(m.lucro) || 0; glr += num(m.comissao) || 0;
      semCusto += num(m.sem_custo) || 0; semCustoItens += num(m.sem_custo_itens) || 0; semLiq += num(m.sem_liquido) || 0;
      nBase += m.pedidos || 0; nCoberto += m.pedidos_cobertos || 0;
      estimados += m.pedidos_estimados || 0; lucroEstimado += m.lucro_estimado || 0; comissaoEstimada += m.comissao_estimada || 0;
      for (const x of m.top_sem_custo || []) topSc.push({ item: String(x.item_id), n: String(x.nome || '').slice(0, 80), v: r0(x.valor), conta: ct.id, mp: m.marketplace || ct.mp });
    }
    if (Math.abs(bruto - fat) > 0.05 || nBase !== ped) pedidosIncompletos = true;
    const cob = bruto > 0 ? r1(coberto / bruto * 100) : 0;
    const falta = [pedidosIncompletos && 'Base de pedidos incompleta', semCusto > 0 && 'Custos pendentes', semLiq > 0 && 'Repasses pendentes ou estimados', adsIncompleto && 'Ads sem cobertura completa'].filter(Boolean);
    const lucroCompleto = nBase > 0 && nBase === nCoberto && !falta.length;
    const margemConfirmada = nCoberto > 0 && coberto > 0 ? lucroCob / coberto : null;
    const lucro = lucroCompleto ? Math.round((lucroCob - adsBase)*100)/100 : null;
    const apuracao = { antesAds:nCoberto ? Math.round(lucroCob*100)/100 : null, comissao:Math.round(glr*100)/100,
      estimados, antesAdsEstimado:estimados ? Math.round(lucroEstimado*100)/100 : null, comissaoEstimada:Math.round(comissaoEstimada*100)/100,
      pedidos:nBase, cobertos:nCoberto, bruto:Math.round(bruto*100)/100, ads:Math.round(adsBase*100)/100, falta };
    // estoque: anúncios vendendo (14 dias) com estoque crítico ou zerado
    const est = [];
    for (const ct of contas) { const s = sinaisDe.get(ct.id); for (const [item, v] of Object.entries(s?.itens || {})) {
      if (!['critico', 'zerado'].includes(v?.ne) || !(num(v?.u14) > 0)) continue;
      est.push({ item, n: String(v.n || '').slice(0, 80), e: num(v.e) || 0, d: num(v.d), u: num(v.u14), conta: ct.id, mp: s.marketplace || ct.mp }); } }
    est.sort((a, b) => b.u - a.u);

    // agente de Ads: mudanças executadas e medidas no mês, em R$ (piloto: o R$ que ele gravou)
    const meds = [];
    for (const ct of contas) for (const l of logsDe.get(ct.id) || []) {
      const md = l.dados?.medicao; if (!md || !md.aplicado_dia || md.aplicado_dia < ini) continue;
      const v = piloto.lucroDoLog(l) ?? piloto.valorMudanca(md, lucroCompleto ? margemConfirmada : 0.1, 1, 7);
      if (v == null) continue;
      meds.push({ v: r0(v), t: String(l.titulo || '').replace(/^Aprovado manualmente — /i, '').replace(/^Meta de ROAS ajustada/, 'ROAS ajustado').slice(0, 90), d: ddmm(md.aplicado_dia), eq: piloto.aprovadaPelaEquipe(l), mp: ct.mp });
    }
    const soz = meds.filter(x => !x.eq), eq = meds.filter(x => x.eq), soma = a => a.reduce((s, x) => s + x.v, 0);
    const ag = { n: meds.length, soz: soma(soz), neq: eq.length, eq: soma(eq), top: [...meds].sort((a, b) => Math.abs(b.v) - Math.abs(a.v)).slice(0, 5) };
    const pilCfg = piloto.configCliente(pilotoDoc, cid);
    const pilModo = pilCfg && piloto.etapaLigada(pilCfg, 'ads') ? ((pilotoEstados || {})[cid]?.agentes?.ads?.modo || pilCfg.modo_inicial || 'executa') : null;
    const adsShopee = modoAdsShopee((contratos || {})[cid], (autonomia || {})[cid]);

    const tar = (tarefasDe.get(cid) || []).sort((a, b) => String(a.prazo || '9').localeCompare(String(b.prazo || '9')));
    const al = [];
    if (semana != null && semana <= -15 && f7a > 5000) al.push({ k: 'queda', v: r0(f7a - f7), semana });
    if (pm != null && pm < 80) al.push({ k: 'meta', v: r0(meta - proj), pm });
    if (teto && adsPct != null && adsPct > teto) al.push({ k: 'ads', v: r0((adsPct - teto) / 100 * fat), adsPct, teto });
    if (est.length) al.push({ k: 'estoque', v: 0, n: est.length });
    if (semCusto > 1000) al.push({ k: 'custo', v: r0(semCusto), n: semCustoItens });
    if (semLiq > 1000) al.push({ k: 'concil', v: r0(semLiq) });
    if (ag.soz < -500) al.push({ k: 'agente', v: -ag.soz });
    const atr = tar.filter(t => t.atr).length; if (atr) al.push({ k: 'tarefa', v: 0, n: atr });
    const risco = fat >= 20000 && ((pm != null && pm < 85) || (semana != null && semana <= -15 && f7a > 5000) || (lucro != null && lucro < 0));

    out.push({ id: cid, nome: c.nome, g: nomeGestor(c.gestorId), gestorId: c.gestorId ?? null, contas, meta, teto, fat: r0(fat), ads: r0(ads), ped: r0(ped),
      fatAnt: temAnt ? r0(fatAnt) : null, vsAnt: temAnt && fatAnt > 1500 ? Math.round((fat / fatAnt - 1) * 100) : null, proj, pm, semana, adsPct,
      cob, mg: lucroCompleto ? r1(margemConfirmada * 100) : null, lucro, mgPos: lucro != null && bruto > 0 ? r1(lucro / bruto * 100) : null, apuracao,
      semCusto: r0(semCusto), semCustoItens, semLiq: r0(semLiq), sc: topSc.sort((a, b) => b.v - a.v).slice(0, 3), est: est.slice(0, 5), nEst: est.length,
      ag, modos: { adsShopee, piloto: pilModo }, tar: tar.slice(0, 12), al, risco });
  }
  out.sort((a, b) => b.fat - a.fat);
  const soma = f => out.reduce((s, c) => s + (f(c) || 0), 0);
  return { versao: 2, em: new Date().toISOString(), periodo: { de: ini, ate: ontem, dias, diasMes, anterior: { de: iniAnt, ate: fimAnt } }, clientes: out,
    tot: { fat: soma(c => c.fat), proj: soma(c => c.proj), ads: soma(c => c.ads), lucro: out.length && out.every(c=>c.lucro!=null) ? Math.round(soma(c => c.lucro)*100)/100 : null, risco: out.filter(c => c.risco).length, n: out.length } };
}

// Resumo por loja dos canais sem agentes próprios (TikTok Shop, Amazon, Magalu, Shein), para o score.
function sinaisDosCanais({ margens, resumos, situacao, hoje }) {
  const canais = new Set(['tiktok', 'amazon', 'magalu', 'shein']), mapa = new Map();
  const de = (mkt, id) => { const k = `${mktDe(mkt)}:${id}`; if (!mapa.has(k)) mapa.set(k, { marketplace: mktDe(mkt), conta_id: String(id), resumo: { pedidos: 0, perdidos: 0, fat7: 0, fatAnt: 0, bruto: 0, coberto: 0, lucro: 0, semCusto: 0 } }); return mapa.get(k).resumo; };
  for (const m of margens || []) if (canais.has(mktDe(m.marketplace))) Object.assign(de(m.marketplace, m.conta_id), { bruto: num(m.bruto) || 0, coberto: num(m.coberto) || 0, lucro: num(m.lucro) || 0, semCusto: num(m.sem_custo) || 0 });
  const ativa = (mkt, id) => canais.has(mktDe(mkt)) && mapa.has(`${mktDe(mkt)}:${id}`); // só lojas de cliente ativo
  const a0 = isoMais(hoje, -7), b0 = isoMais(hoje, -14);
  for (const r of resumos || []) if (ativa(r.marketplace, r.conta_id)) for (const [d, v] of Object.entries(r.dias || {})) {
    const f = num(v?.faturamento) || 0, x = de(r.marketplace, r.conta_id);
    if (d >= a0 && d < hoje) x.fat7 += f; else if (d >= b0 && d < a0) x.fatAnt += f;
  }
  for (const s of situacao || []) if (ativa(s.marketplace, s.conta_id) && s.situacao !== 'em_aberto') { const x = de(s.marketplace, s.conta_id); x.pedidos += Number(s.n); if (s.situacao !== 'valido') x.perdidos += Number(s.n); }
  return [...mapa.values()];
}

module.exports = { montarCarteira, sinaisDosCanais, clienteDaTarefa, modoAdsShopee, contasDoCliente };
