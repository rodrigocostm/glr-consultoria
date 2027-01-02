'use strict';
// ============================================================
// GLR — Agentes de preço e de título (executam pelo portão do executor)
// ------------------------------------------------------------
// Só rodam nos clientes que a Central tirou de "Como hoje" (glr_executor:
// modo 'simulacao' ou 'real'). Toda mudança passa pelo portão
// (api/_executor.js): em simulação fica registrada com antes → depois e
// motivo; em "executa nos limites" vai para a conta e é medida em R$.
//
// PREÇO (Shopee e Mercado Livre), por anúncio com custo cadastrado:
//   • sobe quando o estoque acaba em menos de 10 dias no ritmo atual, ou quando
//     a margem está abaixo do piso do cliente (até 10% por vez);
//   • desce quando a margem está folgada (15 pontos acima do piso), o estoque
//     dura mais de 45 dias e as vendas dos últimos 14 dias caíram;
//   • nunca deixa a margem abaixo do piso; espera 3 dias entre mudanças no
//     mesmo anúncio;
//   • preço requer margem de cada variação no preço exato; a comparação
//     estimada de lucro NÃO autoriza reversão automática de preço.
// TÍTULO (Shopee; Mercado Livre só em anúncio sem venda, que o ML deixa editar):
//   • escolhe anúncios com visita e pouca venda (conversão abaixo da metade da
//     mediana da loja) ou com pouca visita e estoque, cujo título não tem as
//     buscas de maior volume do produto;
//   • a IA reescreve o título com essas buscas, sem inventar característica;
//   • nunca no anúncio que já vende bem (30 ou mais vendas em 30 dias);
//   • até 3 títulos por cliente por dia; mede vendas e lucro 7 dias depois e
//     volta o título anterior quando piorou.
// Registro: glr_agente_log, origem 'agente_preco' / 'agente_titulo'.
// Arquivo com "_" na frente: não vira rota na Vercel.
// ============================================================
const executor = require('./_executor');
const travaPreco = require('./_preco-trava');

const CFG = {
  preco: { passo_pct: 5, max_pct: 10, espera_dias: 3, estoque_curto_dias: 10, estoque_longo_dias: 45, folga_pontos: 15, min_vendas30: 3, por_conta: 8 },
  titulo: { por_cliente_dia: 3, medir_dias: 7, espera_dias: 21, min_visitas30: 300, max_vendas30: 30, max_shopee: 120, max_ml: 60, palavras: 6, min_visitas_sem_venda: 30 },
};
const MODELO = 'claude-haiku-5-5';
const r1 = v => Math.round(v * 10) / 10;
const r2 = v => Math.round(v * 100) / 100;
const pctTxt = v => String(r1(v)).replace('.', ',') + '%';
const brl = v => 'R$ ' + Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dia = (ms = Date.now()) => new Date(ms - 3 * 3600e3).toISOString().slice(0, 10);
const diasDesde = iso => (Date.now() - Date.parse(iso)) / 864e5;

// margem (%) num preço novo, pela mesma conta do agente de Estoque e Margem: m = (p·rz − custo − p·aliq) / p
function margemNoPreco(s, preco) {
  if (!s || !(s.c > 0) || s.rz == null || s.m == null || !(s.p > 0) || !(preco > 0)) return null;
  const aliq = s.rz - s.c / s.p - s.m / 100;
  return r1((s.rz - s.c / preco - aliq) * 100);
}

