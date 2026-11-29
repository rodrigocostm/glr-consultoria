// ============================================================
// GLR Consultoria — Laboratório de conversão (Growth Engine, Fase 2)
// ------------------------------------------------------------
// Motor puro (sem rede, sem IA) da medição dos experimentos cadastrados em
// glr_growth_experimentos: uma mudança por vez num anúncio (foto, título,
// preço, cupom, kit…), antes × depois com a mesma duração.
//  • Antes = os N dias logo antes do início; depois = do início ao fim (N dias).
//    O "antes" fica congelado na primeira medição (as visitas só existem 28 dias).
//  • Sazonalidade: a loja inteira é o controle; a variação ajustada é a do
//    produto descontada a da loja. Datas especiais na janela viram aviso.
//  • Interferência: outro experimento no mesmo produto, ação da Central
//    executada no produto no período ou preço que mudou sem ser o teste deixam
//    o resultado inconclusivo.
//  • Lucro só com margem conhecida: o custo por unidade do início fica fixo, então
//    mudar o preço mexe na margem. Sem margem, lucro fica vazio. Comparação observacional, sem prova de causalidade.
// Roda no Gerente de Conta (api/_gerente.js), que grava a coluna medicao. A
// conclusão é sempre do gestor (a sugestão é só uma sugestão).
// ============================================================
(function (root) {
  const DIA = 864e5;
  const MUDANCAS = { foto: 'Foto', titulo: 'Título', descricao: 'Descrição', preco: 'Preço', cupom: 'Cupom', kit: 'Kit', frete: 'Frete', variacao: 'Variação', ads: 'ADS', outro: 'Outro' };
  const CONCLUSOES = { funcionou: 'Funcionou', sem_efeito: 'Sem efeito', piorou: 'Piorou', inconclusivo: 'Inconclusivo' };
  const LIMIAR = 10;            // variação (%) abaixo disso é ruído
  const MIN_UNIDADES = 10;      // somando antes e depois, sem visitas suficientes
  const MIN_VISITAS = 100;      // por janela, para usar a conversão
  const r1 = v => v == null || !Number.isFinite(v) ? null : Math.round(v * 10) / 10;
  const r2 = v => v == null || !Number.isFinite(v) ? null : Math.round(v * 100) / 100;
  const varPct = (a, b) => a > 0 && b != null ? r1((b / a - 1) * 100) : null;
  const iso = t => new Date(t).toISOString().slice(0, 10);
  const mais = (d, n) => iso(Date.parse(`${d}T12:00:00Z`) + n * DIA);
  const diasEntre = (a, b) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / DIA) + 1;
  const diaBRT = iso => new Date(Date.parse(iso) - 3 * 3600e3).toISOString().slice(0, 10);

  // fase de um experimento numa data (AAAA-MM-DD)
  function fase(e, hoje) {
    if (e.status === 'cancelado') return 'cancelado';
    if (e.status === 'concluido') return 'concluido';
    if (hoje < e.inicio) return 'planejado';
    if (hoje <= e.fim) return 'rodando';
    return 'pronto';
  }
  function janelas(e) {
    const dias = diasEntre(e.inicio, e.fim);
    return { dias, antes: { ini: mais(e.inicio, -dias), fim: mais(e.inicio, -1) }, depois: { ini: e.inicio, fim: e.fim } };
  }

  // datas do varejo que mexem na venda de todo mundo
  function datasEspeciais(ini, fim) {
    const out = [], anos = [...new Set([ini.slice(0, 4), fim.slice(0, 4)])].map(Number);
    const nDomingo = (a, m, n) => { const d = new Date(Date.UTC(a, m - 1, 1)); const p = (7 - d.getUTCDay()) % 7; return iso(Date.UTC(a, m - 1, 1 + p + (n - 1) * 7)); };
    for (const a of anos) {
      const nov1 = new Date(Date.UTC(a, 10, 1)).getUTCDay(), bf = iso(Date.UTC(a, 10, 1 + ((5 - nov1 + 7) % 7) + 21));
      const lista = [
        ['Dia do Consumidor', `${a}-03-13`, `${a}-03-16`], ['Dia das Mães', mais(nDomingo(a, 5, 2), -10), nDomingo(a, 5, 2)],
        ['Dia dos Namorados', `${a}-06-05`, `${a}-06-12`], ['Dia dos Pais', mais(nDomingo(a, 8, 2), -10), nDomingo(a, 8, 2)],
        ['Dia das Crianças', `${a}-10-01`, `${a}-10-12`], ['11.11', `${a}-11-10`, `${a}-11-12`],
        ['Black Friday', mais(bf, -7), mais(bf, 3)], ['12.12', `${a}-12-11`, `${a}-12-13`], ['Natal', `${a}-12-10`, `${a}-12-24`],
      ];
      for (const [n, a1, b1] of lista) if (a1 <= fim && b1 >= ini) out.push(n);
    }
    return [...new Set(out)];
  }

  // pedidos válidos [{criado_em, itens:[{item_id, qtd, preco}]}] → números do produto e da loja na janela
  function agregar(pedidos, produtoId, ini, fim) {
    const pid = String(produtoId);
    let ped = 0, un = 0, fat = 0, loja = 0;
    for (const p of pedidos || []) {
      const d = diaBRT(p.criado_em); if (d < ini || d > fim) continue;
      let tem = false;
      for (const it of p.itens || []) {
        const q = parseInt(it.qtd) || 1, v = (parseFloat(it.preco) || 0) * q;
        loja += v;
        if (String(it.item_id) === pid) { un += q; fat += v; tem = true; }
      }
      if (tem) ped++;
    }
    return { pedidos: ped, unidades: un, faturamento: r2(fat), preco_medio: un ? r2(fat / un) : null, loja_faturamento: r2(loja) };
  }

  // entrada: { exp, hoje, pedidos, visitas:{antes, depois, lojaAntes, lojaDepois}, margem, outros:[exps], acoes:[glr_growth_acoes], ajustesAds }
  function medir(x) {
    const { exp, hoje, pedidos = [], visitas = {}, margem = null, outros = [], acoes = [], ajustesAds = 0 } = x;
    const J = janelas(exp);
    const ontem = mais(hoje, -1);
    const fimDepois = ontem < J.depois.fim ? ontem : J.depois.fim;
    const diasDepois = fimDepois >= J.depois.ini ? diasEntre(J.depois.ini, fimDepois) : 0;
    const completo = diasDepois >= J.dias;
    const congelado = exp.medicao?.antes?.congelado ? exp.medicao.antes : null;
    const m = congelado ? congelado.margem : (Number.isFinite(+margem) && margem !== null ? +margem : null);
    const lado = (a, vis, visLoja, dias) => ({ ...a, dias, visitas: vis ?? null, loja_visitas: visLoja ?? null,
      conversao: vis >= 1 ? r2(a.unidades / vis * 100) : null, lucro: m != null ? r2(a.faturamento * m / 100) : null, margem: m });
    const antes = congelado || { ...lado(agregar(pedidos, exp.produto_id, J.antes.ini, J.antes.fim), visitas.antes, visitas.lojaAntes, J.dias), congelado: true, ini: J.antes.ini, fim: J.antes.fim };
    const depois = diasDepois ? { ...lado(agregar(pedidos, exp.produto_id, J.depois.ini, fimDepois), visitas.depois, visitas.lojaDepois, diasDepois), ini: J.depois.ini, fim: fimDepois } : null;
    // custo por unidade (custo + tarifas) fica o do início: preço menor come margem, preço maior aumenta
    if (depois && m != null && antes.preco_medio != null && depois.preco_medio != null) depois.lucro = r2(depois.unidades * (depois.preco_medio - antes.preco_medio * (1 - m / 100)));

    // comparação por dia (o depois pode estar no meio)
    const porDia = (l, k) => l && l[k] != null ? l[k] / l.dias : null;
    const variacao = depois ? {
      faturamento: varPct(porDia(antes, 'faturamento'), porDia(depois, 'faturamento')),
      unidades: varPct(porDia(antes, 'unidades'), porDia(depois, 'unidades')),
      visitas: varPct(porDia(antes, 'visitas'), porDia(depois, 'visitas')),
      conversao: antes.conversao != null && depois.conversao != null ? varPct(antes.conversao, depois.conversao) : null,
      lucro: varPct(porDia(antes, 'lucro'), porDia(depois, 'lucro')),
      preco: varPct(antes.preco_medio, depois.preco_medio),
      loja_faturamento: varPct(porDia(antes, 'loja_faturamento'), porDia(depois, 'loja_faturamento')),
    } : null;
    if (variacao) variacao.ajustada = variacao.faturamento != null && variacao.loja_faturamento != null ? r1(((1 + variacao.faturamento / 100) / (1 + variacao.loja_faturamento / 100) - 1) * 100) : null;

    // interferências (deixam inconclusivo) e avisos (só contexto)
    const interferencias = [], avisos = [];
    const ini = J.antes.ini, fim = J.depois.fim;
    for (const o of outros) {
      if (o.id === exp.id || o.status === 'cancelado' || String(o.produto_id) !== String(exp.produto_id) || String(o.conta_id) !== String(exp.conta_id)) continue;
      if (o.inicio <= fim && o.fim >= ini) interferencias.push(`Outro teste no mesmo anúncio no período (${MUDANCAS[o.mudanca] || o.mudanca}, ${o.inicio.split('-').reverse().join('/')}).`);
    }
    for (const a of acoes) {
      if (String(a.produto_id) !== String(exp.produto_id) || String(a.conta_id) !== String(exp.conta_id) || (exp.op_id && a.id === exp.op_id)) continue;
      const ex = (a.historico || []).find(h => ['em_execucao', 'executada'].includes(h.para) && h.em && diaBRT(h.em) >= ini && diaBRT(h.em) <= fim);
      if (ex) interferencias.push(`Ação da Central executada no anúncio no período: ${String(a.titulo || a.tipo).slice(0, 80)}.`);
    }
    if (variacao?.preco != null && Math.abs(variacao.preco) >= 5 && !['preco', 'cupom', 'kit'].includes(exp.mudanca))
      interferencias.push(`O preço médio vendido mudou ${variacao.preco > 0 ? '+' : ''}${String(variacao.preco).replace('.', ',')}% sem ser o teste.`);
    const datas = datasEspeciais(ini, fim);
    if (datas.length) avisos.push(`${datas.join(', ')} dentro das janelas: compare pela variação ajustada pela loja.`);
    if (ajustesAds > 0) avisos.push(`${ajustesAds} ajuste(s) de ADS na conta durante o teste.`);
    if (m == null) avisos.push('Sem margem cadastrada: o lucro fica sem estimativa.');

    // sugestão (o gestor decide)
    const visOk = antes.visitas >= MIN_VISITAS && depois?.visitas >= MIN_VISITAS;
    const amostraOk = !!depois && (visOk || antes.unidades + depois.unidades >= MIN_UNIDADES);
    const metrica = visOk && variacao?.conversao != null ? 'conversao' : variacao?.ajustada != null ? 'ajustada' : 'faturamento';
    const v = variacao?.[metrica];
    let sugestao, motivo;
    if (!depois) { sugestao = null; motivo = 'O teste ainda não começou ou não tem um dia completo.'; }
    else if (!completo) { sugestao = null; motivo = `Faltam ${J.dias - diasDepois} dia(s) para fechar a janela.`; }
    else if (interferencias.length) { sugestao = 'inconclusivo'; motivo = 'Houve outra mudança no anúncio durante o teste.'; }
    else if (!amostraOk) { sugestao = 'inconclusivo'; motivo = `Amostra pequena (${antes.unidades + depois.unidades} un. e visitas insuficientes).`; }
    else if (datas.length && variacao.ajustada == null && metrica !== 'conversao') { sugestao = 'inconclusivo'; motivo = 'Data especial na janela e sem a loja para comparar.'; }
    else if (v == null) { sugestao = 'inconclusivo'; motivo = 'Sem venda antes para comparar.'; }
    else if (['preco', 'cupom', 'kit'].includes(exp.mudanca) && variacao.lucro != null && variacao.lucro <= -LIMIAR / 2 && v > 0) { sugestao = 'piorou'; motivo = `Vendeu mais, mas o lucro estimado caiu ${String(variacao.lucro).replace('.', ',')}%.`; }
    else if (v >= LIMIAR) { sugestao = 'funcionou'; motivo = `${metrica === 'conversao' ? 'Conversão' : metrica === 'ajustada' ? 'Faturamento ajustado pela loja' : 'Faturamento'} ${String(v).replace('.', ',')}% acima do antes.`; }
    else if (v <= -LIMIAR) { sugestao = 'piorou'; motivo = `${metrica === 'conversao' ? 'Conversão' : metrica === 'ajustada' ? 'Faturamento ajustado pela loja' : 'Faturamento'} ${String(v).replace('.', ',')}% abaixo do antes.`; }
    else { sugestao = 'sem_efeito'; motivo = `Variação de ${String(v).replace('.', ',')}%, dentro do ruído de ±${LIMIAR}%.`; }

    return { versao: 1, em: Date.now(), dias: J.dias, dias_depois: diasDepois, completo, metrica, antes, depois, variacao, interferencias, avisos, amostra_ok: amostraOk, sugestao, motivo, observacional: true };
  }

  const api = { MUDANCAS, CONCLUSOES, LIMIAR, fase, janelas, datasEspeciais, agregar, medir };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.GLRLab = api;
})(typeof window !== 'undefined' ? window : null);
