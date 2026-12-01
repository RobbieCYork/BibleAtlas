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
-- WHO GETS A BODY (has_article_access)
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
-- 6. get_article_body(kind, id, view_as) — THE ONLY READ PATH.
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
  v_staff    boolean;
  v_paywall  boolean := public.article_paywall_on();
  v_view     text;
  v_entitled boolean;
  v_body     jsonb;
  v_hash     text;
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
  if p_view_as is not null and p_view_as not in ('free', 'paid', 'admin') then
    raise exception 'unknown view %', p_view_as using errcode = '22023';
  end if;

  v_staff := public.article_caller_is_staff();

  -- "View as" is honoured for staff only. For anyone else it is ignored: the
  -- caller is judged as exactly who they are.
  if v_staff and p_view_as = 'free' then
    v_view := 'free';
    v_paywall := true;                -- preview the paywall even while it is off
    v_entitled := false;
  elsif v_staff and p_view_as = 'paid' then
    v_view := 'paid';
    v_entitled := true;
  elsif v_staff then
    v_view := 'admin';
    v_entitled := true;
  else
    v_view := 'member';
    v_entitled := (not v_paywall) or public.caller_has_paid_entitlement();
  end if;

  if not v_entitled then
    return jsonb_build_object('entitled', false, 'paywall', true, 'view', v_view);
  end if;

  select b.body, b.content_hash into v_body, v_hash
    from public.article_bodies b
   where b.kind = p_kind and b.id = p_id;

  return jsonb_build_object('entitled', true, 'paywall', v_paywall, 'view', v_view,
                            'body', v_body, 'hash', v_hash);
end;
$$;


-- ----------------------------------------------------------------------------
-- 7. Owner RPCs for comps (testers, the App Review account, gifts). Audited.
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
-- 8. GRANTS — revoke to zero first (Postgres grants EXECUTE to PUBLIC by
--    default; Supabase's default ACL adds anon and authenticated), then grant
--    back exactly what the app calls.
-- ----------------------------------------------------------------------------
revoke all on function public.article_paywall_on()                          from public, anon, authenticated;
revoke all on function public.article_caller_is_staff()                     from public, anon, authenticated;
revoke all on function public.caller_has_paid_entitlement()                 from public, anon, authenticated;
revoke all on function public.get_article_body(text, text, text)            from public, anon, authenticated;
revoke all on function public.grant_comp(uuid, timestamptz, text)           from public, anon, authenticated;
revoke all on function public.revoke_comp(uuid, text)                       from public, anon, authenticated;

grant execute on function public.get_article_body(text, text, text)         to authenticated;
grant execute on function public.grant_comp(uuid, timestamptz, text)        to authenticated;
grant execute on function public.revoke_comp(uuid, text)                    to authenticated;
-- The three helpers are called only from inside get_article_body (SECURITY
-- DEFINER, so it runs as the function owner, who keeps EXECUTE). No API role
-- can call them directly.

commit;

-- ============================================================================
-- REVERSAL (before the app branch ships; after it ships, reverting this file
-- empties every article):
--   drop function public.get_article_body(text, text, text), public.grant_comp(uuid, timestamptz, text),
--                 public.revoke_comp(uuid, text), public.article_paywall_on(),
--                 public.article_caller_is_staff(), public.caller_has_paid_entitlement();
--   drop table public.article_bodies, public.entitlement_events, public.entitlements;
--   delete from public.feature_release where feature = 'article_paywall';
-- ============================================================================
