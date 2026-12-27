"""UI do escritório no Hoje com dados artificiais e nenhuma requisição externa."""
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright, expect
import os

ROOT=Path(__file__).resolve().parents[1]
HTML='''<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="/css/tim-central.css"><link rel="stylesheet" href="/css/tim-palco.css"><link rel="stylesheet" href="/css/escritorio-agentes.css">
<style>body{font:14px Arial;margin:0;background:#f5f7fa}#page-content{max-width:1800px;margin:16px auto;padding:12px;box-sizing:border-box}.btn{font:inherit;padding:8px 13px}.page{min-width:0}</style>
<body class="light"><div id="page-title"></div><main id="page-content"></main>
<script src="/js/router.js"></script><script src="/js/tim-revisao.js"></script><script src="/js/pages-escritorio.js"></script><script src="/js/pages-oraculo.js"></script>
<script>
const modo=new URLSearchParams(location.search).get('modo');
window._glrAcessoPronto=true;window._glrEmailEquipe=modo==='gestor'?'gestor@example.test':'admin@example.test';
window._portalConfig=modo==='portal'?{clienteId:1}:null;window.PORTAL_ROTAS=['meus-pedidos'];
window.foco=modo==='zion'?'11':'';window.calls=[];window.fail=false;window.locked=true;window.emergencia=false;
const now=()=>Date.now(),dia=()=>new Date(now()-10800000).toISOString().slice(0,10);
window.GLR={ctx:{cliente:()=>foco,definir:id=>{foco=id;Router.resolve()}},clientes:[{id:1,gestorId:1,nome:'Cliente Alfa'},{id:2,gestorId:2,nome:'Cliente Beta'},{id:3,gestorId:1,nome:'Inativo',status:'inativo'},{id:11,gestorId:2,nome:'Zion'}],gestores:[{id:1,email:'gestor@example.test',nome:'Gestor'}],tarefas:[],clienteInativo:c=>c.status==='inativo'};
window.glrApiFetch=async(url,o)=>{if(url.includes('gestor-ia-comando')&&o.method==='GET'){calls.push(['revisao','GET']);return {ok:true,json:async()=>({ok:true,modo:'corte_limitado'})}};let b=JSON.parse(o.body);calls.push(['api',b.acao]);if(b.acao!=='painel')throw Error('Escrita proibida');return {ok:true,json:async()=>({emergencia})}};
window.GLRPainelIA={abrir:()=>calls.push(['chat',foco])};
const agentes=['ads_shopee','ads_ml','preco','promocao','anuncio','estoque','financeiro','prevenda','expansao'];
const rows=table=>({
 glr_cliente_politica:[{cliente_id:'1',ativo:true,dry_run:false,kill_switch:false,agentes,margem_ideal_pct:10},{cliente_id:'2',ativo:true,dry_run:true,kill_switch:false,agentes,margem_ideal_pct:10}],
 glr_executor_rodada:[{cliente_id:'1',dia:dia(),agentes:{preco:{em:new Date(now()-60000).toISOString(),ok:true,ia:{modelo:'claude-haiku',diagnostico:'Margem individual conferida (fixture).'},execucoes:{registradas:1,confirmadas:1}},_tim:{em:new Date(now()-60000).toISOString(),modelo:'claude-haiku',ok:true,diagnostico:'Coordenação de teste'}}}],
 glr_sync_estado:locked?[{conta_id:'cliente:1',marketplace:'sistema',recurso:'executor_ia_lock',ultima_tentativa:new Date(now()+240000).toISOString(),cursor:{versao:1,fase:'analisando',modo:'automatico',agentes:{ads_shopee:'analisando'}}}]:[],
 glr_acao_fila:[{id:11,cliente_id:'1',agente:'preco',tipo:'preco',status:'executada',rotulo:'Preço fictício',motivo:'Margem individual',criado_em:new Date(now()-2000).toISOString()},{id:10,cliente_id:'2',agente:'estoque',tipo:'estoque',status:'dry_run',rotulo:'Estoque fictício',criado_em:new Date(now()-3000).toISOString()}]
}[table]||[]);
window._sb={from:table=>{let rs=rows(table);const q={select(){return this},in(k,ids){calls.push(['in',table,k,ids]);rs=rs.filter(r=>ids.includes(r[k]));return this},eq(k,v){rs=rs.filter(r=>r[k]===v);return this},gte(k,v){rs=rs.filter(r=>r[k]>=v);return this},gt(k,v){rs=rs.filter(r=>r[k]>v);return this},order(){return this},range(a,b){rs=rs.slice(a,b+1);return this},then(ok,err){return Promise.resolve(fail?{error:Error('falha') }:{data:rs}).then(ok,err)}};return q}};
Router.register('dashboard',(_,e)=>{e.innerHTML='<div id="dash-oraculo"></div><section id="dash-indicadores">Indicadores preservados</section>';GLROraculo.montar(document.getElementById('dash-oraculo'),{foco,clientes:2,tarefas:[],faturado:1000})});
Router.register('meus-pedidos',(_,e)=>e.textContent='Pedidos do portal');
Router.register('vendas',(_,e)=>e.textContent='Vendas intactas');
Router.register('painel-agentes',(p,e)=>e.textContent='Painel de comando '+(p.cliente||''));
Router.init();
</script>'''
def serve(route):
    parsed=urlparse(route.request.url)
    if parsed.netloc!='office.test':return route.abort()
    if parsed.path=='/':return route.fulfill(body=HTML,content_type='text/html')
    f=ROOT/parsed.path.lstrip('/')
    return route.fulfill(path=str(f)) if f.is_file() else route.abort()
