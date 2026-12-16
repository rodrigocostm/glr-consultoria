const { test } = require('node:test');
const assert = require('node:assert/strict');
const GLR = require('../js/data');
const { projecaoMes, metaDoMes, linhaProjecao } = require('../api/_relatorio');

const CLIENTES = ['Lojas 3B', 'RM Moveis', 'Caméléon Shop', 'Gladio', 'CJ Moveis', 'Apolo', 'B3L', 'C&Solda', 'LD - Rafa',
  'Espelhos Cristal', 'GB Casa e Decoração', 'Fatima Calcados', 'Casa Jardim', 'Mais Casa', 'MHF COLINA', 'CASA D',
  'Celeiro Agricola', 'Full Decor', 'Ominimixx', 'RC Moveis', 'Casa dos Colchões', 'D&G ASSIS', 'D&V Tapeçaria',
  'Rei da Obra', 'ELLO PESTILIO SHOPEE', 'Loft Lar', 'Fofão', 'Grupo SZ'].map((nome, id) => ({ id, nome }));
const de = t => GLR.clienteDaTarefa(t, CLIENTES)?.nome || null;

test('reconhece o cliente escrito do jeito dos gestores', () => {
  assert.equal(de('Otimização ADS Shopee Espelho Cristal'), 'Espelhos Cristal');
  assert.equal(de('projeçao casad'), 'CASA D');
  assert.equal(de('Configurar ME1 bling casa d x meli'), 'CASA D');
  assert.equal(de('Lojas 3 B - Regular ads'), 'Lojas 3B');
  assert.equal(de('Lojas B3L - Analisar a queda'), 'B3L');
  assert.equal(de('Rc  - 9 Anuncios'), 'RC Moveis');
  assert.equal(de('ajuste ads rm'), 'RM Moveis');
  assert.equal(de('Oferta Relâmpago Cameleon para 12.12'), 'Caméléon Shop');
  assert.equal(de('GB Casa & Decoração Vincular Tiktok'), 'GB Casa e Decoração');
  assert.equal(de('D&V - Marcar uma Reunião'), 'D&V Tapeçaria');
  assert.equal(de('Replicar Anuncios DG ASSIS'), 'D&G ASSIS');
  assert.equal(de('Pestillo  - 10 Anuncios'), 'ELLO PESTILIO SHOPEE');
  assert.equal(de('Ajuda Loftlar a tirar nota'), 'Loft Lar');
  assert.equal(de('Tirar prazos MHF'), 'MHF COLINA');
  assert.equal(de('Apolos - Descontos nas Shopees'), 'Apolo');
  assert.equal(de('PROJEÇÃO FOFAO'), 'Fofão');
  assert.equal(de('Promoção nos Produtos rei da Obra'), 'Rei da Obra');
  assert.equal(de('FULL GLADIO CONF FISCAL'), 'Gladio');
});

test('não chuta quando não sabe', () => {
  assert.equal(de('JJ Moveis - Recuperar Queda'), null);
  assert.equal(de('Mandar Projeção Clientes'), null);
  assert.equal(de('Envio etiqueta JM3'), null);
  assert.equal(de(''), null);
  // dois clientes com o mesmo peso: não escolhe
  assert.equal(GLR.clienteDaTarefa('Zeta e Alfa', [{ id: 1, nome: 'Zeta' }, { id: 2, nome: 'Alfa' }]), null);
});

test('tipo da tarefa pelo título', () => {
  assert.equal(GLR.tipoDaTarefa('projeçao gladio'), 'Projeção');
  assert.equal(GLR.tipoDaTarefa('Otimização ADS Shopee Tridico'), 'ADS');
  assert.equal(GLR.tipoDaTarefa('Celeiro - Replicar anuncios de 1L para 20Litros'), 'Anúncios');
  assert.equal(GLR.tipoDaTarefa('IB Moveis - Subir 6%'), 'Preço e custo');
  assert.equal(GLR.tipoDaTarefa('Oferta Relampago na MR Moveis'), 'Promoção');
  assert.equal(GLR.tipoDaTarefa('PRAZO GLADIO RECESSO'), 'Prazo');
  assert.equal(GLR.tipoDaTarefa('decoraçao colina natal'), null);
});

test('completar só troca o que está como Interno', () => {
  const t = { titulo: 'projeçao grupo sz', cliente: 'Interno', clienteId: null, categoria: 'Interno' };
  assert.equal(GLR.completarTarefa(t, CLIENTES), true);
  assert.equal(t.cliente, 'Grupo SZ');
  assert.equal(t.categoria, 'Projeção');
  const escolhida = { titulo: 'projeçao grupo sz', cliente: 'Gladio', clienteId: 3, categoria: 'Reunião' };
  assert.equal(GLR.completarTarefa(escolhida, CLIENTES), false);
  assert.equal(escolhida.cliente, 'Gladio');
});

test('projeção do mês: realizado até ontem + ritmo de 7 dias', () => {
  const dias = {};
  for (let d = 1; d <= 15; d++) dias[`2026-12-${String(d).padStart(2, '0')}`] = { faturamento: 100 };
  dias['2026-11-30'] = { faturamento: 999 };
  const p = projecaoMes([dias], '2026-12-15');
  assert.equal(p.realizado, 1500);
  assert.equal(Math.round(p.projecao), 1500 + 100 * 16);
  assert.equal(p.fechado, false);
  assert.match(linhaProjecao(p, 4000), /Projeção de dezembro: R\$ 3\.100 \(77,5% da meta de R\$ 4\.000\)/);
  const fechado = projecaoMes([dias], '2026-11-30');
  assert.equal(fechado.fechado, true);
  assert.match(linhaProjecao(fechado, null), /^Novembro fechou em R\$ 999\.$/);
  assert.equal(projecaoMes([{}], '2026-12-15'), null);
});

test('meta do mês herda a vigente e respeita 0', () => {
  assert.equal(metaDoMes({ '2026-12': { 5: 9000 } }, { 5: 7000 }, '2026-12', 5), 9000);
  assert.equal(metaDoMes({}, { 5: 7000 }, '2026-12', 5), 7000);
  assert.equal(metaDoMes({ '2026-12': { 5: 0 } }, { 5: 7000 }, '2026-12', 5), null);
  assert.equal(metaDoMes({}, { 5: 7000 }, '2026-10', 5), null);
});
