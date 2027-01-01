/* GLR Consultoria · PDF do DRE com a identidade da marca.
 * Monta o HTML do relatório (uma página por conta + Consolidado Geral) que a tela DRE
 * abre numa janela própria e manda imprimir / salvar em PDF.
 * Layout só com tabelas e blocos (sem flex) porque o Safari do iPhone cortava o
 * "Resultado" na borda da página quando o cabeçalho usava flex. */
(function (raiz) {
  'use strict';

  const esc = t => String(t ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const n2 = v => new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(+v || 0);
  const brl = v => 'R$ ' + n2(v);
  const pcNum = (v, f) => (f > 0 ? (+v || 0) / f * 100 : 0);
  const pc = (v, f) => pcNum(v, f).toFixed(2).replace('.', ',') + '%';
  const inteiro = v => Math.round(+v || 0).toLocaleString('pt-BR');

  const CSS = `
    @page { size: A4 portrait; margin: 12mm 12mm 12mm 12mm; }
    * { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; background: #fff; }
    body { font: 11.5px/1.45 -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif; color: #0B1F3B;
           -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .dre { width: 100%; max-width: 186mm; margin: 0 auto; break-inside: avoid; page-break-inside: avoid; }
    .dre + .dre { break-before: page; page-break-before: always; }
    table { width: 100%; border-collapse: collapse; table-layout: fixed; }
    td, th { vertical-align: middle; }

    /* Faixa da marca */
    .banda { background: #0B1F3B; border-radius: 12px; padding: 14px 18px; }
    .banda td { color: #fff; }
    .marca { width: 110px; }
    .marca img { display: block; height: 60px; width: auto; }
    .ident { text-align: right; }
    .kicker { font-size: 9px; font-weight: 700; letter-spacing: .14em; text-transform: uppercase; color: #19C2FF; }
    .cli { font-size: 19px; font-weight: 800; margin-top: 2px; word-wrap: break-word; }
    .per { font-size: 11px; color: #BED0E4; margin-top: 1px; }
    .faixa { height: 4px; border-radius: 0 0 4px 4px; margin: 0 14px;
             background: linear-gradient(90deg, #0E6BFF 0%, #00B5F2 55%, #19E5F7 100%); }

    /* Conta */
    .conta { margin: 16px 0 10px; font-size: 10px; color: #5B6B82; }
    .chip { display: inline-block; background: #EAF4FF; color: #0E4FC2; border: 1px solid #C9E0FF; border-radius: 99px;
            padding: 3px 11px; font-size: 11.5px; font-weight: 700; margin-right: 6px; }

    /* Cartões de resumo */
    .kpis { border-collapse: separate; border-spacing: 8px 0; margin: 0 -8px 16px; width: calc(100% + 16px); }
    .kpis td { background: #F4F7FB; border: 1px solid #E3E9F2; border-radius: 10px; padding: 10px 12px; }
    .k-rot { font-size: 9.5px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; color: #5B6B82; }
    .k-val { font-size: 16px; font-weight: 800; margin-top: 3px; white-space: nowrap; font-variant-numeric: tabular-nums; }
    .k-sub { font-size: 10px; color: #5B6B82; margin-top: 1px; }
    .kpis td.pos { background: #ECFDF3; border-color: #ABEFC6; } .kpis td.pos .k-val, .kpis td.pos .k-sub { color: #067647; }
    .kpis td.neg { background: #FEF3F2; border-color: #FECDCA; } .kpis td.neg .k-val, .kpis td.neg .k-sub { color: #B42318; }

    /* Tabela do DRE */
    .t { border: 1px solid #E3E9F2; border-radius: 10px; overflow: hidden; }
    .t thead tr { background: #0B1F3B; }
    .t th { background: #0B1F3B; color: #fff; font-size: 9.5px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase;
            padding: 9px 14px; text-align: right; }
    .t th.l { text-align: left; }
    .t td { padding: 9px 14px; border-top: 1px solid #E9EEF5; font-size: 12px; }
    .t tbody tr:nth-child(even) td { background: #F7F9FC; }
    .t tr { break-inside: avoid; page-break-inside: avoid; }
    .l { text-align: left; }
    .n { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .col-l { width: 46%; } .col-v { width: 26%; } .col-p { width: 28%; }
    .sinal { display: inline-block; width: 16px; height: 16px; line-height: 16px; border-radius: 50%; text-align: center;
             font-size: 11px; font-weight: 800; margin-right: 8px; vertical-align: 1px; }
    tr.rec .sinal { background: #DCEBFF; color: #0E4FC2; }
    tr.cus .sinal { background: #E9ECF1; color: #5B6B82; }
    tr.rec td { font-weight: 700; }
    tr.zero td.n { color: #98A2B3; }
    .x { color: #98A2B3; font-size: 10px; font-weight: 400; }
    .pct { display: inline-block; min-width: 52px; }
    .barra { display: inline-block; width: 64px; height: 6px; border-radius: 3px; background: #E3E9F2; margin-right: 10px;
             vertical-align: 1px; overflow: hidden; }
    .barra i { display: block; height: 6px; border-radius: 3px; background: #0E6BFF; }
    tr.rec .barra i { background: #0B1F3B; }
    .t tr.res td { border-top: 2px solid #0B1F3B; font-size: 14px; font-weight: 800; padding-top: 11px; padding-bottom: 11px; }
    .t tr.res.pos td { background: #ECFDF3; color: #067647; }
    .t tr.res.neg td { background: #FEF3F2; color: #B42318; }
    tr.res .sinal { background: #0B1F3B; color: #fff; }

    /* Métricas */
    .met-t { margin: 18px 0 8px; font-size: 9.5px; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; color: #5B6B82; }
    .met { border-collapse: separate; border-spacing: 6px 0; margin: 0 -6px; width: calc(100% + 12px); }
    .met td { border: 1px solid #E3E9F2; border-top: 3px solid #19C2FF; border-radius: 8px; padding: 8px 10px; }
    .m-rot { font-size: 9.5px; color: #5B6B82; }
    .m-val { font-size: 13px; font-weight: 800; margin-top: 2px; white-space: nowrap; font-variant-numeric: tabular-nums; }

    /* Rodapé */
    .rodape { margin-top: 20px; border-top: 1px solid #E3E9F2; }
    .rodape td { padding-top: 8px; font-size: 9.5px; color: #8391A7; }
    .rodape b { color: #0B1F3B; }
    .rodape .r { text-align: right; }
  `;

  /**
   * @param {object} o
   *  cliente, mesNome, ano, dias, M (montarMatrizDRE), logoUrl, geradoEm (Date)
   */
  function montarHTML(o) {
    const M = o.M;
    const dias = o.dias || 30;
    const titulo = `DRE - ${o.cliente} - ${o.mesNome} ${o.ano}`;
    const gerado = (o.geradoEm || new Date()).toLocaleString('pt-BR', {
      timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
    }).replace(',', ' às');
    const blocos = [...M.contas.map((nome, k) => ({ nome, k })), { nome: 'Consolidado Geral', k: -1 }];
    const soma = vs => vs.reduce((a, b) => a + (+b || 0), 0);

    const bloco = ({ nome, k }) => {
      const val = l => (k < 0 ? l.tot : l.vs[k]);
      const fat = k < 0 ? M.fatTot : M.fat[k];
      const pv = k < 0 ? soma(M.pv) : M.pv[k];
      const ads = k < 0 ? soma(M.ads) : M.ads[k];
      const r = val(M.linhas.find(l => l.tipo === 'resultado')) || 0;
      const lado = r >= 0 ? 'pos' : 'neg';
      const linhas = M.linhas.filter(l => l.tipo !== 'resultado' && val(l) != null);
      const custos = linhas.filter(l => l.tipo !== 'receita').reduce((a, l) => a + (+val(l) || 0), 0);
      const contaTxt = k < 0
        ? `<span class="chip">Consolidado Geral</span>soma de ${M.contas.length} ${M.contas.length === 1 ? 'conta' : 'contas'}`
        : `<span class="chip">${esc(nome)}</span>conta ${k + 1} de ${M.contas.length}`;
      const linhaHTML = l => {
        const v = +val(l) || 0;
        const p = Math.max(0, Math.min(100, pcNum(v, fat)));
        const rec = l.tipo === 'receita';
        return `<tr class="${rec ? 'rec' : 'cus'}${v === 0 ? ' zero' : ''}">
          <td class="l"><span class="sinal">${rec ? '+' : '&minus;'}</span>${esc(l.nome)}${l.extra ? ` <span class="x">(${esc(l.tipo)})</span>` : ''}</td>
          <td class="n">${n2(v)}</td>
          <td class="n"><span class="barra"><i style="width:${p.toFixed(1)}%"></i></span><span class="pct">${pc(v, fat)}</span></td>
        </tr>`;
      };
      const met = (rot, v) => `<td><div class="m-rot">${rot}</div><div class="m-val">${v}</div></td>`;
      return `<section class="dre">
        <div class="banda"><table><tr>
          <td class="marca">${o.logoUrl ? `<img src="${esc(o.logoUrl)}" alt="GLR Consultoria">` : '<b style="font-size:22px">GLR</b>'}</td>
          <td class="ident"><div class="kicker">Demonstrativo de resultado</div><div class="cli">${esc(o.cliente)}</div>
            <div class="per">${esc(o.mesNome)} de ${o.ano} · ${dias} dias</div></td>
        </tr></table></div>
        <div class="faixa"></div>
        <div class="conta">${contaTxt}</div>
        <table class="kpis"><tr>
          <td><div class="k-rot">Faturamento</div><div class="k-val">${brl(fat)}</div><div class="k-sub">base dos percentuais</div></td>
          <td><div class="k-rot">Custos e despesas</div><div class="k-val">${brl(custos)}</div><div class="k-sub">${pc(custos, fat)} do faturamento</div></td>
          <td class="${lado}"><div class="k-rot">Resultado</div><div class="k-val">${brl(r)}</div><div class="k-sub">${pc(r, fat)} sobre o faturamento</div></td>
        </tr></table>
        <div class="t"><table>
          <colgroup><col class="col-l"><col class="col-v"><col class="col-p"></colgroup>
          <thead><tr><th class="l">Linha do DRE</th><th>Valor (R$)</th><th>% do faturamento</th></tr></thead>
          <tbody>
            ${linhas.map(linhaHTML).join('')}
            <tr class="res ${lado}"><td class="l"><span class="sinal">=</span>Resultado</td><td class="n">${brl(r)}</td><td class="n"><span class="pct">${pc(r, fat)}</span></td></tr>
          </tbody>
        </table></div>
        <div class="met-t">Métricas operacionais · ${dias} dias no mês</div>
        <table class="met"><tr>
          ${met('Produtos vendidos', pv ? inteiro(pv) : '-')}
          ${met('Média de venda/dia', pv ? inteiro(pv / dias) : '-')}
          ${met('Faturamento/dia', fat ? brl(fat / dias) : '-')}
          ${met('Ticket médio', pv ? brl(fat / pv) : '-')}
          ${met('ADS/dia', ads ? brl(ads / dias) : '-')}
        </tr></table>
        <table class="rodape"><tr><td><b>GLR Consultoria</b> · Gestão de marketplaces</td><td class="r">Gerado em ${esc(gerado)}</td></tr></table>
      </section>`;
    };

    return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${esc(titulo)}</title><style>${CSS}</style></head>
      <body>${blocos.map(bloco).join('')}${o.script || ''}</body></html>`;
  }

  const api = { montarHTML };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (raiz) raiz.GLRDrePdf = api;
})(typeof window !== 'undefined' ? window : null);
