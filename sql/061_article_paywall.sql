-- ============================================================================
-- 061_article_paywall.sql — ARTICLE BODIES OUT OF THE BUNDLE, BEHIND AN ENTITLEMENT CHECK
--
-- STATUS: WRITTEN, ON BRANCH `app/article-paywall`. **NOT APPLIED.**
--         Applying it to production needs Robbie's explicit word. Run it as
--         ONE step in the Supabase SQL Editor (it is one transaction), then the
--         generated data load (automation/manager/apply-061/), then
--         sql/061_verify.sql. The app branch must NOT ship before all three:
--         the new client reads every article body from this table.
--
-- NUMBERING: 061 was free on every branch on 2026-12-01 (sql/README.md).
-- DEPENDS ON (both APPLIED on production): 025 (user_roles), 039 (feature_release,
--   set_feature_stage). Nothing else.
-- SUPERSEDES the never-applied sql/043_paid_content.sql on the parked
--   `paid-content` branch: same entitlements shape (so a later Stripe webhook
--   writes the same rows), a different body table and a different switch.
--   DO NOT apply 043 after this file.
-- ============================================================================
--
-- WHAT THIS IS
-- ----------------------------------------------------------------------------
-- Robbie, 2026-12-01: free members see only an article's header; everything
-- from the Snapshot down is for paying members, and "Do what's needed to make
-- it a real paywall." So the body of every article (place, site, person, topic
-- including the Religions and Denominations records, timeline event) moves out
-- of the app's JS bundle into `article_bodies`, and the only way to read a body
-- is get_article_body(), which checks entitlement on every call. The cut is
-- src/lib/articleBodySpec.ts; the rows are generated from the repo by
-- scripts/article-bodies/build-sql.mjs. Clients never write them.
--
-- THE SWITCH: ARTICLE_PAYWALL
-- ----------------------------------------------------------------------------
-- One row in feature_release (sql/039): feature = 'article_paywall'.
-- FOR THIS ROW ONLY, `live = true` MEANS THE PAYWALL IS ON. It ships FALSE.
--   * Owner flips it in the app: Admin Console -> Features -> Article paywall
--     (calls set_feature_stage, which is owner-only and writes the audit log).
--   * Or in the SQL Editor:
--       update feature_release set live = true,  updated_at = now() where feature = 'article_paywall';  -- ON
--       update feature_release set live = false, updated_at = now() where feature = 'article_paywall';  -- OFF
--   * A MISSING row reads as OFF. Deleting it never locks anybody out.
--
-- GAMES (Robbie, 2026-12-01): once the paywall is ON every game is members-only.
-- Bible Trivia's questions that quote an article body move to member_trivia,
-- served by get_games_access(); hosting or joining a multiplayer room is refused
-- by a trigger on the players tables. Section 8.
--
-- WHO GETS A BODY (member_access)
-- ----------------------------------------------------------------------------
--   no session (anon)                          -> nothing, ever (no EXECUTE grant)
--   administrator or owner (user_roles)        -> always
--   paywall OFF                                -> every signed-in account (today)
--   paywall ON                                 -> only an unexpired `entitlements`
--                                                 row: 'plus' from stripe, app_store,
--                                                 play_store, comp or founding
-- "View as" (admin preview, Robbie 2026-12-01): get_article_body's p_view_as is
-- honoured ONLY for administrators/owners and can only describe a view they
-- could already have or a lower one. 'free' answers exactly as for a signed-in
-- member with no entitlement while the paywall is ON — even when it is off —
-- so the owner sees what a free member will see. 'paid' answers as for an
-- entitled member. From anyone else p_view_as is ignored: it cannot escalate.
--
-- SECURITY SHAPE (sql/035, sql/042, sql/060 conventions)
-- ----------------------------------------------------------------------------
--   * article_bodies: RLS on, NO policies, ALL privileges revoked from PUBLIC,
--     anon and authenticated. Nobody reads it except through the function.
--   * entitlements / entitlement_events: RLS on, revoked to zero, then SELECT
--     back to authenticated only, narrowed by policies (own rows; the owner sees
--     all). No client write grant, no write policy.
--   * Every function: SECURITY DEFINER, `set search_path = public, pg_temp`,
--     EXECUTE revoked from PUBLIC and anon, granted to authenticated only.
--
-- IDEMPOTENT: safe to run twice. The pre-flight at the top aborts the whole
-- transaction, changing nothing, if a dependency is missing or a table it
-- would create already exists with an incompatible shape.
-- ============================================================================

