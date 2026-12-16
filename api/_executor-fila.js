'use strict';
// Fila no Supabase. A service role ignora RLS. Falha de tabela vira aviso, não execução.

const URL = 'https://rrodqlejqyaoomutriiw.supabase.co/rest/v1';
const regras = require('./_executor-regras');

function headers(extra = {}) {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new Error('SUPABASE_SERVICE_ROLE_KEY não configurada');
  return { apikey: key, Authorization: `Bearer ${key}`, ...extra };
}

async function rest(path, init = {}) {
  const r = await fetch(`${URL}/${path}`, { ...init, headers: { ...headers(init.headers), ...(init.body ? { 'Content-Type': 'application/json' } : {}) } });
  const texto = await r.text().catch(() => '');
  if (!r.ok) {
    const e = new Error(texto.slice(0, 300) || `HTTP ${r.status}`);
    e.status = r.status;
    if (/PGRST205|42P01|does not exist|schema cache/i.test(texto)) e.semTabela = true;
    throw e;
  }
  return texto ? JSON.parse(texto) : null;
}

const select = (tabela, qs) => rest(`${tabela}?${qs}`);
const inserir = (tabela, row) => rest(tabela, { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify(row) });
const patch = (tabela, qs, row) => rest(`${tabela}?${qs}`, { method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify(row) });

async function storage(chave) {
  const rows = await select('glr_storage', `chave=eq.${encodeURIComponent(chave)}&select=dados`).catch(() => []);
  return rows?.[0]?.dados ?? null;
}

let memoria = { em: 0, politicas: null, vinc: null };
function limparCache() { memoria = { em: 0, politicas: null, vinc: null }; }
async function politicasEVinculos() {
  if (memoria.politicas && Date.now() - memoria.em < 60000) return memoria;
  const [politicas, vinc] = await Promise.all([
    select('glr_cliente_politica', 'select=*&order=cliente_nome'),
    storage('glr_mc_vinculos'),
  ]);
  memoria = { em: Date.now(), politicas: politicas || [], vinc: vinc || {} };
  return memoria;
}

function linhaDe(politica, acao, ctx) {
  const status = regras.classificar(politica, acao, ctx);
  return {
    cliente_id: politica.cliente_id, cliente_nome: politica.cliente_nome, conta_id: String(acao.conta_id || ''),
    marketplace: acao.marketplace || '', agente: acao.agente, tipo: acao.tipo, status, motivo: String(acao.motivo || '').slice(0, 900),
    chave: acao.chave, rotulo: acao.rotulo ? String(acao.rotulo).slice(0, 140) : null, item_id: acao.item_id ? String(acao.item_id) : null,
    antes: acao.antes || {}, depois: acao.depois || {}, payload: acao.payload || {}, rollback: acao.rollback || null,
    origem: acao.origem || 'executor', executado_em: status === 'executada' ? new Date().toISOString() : null,
  };
}

async function enfileirar(politica, acao, ctx) {
  const chave = encodeURIComponent(acao.chave);
  const existe = await select('glr_acao_fila', `chave=eq.${chave}&select=id,status&limit=1`).catch(e => { if (e.semTabela) throw e; return []; });
  const status = regras.classificar(politica, acao, ctx);
  if (existe?.[0]) {
    if (existe[0].status === 'dry_run' && status === 'pendente') {
      const [row] = await patch('glr_acao_fila', `id=eq.${existe[0].id}`, { status: 'pendente' });
      return row;
    }
    return null;
  }
  try {
    const [row] = await inserir('glr_acao_fila', linhaDe(politica, acao, ctx));
    return row;
  } catch (e) {
    if (e.status === 409) return null;
    throw e;
  }
}

async function reivindicar(clienteId, limite) {
  return rest('rpc/glr_acao_reivindicar', { method: 'POST', body: JSON.stringify({ p_cliente: String(clienteId), p_limite: limite }) });
}

async function espelharShopee({ shopId, clienteNome, titulo, dados }) {
  try {
    const { politicas, vinc } = await politicasEVinculos();
    const dia = regras.partesBRT().dia;
    for (const p of politicas) {
      if (!p.ativo || p.agente_ads_shopee !== true) continue;
      if (!regras.contasDoCliente(vinc, p.cliente_id).some(c => c.id === String(shopId) && c.mkt === 'shopee')) continue;
      const acao = regras.espelhoShopee({ conta: shopId, clienteId: p.cliente_id, clienteNome: clienteNome || p.cliente_nome, titulo, dados, dia });
      await enfileirar(p, acao, {});
    }
  } catch { /* o ADS que já executou não pode falhar por causa deste registro */ }
}

async function espelharAdman({ contaId, clienteNome, acao, motivo }) {
  try {
    if (!acao?.entidade) return;
    const { politicas, vinc } = await politicasEVinculos();
    const dia = regras.partesBRT().dia;
    for (const p of politicas) {
      if (!p.ativo || p.agente_ads_ml !== true) continue;
      if (!regras.contasDoCliente(vinc, p.cliente_id).some(c => c.id === String(contaId) && c.mkt === 'ml')) continue;
      const proposta = regras.deAdman({ ...acao, motivo: motivo || acao.motivo }, contaId, dia);
      proposta.forcarStatus = 'executada';
      proposta.origem = 'espelho_ads';
      proposta.cliente_nome = clienteNome;
      await enfileirar(p, proposta, {});
    }
  } catch { /* igual ao espelho da Shopee */ }
}

module.exports = { select, inserir, patch, storage, politicasEVinculos, limparCache, enfileirar, reivindicar, espelharShopee, espelharAdman, rest };
