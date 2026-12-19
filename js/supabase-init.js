// ============================================================
// GLR Consultoria — Integração Supabase
// Substitui localStorage por banco na nuvem com autenticação
// ============================================================

const SUPABASE_URL = 'https://rrodqlejqyaoomutriiw.supabase.co';
const SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InJyb2RxbGVqcXlhb29tdXRyaWl3Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODA4NjU5NjUsImV4cCI6MjA5NjQ0MTk2NX0.JaKQHoGH8S3ZdLQInLErpC21SZ0j4FmIGtvWKcBes-A';

// Só libera as telas depois de validar o acesso e carregar os dados.
window._glrAcessoPronto = false;
const GLR_CONEXAO_INDISPONIVEL = 'Não foi possível conectar aos dados agora. Sua sessão e seus lançamentos locais foram mantidos. Tente novamente em instantes.';
function _comPrazo(promessa, ms = 20000) {
  let timer;
  return Promise.race([promessa, new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(GLR_CONEXAO_INDISPONIVEL)), ms);
  })]).finally(() => clearTimeout(timer));
}
// Interrompe leituras penduradas, sem repetir chamadas que já estão falhando.
async function _glrFetchLimitado(input, init = {}) {
  const url = typeof input === 'string' ? input : input.url;
  const leitura = /^(GET|HEAD)$/i.test(init.method || 'GET') || url.includes('/auth/v1/') || url.includes('/rpc/glr_acesso');
  if (!leitura) return fetch(input, init); // não interrompe gravações de relatórios
  const controller = new AbortController(), sinal = init.signal;
  const cancelar = () => controller.abort();
  if (sinal?.aborted) cancelar(); else sinal?.addEventListener('abort', cancelar, { once: true });
  const consulta = new URL(url, SUPABASE_URL);
  const custosVendas = consulta.pathname === '/rest/v1/glr_storage'
    && /^eq\.(glr_vendas_custo_catalogo|glr_produtos)$/.test(consulta.searchParams.get('chave') || '');
  const timer = setTimeout(cancelar, custosVendas ? 45000 : 20000);
  try { return await fetch(input, { ...init, signal: controller.signal }); }
  finally { clearTimeout(timer); sinal?.removeEventListener('abort', cancelar); }
}

// Cliente Supabase global
const _sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true },
  db: { retry: false },
  global: { fetch: _glrFetchLimitado }
});

// Sends the session only to same-origin application API routes.
window.glrApiFetch = async function(input, init = {}) {
  const url = new URL(input, window.location.origin);
  if (url.origin !== window.location.origin || !url.pathname.startsWith('/api/')) throw new Error('Destino de API inválido');
  const { data } = await _sb.auth.getSession();
  if (!data?.session?.access_token) throw new Error('Sessão expirada. Entre novamente.');
  const headers = new Headers(init.headers || {});
  headers.set('Authorization', `Bearer ${data.session.access_token}`);
  return fetch(url.href, { ...init, headers });
};

// Chaves gerenciadas pelo sistema
const GLR_KEYS = [
  'glr_clientes', 'glr_gestores', 'glr_tarefas', 'glr_acoes', 'glr_produtos',
  'glr_produtos_cfg',   // Produtos: opções por cliente ({ clienteId: { porConta: true } } = custo separado por conta)
  'glr_sem_custo_venda', // monitor: por cliente, quantos produtos venderam em 90 dias e estão sem custo (tela Produtos → dashboard)
  'glr_alertas', 'glr_oportunidades', 'glr_projecoes', 'glr_dre',
  'glr_mc_vinculos', 'glr_mc_nicknames', 'glr_portal_configs',
  'glr_vendas_custos',  // custo de produto lançado no admin — precisa chegar no portal do cliente
  'glr_vendas_custo_catalogo', // custo unitário fixo por produto (SKU/itemId) — aplica a pedidos antigos e novos
  'glr_vendas_custo_historico', // custo a partir de uma data { chave: [[dia, valor]] } (js/custo-historico.js) — vale pela data da venda
  'glr_ncm_catalogo',   // NCM por anúncio (tela Produtos) — usado na emissão da nota fiscal
  'glr_aliquotas',      // % de imposto padrão por conta
  'glr_comissao_contas', // contas que NÃO contam comissão GLR ({ id: false })
  'glr_contas_inativas', // lojas desligadas ({ 'shopee:123': {nome, desde} }): fora da sync, alertas e listas
  'glr_margem_minima',   // margem mínima de lucro por conta (agente de Margem → ACOS alvo)
  'glr_metas',           // meta de faturamento por cliente (Gestores, Projeção, Plano de ação) — o Gerente lê no servidor
  'glr_metas_mes',       // meta de faturamento por mês { 'AAAA-MM': { clienteId: valor } } (Gestores; glr_metas é a vigente)
  'glr_metas_pedidos',   // meta de pedidos por cliente (Plano de ação)
  'glr_metas_tacos',     // teto de ADS (TACOS %) por cliente (Plano de ação) — os agentes de ADS não aceleram acima dele
  'glr_metas_data_combinada', // Data combinada: meta do dia de campanha por loja { 'AAAA-MM-DD': { 'mkt:conta': valor } }
  'glr_dc_semaforo',    // Data combinada: semáforo da % sobre meta (limites e cores) — igual para a equipe toda
  'glr_dc_score',       // Score da operação: pesos, faixas e cores do score de saúde das lojas — igual para a equipe toda
  'glr_executor',        // Agente executor: modo por cliente (como hoje/simulação/real), botões de emergência, frentes e limites — o portão lê no servidor
  'glr_contratos',       // contrato do cliente: perfil (crescer/equilíbrio/lucrar) e autonomia do agente — o agente lê no servidor
  'glr_plano_status',    // Plano de ação: ação feita / virou tarefa / descartada (Gerente de Conta)
  'glr_vendas_linhas',  // linhas extras de custo/desconto lançadas no admin
  'glr_fin_manual',     // lançamentos manuais do Financeiro (antes ficavam só no navegador de quem lançou)
  'glr_vendas_cache',   // pedidos já buscados na página Vendas — evita rebuscar em outro PC
  'glr_fin_cache',      // pedidos + ADS já buscados no Financeiro — evita rebuscar em outro PC
  'glr_mc_contas',      // lista de contas conectadas do Marketplace Connect
  'glr_analytics_dados', // painel executivo Analytics — meta/projeção/ADS por cliente (cache do mês)
  'glr_analytics_queda', // produtos em queda detectados pelo Analytics
  'glr_plano_acao',      // plano de ação (Analytics) — editorial, não vem de API
  'glr_checklist_diario', // checklist diário (Analytics) — editorial, não vem de API
  'glr_logs',            // log de alterações (auditoria) — quem mudou o quê
  'glr_retencao_acomp',    // Retenção — contato registrado com o cliente em risco
  'glr_expansao_ignorar',  // Expansão de canais — produtos marcados "Já existe" no canal
  'glr_copias_anuncio',    // Copiar anúncios — rascunhos de cópia entre lojas/canais e o que já foi criado
  'glr_track_ads_snap',    // Histórico de Alterações — último retrato de campanhas ADS por conta
  'glr_track_ads_log',     // Histórico de Alterações — mudanças de ADS detectadas
  'glr_track_precos_snap', // Histórico de Alterações — último preço visto por item, por conta
  'glr_track_precos_log',  // Histórico de Alterações — mudanças de preço detectadas
  'glr_track_prevenda_snap', // Histórico de Alterações — último estado de pré-venda visto por item, por conta
  'glr_track_prevenda_log',  // Histórico de Alterações — entradas/saídas de pré-venda detectadas
];

// Caches sincronizados (estão no banco): a cópia local pode sair quando o navegador fica sem espaço
const GLR_CACHES_SYNC = ['glr_fin_cache', 'glr_vendas_cache', 'glr_analytics_dados', 'glr_track_ads_snap', 'glr_track_precos_snap', 'glr_track_prevenda_snap', 'glr_track_ads_log', 'glr_track_precos_log', 'glr_track_prevenda_log'];

