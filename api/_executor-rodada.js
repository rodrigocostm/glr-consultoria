'use strict';
// Uma passada do executor, fora do cron grande. Só clientes com política ativa.

const regras = require('./_executor-regras');
const fila = require('./_executor-fila');
const motor = require('./_executor-aplicar');

async function mcp(action, params) {
  const key = process.env.MCP_API_KEY;
  if (!key) throw new Error('MCP_API_KEY não configurada');
  const r = await fetch('https://mcp.tiops.com.br', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-api-key': key },
    body: JSON.stringify({ action, params: params || {} }), signal: AbortSignal.timeout(20000),
  });
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new Error(j?.error || `Tiops ${r.status}`);
  return j;
}

async function cursor(mkt, conta, recurso) {
  const rows = await fila.select('glr_sync_estado', `marketplace=eq.${encodeURIComponent(mkt)}&conta_id=eq.${encodeURIComponent(conta)}&recurso=eq.${recurso}&select=cursor`).catch(() => []);
  return rows?.[0]?.cursor || null;
}

function fresco(c, horas) {
  const t = typeof c?.em === 'number' ? c.em : Date.parse(c?.em || '');
  return Number.isFinite(t) && Date.now() - t <= horas * 36e5;
}

async function custosDe(clienteId) {
  const rows = await fila.select('glr_sku_custo', `cliente_id=eq.${encodeURIComponent(clienteId)}&select=item_id,sku,custo&limit=5000`).catch(() => []);
  const porId = {}, porSku = {};
  for (const r of rows || []) {
    if (r.item_id) porId[r.item_id] = Number(r.custo);
    if (r.sku) porSku[String(r.sku).toUpperCase()] = Number(r.custo);
  }
  return { porId, porSku, n: (rows || []).length };
}

async function registrar(clienteId, agente, status, resumo) {
  await fila.inserir('glr_executor_rodada', { cliente_id: String(clienteId), agente, status, resumo: resumo || {}, terminado_em: new Date().toISOString() }).catch(() => {});
}

async function gateAds(row) {
  if (!['ads_ml', 'ads_shopee'].includes(row.agente) || row.origem === 'espelho_ads') return { ok: true };
  const comando = require('./_gestor-ia-comando');
  const mkt = row.marketplace === 'ml' ? 'ml' : 'shopee';
  if (!comando.noEscopo(mkt, row.conta_id)) return { ok: true };
  const mapa = { subir_orcamento: 'orcamento', baixar_orcamento: 'orcamento', subir_roas: 'roas', baixar_roas: 'roas', pausar_campanha: 'pausar', pausar_anuncio: 'pausar', orcamento: 'orcamento', roas: 'roas', pausar: 'pausar', retomar: 'retomar' };
  const acao = mapa[row.tipo];
  if (!acao) return { ok: true };
  const [sinais, lucro] = await Promise.all([cursor(mkt, row.conta_id, 'sinais'), cursor('sistema', 'piloto:11', 'piloto_lucro')]);
  return comando.decidir({
    mkt, conta: row.conta_id, acao, de: row.antes?.valor, para: row.depois?.valor,
    itens: row.payload?.itens || [], tacos: row.payload?.tacos, teto: row.payload?.teto,
    contexto: { sinais, lucro }, agora: Date.now(),
  });
}

async function drenar(politica, limite, adman) {
  if (politica.kill_switch) {
    await fila.patch('glr_acao_fila', `cliente_id=eq.${encodeURIComponent(politica.cliente_id)}&status=eq.pendente`, { status: 'bloqueada', erro: 'Kill switch ligado.' }).catch(() => {});
    return { aplicadas: 0, erros: 0 };
  }
  const rows = await fila.reivindicar(politica.cliente_id, limite).catch(() => []);
  let aplicadas = 0, erros = 0;
  for (const row of rows || []) {
    const humano = !!row.decidido_por;
    if (politica.dry_run && !humano) {
      await fila.patch('glr_acao_fila', `id=eq.${row.id}`, { status: 'dry_run', erro: null });
      continue;
    }
    const gate = await gateAds(row);
    if (gate && gate.ok === false) {
      await fila.patch('glr_acao_fila', `id=eq.${row.id}`, { status: 'bloqueada', erro: `Gestor IA: ${gate.motivo}` });
      continue;
    }
    try {
      const resultado = await motor.aplicar(row, mcp, adman);
      await fila.patch('glr_acao_fila', `id=eq.${row.id}`, { status: 'executada', resultado: resultado || {}, erro: null, executado_em: new Date().toISOString() });
      if (row.item_id && ['preco', 'promocao', 'campanha', 'concorrencia'].includes(row.agente)) {
        await fila.patch('glr_agente_log', `conta_id=eq.${encodeURIComponent(row.conta_id)}&tipo=eq.alerta&resultado=eq.so_alerta&dados->>item_id=eq.${encodeURIComponent(row.item_id)}`, { resultado: 'executado' }).catch(() => {});
      }
      aplicadas++;
    } catch (e) {
      erros++;
      await fila.patch('glr_acao_fila', `id=eq.${row.id}`, { status: 'erro', erro: String(e.message || e).slice(0, 400) }).catch(() => {});
    }
  }
  return { aplicadas, erros };
}

