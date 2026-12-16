-- Central de operação: margem por conta no período, calculada no banco (o cron
-- lê só o resultado, sem baixar os pedidos). Mesma regra do piloto em R$
-- (api/_piloto-lucro.js margemProdutos): o líquido do pedido é rateado entre os
-- itens pelo valor de cada um; lucro = líquido − custo (glr_vendas_custo_catalogo,
-- item:variação ou item) − imposto (glr_aliquotas da conta). Só leitura.
create or replace function public.glr_central_margens(p_desde timestamptz, p_ate timestamptz)
returns jsonb
language sql
stable
security invoker
set search_path = pg_catalog, public
as $$
  with cat as materialized (
    select key as k, (value #>> '{}')::numeric as cu
    from public.glr_storage, jsonb_each(dados)
    where chave = 'glr_vendas_custo_catalogo' and jsonb_typeof(dados) = 'object' and jsonb_typeof(value) = 'number'
  ), ali as materialized (
    select key as conta_id, (value #>> '{}')::numeric / 100 as a
    from public.glr_storage, jsonb_each(dados)
    where chave = 'glr_aliquotas' and jsonb_typeof(dados) = 'object' and jsonb_typeof(value) = 'number'
  ), it as materialized (
    select p.marketplace, p.conta_id, p.pedido_id, p.liquido,
      i->>'item_id' as item, (i->>'item_id') || ':' || coalesce(i->>'variacao_id', '') as kv, left(i->>'nome', 80) as nome,
      coalesce((i->>'qtd')::numeric, 0) as q,
      coalesce((i->>'preco')::numeric, 0) * coalesce((i->>'qtd')::numeric, 0) as val
    from public.glr_pedidos p
    cross join lateral jsonb_array_elements(case when jsonb_typeof(p.itens) = 'array' then p.itens else '[]'::jsonb end) i
    where p.criado_em >= p_desde and p.criado_em < p_ate
      and p.situacao not in ('cancelado', 'devolvido', 'reembolsado')
  ), t as (
    select conta_id, pedido_id, sum(val) as tot from it group by 1, 2
  ), x as (
    select it.marketplace, it.conta_id, it.item, it.nome, it.val, it.q,
      case when it.liquido is null or t.tot <= 0 then null else it.liquido * it.val / t.tot end as liq,
      coalesce(c1.cu, c2.cu) as cu, coalesce(ali.a, 0) as aliq
    from it join t using (conta_id, pedido_id)
    left join cat c1 on c1.k = it.kv
    left join cat c2 on c2.k = it.item
    left join ali on ali.conta_id = it.conta_id
  ), sc as (
    select conta_id, marketplace, item, max(nome) as nome, round(sum(val)) as valor,
      row_number() over (partition by conta_id order by sum(val) desc) as rn
    from x where cu is null and liq is not null group by 1, 2, 3
  ), por as (
    select conta_id, max(marketplace) as marketplace,
      round(sum(val), 2) as bruto,
      round(coalesce(sum(val) filter (where liq is not null and cu is not null), 0), 2) as coberto,
      round(coalesce(sum(liq - cu * q - val * aliq) filter (where liq is not null and cu is not null), 0), 2) as lucro,
      round(coalesce(sum(val) filter (where liq is not null and cu is null), 0), 2) as sem_custo,
      count(distinct item) filter (where liq is not null and cu is null) as sem_custo_itens,
      round(coalesce(sum(val) filter (where liq is null), 0), 2) as sem_liquido
    from x group by conta_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'conta_id', por.conta_id, 'marketplace', por.marketplace, 'bruto', por.bruto, 'coberto', por.coberto, 'lucro', por.lucro,
    'sem_custo', por.sem_custo, 'sem_custo_itens', por.sem_custo_itens, 'sem_liquido', por.sem_liquido,
    'top_sem_custo', (select coalesce(jsonb_agg(jsonb_build_object('item_id', sc.item, 'nome', sc.nome, 'valor', sc.valor) order by sc.rn), '[]'::jsonb)
                      from sc where sc.conta_id = por.conta_id and sc.rn <= 3)
  )), '[]'::jsonb)
  from por
$$;
revoke all on function public.glr_central_margens(timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.glr_central_margens(timestamptz, timestamptz) to service_role;