// ── Intercepta localStorage.setItem para sincronizar com Supabase ──
// Toda vez que qualquer parte do sistema salva no localStorage,
// automaticamente também salva no Supabase — sem alterar nenhum outro arquivo.
const _localSetItem = localStorage.setItem.bind(localStorage);
// O que não coube no navegador fica na MEMÓRIA desta aba (o banco tem a cópia oficial). Antes a lista de
// Produtos (2.400+ itens) não cabia, a tela abria vazia e cada custo lançado criava um produto duplicado
// que sumia ao recarregar (01/12/2026).
const _memLocal = {};
const _temMem = k => Object.prototype.hasOwnProperty.call(_memLocal, k);
const _reservaCustos = {}; // cópia de custos e produtos só desta aba, para quando o navegador não guardar
const _localGetItem = localStorage.getItem.bind(localStorage);
const _localRemoveItem = localStorage.removeItem.bind(localStorage);
// Troca getItem/setItem/removeItem do localStorage. No iPhone (Safari) e no Firefox, atribuir
// localStorage.setItem = ... não troca o método: vira um item gravado com esse nome e o método
// original continua valendo — por isso nada do que se salvava pelo iPhone subia para o banco
// (16 a 18/12/2026). Trocar no Storage.prototype, só para o localStorage, funciona em todos.
const _trocarMetodo = (nome, fn) => {
  if (typeof Storage !== 'undefined' && localStorage instanceof Storage) {
    const nativo = Storage.prototype[nome];
    Storage.prototype[nome] = function (...a) { return this === localStorage ? fn.apply(this, a) : nativo.apply(this, a); };
  } else localStorage[nome] = fn;
};
// limpa os itens que a troca antiga deixou gravados no Safari (eram só o texto da função)
for (const nome of ['getItem', 'setItem', 'removeItem']) { try { const v = _localGetItem(nome); if (v != null && /function/.test(v)) _localRemoveItem(nome); } catch (e) {} }
// Custos e pedidos do portal ficam apenas na aba autenticada. Nunca leem a cópia
// persistente global da equipe nem ficam disponíveis depois de uma troca de login.
const _chavesDadosPortal = new Set(['glr_vendas_custos','glr_vendas_custo_catalogo','glr_vendas_custo_historico','glr_aliquotas','glr_vendas_linhas','glr_vendas_cache','glr_fin_cache','glr_portal_produtos_cad']);
let _abaDadosPortal = new Map();
const _chaveDadosPortal = k => _chavesDadosPortal.has(k) || /^(glr_portal_vendas_v|glr_prod_anuncios_|glr_prod_var_v|glr_vm_dia_v)/.test(String(k));
function _limparDadosPortal(){
  _limparReservaCustos();
  _abaDadosPortal = new Map();
  for(const chave of _chavesDadosPortal) localStorage.removeItem(chave);
  for(const chave of Object.keys(localStorage)) {
    if(/^glr_portal_vendas_v|^glr_prod_anuncios_|^glr_prod_var_v|^glr_vendas_cache_cliente$|^glr_portal_contas_sel$/.test(chave))localStorage.removeItem(chave);
  }
}
_trocarMetodo('getItem', function(k) {
  if(window._portalConfig && _chaveDadosPortal(k))return _abaDadosPortal.get(k) ?? null;
  // custos e produtos lidos direto do banco nesta aba (glrGarantirCustos) valem acima da cópia do navegador,
  // que no celular ficava vazia ou pela metade (18/12/2026); toda gravação depois disso atualiza esta cópia
  if (Object.prototype.hasOwnProperty.call(_reservaCustos, k)) return _reservaCustos[k];
  if (_temMem(k)) return _memLocal[k];
  return _localGetItem(k);
});
_trocarMetodo('removeItem', function(k) { _abaDadosPortal.delete(k); delete _memLocal[k]; delete _reservaCustos[k]; return _localRemoveItem(k); });
// Navegador sem espaço (~5 MB): apaga caches que as telas refazem sozinhas (fora do GLR_KEYS)
// e tenta de novo; se ainda não couber, segue sem a cópia local em vez de travar a entrada.
function _guardarLocal(k, v) {
  if (Object.prototype.hasOwnProperty.call(_reservaCustos, k)) _reservaCustos[k] = String(v); // mantém a cópia do banco desta aba em dia
  try { _localSetItem(k, v); delete _memLocal[k]; return true; } catch (e) {
    if (!/quota/i.test(e.name + e.message)) throw e;
    // primeiro os caches só deste navegador; depois as cópias locais dos caches que também ficam no
    // banco (pedidos de Vendas/Financeiro, Analytics, retratos) — voltam sozinhos quando a tela precisa
    const ehCacheLocal = x => !GLR_KEYS.includes(x) && /_cache|^glr_prod_anuncios_|^glr_prod_var_v|_snap$|^glr_portal_vendas_v|^glr_vm_dia_v/.test(x); // glr_prod_var_v1: variações lidas na Shopee, a tela lê de novo
    const tam = x => (localStorage.getItem(x) || '').length;
    const caches = [
      ...Object.keys(localStorage).filter(x => x !== k && ehCacheLocal(x)).sort((a, b) => tam(b) - tam(a)),
      ...GLR_CACHES_SYNC.filter(x => x !== k && localStorage.getItem(x) != null).sort((a, b) => tam(b) - tam(a)),
    ];
    _localRemoveItem(k); // limpa apenas o disco; a cópia em memória continua válida
    for (const x of caches) {
      localStorage.removeItem(x);
      try { _localSetItem(k, v); delete _memLocal[k]; console.warn('[GLR] Navegador sem espaço: limpei caches locais para caber', k); return true; } catch (e2) {}
    }
    _memLocal[k] = String(v); // não coube: a aba segue com a versão certa na memória
    console.warn('[GLR] Sem espaço no navegador para', k, '— fica na memória desta aba');
    return true;
  }
}

// Gravação que falhou (banco ocupado / tempo esgotado): tenta de novo e, se não der, AVISA —
// antes o erro ficava só no console e o custo sumia quando o gestor recarregava a página.
let _gravando = 0;
window.addEventListener('beforeunload', e => { if (_gravando > 0) { e.preventDefault(); e.returnValue = ''; } }); // ainda salvando: o navegador pergunta antes de sair
async function _tentarGravar(key, fn) {
  _gravando++;
  try { return await _tentarGravar1(key, fn); } finally { _gravando--; }
}
async function _tentarGravar1(key, fn) {
  let ultimo;
  for (let t = 0; t < 4; t++) {
    try { const r = await fn(); if (!r?.error) return true; ultimo = r.error; }
    catch (e) { ultimo = e; }
    await new Promise(res => setTimeout(res, 1500 * (t + 1) + Math.random() * 800));
  }
  console.warn('[Supabase] Não gravou', key, ultimo?.message || ultimo);
  const nome = { glr_produtos: 'os produtos', glr_vendas_custo_catalogo: 'os custos', glr_vendas_custos: 'os custos', glr_ncm_catalogo: 'o NCM' }[key] || 'a alteração';
  try { if (typeof GLR !== 'undefined' && GLR.avisar) GLR.avisar(`Não consegui salvar ${nome} no servidor (banco ocupado). Não recarregue a página: tente salvar de novo em alguns segundos.`, 'erro'); } catch (e) {}
  return false;
}

