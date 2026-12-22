-- Bloco 4 do plano de escala (22/12/2026). Só acrescenta: nenhuma tabela existente muda.
-- Time de Agentes Executores (parte do PR #245, revista):
--   glr_cliente_politica = o que os agentes podem fazer em cada cliente (margens, tetos, agentes, simulação)
--   glr_acao_fila        = uma linha por ação: antes, depois, motivo, resultado e como desfazer
--   glr_executor_rodada  = uma linha por cliente e dia: o que cada agente olhou e o placar antes e depois
-- Só o servidor grava (service role). A equipe lê; o portal do cliente não enxerga nada daqui.
create table if not exists public.glr_cliente_politica (
  cliente_id text primary key,
  cliente_nome text not null,
  ativo boolean not null default false,
  dry_run boolean not null default true,
  kill_switch boolean not null default false,
  piloto_inicio date,
  -- como o ADS que já roda sozinho (Shopee) se comporta neste cliente: 'atual' não muda nada
  ads_atual text not null default 'atual' check (ads_atual in ('atual','simulacao')),
  margem_ideal_pct numeric(6,2) check (margem_ideal_pct between 0 and 80),
  margem_minima_pct numeric(6,2) not null default 8 check (margem_minima_pct between 0 and 80),
  verba_ads_mes_max numeric(14,2) check (verba_ads_mes_max > 0),
  tacos_max_pct numeric(6,2) check (tacos_max_pct > 0 and tacos_max_pct <= 100),
  variacao_preco_max_pct numeric(6,2) not null default 8 check (variacao_preco_max_pct between 1 and 30),
  desconto_max_pct numeric(6,2) not null default 15 check (desconto_max_pct between 1 and 50),
  variacao_ads_max_pct numeric(6,2) not null default 20 check (variacao_ads_max_pct between 1 and 50),
  acoes_dia_max integer not null default 25 check (acoes_dia_max between 1 and 100),
  agentes text[] not null default '{}',
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  atualizado_por text,
  constraint glr_cliente_politica_margem check (margem_ideal_pct is null or margem_ideal_pct >= margem_minima_pct),
  -- sem margem ideal combinada com o cliente, o automático não liga
  constraint glr_cliente_politica_real check (dry_run or margem_ideal_pct is not null)
);

create table if not exists public.glr_acao_fila (
  id bigint generated always as identity primary key,
  cliente_id text not null,
  cliente_nome text,
  marketplace text not null default '',
  conta_id text not null default '',
  agente text not null,
  tipo text not null,
  status text not null check (status in ('pendente','executando','dry_run','executada','erro','escalada','rejeitada','ciente','desfeita','expirada')),
  chave text not null unique,
  item_id text,
  rotulo text,
  motivo text not null,
  trava text,
  impacto numeric(14,2),
  antes jsonb not null default '{}'::jsonb,
  depois jsonb not null default '{}'::jsonb,
  payload jsonb,
  rollback jsonb,
  resultado jsonb,
  erro text,
  parecer text check (parecer in ('certo','errado')),
  log_id text,
  criado_em timestamptz not null default now(),
  executado_em timestamptz,
  desfeito_em timestamptz,
  decidido_em timestamptz,
  decidido_por text
);
create index if not exists glr_acao_fila_cliente_idx on public.glr_acao_fila (cliente_id, criado_em desc);
create index if not exists glr_acao_fila_abertas_idx on public.glr_acao_fila (status, criado_em) where status in ('pendente','executando','escalada');

create table if not exists public.glr_executor_rodada (
  cliente_id text not null,
  dia date not null,
  agentes jsonb not null default '{}'::jsonb,
  placar jsonb,
  erro text,
  ultima_em timestamptz not null default now(),
  primary key (cliente_id, dia)
);

alter table public.glr_cliente_politica enable row level security;
alter table public.glr_acao_fila enable row level security;
alter table public.glr_executor_rodada enable row level security;
create policy exec_politica_equipe_le on public.glr_cliente_politica for select to authenticated using ((select public.glr_eh_equipe()));
create policy exec_acao_equipe_le on public.glr_acao_fila for select to authenticated using ((select public.glr_eh_equipe()));
create policy exec_rodada_equipe_le on public.glr_executor_rodada for select to authenticated using ((select public.glr_eh_equipe()));

-- Piloto: só a Zion, em simulação
insert into public.glr_cliente_politica (cliente_id, cliente_nome, ativo, dry_run, ads_atual, piloto_inicio, agentes, atualizado_por)
values ('11', 'Zion', true, true, 'simulacao', '2026-12-22',
  array['ads_shopee','ads_ml','preco','promocao','estoque','anuncio','prevenda','expansao','financeiro'], 'piloto')
on conflict (cliente_id) do nothing;
