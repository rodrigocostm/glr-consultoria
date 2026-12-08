-- Vendas por estado (Analítico, 08/12/2026)
-- glr_pedidos.uf = estado de destino do pedido (sigla). A sincronização (api/sync-dados.js) grava:
--   Shopee, TikTok e Magalu na leitura do pedido; Mercado Livre e Amazon aos poucos (uma consulta por pedido).
--   null = ainda não consultado · '' = consultado, o marketplace não informou (Shein não manda endereço).
alter table public.glr_pedidos add column if not exists uf text;
alter table public.glr_pedidos drop constraint if exists glr_pedidos_uf_check;
alter table public.glr_pedidos add constraint glr_pedidos_uf_check check (uf is null or uf ~ '^([A-Z]{2})?$') not valid;
alter table public.glr_pedidos validate constraint glr_pedidos_uf_check; -- valida sem travar a gravação da sincronização

-- Totais por marketplace e estado das contas pedidas, só pedido válido (mesma regra do faturamento).
-- security invoker: as políticas de glr_pedidos valem (no portal, só as contas liberadas para o login).
-- uf '?' = ainda não consultado · '-' = sem estado.
create or replace function public.glr_vendas_por_uf(p_contas text[], p_de timestamptz, p_ate timestamptz)
returns jsonb
language sql
stable
security invoker
set search_path = pg_catalog, public
as $$
  select coalesce(jsonb_agg(jsonb_build_object('mkt', marketplace, 'uf', uf, 'pedidos', pedidos, 'faturamento', faturamento)
                            order by faturamento desc), '[]'::jsonb)
  from (
    select p.marketplace,
           case when p.uf is null then '?' when p.uf = '' then '-' else p.uf end as uf,
           count(*) as pedidos,
           round(coalesce(sum(p.valor_bruto), 0)::numeric, 2) as faturamento
      from public.glr_pedidos p
     where p.conta_id = any(p_contas)
       and cardinality(p_contas) <= 1000
       and p.criado_em >= p_de and p.criado_em < p_ate
       and p_ate - p_de <= interval '400 days'
       and p.situacao = 'valido'
     group by 1, 2
  ) x
$$;
revoke all on function public.glr_vendas_por_uf(text[], timestamptz, timestamptz) from public, anon;
grant execute on function public.glr_vendas_por_uf(text[], timestamptz, timestamptz) to authenticated;
