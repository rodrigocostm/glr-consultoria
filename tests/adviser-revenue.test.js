const{test}=require('node:test');const assert=require('node:assert/strict');const{receitaProjecao}=require('../api/_adviser-revenue');const{comissao}=require('../js/data');
const fixture=()=>({clientes:[{id:1,nome:'A',valorPorVenda:2}],projecoes:[{chave:1,dataBase:'2026-11-10',diasDecorridos:10,diasNoMes:30,plataformas:[{contaId:'A',marketplace:'shopee',vendasBase:100,fatBase:5000},{contaId:'B',marketplace:'ml',vendasBase:1000,fatBase:100000}]}],vinculos:{1:[{external_id:'A'},{external_id:'B'}]},excecoes:{B:false}});
test('only commissioned accounts enter GLR revenue; GMV is not revenue',()=>{const r=receitaProjecao(fixture(),'2026-11');assert.equal(r.base,200);assert.equal(r.projetada,600)});
for(const contrato of [{modelo:'venda',valor:3},{modelo:'fixo',fixo:1500,franquia:200,excedente:8},{modelo:'ticket',faixas:[{acima:0,valor:1},{acima:40,valor:2}]}])test('uses the same projection commission model '+contrato.modelo,()=>{const f=fixture();f.clientes[0].comissao=contrato;assert.equal(receitaProjecao(f,'2026-11').projetada,comissao.estimar(f.clientes[0],300,15000))});
test('automatic covered base replaces stale saved platform values',()=>{const f=fixture();f.base=[{marketplace:'shopee',conta_id:'A',recurso:'pedidos',cursor:{historico_ate:Date.parse('2026-11-01T00:00:00-03:00')/1000}},{marketplace:'shopee',conta_id:'A',recurso:'resumo',ultimo_sucesso:'2026-11-10',cursor:{dias:{'2026-11-02':{unidades:200,faturamento:10000},'2026-10-31':{unidades:999},'2026-11-11':{unidades:999}}}}];assert.equal(receitaProjecao(f,'2026-11').projetada,1200)});
test('missing month remains unknown with explicit coverage gap',()=>{const f=fixture();assert.equal(receitaProjecao(f,'2026-12').projetada,null);assert.deepEqual(receitaProjecao(f,'2026-12').faltantes,['A'])});
test('client without saved projection uses the covered automatic base of commissioned accounts',()=>{const ini=Date.parse('2026-11-01T00:00:00-03:00')/1000;const f={clientes:[{id:2,nome:'B',valorPorVenda:2}],projecoes:[],vinculos:{2:[{marketplace:'shopee',external_id:'S',param_to_use:{shopId:'S'}},{marketplace:'meli',external_id:'M',param_to_use:{meliUserId:'M'}}]},excecoes:{M:false},base:[{marketplace:'shopee',conta_id:'S',recurso:'pedidos',cursor:{historico_ate:ini}},{marketplace:'shopee',conta_id:'S',recurso:'resumo',ultimo_sucesso:'2026-11-10',cursor:{dias:{'2026-11-01':{unidades:30,faturamento:3000},'2026-11-09':{unidades:999}}}},{marketplace:'ml',conta_id:'M',recurso:'pedidos',cursor:{historico_ate:ini}},{marketplace:'ml',conta_id:'M',recurso:'resumo',ultimo_sucesso:'2026-11-10',cursor:{dias:{'2026-11-01':{unidades:500}}}}]};const r=receitaProjecao(f,'2026-11','2026-11-02');assert.equal(r.base,60);assert.equal(r.projetada,1800);assert.equal(r.instavel,true);assert.equal(r.parcial,false)});
test('first day of the month has no closed day: unknown, not zero',()=>{const f={clientes:[{id:2,nome:'B',valorPorVenda:2}],projecoes:[],vinculos:{2:[{marketplace:'shopee',external_id:'S'}]},base:[]};const r=receitaProjecao(f,'2026-11','2026-11-01');assert.equal(r.projetada,null);assert.deepEqual(r.faltantes,['B'])});
test('monthly GLR projection never imports October pace into November',()=>{const ini=Date.parse('2026-10-20T00:00:00-03:00')/1000;const dias={};for(let d=25;d<=31;d++)dias[`2026-10-${d}`]={unidades:10,faturamento:1000};dias['2026-11-01']={unidades:80,faturamento:8000};const f={clientes:[{id:3,nome:'C',valorPorVenda:1}],projecoes:[],vinculos:{3:[{marketplace:'shopee',external_id:'S',param_to_use:{shopId:'S'}}]},base:[{marketplace:'shopee',conta_id:'S',recurso:'pedidos',cursor:{historico_ate:ini}},{marketplace:'shopee',conta_id:'S',recurso:'resumo',ultimo_sucesso:'2026-11-02',cursor:{dias}}]};const r=receitaProjecao(f,'2026-11','2026-11-02');assert.equal(r.base,80);assert.equal(r.projetada,80*30);assert.equal(r.gmvProjetado,8000*30)});

