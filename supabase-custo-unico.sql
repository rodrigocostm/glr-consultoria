-- Custo único (dez/2026): o custo do portal e o da equipe passam a ser o mesmo.
-- 1) A coleção do cliente leva também as chaves de variação ("id#variação") dos anúncios dele.
-- 2) Os custos que hoje estão diferentes entre portal e equipe ficam iguais, com o valor
--    mais recente (pelo registro de alterações) e, sem registro, pela regra escolhida.
-- 3) Custo lançado só no portal ganha a chave simples, que todas as telas leem.
-- NÃO APLICAR sem o sim do usuário.

create or replace function public.glr_repartir_colecoes()
 returns void language plpgsql security definer set search_path to 'public' as $function$
declare
  cfg jsonb;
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

    select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) into fatia from jsonb_each(aliq) e where e.key = any (contas);
    insert into public.glr_cliente_colecao (cliente_id, colecao, dados, versao, atualizado_em) values (cid, 'aliquotas', fatia, 1, now())
    on conflict (cliente_id, colecao) do update set dados = excluded.dados, versao = public.glr_cliente_colecao.versao + 1, atualizado_em = now()
      where public.glr_cliente_colecao.dados is distinct from excluded.dados;

    -- Catálogo: anúncio e suas variações ("id#variação"), como no histórico abaixo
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
$function$;

-- ── Dados ──
-- Regra para os custos diferentes sem registro de quem mudou por último: 'portal' ou 'equipe'.
create temp table _regra as select 'portal'::text as regra;

create temp table _pv as
select e.key as k, e.value as v, split_part(e.key, ':', 2) as cli, split_part(e.key, ':', 3) as mkt,
       split_part(e.key, ':', 5) as raw
  from public.glr_storage s, jsonb_each(s.dados) e
 where s.chave = 'glr_vendas_custo_catalogo' and e.key like 'pv:%' and array_length(string_to_array(e.key, ':'), 1) = 5;
-- chave simples: id decodificado (nome da Magalu vem codificado) + "#variação"
alter table _pv add column simples text;
update _pv set simples = case when position('#' in raw) > 0
  then replace(replace(replace(split_part(raw, '#', 1), '%3A', ':'), '%23', '#'), '%20', ' ') || '#' || substr(raw, position('#' in raw) + 1)
  else replace(replace(replace(raw, '%3A', ':'), '%23', '#'), '%20', ' ') end;
-- Magalu com o mesmo nome em mais de um cliente: não vira chave simples (não mexe no custo de outro)
delete from _pv where mkt = 'magalu' and simples in (select simples from _pv where mkt = 'magalu' group by simples having count(distinct cli) > 1);
-- Nome da Magalu com outro caractere codificado: fica de fora (o portal grava a simples no próximo salvar)
delete from _pv where mkt = 'magalu' and simples like '%\%%' escape '\';

