-- ============================================================================
-- 060_contact_lookup_and_field_privacy.sql
--   FIND FRIENDS BY EMAIL / PHONE WITHOUT STORING PHONE NUMBERS,
--   AND THREE-LEVEL (Public / Friends / Only me) VISIBILITY FOR PROFILE FIELDS
--
-- STATUS: WRITTEN AND COMMITTED. **NOT APPLIED TO PRODUCTION.**
--         Applying it needs Robbie's explicit word.
--         1. Run PART 1 at the top of sql/060_verify.sql (read-only) FIRST: it
--            counts the numbers that will be hashed and the ones that will be
--            dropped.
--         2. Apply as ONE transaction, stopping at the first error:
--              psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f sql/060_contact_lookup_and_field_privacy.sql
--            (or paste the whole file into the SQL Editor, which also runs it as
--            one transaction). The file is wrapped in begin/commit and starts
--            with a pre-flight that RAISEs before anything is changed if Vault,
--            pgcrypto, the schemas or the functions it builds on are missing or
--            not usable by the role running it. A raise rolls everything back.
--         3. Run PART 2 of sql/060_verify.sql; every row should say PASS.
--
-- !!! THIS MIGRATION DESTROYS DATA ON PURPOSE !!!
--   Every readable phone number in public.profiles.phone is replaced by a keyed
--   hash and the readable copy is set to NULL. After this runs, nobody — not the
--   app, not an administrator, not the SQL editor — can read the number an
--   account typed, unless that account had "show phone to friends" switched on,
--   in which case an ENCRYPTED copy is kept for its friends (see C below).
--   There is no rollback that brings the numbers back. Take a backup first if
--   that matters; sql/060_verify.sql's PRE section counts what will be affected.
--
-- REQUIRES: sql/028 (is_blocked_between), sql/042 (my_relation_to,
--           get_profile_cards), pgcrypto in schema `extensions`, supabase_vault.
--           All present on production per sql/README.md and 000_baseline.sql.
--
-- DEPLOY ORDER: ship the app first (branch app/find-friends-contact). The app
--   probes for my_phone_status(); while it is missing the app shows no phone
--   field, no visibility chips, and contact search falls back to the old
--   find_user_by_contact / find_user_id_by_email. Old bundles still loaded in a
--   browser after this file is applied keep working: a phone they write is
--   hashed and nulled by the trigger in D, and their boolean visibility toggles
--   (profile_visibility) are simply no longer read by the server.
--
-- IDEMPOTENT: every step is create-if-not-exists / create-or-replace /
--   on-conflict-do-nothing / drop-then-create. Running it twice is safe: the
--   second run finds no readable phones, keeps the existing Vault keys (it never
--   regenerates a key — that would orphan every hash), and re-maps no
--   visibility a user has already set.
-- ============================================================================
--
-- DESIGN
-- ----------------------------------------------------------------------------
-- A. KEYS LIVE IN VAULT. Two secrets, created once, never rotated by this file:
--      capstone_phone_hmac_key   32 random bytes (hex) — keys the lookup hash
--      capstone_phone_share_key  32 random bytes (hex) — encrypts the copy a
--                                user chooses to show to friends
--    vault.decrypted_secrets is readable by postgres / service_role only, never
--    by anon or authenticated. Every function that needs a key is SECURITY
--    DEFINER, owned by postgres, and returns only a boolean, a hash comparison
--    or (to an accepted friend only) the shared number.
--
-- B. LOOKUP HASH. private.phone_hashes(user_id, phone_hash) where
--      phone_hash = HMAC-SHA256(E.164 number, capstone_phone_hmac_key)
--    Normalisation (private.normalize_phone): digits only; a leading '+' or
--    '00' means international as typed; 10 digits -> +1 (US default); 11 digits
--    starting 1 -> +1...; 12-15 digits -> '+' prepended; anything else is not a
--    phone number. One number belongs to at most one account (unique hash).
--    The raw number exists only inside the function call that hashes it.
--
-- C. SHOW TO FRIENDS (opt-in, phone level 'friends'). private.phone_shares
--    (user_id, phone_enc) where phone_enc = pgp_sym_encrypt(E.164,
--    capstone_phone_share_key). get_profile_cards() decrypts it for an
--    ACCEPTED FRIEND only (not self — the owner's own screen never shows the
--    number back — not a pending requester, not a stranger). Switching back to
--    'only_me' deletes the row in the same statement. The hash in B is kept
--    whatever the level, so search always works.
--
-- D. NO READABLE COPY ANYWHERE. Existing profiles.phone values are hashed into
--    B (and, where profile_visibility.phone was true, encrypted into C), then
--    set to NULL. A BEFORE INSERT/UPDATE trigger hashes and nulls any value an
--    old bundle still writes, and a CHECK (phone is null) makes the column
--    permanently empty. The column is kept (not dropped) only so old bundles'
--    select("*") and get_profile_cards' return type keep working.
--    auth.users.phone is not read, copied or changed.
--
-- E. CONTACT LOOKUP. find_people_by_contact(query) -> (id, display_name,
--    avatar_url), the same three columns name search returns. Exact match only:
--    lower(trim(email)) = profiles.email, or phone hash equality. Never returns
--    or echoes the email or phone. Signed-in real accounts only (no anon, no
--    guest). Never across a block in either direction. Rate limited per account
--    (15 per 10 minutes, 60 per 24 hours, counted in private.contact_lookups
--    which stores user id + time only, never the query). Over the limit it
--    raises 'rate_limited'. find_user_by_contact / find_user_id_by_email (still
--    used by Groups and Church "add member") now delegate to it, so they get
--    the same hash, limit and block rules.
--    Discoverability: profiles.discoverable_by_name governs NAME search only,
--    as its own label says ("email and phone always work"). Adding a phone
--    number is itself the opt-in for phone lookup.
--    Changing your number is limited to 10 per 24 hours (private.phone_changes)
--    so "phone already on another account" cannot be used as a lookup oracle.
--
-- F. THREE-LEVEL FIELD VISIBILITY. New column profiles.field_visibility jsonb:
--    { "<field>": "public" | "friends" | "only_me", "_default": ... }.
--    Fields: church (covers church_website), favorite_verse, bio and the 15
--    About / Work / Education / Interests fields. Phone is NOT in it (its level
--    is the existence of a C row) and a CHECK forbids a 'phone' key.
--    Missing key -> "_default" if set -> per-field default:
--      church, favorite_verse, bio : 'friends'  (what friends already see today)
--      the 15 About fields         : 'only_me'  (today's "private")
--    Enforcement is in get_profile_cards(), the only way to read another
--    account's profile (profiles SELECT is owner-only since sql/042):
--      public  -> any signed-in real account not blocked either way
--      friends -> accepted friends only (my_relation_to() = 'friend')
--      only_me -> nobody but the owner
--    Strangers now get a row (id, display_name, avatar_url + Public fields);
--    before this they got none. Email and join date stay friends-only.
--
-- G. MAPPING OF EXISTING VISIBILITY (Rev's decision, 2026-11-28):
--      profile_visibility.<field> = true  -> 'friends'
--      false / missing                    -> 'only_me'
--    Before this file "true" was enforced as friends-only, so 'friends' keeps
--    exactly today's exposure. Nothing becomes Public until its owner picks
--    Public. The constant is marked >>> TRUE_MAPS_TO <<< below.
--
-- ROLLBACK (functions only; the phone numbers cannot come back):
--   re-run sql/042 sections B and F for get_profile_cards / find_user_*;
--   drop trigger profiles_phone_never_stored on public.profiles;
--   alter table public.profiles drop constraint profiles_phone_is_null;
-- ============================================================================

begin;

-- ---------------------------------------------------------------- PRE-FLIGHT
-- Nothing above this block has changed anything, and nothing below it runs if
-- it raises: the whole file is one transaction.
do $$
declare
  missing text[] := '{}';
begin
  if to_regclass('public.profiles') is null then missing := array_append(missing, 'table public.profiles'::text); end if;
  if to_regclass('public.friend_requests') is null then missing := array_append(missing, 'table public.friend_requests'::text); end if;
  if to_regprocedure('public.is_blocked_between(uuid, uuid)') is null then missing := array_append(missing, 'is_blocked_between() (sql/028)'::text); end if;
  if to_regprocedure('public.my_relation_to(uuid)') is null then missing := array_append(missing, 'my_relation_to() (sql/042)'::text); end if;
  if to_regprocedure('public.get_profile_cards(uuid[])') is null then missing := array_append(missing, 'get_profile_cards() (sql/042)'::text); end if;
  if to_regprocedure('auth.uid()') is null or to_regprocedure('auth.jwt()') is null then missing := array_append(missing, 'auth.uid() / auth.jwt()'::text); end if;

  if not exists (select 1 from pg_namespace where nspname = 'extensions') then missing := array_append(missing, 'schema extensions'::text); end if;
  if not exists (select 1 from pg_extension where extname = 'pgcrypto') then missing := array_append(missing, 'extension pgcrypto'::text); end if;
  if to_regprocedure('extensions.hmac(bytea, bytea, text)') is null then missing := array_append(missing, 'extensions.hmac(bytea, bytea, text)'::text); end if;
  if to_regprocedure('extensions.gen_random_bytes(integer)') is null then missing := array_append(missing, 'extensions.gen_random_bytes(integer)'::text); end if;
  if to_regprocedure('extensions.pgp_sym_encrypt(text, text)') is null then missing := array_append(missing, 'extensions.pgp_sym_encrypt(text, text)'::text); end if;
  if to_regprocedure('extensions.pgp_sym_decrypt(bytea, text)') is null then missing := array_append(missing, 'extensions.pgp_sym_decrypt(bytea, text)'::text); end if;

  if not exists (select 1 from pg_namespace where nspname = 'vault') then missing := array_append(missing, 'schema vault'::text); end if;
  if to_regclass('vault.secrets') is null then missing := array_append(missing, 'vault.secrets'::text); end if;
  if to_regclass('vault.decrypted_secrets') is null then missing := array_append(missing, 'vault.decrypted_secrets'::text); end if;
  if to_regprocedure('vault.create_secret(text, text, text, uuid)') is null then missing := array_append(missing, 'vault.create_secret()'::text); end if;

  if cardinality(missing) > 0 then
    raise exception 'sql/060 pre-flight: missing % . Nothing has been changed.', array_to_string(missing, ', ');
  end if;

  -- Present is not enough: the role running this must be able to use them.
  if not has_database_privilege(current_database(), 'create') then
    raise exception 'sql/060 pre-flight: role % cannot create the private schema. Nothing has been changed.', current_user;
  end if;
  if not has_table_privilege('vault.decrypted_secrets', 'select')
     or not has_table_privilege('vault.secrets', 'select')
     or not has_function_privilege('vault.create_secret(text, text, text, uuid)', 'execute') then
    raise exception 'sql/060 pre-flight: role % cannot read or create Vault secrets. Nothing has been changed.', current_user;
  end if;
  if not has_function_privilege('extensions.hmac(bytea, bytea, text)', 'execute')
     or not has_function_privilege('extensions.pgp_sym_encrypt(text, text)', 'execute') then
    raise exception 'sql/060 pre-flight: role % cannot execute pgcrypto. Nothing has been changed.', current_user;
  end if;
  -- And that they actually work (the result is thrown away).
  begin
    perform extensions.hmac(convert_to('preflight', 'UTF8'), extensions.gen_random_bytes(32), 'sha256');
    perform extensions.pgp_sym_decrypt(extensions.pgp_sym_encrypt('preflight', 'k'), 'k');
    perform count(*) from vault.decrypted_secrets;
  exception when others then
    raise exception 'sql/060 pre-flight: pgcrypto or Vault failed a test call (%). Nothing has been changed.', sqlerrm;
  end;
end;
$$;

-- ---------------------------------------------------------------- A. private schema + keys
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

do $$
begin
  if not exists (select 1 from vault.secrets where name = 'capstone_phone_hmac_key') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'),
      'capstone_phone_hmac_key', 'sql/060: HMAC key for phone lookup hashes. Never rotate without re-hashing.');
  end if;
  if not exists (select 1 from vault.secrets where name = 'capstone_phone_share_key') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'),
      'capstone_phone_share_key', 'sql/060: encrypts phone numbers a user shows to friends.');
  end if;
