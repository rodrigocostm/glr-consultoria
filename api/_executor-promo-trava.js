'use strict';
// Promoções são validadas no valor EXATO que será enviado, não na margem da fila.
// Não usa o portão de preço (limites/frente distintos), nem conta subsídios como lucro.
const P = require('./_executor-politica');
const C = require('./_preco-trava');
const Q = require('./_gestor-ia-variacoes-zion');
const { noEscopo, PISO } = require('./_gestor-ia-margem-zion');
const { contasAtivas } = require('./_central-rentabilidade');
const M = require('../js/promocoes-ml-aplicar');
const PN = require('./_produto-novo');
const campos = ['glr_vendas_custo_catalogo','glr_produtos','glr_vendas_custo_historico','glr_aliquotas','glr_vendas_linhas','glr_comissao_contas','glr_vendas_custos'];
const CASH = new Set(['PRICE_DISCOUNT','DEAL','SELLER_CAMPAIGN','MARKETPLACE_CAMPAIGN','DOD',...M.PRECO_FIXO]);
const obj = x => x && typeof x === 'object' && !Array.isArray(x);
const n = P.num, cent = x => n(x) == null ? null : Math.round(n(x)*100);
const enc = encodeURIComponent;
function falha(msg) { throw new Error(msg); }

async function contexto(h,a) {
  const [[p],clientes,vinc,inativas,doc,rows] = await Promise.all([P.ler(h.sbSelect,a.cliente_id),h.lerStorage('glr_clientes'),h.lerStorage('glr_mc_vinculos'),h.lerStorage('glr_contas_inativas'),h.lerStorage('glr_executor'),h.sbSelect('glr_storage',`chave=in.(${campos.join(',')})&select=chave,dados`)]);
  if (!p?.ativo || p.dry_run !== false || p.kill_switch || doc?.global?.kill || !(p.agentes||[]).includes('promocao') || n(p.margem_ideal_pct)==null) falha('Promoções não estão liberadas no automático para este cliente.');
  const loja = contasAtivas(clientes,vinc,inativas||{}).get(`${a.marketplace}:${a.conta_id}`);
  if (!loja || String(loja.cliente.id)!==String(a.cliente_id)) falha('Vínculo da loja não confirmado.');
  const piso = Math.max(noEscopo(a.marketplace,a.conta_id)||String(a.cliente_id)==='11'?PISO:0,n(p.margem_minima_pct)??Infinity);
  const teto = n(p.desconto_max_pct);
  if (!Number.isFinite(piso)||piso>100||teto==null||teto<=0||teto>50) falha('Limites de promoção indisponíveis.');
  if (!Array.isArray(rows)) falha('Cadastro de custos indisponível.');
  const d = Object.fromEntries(rows.map(r=>[r.chave,r.dados]));
  if (!obj(d.glr_vendas_custo_catalogo)||!Array.isArray(d.glr_produtos)||!obj(d.glr_aliquotas)) falha('Cadastro de custo ou impostos indisponível.');
  d.glr_vendas_custo_historico??={}; d.glr_vendas_linhas??=[]; d.glr_comissao_contas??={}; d.glr_vendas_custos??={};
  if (![d.glr_vendas_custo_historico,d.glr_comissao_contas,d.glr_vendas_custos].every(obj)||!C.extrasValidos(d.glr_vendas_linhas)) falha('Despesas indisponíveis.');
  const aliq=n(d.glr_aliquotas[a.conta_id]);
  if (aliq==null||aliq<0||aliq>100) falha('Impostos da loja não cadastrados.');
  return {piso,teto,cliente:loja.cliente,d,aliq};
}
function precosML(item,promo,p,a) {
  if (!CASH.has(p.tipo)) falha('Tipo de promoção sem cálculo comprovado do preço final (cupom, Pix, volume, relâmpago ou outro).');
  if (String(item.seller_id)!==String(a.conta_id)||item.status!=='active'||item.currency_id!=='BRL'||!Array.isArray(item.variations)) falha('Não consegui conferir a loja e todas as variações do anúncio.');
  if (p.tipo!=='PRICE_DISCOUNT' && (!promo.id||String(promo.id)!==String(p.id)||promo.type!==p.tipo||promo.status!=='candidate')) falha('A campanha mudou.');
  const preco=cent(p.preco), de=cent(item.price);
  if (!(preco>0&&de>preco)||cent(a.antes?.valor)!==de) falha('O preço atual ou promocional mudou.');
  const vars=item.variations.length?item.variations:[{id:null,price:item.price}];
  if (vars.length>8||new Set(vars.map(v=>String(v.id))).size!==vars.length||vars.some(v=>cent(v.price)!==de || (item.variations.length && !/^\d+$/.test(String(v.id))))) falha('Preços/variações não uniformes ou cadastro incompleto.');
  // O preço do comprador deve ser o mesmo efetivamente publicado. Rebate do ML
  // não entra como receita; qualquer participação adicional do vendedor é despesa.
  if (M.PRECO_FIXO.has(p.tipo)&&(!promo.ref_id||cent(promo.price)!==preco)) falha('Preço fixo ou identificação da oferta mudou.');
  const parte = promo.seller_percentage==null ? 0 : n(promo.seller_percentage);
  if (parte==null||parte<0||parte>100|| (promo.meli_percentage!=null && (n(promo.meli_percentage)==null||n(promo.meli_percentage)<0||n(promo.meli_percentage)>100))) falha('Participação da campanha não confirmada.');
  if (p.tipo!=='PRICE_DISCOUNT' && promo.meli_percentage!=null && promo.seller_percentage==null) falha('Participação do vendedor não confirmada.');
  return {de,preco,ids:vars.map(v=>v.id==null?null:String(v.id)),extra:Math.ceil(de*parte/100-1e-7)/100};
}
function iguais(a,b) { return JSON.stringify(a)===JSON.stringify(b); }
function checarDesconto(x,c) {
  if (!(x.de>x.preco && x.preco>0)||100*(x.de-x.preco)/x.de>c.teto+1e-9) falha('Desconto efetivo acima do limite atual.');
}
function dadosLinha(c,a,x,agora) {
  const custos=Object.fromEntries(x.ids.map(v=>[a.item_id+(v==null?'':'#'+v),C.custoExato(c.d,c.cliente.id,a.marketplace,String(a.conta_id),String(a.item_id),v,agora)]));
  if (Object.values(custos).some(v=>!(v>0))) falha('Falta custo individual vinculado a uma variação.');
  const glr=C.comissaoUnidade(c.d,c.cliente,String(a.conta_id),x.preco/100);
  if (!Number.isFinite(glr)||glr<0) falha('Comissão GLR inválida.');
  return {custos,aliquotas:{[a.conta_id]:c.aliq},extras:[...c.d.glr_vendas_linhas,{tipo:'fixo',valor:glr+x.extra}]};
}
async function conferirML(h,a,p,item,promo) {
  const x=precosML(item,promo,p,a), c=await contexto(h,a); checarDesconto(x,c);
  const docs=dadosLinha(c,a,x,h.agora());
  const q=await Q.cotar({anuncio:a.item_id,preco:x.preco/100,conta:String(a.conta_id),read:(acao,v)=>h.t(acao==='raw'?'raw_read':acao,v),docs:async()=>docs});
  const margens=q?.linhas;
  if (q?.status!==200||!Array.isArray(margens)||margens.length!==x.ids.length||!x.ids.every(v=>margens.some(l=>String(l.variacao)===String(v)&&cent(l.preco)===x.preco&&Number.isFinite(l.margem)))) falha('Taxas, frete ou margem individual não confirmados.');
  const nova=await contexto(h,a); checarDesconto(x,nova);
  if (!iguais(docs,dadosLinha(nova,a,x,h.agora()))) falha('Custos, impostos ou comissão mudaram durante a conferência.');
  const abaixo=margens.find(l=>l.margem<nova.piso);
  if (abaixo) falha(`Margem individual de ${abaixo.margem.toFixed(2)}% abaixo do piso de ${nova.piso}% (variação ${abaixo.variacao??'única'}).`);
  return margens.map(l=>({variacao:l.variacao,margem:l.margem,preco:l.preco}));
}
// Shopee: não extrapola comissão/frete de outro preço nem usa a taxa média.
// Exige repasses recentes já concluídos no preço exato e desconta benefícios
// observados, para que um subsídio passado não autorize a próxima campanha.
function semSubsidio(o) {
  const t=o.taxas;
  const campos=['comissao','taxaServico','frete','freteReal','freteSubsidio','voucher','rebate','afiliado','cupomVendedor','imposto','taxaCartao'];
  if (!obj(t)||campos.some(k=>n(t[k])==null||n(t[k])<0)) return null;
  const total=n(t.comissao)+n(t.taxaServico)+Math.max(n(t.frete),n(t.freteReal))+n(t.afiliado)+n(t.cupomVendedor)+n(t.imposto)+n(t.taxaCartao);
  const liquido=Math.min(n(o.liquido)??-Infinity,n(o.valor_bruto)-total,(n(o.liquido)??-Infinity)-n(t.freteSubsidio)-n(t.voucher)-n(t.rebate));
  return Number.isFinite(liquido)?{...o,liquido}:null;
}
async function conferirShopee(h,a,x) {
  const c=await contexto(h,a); checarDesconto(x,c);
  dadosLinha(c,a,x,h.agora());
  const desde=enc(new Date(h.agora()-21*864e5).toISOString());
  const pedidos=await h.sbSelect('glr_pedidos',`marketplace=eq.shopee&conta_id=eq.${enc(a.conta_id)}&situacao=eq.valido&criado_em=gte.${desde}&itens->0->>item_id=eq.${enc(a.item_id)}&order=criado_em.desc,pedido_id&limit=501&select=pedido_id,criado_em,situacao,status_original,valor_bruto,liquido,frete,taxas,itens`);
  if (!Array.isArray(pedidos)||pedidos.length>=501) falha('Histórico individual incompleto.');
  const nova=await contexto(h,a); checarDesconto(x,nova);
  const m=C.margemConfirmada(nova.d,pedidos.map(semSubsidio).filter(Boolean),{mkt:'shopee',conta:String(a.conta_id),item:String(a.item_id),linha:{variacao:null,para:x.preco/100},cliente:nova.cliente,agora:h.agora()});
  if (m==null) falha('Faltam dois repasses liquidados no preço proposto, sem depender de subsídio.');
  if (m<nova.piso) falha(`Margem individual de ${m.toFixed(2)}% abaixo do piso de ${nova.piso}%.`);
  return [{variacao:null,margem:m,preco:x.preco/100}];
}
// Produto novo (regra aprovada em 29/12, api/_produto-novo.js): não tem repasse no
// preço proposto, então a margem é estimada pela tabela da Shopee 2026, com custo
// exato, comissão GLR, imposto e despesas, e precisa ficar no piso + 3 pontos (Ads).
// Só vale enquanto o anúncio é novo: criado há até 60 dias e menos de 3 vendas em 30.
async function conferirShopeeNovo(h,a,x) {
  const c=await contexto(h,a); checarDesconto(x,c);
  const criado=n(x.criado)*1000;
  if (!(criado>0)||h.agora()-criado>PN.NOVO.dias*864e5) falha('O anúncio não é mais produto novo (mais de 60 dias no ar).');
  const desde=enc(new Date(h.agora()-30*864e5).toISOString()), id=String(a.item_id);
  if (!/^\d+$/.test(id)) falha('Anúncio inválido.');
  const cs=v=>enc(JSON.stringify([{item_id:v}]));
  const pedidos=await h.sbSelect('glr_pedidos',`marketplace=eq.shopee&conta_id=eq.${enc(a.conta_id)}&situacao=eq.valido&criado_em=gte.${desde}&or=(itens.cs.${cs(id)},itens.cs.${cs(Number(id))})&limit=200&select=pedido_id,itens`);
  if (!Array.isArray(pedidos)||pedidos.length>=200) falha('Histórico de vendas do anúncio incompleto.');
  const vendas=pedidos.reduce((t,o)=>t+(Array.isArray(o.itens)?o.itens:[]).filter(i=>String(i?.item_id)===id).reduce((s,i)=>s+(n(i.qtd)>0?n(i.qtd):1),0),0);
  if (vendas>=PN.NOVO.maxVendas30) falha('O anúncio já tem 3 vendas em 30 dias: segue a regra normal de promoção.');
  const nova=await contexto(h,a); checarDesconto(x,nova);
  const m=PN.margemExecucao(nova.d,{conta:String(a.conta_id),item:id,para:x.preco/100,cliente:nova.cliente,agora:h.agora()});
  if (m==null) falha('Faltam custo, imposto ou despesas para estimar a margem do produto novo.');
  if (m<nova.piso+PN.NOVO.folgaAds) falha(`Margem estimada de ${m.toFixed(1)}% abaixo do piso de ${nova.piso}% + ${PN.NOVO.folgaAds} pontos.`);
  return [{variacao:null,margem:m,preco:x.preco/100,estimada:'tabela'}];
}
module.exports={conferirML,conferirShopee,conferirShopeeNovo,precosML,semSubsidio,CASH};