// Decide o preço de um anúncio (só lê os sinais). Devolve null ou { pct, motivo, margemDepois }.
// margemIdeal (opcional): onde o preço quer chegar; sem ela, o alvo é o próprio piso.
// tacos (opcional): ADS da loja em % da venda. Com margemIdeal, o preço sobe até a margem
// depois do ADS (margem − TACOS) chegar na ideal, e não desce abaixo dela.
function decidirPreco(s, { margemMin, margemIdeal = null, tacos = null, ultimaDias = null, cfg = CFG.preco } = {}) {
  if (!s || !(s.c > 0) || s.m == null || !(s.p > 0) || s.rz == null) return null;
  if (s.st && s.st !== 'NORMAL' && s.st !== 'active') return null;
  if ((s.u30 || 0) < cfg.min_vendas30 || s.ne === 'zerado') return null;
  if (ultimaDias != null && ultimaDias < cfg.espera_dias) return null;
  const ritmo14 = (s.u14 || 0) / 14, ritmo30 = (s.u30 || 0) / 30;
  const ads = Number.isFinite(Number(tacos)) && tacos != null && Number(tacos) > 0 ? Math.min(40, Number(tacos)) : null;
  const metaPosAds = margemIdeal != null && ads != null ? margemIdeal + ads : null; // margem antes do ADS que deixa a ideal depois dele
  const subirAte = meta => { for (let p = 1; p <= cfg.max_pct; p++) { const m = margemNoPreco(s, s.p * (1 + p / 100)); if (m != null && m >= meta) return p; } return cfg.max_pct; };
  let pct = 0, motivo = '';
  if (s.m < margemMin) {
    // margem abaixo do piso: sobe o necessário para chegar no alvo, até o máximo por vez
    let alvo = null; const meta = metaPosAds ?? margemIdeal ?? margemMin;
    for (let p = 1; p <= cfg.max_pct; p++) { const m = margemNoPreco(s, s.p * (1 + p / 100)); if (m != null && m >= meta) { alvo = p; break; } }
    pct = alvo ?? cfg.max_pct;
    motivo = `A margem está em ${pctTxt(s.m)}, abaixo do piso de ${pctTxt(margemMin)}.`;
  } else if (s.d != null && s.d < cfg.estoque_curto_dias && s.e > 0) {
    pct = cfg.passo_pct;
    motivo = `O estoque (${s.e} un.) acaba em ${String(r1(s.d)).replace('.', ',')} dias no ritmo atual: subir o preço ganha margem e segura a ruptura.`;
  } else if (metaPosAds != null && s.m < metaPosAds - 0.05 && s.e > 0) {
    // margem depois do ADS abaixo da ideal: sobe o necessário para chegar nela, até o máximo por vez
    pct = subirAte(metaPosAds);
    motivo = `Com o ADS da loja em ${pctTxt(ads)} das vendas, a margem depois do ADS fica em ${pctTxt(s.m - ads)}, abaixo da ideal de ${pctTxt(margemIdeal)}.`;
  } else if (s.m >= (margemIdeal != null ? margemIdeal + 5 : margemMin + cfg.folga_pontos) && (s.d == null || s.d > cfg.estoque_longo_dias) && ritmo30 > 0 && ritmo14 < ritmo30 * 0.8) {
    pct = -cfg.passo_pct;
    motivo = `As vendas dos últimos 14 dias caíram ${pctTxt((1 - ritmo14 / ritmo30) * 100)} contra o mês, com margem folgada (${pctTxt(s.m)}) e estoque para ${s.d == null ? 'muito tempo' : Math.round(s.d) + ' dias'}.`;
  } else return null;
  let margemDepois = margemNoPreco(s, s.p * (1 + pct / 100));
  if (pct < 0) { // descida não passa do piso + 5 pontos nem da margem ideal (depois do ADS, quando há TACOS)
    const chao = Math.max(margemMin + 5, metaPosAds ?? margemIdeal ?? 0);
    while (pct < 0 && margemDepois != null && margemDepois < chao) { pct += 1; margemDepois = margemNoPreco(s, s.p * (1 + pct / 100)); }
    if (pct >= 0) return null;
  }
  return { pct, motivo, margemDepois, de: r2(s.p), para: require('./_preco-lote').precoNoLimite(s.p, pct) };
}

