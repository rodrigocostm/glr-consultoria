-- Sistema mais rápido (14/12/2026). Rodar no banco ANTES de publicar o código desta mudança.
-- 1) Aviso de fim de rodada da sincronização para o tempo real (uma linha só).
--    Antes glr_sync_estado inteira estava no tempo real: ~57 mil gravações por dia iam para todas as abas
--    abertas e o servidor de tempo real ocupava ~31% do tempo do banco.
create table if not exists public.glr_sync_aviso (
  id smallint primary key default 1 check (id = 1),
  rodada_em timestamptz not null default now(),
  contas integer
);
alter table public.glr_sync_aviso enable row level security;
drop policy if exists leitura_autenticado on public.glr_sync_aviso;
create policy leitura_autenticado on public.glr_sync_aviso for select to authenticated using (true);
drop policy if exists acesso_explicito on public.glr_sync_aviso;
create policy acesso_explicito on public.glr_sync_aviso as restrictive for all to authenticated
  using ((select public.glr_eh_equipe()) or (select public.glr_portal_ativo()));
revoke all on public.glr_sync_aviso from anon;
grant select on public.glr_sync_aviso to authenticated;
insert into public.glr_sync_aviso (id, rodada_em, contas) values (1, now(), null) on conflict (id) do nothing;

do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'glr_sync_aviso') then
    alter publication supabase_realtime add table public.glr_sync_aviso;
  end if;
  if exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'glr_sync_estado') then
    alter publication supabase_realtime drop table public.glr_sync_estado;
  end if;
end $$;

-- 2) Histórico do agente: a tabela (70 mil linhas) só tinha o índice da chave e era lida inteira em
--    cada consulta por conta (150–250 ms cada, ~7,5% do tempo do banco).
create index concurrently if not exists glr_agente_log_conta_tipo_data on public.glr_agente_log (conta_id, tipo, criado_em desc);
create index concurrently if not exists glr_agente_log_resultado_data on public.glr_agente_log (resultado, criado_em desc);

-- Desfazer (se precisar):
--   alter publication supabase_realtime add table public.glr_sync_estado;
--   alter publication supabase_realtime drop table public.glr_sync_aviso;
--   drop index concurrently if exists public.glr_agente_log_conta_tipo_data;
--   drop index concurrently if exists public.glr_agente_log_resultado_data;
