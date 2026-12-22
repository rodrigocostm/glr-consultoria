-- Bloco 2 do plano de escala (22/12/2026). Só acrescenta: nenhuma tabela existente muda.
-- glr_fila_excecoes: a Fila Única. Uma linha por exceção (assunto + cliente), com o R$
--    em jogo, o responsável e o desfecho. O servidor abre, atualiza e fecha sozinho o
--    que normalizou (api/_fila-unica.js); a equipe resolve, adia ou descarta pela tela.
--    Linhas fechadas ficam como histórico (tempo de resposta por gestor).
create table if not exists public.glr_fila_excecoes (
  id uuid primary key default gen_random_uuid(),
  chave text not null,
  tipo text not null,
  setor text not null default 'tecnico' check (setor in ('tecnico','comercial','operacional')),
  cliente_id text not null,
  cliente_nome text,
  gestor_id text,
  gestor_nome text,
  titulo text not null,
  detalhe text,
  recomendacao text,
  impacto numeric,
  prioridade numeric not null default 0,
  topo boolean not null default false,
  humano boolean not null default false,
  dados jsonb not null default '{}'::jsonb,
  status text not null default 'aberta' check (status in ('aberta','adiada','resolvida','descartada','normalizada')),
  aberta_em timestamptz not null default now(),
  atualizada_em timestamptz not null default now(),
  adiada_ate timestamptz,
  fechada_em timestamptz,
  fechada_por text,
  nota text
);
-- no máximo uma exceção viva por assunto e cliente
create unique index if not exists glr_fila_excecoes_viva on public.glr_fila_excecoes (chave) where status in ('aberta','adiada');
create index if not exists glr_fila_excecoes_status on public.glr_fila_excecoes (status, gestor_id, prioridade desc);
create index if not exists glr_fila_excecoes_fechada on public.glr_fila_excecoes (fechada_em desc) where fechada_em is not null;
create index if not exists glr_fila_excecoes_cliente on public.glr_fila_excecoes (cliente_id, aberta_em desc);
alter table public.glr_fila_excecoes enable row level security;
do $$ begin
  if not exists (select 1 from pg_policies where tablename='glr_fila_excecoes' and policyname='equipe_le') then
    create policy equipe_le on public.glr_fila_excecoes for select to authenticated using ((select public.glr_eh_equipe()));
  end if;
  if not exists (select 1 from pg_policies where tablename='glr_fila_excecoes' and policyname='equipe_decide') then
    create policy equipe_decide on public.glr_fila_excecoes for update to authenticated using ((select public.glr_eh_equipe())) with check ((select public.glr_eh_equipe()));
  end if;
end $$;

-- Quem fechou e quando: o banco carimba, a tela não escolhe.
create or replace function public.glr_fila_carimbo() returns trigger language plpgsql set search_path = public as $f$
begin
  if new.status is distinct from old.status then
    if new.status in ('resolvida','descartada','normalizada') then
      new.fechada_em := now();
      new.fechada_por := coalesce(nullif(auth.jwt()->>'email',''), 'sistema');
    else
      new.fechada_em := null; new.fechada_por := null;
    end if;
  end if;
  return new;
end $f$;
do $$ begin
  if not exists (select 1 from pg_trigger where tgname='glr_fila_carimbo') then
    create trigger glr_fila_carimbo before update on public.glr_fila_excecoes for each row execute function public.glr_fila_carimbo();
  end if;
end $$;

-- Pedidos por situação e loja (score de TikTok Shop, Amazon, Magalu e Shein). Respeita a RLS de quem chama.
create or replace function public.glr_pedidos_situacao(desde timestamptz)
returns table (marketplace text, conta_id text, situacao text, n bigint) language sql stable set search_path = public as $f$
  select p.marketplace, p.conta_id, p.situacao, count(*) from public.glr_pedidos p
  where p.criado_em >= desde and p.marketplace in ('tiktok','amazon','magalu','shein') group by 1,2,3;
$f$;
