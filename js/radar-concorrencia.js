// ============================================================
// GLR Consultoria — Radar de concorrência (Growth Engine, Fase 3)
// ------------------------------------------------------------
// Uma vez por semana, para os produtos curva A de cada conta do Mercado Livre
// (os que fazem até 80% da receita de 30 dias, no máximo 5 por conta), compara
// o anúncio com a categoria dele, usando só leituras do Tiops que o sistema já
// usa:
//  • mais vendidos da categoria (ml_highlights + /products → preço da Buy Box
//    dos líderes de catálogo);
//  • termos de busca em alta na categoria (ml_trends, atualizado pelo ML 1x/semana).
// Achados (cada um com a fonte e a data da consulta):
//  • no_top — o anúncio (ou o produto de catálogo dele) está entre os 20 mais vendidos;
//  • preco_acima — fora do top 20 e com preço pelo menos 15% acima da mediana dos
//    líderes com preço (mínimo de 5 líderes com preço);
//  • termo_em_alta — termo que cresce na categoria, parecido com o título, mas
//    com palavra que o título não usa.
// Nada é alterado no anúncio: o achado vira sugestão informativa na Caixa de
// decisões e no radar da tela. O servidor (api/_concorrencia.js) faz as leituras.
// ============================================================
(function (root) {
  const FONTE_TOP = 'Tiops / Mercado Livre — mais vendidos da categoria';
  const FONTE_TREND = 'Tiops / Mercado Livre — tendências de busca da categoria (semanal)';
  const MAX_PRODUTOS = 5, CORTE_A = 0.8, ACIMA_PCT = 15, MIN_LIDERES = 5;
  const PARADAS = new Set('com para sem por dos das uma uns kit cor tamanho novo nova original promocao oferta frete gratis envio imediato pronta entrega the and de da do em no na os as um'.split(' '));
  const tokens = t => String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').split(' ').filter(w => w.length >= 3 && !PARADAS.has(w));
  const mediana = l => { const a = l.filter(v => Number.isFinite(v) && v > 0).sort((x, y) => x - y); if (!a.length) return null; const m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; };
  const r1 = v => Math.round(v * 10) / 10, r2 = v => Math.round(v * 100) / 100;
  const R$ = v => 'R$ ' + (+v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const data = iso => { const d = new Date(iso); return Number.isFinite(d.getTime()) ? `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}` : ''; };

  // curva A da conta pelos sinais do agente de Estoque e Margem: { id: { n, p, u30, m } }
  function curvaA(itens, max = MAX_PRODUTOS) {
    const l = Object.entries(itens || {}).map(([id, i]) => ({ id, titulo: i.n || '', u30: +i.u30 || 0, receita30: (+i.u30 || 0) * (+i.p || 0), margem: i.m ?? null }))
      .filter(x => x.receita30 > 0 && x.u30 >= 3).sort((a, b) => b.receita30 - a.receita30);
    const total = Object.values(itens || {}).reduce((s, i) => s + (+i.u30 || 0) * (+i.p || 0), 0);
    const out = []; let acc = 0;
    for (const x of l) { if (out.length >= max || (out.length && acc / total >= CORTE_A)) break; out.push({ ...x, receita30: Math.round(x.receita30) }); acc += x.receita30; }
    return out;
  }

  // termos que crescem na categoria, ligados ao produto (≥2 palavras em comum) e com palavra nova
  function termosEmAlta(titulo, trends) {
    const tt = new Set(tokens(titulo)), vistos = new Set(), out = [];
    for (const [lista, crit] of [[trends?.crescendo, 'buscas'], [trends?.receita, 'receita']]) for (const x of lista || []) {
      const termo = String(x?.termo || x?.keyword || '').trim(); if (!termo || vistos.has(termo)) continue; vistos.add(termo);
      const tk = tokens(termo), comum = tk.filter(w => tt.has(w)), novas = tk.filter(w => !tt.has(w));
      if (comum.length >= Math.min(2, tk.length) && novas.length) out.push({ termo, criterio: crit, novas, link: x.link || x.url || null });
    }
    return out.slice(0, 3);
  }

  // entrada: { produto: { id, titulo, preco, catalog_product_id, user_product_id, u30, receita30 },
  //            categoria: { id, nome }, destaques: [{ pos, id, tipo, preco }], trends: { crescendo, receita }, consultado_em }
  function analisar(e) {
    const { produto: p = {}, categoria = null, destaques = [], trends = null, consultado_em } = e || {};
    const achados = [], ids = new Set([p.id, p.catalog_product_id, p.user_product_id].filter(Boolean).map(String));
    const quando = data(consultado_em), base = { consultado_em };
    const meu = destaques.find(d => ids.has(String(d.id)));
    const precos = destaques.filter(d => !ids.has(String(d.id))).map(d => +d.preco).filter(v => v > 0);
    const med = precos.length >= MIN_LIDERES ? r2(mediana(precos)) : null;
    const dif = med && p.preco > 0 ? r1((p.preco / med - 1) * 100) : null;
    const catTxt = categoria?.nome ? `"${categoria.nome}"` : 'do produto';
    if (meu) achados.push({ ...base, tipo: 'no_top', fonte: FONTE_TOP, posicao: meu.pos,
      texto: `Está em ${meu.pos}º entre os 20 mais vendidos da categoria ${catTxt} (consulta de ${quando}).` });
    else if (dif != null && dif >= ACIMA_PCT) achados.push({ ...base, tipo: 'preco_acima', fonte: FONTE_TOP, preco: p.preco, mediana_lideres: med, diferenca_pct: dif, lideres_com_preco: precos.length,
      texto: `Fora dos 20 mais vendidos da categoria ${catTxt} e ${String(dif).replace('.', ',')}% acima do preço típico dos líderes (${R$(p.preco)} × mediana de ${R$(med)} em ${precos.length} líderes de catálogo, consulta de ${quando}). Vale conferir se os líderes são o mesmo tipo de produto antes de mexer em preço.` });
    for (const t of termosEmAlta(p.titulo, trends)) achados.push({ ...base, tipo: 'termo_em_alta', fonte: FONTE_TREND, termo: t.termo, criterio: t.criterio, link: t.link,
      texto: `"${t.termo}" está entre os termos que mais cresceram em ${t.criterio} na categoria e o título não usa ${t.novas.map(w => `"${w}"`).join(', ')} (consulta de ${quando}). Se descrever o produto, vale testar no título pelo Laboratório.` });
    return { produto: { id: p.id, titulo: p.titulo, preco: p.preco ?? null, u30: p.u30 ?? null, receita30: p.receita30 ?? null }, categoria, consultado_em,
      posicao: meu?.pos ?? null, mediana_lideres: med, diferenca_pct: dif, lideres_com_preco: precos.length, achados };
  }

  // até `max` achados por conta para a Caixa (preço acima primeiro, depois termo; "no_top" só fica no radar)
  function paraCaixa(produtos, max = 2) {
    const peso = { preco_acima: 0, termo_em_alta: 1 }, out = [];
    for (const r of produtos || []) for (const a of r.achados || []) if (a.tipo in peso) out.push({ r, a });
    out.sort((x, y) => peso[x.a.tipo] - peso[y.a.tipo] || (y.r.produto.receita30 || 0) - (x.r.produto.receita30 || 0));
    const usados = new Set(), sel = [];
    for (const x of out) { if (sel.length >= max) break; if (usados.has(x.r.produto.id)) continue; usados.add(x.r.produto.id); sel.push(x); }
    return sel.map(({ r, a }) => ({ chave: `conc:${a.tipo}:${r.produto.id}${a.termo ? ':' + a.termo : ''}`, tipo: a.tipo, item_id: r.produto.id, produto: r.produto.titulo,
      titulo: a.tipo === 'preco_acima' ? `Preço acima dos líderes — ${String(r.produto.titulo || '').slice(0, 60)}` : `Termo em alta na categoria — ${String(r.produto.titulo || '').slice(0, 60)}`,
      explicacao: `${a.texto} Fonte: ${a.fonte}.`, fonte: a.fonte, consultado_em: a.consultado_em, ...(a.tipo === 'preco_acima' ? { mediana_lideres: a.mediana_lideres, diferenca_pct: a.diferenca_pct } : { termo: a.termo }) }));
  }

  const api = { curvaA, analisar, termosEmAlta, paraCaixa, tokens, FONTE_TOP, FONTE_TREND, ACIMA_PCT, MIN_LIDERES };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.GLRRadar = api;
})(typeof window !== 'undefined' ? window : null);
