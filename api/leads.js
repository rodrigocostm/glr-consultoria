// Candidatura do teste grátis do agente de Ads (teste-agente-ads.html).
// O navegador só fala com este endpoint. A service role fica no servidor.
// A policy anon_pode_inserir_lead continua no banco porque landing.html e
// shopee.html ainda inserem com a chave anon (pública, só INSERT). Este
// formulário não usa essa via: valida, limita e não devolve outros leads.

const SUPABASE_URL = 'https://rrodqlejqyaoomutriiw.supabase.co';
const ORIGEM = 'teste-agente-ads';
const JANELA_MS = 10 * 60 * 1000;
const MAX_POR_JANELA = 5;
const baldes = new Map();

function texto(v, max) {
  if (typeof v !== 'string') return null;
  const s = v.replace(/[\u0000-\u001F\u007F]/g, '').replace(/\s+/g, ' ').trim();
  if (!s || s.length > max || /[<>]/.test(s)) return null;
  return s;
}

function telefoneDe(v) {
  if (typeof v !== 'string') return null;
  const d = v.replace(/\D/g, '');
  if (d.length < 10 || d.length > 13) return null;
  if (d.length > 11 && !d.startsWith('55')) return null;
  if (/^(\d)\1+$/.test(d)) return null;
  return d;
}

function emailDe(v) {
  if (typeof v !== 'string') return null;
  const s = v.trim().toLowerCase();
  if (s.length < 6 || s.length > 160) return null;
  if (!/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(s)) return null;
  return s;
}

function lojaDe(v) {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (!s || s.length > 400) return null;
  let u;
  try { u = new URL(s); } catch { return null; }
  if (u.protocol !== 'https:' || u.username || u.password) return null;
  const h = u.hostname.toLowerCase();
  const dominio = h === 'shopee.com' || h === 'shopee.com.br' || h.endsWith('.shopee.com') || h.endsWith('.shopee.com.br');
  if (!dominio) return null;
  return u.toString();
}

function utmDe(v) {
  if (v == null || v === '') return null;
  if (typeof v !== 'string') return false;
  const s = v.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, 120);
  return s || null;
}

function honeypot(body) {
  const v = body && body.empresa2;
  if (v == null) return false;
  if (typeof v === 'string') return v.trim() !== '';
  return true;
}

function validar(body) {
  const nome = texto(body.nome, 120);
  if (!nome || nome.length < 2) return { ok: false, error: 'Informe o nome com pelo menos 2 caracteres.' };
  const telefone = telefoneDe(body.whatsapp ?? body.telefone);
  if (!telefone) return { ok: false, error: 'Informe um WhatsApp com DDD. Exemplo: (11) 99999-9999.' };
  const email = emailDe(body.email);
  if (!email) return { ok: false, error: 'Informe um e-mail válido.' };
  const loja_url = lojaDe(body.loja ?? body.loja_url);
  if (!loja_url) return { ok: false, error: 'Informe o link da loja na Shopee, começando com https:// e no domínio shopee.com.br.' };
  const faturamento = texto(body.faturamento, 80);
  if (!faturamento) return { ok: false, error: 'Informe o faturamento mensal aproximado na Shopee.' };
  const utm_source = utmDe(body.utm_source);
  const utm_campaign = utmDe(body.utm_campaign);
  if (utm_source === false || utm_campaign === false) return { ok: false, error: 'Não foi possível ler a origem do anúncio.' };
  return {
    ok: true,
    lead: {
      nome,
      telefone,
      email,
      loja_url,
      marketplace: 'Shopee',
      faturamento,
      origem: ORIGEM,
      utm_source,
      utm_campaign,
      status: 'novo',
    },
  };
}

function ipDe(req) {
  const h = req.headers || {};
  const ler = k => h[k] || h[k.toLowerCase()] || '';
  const xff = String(ler('x-forwarded-for')).split(',')[0].trim();
  return (xff || String(ler('x-real-ip')).trim() || 'desconhecido').slice(0, 80) || 'desconhecido';
}

function dentroDoLimite(ip, agora = Date.now()) {
  let b = baldes.get(ip);
  if (!b || agora - b.inicio >= JANELA_MS) b = { inicio: agora, n: 0 };
  b.n += 1;
  baldes.set(ip, b);
  if (baldes.size > 5000) {
    for (const [k, v] of baldes) if (agora - v.inicio >= JANELA_MS) baldes.delete(k);
  }
  return b.n <= MAX_POR_JANELA;
}

function lerCorpo(req) {
  const b = req.body;
  if (b == null || b === '') return { valor: {} };
  if (typeof b === 'string') {
    if (b.length > 8000) return { grande: true };
    try {
      const valor = JSON.parse(b);
      if (!valor || typeof valor !== 'object' || Array.isArray(valor)) return { invalido: true };
      return { valor };
    } catch { return { invalido: true }; }
  }
  if (typeof b !== 'object' || Array.isArray(b)) return { invalido: true };
  try {
    if (JSON.stringify(b).length > 8000) return { grande: true };
  } catch { return { invalido: true }; }
  return { valor: b };
}

function responder(res, status, body) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  return res.status(status).json(body);
}

async function handler(req, res) {
  if (req.method !== 'POST') return responder(res, 405, { error: 'Método não permitido.' });
  const corpo = lerCorpo(req);
  if (corpo.grande) return responder(res, 413, { error: 'Os dados passaram do tamanho permitido.' });
  if (corpo.invalido) return responder(res, 400, { error: 'Não foi possível ler o formulário.' });
  if (honeypot(corpo.valor)) return responder(res, 200, { ok: true });
  if (!dentroDoLimite(ipDe(req))) return responder(res, 429, { error: 'Muitos envios seguidos. Espere alguns minutos e tente de novo.' });
  const resultado = validar(corpo.valor);
  if (!resultado.ok) return responder(res, 400, { error: resultado.error });
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) {
    console.error('[leads] banco indisponivel');
    return responder(res, 503, { error: 'Não foi possível enviar agora. Tente de novo em alguns minutos.' });
  }
  try {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/glr_leads`, {
      method: 'POST',
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
        Prefer: 'return=minimal',
      },
      body: JSON.stringify(resultado.lead),
      signal: AbortSignal.timeout(12000),
    });
    if (!r.ok) {
      console.error('[leads] gravacao', r.status);
      return responder(res, 502, { error: 'Não foi possível enviar agora. Tente de novo em alguns minutos.' });
    }
    return responder(res, 200, { ok: true });
  } catch {
    console.error('[leads] gravacao falhou');
    return responder(res, 502, { error: 'Não foi possível enviar agora. Tente de novo em alguns minutos.' });
  }
}

module.exports = handler;
module.exports.validar = validar;
module.exports.honeypot = honeypot;
module.exports._resetLimite = () => baldes.clear();
module.exports.ORIGEM = ORIGEM;
