// Mercado Livre: numa venda com vários pedidos (carrinho, ou venda que o ML
// dividiu em pacotes), o recebimento de UM pedido traz o envio inteiro e os
// outros vêm com frete 0. Isso dava margem baixa num e alta no outro.
// Aqui o frete do grupo é repartido pelo valor de cada pedido. Para cada pedido,
// líquido + frete continua igual (o que ele deixou depois da tarifa), e os
// totais do grupo não mudam. Rodar de novo dá o mesmo resultado.
const cent = v => v != null && String(v).trim() !== '' && Number.isFinite(Number(v)) ? Math.round(Number(v) * 100) : null;

// Chave do grupo: a venda original (family_pack_id, já conferida no /packs) ou o pacote.
function chaveGrupoML(p) {
  const tx = p.taxas || {};
  if (tx.ml_grupo_frete) return 'g' + tx.ml_grupo_frete;
  return tx.pack_id ? 'p' + tx.pack_id : null;
}

// pedidos: linhas válidas da mesma conta (pedido_id, valor_bruto, liquido, frete, taxas).
// Devolve só os que mudam: { pedido_id, liquido, frete, taxas }.
function ratearFreteML(pedidos) {
  const grupos = new Map();
  for (const p of pedidos || []) {
    const k = chaveGrupoML(p);
    if (!k) continue;
    if (!grupos.has(k)) grupos.set(k, []);
    grupos.get(k).push(p);
  }
  const mudou = [];
  for (const [k, membros] of grupos) {
    if (membros.length < 2) continue;
    const lista = [...membros].sort((a, b) => String(a.pedido_id).localeCompare(String(b.pedido_id)));
    // Espera todos terem recebimento: sem ele o frete do pedido ainda não é conhecido.
    if (lista.some(p => cent(p.liquido) == null)) continue;
    const fretes = lista.map(p => Math.max(0, cent(p.frete) || 0));
    const total = fretes.reduce((s, v) => s + v, 0);
    if (total <= 0) continue;
    // Só reparte quando o ML jogou o envio num pedido (algum ficou com 0) ou quando
    // o grupo já foi repartido antes. Se o ML já separou por pedido, fica como veio.
    const jaRateado = lista.some(p => p.taxas?.ml_frete_rateado);
    if (!jaRateado && !fretes.some(v => v === 0)) continue;
    const valores = lista.map(p => Math.max(0, cent(p.valor_bruto) || 0));
    const somaV = valores.reduce((s, v) => s + v, 0);
    let resto = total;
    lista.forEach((p, i) => {
      const parte = i === lista.length - 1 ? resto
        : Math.round(somaV > 0 ? total * valores[i] / somaV : total / lista.length);
      resto -= parte;
      const base = cent(p.liquido) + fretes[i]; // o que o pedido deixou depois da tarifa
      const liquido = (base - parte) / 100, frete = parte / 100;
      const marca = { grupo: k.slice(1), frete_total: total / 100, pedidos: lista.length };
      const antes = p.taxas?.ml_frete_rateado;
      const igualMarca = antes && antes.grupo === marca.grupo && cent(antes.frete_total) === total && antes.pedidos === lista.length;
      if (cent(p.liquido) === base - parte && cent(p.frete) === parte && igualMarca) return;
      mudou.push({ pedido_id: p.pedido_id, liquido, frete, taxas: { ...(p.taxas || {}), ml_frete_rateado: marca } });
    });
  }
  return mudou;
}

// Pedidos que podem ser parte de uma venda dividida pelo ML: marcados como divididos
// na leitura do pedido, ou criados no mesmo segundo que outro pedido de outro pacote.
// Só esses precisam de uma consulta ao /packs para achar a venda original.
function candidatosVendaDividida(pedidos) {
  const porSegundo = new Map();
  for (const p of pedidos || []) {
    if (!p.taxas?.pack_id || p.taxas?.ml_grupo_frete) continue;
    const s = String(p.criado_em || '').slice(0, 19);
    if (!porSegundo.has(s)) porSegundo.set(s, []);
    porSegundo.get(s).push(p);
  }
  // Em blocos do mesmo segundo: os pedidos de uma venda são conferidos juntos.
  const out = [];
  for (const lista of porSegundo.values()) {
    const packs = new Set(lista.map(p => String(p.taxas.pack_id)));
    const bloco = lista.filter(p => p.taxas.ml_dividido === true || packs.size > 1);
    if (bloco.length) out.push(bloco);
  }
  return out;
}

// Lê a venda original no /packs. Só aceita se o pacote é mesmo deste pedido.
function grupoDoPack(pack, pedidoId, packId) {
  const d = pack?.data ?? pack;
  const pk = d?.pack || d;
  if (!pk || String(pk.id) !== String(packId) || !Array.isArray(pk.orders)) return null;
  if (!pk.orders.some(o => String(o?.id) === String(pedidoId))) return null;
  return /^\d{1,20}$/.test(String(pk.family_pack_id ?? '')) ? String(pk.family_pack_id) : String(packId);
}

module.exports = { ratearFreteML, chaveGrupoML, candidatosVendaDividida, grupoDoPack };
