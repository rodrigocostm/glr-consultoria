CREATE OR REPLACE FUNCTION public.glr_conferencia_vendas(lojas text[])
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY INVOKER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  with acesso as materialized (
    select distinct loja as conta_id from unnest(lojas) loja
    where public.glr_eh_equipe() or (public.glr_portal_ativo() and loja=any(public.glr_portal_contas()))
  ), por_variacao as (
    select p.marketplace, p.conta_id,
      case when p.marketplace='magalu' then btrim(left(btrim(i.item->>'nome'),200)) else i.item->>'item_id' end as id,
      left(max(nullif(i.item->>'nome','')),200) as nome,
      left(max(nullif(i.item->>'sku','')),100) as sku,
      case when p.marketplace='magalu' then (case when i.item->>'sku' ~ '^[A-Za-z0-9._-]{1,100}$' then i.item->>'sku' else '' end) when i.item->>'variacao_id' ~ '^[0-9]{1,30}$' then i.item->>'variacao_id' else '' end as variacao_id,
      left(max(nullif(i.item->>'variacao','')),120) as variacao_nome,
      case when p.marketplace in ('tiktok','shopee','ml') and coalesce(i.item->>'variacao_id','')='' then left(coalesce(i.item->>'sku',''),100) else '' end as sku_historico,
      sum(case when i.item->>'qtd' ~ '^[1-9][0-9]{0,6}$' then (i.item->>'qtd')::bigint else 1 end) as unidades
    from acesso a
    join public.glr_pedidos p on p.conta_id=a.conta_id
    cross join lateral jsonb_array_elements(case when jsonb_typeof(p.itens)='array' then p.itens else '[]'::jsonb end) i(item)
    where p.criado_em >= now() - interval '90 days'
      and p.situacao='valido'
      and p.status_original is not null
      and p.status_original <> ''
      and p.status_original !~* 'unpaid|pending|awaiting_payment|cancel|invalid|incomplete|on_hold'
      and ((p.marketplace='ml' and i.item->>'item_id' ~ '^MLB[0-9]{1,30}$')
        or (p.marketplace in ('shopee','tiktok') and i.item->>'item_id' ~ '^[0-9]{1,30}$')
        or (p.marketplace='shein' and i.item->>'item_id' ~ '^[A-Za-z0-9._-]{1,100}$')
        or (p.marketplace='amazon' and i.item->>'item_id' ~ '^[A-Z0-9]{10}$')
        or (p.marketplace='magalu' and coalesce(btrim(i.item->>'nome'),'') <> '' and i.item->>'nome' !~ '[[:cntrl:]]'))
    group by p.marketplace,p.conta_id,
      case when p.marketplace='magalu' then btrim(left(btrim(i.item->>'nome'),200)) else i.item->>'item_id' end,
      case when p.marketplace='magalu' then (case when i.item->>'sku' ~ '^[A-Za-z0-9._-]{1,100}$' then i.item->>'sku' else '' end) when i.item->>'variacao_id' ~ '^[0-9]{1,30}$' then i.item->>'variacao_id' else '' end,
      case when p.marketplace in ('tiktok','shopee','ml') and coalesce(i.item->>'variacao_id','')='' then left(coalesce(i.item->>'sku',''),100) else '' end
  ), agrupado as (
    select marketplace,conta_id,id,max(nome) nome,max(sku) sku,sum(unidades) unidades,
      jsonb_agg(jsonb_build_object('id',variacao_id,'nome',variacao_nome,'sku',coalesce(nullif(sku_historico,''),sku,''),'unidades',unidades) order by unidades desc, variacao_id, sku_historico) variacoes
    from por_variacao
    group by marketplace,conta_id,id
  )
  select coalesce(jsonb_agg(to_jsonb(agrupado) order by unidades desc, marketplace, conta_id, id), '[]'::jsonb) from agrupado
$function$
;
revoke all on function public.glr_conferencia_vendas(text[]) from public,anon;
grant execute on function public.glr_conferencia_vendas(text[]) to authenticated;
CREATE OR REPLACE FUNCTION public.glr_portal_produtos_vendidos()
 RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO 'pg_catalog','public'
AS $function$
 select case when public.glr_portal_ativo() then public.glr_conferencia_vendas(public.glr_portal_contas()) else '[]'::jsonb end
$function$;