// ── Listas compartilhadas por vários analistas: gravação ITEM A ITEM ──
// Antes, cada navegador subia a lista INTEIRA e sobrescrevia a do banco: quem
// estava com a cópia velha (aba aberta de um dia pro outro, notebook dormindo)
// apagava as ações registradas pelos outros. Agora: lê a lista atual do banco,
// aplica só o que mudou NESTE navegador (novos, editados e excluídos, pelo id)
// e grava o resultado. Uma gravação por vez por chave.
const CHAVES_POR_ITEM = ['glr_acoes', 'glr_tarefas', 'glr_produtos'];
const _baseSync = {};   // chave → última versão do banco que este navegador conhece
const _filaSync = {};   // chave → promessa da gravação em andamento
// chave → nº da última alteração feita NESTE navegador. A gravação que termina só devolve a versão do
// banco para a tela se ninguém alterou nada depois dela: senão apagava a variação digitada em seguida
// (custos de variação lançados um atrás do outro sumiam, 01/12/2026).
const _seqSync = {};
function _salvarMesclando(key, local, anterior) {
  const meuSeq = _seqSync[key] = (_seqSync[key] || 0) + 1;
  if (key === 'glr_acoes' && window.glrSalvarAcoes) {
    const base = new Map((_baseSync[key] || []).map(x => [String(x.id), x]));
    const changed = local.filter(x => !base.has(String(x.id)) || JSON.stringify(base.get(String(x.id))) !== JSON.stringify(x));
    if (!changed.length) return Promise.resolve();
    return window.glrSalvarAcoes(changed).catch(e => console.warn('[Relatórios] Lançamentos pendentes:', e.message));
  }
  _filaSync[key] = (_filaSync[key] || Promise.resolve()).then(() => _tentarGravar(key, async () => {
    const { data, error } = await _sb.from('glr_storage').select('dados').eq('chave', key).maybeSingle();
    if (error) return { error };
    const remoto = Array.isArray(data?.dados) ? data.dados : [];
    const base = Array.isArray(_baseSync[key]) ? _baseSync[key] : null;
    const idDe = x => (x && x.id != null) ? String(x.id) : null;
    const mapa = arr => new Map(arr.filter(idDe).map(x => [idDe(x), x]));
    const mB = mapa(base || []), mL = mapa(local), resultado = mapa(remoto);
    // Excluídos neste navegador: só o que ESTE navegador tinha (cópia local anterior) e tirou agora.
    // Antes comparava com a última versão do banco: cópia local atrasada (falta de espaço, aba antiga)
    // não tinha os produtos novos dos outros gestores e o sistema os apagava (01/12/2026: 213 produtos).
    const mA = mapa(Array.isArray(anterior) ? anterior : []);
    const excluidosAqui = [];
    if (base) for (const id of mB.keys()) if (mA.has(id) && !mL.has(id)) { resultado.delete(id); excluidosAqui.push(id); }
    // Produto excluído de propósito: registra antes de gravar (o banco só aceita tirar produto que está nessa lista)
    if (key === 'glr_produtos' && excluidosAqui.length) {
      const { data: ex } = await _sb.from('glr_storage').select('dados').eq('chave', 'glr_produtos_excluidos').maybeSingle();
      const lista = Array.isArray(ex?.dados) ? ex.dados : [];
      const agora = new Date().toISOString();
      const { error: e0 } = await _sb.from('glr_storage').upsert({ chave: 'glr_produtos_excluidos', dados: [...lista, ...excluidosAqui.map(id => ({ id, em: agora }))].slice(-5000), atualizado_em: agora }, { onConflict: 'chave' });
      if (e0) return { error: e0 };
    }
    // Novos ou editados neste navegador (item igual à versão conhecida não reescreve —
    // assim não ressuscita o que outra pessoa excluiu)
    // Editado AQUI = diferente do que esta aba tinha antes desta gravação (não do banco): aba com cópia
    // atrasada não regrava produto antigo por cima do custo que outro gestor acabou de lançar.
    const temAnterior = Array.isArray(anterior);
    for (const [id, item] of mL) {
      if (!temAnterior) { if (!resultado.has(id) && !mB.has(id)) resultado.set(id, item); continue; } // sem cópia anterior: só acrescenta novos
      const antes = mA.get(id);
      if (!antes) { if (!(mB.has(id) && !resultado.has(id))) resultado.set(id, item); continue; } // novo aqui (não ressuscita o que outro apagou)
      if (JSON.stringify(antes) !== JSON.stringify(item)) resultado.set(id, item);
    }
    // Itens sem id (formato antigo): mantém os do banco e acrescenta os novos daqui
    const semIdR = remoto.filter(x => !idDe(x)), vistos = new Set(semIdR.map(x => JSON.stringify(x)));
    const final = [...resultado.values(), ...semIdR, ...local.filter(x => !idDe(x) && !vistos.has(JSON.stringify(x)))];
    const { data: gravado, error: e2 } = await _sb.from('glr_storage').upsert({ chave: key, dados: final, atualizado_em: new Date().toISOString() }, { onConflict: 'chave' }).select('dados').maybeSingle();
    if (e2) return { error: e2 };
    // o banco pode manter a versão mais nova de algum produto (proteção contra cópia antiga): fica com a dele
    const salvo = Array.isArray(gravado?.dados) ? gravado.dados : final;
    _baseSync[key] = salvo;
    if (_seqSync[key] === meuSeq) _guardarLocal(key, JSON.stringify(salvo)); // alteração mais nova ainda na fila: ela grava e devolve
    if (typeof carregarDadosSalvos === 'function') carregarDadosSalvos();
    return {};
  })).catch(e => console.warn('[Supabase] Erro ao mesclar', key, e.message));
  return _filaSync[key];
}

// ── Mapas compartilhados (custo por anúncio, NCM): gravação CHAVE A CHAVE ──
// O catálogo de custos era salvo inteiro: com dois gestores lançando custo ao mesmo tempo, o
// último a salvar subia a cópia dele e apagava o que o outro acabou de lançar (dez/2026: 432
// custos de anúncio sumiram em uma semana). Agora: lê o mapa atual do banco, aplica só as chaves
// que mudaram NESTE navegador (novas, alteradas, apagadas) e grava o resultado.
const CHAVES_POR_CHAVE = ['glr_vendas_custo_catalogo', 'glr_vendas_custo_historico', 'glr_vendas_custos', 'glr_ncm_catalogo', 'glr_sem_custo_venda'];
const _ehMapa = v => v && typeof v === 'object' && !Array.isArray(v);
function _salvarMapaMesclando(key, local, anterior) {
  const meuSeq = _seqSync[key] = (_seqSync[key] || 0) + 1;
  const base = _ehMapa(_baseSync[key]) ? _baseSync[key] : null;
  _filaSync[key] = (_filaSync[key] || Promise.resolve()).then(() => _tentarGravar(key, async () => {
    const { data, error } = await _sb.from('glr_storage').select('dados').eq('chave', key).maybeSingle();
    if (error) return { error };
    const remoto = _ehMapa(data?.dados) ? data.dados : {};
    const final = { ...remoto };
    const igual = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    const ant = _ehMapa(anterior) ? anterior : {};
    if (base) for (const k of Object.keys(base)) if ((k in ant) && !(k in local)) delete final[k]; // apagadas AQUI (estavam na cópia local e saíram)
    for (const [k, v] of Object.entries(local)) {
      if (!_ehMapa(anterior)) { if (!(k in remoto)) final[k] = v; continue; } // sem cópia anterior: só acrescenta, não sobrescreve
      if (!(k in ant) || !igual(ant[k], v)) final[k] = v;      // novas/alteradas AQUI (comparado com a cópia desta aba)
    }
    const { error: e2 } = await _sb.from('glr_storage').upsert({ chave: key, dados: final, atualizado_em: new Date().toISOString() }, { onConflict: 'chave' });
    if (e2) return { error: e2 };
    _baseSync[key] = final;
    if (_seqSync[key] === meuSeq) _guardarLocal(key, JSON.stringify(final));
    return {};
  })).catch(e => console.warn('[Supabase] Erro ao mesclar', key, e.message));
  return _filaSync[key];
}

try { localStorage.removeItem('glr_mc_apikey'); } catch (e) {}

