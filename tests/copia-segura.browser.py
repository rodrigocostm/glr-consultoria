import os
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parent.parent
HTML = r"""
<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width, initial-scale=1"><main></main>
<script>
window.Router={register(n,fn){this[n]=fn}};
window.GLR={async confirmar(t){window.pergunta=t;return true},avisar(t){window.alerta=t}};
window.chamadas=[];window.reservas={};
window._sb={from(t){
  if(t!=='glr_storage')throw Error('tabela errada');
  return {async insert(row){if(reservas[row.chave])return {error:{code:'23505'}};reservas[row.chave]=row.dados;return {};},
   update(row){return {eq(_,k){return {select(){return {async maybeSingle(){if(!reservas[k])return {};reservas[k]=row.dados;return {data:{chave:k}}}}}}}}},
   select(){return {eq(_,k){return {async maybeSingle(){return {data:{dados:reservas[k]}}}}}}}};
}};
window.MarketplaceAPI={listAccounts:async()=>[],async call(a,p){
  chamadas.push(a);
  if(a==='create_item'){
    if(!reservas['glr_copia_envio:atual'])throw Error('sem reserva no servidor');
    if(chamadas.filter(x=>x===a).length===1)return {id:'MLB123456'};
    throw Error('segunda variação recusada');
  }
  if(a==='pause_item'){if(reservas['glr_copia_envio:atual'].ids[0]!=='MLB123456')throw Error('sem ID no servidor');return {};}
  if(a==='get_item')return {id:p.item_id,status:'paused'};
  throw Error('ação inesperada '+a);
}};
</script>
<script src="/js/anuncio-publicar.js"></script>
<script src="/js/copia-anuncios.js"></script>
<script src="/js/pages-copiar-anuncios.js"></script>
<script>
const estado={p:{titulo:'Cadeira de teste',descricao:'Descrição de teste',estoque:'2',condicao:'new',sku:'CADEIRA'},fotos:[{url:'https://mock.invalid/foto.png'}],
 canal:{ml:{cat:{id:'MLB1'},preco:'50',mapaEixo:{0:'COLOR'}}},
 vars:{ativo:true,eixos:[{nome:'Cor',valores:['Azul','Verde']}],linhas:{Azul:{preco:'50',estoque:'1'},Verde:{preco:'50',estoque:'1'}}}};
const base={origem:{mkt:'ml',conta:'22',contaNome:'Origem',itemId:'MLB1'},destino:{mkt:'ml',conta:'33',contaNome:'Destino'},estado};
GLRCopia.gravar({itens:[
 {...base,id:'publicado',status:'publicado',estado:{...estado,p:{...estado.p,titulo:'Resultado não confirmado'}},resultado:{pausado:true,aviso:true,ids:['MLB99']}},
 {...base,id:'atual',status:'rascunho'}
]});
Router['copiar-anuncios']({},document.querySelector('main'));
</script>
"""
def rota(route):
    u=urlparse(route.request.url)
    if u.netloc!='copia.test': return route.abort()
    if u.path=='/': return route.fulfill(body=HTML,content_type='text/html; charset=utf-8')
    if u.path in ['/js/anuncio-publicar.js','/js/copia-anuncios.js','/js/pages-copiar-anuncios.js']:
        return route.fulfill(path=str(ROOT/u.path[1:]))
    return route.abort()

with sync_playwright() as p:
    b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN'),args=['--no-sandbox'])
    for w in (390,1440):
        page=b.new_page(viewport={'width':w,'height':850})
        errors=[]
        page.on('pageerror',lambda e: errors.append(str(e)))
        page.route('**/*',rota)
        page.goto('http://copia.test')
        assert not errors,errors
        page.set_default_timeout(5000)
        page.get_by_role('tab',name='Rascunhos').click()
        expect(page.get_by_text('Confira no destino',exact=True)).to_be_visible()
        expect(page.get_by_text('Criado fora do ar',exact=True)).to_have_count(0)
        page.get_by_role('checkbox',name='Marcar',exact=True).check()
        page.get_by_role('button',name='Publicar selecionados').click()
        expect(page.get_by_text('Conferir antes de reenviar',exact=True)).to_be_visible()
        assert 'podem exibir o anúncio' in page.evaluate('pergunta')
        linha=page.get_by_role('row').filter(has_text='Cadeira de teste')
        expect(linha.get_by_text('IDs confirmados: MLB123456',exact=False)).to_be_visible()
        expect(linha.get_by_role('checkbox')).to_have_count(0)
        expect(linha.get_by_role('button',name='Revisar')).to_have_count(0)
        expect(page.get_by_role('button',name='Publicar selecionados')).to_be_disabled()
        assert page.evaluate('chamadas')==['create_item','pause_item','get_item','create_item']
        assert not errors,errors
        page.close()
        print(f'{w}px: status correto, primeira variante registrada e reenvio bloqueado')
    b.close()
