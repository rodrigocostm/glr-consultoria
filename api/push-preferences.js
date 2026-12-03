const {db,vapid,pushPausado,inicioRetomada}=require('./_push-db');const {preferenciasPush:preferencias}=require('./_push-audience');
module.exports=async(req,res)=>{
 if(!['GET','POST'].includes(req.method))return res.status(405).json({error:'Método inválido'});
 const identity=await require('./_auth').requireEquipeOuPortal(req,res);if(!identity)return;const user=identity.user;const tipo=identity.role==='portal'?'portal':'consultoria';
 try{
  const endpoint=req.method==='GET'?req.query?.endpoint:req.body?.endpoint;
  if(!endpoint||typeof endpoint!=='string')return res.status(400).json({error:'Dispositivo não informado'});
  const path='push_subscriptions?user_id=eq.'+user.id+'&endpoint=eq.'+encodeURIComponent(endpoint);
  const rows=await db(path+'&select=endpoint,preferencias,criado_em');
  if(!rows?.length)return res.status(404).json({error:'Ative as notificações neste dispositivo primeiro'});
  if(req.method==='GET')return res.json({preferencias:preferencias(rows[0].preferencias,tipo)});
  if(req.body.testar){
   if(tipo==='portal')return res.status(403).json({error:'O portal não envia notificações de teste.'});
   if(pushPausado())return res.status(503).json({error:'Notificações push pausadas temporariamente.'});
   if(!(Date.parse(rows[0].criado_em)>=inicioRetomada()))return res.status(409).json({error:'Toque em Ativar e salvar para vincular este aparelho novamente.'});
   const [s]=await db(path+'&select=endpoint,p256dh,auth');
   await vapid().sendNotification({endpoint:s.endpoint,keys:{p256dh:s.p256dh,auth:s.auth}},JSON.stringify({recipient:user.id,title:'GLR · Notificações funcionando',body:'Este é um teste do seu dispositivo. Avisos do seu perfil seguem suas preferências.',url:'/index.html',tag:'glr-teste'}),{TTL:300});
   return res.json({ok:true,enviado:true});
  }
  const p=preferencias(req.body.preferencias,tipo);await db(path,{method:'PATCH',body:JSON.stringify({preferencias:p})});return res.json({ok:true,preferencias:p});
 }catch(e){console.error('[push-preferences]',e.message);return res.status(503).json({error:'Não foi possível concluir. Confira a ativação e tente novamente.'});}
};