// A carteira é um registro compartilhado. Não confirme nem substitua a lista
// local antes de o banco aceitar uma alteração feita sobre a versão lida.
const _carteiraKey = 'glr_clientes';
function _carteiraJson(valor) {
  return JSON.stringify(valor, (_, x) => x && typeof x === 'object' && !Array.isArray(x)
    ? Object.fromEntries(Object.keys(x).sort().map(k => [k, x[k]])) : x);
}
let _carteiraVersao = -Infinity;
function _aplicarCarteira(row) {
  const versao = Date.parse(row?.atualizado_em);
  if (!Array.isArray(row?.dados) || !Number.isFinite(versao) || versao < _carteiraVersao) return false;
  _guardarLocal(_carteiraKey, JSON.stringify(row.dados));
  _carteiraVersao = versao;
  return true;
}
window.glrEditarCarteira = async function(alterar) {
  if (window._portalConfig || !window._glrAcessoPronto) throw new Error('Sessão da equipe indisponível.');
  _gravando++;
  try {
    const campos = 'chave,dados,atualizado_em';
    for (let tentativa = 0; tentativa < 5; tentativa++) {
      const { data: atual, error } = await _comPrazo(_sb.from('glr_storage').select(campos).eq('chave', _carteiraKey).single());
      if (error || !Array.isArray(atual?.dados) || !Number.isFinite(Date.parse(atual.atualizado_em))) throw new Error('Não consegui ler a carteira no servidor.');
      const dados = alterar(atual.dados);
      if (_carteiraJson(dados) === _carteiraJson(atual.dados)) {
        _aplicarCarteira(atual);
        if (typeof carregarDadosSalvos === 'function') carregarDadosSalvos();
        return;
      }
      const atualizado_em = new Date(Math.max(Date.now(), Date.parse(atual.atualizado_em) + 1)).toISOString();
      const { data: salvo, error: falha } = await _comPrazo(_sb.from('glr_storage').update({dados, atualizado_em})
        .eq('chave', _carteiraKey).eq('atualizado_em', atual.atualizado_em).select(campos).maybeSingle());
      if (falha) throw new Error('O servidor recusou a gravação da carteira.');
      if (!salvo) continue; // houve outra gravação entre ler e salvar; recalcule sobre a nova versão
      if (_carteiraJson(salvo.dados) !== _carteiraJson(dados)) throw new Error('O servidor retornou um resultado diferente. Confira o cadastro.');
      _aplicarCarteira(salvo);
      if (typeof carregarDadosSalvos === 'function') carregarDadosSalvos();
      return;
    }
    throw new Error('A carteira mudou durante a gravação. Tente novamente.');
  } finally { _gravando--; }
};

_trocarMetodo('setItem', function(key, value) {
  if(window._portalConfig && _chaveDadosPortal(key)){_abaDadosPortal.set(key,String(value));return;}
  if (key === 'glr_mc_apikey') { localStorage.removeItem(key); return; }
  if (key === _carteiraKey) return; // carteira só por glrEditarCarteira
  // cópia local ANTES desta gravação: é ela que diz o que este navegador realmente apagou
  let anterior = null;
  if (CHAVES_POR_ITEM.includes(key) || CHAVES_POR_CHAVE.includes(key)) { try { anterior = JSON.parse(localStorage.getItem(key) || 'null'); } catch (e) { anterior = null; } }
  _guardarLocal(key, value); // salva local (sem espaço: libera caches e tenta de novo; o banco recebe de qualquer jeito)
  if (GLR_KEYS.includes(key)) _esquecerVersao(key); // a próxima sincronização traz a versão oficial
  if (CHAVES_POR_ITEM.includes(key)) {
    let dados; try { dados = JSON.parse(value); } catch (e) { dados = null; }
    if (Array.isArray(dados)) { _salvarMesclando(key, dados, anterior); return; }
  }
  if (CHAVES_POR_CHAVE.includes(key)) {
    let dados; try { dados = JSON.parse(value); } catch (e) { dados = null; }
    if (_ehMapa(dados)) { _salvarMapaMesclando(key, dados, anterior); return; }
  }
  if (GLR_KEYS.includes(key)) {
    // Nem todo valor salvo é JSON — se JSON.parse falhar, sobe o valor cru mesmo
    let dados;
    try { dados = JSON.parse(value); } catch(e) { dados = value; }
    _sb.from('glr_storage')
      .upsert({ chave: key, dados, atualizado_em: new Date().toISOString() }, { onConflict: 'chave' })
      .then(({ error }) => { if (error) console.warn('[Supabase] Erro sync:', error.message); });
  }
});

// Converte o valor vindo do Supabase de volta pro formato que o localStorage
// espera: string simples fica como está, objeto/array vira JSON.stringify
const _paraLocalStorage = dados => typeof dados === 'string' ? dados : JSON.stringify(dados);

const CHAVES_MESCLAR_NA_1A_SYNC = ['glr_fin_manual', 'glr_metas']; // glr_metas: cada PC tinha as suas (não sincronizava)
// União profunda: objetos juntam as chaves dos dois lados; listas juntam os
// itens sem repetir; em valor simples conflitante fica o do banco.
function _mesclarProfundo(remoto, local) {
  const ehObj = v => v && typeof v === 'object' && !Array.isArray(v);
  if (Array.isArray(remoto) && Array.isArray(local)) {
    const vistos = new Set(remoto.map(x => JSON.stringify(x)));
    return [...remoto, ...local.filter(x => !vistos.has(JSON.stringify(x)))];
  }
  if (ehObj(remoto) && ehObj(local)) {
    const out = { ...local };
    for (const k of Object.keys(remoto)) out[k] = k in local ? _mesclarProfundo(remoto[k], local[k]) : remoto[k];
    return out;
  }
  return remoto !== undefined && remoto !== null ? remoto : local;
}

