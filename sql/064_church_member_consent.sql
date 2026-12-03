-- ============================================================================
-- 064_church_member_consent.sql
--
-- add_church_member() only adds the caller's ACCEPTED FRIENDS, never across a
-- block, never a guest. Everyone else joins a church themselves, through the
-- invite link (church_join_preview -> request_to_join_church), which is their
-- own consent.
--
-- STATUS: WRITTEN. NOT APPLIED. Requires sql/033 (churches). Applied by the
-- migration-window runner (automation/manager/apply-window) as the step right
-- after 033. Applying it to production needs Robbie's word.
--
-- ----------------------------------------------------------------------------
-- WHAT WAS WRONG
-- ----------------------------------------------------------------------------
-- 033's add_church_member() was a copy of the ORIGINAL add_group_member(): a
-- church admin could put ANY account id into their church — no consent, no
-- friendship, no block check. Anyone can become a church admin by registering a
-- church, so in effect any signed-in account could enrol any other account in
-- an organisation it never chose, appear on that account's church list, and
-- push it into a roster other members can read (name and photo — Robbie's
-- 2026-12-01 decision assumes members chose to be there).
--
-- sql/056 closed exactly this shape for groups on 2026-11-28. This file applies
-- the same rule to churches, in the same words, so the two features behave alike.
--
-- ----------------------------------------------------------------------------
-- WHAT CHANGES
-- ----------------------------------------------------------------------------
--   add_church_member(p_church_id uuid, p_member_id uuid) -> void
--     SAME signature, SAME return, SAME grants, SECURITY DEFINER, search_path
--     pinned. The app's call (src/lib/churchApi.ts addChurchMember, from
--     ChurchPanel's "Add by email or phone") is unchanged. New refusals:
--       guest_account:  the caller is a guest (anonymous) session
--       member_invalid: no account named, or the caller named themselves
--       not_friend:     the account is not the caller's accepted friend, or
--                       either side has blocked the other
--     A not_friend refusal reveals nothing the caller did not already know: the
--     id came from the caller's own exact email/phone lookup.
--
-- UNCHANGED: request_to_join_church (self-join is the person's own consent),
-- respond_to_church_join_request (approving a request the person made),
-- create_church, every table, policy and grant.
--
-- App follow-up (not required for safety): humanizeChurchError() in
-- src/lib/churchApi.ts has no case for the 'not_friend:' / 'member_invalid:'
-- prefixes, so the reader sees "Something went wrong. Try again." instead of
-- "You can only add your friends; send others the invite link."
--
-- Idempotent: CREATE OR REPLACE plus revoke/grant. Re-running changes nothing.
-- ============================================================================

begin;

do $$
begin
  if to_regprocedure('public.add_church_member(uuid, uuid)') is null
     or to_regprocedure('public.church_role_at_least(uuid, text, uuid)') is null then
    raise exception 'sql/064 needs sql/033_churches.sql applied first. Nothing has been changed.' using errcode = '42883';
  end if;
  if to_regprocedure('public.is_friend(uuid)') is null or to_regprocedure('public.is_blocked_between(uuid, uuid)') is null then
    raise exception 'sql/064 needs is_friend(uuid) and is_blocked_between(uuid, uuid) (production baseline / sql/028). Nothing has been changed.' using errcode = '42883';
  end if;
end;
$$;

create or replace function public.add_church_member(p_church_id uuid, p_member_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_me uuid := auth.uid();
begin
  if v_me is null then
    raise exception 'not_signed_in: sign in first' using errcode = '42501';
  end if;
  if coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then
    raise exception 'guest_account: guests cannot add church members' using errcode = '42501';
  end if;
  if not public.church_role_at_least(p_church_id, 'admin') then
    raise exception 'not_church_admin: only a church admin can add members' using errcode = '42501';
  end if;
  if not exists (select 1 from public.churches c where c.id = p_church_id and c.deleted_at is null) then
    raise exception 'church_missing: that church is no longer available' using errcode = '22023';
  end if;
  if p_member_id is null or p_member_id = v_me then
    raise exception 'member_invalid: no account was named' using errcode = '22023';
  end if;
  if public.is_blocked_between(v_me, p_member_id) or not public.is_friend(p_member_id) then
    raise exception 'not_friend: you can only add your friends to a church; others can join with the invite link'
      using errcode = '42501';
  end if;
  insert into public.church_members (church_id, user_id, role)
  values (p_church_id, p_member_id, 'member')
  on conflict do nothing;
end;
$function$;

revoke execute on function public.add_church_member(uuid, uuid) from public, anon;
grant execute on function public.add_church_member(uuid, uuid) to authenticated;

commit;

-- ============================================================================
-- VERIFY (read-only). Expect one row: secdef t, pinned t, anon f, auth t, checks t.
--   select p.prosecdef as secdef,
--          array_to_string(p.proconfig, ',') like '%search_path=%' as pinned,
--          has_function_privilege('anon', p.oid, 'execute') as anon,
--          has_function_privilege('authenticated', p.oid, 'execute') as auth,
--          p.prosrc like '%is_friend%' and p.prosrc like '%is_blocked_between%' as checks
--     from pg_proc p where p.oid = 'public.add_church_member(uuid, uuid)'::regprocedure;
--
-- ROLLBACK: re-run the add_church_member block of sql/033 (restores the
-- no-consent version). Not recommended.
-- ============================================================================
