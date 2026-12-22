-- ============================================================
-- GLR Consultoria — Retenção do registro técnico dos agentes
-- ------------------------------------------------------------
-- Aplicado em 22/12/2026 com o ok do dono. Todo dia às 04:20 de Brasília sai o registro
-- de rotina das rodadas com mais de 45 dias. Ficam para sempre: decisões, conversas,
-- atendimentos, alertas, o que a equipe ligou, desligou ou configurou e as mudanças de autonomia.
-- Para parar: select cron.unschedule('glr-retencao-agente-log');
-- ============================================================
select cron.schedule('glr-retencao-agente-log', '20 7 * * *', $$delete from public.glr_agente_log where tipo='sistema' and origem='cron' and resultado in ('executado','so_alerta','erro') and titulo not like 'Autonomia %' and criado_em < now() - interval '45 days'$$);
