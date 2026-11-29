-- ============================================================
-- GLR Growth Engine — Fase 1: acompanhamento das oportunidades
-- ------------------------------------------------------------
-- Uma linha por oportunidade que alguém da equipe tocou (aprovou, executou,
-- validou ou descartou). As oportunidades em si são recalculadas todo dia pelo
-- Gerente de Conta (glr_sync_estado recurso 'growth'); aqui fica só o que é
-- decisão humana: status, responsável, prazo, linha de base e histórico.
-- Aditiva: não altera nem apaga nada que já existe.
-- Acesso: só a equipe (glr_eh_equipe); o portal do cliente não lê nem grava.
-- Já aplicada em produção (29/11/2026).
-- ============================================================
create table if not exists public.glr_growth_acoes (
  id text primary key,                         -- id da oportunidade (tipo:mkt:conta:produto)
  cliente_id text not null,
  marketplace text,
  conta_id text,
  produto_id text,
  tipo text not null,
  titulo text,
  status text not null default 'nova'
    check (status in ('nova', 'aprovada', 'em_execucao', 'executada', 'validada', 'sem_efeito', 'descartada')),
  responsavel text,
  prazo date,
  potencial_faturamento numeric,
  potencial_lucro numeric,
  linha_base jsonb,                            -- métricas do produto no momento da aprovação
  resultado jsonb,                             -- medição observacional e conclusão do gestor
  historico jsonb not null default '[]'::jsonb, -- [{em, por, de, para, nota}]
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  atualizado_por uuid default auth.uid()
);

create index if not exists glr_growth_acoes_cliente_idx on public.glr_growth_acoes (cliente_id, status);

alter table public.glr_growth_acoes enable row level security;

-- Equipe lê, cria e altera. Sem política de DELETE: descartar é um status e o histórico fica.
-- (Aplicada em produção em 29/11/2026 nesta forma, sem DROP/REVOKE.)
create policy growth_equipe_le on public.glr_growth_acoes for select to authenticated using ((select public.glr_eh_equipe()));
create policy growth_equipe_cria on public.glr_growth_acoes for insert to authenticated with check ((select public.glr_eh_equipe()));
create policy growth_equipe_altera on public.glr_growth_acoes for update to authenticated using ((select public.glr_eh_equipe())) with check ((select public.glr_eh_equipe()));

-- Mesmo padrão das outras tabelas: o portal nunca enxerga, mesmo que outra política seja criada depois.
create policy portal_isolado on public.glr_growth_acoes as restrictive for all to authenticated
  using (not (select public.glr_eh_portal())) with check (not (select public.glr_eh_portal()));
