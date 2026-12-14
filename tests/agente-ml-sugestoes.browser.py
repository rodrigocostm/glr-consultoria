"""Tela de ADS: fila, geração e erros com campanhas fictícias, sem chamadas externas."""
import os
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parent.parent
HTML = r"""
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<main id="page-content"></main>
<script>
localStorage.setItem('glr_aml_aba','acoes');
window.Router={register(n,h){this[n]=h}};
window.GLR={ctx:{cliente:()=>null},avisar(t,tipo){window.avisos.push([t,tipo])}};
window.avisos=[]; window.chamadas=[]; window.paginas=[]; window.erro=false;
window.MLAgentChat={mount(){}};
const agora = new Date().toISOString();
const pendente=(id,conta,campanha)=>({id,conta_id:conta,criado_em:agora,tipo:'alerta',
 resultado:'so_alerta',titulo:'Pausar campanha '+campanha,explicacao:'Recomendada após análise.',
 dados:{marketplace:'ml',acao:'pausar',campaign_id:id,campanha,gasto:100,vendas:0,impacto_tipo:'economia',impacto:30}});
const pendentes = [...Array.from({length:300},(_,i)=>pendente('outra'+i,'99999','Loja não selecionada')),
 pendente('acao-01','12345','Campanha que a lista geral ocultava')];
window._sb={auth:{getSession:async()=>({data:{session:{access_token:'sessao-ficticia'}}})},
 from(t){
  const p={where:{}, start:0,end:999,
   select(){return this},eq(k,v){this.where[k]=v;return this},like(){return this},gte(){return this},order(){return this},limit(){return this},
   range(a,b){this.start=a;this.end=b;return this},
   then(ok,rej){
    let data=[];
    if(t==='glr_agente_config')data=[{conta_id:'12345',cliente_nome:'Conta de teste',marketplace:'ml',ativo:true,meta_acos:10}];
    if(t==='glr_agente_log' && this.where.resultado==='so_alerta'){
      if(this.where['dados->>marketplace'] !== 'ml' || this.where.tipo !== 'alerta') throw Error('Filtro da fila faltando');
      paginas.push(this.start); data=pendentes.slice(this.start,this.end+1);
    }
    return Promise.resolve({data,error:null}).then(ok,rej);
   },
  };return p;
 }};
window.MarketplaceAPI={listAccounts:async()=>[{marketplace:'meli',external_id:'12345',nickname:'Conta de teste'}],
 async call(a,p){if(a!=='ml_ads_campaigns'||p.meliUserId!=='12345')throw Error('Ação inesperada'); return {results:[]};}};
window.glrApiFetch=async a=>{
 if(a==='/api/adman-oauth?acao=status')return {ok:true,json:async()=>({conectado:false})};
 chamadas.push(a);
 if(a!=='/api/agente-cron?conta_id=12345&somente_sugestoes=1')throw Error('Análise sem trava de somente sugestões');
 if(window.erro)return {ok:true,json:async()=>({resultados:[{conta_id:'12345',erro:'advertiser_campaigns_not_found'}]})};
 if(!pendentes.some(l=>l.id==='acao-02'))pendentes.push(pendente('acao-02','12345','Campanha com sugestão nova'));
 return {ok:true,json:async()=>({resultados:[{conta_id:'12345',sugestoes:1,campanhas:1,aplicadas:0}]})};
};
</script>
<script src="/js/pages-agente-ml.js"></script>
<script>Router['agente-ml']({},document.querySelector('main'))</script>
"""

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get("CHROMIUM_BIN"),args=["--no-sandbox"])
    for w in (390,1440):
        page = browser.new_page(viewport={"width":w,"height":850})
        errors = []
        page.on("pageerror",lambda e: errors.append(str(e)))
        def responder(r):
            u=urlparse(r.request.url)
            if u.netloc!="agente.test":return r.abort()
            if u.path=="/":return r.fulfill(body=HTML,content_type="text/html; charset=utf-8")
            if u.path=="/api/ml-agent-status":return r.fulfill(body='{"contas":[]}',content_type="application/json")
            if u.path=="/js/pages-agente-ml.js":return r.fulfill(path=str(ROOT/u.path.lstrip("/")),content_type="application/javascript")
            return r.abort()
        page.route("**/*",responder)
        page.goto("http://agente.test")
        expect(page.get_by_text("Campanha que a lista geral ocultava",exact=True).first).to_be_visible()
        expect(page.get_by_text("Loja não selecionada",exact=True)).to_have_count(0)
        assert page.evaluate("paginas.slice(0,2)") == [0,300]
        page.get_by_role("button",name="Analisar agora").click()
        expect(page.get_by_text("Campanha com sugestão nova",exact=True).first).to_be_visible()
        assert page.evaluate("avisos.some(([t,tipo]) => tipo==='sucesso' && t.includes('1 sugestão gerada'))")
        page.evaluate("erro=true")
        page.get_by_role("button",name="Analisar agora").click()
        page.wait_for_function("avisos.some(([t,tipo]) => tipo==='erro' && t.includes('não retornou as campanhas'))")
        expect(page.get_by_text("Campanha com sugestão nova",exact=True).first).to_be_visible()
        assert page.evaluate("chamadas.length") == 2
        assert not errors, errors
        page.close()
        print(f"{w}px: recupera fila, gera sugestões sem escrita e mostra falha de leitura")
    browser.close()