// lucro por dia de um anúncio entre duas datas (pedidos), com a margem de cada venda
function lucroDiaItem(pedidos, item, s, ini, fim, aliqPct = 0) {
  let lucro = 0, un = 0;
  for (const p of pedidos) {
    const d = dia(Date.parse(p.criado_em)); if (d < ini || d > fim) continue;
    const its = Array.isArray(p.itens) ? p.itens : [], tot = its.reduce((t, i) => t + (Number(i.preco) || 0) * (Number(i.qtd) || 0), 0);
    for (const i of its) {
      if (String(i.item_id) !== String(item)) continue;
      const val = (Number(i.preco) || 0) * (Number(i.qtd) || 0), q = Number(i.qtd) || 0;
      const liq = p.liquido != null && tot > 0 ? Number(p.liquido) * val / tot : val * (s?.rz || 0);
      lucro += liq - (s?.c || 0) * q - val * aliqPct / 100; un += q;
    }
  }
  const n = Math.max(1, Math.round((Date.parse(fim) - Date.parse(ini)) / 864e5) + 1);
  return { lucroDia: r2(lucro / n), unDia: r2(un / n) };
}

// Título: quais buscas de maior volume o título atual não tem
const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
function buscasFaltando(titulo, palavras, n = CFG.titulo.palavras) {
  const t = ' ' + norm(titulo) + ' ';
  const vistas = new Set();
  return (palavras || []).filter(k => k && k.keyword && /^[\p{L}\p{N} ]+$/u.test(k.keyword))
    .sort((a, b) => (b.search_volume || 0) - (a.search_volume || 0))
    .map(k => ({ k: norm(k.keyword), original: k.keyword, v: k.search_volume || 0 }))
    .filter(k => t.includes(' ' + k.k.split(' ')[0] + ' ')) // só buscas do mesmo produto: a primeira palavra já está no título
    .filter(k => { if (vistas.has(k.k)) return false; vistas.add(k.k); return k.k.split(' ').some(w => w.length > 2 && !t.includes(' ' + w + ' ')); })
    .slice(0, n);
}

// candidatos a título: visita com pouca venda, ou pouca visita com estoque (Shopee: visitas de 30 dias do funil)
function candidatosTitulo(sItens, funil, { cfg = CFG.titulo, semVenda = null } = {}) {
  const linhas = Object.entries(sItens || {}).map(([id, s]) => {
    const h = funil?.itens?.[id]?.h || {}, dias = Object.keys(h).sort(), v30 = dias.length ? Number(h[dias[dias.length - 1]]) || 0 : null;
    return { id, s, v30, conv: v30 > 0 ? (s.u30 || 0) / v30 : null };
  }).filter(x => x.s && x.s.n && (x.s.st == null || x.s.st === 'NORMAL' || x.s.st === 'active') && x.s.ne !== 'zerado'
    && (x.s.u30 || 0) < cfg.max_vendas30); // não mexe no título de quem já vende bem: mudar pode custar a posição na busca
  const convs = linhas.map(x => x.conv).filter(v => v != null).sort((a, b) => a - b), med = convs.length ? convs[Math.floor(convs.length / 2)] : null;
  const vis = linhas.map(x => x.v30).filter(v => v != null).sort((a, b) => a - b), q1 = vis.length ? vis[Math.floor((vis.length - 1) / 4)] : null;
  const out = [];
  for (const x of linhas) {
    if (x.v30 == null) continue;
    if (x.v30 >= cfg.min_visitas30 && med != null && x.conv < med / 2) out.push({ ...x, porque: 'conversao', motivo: `${x.v30} visitas em 30 dias e ${x.s.u30 || 0} vendas: converte ${pctTxt(x.conv * 100)}, menos da metade da média da loja (${pctTxt(med * 100)}).` });
    else if (q1 != null && x.v30 <= q1 && (x.s.e == null || x.s.e > 0)) out.push({ ...x, porque: 'visita', motivo: `Só ${x.v30} visitas em 30 dias, entre as menores da loja, com estoque disponível.` });
  }
  out.sort((a, b) => (b.v30 || 0) - (a.v30 || 0));
  // anúncios que não vendem há 30 dias não entram nos sinais: vêm à parte (lista de preços + visitas da Shopee).
  // Primeiro os que recebem visita e não vendem, depois os sem visita. Ficam atrás dos que já vendem.
  const ja = new Set(Object.keys(sItens || {}));
  const sem = (semVenda || []).filter(x => x && x.id && x.n && !ja.has(String(x.id)) && !(x.vendas > 0))
    .sort((a, b) => (b.visitas || 0) - (a.visitas || 0));
  for (const x of sem) {
    const v = x.visitas || 0, s = { n: x.n, u30: 0, c: null, rz: null };
    out.push({ id: String(x.id), s, v30: v, conv: v > 0 ? 0 : null, porque: v >= cfg.min_visitas_sem_venda ? 'conversao' : 'visita',
      motivo: v >= cfg.min_visitas_sem_venda ? `${v} visitas e nenhuma venda.` : `Sem venda e ${v ? `só ${v} visitas` : 'sem visitas'}: o título não está aparecendo nas buscas.` });
  }
  return out;
}