create temp table _decisao as
select p.k, p.simples, p.cli, p.v as portal, c.value as equipe,
  case
    -- portal mudou no registro de alterações de 14/12 (equipe não mudou): portal é o mais recente
    when p.k in ('pv:3:ml:1265193846:MLB3998379917','pv:3:ml:1265193846:MLB4048227144','pv:3:ml:1265193846:MLB4165270151','pv:3:ml:1265193846:MLB4176846031','pv:3:ml:1265193846:MLB4487185351','pv:3:ml:1265193846:MLB4487327895','pv:3:ml:1265193846:MLB4487484365','pv:3:ml:1265193846:MLB4735411771','pv:3:ml:1265193846:MLB4796372203','pv:3:ml:1265193846:MLB4796462575','pv:3:ml:1265193846:MLB5167226367','pv:3:ml:1265193846:MLB5477959787','pv:3:ml:1265193846:MLB6298104848','pv:3:ml:1265193846:MLB6298220508','pv:3:ml:1265193846:MLB6298221726','pv:3:ml:1265193846:MLB6298299670','pv:3:ml:1265193846:MLB6298312044','pv:3:ml:1265193846:MLB6999087682','pv:3:ml:1265193846:MLB7184165058','pv:3:ml:1265193846:MLB7184165062','pv:3:ml:1265193846:MLB7184524544','pv:3:ml:1265193846:MLB7184524546','pv:3:ml:1265193846:MLB7184529528','pv:3:ml:1265193846:MLB7184529530','pv:3:ml:1265193846:MLB7565128616','pv:3:ml:1265193846:MLB7565199898','pv:3:shopee:1221019673:18698335610','pv:3:shopee:1221019673:19299903500','pv:3:shopee:1221019673:21499902773','pv:3:shopee:1221019673:22599565052','pv:3:shopee:1221019673:23194961123','pv:3:shopee:1221019673:23699674740','pv:3:shopee:1221019673:58210491679','pv:3:shopee:1221019673:58213055570','pv:3:shopee:1221019673:58263051600','pv:3:shopee:1221019673:58263056007','pv:3:shopee:1221019673:58267205633','pv:3:shopee:1221019673:58269857485','pv:3:shopee:1221019673:58269857681','pv:3:shopee:1221019673:58269861963')
      then p.v
    -- Expresso: portal salvo em 08/12, cadastro da equipe de 02/12
    when p.cli = '15' and p.simples = '22991922034' then p.v
    -- Expresso: cadastro da equipe de 14/12, depois do portal (08/12)
    when p.cli = '15' and p.simples in ('58212230091','16092492735#228804013325','16092492735#228804013326','16092492735#228804013328') then c.value
    when (select regra from _regra) = 'equipe' then c.value
    else p.v
  end as valor
  from _pv p join public.glr_storage s on s.chave = 'glr_vendas_custo_catalogo'
  join lateral jsonb_each(s.dados) c on c.key = p.simples
 where c.value::text <> p.v::text;

-- Conferência antes de gravar (80 divergentes em 15/12)
select cli, count(*) from _decisao group by cli order by cli;

-- Só portal (sem chave simples): a simples recebe o mesmo valor. Duas lojas do mesmo cliente
-- com o mesmo id e valores diferentes ficam de fora.
create temp table _so_portal as
select p.simples, min(p.v::text)::jsonb as valor from _pv p
 where not exists (select 1 from public.glr_storage s, jsonb_each(s.dados) c where s.chave = 'glr_vendas_custo_catalogo' and c.key = p.simples)
 group by p.simples having count(distinct p.v::text) = 1;

update public.glr_storage s set dados = s.dados
  || coalesce((select jsonb_object_agg(k, valor) from _decisao), '{}'::jsonb)
  || coalesce((select jsonb_object_agg(simples, valor) from (select distinct on (simples) simples, valor from _decisao order by simples, k) d), '{}'::jsonb)
  || coalesce((select jsonb_object_agg(simples, valor) from _so_portal), '{}'::jsonb),
  atualizado_em = now()
 where s.chave = 'glr_vendas_custo_catalogo';

-- Histórico datado: a chave simples segue a decisão. Portal escolhido e a simples sem histórico:
-- copia o histórico do portal. Equipe escolhida e o portal com histórico: o portal segue o da equipe.
update public.glr_storage s set dados = s.dados
  || coalesce((select jsonb_object_agg(d.simples, s.dados->d.k) from _decisao d
       where d.valor = d.portal and s.dados ? d.k and not s.dados ? d.simples), '{}'::jsonb)
  || coalesce((select jsonb_object_agg(d.k, coalesce(s.dados->d.simples, jsonb_build_array(jsonb_build_array('', d.equipe)))) from _decisao d
       where d.valor = d.equipe and s.dados ? d.k), '{}'::jsonb)
  || coalesce((select jsonb_object_agg(p.simples, s.dados->p.k) from _pv p join _so_portal o on o.simples = p.simples
       where s.dados ? p.k and not s.dados ? p.simples), '{}'::jsonb),
  atualizado_em = now()
 where s.chave = 'glr_vendas_custo_historico';

select public.glr_repartir_colecoes();
