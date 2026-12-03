-- GLR Consultoria — colunas da candidatura do teste grátis do agente de Ads.
-- Rodar no SQL Editor do Supabase (projeto rrodqlejqyaoomutriiw), uma vez.
-- Idempotente. Não apaga linha, não mexe em policy e não coloca chave nenhuma.
--
-- A policy anon_pode_inserir_lead (supabase-security-setup.sql) continua:
-- ela só permite INSERT, não SELECT, e landing.html / shopee.html ainda
-- gravam por ela com a chave anon. O formulário novo não usa essa via.
-- Ele chama POST /api/leads, e a service role fica só no servidor.
-- Estas colunas são opcionais: leads antigos seguem válidos com NULL.

alter table public.glr_leads add column if not exists email text;
alter table public.glr_leads add column if not exists loja_url text;
alter table public.glr_leads add column if not exists origem text;

comment on column public.glr_leads.email is 'E-mail informado na candidatura. Leads antigos ficam NULL.';
comment on column public.glr_leads.loja_url is 'Link https da loja na Shopee. Leads antigos ficam NULL.';
comment on column public.glr_leads.origem is 'Página de captação, ex.: teste-agente-ads. utm_source e utm_campaign continuam sendo os da URL.';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'glr_leads_email_tamanho') then
    alter table public.glr_leads
      add constraint glr_leads_email_tamanho check (email is null or char_length(email) between 6 and 160);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'glr_leads_loja_url_tamanho') then
    alter table public.glr_leads
      add constraint glr_leads_loja_url_tamanho check (loja_url is null or char_length(loja_url) between 12 and 400);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'glr_leads_origem_tamanho') then
    alter table public.glr_leads
      add constraint glr_leads_origem_tamanho check (origem is null or char_length(origem) between 1 and 80);
  end if;
end $$;

create index if not exists glr_leads_origem_idx on public.glr_leads (origem);
