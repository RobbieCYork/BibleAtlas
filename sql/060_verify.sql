-- ============================================================================
-- 060_verify.sql — READ-ONLY checks for sql/060_contact_lookup_and_field_privacy.sql
--
-- Nothing here writes. Every query returns counts, booleans or names — never a
-- phone number, an email, a hash or a key.
--
--   psql "$SUPABASE_DB_URL" -f sql/060_verify.sql
--
-- RUN PART 1 FIRST, BEFORE APPLYING 060. It is the pre-count: how many phone
-- numbers are stored, how many 060 will keep (as a hash) and how many it will
-- DROP because they are not 8-15 digits.
-- PART 2 runs AFTER applying; every row should say PASS. Before 060 it errors
-- (schema private does not exist) — that is expected.
-- ============================================================================

-- ---------------------------------------------------------------- PART 1 (before)
-- How many readable phone numbers exist, how many 060 can normalise (and so keep
-- as a hash), how many it will DROP, and how many will get an encrypted friends
-- copy. Same normalisation rule as private.normalize_phone().
with d as (
  select id,
         btrim(phone) like '+%' as plus,
         regexp_replace(phone, '\D', '', 'g') as digits,
         profile_visibility -> 'phone' = 'true'::jsonb as shown_to_friends
  from public.profiles
  where phone is not null
), n as (
  select *,
         case
           when length(digits) > 15 or length(digits) < 8 then false
           when plus then length(digits) between 8 and 15
           when length(digits) = 10 and left(digits, 1) between '2' and '9' then true
           when length(digits) = 11 and left(digits, 1) = '1' then true
           when length(digits) between 12 and 15 then true
           else false
         end as normalisable
  from d
)
select 'PART 1' as part,
       count(*)                                             as readable_phones_now,
       count(*) filter (where normalisable)                 as will_be_hashed,
       count(*) filter (where not normalisable)             as will_be_dropped_unmatchable,
       count(*) filter (where normalisable and shown_to_friends) as will_get_encrypted_friends_copy
from n;

-- Visibility mapping preview (per field: true -> friends, else only_me).
select 'PART 1' as part, k.key,
       count(*) filter (where p.profile_visibility -> k.key = 'true'::jsonb)  as will_be_friends,
       count(*) filter (where p.profile_visibility -> k.key = 'false'::jsonb) as will_be_only_me
from public.profiles p
cross join unnest(array['location','birthday','relationship_status','hobbies','work_experience','education',
  'favorite_band','favorite_song','favorite_tv_shows','favorite_movies','favorite_team_football',
  'favorite_team_basketball','favorite_team_baseball','favorite_team_hockey','favorite_team_soccer']) as k(key)
group by k.key
order by k.key;

