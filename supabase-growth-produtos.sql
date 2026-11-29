-- ============================================================
-- GLR Growth Engine — Fase 3: Fábrica de novos produtos e anúncios
-- ------------------------------------------------------------
-- Um registro = uma ideia de produto/anúncio novo de um cliente (produto novo,
-- kit, variação, cor, medida, faixa de preço, outro marketplace, complementar,
-- demanda crescente) andando por 11 etapas, da oportunidade à escala.
-- Depois do lançamento, os anúncios ligados (item_ids) têm o faturamento e o
-- lucro medidos todo dia pelo Gerente de Conta (coluna resultado).
-- Aditiva: não altera nem apaga nada que já existe.
-- Acesso: só a equipe (glr_eh_equipe); o portal do cliente não lê nem grava.
-- Sem política de DELETE: arquivar é um status e o histórico fica.
-- ============================================================
create table if not exists public.glr_growth_produtos (
  id uuid primary key default gen_random_uuid(),
  cliente_id text not null,
  tipo text not null
    check (tipo in ('novo', 'exclusivo', 'kit', 'combinacao', 'variacao', 'cor', 'medida', 'faixa_preco', 'marketplace', 'complementar', 'demanda')),
  titulo text not null,
  descricao text,
  origem text not null default 'manual' check (origem in ('manual', 'expansao', 'concorrencia', 'central')),
  origem_ref text,                              -- chave da sugestão que originou (evita duplicar)
  marketplace text,                             -- canal alvo (ml, shopee, tiktok, amazon, magalu…)
  conta_id text,
  etapa text not null default 'oportunidade'
    check (etapa in ('oportunidade', 'mercado', 'viabilidade', 'custos', 'aprovacao', 'desenvolvimento', 'conteudo', 'cadastro', 'lancamento', 'validacao', 'escala')),
  status text not null default 'ativo' check (status in ('ativo', 'pausado', 'descartado', 'concluido')),
  responsavel text,
  custo_unit numeric,                           -- informado pela equipe na etapa de custos (opcional)
  preco_alvo numeric,
  item_ids text[] not null default '{}',        -- anúncios publicados ligados a este produto
  lancado_em date,
  resultado jsonb,                              -- gravado pelo Gerente: faturamento, unidades, lucro desde o lançamento
  historico jsonb not null default '[]'::jsonb, -- [{em, por, de, para, nota}]
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  atualizado_por uuid default auth.uid()
);

create index if not exists glr_growth_produtos_cliente_idx on public.glr_growth_produtos (cliente_id, status, etapa);
create unique index if not exists glr_growth_produtos_origem_uk on public.glr_growth_produtos (cliente_id, origem_ref) where origem_ref is not null;

alter table public.glr_growth_produtos enable row level security;

create policy fab_equipe_le on public.glr_growth_produtos for select to authenticated using ((select public.glr_eh_equipe()));
create policy fab_equipe_cria on public.glr_growth_produtos for insert to authenticated with check ((select public.glr_eh_equipe()));
create policy fab_equipe_altera on public.glr_growth_produtos for update to authenticated using ((select public.glr_eh_equipe())) with check ((select public.glr_eh_equipe()));

create policy portal_isolado on public.glr_growth_produtos as restrictive for all to authenticated
  using (not (select public.glr_eh_portal())) with check (not (select public.glr_eh_portal()));
