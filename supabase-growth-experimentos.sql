-- ============================================================
-- GLR Growth Engine — Fase 2: Laboratório de conversão
-- ------------------------------------------------------------
-- Um experimento = uma mudança num anúncio (foto, título, preço, cupom, kit…)
-- com hipótese, responsável e janela. A medição antes × depois é calculada todo
-- dia pelo Gerente de Conta (coluna medicao, com a loja inteira como controle de
-- sazonalidade e as interferências encontradas); a conclusão é do gestor.
-- Aditiva: não altera nem apaga nada que já existe.
-- Acesso: só a equipe (glr_eh_equipe); o portal do cliente não lê nem grava.
-- Sem política de DELETE: cancelar é um status e o histórico fica.
-- Já aplicada em produção (29/11/2026).
-- ============================================================
create table if not exists public.glr_growth_experimentos (
  id uuid primary key default gen_random_uuid(),
  cliente_id text not null,
  marketplace text not null,
  conta_id text not null,
  produto_id text not null,
  produto_nome text,
  op_id text,                                   -- oportunidade da Central que originou o teste (opcional)
  mudanca text not null
    check (mudanca in ('foto', 'titulo', 'descricao', 'preco', 'cupom', 'kit', 'frete', 'variacao', 'ads', 'outro')),
  hipotese text not null,
  responsavel text,
  inicio date not null,
  fim date not null,
  status text not null default 'ativo' check (status in ('ativo', 'concluido', 'cancelado')),
  medicao jsonb,                                -- gravada pelo Gerente: antes, depois, variação, interferências, sugestão
  conclusao text check (conclusao in ('funcionou', 'sem_efeito', 'piorou', 'inconclusivo')),
  aprendizado text,
  proxima_acao text,
  historico jsonb not null default '[]'::jsonb, -- [{em, por, acao, nota}]
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  atualizado_por uuid default auth.uid(),
  check (fim >= inicio)
);

create index if not exists glr_growth_experimentos_cliente_idx on public.glr_growth_experimentos (cliente_id, status);
create index if not exists glr_growth_experimentos_produto_idx on public.glr_growth_experimentos (marketplace, conta_id, produto_id);

alter table public.glr_growth_experimentos enable row level security;

create policy lab_equipe_le on public.glr_growth_experimentos for select to authenticated using ((select public.glr_eh_equipe()));
create policy lab_equipe_cria on public.glr_growth_experimentos for insert to authenticated with check ((select public.glr_eh_equipe()));
create policy lab_equipe_altera on public.glr_growth_experimentos for update to authenticated using ((select public.glr_eh_equipe())) with check ((select public.glr_eh_equipe()));

create policy portal_isolado on public.glr_growth_experimentos as restrictive for all to authenticated
  using (not (select public.glr_eh_portal())) with check (not (select public.glr_eh_portal()));