// ── Carrega os dados do Supabase para o localStorage local ──
// Antes baixava a tabela inteira (~12 MB) a cada entrada e a cada volta para a aba.
// Agora lê só a data de atualização de cada coleção (alguns KB) e baixa apenas o que
// mudou desde a última vez neste navegador ou não está guardado aqui. Os caches grandes
// (pedidos de Vendas/Financeiro, Analytics, retratos) descem depois, sem segurar a tela.
const GLR_VERSOES_KEY = 'glr_sync_versoes'; // { chave: atualizado_em } da última cópia baixada neste navegador
function _lerVersoes() {
  try { const v = JSON.parse(_localGetItem(GLR_VERSOES_KEY) || '{}'); return _ehMapa(v) ? v : {}; } catch (e) { return {}; }
}
function _gravarVersoes(v) { try { _localSetItem(GLR_VERSOES_KEY, JSON.stringify(v)); } catch (e) {} }
// Gravação feita neste navegador: a próxima sincronização baixa de novo a versão oficial
// (mesmo comportamento de antes, quando tudo era sobrescrito pelo banco).
function _esquecerVersao(chave) {
  const v = _lerVersoes();
  if (chave in v) { delete v[chave]; _gravarVersoes(v); }
}
// Quais chaves precisam descer agora: mudaram no banco, não estão neste navegador ou
// precisam da mescla da 1ª sincronização. Os caches sincronizados vão para depois.
function _planejarSync(remotas, versoes, temLocal, forcar) {
  const agora = [], depois = [], iguais = [];
  for (const r of remotas || []) {
    const k = r.chave;
    if (!k || k === 'glr_mc_apikey') continue;
    const mudou = !versoes[k] || versoes[k] !== r.atualizado_em || !temLocal(k) || forcar.includes(k);
    if (!mudou) { iguais.push(k); continue; }
    (GLR_CACHES_SYNC.includes(k) && !forcar.includes(k) ? depois : agora).push(k);
  }
  return { agora, depois, iguais };
}
async function _baixarChaves(chaves) {
  const out = [];
  // lotes pequenos: uma coleção grande não estoura o prazo de 20 s das outras
  for (let i = 0; i < chaves.length; i += 8) {
    const { data, error } = await _comPrazo(_sb.from('glr_storage').select('chave, dados, atualizado_em').in('chave', chaves.slice(i, i + 8)));
    if (error) throw new Error(GLR_CONEXAO_INDISPONIVEL);
    out.push(...(data || []));
  }
  return out;
}
function _aplicarLinhas(data, versoes) {
  // dados primeiro, caches por último: se faltar espaço, quem fica de fora é o cache
  data.sort((a, b) => GLR_CACHES_SYNC.includes(a.chave) - GLR_CACHES_SYNC.includes(b.chave));
  data.forEach(row => {
    // A chave do Tiops não volta para o navegador, mesmo se ainda estiver na tabela.
    if (row.chave === 'glr_mc_apikey') return;
    if (row.chave === _carteiraKey) { _aplicarCarteira(row); versoes[row.chave] = row.atualizado_em; return; }
    // Lista com gravação item a item que ainda está sendo gravada: não atropela
    if (CHAVES_POR_ITEM.includes(row.chave)) _baseSync[row.chave] = Array.isArray(row.dados) ? row.dados : [];
    if (CHAVES_POR_CHAVE.includes(row.chave)) _baseSync[row.chave] = _ehMapa(row.dados) ? row.dados : {};
    _guardarLocal(row.chave, _paraLocalStorage(row.dados));
    versoes[row.chave] = row.atualizado_em;
  });
}
// Coleção que não mudou: a base de mescla vem da cópia local (igual à do banco).
function _usarCopiaLocal(chave, versao) {
  let dados = null; try { dados = JSON.parse(localStorage.getItem(chave) || 'null'); } catch (e) { dados = null; }
  if (chave === _carteiraKey) { const v = Date.parse(versao); if (Number.isFinite(v) && v > _carteiraVersao) _carteiraVersao = v; return; }
  if (CHAVES_POR_ITEM.includes(chave)) _baseSync[chave] = Array.isArray(dados) ? dados : [];
  if (CHAVES_POR_CHAVE.includes(chave)) _baseSync[chave] = _ehMapa(dados) ? dados : {};
}
// Vendas não depende da cota do navegador nem calcula a margem com uma cópia parcial.
const _chavesReservaCustos = ['glr_vendas_custo_catalogo', 'glr_produtos'];
let _garantindoCustos = null, _geracaoReservaCustos = 0;
function _limparReservaCustos() {
  ++_geracaoReservaCustos;
  _garantindoCustos = null;
  for (const k of _chavesReservaCustos) delete _reservaCustos[k];
}
window.glrCustosVendas = function() {
  if (window._portalConfig || !window._glrAcessoPronto
     || !_chavesReservaCustos.every(k => Object.prototype.hasOwnProperty.call(_reservaCustos, k))) return null;
  return { catalogo: JSON.parse(_reservaCustos.glr_vendas_custo_catalogo), produtos: JSON.parse(_reservaCustos.glr_produtos) };
};
window.glrGarantirCustos = function() {
  if (window._portalConfig || !window._glrAcessoPronto) return Promise.resolve(false);
  if (_chavesReservaCustos.every(k => Object.prototype.hasOwnProperty.call(_reservaCustos, k))) return Promise.resolve(true);
  if (_garantindoCustos) return _garantindoCustos;
  const geracao = _geracaoReservaCustos;
  _garantindoCustos = (async () => {
    try {
      await Promise.all(_chavesReservaCustos.map(k => _filaSync[k]));
      const sequencias = _chavesReservaCustos.map(k => _seqSync[k]);
      const linhas = await Promise.all(_chavesReservaCustos.map(async (k, i) => {
        const { data, error } = await _comPrazo(_sb.from('glr_storage').select('chave, dados, atualizado_em').eq('chave', k), 50000);
        const row = data?.[0];
        if (error || row?.chave !== k || !(i === 0 ? _ehMapa(row.dados) : Array.isArray(row.dados))) throw new Error('Leitura incompleta dos custos');
        return row;
      }));
      if (geracao !== _geracaoReservaCustos || window._portalConfig || !window._glrAcessoPronto
        || _chavesReservaCustos.some((k, i) => _seqSync[k] !== sequencias[i])) return false;
      const versoes = _lerVersoes();
      for (const row of linhas) {
        const base = Date.parse(versoes[row.chave]) > Date.parse(row.atualizado_em) ? _baseSync[row.chave] : row.dados;
        _reservaCustos[row.chave] = _paraLocalStorage(base ?? row.dados);
        _baseSync[row.chave] = base ?? row.dados;
      }
      return true;
    } catch (e) {
      console.warn('[GLR] Não consegui buscar os custos:', e.message || e);
      return false;
    } finally {
      if (geracao === _geracaoReservaCustos) _garantindoCustos = null;
    }
  })();
  return _garantindoCustos;
};
let _cachesPendentes = null;
async function sincronizarDoSupabase() {
  const { data: remotas, error } = await _comPrazo(_sb.from('glr_storage').select('chave, atualizado_em'));
  if (error) throw new Error(GLR_CONEXAO_INDISPONIVEL);
  const versoes = _lerVersoes();
  const temLocal = k => localStorage.getItem(k) != null;
  const forcar = CHAVES_MESCLAR_NA_1A_SYNC.filter(k => !localStorage.getItem(`glr_migrado_${k}`));
  const plano = _planejarSync(remotas, versoes, temLocal, forcar);
  const data = plano.agora.length ? await _baixarChaves(plano.agora) : [];
  const porChave = new Map((remotas || []).map(r => [r.chave, r.atualizado_em]));
  plano.iguais.forEach(k => _usarCopiaLocal(k, porChave.get(k)));
  // Chaves que antes viviam só em cada navegador: na 1ª sincronização deste
  // navegador, MESCLA o que ele tinha com o que já está no banco (vindo de
  // outros PCs) em vez de sobrescrever — senão um PC apagaria os lançamentos
  // do outro. Roda uma vez por navegador.
  const mesclarDepois = [];
  for (const key of CHAVES_MESCLAR_NA_1A_SYNC) {
    const flag = `glr_migrado_${key}`;
    if (localStorage.getItem(flag)) continue;
    const localBruto = localStorage.getItem(key);
    const remoto = data.find(r => r.chave === key);
    if (localBruto != null && remoto) {
      try {
        remoto.dados = _mesclarProfundo(remoto.dados, JSON.parse(localBruto));
        mesclarDepois.push(key);
      } catch (e) { console.warn('[Supabase] Não mesclei', key, e.message); continue; }
    }
    _localSetItem(flag, '1');
  }
  if (data.length) {
    _aplicarLinhas(data, versoes);
    console.log(`[Supabase] ${data.length} coleções baixadas, ${plano.iguais.length} sem mudança.`);
  }
  _gravarVersoes(versoes);
  // Caches grandes: descem em seguida, sem segurar a tela (uma vez por vez).
  if (plano.depois.length && !_cachesPendentes) {
    _cachesPendentes = _baixarChaves(plano.depois).then(linhas => {
      const v = _lerVersoes(); _aplicarLinhas(linhas, v); _gravarVersoes(v);
    }).catch(e => console.warn('[Supabase] Caches ficam para a próxima:', e.message))
      .finally(() => { _cachesPendentes = null; });
  }
  // Chaves que já existiam localmente mas nunca foram salvas desde que entraram no
  // GLR_KEYS (ex: dado antigo cadastrado antes do sync existir) — empurra pro Supabase
  // uma única vez, re-chamando o setItem interceptado.
  // Sobe a versão mesclada pro banco (dispara o interceptor do setItem).
  mesclarDepois.forEach(key => localStorage.setItem(key, localStorage.getItem(key)));
  const chavesNoServidor = new Set((remotas || []).map(r => r.chave));
  GLR_KEYS.forEach(key => {
    if (chavesNoServidor.has(key)) return;
    const local = localStorage.getItem(key);
    if (local != null) localStorage.setItem(key, local); // dispara o interceptor, empurra pro Supabase
  });
}