// palavras de público que a busca usa e o anúncio pode não escrever
const PUBLICO = new Set(['menino', 'menina', 'infantil', 'crianca', 'criancas', 'bebe', 'adulto', 'unissex', 'feminino', 'feminina', 'masculino', 'masculina', 'presente', 'kids']);
const LIGA = new Set(['de', 'da', 'do', 'das', 'dos', 'com', 'para', 'p', 'e', 'em', 'a', 'o', 'as', 'os', 'sem', 'no', 'na', 'por', 'ou', 'kit']);
const raiz = w => w.replace(/(oes|aes|ais|eis|is|es|s)$/, '');
function validarTitulo(novo, antigo, max, texto = '') {
  const t = String(novo || '').replace(/\s+/g, ' ').trim();
  if (t.length < 15 || t.length > max) return null;
  if (t === t.toLowerCase()) return null;                                // título todo em minúscula
  // nada que o anúncio não diga: cada palavra nova tem de estar no título antigo ou na descrição
  const base = new Set(norm(`${antigo} ${texto}`).split(' ').map(raiz));
  if (norm(t).split(' ').some(w => w.length > 2 && !LIGA.has(w) && !PUBLICO.has(w) && !/^\d/.test(w) && !base.has(raiz(w)))) return null;
  if (norm(t) === norm(antigo)) return null;
  if (/https?:|www\.|@|\d{8,}/i.test(t)) return null;                    // nada de link, contato ou código
  if ((t.match(/[A-ZÀ-Ú]{4,}/g) || []).length > 2) return null;            // sem título em caixa alta
  const ws = norm(t).split(' '), rep = ws.filter((w, i) => w.length > 3 && ws.indexOf(w) !== i);
  if (rep.length > 2) return null;                                       // sem repetir palavra para encher
  const nums = x => (norm(x).match(/\d+[a-z]*/g) || []), velhos = new Set(nums(antigo));
  if (nums(t).some(n => !velhos.has(n))) return null;                    // número ou medida que o título não tinha (12v, 120kg, 2 lugares)
  return t;
}

async function gerarTitulo(anthropicKey, { antigo, buscas, max, marketplace, extra }) {
  const sdk = require('@anthropic-ai/sdk'), Anthropic = sdk.default || sdk;
  const client = require('./_ia-uso').medir(new Anthropic({ apiKey: anthropicKey }), 'agente-titulo', extra);
  const r = await client.messages.create({
    // Haiku 5.5 pensa por padrão e o pensamento consumia os 200 tokens: o título vinha vazio e era descartado
    model: MODELO, max_tokens: 400, thinking: { type: 'disabled' }, output_config: { effort: 'low' },
    system: `Você reescreve títulos de anúncio de marketplace brasileiro (${marketplace}) para aparecer nas buscas. Use só o que o título atual já diz do produto: nunca invente medida, cor, material, quantidade, marca ou função. Coloque primeiro o nome do produto como as pessoas buscam, depois as buscas de maior volume que combinam com ele, sem repetir palavra, com iniciais maiúsculas e sem caixa alta. Não acrescente característica que o título atual não tenha (gaveta, porta, cor, tamanho). Até ${max} caracteres. Responda só com o título.`,
    messages: [{ role: 'user', content: `Título atual: ${antigo}\nBuscas de maior volume para este produto (da mais buscada para a menos): ${buscas.map(b => b.original).join('; ')}` }],
  });
  return (r.content || []).filter(c => c.type === 'text').map(c => c.text || '').join('').trim().split('\n')[0].replace(/^["“]|["”]$/g, '');
}