end;
$$;

create or replace function private.vault_key(p_name text)
returns text
language sql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
  select decrypted_secret from vault.decrypted_secrets where name = p_name limit 1;
$$;

-- ---------------------------------------------------------------- tables
create table if not exists private.phone_hashes (
  user_id    uuid primary key references public.profiles(id) on delete cascade,
  phone_hash bytea not null unique,
  updated_at timestamptz not null default now()
);

create table if not exists private.phone_shares (
  user_id    uuid primary key references public.profiles(id) on delete cascade,
  phone_enc  bytea not null,
  updated_at timestamptz not null default now()
);

-- Rate-limit ledgers: who and when, never what was searched.
create table if not exists private.contact_lookups (
  user_id uuid not null references public.profiles(id) on delete cascade,
  at      timestamptz not null default now()
);
create index if not exists contact_lookups_user_at on private.contact_lookups (user_id, at);

create table if not exists private.phone_changes (
  user_id uuid not null references public.profiles(id) on delete cascade,
  at      timestamptz not null default now()
);
create index if not exists phone_changes_user_at on private.phone_changes (user_id, at);

alter table private.phone_hashes    enable row level security;
alter table private.phone_shares    enable row level security;
alter table private.contact_lookups enable row level security;
alter table private.phone_changes   enable row level security;
revoke all on all tables in schema private from public, anon, authenticated;