-- ---------------------------------------------------------------- PART 2 (after)
select check_name, case when ok then 'PASS' else 'FAIL' end as result
from (
  select 'no readable phone left in profiles.phone' as check_name,
         (select count(*) from public.profiles where phone is not null) = 0 as ok
  union all
  select 'CHECK (phone is null) is in place and validated',
         exists (select 1 from pg_constraint where conname = 'profiles_phone_is_null'
                   and conrelid = 'public.profiles'::regclass and convalidated)
  union all
  select 'trigger profiles_phone_never_stored is enabled',
         exists (select 1 from pg_trigger where tgname = 'profiles_phone_never_stored'
                   and tgrelid = 'public.profiles'::regclass and tgenabled <> 'D')
  union all
  select 'old raw-phone unique index is gone',
         to_regclass('public.profiles_phone_unique') is null
  union all
  select 'Vault holds both keys, once each',
         (select count(*) from vault.secrets where name in ('capstone_phone_hmac_key', 'capstone_phone_share_key')) = 2
  union all
  select 'HMAC key is 32 bytes',
         (select length(decode(decrypted_secret, 'hex')) from vault.decrypted_secrets
           where name = 'capstone_phone_hmac_key') = 32
  union all
  select 'anon cannot use schema private',
         not has_schema_privilege('anon', 'private', 'usage')
  union all
  select 'authenticated cannot use schema private',
         not has_schema_privilege('authenticated', 'private', 'usage')
  union all
  select 'authenticated cannot read private.phone_hashes',
         not has_table_privilege('authenticated', 'private.phone_hashes', 'select')
  union all
  select 'authenticated cannot read private.phone_shares',
         not has_table_privilege('authenticated', 'private.phone_shares', 'select')
  union all
  select 'anon / authenticated cannot read vault.decrypted_secrets',
         not has_table_privilege('anon', 'vault.decrypted_secrets', 'select')
     and not has_table_privilege('authenticated', 'vault.decrypted_secrets', 'select')
  union all
  select 'every hash belongs to a profile, one per number',
         (select count(*) from private.phone_hashes h left join public.profiles p on p.id = h.user_id where p.id is null) = 0
     and (select count(*) from private.phone_hashes) = (select count(distinct phone_hash) from private.phone_hashes)
  union all
  select 'every encrypted share has a hash',
         (select count(*) from private.phone_shares s left join private.phone_hashes h using (user_id) where h.user_id is null) = 0
  union all
  select 'field_visibility column + CHECK exist',
         exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'profiles'
                   and column_name = 'field_visibility')
     and exists (select 1 from pg_constraint where conname = 'profiles_field_visibility_valid' and convalidated)
  union all
  select 'no field_visibility value outside public / friends / only_me, and no phone key',
         (select count(*) from public.profiles
           where field_visibility ? 'phone'
              or jsonb_path_exists(field_visibility, '$.* ? (@ != "public" && @ != "friends" && @ != "only_me")')) = 0
  union all
  select 'mapping applied: every true got a three-level value',
         (select count(*) from public.profiles p
            cross join unnest(array['location','birthday','relationship_status','hobbies','work_experience','education',
              'favorite_band','favorite_song','favorite_tv_shows','favorite_movies','favorite_team_football',
              'favorite_team_basketball','favorite_team_baseball','favorite_team_hockey','favorite_team_soccer']) k(key)
           where p.profile_visibility -> k.key = 'true'::jsonb
             and coalesce(p.field_visibility ->> k.key, '') not in ('public', 'friends', 'only_me')) = 0
  union all
  select 'new functions: no EXECUTE for anon or PUBLIC, yes for authenticated',
         (select bool_and(not has_function_privilege('anon', f, 'execute')
                          and has_function_privilege('authenticated', f, 'execute'))
            from unnest(array[
              'public.find_people_by_contact(text)', 'public.find_user_by_contact(text)', 'public.find_user_id_by_email(text)',
              'public.set_my_phone(text, text)', 'public.set_my_phone_level(text)', 'public.clear_my_phone()',
              'public.my_phone_status()', 'public.set_profile_field_visibility(text, text)',
              'public.set_all_profile_field_visibility(text)', 'public.get_profile_cards(uuid[])']::regprocedure[]) f)
     and (select bool_and(not (coalesce(p.proacl::text, '') ~ '(^|[{,])=X'))
            from pg_proc p
           where p.oid = any (array['public.find_people_by_contact(text)', 'public.set_my_phone(text, text)',
                                    'public.get_profile_cards(uuid[])']::regprocedure[]))
  union all
  select 'every SECURITY DEFINER function 060 made pins search_path',
         (select bool_and(exists (select 1 from unnest(p.proconfig) c where c like 'search_path=%'))
            from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where p.prosecdef and (n.nspname = 'private'
              or p.proname in ('find_people_by_contact','find_user_by_contact','find_user_id_by_email','set_my_phone',
                               'set_my_phone_level','clear_my_phone','my_phone_status','set_profile_field_visibility',
                               'set_all_profile_field_visibility','get_profile_cards')))
  union all
  select 'no private function is executable by anon / authenticated',
         (select coalesce(bool_and(not has_function_privilege('anon', p.oid, 'execute')
                                   and not has_function_privilege('authenticated', p.oid, 'execute')), true)
            from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'private')
) checks;

-- Counts only (informational).
select 'PART 2' as part,
       (select count(*) from private.phone_hashes) as phone_hashes,
       (select count(*) from private.phone_shares) as encrypted_friend_copies,
       (select count(*) from public.profiles where field_visibility <> '{}'::jsonb) as profiles_with_field_visibility;
