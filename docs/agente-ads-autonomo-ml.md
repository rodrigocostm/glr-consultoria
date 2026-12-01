# Agente de ADS autônomo — Mercado Livre (via Adman)

Código: `api/_agente-ml-adman.js` (regras), `api/_adman.js` (conexão com a Adman), rodada `?rodada=adman` em `api/agente-cron.js`, disparada às **09:00** (Brasília) por `api/sync-dados.js`. Tela: Agente ML, cartão **Automação Adman** de cada conta.

Decisão do dono em 30/11/2026: no ML a automação passa a ser pela Adman ("vai ser a automação, porque a Adman está liberando"). O copiloto antigo (`api/_agente-ml.js`, via Tiops) continua só sugerindo (`ML_SO_SUGERIR`).

Igual ao agente da Shopee: analisa as campanhas uma vez por dia e **age sozinho dentro dos limites abaixo**, só nas contas em modo automático. Cada ação (ou simulação) fica em `glr_agente_log` com `origem='adman'`, o motivo, o valor **antes** e **depois** e as métricas que levaram à decisão, e aparece no Registro da conta.

## Ligar, desligar, simular, parar tudo

Tabela `glr_ads_autonomo` (uma linha por conta, `supabase-ads-autonomo.sql`), mexida pela tela:

| Na tela | Na tabela | Efeito |
|---|---|---|
| Ligar em simulação | `ligado=true, modo='simulacao'` | só registra o que faria (`resultado='simulado'`) |
| Passar para automático | `ligado=true, modo='execucao'` | aplica no ML pela Adman (`executado` ou `erro`); pede confirmação |
| Desligar | `ligado=false` | não lê nem mexe em nada da conta |
| Parar tudo | `ligado=false` em todas | desliga a automação de todas as contas de uma vez |

`limites` (json) sobrescreve qualquer limite abaixo só para essa conta. Qualquer modo diferente de `execucao` é tratado como simulação.
Chave de emergência no servidor: `ADS_AUTONOMO_DESLIGADO=1` no Vercel desliga para todas as contas.
Teste manual: `/api/agente-cron?rodada=adman&simular=1` (nunca aplica, mesmo em modo automático).

## Conectar a Adman

Na tela **ADS e promoções → ADS Mercado Livre**, abra uma conta: o cartão **Automação Adman** tem o botão **Conectar Adman**. Ele faz o mesmo login que o conector do claude.ai (`api/adman-oauth.js`): descoberta OAuth do MCP da Adman (`https://mcp.ad-man.io/v1/mcp`), registro dinâmico do cliente, login com PKCE e troca por access + refresh token. O acesso fica em `glr_config_privada` (chave `adman_oauth`, só o servidor lê) e vale para o sistema todo; `api/_adman.js` renova sozinho antes de vencer e tenta de novo uma vez se a Adman responder 401. O botão Desconectar apaga o acesso.

Alternativa: se a Adman fornecer uma chave fixa, `ADMAN_MCP_TOKEN` no Vercel tem prioridade (e `ADMAN_MCP_URL` troca o endereço, se precisar). Para trocar o endereço de retorno do login: `ADMAN_OAUTH_REDIRECT_URI` (padrão: `https://<domínio>/api/adman-oauth`).

A conta da Adman precisa do plano **Agentic Pro**; sem ele a Adman recusa tudo e a rodada para avisando, sem mexer em nada.

## O que ele pode fazer

| # | Ação | Quando | Limite |
|---|---|---|---|
| 1 | Pausar anúncio | 14 dias com gasto ≥ R$ 50, ≥ 80 cliques e **zero venda** | máx. 3 pausas/dia por conta |
| 2 | Pausar campanha | 14 dias com gasto ≥ R$ 100 e zero venda, campanha com ≥ 14 dias | idem |
| 3 | Apertar ROAS alvo | ACOS 7 dias > alvo × 1,3 (com ≥ R$ 70 e ≥ 3 vendas) | +20% por vez, nunca acima de 35 |
| 4 | Soltar ROAS alvo | ACOS < alvo × 0,7, perde ≥ 50% por ranking e TACOS da conta ≤ meta | −10% por vez; ACOS alvo nunca acima de meta × 1,5; ROAS nunca abaixo de 4 |
| 5 | Subir orçamento | perde ≥ 10% das impressões por verba, ACOS ≤ alvo e TACOS da conta ≤ meta | +20%/dia; soma das campanhas ≤ R$ 1.000/dia |
| 6 | Baixar orçamento | ACOS > 2× alvo e ROAS já no máximo | −20%/dia; nunca abaixo de R$ 10/dia |

Regras gerais: no máximo **6 ações por dia** por conta, **uma ação por campanha por dia**, e a mesma campanha ou anúncio só é mexida de novo **3 dias depois**. Datas em `limites.datas_congeladas` só observam.

## O que ele nunca faz

Criar campanha, reativar campanha ou anúncio pausado, mover anúncio entre campanhas, mexer em campanha pausada ou eliminada, mudar regra de anúncio, aceitar ou rejeitar alertas da Adman.

## Piloto

Expresso Móveis (`802228249`), meta de ACOS 6% (de `glr_agente_config`), começa **ligado em simulação**. Passar para automático só com o ok do dono.
