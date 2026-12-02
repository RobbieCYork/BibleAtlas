-- ============================================================================
-- 065_church_friend_finding.sql
--
-- "Find friends by church": a member of a church on Capstone Bible can choose
-- "Let people from my church find me", and then see — in Find Friends — the
-- other members of THAT church who chose the same, and send them a friend
-- request. Plus a church picker that can find a church by name without handing
-- out its invite link, and the LIKE-escape fix for find_churches().
--
-- STATUS: WRITTEN. NOT APPLIED. Requires sql/033 (churches) and sql/028
-- (is_blocked_between). Runner: automation/manager/apply-065/run-065.mjs.
-- Applying it to production needs Robbie's word.
--
-- ----------------------------------------------------------------------------
-- WHAT "MY CHURCH" MEANS
-- ----------------------------------------------------------------------------
-- church_members, and nothing else. One source of truth: the church you are a
-- MEMBER of on Capstone Bible (joined by invite link, approved by an admin, or
-- registered yourself). profiles.church — the free-text "Church you attend"
-- from sign-up — is NOT used to decide who can see whom: anyone can type any
-- church name into a text box, so matching on it would let a stranger list a
-- congregation by typing its name. The free text is kept (marketing, and the
-- profile line) and the app uses it only to PRE-FILL the church search below.
--
-- ----------------------------------------------------------------------------
-- WHAT CHANGES
-- ----------------------------------------------------------------------------
--   church_friend_finding (church_id, user_id)          NEW TABLE
--     One row = "people from this church may find me". No row = off, so every
--     existing account starts OFF. Keyed to the church_members row with ON
--     DELETE CASCADE: leaving a church (or being removed, or the church being
--     deleted, or the account being deleted) withdraws the consent with it.
--     Consent is PER CHURCH — joining a second church never exposes you there.
--     RLS on, no policy, no grant: only the functions below touch it, so not
--     even fellow members can read who opted in except through the list.
--
--   my_church_friend_finding()                          NEW, also the app's probe
--     The caller's own churches, with whether they opted in to each.
--
--   set_church_friend_finding(p_church_id, p_on) -> boolean   NEW
--     Turns the caller's own opt-in on or off. Caller must be a member. Guests refused.
--
--   list_church_people_to_befriend()                    NEW
--     For every church where the CALLER has opted in: the other members who
--     have ALSO opted in. Name and photo only (what list_church_members already
--     shows to fellow members), plus whether a request is already pending.
--     RECIPROCAL on purpose — you can only browse people who can browse you, so
--     a lurker cannot harvest a list without appearing on it. Excludes: self,
--     guests, existing friends, anyone blocked in either direction, deleted or
--     suspended churches.
--
--   search_churches(query)                              NEW, the church picker
--     Name search over every live church (verified or not), min 3 characters,
--     LIKE wildcards escaped, 15 rows. Returns name / city / region /
--     denomination / verified and an opaque pick_key — NOT the church id unless
--     the caller is already a member. In Stage 1 the church id IS the invite
--     link (?joinChurch=<id>), and request_to_join_church(id) auto-joins an
--     open_join church (the default). Returning ids here would turn every open
--     church's roster into something any signed-in account could read.
--
--   ask_to_join_church(p_pick_key) -> jsonb             NEW
--     Join from the picker. ALWAYS goes to the church's admins as a pending
--     request (the existing queue in ChurchPanel), except a church that is
--     verified, publicly listed AND open_join, which joins directly — that is
--     the public directory 033 designed for Stage 3. Five new requests per
--     account per 24 hours.
--
--   find_churches(query)                                FIXED
--     Same signature, same rows (listed + verified only). Typed % and _ are now
--     literals, and a query under 2 characters returns nothing.
--
-- Every function: SECURITY DEFINER, search_path pinned, EXECUTE revoked from
-- PUBLIC and anon, granted to authenticated. No existing table, policy or grant
-- is changed. No existing row is changed.
--
-- Idempotent: safe to run twice.
-- ============================================================================

do $$
begin
  if to_regclass('public.church_members') is null or to_regprocedure('public.church_role_at_least(uuid, text, uuid)') is null then
    raise exception 'sql/065 needs sql/033_churches.sql applied first. Nothing has been changed.' using errcode = '42883';
  end if;
  if to_regprocedure('public.is_blocked_between(uuid, uuid)') is null then
    raise exception 'sql/065 needs sql/028_moderation.sql applied first (is_blocked_between). Nothing has been changed.' using errcode = '42883';
  end if;
end;
$$;

begin;

