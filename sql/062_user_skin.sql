-- ============================================================================
-- 062_user_skin.sql — WHICH THEME EACH ACCOUNT HAS CHOSEN, FOR THE ADMIN "THEMES" TAB
--
-- STATUS: WRITTEN, REHEARSED ON PGLITE. **NOT APPLIED TO PRODUCTION.**
--   Apply with: node automation/manager/apply-062/run-062.mjs   (prints ALL OK)
--
-- Until now a reader's theme (skin) lived in localStorage only (src/lib/skin.tsx), so nobody could
-- say how many people use each one. The app now writes the choice here on load and on change, via
-- set_my_skin(). Counts therefore fill in as people open the app.
--
-- DESIGN
--   user_skin(user_id PK -> auth.users ON DELETE CASCADE, skin, updated_at). RLS on, NO policy, every
--   privilege revoked from PUBLIC/anon/authenticated: nothing reads or writes it except the two
--   SECURITY DEFINER functions below (and so account deletion needs no extra step: the FK cascades).
--   set_my_skin(p_skin): signed-in, non-guest callers only; writes ONLY the caller's own row.
--   admin_skin_counts(): is_admin() inside; returns AGGREGATE counts only (skin, users), never a user id.
--     A row per chosen skin, plus 'unknown' = real (non-guest) accounts with no row yet.
--   Conventions of 060/061: SECURITY DEFINER, search_path = public, pg_temp, EXECUTE revoked from
--   PUBLIC and anon then granted to authenticated only.
--   The skin is a short lowercase id, validated by shape not by list, so adding a theme later needs no
--   migration. 'default' is a real answer (chose Default), not unknown.
--
-- IDEMPOTENT. Rollback: drop function public.admin_skin_counts(); drop function public.set_my_skin(text);
--   drop table public.user_skin;
-- ============================================================================

begin;

create table if not exists public.user_skin (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  skin       text not null check (skin ~ '^[a-z]{1,24}$'),
  updated_at timestamptz not null default now()
);

alter table public.user_skin enable row level security;
revoke all on public.user_skin from public, anon, authenticated;

create or replace function public.set_my_skin(p_skin text)
returns void
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if p_skin is null or p_skin !~ '^[a-z]{1,24}$' then
    raise exception 'invalid skin' using errcode = '22023';
  end if;
  -- Guests are never skinned, so they are never counted.
  if exists (select 1 from auth.users u where u.id = v_uid and coalesce(u.is_anonymous, false)) then
    return;
  end if;
  insert into public.user_skin (user_id, skin, updated_at)
  values (v_uid, p_skin, now())
  on conflict (user_id) do update
    set skin = excluded.skin, updated_at = excluded.updated_at
    where public.user_skin.skin is distinct from excluded.skin;
end;
$$;

create or replace function public.admin_skin_counts()
returns table (skin text, users bigint)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  if not public.is_admin() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  return query
    select s.skin, count(*)::bigint
      from public.user_skin s
      join auth.users u on u.id = s.user_id
     where not coalesce(u.is_anonymous, false)
     group by s.skin
    union all
    select 'unknown'::text, count(*)::bigint
      from auth.users u
     where not coalesce(u.is_anonymous, false)
       and not exists (select 1 from public.user_skin s where s.user_id = u.id);
end;
$$;

revoke all on function public.set_my_skin(text)    from public, anon, authenticated;
revoke all on function public.admin_skin_counts()  from public, anon, authenticated;
grant execute on function public.set_my_skin(text)   to authenticated;
grant execute on function public.admin_skin_counts() to authenticated;

comment on function public.set_my_skin(text) is
  'sql/062: writes the caller''s own theme choice. Non-guest accounts only.';
comment on function public.admin_skin_counts() is
  'sql/062: owner/administrator only (is_admin()). Aggregate counts per theme plus unknown. No ids.';

commit;
