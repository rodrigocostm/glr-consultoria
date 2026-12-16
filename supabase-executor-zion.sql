-- Executor da Zion (Fase 1)
-- SOMENTE cria tabelas, índices, uma função e políticas novas.
-- Não altera tabelas que já existem. Pode rodar de novo: o seed não
-- desfaz um dry-run que já tenha sido desligado.
--
-- Não aplicar neste PR. Depois da revisão, rodar no SQL Editor do
-- projeto rrodqlejqyaoomutriiw e só então publicar a Vercel.

begin;

create table if not exists public.glr_cliente_politica (
  cliente_id text primary key,
  cliente_nome text not null,
  ativo boolean not null default false,
  dry_run boolean not null default true,
  kill_switch boolean not null default false,
  piloto_inicio date,
  margem_minima_pct numeric(6,2) not null default 8,
  max_variacao_preco_acao_pct numeric(6,2) not null default 8,
  max_variacao_preco_dia_pct numeric(6,2) not null default 15,
  max_desconto_promo_pct numeric(6,2) not null default 15,
  max_variacao_ads_dia_pct numeric(6,2) not null default 20,
  max_acoes_dia integer not null default 25,
  max_edicoes_anuncio_dia integer not null default 8,
  max_respostas_sac_dia integer not null default 30,
  max_pausas_estoque_dia integer not null default 15,
  max_anuncios_novos_dia integer not null default 3,
  max_deslistar_dia integer not null default 3,
  max_reembolso_auto numeric(14,2) not null default 0,
  agente_preco boolean not null default false,
  agente_promo boolean not null default false,
  agente_ads_shopee boolean not null default false,
  agente_ads_ml boolean not null default false,
  agente_anuncio boolean not null default false,
  agente_sac boolean not null default false,
  agente_estoque boolean not null default false,
  agente_concorrencia boolean not null default false,
  agente_campanha boolean not null default false,
  agente_mix boolean not null default false,
  agente_expansao boolean not null default false,
  agente_reputacao boolean not null default false,
  agente_fotos boolean not null default false,
  agente_financeiro boolean not null default false,
  agente_orquestrador boolean not null default false,
  atualizado_em timestamptz not null default now(),
  atualizado_por text,
  constraint glr_cliente_politica_faixas check (
    margem_minima_pct between 0 and 80
    and max_variacao_preco_acao_pct between 1 and 30
    and max_variacao_preco_dia_pct between 1 and 40
    and max_desconto_promo_pct between 1 and 50
    and max_variacao_ads_dia_pct between 1 and 50
    and max_acoes_dia between 1 and 80
    and max_edicoes_anuncio_dia between 0 and 30
    and max_respostas_sac_dia between 0 and 80
    and max_pausas_estoque_dia between 0 and 40
    and max_anuncios_novos_dia between 0 and 20
    and max_deslistar_dia between 0 and 20
    and max_reembolso_auto between 0 and 500
  )
);

create table if not exists public.glr_acao_fila (
  id bigint generated always as identity primary key,
  cliente_id text not null,
  cliente_nome text,
  conta_id text not null default '',
  marketplace text not null default '',
  agente text not null,
  tipo text not null,
  status text not null,
  motivo text not null,
  chave text not null,
  rotulo text,
  item_id text,
  antes jsonb not null default '{}'::jsonb,
  depois jsonb not null default '{}'::jsonb,
  payload jsonb not null default '{}'::jsonb,
  rollback jsonb,
  resultado jsonb,
  erro text,
  origem text not null default 'executor',
  criado_em timestamptz not null default now(),
  executado_em timestamptz,
  desfeito_em timestamptz,
  decidido_em timestamptz,
  decidido_por text,
  constraint glr_acao_fila_status check (status in (
    'pendente','executando','dry_run','executada','erro','bloqueada','escalada','aprovada','rejeitada','desfeita','ciente'
  )),
  constraint glr_acao_fila_chave unique (chave)
);

create index if not exists glr_acao_fila_cliente_data on public.glr_acao_fila (cliente_id, criado_em desc);
create index if not exists glr_acao_fila_pronta on public.glr_acao_fila (criado_em) where status in ('pendente','aprovada');