test('monthly fixed fee is applied once, not multiplied by month days',()=>{const f=fixture();f.clientes[0].comissao={modelo:'fixo',fixo:1500,franquia:100000,excedente:0};assert.equal(receitaProjecao(f,'2026-11').projetada,1500)});

test('inativos não entram na receita GLR, inclusive contrato fixo e exclusão da versão anterior', () => {
  const f = fixture();
  f.clientes.push(
    { id: 2, nome: 'Encerrado', status: 'inativo', comissao: { modelo: 'fixo', fixo: 1700 } },
    { id: 3, nome: 'Exclusão antiga', incluirNosTotais: false, comissao: { modelo: 'fixo', fixo: 2200 } },
    { id: 4, nome: 'Sem base e inativo', status: 'inativo' },
  );
  const r = receitaProjecao(f, '2026-11');
  assert.equal(r.base, 200);
  assert.equal(r.projetada, 600);
  assert.equal(r.parcial, false);
  assert.equal(r.detalhes.length, 1);
  assert.equal(receitaProjecao({ ...f, clientes: f.clientes.slice(1) }, '2026-11').projetada, 0);
});

test('com comissões do mês lançadas no Financeiro, o contador soma só esses clientes', () => {
  const f = fixture();
  f.clientes.push({ id: 6, nome: 'Caméléon Shop', comissao: { modelo: 'fixo', fixo: 1000 } }, { id: 9, nome: 'Sem lançamento', comissao: { modelo: 'fixo', fixo: 700 } });
  f.lancamentos = [
    { tipo: 'entrada', categoria: 'a', situacao: 'pendente' },        // nome igual (sem caixa/acento)
    { tipo: 'entrada', categoria: 'CAMELOM', situacao: 'pendente' },  // apelido conhecido
    { tipo: 'entrada', categoria: 'Sem lançamento', situacao: 'cancelado' }, // cancelado não conta
    { tipo: 'entrada', categoria: 'Distribuidora', situacao: 'pendente' },   // não é cliente
  ];
  const r = receitaProjecao(f, '2026-11');
  assert.equal(r.projetada, 600 + 1000);
  assert.equal(r.lancadas.clientes, 2);
  assert.deepEqual(r.lancadas.fora, ['Sem lançamento']);
  assert.deepEqual(r.lancadas.semCliente, ['Distribuidora']);
  assert.deepEqual(r.lancadas.ids.sort(), ['1', '6']);
});

test('mês sem nenhum lançamento no Financeiro (ou sem leitura) mantém todos os clientes ativos', () => {
  const f = fixture();
  f.clientes.push({ id: 9, nome: 'Outro', comissao: { modelo: 'fixo', fixo: 700 } });
  assert.equal(receitaProjecao({ ...f, lancamentos: [] }, '2026-11').projetada, 1300);
  assert.equal(receitaProjecao({ ...f, lancamentos: [] }, '2026-11').lancadas.semLancamento, true);
  assert.equal(receitaProjecao(f, '2026-11').projetada, 1300);
  assert.equal(receitaProjecao(f, '2026-11').lancadas, null);
});

test('nomes do Financeiro de janeiro/2027 casam com os clientes certos', () => {
  const { clientesLancados } = require('../api/_adviser-revenue');
  const clientes = [['28','Apolo'],['6','Caméléon Shop'],['52','CASA D'],['71','Casa dos Colchões'],['59','Celeiro Agricola'],['51','MHF COLINA'],['46','CV Moveis'],['26','D&V Tapeçaria'],['31','LD - Rafa'],['15','Expresso'],['38','Fatima Calcados'],['57','Exterminax'],['20','Let Moveis'],['18','Fofão'],['48','Mais Casa'],['14','Grupo SZ'],['41','MR Moveis'],['30','C&Solda'],['40','W Moveis']].map(([id, nome]) => ({ id, nome }));
  const cats = ['Apolo','CAMELOM','Casa D','Casa dos Colchões','Celeiro Agricula','Colina Moveis','CV Shope','D & V','DE CARLI','EXPRESSOMOVEIS','Fatima Store','LET EXTERMINAX','LET RIO PRETO','Lojas Fofão','MAIS CASA E VOCE','Moderno Lar','MR Store','C & SOLDA','W MOVEIS'];
  const m = clientesLancados(clientes, cats.map(categoria => ({ tipo: 'entrada', categoria, situacao: 'pendente' })));
  assert.deepEqual([...m.ids].sort(), clientes.map(c => c.id).sort());
  assert.deepEqual(m.semCliente, []);
});