// ── Aba que ficou aberta (notebook dormiu, tempo real caiu): ao voltar para ela
//    ou reconectar, recarrega tudo do banco — no máx. 1x por minuto ──
let _ultimaRessincronia = Date.now();
async function _ressincronizarSeVoltou() {
  if (document.visibilityState === 'hidden' || window._portalConfig || Date.now() - _ultimaRessincronia < 60000) return;
  _ultimaRessincronia = Date.now();
  try {
    await Promise.all(Object.values(_filaSync)); // termina o que estiver gravando antes
    const chavesTela = ['glr_tarefas', 'glr_acoes', 'glr_gestores', 'glr_clientes'];
    const antes = chavesTela.map(k => localStorage.getItem(k)).join('\u0000');
    await sincronizarDoSupabase();
    if (typeof carregarDadosSalvos === 'function') carregarDadosSalvos();
    // Só redesenha se algo mudou de verdade: trocar de aba e voltar redesenhava a tela toda (piscava)
    const mudou = chavesTela.map(k => localStorage.getItem(k)).join('\u0000') !== antes;
    if (mudou && typeof Router !== 'undefined' && Router.currentPage && typeof Router.resolve === 'function' && ['relatorios', 'timeline', 'tarefas'].includes(Router.currentPage)) Router.resolve();
  } catch (e) { console.warn('[Supabase] Ressincronia falhou:', e.message); }
}
document.addEventListener('visibilitychange', _ressincronizarSeVoltou);
window.addEventListener('online', _ressincronizarSeVoltou);
window.addEventListener('focus', _ressincronizarSeVoltou);

// ── Real-time: atualiza quando outro usuário salvar algo ──
function ativarRealtime() {
  _sb.channel('glr_changes')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'glr_storage' }, payload => {
      if (payload.new?.chave && payload.new?.dados != null) {
        if (payload.new.chave === 'glr_mc_apikey') return;
        if (CHAVES_POR_ITEM.includes(payload.new.chave)) _baseSync[payload.new.chave] = Array.isArray(payload.new.dados) ? payload.new.dados : [];
        if (CHAVES_POR_CHAVE.includes(payload.new.chave)) _baseSync[payload.new.chave] = _ehMapa(payload.new.dados) ? payload.new.dados : {};
        if (payload.new.chave === _carteiraKey) {
          if (!_aplicarCarteira(payload.new)) return;
        } else _guardarLocal(payload.new.chave, _paraLocalStorage(payload.new.dados));
        if (typeof carregarDadosSalvos === 'function') carregarDadosSalvos();
        // Mostra notificação discreta
        mostrarNotifSync(payload.new.chave);
      }
    })
    .subscribe();
}

function mostrarNotifSync(chave) {
  const mapa = {
    glr_clientes: 'Clientes', glr_gestores: 'Gestores', glr_tarefas: 'Tarefas',
    glr_projecoes: 'Projeções', glr_dre: 'DRE', glr_alertas: 'Alertas',
  };
  const nome = mapa[chave];
  if (!nome) return;
  const notif = document.createElement('div');
  notif.style.cssText = `
    position:fixed;bottom:20px;left:50%;transform:translateX(-50%);
    background:#16161f;border:1px solid rgba(99,102,241,0.3);border-radius:8px;
    padding:8px 16px;font-size:13px;color:#9192a8;z-index:9998;
    display:flex;align-items:center;gap:8px;box-shadow:0 4px 20px rgba(0,0,0,0.3);
    animation:fadeInUp 0.2s ease;
  `;
  notif.innerHTML = `<span style="width:6px;height:6px;border-radius:50%;background:#10b981;flex-shrink:0;"></span> ${nome} atualizados por outro usuário`;
  document.body.appendChild(notif);
  setTimeout(() => notif.remove(), 3000);
}

// ── Página de Vendas (institucional, aparece antes do login) ──
const WHATSAPP_NUMERO = '5517992117263';

// ── Tela de Login ─────────────────────────────────────────────
function mostrarLogin(erroMsg) {
  document.getElementById('glr-login-overlay')?.remove();
  document.getElementById('glr-vendas-overlay')?.remove();

  const overlay = document.createElement('div');
  overlay.id = 'glr-login-overlay';
  overlay.innerHTML = `
    <section class="glr-auth-card" aria-labelledby="glr-auth-title">
      <button class="glr-auth-back" onclick="window.location.href='/landing.html'">← Voltar</button>
      <div class="glr-auth-mark"><img class="glr-brand-dark" src="/img/brand/glr-consultoria-white.svg" alt="GLR Consultoria" width="205" height="90"><img class="glr-brand-light" src="/img/brand/glr-consultoria.svg" alt="GLR Consultoria" width="205" height="90"></div>
      <h1 id="glr-auth-title">Seu próximo resultado<br>começa aqui.</h1>
      <p class="glr-auth-lead">Entre no seu Centro de Operações.</p>
      ${erroMsg ? `<div class="glr-auth-error" role="alert"></div>` : ''}
      <div class="glr-auth-field"><label for="glr-email">E-mail</label>
        <input id="glr-email" type="email" placeholder="seu@email.com" autocomplete="email" autocapitalize="none" spellcheck="false"></div>
      <div class="glr-auth-field"><label for="glr-senha">Senha</label>
        <input id="glr-senha" type="password" placeholder="Sua senha" autocomplete="current-password" onkeydown="if(event.key==='Enter') window.fazerLogin()"></div>
      <div class="glr-auth-recovery"><a href="#" onclick="event.preventDefault();window.esqueciSenha()">Esqueci minha senha</a></div>
      <button id="glr-login-btn" onclick="window.fazerLogin()">Entrar</button>
      <p class="glr-auth-foot"><a class="glr-auth-privacy" href="/politica-de-privacidade">Política de Privacidade</a></p>
    </section>`;
  // Error text is data, not markup (also covers password recovery messages).
  if (erroMsg) overlay.querySelector('.glr-auth-error').textContent = String(erroMsg);
  document.body.appendChild(overlay);
  setTimeout(() => document.getElementById('glr-email')?.focus(), 100);
}

// ── Fazer Login ───────────────────────────────────────────────
window.fazerLogin = async function() {
  const email = document.getElementById('glr-email')?.value?.trim();
  const senha = document.getElementById('glr-senha')?.value;
  const btn   = document.getElementById('glr-login-btn');

  if (!email || !senha) { mostrarLogin('Preencha e-mail e senha.'); return; }

  if (btn) { btn.textContent = 'Entrando...'; btn.disabled = true; btn.style.opacity = '0.7'; }

  try {
  const { data, error } = await _comPrazo(_sb.auth.signInWithPassword({ email, password: senha }));

  if (error) {
    // mostra o motivo de verdade: "e-mail não confirmado" aparecia como senha errada
    const m = String(error.message || '');
    mostrarLogin(/not confirmed/i.test(m) ? 'Este e-mail ainda não foi confirmado. Abra o e-mail de confirmação que o sistema enviou (veja também o spam) e tente de novo.'
      : /invalid login credentials/i.test(m) ? 'E-mail ou senha incorretos. Se esqueceu a senha, use "Esqueci minha senha".'
      : /rate limit|too many/i.test(m) ? 'Muitas tentativas seguidas. Espere alguns minutos e tente de novo.'
      : 'Não consegui entrar: ' + m);
    return;
  }

  // Verifica tipo ANTES de expor qualquer conteúdo
  const portalCfg = await _detectarPortalCliente(email);
  if (portalCfg?.bloqueado) return; // acesso do portal desativado: já saiu e mostrou o aviso
  await _sincronizarPushDaSessao(data?.session);

  document.getElementById('glr-login-overlay')?.remove();

  if (portalCfg) {
    window._glrAcessoPronto = true;
    _ocultarLoadingInicial();
    // Cliente do portal — NÃO sincroniza dados admin, NÃO ativa realtime admin
    atualizarSidebarUsuario();
    if (typeof window._initPortalCliente === 'function') await window._initPortalCliente(portalCfg);
    return;
  }

  // Admin GLR — limpa qualquer estado do portal e inicia normalmente
  window._portalConfig = null;
  window._glrEmailEquipe = data?.session?.user?.email || '';
  await sincronizarDoSupabase();
  window._glrAcessoPronto = true;
  _ocultarLoadingInicial();
  ativarRealtime();
  window.glrRecuperarAcoesPendentes?.().catch(()=>{});
  atualizarSidebarUsuario();
  if (typeof carregarDadosSalvos === 'function') carregarDadosSalvos();
  if (typeof Router !== 'undefined') {
    const rotasPortal = ['portal-dashboard','portal-vendas','curva-abc'];
    const hashAtual = window.location.hash.replace('#','');
    if (rotasPortal.includes(hashAtual)) Router.navigate('dashboard');
    else if (typeof Router.resolve === 'function') Router.resolve();
  }
  if (typeof atualizarBadges === 'function') atualizarBadges();
  } catch (e) {
    window._glrAcessoPronto = false;
    _mostrarConexaoIndisponivel();
  }
};

