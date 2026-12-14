"""Fluxo real de Criar anúncio em Chromium. Não manda nada aos marketplaces."""
import os
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parent.parent
HTML = """
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="/css/styles.css">
<main id="page-content"></main>
<script>
window.GLR = {ctx:{}};
window.Router = {register(n,f){this[n]=f}};
window.MarketplaceAPI = {
 listAccounts:async()=>[
  {marketplace:'shopee', external_id:'10', nickname:'Shopee de teste'},
  {marketplace:'meli', external_id:'20', nickname:'Mercado Livre de teste'}
 ],
 call:async(acao)=>{throw new Error('O gerador não deveria chamar o marketplace: '+acao)}
};
</script>
<script src="/js/anuncio-publicar.js"></script>
<script src="/js/pages-criador-anuncio.js"></script>
<script>Router['criar-anuncio']({}, document.querySelector('main'))</script>
"""
ASSETS = {"/js/anuncio-publicar.js": "application/javascript", "/css/styles.css": "text/css", "/js/pages-criador-anuncio.js": "application/javascript"}

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get("CHROMIUM_BIN"), args=["--no-sandbox"])
    for width in (390, 1440):
        page = browser.new_page(viewport={"width": width, "height": 850})
        errors = []
        unexpected = []
        page.on("pageerror", lambda e: errors.append(str(e)))

        def respond(route):
            url = urlparse(route.request.url)
            if url.netloc == "anuncios.test":
                if url.path == "/":
                    return route.fulfill(body=HTML, content_type="text/html; charset=utf-8")
                if url.path in ASSETS:
                    return route.fulfill(path=str(ROOT / url.path.lstrip("/")), content_type=ASSETS[url.path])
                if url.path.startswith("/api/"):
                    unexpected.append(url.path)
            return route.abort()

        page.route("**/*", respond)
        page.goto("http://anuncios.test")
        expect(page.get_by_role("heading", name="Criar anúncio")).to_be_visible()
        barcode = page.get_by_role("textbox", name="Código de barras (EAN)", exact=True)
        expect(barcode).to_have_value("")
        page.get_by_role("textbox", name="Marca", exact=True).fill("Marca de teste")
        page.get_by_role("textbox", name="SKU", exact=True).fill("SKU-40")
        # Um UPC já informado continua intacto, inclusive ao abrir e fechar o gerador.
        barcode.fill("036000291452")
        button = page.get_by_role("button", name="Gerar EAN-13", exact=True)
        button.click()
        base = page.get_by_role("textbox", name="12 primeiros dígitos do EAN", exact=True)
        expect(base).to_be_focused()
        expect(base).to_have_value("")
        expect(page.get_by_role("button", name="Substituir EAN do rascunho")).to_be_disabled()
        page.get_by_role("button", name="Fechar gerador de EAN").click()
        expect(barcode).to_have_value("036000291452")
        barcode.fill("")
        button.click()
        use = page.get_by_role("button", name="Usar no anúncio", exact=True)
        for invalid in ("12", "1234567abcd1", "9526064055028", "000000000000", "-952606405502"):
            base.fill(invalid)
            expect(use).to_be_disabled()
            expect(barcode).to_have_value("")
        # Exemplo da GS1: https://ref.gs1.org/guidelines/2d-in-retail/1.0.0/
        base.fill("9526 06405502")
        expect(page.locator("#ca-ean-resultado")).to_have_text("EAN-13: 9526064055028")
        expect(barcode).to_have_value("")
        expect(use).to_be_enabled()
        use.click()
        expect(barcode).to_have_value("9526064055028")
        expect(barcode).to_be_focused()
        expect(page.get_by_role("textbox", name="SKU", exact=True)).to_have_value("SKU-40")
        expect(page.get_by_role("textbox", name="Marca", exact=True)).to_have_value("Marca de teste")
        expect(page.get_by_role("region", name="Gerador de EAN-13")).to_have_count(0)
        page.reload()
        expect(barcode).to_have_value("9526064055028")
        # Início com zero segue como string, inclusive após aplicar sobre um código existente.
        button.click()
        base.fill("003600029145")
        expect(page.locator("#ca-ean-resultado")).to_have_text("EAN-13: 0036000291452")
        assert page.locator("#ca-ean-painel").evaluate("(e) => e.scrollWidth <= e.clientWidth + 1")
        if os.environ.get("EAN_SCREENSHOT_DIR"):
            page.locator(".ca-bloco").nth(1).screenshot(path=str(Path(os.environ["EAN_SCREENSHOT_DIR"]) / f"ean-{width}.png"))
        page.get_by_role("button", name="Substituir EAN do rascunho").click()
        expect(barcode).to_have_value("0036000291452")
        # Um rascunho anterior carrega o falso "max: 1" da Shopee. A ficha
        # preserva texto longo; o limite verdadeiro do ML aparece e não corta.
        page.evaluate("""() => {
          const atual = JSON.parse(localStorage.getItem('glr_ca_rascunho'));
          atual.passo = 3;
          atual.sel = ['shopee:10', 'ml:20'];
          atual.canal.shopee.cat = {id:101,nome:'Categoria Shopee'};
          atual.canal.shopee.req = [{id:1,nome:'Modelo Shopee',obrig:true,tipo:'texto',max:1}];
          atual.canal.ml.cat = {id:'MLB101',nome:'Categoria Mercado Livre'};
          atual.canal.ml.req = [{id:'MODEL',nome:'Modelo ML',obrig:true,tipo:'texto',max:8},{id:'OTHER',nome:'Texto sem regra',obrig:true,tipo:'texto'}];
          localStorage.setItem('glr_ca_rascunho', JSON.stringify(atual));
        }""")
        page.reload()
        longo = "Lote especial com acabamento fosco"
        sh = page.locator("#ca-at-shopee-1")
        ml = page.locator("#ca-at-ml-MODEL")
        sem_regra = page.locator("#ca-at-ml-OTHER")
        expect(sh).to_be_visible()
        assert sh.get_attribute("maxlength") is None
        sh.fill(longo)
        expect(sh).to_have_value(longo)
        expect(ml).to_be_visible()
        assert ml.get_attribute("maxlength") is None
        ml.fill("Modelo ABC")
        expect(ml).to_have_value("Modelo ABC")
        expect(ml).to_have_attribute("aria-invalid", "true")
        expect(page.locator("#ca-at-ml-MODEL-limite")).to_have_text("10/8 caracteres · reduza o texto para publicar")
        sem_regra.fill(longo)
        expect(sem_regra).to_have_value(longo)
        page.locator(".ca-passos button").last.click()
        expect(page.locator(".ca-pend").get_by_text("Mercado Livre: Modelo ML deve ter até 8 caracteres", exact=False)).to_be_visible()
        page.locator(".ca-passos button").nth(2).click()
        expect(sh).to_have_value(longo)
        expect(ml).to_have_value("Modelo ABC")
        ml.fill("Modelo A")
        expect(ml).to_have_attribute("aria-invalid", "false")
        expect(page.locator("#ca-at-ml-MODEL-limite")).to_have_text("8/8 caracteres")
        page.locator(".ca-passos button").first.click()
        expect(barcode).to_have_value("0036000291452")
        assert not (errors or unexpected), (errors, unexpected)
        page.close()
        print(f"{width}px: EAN-13 no rascunho, texto Shopee preservado, limite real do ML avisado sem corte")
    browser.close()
