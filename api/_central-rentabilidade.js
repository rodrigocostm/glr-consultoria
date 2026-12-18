// Central: a mesma normalização, custo exato e fórmula por pedido que Vendas.
// Não transforma repasse estimado ou custo não resolvido em resultado confirmado.
const { mapear } = require('../js/pedido-base');
const status = require('../js/status-pedido');
const resolver = require('../js/product-cost-resolver');
const criarApuracao = require('../js/margem-lucro');
const { comissao } = require('../js/data');

const CAMPOS = 'marketplace,conta_id,pedido_id,criado_em,status_original,situacao,valor_bruto,valor_itens,liquido,frete,taxas,itens';
const mktDe = x => ({meli:'ml',mercadolivre:'ml',tiktok_shop:'tiktok',tiktokshop:'tiktok'})[String(x||'').toLowerCase()] || String(x||'').toLowerCase();
const chave = (mp,id) => `${mp}:${id}`;
const diaMs = 864e5;
const recargaAdsDoRepasse = taxas => parseFloat(taxas?.detalhes?.ads_escrow_top_up_fee_or_technical_support_fee) || 0;
const r2 = x => Math.round((x + Number.EPSILON) * 100) / 100;

function contasAtivas(clientes, vinc, inativas = {}) {
  const mapa = new Map(), repetidas = new Set();
  for (const cliente of clientes || []) {
    if (!cliente || cliente.status === 'inativo') continue;
    for (const v of vinc?.[cliente.id] || []) {
      const mp = mktDe(v.marketplace), p = v.param_to_use || {};
      const id = String(p.shopId || p.meliUserId || p.amazon_account_id || p.magalu_account_id || p.shein_supplier_id || v.external_id || '');
      const ext = String(v.external_id || id);
      if (!mp || !id || [id, ext].some(x => !!inativas[chave(mp,x)])) continue;
      const k = chave(mp,id), anterior = mapa.get(k);
      if (anterior && String(anterior.cliente.id) !== String(cliente.id)) repetidas.add(k);
      mapa.set(k,{ mp,id,ext,cliente });
    }
  }
  for (const k of repetidas) mapa.delete(k);
  return mapa;
}

