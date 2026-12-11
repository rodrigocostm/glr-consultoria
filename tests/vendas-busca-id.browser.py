"""Run: CHROMIUM_BIN=/path/to/chromium python tests/vendas-busca-id.browser.py."""
import os
import re
from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parent.parent
INDEX = (ROOT / 'index.html').read_text()
MODULES = [p for p in re.findall(r'<script src="([^"]+)"></script>', INDEX)
           if re.search(r'/(?:status-pedido|product-cost-resolver|margem-lucro|pages-vendas)\.js\?', p)]
STUB = """
<script>
const portal = location.search.includes('portal');
window._portalConfig = portal ? {clienteId:'1'} : null;
if (portal) document.body.classList.add('modo-portal');
window.GLR = {clientes:[{id:'1',nome:'Loja A'}],ctx:{cliente:()=>'1'},contasClientesInativos:()=>new Set()};
window.Router = {routes:{},register(n,f){this.routes[n]=f}};
window.BaseDados = {mktDe:m=>m,carregar:async()=>({}),cobre:()=>true,chave:(m,i)=>m+':'+i,iniciarTempoReal(){}};
const a = {marketplace:'shopee',external_id:'loja-a',param_to_use:{shopId:'10'},name:'Loja A'};
const b = {marketplace:'shopee',external_id:'loja-b',param_to_use:{shopId:'20'},name:'Loja B'};
window.MarketplaceAPI = {call:async () => ({data:{accounts:portal?[a]:[a,b]}})};
localStorage.setItem('glr_mc_vinculos', JSON.stringify({1:[a],2:[b]}));
localStorage.setItem(portal ? 'glr_vendas_cache' : 'glr_vendas_cache_cliente',
  JSON.stringify({dataFrom:'2026-12-10',dataTo:'2026-12-10',clienteId:'1',pedidos:[]}));
const order = (id, account, day, status='COMPLETED') => ({
  conta_id:account,pedido_id:id,criado_em:day+'T12:00:00-03:00',status_original:status,
  situacao:status==='CANCELLED'?'cancelado':'valido',valor_bruto:150,liquido:120,
  taxas:{liquido:120},itens:[{nome:'Produto teste',preco:150,qtd:1}]
});
window.exactReads = [];
window._sb = {from:table=>{
  if (table!=='glr_pedidos') throw Error(table);
  const f = {start:null,end:null}; const q = {
    select(){return this},eq(k,v){f[k]=v;return this},in(k,v){f[k]=v;return this},
    gte(k,v){f.start=v;return this},lt(k,v){f.end=v;return this},
    order(){return this}, range(){return Promise.resolve({data:[order('DIA-123','10','2026-12-10')]})},
    then(ok, fail){
      exactReads.push({...f});
      const id=f.pedido_id[0].toUpperCase();
      const data=['ANTIGO-999','FORA','ATRASADO','CANCELADO'].includes(id) ? [
        order(id,id==='FORA'?'20':'10',['CANCELADO','FORA'].includes(id)?'2026-12-10':'2026-11-12','CANCELLED'),
        ...(id==='ANTIGO-999'?[order(id,'20','2026-11-12')]:[]),
      ] : [];
      return new Promise(resolve=>setTimeout(()=>resolve(id==='FALHA'?{error:{message:'fixture'}}:{data}),id==='ATRASADO'?350:15)).then(ok,fail);
    }
  }; return q;
}};
</script>
"""
HTML = re.sub(r'<script\b[^>]*>.*?</script>', '', INDEX, flags=re.S).replace(
    '</body>', STUB + ''.join(f'<script src="{p}"></script>' for p in MODULES)
    + '<script>document.getElementById("app").style.visibility="visible";'
      'document.getElementById("glr-loading-inicial").remove();'
      'Router.routes[portal?"meus-pedidos":"vendas"]({aba:"pedidos"},document.getElementById("page-content"));'
      '</script></body>')


def request(route):
    url = urlparse(route.request.url)
    if url.netloc != 'glr.test':
        return route.abort()
    if url.path == '/':
        return route.fulfill(body=HTML, content_type='text/html')
    file = ROOT / url.path.lstrip('/')
    return route.fulfill(path=str(file)) if file.is_file() else route.abort()


with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN'), args=['--no-sandbox'])
    for width, portal in ((1440, False), (390, False), (390, True), (320, True)):
        page = browser.new_page(viewport={'width': width, 'height': 900}, has_touch=width < 600)
        errors = []
        page.on('pageerror', lambda err: errors.append(str(err)))
        page.route('**/*', request)
        page.goto('http://glr.test/' + ('?portal' if portal else ''))
        inp = page.get_by_role('searchbox', name='Buscar pelo ID do pedido')
        status = page.locator('#vendas-busca-estado')
        rows = page.locator('.vd-pedido-row')
        normal = page.locator('.vd-pedido-row[data-id="DIA-123"]')
        expect(normal).to_be_visible()
        before = page.locator('#vendas-kpis').inner_text()

        def search(text):
            inp.fill(text)
            inp.press('Enter')

        search('  #dia-123  ')
        expect(status).to_have_text('1 pedido encontrado.')
        expect(normal).to_be_visible()
        assert page.evaluate('exactReads.length') == 0
        for control in (inp, page.get_by_role('button', name='Buscar', exact=True), page.get_by_role('button', name='Limpar', exact=True)):
            box = control.bounding_box()
            assert box and box['x'] >= 0 and box['x'] + box['width'] <= width + 0.5, box

        search('antigo-999')
        if portal:
            expect(status).to_contain_text('no período selecionados')
            expect(rows).to_have_count(0)
        else:
            expect(status).to_have_text('1 pedido encontrado.')
            expect(rows).to_have_count(1)
            expect(rows.first).to_have_attribute('data-id', 'ANTIGO-999')
            rows.first.locator('.vd-pedido-produto').click()
            expect(page.locator('.vd-pedido-detalhe')).to_be_visible()
        scope = page.evaluate('exactReads.at(-1)')
        assert scope['conta_id'] == ['10'] and scope['marketplace'] == 'shopee'
        assert scope['pedido_id'] == ['antigo-999', 'ANTIGO-999']
        assert bool(scope['start']) == bool(scope['end']) == portal
        assert page.locator('#vendas-kpis').inner_text() == before

        search('CANCELADO')
        expect(status).to_have_text('1 pedido encontrado.')
        expect(rows.first).to_have_attribute('data-id', 'CANCELADO')
        search('FORA')
        expect(status).to_contain_text('Nenhum pedido encontrado')
        expect(rows).to_have_count(0)
        search('FALHA')
        expect(status).to_contain_text('Tente novamente')
        n = page.evaluate('exactReads.length')
        search('https://example.com/')
        expect(status).to_contain_text('sem o link')
        assert page.evaluate('exactReads.length') == n
        search('ATRASADO')
        expect(status).to_have_text('Buscando pedido…')
        page.get_by_role('button', name='Limpar', exact=True).click()
        expect(inp).to_be_focused()
        expect(normal).to_be_visible()
        page.wait_for_function("exactReads.at(-1)?.pedido_id[0] === 'ATRASADO'")
        page.wait_for_timeout(400)
        expect(status).to_have_text('')
        expect(normal).to_be_visible()
        assert not errors, errors
        print(f'Busca por ID, escopo e limpeza: {width}px, {"portal" if portal else "painel"} OK')
        page.close()
    browser.close()
