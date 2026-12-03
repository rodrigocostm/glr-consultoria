"""Run: python tests/portal-mobile.browser.py (Playwright + Chromium). No production data."""
import os
import re
from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
INDEX = (ROOT / 'index.html').read_text()
STUB = """
<script>
  window.GLR = {ctx:{}};
  window.Router = {
    routes: {}, register(name, fn) { this.routes[name] = fn; },
    navigate(name) { this.current = name; if (name === 'meus-pedidos') return this.routes[name]({}, document.getElementById('page-content')); }
  };
  window.MarketplaceAPI = {call: () => Promise.resolve({data:{accounts:[]}})};
  window._sb = {from: () => ({select: () => ({eq: () => Promise.resolve({data:[]})})})};
  localStorage.setItem('glr_vendas_cache', JSON.stringify({
    dataFrom:'2026-12-01',dataTo:'2026-12-01',at:Date.now(),
    pedidos:[{id:'TEST-123456789012345678901234567890',plataforma:'Shopee',status:'COMPLETED',
      data:'01/12/2026',produto:'Produto de demonstração',qtd:2,valor:350.5,
      itens:[{nome:'Produto de demonstração',qtd:2,preco:175.25}]}]
  }));
</script>
"""
MODULES = re.findall(r'<script src="([^"]+)"></script>', INDEX)
MODULES = [p for p in MODULES if re.search(r'/(?:status-pedido|product-cost-resolver|margem-lucro|pages-vendas|pages-portal)\.js\?', p)]
HTML = re.sub(r'<script\b[^>]*>.*?</script>', '', INDEX, flags=re.S)
HTML = HTML.replace('</body>', STUB + ''.join(f'<script src="{p}"></script>' for p in MODULES)
                    + '<script>document.getElementById("app").style.visibility="visible";'
                      'document.getElementById("glr-loading-inicial").remove();'
                      'window._initPortalCliente({id:"smoke",clienteId:"test",financeiro:true});</script></body>')


def inside(locator, width):
    box = locator.bounding_box()
    assert box and box['x'] >= -0.5 and box['x'] + box['width'] <= width + 0.5, box


with sync_playwright() as play:
    chromium = os.environ.get('CHROMIUM_BIN')
    browser = play.chromium.launch(executable_path=chromium, args=['--no-sandbox'])
    for width in (320, 375, 768, 1024, 1440):
        page = browser.new_page(viewport={'width': width, 'height': 850}, has_touch=width <= 1100)
        def request(route):
            url = urlparse(route.request.url)
            if url.netloc != 'portal.test':
                return route.abort()
            if url.path == '/':
                return route.fulfill(body=HTML, content_type='text/html')
            file = ROOT / url.path.lstrip('/')
            if file.is_file():
                return route.fulfill(path=str(file))
            return route.abort()
        page.route('**/*', request)
        page.goto('http://portal.test', wait_until='load')
        sidebar = page.locator('#sidebar')
        toggle = page.locator('#sidebar-toggle')
        if width <= 1100:
            assert sidebar.evaluate('el => el.inert')
            toggle.click()
            assert toggle.get_attribute('aria-expanded') == 'true'
            assert page.evaluate('document.activeElement.dataset.page') == 'meu-dashboard'
            page.keyboard.press('Escape')
            assert toggle.get_attribute('aria-expanded') == 'false'
            assert toggle.evaluate('el => el === document.activeElement')
            toggle.click()
            page.locator('#sidebar-backdrop').click(position={'x': width - 10, 'y': 30})
            assert sidebar.evaluate('el => el.inert')
            toggle.click()
        page.locator('#portal-nav [data-page="meus-pedidos"]').click()
        row = page.locator('.vd-pedido-row').first
        row.wait_for()
        for node in ('#header', '#vendas-filtros', '#inp-date-from', '#inp-date-to', '.vd-pedido-row'):
            inside(page.locator(node).first, width)
        if width <= 1100:
            assert sidebar.evaluate('el => el.inert')
            assert not page.locator('.vd-pedidos-colunas').is_visible()
            page.get_by_role('button', name='Ver detalhes do pedido').press('Enter')
            assert page.get_by_role('button', name='Fechar detalhes').get_attribute('aria-expanded') == 'true'
        else:
            assert page.locator('.vd-pedidos-colunas').is_visible()
            row.click(position={'x': 20, 'y': 20})
        details = page.locator('.vd-pedido-detalhe')
        details.wait_for()
        inside(details, width)
        assert details.evaluate("(el) => getComputedStyle(el).flexDirection") == ('column' if width <= 600 else 'row')
        print(f'{width}px: Portal, filtros e detalhes OK')
        page.close()
    browser.close()
