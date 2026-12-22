-- PENDENTE DE APLICAR: apaga dados antigos, então espera o ok do dono no Supabase.
-- Para ver quanto sairia sem apagar nada: select public.glr_reter_agente_log(5000, true);
-- Retenção do histórico dos agentes. Fica para sempre: decisões, conversas e atendimento
--    (é o que mede resultado e permite desfazer). Sai: registro técnico de rodada com mais de
--    45 dias e aviso já encerrado (vencido/descartado) com mais de 90 dias. Aviso em aberto nunca sai.
create or replace function public.glr_reter_agente_log(p_lote int default 5000, p_so_contar boolean default false)
returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
declare n_sis bigint; n_ale bigint; n_rod bigint;
begin
  if p_so_contar then
    select count(*) filter (where tipo='sistema' and criado_em < now() - interval '45 days'),
           count(*) filter (where tipo='alerta' and resultado in ('expirado','descartado') and criado_em < now() - interval '90 days')
      into n_sis, n_ale from public.glr_agente_log;
    return jsonb_build_object('contagem', true, 'sistema', n_sis, 'alertas', n_ale);
  end if;
  with alvo as (select id from public.glr_agente_log where tipo='sistema' and resultado in ('executado','so_alerta','erro')
                and criado_em < now() - interval '45 days' limit p_lote)
  delete from public.glr_agente_log l using alvo where l.id = alvo.id;
  get diagnostics n_sis = row_count;
  with alvo as (select id from public.glr_agente_log where tipo='alerta' and resultado in ('expirado','descartado')
                and criado_em < now() - interval '90 days' limit p_lote)
  delete from public.glr_agente_log l using alvo where l.id = alvo.id;
  get diagnostics n_ale = row_count;
  delete from public.glr_rodadas where iniciada_em < now() - interval '30 days';
  get diagnostics n_rod = row_count;
  return jsonb_build_object('sistema', n_sis, 'alertas', n_ale, 'rodadas', n_rod);
end $$;
revoke all on function public.glr_reter_agente_log(int, boolean) from public, anon, authenticated;
grant execute on function public.glr_reter_agente_log(int, boolean) to service_role;

-- 04:20 de Brasília, em lotes de até 5 mil linhas por tipo (o acúmulo antigo sai em poucos dias, sem pesar o banco).
select cron.schedule('glr-retencao-agente-log', '20 7 * * *', 'select public.glr_reter_agente_log()');