-- ---------------------------------------------------------------- helpers (private)
create or replace function private.normalize_phone(p_raw text)
returns text
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$
  with s as (
    select btrim(coalesce(p_raw, '')) as t,
           regexp_replace(coalesce(p_raw, ''), '\D', '', 'g') as d
  ), s2 as (
    select case
             when t like '+%' then d
             when d like '00%' and length(d) > 10 then substr(d, 3)
             else null
           end as intl,
           d
    from s
  )
  select case
    when length(d) > 15 or length(d) < 8 then null
    when intl is not null then case when length(intl) between 8 and 15 then '+' || intl end
    when length(d) = 10 and left(d, 1) between '2' and '9' then '+1' || d
    when length(d) = 11 and left(d, 1) = '1' then '+' || d
    when length(d) between 12 and 15 then '+' || d
    else null
  end
  from s2;
$$;

create or replace function private.phone_hmac(p_e164 text)
returns bytea
language sql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
  select extensions.hmac(convert_to(p_e164, 'UTF8'),
                         decode(private.vault_key('capstone_phone_hmac_key'), 'hex'),
                         'sha256');
$$;

create or replace function private.shared_phone_for(p_user uuid)
returns text
language sql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
  select extensions.pgp_sym_decrypt(s.phone_enc, private.vault_key('capstone_phone_share_key'))
  from private.phone_shares s
  where s.user_id = p_user;
