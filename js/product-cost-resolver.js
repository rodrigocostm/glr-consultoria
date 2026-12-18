(function(root){
 const value=x=>{const n=Number(x);return Number.isFinite(n)&&n>0?n:0;};
 // Custo do produto vem do cadastro da tela Produtos; o catálogo antigo (glr_vendas_custo_catalogo) só cobre o que o cadastro não tem.
 // Custo digitado direto no pedido (manual) não conta mais: o parâmetro é aceito e ignorado.
 // Variação: item com variacao_id usa o custo da variação (produto.custosVariacao["idAnúncio#idVariação"] + custo extra);
 // variação sem custo próprio usa o custo do produto.
 // dataTs + historico (opcionais): custo a partir de uma data (js/custo-historico.js) — a chave com histórico
 // decide pelo dia da venda; a variação com custo próprio sem histórico continua valendo antes dela.
 function resolve({itens=[],catalogo={},produtos=[],clienteId,mkt,contaId,dataTs,historico,porConta=false}){
 const H=historico&&dataTs!=null?(root.GLRCustoHist||(typeof require!=='undefined'?require('./custo-historico.js'):null)):null;
 const qtd=i=>Math.max(1,parseInt(i.qtd)||1);
 let total=0,pendentes=0;
 for(const i of itens){const id=String(i.item_id||i.itemId||i.shopeeItemId||''),sku=String(i.sku||'').trim().toUpperCase(),vid=String(i.variacao_id||i.variacaoId||'');const nome=String(i.nome||'').trim();
 // Magalu: o id do item muda a cada pedido; o produto é o nome e a variação (cor) fica em "nome#SKU"
 const base=mkt==='magalu'?nome:id;
 const variante=mkt==='magalu'?String(i.sku||'').trim():vid;
 const varKey=base&&variante?base+'#'+variante:'';
 let unit=0;
 const chaves=[];
 const prefixo=clienteId&&contaId?'pv:'+encodeURIComponent(clienteId)+':'+mkt+':'+contaId+':':'';
 for(const k of [varKey,base].filter(Boolean)){
   chaves.push(k);
   if(prefixo)chaves.push(prefixo+encodeURIComponent(base)+(k===varKey?'#'+variante:''));
 }
 // Custo lançado pelo nome do produto (Vendas/importação antiga, TikTok): segue valendo depois do id e da
 // variação. Sem isto as vendas com custo só pelo nome ficaram "sem custo" em 17/12/2026 (Zion e outros).
 if(mkt!=='magalu'&&nome&&!chaves.includes(nome))chaves.push(nome);
 let hv;
 if(H){const ks=chaves;
  if(ks.some(k=>Array.isArray(historico[k])))for(const k of ks){const h=H.valorNaData(historico,k,dataTs);if(h!==undefined){hv=h;break;}
   if(k===varKey&&(value(catalogo[k])||produtos.some(p=>String(p.clienteId)===String(clienteId)&&value(p.custosVariacao?.[k]))))break;}}
 if(hv!==undefined)unit=value(hv);
 else if(clienteId){const daEmpresa=produtos.filter(p=>String(p.clienteId)===String(clienteId)&&(!(porConta||p.porConta)||(p.anuncios||[]).some(a=>a.mkt===mkt&&String(a.conta)===String(contaId))));const associados=daEmpresa.filter(p=>(p.anuncios||[]).some(a=>(String(a.id)===id||(mkt==='magalu'&&nome&&String(a.id)===nome))&&a.mkt===mkt&&String(a.conta)===String(contaId)));const candidatos=associados.length?associados:sku?daEmpresa.filter(p=>String(p.sku||'').trim().toUpperCase()===sku):[];
 // Variação sem custo no cadastro, mas com custo lançado no catálogo (portal do cliente): vale o da variação, não o do produto
 const varCat=varKey?(value(catalogo[varKey])||(prefixo?value(catalogo[prefixo+encodeURIComponent(base)+'#'+variante]):0)):0;
 const custoDe=p=>{const cv=varKey?value(p.custosVariacao?.[varKey]):0;return cv?value(cv+Number(p.custoExtra||0)):varCat||value(Number(p.custo||0)+Number(p.custoExtra||0));};
 const custos=candidatos.map(custoDe);const unicos=[...new Set(custos)];if(unicos.length===1&&unicos[0]>0)unit=unicos[0];}
 if(!unit&&hv===undefined)for(const k of chaves){unit=value(catalogo[k]);if(unit)break;}
 if(!unit)pendentes++;total+=unit*qtd(i);
 }return {total,completo:itens.length>0&&pendentes===0,pendentes,origem:total?'cadastro':'nenhum'};
 }
 const api={resolve};if(typeof module!=='undefined')module.exports=api;else root.GLRProductCost=api;
})(globalThis);
