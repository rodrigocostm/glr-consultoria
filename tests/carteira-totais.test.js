const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

test('editar cliente tira e devolve as contas aos totais da Projeção sem mudar os vínculos', async () => {
  const vinculos = '{"1":[{"marketplace":"ml","external_id":"A"}],"2":[{"marketplace":"ml","external_id":"B"},{"marketplace":"shopee","external_id":"C"}]}';
  const storage = new Map([['glr_mc_vinculos', vinculos]]);
  const routes = {};
  const nodes = new Map();
  function node(id) {
    if (!nodes.has(id)) nodes.set(id, { innerHTML: '', style: {} });
    return nodes.get(id);
  }
  const page = { innerHTML: '', querySelector: node };
  const fields = {
    'c-nome': { value: 'Cliente B' }, 'c-gestor': { value: '1' },
    'c-responsavel': { value: '' }, 'c-categoria': { value: '' },
    'c-status': { value: 'ativo' }, 'c-meta-mensal': { value: '0' },
    'c-ads-ideal': { value: '4' },
  };
  const botao = {textContent:'Salvar'};
  const overlay = { querySelectorAll: () => [botao], querySelector: () => botao, remove() { this.removido = true; } };
  fields['c-nome'].closest = () => overlay;
  const context = vm.createContext({
    _carteiraJson: JSON.stringify,
    Date, console, addEventListener() {}, localStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) },
    document: { getElementById: id => fields[id], querySelector: () => null },
    Router: { register: (name, handler) => { routes[name] = handler; }, navigate() {} },
    BaseDados: { carregar: async () => ({ 'ml:A': { fat: 100 }, 'ml:B': { fat: 200 }, 'shopee:C': { fat: 300 } }), mktDe: m => m, chave: (m, id) => m + ':' + id, somar: i => ({ faturamento: i.fat }) },
  });
  context.window = context;
  for (const file of ['data', 'pages-clientes', 'pages-avancados']) {
    vm.runInContext(fs.readFileSync(require.resolve('../js/' + file + '.js'), 'utf8'), context);
  }
  vm.runInContext("GLR.clientes = [{id:1,nome:'Cliente A',gestorId:1},{id:2,nome:'Cliente B',gestorId:1}]; GLR.gestores = [{id:1,nome:'Gestor'}]; setupClienteHandlers();", context);
  let rejeitar = true;
  context.glrEditarCarteira = async alterar => {
    if (rejeitar) throw new Error('Não gravou');
    vm.runInContext('GLR', context).clientes = alterar(vm.runInContext('GLR.clientes', context));
    storage.set('glr_clientes', JSON.stringify(vm.runInContext('GLR.clientes', context)));
  };
  vm.runInContext('GLR.avisar = () => {};', context);
  const abrir = status => {
    overlay.removido = false;
    overlay._clienteOriginal = structuredClone(vm.runInContext('GLR.clientes[1]', context));
    overlay._clienteCampos = {nome:'Cliente B',responsavel:'',categoria:'',gestorId:1,valorPorVenda:0,comissao:{modelo:'venda',valor:0},
      status,incluirNosTotais: status !== 'inativo', metaMensal:0,adsIdeal:0.04};
  };
  abrir('ativo');
  fields['c-status'].value = 'inativo';
  await context.salvarCliente();
  assert.equal(overlay.removido, false);
  assert.equal(fields['c-status'].value, 'inativo');
  assert.equal(storage.has('glr_clientes'), false);
  rejeitar = false;
  await context.salvarCliente();
  assert.equal(overlay.removido, true);
  assert.equal(JSON.parse(storage.get('glr_clientes'))[1].incluirNosTotais, false);
  assert.equal(JSON.parse(storage.get('glr_clientes'))[1].status, 'inativo');
  assert.equal(storage.get('glr_mc_vinculos'), vinculos);
  routes.projecao({}, page);
  await new Promise(resolve => setImmediate(resolve));
  assert.match(node('#pj-lista').innerHTML, /Cliente A/);
  assert.doesNotMatch(node('#pj-lista').innerHTML, /Cliente B/);
  assert.match(node('#pj-resumo').innerHTML, /Faturado <b>R\$ 100/);
  context._pjTotais('excluidos');
  assert.match(node('#pj-lista').innerHTML, /Cliente B/);
  assert.match(node('#pj-lista').innerHTML, /R\$ 500/);
  assert.doesNotMatch(node('#pj-resumo').innerHTML, /R\$/);
  abrir('inativo');
  fields['c-status'].value = 'ativo';
  await context.salvarCliente();
  context._pjTotais('incluidos');
  assert.match(node('#pj-resumo').innerHTML, /Faturado <b>R\$ 600/);
  assert.equal(storage.get('glr_mc_vinculos'), vinculos);
});