$$;

-- Stores (or replaces) one account's number. p_share: true keep an encrypted
-- copy for friends, false delete any, null leave the share as it is only when
-- the number is unchanged (otherwise the old copy would be stale, so delete).
create or replace function private.store_phone(p_user uuid, p_e164 text, p_share boolean)
returns void
language plpgsql
volatile
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_hash bytea := private.phone_hmac(p_e164);
  v_same boolean;
begin
  if v_hash is null then
    raise exception 'phone_key_missing';
  end if;
  if exists (select 1 from private.phone_hashes where phone_hash = v_hash and user_id <> p_user) then
    raise exception 'phone_taken' using errcode = '23505';
  end if;
  select (phone_hash = v_hash) into v_same from private.phone_hashes where user_id = p_user;
  insert into private.phone_hashes (user_id, phone_hash) values (p_user, v_hash)
  on conflict (user_id) do update set phone_hash = excluded.phone_hash, updated_at = now();

  if p_share then
    insert into private.phone_shares (user_id, phone_enc)
    values (p_user, extensions.pgp_sym_encrypt(p_e164, private.vault_key('capstone_phone_share_key')))
    on conflict (user_id) do update set phone_enc = excluded.phone_enc, updated_at = now();
  elsif p_share is false or not coalesce(v_same, false) then
    delete from private.phone_shares where user_id = p_user;
  end if;
