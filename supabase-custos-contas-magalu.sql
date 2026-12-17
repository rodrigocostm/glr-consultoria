CREATE OR REPLACE FUNCTION public.glr_repartir_colecoes()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  cfg jsonb;
  magalu_keys text[];
  aliq jsonb := coalesce((select dados from public.glr_storage where chave = 'glr_aliquotas'), '{}'::jsonb);
  cat jsonb := coalesce((select dados from public.glr_storage where chave = 'glr_vendas_custo_catalogo'), '{}'::jsonb);
  hist jsonb := coalesce((select dados from public.glr_storage where chave = 'glr_vendas_custo_historico'), '{}'::jsonb);
  custos jsonb := coalesce((select dados from public.glr_storage where chave = 'glr_vendas_custos'), '{}'::jsonb);
  linhas jsonb := coalesce((select dados from public.glr_storage where chave = 'glr_vendas_linhas'), '[]'::jsonb);
  produtos jsonb := coalesce((select dados from public.glr_storage where chave = 'glr_produtos'), '[]'::jsonb);
  portais jsonb := coalesce((select dados from public.glr_storage where chave = 'glr_portal_configs'), '[]'::jsonb);
  cid text; contas text[]; fatia jsonb; antigo jsonb;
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
    select coalesce(array_agg(x), '{}') into contas from jsonb_array_elements_text(coalesce(cfg->'contaIds', '[]'::jsonb)) x;

    -- Magalu muda o item_id por pedido. Só exportar as chaves efetivamente vendidas nas lojas autorizadas.
    select coalesce(array_agg(distinct k), '{}'::text[]) into magalu_keys
    from public.glr_pedidos ped
    cross join lateral jsonb_array_elements(case when jsonb_typeof(ped.itens)='array' then ped.itens else '[]'::jsonb end) it
    cross join lateral (values (trim(it->>'nome')), (trim(it->>'nome')||'#'||nullif(trim(it->>'sku'),''))) keys(k)
    where ped.marketplace='magalu' and ped.conta_id=any(contas)
      and not exists (
        select 1 from public.glr_pedidos outro
        cross join lateral jsonb_array_elements(case when jsonb_typeof(outro.itens)='array' then outro.itens else '[]'::jsonb end) oi
        where outro.marketplace='magalu' and not (outro.conta_id=any(contas))
          and trim(oi->>'nome')=trim(it->>'nome'))
      and length(trim(it->>'nome'))>0 and k !~ '^(pv:|[0-9]+$|MLB[0-9]+$)';
    select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) into fatia from jsonb_each(aliq) e where e.key = any (contas);
    insert into public.glr_cliente_colecao (cliente_id, colecao, dados, versao, atualizado_em) values (cid, 'aliquotas', fatia, 1, now())
    on conflict (cliente_id, colecao) do update set dados = excluded.dados, versao = public.glr_cliente_colecao.versao + 1, atualizado_em = now()
      where public.glr_cliente_colecao.dados is distinct from excluded.dados;

    antigo := coalesce((select gc.dados from public.glr_cliente_colecao gc where gc.cliente_id = cid and gc.colecao = 'custo_catalogo'), '{}'::jsonb);
    if jsonb_typeof(antigo) <> 'object' then antigo := '{}'::jsonb; end if;
    select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) into fatia
      from jsonb_each(cat) e
     where split_part(e.key, '#', 1) in (
             select a->>'id' from jsonb_array_elements(produtos) p,
                    jsonb_array_elements(case when jsonb_typeof(p->'anuncios') = 'array' then p->'anuncios' else '[]'::jsonb end) a
              where p->>'clienteId' = cid and coalesce(a->>'id', '') <> ''
             union
             select ci.item_id from public.glr_conta_item ci where ci.conta_id = any (contas))
        or e.key = any(magalu_keys)
        or e.key in (select jsonb_object_keys(antigo));
    insert into public.glr_cliente_colecao (cliente_id, colecao, dados, versao, atualizado_em) values (cid, 'custo_catalogo', fatia, 1, now())
    on conflict (cliente_id, colecao) do update set dados = excluded.dados, versao = public.glr_cliente_colecao.versao + 1, atualizado_em = now()
      where public.glr_cliente_colecao.dados is distinct from excluded.dados;

    antigo := coalesce((select gc.dados from public.glr_cliente_colecao gc where gc.cliente_id = cid and gc.colecao = 'custo_historico'), '{}'::jsonb);
    if jsonb_typeof(antigo) <> 'object' then antigo := '{}'::jsonb; end if;
    select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) into fatia
      from jsonb_each(hist) e
     where split_part(e.key, '#', 1) in (
             select a->>'id' from jsonb_array_elements(produtos) p,
                    jsonb_array_elements(case when jsonb_typeof(p->'anuncios') = 'array' then p->'anuncios' else '[]'::jsonb end) a
              where p->>'clienteId' = cid and coalesce(a->>'id', '') <> ''
             union
             select ci.item_id from public.glr_conta_item ci where ci.conta_id = any (contas))
        or e.key = any(magalu_keys)
        or e.key in (select jsonb_object_keys(antigo));
    insert into public.glr_cliente_colecao (cliente_id, colecao, dados, versao, atualizado_em) values (cid, 'custo_historico', fatia, 1, now())
    on conflict (cliente_id, colecao) do update set dados = excluded.dados, versao = public.glr_cliente_colecao.versao + 1, atualizado_em = now()
      where public.glr_cliente_colecao.dados is distinct from excluded.dados;

    select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) into fatia
      from jsonb_each(custos) e where exists (select 1 from public.glr_pedidos gp where gp.pedido_id = e.key and gp.conta_id = any (contas));
    insert into public.glr_cliente_colecao (cliente_id, colecao, dados, versao, atualizado_em) values (cid, 'custos', fatia, 1, now())
    on conflict (cliente_id, colecao) do update set dados = excluded.dados, versao = public.glr_cliente_colecao.versao + 1, atualizado_em = now()
      where public.glr_cliente_colecao.dados is distinct from excluded.dados;

    insert into public.glr_cliente_colecao (cliente_id, colecao, dados, versao, atualizado_em) values (cid, 'vendas_linhas', linhas, 1, now())
    on conflict (cliente_id, colecao) do update set dados = excluded.dados, versao = public.glr_cliente_colecao.versao + 1, atualizado_em = now()
      where public.glr_cliente_colecao.dados is distinct from excluded.dados;
  end loop;
end;
$function$
;
