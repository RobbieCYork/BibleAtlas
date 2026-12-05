-- ============================================================================
-- 067 — CHURCH DIRECTORY: search, public church pages, one-tap join, and an
--        opt-in "Capstone members who attend" list.
--
-- Robbie, 2026-12-05: "a person can't just search for their church and select to
-- join. Fix that." Plus seeded church profiles (website, phone, lead pastor,
-- logo) and a list of Capstone members who attend — only those who allow it.
--
-- Requires 033 (churches), 028 (is_blocked_between), 025 (has_role_at_least)
-- and 065 (ask_to_join_church / the md5 pick key). Refuses without them.
--
-- Verified read-only against production before writing (2026-12-05):
-- 033, 064, 065 and 066 applied; `churches` has 0 rows, `church_members` 0.
--
-- ============================================================================
-- THE JOIN MODEL
-- ============================================================================
-- A "public listing" is a church row with
--     is_listed and verification_state = 'verified'
--     and suspended_at is null and deleted_at is null.
-- Nothing in the app can set either flag (033's column grant leaves both out and
-- churches_before_update pins them unless app.churches_privileged = 'on'), so the
-- only public listings are the ones the directory loader writes
-- (scripts/church-directory/load.mjs, listing_source = 'directory').
--
-- Directory churches are created with open_join = true and NO owner
-- (created_by null, no admin row). ask_to_join_church() (065) already joins a
-- listed + verified + open_join church on the spot, so search -> join needs no
-- new join function. Every church a user registered stays exactly as it was:
-- unlisted, reachable by invite link / QR, and "Ask to join" from search sends
-- a request its admin approves.
--
-- CLAIMING. A directory church has no admin. When its staff write to
-- admin@capstonebible.com, an app administrator makes their account the church's
-- admin with admin_set_church_admin() below; from then on 033's admin tools
-- (profile editing, roles, open_join on/off) apply as for any other church, and
-- the loader stops overwriting that row.
--
-- ============================================================================
-- WHO SEES WHOM — the reason this file touches church_members' policy
-- ============================================================================
-- Before 067, any member of a church could read the whole roster of that church
-- (church_members SELECT policy + list_church_members()). That was fine while
-- the only way in was an invite link. A public listing is open to anyone with an
-- account, so the same rule would hand the roster of every directory church to
-- whoever presses Join — and the opt-in would be decoration.
--
-- So, for PUBLIC LISTINGS only:
--   * church_members rows are readable by: yourself, the church's staff/admins,
--     and app administrators. Plain members no longer read the table.
--   * list_church_members() returns, to a plain member, only yourself and the
--     members who turned on "Show me in my church's member list".
-- For every other church (all user-registered ones today) nothing changes.
--
-- The opt-in lives in church_member_listing: one row per user = ON. No row = OFF,
-- so every existing account starts OFF. RLS on, no policy, no grants: reached only
-- through my_church_member_listing() / set_church_member_listing().
--
-- What anon (signed out) and guests can reach — all through SECURITY DEFINER
-- functions with explicit column lists; no table grant to anon is added:
--   church_directory_search()   public listings: name, place, denomination, logo,
--                               the opaque pick key. No id, no user data.
--   church_directory_profile()  one public listing's public fields and the NUMBER
--                               of opted-in members. No names, no user ids.
-- church_directory_members() (the names) is authenticated-only and refuses
-- guests; it returns opted-in members of that church only, block-aware, never an
-- email.
-- ============================================================================

do $$
begin
  if to_regclass('public.churches') is null
     or to_regprocedure('public.church_role_at_least(uuid, text, uuid)') is null then
    raise exception 'sql/067 needs sql/033_churches.sql applied first. Nothing has been changed.' using errcode = '42883';
  end if;
  if to_regprocedure('public.is_blocked_between(uuid, uuid)') is null then
    raise exception 'sql/067 needs sql/028 (is_blocked_between). Nothing has been changed.' using errcode = '42883';
  end if;
  if to_regprocedure('public.has_role_at_least(text, uuid)') is null then
    raise exception 'sql/067 needs sql/025 (has_role_at_least). Nothing has been changed.' using errcode = '42883';
  end if;
  if to_regprocedure('public.ask_to_join_church(text)') is null then
    raise exception 'sql/067 needs sql/065 (ask_to_join_church). Nothing has been changed.' using errcode = '42883';
  end if;
end;
$$;

begin;

