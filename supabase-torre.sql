-- Torre de Controle e Painel Executivo (22/12/2026). Só leitura, soma no banco em vez de baixar o histórico.
-- Uma linha por loja: ajustes que o agente fez sozinho, ajustes que uma pessoa aprovou ou fez, falhas,
-- resultado do que já foi medido e a data do último ajuste. Vale a permissão de quem chama (equipe).
create or replace function public.glr_torre_agentes(p_dias int default 30)
returns table (conta_id text, sozinho bigint, pessoa bigint, falhas bigint, melhorou bigint, piorou bigint, ultima timestamptz)
language sql stable security invoker set search_path to 'public' as $$
  with l as (
    select g.conta_id, g.criado_em, g.dados->'medicao'->>'veredito' veredito, g.resultado = 'erro' falha,
      g.tipo = 'decisao' and g.resultado = 'executado' and g.titulo not like 'Desfeito:%' feita,
      coalesce(g.origem, 'cron') in ('aprovacao_manual', 'analista', 'chat') or g.dados->>'aprovado_por' is not null humana
    from public.glr_agente_log g
    where g.criado_em > now() - make_interval(days => least(greatest(p_dias, 1), 90)) and (g.tipo = 'decisao' or g.resultado = 'erro'))
  select l.conta_id, count(*) filter (where feita and not humana), count(*) filter (where feita and humana), count(*) filter (where falha),
    count(*) filter (where veredito = 'melhorou'), count(*) filter (where veredito = 'piorou'), max(criado_em) filter (where feita)
  from l where l.conta_id is not null group by 1
$$;
