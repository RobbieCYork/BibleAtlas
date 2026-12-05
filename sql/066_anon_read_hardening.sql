-- ============================================================================
-- 066_anon_read_hardening.sql
--
-- Narrow what a signed-out visitor (the `anon` role, i.e. anyone holding the
-- public anon key that ships in the app bundle) can read. Four objects only.
--
-- STATUS: WRITTEN ON BRANCH `anon-read-hardening`. **NOT APPLIED.**
--         Applying it needs Robbie's explicit word.
--
-- Findings and the full anon sweep: automation/manager/security-anon-read-2026-12-04.md
-- (read-only probe of production, 2026-12-04).
-- ============================================================================
--
-- WHAT IS EXPOSED TODAY (anon, verified read-only on production 2026-12-04)
--
--   game_high_scores          21 of 21 rows: user_id, display_name, score,
--                             room_id, achieved_at. 5 distinct accounts; most
--                             display names look like real first+last names;
--                             7 rows belong to staff accounts.
--   saving_peter_high_scores  0 rows today, same shape and same `using (true)`
--                             policy — exposed the moment anyone scores.
--   feature_release.updated_by
--                             19 rows readable (intended). 3 carry updated_by,
--                             all = the owner's user id. With the high-score
--                             table above, that ties the owner's account id to
--                             a display name — the same fact sql/058 and 059
--                             closed the `has_role_at_least`/`is_admin` probe
--                             for.
--   admin_users (view)        NOT a leak: 0 rows to anon. It is a
--                             security_invoker view over user_roles, whose
--                             policy is (user_id = auth.uid() OR staff). anon
--                             still holds SELECT/TRUNCATE/TRIGGER/REFERENCES
--                             on the view, which it never needs.
--   admin_users_legacy        0 rows to anon (RLS self-only) but anon holds
--                             the full default ACL incl. TRUNCATE, which RLS
--                             does not govern. Nothing reads this table
--                             (sql/README.md: "dead").
--
-- WHAT GUESTS LEGITIMATELY NEED — AND KEEP
--
--   feature_release : feature, live, updated_at   (features.ts, googleSignIn.ts,
--                                                   PaywallAdminPanel.tsx — no
--                                                   client query reads updated_by)
--   about_page, moderation_reasons, report_categories : untouched.
--
--   Guests cannot open Games at all since 472ac8a (App.tsx draws
--   GUEST_PROMPTS.games instead of the panel), so no guest path reads either
--   high-score table. Signed-in players keep exactly what they have today.
--
-- WHAT THIS DOES **NOT** DO
--
--   * No row, column, policy, function or table is created, changed or dropped.
--   * `authenticated` is untouched on every table here EXCEPT that it loses
--     SELECT on feature_release.updated_by (same reasoning as anon; no client
--     query selects it).
--   * Signed-in users can still read user_id on the two high-score tables.
--     Closing that needs an APP change first: fetchTopHighScores() and
--     fetchTopSavingPeterHighScores() use select("*"), and a column-level
--     revoke makes `select *` fail with 42501. That is a separate change.
--
-- WHY COLUMN GRANTS ON feature_release AND NOT A VIEW
--   A table-level SELECT grant covers every column; it has to be revoked and
--   re-granted per column. PostgREST `select=feature,live,updated_at` and
--   `select=live` both keep working. `select=*` on feature_release would now
--   fail for anon/authenticated — nothing in src/ or supabase/ issues one
--   (delete-account uses the service role, which is unaffected).
--   set_feature_stage() and article_paywall_on() are SECURITY DEFINER and
--   unaffected. feature_release is not in the supabase_realtime publication.
--
-- IDEMPOTENT: REVOKE of a privilege not held and GRANT of one already held
-- are both no-ops. Safe to run twice.
--
-- ROLLBACK (restores today's grants exactly):
--   begin;
--   grant all on public.game_high_scores, public.saving_peter_high_scores,
--                public.admin_users_legacy to anon;
--   grant select, references, trigger, truncate, maintain on public.admin_users to anon;
--   grant select on public.feature_release to anon, authenticated;
--   commit;
-- ============================================================================

begin;

-- 1. High-score tables: anon needs nothing (guests cannot open Games).
--    Writes go through SECURITY DEFINER functions (check_and_advance,
--    submit_saving_peter_guess), not through anon/authenticated grants.
revoke all on table public.game_high_scores         from anon;
revoke all on table public.saving_peter_high_scores from anon;

-- 2. feature_release: keep the three columns the app reads; drop updated_by.
revoke select on table public.feature_release from anon, authenticated;
grant  select (feature, live, updated_at) on table public.feature_release to anon, authenticated;

-- 3. admin_users view: anon has no use for it (adminApi.ts reads it only for a
--    signed-in user's own id). authenticated keeps what it has.
revoke all on table public.admin_users from anon;

-- 4. admin_users_legacy: dead table; anon held the full default ACL.
revoke all on table public.admin_users_legacy from anon;

commit;

-- ============================================================================
-- VERIFY AFTER APPLYING (read-only)
--
--   select c.relname,
--          has_table_privilege('anon', c.oid, 'SELECT')              as anon_select,
--          has_table_privilege('anon', c.oid, 'TRUNCATE')            as anon_truncate,
--          has_table_privilege('authenticated', c.oid, 'SELECT')     as auth_select_table
--     from pg_class c
--    where c.oid in ('public.game_high_scores'::regclass, 'public.saving_peter_high_scores'::regclass,
--                    'public.admin_users'::regclass, 'public.admin_users_legacy'::regclass,
--                    'public.feature_release'::regclass);
--   expect: anon_select false and anon_truncate false on all five
--           (feature_release is false at TABLE level — column grants below);
--           auth_select_table true except feature_release.
--
--   select grantee, column_name from information_schema.column_privileges
--    where table_schema='public' and table_name='feature_release' and privilege_type='SELECT'
--      and grantee in ('anon','authenticated') order by 1,2;
--   expect: feature, live, updated_at for each role; NO updated_by.
--
-- Then from the outside, signed out, with the anon key:
--   GET /rest/v1/feature_release?select=feature,live,updated_at   -> 200, 19 rows
--   GET /rest/v1/feature_release?select=updated_by                -> 401/42501
--   GET /rest/v1/game_high_scores?select=display_name             -> 401/42501
-- And signed in: open Games and confirm the Top scores list still draws.
-- ============================================================================