-- ---------------------------------------------------------------------------
-- 1. New columns on churches
-- ---------------------------------------------------------------------------
alter table public.churches
  add column if not exists lead_pastor text
    check (lead_pastor is null or char_length(lead_pastor) <= 120),
  -- 'directory' = written by the directory loader. Null = registered by a user.
  -- Not in any client grant: only the loader (as postgres) sets it.
  add column if not exists listing_source text
    check (listing_source is null or listing_source in ('directory')),
  add column if not exists logo_source_url text
    check (logo_source_url is null or char_length(logo_source_url) <= 500),
  add column if not exists listing_checked date;

-- A church admin may correct the pastor's name once the listing is claimed.
-- (033 granted UPDATE column by column; a new column needs its own grant.)
grant update (lead_pastor) on public.churches to authenticated;

create index if not exists churches_public_listing_idx on public.churches (lower(name))
  where is_listed and verification_state = 'verified' and suspended_at is null and deleted_at is null;

-- ---------------------------------------------------------------------------
-- 2. The opt-in
-- ---------------------------------------------------------------------------
create table if not exists public.church_member_listing (
  user_id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.church_member_listing enable row level security;
revoke all on public.church_member_listing from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Helpers
-- ---------------------------------------------------------------------------
create or replace function public.church_is_public_listing(p_church_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from churches c
     where c.id = p_church_id
       and c.is_listed and c.verification_state = 'verified'
       and c.suspended_at is null and c.deleted_at is null
  );
$$;

create or replace function public.us_state_name(p_code text)
returns text
language sql
immutable
set search_path = public, pg_temp
as $$
  select case upper(btrim(coalesce(p_code, '')))
    when 'AL' then 'Alabama' when 'AK' then 'Alaska' when 'AZ' then 'Arizona' when 'AR' then 'Arkansas'
    when 'CA' then 'California' when 'CO' then 'Colorado' when 'CT' then 'Connecticut' when 'DE' then 'Delaware'
    when 'DC' then 'District of Columbia' when 'FL' then 'Florida' when 'GA' then 'Georgia' when 'HI' then 'Hawaii'
    when 'ID' then 'Idaho' when 'IL' then 'Illinois' when 'IN' then 'Indiana' when 'IA' then 'Iowa'
    when 'KS' then 'Kansas' when 'KY' then 'Kentucky' when 'LA' then 'Louisiana' when 'ME' then 'Maine'
    when 'MD' then 'Maryland' when 'MA' then 'Massachusetts' when 'MI' then 'Michigan' when 'MN' then 'Minnesota'
    when 'MS' then 'Mississippi' when 'MO' then 'Missouri' when 'MT' then 'Montana' when 'NE' then 'Nebraska'
    when 'NV' then 'Nevada' when 'NH' then 'New Hampshire' when 'NJ' then 'New Jersey' when 'NM' then 'New Mexico'
    when 'NY' then 'New York' when 'NC' then 'North Carolina' when 'ND' then 'North Dakota' when 'OH' then 'Ohio'
    when 'OK' then 'Oklahoma' when 'OR' then 'Oregon' when 'PA' then 'Pennsylvania' when 'RI' then 'Rhode Island'
    when 'SC' then 'South Carolina' when 'SD' then 'South Dakota' when 'TN' then 'Tennessee' when 'TX' then 'Texas'
    when 'UT' then 'Utah' when 'VT' then 'Vermont' when 'VA' then 'Virginia' when 'WA' then 'Washington'
    when 'WV' then 'West Virginia' when 'WI' then 'Wisconsin' when 'WY' then 'Wyoming'
    else '' end;
$$;

-- ---------------------------------------------------------------------------
-- 4. church_members: plain members of a PUBLIC LISTING no longer read the roster
-- ---------------------------------------------------------------------------
drop policy if exists church_members_select_member on public.church_members;
create policy church_members_select_member on public.church_members
  for select using (
    user_id = auth.uid()
    or church_role_at_least(church_id, 'staff')
    or (church_role_at_least(church_id, 'member') and not church_is_public_listing(church_id))
    or has_role_at_least('administrator')
  );

create or replace function public.list_church_members(p_church_id uuid)
returns table (
  user_id uuid,
  display_name text,
  avatar_url text,
  role text,
  joined_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_full boolean;
begin
  if not (church_role_at_least(p_church_id, 'member') or has_role_at_least('administrator')) then
    raise exception 'not_a_member: you are not in this church' using errcode = '42501';
  end if;
  v_full := church_role_at_least(p_church_id, 'staff')
            or has_role_at_least('administrator')
            or not church_is_public_listing(p_church_id);
  return query
    select m.user_id,
           coalesce(p.display_name, 'Someone'),
           p.avatar_url,
           m.role,
           m.joined_at
      from church_members m
      left join profiles p on p.id = m.user_id
     where m.church_id = p_church_id
       and not is_blocked_between(auth.uid(), m.user_id)
       and (v_full
            or m.user_id = auth.uid()
            or exists (select 1 from church_member_listing l where l.user_id = m.user_id))
     order by church_role_rank(m.role) desc, coalesce(p.display_name, ''), m.joined_at;
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. The opt-in, from the client
-- ---------------------------------------------------------------------------
create or replace function public.my_church_member_listing()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (select 1 from church_member_listing l where l.user_id = auth.uid());
$$;

create or replace function public.set_church_member_listing(p_on boolean)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null then
    raise exception 'not_signed_in: sign in first' using errcode = '42501';
  end if;
  if coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then
    raise exception 'guest_account: guests cannot be listed' using errcode = '42501';
  end if;
  if coalesce(p_on, false) then
    insert into church_member_listing (user_id) values (auth.uid()) on conflict do nothing;
  else
    delete from church_member_listing where user_id = auth.uid();
  end if;
  return coalesce(p_on, false);
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. Search: public listings for everyone; a signed-in account also finds the
--    user-registered churches 065's search_churches() already showed it.
--    Every word typed must appear in the name, city, state (code or name) or
--    denomination: "grace boise", "calvary washington", "TX".
-- ---------------------------------------------------------------------------
create or replace function public.church_directory_search(query text)
returns table (
  slug text,
  pick_key text,
  name text,
  city text,
  region text,
  denomination text,
  logo_url text,
  listed boolean,
  my_status text            -- 'member' | 'pending' | 'none'
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with viewer as (
    select auth.uid() as uid,
           (auth.uid() is not null and not coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false)) as full_account
  ),
  words as (
    select array_agg(replace(replace(replace(w, '\', '\\'), '%', '\%'), '_', '\_')) as ws
      from regexp_split_to_table(lower(btrim(coalesce(query, ''))), '[\s,]+') as w
     where w <> ''
  ),
  ok as (
    select ws from words where length(btrim(coalesce(query, ''))) >= 2 and ws is not null
  ),
  cand as (
    select c.*,
           (c.is_listed and c.verification_state = 'verified') as is_public,
           lower(c.name || ' ' || coalesce(c.city, '') || ' ' || coalesce(c.region, '') || ' '
                 || us_state_name(c.region) || ' ' || coalesce(c.denomination, '')) as hay
      from churches c
     where c.deleted_at is null and c.suspended_at is null
  )
  select case when c.is_public then c.slug end,
         md5('capstone-church-pick:' || c.id::text),
         c.name, c.city, c.region, c.denomination,
         case when c.is_public then c.logo_url end,
         c.is_public,
         case when v.uid is null then 'none'
              when exists (select 1 from church_members m where m.church_id = c.id and m.user_id = v.uid) then 'member'
              when exists (select 1 from church_join_requests r
                            where r.church_id = c.id and r.user_id = v.uid and r.status = 'pending') then 'pending'
              else 'none' end
    from ok, viewer v, cand c
   where (c.is_public or v.full_account)
     and not exists (select 1 from unnest(ok.ws) w where c.hay not like '%' || w || '%' escape '\')
   order by (lower(c.name) like ok.ws[1] || '%' escape '\') desc, c.is_public desc, c.name
   limit 25;
$$;

-- ---------------------------------------------------------------------------
-- 7. One public listing, by slug
-- ---------------------------------------------------------------------------
create or replace function public.church_directory_profile(p_slug text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v churches%rowtype;
  v_uid uuid := auth.uid();
  v_status text := 'none';
begin
  select * into v from churches c
   where c.slug = p_slug
     and c.is_listed and c.verification_state = 'verified'
     and c.suspended_at is null and c.deleted_at is null;
  if v.id is null then
    return null;
  end if;
  if v_uid is not null then
    if exists (select 1 from church_members m where m.church_id = v.id and m.user_id = v_uid) then
      v_status := 'member';
    elsif exists (select 1 from church_join_requests r where r.church_id = v.id and r.user_id = v_uid and r.status = 'pending') then
      v_status := 'pending';
    end if;
  end if;
  return jsonb_build_object(
    'slug', v.slug,
    'pick_key', md5('capstone-church-pick:' || v.id::text),
    -- the id only to someone already inside, who can read it anyway
    'church_id', case when v_status = 'member' then v.id end,
    'name', v.name,
    'denomination', v.denomination,
    'address_line1', v.address_line1,
    'address_line2', v.address_line2,
    'city', v.city,
    'region', v.region,
    'postal_code', v.postal_code,
    'country', v.country,
    'website', v.website,
    'phone', v.phone,
    'lead_pastor', v.lead_pastor,
    'logo_url', v.logo_url,
    'about', v.about,
    'service_times', v.service_times,
    'open_join', v.open_join,
    'claimed', exists (select 1 from church_members m where m.church_id = v.id and m.role = 'admin'),
    'listed_member_count', (
      select count(*)::integer
        from church_members m
        join church_member_listing l on l.user_id = m.user_id
       where m.church_id = v.id),
    'my_status', v_status
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 8. "Capstone members who attend" — opted-in members only, signed-in accounts only
-- ---------------------------------------------------------------------------
create or replace function public.church_directory_members(p_slug text)
returns table (
  user_id uuid,
  display_name text,
  avatar_url text,
  is_me boolean
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_church uuid;
begin
  if auth.uid() is null then
    raise exception 'not_signed_in: sign in to see who attends' using errcode = '42501';
  end if;
  if coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then
    raise exception 'guest_account: make an account to see who attends' using errcode = '42501';
  end if;
  select c.id into v_church from churches c
   where c.slug = p_slug
     and c.is_listed and c.verification_state = 'verified'
     and c.suspended_at is null and c.deleted_at is null;
  if v_church is null then
    return;
  end if;
  return query
    select m.user_id,
           coalesce(p.display_name, 'Someone'),
           p.avatar_url,
           (m.user_id = auth.uid())
      from church_members m
      join church_member_listing l on l.user_id = m.user_id
      join auth.users u on u.id = m.user_id
      left join profiles p on p.id = m.user_id
     where m.church_id = v_church
       and not coalesce(u.is_anonymous, false)
       and not is_blocked_between(auth.uid(), m.user_id)
     order by coalesce(p.display_name, ''), m.joined_at
     limit 500;
end;
$$;

-- ---------------------------------------------------------------------------
-- 9. Claiming: an app administrator makes an account a church's admin
-- ---------------------------------------------------------------------------
create or replace function public.admin_set_church_admin(p_church_id uuid, p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if not has_role_at_least('administrator') then
    raise exception 'not_admin: only an app administrator can assign a church admin' using errcode = '42501';
  end if;
  if not exists (select 1 from churches c where c.id = p_church_id and c.deleted_at is null) then
    raise exception 'church_missing: that church is no longer available' using errcode = '22023';
  end if;
  if not exists (select 1 from auth.users u where u.id = p_user_id and not coalesce(u.is_anonymous, false)) then
    raise exception 'member_invalid: no such account' using errcode = '22023';
  end if;
  insert into church_members (church_id, user_id, role) values (p_church_id, p_user_id, 'admin')
  on conflict (church_id, user_id) do update set role = 'admin';
end;
$$;

-- ---------------------------------------------------------------------------
-- 10. EXECUTE grants. Postgres and Supabase's default ACL both hand EXECUTE to
--     PUBLIC/anon on create, so revoke first, then grant back what is meant.
-- ---------------------------------------------------------------------------
revoke execute on function public.church_is_public_listing(uuid)          from public, anon;
revoke execute on function public.us_state_name(text)                     from public, anon, authenticated;
revoke execute on function public.list_church_members(uuid)               from public, anon;
revoke execute on function public.my_church_member_listing()              from public, anon;
revoke execute on function public.set_church_member_listing(boolean)      from public, anon;
revoke execute on function public.church_directory_search(text)           from public;
revoke execute on function public.church_directory_profile(text)          from public;
revoke execute on function public.church_directory_members(text)          from public, anon;
revoke execute on function public.admin_set_church_admin(uuid, uuid)      from public, anon;

grant execute on function public.church_is_public_listing(uuid)           to authenticated;  -- RLS policy needs it
grant execute on function public.list_church_members(uuid)                to authenticated;
grant execute on function public.my_church_member_listing()               to authenticated;
grant execute on function public.set_church_member_listing(boolean)       to authenticated;
grant execute on function public.church_directory_search(text)            to anon, authenticated;
grant execute on function public.church_directory_profile(text)           to anon, authenticated;
grant execute on function public.church_directory_members(text)           to authenticated;
grant execute on function public.admin_set_church_admin(uuid, uuid)       to authenticated;

commit;
