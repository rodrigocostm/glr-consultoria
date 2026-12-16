"""Verifica o chat real com backend simulado e redução da área visível pelo teclado."""
import os
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
HTML = r'''
<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="/css/styles.css"><link rel="stylesheet" href="/css/painel-ia-tim.css">
<div id="page-title">Dashboard</div>
<button id="entrada" onclick="GLRPainelIA.abrir('chat')">Conversar com Tim</button>
<main id="page-content"></main>
<script>
const Router={routes:{},currentPage:'dashboard',register(p,f){this.routes[p]=f;}};
const GLR={clientes:[],ctx:{cliente:()=>''}};
window.glrMarkdown=t=>String(t||'').split('\n').map(l=>'<p>'+l+'</p>').join('');
const _sb={auth:{getSession:async()=>({data:{session:null}})}};
const vv=new EventTarget();Object.assign(vv,{height:innerHeight,offsetTop:0,scale:1});
Object.defineProperty(window,'visualViewport',{value:vv,configurable:true});
window.keyboard=(altura,topo)=>{vv.height=altura;vv.offsetTop=topo;vv.dispatchEvent(new Event('resize'));};
let ctl;
window.acoesChat=[];
const fetch=(url,opt)=>{
  const req=JSON.parse(opt.body);
  if(req.acao==='executar'){
    acoesChat.push(req);
    return Promise.resolve(new Response(JSON.stringify({ok:true,status:'executada',texto:'Anúncio pausado. Conferi na Shopee: está desativado.'}),{headers:{'Content-Type':'application/json'}}));
  }
  if(!req.stream)return Promise.resolve(new Response(JSON.stringify({conversas:[]}),{headers:{'Content-Type':'application/json'}}));
  const stream=new ReadableStream({start(c){ctl=c;}});
  return Promise.resolve(new Response(stream,{headers:{'Content-Type':'text/event-stream'}}));
};
window.emitChat=(ev,d)=>{ctl.enqueue(new TextEncoder().encode('event: '+ev+'\ndata: '+JSON.stringify(d)+'\n\n'));};
window.readyChat=()=>Boolean(ctl);
Router.register('dashboard',()=>{ Router.currentPage='dashboard'; });
window.addEventListener('hashchange',()=>{
  const dest=location.hash.slice(1)||'dashboard';
  Router.currentPage=dest;
  Router.routes[dest]?.({},document.getElementById('page-content'));
});
window.finishChat=()=>{emitChat('fim',{conversa_id:'1',resposta:'Resposta final',execucoes:[{id:'pausa123',tipo:'shopee_pausa_anuncio',titulo:'Pausar: Puff de teste',linhas:['Loja: Teste (Shopee)','Anúncio: 58206296481'],status:'pendente'}]});ctl.close();};
</script>
<script src="/js/tim-execucao.js"></script><script src="/js/pages-chat.js"></script><script src="/js/painel-ia.js"></script>
'''

def serve(route):
    u=urlparse(route.request.url)
    if u.hostname!='chat.test':
        return route.abort()
    if u.path=='/':
        return route.fulfill(body=HTML,content_type='text/html')
    f=ROOT/u.path.lstrip('/')
    return route.fulfill(path=str(f)) if f.is_file() else route.abort()

