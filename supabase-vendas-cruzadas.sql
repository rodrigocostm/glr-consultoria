-- Conferência diária de vendas no cliente errado (31/12/2026)
-- Usada por api/_vendas-cruzadas.js (agente-cron ?rodada=cruzadas, 1x por dia).
-- Só lê. Devolve, dos últimos p_dias:
--   pedidos_repetidos   : o mesmo pedido gravado em mais de uma loja do mesmo marketplace
--   anuncios_repetidos  : o mesmo anúncio vendendo em mais de uma loja (anúncio é de um vendedor só)
--   magalu_outro_vendedor: pedido da Magalu cujo vendedor (na imagem do item) não é o da loja
--     (foi assim que entraram 405 pedidos de outras lojas na Expresso em dez/2026)
create or replace function public.glr_conferir_vendas_cruzadas(p_dias int default 120)
returns jsonb language sql stable security definer
set search_path to 'public' set statement_timeout to '120s'
as $$
with base as (
  select marketplace, conta_id, pedido_id, criado_em, situacao, valor_bruto, itens
    from public.glr_pedidos where criado_em >= now() - make_interval(days => p_dias)
), rep as (
  select marketplace, pedido_id, array_agg(distinct conta_id order by conta_id) contas,
         max(valor_bruto) filter (where situacao = 'valido') bruto, min(criado_em) criado_em
    from base group by marketplace, pedido_id having count(distinct conta_id) > 1
), rep_g as (
  select jsonb_agg(jsonb_build_object('marketplace', marketplace, 'contas', to_jsonb(contas), 'pedidos', n,
           'bruto', round(coalesce(bruto, 0), 2), 'de', de, 'ate', ate, 'exemplo', exemplo) order by n desc) j
    from (select marketplace, contas, count(*) n, sum(bruto) bruto, min(criado_em)::date de, max(criado_em)::date ate, min(pedido_id) exemplo
            from rep group by marketplace, contas) x
), it as (
  select b.marketplace, b.conta_id, b.pedido_id, i->>'item_id' item_id, i->>'imagem' imagem, b.criado_em, b.situacao, b.valor_bruto
    from base b, jsonb_array_elements(case when jsonb_typeof(b.itens) = 'array' then b.itens else '[]'::jsonb end) i
), anu as (
  select marketplace, item_id, array_agg(distinct conta_id order by conta_id) contas, count(distinct pedido_id) pedidos, min(pedido_id) exemplo
    from it where coalesce(item_id, '') <> '' group by marketplace, item_id having count(distinct conta_id) > 1
), anu_g as (
  select jsonb_agg(jsonb_build_object('marketplace', marketplace, 'contas', to_jsonb(contas), 'anuncios', n, 'pedidos', pedidos, 'exemplo', exemplo) order by n desc) j
    from (select marketplace, contas, count(*) n, sum(pedidos) pedidos, min(exemplo) exemplo from anu group by marketplace, contas) x
), mg as (
  select conta_id, pedido_id, criado_em, situacao, valor_bruto,
         substring(imagem from 'mlcdn\.com\.br/[^/]+/[^/]+/([^/]+)/') vendedor
    from it where marketplace = 'magalu'
), dono as (
  -- o vendedor da loja é o que mais aparece em todos os pedidos dela (sem limite de data)
  select distinct on (conta_id) conta_id, vendedor from (
    select p.conta_id, substring(i->>'imagem' from 'mlcdn\.com\.br/[^/]+/[^/]+/([^/]+)/') vendedor, count(*) n
      from public.glr_pedidos p, jsonb_array_elements(case when jsonb_typeof(p.itens) = 'array' then p.itens else '[]'::jsonb end) i
     where p.marketplace = 'magalu' group by 1, 2) x
   where vendedor is not null order by conta_id, n desc
), fora as (
  select m.conta_id, d.vendedor dono, m.pedido_id, min(m.criado_em) criado_em, max(m.valor_bruto) filter (where m.situacao = 'valido') bruto,
         array_agg(distinct m.vendedor) vendedores
    from mg m join dono d using (conta_id)
   group by m.conta_id, d.vendedor, m.pedido_id
  having not bool_or(m.vendedor = d.vendedor) and bool_and(m.vendedor is not null)
), fora_g as (
  select jsonb_agg(jsonb_build_object('conta_id', conta_id, 'vendedor_da_loja', dono, 'pedidos', n, 'bruto', round(coalesce(bruto, 0), 2),
           'de', de, 'ate', ate, 'exemplo', exemplo, 'outros_vendedores', to_jsonb(vend[1:5])) order by n desc) j
    from (select conta_id, dono, count(*) n, sum(bruto) bruto, min(criado_em)::date de, max(criado_em)::date ate, min(pedido_id) exemplo,
                 array(select distinct v from fora f2, unnest(f2.vendedores) v where f2.conta_id = f.conta_id order by v) vend
            from fora f group by conta_id, dono) x
)
select jsonb_build_object('dias', p_dias, 'em', now(),
  'pedidos_repetidos', coalesce((select j from rep_g), '[]'::jsonb),
  'anuncios_repetidos', coalesce((select j from anu_g), '[]'::jsonb),
  'magalu_outro_vendedor', coalesce((select j from fora_g), '[]'::jsonb));
$$;
revoke all on function public.glr_conferir_vendas_cruzadas(int) from public, anon, authenticated;
grant execute on function public.glr_conferir_vendas_cruzadas(int) to service_role;