-- ---- the opt-in -------------------------------------------------------------
create table if not exists public.church_friend_finding (
  church_id uuid not null,
  user_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (church_id, user_id),
  foreign key (church_id, user_id) references public.church_members (church_id, user_id) on delete cascade
);
create index if not exists church_friend_finding_user_idx on public.church_friend_finding (user_id);

alter table public.church_friend_finding enable row level security;
-- Supabase's default ACL grants every new public table to anon and authenticated. Revoke to zero.
revoke all on public.church_friend_finding from public, anon, authenticated;

-- ---- my_church_friend_finding -----------------------------------------------
create or replace function public.my_church_friend_finding()
returns table (
  church_id uuid,
  name text,
  city text,
  region text,
  findable boolean
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select c.id, c.name, c.city, c.region,
         exists (select 1 from church_friend_finding f where f.church_id = c.id and f.user_id = auth.uid())
    from church_members m
    join churches c on c.id = m.church_id
   where m.user_id = auth.uid()
     and c.deleted_at is null
   order by c.name;
$$;

-- ---- set_church_friend_finding ----------------------------------------------
create or replace function public.set_church_friend_finding(p_church_id uuid, p_on boolean)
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
    raise exception 'guest_account: guests cannot use church friend finding' using errcode = '42501';
  end if;
  if not exists (select 1 from church_members m where m.church_id = p_church_id and m.user_id = auth.uid()) then
    raise exception 'not_a_member: you are not in this church' using errcode = '42501';
  end if;
  if coalesce(p_on, false) then
    insert into church_friend_finding (church_id, user_id) values (p_church_id, auth.uid())
    on conflict do nothing;
  else
    delete from church_friend_finding where church_id = p_church_id and user_id = auth.uid();
  end if;
  return coalesce(p_on, false);
end;
$$;

-- ---- list_church_people_to_befriend -----------------------------------------
create or replace function public.list_church_people_to_befriend()
returns table (
  church_id uuid,
  church_name text,
  user_id uuid,
  display_name text,
  avatar_url text,
  relation text            -- 'none' | 'sent' (you asked them) | 'received' (they asked you)
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select c.id, c.name, other.user_id,
         coalesce(p.display_name, 'Someone'), p.avatar_url,
         case
           when exists (select 1 from friend_requests r where r.status = 'pending'
                         and r.sender_id = auth.uid() and r.receiver_id = other.user_id) then 'sent'
           when exists (select 1 from friend_requests r where r.status = 'pending'
                         and r.sender_id = other.user_id and r.receiver_id = auth.uid()) then 'received'
           else 'none'
         end
    from church_friend_finding mine
    join church_members mm on mm.church_id = mine.church_id and mm.user_id = mine.user_id
    join churches c on c.id = mine.church_id
    join church_friend_finding other on other.church_id = mine.church_id and other.user_id <> mine.user_id
    join auth.users u on u.id = other.user_id
    left join profiles p on p.id = other.user_id
   where auth.uid() is not null
     and not coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false)
     and mine.user_id = auth.uid()
     and c.deleted_at is null
     and c.suspended_at is null
     and not coalesce(u.is_anonymous, false)
     and not is_blocked_between(auth.uid(), other.user_id)
     and not exists (
       select 1 from friend_requests r
        where r.status = 'accepted'
          and ((r.sender_id = auth.uid() and r.receiver_id = other.user_id)
            or (r.sender_id = other.user_id and r.receiver_id = auth.uid()))
     )
   order by c.name, coalesce(p.display_name, ''), other.user_id
   limit 1000;
$$;

-- ---- search_churches (the picker) -------------------------------------------
create or replace function public.search_churches(query text)
returns table (
  pick_key text,
  church_id uuid,          -- null unless the caller is already a member
  name text,
  city text,
  region text,
  denomination text,
  verified boolean,
  my_status text           -- 'member' | 'pending' | 'none'
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with pat as (
    select auth.uid() as viewer,
           replace(replace(replace(btrim(query), '\', '\\'), '%', '\%'), '_', '\_') as esc
     where auth.uid() is not null
       and not coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false)
       and length(btrim(coalesce(query, ''))) >= 3
  )
  select md5('capstone-church-pick:' || c.id::text),
         case when m.user_id is not null then c.id end,
         c.name, c.city, c.region, c.denomination,
         (c.verification_state = 'verified'),
         case when m.user_id is not null then 'member'
              when exists (select 1 from church_join_requests r
                            where r.church_id = c.id and r.user_id = pat.viewer and r.status = 'pending') then 'pending'
              else 'none' end
    from pat
    join churches c on c.name ilike '%' || pat.esc || '%' escape '\'
    left join church_members m on m.church_id = c.id and m.user_id = pat.viewer
   where c.deleted_at is null
     and c.suspended_at is null
   order by (c.name ilike pat.esc || '%' escape '\') desc, (c.verification_state = 'verified') desc, c.name
   limit 15;
$$;

-- ---- ask_to_join_church -----------------------------------------------------
create or replace function public.ask_to_join_church(p_pick_key text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_church churches%rowtype;
  v_recent integer;
begin
  if auth.uid() is null then
    raise exception 'not_signed_in: sign in to join a church' using errcode = '42501';
  end if;
  if coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then
    raise exception 'guest_account: guests cannot join a church' using errcode = '42501';
  end if;

  select c.* into v_church
    from churches c
   where md5('capstone-church-pick:' || c.id::text) = p_pick_key
     and c.deleted_at is null
   limit 1;
  if v_church.id is null then
    raise exception 'church_missing: that church is no longer available' using errcode = '22023';
  end if;
  if v_church.suspended_at is not null then
    raise exception 'church_suspended: that church is not accepting members right now' using errcode = '22023';
  end if;

  if exists (select 1 from church_members m where m.church_id = v_church.id and m.user_id = auth.uid()) then
    return jsonb_build_object('church_name', v_church.name, 'joined', true, 'already', true, 'church_id', v_church.id);
  end if;

  -- The public directory (Stage 3): verified, listed and open — the same rule
  -- request_to_join_church() applies to an invite link.
  if v_church.is_listed and v_church.verification_state = 'verified' and v_church.open_join then
    insert into church_members (church_id, user_id, role) values (v_church.id, auth.uid(), 'member')
    on conflict do nothing;
    update church_join_requests set status = 'approved', responded_at = now()
     where church_id = v_church.id and user_id = auth.uid() and status = 'pending';
    return jsonb_build_object('church_name', v_church.name, 'joined', true, 'already', false, 'church_id', v_church.id);
  end if;

  if exists (select 1 from church_join_requests r
              where r.church_id = v_church.id and r.user_id = auth.uid() and r.status = 'pending') then
    return jsonb_build_object('church_name', v_church.name, 'joined', false, 'already', true);
  end if;

  select count(*)::integer into v_recent
    from church_join_requests r
   where r.user_id = auth.uid() and r.created_at > now() - interval '24 hours';
  if v_recent >= 5 then
    raise exception 'church_request_rate_limited: you can ask to join five churches a day' using errcode = '22023';
  end if;

  insert into church_join_requests (church_id, user_id, status)
  values (v_church.id, auth.uid(), 'pending')
  on conflict (church_id, user_id) do update
    set status = 'pending', responded_at = null, created_at = now()
    where church_join_requests.status <> 'pending';

  -- The church id is NOT returned: it is the invite link, and an admin has not said yes yet.
  return jsonb_build_object('church_name', v_church.name, 'joined', false, 'already', false);
end;
$$;

-- ---- find_churches: escape LIKE wildcards ----------------------------------
create or replace function public.find_churches(query text)
returns table (
  id uuid,
  name text,
  city text,
  region text,
  denomination text,
  member_count integer
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with pat as (
    select replace(replace(replace(btrim(query), '\', '\\'), '%', '\%'), '_', '\_') as esc
     where length(btrim(coalesce(query, ''))) >= 2
  )
  select
    c.id, c.name, c.city, c.region, c.denomination,
    (select count(*)::integer from church_members m where m.church_id = c.id)
  from pat, churches c
  where c.is_listed
    and c.verification_state = 'verified'
    and c.suspended_at is null
    and c.deleted_at is null
    and c.name ilike '%' || pat.esc || '%' escape '\'
    and not exists (
      select 1 from church_members m2 where m2.church_id = c.id and m2.user_id = auth.uid()
    )
  order by c.name
  limit 20;
$$;

-- ---- privileges --------------------------------------------------------------
revoke execute on function public.my_church_friend_finding()                 from public, anon;
revoke execute on function public.set_church_friend_finding(uuid, boolean)   from public, anon;
revoke execute on function public.list_church_people_to_befriend()           from public, anon;
revoke execute on function public.search_churches(text)                      from public, anon;
revoke execute on function public.ask_to_join_church(text)                   from public, anon;
revoke execute on function public.find_churches(text)                        from public, anon;

grant execute on function public.my_church_friend_finding()                  to authenticated;
grant execute on function public.set_church_friend_finding(uuid, boolean)    to authenticated;
grant execute on function public.list_church_people_to_befriend()            to authenticated;
grant execute on function public.search_churches(text)                       to authenticated;
grant execute on function public.ask_to_join_church(text)                    to authenticated;
grant execute on function public.find_churches(text)                         to authenticated;

commit;
