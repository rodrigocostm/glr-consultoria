-- Financeiro interno e independente do Financeiro de marketplace.
-- A lista de acesso começa vazia. Conceda acesso somente a UUIDs confirmados.
begin;
create table public.glr_fin_socios_acesso (
  user_id uuid primary key references auth.users(id) on delete cascade
);
alter table public.glr_fin_socios_acesso enable row level security;
revoke all on public.glr_fin_socios_acesso from public, anon, authenticated;
grant select on public.glr_fin_socios_acesso to authenticated;
create policy fin_socios_proprio_acesso on public.glr_fin_socios_acesso for select to authenticated
  using (user_id = (select auth.uid()) and (select public.glr_eh_equipe()));

create table public.glr_fin_socios_lancamentos (
  id uuid primary key default gen_random_uuid(),
  data date not null check (data >= date '2000-01-01' and data < date '2100-01-01'),
  tipo text not null check (tipo in ('entrada','saida')),
  categoria text not null check (char_length(btrim(categoria)) between 1 and 100),
  descricao text not null default '' check (char_length(descricao) <= 300),
  valor_centavos integer not null check (valor_centavos between 1 and 2000000000),
  situacao text not null default 'pendente' check (situacao in ('pendente','realizado','cancelado')),
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  criado_por uuid default auth.uid() references auth.users(id) on delete set null,
  atualizado_por uuid default auth.uid() references auth.users(id) on delete set null
);
create index glr_fin_socios_lancamentos_data_idx on public.glr_fin_socios_lancamentos(data,id);
alter table public.glr_fin_socios_lancamentos enable row level security;
revoke all on public.glr_fin_socios_lancamentos from public, anon, authenticated;
grant select on public.glr_fin_socios_lancamentos to authenticated;
grant insert (id,data,tipo,categoria,descricao,valor_centavos,situacao),
      update (data,tipo,categoria,descricao,valor_centavos,situacao)
  on public.glr_fin_socios_lancamentos to authenticated;

create policy fin_socios_ler on public.glr_fin_socios_lancamentos for select to authenticated
  using ((select exists (select 1 from public.glr_fin_socios_acesso where user_id = (select auth.uid()))));
create policy fin_socios_criar on public.glr_fin_socios_lancamentos for insert to authenticated
  with check ((select exists (select 1 from public.glr_fin_socios_acesso where user_id = (select auth.uid()))));
create policy fin_socios_editar on public.glr_fin_socios_lancamentos for update to authenticated
  using ((select exists (select 1 from public.glr_fin_socios_acesso where user_id = (select auth.uid()))))
  with check ((select exists (select 1 from public.glr_fin_socios_acesso where user_id = (select auth.uid()))));

create function public.glr_fin_socios_marcar_edicao() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  new.atualizado_em = clock_timestamp();
  new.atualizado_por = auth.uid();
  return new;
end;
$$;
revoke execute on function public.glr_fin_socios_marcar_edicao() from public, anon, authenticated;
create trigger fin_socios_marcar_edicao before update on public.glr_fin_socios_lancamentos
for each row execute function public.glr_fin_socios_marcar_edicao();
commit;
