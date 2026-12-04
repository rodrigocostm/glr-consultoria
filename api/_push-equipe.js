// Alertas operacionais: gravar os detalhes na central da equipe antes de enviar.
const { randomUUID } = require('node:crypto');
const push = require('./_push-db');
const central = '/index.html#decisoes?aba=notificacoes';
const destinos = new Set(['decisoes','rastreamento','atendimento','retencao','saude-api']);
const tiposEquipe = Object.freeze({
  vendometro:'Vendômetro',saldo:'Saldo de Ads',oscilacao:'Oscilação de Ads',
  resumo_diario:'Resumo diário',gestores:'Meta de gestor',projecao:'Projeção em queda',
  curva_a:'Curva A sem estoque',prejuizo:'Vendas com prejuízo',playbook:'Revisão do playbook',
});
function assuntoInterno(tag){
  if(/^preco(?:s|-)/.test(tag))return 'Alteração de preços';
  if(/^rep-/.test(tag))return 'Mudança de reputação';
  if(/^conexoes/.test(tag))return 'Status das conexões';
  if(/^saldo/.test(tag))return 'Saldo de Ads';
  return ({cota:'Cota de sincronização','saude-api':'Saúde da integração','resumo-manha':'Resumo da manhã','perguntas-ml':'Perguntas do Mercado Livre',retencao:'Alerta de retenção',autonomia:'Autonomia do agente'})[tag] || 'Alerta operacional';
}
function previaEquipe(categoria,total){
  return {title:tiposEquipe[categoria] || 'Novo aviso da GLR',
    body:(total===1?'1 aviso disponível.':total+' avisos disponíveis.')+' Toque para ver na central.'};
}

async function enviarAvisoEquipe({ tag = 'sistema', url, titulo, texto } = {}, deps = push) {
  let webpush;
  try { webpush = deps.vapid(); } catch { return 0; }
  let staffRows, portais, subs;
  try {
    [staffRows, portais, subs] = await Promise.all([
      deps.db('glr_staff?ativo=eq.true&select=user_id'),
      deps.config('glr_portal_configs'),
      deps.db('push_subscriptions?select=user_id,endpoint,p256dh,auth,criado_em'),
    ]);
  } catch { return 0; }
  if (![staffRows, portais, subs].every(Array.isArray)) return 0;
  const equipe = new Set(staffRows.map(x => String(x.user_id)));
  const perfis = new Map(), registrados = new Set();
  const em = new Date().toISOString(), evento = 'operacional:' + randomUUID();
  const rota = String(url||'').split('#')[1]?.split('?')[0];
  const assunto = assuntoInterno(String(tag));
  let enviados = 0;
  for (const s of subs) {
    const id = String(s.user_id || '');
    if (!(Date.parse(s.criado_em)>=push.inicioRetomada()) || !equipe.has(id) || !s.endpoint || !s.p256dh || !s.auth) continue;
    if (!perfis.has(id)) perfis.set(id, await deps.usuarioPerfil(id, portais, equipe).catch(() => null));
    if (perfis.get(id)?.tipo !== 'consultoria') continue;
    if (!registrados.has(id)) {
      try {
        await deps.db('glr_notifications?on_conflict=user_id,evento',{
          method:'POST',headers:{Prefer:'resolution=ignore-duplicates'},
          body:JSON.stringify({user_id:id,perfil:'consultoria',evento,categoria:'operacional',
            titulo:String(titulo||assunto).slice(0,240),texto:String(texto||'').slice(0,4000),
            contas:[],destino:destinos.has(rota)?rota:'decisoes',criado_em:em}),
        });
        registrados.add(id);
      } catch { continue; } // Não direciona para uma central onde o aviso não foi salvo.
    }
    const payload = JSON.stringify({
      recipient:id,title:assunto,body:'Toque para ver o aviso na central.',url:central,
      tag:'glr-interno-'+String(tag).replace(/[^\w-]/g,'').slice(0,70),
    });
    try {
      await webpush.sendNotification({endpoint:s.endpoint,keys:{p256dh:s.p256dh,auth:s.auth}},payload,{TTL:300});
      enviados++;
    } catch { /* histórico já disponível na central */ }
  }
  return enviados;
}
module.exports = { enviarAvisoEquipe, previaEquipe };
