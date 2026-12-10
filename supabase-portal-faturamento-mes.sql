-- Opção por acesso já armazenada em glr_portal_configs. Sem backfill:
-- somente um booleano true ativa o limite; nenhum acesso existente muda.
begin;
set local lock_timeout = '5s';
create or replace function public.glr_portal_restringe_faturamento()
returns boolean language sql stable security invoker set search_path = pg_catalog, public as $$
  select coalesce((public.glr_meu_portal() -> 'faturamentoSomenteMes') = 'true'::jsonb, false)
$$;
revoke all on function public.glr_portal_restringe_faturamento() from public, anon;
grant execute on function public.glr_portal_restringe_faturamento() to authenticated;

drop policy if exists portal_faturamento_mes on public.glr_pedidos;
create policy portal_faturamento_mes on public.glr_pedidos as restrictive for select to authenticated using (
  not (select public.glr_portal_restringe_faturamento())
  or (
    criado_em >= (select date_trunc('month', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo')
    and criado_em < (select (date_trunc('month', now() at time zone 'America/Sao_Paulo') + interval '1 month') at time zone 'America/Sao_Paulo')
  )
);

drop policy if exists portal_faturamento_mes on public.glr_ads_diario;
create policy portal_faturamento_mes on public.glr_ads_diario as restrictive for select to authenticated using (
  not (select public.glr_portal_restringe_faturamento())
  or (
    data >= (select date_trunc('month', now() at time zone 'America/Sao_Paulo')::date)
    and data < (select (date_trunc('month', now() at time zone 'America/Sao_Paulo') + interval '1 month')::date)
  )
);

-- Os cursores misturam vários períodos num só JSON. As políticas por linha
-- não conseguem fazer seu recorte; o proxy entrega somente a projeção mensal.
drop policy if exists portal_faturamento_mes on public.glr_sync_estado;
create policy portal_faturamento_mes on public.glr_sync_estado as restrictive for select to authenticated using (
  not (select public.glr_portal_restringe_faturamento())
);
commit;
