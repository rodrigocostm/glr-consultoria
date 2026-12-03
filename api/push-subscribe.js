// Registra (ou atualiza) a assinatura push de um dispositivo no Supabase

const SUPABASE_URL = 'https://rrodqlejqyaoomutriiw.supabase.co';
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (!['GET','POST'].includes(req.method)) return res.status(405).json({ error: 'Method not allowed' });

  const identity = await require('./_auth').requireEquipeOuPortal(req,res); if (!identity) return; const user=identity.user;
  if(req.method==='GET') { const pausado=require('./_push-db').pushPausado(); return res.json({perfil:identity.role==='portal'?'portal':'consultoria',contasPermitidas:identity.portal?.contaIds||null,publicKey:process.env.VAPID_PUBLIC_KEY || null,pausado,pronto:!pausado&&!!(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY)}); }
  if(require('./_push-db').pushPausado())return res.status(503).json({error:'Notificações push pausadas temporariamente.'});
  const sub = req.body || {};
  if(sub.vinculo!==2)return res.status(409).json({error:'Atualize a GLR e ative as notificações novamente.'});
  const endpoint = sub.endpoint;
  const p256dh = sub.keys?.p256dh;
  const auth   = sub.keys?.auth;
  if (!endpoint || !p256dh || !auth) return res.status(400).json({ error: 'Assinatura inválida' });

  try {
    const url = new URL(endpoint);
    if (url.protocol !== 'https:') return res.status(400).json({error:'Assinatura inválida'});
    const r = await fetch(`${SUPABASE_URL}/rest/v1/push_subscriptions?on_conflict=endpoint`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'apikey': SUPABASE_KEY,
        'Authorization': `Bearer ${SUPABASE_KEY}`,
        'Prefer': 'resolution=merge-duplicates,return=minimal',
      },
      body: JSON.stringify({ endpoint, p256dh, auth, user_id:user.id, criado_em:new Date().toISOString() }),
    });
    if (!r.ok) { console.error('[push] banco',r.status); return res.status(503).json({ error: 'Não foi possível salvar a assinatura. Tente novamente.' }); }
    return res.status(200).json({ ok: true });
  } catch(e) {
    return res.status(500).json({ error: e.message });
  }
};



