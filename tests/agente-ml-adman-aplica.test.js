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
