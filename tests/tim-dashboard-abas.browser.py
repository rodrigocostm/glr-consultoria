"""Run with CHROMIUM_BIN; the real UI uses fixture-only reads and writes here."""
import os
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
HTML = '''
<!doctype html><meta charset="utf-8"><meta name=viewport content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="/css/tim-central.css">
<link rel="stylesheet" href="/css/tim-palco.css">
<div id="page-title"></div><button class="nav-item" data-page="gestor-ia"
  onclick="Router.navigate('gestor-ia')">Gestor de IA</button>
<main id="page-content"></main>
<script src="/js/router.js"></script><script src="/js/tim-revisao.js"></script><script src="/js/pages-oraculo.js"></script>
<script src="/js/pages-gestor-ia.js"></script>
<script>
const modo=new URLSearchParams(location.search).get('modo');
window._glrAcessoPronto=true;
window._glrEmailEquipe=modo==='gestor'?'gestor@example.test':'admin@example.test';
window._portalConfig=modo==='portal'?{clienteId:22}:null;
window.PORTAL_ROTAS=['meus-pedidos'];
window.foco=modo==='outro'?'22':['zion','incerta'].includes(modo)?'11':'';
window.GLR={ctx:{cliente:()=>foco},clientes:[{id:11,gestorId:2,nome:'Zion'},{id:22,gestorId:1,nome:'Outro'}],
  gestores:[{id:1,email:'gestor@example.test',nome:'Gestor'}],tarefas:[],clienteInativo:()=>false};
window.chamadas=[];

window.glrApiFetch=async (url,options={})=>{
  chamadas.push([url,options.method||'GET']);
  const confirmacao={estado:'confirmado',campo:'orcamento',observado:61.42,em:'2026-12-16T12:00:00Z'};
  const data=url.includes('conferir')?{confirmacao}:options.method==='POST'?
    {ok:true,resultado:modo==='zion'?{conta_id:'1784778033',campanhas:19,decisoes:1,
      recibo_corte:{estado:'confirmado',campanha:'Campanha teste',de:72.25,para:61.42}}:
      modo==='incerta'?{conta_id:'1784778033',campanhas:19,decisoes:0,recibo_corte:{estado:'incerto'}}:
      {decisoes:0}}:{ok:true,modo:'corte_limitado',preco_promocao:{piso:8}};
  return {ok:true,json:async()=>data};
};
window._sb={from:table=>{
  let comprovantes=false;
  const handle={select(s){comprovantes=s.includes('confirmacao');return this;},eq(){return this;},
    in(){return this;},like(){return this;},order(){return this;},limit(){return this;},
    maybeSingle(){return Promise.resolve({data:null});},then(ok){
      return Promise.resolve({data:comprovantes?[{id:'simulado',titulo:'Ajuste teste',
        criado_em:'2026-12-16T12:00:00Z',budget_de:72.25,budget_para:61.42}]:[]}).then(ok);
    }};
  return handle;
}};
Router.register('dashboard',(_,el)=>{const a=document.createElement('section');a.id='dash-oraculo';
  const i=document.createElement('section');i.id='dash-indicadores';i.textContent='Faturamento detalhado';
  el.replaceChildren(a,i);window.GLROraculo.montar(a,{foco,clientes:1,tarefas:[],faturado:20000,projecao:45000});});
Router.register('meus-pedidos',(_,el)=>el.textContent='Pedidos do portal');
Router.register('chat', (_,el)=>el.innerHTML='<textarea aria-label="Mensagem"></textarea>');
Router.register('adviser', (_,el)=>el.textContent='Área do Adviser');
Router.register('vendas', (_,el)=>el.textContent='Página de vendas');
</script>
<script src="/js/painel-ia.js"></script>
<script>Router.init();</script>
'''

def serve(route):
    parsed=urlparse(route.request.url)
    if parsed.netloc!='tim.test':
        return route.abort()
    if parsed.path=='/':
        return route.fulfill(body=HTML,content_type='text/html')
    f=ROOT/parsed.path.lstrip('/')
    return route.fulfill(path=str(f)) if f.is_file() else route.abort()

def page_for(browser, width, suffix):
    page=browser.new_page(viewport={'width':width,'height':900})
    page.route('**/*',serve)
    page.goto('http://tim.test/'+suffix)
    return page

