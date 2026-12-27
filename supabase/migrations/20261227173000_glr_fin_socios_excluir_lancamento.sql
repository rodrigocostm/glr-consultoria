create function public.glr_fin_socios_excluir(p_id uuid, p_atualizado_em timestamptz)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.glr_fin_socios_acesso where user_id = auth.uid())
     or glr_fin_privado.desbloqueado() is not true then
    raise insufficient_privilege;
  end if;
  delete from public.glr_fin_socios_lancamentos
    where id = p_id and atualizado_em = p_atualizado_em;
  return found;
end;
$$;
revoke all on function public.glr_fin_socios_excluir(uuid,timestamptz) from public, anon, authenticated;
grant execute on function public.glr_fin_socios_excluir(uuid,timestamptz) to authenticated;