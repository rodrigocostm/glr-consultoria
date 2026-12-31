-- Travas contra venda de um cliente no perfil de outro (31/12/2026)
-- Depois dos 405 pedidos de outras lojas na Magalu da Expresso, o pedido do dono foi
-- "corrigir no código pra isso não acontecer". Três travas no banco, além das da sincronização:
--   1. glr_pedidos: não entra o mesmo pedido em outra loja do mesmo marketplace, nem pedido
--      com anúncio que já vendeu por outra loja (anúncio é de um vendedor só; Amazon e Shein
--      ficam de fora porque o item delas é o produto do catálogo, que várias lojas vendem).
--      O pedido barrado não é gravado e fica em glr_pedidos_barrados.
--   2. glr_mc_vinculos: o banco recusa ligar uma loja a um segundo cliente cadastrado,
--      a não ser que ela esteja em glr_vinculos_compartilhados (de propósito, ex.: De Carli
--      dentro da LD - Rafa). Cliente que não existe mais não conta.
--   3. O agente das 07h30 (api/_vendas-cruzadas.js) avisa na Fila o que foi barrado.

create table if not exists public.glr_pedidos_barrados (
  marketplace text not null,
  conta_id text not null,
  pedido_id text not null,
  motivo text not null,
  outra_conta text,
  item_id text,
  detalhe jsonb,
  primeira_vez timestamptz not null default now(),
  em timestamptz not null default now(),
  vezes integer not null default 1,
  primary key (marketplace, conta_id, pedido_id, motivo)
);
alter table public.glr_pedidos_barrados enable row level security;
drop policy if exists equipe_le on public.glr_pedidos_barrados;
create policy equipe_le on public.glr_pedidos_barrados for select to authenticated using ((select public.glr_eh_equipe()));
create index if not exists glr_pedidos_barrados_em on public.glr_pedidos_barrados (em);
create index if not exists glr_conta_item_item on public.glr_conta_item (item_id);

create or replace function public.glr_barrar_pedido(p_mkt text, p_conta text, p_pedido text, p_motivo text, p_outra text, p_item text, p_detalhe jsonb)
returns void language sql security definer set search_path to 'public' as $$
  insert into public.glr_pedidos_barrados (marketplace, conta_id, pedido_id, motivo, outra_conta, item_id, detalhe)
  values (p_mkt, p_conta, p_pedido, p_motivo, p_outra, p_item, p_detalhe)
  on conflict (marketplace, conta_id, pedido_id, motivo) do update set em = now(), vezes = glr_pedidos_barrados.vezes + 1,
    outra_conta = excluded.outra_conta, item_id = excluded.item_id, detalhe = coalesce(excluded.detalhe, glr_pedidos_barrados.detalhe);
$$;
revoke all on function public.glr_barrar_pedido(text, text, text, text, text, text, jsonb) from public, anon, authenticated;

create or replace function public.glr_pedido_dono_trg() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare outra text; it text;
begin
  -- o mesmo pedido já está gravado em outra loja do mesmo marketplace
  select p.conta_id into outra from public.glr_pedidos p
   where p.pedido_id = new.pedido_id and p.marketplace = new.marketplace and p.conta_id <> new.conta_id limit 1;
  if outra is not null then
    perform public.glr_barrar_pedido(new.marketplace, new.conta_id, new.pedido_id, 'pedido_em_outra_loja', outra, null,
      jsonb_build_object('criado_em', new.criado_em, 'valor_bruto', new.valor_bruto));
    return null;
  end if;
  -- anúncio que já vendeu por outra loja do mesmo marketplace
  if new.marketplace in ('ml', 'shopee', 'tiktok', 'magalu') and jsonb_typeof(new.itens) = 'array' then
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
  return new;
end $$;
drop trigger if exists glr_pedido_dono on public.glr_pedidos;
create trigger glr_pedido_dono before insert on public.glr_pedidos for each row execute function public.glr_pedido_dono_trg();

-- Lojas que podem ficar em mais de um cliente de propósito
insert into public.glr_storage (chave, dados, atualizado_em)
values ('glr_vinculos_compartilhados', '[{"marketplace":"ml","conta":"133620212","clientes":["31","56"],"motivo":"De Carli dentro da LD - Rafa, de propósito (dono, 31/12/2026)"}]'::jsonb, now())
on conflict (chave) do nothing;

-- Lojas ligadas a mais de um cliente cadastrado, fora das marcadas como de propósito
create or replace function public.glr_vinculos_conflitos(p_vinc jsonb) returns text[]
language sql stable security definer set search_path to 'public' as $$
  with cli as (
    select e->>'id' id, e->>'nome' nome from public.glr_storage s, jsonb_array_elements(case when jsonb_typeof(s.dados) = 'array' then s.dados else '[]' end) e where s.chave = 'glr_clientes'
  ), v as (
    select c.key cid,
      case lower(a->>'marketplace') when 'meli' then 'ml' when 'mercadolivre' then 'ml' when 'tiktok_shop' then 'tiktok' when 'tiktokshop' then 'tiktok' else lower(a->>'marketplace') end mkt,
      coalesce(a#>>'{param_to_use,shopId}', a#>>'{param_to_use,meliUserId}', a#>>'{param_to_use,amazon_account_id}', a#>>'{param_to_use,magalu_account_id}', a#>>'{param_to_use,shein_supplier_id}', a->>'external_id') conta
    from jsonb_each(case when jsonb_typeof(p_vinc) = 'object' then p_vinc else '{}' end) c,
         jsonb_array_elements(case when jsonb_typeof(c.value) = 'array' then c.value else '[]' end) a
  ), ok as (
    select x->>'marketplace' mkt, x->>'conta' conta from public.glr_storage s, jsonb_array_elements(case when jsonb_typeof(s.dados) = 'array' then s.dados else '[]' end) x
     where s.chave = 'glr_vinculos_compartilhados'
  )
  select coalesce(array_agg(format('loja %s (%s) em %s', v.conta, v.mkt, nomes)), '{}') from (
    select v.mkt, v.conta, string_agg(distinct cli.nome, ' e ') nomes from v join cli on cli.id = v.cid
     where v.conta is not null group by v.mkt, v.conta having count(distinct v.cid) > 1) v
   where not exists (select 1 from ok where ok.mkt = v.mkt and ok.conta = v.conta);
$$;
revoke all on function public.glr_vinculos_conflitos(jsonb) from public, anon;

create or replace function public.glr_vinculos_trg() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare novos text[]; antes text[];
begin
  if new.chave <> 'glr_mc_vinculos' then return new; end if;
  novos := public.glr_vinculos_conflitos(new.dados);
  if tg_op = 'UPDATE' then antes := public.glr_vinculos_conflitos(old.dados); else antes := '{}'; end if;
  -- recusa só conflito novo (um conflito antigo não trava a tela inteira)
  if exists (select 1 from unnest(novos) n where not n = any (antes)) then
    raise exception 'GLR_BLOQUEIO: Esta loja já está ligada a outro cliente (%). Tire do outro cliente antes, ou peça para marcar como loja compartilhada de propósito.',
      array_to_string(array(select n from unnest(novos) n where not n = any (antes)), '; ');
  end if;
  return new;
end $$;
drop trigger if exists glr_vinculos_unicos on public.glr_storage;
create trigger glr_vinculos_unicos before insert or update of dados on public.glr_storage for each row when (new.chave = 'glr_mc_vinculos') execute function public.glr_vinculos_trg();
