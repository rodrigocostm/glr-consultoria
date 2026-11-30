# Agente de ADS do Mercado Livre via Adman (consultivo)

Código: `api/_agente-ml-adman.js` (regras), `api/_adman.js` (conexão com a Adman), rodada `?rodada=adman` em `api/agente-cron.js`, disparada às **09:00** (Brasília) por `api/sync-dados.js`.

Lê as campanhas do ML pela Adman uma vez por dia e **só sugere**. Nada é aplicado no Mercado Livre: no ML não há autonomia (decisão do dono em 29/11/2026, a mesma regra do `ML_SO_SUGERIR` do copiloto em `api/_agente-ml.js`). O arquivo do agente não tem nenhuma chamada de escrita para a Adman, e um teste garante isso.

Cada sugestão fica em `glr_agente_log` com `origem='adman'`, `resultado='sugerido'`, o motivo, o valor **atual** e o **sugerido** e as métricas que levaram a ela. Aparece no histórico do Agente como "Agente ADS ML (Adman)" com o selo "Sugestão (aplicar no painel)". A equipe aplica no painel da Adman ou do ML se concordar.

## O que falta para funcionar

1. **Plano Agentic Pro na Adman.** Desde 28/11/2026 a Adman recusa tudo com "o MCP da AdMan faz parte do plano Agentic Pro e este usuário não tem". Ativa no perfil da Adman → Plano (agências pedem à Adman). Enquanto isso, a rodada responde `skip` dizendo isso e não lê nenhuma conta.
2. **Variáveis no Vercel:** `ADMAN_MCP_URL` (endereço do MCP da Adman) e `ADMAN_MCP_TOKEN` (chave). Sem elas a rodada responde `skip`.

## Ligar e desligar

Tabela `glr_ads_autonomo` (uma linha por conta, `supabase-ads-autonomo.sql`):

| Campo | Efeito |
|---|---|
| `ligado = false` | chave de desligar: não lê nada da conta |
| `adman_cust_id` | custId na Adman (vazio = usa `conta_id`) |
| `limites` (json) | sobrescreve qualquer limite abaixo só para essa conta |
| `modo` | ignorado pelo código (sempre consultivo) |

Chave geral: `ADS_AUTONOMO_DESLIGADO=1` no Vercel desliga para todas as contas.
Teste manual: `/api/agente-cron?rodada=adman&simular=1` (devolve as sugestões sem gravar).

## O que ele pode sugerir

| # | Sugestão | Quando | Limite |
|---|---|---|---|
| 1 | Pausar anúncio | 14 dias com gasto ≥ R$ 50, ≥ 80 cliques e **zero venda** | máx. 3 pausas/dia por conta |
| 2 | Pausar campanha | 14 dias com gasto ≥ R$ 100 e zero venda, campanha com ≥ 14 dias | idem |
| 3 | Apertar ROAS alvo | ACOS 7 dias > alvo × 1,3 (com ≥ R$ 70 e ≥ 3 vendas) | +20% por vez, nunca acima de 35 |
| 4 | Soltar ROAS alvo | ACOS < alvo × 0,7, perde ≥ 50% por ranking e TACOS da conta ≤ meta | −10% por vez; ACOS alvo nunca acima de meta × 1,5; ROAS nunca abaixo de 4 |
| 5 | Subir orçamento | perde ≥ 10% das impressões por verba, ACOS ≤ alvo e TACOS da conta ≤ meta | +20%/dia; soma das campanhas ≤ R$ 1.000/dia |
| 6 | Baixar orçamento | ACOS > 2× alvo e ROAS já no máximo | −20%/dia; nunca abaixo de R$ 10/dia |

No máximo **6 sugestões por dia** por conta, uma por campanha, e a mesma campanha ou anúncio só recebe nova sugestão **3 dias depois**. Datas em `limites.datas_congeladas` só observam.

Nunca sugere: criar campanha, reativar campanha ou anúncio pausado, mover anúncio entre campanhas, mexer em campanha pausada ou eliminada, mudar regra de anúncio, aceitar ou rejeitar alertas da Adman.

## Piloto

Expresso Móveis (`802228249`), meta de ACOS 6% (de `glr_agente_config`), ligado.
