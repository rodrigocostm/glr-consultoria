# Time de especialistas Claude + Tim
A arquitetura usa a integração Anthropic já existente, sem criar outro provedor e sem alterar o modo cadastrado de nenhum cliente.

## Caminho de uma rodada
1. O executor reserva um lease de cinco minutos por cliente (inclusive quando acionado pelo painel). Lê os dados sincronizados e as políticas do cliente, respeitando os horários e limites atuais.
2. SDK Claude Haiku em cada frente habilitada: Ads Shopee, Ads Mercado Livre, preço/margem, promoções, estoque/ruptura, anúncios, pré-venda, expansão e repasse. As ferramentas calculam opções concretas, o especialista seleciona os IDs e registra diagnóstico. Não envia credenciais, payloads de escrita, IDs de pedido ou conversas de compradores ao planejador. O texto de título/descrição e atendimento é gerado pelas rotinas específicas já existentes.
3. Tim coordena as escolhas em conjunto (Haiku, Sonnet se houver conflito de alvos). O servidor arbitra conflitos comerciais no mesmo anúncio e evita aceleração de Ads enquanto houver risco de estoque na loja. A IA não precisa repetir uma análise sem novas opções quando os dados são iguais.
4. O código revalida a política, a margem, a permissão, vínculo e os limites. Somente a rota original do executor pode enviar a ação. Um modelo não pode inventar novo payload, shop_id, preço ou orçamento. Repasse só investiga; alteração de estoque físico exige humano. Promoções sem confirmação ficam pendentes de leitura, não reenviadas.
5. O painel mostra o diagnóstico de cada especialista, coordenação, ações registradas, bloqueios e as que aguardam confirmação. A medida de resultado continua distinta do envio ao marketplace.
6. O escritor legado de Ads (Shopee e AdMan) passa pela avaliação Claude antes de seus ajustes para clientes no modo automático do painel; as demais contas e seus modos anteriores não são alterados. Ads independente continua sob seus controles existentes.

## Controles
- Modo simulação nunca envia ações novas do executor. Entrar ou reentrar continua em simulação. Somente ativação manual por cliente, com margem ideal, habilita execução.
- Se Claude ou a coordenação falharem, não há fallback para escrita automática. Falha aparece no painel. Exceções humanas e histórico de execução anterior continuam visíveis.
- Chamadas estruturadas limitadas, sem retries automáticos da IA, com instrumentação em glr_ia_uso por frente e cliente. Reutiliza diagnóstico sem opções novas e base idêntica. Até duas análises simultâneas por cliente.
- Esta arquitetura escolhe dentre opções válidas calculadas pelas integrações atuais. Não concede capacidades que um marketplace ainda não oferece e não ativa clientes em massa. Não usa dados de outras contas para decidir.
- Um registro de envio não é prova de impacto financeiro. Resultado pós-Ads depende de repasses, custos e cobertura confirmados.

## Teste
`node --test tests/executor-ia.test.js tests/executor-agentes.test.js tests/executor-promo-trava.test.js tests/executor.test.js tests/agente-ml-adman.test.js tests/executor-ativacao-painel.test.js`
O teste injeta respostas de Claude e marketplaces fictícios, exercitando opção desconhecida, falha, veto, isolamento, coordenação, lease e simulação sem chamadas de escrita reais.