with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN'),args=['--no-sandbox'])
    for width in (1440,390):
        page=page_for(browser,width,'#dashboard')
        expect(page.get_by_role('tab',name='Conversa')).to_have_attribute('aria-selected','true')
        expect(page.get_by_text('Faturamento detalhado')).not_to_be_visible()
        expect(page.locator('#dash-oraculo textarea')).to_have_count(0)
        expect(page.get_by_role('button',name='Conversar com Tim',exact=True)).to_have_count(1)
        if width < 670:
            expect(page.get_by_role('heading',name='Frentes do Tim')).not_to_be_visible()
            expect(page.get_by_role('button',name='Conversar com Tim',exact=True)).to_be_in_viewport()
        expect(page.get_by_text('Fila da equipe')).to_have_count(0)
        page.get_by_role('tab',name='Indicadores').click()
        expect(page.get_by_text('Faturamento detalhado')).to_be_visible()
        expect(page.get_by_role('button',name='Conversar com Tim',exact=True)).not_to_be_visible()
        assert page.url.endswith('#dashboard?tim=indicadores')
        page.reload()
        expect(page.get_by_role('tab',name='Indicadores')).to_have_attribute('aria-selected','true')
        page.get_by_role('tab',name='Conversa').click()
        expect(page.get_by_text('Faturamento detalhado')).not_to_be_visible()
        page.get_by_role('button',name='Conversar com Tim',exact=True).click()
        expect(page.get_by_role('textbox',name='Mensagem')).to_be_visible()
        expect(page.get_by_role('textbox',name='Mensagem')).to_have_count(1)
        page.evaluate("Router.navigate('vendas')")
        expect(page.get_by_text('Página de vendas')).to_be_visible()
        expect(page.get_by_role('textbox',name='Mensagem')).not_to_be_visible()
        page.evaluate("Router.navigate('adviser')")
        expect(page.get_by_text('Área do Adviser')).to_be_visible()
        assert page.url.endswith('#dashboard')
        page.get_by_role('button',name='Fechar o painel de IA').click()
        assert page.evaluate('chamadas.length')==0
        page.get_by_role('button',name='Gestor de IA').click()
        expect(page.get_by_role('tab',name='Execução')).to_have_attribute('aria-selected','true')
        assert page.url.endswith('#dashboard?tim=execucao')
        rodar=page.get_by_role('button',name='Rodar agora · Zion Shopee')
        expect(rodar).to_be_enabled()
        assert page.evaluate('chamadas.filter(x=>x[1]=== "POST").length')==0
        page.once('dialog',lambda d:d.dismiss())
        rodar.click()
        assert page.evaluate('chamadas.filter(x=>x[1]=== "POST").length')==0
        page.once('dialog',lambda d:d.accept())
        rodar.click()
        page.wait_for_function('chamadas.filter(x=>x[1]=== "POST").length===1')
        expect(rodar).to_be_enabled()
        page.get_by_role('tab',name='Resultados').click()
        expect(page.get_by_text('Registro sem confirmação da Shopee')).to_be_visible()
        expect(rodar).not_to_be_visible()
        page.get_by_role('button',name='Conferir agora na Shopee').click()
        expect(page.get_by_text('Confirmada na Shopee',exact=True)).to_be_visible()
        page.get_by_role('tab',name='Resultados').press('Home')
        expect(page.get_by_role('tab',name='Conversa')).to_be_focused()
        expect(page.get_by_role('tab',name='Conversa')).to_have_attribute('aria-selected','true')
        page.close()
        for modo in ('zion','incerta'):
            page=page_for(browser,width,f'?modo={modo}#dashboard')
            revisar=page.get_by_role('button',name='Revisar Ads da Zion')
            expect(revisar).to_be_visible()
            expect(page.get_by_text('cortes automáticos limitados ativos',exact=False)).to_be_visible()
            assert page.evaluate('chamadas.filter(x=>x[1]==="POST").length')==0
            revisar.click()
            confirmar=page.get_by_role('button',name='Confirmar revisão da Zion')
            expect(confirmar).to_be_visible()
            page.get_by_role('button',name='Cancelar',exact=True).click()
            assert page.evaluate('chamadas.filter(x=>x[1]==="POST").length')==0
            revisar.click()
            confirmar.click()
            if modo=='zion':
                expect(page.get_by_text('Shopee confirmou o corte',exact=False)).to_be_visible()
                expect(page.get_by_text('impacto no lucro ainda não foi medido',exact=False)).to_be_visible()
            else:
                expect(page.get_by_text('não foi confirmado',exact=False)).to_be_visible()
                expect(page.get_by_role('button',name='Preparar nova revisão')).to_have_count(0)
            assert page.evaluate('chamadas.filter(x=>x[1]==="POST").length')==1
            expect(page.get_by_role('tab',name='Conversa')).to_have_attribute('aria-selected','true')
            page.close()
        for suffix in ('?modo=outro#dashboard?tim=execucao','?modo=gestor#gestor-ia'):
            page=page_for(browser,width,suffix)
            expect(page.get_by_role('tab',name='Execução')).to_have_attribute('aria-selected','true')
            expect(page.get_by_role('button',name='Rodar agora · Zion Shopee')).to_have_count(0)
            assert page.evaluate('chamadas.length')==0
            page.close()
        page=page_for(browser,width,'?modo=portal#gestor-ia')
        expect(page.get_by_text('Pedidos do portal')).to_be_visible()
        expect(page.get_by_role('tab',name='Execução')).to_have_count(0)
        expect(page.locator('#glr-painel-ia')).to_have_count(0)
        assert page.evaluate('chamadas.length')==0
        page.close()
        print(f'Tim: abas, atalho, execução simulada, confirmação e escopo: {width}px OK')
    browser.close()