begin;

-- ----------------------------------------------------------------------------
-- 0. PRE-FLIGHT. Raises (and so rolls everything back) before any change.
-- ----------------------------------------------------------------------------
do $preflight$
begin
  if to_regclass('public.feature_release') is null then
    raise exception '061 pre-flight: public.feature_release is missing (sql/039 not applied). Nothing changed.';
  end if;
  if to_regprocedure('public.set_feature_stage(text, boolean)') is null then
    raise exception '061 pre-flight: set_feature_stage(text, boolean) is missing (sql/039). Nothing changed.';
  end if;
  if to_regclass('public.user_roles') is null then
    raise exception '061 pre-flight: public.user_roles is missing (sql/025 not applied). Nothing changed.';
  end if;
  if to_regclass('public.entitlements') is not null and not exists (
       select 1 from information_schema.columns
        where table_schema = 'public' and table_name = 'entitlements' and column_name = 'grace_until') then
    raise exception '061 pre-flight: public.entitlements exists with an unexpected shape. Nothing changed.';
  end if;
  if to_regclass('public.article_bodies') is not null and not exists (
       select 1 from information_schema.columns
        where table_schema = 'public' and table_name = 'article_bodies' and column_name = 'content_hash') then
    raise exception '061 pre-flight: public.article_bodies exists with an unexpected shape. Nothing changed.';
  end if;
end
$preflight$;


-- ----------------------------------------------------------------------------
-- 1. The switch. Ships OFF. See the header: live = true means PAYWALL ON.
-- ----------------------------------------------------------------------------
insert into public.feature_release (feature, live) values ('article_paywall', false)
on conflict (feature) do nothing;


-- ----------------------------------------------------------------------------
-- 2. article_bodies — one row per article. kind uses article_reads' vocabulary
--    (sql/041); id is the record's own id from src/data (AGENTS.md: permanent).
--    body = exactly the record's body keys (src/lib/articleBodySpec.ts).
--    content_hash = sha256 of the body's canonical JSON; the load rewrites only
--    rows whose hash changed, and sql/061_verify.sql compares the set with the
--    repo in one digest.
-- ----------------------------------------------------------------------------
create table if not exists public.article_bodies (
  kind         text        not null check (kind in ('place', 'site', 'person', 'topic', 'event')),
  id           text        not null check (length(id) between 1 and 200),
  body         jsonb       not null check (jsonb_typeof(body) = 'object'),
  content_hash text        not null check (content_hash ~ '^[0-9a-f]{64}$'),
  updated_at   timestamptz not null default now(),
  primary key (kind, id)
);

alter table public.article_bodies enable row level security;
-- No policy at all, on purpose: RLS denies every row to every API role.
revoke all on public.article_bodies from public, anon, authenticated;


-- ----------------------------------------------------------------------------
-- 3. entitlements — who has paid access, from where, until when. Same shape as
--    the parked sql/043 so a future Stripe / store webhook (service role) writes
--    the same rows. expires_at NULL = no end.
-- ----------------------------------------------------------------------------
create table if not exists public.entitlements (
  user_id      uuid        not null references auth.users(id) on delete cascade,
  entitlement  text        not null check (entitlement in ('plus')),
  source       text        not null check (source in ('app_store', 'play_store', 'stripe', 'comp', 'founding')),
  product_id   text        check (product_id is null or length(product_id) <= 200),
  expires_at   timestamptz,
  grace_until  timestamptz,
  original_txn text        check (original_txn is null or length(original_txn) <= 200),
  note         text        check (note is null or length(note) <= 500),
  updated_at   timestamptz not null default now(),
  primary key (user_id, entitlement, source)
);

alter table public.entitlements enable row level security;
revoke all on public.entitlements from public, anon, authenticated;

