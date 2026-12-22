-- Bloco 3 do plano de escala (22/12/2026). Só acrescenta: nenhuma tabela existente muda.
-- Chamados do Comercial/CS para o time técnico, com prazo (SLA) em horas úteis.
--   glr_sla_regras: horas úteis por prioridade (seg a sex, 9h às 18h de Brasília). Editável.
--   glr_chamados: o pedido, com prazo, primeira resposta e quem resolveu, carimbados pelo banco.
--   glr_chamado_mensagens: a conversa do chamado.
create table if not exists public.glr_sla_regras (
  prioridade text primary key, nome text not null, horas_uteis numeric not null check (horas_uteis > 0), ordem int not null default 0
);
insert into public.glr_sla_regras (prioridade, nome, horas_uteis, ordem) values
  ('urgente','Urgente',4,1), ('alta','Alta',9,2), ('normal','Normal',18,3), ('baixa','Baixa',45,4) on conflict do nothing;

-- soma horas úteis (seg a sex, 9h às 18h, horário de Brasília) a um instante
create or replace function public.glr_soma_horas_uteis(inicio timestamptz, horas numeric) returns timestamptz
language plpgsql stable set search_path = public as $f$
declare t timestamp := inicio at time zone 'America/Sao_Paulo'; falta interval := make_interval(secs => (horas * 3600)::double precision); fim timestamp; i int := 0;
begin
  while i < 400 loop
    i := i + 1;
    if extract(isodow from t) >= 6 or t::time >= time '18:00' then t := date_trunc('day', t) + interval '1 day 9 hours'; continue; end if;
    if t::time < time '09:00' then t := date_trunc('day', t) + interval '9 hours'; end if;
    fim := date_trunc('day', t) + interval '18 hours';
    if t + falta <= fim then return (t + falta) at time zone 'America/Sao_Paulo'; end if;
    falta := falta - (fim - t); t := fim;
  end loop;
  return t at time zone 'America/Sao_Paulo';
end $f$;

create table if not exists public.glr_chamados (
  id uuid primary key default gen_random_uuid(),
  numero bigint generated always as identity,
  cliente_id text not null,
  cliente_nome text,
  gestor_id text,
  gestor_nome text,
  tipo text not null default 'outro' check (tipo in ('ads','preco','anuncio','estoque','conexao','custo','financeiro','reputacao','outro')),
  prioridade text not null default 'normal' references public.glr_sla_regras(prioridade),
  titulo text not null check (length(btrim(titulo)) between 3 and 160),
  descricao text not null default '' check (length(descricao) <= 6000),
  status text not null default 'aberto' check (status in ('aberto','em_andamento','aguardando_comercial','resolvido','cancelado')),
  prazo timestamptz not null default now(),
  aberto_por text,
  aberto_em timestamptz not null default now(),
  primeira_resposta_em timestamptz,
  resolvido_em timestamptz,
  resolvido_por text,
  solucao text,
  atualizado_em timestamptz not null default now(),
  avisado_em timestamptz,
  atraso_avisado_em timestamptz
);
create index if not exists glr_chamados_vivos on public.glr_chamados (prazo) where status in ('aberto','em_andamento','aguardando_comercial');
create index if not exists glr_chamados_cliente on public.glr_chamados (cliente_id, aberto_em desc);
create index if not exists glr_chamados_aberto on public.glr_chamados (aberto_em desc);

create table if not exists public.glr_chamado_mensagens (
  id uuid primary key default gen_random_uuid(),
  chamado_id uuid not null references public.glr_chamados(id),
  autor text, texto text not null check (length(btrim(texto)) between 1 and 6000), criado_em timestamptz not null default now()
);
create index if not exists glr_chamado_mensagens_chamado on public.glr_chamado_mensagens (chamado_id, criado_em);

-- Quem, quando e prazo: o banco carimba, a tela não escolhe.
create or replace function public.glr_chamado_carimbo() returns trigger language plpgsql set search_path = public as $f$
declare quem text := nullif(auth.jwt()->>'email',''); h numeric;
begin
  if tg_op = 'INSERT' then
    new.aberto_em := now(); new.aberto_por := coalesce(quem, new.aberto_por, 'sistema'); new.status := 'aberto';
    new.primeira_resposta_em := null; new.resolvido_em := null; new.resolvido_por := null; new.avisado_em := null; new.atraso_avisado_em := null;
  else
    new.aberto_em := old.aberto_em; new.aberto_por := old.aberto_por; new.numero := old.numero;
    if new.status is distinct from old.status then
      if new.status <> 'aberto' and new.primeira_resposta_em is null then new.primeira_resposta_em := now(); end if;
      if new.status in ('resolvido','cancelado') then new.resolvido_em := now(); new.resolvido_por := coalesce(quem,'sistema');
      else new.resolvido_em := null; new.resolvido_por := null; end if;
    end if;
  end if;
  if tg_op = 'INSERT' or new.prioridade is distinct from old.prioridade then
    select horas_uteis into h from public.glr_sla_regras where prioridade = new.prioridade;
    new.prazo := public.glr_soma_horas_uteis(new.aberto_em, coalesce(h, 18));
  else new.prazo := old.prazo; end if;
  new.atualizado_em := now();
  return new;
end $f$;
create or replace function public.glr_chamado_msg_carimbo() returns trigger language plpgsql set search_path = public as $f$
begin new.autor := coalesce(nullif(auth.jwt()->>'email',''), new.autor, 'sistema'); new.criado_em := now(); return new; end $f$;
do $$ begin
  if not exists (select 1 from pg_trigger where tgname='glr_chamado_carimbo') then
    create trigger glr_chamado_carimbo before insert or update on public.glr_chamados for each row execute function public.glr_chamado_carimbo(); end if;
  if not exists (select 1 from pg_trigger where tgname='glr_chamado_msg_carimbo') then
    create trigger glr_chamado_msg_carimbo before insert on public.glr_chamado_mensagens for each row execute function public.glr_chamado_msg_carimbo(); end if;
end $$;

alter table public.glr_sla_regras enable row level security;
alter table public.glr_chamados enable row level security;
alter table public.glr_chamado_mensagens enable row level security;
do $$ declare t text; begin
  foreach t in array array['glr_sla_regras','glr_chamados','glr_chamado_mensagens'] loop
    if not exists (select 1 from pg_policies where tablename=t and policyname='equipe_le') then
      execute format('create policy equipe_le on public.%I for select to authenticated using ((select public.glr_eh_equipe()))', t); end if;
    if t <> 'glr_sla_regras' and not exists (select 1 from pg_policies where tablename=t and policyname='equipe_cria') then
      execute format('create policy equipe_cria on public.%I for insert to authenticated with check ((select public.glr_eh_equipe()))', t); end if;
    if t <> 'glr_chamado_mensagens' and not exists (select 1 from pg_policies where tablename=t and policyname='equipe_altera') then
      execute format('create policy equipe_altera on public.%I for update to authenticated using ((select public.glr_eh_equipe())) with check ((select public.glr_eh_equipe()))', t); end if;
  end loop;
end $$;
