'use strict';
// Trava exclusiva do Tim. Preço de outra variação ou repasse estimado nunca
// autoriza escrita. Sem cotação atual, só usamos vendas liquidadas recentes
// da mesma variação e no preço exato, usando o pior repasse encontrado.
const { comissao } = require('../js/data');
const H = require('../js/custo-historico');
const cotacaoML = require('./_gestor-ia-variacoes-zion');
const { noEscopo, PISO } = require('./_gestor-ia-margem-zion');
const num = v => (typeof v === 'number' || (typeof v === 'string' && v.trim())) && Number.isFinite(Number(v)) ? Number(v) : null;
const cents = v => num(v) == null ? null : Math.round(Number(v) * 100);
const despesa = v => Math.ceil(v * 100 - 1e-7);
const idDe = v => String(v ?? '');
const has = (o,k) => o != null && Object.hasOwn(o,k);
const prazo = 21 * 864e5;
const campos = ['glr_vendas_custo_catalogo','glr_produtos','glr_vendas_custo_historico','glr_aliquotas','glr_vendas_linhas','glr_comissao_contas','glr_vendas_custos'];
const objeto = v => v && typeof v === 'object' && !Array.isArray(v);
const negado = (erro, variacao) => ({ok:false,erro:erro+(variacao == null?'':` (variação ${variacao})`)});

function custoExato(d, cli, mkt, conta, item, variacao, agora) {
  const key = item + (variacao == null ? '' : '#'+variacao);
  const scoped = 'pv:'+encodeURIComponent(cli)+':'+mkt+':'+conta+':'+encodeURIComponent(item)+(variacao == null?'':'#'+variacao);
  const [catalogo, produtos, hist] = campos.map(k=>d[k]);
  const registrados = produtos.filter(p=>idDe(p.clienteId)===idDe(cli) && Array.isArray(p.anuncios)
    && p.anuncios.some(a=>a?.mkt===mkt && idDe(a.conta)===conta && idDe(a.id)===item));
  const valores = [];
  const add = v => valores.push(num(v));
  if (has(catalogo,scoped)) add(catalogo[scoped]);
  if (has(hist,scoped)) { const v=H.valorNaData(hist,scoped,agora); if(v!==undefined) add(v); }
  for (const p of registrados) {
    const base = variacao == null ? p.custo : p.custosVariacao?.[key];
    if (base == null) continue;
    const c=num(base), e=num(p.custoExtra ?? 0);
    add(c>0 && e!=null && e>=0 ? c+e : null);
  }
  // Legacy ID keys cannot certify ownership or a current cost, but a higher
  // value is a warning. Never fall through to product cost for a variation.
  if (!valores.length || valores.some(v=>!(v>0))) return null;
  if (has(catalogo,key)) add(catalogo[key]);
  if (has(hist,key)) { const v=H.valorNaData(hist,key,agora); if(v!==undefined) add(v); }
  return valores.some(v=>!(v>0)) ? null : Math.max(...valores);
}

function comissaoUnidade(d,cliente,conta,preco) {
  if (d.glr_comissao_contas[conta]===false) return 0;
  const cfg=comissao.modelo(cliente);
  if (cfg.modelo==='fixo') return cfg.excedente;
  if (cfg.modelo==='ticket') return Math.max(0,...cfg.faixas.map(f=>f.valor));
  return comissao.dePedido(cliente,preco,1);
}
function extrasValidos(extras) {
  return Array.isArray(extras)&&extras.every(e=>['pct','fixo'].includes(e?.tipo)&&num(e.valor)!=null&&num(e.valor)>=0);
}

