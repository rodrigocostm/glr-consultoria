const {test}=require('node:test'), assert=require('node:assert/strict'), fs=require('node:fs'), vm=require('node:vm');
const src=fs.readFileSync('js/pages-produtos.js','utf8');
const ini=src.indexOf('  async function tentar('), fim=src.indexOf('  let geracao = 0;');
const codigo=src.slice(ini,fim);
// ML falso com a regra real (conferida em 23/12/2026 na conta Doce Festa, 1.047 anúncios):
// offset + limit acima de 1.050 = bad_request; o modo scan devolve tudo por scroll_id.
function mlFalso(total){
  const chamadas=[];
  const ids=Array.from({length:total},(_,i)=>'MLB'+(1000+i));
  const call=async(acao,a)=>{
    chamadas.push(a);
    assert.equal(acao,'list_items');
    if(a.scroll_id||a.search_type==='scan'){
      const de=a.scroll_id?Number(a.scroll_id):0, lote=ids.slice(de,de+a.limit);
      return {results:lote.map(id=>({code:200,body:{id,title:'t '+id}})),paging:{total},scroll_id:lote.length?String(de+lote.length):''};
    }
    if(a.offset+a.limit>1050) return {status:400,data:{error:'bad_request',message:'Invalid limit and offset values'}};
    return {results:ids.slice(a.offset,a.offset+a.limit).map(id=>({code:200,body:{id,title:'t '+id}})),paging:{total}};
  };
  return {call,chamadas};
}
function buscar(total){
  const ml=mlFalso(total);
  const ctx={portal:true,sessaoPortalAtual:()=>true,MarketplaceAPI:{call:ml.call},SO_VENDAS:new Set(['amazon']),
    variacoesML:()=>[],st:{},render:()=>{},setTimeout:(f)=>f(),Promise,Number,String,Array,Set,Math,Error};
  const f=vm.runInNewContext(codigo+';buscarAnunciosConta',ctx);
  return {lista:f({mkt:'ml',id:'3574292780',nome:'Doce Festa'}),ml};
}
test('conta com 1.047 anúncios lê todos sem passar do teto de 1.050 do ML',async()=>{
  const {lista,ml}=buscar(1047);
  const out=await lista;
  assert.equal(out.length,1047);
  assert.ok(ml.chamadas.every(a=>a.offset==null||a.offset+a.limit<=1050));
});
test('conta pequena para quando acaba a lista',async()=>{
  const {lista,ml}=buscar(230);
  assert.equal((await lista).length,230);
  assert.equal(ml.chamadas.length,3);
});
test('conta com mais de 1.050 anúncios lê pelo modo scan, sem repetir anúncio',async()=>{
  const {lista,ml}=buscar(2500);
  const out=await lista;
  assert.equal(out.length,2500);
  assert.equal(new Set(out.map(a=>a.id)).size,2500);
  assert.ok(ml.chamadas.some(a=>a.search_type==='scan'));
  assert.ok(ml.chamadas.every(a=>a.offset==null||a.offset+a.limit<=1050));
});
test('conta com exatamente 1.050 anúncios fica nas páginas, sem scan',async()=>{
  const {lista,ml}=buscar(1050);
  assert.equal((await lista).length,1050);
  assert.ok(!ml.chamadas.some(a=>a.search_type));
});