// ── Rodada ──
async function rodada(h, { clienteId = null, simular = false, limiteMs = 240000 } = {}) {
  const ini = Date.now();
  const { sbSelect, sbInsert, lerStorage, t } = h;
  // quem já está no executor novo tem preço e título cuidados por ele (api/_executor-rodada.js)
  const noExecutor = new Set((await require('./_executor-politica').ler(sbSelect)).filter(p => p.ativo).map(p => String(p.cliente_id)));
  const doc = await lerStorage(executor.CHAVE).catch(() => null);
  if (!doc) return { clientes: 0, motivo: 'nenhum cliente fora de "Como hoje"' };
  const [clientes, vinc] = await Promise.all([lerStorage('glr_clientes').then(x => x || []), lerStorage('glr_mc_vinculos').then(x => x || {})]);
  const portao = h.portao || executor.criarPortao({ sbSelect, sbInsert });
  const aliqs = await lerStorage('glr_aliquotas').catch(() => ({})) || {};
  const validarPreco = travaPreco.criar({sbSelect,lerStorage,t});
  const out = [];
  for (const cli of clientes) {
    if (clienteId != null && String(cli.id) !== String(clienteId)) continue;
    if (noExecutor.has(String(cli.id))) continue;
    const pol = executor.politicaCliente(doc, cli.id);
    if (pol.modo === 'atual' || pol.kill || pol.global_kill) continue;
    let titulosHoje = 0;
    for (const ct of vinc[String(cli.id)] || []) {
      if (Date.now() - ini > limiteMs - 30000) break;
      const mp = String(ct.marketplace || '').toLowerCase(), mkt = mp === 'shopee' ? 'shopee' : ['meli', 'ml', 'mercadolivre'].includes(mp) ? 'ml' : null;
      if (!mkt) continue;
      const conta = String(ct.param_to_use?.shopId || ct.param_to_use?.meliUserId || ct.external_id);
      const res = { cliente: cli.nome, mkt, conta, preco: [], titulo: [], medidas: [] };
      try {
        const [sinais, funil, logs] = await Promise.all([
          sbSelect('glr_sync_estado', `marketplace=eq.${mkt}&conta_id=eq.${encodeURIComponent(conta)}&recurso=eq.sinais&select=cursor`).then(r => r[0]?.cursor || {}).catch(() => ({})),
          sbSelect('glr_sync_estado', `marketplace=eq.${mkt}&conta_id=eq.${encodeURIComponent(conta)}&recurso=eq.funil&select=cursor`).then(r => r[0]?.cursor || {}).catch(() => ({})),
          sbSelect('glr_agente_log', `conta_id=eq.${encodeURIComponent(conta)}&origem=in.(agente_preco,agente_titulo,executor)&criado_em=gte.${encodeURIComponent(new Date(Date.now() - 30 * 864e5).toISOString())}&select=id,origem,tipo,resultado,dados,explicacao,criado_em&order=criado_em.desc&limit=500`).catch(() => []),
        ]);
        const sItens = sinais.itens || {}, margemMin = pol.limites.margem_minima_pct, aliq = Number(aliqs[conta]) || 0;
        const ultima = (frente, item) => logs.find(l => (l.dados?.frente === frente || (frente === 'preco' ? l.origem === 'agente_preco' : l.origem === 'agente_titulo')) && String(l.dados?.item_id ?? l.dados?.alvo) === String(item));
        const nome = s => String(s?.n || '').slice(0, 70);
        const registrar = (origem, titulo, explicacao, dados) => sbInsert('glr_agente_log', { conta_id: conta, cliente_nome: cli.nome, tipo: 'decisao', titulo: titulo.slice(0, 200), explicacao, dados, resultado: 'executado', origem }).catch(() => {});

        // 1) Título tem acompanhamento próprio. O lucro estimado não desfaz preço.
        const pedidosDe = async (desde) => sbSelect('glr_pedidos', `conta_id=eq.${encodeURIComponent(conta)}&criado_em=gte.${encodeURIComponent(desde)}&situacao=not.in.(cancelado,devolvido,reembolsado)&select=criado_em,liquido,itens&limit=5000`).catch(() => []);
        const aMedir = logs.filter(l => l.tipo === 'decisao' && l.resultado === 'executado' && !l.dados?.medicao && !l.dados?.volta_de &&
          (l.origem === 'agente_titulo' && diasDesde(l.criado_em) >= CFG.titulo.medir_dias + 1));
        if (aMedir.length) {
          const peds = await pedidosDe(new Date(Date.now() - 40 * 864e5).toISOString());
          for (const l of aMedir.slice(0, 10)) {
            const item = l.dados.item_id, s = sItens[item] || { c: l.dados.custo, rz: l.dados.rz }, n = CFG.titulo.medir_dias;
            const d0 = dia(Date.parse(l.criado_em));
            const antes = lucroDiaItem(peds, item, s, dia(Date.parse(d0) - n * 864e5 + 3 * 3600e3), dia(Date.parse(d0) - 864e5 + 3 * 3600e3), aliq);
            const depois = lucroDiaItem(peds, item, s, dia(Date.parse(d0) + 864e5 + 3 * 3600e3), dia(Date.parse(d0) + n * 864e5 + 3 * 3600e3), aliq);
            const medicao = { antes, depois, lucro: r2((depois.lucroDia - antes.lucroDia) * n), em: new Date().toISOString() };
            if (!simular) await h.sbUpdate?.('glr_agente_log', `id=eq.${l.id}`, { dados: { ...l.dados, medicao } }).catch(() => {});
            res.medidas.push({ item, frente: l.origem, lucro: medicao.lucro });
            if (medicao.lucro < 0) { // piorou: volta o valor anterior, pelo mesmo portão
              const volta = { acao: 'anuncio', de: l.dados.titulo_para, para: l.dados.titulo_de };
              const g = await portao({ mkt, conta, ...volta, alvo: item, item_id: item, nome: nome(s) || item, cliente_nome: cli.nome, simular, margemDepois: l.dados.margem_antes ?? null,
                motivo: `Voltando: o lucro do anúncio caiu ${brl(-medicao.lucro)} em ${n} dias depois da mudança.` });
              if (g.ok && !simular) await aplicarMudanca(t, mkt, conta, item, volta).then(r => r.ok && registrar(l.origem, `Voltou o título — ${nome(s) || item}`,
                `O lucro estimado do anúncio caiu ${brl(-medicao.lucro)} em ${n} dias; voltei o título anterior.`, { item_id: item, volta_de: l.id, frente: 'anuncios', titulo_de: volta.de, titulo_para: volta.para }));
            }
          }
        }

        // 2) preço
        const decs = [];
        for (const [item, s] of Object.entries(sItens)) {
          if (!simular && pol.modo !== 'simulacao' && mkt === 'shopee' && (s.fr !== 'produto' || !s.taxaRef || s.taxaRef.estimada)) continue;
          const u = ultima('preco', item);
          const editado = logs.find(l=>l.origem==='agente_preco' && (l.resultado==='executado'||l.dados?.verificacao_pendente===true) && String(l.dados?.item_id)===item);
          const d = decidirPreco(s, { margemMin, ultimaDias: editado ? diasDesde(editado.criado_em) : null });
          if (d) decs.push({ item, s, d, u });
        }
        decs.sort((a, b) => (b.s.u30 || 0) * (b.s.p || 0) - (a.s.u30 || 0) * (a.s.p || 0));
        for (const { item, s, d, u } of decs.slice(0, CFG.preco.por_conta)) {
          if (simular || pol.modo === 'simulacao') {
            const g = await portao({ mkt, conta, acao:'preco', alvo:item, item_id:item, nome:nome(s), de:d.de, para:d.para, cliente_nome:cli.nome,
              simular, motivo:d.motivo+' Projeção do anúncio, ainda sem a validação individual para publicar.' });
            res.preco.push({item,nome:nome(s),...d,estado:g.executor||'simulado'});
            continue;
          }
          if (!pol.frentes.preco) continue;
          const r = await aplicarMudanca(t,mkt,conta,item,{acao:'preco',pct:d.pct},validarPreco({mkt,conta,item,cliente:cli}));
          res.preco.push({item,nome:nome(s),...d,estado:r.ok?'executado':'segurado',...(r.ok?{de:r.de,para:r.para}:{erro:r.erro})});
          if (r.ok) await registrar('agente_preco', `Preço ${d.pct > 0 ? 'subiu' : 'baixou'} ${pctTxt(Math.abs(d.pct))} — ${nome(s)}`, d.motivo,
            {item_id:item,frente:'preco',preco_de:r.de,preco_para:r.para,pct:d.pct,variacoes:r.linhas,custo:s.c,rz:s.rz});
          else {
            // Bloqueio, não aprovação: não encaminhar um atalho à Caixa.
            if (r.enviada||!u||u.resultado!=='bloqueado'||u.explicacao!==r.erro||diasDesde(u.criado_em)>=1)
              await sbInsert('glr_agente_log',{conta_id:conta,cliente_nome:cli.nome,tipo:'sistema',titulo:`Preço segurado — ${nome(s)||item}`.slice(0,200),
                explicacao:r.erro,dados:{item_id:item,frente:'preco',cliente_id:cli.id,verificacao_pendente:r.enviada===true},resultado:'bloqueado',origem:'agente_preco'}).catch(()=>{});
          }
        }

        // 3) título (até 3 por cliente por dia)
        if (titulosHoje < CFG.titulo.por_cliente_dia && pol.frentes.anuncios) {
          const cands = mkt === 'shopee' ? candidatosTitulo(sItens, funil) : [];
          for (const c of cands) {
            if (titulosHoje >= CFG.titulo.por_cliente_dia || Date.now() - ini > limiteMs - 30000) break;
            const u = ultima('anuncios', c.id); if (u && diasDesde(u.criado_em) < CFG.titulo.espera_dias) continue;
            const prop = await tituloNovo(h, mkt, conta, c.id); if (!prop) continue;
            const { atual, novo, buscas } = prop;
            titulosHoje++;
            const g = await portao({ mkt, conta, acao: 'anuncio', alvo: c.id, item_id: c.id, nome: nome(c.s), de: atual.titulo, para: novo, cliente_nome: cli.nome, simular,
              motivo: `${c.motivo} O título não tem as buscas ${buscas.slice(0, 3).map(b => `"${b.original}"`).join(', ')}.` });
            res.titulo.push({ item: c.id, de: atual.titulo, para: novo, porque: c.porque, estado: g.executor || (g.ok ? 'executar' : 'segurado') });
            if (g.ok && !simular && g.executor === 'executar') {
              const r = await aplicarMudanca(t, mkt, conta, c.id, { acao: 'anuncio', para: novo });
              if (r.ok) await registrar('agente_titulo', `Título reescrito — ${nome(c.s)}`, c.motivo, { item_id: c.id, frente: 'anuncios', titulo_de: atual.titulo, titulo_para: novo, custo: c.s.c, rz: c.s.rz, buscas: buscas.map(b => b.original) });
            }
          }
        }
      } catch (e) { res.erro = e.message || String(e); }
      out.push(res);
    }
  }
  return { clientes: new Set(out.map(o => o.cliente)).size, contas: out, ms: Date.now() - ini };
}

