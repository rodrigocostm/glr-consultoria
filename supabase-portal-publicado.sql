-- ============================================================
-- GLR Consultoria — O que o portal mostra pronto para cada cliente
-- ------------------------------------------------------------
-- Situação da conta e relatórios semanais (api/_portal-cliente.js). Tabela própria:
-- glr_cliente_colecao só aceita as coleções de custo e é regravada pela repartição.
-- Só o servidor grava; a equipe lê tudo e cada cliente lê apenas o que é seu.
-- Aditivo: cria uma tabela nova e não mexe em nenhuma existente.
-- ============================================================
create table if not exists public.glr_portal_publicado (
  cliente_id text not null,
  colecao text not null check (colecao in ('portal_status', 'relatorios')),
  dados jsonb not null,
  atualizado_em timestamptz not null default now(),
  primary key (cliente_id, colecao)
);
alter table public.glr_portal_publicado enable row level security;
grant select on public.glr_portal_publicado to authenticated;
grant select, insert, update, delete on public.glr_portal_publicado to service_role;
create policy equipe_le on public.glr_portal_publicado
  for select to authenticated using ((select public.glr_eh_equipe()));
create policy portal_so_o_seu on public.glr_portal_publicado
  for select to authenticated
  using ((select public.glr_portal_ativo()) and cliente_id = (select public.glr_meu_portal()->>'clienteId'));
