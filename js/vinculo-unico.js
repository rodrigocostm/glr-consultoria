// ============================================================
// GLR Consultoria — uma loja, um cliente
// ------------------------------------------------------------
// Antes de ligar uma loja a um cliente, confere se ela já está ligada a outro cliente
// cadastrado. Se estiver, não liga: as vendas dela iam aparecer no perfil dos dois.
// A exceção é loja marcada como compartilhada de propósito (glr_vinculos_compartilhados,
// ex.: a De Carli dentro da LD - Rafa), só para os clientes marcados nela.
// O banco tem a mesma trava (supabase-travas-vendas-cruzadas.sql); esta só avisa antes.
// ============================================================
(function (raiz) {
  const MKT = m => { m = String(m || '').toLowerCase(); return ['meli', 'ml', 'mercadolivre'].includes(m) ? 'ml' : ['tiktok', 'tiktok_shop', 'tiktokshop'].includes(m) ? 'tiktok' : m; };
  const idConta = c => String(c?.param_to_use?.shopId || c?.param_to_use?.meliUserId || c?.param_to_use?.amazon_account_id || c?.param_to_use?.magalu_account_id || c?.param_to_use?.shein_supplier_id || c?.external_id || '');
  // devolve o id do outro cliente que já tem a loja, ou null
  function outroDono(vinc, clienteId, conta, clientes = [], compartilhadas = []) {
    const existe = new Set((clientes || []).map(c => String(c.id)));
    const mkt = MKT(conta?.marketplace), id = idConta(conta);
    if (!id) return null;
    for (const [cid, lista] of Object.entries(vinc || {})) {
      if (String(cid) === String(clienteId) || (existe.size && !existe.has(String(cid)))) continue;
      if (!(Array.isArray(lista) ? lista : []).some(c => MKT(c.marketplace) === mkt && idConta(c) === id)) continue;
      const ok = (compartilhadas || []).find(x => MKT(x.marketplace) === mkt && String(x.conta) === id);
      if (ok && (ok.clientes || []).map(String).includes(String(cid)) && (ok.clientes || []).map(String).includes(String(clienteId))) continue;
      return String(cid);
    }
    return null;
  }
  async function compartilhadas() {
    try { const { data } = await raiz._sb.from('glr_storage').select('dados').eq('chave', 'glr_vinculos_compartilhados').maybeSingle(); return Array.isArray(data?.dados) ? data.dados : []; }
    catch (e) { return []; }
  }
  const api = { outroDono, compartilhadas, idConta };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (raiz) raiz.GLRVinculo = api;
})(typeof window !== 'undefined' ? window : null);