create table if not exists public.glr_sku_custo (
  id bigint generated always as identity primary key,
  cliente_id text not null,
  marketplace text not null default '',
  conta_id text not null default '',
  item_id text not null default '',
  sku text not null default '',
  titulo text,
  custo numeric(14,4) not null,
  fonte text not null default 'csv',
  atualizado_em timestamptz not null default now(),
  constraint glr_sku_custo_positivo check (custo >= 0 and custo <= 10000000),
  constraint glr_sku_custo_ref unique (cliente_id, marketplace, item_id, sku)
);

create index if not exists glr_sku_custo_cliente_item on public.glr_sku_custo (cliente_id, item_id);

create table if not exists public.glr_executor_rodada (
  id bigint generated always as identity primary key,
  cliente_id text not null,
  agente text not null,
  iniciado_em timestamptz not null default now(),
  terminado_em timestamptz,
  status text not null,
  resumo jsonb not null default '{}'::jsonb
);

create index if not exists glr_executor_rodada_cliente on public.glr_executor_rodada (cliente_id, agente, iniciado_em desc);

-- Uma ação por vez, sem duas rodadas pegarem a mesma linha.
create or replace function public.glr_acao_reivindicar(p_cliente text, p_limite integer)
returns setof public.glr_acao_fila
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_cliente is null or length(p_cliente) > 40 or p_limite is null or p_limite < 1 or p_limite > 20 then
    return;
  end if;
  return query
  update public.glr_acao_fila f
     set status = 'executando'
   where f.id in (
     select id from public.glr_acao_fila
      where cliente_id = p_cliente and status in ('pendente','aprovada')
      order by criado_em
      limit p_limite
      for update skip locked
   )
  returning *;
end;
$$;

revoke all on function public.glr_acao_reivindicar(text, integer) from public, anon, authenticated;
grant execute on function public.glr_acao_reivindicar(text, integer) to service_role;

alter table public.glr_cliente_politica enable row level security;
alter table public.glr_acao_fila enable row level security;
alter table public.glr_sku_custo enable row level security;
alter table public.glr_executor_rodada enable row level security;

revoke all on public.glr_cliente_politica, public.glr_acao_fila, public.glr_sku_custo, public.glr_executor_rodada from anon, authenticated;
grant select on public.glr_cliente_politica, public.glr_acao_fila, public.glr_sku_custo, public.glr_executor_rodada to authenticated;

do $$
begin
  if exists (select 1 from pg_proc where proname = 'glr_eh_equipe') then
    execute 'drop policy if exists equipe_le on public.glr_cliente_politica';
    execute 'create policy equipe_le on public.glr_cliente_politica for select to authenticated using ((select public.glr_eh_equipe()))';
    execute 'drop policy if exists equipe_le on public.glr_acao_fila';
    execute 'create policy equipe_le on public.glr_acao_fila for select to authenticated using ((select public.glr_eh_equipe()))';
    execute 'drop policy if exists equipe_le on public.glr_sku_custo';
    execute 'create policy equipe_le on public.glr_sku_custo for select to authenticated using ((select public.glr_eh_equipe()))';
    execute 'drop policy if exists equipe_le on public.glr_executor_rodada';
    execute 'create policy equipe_le on public.glr_executor_rodada for select to authenticated using ((select public.glr_eh_equipe()))';
  end if;
end $$;

-- Liga o piloto só para a Zion, em simulação. Reexecução não mexe na linha.
insert into public.glr_cliente_politica (
  cliente_id, cliente_nome, ativo, dry_run, kill_switch,
  agente_preco, agente_promo, agente_ads_shopee, agente_ads_ml, agente_anuncio,
  agente_sac, agente_estoque, agente_concorrencia, agente_campanha, agente_mix,
  agente_expansao, agente_reputacao, agente_fotos, agente_financeiro, agente_orquestrador
)
select c->>'id', c->>'nome', true, true, false,
  true, true, true, true, true,
  true, true, true, true, true,
  true, true, true, true, true
from public.glr_storage s,
  jsonb_array_elements(case when jsonb_typeof(s.dados) = 'array' then s.dados else '[]'::jsonb end) c
where s.chave = 'glr_clientes'
  and c->>'nome' = 'Zion'
  and (
    select count(*)
    from public.glr_storage s2,
      jsonb_array_elements(case when jsonb_typeof(s2.dados) = 'array' then s2.dados else '[]'::jsonb end) z
    where s2.chave = 'glr_clientes' and z->>'nome' = 'Zion'
  ) = 1
on conflict (cliente_id) do nothing;

commit;
