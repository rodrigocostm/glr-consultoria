// Gravação do catálogo de custo sem chave pelo nome do produto e sem perder
// uma gravação concorrente: lê a versão, aplica só os ids desta conta e
// só confirma se a versão não mudou no meio.
const SUPABASE_URL = 'https://rrodqlejqyaoomutriiw.supabase.co';

function aplicarIds(cat, pares) {
  const out = cat && typeof cat === 'object' && !Array.isArray(cat) ? { ...cat } : {};
  for (const [id, valor] of pares) {
    const chave = String(id || '');
    if (!chave) continue;
    if (Array.isArray(valor) || valor > 0) out[chave] = valor; // histórico de custo: lista [[dia, valor]]
    else delete out[chave];
  }
  return out;
}

// ajustar(base): pares extras calculados sobre a versão lida (refeitos a cada nova tentativa)
async function fundirCatalogo(pares, chaveStorage = 'glr_vendas_custo_catalogo', ajustar) {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new Error('Não consegui salvar o custo');
  const H = { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
  for (let t = 0; t < 5; t++) {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/glr_storage?chave=eq.${encodeURIComponent(chaveStorage)}&select=dados,atualizado_em`, { headers: H, signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw new Error('Não consegui ler o catálogo de custos');
    const row = (await r.json())[0];
    const base = row?.dados && typeof row.dados === 'object' && !Array.isArray(row.dados) ? row.dados : {};
    const dados = aplicarIds(base, ajustar ? [...pares, ...ajustar(base)] : pares);
    const agora = new Date().toISOString();
    if (!row) {
      const ins = await fetch(`${SUPABASE_URL}/rest/v1/glr_storage`, {
        method: 'POST', headers: { ...H, Prefer: 'return=representation' },
        body: JSON.stringify({ chave: chaveStorage, dados, atualizado_em: agora }),
        signal: AbortSignal.timeout(10000),
      });
      if (ins.status === 409) continue;
      if (!ins.ok) throw new Error('Não consegui salvar o custo');
      return dados;
    }
    const filtro = `chave=eq.${encodeURIComponent(chaveStorage)}&atualizado_em=eq.${encodeURIComponent(row.atualizado_em)}`;
    const w = await fetch(`${SUPABASE_URL}/rest/v1/glr_storage?${filtro}`, {
      method: 'PATCH', headers: { ...H, Prefer: 'return=representation' },
      body: JSON.stringify({ dados, atualizado_em: agora }),
      signal: AbortSignal.timeout(10000),
    });
    if (!w.ok) throw new Error('Não consegui salvar o custo');
    const gravou = await w.json();
    if (Array.isArray(gravou) && gravou.length) return dados;
  }
  throw new Error('Não consegui salvar o custo. Tente de novo.');
}

async function fundirColecao(clienteId, pares, colecao = 'custo_catalogo') {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key || !clienteId) throw new Error('Não consegui salvar o custo');
  const H = { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
  const base = `${SUPABASE_URL}/rest/v1/glr_cliente_colecao`;
  for (let t = 0; t < 5; t++) {
    const r = await fetch(`${base}?cliente_id=eq.${encodeURIComponent(clienteId)}&colecao=eq.${encodeURIComponent(colecao)}&select=dados,versao`, { headers: H, signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw new Error('Não consegui salvar o custo');
    const row = (await r.json())[0];
    const dados = aplicarIds(row?.dados, pares);
    const agora = new Date().toISOString();
    if (!row) {
      const ins = await fetch(base, {
        method: 'POST', headers: { ...H, Prefer: 'return=representation' },
        body: JSON.stringify({ cliente_id: clienteId, colecao, dados, versao: 1, atualizado_em: agora }),
        signal: AbortSignal.timeout(10000),
      });
      if (ins.status === 409) continue;
      if (!ins.ok) throw new Error('Não consegui salvar o custo');
      return dados;
    }
    const w = await fetch(`${base}?cliente_id=eq.${encodeURIComponent(clienteId)}&colecao=eq.${encodeURIComponent(colecao)}&versao=eq.${encodeURIComponent(row.versao)}`, {
      method: 'PATCH', headers: { ...H, Prefer: 'return=representation' },
      body: JSON.stringify({ dados, versao: Number(row.versao) + 1, atualizado_em: agora }),
      signal: AbortSignal.timeout(10000),
    });
    if (!w.ok) throw new Error('Não consegui salvar o custo');
    const gravou = await w.json();
    if (Array.isArray(gravou) && gravou.length) return dados;
  }
  throw new Error('Não consegui salvar o custo. Tente de novo.');
}

// Coleção do cliente como está agora (para saber o custo que valia antes de uma mudança datada)
async function lerColecao(clienteId, colecao) {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key || !clienteId) throw new Error('Não consegui ler o custo');
  const H = { apikey: key, Authorization: `Bearer ${key}` };
  const r = await fetch(`${SUPABASE_URL}/rest/v1/glr_cliente_colecao?cliente_id=eq.${encodeURIComponent(clienteId)}&colecao=eq.${encodeURIComponent(colecao)}&select=dados`, { headers: H, signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error('Não consegui ler o custo');
  const d = (await r.json())[0]?.dados;
  return d && typeof d === 'object' && !Array.isArray(d) ? d : {};
}

// Custo único: a chave do portal ("pv:cliente:mkt:conta:id[#var]") tem a gêmea simples
// ("id[#var]") que a equipe e todas as telas leem. O nome da Magalu não é único entre
// clientes: só vira chave simples se nenhum outro cliente tiver custo para o mesmo nome.
function chaveSimplesLivre(base, clienteId, mkt, simples) {
  if (mkt !== 'magalu') return true;
  const meu = 'pv:' + encodeURIComponent(clienteId) + ':';
  for (const k of Object.keys(base || {})) {
    if (!k.startsWith('pv:') || k.startsWith(meu)) continue;
    const p = k.split(':');
    if (p.length !== 5 || p[2] !== 'magalu') continue;
    let id = p[4]; try { id = decodeURIComponent(id); } catch (e) {}
    if (id === simples || id.split('#')[0] === simples.split('#')[0]) return false;
  }
  return true;
}

module.exports = { chaveSimplesLivre, aplicarIds, fundirCatalogo, fundirColecao, lerColecao };