// ── Esqueci minha senha ───────────────────────────────────────
// Manda o e-mail de troca de senha do Supabase; o link volta para o site, o
// Supabase avisa PASSWORD_RECOVERY e abrimos a tela para definir a nova senha.
window.esqueciSenha = async function() {
  const email = document.getElementById('glr-email')?.value?.trim();
  if (!email) { mostrarLogin('Digite seu e-mail no campo acima e clique de novo em "Esqueci minha senha".'); return; }
  const { error } = await _sb.auth.resetPasswordForEmail(email, { redirectTo: window.location.origin + '/' });
  mostrarLogin(error ? 'Não consegui enviar o e-mail: ' + error.message : `Se ${email} tiver acesso, chega em instantes um e-mail com o link para criar uma nova senha (veja também o spam).`);
  setTimeout(() => { const i = document.getElementById('glr-email'); if (i) i.value = email; }, 50);
};
function mostrarNovaSenha(msg) {
  document.getElementById('glr-nova-senha')?.remove();
  const o = document.createElement('div');
  o.id = 'glr-nova-senha';
  o.innerHTML = `<section class="glr-auth-card" aria-labelledby="glr-recovery-title">
    <div class="glr-auth-mark"><img class="glr-brand-dark" src="/img/brand/glr-consultoria-white.svg" alt="GLR Consultoria" width="205" height="90"><img class="glr-brand-light" src="/img/brand/glr-consultoria.svg" alt="GLR Consultoria" width="205" height="90"></div>
    <h1 id="glr-recovery-title">Criar nova senha</h1>
    <p class="glr-auth-lead">Use pelo menos 8 caracteres.</p>
    ${msg ? '<div class="glr-auth-error" role="alert"></div>' : ''}
    <div class="glr-auth-field"><label for="glr-nova-1">Nova senha</label><input id="glr-nova-1" type="password" placeholder="Nova senha" autocomplete="new-password"></div>
    <div class="glr-auth-field"><label for="glr-nova-2">Confirme a senha</label><input id="glr-nova-2" type="password" placeholder="Repita a nova senha" autocomplete="new-password" onkeydown="if(event.key==='Enter') window.salvarNovaSenha()"></div>
    <button class="glr-auth-submit" onclick="window.salvarNovaSenha()">Salvar nova senha</button>
  </section>`;
  if (msg) o.querySelector('.glr-auth-error').textContent = String(msg);
  document.body.appendChild(o);
  setTimeout(() => document.getElementById('glr-nova-1')?.focus(), 100);
}
window.salvarNovaSenha = async function() {
  const a = document.getElementById('glr-nova-1')?.value || '', b = document.getElementById('glr-nova-2')?.value || '';
  if (a.length < 8) { mostrarNovaSenha('A senha precisa ter pelo menos 8 caracteres.'); return; }
  if (a !== b) { mostrarNovaSenha('As duas senhas não são iguais.'); return; }
  const { error } = await _sb.auth.updateUser({ password: a });
  if (error) { mostrarNovaSenha('Não consegui salvar: ' + error.message); return; }
  document.getElementById('glr-nova-senha')?.remove();
  await _sairDaSessaoGLR('global'); // senha nova: encerra o login em todos os aparelhos
  mostrarLogin('Senha alterada. Entre com a nova senha.');
};
async function _sincronizarPushDaSessao(sessao) {
  if (typeof PushNotif === 'undefined') return;
  try { await _comPrazo(PushNotif.sincronizarSessao(sessao?.user?.id), 2500); } catch (e) {}
}
// Sair encerra só este aparelho. O mesmo login (ex.: cliente do portal usado pela
// equipe e pela loja) seguia aberto em outros aparelhos e o signOut padrão (global)
// derrubava todos — a loja via "Faça login para continuar" ao confirmar custo (Expresso 11/12/2026).
async function _sairDaSessaoGLR(escopo = 'local') {
  if (typeof PushNotif !== 'undefined') {
    try { await _comPrazo(PushNotif.desativar(), 3500); } catch (e) {}
  }
  return _sb.auth.signOut({ scope: escopo });
}
// O servidor recusou a sessão (encerrada em outro aparelho ou expirada): volta ao login
// com aviso, em vez de deixar a tela aberta respondendo "Faça login" a cada clique.
window.glrSessaoEncerrada = async function() {
  if (window._glrSessaoEncerrando) return;
  window._glrSessaoEncerrando = true;
  try {
    window._portalConfig = null;
    _limparDadosPortal();
    try { await _sb.auth.signOut({ scope: 'local' }); } catch (e) {}
    mostrarLogin('Sua sessão foi encerrada. Entre novamente para continuar.');
  } finally { window._glrSessaoEncerrando = false; }
};
_sb.auth.onAuthStateChange(ev => {
  if (ev === 'PASSWORD_RECOVERY') mostrarNovaSenha();
  // Também limpa o dispositivo quando a sessão é encerrada em outra aba.
  if (ev === 'SIGNED_OUT') { _limparReservaCustos(); void _sincronizarPushDaSessao(null); }
  if (ev === 'SIGNED_OUT' && window._portalConfig) {
    window._portalConfig = null;
    window._glrAcessoPronto = false;
    _limparDadosPortal();
    mostrarLogin();
  }
});

// ── Fazer Logout ──────────────────────────────────────────────
window.fazerLogout = async function() {
  window._portalConfig = null;
  _limparDadosPortal();
  await _sairDaSessaoGLR();
  _carteiraVersao = -Infinity;
  GLR_KEYS.forEach(k => localStorage.removeItem(k));
  mostrarLogin();
};

// ── Atualiza sidebar com info do usuário logado ───────────────
async function atualizarSidebarUsuario() {
  const { data: { user } } = await _sb.auth.getUser();
  if (!user) return;

  const emailCurto = user.email.split('@')[0];
  const iniciais   = emailCurto.slice(0,2).toUpperCase();

  const avatar = document.querySelector('#sidebar .user-avatar');
  const nome   = document.querySelector('#sidebar .user-info strong');
  const cargo  = document.querySelector('#sidebar .user-info span');
  const headerAvatar = document.querySelector('#header .header-actions div[style*="border-radius:50%"]');

  if (avatar) avatar.textContent = iniciais;
  if (nome)   nome.textContent   = emailCurto;
  if (cargo)  cargo.textContent  = user.email;
  if (headerAvatar) headerAvatar.textContent = iniciais;
}

// ── Revela o app e remove o overlay de loading ──
// O overlay e o #app{visibility:hidden} estão no HTML/CSS, bloqueando desde o início.
function _ocultarLoadingInicial() {
  document.getElementById('glr-loading-inicial')?.remove();
  const app = document.getElementById('app');
  if (app) app.style.visibility = 'visible';
}

