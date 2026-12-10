# Pendências — teste grátis do agente de Ads Shopee

Página: `teste-agente-ads.html` (rascunho, também em `/teste-agente-ads`). A faixa amarela e o `noindex` ficam até o Rodrigo mandar publicar. O `vercel.json` envia `X-Robots-Tag: noindex, nofollow` nessas duas rotas. A página não entra no menu nem em sitemap.

## Já decidido e na página

- Teste grátis, sem preço, sem checkout, sem garantia.
- Requisito: faturar pelo menos R$ 30 mil por mês na Shopee e investir em ads.
- Acesso depois da implementação. A integração da conta é feita pela equipe GLR.
- Margem (custo, taxas e frete) inserida manualmente.
- O agente aplica sozinho, conforme a estratégia.
- Duração: 7 dias. Uma loja por teste.
- Depois dos 7 dias, para continuar é preciso contratar o pacote de assessoria da GLR. O preço desse pacote não foi confirmado e não aparece na página.
- Venda de exemplo (anonimizada, imposto a 4%): valor dos produtos R$ 169,90, lucro R$ 34,31 (20,2%), teto de ACOS 20,2%, ROAS mínimo 4,95.
- O formulário pede nome, WhatsApp, e-mail, link da loja e faturamento. Não pede senha.
- O envio grava em `glr_leads` por `POST /api/leads` (a service role não vai para o navegador). Origem fixa `teste-agente-ads`. `utm_source` e `utm_campaign` da URL são guardados quando existem.

Antes de testar o envio no preview, rodar `db/glr-leads-teste-agente-ads.sql` no SQL Editor. Este arquivo não foi executado no banco.

## Ainda falta confirmar

1. Suporte: existe? Por qual canal e em que prazo?
2. Como o cliente pausa o agente e se há limite de orçamento.
3. Demonstração: print ou vídeo do agente, anonimizado e autorizado por escrito.
4. CNPJ da GLR.
5. Links de Termos de uso e Política de Privacidade.
6. E-mail de contato: `contato@consultoriaglr.com.br` está correto?
7. Preço do pacote de assessoria da GLR (não está na página).

## Fora de propósito

Sem depoimentos, cases ou nomes de clientes, sem contagem regressiva ou escassez, sem promessa de ROAS, faturamento ou lucro, sem citar o Magalu.
