// ============================================================
// GLR Consultoria — Cliente do MCP da Adman (servidor → servidor)
// ------------------------------------------------------------
// A Adman expõe as ferramentas de ADS do Mercado Livre (leitura e escrita)
// como um servidor MCP (protocolo JSON-RPC por HTTP). O Agente de ADS
// autônomo do ML (api/_agente-ml-adman.js) usa este cliente.
//
// Acesso (o primeiro que existir):
//   1. botão "Conectar Adman" na tela Agente ML (api/adman-oauth.js): login
//      OAuth na Adman; access + refresh token em glr_config_privada
//      (chave 'adman_oauth'), renovado sozinho antes de vencer;
//   2. variáveis no Vercel: ADMAN_MCP_TOKEN (chave fixa, se a Adman fornecer).
// ADMAN_MCP_URL é opcional (padrão https://mcp.ad-man.io/v1/mcp).
// Sem nenhum dos dois, o agente não roda (responde "skip" explicando).
//
// Arquivo com "_" na frente: não vira rota na Vercel.
// ============================================================

const MCP_PADRAO = 'https://mcp.ad-man.io/v1/mcp';
const mcpUrl = () => process.env.ADMAN_MCP_URL || MCP_PADRAO;
const CHAVE_GRANT = 'adman_oauth';
const SUPABASE_URL = 'https://rrodqlejqyaoomutriiw.supabase.co';
const svc = () => { const key = process.env.SUPABASE_SERVICE_ROLE_KEY; return { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }; };

