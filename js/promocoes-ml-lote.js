// ============================================================
// GLR Consultoria — Promoções do Mercado Livre em massa (regras puras)
// ------------------------------------------------------------
// Usado por js/pages-promocoes.js (aba Promoções por anúncio, barra "Aplicar em
// massa"). Pedido de 11/12/2026: aplicar promoção em vários anúncios de uma vez.
//  • alvos(): as promoções que dá para aplicar em massa nos anúncios marcados
//    (a escolhida em cada linha, Desconto próprio, cada campanha do ML pelo nome).
//    Oferta relâmpago fica de fora: reserva estoque e vai um a um.
//  • opcaoDoAlvo(): de cada anúncio, a opção daquela promoção (a que bate a margem
//    com o menor preço; sem nenhuma que bata, a de maior margem).
//  • precoComDesconto(): preço com X% de desconto, dentro da faixa que o ML aceita.
//  • conferencia(): separa o que VAI ser aplicado do que FICA DE FORA, com o motivo.
//    Nada abaixo da margem mínima, sem custo, já em promoção ou relâmpago entra.
//  • rodar(): aplica um anúncio por vez, com pausa entre eles, para no botão Parar
//    e sozinho depois de várias falhas seguidas (sinal de limite ou problema no ML).
// ============================================================
(function(root) {
  const PRECO_FIXO = new Set(['SMART', 'PRICE_MATCHING', 'PRE_NEGOTIATED', 'UNHEALTHY_STOCK']);
  const ehRelampago = tipo => /LIGHTNING/.test(String(tipo || ''));
  const ehCupom = tipo => /COUPON/.test(String(tipo || ''));
  const TIPO = { PRICE_DISCOUNT: 'Desconto próprio', DEAL: 'Campanha do ML', MARKETPLACE_CAMPAIGN: 'Campanha do ML', SELLER_CAMPAIGN: 'Campanha própria', SMART: 'Oferta inteligente', PRICE_MATCHING: 'Preço competitivo', DOD: 'Oferta do dia', UNHEALTHY_STOCK: 'Estoque parado', VOLUME: 'Desconto por volume', PRE_NEGOTIATED: 'Pré-negociada', SELLER_COUPON_CAMPAIGN: 'Cupom do vendedor', BANK: 'Desconto no Pix' };
  const fmtR = v => 'R$ ' + (Number(v) || 0).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const fmtP = v => (Number(v) || 0).toFixed(1).replace('.', ',') + '%';

  // Chave da promoção no lote: desconto próprio não tem id (um por anúncio); o resto vai pelo id.
  const chaveDe = p => p.type === 'PRICE_DISCOUNT' ? 'PRICE_DISCOUNT' : String(p.id || p.type);
  const mesma = (p, chave) => chaveDe(p) === chave;
  // % de desconto só vale onde o preço é do vendedor (não no preço fixo do ML nem no cupom)
  const aceitaPct = p => !!p && !PRECO_FIXO.has(p.type) && !ehCupom(p.type) && !ehRelampago(p.type) && p.type !== 'BANK';

  // Promoções disponíveis nos anúncios marcados, mais usadas primeiro
  function alvos(itens) {
    const mapa = new Map();
    for (const it of itens || []) for (const p of (it.promos || []).filter(p => p.status === 'candidate' && !ehRelampago(p.type))) {
      const k = chaveDe(p);
      if (!mapa.has(k)) {
        const fim = p.finish_date ? new Date(p.finish_date) : null;
        const ate = fim && !isNaN(fim) ? ` (até ${fim.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit' })})` : '';
        mapa.set(k, { chave: k, rot: `${TIPO[p.type] || p.type}${p.name && p.name !== TIPO[p.type] ? ' · ' + p.name : ''}${ate}`, pct: aceitaPct(p), n: 0 });
      }
      mapa.get(k).n++;
    }
    const lista = [...mapa.values()].sort((a, b) => b.n - a.n || a.rot.localeCompare(b.rot));
    return [{ chave: 'escolhida', rot: 'A promoção escolhida em cada linha', pct: false, n: (itens || []).length }, ...lista];
  }

  // Opção daquela promoção num anúncio (it.opcoes já calculadas pela tela)
  function opcaoDoAlvo(it, chave, escolha) {
    if (chave === 'escolhida') return (it.opcoes || [])[escolha] || null;
    const ops = (it.opcoes || []).filter(o => mesma(o.promo, chave) && !ehRelampago(o.promo.type));
    if (!ops.length) return null;
    return ops.slice().sort((a, b) => (b.bate - a.bate) || (a.bate ? a.preco - b.preco : (b.margem ?? -999) - (a.margem ?? -999)))[0];
  }

  // Preço com pct% sobre o preço cheio, arredondado ao centavo, dentro de [min, max]
  function precoComDesconto(precoCheio, pct, faixa) {
    const p = Number(pct);
    if (!(p > 0 && p < 100) || !(precoCheio > 0)) return { erro: 'desconto inválido' };
    const preco = Math.round(precoCheio * (1 - p / 100) * 100) / 100;
    const min = Number(faixa?.min) || 0, max = Number(faixa?.max) || precoCheio;
    if (preco < min - 0.005 || preco > max + 0.005) return { preco, erro: `com ${String(p).replace('.', ',')}% fica ${fmtR(preco)}; o ML aceita de ${fmtR(min)} a ${fmtR(max)} neste anúncio` };
    return { preco };
  }

  // itens: os anúncios marcados. opcaoDe(it) devolve a opção a aplicar (ou null).
  // margemMin: a margem mínima da tela. Devolve { vai: [{ it, op }], fora: [{ it, tipo, txt }] }.
  function conferencia(itens, chave, opcaoDe, margemMin) {
    const vai = [], fora = [];
    const sai = (it, tipo, txt) => fora.push({ it, tipo, txt });
    for (const it of itens || []) {
      if (it.erroPromo) { sai(it, 'erro', 'não deu para ler as promoções deste anúncio: clique em Atualizar'); continue; }
      const jaNela = chave !== 'escolhida' && (it.promos || []).some(p => ['started', 'pending'].includes(p.status) && mesma(p, chave));
      if (jaNela) { sai(it, 'vigor', 'já está nessa promoção'); continue; }
      if (it.ativa) { sai(it, 'vigor', `já tem ${TIPO[it.ativa.promo?.type] || it.ativa.promo?.type || 'promoção'} em vigor a ${fmtR(it.ativa.preco)}`); continue; }
      const op = opcaoDe(it);
      if (op && op.erro) { sai(it, op.tipoErro || 'faixa', op.erro); continue; }
      if (!op) { sai(it, 'indisponivel', chave === 'escolhida' ? 'nenhuma promoção escolhida' : 'essa promoção não está disponível para este anúncio'); continue; }
      if (ehRelampago(op.promo?.type)) { sai(it, 'relampago', 'oferta relâmpago: aplique uma a uma, ela reserva estoque'); continue; }
      if (op.margem == null) { sai(it, 'custo', 'sem custo cadastrado: a margem não dá para calcular'); continue; }
      if (!(op.margem >= margemMin - 0.01)) { sai(it, 'margem', `margem de ${fmtP(op.margem)} no melhor preço (${fmtR(op.preco)}), abaixo da mínima de ${fmtP(margemMin)}`); continue; }
      vai.push({ it, op });
    }
    return { vai, fora };
  }

  const ROTULO_FORA = { margem: 'abaixo da margem', custo: 'sem custo', vigor: 'já em promoção', indisponivel: 'sem essa promoção', relampago: 'relâmpago', faixa: 'fora da faixa do ML', erro: 'erro ao ler' };
  function resumoFora(fora) {
    const n = {};
    for (const f of fora || []) n[f.tipo] = (n[f.tipo] || 0) + 1;
    return Object.entries(n).sort((a, b) => b[1] - a[1]).map(([t, q]) => ({ tipo: t, rot: ROTULO_FORA[t] || t, n: q }));
  }

  // lista: [{ it, op }]. aplicarUm(item) → { ok, aviso, txt }. Um por vez, pausa entre eles.
  // Para quando parar() for true ou depois de maxFalhasSeguidas falhas seguidas.
  async function rodar(lista, aplicarUm, o = {}) {
    const pausa = o.pausaMs ?? 1200, maxFalhas = o.maxFalhasSeguidas ?? 5;
    const dormir = o.dormir || (ms => new Promise(r => setTimeout(r, ms)));
    const r = { aplicados: [], avisos: [], falhas: [], pendentes: [], parouPor: null };
    let seguidas = 0;
    for (let i = 0; i < lista.length; i++) {
      if (o.parar && o.parar()) { r.parouPor = 'voce'; r.pendentes = lista.slice(i); break; }
      if (seguidas >= maxFalhas) { r.parouPor = 'falhas'; r.pendentes = lista.slice(i); break; }
      if (i > 0) await dormir(pausa);
      if (o.onProgresso) o.onProgresso(i, lista.length, r);
      let res;
      try { res = await aplicarUm(lista[i]); } catch (e) { res = { ok: false, txt: e.message || String(e) }; }
      if (res && res.ok) { seguidas = 0; (res.aviso ? r.avisos : r.aplicados).push({ ...lista[i], txt: res.txt }); }
      else { seguidas++; r.falhas.push({ ...lista[i], txt: res?.txt || 'falhou' }); }
    }
    if (o.onProgresso) o.onProgresso(lista.length - r.pendentes.length, lista.length, r);
    return r;
  }

  const api = { alvos, opcaoDoAlvo, precoComDesconto, conferencia, resumoFora, rodar, aceitaPct, chaveDe };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GLRPromoLote = api;
})(typeof window !== 'undefined' ? window : globalThis);