function margemConfirmada(d, pedidos, {mkt,conta,item,linha,cliente,agora}) {
  const { variacao, para }=linha, p=cents(para);
  const custo=custoExato(d,cliente.id,mkt,conta,item,variacao,agora);
  const aliq=num(d.glr_aliquotas[conta]), extras=d.glr_vendas_linhas;
  if (!(custo>0) || aliq==null || aliq<0 || aliq>100 || !(p>0)) return null;
  if (!extrasValidos(extras)) return null;
  const glr=comissaoUnidade(d,cliente,conta,para);
  if (!Number.isFinite(glr)||glr<0) return null;
  const custoTotal=despesa(custo)+despesa(glr)+Math.ceil(p*aliq/100-1e-7)+extras.reduce((n,e)=>n+(e.tipo==='pct'?Math.ceil(p*Number(e.valor)/100-1e-7):despesa(Number(e.valor))),0);
  const comprovantes = new Map();
  for (const o of pedidos) {
    const i=o.itens?.[0], tx=o.taxas, t=Date.parse(o.criado_em);
    if (o.situacao!=='valido' || !o.pedido_id || !Number.isFinite(t) || t<agora-prazo || t>agora
      || o.status_original!==(mkt==='shopee'?'COMPLETED':'paid') || !objeto(tx) || (tx.estimado!=null&&tx.estimado!==false)
      || !Array.isArray(o.itens)||o.itens.length!==1 || idDe(i?.item_id)!==item || idDe(i?.variacao_id)!==idDe(variacao)
      || num(i.qtd)!==1 || cents(i.preco)!==p || cents(o.valor_bruto)!==p || num(o.liquido)==null
      || (mkt==='ml' && (num(o.frete)==null || num(o.frete)<0 || num(tx.tarifa_venda)==null || Number(tx.tarifa_venda)<0))) continue;
    // Usar o repasse observado sem adicionar recargas ou subsídios.
    if (mkt==='shopee' && (num(tx.comissao)==null || num(tx.taxaServico)==null || num(tx.frete)==null
      || [tx.comissao,tx.taxaServico,tx.frete].some(v=>Number(v)<0))) continue;
    const manual=d.glr_vendas_custos[idDe(o.pedido_id)]||{};
    if (num(manual.imposto)>aliq || num(manual.outros)<0) return null;
    const outros=despesa(num(manual.outros)??0);
    const liquido=Math.min(cents(o.liquido),p);
    comprovantes.set(idDe(o.pedido_id), Math.min(comprovantes.get(idDe(o.pedido_id))??Infinity, (liquido-custoTotal-outros)*100/p));
  }
  return comprovantes.size>=2 ? Math.min(...comprovantes.values()) : null;
}

