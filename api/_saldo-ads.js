'use strict';
// ============================================================
// GLR Consultoria — Saldo de ADS da Shopee: quanto recarregar
// ------------------------------------------------------------
// A Shopee cobra o ADS de um saldo pré-pago e o anúncio para quando zera. O monitor
// (agente-cron ?rodada=saldo) já sabe o saldo e o gasto médio; aqui sai o valor certo
// para pedir ao cliente: o que cobre DIAS de ADS no ritmo dos últimos 7 dias, menos o que
// ainda tem, arredondado para cima em múltiplos de R$ 50. Recarregar é dinheiro do
// cliente: o sistema só calcula e avisa, nunca paga nada.
// Puro. Arquivo com "_" na frente: não vira rota na Vercel.
// ============================================================
const DIAS = 14, MULTIPLO = 50;
const num = v => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const R$ = v => 'R$ ' + Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 0 });
const URGENTE = new Set(['zerado', 'critico']);

// null = sem gasto para medir; 0 = o saldo já cobre os dias
function recarga(saldo, mediaDia, dias = DIAS) {
  const m = num(mediaDia); if (!(m > 0)) return null;
  const falta = m * dias - Math.max(0, num(saldo) || 0);
  return falta <= 0 ? 0 : Math.max(MULTIPLO, Math.ceil(falta / MULTIPLO) * MULTIPLO);
}
// venda que o ADS trouxe por dia na última semana: o que se deixa de vender a cada dia parado
const vendaAdsDia = gmv7 => (num(gmv7) > 0 ? Math.round(num(gmv7) / 7) : null);

// lojas = [{ nome, nivel, recarga }] de UM cliente. Texto para o portal e para o gestor mandar ao cliente.
function pedido(lojas) {
  const urg = (lojas || []).filter(l => URGENTE.has(l.nivel) && num(l.recarga) > 0);
  if (!urg.length) return null;
  const total = urg.reduce((t, l) => t + num(l.recarga), 0), parados = urg.filter(l => l.nivel === 'zerado');
  const situacao = parados.length === urg.length ? (urg.length === 1 ? 'está sem saldo de anúncios e os anúncios pararam' : 'estão sem saldo de anúncios e os anúncios pararam')
    : parados.length ? 'estão sem saldo de anúncios ou com saldo acabando hoje' : (urg.length === 1 ? 'está com o saldo de anúncios acabando hoje' : 'estão com o saldo de anúncios acabando hoje');
  const nomes = urg.map(l => urg.length > 1 ? `${l.nome} (${R$(l.recarga)})` : l.nome).join(', ');
  return { total, lojas: urg.length, parados: parados.length,
    texto: `${urg.length === 1 ? 'A loja' : 'As lojas'} ${nomes} ${situacao} na Shopee. A recarga sugerida é de ${R$(total)}, que cobre cerca de ${DIAS} dias no ritmo atual. Dá para recarregar em Marketing, Anúncios Shopee, Adicionar saldo.` };
}

module.exports = { recarga, vendaAdsDia, pedido, DIAS, MULTIPLO, URGENTE };
