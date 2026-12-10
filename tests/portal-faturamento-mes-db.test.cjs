// DB de teste local descartável: PGLITE_MODULE=/.../@electric-sql/pglite/dist/index.cjs node --test tests/portal-faturamento-mes-db.test.cjs
const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');
const extra=process.env.PGLITE_MODULE;
const ler=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
test('RLS mensal conserva equipe, conta e mesmo mês de Brasília', {skip:!extra}, async()=>{
  const {PGlite}=require(extra); const db=new PGlite();
  try {
    await db.exec(`
      create role authenticated; create role anon; create schema auth;
      create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
      create function auth.jwt() returns jsonb language sql stable as $$ select nullif(current_setting('request.jwt.claims',true),'')::jsonb $$;
      grant usage on schema auth to authenticated;
      create table auth.users(id uuid primary key);
      create table public.glr_storage(chave text primary key, dados jsonb);
      create table public.glr_pedidos(conta_id text, id text, criado_em timestamptz);
      create table public.glr_ads_diario(conta_id text, id text, data date);
      create table public.glr_sync_estado(conta_id text, id text);
      grant select on all tables in schema public to authenticated;
      insert into auth.users values ('00000000-0000-0000-0000-000000000001');
      insert into public.glr_storage values ('glr_portal_configs','[
        {"email":"mes@teste", "contaIds":["a"],"faturamentoSomenteMes":true},
        {"email":"aberto@teste", "contaIds":["a"]},
        {"email":"desativado@teste", "contaIds":["a"],"ativo":false,"faturamentoSomenteMes":true}]');
      insert into public.glr_pedidos
        select 'a','ant', (date_trunc('month',now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo') - interval '1 second'
        union all select 'a','atual', date_trunc('month',now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo'
        union all select 'b','outra', now()
        union all select 'a','futuro', (date_trunc('month',now() at time zone 'America/Sao_Paulo') + interval '1 month') at time zone 'America/Sao_Paulo';
      insert into public.glr_ads_diario select conta_id,id,(criado_em at time zone 'America/Sao_Paulo')::date from public.glr_pedidos;
      insert into public.glr_sync_estado values ('a','estado-a'),('b','estado-b');
    `);
    const rls=ler('supabase-portal-seguranca.sql');const inicio=rls.indexOf('create or replace function public.glr_meu_portal');const fim=rls.indexOf('-- glr_storage');
    await db.exec(rls.slice(inicio, fim < 0 ? rls.indexOf('grant execute on function public.glr_meu_portal') : fim));
    await db.exec(ler('supabase-access-hardening.sql'));
    await db.exec(ler('supabase-portal-ativo.sql'));
    await db.exec(ler('supabase-portal-faturamento-mes.sql'));
    await db.exec(`
      insert into public.glr_staff values ('00000000-0000-0000-0000-000000000001',true);
      do $$ declare t text; begin
        foreach t in array array['glr_pedidos','glr_ads_diario','glr_sync_estado'] loop
          execute format('create policy leitura_autenticado on public.%I for select to authenticated using(true)',t);
          execute format('create policy portal_isolado on public.%I as restrictive for select to authenticated using(not (select public.glr_eh_portal()) or array[conta_id] <@ (select public.glr_portal_contas()))',t);
        end loop;
      end $$;
      create view public.vw_vendas_dia with (security_invoker = true) as select * from public.glr_pedidos;
      grant select on public.vw_vendas_dia to authenticated;
    `);
    const ids=async table=>(await db.query(`select id from public.${table} order by id`)).rows.map(x=>x.id);
    async function sessao(email, sub='00000000-0000-0000-0000-000000000002') {
      await db.exec('reset role; set role authenticated;');
      await db.query('select set_config($1,$2,false),set_config($3,$4,false)',['request.jwt.claims',JSON.stringify({email}),'request.jwt.claim.sub',sub]);
    }
    await sessao('mes@teste');
    for(const t of ['glr_pedidos','glr_ads_diario','vw_vendas_dia']) assert.deepEqual(await ids(t),['atual'],t);
    assert.deepEqual(await ids('glr_sync_estado'),[]);
    await sessao('aberto@teste');assert.deepEqual(await ids('glr_pedidos'),['ant','atual','futuro']);
    assert.deepEqual(await ids('glr_sync_estado'),['estado-a']);
    await sessao('desativado@teste');assert.deepEqual(await ids('glr_pedidos'),[]);
    await sessao('equipe@teste','00000000-0000-0000-0000-000000000001');
    assert.deepEqual(await ids('vw_vendas_dia'),['ant','atual','futuro','outra']);
    assert.deepEqual(await ids('glr_sync_estado'),['estado-a','estado-b']);
    await db.exec(`reset role; update public.glr_storage set dados=jsonb_set(dados,'{0,faturamentoSomenteMes}','false'::jsonb) where chave='glr_portal_configs';`);
    await sessao('mes@teste');assert.deepEqual(await ids('glr_pedidos'),['ant','atual','futuro']);
  } finally { await db.close(); }
});
