-- Proteção de Produtos e custos (01/12/2026)
-- 1) Histórico das últimas 60 versões de glr_produtos e glr_vendas_custo_catalogo (recuperação).
-- 2) Produtos: gravação de aba com cópia antiga (inclusive versão velha do sistema ainda aberta)
--    não volta produto para trás nem apaga produto de outro gestor.
--    * mesmo id nos dois lados: fica o de atualizadoEm mais recente;
--    * produto que estava no banco e não veio: só sai se estiver em glr_produtos_excluidos
--      (o sistema registra lá toda exclusão feita de propósito).

create table if not exists public.glr_storage_hist (
  id bigserial primary key,
  chave text not null,
  dados jsonb,
  gravado_em timestamptz not null default now()
);
create index if not exists glr_storage_hist_chave_idx on public.glr_storage_hist (chave, gravado_em desc);
alter table public.glr_storage_hist enable row level security;

create or replace function public.glr_proteger_produtos() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  exc jsonb;
  res jsonb;
begin
  if new.chave not in ('glr_produtos', 'glr_vendas_custo_catalogo') then return new; end if;
  insert into public.glr_storage_hist (chave, dados) values (old.chave, old.dados);
  delete from public.glr_storage_hist h
   where h.chave = old.chave
     and h.id not in (select id from public.glr_storage_hist where chave = old.chave order by id desc limit 60);
  if new.chave <> 'glr_produtos' then return new; end if;
  if jsonb_typeof(old.dados) <> 'array' or jsonb_typeof(new.dados) <> 'array' then return new; end if;
  exc := coalesce((select dados from public.glr_storage where chave = 'glr_produtos_excluidos'), '[]'::jsonb);
  if jsonb_typeof(exc) <> 'array' then exc := '[]'::jsonb; end if;
  with o as (select e, e->>'id' id from jsonb_array_elements(old.dados) e),
       n as (select e, e->>'id' id, ord from jsonb_array_elements(new.dados) with ordinality t(e, ord)),
       x as (select distinct t->>'id' id from jsonb_array_elements(exc) t)
  select jsonb_agg(v order by ordem) into res from (
    select case when o.e is not null
                 and coalesce(o.e->>'atualizadoEm', '') > coalesce(n.e->>'atualizadoEm', '')
                then o.e else n.e end v, n.ord ordem
      from n left join o on n.id is not null and o.id = n.id
    union all
    select o.e, 1000000000 from o
     where o.id is not null
       and not exists (select 1 from n where n.id = o.id)
       and not exists (select 1 from x where x.id = o.id)
  ) s;
  new.dados := coalesce(res, '[]'::jsonb);
  return new;
end $$;

drop trigger if exists glr_proteger_produtos on public.glr_storage;
create trigger glr_proteger_produtos before update on public.glr_storage
  for each row execute function public.glr_proteger_produtos();
