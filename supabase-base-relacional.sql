-- Bloco 5 do plano de escala (22/12/2026). Só acrescenta: glr_storage continua valendo e igual.
-- 1) Gravação linha a linha: glr_gravar_linhas() aplica no banco, com a linha travada, só o que a pessoa
--    mudou. Antes cada navegador lia o documento inteiro, juntava e regravava: entre a leitura e a
--    gravação de um, a mudança do outro se perdia.
-- 2) Tabelas de verdade para clientes, tarefas, ações e custos (chamados e ações dos agentes já têm as
--    suas). Um gatilho mantém as quatro iguais ao documento na mesma transação, venha a gravação de onde vier.
-- 3) Histórico por linha: quem mudou, quando, antes e depois.
create table if not exists public.glr_rel_clientes (
  id text primary key, dados jsonb not null,
  nome text generated always as (dados->>'nome') stored, status text generated always as (dados->>'status') stored, gestor_id text generated always as (dados->>'gestorId') stored,
  atualizado_em timestamptz not null default now(), atualizado_por text);
create table if not exists public.glr_rel_tarefas (
  id text primary key, dados jsonb not null,
  titulo text generated always as (dados->>'titulo') stored, cliente_id text generated always as (dados->>'clienteId') stored, responsavel text generated always as (dados->>'responsavel') stored,
  status text generated always as (dados->>'status') stored, prioridade text generated always as (dados->>'prioridade') stored, prazo text generated always as (dados->>'prazo') stored,
  atualizado_em timestamptz not null default now(), atualizado_por text);
create table if not exists public.glr_rel_acoes (
  id text primary key, dados jsonb not null,
  cliente_id text generated always as (dados->>'clienteId') stored, data text generated always as (dados->>'data') stored, categoria text generated always as (dados->>'categoria') stored,
  responsavel text generated always as (dados->>'responsavel') stored, status text generated always as (dados->>'status') stored,
  atualizado_em timestamptz not null default now(), atualizado_por text);
