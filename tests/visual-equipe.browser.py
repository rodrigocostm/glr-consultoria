"""Run with CHROMIUM_BIN pointing to Chromium; no production requests."""
import os
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
html = '''
<link rel="stylesheet" href="/css/styles.css">
<link rel="stylesheet" href="/css/apple-interface.css">
<link rel="stylesheet" href="/css/sistema-equipe.css">
<body class="glr-app light">
<nav id="sidebar"><button class="nav-item" data-page="produtos">Produtos</button></nav>
<div id="main"><header id="header"><span id="page-title"></span><button>Buscar</button></header>
<main id="page-content"></main></div>
<script src="/js/router.js"></script>
<script>
window._glrAcessoPronto = true;
window._glrEmailEquipe = 'gestor@example.test';
const tela = (_,el)=>el.innerHTML = '<section class="page"><div class="section-header"><h2 class="section-title">Resultados</h2><div><button class="btn btn-primary">Atualizar</button><button class="btn btn-secondary">Exportar</button></div></div><div class="kpi-card"><span class="kpi-value">R$ 1.234,56</span></div><div class="card"><table><thead><tr><th>Produto</th></tr></thead><tbody><tr><td>Exemplo</td></tr></tbody></table></div></section>';
for (const name of ['produtos','vendas','financeiro','promocoes','gestor-ia','meus-pedidos']) Router.register(name,tela);
window.render = (name)=>{ history.replaceState({}, '', '#'+name);Router.resolve(); };
render('produtos');
</script>
'''
def serve(route):
    path = urlparse(route.request.url).path
    if path == '/':
        return route.fulfill(body=html, content_type='text/html')
    file = root / path.lstrip('/')
    return route.fulfill(path=str(file)) if file.is_file() else route.abort()

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN'), args=['--no-sandbox'])
    for width in (1440, 390):
        page = browser.new_page(viewport={'width': width, 'height': 900})
        page.route('**/*', serve)
        page.goto('http://visual.test/')
        main = page.locator('#page-content')
        header = page.locator('#header button').evaluate('(b)=>getComputedStyle(b).backgroundColor')
        for route in ('produtos','vendas','financeiro','promocoes','gestor-ia'):
            page.evaluate('name=>render(name)', route)
            assert main.get_attribute('data-visual-equipe') == route
            assert main.evaluate('(e)=>getComputedStyle(e).backgroundImage').startswith('radial-gradient')
            assert main.locator('button').all_text_contents() == ['Atualizar', 'Exportar']
            assert page.locator('#header button').evaluate('(b)=>getComputedStyle(b).backgroundColor') == header
        page.evaluate("""() => {window._portalConfig = {clienteId:'7'};
          window.PORTAL_ROTAS=['meus-pedidos']; document.body.classList.add('modo-portal');
          render('meus-pedidos');}""")
        assert main.get_attribute('data-visual-equipe') is None
        assert main.evaluate('(e)=>getComputedStyle(e).backgroundImage') == 'none'
        print(f'Visual equipe, menu preservado e portal sem tema: {width}px OK')
    browser.close()
