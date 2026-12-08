const {test} = require('node:test');
const assert = require('node:assert/strict');
const {editar} = require('../api/_shopee-discount-edit');
const entrada = {shopId:'10',discount_id:'20',item_id:'30',model_id:'0',preco_atual_centavos:8900,preco_novo_centavos:8209};
function ambiente(opts = {}) {
  let preco = opts.preco ?? 89, primeira = true;
  const calls = [], item = () => opts.modelos ? {item_id:30,purchase_limit:3,model_list:[{model_id:40,model_promotion_price:preco,model_original_price:100},{model_id:41, model_promotion_price:69,model_original_price:95}]} : {item_id:30,item_promotion_price:preco,item_original_price:100,purchase_limit:2};
  async function t(action,p) {
    calls.push({action,p});
    if (action === 'shopee_get_discount') {
      const pagina = opts.paginado && p.page_no === 1;
      if (opts.perdeLeitura && !primeira) throw new Error('timeout');
      if (!pagina) primeira = false;
      return {status:200,data:{error:'',response:{discount_id:opts.outroDesconto ?? 20, end_time: Date.now()/1000 + (opts.terminou?-10:10000), item_list:pagina ? [] : [item()], more:pagina}}};
    }
    if (opts.rejeita) return {data:{response:{count:0,error_list:[{item_id:30,fail_message:'fora da regra'}]}}};
    if (!opts.semConfirma) preco = p.item_list[0].model_list?.[0].model_promotion_price ?? p.item_list[0].promotion_price;
    if (opts.perdeEnvio) throw new Error('timeout');
    return {data:{error:'',response:{discount_id:20,count:1}}};
  }
  return {calls,t};
}
test('edita um preço em centavos e verifica no mesmo desconto; não envia limites nem estoque',async()=>{
 const {t,calls}=ambiente();
 assert.deepEqual(await editar(t,entrada),{ok:true,preco_centavos:8209});
 assert.equal(calls.length,3);
 assert.deepEqual(calls[1],{action:'shopee_update_discount_item',p:{shopId:'10',discount_id:20,item_list:[{item_id:30,promotion_price:82.09}]}});
 assert.equal(calls[2].p.shopId,'10');
});
test('restringe a edição a uma única variação existente',async()=>{
 const a=ambiente({modelos:true});
 await editar(a.t,{...entrada,model_id:'40'});
 assert.deepEqual(a.calls[1].p.item_list,[{item_id:30,model_list:[{model_id:40,model_promotion_price:82.09}]}]);
 const b=ambiente({modelos:true});
 await assert.rejects(()=>editar(b.t,{...entrada,model_id:'42'}),/variação não está/);
 assert.equal(b.calls.length,1);
});
test('sem loja ou sem dois decimais no máximo, bloqueia antes de chamar integração',async()=>{
 const {t,calls}=ambiente();
 for(const p of [{shopId:null},{preco_novo_centavos:89.32},{preco_novo_centavos:0},{preco_novo_centavos:8900}])
  await assert.rejects(()=>editar(t,{...entrada,...p}));
 assert.equal(calls.length,0);
});
test('não grava desconto de outra resposta, expirado, preço desatualizado ou acima do preço cheio',async()=>{
 for(const [o,p,err] of [[{outroDesconto:21},{},/não confirmou/],[{terminou:true},{},/já terminou/],[{preco:79},{},/preço mudou/],[{},{preco_novo_centavos:10000},/abaixo do preço cheio/]]){
  const {t,calls}=ambiente(o);
  await assert.rejects(()=>editar(t,{...entrada,...p}),err);
  assert.equal(calls.length,1);
 }
});
test('reconhece resposta HTTP 200 com recusa no item e não repete a escrita',async()=>{
 const {t,calls}=ambiente({rejeita:true});
 await assert.rejects(()=>editar(t,entrada),/fora da regra/);
 assert.equal(calls.filter(x=>x.action.includes('update')).length,1);
});
test('confirma por releitura mesmo com timeout no envio',async()=>{
 const {t,calls}=ambiente({perdeEnvio:true});
 assert.equal((await editar(t,entrada)).ok,true);
 assert.equal(calls.filter(x=>x.action.includes('update')).length,1);
});
test('sem confirmação não declara sucesso',async()=>{
 for(const o of [{semConfirma:true},{perdeLeitura:true}]){
  const {t,calls}=ambiente(o), r=await editar(t,entrada);
  assert.equal(r.ok,false);
  assert.equal(r.pendente,true);
  assert.equal(calls.length,3);
 }
});
test('localiza o produto também em uma página seguinte do desconto',async()=>{
 const {t,calls}=ambiente({paginado:true});
 assert.equal((await editar(t,entrada)).ok,true);
 assert.deepEqual(calls.filter(c=>c.action.includes('get')).map(c=>c.p.page_no),[1,2,1,2]);
});
const fs = require('node:fs');
const vm = require('node:vm');
async function tela({confirma = () => true, retorna, semLista = false, tipo = 'Discount Promotions', detalheId = 20, sinalSemCampanha = false, variacoes = false, semCusto = false} = {}) {
  const box = {innerHTML:''}, lucro = {innerHTML:''}, margem = {innerHTML:''}, botao = {};
  const camposLote=Object.fromEntries(['pms-ed-preco-40','pms-ed-preco-41','pms-ed-valor-todas','pms-ed-aviso-todas','pms-ed-contagem'].map(id=>[id,{}]));
  const toasts=[], writes=[], confs=[];
  const storage = new Map([['glr_pms_aba',JSON.stringify('desc')],['glr_vendas_custo_catalogo',JSON.stringify(semCusto?{}:variacoes?{'30':75,'30#40':45,'30#41':80}:{'30':48})]]);
  const origem = ambiente({modelos:true});
  const ctx = vm.createContext({
    console, Date, setTimeout,
    document:{getElementById:k=>({'pm-shopee':box,'pms-ed-lucro-40':lucro,'pms-ed-margem-40':margem,'pms-salvar-desconto':botao,...camposLote}[k]??null)},
    localStorage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v)},
    GLR:{ctx:{},confirmar:(...args)=>{confs.push(args);return confirma();},avisar:(...a)=>toasts.push(a)},
    MarketplaceAPI:{
      listAccounts:async()=>[{marketplace:'shopee',external_id:'10',nickname:'Loja A'},{marketplace:'shopee',external_id:'11',nickname:'Loja B'}],
      call:async (a,p) => {
        if (a==='shopee_get_discount_list' && sinalSemCampanha) return {data:{response:{more:false},error:''}};
        if (a==='shopee_get_discount_list') return {response:{discount_list:!semLista && p.discount_status==='ongoing' ? [{discount_id:20,discount_name:'Desconto A'}]:[],more:false}};
        if (a==='shopee_get_discount') return {response:{discount_id:detalheId,discount_name:'Desconto A',status:'ongoing',item_list:[{item_id:30,item_name:'Aparador',model_list:[{model_id:40,model_name:'Branco',model_promotion_price:89,model_original_price:100},{model_id:41,model_name:'Preto',model_promotion_price:69,model_original_price:95}]}]}};
        if (a==='shopee_list_items') return {response:{item:semLista?[{item_id:30}]:[]}};
        if (a==='shopee_get_models') return {response:{item_id:30,model:variacoes?[{model_id:40,model_name:'Branco',price_info:[{current_price:100,original_price:100}]},{model_id:41,model_name:'Preto',price_info:[{current_price:100,original_price:100}]}]:[]}};
        if (a==='shopee_get_items_batch') return {response:{item_list:[{item_id:30,item_name:'Aparador',has_promotion:true,price_info:[{current_price:sinalSemCampanha?100:89,original_price:100}],models:variacoes?[{model_id:40,model_name:'Branco',price_info:[{current_price:100,original_price:100}]},{model_id:41,model_name:'Preto',price_info:[{current_price:100,original_price:100}]}]:[]}]}};
        if (a==='shopee_get_item_promotion') return {response:{success_list:[sinalSemCampanha?{item_id:30}:{item_id:30,promotion:[{promotion_type:tipo,promotion_id:20,model_id:40,start_time:Date.now()/1000-3600,end_time:Date.now()/1000+3600}]}]}};
        return {response:{}};
      },
      _call:async (a,p) => {writes.push([a,p]);return retorna ? retorna(a,p) : editar(origem.t,p);}
    },
  });
  ctx.window=ctx;
  vm.runInContext(fs.readFileSync('js/promocoes-shopee.js','utf8'),ctx);
  ctx.PromoShopee.abrir();
  await new Promise(r=>setImmediate(r));
  ctx._pmsConta('10');
  await new Promise(r=>setImmediate(r));
  return {ctx,box,lucro,margem,botao,writes,confs,camposLote};
}
test('aba Descontos: prévia de margem, confirmação e envio apenas para a loja/variação escolhida',async()=>{
 const {ctx,box,lucro,margem,botao,writes,confs}=await tela();
 assert.match(box.innerHTML,/Editar desconto/);
 ctx._pmsAbrirEdicao('20','30');
 assert.match(box.innerHTML,/<td class="pm-n"><input id="pms-ed-preco-40"/);
 assert.match(box.innerHTML,/<td class="pm-n"><input id="pms-ed-preco-41"/);
 assert.doesNotMatch(box.innerHTML,/aria-label="Editar desconto Shopee"|Escolher variação/);
 ctx._pmsPrecoEdicao('40','100,01'); assert.equal(botao.disabled,true);
 ctx._pmsPrecoEdicao('40','49,00');assert.match(lucro.innerHTML,/Prejuízo/);
 ctx._pmsPrecoEdicao('40','82,09'); assert.match(lucro.innerHTML,/Com lucro/);
 assert.match(margem.innerHTML,/pm-chip/);
 assert.equal(botao.disabled,false);
 assert.equal(writes.length,0);
 await ctx._pmsSalvarEdicao();
 assert.match(confs[0][0],/Loja A \(10\).*?Desconto A.*?Branco/s);
 assert.equal(writes[0][0],'glr_shopee_editar_desconto');
 assert.equal(writes[0][1].preco_novo_centavos,8209);
 assert.equal(writes[0][1].model_id,'40');
 assert.match(box.innerHTML,/atualizado e confirmado na Shopee/);
});
test('cancelar ou trocar de loja no diálogo não envia edição',async()=>{
 const a=await tela({confirma:()=>false});
 a.ctx._pmsAbrirEdicao('20','30');a.ctx._pmsPrecoEdicao('40','79,90');
 await a.ctx._pmsSalvarEdicao();
 assert.equal(a.writes.length,0);
 let aceite;
 const b=await tela({confirma:()=>new Promise(r=>{aceite=r;})});
 b.ctx._pmsAbrirEdicao('20','30');b.ctx._pmsPrecoEdicao('40','79,90');
 const acao=b.ctx._pmsSalvarEdicao();
 b.ctx._pmsConta('11');aceite(true);
 await acao;
 assert.equal(b.writes.length,0);
});
test('estado pendente bloqueia outro envio sem atualização',async()=>{
 const {ctx,writes,box}=await tela({retorna:()=>({ok:false,pendente:true,mensagem:'Atualize para conferir.'})});
 ctx._pmsAbrirEdicao('20','30');ctx._pmsPrecoEdicao('40','79,90');
 await ctx._pmsSalvarEdicao();await ctx._pmsSalvarEdicao();
 assert.match(box.innerHTML,/Atualize para conferir/);
 assert.equal(writes.length,1);
});
test('quando a lista da loja vem vazia, localiza desconto comum pelo anúncio e confirma os detalhes',async()=>{
 const {ctx,box}=await tela({semLista:true});
 assert.match(box.innerHTML,/Desconto A/);
 assert.match(box.innerHTML,/Editar desconto/);
 ctx._pmsAba('anuncio');
 assert.match(box.innerHTML,/_pmsEditarPorAnuncio/);
 ctx._pmsEditarPorAnuncio('20','30');
 assert.match(box.innerHTML,/Preço cheio/);
});
test('quando é campanha da Shopee, não apresenta o preço do anúncio como desconto editável',async()=>{
 const {ctx,box}=await tela({semLista:true,tipo:'platform_sale'});
 assert.match(box.innerHTML,/Nenhum desconto da loja confirmado para edição/);
 assert.doesNotMatch(box.innerHTML,/>Editar desconto</);
 ctx._pmsAba('anuncio');
 assert.match(box.innerHTML,/campanha da Shopee/);
});
test('não habilita edição quando os detalhes não confirmam o mesmo desconto',async()=>{
 const {box}=await tela({semLista:true,detalheId:21});
 assert.match(box.innerHTML,/Não foi possível confirmar a identidade do desconto/);
 assert.doesNotMatch(box.innerHTML,/>Editar desconto</);
});
test('lista inválida é erro, não uma lista vazia; origem só usa anúncios solicitados e campanhas vigentes',()=>{
 const {listaDescontos,origensDasPromocoes}=require('../js/promocoes-shopee');
 assert.deepEqual(listaDescontos({discount_list:[]}),[]);
 assert.deepEqual(listaDescontos({more:false}),[]); // resposta real da D&G ASSIS, sem discount_list
 assert.throws(()=>listaDescontos({more:true}),/lista de descontos reconhecida/);
 assert.throws(()=>listaDescontos({more:false,message:'gateway'}),/lista de descontos reconhecida/);
 assert.throws(()=>listaDescontos({message:'gateway'}),/lista de descontos reconhecida/);
 const promo={promotion_type:'seller_discount',promotion_id:55,start_time:15,end_time:50};
 const x=origensDasPromocoes({success_list:[{item_id:32,promotion:[promo]},{item_id:31,promotion:[{...promo,end_time:25}]}]},[31],30);
 assert.equal(x.descontos.size,0);
 assert.deepEqual([...x.origens.keys()],['31']);
 assert.equal(x.origens.get('31').size,0);
});
test('D&G ASSIS: more:false é uma lista vazia normal e a marca do catálogo não vira oferta ativa',async()=>{
 const {ctx,box}=await tela({semLista:true,sinalSemCampanha:true});
 assert.match(box.innerHTML,/Nenhum desconto da loja confirmado/);
 assert.doesNotMatch(box.innerHTML,/não retornou uma lista de descontos reconhecida/);
 ctx._pmsAba('anuncio');
 assert.doesNotMatch(box.innerHTML,/promoção não confirmada|preço abaixo do original|Editar desconto/);
 assert.match(box.innerHTML,/>nenhuma</);
});
test('D&G ASSIS: a aba vazia e o produto sem promoção oferecem Criar desconto',async()=>{
 const {ctx,box,writes,confs}=await tela({semLista:true,sinalSemCampanha:true,retorna:()=>({ok:true,discount_id:55})});
 assert.match(box.innerHTML,/Nenhum desconto da loja confirmado/);
 assert.match(box.innerHTML,/\+ Criar desconto/);
 ctx._pmsAba('anuncio');assert.match(box.innerHTML,/_pmsNovoDesconto\('30'\)/);
 ctx._pmsNovoDesconto('30');
 assert.match(box.innerHTML,/Criar desconto comum na Shopee/);
 ctx._pmsCampoNovoDesconto('nome','Teste de desconto');
 ctx._pmsCampoNovoDesconto('preco','81,90');
 ctx._pmsCampoNovoDesconto('limite','1');
 assert.equal(writes.length,0);
 await ctx._pmsEnviarNovoDesconto();
 assert.equal(writes.length,1);
 assert.equal(writes[0][0],'glr_shopee_criar_desconto');
 assert.equal(writes[0][1].shopId,'10');
 assert.equal(writes[0][1].preco_centavos,8190);
 assert.equal(writes[0][1].limite,1);
 assert.match(confs[0][0],/Teste de desconto.*Aparador.*81,90/s);
 assert.match(box.innerHTML,/Desconto nº 55 confirmado na Shopee/);
});
test('cancelar a criação de desconto não dispara ação de escrita',async()=>{
 const {ctx,writes}=await tela({semLista:true,sinalSemCampanha:true,confirma:()=>false});
 ctx._pmsNovoDesconto('30');
 ctx._pmsCampoNovoDesconto('nome','Teste de desconto');
 ctx._pmsCampoNovoDesconto('preco','81,90');
 await ctx._pmsEnviarNovoDesconto();
 assert.equal(writes.length,0);
});
test('usa a sugestão da variação elegível e preenche o rascunho sem publicar',async()=>{
 const {ctx,box,writes,confs}=await tela({semLista:true,sinalSemCampanha:true,variacoes:true});
 ctx._pmsAba('anuncio');
 assert.match(box.innerHTML,/_pmsUsarSugestao\('30','40',10\)/);
 assert.match(box.innerHTML,/R\$\s*90,00/);
 assert.match(box.innerHTML,/Com sugestão/);
 ctx._pmsUsarSugestao('30','40',10);
 await new Promise(r=>setImmediate(r));
 assert.match(box.innerHTML,/Criar desconto comum na Shopee/);
 assert.match(box.innerHTML,/id="pms-preco-novo-desconto-40"[^>]*value="90,00"/);
 assert.match(box.innerHTML,/Preço promocional de Branco/);
 assert.match(box.innerHTML,/Preço promocional de Preto/);
 assert.match(box.innerHTML,/Todas as variações · 2/);
 assert.doesNotMatch(box.innerHTML,/Escolher variação/);
 assert.match(box.innerHTML,/Sugestões da GLR/);
 assert.equal(writes.length,0);
 assert.equal(confs.length,0);
 ctx._pmsAplicarSugestao(5);
 // Ao reapresentar a tela, o preço já reflete o novo botão de sugestão.
 ctx._pmsAba('anuncio');
 assert.match(box.innerHTML,/id="pms-preco-novo-desconto-40"[^>]*value="95,00"/);
 assert.equal(writes.length,0);
});
test('sem custo e anúncio em campanha não recebem sugestão de novo desconto',async()=>{
 const a=await tela({semLista:true,sinalSemCampanha:true,semCusto:true});
 a.ctx._pmsAba('anuncio');assert.doesNotMatch(a.box.innerHTML,/>Usar sugestão</);
 const b=await tela({semLista:true,tipo:'platform_sale'});
 b.ctx._pmsAba('anuncio');assert.doesNotMatch(b.box.innerHTML,/>Usar sugestão</);
});

