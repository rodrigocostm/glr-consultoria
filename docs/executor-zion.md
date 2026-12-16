# Executor da Zion

O executor age no marketplace, dentro de limites por cliente. Nesta primeira versão ele está ligado só para a Zion e nasce em **dry-run**: registra o que faria e não envia nada até alguém mudar para ao vivo.

O plano em sombra do Gestor de IA continua separado. O agente de ADS Shopee que já executa também continua; as ações da Zion passam a aparecer neste painel para consulta e desfazer. O envelope do Gestor de IA (lucro, estoque, TACOS) ainda segura aumento de ADS da Zion mesmo depois do ao vivo.

## Onde olhar

No menu, **Painel dos agentes** (a antiga tela decorativa do escritório). Lá dá para, por cliente e por agente:

- ver se está ligado, a última rodada e as ações (antes, depois e motivo);
- ligar ou desligar cada agente;
- alternar dry-run e ao vivo, e usar o kill switch;
- editar os limites;
- desfazer uma ação executada;
- aprovar ou rejeitar o que ficou com a equipe (pergunta sensível, compra, foto, publicação, repasse).

O resumo do dia é um registro. Ele não substitui as ações.

## Ligar o ao vivo da Zion

1. Rode `supabase-executor-zion.sql` no SQL Editor do Supabase (projeto GLR Central). O script só cria tabelas novas. A linha da Zion entra com `dry_run = true`.
2. Publique a Vercel depois disso. O cron `/api/executor-cron` roda de hora em hora, separado do cron grande.
3. Abra o painel, confira uma rodada em dry-run e os custos importados.
4. Clique em **Mudar para Ao vivo**. A partir daí o que estiver dentro dos limites é enviado. Dá para voltar ao dry-run ou ligar o kill switch na mesma tela.

Também dá para gravar no SQL:

```sql
update public.glr_cliente_politica
   set dry_run = false, atualizado_em = now()
 where cliente_nome = 'Zion';
```

## Desfazer

Na lista, a ação executada tem **Desfazer**. Preço, pausa de anúncio e ADS Shopee/ML voltam ao valor anterior quando o conector permite. Promoção, pergunta enviada, foto e publicação não têm desfazer automático: a linha explica o motivo.

## Custo

Preço, promoção, campanha e Buy Box pulam SKU sem custo conhecido. O custo pode vir do cadastro que já alimenta o mural de margem ou da tabela `glr_sku_custo`.

No painel, importe o CSV ou o `.xlsx` do Gestor Seller (colunas SKU Interno, Título e Custo Unitário Médio). Não há API do Gestor Seller neste sistema; o caminho é a planilha que ele exporta.

## Replicar para outro cliente

Não há botão que ligue outro cliente. Inclua uma linha em `glr_cliente_politica` com `ativo = true` e `dry_run = true`, confira uma rodada e só então desligue o dry-run. Sem essa linha, o executor ignora o cliente e o comportamento antigo permanece.

## O que cada agente faz de verdade

| Agente | No ao vivo |
| --- | --- |
| Preço | Sobe preço no Mercado Livre e na Shopee, no teto de variação, só com custo e margem abaixo do mínimo. |
| Promoção | Desconto próprio da loja (Shopee e Mercado Livre) dentro da margem e do teto de desconto. |
| Campanhas oficiais | Inscreve em campanha do Mercado Livre que já cabe na margem. |
| Concorrência | Baixa o preço para ganhar a Buy Box se a margem mínima continuar de pé. Entra na mesma fila de preço. |
| ADS Shopee | Não muda o agente atual. Copia a ação para a fila e permite desfazer. |
| ADS Mercado Livre | Propõe pela Adman. Só aplica se a conta não estiver já em execução na Adman e se o Gestor de IA deixar. |
| Anúncio | Reescreve título do Mercado Livre só com palavras que já existiam. Não manda preço nem estoque. |
| Perguntas | Responde pergunta simples no Mercado Livre. Assunto sensível fica para uma pessoa. |
| Estoque | Pausa anúncio zerado e reativa quando o estoque volta. Compra fica escalada. |
| Mix | Pausa curva C que parou, no Mercado Livre e na Shopee, até o teto do dia. Curva A em alta só avisa. |
| Expansão | Lista o que falta em outro canal, até o teto do dia. Não publica: a ficha continua na Central de Anúncios. |
| Reputação | Abre reclamação e devolução para a equipe. Não responde nem reembolsa sozinho. |
| Fotos | Manda a pendência para aprovação. Não gera imagem e não troca a foto que está no ar. |
| Financeiro | Aponta repasse incoerente. Não abre disputa. |
| Orquestrador | Agenda a rodada e grava o resumo. |

Shopee e TikTok Shop não têm, neste conector, chat nem troca de título/foto. Anúncio de TikTok Shop não é pausado por aqui. ADS de Meta, Google e TikTok Ads não fazem parte deste trabalho.
