"""Chromium: navegação e edição na tela Produtos; apenas contas e anúncios fictícios."""
import os
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parent.parent
HTML = r"""
<meta charset="utf-8"><button id="fora">Fora da tabela</button><main></main>
<script>
const main = document.querySelector('main');
const sessao = (clienteId, contaIds) => ({clienteId, contaIds});
window._portalConfig = sessao('a',['101','202']);
window.Router = {register(n,f){this[n]=f}};
window.GLR = {ctx:{},clientes:[],avisar(t){window.aviso=t}};
window._sb = {rpc:async()=>({data:[],error:null})};
window._portalSincronizarCustos = async()=>{};
window.contar = {contas:0,lista:0,detalhes:0,ml:0,custos:0,gravacoes:0};
window.saltar = 0;
const agora = Date.now;
Date.now = () => agora() + window.saltar;
const nomes = {'101':'Rack inicial', '303':'Mesa cliente B', '404':'Estante cliente C'};
let esperarDetalhes = false, falharShopee = false;
const liberar = [];
window.seguir = () => { esperarDetalhes = false; for (const f of liberar.splice(0)) f(); };
window.adaptar = (nome, segurar, falha=false) => { nomes['101']=nome; esperarDetalhes=segurar; falharShopee=falha; };
const shop = id => ({marketplace:'shopee',external_id:id,param_to_use:{shopId:id},nickname:'Shopee '+id});
window.MarketplaceAPI = {
 async listAccounts(){
  contar.contas++;
  return [shop('101'), {marketplace:'meli',external_id:'202',param_to_use:{meliUserId:'202'}}, shop('303'), shop('404')];
 },
 async call(acao,p){
  switch(acao) {
   case 'glr_portal_produtos': contar.custos++; return {produtos:[]};
   case 'glr_portal_ncm': return {ncm:{}};
   case 'shopee_list_items': contar.lista++; return falharShopee && p.shopId==='101' ? {} : {response:{item:[{item_id:1}]}};
   case 'shopee_get_items_batch': {
    contar.detalhes++;
    if(esperarDetalhes && p.shopId==='101') await new Promise(r=>liberar.push(r));
    return {response:{item_list:[{item_id:1,item_name:nomes[p.shopId],item_sku:p.shopId}]}};
   }
   case 'list_items': contar.ml++; return {results:[{id:'MLB9',title:'Mesa Mercado Livre',seller_custom_field:'202'}]};
   case 'glr_portal_salvar_custo': contar.gravacoes++; return {ok:true,chaves:{'pv:a:shopee:101:1':p.itens[0].valor}};
   default: throw Error('Ação não simulada: '+acao);
  }
 }
};
window.abrir = () => Router.produtos({},main);
window.sair = () => {main.innerHTML='<h1>Painel de teste</h1>'};
window.login = (id,contas) => { _portalConfig = sessao(id,contas); abrir(); };
</script>
<script src="/js/pages-produtos.js"></script>
<script>adaptar('Rack inicial',true);abrir()</script>
"""

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN'), args=['--no-sandbox'])
    for largura in (390, 1440):
        page = browser.new_page(viewport={'width': largura, 'height': 820})
        erros = []
        page.on('pageerror', lambda e: erros.append(str(e)))

        def route(r):
            u = urlparse(r.request.url)
            if u.netloc != 'produtos.test':
                return r.abort()
            if u.path == '/':
                return r.fulfill(body=HTML, content_type='text/html; charset=utf-8')
            if u.path == '/js/pages-produtos.js':
                return r.fulfill(path=str(ROOT / 'js/pages-produtos.js'), content_type='application/javascript')
            return r.abort()

        page.route('**/*', route)
        page.goto('http://produtos.test')
        page.wait_for_function('contar.detalhes === 1')
        expect(page.get_by_text('Carregando anúncios…', exact=True)).to_be_visible()
        page.evaluate('sair(); abrir();')
        assert page.evaluate('[contar.contas,contar.lista,contar.detalhes]') == [1,1,1]
        page.evaluate('seguir()')
        expect(page.get_by_text('Rack inicial', exact=True)).to_be_visible()
        expect(page.get_by_text('Mesa Mercado Livre', exact=True)).to_be_visible()
        assert page.evaluate('[contar.contas,contar.lista,contar.detalhes,contar.ml]') == [1,1,1,1]

        # Quente: linhas e lojas aparecem no primeiro desenho, sem comunicação com marketplaces.
        imediato = page.evaluate("sair(); abrir(); document.querySelector('#pr-root').textContent")
        assert 'Rack inicial' in imediato and 'Mesa Mercado Livre' in imediato
        assert 'Carregando anúncios' not in imediato and 'Estante cliente C' not in imediato
        expect(page.get_by_role('combobox')).to_contain_text('Todas as contas')
        assert page.evaluate('[contar.contas,contar.lista,contar.detalhes,contar.ml]') == [1,1,1,1]
        assert page.evaluate("Object.keys(localStorage).filter(k=>k.startsWith('glr_prod_anuncios_'))") == []

        # Expirado: continua visível; uma atualização nova não toma o foco nem perde o rascunho.
        page.evaluate("saltar=31*60000; adaptar('Rack atualizado', true); sair(); abrir();")
        expect(page.get_by_text('Rack inicial', exact=True)).to_be_visible()
        expect(page.get_by_text('Atualizando em segundo plano…', exact=False)).to_be_visible()
        page.wait_for_function('contar.detalhes === 2')
        row = page.locator('tr').filter(has_text='Rack inicial')
        custo = row.get_by_role('textbox', name='Preço de custo')
        custo.fill('45,60')
        page.evaluate('seguir()')
        page.wait_for_function('contar.ml === 2')
        expect(custo).to_be_focused()
        expect(custo).to_have_value('45,60')
        assert page.evaluate('contar.gravacoes') == 0
        page.locator('#fora').click()
        row = page.locator('tr').filter(has_text='Rack atualizado')
        expect(row.get_by_role('textbox', name='Preço de custo')).to_have_value('45,60')
        row.get_by_role('button', name='Confirmar custo').click()
        page.wait_for_function('contar.gravacoes === 1')

        # Um erro em uma loja não apaga o catálogo válido; só a loja com erro volta a ser lida.
        page.evaluate("adaptar('Rack atualizado', false, true)")
        page.get_by_role('link', name='atualizar anúncios').click()
        expect(page.get_by_role('alert')).to_contain_text('Mostrando a última lista disponível')
        expect(row).to_be_visible()
        page.evaluate("saltar+=3*60000; adaptar('Rack após recuperação', false); sair(); abrir();")
        expect(page.get_by_text('Rack após recuperação', exact=True)).to_be_visible()
        assert page.evaluate('contar.ml') == 3, 'a outra loja não precisava ser relida'

        # Outra sessão jamais reutiliza o catálogo anterior e a resposta antiga não toma a tela nova.
        page.evaluate("adaptar('Resposta atrasada A', true)")
        page.get_by_role('link', name='atualizar anúncios').click()
        page.wait_for_function('contar.detalhes === 4')
        imediata_b = page.evaluate("login('b',['303']); document.querySelector('#pr-root').textContent")
        assert 'Rack' not in imediata_b
        expect(page.get_by_text('Mesa cliente B', exact=True)).to_be_visible()
        page.evaluate('seguir()')
        expect(page.get_by_text('Resposta atrasada A', exact=True)).to_have_count(0)
        page.evaluate("login('c',['404']);")
        expect(page.get_by_text('Estante cliente C', exact=True)).to_be_visible()
        expect(page.get_by_text('Mesa cliente B', exact=True)).to_have_count(0)
        # Mesmo cliente/loja após reconectar: a nova configuração não herda o cache da sessão anterior.
        page.evaluate("adaptar('Rack novo login', true); login('a',['101','202']);")
        expect(page.get_by_text('Resposta atrasada A', exact=True)).to_have_count(0)
        page.evaluate('seguir()')
        expect(page.get_by_text('Rack novo login', exact=True)).to_be_visible()
        assert not erros, erros
        page.close()
        print(f'{largura}px: reabre sem reler, atualiza em fundo, conserva edição, isola sessões')
    browser.close()
