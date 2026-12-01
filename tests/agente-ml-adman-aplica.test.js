const { test } = require('node:test');
const assert = require('node:assert/strict');
const { aplicarPelaAdman } = require('../api/_agente-ml');
const fake = grupos => { const chamadas = []; return { chamadas, cli: { chamar: async (n, a) => { chamadas.push([n, a]); if (n === 'get_campaigns') return { campaigns: [{ campaignId: 'h1', name: 'Curva A ', status: 'active' }, { campaignId: 'h2', name: 'CURVA B', status: 'active' }] }; if (n === 'get_adgroups') return { adgroups: grupos }; return {}; } } }; };
const A = f => ({ cli: f.cli, cust: '1', camps: null, nomeDe: id => ({ 10: 'Curva A', 20: 'Curva B' })[id] || null });
test('ROAS e orçamento acham a campanha da Adman pelo nome', async () => {
  const f = fake([]);
  assert.deepEqual(await aplicarPelaAdman({ acao: 'roas_target', campaign_id: 10, para: 12 }, A(f)), { ok: true, via: 'adman' });
  assert.deepEqual(f.chamadas.at(-1), ['update_campaign_roas', { marketplace: 'meli', custId: '1', campaignId: 'h1', limitRoas: 12 }]);
  assert.equal((await aplicarPelaAdman({ acao: 'orcamento', campaign_id: 99, campanha: 'Inexistente', para: 50 }, A(f))).ok, false);
});
test('mover produto: move o grupo do anúncio para a campanha de destino', async () => {
  const f = fake([{ adgroupId: 7, campaignId: 'h1', listings: [{ listingId: 'MLB1', status: 'active' }] }]);
  const r = await aplicarPelaAdman({ acao: 'mover_produto', campaign_id: 10, destino_id: 20, item_ids: ['MLB1'] }, A(f));
  assert.equal(r.ok, true);
  assert.deepEqual(f.chamadas.at(-1), ['move_adgroup', { marketplace: 'meli', custId: '1', adgroupId: '7', body: { destinationCampaignId: 'h2' } }]);
});
test('grupo com outros anúncios ativos não é pausado nem movido', async () => {
  const f = fake([{ adgroupId: 7, campaignId: 'h1', listings: [{ listingId: 'MLB1', status: 'active' }, { listingId: 'MLB2', status: 'active' }] }]);
  const r = await aplicarPelaAdman({ acao: 'retirar_produto', campaign_id: 10, item_ids: ['MLB1'] }, A(f));
  assert.equal(r.ok, false);
  assert.ok(!f.chamadas.some(([n]) => n === 'update_adgroup_status'));
});
test('mover para campanha nova: cria a conservadora uma vez por dia e move; reaproveita a mesma', async () => {
  const camps = [{ campaignId: 'h1', name: 'Curva A', status: 'active' }];
  const chamadas = [];
  const cli = { chamar: async (n, a) => { chamadas.push([n, a]);
    if (n === 'get_campaigns') return { campaigns: camps.slice() };
    if (n === 'create_campaign') { camps.push({ campaignId: 'novo', name: a.body.name, status: 'active' }); return { campaignId: 'novo' }; }
    if (n === 'get_adgroups') return { adgroups: [{ adgroupId: 5, campaignId: 'h1', listings: [{ listingId: String(a.listingIds), status: 'active' }] }] };
    return {}; } };
  const A = { cli, cust: '1', camps: null, nomeDe: () => 'Curva A' };
  const r1 = await aplicarPelaAdman({ acao: 'mover_produto', campaign_id: 10, destino_id: null, item_ids: ['MLB1'], para: 22.5, gasto: 140, janela_dias: 14 }, A);
  assert.equal(r1.ok, true);
  const criar = chamadas.find(([n]) => n === 'create_campaign');
  assert.deepEqual(criar[1].body, { name: 'GLR Conservadora ROAS 22,5', budget: 15, roas_target: 22.5 });
  const r2 = await aplicarPelaAdman({ acao: 'mover_produto', campaign_id: 10, destino_id: null, item_ids: ['MLB2'], para: 22.5 }, A);
  assert.equal(r2.ok, true);
  assert.equal(chamadas.filter(([n]) => n === 'create_campaign').length, 1, 'reaproveita a campanha criada');
  const r3 = await aplicarPelaAdman({ acao: 'mover_produto', campaign_id: 10, destino_id: null, item_ids: ['MLB3'], para: 30 }, A);
  assert.equal(r3.ok, false, 'segunda campanha nova no mesmo dia é recusada');
});