// ── glr_config_privada (só service role) ──
async function lerPrivado(chave, fetchFn = fetch) {
  const r = await fetchFn(`${SUPABASE_URL}/rest/v1/glr_config_privada?chave=eq.${encodeURIComponent(chave)}&select=valor`, { headers: svc(), signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error(`glr_config_privada HTTP ${r.status}`);
  const v = (await r.json())[0]?.valor;
  if (v == null) return null;
  try { return typeof v === 'string' ? JSON.parse(v) : v; } catch { return null; }
}
async function gravarPrivado(chave, valor, fetchFn = fetch) {
  const r = await fetchFn(`${SUPABASE_URL}/rest/v1/glr_config_privada?on_conflict=chave`, { method: 'POST', headers: { ...svc(), Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify({ chave, valor: JSON.stringify(valor) }), signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error(`glr_config_privada grava HTTP ${r.status}`);
}
async function apagarPrivado(chave, fetchFn = fetch) {
  await fetchFn(`${SUPABASE_URL}/rest/v1/glr_config_privada?chave=eq.${encodeURIComponent(chave)}`, { method: 'DELETE', headers: svc(), signal: AbortSignal.timeout(10000) });
}

// ── OAuth da Adman (descoberta pelo padrão MCP) ──
async function metadadosOAuth(fetchFn = fetch) {
  const u = new URL(mcpUrl());
  const pr = await fetchFn(`${u.origin}/.well-known/oauth-protected-resource${u.pathname}`, { signal: AbortSignal.timeout(10000) });
  const recurso = pr.ok ? await pr.json() : {};
  const as = String(recurso.authorization_servers?.[0] || `${u.origin}/`).replace(/\/$/, '');
  const r = await fetchFn(`${as}/.well-known/oauth-authorization-server`, { signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error(`descoberta OAuth da Adman falhou (HTTP ${r.status})`);
  const m = await r.json();
  if (!m.authorization_endpoint || !m.token_endpoint) throw new Error('descoberta OAuth da Adman incompleta');
  return m;
}

async function salvarGrant(grant, extra = {}, fetchFn = fetch, anterior = null) {
  const valor = {
    ...(anterior || {}), ...extra,
    access_token: grant.access_token,
    refresh_token: grant.refresh_token || anterior?.refresh_token || null,
    expira_em: Number.isFinite(+grant.expires_in) && +grant.expires_in > 0 ? new Date(Date.now() + grant.expires_in * 1000).toISOString() : null,
    scope: grant.scope ?? anterior?.scope ?? null,
    ...(anterior ? { renovado_em: new Date().toISOString() } : { conectado_em: new Date().toISOString() }),
  };
  await gravarPrivado(CHAVE_GRANT, valor, fetchFn);
  return valor;
}

// Token do servidor: env fixa > acesso do "Conectar Adman" (renova se faltar < 2 min)
async function tokenServidor({ forcarRenovacao = false, fetchFn = fetch } = {}) {
  if (process.env.ADMAN_MCP_TOKEN) return process.env.ADMAN_MCP_TOKEN;
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) return null;
  const g = await lerPrivado(CHAVE_GRANT, fetchFn);
  if (!g?.access_token) return null;
  const vence = g.expira_em ? Date.parse(g.expira_em) : Infinity;
  if (!forcarRenovacao && vence - Date.now() > 120000) return g.access_token;
  if (!g.refresh_token || !g.client_id) return forcarRenovacao ? null : g.access_token;
  const meta = await metadadosOAuth(fetchFn);
  const cli = await lerPrivado(`adman_oauth_cliente:${require('node:crypto').createHash('sha256').update(g.redirect || '').digest('base64url')}`, fetchFn).catch(() => null);
  const r = await fetchFn(meta.token_endpoint, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: AbortSignal.timeout(10000),
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: g.refresh_token, client_id: g.client_id, ...(cli?.client_secret ? { client_secret: cli.client_secret } : {}), resource: mcpUrl() }),
  });
  if (!r.ok) throw new Error(`a Adman recusou renovar o acesso (HTTP ${r.status}): reconecte em Agente ML → Conectar Adman`);
  const novo = await salvarGrant(await r.json(), {}, fetchFn, g);
  return novo.access_token;
}

// Tem como falar com a Adman? (env ou conexão salva)
async function disponivel() {
  if (process.env.ADMAN_MCP_TOKEN) return true;
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) return false;
  return !!(await lerPrivado(CHAVE_GRANT).catch(() => null))?.access_token;
}
function configurado() { return !!process.env.ADMAN_MCP_TOKEN; }

// Lê a resposta do MCP: JSON puro ou fluxo SSE ("data: {...}")
async function lerResposta(r) {
  const tipo = r.headers.get('content-type') || '';
  const txt = await r.text();
  if (tipo.includes('text/event-stream')) {
    const linhas = txt.split('\n').filter(l => l.startsWith('data:')).map(l => l.slice(5).trim()).filter(Boolean);
    for (let i = linhas.length - 1; i >= 0; i--) { try { const j = JSON.parse(linhas[i]); if (j.result || j.error) return j; } catch { /* linha parcial */ } }
    return {};
  }
  try { return txt ? JSON.parse(txt) : {}; } catch { throw new Error(`Adman respondeu algo que não é JSON (HTTP ${r.status}): ${txt.slice(0, 200)}`); }
}

// token: texto fixo ou função async ({ forcarRenovacao }) => texto (ex.: tokenServidor)
function criarCliente({ url = mcpUrl(), token = tokenServidor, fetchFn = fetch } = {}) {
  let sessao = null, iniciado = false, seq = 0, atual = null, renovou = false;
  const pegarToken = async (forcar = false) => (typeof token === 'function' ? token({ forcarRenovacao: forcar }) : token);
  async function rpc(method, params, notificacao = false) {
    if (atual == null) atual = await pegarToken();
    if (!atual) throw new Error('Adman não conectada: use Agente ML → Conectar Adman');
    const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${atual}` };
    if (sessao) headers['Mcp-Session-Id'] = sessao;
    const corpo = notificacao ? { jsonrpc: '2.0', method, params } : { jsonrpc: '2.0', id: ++seq, method, params };
    const r = await fetchFn(url, { method: 'POST', headers, body: JSON.stringify(corpo), signal: AbortSignal.timeout(45000) });
    const sid = r.headers.get('mcp-session-id'); if (sid) sessao = sid;
    if (notificacao) return null;
    if (r.status === 401 && typeof token === 'function' && !renovou) {
      renovou = true; atual = await pegarToken(true); sessao = null;
      if (atual) { // tenta de novo uma vez com o acesso renovado (sessão nova)
        if (method !== 'initialize') { iniciado = false; await iniciar(); }
        return rpc(method, params, notificacao);
      }
    }
    if (!r.ok && r.status !== 200) {
      const t = await r.text().catch(() => '');
      const e = new Error(`Adman HTTP ${r.status}: ${t.slice(0, 300)}`); e.status = r.status; throw e;
    }
    const j = await lerResposta(r);
    if (j.error) { const e = new Error(`Adman: ${j.error.message || JSON.stringify(j.error)}`); e.status = j.error.code; throw e; }
    return j.result;
  }
  async function iniciar() {
    if (iniciado) return;
    await rpc('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'glr-agente-ads', version: '1.0' } });
    await rpc('notifications/initialized', {}, true).catch(() => {});
    iniciado = true;
  }
  // Chama uma ferramenta e devolve o JSON que ela respondeu (texto do 1º bloco)
  async function chamar(nome, args) {
    await iniciar();
    const res = await rpc('tools/call', { name: nome, arguments: args || {} });
    const txt = (res?.content || []).filter(c => c.type === 'text').map(c => c.text).join('\n');
    if (res?.isError) { const e = new Error(txt || `Adman recusou ${nome}`); const m = /status (\d{3})/.exec(txt); if (m) e.status = Number(m[1]); throw e; }
    if (res?.structuredContent) return res.structuredContent;
    try { return JSON.parse(txt); } catch { return { texto: txt }; }
  }
  return { chamar };
}

module.exports = { configurado, disponivel, criarCliente, lerResposta, tokenServidor, metadadosOAuth, salvarGrant, lerPrivado, gravarPrivado, apagarPrivado, mcpUrl, CHAVE_GRANT };
