-- ============================================================================
-- 061_verify.sql — READ-ONLY CHECK OF sql/061 + THE ARTICLE BODY LOAD
--
-- Run AFTER the migration and every body step. Changes nothing: the one probe
-- that switches the paywall on to test it runs inside a sub-transaction that is
-- always rolled back. Output: one row per check, `ok` true/false. EVERY row
-- must say true before the app branch ships.
--
-- The generated copy (scripts/article-bodies/build-sql.mjs -> NN-verify.sql)
-- has __EXPECTED_COUNT__ and __EXPECTED_DIGEST__ filled in for the commit it
-- was generated from. Run that copy, not this template.
-- ============================================================================

drop table if exists pg_temp._v061;
create temp table _v061 (n int, check_name text, ok boolean, detail text);

do $verify$
declare
  v_uid       uuid := gen_random_uuid();          -- a signed-in account with no role and no entitlement
  v_off       jsonb;
  v_on        jsonb;
  v_viewas    jsonb;
  v_anon_err  text := 'no error';
  v_some_id   text;
  v_some_kind text;
  v_count     bigint;
  v_digest    text;
  v_switch    boolean;
  v_g_off     jsonb;
  v_g_on      jsonb;
  v_t_count   bigint;
  v_t_digest  text;
begin
  -- 1-3. objects
  insert into _v061 values (1, 'article_bodies and member_trivia exist, RLS on, NO policies',
    to_regclass('public.article_bodies') is not null and to_regclass('public.member_trivia') is not null
      and (select bool_and(relrowsecurity) from pg_class
            where oid in ('public.article_bodies'::regclass, 'public.member_trivia'::regclass))
      and not exists (select 1 from pg_policies where schemaname = 'public' and tablename in ('article_bodies', 'member_trivia')),
    null);
  insert into _v061 values (2, 'entitlements + entitlement_events exist with RLS on',
    coalesce((select bool_and(relrowsecurity) from pg_class
               where oid in ('public.entitlements'::regclass, 'public.entitlement_events'::regclass)), false),
    null);
  select live into v_switch from public.feature_release where feature = 'article_paywall';
  insert into _v061 values (3, 'switch row article_paywall exists and is OFF (live = false)',
    v_switch is not null and v_switch = false, 'live = ' || coalesce(v_switch::text, 'MISSING'));

  -- 4-5. table privileges
  insert into _v061 values (4, 'article_bodies, member_trivia: anon and authenticated have NO privilege at all',
    not exists (select 1 from information_schema.role_table_grants
                 where table_schema = 'public' and table_name in ('article_bodies', 'member_trivia')
                   and grantee in ('anon', 'authenticated', 'PUBLIC')),
    null);
  insert into _v061 values (5, 'entitlements/entitlement_events: authenticated SELECT only, anon nothing',
    not exists (select 1 from information_schema.role_table_grants
                 where table_schema = 'public' and table_name in ('entitlements', 'entitlement_events')
                   and (grantee in ('anon', 'PUBLIC') or (grantee = 'authenticated' and privilege_type <> 'SELECT'))),
    null);

  -- 6-8. function privileges, SECURITY DEFINER, pinned search_path
  insert into _v061 values (6, 'anon cannot EXECUTE any 061 function',
    not (has_function_privilege('anon', 'public.get_article_body(text, text, text)', 'execute')
      or has_function_privilege('anon', 'public.grant_comp(uuid, timestamptz, text)', 'execute')
      or has_function_privilege('anon', 'public.revoke_comp(uuid, text)', 'execute')
      or has_function_privilege('anon', 'public.article_paywall_on()', 'execute')
      or has_function_privilege('anon', 'public.article_caller_is_staff()', 'execute')
      or has_function_privilege('anon', 'public.caller_has_paid_entitlement()', 'execute')
      or has_function_privilege('anon', 'public.member_access(text)', 'execute')
      or has_function_privilege('anon', 'public.get_games_access(text)', 'execute')
      or has_function_privilege('anon', 'public.enforce_games_access()', 'execute')),
    null);
  insert into _v061 values (7, 'authenticated may EXECUTE get_article_body, get_games_access, grant_comp, revoke_comp and NOT the helpers',
    has_function_privilege('authenticated', 'public.get_article_body(text, text, text)', 'execute')
      and has_function_privilege('authenticated', 'public.get_games_access(text)', 'execute')
      and not has_function_privilege('authenticated', 'public.member_access(text)', 'execute')
      and not has_function_privilege('authenticated', 'public.enforce_games_access()', 'execute')
      and has_function_privilege('authenticated', 'public.grant_comp(uuid, timestamptz, text)', 'execute')
      and has_function_privilege('authenticated', 'public.revoke_comp(uuid, text)', 'execute')
      and not has_function_privilege('authenticated', 'public.article_paywall_on()', 'execute')
      and not has_function_privilege('authenticated', 'public.article_caller_is_staff()', 'execute')
      and not has_function_privilege('authenticated', 'public.caller_has_paid_entitlement()', 'execute'),
    null);
  insert into _v061 values (8, 'every 061 function is SECURITY DEFINER with search_path pinned',
    (select bool_and(p.prosecdef and p.proconfig is not null
                     and exists (select 1 from unnest(p.proconfig) c where c like 'search_path=%'))
       from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
      where ns.nspname = 'public'
        and p.proname in ('get_article_body', 'grant_comp', 'revoke_comp', 'article_paywall_on',
                          'article_caller_is_staff', 'caller_has_paid_entitlement', 'member_access',
                          'get_games_access', 'enforce_games_access'))
    and (select count(*) from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
          where ns.nspname = 'public'
            and p.proname in ('get_article_body', 'grant_comp', 'revoke_comp', 'article_paywall_on',
                              'article_caller_is_staff', 'caller_has_paid_entitlement', 'member_access',
                              'get_games_access', 'enforce_games_access')) = 9,
    null);

  -- 9-10. the data
  select count(*),
         md5(string_agg(kind || ':' || id || ':' || content_hash, ',' order by kind collate "C", id collate "C"))
    into v_count, v_digest
    from public.article_bodies;
  insert into _v061 values (9, 'article_bodies holds __EXPECTED_COUNT__ rows',
    v_count = __EXPECTED_COUNT__, v_count || ' rows');
  insert into _v061 values (10, 'set digest matches this commit (__EXPECTED_DIGEST__)',
    v_digest = '__EXPECTED_DIGEST__', v_digest);

  select kind, id into v_some_kind, v_some_id from public.article_bodies order by kind collate "C", id collate "C" limit 1;

  -- 11-14. behaviour, as a real API caller. Everything below is rolled back.
  begin
    perform set_config('request.jwt.claim.sub', v_uid::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_uid, 'role', 'authenticated')::text, true);
    set local role authenticated;
    v_off := public.get_article_body(v_some_kind, v_some_id);
    v_g_off := public.get_games_access();
    v_viewas := public.get_article_body(v_some_kind, v_some_id, 'admin');   -- a member asking for the admin view
    reset role;
    update public.feature_release set live = true where feature = 'article_paywall';
    set local role authenticated;
    v_on := public.get_article_body(v_some_kind, v_some_id);
    v_g_on := public.get_games_access();
    reset role;
    raise exception using errcode = 'P0061', message = 'roll back the probe';
  exception when sqlstate 'P0061' then
    null;  -- the paywall flip and the role switch are undone here
  end;

  begin
    set local role anon;
    perform public.get_article_body(v_some_kind, v_some_id);
    reset role;
  exception when insufficient_privilege then
    v_anon_err := 'permission denied';
  end;

  insert into _v061 values (11, 'paywall OFF: a signed-in member gets the body',
    coalesce((v_off ->> 'entitled')::boolean, false) and v_off -> 'body' is not null
      and jsonb_typeof(v_off -> 'body') = 'object',
    left(coalesce(v_off::text, 'null'), 120));
  insert into _v061 values (12, 'paywall ON: a member with no entitlement gets NO body',
    (v_on ->> 'entitled')::boolean = false and not (v_on ? 'body'),
    coalesce(v_on::text, 'null'));
  insert into _v061 values (13, 'a member passing view_as = admin is judged as a member (no escalation)',
    v_viewas ->> 'view' = 'member', coalesce(v_viewas ->> 'view', 'null'));
  insert into _v061 values (14, 'anon calling get_article_body is refused',
    v_anon_err = 'permission denied', v_anon_err);
  insert into _v061 values (15, 'switch is still OFF after the probe (rollback worked)',
    (select live from public.feature_release where feature = 'article_paywall') = false, null);
  select count(*), md5(string_agg(id || ':' || content_hash, ',' order by id collate "C"))
    into v_t_count, v_t_digest from public.member_trivia;
  insert into _v061 values (16, 'member_trivia holds __EXPECTED_TRIVIA_COUNT__ rows, digest __EXPECTED_TRIVIA_DIGEST__',
    v_t_count = __EXPECTED_TRIVIA_COUNT__ and v_t_digest = '__EXPECTED_TRIVIA_DIGEST__', v_t_count || ' rows, ' || coalesce(v_t_digest, 'null'));
  insert into _v061 values (17, 'paywall OFF: a member may play and gets every member trivia question',
    coalesce((v_g_off ->> 'entitled')::boolean, false) and jsonb_array_length(coalesce(v_g_off -> 'trivia', '[]')) = __EXPECTED_TRIVIA_COUNT__,
    left(coalesce((v_g_off - 'trivia')::text, 'null'), 120));
  insert into _v061 values (18, 'paywall ON: a member with no entitlement may NOT play and gets no trivia',
    (v_g_on ->> 'entitled')::boolean = false and not (v_g_on ? 'trivia'), coalesce(v_g_on::text, 'null'));
  insert into _v061 values (19, 'hosting/joining is refused for free accounts: members-only trigger on every multiplayer players table that exists',
    (select bool_and(exists (select 1 from pg_trigger tg
                              where tg.tgrelid = to_regclass('public.' || t) and tg.tgname = t || '_members_only' and not tg.tgisinternal))
       from unnest(array['game_players', 'saving_peter_players', 'twenty_q_players']) t
      where to_regclass('public.' || t) is not null),
    (select string_agg(t, ', ') from unnest(array['game_players', 'saving_peter_players', 'twenty_q_players']) t
      where to_regclass('public.' || t) is not null));
end
$verify$;

select n, check_name, ok, detail from _v061 order by n;
