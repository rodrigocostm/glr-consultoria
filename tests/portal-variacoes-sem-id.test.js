const {test}=require('node:test'), assert=require('node:assert/strict'), fs=require('node:fs'), vm=require('node:vm');
const src=fs.readFileSync('js/pages-produtos.js','utf8');
const trecho=(ini,fim)=>src.slice(src.indexOf(ini),src.indexOf(fim,src.indexOf(ini)));
const chaveVendaPortal=a=>JSON.stringify([a.mkt,a.conta,a.id]);
// Caso real (Shopee, 15/12/2026): todas as variações com custo, mas parte dos pedidos veio sem o código da variação.
const anuncio={mkt:'shopee',conta:'425348313',id:'58216428377',temVariacao:true};
const k=chaveVendaPortal(anuncio);
const vendas=[{id:'219193240401',sku:'MADRI RIPADO/OFF',unidades:15},{id:'219193240391',sku:'MILAORIPADOOFF',unidades:14},
  {id:'',sku:'MILAORIPADOOFF',unidades:5},{id:'',sku:'MADRI RIPADO/OFF',unidades:3},{id:'',sku:'LUXO OFF',unidades:2}];
const custos={'219193240401':100,'219193240391':122,'219193240395':86};
function montar(variacoesLidas){
  const st={filtro:'comvenda',abertos:new Set(),vendas90:new Map([[k,39]]),vendasVariacoesPortal:new Map([[k,vendas]]),
    porChave:new Map(variacoesLidas?[['a',{...anuncio,variacoes:[{id:'219193240401',sku:'MADRI RIPADO/OFF'},{id:'219193240391',sku:'MILAORIPADOOFF'},{id:'219193240395',sku:'LUXO OFF '}]}]]:[])};
  const ctx={portal:true,st,chaveVendaPortal,chaveAnuncio:()=>'a',SKU_MAGALU:/^[A-Za-z0-9._-]{1,100}$/,
    custoVariacaoPortal:(_r,_a,id)=>custos[id]||0,custoChave:a=>a.mkt+':'+a.conta+':'+a.id,num:Number,h:String,dec:String,R$:String,
    MKT:{shopee:{sigla:'SH'}},campoConfirmarCusto:(_r,v)=>`[custo ${v.id}]`,notaHistorico:()=>'',botaoCustoData:()=>''};
  const code=trecho('  function vendidosDaLinha(','\n  const F = ')+trecho('  function resolverVariacaoVendida(','  // Variações já lidas');
  return vm.runInNewContext(code+';({vendidosDaLinha,linhasVariacoes,resolverVariacaoVendida})',ctx);
}
const r={id:'v:1',custo:0,custoExtra:0,anuncios:[anuncio]};
test('venda sem código da variação é achada pelo SKU e não conta como sem custo',()=>{
  const f=montar(true);
  assert.equal(f.resolverVariacaoVendida(anuncio,{id:'',sku:'LUXO OFF'}),'219193240395');
  assert.equal(f.vendidosDaLinha(r,true),0);
});
test('antes de ler as variações da Shopee, usa as outras vendas do anúncio que vieram com código',()=>{
  const f=montar(false);
  assert.equal(f.resolverVariacaoVendida(anuncio,{id:'',sku:'MILAORIPADOOFF'}),'219193240391');
  assert.equal(f.resolverVariacaoVendida(anuncio,{id:'',sku:'LUXO OFF'}),'',' sem venda com código nem lista: fica sem custo');
  assert.equal(f.vendidosDaLinha(r,true),2);
});
test('SKU repetido em duas variações não escolhe nenhuma',()=>{
  const f=montar(false);
  vendas.push({id:'219193240999',sku:'MILAORIPADOOFF',unidades:1});
  try { assert.equal(f.resolverVariacaoVendida(anuncio,{id:'',sku:'MILAORIPADOOFF'}),''); } finally { vendas.pop(); }
});
test('Sem custo com venda: a lista de variações nunca abre vazia',()=>{
  // Linha ainda conta 2 un. sem custo (venda sem código que não dá para achar), mas toda variação vendida achada já tem custo:
  // antes a lista abria vazia e o clique parecia não fazer nada.
  const f=montar(false);
  assert.equal(f.vendidosDaLinha(r,true),2);
  const html=f.linhasVariacoes({...r},0,false);
  for(const id of ['219193240401','219193240391'])assert.match(html,new RegExp(`custo ${id}`));
});
test('consulta das vendas separa pelo SKU as vendas sem código da variação (Shopee, ML e TikTok)',()=>{
  const sql=fs.readFileSync('supabase-portal-variacoes-vendidas.sql','utf8');
  assert.equal((sql.match(/p\.marketplace in \('tiktok','shopee','ml'\) and coalesce\(i\.item->>'variacao_id',''\)=''/g)||[]).length,2);
});