async function sugerirTitulo(antes, fonte) {
  const sdk = require('@anthropic-ai/sdk');
  const Anthropic = sdk.default || sdk;
  const client = require('./_ia-uso').medir(new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY }), 'executor');
  const r = await client.messages.create({
    model: 'claude-haiku-5-5', max_tokens: 200,
    system: 'Reordene o título de um anúncio de marketplace. Use somente palavras que já estão no título ou na fonte. Não invente medida, material, garantia, frete ou promoção. Responda só o título, em no máximo 60 caracteres.',
    messages: [{ role: 'user', content: `Título: ${antes}\nFonte: ${String(fonte || '').slice(0, 500)}` }],
  });
  return r.content.filter(b => b.type === 'text').map(b => b.text).join(' ').trim();
}

async function propor(politica, feitos, adman) {
  const { dia, hora } = regras.partesBRT();
  const { vinc } = await fila.politicasEVinculos();
  const contas = regras.contasDoCliente(vinc, politica.cliente_id).filter(c => ['ml', 'shopee', 'tiktok'].includes(c.mkt));
  const tab = await custosDe(politica.cliente_id);
  const recentes = await fila.select('glr_acao_fila', `cliente_id=eq.${encodeURIComponent(politica.cliente_id)}&criado_em=gte.${encodeURIComponent(new Date(Date.now() - 21 * 864e5).toISOString())}&select=tipo,status,item_id,criado_em&order=criado_em.desc&limit=500`).catch(() => []);
  const pausados = regras.pausadosAbertos(recentes);
  const notas = [];
  let n = 0;
  async function guardar(agente, lista) {
    if (!regras.deveRodar(agente, hora, feitos.has(agente))) return;
    let propostas = 0;
    for (const acao of lista || []) {
      if (!acao) continue;
      const row = await fila.enfileirar(politica, acao, {});
      if (row) { propostas++; n++; }
    }
    await registrar(politica.cliente_id, agente, 'ok', { propostas });
  }
  if (politica.kill_switch) {
    await registrar(politica.cliente_id, 'orquestrador', 'pulado', { motivo: 'kill switch' });
    return { propostas: 0, notas: ['Kill switch ligado.'] };
  }
  for (const c of contas.filter(x => x.mkt === 'ml' || x.mkt === 'shopee')) {
    const sinais = await cursor(c.mkt, c.id, 'sinais');
    const promos = await cursor(c.mkt, c.id, 'promocoes');
    if (fresco(sinais, 18)) {
      const emPromo = new Set(Object.entries(promos?.itens || {}).filter(([, x]) => x.emPromo).map(([id]) => id));
      await guardar('preco', regras.proporPrecos({ itens: sinais.itens, aliq: sinais.aliquota, custos: tab, politica, mkt: c.mkt, conta: c.id, dia, emPromo }));
      await guardar('estoque', regras.proporEstoque({ itens: sinais.itens, politica, mkt: c.mkt, conta: c.id, dia, pausados }));
    } else notas.push(`${c.mkt} ${c.id}: sem leitura recente de estoque e margem.`);
    if (fresco(promos, 40)) {
      const ofertas = regras.proporOfertas({ cursor: promos, sinais: sinais || {}, custos: tab, politica, mkt: c.mkt, conta: c.id, dia });
      await guardar('promocao', ofertas.promo);
      await guardar('campanha', ofertas.campanha);
    }
    await guardar('reputacao', regras.proporReputacao(await cursor(c.mkt, c.id, 'reputacao'), politica, c.mkt, c.id));
    if (c.mkt !== 'ml') continue;
    const conv = await cursor('ml', c.id, 'conversao');
    await guardar('concorrencia', regras.proporConcorrencia({ lista: conv?.perdendo, custos: tab, politica, conta: c.id, dia }));
    const qual = await cursor('ml', c.id, 'qualidade');
    await guardar('fotos', regras.proporFotos(qual?.itens, politica, 'ml', c.id));
    if (regras.deveRodar('anuncio', hora, feitos.has('anuncio')) && politica.agente_anuncio && process.env.ANTHROPIC_API_KEY) {
      const alvos = Object.entries(qual?.itens || {}).filter(([, x]) => /t[ií]tulo|nome do an[uú]ncio|product name/i.test([x.qa, ...(x.pend || [])].join(' '))).slice(0, 2);
      const lista = [];
      for (const [id, x] of alvos) {
        try {
          const bruto = await mcp('get_item', { meliUserId: c.id, item_id: id });
          const body = bruto?.body || bruto?.data || bruto || {};
          const antes = body.title || x.n || '';
          const novo = regras.tituloSeguro(antes, await sugerirTitulo(antes, body.title || ''), antes, 60);
          if (!novo) continue;
          lista.push({ agente: 'anuncio', tipo: 'titulo', marketplace: 'ml', conta_id: c.id, item_id: id, rotulo: antes, chave: `an:${c.id}:${id}:${dia}`, motivo: 'Título reordenado só com palavras que já estavam no anúncio. Preço e estoque não entram.', antes: { titulo: antes }, depois: { titulo: novo }, payload: { acao: 'update_item', params: { meliUserId: c.id, item_id: id, title: novo } }, rollback: { acao: 'update_item', params: { meliUserId: c.id, item_id: id, title: antes } }, origem: 'executor' });
        } catch (e) { notas.push(`anúncio ${id}: ${e.message}`); }
      }
      await guardar('anuncio', lista);
    }
    if (regras.deveRodar('sac', hora, feitos.has('sac')) && politica.agente_sac && process.env.MCP_API_KEY) {
      const liberadas = await require('./_atendimento-ia').contasLiberadas(ch => fila.storage(ch)).catch(() => new Map());
      if (liberadas.has(String(c.id))) notas.push('Perguntas: o Atendimento IA do portal já responde esta conta. O executor não manda de novo.');
      else {
        const rq = await mcp('ml_list_questions', { meliUserId: c.id, status: 'UNANSWERED', limit: 8 }).catch(e => { notas.push(`perguntas: ${e.message}`); return null; });
        const lista = [];
        for (const q of (rq?.questions || rq?.data?.questions || []).slice(0, 4)) {
          let extra = {};
          if (regras.triagemSac(q.text).acao === 'seguir' && process.env.ANTHROPIC_API_KEY) {
            try {
              const g = await require('./_atendimento-ia').gerar(process.env.ANTHROPIC_API_KEY, { canal: 'Pergunta no anúncio', limite: 800, dados: 'Sem ficha além do texto da pergunta.', conversa: String(q.text || '').slice(0, 800) });
              extra = { acaoIa: g.acao, texto: g.texto, motivoIa: g.motivo };
            } catch (e) { extra = { acaoIa: 'humano', motivoIa: e.message }; }
          }
          const acao = regras.proporSac({ conta: c.id, ref: `ml:q:${q.id}`, pergunta: q.text, produto: q.item_id, item_id: q.item_id, envio: { question_id: String(q.id) }, ...extra }, politica);
          if (acao) lista.push(acao);
        }
        await guardar('sac', lista);
      }
    }
  }
  if (regras.deveRodar('mix', hora, feitos.has('mix'))) {
    const lista = [];
    for (const c of contas.filter(x => x.mkt === 'ml' || x.mkt === 'shopee')) {
      try {
        const ontem = new Date(Date.now() - 27 * 36e5).toISOString().slice(0, 10);
        const pedidos = await require('./_curva-abc').lerPedidosCurva(fila.select, c.mkt, [c.id], ontem);
        lista.push(...regras.proporMix(require('./_curva-abc').curvaSemanal(pedidos, ontem).produtos, politica, c.mkt, dia));
      } catch (e) { notas.push(`mix ${c.mkt}: ${e.message}`); }
    }
    await guardar('mix', lista);
  }
  if (regras.deveRodar('financeiro', hora, feitos.has('financeiro'))) {
    const ids = contas.map(c => encodeURIComponent(c.id)).join(',');
    const desde = new Date(Date.now() - 14 * 864e5).toISOString();
    const pedidos = ids ? await fila.select('glr_pedidos', `conta_id=in.(${ids})&situacao=eq.valido&criado_em=gte.${encodeURIComponent(desde)}&select=marketplace,conta_id,pedido_id,criado_em,valor_bruto,liquido&order=criado_em.desc&limit=300`).catch(() => []) : [];
    await guardar('financeiro', regras.proporFinanceiro(pedidos, politica, dia));
  }
  await guardar('expansao', regras.proporExpansao((await cursor('sistema', `cliente:${politica.cliente_id}`, 'expansao'))?.oportunidades, politica));
  if (regras.deveRodar('ads_ml', hora, feitos.has('ads_ml')) && politica.agente_ads_ml) {
    const ml = contas.find(c => c.mkt === 'ml');
    if (!ml) notas.push('ADS ML: a Zion não tem conta de Mercado Livre vinculada.');
    else {
      const auto = await fila.select('glr_ads_autonomo', `conta_id=eq.${encodeURIComponent(ml.id)}&select=ligado,modo,adman_cust_id&limit=1`).catch(() => []);
      if (auto?.[0]?.ligado && auto[0].modo === 'execucao') {
        notas.push('ADS ML já executa pela automação Adman. O executor não aplica de novo.');
        await registrar(politica.cliente_id, 'ads_ml', 'ok', { modo: 'espelho' });
      } else {
        try {
          const admanMod = require('./_adman');
          if (!(await admanMod.disponivel())) throw new Error('Adman não conectada. Em ADS Mercado Livre, use Conectar Adman.');
          const meta = await fila.select('glr_agente_config', `marketplace=eq.ml&conta_id=eq.${encodeURIComponent(ml.id)}&select=meta_acos&limit=1`).catch(() => []);
          const agente = require('./_agente-ml-adman');
          const cliente = adman || admanMod.criarCliente();
          const dados = await agente.coletar(cliente, auto?.[0]?.adman_cust_id || ml.id, dia);
          const { acoes } = agente.decidir({ ...dados, metaAcos: meta?.[0]?.meta_acos ?? null }, { conta_id: ml.id }, []);
          await guardar('ads_ml', acoes.map(a => regras.deAdman(a, ml.id, dia, { teto: meta?.[0]?.meta_acos ?? null })));
        } catch (e) {
          notas.push(`ADS ML: ${e.message}`);
          await registrar(politica.cliente_id, 'ads_ml', 'erro', { motivo: String(e.message).slice(0, 240) });
        }
      }
    }
  }
  if (regras.deveRodar('resumo', hora, feitos.has('resumo')) && politica.agente_orquestrador) {
    const doDia = await fila.select('glr_acao_fila', `cliente_id=eq.${encodeURIComponent(politica.cliente_id)}&criado_em=gte.${encodeURIComponent(new Date(Date.now() - 20 * 36e5).toISOString())}&select=status,tipo&limit=500`).catch(() => []);
    await guardar('resumo', [{ agente: 'orquestrador', tipo: 'resumo', forcarStatus: 'executada', conta_id: '', marketplace: '', chave: `resumo:${politica.cliente_id}:${dia}`, motivo: regras.textoResumo(doDia, dia), origem: 'executor', antes: {}, depois: { dia }, payload: {} }]);
  }
  return { propostas: n, notas, custos: tab.n };
}

async function rodarCliente(politica, adman) {
  const { dia } = regras.partesBRT();
  const rodadas = await fila.select('glr_executor_rodada', `cliente_id=eq.${encodeURIComponent(politica.cliente_id)}&iniciado_em=gte.${encodeURIComponent(dia + 'T03:00:00.000Z')}&select=agente,status&limit=200`).catch(() => []);
  const feitos = new Set((rodadas || []).filter(r => r.status === 'ok').map(r => r.agente));
  const proposta = await propor(politica, feitos, adman);
  const drenagem = await drenar(politica, 6, adman);
  return { cliente_id: politica.cliente_id, ...proposta, ...drenagem };
}

async function rodarTodos() {
  const { politicas } = await fila.politicasEVinculos();
  const saida = [];
  for (const p of politicas || []) if (p.ativo) saida.push(await rodarCliente(p));
  return { ok: true, clientes: saida };
}

module.exports = { rodarTodos, rodarCliente, drenar, mcp, gateAds };