function _mostrarConexaoIndisponivel() {
  window._glrAcessoPronto = false;
  document.getElementById('glr-loading-inicial')?.remove();
  const app = document.getElementById('app'); if (app) app.style.visibility = 'hidden';
  document.getElementById('glr-login-overlay')?.remove();
  const overlay = document.createElement('div'); overlay.id = 'glr-login-overlay';
  overlay.innerHTML = `<section class="glr-auth-card" aria-labelledby="glr-conexao-title">
    <div class="glr-auth-mark"><img class="glr-brand-dark" src="/img/brand/glr-consultoria-white.svg" alt="GLR Consultoria" width="205" height="90"><img class="glr-brand-light" src="/img/brand/glr-consultoria.svg" alt="GLR Consultoria" width="205" height="90"></div>
    <h1 id="glr-conexao-title">Conexão indisponível</h1>
    <p class="glr-auth-lead" role="alert">Não foi possível conectar aos dados agora. Sua sessão e seus lançamentos locais foram mantidos.</p>
    <button class="glr-auth-submit" onclick="window.location.reload()">Tentar novamente</button>
  </section>`;
  document.body.appendChild(overlay);
}

// ── Inicialização ─────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', async () => {
  // O overlay e #app{visibility:hidden} já estão no HTML — não precisamos criar nada.
  // Qualquer erro aqui revelaria uma tela em branco; o try/finally garante fallback.
  try {
    const { data: { session } } = await _comPrazo(_sb.auth.getSession(), 12000);

    if (!session) {
      await _sincronizarPushDaSessao(null);
      // Sem sessão: só mostra o login direto se veio da própria landing (?login=1) —
      // senão manda pra landing.html, que é a ÚNICA versão da página de vendas agora.
      // Antes existia uma cópia inteira da landing embutida aqui (mostrarVendas()),
      // que ficava desatualizada toda vez que só o landing.html era editado.
      if (new URLSearchParams(window.location.search).get('login') === '1') {
        _ocultarLoadingInicial();
        mostrarLogin();
        return;
      }
      window.location.replace('/landing.html');
      return;
    }

    const userEmail = session.user?.email || '';

    // Verifica tipo ANTES de sincronizar qualquer dado admin
    const portalCfg = await _detectarPortalCliente(userEmail);
    if (portalCfg?.bloqueado) { _ocultarLoadingInicial(); return; }
    await _sincronizarPushDaSessao(session);

    if (portalCfg) {
      window._glrAcessoPronto = true;
      // Cliente do portal — NUNCA sincroniza dados admin, NUNCA ativa realtime admin
      _ocultarLoadingInicial();
      atualizarSidebarUsuario();
      if (typeof window._initPortalCliente === 'function') await window._initPortalCliente(portalCfg);
      return;
    }

    // Admin GLR — limpa qualquer estado do portal e inicia normalmente
    window._portalConfig = null;
    window._glrEmailEquipe = userEmail;
    await sincronizarDoSupabase();
    window._glrAcessoPronto = true;
    if (typeof carregarDadosSalvos === 'function') carregarDadosSalvos();
    ativarRealtime();
  window.glrRecuperarAcoesPendentes?.().catch(()=>{});
    _ocultarLoadingInicial();
    atualizarSidebarUsuario();
    if (typeof Router !== 'undefined') {
      const rotasPortal = ['portal-dashboard','portal-vendas','curva-abc'];
      const hashAtual = window.location.hash.replace('#','');
      if (rotasPortal.includes(hashAtual)) Router.navigate('dashboard');
      else Router.resolve?.();
    }

  } catch (err) {
    console.error('[GLR] Erro na inicialização:', err);
    _mostrarConexaoIndisponivel();
  }
});

// ── Detecta se email é de cliente do portal ───────────────────
async function _detectarPortalCliente(email) {
  const { data: access, error } = await _comPrazo(_sb.rpc('glr_acesso'));
  // Falha de infraestrutura não é acesso negado: mantém sessão e dados locais.
  if (error) throw new Error(GLR_CONEXAO_INDISPONIVEL);
  if (!error && access?.role === 'staff') return null;
  if (!error && access?.role === 'portal' && access.portal) return access.portal;
  await _sairDaSessaoGLR();
  _carteiraVersao = -Infinity;
  GLR_KEYS.forEach(k => localStorage.removeItem(k));
  mostrarLogin(error ? 'Não foi possível verificar suas permissões. Tente novamente.' : 'Acesso não autorizado ou desativado. Fale com a GLR Consultoria.');
  return { bloqueado: true };
}

// ── Versão nova publicada: avisa e recarrega a aba sozinha ────
// Aba aberta desde cedo continuava com o sistema antigo (e as correções só valiam após F5).
// A cada 2 min (e ao voltar para a aba) compara os scripts da página publicada com os desta aba.
(function glrVigiarVersao() {
  const assinatura = srcs => srcs.filter(s => /(^|\/)js\/[^?]+\?v=/.test(s)).map(s => s.replace(/^.*?js\//, '')).sort().join('|');
  if (!/^\/(index\.html)?$/.test(location.pathname)) return; // só o sistema (index.html)
  let minha = null; // lida depois da página carregar: os scripts abaixo deste ainda não existem agora
  let avisado = false, ultima = 0;
  // Telas com trabalho ainda não enviado (oferta relâmpago montada, aplicação em massa no meio)
  // se registram em window.glrTrabalhoAberto: a função devolve o que está aberto, ou nada.
  // Enquanto houver, a contagem para (11/12/2026: a publicação do dia recarregou a aba e
  // apagou a oferta relâmpago que estava sendo montada).
  window.glrTrabalhoAberto = window.glrTrabalhoAberto || new Set();
  function ocupado() {
    for (const f of window.glrTrabalhoAberto) { try { const t = f(); if (t) return String(t); } catch (e) {} }
    return null;
  }
  async function recarregar() {
    try { await Promise.all(Object.values(_filaSync)); } catch (e) {} // termina de salvar antes
    if (_gravando > 0) { setTimeout(recarregar, 2000); return; }
    location.reload();
  }
  function avisar() {
    if (avisado) return; avisado = true;
    const el = document.createElement('div');
    el.id = 'glr-nova-versao';
    el.setAttribute('role', 'status');
    el.style.cssText = 'position:fixed;left:50%;bottom:calc(20px + env(safe-area-inset-bottom,0px));transform:translateX(-50%);z-index:99999;background:#1e293b;color:#fff;padding:12px 16px;border-radius:10px;box-shadow:0 6px 24px rgba(0,0,0,.3);display:flex;gap:12px;align-items:center;font-size:14px;max-width:calc(100vw - 32px)';
    el.innerHTML = '<span>Nova versão do sistema. Atualizando em <b id="glr-nv-seg">60</b>s…</span><button type="button" style="background:#6366f1;color:#fff;border:0;border-radius:6px;padding:6px 12px;cursor:pointer;font-weight:600">Atualizar agora</button>';
    el.querySelector('button').onclick = recarregar;
    document.body.appendChild(el);
    let s = 60;
    const txt = el.querySelector('span');
    const t = setInterval(() => {
      // não recarrega no meio de um campo sendo digitado: espera sair dele
      const digitando = document.activeElement && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
      // nem com trabalho aberto na tela: espera terminar (o botão continua atualizando na hora)
      const aberto = ocupado();
      if (aberto) { s = 15; txt.textContent = `Nova versão do sistema. Atualizo quando você terminar: ${aberto}.`; return; }
      if (!document.getElementById('glr-nv-seg')) txt.innerHTML = 'Nova versão do sistema. Atualizando em <b id="glr-nv-seg"></b>s…';
      if (!digitando) s--;
      const n = document.getElementById('glr-nv-seg'); if (n) n.textContent = Math.max(s, 0);
      if (s <= 0) { clearInterval(t); recarregar(); }
    }, 1000);
  }
  async function conferir() {
    if (!minha) minha = assinatura([...document.querySelectorAll('script[src]')].map(s => s.getAttribute('src')));
    if (!minha || avisado || Date.now() - ultima < 60000) return;
    ultima = Date.now();
    try {
      const r = await fetch('/index.html?_=' + Date.now(), { cache: 'no-store' });
      if (!r.ok) return;
      const html = await r.text();
      const nova = assinatura([...html.matchAll(/<script[^>]+src="([^"]+)"/g)].map(m => m[1]));
      if (nova && nova !== minha) avisar();
    } catch (e) {}
  }
  setInterval(conferir, 120000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') conferir(); });
})();
