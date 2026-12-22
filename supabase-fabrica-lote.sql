-- Bloco 3 do plano de escala (22/12/2026). Só acrescenta: nenhuma tabela existente muda.
-- Fábrica de Anúncios em lote: uma linha por produto, do envio (cliente ou equipe) à publicação.
--   entrada   = o que foi informado (nome, custo, estoque, medidas, observações)
--   criacao   = o que a IA e o sistema montaram por loja (título, descrição, ficha, preço)
--   publicado = resultado por loja {"ml:123": {status, ids, link}}
-- O cliente só cria e lê os próprios envios; aprova por função, sem poder editar o anúncio.
create table if not exists public.glr_fabrica_itens (
  id uuid primary key default gen_random_uuid(),
  cliente_id text not null,
  origem text not null default 'equipe' check (origem in ('equipe','portal')),
  lote text,
  status text not null default 'recebido' check (status in ('recebido','gerando','revisar','aprovacao','aprovado','ajuste','publicando','publicado','erro','descartado')),
  entrada jsonb not null default '{}'::jsonb,
  fotos jsonb not null default '[]'::jsonb,
  destinos text[] not null default '{}',
  criacao jsonb,
  publicado jsonb not null default '{}'::jsonb,
  aprovacao jsonb,
  erro text,
  criado_por uuid default auth.uid(),
  publicado_por text,
  publicado_em timestamptz,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
create index if not exists glr_fabrica_itens_status_idx on public.glr_fabrica_itens (status, criado_em desc);
create index if not exists glr_fabrica_itens_cliente_idx on public.glr_fabrica_itens (cliente_id, criado_em desc);
create index if not exists glr_fabrica_itens_publicado_idx on public.glr_fabrica_itens (publicado_em) where publicado_em is not null;
alter table public.glr_fabrica_itens enable row level security;

create policy fabl_equipe_le on public.glr_fabrica_itens for select to authenticated using ((select public.glr_eh_equipe()));
create policy fabl_equipe_cria on public.glr_fabrica_itens for insert to authenticated with check ((select public.glr_eh_equipe()));
create policy fabl_equipe_altera on public.glr_fabrica_itens for update to authenticated using ((select public.glr_eh_equipe())) with check ((select public.glr_eh_equipe()));
-- o acesso que enxerga só parte das lojas não vê item destinado às outras
create policy fabl_portal_le on public.glr_fabrica_itens for select to authenticated using (
  (select public.glr_portal_ativo()) and cliente_id = (select public.glr_meu_portal()->>'clienteId')
  and not exists (select 1 from unnest(destinos) d where not (substr(d, strpos(d, ':') + 1) = any ((select public.glr_portal_contas())::text[]))));
create policy fabl_portal_cria on public.glr_fabrica_itens for insert to authenticated with check (
  (select public.glr_portal_ativo()) and cliente_id = (select public.glr_meu_portal()->>'clienteId')
  and origem = 'portal' and status = 'recebido' and destinos = '{}' and criacao is null and aprovacao is null and publicado = '{}'::jsonb and publicado_por is null and publicado_em is null
  and pg_column_size(entrada) < 20000 and pg_column_size(fotos) < 20000);

-- resposta do cliente: só em item que a equipe pôs para aprovação
create or replace function public.glr_fabrica_responder(p_id uuid, p_ok boolean, p_nota text default null) returns text
language plpgsql security definer set search_path = public as $f$
declare novo text := case when p_ok then 'aprovado' else 'ajuste' end; it public.glr_fabrica_itens; eu jsonb := public.glr_meu_portal();
begin
  if not public.glr_portal_ativo() then raise exception 'Acesso do portal necessário.'; end if;
  select * into it from public.glr_fabrica_itens where id = p_id and cliente_id = eu->>'clienteId' for update;
  if not found or exists (select 1 from unnest(it.destinos) d where not (substr(d, strpos(d, ':') + 1) = any (public.glr_portal_contas()))) then raise exception 'Anúncio não encontrado.'; end if;
  if it.status <> 'aprovacao' then raise exception 'Este anúncio não está mais esperando aprovação.'; end if;
  if not p_ok and coalesce(trim(p_nota), '') = '' then raise exception 'Conte o que precisa mudar.'; end if;
  update public.glr_fabrica_itens set status = novo, atualizado_em = now(),
    aprovacao = jsonb_build_object('ok', p_ok, 'nota', left(trim(coalesce(p_nota,'')), 1000), 'por', auth.jwt()->>'email', 'em', now()) where id = p_id;
  return novo;
end $f$;

-- fotos dos produtos: endereço público (os marketplaces baixam por ele), envio só de quem tem acesso
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('fabrica', 'fabrica', true, 5242880, array['image/jpeg','image/png','image/webp']) on conflict (id) do nothing;
create policy fabrica_equipe_envia on storage.objects for insert to authenticated with check (bucket_id = 'fabrica' and (select public.glr_eh_equipe()));
create policy fabrica_portal_envia on storage.objects for insert to authenticated with check (
  bucket_id = 'fabrica' and (select public.glr_portal_ativo()) and (storage.foldername(name))[1] = (select public.glr_meu_portal()->>'clienteId'));
