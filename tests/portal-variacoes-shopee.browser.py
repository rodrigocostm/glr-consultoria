"""Valida a tela Produtos em Chromium com um anúncio e duas variações fictícias."""
import os
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright, expect

ROOT=Path(__file__).resolve().parent.parent
HTML=r"""
<meta charset="utf-8"><main id="page-content"></main>
<script>
window._portalConfig={clienteId:'p1',contaIds:['101']};
window.Router={register(n,f){this[n]=f}};
window.GLR={ctx:{},clientes:[],avisar(t){window.aviso=t}};
window._sb={rpc:async()=>({data:[],error:null})};
window._portalSincronizarCustos=async()=>{};
window.alert=()=>{throw Error('Not expected')};
window.tentativas=0;window.escritas=[];
window.MarketplaceAPI={
 listAccounts:async()=>[{marketplace:'shopee',nickname:'Loja de teste',external_id:'101',param_to_use:{shopId:101}}],
 async call(acao,p){
  if(acao==='glr_portal_produtos')return{produtos:[]};
  if(acao==='glr_portal_ncm')return{ncm:{}};
  if(acao==='shopee_list_items')return{response:{item:[{item_id:23800000001}]}};
  if(acao==='shopee_get_items_batch')return{response:{item_list:[{item_id:23800000001,item_name:'Aparador de teste',has_model:true}]}};
  if(acao==='shopee_get_models'){
   if(p.shopId!=='101'||p.item_id!==23800000001)throw Error('Conta/anúncio incorretos');
   if(++window.tentativas===1)throw Error('Consulta temporariamente indisponível');
   return{data:{response:{model:[{model_id:'41',model_name:'Off White',model_sku:'SKU41'},{model_id:'42',model_name:'Preto',model_sku:'SKU42'}]}}};
  }
  if(acao==='glr_portal_salvar_custo'){
   escritas.push(p);
   return{ok:true,chaves:{'pv:p1:shopee:101:23800000001#41':p.itens[0].valor}};
  }
  throw Error('Ação não simulada: '+acao);
 }
}
</script>
<script src="/js/pages-produtos.js"></script>
<script>Router.produtos({},document.querySelector('main'))</script>
"""
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN'),args=['--no-sandbox'])
    for w in (390,1440):
        page=browser.new_page(viewport={'width':w,'height':820})
        errors=[]
        page.on('pageerror',lambda e: errors.append(str(e)))
        def req(r):
            u=urlparse(r.request.url)
            if u.netloc!='portal.test':return r.abort()
            if u.path=='/':return r.fulfill(body=HTML,content_type='text/html; charset=utf-8')
            if u.path=='/js/pages-produtos.js':
                return r.fulfill(path=str(ROOT/u.path.lstrip('/')),content_type='application/javascript; charset=utf-8')
            return r.abort()
        page.route('**/*',req)
        page.goto('http://portal.test')
        page.get_by_role('button',name='ver variações').click()
        retry=page.get_by_role('button',name='Tentar novamente',exact=True)
        expect(retry).to_be_visible()
        retry.click()
        expect(page.get_by_text('Off White',exact=False)).to_be_visible()
        expect(page.get_by_text('Preto',exact=False)).to_be_visible()
        linha=page.locator('tr.pr-var').filter(has_text='Off White')
        linha.locator('input').fill('15,20')
        assert page.evaluate('escritas.length')==0
        linha.get_by_role('button',name='Confirmar custo').click()
        page.wait_for_function("aviso==='Custo da variação salvo.'")
        assert page.evaluate('escritas')==[{'shopId':'101','itens':[{'id':'23800000001','valor':15.2,'variacaoId':'41'}]}]
        expect(page.locator('tr.pr-var').filter(has_text='Off White').locator('input')).to_have_value('15,20')
        assert not errors,errors
        page.close()
        print(f'{w}px: abre variações, repete a leitura e confirma só o custo da variação escolhida')
    browser.close()