with sync_playwright() as p:
    engine = os.environ.get('TEST_BROWSER', 'chromium')
    b=getattr(p, engine).launch(executable_path=os.environ.get('CHROMIUM_BIN') if engine=='chromium' else None,
                              args=['--no-sandbox'] if engine=='chromium' else [])
    for width in (320,390):
        pg=b.new_page(viewport={'width':width,'height':740},has_touch=True,is_mobile=True)
        errs=[]
        pg.on('pageerror',lambda e:errs.append(str(e)))
        pg.route('**/*',serve)
        pg.goto('http://chat.test/')
        pg.evaluate("localStorage.setItem('glr_painel_ia_cheio','1')")
        pg.get_by_role('button',name='Conversar com Tim').click()
        pane=pg.locator('#glr-painel-ia')
        msg=pg.get_by_role('textbox',name='Mensagem')
        expect(msg).to_be_visible()
        expect(pg.get_by_role('button',name='Conversas',exact=True)).to_be_visible()
        expect(pg.get_by_role('button',name='Fechar o painel de IA')).to_be_focused()
        assert msg.evaluate('(e)=>getComputedStyle(e).fontSize')=='16px'
        assert pane.evaluate('(e)=>e.getBoundingClientRect().width')==width
        pg.get_by_role('button',name='Conversas',exact=True).click()
        expect(pg.get_by_role('button',name='Voltar à conversa')).to_be_visible()
        pg.get_by_role('button',name='Voltar à conversa').click()
        expect(pg.get_by_role('button',name='Voltar à conversa')).not_to_be_visible()
        msg.fill('Teste de leitura')
        pg.evaluate('keyboard(440,5)')
        expect(pane).to_have_attribute('aria-modal','true')
        pg.wait_for_function("document.getElementById('glr-painel-ia').getBoundingClientRect().bottom===445")
        send=pg.get_by_role('button',name='Enviar',exact=True)
        box=send.bounding_box()
        assert box and box['y']+box['height']<=445 and box['x']+box['width']<=width
        send.click()
        pg.wait_for_function('readyChat()')
        pg.evaluate("window.initialInput=document.getElementById('ch-in');emitChat('texto',{delta:'Linha para rolar\\n'.repeat(90)});")
        pg.wait_for_function("document.getElementById('ch-msgs').scrollHeight>1000")
        pg.evaluate("document.getElementById('ch-msgs').scrollTop=0;emitChat('texto',{delta:'Trecho novo'});")
        expect(pg.get_by_text('Trecho novo',exact=True)).to_be_visible()
        assert pg.evaluate("initialInput===document.getElementById('ch-in') && document.getElementById('ch-msgs').scrollTop<50")
        pg.evaluate('finishChat()')
        expect(pg.get_by_text('Resposta final',exact=True)).to_be_visible()
        confirm = pg.get_by_role('button',name='Confirmar e executar')
        expect(confirm).to_be_visible()
        assert pg.evaluate('acoesChat.length') == 0
        confirm.click()
        expect(pg.get_by_text('Pausado',exact=True)).to_be_visible()
        expect(pg.get_by_text('Anúncio pausado. Conferi na Shopee: está desativado.')).to_be_visible()
        assert pg.evaluate('acoesChat') == [{'acao':'executar','execucao_id':'pausa123'}]
        pg.get_by_role('button',name='Fechar o painel de IA').click()
        expect(pg.get_by_role('button',name='Conversar com Tim')).to_be_focused()
        pg.evaluate("location.hash='vendas'")
        pg.wait_for_function("Router.currentPage==='vendas'")
        expect(pane).not_to_be_visible()
        pg.evaluate("location.hash='chat'")
        pg.wait_for_function("Router.currentPage==='dashboard' && location.hash==='#dashboard'")
        expect(pane).to_be_visible()
        pg.evaluate("location.hash='financeiro'")
        pg.wait_for_function("Router.currentPage==='financeiro'")
        expect(pane).not_to_be_visible()
        assert not errs,errs
        print(f'{engine} {width}px: tela cheia, teclado, histórico, streaming e foco OK')
        pg.close()
    pg=b.new_page(viewport={'width':1440,'height':900})
    pg.route('**/*',serve)
    pg.goto('http://chat.test/')
    pg.get_by_role('button',name='Conversar com Tim').click()
    expect(pg.get_by_role('textbox',name='Mensagem')).to_be_visible()
    expect(pg.locator('#ch-historico')).to_be_visible()
    expect(pg.get_by_role('button',name='Conversas',exact=True)).not_to_be_visible()
    assert pg.locator('#glr-painel-ia').evaluate('(e)=>e.getBoundingClientRect().width')==1440
    pg.evaluate("document.body.classList.add('light')")
    assert pg.locator('#glr-painel-ia').evaluate("(e)=>getComputedStyle(e).backgroundColor")=='rgb(255, 255, 255)'
    pg.evaluate("document.body.classList.remove('light')")
    assert pg.locator('#glr-painel-ia').evaluate("(e)=>getComputedStyle(e).backgroundColor")=='rgb(28, 29, 33)'
    print(f'{engine} 1440px: histórico à esquerda, chat amplo e temas claro/escuro OK')
    b.close()
