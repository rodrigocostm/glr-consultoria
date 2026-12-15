-- A competência é conhecida mesmo quando a planilha não informa o dia.
-- Não muda a lista de acesso nem as políticas da tabela.
begin;
alter table public.glr_fin_socios_lancamentos add column competencia date;
update public.glr_fin_socios_lancamentos
set competencia = date_trunc('month', data::timestamp)::date
where competencia is null;
alter table public.glr_fin_socios_lancamentos
  alter column competencia set not null,
  alter column data drop not null,
  add constraint fin_socios_competencia_mes check (
    competencia >= date '2000-01-01' and competencia < date '2100-01-01'
    and extract(day from competencia) = 1
    and (data is null or date_trunc('month', data::timestamp)::date = competencia)
  );
grant insert (competencia), update (competencia) on public.glr_fin_socios_lancamentos to authenticated;
create index glr_fin_socios_competencia_idx on public.glr_fin_socios_lancamentos(competencia,data,id);
-- Compatibilidade com abas abertas da versão anterior, que não enviam competência.
create function public.glr_fin_socios_acertar_competencia() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if new.data is not null then
    new.competencia = date_trunc('month', new.data::timestamp)::date;
  end if;
  return new;
end;
$$;
revoke execute on function public.glr_fin_socios_acertar_competencia() from public, anon, authenticated;
create trigger fin_socios_acertar_competencia before insert or update on public.glr_fin_socios_lancamentos
for each row execute function public.glr_fin_socios_acertar_competencia();
commit;
