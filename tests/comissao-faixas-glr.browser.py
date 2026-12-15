import os
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parent.parent
HTML = r'''
<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><main id="page-content"></main>
<script>window.Router={currentPage:'gestores',register(n,f){this[n]=f}};</script>
<script src="/js/data.js"></script>
<script src="/js/metas-mes.js"></script>
<script>
GLR.clientes=[
  {id:1,nome:'Cliente D',gestorId:1,comissao:{modelo:'fixo',fixo:1000}},
  {id:2,nome:'Cliente C',gestorId:1,comissao:{modelo:'fixo',fixo:2500}},
  {id:3,nome:'Cliente B',gestorId:2,comissao:{modelo:'fixo',fixo:4000}},
  {id:4,nome:'Cliente A',comissao:{modelo:'fixo',fixo:4000.01}},
  {id:5,nome:'Cliente sem base',gestorId:1,valorPorVenda:1},
  {id:6,nome:'Cliente fora dos totais',gestorId:1,incluirNosTotais:false,comissao:{modelo:'fixo',fixo:9000}},
  {id:7,nome:'Cliente ticket',gestorId:2,comissao:{modelo:'ticket',faixas:[{acima:0,valor:800},{acima:100,valor:900}]}},
];
GLR.gestores=[{id:1,nome:'Gestora Ana'},{id:2,nome:'Gestor Beto'}];
localStorage.setItem('glr_mc_vinculos', JSON.stringify({7:[{marketplace:'shopee',external_id:'10'}]}));
const pedidos=[{criado_em:'2026-12-10T14:00:00Z',valor_bruto:120}];
const _sb={from(t){if(t!=='glr_pedidos')throw Error(t);return{select(){return this},eq(){return this},gte(){return this},lt(){return this},order(){return this},range(){return Promise.resolve({data:pedidos})}}}};
window.BaseDados={carregar:async()=>({'shopee:10':{resumoEm:'2026-12-15T13:30:00Z'}}),mktDe:x=>x,chave:(m,i)=>m+':'+i,cobre:(v)=>!!v,cobreAds:()=>false,
  somar:(i,de,ate)=>({faturamento:120,unidades:1,pedidos:1}),iniciarTempoReal(){}};
window.print=()=>{ window.imprimiu = true; };
</script>
<script src="/js/comissao-faixas-glr.js"></script>
<script src="/js/pages-gestores.js"></script>
<script src="/js/pages-clientes.js"></script>
<script>Router.gestores({},document.querySelector('main'));</script>
'''
paths={'js/data.js','js/metas-mes.js','js/comissao-faixas-glr.js','js/pages-gestores.js','js/pages-clientes.js'}
def rota(route):
    u=urlparse(route.request.url)
    if u.netloc != 'comissao.test': return route.abort()
    if u.path == '/': return route.fulfill(body=HTML,content_type='text/html; charset=utf-8')
    if u.path[1:] in paths: return route.fulfill(path=str(ROOT/u.path[1:]))
    return route.abort()

with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN'),args=['--no-sandbox'])
    for w in (390,1440):
        page=browser.new_page(viewport={'width':w,'height':850},timezone_id='America/Sao_Paulo')
        page.clock.set_fixed_time(datetime(2026,12,15,14,tzinfo=timezone.utc))
        page.set_default_timeout(5000)
        errors=[]
        page.on('pageerror',lambda e: errors.append(str(e)))
        page.route('**/*',rota)
        page.goto('http://comissao.test')
        assert not errors,errors
        expect(page.get_by_role('heading',name='Comissões da carteira GLR')).to_be_visible()
        page.locator('.gcom-detalhes summary').click()
        tabela=page.locator('.gcom-detalhes')
        for f in 'ABCD':
            expect(tabela.get_by_role('row').filter(has_text='Cliente '+f)).to_contain_text('Faixa '+f)
        expect(tabela.get_by_role('row').filter(has_text='Cliente ticket')).to_contain_text('Faixa C')
        expect(tabela.get_by_role('row').filter(has_text='Cliente sem base')).to_contain_text('Sem base')
        expect(tabela.get_by_text('Cliente fora dos totais')).to_have_count(0)
        faixa_a=page.locator('.gcom-painel:not(#gest-nota) [data-faixa=A]')
        expect(faixa_a).to_contain_text('1 cliente')
        expect(faixa_a).to_contain_text('4.000,01')
        expect(faixa_a).to_contain_text('da comissão total apurada da GLR')
        peso=faixa_a.locator('small').inner_text()
        page.locator('#gest-com-filtro').select_option('A')
        expect(faixa_a.locator('small')).to_have_text(peso)
        expect(tabela.get_by_role('row')).to_have_count(2)
        page.get_by_role('button',name='Gestora Ana ·',exact=False).click()
        nota=page.locator('#gest-nota')
        expect(nota).to_contain_text('3.500,00')
        expect(nota).to_contain_text('Total parcial')
        expect(nota.locator('[data-faixa=C]')).to_contain_text('71,43% da comissão apurada do gestor')
        expect(nota.locator('[data-faixa=C]')).to_contain_text('1 cliente')
        expect(nota.get_by_text('Cliente B',exact=True)).to_have_count(0)
        expect(nota).to_contain_text('Dezembro de 2026')
        nota.get_by_role('button',name='Imprimir / salvar PDF').click()
        assert page.evaluate('window.imprimiu')
        page.emulate_media(media='print')
        expect(nota).to_be_visible()
        expect(page.get_by_role('heading',name='Comissões da carteira GLR')).not_to_be_visible()
        page.emulate_media(media='screen')
        page.locator('#gest-mes').select_option('2026-11')
        expect(nota).to_contain_text('Novembro de 2026')
        page.evaluate("window._portalConfig = {}; Router.gestores({}, document.querySelector('main'))")
        expect(page.get_by_text('Área exclusiva da equipe GLR.')).to_be_visible()
        expect(nota).to_have_count(0)
        assert not errors,errors
        print(f'{w}px: faixas, ticket, filtro, demonstrativo isolado, troca de mês e proteção do portal')
        page.close()
    browser.close()