test('lápis: um mesmo preço preenche as variações da campanha, mas só envia após revisar e confirmar',async()=>{
 const {ctx,box,writes,confs,camposLote}=await tela({retorna:(_,p)=>({ok:true,precos:p.precos.map(x=>({model_id:x.model_id,preco_centavos:x.preco_novo_centavos}))})});
 ctx._pmsAbrirEdicao('20','30','40');
 assert.match(box.innerHTML,/Aplicar a todas/);
 assert.match(box.innerHTML,/id="pms-ed-valor-todas"[^>]*value="89,00"/);
 ctx._pmsPrecoEdicao('40','65,90');
 assert.equal(camposLote['pms-ed-valor-todas'].value,'65,90');
 ctx._pmsAplicarPrecoTodasEdicao();
 assert.equal(camposLote['pms-ed-preco-40'].value,'65,90');
 assert.equal(camposLote['pms-ed-preco-41'].value,'65,90');
 assert.equal(camposLote['pms-ed-contagem'].textContent,'2 preço(s) alterado(s)');
 assert.equal(writes.length,0);
 assert.equal(confs.length,0);
 await ctx._pmsSalvarEdicao();
 assert.equal(writes.length,1);
 assert.equal(writes[0][0],'glr_shopee_editar_desconto');
 assert.deepEqual(JSON.parse(JSON.stringify(writes[0][1].precos)),[
   {model_id:'40',preco_atual_centavos:8900,preco_novo_centavos:6590},
   {model_id:'41',preco_atual_centavos:6900,preco_novo_centavos:6590}
 ]);
});
test('lápis: preço comum não válido para qualquer variante não sobrescreve rascunhos',async()=>{
 const {ctx,box,writes,camposLote}=await tela();
 ctx._pmsAbrirEdicao('20','30');
 assert.match(box.innerHTML,/id="pms-ed-valor-todas"[^>]*value=""/);
 ctx._pmsPrecoEdicao('40','66,00');
 ctx._pmsCampoPrecoTodasEdicao('95,01'); // menor que o cheio do Branco, acima do Preto
 ctx._pmsAplicarPrecoTodasEdicao();
 assert.match(camposLote['pms-ed-aviso-todas'].textContent,/menor preço cheio/);
 assert.equal(camposLote['pms-ed-contagem'].textContent,'1 preço(s) alterado(s)');
 ctx._pmsAba('desc');
 assert.match(box.innerHTML,/id="pms-ed-preco-40"[^>]*value="66,00"/);
 assert.match(box.innerHTML,/id="pms-ed-preco-41"[^>]*value="69,00"/);
 assert.equal(writes.length,0);
});