function criarAcumulador({ clientes, vinc, catalogoCusto, produtos, historico, cfgProdutos, aliquotas, custos, linhasExt, comissaoContas, inativas }) {
  const lojas = contasAtivas(clientes, vinc, inativas);
  const porCliente = new Map();
  for (const p of produtos || []) {
    const id = String(p.clienteId), lista = porCliente.get(id) || [];
    lista.push(p); porCliente.set(id, lista);
  }
  const apurar = criarApuracao({ GLRProductCost:resolver, BaseDados:{recargaAdsDoRepasse, historicoCusto:()=>historico} });
  const acc = new Map(), top = new Map();
  for (const [k,c] of lojas) acc.set(k, { conta_id:c.id,marketplace:c.mp,bruto:0,coberto:0,lucro:0,sem_custo:0,sem_liquido:0,pedidos:0,pedidos_cobertos:0,comissao:0,pedidos_estimados:0,lucro_estimado:0,comissao_estimada:0 });
  function adicionar(r) {
    const k = chave(r.marketplace,String(r.conta_id)), conta = lojas.get(k);
    if (!conta || r.situacao !== 'valido' || !status.valido(r)) return;
    const a = acc.get(k), mkt = conta.mp, clienteId = String(conta.cliente.id);
    const p = mapear(mkt,r,conta.ext);
    if (!(p.valor > 0)) return;
    a.bruto += p.valor; a.pedidos++;
    const ctx = { custos:custos||{},catalogoCusto:catalogoCusto||{},linhasExt:Array.isArray(linhasExt)?linhasExt:[],cfgProdutos,clienteId,produtos:porCliente.get(clienteId)||[],
      aliquotas: { [p.contaId]: aliquotas?.[p.contaId] ?? aliquotas?.[conta.id] ?? 0 } };
    // Custos do portal podem estar gravados com o ID da base em vez do ID externo.
    let l = apurar.calcularLucroPedido(p,ctx);
    if (!l.custoCompleto && conta.id !== conta.ext) {
      const alternativa = apurar.calcularLucroPedido({...p,contaId:conta.id}, {...ctx,aliquotas:{[conta.id]:ctx.aliquotas[p.contaId]}});
      if (alternativa.custoCompleto) l = alternativa;
    }
    const semCusto = !l.custoCompleto, semRepasse = r.liquido == null || l.liquido == null || p.taxas?.estimado || r.taxas?.estimado;
    if (semCusto) {
      a.sem_custo += l.receita;
      const item = r.itens?.[0], id = String(item?.item_id || item?.nome || '—'), porItem = top.get(k) || new Map();
      const x = porItem.get(id) || {item_id:id,nome:String(item?.nome || 'Produto').slice(0,80),valor:0}; x.valor += l.receita; porItem.set(id,x); top.set(k,porItem);
    }
    if (semRepasse) a.sem_liquido += l.receita;
    if (semCusto || r.liquido == null || l.liquido == null) return;
    const regraConta = comissaoContas?.[p.shopId || p.meliUserId || p.contaId] ?? comissaoContas?.[conta.id];
    const glr = regraConta === false ? 0 : comissao.dePedido(conta.cliente,p.valor,regraConta === 'pedido' ? 1 : p.qtd);
    if (semRepasse) {
      a.pedidos_estimados++; a.lucro_estimado += l.lucro - glr; a.comissao_estimada += glr;
      return;
    }
    a.comissao += glr; a.lucro += l.lucro - glr; a.coberto += l.receita; a.pedidos_cobertos++;
  }
  function finalizar() {
    return [...acc].map(([k,a]) => ({...a,bruto:r2(a.bruto),coberto:r2(a.coberto),lucro:r2(a.lucro),comissao:r2(a.comissao),lucro_estimado:r2(a.lucro_estimado),comissao_estimada:r2(a.comissao_estimada),sem_custo:r2(a.sem_custo),sem_liquido:r2(a.sem_liquido),
      sem_custo_itens:top.get(k)?.size || 0,top_sem_custo:[...(top.get(k)?.values() || [])].sort((x,y)=>y.valor-x.valor).slice(0,3)}));
  }
  return { adicionar,finalizar };
}

async function carregar({ desde, ate, selecionar, contexto, agora = Date.now }) {
  const ac = criarAcumulador(contexto), prazo = agora() + 85000;
  const dias = [];
  for (let d=Date.parse(desde);d<Date.parse(ate);d+=diaMs) dias.push(d);
  let pos=0,aberto=true;
  try {
    await Promise.all(Array.from({length:3},async()=>{
      while (aberto && pos<dias.length) {
        const d=dias[pos++], de=new Date(d).toISOString(), fim=new Date(d+diaMs).toISOString();
        const filtro=`situacao=eq.valido&criado_em=gte.${encodeURIComponent(de)}&criado_em=lt.${encodeURIComponent(fim)}&select=${CAMPOS}&order=criado_em,marketplace,conta_id,pedido_id`;
        for (let off=0;;off+=1000) {
          if (!aberto || agora()>prazo || off>=30000) throw Error('Apuração da Central incompleta');
          const pg=await selecionar('glr_pedidos',filtro+'&limit=1000&offset='+off);
          if (!Array.isArray(pg)) throw Error('Resposta de pedidos incompleta');
          for (const row of pg) ac.adicionar(row);
          if (pg.length<1000) break;
        }
      }
    }));
  } finally { aberto=false; }
  return ac.finalizar();
}

function resumirAds(rows, dias) {
  const valores = new Map();
  for (const x of rows || []) {
    if (x.gasto == null || !Number.isFinite(Number(x.gasto))) continue;
    const k = chave(x.marketplace,String(x.conta_id)), a = valores.get(k) || { dias:new Map() };
    a.dias.set(x.data, Number(x.gasto)); valores.set(k,a);
  }
  return [...valores].map(([k,a])=>[k,{ completo:a.dias.size===dias, gasto:r2([...a.dias.values()].reduce((s,v)=>s+v,0)) }]);
}
module.exports = { carregar,criarAcumulador,contasAtivas,resumirAds,mktDe };
