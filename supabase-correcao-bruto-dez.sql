-- Correções do faturamento bruto (01/12/2026), achadas cruzando a Mega Facil com o export do Gestor Seller.
-- Rodar depois do deploy do código novo (api/sync-dados.js). Idempotente.

-- 1) Shopee: pedidos com escrow gravado antes de 27/11/2026 guardam o cupom do vendedor só em
--    taxas.detalhes.voucher_from_seller; supabase-shopee-cupom-bruto.sql só olhou taxas.cupomVendedor.
update public.glr_pedidos
   set valor_bruto = round(greatest(0, valor_itens - (taxas->'detalhes'->>'voucher_from_seller')::numeric), 2)
 where marketplace = 'shopee'
   and valor_itens > 0
   and taxas->>'cupomVendedor' is null
   and coalesce((taxas->'detalhes'->>'voucher_from_seller')::numeric, 0) > 0
   and valor_bruto is distinct from round(greatest(0, valor_itens - (taxas->'detalhes'->>'voucher_from_seller')::numeric), 2);

-- 2) ML: reembolso parcial segue válido pelo valor que ficou com o vendedor (valor_bruto já é total − reembolsado).
--    A reclamação fechada a favor do comprador marcava esses pedidos como devolvidos, tirando também a parte não reembolsada.
update public.glr_pedidos
   set situacao = 'valido'
 where marketplace = 'ml' and status_original = 'partially_refunded' and situacao = 'devolvido';

-- 3) Resumo diário (glr_sync_estado, recurso 'resumo') dos dias tocados: recalcula a partir dos pedidos
--    (mesma conta de supabase-pedido-valido.sql / api/sync-dados.js → atualizarResumo; o ADS do dia é mantido).
with dias as (
  select distinct marketplace m, conta_id c, to_char(criado_em at time zone 'America/Sao_Paulo', 'YYYY-MM-DD') dia
    from public.glr_pedidos
   where (marketplace = 'shopee' and valor_itens > 0 and coalesce((taxas->'detalhes'->>'voucher_from_seller')::numeric, 0) > 0 and taxas->>'cupomVendedor' is null)
      or (marketplace = 'ml' and status_original = 'partially_refunded')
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
