-- Margem ideal automática (31/12/2026). Só acrescenta colunas em glr_cliente_politica.
-- margem_ideal_pct continua sendo a que um gestor preenche; a automática fica ao lado e só vale
-- quando a do gestor está vazia (api/_executor-politica.js efetiva). Calculada toda semana pelo
-- executor (api/_margem-ideal-auto.js) a partir dos últimos 30 dias do cliente.
alter table public.glr_cliente_politica
  add column if not exists margem_ideal_auto_pct numeric(6,2) check (margem_ideal_auto_pct between 0 and 80),
  add column if not exists margem_ideal_auto_em timestamptz,
  add column if not exists margem_ideal_auto_base jsonb;

-- o automático liga com a margem do gestor ou com a automática
alter table public.glr_cliente_politica drop constraint if exists glr_cliente_politica_real;
alter table public.glr_cliente_politica add constraint glr_cliente_politica_real
  check (dry_run or margem_ideal_pct is not null or margem_ideal_auto_pct is not null);
