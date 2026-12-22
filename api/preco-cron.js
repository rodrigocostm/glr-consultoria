// Cron: escaneia o preço dos anúncios ativos de TODAS as contas (ML + Shopee)
// automaticamente, sem precisar de watchlist manual, compara com o preço do
// dia anterior e dispara notificação push quando muda algo.
// Agendado via vercel.json (crons). Mesmo padrão do push-cron.js (vendas novas).
//
// Escopo: primeiros 100 anúncios ativos por conta ML, 50 por conta Shopee —
// cap deliberado pra manter o cron rápido/barato; não escaneia catálogos
// inteiros. Se precisar de mais cobertura, dá pra paginar depois.

const { pushPausado } = require('./_push-db');
const { enviarAvisoEquipe } = require('./_push-equipe');

const SUPABASE_URL = 'https://rrodqlejqyaoomutriiw.supabase.co';
const sbHeaders = (extra = {}) => {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return { apikey: key, Authorization: `Bearer ${key}`, ...extra };
};

async function sbGet(chave) {
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) return null;
  const r = await fetch(`${SUPABASE_URL}/rest/v1/glr_storage?chave=eq.${encodeURIComponent(chave)}&select=dados`, {
    headers: sbHeaders(),
  });
  if (!r.ok) return null;
  const rows = await r.json();
  return rows[0]?.dados ?? null;
}

async function sbSet(chave, dados) {
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) return;
  await fetch(`${SUPABASE_URL}/rest/v1/glr_storage?on_conflict=chave`, {
    method: 'POST',
    headers: sbHeaders({
      'Content-Type': 'application/json',
      Prefer: 'resolution=merge-duplicates,return=minimal',
    }),
    body: JSON.stringify({ chave, dados, atualizado_em: new Date().toISOString() }),
  });
}

async function mcpCall(apiKey, action, params) {
  const r = await fetch('https://mcp.tiops.com.br', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey },
    body: JSON.stringify({ action, params: params || {} }),
  });
  return r.json();
}

const R$ = v => 'R$ ' + (parseFloat(v)||0).toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2});
const novoId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

async function handler(req, res) {
  const isVercelCron = require('./_auth').cronAuthorized(req);
  if (!isVercelCron) return res.status(401).json({ error: 'unauthorized' });

  // A leitura e o histórico independem das notificações.
  try {
    const apiKey = process.env.MCP_API_KEY;
    if (!apiKey) return res.status(200).json({ ok: true, skip: 'MCP_API_KEY não configurada no servidor' });
    if (!process.env.SUPABASE_SERVICE_ROLE_KEY) return res.status(200).json({ ok: true, skip: 'SUPABASE_SERVICE_ROLE_KEY não configurada no servidor' });

    await rodadas.reservar(`${new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10)}-precos`).catch(e => console.warn('[preco-cron] rodada:', e.message));
    const contasResp = await mcpCall(apiKey, 'list_accounts', {});
    const contas = contasResp.data?.accounts || contasResp.data || [];

    const snap = (await sbGet('glr_track_precos_snap_auto')) || {};
    const logArr = (await sbGet('glr_track_precos_log')) || [];
    const mudancas = [];

    // ~75 contas processadas uma a uma estourava os 60s do plano Hobby (timeout
    // 504). Processa em paralelo, 8 contas de cada vez — cada conta só muta snap/
    // logArr/mudancas depois do próprio await resolver, então não pisa em cima de
    // outra rodando ao mesmo tempo (sem outro await no meio da mutação).
    async function processarConta(conta) {
      const mkt = (conta.marketplace||'').toLowerCase();
      const extId = conta.external_id;
      const label = conta.nickname || extId;

      try {
        if (['meli','ml','mercadolivre'].includes(mkt)) {
          const meliId = conta.param_to_use?.meliUserId || extId;
          const r = await mcpCall(apiKey, 'list_items', { meliUserId: meliId, status: 'active', limit: 100 });
          const itens = (r.results || []).map(x => x.body).filter(Boolean);
          for (const it of itens) {
            const chave = `ml_${it.id}`;
            const precoAtual = parseFloat(it.price) || 0;
            const antes = snap[chave];
            if (antes && antes._conta === extId && antes.preco !== precoAtual) {
              logArr.unshift({ id: novoId(), itemId: it.id, apelido: (it.title||it.id).slice(0,60), de: R$(antes.preco), para: R$(precoAtual), quando: new Date().toISOString() });
              mudancas.push({ conta: label, nome: it.title, de: antes.preco, para: precoAtual });
            }
            snap[chave] = { preco: precoAtual, _conta: extId };
          }
        } else if (mkt === 'shopee') {
          const shopId = conta.param_to_use?.shopId || extId;
          const rl = await mcpCall(apiKey, 'shopee_list_items', { shopId, item_status: 'NORMAL', page_size: 50 });
          const idsRaw = rl.data?.response?.item || rl.data?.item || [];
          const ids = idsRaw.map(x => x.item_id).filter(Boolean);
          if (!ids.length) return;
          const rd = await mcpCall(apiKey, 'shopee_get_items_batch', { shopId, item_id_list: ids });
          const detalhes = rd.data?.response?.item_list || [];
          for (const it of detalhes) {
            const chave = `shopee_${it.item_id}`;
            const precoAtual = it.has_model ? (parseFloat(it.price_min) || 0) : (parseFloat(it.price_info?.[0]?.current_price) || 0);
            const antes = snap[chave];
            if (antes && antes._conta === extId && antes.preco !== precoAtual) {
              logArr.unshift({ id: novoId(), itemId: it.item_id, apelido: (it.item_name||String(it.item_id)).slice(0,60), de: R$(antes.preco), para: R$(precoAtual), quando: new Date().toISOString() });
              mudancas.push({ conta: label, nome: it.item_name, de: antes.preco, para: precoAtual });
            }
            snap[chave] = { preco: precoAtual, _conta: extId };
          }
        }
      } catch(e) {
        console.warn('[preco-cron] erro conta', label, e.message);
      }
    }

    async function mapLimit(items, limit, fn) {
      const fila = [...items];
      async function trabalhador() {
        while (fila.length) {
          const item = fila.shift();
          await fn(item);
        }
      }
      await Promise.all(Array.from({ length: Math.min(limit, items.length) }, trabalhador));
    }
    await mapLimit(contas, 8, processarConta);

    await sbSet('glr_track_precos_snap_auto', snap);
    await sbSet('glr_track_precos_log', logArr.slice(0, 500));

    if (!mudancas.length) return res.status(200).json({ ok: true, mudancas: 0 });
    if (pushPausado()) return res.status(200).json({ ok: true, mudancas: mudancas.length, enviados: 0 });
    const total = mudancas.length;
    const texto = mudancas.slice(0,8).map(m => (m.nome||'Anúncio')+' · '+m.conta+': '+R$(m.de)+' → '+R$(m.para)).join('\n')
      + (total>8?'\nMais '+(total-8)+' alterações em Rastreamento.':'');
    const enviados = await enviarAvisoEquipe({tag:'precos',url:'/index.html#rastreamento',titulo:total===1?'1 preço alterado':total+' preços alterados',texto});
    return res.status(200).json({ ok: true, mudancas: mudancas.length, enviados });
  } catch(e) {
    return res.status(500).json({ error: e.message });
  }
};
const rodadas = require('./_rodadas'); // registra a rodada para o Painel de Saúde
module.exports = rodadas.acompanhar(handler, require('@vercel/functions').waitUntil);