def page(browser,width,suffix='#dashboard'):
    p=browser.new_page(viewport={'width':width,'height':920});p.route('**/*',serve);p.goto('http://office.test/'+suffix);return p
with sync_playwright() as p:
    b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN','/usr/bin/chromium'),args=['--no-sandbox'])
    for w in (1440,390,320):
        pg=page(b,w);err=[];pg.on('pageerror',lambda e:err.append(str(e)))
        expect(pg.get_by_role('tab',name='Escritório')).to_have_attribute('aria-selected','true')
        assert pg.get_by_role('tab').all_text_contents()==['Escritório','Execução','Resultados','Indicadores']
        expect(pg.get_by_role('tab',name='Conversa',exact=True)).to_have_count(0)
        expect(pg.get_by_role('button',name='Conversar com Tim',exact=True)).to_have_count(1)
        expect(pg.get_by_role('button',name='Conversar com Tim',exact=True)).to_be_in_viewport()
        expect(pg.locator('[data-of="automaticos"]')).to_have_text('1')
        expect(pg.locator('[data-of="sim"]')).to_have_text('1')
        expect(pg.get_by_role('button',name='Ads Shopee — ver detalhes')).to_have_attribute('data-state','working')
        expect(pg.locator('.of-walker')).to_have_count(1)
        # No outer-page overflow at phone width; map scrolls internally.
        assert pg.evaluate('document.documentElement.scrollWidth <= innerWidth + 1')
        pg.get_by_role('button',name='Diminuir zoom').click()
        expect(pg.locator('[data-of="zoom"]')).to_have_text('85%')
        pg.get_by_role('button',name='Tela cheia').click();expect(pg.locator('.of-office')).to_have_class('of-card of-office expanded')
        pg.get_by_role('button',name='Sair da tela cheia').click()
        pg.get_by_role('button',name='Preço e margem — ver detalhes').click()
        expect(pg.get_by_text('Margem individual conferida (fixture).')).to_be_visible()
        expect(pg.get_by_text('1 registradas · 1 confirmadas por releitura · 0 aguardando · 0 bloqueadas')).to_be_visible()
        if w==1440:pg.screenshot(path='/tmp/escritorio-desktop.png',full_page=True)
        pg.locator('[data-of="cliente"]').select_option('2')
        expect(pg.locator('[data-of="automaticos"]')).to_have_text('0');expect(pg.locator('[data-of="exec"]')).to_have_text('0')
        expect(pg.locator('.of-walker')).to_have_count(0);expect(pg.get_by_text('Margem individual conferida (fixture).')).to_have_count(0)
        pg.get_by_role('button',name='Conversar com Tim',exact=True).last.click()
        assert pg.evaluate("calls.some(x=>x[0]==='chat'&&x[1]==='2')")
        pg.get_by_role('tab',name='Indicadores').click();expect(pg.get_by_text('Indicadores preservados')).to_be_visible()
        pg.get_by_role('tab',name='Indicadores').press('Home');expect(pg.get_by_role('tab',name='Escritório')).to_be_focused();expect(pg.locator('[data-of="sim"]')).to_have_text('1');assert pg.url.endswith('#dashboard')
        pg.evaluate('fail=true');pg.get_by_role('button',name='Atualizar agora').click()
        expect(pg.locator('[data-of="status"]')).to_contain_text('Não foi possível')
        expect(pg.locator('[data-of="automaticos"]')).to_have_text('—');expect(pg.locator('.of-walker')).to_have_count(0)
        assert not err,err
        pg.close()
        print(f'Escritório {w}px: OK')
    pg=page(b,1440,'?modo=gestor#dashboard?tim=escritorio')
    expect(pg.locator('[data-of="automaticos"]')).to_have_text('1')
    assert pg.get_by_role('option',name='Cliente Beta').count()==0
    assert pg.evaluate("calls.filter(x=>x[0]==='in').every(x=>x[3].every(id=>id==='1'||id==='cliente:1'))")
    pg.evaluate('locked=false');pg.get_by_role('button',name='Atualizar agora').click();expect(pg.locator('.of-walker')).to_have_count(0)
    expect(pg.get_by_role('button',name='Ads Shopee — ver detalhes')).to_have_attribute('data-state','idle')
    pg.close()
    for link in ('#dashboard?tim=conversa','#dashboard?tim=escritorio'):
        pg=page(b,390,link)
        expect(pg.get_by_role('tab',name='Escritório')).to_have_attribute('aria-selected','true')
        expect(pg.get_by_role('tab',name='Conversa',exact=True)).to_have_count(0)
        expect(pg.get_by_role('button',name='Conversar com Tim',exact=True)).to_have_count(1)
        pg.close()
    pg=page(b,390,'?modo=zion#dashboard')
    expect(pg.get_by_role('tab',name='Escritório')).to_have_attribute('aria-selected','true')
    expect(pg.get_by_role('button',name='Revisar Ads da Zion')).to_be_visible()
    assert pg.evaluate("calls.filter(x=>x[0]==='api').every(x=>x[1]==='painel')")
    pg.close()
    pg=page(b,390,'?modo=portal#dashboard?tim=escritorio')
    expect(pg.get_by_text('Pedidos do portal')).to_be_visible()
    expect(pg.locator('.glr-office')).to_have_count(0);assert pg.evaluate('calls.length===0')
    pg.close();b.close()
