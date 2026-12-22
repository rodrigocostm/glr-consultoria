const {db}=require('./_push-db');
const {preferencias,autorizado}=require('./_push-audience');
const ROTAS={playbook:'playbook-glr',vendas:'vendas',saldo:'agente',metas:'projecao',vendometro:'vendometro',oscilacao:'vendometro',resumo_diario:'vendometro',gestores:'meta-diaria',projecao:'projecao',curva_a:'estoque-margem',prejuizo:'vendas-prejuizo',custos:'produtos'};
function destino(perfil,e){const portal={vendas:'meus-pedidos',saldo:'meus-ads',metas:'minha-projecao',resumo_diario:'vendometro',projecao:'minha-projecao',curva_a:'meu-estoque',custos:'produtos',relatorio:'meus-relatorios'};return (perfil.tipo==='portal'?portal[e.categoria]:ROTAS[e.categoria]) || (perfil.tipo==='portal'?'meu-dashboard':'decisoes');}
function montar(user,perfil,eventos,desde){const p=preferencias({},perfil.tipo);return eventos.filter(e=>Date.parse(e.em)>=Date.parse(desde)&&autorizado(perfil,p,e)).map(e=>({user_id:user,perfil:perfil.tipo,evento:e.chave,categoria:e.categoria,titulo:String(e.titulo||ROTAS[e.categoria]||'Notificação').slice(0,240),texto:String(e.texto|| (e.valor!=null ? require('./_push-core').dinheiro(e.valor):'')).slice(0,4000),contas:e.contas,destino:destino(perfil,e),criado_em:e.em}));}
async function registrar(user,perfil,eventos,desde){const rows=montar(user,perfil,eventos,desde);for(let i=0;i<rows.length;i+=500)await db('glr_notifications?on_conflict=user_id,evento',{method:'POST',headers:{Prefer:'resolution=ignore-duplicates'},body:JSON.stringify(rows.slice(i,i+500))});}
module.exports={montar,registrar,destino};

