"""Smoke test no Chromium: CHROMIUM_BIN=/path python tests/portal-faturamento-mes.browser.py.
Todas as lojas, datas e respostas são sintéticas; nenhum envio real."""
import os
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright, expect

ROOT=Path(__file__).resolve().parent.parent
MODULES=['portal-periodo','status-pedido','product-cost-resolver','margem-lucro','pages-vendas','pages-portal-admin']
STUB=r"""
<script>
window.cfg={id:'demo',email:'loja@example.test',clienteId:'9',clienteNome:'Loja Demo',ativo:true,contaIds:['42']};
window.GLR={ctx:{},clientes:[{id:'9',nome:'Loja Demo'}],avisar(){}};
localStorage.setItem('glr_mc_vinculos',JSON.stringify({'9':[{external_id:'42',marketplace:'shopee'}]}));
window.Router={routes:{},register(n,f){this.routes[n]=f;}};
window.MarketplaceAPI={call:async(action)=>{
  if(action==='list_accounts')return {data:{accounts:[{external_id:'42',marketplace:'shopee'}]}};
  if(action==='shopee_get_items_batch')return {data:{response:{item_list:[]}}};
  throw Error('consulta não simulada '+action);
}};
window.BaseDados={mktDe:m=>m,chave:(m,id)=>m+':'+id,
  carregar:async()=>({}),cobre:()=>true,iniciarTempoReal(){}};
const pedidos=[
 {conta_id:'42',pedido_id:'11',criado_em:'2026-11-30T23:10:00-03:00',situacao:'valido',status_original:'COMPLETED',valor_bruto:900,itens:[{nome:'Venda antiga',qtd:1,preco:900}]},
 {conta_id:'42',pedido_id:'22',criado_em:'2026-12-03T10:00:00-03:00',situacao:'valido',status_original:'COMPLETED',valor_bruto:130,itens:[{nome:'Venda do mês',qtd:1,preco:130}]}
];
window._reqDates=[];
let versao='v1';window._escritas=0;
window._sb={
 rpc:async(a)=>({data:a==='glr_portal_restringe_faturamento'?false:[],error:null}),
 from:(t)=>{
  if(t==='glr_storage')return {
    select:()=>({eq:()=>({maybeSingle:async()=>({data:{dados:[{...cfg}],atualizado_em:versao},error:null})})}),
    update:p=>({eq:()=>({eq:(k,v)=>({select:()=>({maybeSingle:async()=>{
      if(v!==versao)return {data:null,error:null};
      window._escritas++; window.cfg=p.dados[0];versao=p.atualizado_em;return {data:{atualizado_em:versao},error:null};
    }})})})})
  };
  let ini=null,fim=null,values={};
  const q={select(){return this},eq(k,v){values[k]=v;return this},gte(k,v){ini=v;return this},lt(k,v){fim=v;return this},order(){return this},
    range(){window._reqDates.push([ini,fim]);return Promise.resolve({data:pedidos.filter(p=>(!ini || Date.parse(p.criado_em)>=Date.parse(ini))&&(!fim || Date.parse(p.criado_em)<Date.parse(fim))),error:null})}};
  return q;
 }
};
</script>
"""
HTML='<meta charset="utf-8"><main id="page-content"></main>'+STUB+''.join(f'<script src="/js/{m}.js"></script>' for m in MODULES)

with sync_playwright() as play:
    b=play.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN'),args=['--no-sandbox'])
    for width in [390,1440]:
        page=b.new_page(viewport={'width':width,'height':820},timezone_id='America/Los_Angeles')
        page.clock.set_fixed_time(__import__('datetime').datetime.fromisoformat('2026-12-10T01:10:00+00:00'))
        def handler(r):
            u=urlparse(r.request.url)
            if u.netloc!='portal.test': return r.abort()
            f=ROOT/u.path.lstrip('/')
            if u.path=='/': return r.fulfill(body=HTML,content_type='text/html')
            if u.path.startswith('/js/') and f.is_file(): return r.fulfill(path=str(f))
            return r.abort()
        page.route('**/*',handler)
        page.goto('http://portal.test')
        page.evaluate("Router.routes['portal-admin']({},document.querySelector('main'))")
        page.get_by_role('button',name='Editar',exact=True).click()
        flag=page.get_by_role('checkbox',name='Mostrar somente o mês atual')
        expect(flag).not_to_be_checked();flag.check()
        page.get_by_role('button',name='Salvar alterações').click()
        expect(page.locator('#pm-msg')).to_contain_text('Salvo com sucesso')
        assert page.evaluate('window._escritas===1 && cfg.faturamentoSomenteMes===true && cfg.ativo===true')
        page.evaluate("document.getElementById('portal-modal')?.remove(); window._portalConfig={...cfg}; Router.routes['meus-pedidos']({},document.querySelector('main'))")
        expect(page.get_by_text('Venda do mês',exact=True)).to_be_visible()
        expect(page.get_by_text('Venda antiga',exact=True)).to_have_count(0)
        expect(page.locator('#sel-periodo')).to_have_count(0)
        de=page.locator('#inp-date-from')
        expect(de).to_have_attribute('min','2026-12-01')
        expect(page.locator('#inp-date-to')).to_have_attribute('max','2026-12-09')
        de.evaluate("(el) => {el.value='2026-11-01';el.dispatchEvent(new Event('change'));}")
        expect(de).to_have_value('2026-12-01')
        assert page.evaluate("_reqDates.every(([de]) => de && Date.parse(de) >= Date.parse('2026-12-01T03:00:00Z'))")
        page.evaluate("window._portalConfig={...cfg,faturamentoSomenteMes:false}; Router.routes['meus-pedidos']({},document.querySelector('main'))")
        expect(page.locator('#sel-periodo option[value="mes-passado"]')).to_have_count(1)
        page.close()
        print(f'{width}px: configuração persistida, datas limitadas, opção desligada preserva filtros.')
    b.close()