function criar({sbSelect,lerStorage,t,agora=()=>Date.now()}) {
  return ({mkt,conta,item,cliente}) => async linhas => {
    if (!Array.isArray(linhas) || !linhas.length || linhas.length>50) return negado('Cadastro de variações incompleto ou acima do limite seguro');
    const agoraMs=agora();
    try {
      const [doc,linhasPol,vinc,rows] = await Promise.all([
        lerStorage('glr_executor'),require('./_executor-politica').ler(sbSelect,cliente.id),lerStorage('glr_mc_vinculos'),
        sbSelect('glr_storage',`chave=in.(${campos.join(',')})&select=chave,dados`),
      ]);
      const executor=require('./_executor');
      const pol=executor.politicaCliente(doc,cliente.id,linhasPol[0]||null);
      const donos=Object.entries(vinc||{}).filter(([,a])=>Array.isArray(a)&&a.some(c=>{
        const mp=String(c.marketplace||'').toLowerCase();
        return (mkt==='ml'?['ml','meli','mercadolivre'].includes(mp):mp===mkt)
          && idDe(c.param_to_use?.shopId||c.param_to_use?.meliUserId||c.external_id)===conta;
      }));
      if (!(doc||linhasPol[0]) || pol.modo!=='real'||pol.kill||pol.global_kill||!pol.frentes.preco||donos.length!==1||donos[0][0]!==idDe(cliente.id)) return negado('Política de preço ou vínculo não confirmado');
      const d=Object.fromEntries(rows.map(r=>[r.chave,r.dados]));
      if (!objeto(d.glr_aliquotas) || !Array.isArray(d.glr_produtos)||!objeto(d.glr_vendas_custo_catalogo)) return negado('Cadastro de custo ou impostos indisponível');
      d.glr_vendas_custo_historico??={}; d.glr_vendas_linhas??=[]; d.glr_comissao_contas??={}; d.glr_vendas_custos??={};
      if (![d.glr_vendas_custo_historico,d.glr_comissao_contas,d.glr_vendas_custos].every(objeto)||!Array.isArray(d.glr_vendas_linhas)) return negado('Cadastro de despesas indisponível');
      const piso=Math.max(noEscopo(mkt,conta)||idDe(cliente.id)==='11'?PISO:0,pol.limites.margem_minima_pct);
      if (!(piso>=0&&piso<=100)) return negado('Piso de margem inválido');
      for (const v of linhas) {
        if (!(v.de>0&&v.para>0)||Math.abs(v.para-v.de)/v.de*100>pol.limites.preco_variacao_max_pct+1e-9) return negado('Reajuste excede limite individual',v.variacao);
        if (!custoExato(d,cliente.id,mkt,conta,item,v.variacao,agoraMs)) return negado('Falta custo individual vinculado',v.variacao);
      }
      const aliq=num(d.glr_aliquotas[conta]);
      if (aliq==null||aliq<0||aliq>100||!extrasValidos(d.glr_vendas_linhas)) return negado('Faltam impostos ou despesas válidas');
      // Mercado Livre: cotação de tarifa e frete no preço novo, na conta do próprio anúncio.
      // Sem ela, uma subida nunca passaria (não há vendas no preço que ainda não existe).
      // Sem resposta completa, só seguem evidências liquidadas no preço exato.
      let margensCotadas=new Map();
      if(mkt==='ml'&&typeof t==='function'&&linhas.every(v=>v.para===linhas[0].para)){
        const para=linhas[0].para, glr=comissaoUnidade(d,cliente,conta,para);
        if(!Number.isFinite(glr)||glr<0) return negado('Comissão GLR inválida');
        const custos=Object.fromEntries(linhas.map(v=>[item+(v.variacao==null?'':'#'+v.variacao),custoExato(d,cliente.id,mkt,conta,item,v.variacao,agoraMs)]));
        const cotada=await cotacaoML.cotar({anuncio:item,preco:para,conta,
          read:(acao,q)=>t(acao==='raw'?'raw_read':acao,q),
          docs:async()=>({custos,aliquotas:{[conta]:aliq},extras:[...d.glr_vendas_linhas,{tipo:'fixo',valor:glr}]})
        }).catch(()=>null);
        if(cotada?.status===200 && cotada.linhas?.length===linhas.length
          && linhas.every(v=>cotada.linhas.some(c=>idDe(c.variacao)===idDe(v.variacao)&&c.preco===v.para&&Number.isFinite(c.margem)))) {
          margensCotadas=new Map(cotada.linhas.map(c=>[idDe(c.variacao),c.margem]));
        }
      }
      const desde=encodeURIComponent(new Date(agoraMs-prazo).toISOString());
      const pedidos = await sbSelect('glr_pedidos',`marketplace=eq.${mkt}&conta_id=eq.${conta}&situacao=eq.valido&criado_em=gte.${desde}&itens->0->>item_id=eq.${item}&order=criado_em.desc,pedido_id&limit=501&select=pedido_id,criado_em,situacao,status_original,valor_bruto,liquido,frete,taxas,itens`);
      if (!Array.isArray(pedidos)||pedidos.length>=501) return negado('Histórico individual indisponível ou incompleto');
      for (const v of linhas) {
        const observado=margemConfirmada(d,pedidos,{mkt,conta,item,linha:v,cliente,agora:agoraMs});
        const cotado=margensCotadas.get(idDe(v.variacao));
        const m=cotado==null?observado:observado==null?cotado:Math.min(cotado,observado);
        if (m==null) return negado('Faltam repasses confirmados no preço proposto',v.variacao);
        if (m<piso) return negado(`Margem individual de ${m.toFixed(2)}% abaixo do piso de ${piso}%`,v.variacao);
      }
      return {ok:true};
    } catch (_) { return negado('Não foi possível conferir a margem individual'); }
  };
}

module.exports={criar,margemConfirmada,custoExato,comissaoUnidade,extrasValidos};
