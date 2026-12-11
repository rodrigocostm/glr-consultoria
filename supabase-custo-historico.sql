-- Custo a partir de uma data (js/custo-historico.js): histórico por chave do catálogo
-- glr_vendas_custo_historico = { chave: [[dia, valor], ...] }. O portal lê a fatia do cliente
-- em glr_cliente_colecao (colecao 'custo_historico'), como já faz com o catálogo de custos.

alter table public.glr_cliente_colecao drop constraint if exists glr_cliente_colecao_colecao_check;
alter table public.glr_cliente_colecao add constraint glr_cliente_colecao_colecao_check
  check (colecao in ('custos', 'custo_catalogo', 'custo_historico', 'aliquotas', 'vendas_linhas'));

create or replace function public.glr_repartir_colecoes_trg() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.chave in ('glr_aliquotas', 'glr_vendas_custo_catalogo', 'glr_vendas_custo_historico', 'glr_vendas_custos', 'glr_vendas_linhas', 'glr_produtos', 'glr_portal_configs') then
    insert into public.glr_repartir_pendente (id, desde) values (1, now()) on conflict (id) do nothing;
  end if;
  return new;
end;
$$;

create or replace function public.glr_repartir_colecoes() returns void
language plpgsql security definer set search_path = public as $$
declare
  cfg jsonb;
  aliq jsonb := coalesce((select dados from public.glr_storage where chave = 'glr_aliquotas'), '{}'::jsonb);
  cat jsonb := coalesce((select dados from public.glr_storage where chave = 'glr_vendas_custo_catalogo'), '{}'::jsonb);
  hist jsonb := coalesce((select dados from public.glr_storage where chave = 'glr_vendas_custo_historico'), '{}'::jsonb);
  custos jsonb := coalesce((select dados from public.glr_storage where chave = 'glr_vendas_custos'), '{}'::jsonb);
  linhas jsonb := coalesce((select dados from public.glr_storage where chave = 'glr_vendas_linhas'), '[]'::jsonb);
  produtos jsonb := coalesce((select dados from public.glr_storage where chave = 'glr_produtos'), '[]'::jsonb);
  portais jsonb := coalesce((select dados from public.glr_storage where chave = 'glr_portal_configs'), '[]'::jsonb);
  cid text;
  contas text[];
  fatia jsonb;
  antigo jsonb;
begin
  if jsonb_typeof(portais) <> 'array' then return; end if;
  if jsonb_typeof(aliq) <> 'object' then aliq := '{}'::jsonb; end if;
  if jsonb_typeof(cat) <> 'object' then cat := '{}'::jsonb; end if;
  if jsonb_typeof(hist) <> 'object' then hist := '{}'::jsonb; end if;
  if jsonb_typeof(custos) <> 'object' then custos := '{}'::jsonb; end if;
  if jsonb_typeof(linhas) <> 'array' then linhas := '[]'::jsonb; end if;
  if jsonb_typeof(produtos) <> 'array' then produtos := '[]'::jsonb; end if;

  for cfg in select value from jsonb_array_elements(portais) loop
    cid := cfg->>'clienteId';
    if cid is null or cid = '' then continue; end if;
    select coalesce(array_agg(x), '{}') into contas
      from jsonb_array_elements_text(coalesce(cfg->'contaIds', '[]'::jsonb)) x;

    select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) into fatia
      from jsonb_each(aliq) e where e.key = any (contas);
    insert into public.glr_cliente_colecao (cliente_id, colecao, dados, versao, atualizado_em)
    values (cid, 'aliquotas', fatia, 1, now())
    on conflict (cliente_id, colecao) do update
      set dados = excluded.dados, versao = public.glr_cliente_colecao.versao + 1, atualizado_em = now()
      where public.glr_cliente_colecao.dados is distinct from excluded.dados;

    antigo := coalesce((select gc.dados from public.glr_cliente_colecao gc where gc.cliente_id = cid and gc.colecao = 'custo_catalogo'), '{}'::jsonb);
    if jsonb_typeof(antigo) <> 'object' then antigo := '{}'::jsonb; end if;
    select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) into fatia
      from jsonb_each(cat) e
     where e.key in (
             select a->>'id'
               from jsonb_array_elements(produtos) p,
                    jsonb_array_elements(case when jsonb_typeof(p->'anuncios') = 'array' then p->'anuncios' else '[]'::jsonb end) a
              where p->>'clienteId' = cid and coalesce(a->>'id', '') <> ''
             union
             select ci.item_id from public.glr_conta_item ci where ci.conta_id = any (contas)
             union
             select jsonb_object_keys(antigo));
    insert into public.glr_cliente_colecao (cliente_id, colecao, dados, versao, atualizado_em)
    values (cid, 'custo_catalogo', fatia, 1, now())
    on conflict (cliente_id, colecao) do update
      set dados = excluded.dados, versao = public.glr_cliente_colecao.versao + 1, atualizado_em = now()
      where public.glr_cliente_colecao.dados is distinct from excluded.dados;

    -- Histórico de custo: as mesmas chaves do catálogo do cliente, mais as variações ("id#variação")
    -- dos anúncios dele e o que ele mesmo já gravou pelo portal.
    antigo := coalesce((select gc.dados from public.glr_cliente_colecao gc where gc.cliente_id = cid and gc.colecao = 'custo_historico'), '{}'::jsonb);
    if jsonb_typeof(antigo) <> 'object' then antigo := '{}'::jsonb; end if;
    select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) into fatia
      from jsonb_each(hist) e
     where split_part(e.key, '#', 1) in (
             select a->>'id'
               from jsonb_array_elements(produtos) p,
                    jsonb_array_elements(case when jsonb_typeof(p->'anuncios') = 'array' then p->'anuncios' else '[]'::jsonb end) a
              where p->>'clienteId' = cid and coalesce(a->>'id', '') <> ''
             union
             select ci.item_id from public.glr_conta_item ci where ci.conta_id = any (contas))
        or e.key in (select jsonb_object_keys(antigo));
    insert into public.glr_cliente_colecao (cliente_id, colecao, dados, versao, atualizado_em)
    values (cid, 'custo_historico', fatia, 1, now())
    on conflict (cliente_id, colecao) do update
      set dados = excluded.dados, versao = public.glr_cliente_colecao.versao + 1, atualizado_em = now()
      where public.glr_cliente_colecao.dados is distinct from excluded.dados;

    select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) into fatia
      from jsonb_each(custos) e
     where exists (select 1 from public.glr_pedidos gp where gp.pedido_id = e.key and gp.conta_id = any (contas));
    insert into public.glr_cliente_colecao (cliente_id, colecao, dados, versao, atualizado_em)
    values (cid, 'custos', fatia, 1, now())
    on conflict (cliente_id, colecao) do update
      set dados = excluded.dados, versao = public.glr_cliente_colecao.versao + 1, atualizado_em = now()
      where public.glr_cliente_colecao.dados is distinct from excluded.dados;

    insert into public.glr_cliente_colecao (cliente_id, colecao, dados, versao, atualizado_em)
    values (cid, 'vendas_linhas', linhas, 1, now())
    on conflict (cliente_id, colecao) do update
      set dados = excluded.dados, versao = public.glr_cliente_colecao.versao + 1, atualizado_em = now()
      where public.glr_cliente_colecao.dados is distinct from excluded.dados;
  end loop;
end;
$$;
revoke all on function public.glr_repartir_colecoes() from public, anon, authenticated;
