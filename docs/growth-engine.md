# GLR Growth Engine — auditoria e roadmap

Documento vivo. Auditoria feita em 29/11/2026 sobre o `main` (commit 2415eaa, PR #97) e o banco Supabase de produção (leitura apenas). Cada fase só começa depois que a anterior cumprir os critérios de aceitação.

## 1. O que já existe

| Pedido | Onde está hoje |
|---|---|
| Caixa de decisões | `js/pages-decisoes.js`: junta ADS Shopee/ML, faturamento (Raio-X), reputação, estoque, margem, vendas com prejuízo, catálogo ML, retenção, implantação, playbook. Aprovação em lote; executa só o que tem integração (`js/acoes-agente.js`). |
| Plano diário por cliente | `api/_gerente.js` (08:00): semáforo, até 7 ações por regra, Raio-X (o que caiu/subiu por produto, funil), caminho da meta, pauta. IA (Haiku) só escreve o texto. Grava `glr_sync_estado` recurso `plano`. Tela `#plano-acao` com aba Oportunidades (`js/plano-oportunidades.js`). |
| Motor de escala (ADS ML) | `api/_ml-crescimento.js`: grupos escalar / destravar / desenvolver / conter por família de anúncio, com bloqueios (sem meta de ACOS, sem teto de TACOS, sem estoque) e medição observacional. Grava recurso `crescimento` (ML). |
| Estoque e margem por produto | `api/_estoque-margem.js` (a cada 3 h): top 200 produtos por loja com venda/dia, estoque, dias de cobertura, margem antes do ADS e ACOS alvo. Recurso `sinais`. |
| Funil, conversão, qualidade | `api/_funil.js` (visitas por produto), `api/_qualidade.js` (conversão vs mediana da conta, experiência de compra, conteúdo), `api/_conversao.js` (Buy Box / catálogo ML). |
| Produtos fora do ADS | `api/sync-dados.js` recurso `oportunidades`: produtos que vendem e não estão em campanha. |
| Curva ABC e tendência | `api/_curva-abc.js` e Vendas → Curva ABC semanal. |
| Vendas com prejuízo | `api/_vendas-prejuizo.js` (apuração por pedido) + tela. |
| Expansão de canais | `api/_expansao.js` + tela `#expansao` (produto que vende num canal e falta em outro). |
| Score | Score da operação (`js/score-contas.js`, `#score-operacao`, histórico diário) e score do cliente na Casa do cliente. |
| Metas, projeção, semáforo | Data combinada, Meta diária, Projeção, metas `glr_metas*`, semáforo editável. |
| Playbook, checklists, revisões 3/7/15 dias | `js/playbook-*.js`, `#playbook-glr`, `glr_playbook_review_history`, `glr_playbook_checklist`, `docs/playbook-glr.md`. |
| Piloto de ADS | Shopee executa sozinho com limites (agente-cron). ML: copiloto sugere; agente autônomo pela Adman (piloto Expresso em simulação; precisa do plano Agentic Pro e das variáveis ADMAN_MCP_*). Medição 7 dias antes × depois (`api/_medicao-ads.js`). |
| Aprendizado / memória | Segundo Cérebro: `api/_cerebro-agentes.js` escreve a nota de cada cliente e o placar da carteira por tipo de ajuste; `glr_conhecimento`. |
| Concorrência | Tela Mercado e concorrência (`api/_tiops-market.js`, Tiops). |
| Retenção, onboarding, reputação | `api/_retencao.js`, `api/_onboarding.js`, `api/_reputacao.js`. |
| Tarefas | Gestão de Tarefas (`glr_tarefas` em `glr_storage`); o Plano de ação cria tarefa para o gestor. |
| Custos de IA | `glr_ia_uso` / `glr_ia_uso_dia` (PR #81). |

## 2. O que existe parcialmente

- **Central de oportunidades**: as oportunidades existem espalhadas (Plano de ação, Caixa, Expansão, Conversão, sinais), mas sem visão da carteira inteira, sem potencial de lucro, investimento, dificuldade e sem status persistente no servidor.
- **Motor de escala**: só para famílias com ADS no ML. Shopee e produtos sem campanha não têm classificação; faltam as classes recuperação, otimização de conversão, potencial inexplorado, risco de estoque, prejuízo, validação.
- **Acompanhamento das ações**: Feito/Descartar fica no `localStorage` do navegador (`glr_decisoes_ok`, `glr_plano_status`); outro gestor ou outro computador não vê. Só ADS tem medição antes × depois.
- **Plano de 90 dias**: existe o plano do dia e o caminho da meta do mês; não existe plano trimestral em etapas.
- **Laboratório de conversão**: `experimento()`/`medir()` do motor ML e as revisões 3/7/15 do Playbook cobrem a mecânica de antes × depois, mas não há cadastro de experimentos de foto, título, preço etc.
- **Inteligência coletiva**: o placar da carteira no Segundo Cérebro agrega resultados de ADS; não há biblioteca de estratégias nem referências por categoria.
- **Inteligência competitiva**: Tiops e Buy Box ML; Avantpro e MCP Seller estão conectados à conta do Claude, mas não ao sistema.
- **Gestão por impacto**: Gestores mostra carteira e tarefas; não mede faturamento recuperado nem oportunidades validadas.

## 3. O que precisa ser desenvolvido

Fase 1: classificação de produtos (9 classes, ML e Shopee), oportunidades com os 16 campos pedidos, priorização por impacto esperado com confiança e esforço, dedução de sobreposição, status persistente com histórico e linha de base, integração com a Caixa. Fases 2–4: ver roadmap abaixo.

## 4. Reaproveitar (não duplicar)

Caixa de decisões (entrada e resolução), Plano de ação (tela do cliente), `_gerente.js` (rodada diária que já carrega todos os dados por cliente), `_ml-crescimento.js` (grupos e limites de ADS ML), `_estoque-margem.js` (margem e cobertura), `_funil.js`/`_qualidade.js` (visitas e conversão), `oportunidades` (fora do ADS), `_expansao.js` (outros canais), `_medicao-ads.js` (régua de medição), `GLR.avisar/confirmar` e tokens de design, `GLRStatusPedido` (pedido válido).

## 5. Tabelas e serviços reutilizáveis

- `glr_sync_estado` (recursos `sinais`, `funil`, `qualidade`, `oportunidades`, `crescimento`, `plano`, `expansao`, `conversao`, `promocoes`, `reputacao`, `resumo`).
- `glr_pedidos` (366 mil pedidos, 317 MB — não ler de novo no Growth Engine), `glr_ads_diario` (por campanha, não por produto), `glr_agente_log`, `glr_agente_config`, `glr_storage` (`glr_clientes`, `glr_gestores`, `glr_metas*`, `glr_mc_vinculos`, `glr_produtos`, `glr_projecoes`, `glr_tarefas`), `glr_playbook_review_history`, `glr_ia_uso`.

## 6. Integrações disponíveis

- No sistema: Tiops MCP (ML, Shopee, Amazon, TikTok, Magalu, Shein, Bling, Olist) para leitura e para as escritas já existentes; Anthropic; web-push; Adman (agente autônomo do ML, `api/_agente-ml-adman.js`).
- Na conta do Claude, ainda não ligadas ao sistema: Avantpro (mercado e concorrência), MCP Seller, Marketplace Coneccet, Kondado, Pluggy, Google Drive.

## 7. Limitações técnicas

- **Custo do produto**: só 477 de 4.181 produtos monitorados têm custo cadastrado (11%: ML 121/1.979, Shopee 356/2.202). Sem custo não há margem nem lucro estimado; o motor deixa o lucro vazio e marca "sem dados", nunca supõe.
- ADS por produto: só no ML (famílias do motor de escala). Na Shopee, ADS é por campanha; o Growth Engine não atribui ROAS a produto na Shopee.
- Visitas na Shopee só ficam completas depois de ~15 dias de fotos; posicionamento nas buscas não existe em nenhuma integração atual.
- Estoque lido só dos top 200 por loja; 157 lojas×produto sem leitura.
- Capacidade de reposição e prazo de fornecedor não existem no sistema (precisa de cadastro do cliente).
- Vercel: funções com tempo limitado; a rodada do Gerente já tem prazo de 200 s. O Growth Engine roda dentro dela, sem novas chamadas a APIs.
- Histórico do sistema começa em datas diferentes por loja; tendência usa as janelas que o Raio-X já calcula.

## 8. Riscos de segurança

- Políticas RLS: as tabelas principais usam políticas restritivas `glr_eh_equipe()` / `portal_isolado`; o portal do cliente não lê `glr_storage` nem logs. A nova tabela segue o mesmo padrão (só equipe, portal bloqueado).
- Não há isolamento por gestor no banco: qualquer pessoa da equipe vê todos os clientes; o filtro de gestor é só de tela. Fica registrado para a Fase 4 (gestão por impacto) decidir.
- `glr_storage` tem políticas permissivas amplas (`auth_read`, `auth_update` = true) para a equipe; um usuário da equipe pode sobrescrever chaves de configuração. Risco existente, fora do escopo da Fase 1.
- Inteligência coletiva (Fase 2) precisa de agregação anônima (mínimo de N operações por agregado, sem custo, fornecedor ou nome de cliente).
- `SECURITY-ROLLOUT.md` lista passos manuais (glr_staff, CRON_SECRET) sem confirmação de produção.

## 9. Impacto em infraestrutura e custos

- Fase 1: zero chamadas novas a marketplaces e zero chamadas de IA. Cálculo determinístico dentro da rodada diária do Gerente (dados já em memória) e uma leitura a mais de `glr_sync_estado` (recurso `crescimento`, ~53 linhas). O plano de cada cliente cresce alguns KB. Uma tabela nova pequena (uma linha por oportunidade acompanhada).
- Fases 2–3: IA só para texto do plano de 90 dias e diagnóstico (Haiku, 1×/semana por cliente). Inteligência competitiva consome créditos de Tiops/Avantpro: limitar a produtos curva A e 1×/semana.
- Fase 4: score e gestão por impacto são cálculo sobre dados já gravados.

## 10. Sequência de implementação

**Fase 1 — prioridade máxima (este PR)**
1. `js/growth-engine.js`: motor puro (sem rede) — classificação dos produtos em 9 classes e geração das oportunidades com evidências, potencial, confiança, dificuldade e prioridade; dedução de sobreposição.
2. `api/_gerente.js`: roda o motor no fim de cada plano e grava `plano.growth` (sem nova rodada, sem IA).
3. `supabase-growth-acoes.sql`: tabela `glr_growth_acoes` (status, responsável, prazo, linha de base, histórico, RLS só equipe). Aditiva.
4. Tela `#oportunidades` (grupo Hoje): Central de oportunidades da carteira + aba Produtos (motor de escala). Status, responsável e prazo por oportunidade.
5. Caixa de decisões: as oportunidades novas de maior impacto entram como tipo "Oportunidade"; Feito/Descartar na Caixa atualiza o mesmo status.

**Fase 2 — crescimento estruturado**: plano de 90 dias (3 etapas, revisão semanal, usando metas, projeção, playbooks e checklists); laboratório de conversão (cadastro de experimento + medição com a régua de `_ml-crescimento.medir`); inteligência coletiva (biblioteca de estratégias validadas, agregados anônimos); integração com metas, projeções e playbooks.

**Fase 3 — expansão e automação**: piloto de ADS em 3 níveis (consultivo → assistido → autônomo) unificando agente-cron Shopee, copiloto ML e Adman; inteligência competitiva (Tiops + Avantpro, se autorizado, virando oportunidades na Caixa); fábrica de produtos (pipeline de 11 etapas, reaproveitando `_expansao.js`).

**Fase 4 — consolidação**: Growth Score 0–100 (10 dimensões, "dados insuficientes" separado, reaproveitando o Score da operação); gestão por impacto (impacto comprovado × estimado × externo por gestor); aprendizado contínuo (não repetir recomendação que piorou sem nova justificativa); orquestração dos agentes (o Gerente vira o agente de crescimento que consolida, deduplica e resolve conflitos).

## 11. Critérios de aceitação

**Fase 1**
- Cada oportunidade mostra cliente, conta, marketplace, produto/campanha, diagnóstico, evidências, ação, potencial de faturamento, potencial de lucro, investimento, confiança, dificuldade, prioridade, responsável, prazo e status.
- Sem custo cadastrado o lucro fica vazio com "sem dados de custo"; nenhum valor é inventado.
- O total de potencial não soma duas oportunidades do mesmo produto (fica a de maior impacto; as outras aparecem como "relacionadas").
- Nenhuma recomendação de escala para produto com margem negativa/desconhecida sem aviso, estoque zerado/crítico ou sem leitura de estoque.
- Ordenação por impacto esperado = lucro (ou faturamento × margem conhecida) × confiança ÷ esforço.
- Status persistente por oportunidade (nova, aprovada, em execução, executada, validada, descartada) com linha de base gravada ao aprovar; sem a tabela aplicada a tela funciona e avisa.
- Caixa de decisões mostra as oportunidades novas sem duplicar itens que ela já tinha (prejuízo, ruptura, margem baixa, quedas do Raio-X).
- Nenhuma escrita em marketplace, nenhuma chamada nova de IA, telas atuais intactas, testes novos passando e nenhum teste que passava antes quebrado.

**Fase 2**: todo cliente ativo com plano de 90 dias com metas por conta/marketplace, gargalos e responsabilidades GLR × cliente; revisão semanal registrada; experimento só fecha com antes × depois e nota de interferências; nenhuma estratégia na biblioteca identifica cliente, custo ou fornecedor.

## 12. Fase 2 entregue (29/11/2026)

- **Plano de 90 dias** (PR #100): `js/plano-90.js` roda no Gerente e grava `glr_sync_estado` sistema/`plano90` por cliente. O ciclo, a base e a meta ficam fixos por 90 dias. Sem meta cadastrada, a meta oficial fica vazia e aparece só uma referência marcada como tal. Inclui metas por conta/marketplace, gargalos pelo R$ em jogo, 3 etapas ligadas às oportunidades da Central, responsabilidades GLR × cliente, revisão semanal e "Funcionou na carteira". Fica na aba "90 dias" do Plano do cliente.
- **Laboratório de conversão** (PR #101): tela `#laboratorio` e tabela `glr_growth_experimentos`, já aplicada. `js/lab-conversao.js` mede todo dia, no Gerente:
  - compara o antes (congelado) com o depois na mesma duração;
  - usa a loja inteira como controle de sazonalidade e avisa sobre datas especiais;
  - deixa o resultado inconclusivo quando há interferência (outro teste no anúncio, ação da Central no produto, preço mexido);
  - só calcula lucro com margem cadastrada.
  A conclusão é do gestor. Na Central, o botão "Testar no laboratório" abre o cadastro.
- **Inteligência coletiva** (PR #102): `js/inteligencia-coletiva.js` monta a biblioteca `glr_sync_estado` sistema/`biblioteca` (conta `carteira`). As fontes são os experimentos concluídos, os ajustes de ADS medidos e as ações da Central validadas ou sem efeito.
  - Guarda só contagens, taxas e efeito mediano em %. Os números aparecem com resultado em 3 ou mais operações e 5 ou mais testes decisivos.
  - Os aprendizados passam por um filtro que tira nomes de cliente e loja, ids e R$.
  - As estratégias validadas viram sugestões no plano de 90 dias, nos clientes que têm produtos da classe certa, e aparecem em "Onde testar" na aba Biblioteca do Laboratório.
- **Integração com metas e projeções:** o plano usa a meta (`glr_metas`), a projeção do mês e o teto de TACOS do Gerente. O Playbook (`#playbook-glr`) ainda não foi alterado: as estratégias chegam ao cliente pelo Plano.

**Fase 3**: nível de autonomia por conta, limites de orçamento, registro de cada alteração, trava contra alteração repetida, botão de parar e reversão onde a API permite; testes sem tocar campanhas reais; achados de concorrência citam a fonte e a data; pipeline de produto com status por etapa e faturamento dos lançados.

**Fase 4**: score com nota por dimensão, justificativa e "dados insuficientes" fora da nota; histórico diário; indicadores por gestor separando impacto comprovado, estimado e externo; recomendações que pioraram não voltam sem justificativa nova.

## 13. Fase 3 entregue (29/11/2026)

- **ADS** (PRs #103 e #104): a Shopee segue autônoma, agora com memória de freio (14 dias sem reapertar campanha que o agente desfez). O Mercado Livre não tem autonomia (`ML_SO_SUGERIR`) e só sugere. Sugestão ignorada duas vezes em 45 dias entra em descanso.
- **Radar de concorrência**: `api/_concorrencia.js` e `js/radar-concorrencia.js`, tela `#concorrencia`. Roda de madrugada (4h e 5h) e analisa cada conta do ML uma vez por semana.
  - Pega os produtos curva A, até 5 por conta, pelos sinais de Estoque e Margem.
  - Usa só leituras do Tiops: o próprio anúncio, os 20 mais vendidos da categoria com o preço da Buy Box dos líderes de catálogo, e os termos em alta da categoria.
  - Achados: posição no top 20; preço ≥15% acima da mediana dos líderes (exige 5 ou mais líderes com preço); termo em alta parecido com o título, mas com palavra nova.
  - Cada achado cita a fonte e a data da consulta. Até 2 por conta vão para a Caixa de decisões como informativo (tipo "Concorrência"). Não repetem por 21 dias e vencem em 7.
  - Nada muda em anúncio, preço ou campanha. O estado fica em `glr_sync_estado` ml/<conta>/`concorrencia`.
  - Avantpro não entrou: está conectado só à conta do Claude, não ao sistema.
- **Fábrica de novos produtos**: tela `#fabrica` (grupo Anúncios e produtos), tabela `glr_growth_produtos` (`supabase-growth-produtos.sql`, aditiva, já aplicada) e regras em `js/fabrica-produtos.js`.
  - O pipeline tem 11 etapas, da oportunidade à escala. Avança uma etapa por vez e volta com nota.
  - Travas: custos pede custo e preço alvo; aprovação pede a nota de como o cliente aprovou; cadastro pede o código do anúncio publicado. O lançamento grava a data.
  - Sugestões vêm do Agente de Expansão (produto que vende e falta num canal) e do Radar de concorrência (termo em alta), sempre com a fonte. Não repetem o que já está no pipeline.
  - O Gerente mede todo dia o faturamento, as unidades e o lucro dos anúncios lançados, desde o lançamento e nos últimos 30 dias. O lucro só aparece com margem conhecida.
  - A meta de lançamentos para 90 dias sai do ritmo real dos últimos 180 dias, com 20% a mais. Sem histórico, vira uma referência marcada como tal: 1 por canal com conta, até 3.
  - Nada é publicado pelo sistema: o cadastro do anúncio segue com a equipe.

## 14. Fase 4 entregue (29/11/2026)

- **Growth Score**: `js/growth-score.js` roda no Gerente (08:00) e grava `glr_sync_estado` sistema/`growthscore` por cliente, com um ponto por dia no histórico (até 180 dias). Fica na página Score da operação, visão "Clientes (Growth Score)".
  - 10 dimensões: meta do mês, crescimento, margem, eficiência do ADS, saúde das lojas (a média do Score da operação, com os pesos salvos da equipe), estoque da curva A, conversão, qualidade dos dados (custo cadastrado), execução do plano (ações da Central no prazo) e diversificação (fora dos 5 produtos que mais vendem).
  - Cada dimensão traz a nota, o peso e a justificativa com os números. Sem dado, fica "dados insuficientes" com o motivo e sai da nota. Com menos de 5 dimensões com dado, o cliente fica sem score.
  - "O que mais sobe o score" lista as 3 dimensões fracas que valem mais pontos.
  - Zero chamada nova a marketplace ou IA: usa o que o plano do dia já tem em memória.
- **Aprendizado contínuo**: `growth.falhasDe` junta as ações da Central marcadas "sem efeito" e os testes do Laboratório que pioraram ou não tiveram efeito (90 dias). A mesma oportunidade (produto + tipo) não volta nesse prazo, a não ser que o produto tenha mudado desde a tentativa: preço ±10%, margem ±3 p.p., vendas de 30 dias ±30% ou estoque que voltou. Quando volta, o diagnóstico começa com "Já tentado … volta porque …". Prejuízo e ruptura nunca são segurados. Os ajustes de ADS já tinham o descanso e a memória de freio da Fase 3.
- **Orquestração dos agentes**: `js/orquestrador.js` roda no Gerente depois do motor e cruza as oportunidades com as sugestões pendentes dos outros agentes (ADS ML, promoção pela meta), os testes em andamento no Laboratório e a idade dos dados de cada agente. Ordem de quem vence: corrigir (prejuízo, estoque, margem) → teste em andamento → conter ADS → acelerar. A oportunidade que perde fica "segurada", sai da Caixa e vai para o fim da fila. A sugestão de outro agente que perde não é alterada, só aparece na aba "Orquestração" da Central, junto com o que o aprendizado segurou e os agentes com dado velho. Nada executa sozinho: a Shopee segue autônoma como estava e o ML segue só sugerindo.
- **Gestão por impacto**: `js/impacto.js` roda no Gerente para cada cliente e vai junto da Central (campo `impacto` do recurso `growth`). A aba "Impacto por gestor" da Central soma por gestor, com os clientes abertos embaixo:
  - **Comprovado**: só o medido, em ritmo mensal. Ações marcadas "resultado comprovado" na Central (produto hoje × linha de base, observacional) e testes do Laboratório que funcionaram sem interferência (ajustado pela loja). Validada que hoje vende abaixo da linha de base, ou que saiu do monitoramento, vai para "Revisar" e não conta.
  - **Estimado**: potencial do motor para as ações aprovadas, em execução ou executadas ainda não validadas. Não é resultado.
  - **Externo / não atribuído**: variação do mês contra o mesmo período do mês passado, menos o comprovado no mesmo número de dias (mercado, sazonalidade, ADS automático, ações não medidas).
  - Os três não se somam. Também mostra validadas/executadas, % das ações no prazo e o Growth Score médio.
  - O filtro por gestor continua só de tela: o banco não separa clientes por gestor (gestor tem o mesmo acesso do admin; o portal do cliente não vê nada disso).

**Critérios da Fase 4 atendidos**: score com nota por dimensão, justificativa e "dados insuficientes" fora da nota; histórico diário; indicadores por gestor separando impacto comprovado, estimado e externo; recomendação que não deu resultado não volta sem justificativa nova. Toda a fase é cálculo sobre dados já gravados: nenhuma chamada nova a marketplace ou IA, nenhuma tabela nova.
