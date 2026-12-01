-- Faturamento bruto da Shopee sem o cupom do vendedor (decisão do dono em 01/12/2026)
-- Bruto = valor dos produtos (valor_itens) − cupom pago pelo vendedor (taxas.cupomVendedor, vindo do escrow).
-- O líquido não muda: a Shopee já descontava o cupom do repasse. A sincronização nova (api/sync-dados.js →
-- brutoShopee) já grava assim; este script corrige os pedidos já gravados. Rodar depois do deploy. Idempotente.

update public.glr_pedidos
   set valor_bruto = round(greatest(0, valor_itens - (taxas->>'cupomVendedor')::numeric), 2)
 where marketplace = 'shopee'
   and valor_itens > 0
   and coalesce((taxas->>'cupomVendedor')::numeric, 0) > 0
   and valor_bruto is distinct from round(greatest(0, valor_itens - (taxas->>'cupomVendedor')::numeric), 2);

-- Resumo diário (glr_sync_estado, recurso 'resumo') dos dias com cupom: recalcula a partir dos pedidos
-- (mesma conta de supabase-pedido-valido.sql / api/sync-dados.js → atualizarResumo; o ADS do dia é mantido).
with dias as (
  select distinct marketplace m, conta_id c, to_char(criado_em at time zone 'America/Sao_Paulo', 'YYYY-MM-DD') dia
    from public.glr_pedidos
   where marketplace = 'shopee' and coalesce((taxas->>'cupomVendedor')::numeric, 0) > 0 and valor_itens > 0
), calc as (
  select d.m, d.c, d.dia, jsonb_build_object(
      'pedidos', count(*) filter (where p.situacao = 'valido'),
      'faturamento', round(coalesce(sum(p.valor_bruto) filter (where p.situacao = 'valido'), 0)::numeric, 2),
      'unidades', coalesce(sum((select coalesce(sum(coalesce((i->>'qtd')::int, 1)), 0) from jsonb_array_elements(case when jsonb_typeof(p.itens) = 'array' then p.itens else '[]'::jsonb end) i)) filter (where p.situacao = 'valido'), 0),
      'cancelados', count(*) filter (where p.situacao = 'cancelado'),
      'valor_cancelado', round(coalesce(sum(p.valor_bruto) filter (where p.situacao = 'cancelado'), 0)::numeric, 2),
      'devolvidos', count(*) filter (where p.situacao in ('devolvido','reembolsado')),
      'valor_devolvido', round(coalesce(sum(p.valor_bruto) filter (where p.situacao in ('devolvido','reembolsado')), 0)::numeric, 2),
      'liquido', round(coalesce(sum(p.liquido) filter (where p.situacao = 'valido' and p.liquido is not null), 0)::numeric, 2),
      'com_liquido', count(*) filter (where p.situacao = 'valido' and p.liquido is not null)) v
  from dias d join public.glr_pedidos p on p.marketplace = d.m and p.conta_id = d.c
   and p.criado_em >= (d.dia || 'T00:00:00-03:00')::timestamptz and p.criado_em < (d.dia || 'T00:00:00-03:00')::timestamptz + interval '1 day'
  group by d.m, d.c, d.dia
), por_conta as (select m, c, jsonb_object_agg(dia, v) novos from calc group by m, c)
update public.glr_sync_estado e
   set cursor = jsonb_set(e.cursor, '{dias}', (
     select jsonb_object_agg(k, case when pc.novos ? k then val || (pc.novos -> k) else val end)
       from jsonb_each(e.cursor -> 'dias') t(k, val)))
  from por_conta pc
 where e.marketplace = pc.m and e.conta_id = pc.c and e.recurso = 'resumo' and jsonb_typeof(e.cursor -> 'dias') = 'object';
