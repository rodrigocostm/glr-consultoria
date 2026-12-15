-- O PIN é uma segunda trava, nunca uma permissão de acesso. Cadastre o
-- verificador bcrypt fora do repositório antes de liberar o uso.
begin;
create schema glr_fin_privado;
revoke all on schema glr_fin_privado from public, anon, authenticated;
grant usage on schema glr_fin_privado to authenticated;
create table glr_fin_privado.config (
  singleton boolean primary key default true check(singleton),
  pin_hash text not null
);
create table glr_fin_privado.tentativas (
  user_id uuid primary key references auth.users(id) on delete cascade,
  falhas integer not null default 0,
  janela timestamptz not null default now(),
  bloqueado_ate timestamptz
);
create table glr_fin_privado.desbloqueios (
  user_id uuid not null references auth.users(id) on delete cascade,
  sessao uuid not null,
  token_hash bytea not null,
  expira timestamptz not null,
  primary key(user_id,sessao)
);
revoke all on all tables in schema glr_fin_privado from public, anon, authenticated;

create function glr_fin_privado.desbloquear(p_pin text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  s text := auth.jwt()->>'session_id';
  agora timestamptz := clock_timestamp();
  t glr_fin_privado.tentativas%rowtype;
  h text;
  token text;
  ate timestamptz;
begin
  if uid is null or s is null or s !~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$'
    or not public.glr_eh_equipe()
    or not exists(select 1 from public.glr_fin_socios_acesso where user_id=uid)
  then return jsonb_build_object('erro','restrito'); end if;
  select pin_hash into h from glr_fin_privado.config where singleton;
  if h is null then return jsonb_build_object('erro','indisponivel'); end if;

  insert into glr_fin_privado.tentativas(user_id) values(uid) on conflict do nothing;
  select * into t from glr_fin_privado.tentativas where user_id=uid for update;
  if t.bloqueado_ate > agora then return jsonb_build_object('erro','bloqueado'); end if;
  if t.janela <= agora - interval '15 minutes' or t.bloqueado_ate is not null then
    t.falhas := 0;
    t.janela := agora;
  end if;
  if p_pin is null or p_pin !~ '^[0-9]{4}$' or extensions.crypt(p_pin,h) is distinct from h then
    t.falhas := t.falhas + 1;
    update glr_fin_privado.tentativas set falhas=t.falhas, janela=t.janela,
      bloqueado_ate=case when t.falhas>=5 then agora+interval '15 minutes' end
    where user_id=uid;
    return jsonb_build_object('erro', case when t.falhas>=5 then 'bloqueado' else 'incorreto' end);
  end if;

  update glr_fin_privado.tentativas set falhas=0, janela=agora, bloqueado_ate=null where user_id=uid;
  token := encode(extensions.gen_random_bytes(32),'hex');
  ate := agora + interval '10 minutes';
  delete from glr_fin_privado.desbloqueios where user_id=uid and expira<=agora;
  insert into glr_fin_privado.desbloqueios(user_id,sessao,token_hash,expira)
  values(uid,s::uuid,extensions.digest(token,'sha256'),ate)
  on conflict(user_id,sessao) do update set token_hash=excluded.token_hash, expira=excluded.expira;
  return jsonb_build_object('token',token);
end;
$$;
create function glr_fin_privado.desbloqueado() returns boolean
language sql stable security definer set search_path = '' as $$
  select public.glr_eh_equipe()
    and exists(select 1 from public.glr_fin_socios_acesso where user_id=(select auth.uid()))
    and exists (
      select 1 from glr_fin_privado.desbloqueios d
      where d.user_id=(select auth.uid()) and d.sessao::text=(auth.jwt()->>'session_id')
        and d.expira>now()
        and d.token_hash=extensions.digest(
          case when coalesce(nullif(current_setting('request.headers',true),'')::jsonb->>'x-glr-fin-unlock','') ~ '^[0-9a-f]{64}$'
            then nullif(current_setting('request.headers',true),'')::jsonb->>'x-glr-fin-unlock' end,
          'sha256')
    );
$$;
revoke all on all functions in schema glr_fin_privado from public, anon, authenticated;
grant execute on function glr_fin_privado.desbloquear(text), glr_fin_privado.desbloqueado() to authenticated;
create function public.glr_fin_socios_desbloquear(p_pin text) returns jsonb
language sql security invoker set search_path = '' as $$
  select glr_fin_privado.desbloquear(p_pin);
$$;
create function public.glr_fin_socios_desbloqueado() returns boolean
language sql stable security invoker set search_path = '' as $$
  select glr_fin_privado.desbloqueado();
$$;
revoke all on function public.glr_fin_socios_desbloquear(text), public.glr_fin_socios_desbloqueado() from public, anon, authenticated;
grant execute on function public.glr_fin_socios_desbloquear(text), public.glr_fin_socios_desbloqueado() to authenticated;
create policy fin_socios_exige_pin on public.glr_fin_socios_lancamentos as restrictive for all to authenticated
  using ((select glr_fin_privado.desbloqueado()))
  with check ((select glr_fin_privado.desbloqueado()));
commit;
