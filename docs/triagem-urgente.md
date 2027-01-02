# Triagem urgente

Agente interno que percebe problema urgente do cliente pouco depois de aparecer, investiga com os dados que o sistema já tem e entrega ao gestor uma tarefa pronta.

## O que faz

A cada 15 minutos, junto da sincronização (`api/sync-dados.js` → `api/agente-cron.js?rodada=triagem`), olha só os clientes do piloto e procura:

- **queda de vendas** contra a linha de base recente (hoje até agora, depois das 11h, contra o mesmo dia da semana; ou ontem contra a média dos 7 dias anteriores);
- **ruptura** de produto que vende (mural de Estoque e Margem, produto zerado);
- **perguntas** do Mercado Livre sem resposta há tempo demais.

Para cada sinal escolhido (no máximo 3 por rodada, os de maior peso), lê vendas, produtos, ADS, estoque, histórico dos agentes, fila de ações e o Segundo Cérebro. A IA (Anthropic, o mesmo Haiku dos outros agentes) só redige a tarefa. Sem chave ou se a IA falhar, o texto sai por regra.

A tarefa vai para **Gestão de Tarefas** (`glr_tarefas`) no nome do gestor do cliente, e o mesmo aviso entra na **Caixa de decisões**. Nada é alterado no marketplace e ninguém recebe WhatsApp, e-mail ou resposta ao comprador.

## Flag (padrão: desligada)

Chave `glr_triagem_urgente` em `glr_storage`:

```json
{
  "ligado": false,
  "piloto": ["11"],
  "todos": false,
  "limiares": {
    "queda_pct": 0.35,
    "queda_base_min": 800,
    "hora_minima_queda": 11,
    "ruptura_rd_min": 80,
    "pergunta_horas": 4,
    "cooldown_horas": 8,
    "max_por_rodada": 3
  }
}
```

Sem essa chave, ou com `ligado` diferente de `true`, a rodada sai na hora e não grava nada. Com `ligado: true` e `piloto` vazio, também não roda: é preciso listar o id do cliente ou marcar `todos: true`.

Não há migração nova: usa `glr_storage`, `glr_sync_estado`, `glr_agente_log`, `glr_tarefas`, `glr_pedidos`/`vw_vendas_dia`, `glr_ads_diario`, `glr_acao_fila` e `glr_conhecimento`.

## Como ligar no piloto

Não rode isto em produção até o Rodrigo revisar o PR. Depois do merge, no SQL do Supabase (ou gravando a chave no storage):

```sql
insert into glr_storage (chave, dados)
values (
  'glr_triagem_urgente',
  '{"ligado": true, "piloto": ["11"], "todos": false}'::jsonb
)
on conflict (chave) do update set dados = excluded.dados;
```

Troque `"11"` pelo id do cliente do piloto. Para desligar: `"ligado": false`.

Simular sem gravar (equipe logada ou cron):

`GET /api/agente-cron?rodada=triagem&simular=1`

## Testes

`node --test tests/triagem-urgente.test.js`
