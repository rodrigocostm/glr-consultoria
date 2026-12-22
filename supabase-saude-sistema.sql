-- Bloco 1 do plano de escala (22/12/2026). Só acrescenta: nenhuma tabela existente muda.
-- glr_rodadas: uma linha por rodada automática. A chave primária é a trava: duas
--    chamadas do mesmo horário não rodam duas vezes nem apagam a marca uma da outra
--    (antes a agenda inteira ficava num JSON só, e rodadas no mesmo minuto se sobrescreviam).
create table if not exists public.glr_rodadas (
  slot text primary key,
  rodada text not null,
  iniciada_em timestamptz not null default now(),
  terminada_em timestamptz,
  status text not null default 'rodando' check (status in ('rodando','ok','erro')),
  erro text
);
create index if not exists glr_rodadas_rodada_data on public.glr_rodadas (rodada, iniciada_em desc);
create index if not exists glr_rodadas_data on public.glr_rodadas (iniciada_em desc);
alter table public.glr_rodadas enable row level security;
do $$ begin
  if not exists (select 1 from pg_policies where tablename='glr_rodadas' and policyname='equipe_le') then
    create policy equipe_le on public.glr_rodadas for select to authenticated using ((select public.glr_eh_equipe()));
  end if;
end $$;
