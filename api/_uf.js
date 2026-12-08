// Estado (UF) de destino do pedido, a partir do que cada marketplace manda no endereço de entrega:
// sigla ("SP"), código ISO ("BR-SP") ou nome por extenso, com ou sem acento ("São Paulo", "SAO PAULO").
// Devolve a sigla em maiúsculas ou null quando não dá para saber.
const NOMES = {
  acre: 'AC', alagoas: 'AL', amapa: 'AP', amazonas: 'AM', bahia: 'BA', ceara: 'CE', 'distrito federal': 'DF',
  'espirito santo': 'ES', goias: 'GO', maranhao: 'MA', 'mato grosso': 'MT', 'mato grosso do sul': 'MS',
  'minas gerais': 'MG', para: 'PA', paraiba: 'PB', parana: 'PR', pernambuco: 'PE', piaui: 'PI',
  'rio de janeiro': 'RJ', 'rio grande do norte': 'RN', 'rio grande do sul': 'RS', rondonia: 'RO', roraima: 'RR',
  'santa catarina': 'SC', 'sao paulo': 'SP', sergipe: 'SE', tocantins: 'TO',
};
const SIGLAS = new Set(Object.values(NOMES));

function ufBR(v) {
  if (v == null) return null;
  const s = String(v).normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!s) return null;
  const sig = s.replace(/^br[-_ ]/, '').toUpperCase();
  if (SIGLAS.has(sig)) return sig;
  return NOMES[s.replace(/^estado d[eoa]s? /, '')] || null;
}

// Onde cada marketplace guarda o estado do comprador no pedido
const ufShopee = o => ufBR(o?.recipient_address?.state);
const ufTikTok = o => {
  const info = o?.recipient_address?.district_info || [];
  const l1 = info.find(d => /^l1$/i.test(d.address_level || '') || /^state$/i.test(d.address_level_name || ''));
  return l1 ? (ufBR(l1.iso_code) || ufBR(l1.address_name)) : null;
};
const ufMagalu = o => { for (const d of (o?.deliveries || [])) { const u = ufBR(d?.shipping?.recipient?.address?.state); if (u) return u; } return null; };
const ufAmazon = o => ufBR(o?.ShippingAddress?.StateOrRegion ?? o?.shipping_address?.state_or_region);
const ufEnvioML = s => ufBR(s?.receiver_address?.state?.id) || ufBR(s?.receiver_address?.state?.name);

module.exports = { ufBR, ufShopee, ufTikTok, ufMagalu, ufAmazon, ufEnvioML, SIGLAS };
