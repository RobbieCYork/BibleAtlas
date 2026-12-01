-- ============================================================================
-- 062_verify.sql — READ-ONLY CHECK OF sql/062. Changes nothing. One row per check; every `ok` must be true.
-- ============================================================================
with f as (
  select p.proname, p.prosecdef, p.proconfig, p.oid
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname in ('set_my_skin', 'admin_skin_counts')
)
select 1 as n, 'user_skin exists, RLS on, no policy' as check_name,
       coalesce((select relrowsecurity from pg_class where oid = to_regclass('public.user_skin')), false)
       and not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'user_skin') as ok,
       null::text as detail
union all
select 2, 'user_skin: no privilege for anon, authenticated or PUBLIC',
       to_regclass('public.user_skin') is not null
       and not exists (select 1 from information_schema.role_table_grants
                        where table_schema = 'public' and table_name = 'user_skin'
                          and grantee in ('anon', 'authenticated', 'PUBLIC')), null
union all
select 3, 'both functions exist, SECURITY DEFINER, search_path pinned',
       (select count(*) from f) = 2 and (select bool_and(prosecdef) from f)
       and (select bool_and(proconfig::text like '%search_path=public, pg_temp%') from f), null
union all
select 4, 'EXECUTE: authenticated yes; anon and PUBLIC no',
       (select count(*) from f) = 2
       and (select bool_and(has_function_privilege('authenticated', f.oid, 'execute')) from f)
       and not (select bool_or(has_function_privilege('anon', f.oid, 'execute')) from f)
       and not exists (select 1 from f join pg_proc p on p.oid = f.oid, aclexplode(p.proacl) a where a.grantee = 0)
       and (select bool_and(p.proacl is not null) from f join pg_proc p on p.oid = f.oid), null
union all
select 5, 'user_skin cascades from auth.users',
       exists (select 1 from pg_constraint where conrelid = to_regclass('public.user_skin') and contype = 'f' and confdeltype = 'c'), null
order by 1;