-- id = anúncio, anúncio#variação ou pv:cliente:canal:conta:anúncio, como no catálogo de custos
create table if not exists public.glr_rel_custos (
  id text primary key, dados jsonb not null,
  custo numeric generated always as (case when jsonb_typeof(dados) = 'number' then (dados #>> '{}')::numeric end) stored,
  atualizado_em timestamptz not null default now(), atualizado_por text);
create index if not exists glr_rel_clientes_gestor_idx on public.glr_rel_clientes (gestor_id);
create index if not exists glr_rel_tarefas_cliente_idx on public.glr_rel_tarefas (cliente_id, status);
create index if not exists glr_rel_acoes_cliente_idx on public.glr_rel_acoes (cliente_id, data desc);

create table if not exists public.glr_linha_hist (
  id bigint generated always as identity primary key,
  colecao text not null, linha_id text not null, antes jsonb, depois jsonb, por text,
  em timestamptz not null default now());
create index if not exists glr_linha_hist_linha_idx on public.glr_linha_hist (colecao, linha_id, em desc);

alter table public.glr_rel_clientes enable row level security;
alter table public.glr_rel_tarefas enable row level security;
alter table public.glr_rel_acoes enable row level security;
alter table public.glr_rel_custos enable row level security;
alter table public.glr_linha_hist enable row level security;
-- a equipe lê; ninguém grava direto. O portal não enxerga (custo do cliente continua em glr_cliente_colecao)
create policy rel_equipe_le on public.glr_rel_clientes for select to authenticated using ((select public.glr_eh_equipe()));
create policy rel_equipe_le on public.glr_rel_tarefas for select to authenticated using ((select public.glr_eh_equipe()));
create policy rel_equipe_le on public.glr_rel_acoes for select to authenticated using ((select public.glr_eh_equipe()));
create policy rel_equipe_le on public.glr_rel_custos for select to authenticated using ((select public.glr_eh_equipe()));
create policy rel_equipe_le on public.glr_linha_hist for select to authenticated using ((select public.glr_eh_equipe()));

create or replace function public.glr_rel_tabela(p_chave text) returns text language sql immutable set search_path to 'public' as $$
  select case p_chave when 'glr_clientes' then 'glr_rel_clientes' when 'glr_tarefas' then 'glr_rel_tarefas' when 'glr_acoes' then 'glr_rel_acoes' when 'glr_vendas_custo_catalogo' then 'glr_rel_custos' end $$;

-- lista de itens com id, ou mapa chave → valor, vira linhas (id, dados)
create or replace function public.glr_linhas_de(d jsonb) returns table (id text, dados jsonb) language sql immutable set search_path to 'public' as $$
  select distinct on (e->>'id') e->>'id', e from jsonb_array_elements(case when jsonb_typeof(d) = 'array' then d else '[]'::jsonb end) with ordinality t(e, n) where e->>'id' is not null order by e->>'id', n desc
$$;

create or replace function public.glr_espelhar_linhas() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare tab text := public.glr_rel_tabela(new.chave); fonte text; quem text;
begin
  if tab is null or jsonb_typeof(new.dados) not in ('array', 'object') then return null; end if;
  if tg_op = 'UPDATE' and new.dados is not distinct from old.dados then return null; end if;
  quem := coalesce(auth.jwt()->>'email', 'sistema');
  fonte := case jsonb_typeof(new.dados) when 'array' then 'select id, dados from public.glr_linhas_de($1)' else 'select key id, value dados from jsonb_each($1)' end;
  execute format($q$
    with n as (%1$s), v as (select id, dados from public.%2$I),
    fora as (delete from public.%2$I t where not exists (select 1 from n where n.id = t.id) returning t.id),
    entra as (insert into public.%2$I (id, dados, atualizado_em, atualizado_por) select n.id, n.dados, now(), $2 from n left join v on v.id = n.id where v.id is null or v.dados is distinct from n.dados
      on conflict (id) do update set dados = excluded.dados, atualizado_em = excluded.atualizado_em, atualizado_por = excluded.atualizado_por returning id)
    insert into public.glr_linha_hist (colecao, linha_id, antes, depois, por)
      select $3, v.id, v.dados, null, $2 from fora join v using (id) union all select $3, n.id, v.dados, n.dados, $2 from entra join n using (id) left join v using (id)
  $q$, fonte, tab) using new.dados, quem, new.chave;
  return null;
exception when others then
  -- a tabela espelho nunca impede a pessoa de salvar; a falha fica registrada e glr_base_conferir() mostra a diferença
  insert into public.glr_linha_hist (colecao, linha_id, depois, por) values (new.chave, '*erro*', to_jsonb(sqlerrm), quem);
  return null;
end $$;
create trigger glr_espelhar_linhas after insert or update on public.glr_storage for each row execute function public.glr_espelhar_linhas();

-- Grava só as linhas que mudaram e devolve o documento inteiro como ficou.
--   p_mudancas: [{ id, dados, novo?, existente?, sub? }]
--     novo = só entra se ninguém criou; existente = só entra se ainda existir (não ressuscita o que outro apagou)
--     sub  = muda um campo de dentro (metas por mês e por dia); com tirar = true, apaga esse campo
--   p_soltos: itens antigos sem id, acrescentados se ainda não estiverem lá
-- Roda com a permissão de quem chama: valem as mesmas regras de acesso de glr_storage.
create or replace function public.glr_gravar_linhas(p_chave text, p_mudancas jsonb default '[]', p_remover text[] default '{}', p_soltos jsonb default '[]') returns jsonb
language plpgsql security invoker set search_path to 'public' as $$
declare d jsonb; novo jsonb; r jsonb; lista boolean := p_chave in ('glr_tarefas', 'glr_produtos', 'glr_gestores', 'glr_portal_configs'); m record;
begin
  if not lista and p_chave not in ('glr_vendas_custo_catalogo', 'glr_vendas_custo_historico', 'glr_vendas_custos', 'glr_ncm_catalogo', 'glr_sem_custo_venda', 'glr_metas', 'glr_metas_tacos', 'glr_metas_pedidos', 'glr_metas_mes', 'glr_metas_data_combinada',
    'glr_aliquotas', 'glr_comissao_contas', 'glr_contratos', 'glr_contas_inativas', 'glr_mc_vinculos', 'glr_produtos_cfg', 'glr_margem_minima', 'glr_plano_status') then raise exception 'Coleção sem gravação por linha: %', p_chave; end if;
  if jsonb_typeof(p_mudancas) <> 'array' or jsonb_typeof(p_soltos) <> 'array' then raise exception 'Formato inválido.'; end if;
  insert into public.glr_storage (chave, dados, atualizado_em) values (p_chave, case when lista then '[]'::jsonb else '{}'::jsonb end, clock_timestamp()) on conflict (chave) do nothing;
  if p_chave = 'glr_produtos' and cardinality(p_remover) > 0 then
    -- o banco só aceita tirar produto que esteja na lista de excluídos de propósito (supabase-proteger-produtos.sql)
    insert into public.glr_storage (chave, dados, atualizado_em) values ('glr_produtos_excluidos', '[]', clock_timestamp()) on conflict (chave) do nothing;
    update public.glr_storage s set atualizado_em = clock_timestamp(), dados = (select coalesce(jsonb_agg(e order by n), '[]') from (select e, n from jsonb_array_elements(s.dados || (select jsonb_agg(jsonb_build_object('id', x, 'em', now())) from unnest(p_remover) x)) with ordinality t(e, n) order by n desc limit 5000) u) where s.chave = 'glr_produtos_excluidos';
  end if;
  select dados into d from public.glr_storage where chave = p_chave for update;
  if not found then raise exception 'Sem acesso à coleção %.', p_chave; end if;
  if jsonb_typeof(d) <> (case when lista then 'array' else 'object' end) then raise exception 'A coleção % está em formato inesperado.', p_chave; end if;
  if lista then
    with atual as (select e, e->>'id' id, n from jsonb_array_elements(d) with ordinality t(e, n)),
    mud as (select distinct on (x->>'id') x->>'id' id, x->'dados' dados, coalesce((x->>'novo')::boolean, false) nv, coalesce((x->>'existente')::boolean, false) ex, k from jsonb_array_elements(p_mudancas) with ordinality t(x, k) where x->>'id' is not null order by x->>'id', k desc),
    fim as (select case when mud.id is not null and not mud.nv then mud.dados else atual.e end v, atual.n ordem from atual left join mud on mud.id = atual.id where atual.id is null or not (atual.id = any (p_remover))
      union all select mud.dados, 1e9 + mud.k from mud where not mud.ex and not exists (select 1 from atual where atual.id = mud.id)
      union all select e, 2e9 + n from jsonb_array_elements(p_soltos) with ordinality t(e, n) where e->>'id' is null and not exists (select 1 from atual where atual.e = t.e))
    select coalesce(jsonb_agg(v order by ordem), '[]') into novo from fim;
  else
    select (d - p_remover) || coalesce(jsonb_object_agg(x->>'id', x->'dados' order by k), '{}') into novo from jsonb_array_elements(p_mudancas) with ordinality t(x, k)
      where x->>'id' is not null and x->>'sub' is null and not (coalesce((x->>'novo')::boolean, false) and d ? (x->>'id')) and not (coalesce((x->>'existente')::boolean, false) and not d ? (x->>'id'));
    for m in select x->>'id' id, x->>'sub' sub, x->'dados' v, coalesce((x->>'tirar')::boolean, false) tirar from jsonb_array_elements(p_mudancas) x where x->>'id' is not null and x->>'sub' is not null loop
      r := case when jsonb_typeof(novo->m.id) = 'object' then novo->m.id else '{}'::jsonb end;
      novo := novo || jsonb_build_object(m.id, case when m.tirar then r - m.sub else r || jsonb_build_object(m.sub, m.v) end);
    end loop;
  end if;
  if novo is not distinct from d then return d; end if;
  update public.glr_storage set dados = novo, atualizado_em = greatest(clock_timestamp(), atualizado_em + interval '1 millisecond') where chave = p_chave returning dados into novo;
  return novo;
end $$;

-- documento × tabela: as duas contagens precisam bater e "diferentes" precisa ser zero
create or replace function public.glr_base_conferir() returns table (colecao text, no_documento bigint, na_tabela bigint, diferentes bigint) language plpgsql stable security invoker set search_path to 'public' as $$
declare c text;
begin
  foreach c in array array['glr_clientes', 'glr_tarefas', 'glr_acoes', 'glr_vendas_custo_catalogo'] loop
    return query execute format('with n as (%s), t as (select id, dados from public.%I) select %L::text, (select count(*) from n), (select count(*) from t), (select count(*) from n full join t using (id) where n.dados is distinct from t.dados)',
      case c when 'glr_vendas_custo_catalogo' then format('select e.key id, e.value dados from public.glr_storage s, jsonb_each(s.dados) e where s.chave = %L', c) else format('select l.id, l.dados from public.glr_storage s, public.glr_linhas_de(s.dados) l where s.chave = %L', c) end, public.glr_rel_tabela(c), c);
  end loop;
end $$;

-- carga inicial, sem encher o histórico
insert into public.glr_rel_clientes (id, dados, atualizado_por) select l.id, l.dados, 'carga inicial' from public.glr_storage s, public.glr_linhas_de(s.dados) l where s.chave = 'glr_clientes' on conflict do nothing;
insert into public.glr_rel_tarefas (id, dados, atualizado_por) select l.id, l.dados, 'carga inicial' from public.glr_storage s, public.glr_linhas_de(s.dados) l where s.chave = 'glr_tarefas' on conflict do nothing;
insert into public.glr_rel_acoes (id, dados, atualizado_por) select l.id, l.dados, 'carga inicial' from public.glr_storage s, public.glr_linhas_de(s.dados) l where s.chave = 'glr_acoes' on conflict do nothing;
insert into public.glr_rel_custos (id, dados, atualizado_por) select e.key, e.value, 'carga inicial' from public.glr_storage s, jsonb_each(s.dados) e where s.chave = 'glr_vendas_custo_catalogo' on conflict do nothing;