// Título novo para um anúncio, com as buscas que faltam nele. null = não há o que melhorar.
async function tituloNovo(h, mkt, conta, id, extra) {
  const atual = await lerTitulo(h.t, mkt, conta, id).catch(() => null); if (!atual?.titulo) return null;
  if (atual.status && atual.status !== 'NORMAL') return null; // anúncio fora do ar: não mexe
  if (mkt === 'ml' && atual.vendidos > 0) return null; // o ML não deixa mudar o título de anúncio com venda
  const kw = mkt === 'shopee' ? await h.t('shopee_ads_recommended_keywords', { shopId: conta, item_id: Number(id) }).catch(() => null) : null;
  const buscas = buscasFaltando(atual.titulo, h.buscas || (kw?.response || kw?.data?.response || {}).suggested_keyword_list || []);
  if (buscas.length < 2 || !h.anthropicKey) return null; // o título já cobre as buscas que importam
  const max = mkt === 'ml' ? CFG.titulo.max_ml : CFG.titulo.max_shopee;
  try {
    const novo = validarTitulo(await (h.gerarTitulo || gerarTitulo)(h.anthropicKey, { antigo: atual.titulo, buscas, max, marketplace: mkt === 'ml' ? 'Mercado Livre' : 'Shopee', extra: { conta_id: conta, ...extra } }), atual.titulo, max, atual.texto || '');
    return novo ? { atual, novo, buscas } : null;
  } catch (_) { return null; }
}