drop policy if exists entitlements_select_own on public.entitlements;
create policy entitlements_select_own on public.entitlements
  as permissive for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists entitlements_select_owner on public.entitlements;
create policy entitlements_select_owner on public.entitlements
  as permissive for select to authenticated
  using ((select public.has_role_at_least('owner')));

grant select on public.entitlements to authenticated;


-- ----------------------------------------------------------------------------
-- 4. entitlement_events — append-only audit of every grant/revoke (and, later,
--    every store webhook). Owner-readable only.
-- ----------------------------------------------------------------------------
create table if not exists public.entitlement_events (
  id          bigint generated always as identity primary key,
  user_id     uuid        references auth.users(id) on delete cascade,
  source      text        not null check (length(source) between 1 and 40),
  event       text        not null check (length(event) between 1 and 60),
  actor       uuid,
  raw         jsonb       check (raw is null or pg_column_size(raw) <= 65536),
  received_at timestamptz not null default now()
);

create index if not exists entitlement_events_user_idx on public.entitlement_events (user_id, received_at desc);

alter table public.entitlement_events enable row level security;
revoke all on public.entitlement_events from public, anon, authenticated;
revoke all on sequence public.entitlement_events_id_seq from public, anon, authenticated;

drop policy if exists entitlement_events_select_owner on public.entitlement_events;
create policy entitlement_events_select_owner on public.entitlement_events
  as permissive for select to authenticated
  using ((select public.has_role_at_least('owner')));

grant select on public.entitlement_events to authenticated;


-- ----------------------------------------------------------------------------
-- 5. The predicates.
-- ----------------------------------------------------------------------------

-- Is the paywall on? A missing row is OFF.
create or replace function public.article_paywall_on()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce((select f.live from public.feature_release f where f.feature = 'article_paywall'), false);
$$;

-- Is the CALLER staff (administrator or owner)? Reads user_roles directly so it
-- cannot be asked about anyone else (no argument).
create or replace function public.article_caller_is_staff()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select auth.uid() is not null
     and exists (select 1 from public.user_roles r
                  where r.user_id = auth.uid() and r.role in ('administrator', 'owner'));
$$;

-- Does the CALLER hold an unexpired paid entitlement row?
create or replace function public.caller_has_paid_entitlement()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select auth.uid() is not null and exists (
    select 1 from public.entitlements e
     where e.user_id = auth.uid()
       and e.entitlement = 'plus'
       and (   e.expires_at is null
            or e.expires_at > now()
            or (e.grace_until is not null and e.grace_until > now())));
$$;


