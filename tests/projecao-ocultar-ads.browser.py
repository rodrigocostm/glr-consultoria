"""Toggle da Projeção de Crescimento, com base fictícia e sem acessos externos."""
import os
import re
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parent.parent
HTML = r"""
<!doctype html>
<html lang="pt-BR">
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="/css/styles.css"><link rel="stylesheet" href="/css/apple-interface.css">
<body class="light"><main></main>
<script>
window.Router = {register(nome, fn) { this[nome] = fn; }};
window.GLR = {
  clientes: [{id: 1, nome: 'Loja de teste', gestorId: 1}],
  gestores: [{id: 1, nome: 'Gestora'}],
  ctx: {cliente: () => null},
  clienteNosTotais: () => true, contaPorPedido: () => false, linhaGeraComissao: () => true,
  comissao: {estimar: () => 0},
};
window.leituras = [];
window._sb = {channel: () => ({on() { return this; }, subscribe() { return this; }}), from(t) {
  return {select() {
    leituras.push(t);
    if (t === 'glr_agente_config') return Promise.resolve({data: [{conta_id:'9',meta_acos:6}]});
    if (t !== 'glr_sync_estado') throw Error('Acesso inesperado: ' + t);
    return {async eq(k, v) {
      const cursores = {pedidos: {historico_ate: 1750000000}, ads: {hist_ate: 1750000000},
        resumo: {dias: {'2026-12-07': {faturamento:1315,ads:502,unidades:5,pedidos:5},
          '2026-11-20': {faturamento:3350,ads:400,unidades:13,pedidos:13}}}};
      return {data:[{marketplace:'shopee',conta_id:'9',ultimo_sucesso:'2026-12-14',cursor:cursores[v]}]};
    }};
  }};
}};
window.Chart = class { constructor(_, config) { this.data = config.data; } destroy() {} };
localStorage.setItem('glr_clientes',JSON.stringify(GLR.clientes));
localStorage.setItem('glr_mc_vinculos',JSON.stringify({'1':[{marketplace:'shopee',external_id:'9',nickname:'Shopee teste'}]}));
localStorage.setItem('glr_metas',JSON.stringify({'1':36000}));
</script>
<script src="/js/base-dados.js"></script>
<script src="/js/operacao-metricas.js"></script>
<script src="/js/pages-avancados.js"></script>
<script>Router.projecao({},document.querySelector('main'))</script>
</body></html>
"""


def responder(route):
    url = urlparse(route.request.url)
    if url.netloc != "projecao.test":
        return route.abort()
    if url.path == "/":
        return route.fulfill(body=HTML, content_type="text/html; charset=utf-8")
    if url.path in (
        "/js/pages-avancados.js", "/js/base-dados.js", "/js/operacao-metricas.js",
        "/css/styles.css", "/css/apple-interface.css",
    ):
        return route.fulfill(path=str(ROOT / url.path.lstrip("/")))
    return route.abort()


def conferir_colunas(page, tamanhos):
    tabela = page.locator(".pn-diario-tab")
    assert tabela.locator("thead th[scope=colgroup]").evaluate_all(
        "(ths) => ths.map(th => th.colSpan)"
    ) == tamanhos
    assert tabela.locator("tbody tr:first-child td").count() == sum(tamanhos)
    assert tabela.locator("tfoot tr").evaluate_all(
        "(trs) => trs.map(tr => Array.from(tr.cells).reduce((n, td) => n + td.colSpan, 0))"
    ) == [sum(tamanhos) + 1] * 2


with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get("CHROMIUM_BIN"), args=["--no-sandbox"])
    for largura in (390, 1440):
        page = browser.new_page(viewport={"width": largura, "height": 850}, timezone_id="America/Sao_Paulo")
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.route("**/*", responder)
        page.clock.set_fixed_time(datetime(2026, 12, 14, 19, tzinfo=timezone.utc))
        page.goto("http://projecao.test/")
        page.get_by_role("button", name="Loja de teste").click()
        ads = page.locator(".pn-kpi").filter(has_text="ADS projetado")
        tacos = page.locator(".pn-kpi").filter(has_text="TACOS")
        btn = page.get_by_role("button", name="Ocultar Ads")
        expect(btn).to_have_text("")
        expect(btn).to_have_attribute("title", "Ocultar Ads")
        expect(btn.locator("svg")).to_have_attribute("aria-hidden", "true")
        expect(btn.locator("svg circle")).to_be_visible()
        assert btn.bounding_box()["width"] >= 34
        expect(ads).to_contain_text("R$ 1.197")
        expect(tacos).to_contain_text("38,2%")
        conferir_colunas(page, [4, 3])
        diario = page.locator(".pn-diario select")
        diario.select_option("shopee")
        conferir_colunas(page, [3])
        page.locator("#proj-obs").fill("Observação ainda não salva")
        page.wait_for_function("window._pnChartMeses?.data?.datasets?.length === 2")
        projecao = page.locator(".pn-big").inner_text()
        dados = page.evaluate("localStorage.getItem('glr_projecoes')")
        leituras = page.evaluate("leituras.slice()")
        grafico = page.evaluate("_pnChartMeses.data.datasets[0].data")

        btn.focus()
        btn.press("Enter")
        mostrar = page.get_by_role("button", name="Mostrar Ads")
        expect(mostrar).to_be_focused()
        expect(mostrar).to_have_text("")
        expect(mostrar).to_have_attribute("title", "Mostrar Ads")
        expect(mostrar.locator("svg path")).to_have_attribute("d", re.compile(r"^M3 3l18 18"))
        expect(mostrar.locator("svg circle")).to_have_count(0)
        expect(ads).to_have_count(0)
        expect(tacos).to_have_count(0)
        expect(page.locator("#pn-conteudo")).not_to_contain_text("TACOS")
        expect(page.locator(".pn-conta-grid > div")).to_have_count(2)
        assert page.locator(".pn-kpis").evaluate(
            "(grid) => getComputedStyle(grid).gridTemplateColumns.split(' ').length"
        ) == 1
        expect(diario).to_have_value("shopee")
        conferir_colunas(page, [1])
        diario.select_option("")
        conferir_colunas(page, [2, 1])
        expect(page.get_by_role("columnheader", name="% meta")).to_be_visible()
        expect(page.locator(".pn-big")).to_have_text(projecao)
        expect(page.locator("#proj-obs")).to_have_value("Observação ainda não salva")
        assert page.evaluate("localStorage.getItem('glr_projecoes')") == dados
        assert page.evaluate("leituras") == leituras
        assert page.evaluate("_pnChartMeses.data.datasets[0].data") == grafico
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")

        mostrar.click()
        expect(btn.locator("svg circle")).to_be_visible()
        expect(ads).to_contain_text("R$ 1.197")
        expect(tacos).to_contain_text("38,2%")
        expect(page.locator(".pn-conta-grid > div")).to_have_count(4)
        conferir_colunas(page, [4, 3])
        btn.click()
        page.reload()
        page.get_by_role("button", name="Loja de teste").click()
        expect(mostrar).to_be_visible()
        expect(mostrar.locator("svg circle")).to_have_count(0)
        expect(ads).to_have_count(0)
        expect(page.locator(".pn-big")).to_have_text(projecao)
        assert not errors, errors
        page.close()
        print(f"{largura}px: oculta/restaura Ads e TACOS sem alterar dados, gráficos, filtro ou rascunho")
    browser.close()
