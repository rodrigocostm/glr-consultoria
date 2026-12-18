from playwright.sync_api import sync_playwright,expect
from pathlib import Path
from urllib.parse import urlparse
import os
BASE=Path(__file__).resolve().parent.parent
HTML=r'''
<meta charset="utf-8"><meta name=viewport content="width=device-width, initial-scale=1">
<style>:root{--text-primary:#111827;--bg-card:#fff;--green:#16a34a;--red:#dc2626;--yellow:#a16207}</style><button id="nav-fin-socios" style="display:none">Contas a Pagar e Receber</button><main></main>
<script>
window.Router={currentPage:'financeiro-socios',register(n,f){this[n]=f}};
window.lancamentos=[];window.acessos=0;
let aberto=false;
const SUPABASE_URL='https://test.invalid',SUPABASE_KEY='test';
window.supabase={createClient(_url,_key,ops){
 if(ops.global.headers['x-glr-fin-unlock']!=='token-teste')throw Error('Token não enviado');
 return {rpc:async()=>({data:aberto}),from:t=>_sb.from(t)};
}};
window.autorizado=location.search.includes('socio');
window._portalConfig=location.search.includes('portal')?{}:null;
const _sb={
 auth:{onAuthStateChange(f){return {data:{subscription:{unsubscribe(){}}}}}},async rpc(n,a){
  if(n!=='glr_fin_socios_desbloquear')throw Error(n);
  if(!autorizado||a.p_pin!=='1234')return {data:{erro:'incorreto'}};
  aberto=true;return {data:{token:'token-teste'}};
 },from(t){
 if(t==='glr_fin_socios_acesso')return {select(){return this},limit(){return this},async maybeSingle(){return {data:autorizado?{user_id:'socio'}:null}}};
 if(t!=='glr_fin_socios_lancamentos'||!aberto)throw Error(t);
 acessos++;
 const q={select(){return this},order(){return this},eq(){return this},range(){return Promise.resolve({data:lancamentos})},
 insert(x){lancamentos.push({...x,atualizado_em:'2026-12-10T00:00:00Z'});return this},async maybeSingle(){return {data:{id:lancamentos[0].id}}}};
 return q;
}};
</script><script src="/js/financeiro-socios.js"></script>
<script>Router['financeiro-socios']({},document.querySelector('main'));</script>
'''
def rota(r):
    u=urlparse(r.request.url)
    if u.path=='/':return r.fulfill(body=HTML,content_type='text/html; charset=utf-8')
    if u.path=='/js/financeiro-socios.js':return r.fulfill(path=str(BASE/u.path[1:]))
    return r.abort()
with sync_playwright() as p:
    b=p.chromium.launch(executable_path=os.environ.get("CHROMIUM_BIN"),args=['--no-sandbox'])
    for w in (390,1440):
        page=b.new_page(viewport={'width':w,'height':850});errors=[]
        page.on('pageerror',lambda e:errors.append(str(e)))
        page.route("**/*",rota)
        for modo in ('equipe','portal'):
            page.goto('http://socios.localhost/?'+modo)
            expect(page.get_by_text('Acesso restrito.',exact=True)).to_be_visible()
            expect(page.locator('#nav-fin-socios')).not_to_be_visible()
            assert page.evaluate('acessos')==0
        page.goto('http://socios.localhost/?socio')
        expect(page.get_by_role('heading',name='Contas a Pagar e Receber')).to_be_visible()
        assert page.evaluate('acessos')==0
        page.get_by_label('PIN').fill('1111')
        page.get_by_role('button',name='Desbloquear').click()
        expect(page.get_by_text('PIN incorreto.')).to_be_visible()
        assert page.evaluate('acessos')==0
        page.get_by_label('PIN').fill('1234')
        page.get_by_role('button',name='Desbloquear').click()
        expect(page.locator('#nav-fin-socios')).to_be_visible()
        page.get_by_role('button',name='Novo lançamento').click()
        page.get_by_label('Data (opcional)').fill('')
        page.get_by_label('Plano de contas').fill('Contrato teste')
        page.get_by_label('Descrição').fill('<b>Dados fictícios</b>')
        page.get_by_label('Valor (R$)').fill('1.250,50')
        page.locator('select[name=situacao]').select_option('realizado')
        page.get_by_role('button',name='Confirmar lançamento').click()
        expect(page.get_by_role('row').filter(has_text='Contrato teste')).to_contain_text('1.250,50')
        expect(page.get_by_role('row').filter(has_text='Contrato teste')).to_contain_text('Sem dia')
        assert page.evaluate("lancamentos[0].data === null && /-01$/.test(lancamentos[0].competencia)")
        expect(page.get_by_role('row').filter(has_text='Contrato teste')).to_contain_text('<b>Dados fictícios</b>')
        expect(page.locator('.fs-kpi').filter(has_text='Resultado do mês')).to_contain_text('1.250,50')
        entrada=page.get_by_role('row').filter(has_text='Contrato teste')
        expect(entrada.locator('.fs-selo.fs-verde')).to_have_text(['Entrada','Recebido'])
        page.get_by_role('button',name='Novo lançamento').click()
        page.locator('select[name=tipo]').select_option('saida')
        page.get_by_label('Plano de contas').fill('Despesa teste')
        page.get_by_label('Valor (R$)').fill('100,00')
        page.locator('select[name=situacao]').select_option('realizado')
        page.get_by_role('button',name='Confirmar lançamento').click()
        saida=page.get_by_role('row').filter(has_text='Despesa teste')
        expect(saida.locator('.fs-selo.fs-vermelho')).to_have_text(['Saída','Pago'])
        assert entrada.locator('.fs-selo').first.evaluate('e=>getComputedStyle(e).color') != saida.locator('.fs-selo').first.evaluate('e=>getComputedStyle(e).color')
        page.locator('[data-fs-situacao]').select_option('pago')
        expect(page.get_by_role('row').filter(has_text='Despesa teste')).to_be_visible()
        expect(page.get_by_role('row').filter(has_text='Contrato teste')).to_have_count(0)
        page.get_by_role('button',name='Limpar filtros').click()
        expect(page.get_by_role('row').filter(has_text='Contrato teste')).to_be_visible()
        page.locator('[data-fs-kpi=receber]').click()
        expect(page.get_by_text('Sem lançamentos neste recorte.')).to_be_visible()
        page.locator('[data-fs-kpi=receber]').click()
        page.reload()
        expect(page.get_by_label('PIN')).to_be_visible()
        assert page.evaluate('acessos')==0
        assert not errors,errors
        print(f'{w}px: acesso restrito; lançamento e total conferidos com dados fictícios')
        page.close()
    b.close()