async function lerTitulo(t, mkt, conta, id) {
  if (mkt === 'shopee') {
    const r = await t('shopee_get_items_batch', { shopId: conta, item_id_list: [Number(id)] });
    const b = ((r?.data ?? r)?.response || (r?.data ?? r))?.item_list?.[0];
    return b ? { titulo: b.item_name, vendidos: null, status: b.item_status || null, texto: b.description || '' } : null;
  }
  const r = await t('raw_read', { method: 'GET', path: `/items/${id}?attributes=id,title,sold_quantity`, meliUserId: conta });
  const b = r?.data ?? r;
  return b?.title ? { titulo: b.title, vendidos: Number(b.sold_quantity) || 0 } : null;
}

// aplica na conta e só conta como feito o que o canal confirmou
async function aplicarMudanca(t, mkt, conta, id, m, conferir) {
  if (m.acao === 'preco') return require('./_preco-lote').aplicarGuardado(t,{mkt,conta,id,pct:m.pct},conferir);
  if (m.acao === 'anuncio') {
    const r = mkt === 'shopee' ? await t('shopee_update_item', { shopId: conta, item_id: Number(id), item_name: m.para })
      : await t('update_item', { meliUserId: conta, item_id: id, title: m.para });
    const d = r?.data ?? r; if (r?.error || d?.error) return { ok: false, erro: String(r?.error || d?.error) };
    // a Shopee demora alguns segundos para mostrar o título novo: lê de novo antes de dar erro
    for (let n = 0; n < 4; n++) {
      if (n) await new Promise(ok => setTimeout(ok, (aplicarMudanca.esperaMs ?? 4000) * n));
      const lido = await lerTitulo(t, mkt, conta, id).catch(() => null);
      if (lido?.titulo === m.para) return { ok: true };
    }
    return { ok: false, erro: 'o canal não mostrou o título novo' };
  }
  return { ok: false, erro: 'ação desconhecida' };
}

module.exports = { CFG, margemNoPreco, decidirPreco, lucroDiaItem, buscasFaltando, candidatosTitulo, validarTitulo, tituloNovo, rodada, aplicarMudanca };