end;
$$;

create or replace function private.is_real_account()
returns boolean
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select auth.uid() is not null
     and coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false;
$$;

-- True and records one lookup if the caller is under the limit.
create or replace function private.take_lookup_token(p_user uuid)
returns boolean
language plpgsql
volatile
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('contact_lookup:' || p_user::text, 0));
  delete from private.contact_lookups where user_id = p_user and at < now() - interval '24 hours';
  if (select count(*) from private.contact_lookups where user_id = p_user and at > now() - interval '10 minutes') >= 15
     or (select count(*) from private.contact_lookups where user_id = p_user) >= 60 then
    return false;
  end if;
  insert into private.contact_lookups (user_id) values (p_user);
  return true;
end;
$$;

create or replace function private.take_phone_change_token(p_user uuid)
returns boolean
language plpgsql
volatile
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('phone_change:' || p_user::text, 0));
  delete from private.phone_changes where user_id = p_user and at < now() - interval '24 hours';
  if (select count(*) from private.phone_changes where user_id = p_user) >= 10 then
    return false;
  end if;
  insert into private.phone_changes (user_id) values (p_user);
  return true;
end;
$$;

-- Field list and per-field defaults: the one copy. Keep in step with
-- PROFILE_VISIBILITY_KEYS in src/lib/profilePrivacy.ts.
create or replace function private.profile_field_defaults()
returns table (key text, dflt text)
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$
  values
    ('church', 'friends'), ('favorite_verse', 'friends'), ('bio', 'friends'),
    ('location', 'only_me'), ('birthday', 'only_me'), ('relationship_status', 'only_me'),
    ('hobbies', 'only_me'), ('work_experience', 'only_me'), ('education', 'only_me'),
    ('favorite_band', 'only_me'), ('favorite_song', 'only_me'), ('favorite_tv_shows', 'only_me'),
    ('favorite_movies', 'only_me'), ('favorite_team_football', 'only_me'),
    ('favorite_team_basketball', 'only_me'), ('favorite_team_baseball', 'only_me'),
    ('favorite_team_hockey', 'only_me'), ('favorite_team_soccer', 'only_me');
$$;

-- {"field": true, ...} for every field this viewer may see.
create or replace function private.visible_profile_keys(p_fv jsonb, p_is_self boolean, p_is_friend boolean)
returns jsonb
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$
  select coalesce(jsonb_object_agg(d.key, true), '{}'::jsonb)
  from private.profile_field_defaults() d
  where p_is_self
     or coalesce(p_fv ->> d.key, p_fv ->> '_default', d.dflt) = 'public'
     or (p_is_friend and coalesce(p_fv ->> d.key, p_fv ->> '_default', d.dflt) = 'friends');
$$;

revoke all on all functions in schema private from public, anon, authenticated;

-- ---------------------------------------------------------------- D. backfill phones, then null them
insert into private.phone_hashes (user_id, phone_hash)
select p.id, private.phone_hmac(private.normalize_phone(p.phone))
from public.profiles p
where p.phone is not null
  and private.normalize_phone(p.phone) is not null
on conflict do nothing;

insert into private.phone_shares (user_id, phone_enc)
select p.id, extensions.pgp_sym_encrypt(private.normalize_phone(p.phone), private.vault_key('capstone_phone_share_key'))
from public.profiles p
join private.phone_hashes h on h.user_id = p.id
where p.phone is not null
  and private.normalize_phone(p.phone) is not null
  and p.profile_visibility -> 'phone' = 'true'::jsonb
on conflict do nothing;

-- The readable copies. Numbers that could not be normalised (fewer than 8 or
-- more than 15 digits) are dropped too: they could never be matched anyway.
update public.profiles set phone = null where phone is not null;

drop index if exists public.profiles_phone_unique;

create or replace function private.profiles_phone_to_hash()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_e164 text;
begin
  if new.phone is not null then
    v_e164 := private.normalize_phone(new.phone);
    new.phone := null;
    if v_e164 is not null then
      perform private.store_phone(new.id, v_e164, null);
    end if;
  end if;
  return new;