-- ----------------------------------------------------------------------------
-- 6. member_access(view_as) — THE ONE DECISION, used by every read path and
--    by the games trigger. Internal: no API role may call it.
--
-- Returns jsonb { "entitled": bool, "paywall": bool, "view": text }:
--   staff + 'free'  -> view 'free',   entitled false, paywall true (preview even while OFF)
--   staff + 'paid'  -> view 'paid',   entitled true
--   staff otherwise -> view 'admin',  entitled true
--   anyone else     -> view 'member', entitled = paywall OFF or a paid entitlement
--                      (p_view_as is IGNORED: it cannot escalate)
-- ----------------------------------------------------------------------------
create or replace function public.member_access(p_view_as text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_staff   boolean := public.article_caller_is_staff();
  v_paywall boolean := public.article_paywall_on();
begin
  if p_view_as is not null and p_view_as not in ('free', 'paid', 'admin') then
    raise exception 'unknown view %', p_view_as using errcode = '22023';
  end if;
  if v_staff and p_view_as = 'free' then
    return jsonb_build_object('entitled', false, 'paywall', true, 'view', 'free');
  elsif v_staff and p_view_as = 'paid' then
    return jsonb_build_object('entitled', true, 'paywall', v_paywall, 'view', 'paid');
  elsif v_staff then
    return jsonb_build_object('entitled', true, 'paywall', v_paywall, 'view', 'admin');
  end if;
  return jsonb_build_object(
    'entitled', (not v_paywall) or public.caller_has_paid_entitlement(),
    'paywall', v_paywall,
    'view', 'member');
end;
$$;


-- ----------------------------------------------------------------------------
-- 7. get_article_body(kind, id, view_as) — THE ONLY READ PATH FOR ARTICLES.
--
-- Returns jsonb:
--   { "entitled": false, "paywall": true,  "view": <effective view> }                 locked
--   { "entitled": true,  "paywall": <bool>, "view": ..., "body": {...}|null,
--     "hash": "<sha256>"|null }                                                      readable
-- body null with entitled true = the row is missing (load not run / stale).
-- ----------------------------------------------------------------------------
create or replace function public.get_article_body(p_kind text, p_id text, p_view_as text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_access jsonb;
  v_body   jsonb;
  v_hash   text;
begin
  if auth.uid() is null then
    raise exception 'sign in required' using errcode = '42501';
  end if;
  if p_kind is null or p_kind not in ('place', 'site', 'person', 'topic', 'event') then
    raise exception 'unknown article kind %', p_kind using errcode = '22023';
  end if;
  if p_id is null or length(p_id) not between 1 and 200 then
    raise exception 'bad article id' using errcode = '22023';
  end if;

  v_access := public.member_access(p_view_as);
  if not (v_access ->> 'entitled')::boolean then
    return v_access;
  end if;

  select b.body, b.content_hash into v_body, v_hash
    from public.article_bodies b
   where b.kind = p_kind and b.id = p_id;

  return v_access || jsonb_build_object('body', v_body, 'hash', v_hash);
end;
$$;


-- ----------------------------------------------------------------------------
-- 8. GAMES. Robbie, 2026-12-01: "Lock all games for free users." Once the
--    paywall is ON, every game is members-only.
--
--  member_trivia — the Bible Trivia questions that quote an article body (a
--    snapshot, a place's notable fact). Kept out of the bundle like the bodies
--    themselves; generated by the same load. RLS on, no policy, no grants.
--  get_games_access(view_as) — the Games screen asks this once: may this
--    account play, and if so, here are the member questions.
--  enforce_games_access() — a BEFORE INSERT trigger on every multiplayer
--    players table. Hosting and joining a room both insert the caller's player
--    row (inside create_*/join_* SECURITY DEFINER functions, which a trigger
--    still sees), so a free account can neither host nor join while the
--    paywall is ON, whatever the client does. The existing room functions are
--    NOT redefined. auth.uid() null (SQL Editor, service role) is let through.
--    The error is 42501 'members only: games', which the app turns into the
--    upgrade screen.
-- ----------------------------------------------------------------------------
create table if not exists public.member_trivia (
  id           text        primary key check (length(id) between 1 and 200),
  question     jsonb       not null check (jsonb_typeof(question) = 'object'),
  content_hash text        not null check (content_hash ~ '^[0-9a-f]{64}$'),
  updated_at   timestamptz not null default now()
);

alter table public.member_trivia enable row level security;
revoke all on public.member_trivia from public, anon, authenticated;

create or replace function public.get_games_access(p_view_as text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_access jsonb;
begin
  if auth.uid() is null then
    raise exception 'sign in required' using errcode = '42501';
  end if;
  v_access := public.member_access(p_view_as);
  if not (v_access ->> 'entitled')::boolean then
    return v_access;
  end if;
  return v_access || jsonb_build_object(
    'trivia', coalesce((select jsonb_agg(t.question order by t.id) from public.member_trivia t), '[]'::jsonb));
end;
$$;

create or replace function public.enforce_games_access()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is not null and not (public.member_access(null) ->> 'entitled')::boolean then
    raise exception 'members only: games' using errcode = '42501';
  end if;
  return new;
end;
$$;

-- Attach to each multiplayer players table that exists. twenty_q_players comes
-- from sql/057 (not applied on 2026-12-01): if 057 is applied AFTER this file,
-- re-run this block (it is idempotent) — sql/README.md says so too.
do $games$
declare
  t text;
begin
  foreach t in array array['game_players', 'saving_peter_players', 'twenty_q_players'] loop
    if to_regclass('public.' || t) is not null then
      execute format('drop trigger if exists %I on public.%I', t || '_members_only', t);
      execute format('create trigger %I before insert on public.%I for each row execute function public.enforce_games_access()',
                     t || '_members_only', t);
    end if;
  end loop;
end
$games$;


-- ----------------------------------------------------------------------------
-- 9. Owner RPCs for comps (testers, the App Review account, gifts). Audited.
-- ----------------------------------------------------------------------------
create or replace function public.grant_comp(p_user_id uuid, p_until timestamptz default null, p_note text default null)
returns void
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
begin
  if not public.has_role_at_least('owner') then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_user_id is null then
    raise exception 'user id required' using errcode = '22023';
  end if;
  if p_until is not null and p_until <= now() then
    raise exception 'comp end must be in the future' using errcode = '22023';
  end if;

  insert into public.entitlements (user_id, entitlement, source, expires_at, note, updated_at)
  values (p_user_id, 'plus', 'comp', p_until, p_note, now())
  on conflict (user_id, entitlement, source) do update
    set expires_at = excluded.expires_at, note = excluded.note, updated_at = now();

  insert into public.entitlement_events (user_id, source, event, actor, raw)
  values (p_user_id, 'comp', 'grant', auth.uid(), jsonb_build_object('until', p_until, 'note', p_note));
end;
$$;

create or replace function public.revoke_comp(p_user_id uuid, p_note text default null)
returns void
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
begin
  if not public.has_role_at_least('owner') then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  delete from public.entitlements
   where user_id = p_user_id and entitlement = 'plus' and source = 'comp';

  insert into public.entitlement_events (user_id, source, event, actor, raw)
  values (p_user_id, 'comp', 'revoke', auth.uid(), jsonb_build_object('note', p_note));
end;
$$;


-- ----------------------------------------------------------------------------
-- 10. GRANTS — revoke to zero first (Postgres grants EXECUTE to PUBLIC by
--    default; Supabase's default ACL adds anon and authenticated), then grant
--    back exactly what the app calls.
-- ----------------------------------------------------------------------------
revoke all on function public.article_paywall_on()                          from public, anon, authenticated;
revoke all on function public.article_caller_is_staff()                     from public, anon, authenticated;
revoke all on function public.caller_has_paid_entitlement()                 from public, anon, authenticated;
revoke all on function public.get_article_body(text, text, text)            from public, anon, authenticated;
revoke all on function public.member_access(text)                           from public, anon, authenticated;
revoke all on function public.get_games_access(text)                        from public, anon, authenticated;
revoke all on function public.enforce_games_access()                        from public, anon, authenticated;
revoke all on function public.grant_comp(uuid, timestamptz, text)           from public, anon, authenticated;
revoke all on function public.revoke_comp(uuid, text)                       from public, anon, authenticated;

grant execute on function public.get_article_body(text, text, text)         to authenticated;
grant execute on function public.get_games_access(text)                     to authenticated;
grant execute on function public.grant_comp(uuid, timestamptz, text)        to authenticated;
grant execute on function public.revoke_comp(uuid, text)                    to authenticated;
-- The helpers (article_paywall_on, article_caller_is_staff,
-- caller_has_paid_entitlement, member_access) and the trigger function are
-- called only from inside SECURITY DEFINER functions, which run as the
-- function owner, who keeps EXECUTE. No API role can call them directly.

commit;

-- ============================================================================
-- REVERSAL (before the app branch ships; after it ships, reverting this file
-- empties every article):
--   drop trigger if exists game_players_members_only on public.game_players;
--   drop trigger if exists saving_peter_players_members_only on public.saving_peter_players;
--   drop trigger if exists twenty_q_players_members_only on public.twenty_q_players;
--   drop function public.get_games_access(text), public.enforce_games_access(), public.member_access(text);
--   drop table public.member_trivia;
--   drop function public.get_article_body(text, text, text), public.grant_comp(uuid, timestamptz, text),
--                 public.revoke_comp(uuid, text), public.article_paywall_on(),
--                 public.article_caller_is_staff(), public.caller_has_paid_entitlement();
--   drop table public.article_bodies, public.entitlement_events, public.entitlements;
--   delete from public.feature_release where feature = 'article_paywall';
-- ============================================================================
