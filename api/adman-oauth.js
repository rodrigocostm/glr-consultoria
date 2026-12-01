// ============================================================
// GLR Consultoria — "Conectar Adman" (login OAuth no MCP da Adman)
// ------------------------------------------------------------
// Mesmo caminho que o conector do claude.ai usa: descoberta OAuth do
// servidor MCP da Adman, registro dinâmico do cliente (RFC 7591), login
// com PKCE (S256) e troca do código por access + refresh token.
// O acesso fica em glr_config_privada (só o servidor lê; sem policy de RLS)
// e é usado pelo agente de ADS do ML (api/_adman.js), que renova sozinho.
//
//   POST /api/adman-oauth?acao=iniciar   (equipe logada) → { authorization_url }
//   GET  /api/adman-oauth?code&state     volta da Adman, grava o acesso
//   GET  /api/adman-oauth?acao=status    (equipe logada) → { conectado, expira_em }
//   POST /api/adman-oauth?acao=desconectar (equipe logada) apaga o acesso salvo
// ============================================================
const { createHash, randomBytes, timingSafeEqual } = require('node:crypto');
const { requireStaff } = require('./_auth');
const adman = require('./_adman');

const COOKIE = '__Secure-glr_adman_oauth';
const TTL = 600; // segundos para concluir o login

const digest = v => createHash('sha256').update(v).digest('base64url');
const cookie = (res, v, maxAge) => res.setHeader('Set-Cookie', `${COOKIE}=${v}; Max-Age=${maxAge}; Path=/api/adman-oauth; Secure; HttpOnly; SameSite=Lax`);

function redirectUri(req) {
  if (process.env.ADMAN_OAUTH_REDIRECT_URI) return process.env.ADMAN_OAUTH_REDIRECT_URI;
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  if (!/^[a-z0-9.-]+(:\d+)?$/i.test(host)) throw new Error('host');
  return `https://${host}/api/adman-oauth`;
}

// Cliente OAuth registrado na Adman (um por endereço de retorno), reaproveitado
async function clienteOAuth(meta, redirect) {
  const chave = `adman_oauth_cliente:${digest(redirect)}`;
  const salvo = await adman.lerPrivado(chave);
  if (salvo?.client_id) return salvo;
  if (!meta.registration_endpoint) throw new Error('A Adman não oferece registro de cliente.');
  const r = await fetch(meta.registration_endpoint, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(10000),
    body: JSON.stringify({
      client_name: 'GLR Consultoria — Agente de ADS', redirect_uris: [redirect],
      grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'],
      token_endpoint_auth_method: 'client_secret_post',
    }),
  });
  if (!r.ok) throw new Error(`registro de cliente recusado (HTTP ${r.status})`);
  const c = await r.json();
  if (!c.client_id) throw new Error('registro de cliente sem client_id');
  const cliente = { client_id: c.client_id, client_secret: c.client_secret || null, redirect };
  await adman.gravarPrivado(chave, cliente);
  return cliente;
}

async function iniciar(req, res) {
  const staff = await requireStaff(req, res); if (!staff) return;
  const meta = await adman.metadadosOAuth();
  const redirect = redirectUri(req);
  const cliente = await clienteOAuth(meta, redirect);
  const state = randomBytes(32).toString('base64url');
  const verifier = randomBytes(32).toString('base64url');
  const nonce = randomBytes(32).toString('base64url');
  await adman.gravarPrivado(`adman_pkce:${digest(state)}`, { verifier, browser: digest(nonce), staff: staff.id, redirect, expires: Date.now() + TTL * 1000 });
  const url = new URL(meta.authorization_endpoint);
  url.search = new URLSearchParams({
    response_type: 'code', client_id: cliente.client_id, redirect_uri: redirect, state,
    code_challenge: digest(verifier), code_challenge_method: 'S256', resource: adman.mcpUrl(),
  });
  cookie(res, nonce, TTL);
  return res.status(200).json({ authorization_url: url.href });
}

const voltar = (res, status) => { res.statusCode = 302; res.setHeader('Location', `/#agente-ml?adman=${status}`); return res.end(); };

async function callback(req, res) {
  const { state, code, error } = req.query || {};
  const nonce = String(req.headers.cookie || '').match(/(?:^|;\s*)__Secure-glr_adman_oauth=([\w-]{43})(?:;|$)/)?.[1];
  if (typeof state !== 'string' || !/^[\w-]{43}$/.test(state) || !nonce || (typeof code !== 'string' && typeof error !== 'string')) return voltar(res, 'invalido');
  const chave = `adman_pkce:${digest(state)}`;
  const tentativa = await adman.lerPrivado(chave);
  await adman.apagarPrivado(chave); // uso único
  cookie(res, '', 0);
  if (!tentativa || tentativa.expires <= Date.now() || typeof tentativa.browser !== 'string' || tentativa.browser.length !== 43 ||
      !timingSafeEqual(Buffer.from(tentativa.browser), Buffer.from(digest(nonce)))) return voltar(res, 'expirado');
  if (error) return voltar(res, 'recusado');
  const meta = await adman.metadadosOAuth();
  const cliente = await clienteOAuth(meta, tentativa.redirect);
  const r = await fetch(meta.token_endpoint, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: AbortSignal.timeout(10000),
    body: new URLSearchParams({
      grant_type: 'authorization_code', code, redirect_uri: tentativa.redirect, code_verifier: tentativa.verifier,
      client_id: cliente.client_id, ...(cliente.client_secret ? { client_secret: cliente.client_secret } : {}), resource: adman.mcpUrl(),
    }),
  });
  if (!r.ok) return voltar(res, 'falhou');
  const grant = await r.json();
  if (!grant.access_token) return voltar(res, 'falhou');
  await adman.salvarGrant(grant, { conectado_por: tentativa.staff, client_id: cliente.client_id, redirect: tentativa.redirect });
  return voltar(res, 'conectado');
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) return res.status(503).json({ error: 'Servidor sem acesso ao banco.' });
  try {
    const acao = req.query?.acao;
    if (req.method === 'POST' && acao === 'iniciar') return await iniciar(req, res);
    if (req.method === 'POST' && acao === 'desconectar') {
      if (!await requireStaff(req, res)) return;
      await adman.apagarPrivado(adman.CHAVE_GRANT);
      return res.status(200).json({ ok: true });
    }
    if (req.method === 'GET' && acao === 'status') {
      if (!await requireStaff(req, res)) return;
      const g = await adman.lerPrivado(adman.CHAVE_GRANT);
      return res.status(200).json({ conectado: !!g?.access_token, expira_em: g?.expira_em || null, conectado_em: g?.conectado_em || null, renovavel: !!g?.refresh_token, variaveis_vercel: !!process.env.ADMAN_MCP_TOKEN });
    }
    if (req.method === 'GET' && (req.query?.code || req.query?.error)) return await callback(req, res);
    res.setHeader('Allow', 'GET, POST');
    return res.status(400).json({ error: 'Use o botão Conectar Adman na tela Agente ML.' });
  } catch (e) {
    console.error('[adman-oauth]', e.message);
    if (req.method === 'GET' && req.query?.state) return voltar(res, 'falhou');
    return res.status(502).json({ error: 'Não foi possível falar com a Adman: ' + String(e.message || e).slice(0, 200) });
  }
};
