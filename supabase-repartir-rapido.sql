-- Deixa a repartição de custos por cliente leve (07/12/2026).
-- Em 07/12/2026 o banco travou: glr_repartir_colecoes() relia, para cada um
-- dos 12 portais, todos os itens de todos os pedidos (~400 mil) e montava os
-- documentos chave a chave. Rodava a cada alteração de produtos/custos e
-- chegou a 100 s por execução.
-- Agora:
--  * glr_conta_item guarda (conta, anúncio) já vendidos, mantida por trigger
--    em glr_pedidos, e substitui a varredura dos pedidos;
--  * índice em glr_pedidos(pedido_id) para casar custos por pedido;
--  * as fatias são montadas com jsonb_object_agg em vez de laços.
-- O resultado por cliente é o mesmo de antes.

create table if not exists public.glr_conta_item (
  conta_id text not null,
  item_id text not null,
  primary key (conta_id, item_id)
);
alter table public.glr_conta_item enable row level security;
revoke all on public.glr_conta_item from anon, authenticated;

create index if not exists glr_pedidos_pedido_id on public.glr_pedidos (pedido_id);

create or replace function public.glr_conta_item_trg() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if jsonb_typeof(new.itens) = 'array' then
    insert into public.glr_conta_item (conta_id, item_id)
    select distinct new.conta_id, it->>'item_id'
      from jsonb_array_elements(new.itens) it
     where coalesce(it->>'item_id', '') <> '' and new.conta_id is not null
    on conflict do nothing;
  end if;
  return new;
end;
$$;
revoke all on function public.glr_conta_item_trg() from public, anon, authenticated;

drop trigger if exists glr_conta_item on public.glr_pedidos;
create trigger glr_conta_item
  after insert or update of itens on public.glr_pedidos
  for each row execute function public.glr_conta_item_trg();

insert into public.glr_conta_item (conta_id, item_id)
select distinct gp.conta_id, it->>'item_id'
  from public.glr_pedidos gp,
       jsonb_array_elements(case when jsonb_typeof(gp.itens) = 'array' then gp.itens else '[]'::jsonb end) it
 where gp.conta_id is not null and coalesce(it->>'item_id', '') <> ''
on conflict do nothing;

create or replace function public.glr_repartir_colecoes() returns void
language plpgsql security definer set search_path = public as $$
declare
  cfg jsonb;
  aliq jsonb := coalesce((select dados from public.glr_storage where chave = 'glr_aliquotas'), '{}'::jsonb);
  cat jsonb := coalesce((select dados from public.glr_storage where chave = 'glr_vendas_custo_catalogo'), '{}'::jsonb);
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
  if jsonb_typeof(custos) <> 'object' then custos := '{}'::jsonb; end if;
  if jsonb_typeof(linhas) <> 'array' then linhas := '[]'::jsonb; end if;
  if jsonb_typeof(produtos) <> 'array' then produtos := '[]'::jsonb; end if;

  -- Pedidos que têm custo lançado, com a conta de cada um (uma vez por execução).
  create temp table if not exists _glr_custo_conta (pedido_id text, conta_id text) on commit drop;
  truncate _glr_custo_conta;
  insert into _glr_custo_conta
  select distinct gp.pedido_id, gp.conta_id
    from public.glr_pedidos gp
   where gp.pedido_id in (select jsonb_object_keys(custos));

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

    -- Ids do cliente: anúncios dos produtos dele, anúncios já vendidos nas contas
    -- dele e ids que ele mesmo já gravou e que continuam no catálogo global.
    antigo := coalesce((select dados from public.glr_cliente_colecao where cliente_id = cid and colecao = 'custo_catalogo'), '{}'::jsonb);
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
             select jsonb_object_keys(antigo)
           );
    insert into public.glr_cliente_colecao (cliente_id, colecao, dados, versao, atualizado_em)
    values (cid, 'custo_catalogo', fatia, 1, now())
    on conflict (cliente_id, colecao) do update
      set dados = excluded.dados, versao = public.glr_cliente_colecao.versao + 1, atualizado_em = now()
      where public.glr_cliente_colecao.dados is distinct from excluded.dados;

    select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) into fatia
      from jsonb_each(custos) e
     where e.key in (select cc.pedido_id from _glr_custo_conta cc where cc.conta_id = any (contas));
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
