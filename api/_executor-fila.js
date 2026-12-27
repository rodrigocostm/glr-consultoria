'use strict';
// Acesso ao banco dos agentes executores (service role). Gravar é sempre linha por linha:
// a troca de status usa o status anterior no filtro, então duas rodadas (ou uma rodada e uma
// pessoa) nunca executam a mesma ação duas vezes.
const BASE = 'https://rrodqlejqyaoomutriiw.supabase.co/rest/v1/';

async function pedir(caminho, metodo = 'GET', corpo, prefer, timeout = 20000) {
  const k = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const r = await fetch(BASE + caminho, { method: metodo, signal: AbortSignal.timeout(timeout),
    headers: { apikey: k, Authorization: `Bearer ${k}`, 'Content-Type': 'application/json', ...(prefer ? { Prefer: prefer } : {}) }, ...(corpo === undefined ? {} : { body: JSON.stringify(corpo) }) });
  if (!r.ok) throw new Error(`Banco (${caminho.split('?')[0]}): HTTP ${r.status} ${(await r.text().catch(() => '')).slice(0, 200)}`);
  return prefer?.includes('return=minimal') ? null : r.json(); // gravação sem retorno responde vazio
}
const sbSelect = (t, qs) => pedir(`${t}?${qs}`);
const sbInsert = (t, linhas) => pedir(t, 'POST', linhas, 'return=minimal');
const sbUpsert = (t, linhas, conflito) => pedir(`${t}?on_conflict=${conflito}`, 'POST', linhas, 'resolution=merge-duplicates,return=minimal');
// devolvem as linhas gravadas: [] = já existia ou o status mudou no meio do caminho
const inserirNovas = (t, linhas, conflito) => pedir(`${t}?on_conflict=${conflito}`, 'POST', linhas, 'resolution=ignore-duplicates,return=representation');
const mudar = (t, qs, patch) => pedir(`${t}?${qs}`, 'PATCH', patch, 'return=representation');
// Telemetria visual opcional, sem reter a rodada se o banco estiver lento.
const andamentoEscritorio = (filtro, cursor) => pedir('glr_sync_estado?'+filtro, 'PATCH', {cursor}, 'return=minimal', 1800);
const lerStorage = async chave => (await sbSelect('glr_storage', `chave=eq.${encodeURIComponent(chave)}&select=dados`))[0]?.dados ?? null;
async function paginar(t, qs, max = 20000) {
  const out = [];
  for (let o = 0; o < max; o += 1000) { const p = await sbSelect(t, `${qs}&limit=1000&offset=${o}`); out.push(...p); if (p.length < 1000) return out; }
  throw new Error(`Leitura de ${t} passou de ${max} linhas.`);
}
module.exports = { sbSelect, sbInsert, sbUpsert, inserirNovas, mudar, lerStorage, paginar, andamentoEscritorio };