end;
$$;
revoke all on function private.profiles_phone_to_hash() from public, anon, authenticated;

drop trigger if exists profiles_phone_never_stored on public.profiles;
create trigger profiles_phone_never_stored
  before insert or update of phone on public.profiles
  for each row execute function private.profiles_phone_to_hash();

alter table public.profiles drop constraint if exists profiles_phone_is_null;
alter table public.profiles add constraint profiles_phone_is_null check (phone is null);

-- ---------------------------------------------------------------- F/G. field visibility
alter table public.profiles add column if not exists field_visibility jsonb not null default '{}'::jsonb;

alter table public.profiles drop constraint if exists profiles_field_visibility_valid;
alter table public.profiles add constraint profiles_field_visibility_valid check (
  jsonb_typeof(field_visibility) = 'object'
  and not (field_visibility ? 'phone')
  and not jsonb_path_exists(field_visibility, '$.* ? (@ != "public" && @ != "friends" && @ != "only_me")')
);

-- Only accounts that have never set a three-level value are mapped, so a
-- second run never overwrites a choice made in the new UI.
update public.profiles p
set field_visibility = m.fv
from (
  select p2.id,
         coalesce(jsonb_object_agg(d.key,
                    case when p2.profile_visibility -> d.key = 'true'::jsonb
                         then 'friends'  -- >>> TRUE_MAPS_TO <<< (Rev, 2026-11-28: keeps today's exposure)
                         else 'only_me' end)
                  filter (where p2.profile_visibility ? d.key), '{}'::jsonb) as fv
  from public.profiles p2
  cross join private.profile_field_defaults() d
  where p2.field_visibility = '{}'::jsonb
    and p2.profile_visibility is not null
    and p2.profile_visibility <> '{}'::jsonb
  group by p2.id
) m
where p.id = m.id and p.field_visibility = '{}'::jsonb;

-- ---------------------------------------------------------------- public API
create or replace function public.find_people_by_contact(p_query text)
returns table (id uuid, display_name text, avatar_url text)
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_q text := btrim(coalesce(p_query, ''));
  v_email text;
  v_e164 text;
  v_hash bytea;
begin
  if not private.is_real_account() or length(v_q) = 0 or length(v_q) > 320 then
    return;
  end if;

  if position('@' in v_q) > 0 then
    v_email := lower(v_q);
    if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
      return;
    end if;
  else
    v_e164 := private.normalize_phone(v_q);
    if v_e164 is null then
      return;
    end if;
  end if;

  if not private.take_lookup_token(v_uid) then
    raise exception 'rate_limited' using hint = 'Too many contact searches. Try again later.';
  end if;

  if v_email is not null then
    return query
      select p.id, p.display_name, p.avatar_url
      from public.profiles p
      where lower(p.email) = v_email
        and not public.is_blocked_between(v_uid, p.id)
      limit 1;
  else
    v_hash := private.phone_hmac(v_e164);
    return query
      select p.id, p.display_name, p.avatar_url
      from private.phone_hashes h
      join public.profiles p on p.id = h.user_id
      where h.phone_hash = v_hash
        and not public.is_blocked_between(v_uid, p.id)
      limit 1;
  end if;
end;
$$;

comment on function public.find_people_by_contact(text) is
  'Exact email or phone (keyed hash) lookup. Returns id, display_name, avatar_url only; never the email or phone. Real accounts only, never across a block, rate limited. See sql/060.';

-- Same signatures as before (Groups / Church "add member" call these).
create or replace function public.find_user_by_contact(query text)
returns uuid
language sql
volatile
security definer
set search_path = public, pg_temp
as $$
  select f.id from public.find_people_by_contact(query) f limit 1;
$$;

create or replace function public.find_user_id_by_email(lookup_email text)
returns uuid
language sql
volatile
security definer
set search_path = public, pg_temp
as $$
  select f.id from public.find_people_by_contact(lookup_email) f
  where position('@' in coalesce(lookup_email, '')) > 0
  limit 1;
$$;

create or replace function public.set_my_phone(p_phone text, p_level text default 'only_me')
returns void
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_e164 text := private.normalize_phone(p_phone);
begin
  if not private.is_real_account() then
    raise exception 'not_signed_in';
  end if;
  if p_level not in ('only_me', 'friends') then
    raise exception 'invalid_level';
  end if;
  if v_e164 is null then
    raise exception 'invalid_phone' using errcode = '22023';
  end if;
  if not private.take_phone_change_token(auth.uid()) then
    raise exception 'rate_limited';
  end if;
  perform private.store_phone(auth.uid(), v_e164, p_level = 'friends');
end;
$$;

-- 'only_me' deletes the encrypted copy immediately. 'friends' needs the number
-- again (only its hash is kept), so it is done through set_my_phone instead.
create or replace function public.set_my_phone_level(p_level text)
returns void
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
begin
  if not private.is_real_account() then
    raise exception 'not_signed_in';
  end if;
  if p_level = 'only_me' then
    delete from private.phone_shares where user_id = auth.uid();
  elsif p_level = 'friends' then
    if not exists (select 1 from private.phone_shares where user_id = auth.uid()) then
      raise exception 'needs_number';
    end if;
  else
    raise exception 'invalid_level';
  end if;
end;
$$;

create or replace function public.clear_my_phone()
returns void
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
begin
  if not private.is_real_account() then
    raise exception 'not_signed_in';
  end if;
  delete from private.phone_shares where user_id = auth.uid();
  delete from private.phone_hashes where user_id = auth.uid();
end;
$$;

create or replace function public.my_phone_status()
returns table (has_phone boolean, level text)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (select 1 from private.phone_hashes where user_id = auth.uid()),
         case when exists (select 1 from private.phone_shares where user_id = auth.uid())
              then 'friends' else 'only_me' end
  where auth.uid() is not null;
$$;

create or replace function public.set_profile_field_visibility(p_key text, p_level text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_fv jsonb;
begin
  if not private.is_real_account() then
    raise exception 'not_signed_in';
  end if;
  if p_level not in ('public', 'friends', 'only_me') then
    raise exception 'invalid_level';
  end if;
  if p_key <> '_default' and not exists (select 1 from private.profile_field_defaults() d where d.key = p_key) then
    raise exception 'invalid_key';
  end if;
  update public.profiles
     set field_visibility = field_visibility || jsonb_build_object(p_key, p_level)
   where id = auth.uid()
  returning field_visibility into v_fv;
  return v_fv;
end;
$$;

create or replace function public.set_all_profile_field_visibility(p_level text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_fv jsonb;
begin
  if not private.is_real_account() then
    raise exception 'not_signed_in';
  end if;
  if p_level not in ('public', 'friends', 'only_me') then
    raise exception 'invalid_level';
  end if;
  update public.profiles
     set field_visibility = (select jsonb_object_agg(d.key, p_level) from private.profile_field_defaults() d)
                            || jsonb_build_object('_default', p_level)
   where id = auth.uid()
  returning field_visibility into v_fv;
  return v_fv;
end;
$$;

-- get_profile_cards: same signature and column order as sql/042. Changes:
--   * strangers (signed-in real accounts, not blocked) get a row with Public fields
--   * every field obeys field_visibility (F) instead of profile_visibility
--   * phone = the encrypted share, decrypted for accepted friends only
--   * profile_visibility now returns {"field": true} for exactly the fields this
--     viewer may see, so old bundles' rendering checks keep working
create or replace function public.get_profile_cards(p_ids uuid[])
returns table (
  id uuid,
  email text,
  created_at timestamptz,
  phone text,
  display_name text,
  avatar_url text,
  church text,
  favorite_verse text,
  bio text,
  chapter_read_reset text,
  location text,
  birthday date,
  relationship_status text,
  hobbies text,
  work_experience text,
  education text,
  favorite_band text,
  favorite_song text,
  favorite_tv_shows text,
  favorite_movies text,
  favorite_team_football text,
  favorite_team_basketball text,
  favorite_team_baseball text,
  favorite_team_hockey text,
  favorite_team_soccer text,
  profile_visibility jsonb,
  discoverable_by_name boolean,
  church_website text
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with viewer as (
    select auth.uid() as uid, private.is_real_account() as real_account
  ), r as (
    select p.*, public.my_relation_to(p.id) as rel
    from public.profiles p, viewer
    where p.id = any (p_ids)
      and viewer.uid is not null
      and not public.is_blocked_between(viewer.uid, p.id)
  ), v as (
    select r.*,
           (r.rel = 'self') as is_self,
           (r.rel = 'friend') as is_friend,
           (r.rel in ('self', 'friend')) as is_close,
           private.visible_profile_keys(r.field_visibility, r.rel = 'self', r.rel = 'friend') as vk
    from r, viewer
    where r.rel in ('self', 'friend', 'pending') or viewer.real_account
  )
  select
    v.id,
    case when v.is_close then v.email end,
    case when v.is_close then v.created_at end,
    case when v.is_friend then private.shared_phone_for(v.id) end,
    v.display_name,
    v.avatar_url,
    case when v.vk ? 'church' then v.church end,
    case when v.vk ? 'favorite_verse' then v.favorite_verse end,
    case when v.vk ? 'bio' then v.bio end,
    case when v.is_self then v.chapter_read_reset end,
    case when v.vk ? 'location' then v.location end,
    case when v.vk ? 'birthday' then v.birthday end,
    case when v.vk ? 'relationship_status' then v.relationship_status end,
    case when v.vk ? 'hobbies' then v.hobbies end,
    case when v.vk ? 'work_experience' then v.work_experience end,
    case when v.vk ? 'education' then v.education end,
    case when v.vk ? 'favorite_band' then v.favorite_band end,
    case when v.vk ? 'favorite_song' then v.favorite_song end,
    case when v.vk ? 'favorite_tv_shows' then v.favorite_tv_shows end,
    case when v.vk ? 'favorite_movies' then v.favorite_movies end,
    case when v.vk ? 'favorite_team_football' then v.favorite_team_football end,
    case when v.vk ? 'favorite_team_basketball' then v.favorite_team_basketball end,
    case when v.vk ? 'favorite_team_baseball' then v.favorite_team_baseball end,
    case when v.vk ? 'favorite_team_hockey' then v.favorite_team_hockey end,
    case when v.vk ? 'favorite_team_soccer' then v.favorite_team_soccer end,
    v.vk,
    case when v.is_self then v.discoverable_by_name end,
    case when v.vk ? 'church' then v.church_website end
  from v;
$$;

comment on function public.get_profile_cards(uuid[]) is
  'The only way to read someone else''s profile. Per field: public = any signed-in account not blocked; friends = accepted friends; only_me = owner. Phone: decrypted share, accepted friends only. See sql/060.';

revoke all on function public.find_people_by_contact(text)              from public, anon;
revoke all on function public.find_user_by_contact(text)                from public, anon;
revoke all on function public.find_user_id_by_email(text)               from public, anon;
revoke all on function public.set_my_phone(text, text)                  from public, anon;
revoke all on function public.set_my_phone_level(text)                  from public, anon;
revoke all on function public.clear_my_phone()                          from public, anon;
revoke all on function public.my_phone_status()                         from public, anon;
revoke all on function public.set_profile_field_visibility(text, text)  from public, anon;
revoke all on function public.set_all_profile_field_visibility(text)    from public, anon;
revoke all on function public.get_profile_cards(uuid[])                 from public, anon;

grant execute on function public.find_people_by_contact(text)             to authenticated;
grant execute on function public.find_user_by_contact(text)               to authenticated;
grant execute on function public.find_user_id_by_email(text)              to authenticated;
grant execute on function public.set_my_phone(text, text)                 to authenticated;
grant execute on function public.set_my_phone_level(text)                 to authenticated;
grant execute on function public.clear_my_phone()                         to authenticated;
grant execute on function public.my_phone_status()                        to authenticated;
grant execute on function public.set_profile_field_visibility(text, text) to authenticated;
grant execute on function public.set_all_profile_field_visibility(text)   to authenticated;
grant execute on function public.get_profile_cards(uuid[])                to authenticated;

commit;
