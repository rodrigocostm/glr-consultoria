-- Travas da Amazon e da Shein contra venda de outra loja (31/12/2026)
-- Na Amazon o item do pedido é o produto do catálogo (ASIN), que várias lojas vendem, então a
-- trava de anúncio usa o SKU do vendedor: não entra pedido com um SKU que já vende por uma loja
-- de OUTRO cliente (lojas do mesmo cliente podem repetir SKU: hoje duas lojas sem cliente
-- repetem 18). Na Shein o item gravado é o SKC, que é de um vendedor só: vale a trava comum.
-- O mesmo pedido em duas lojas já era barrado para todos os canais.

-- loja -> cliente, refeito a cada gravação de glr_mc_vinculos (cliente apagado não conta)
create table if not exists public.glr_loja_cliente (
  marketplace text not null, conta_id text not null, cliente_id text not null,
  primary key (marketplace, conta_id, cliente_id)
);
alter table public.glr_loja_cliente enable row level security;
drop policy if exists equipe_le on public.glr_loja_cliente;
create policy equipe_le on public.glr_loja_cliente for select to authenticated using ((select public.glr_eh_equipe()));

create or replace function public.glr_loja_cliente_refazer(p_vinc jsonb) returns void
language plpgsql security definer set search_path to 'public' as $$
begin
  delete from public.glr_loja_cliente where true;
  insert into public.glr_loja_cliente (marketplace, conta_id, cliente_id)
  select distinct
    case lower(a->>'marketplace') when 'meli' then 'ml' when 'mercadolivre' then 'ml' when 'tiktok_shop' then 'tiktok' when 'tiktokshop' then 'tiktok' else lower(a->>'marketplace') end,
    coalesce(a#>>'{param_to_use,shopId}', a#>>'{param_to_use,meliUserId}', a#>>'{param_to_use,amazon_account_id}', a#>>'{param_to_use,magalu_account_id}', a#>>'{param_to_use,shein_supplier_id}', a->>'external_id'),
    c.key
  from jsonb_each(case when jsonb_typeof(p_vinc) = 'object' then p_vinc else '{}' end) c,
       jsonb_array_elements(case when jsonb_typeof(c.value) = 'array' then c.value else '[]' end) a
  where c.key in (select e->>'id' from public.glr_storage s, jsonb_array_elements(case when jsonb_typeof(s.dados) = 'array' then s.dados else '[]' end) e where s.chave = 'glr_clientes')
    and coalesce(a#>>'{param_to_use,shopId}', a#>>'{param_to_use,meliUserId}', a#>>'{param_to_use,amazon_account_id}', a#>>'{param_to_use,magalu_account_id}', a#>>'{param_to_use,shein_supplier_id}', a->>'external_id') is not null;
end $$;
revoke all on function public.glr_loja_cliente_refazer(jsonb) from public, anon, authenticated;

create or replace function public.glr_loja_cliente_trg() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  perform public.glr_loja_cliente_refazer(new.dados);
  return null;
end $$;
drop trigger if exists glr_loja_cliente_vinculos on public.glr_storage;
create trigger glr_loja_cliente_vinculos after insert or update of dados on public.glr_storage for each row when (new.chave = 'glr_mc_vinculos') execute function public.glr_loja_cliente_trg();
select public.glr_loja_cliente_refazer((select dados from public.glr_storage where chave = 'glr_mc_vinculos'));

-- SKU do vendedor que já vendeu por cada loja (Amazon e Shein)
create table if not exists public.glr_conta_sku (
  marketplace text not null, conta_id text not null, sku text not null,
  primary key (marketplace, conta_id, sku)
);
create index if not exists glr_conta_sku_sku on public.glr_conta_sku (marketplace, sku);
alter table public.glr_conta_sku enable row level security;
insert into public.glr_conta_sku (marketplace, conta_id, sku)
select distinct p.marketplace, p.conta_id, i->>'sku' from public.glr_pedidos p
 cross join lateral jsonb_array_elements(case when jsonb_typeof(p.itens) = 'array' then p.itens else '[]' end) i
 where p.marketplace in ('amazon', 'shein') and coalesce(i->>'sku', '') <> ''
on conflict do nothing;

create or replace function public.glr_conta_item_trg() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if jsonb_typeof(new.itens) = 'array' then
    insert into public.glr_conta_item (conta_id, item_id)
    select distinct new.conta_id, it->>'item_id'
      from jsonb_array_elements(new.itens) it
     where coalesce(it->>'item_id', '') <> '' and new.conta_id is not null
    on conflict do nothing;
    if new.marketplace in ('amazon', 'shein') then
      insert into public.glr_conta_sku (marketplace, conta_id, sku)
      select distinct new.marketplace, new.conta_id, it->>'sku'
        from jsonb_array_elements(new.itens) it
       where coalesce(it->>'sku', '') <> '' and new.conta_id is not null
      on conflict do nothing;
    end if;
  end if;
  return new;
end;
$$;

create or replace function public.glr_pedido_dono_trg() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare outra text; it text;
begin
  -- o mesmo pedido já está gravado em outra loja do mesmo marketplace (todos os canais)
  select p.conta_id into outra from public.glr_pedidos p
   where p.pedido_id = new.pedido_id and p.marketplace = new.marketplace and p.conta_id <> new.conta_id limit 1;
  if outra is not null then
    perform public.glr_barrar_pedido(new.marketplace, new.conta_id, new.pedido_id, 'pedido_em_outra_loja', outra, null,
      jsonb_build_object('criado_em', new.criado_em, 'valor_bruto', new.valor_bruto));
    return null;
  end if;
  if jsonb_typeof(new.itens) <> 'array' then return new; end if;
  -- anúncio que já vendeu por outra loja do mesmo marketplace (o anúncio é de um vendedor só)
  if new.marketplace in ('ml', 'shopee', 'tiktok', 'magalu', 'shein') then
    select ci.conta_id, ci.item_id into outra, it
      from jsonb_array_elements(new.itens) i
      join public.glr_conta_item ci on ci.item_id = i->>'item_id' and ci.conta_id <> new.conta_id
     where coalesce(i->>'item_id', '') <> ''
       and exists (select 1 from public.glr_sync_estado s where s.marketplace = new.marketplace and s.conta_id = ci.conta_id)
     limit 1;
    if outra is not null then
      perform public.glr_barrar_pedido(new.marketplace, new.conta_id, new.pedido_id, 'anuncio_de_outra_loja', outra, it,
        jsonb_build_object('criado_em', new.criado_em, 'valor_bruto', new.valor_bruto, 'produto', left(new.itens->0->>'nome', 120)));
      return null;
    end if;
  end if;
  -- Amazon: SKU do vendedor que já vende por uma loja de outro cliente, e nunca vendeu nesta
  if new.marketplace = 'amazon' and exists (select 1 from public.glr_loja_cliente where marketplace = 'amazon' and conta_id = new.conta_id) then
    select cs.conta_id, cs.sku into outra, it
      from jsonb_array_elements(new.itens) i
      join public.glr_conta_sku cs on cs.marketplace = 'amazon' and cs.sku = i->>'sku' and cs.conta_id <> new.conta_id
     where coalesce(i->>'sku', '') <> ''
       and not exists (select 1 from public.glr_conta_sku m where m.marketplace = 'amazon' and m.conta_id = new.conta_id and m.sku = i->>'sku')
       and exists (select 1 from public.glr_loja_cliente o where o.marketplace = 'amazon' and o.conta_id = cs.conta_id)
       and not exists (select 1 from public.glr_loja_cliente o join public.glr_loja_cliente m on m.cliente_id = o.cliente_id
                        where o.marketplace = 'amazon' and o.conta_id = cs.conta_id and m.marketplace = 'amazon' and m.conta_id = new.conta_id)
     limit 1;
    if outra is not null then
      perform public.glr_barrar_pedido(new.marketplace, new.conta_id, new.pedido_id, 'sku_de_outro_cliente', outra, it,
        jsonb_build_object('criado_em', new.criado_em, 'valor_bruto', new.valor_bruto, 'produto', left(new.itens->0->>'nome', 120)));
      return null;
    end if;
  end if;
  return new;
end $$;
