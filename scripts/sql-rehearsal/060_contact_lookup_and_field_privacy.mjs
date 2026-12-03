/**
 * Rehearses sql/060_contact_lookup_and_field_privacy.sql in PGlite (Postgres in WASM) with pgcrypto, on a stub of
 * the production profile schema: auth.uid()/auth.jwt(), a stub Vault (vault.secrets + vault.decrypted_secrets +
 * vault.create_secret — the real one encrypts at rest; the stub does not, which changes nothing this file tests),
 * profiles with the 2026-09-11 baseline columns, friend_requests, user_blocks, is_blocked_between and
 * my_relation_to (sql/028 / sql/042 bodies), and Supabase's default "grant everything to anon, authenticated".
 *
 *   PGLITE=/path/to/@electric-sql/pglite/dist/index.js node scripts/sql-rehearsal/060_contact_lookup_and_field_privacy.mjs
 *
 * PGlite is not a dependency of this repo; point PGLITE at an install (>= 0.5, which ships contrib/pgcrypto).
 * Exit 0 = every check passed. Cannot prove: Supabase's real Vault, PostgREST, or production's actual rows.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const base = process.env.PGLITE ?? "@electric-sql/pglite";
const { PGlite } = await import(base);
const { pgcrypto } = await import(base.replace(/index\.js$/, "contrib/pgcrypto.js"));
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const file = process.argv[2] ?? path.join(REPO, "sql/060_contact_lookup_and_field_privacy.sql");
const db = new PGlite({ extensions: { pgcrypto } });
let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; console.log("PASS", msg); } else { fail++; console.log("FAIL", msg); } };
const rows = async (sql, p) => (await db.query(sql, p)).rows;

const A = "00000000-0000-0000-0000-00000000000a"; // has phone 3609471220, visibility.phone true -> shared
const F = "00000000-0000-0000-0000-00000000000f"; // A's accepted friend
const S = "00000000-0000-0000-0000-000000000005"; // stranger
const B = "00000000-0000-0000-0000-00000000000b"; // has phone, private; blocks S
const P = "00000000-0000-0000-0000-000000000009"; // pending request to A
const G = "00000000-0000-0000-0000-000000000006"; // guest
const X = "00000000-0000-0000-0000-000000000007"; // unnormalisable phone "12345"

const extra = ["location", "birthday", "relationship_status", "hobbies", "work_experience", "education", "favorite_band",
  "favorite_song", "favorite_tv_shows", "favorite_movies", "favorite_team_football", "favorite_team_basketball",
  "favorite_team_baseball", "favorite_team_hockey", "favorite_team_soccer"];

await db.exec(`
  create role anon nologin; create role authenticated nologin;
  create schema auth; create schema extensions;
  create extension pgcrypto schema extensions;
  create table auth.users (id uuid primary key);
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  create function auth.jwt() returns jsonb language sql stable as
    $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
  grant usage on schema auth to anon, authenticated;
  grant execute on all functions in schema auth to anon, authenticated;
  grant usage on schema public to anon, authenticated;
  alter default privileges in schema public grant all on tables to anon, authenticated;
  alter default privileges in schema public grant all on functions to anon, authenticated;

  create schema vault;
  create table vault.secrets (id uuid primary key default gen_random_uuid(), name text unique, secret text, description text);
  create view vault.decrypted_secrets as select id, name, secret as decrypted_secret from vault.secrets;
  create function vault.create_secret(new_secret text, new_name text default null, new_description text default '', new_key_id uuid default null)
    returns uuid language sql as $$ insert into vault.secrets (name, secret, description) values (new_name, new_secret, new_description) returning id $$;

  insert into auth.users values ('${A}'),('${F}'),('${S}'),('${B}'),('${P}'),('${G}'),('${X}');
  create table public.profiles (
    id uuid primary key references auth.users(id) on delete cascade, email text, created_at timestamptz default now() not null,
    phone text, display_name text, avatar_url text, church text, favorite_verse text, bio text,
    chapter_read_reset text default 'never' not null,
    ${extra.map((k) => `${k} ${k === "birthday" ? "date" : "text"}`).join(", ")},
    profile_visibility jsonb default '{}'::jsonb not null, discoverable_by_name boolean default false not null, church_website text);
  create unique index profiles_phone_unique on public.profiles (phone) where phone is not null;
  create table friend_requests (id uuid primary key default gen_random_uuid(), sender_id uuid, receiver_id uuid, status text,
    created_at timestamptz default now(), responded_at timestamptz);
  create table user_blocks (blocker_id uuid, blocked_id uuid, primary key (blocker_id, blocked_id));

  create function public.is_blocked_between(p_a uuid, p_b uuid) returns boolean language sql stable security definer
    set search_path to 'public', 'pg_temp' as $$
    select case when p_a is null or p_b is null or p_a = p_b then false else exists (
      select 1 from user_blocks b where (b.blocker_id = p_a and b.blocked_id = p_b) or (b.blocker_id = p_b and b.blocked_id = p_a)) end; $$;
`);
// my_relation_to and the OLD get_profile_cards / find_user_* exactly as sql/042 has them.
const sql042 = readFileSync(path.join(REPO, "sql/042_profiles_privacy.sql"), "utf8");
const grab = (name) => {
  const start = sql042.indexOf(`create or replace function public.${name}`);
  const end = sql042.indexOf("$$;", sql042.indexOf("as $$", start)) + 3;
  return sql042.slice(start, end);
};
for (const fn of ["my_relation_to", "get_profile_cards", "find_user_id_by_email", "find_user_by_contact"]) await db.exec(grab(fn));

await db.exec(`
  insert into profiles (id, email, phone, display_name, church, favorite_verse, bio, location, hobbies, relationship_status, profile_visibility)
  values
   ('${A}', 'alice@example.com', '3609471220', 'Alice', 'Grace Church', 'John 3:16', 'Hi', 'Boise', 'Hiking', 'Married',
      '{"phone": true, "location": true, "hobbies": false}'),
   ('${F}', 'fred@example.com', null, 'Fred', null, null, null, null, null, null, '{}'),
   ('${S}', 'sam@example.com', null, 'Sam', null, null, null, null, null, null, '{}'),
   ('${B}', 'Bob@Example.com', '12085550100', 'Bob', null, null, null, null, null, null, '{"phone": false}'),
   ('${P}', 'pat@example.com', null, 'Pat', null, null, null, null, null, null, '{}'),
   ('${G}', null, null, null, null, null, null, null, null, null, '{}'),
   ('${X}', 'x@example.com', '12345', 'Xena', null, null, null, null, null, null, '{}');
  insert into friend_requests (sender_id, receiver_id, status, responded_at) values ('${A}','${F}','accepted',now());
  insert into friend_requests (sender_id, receiver_id, status) values ('${P}','${A}','pending');
  insert into user_blocks values ('${B}','${S}');
`);

async function as(uid, anonymous, sql) {
  await db.exec("begin");
  try {
    if (uid === null) {
      await db.exec(`set local role anon; select set_config('request.jwt.claim.sub', '', true); select set_config('request.jwt.claims', '', true);`);
    } else {
      await db.exec(`set local role authenticated; select set_config('request.jwt.claim.sub', '${uid}', true);
        select set_config('request.jwt.claims', '${JSON.stringify({ sub: uid, is_anonymous: anonymous })}', true);`);
    }
    const r = await db.query(sql);
    await db.exec("commit");
    return { ok: true, rows: r.rows, fields: r.fields.map((f) => f.name) };
  } catch (e) {
    await db.exec("rollback");
    return { ok: false, code: e.code, message: e.message };
  }
}

// ---- PRE-FLIGHT: a database without Vault is refused before anything changes ------------------------------------
{
  const bare = new PGlite({ extensions: { pgcrypto } });
  await bare.exec(`create role anon nologin; create role authenticated nologin; create schema auth; create schema extensions;
    create extension pgcrypto schema extensions;
    create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
    create function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
    create table public.profiles (id uuid primary key, phone text, profile_visibility jsonb default '{}');
    create table public.friend_requests (id uuid primary key, sender_id uuid, receiver_id uuid, status text);
    insert into public.profiles values ('${A}', '3609471220', '{}');
    create function public.is_blocked_between(a uuid, b uuid) returns boolean language sql as $$ select false $$;
    create function public.get_profile_cards(p_ids uuid[]) returns setof uuid language sql as $$ select null::uuid $$;`);
  await bare.exec(grab("my_relation_to"));
  let msg = "";
  try { await bare.exec(readFileSync(file, "utf8")); } catch (e) { msg = e.message; await bare.exec("rollback"); }
  ok(/pre-flight: missing .*schema vault/.test(msg), `no Vault: pre-flight refuses (${msg.slice(0, 90)})`);
  const after = await bare.query(`select (select phone from public.profiles) phone, to_regnamespace('private') is null no_private`);
  ok(after.rows[0].phone === "3609471220" && after.rows[0].no_private, "...and nothing changed: the number and the schema are as before");
  await bare.close();
}

// ---- APPLY twice -----------------------------------------------------------------------------------------------
const sql = readFileSync(file, "utf8");
await db.exec(sql);
const key1 = (await rows(`select secret from vault.secrets where name = 'capstone_phone_hmac_key'`))[0].secret;
const hashA1 = (await rows(`select encode(phone_hash, 'hex') h from private.phone_hashes where user_id = '${A}'`))[0].h;
await db.exec(sql);
const key2 = (await rows(`select secret from vault.secrets where name = 'capstone_phone_hmac_key'`))[0].secret;
const hashA2 = (await rows(`select encode(phone_hash, 'hex') h from private.phone_hashes where user_id = '${A}'`))[0].h;
ok(key1 === key2 && key1.length === 64, "applies twice; the HMAC key is created once and never regenerated");
ok(hashA1 === hashA2, "second run leaves existing hashes unchanged");
ok((await rows(`select count(*)::int n from vault.secrets`))[0].n === 2, "exactly two Vault secrets");

// ---- no readable phone anywhere --------------------------------------------------------------------------------
ok((await rows(`select count(*)::int n from profiles where phone is not null`))[0].n === 0, "profiles.phone is NULL for every row");
ok((await rows(`select count(*)::int n from private.phone_hashes`))[0].n === 2, "two normalisable numbers hashed (A, B); '12345' dropped");
ok((await rows(`select count(*)::int n from private.phone_shares`))[0].n === 1, "only A (visibility.phone = true) has an encrypted share");
const enc = (await rows(`select encode(phone_enc, 'escape') e from private.phone_shares`))[0].e;
ok(!enc.includes("3609471220"), "the share is not stored readable");
ok((await rows(`select count(*)::int n from pg_indexes where indexname = 'profiles_phone_unique'`))[0].n === 0, "raw phone unique index dropped");

// ---- privileges ------------------------------------------------------------------------------------------------
let r = await as(F, false, `select * from private.phone_hashes`);
ok(!r.ok, `authenticated cannot read private.phone_hashes -> ${r.code}`);
r = await as(F, false, `select * from vault.decrypted_secrets`);
ok(!r.ok, `authenticated cannot read vault.decrypted_secrets -> ${r.code}`);
r = await as(F, false, `select private.phone_hmac('+13609471220')`);
ok(!r.ok, `authenticated cannot call private.phone_hmac -> ${r.code}`);
r = await as(null, false, `select * from find_people_by_contact('alice@example.com')`);
ok(!r.ok && r.code === "42501", `anon cannot execute find_people_by_contact -> ${r.code}`);
for (const fn of ["find_people_by_contact(text)", "set_my_phone(text, text)", "get_profile_cards(uuid[])", "set_profile_field_visibility(text, text)"]) {
  const [p] = await rows(`select has_function_privilege('anon', 'public.${fn}', 'execute') a, has_function_privilege('authenticated', 'public.${fn}', 'execute') u`);
  ok(!p.a && p.u, `${fn}: anon no, authenticated yes`);
}
const cfg = await rows(`select p.proname, p.proconfig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where p.prosecdef and n.nspname in ('public', 'private') and p.proname in ('find_people_by_contact','set_my_phone','set_my_phone_level',
  'clear_my_phone','my_phone_status','set_profile_field_visibility','set_all_profile_field_visibility','get_profile_cards',
  'find_user_by_contact','find_user_id_by_email','phone_hmac','store_phone','vault_key','shared_phone_for','take_lookup_token','profiles_phone_to_hash')`);
ok(cfg.length === 16 && cfg.every((c) => (c.proconfig ?? []).some((s) => s.startsWith("search_path="))), `all 16 SECURITY DEFINER functions pin search_path (${cfg.length})`);

// ---- contact lookup --------------------------------------------------------------------------------------------
const find = async (who, q, anon = false) => as(who, anon, `select * from find_people_by_contact('${q}')`);
for (const q of ["(360) 947-1220", "360-947-1220", "+1 360 947 1220", "13609471220"]) {
  r = await find(F, q);
  ok(r.ok && r.rows.length === 1 && r.rows[0].id === A, `phone "${q}" finds Alice`);
}
ok(JSON.stringify(r.fields) === JSON.stringify(["id", "display_name", "avatar_url"]), "returns id, display_name, avatar_url only");
ok(!JSON.stringify(r.rows).includes("3609471220") && !JSON.stringify(r.rows).includes("@"), "result carries no phone and no email");
r = await find(F, "360947122");
ok(r.ok && r.rows.length === 0, "a 9-digit prefix finds nobody");
r = await find(F, "947-1220");
ok(r.ok && r.rows.length === 0, "a partial number finds nobody");
r = await find(F, "ALICE@example.com ");
ok(r.ok && r.rows[0]?.id === A, "email is matched case-insensitively and trimmed");
r = await find(F, "bob@example.com");
ok(r.ok && r.rows[0]?.id === B, "email stored with capitals is still found");
r = await find(F, "alice@example");
ok(r.ok && r.rows.length === 0, "an incomplete email finds nobody");
r = await find(F, "alice%@example.com");
ok(r.ok && r.rows.length === 0, "a LIKE wildcard is a literal, not a pattern");
r = await find(S, "+12085550100");
ok(r.ok && r.rows.length === 0, "a blocked pair is never found (B blocked S) by phone");
r = await find(S, "bob@example.com");
ok(r.ok && r.rows.length === 0, "...or by email");
r = await find(G, "alice@example.com", true);
ok(r.ok && r.rows.length === 0, "a guest session finds nobody");
r = await as(F, false, `select find_user_by_contact('3609471220') id`);
ok(r.ok && r.rows[0].id === A, "find_user_by_contact (Groups / Church) now uses the hash");
r = await as(F, false, `select find_user_id_by_email('alice@example.com') id`);
ok(r.ok && r.rows[0].id === A, "find_user_id_by_email still works");

// rate limit: F has used some already; fill to 15 in 10 minutes.
await db.exec(`delete from private.contact_lookups`);
let limited = null;
for (let i = 1; i <= 16; i++) {
  r = await find(P, "nobody@example.com");
  if (!r.ok) { limited = i; break; }
}
ok(limited === 16 && /rate_limited/.test(r.message), `16th lookup in 10 minutes is refused (${limited}: ${r.message})`);
ok((await rows(`select count(*)::int n from private.contact_lookups`))[0].n === 15, "the refused lookup is not counted");
const ledgerCols = (await rows(`select column_name from information_schema.columns where table_schema='private' and table_name='contact_lookups'`)).map((c) => c.column_name).sort();
ok(JSON.stringify(ledgerCols) === JSON.stringify(["at", "user_id"]), "the rate-limit ledger stores who and when, never the query");
await db.exec(`update private.contact_lookups set at = now() - interval '11 minutes'`);
for (let i = 0; i < 45; i++) await db.exec(`insert into private.contact_lookups (user_id, at) values ('${P}', now() - interval '1 hour')`);
r = await find(P, "nobody@example.com");
ok(!r.ok, "60 in 24 hours is refused too");
await db.exec(`delete from private.contact_lookups`);

// ---- set / change / remove a number ------------------------------------------------------------------------------
r = await as(F, false, `select set_my_phone('208 555 0199', 'only_me')`);
ok(r.ok, "set_my_phone stores a number");
ok((await rows(`select count(*)::int n from profiles where phone is not null`))[0].n === 0, "...without touching profiles.phone");
r = await as(S, false, `select * from find_people_by_contact('+1 (208) 555-0199')`);
ok(r.ok && r.rows[0]?.id === F, "...and it is findable");
r = await as(S, false, `select set_my_phone('2085550199')`);
ok(!r.ok && r.code === "23505" && /phone_taken/.test(r.message), "a number already on another account is refused");
r = await as(S, false, `select set_my_phone('12345')`);
ok(!r.ok && /invalid_phone/.test(r.message), "an invalid number is refused");
r = await as(F, false, `select set_my_phone('2085550199', 'public')`);
ok(!r.ok && /invalid_level/.test(r.message), "phone has no Public level");
r = await as(F, false, `select * from my_phone_status()`);
ok(r.ok && r.rows[0].has_phone === true && r.rows[0].level === "only_me" && r.fields.length === 2, "my_phone_status: has_phone + level, no number");
r = await as(A, false, `select set_my_phone_level('only_me')`);
ok(r.ok && (await rows(`select count(*)::int n from private.phone_shares where user_id='${A}'`))[0].n === 0, "switching to Only me deletes the encrypted copy at once");
r = await as(A, false, `select set_my_phone_level('friends')`);
ok(!r.ok && /needs_number/.test(r.message), "Friends needs the number again");
r = await as(A, false, `select set_my_phone('360.947.1220', 'friends')`);
ok(r.ok && (await rows(`select count(*)::int n from private.phone_shares where user_id='${A}'`))[0].n === 1, "set_my_phone(..., 'friends') re-creates the share");
r = await as(S, false, `select clear_my_phone()`);
ok(r.ok, "clear_my_phone runs for an account with no number");
// old bundle writing the raw column
r = await as(S, false, `update profiles set phone = '2085550123', bio = 'x' where id = '${S}'`);
ok(r.ok && (await rows(`select phone from profiles where id='${S}'`))[0].phone === null, "an old bundle's raw write is nulled by the trigger");
r = await as(F, false, `select * from find_people_by_contact('2085550123')`);
ok(r.ok && r.rows[0]?.id === S, "...and hashed, so it still works for search");
await db.exec(`update profiles set phone = null where id = '${A}'`);
ok((await rows(`select count(*)::int n from private.phone_hashes where user_id = '${A}'`))[0].n === 1, "an old bundle saving phone = null does NOT erase the hash");
let threw = false;
try { await db.exec(`alter table profiles disable trigger profiles_phone_never_stored; update profiles set phone = '1' where id = '${A}'`); } catch { threw = true; }
await db.exec(`alter table profiles enable trigger profiles_phone_never_stored`);
ok(threw, "even with the trigger off, CHECK (phone is null) refuses a raw value");

// ---- visibility mapping + enforcement ---------------------------------------------------------------------------
const card = async (viewer, target, anon = false) => (await as(viewer, anon, `select * from get_profile_cards(array['${target}']::uuid[])`));
const fvA = (await rows(`select field_visibility fv from profiles where id='${A}'`))[0].fv;
ok(fvA.location === "friends" && fvA.hobbies === "only_me" && !("phone" in fvA), `mapping: true -> friends, false -> only_me, phone not copied (${JSON.stringify(fvA)})`);
ok((await card(S, A)).rows[0].location === null, "after the mapping a stranger sees nothing that was friends-only before");
await as(A, false, `select set_profile_field_visibility('location', 'public')`);
r = await card(S, A);
let c = r.rows[0];
ok(r.ok && c && c.display_name === "Alice" && c.location === "Boise", "stranger sees name + a Public field");
ok(c.church === null && c.bio === null && c.favorite_verse === null && c.hobbies === null && c.relationship_status === null, "stranger does not see Friends or Only me fields");
ok(c.email === null && c.phone === null && c.created_at === null, "stranger gets no email, phone or join date");
r = await card(F, A);
c = r.rows[0];
ok(c.church === "Grace Church" && c.bio === "Hi" && c.location === "Boise", "friend sees Friends (default) and Public fields");
ok(c.hobbies === null && c.relationship_status === null, "friend does not see Only me fields");
ok(c.phone === "+13609471220", "friend sees the shared phone (decrypted)");
r = await card(A, A);
c = r.rows[0];
ok(c.hobbies === "Hiking" && c.relationship_status === "Married" && c.phone === null, "owner sees every field, but never their own number back");
r = await card(P, A);
c = r.rows[0];
ok(c.display_name === "Alice" && c.church === null && c.phone === null, "pending requester: name + Public only");
r = await card(B, S);
ok(r.ok && r.rows.length === 0, "blocked either way: no row");
r = await card(G, A, true);
ok(r.ok && r.rows.length === 0, "guest: no row for a stranger");
r = await as(A, false, `select set_my_phone_level('only_me')`);
r = await card(F, A);
ok(r.rows[0].phone === null, "after Only me, the friend no longer gets the number");

r = await as(A, false, `select set_profile_field_visibility('hobbies', 'friends') fv`);
ok(r.ok && r.rows[0].fv.hobbies === "friends", "set_profile_field_visibility saves one field");
ok((await card(F, A)).rows[0].hobbies === "Hiking" && (await card(S, A)).rows[0].hobbies === null, "Friends: friend yes, stranger no");
r = await as(A, false, `select set_profile_field_visibility('phone', 'public')`);
ok(!r.ok && /invalid_key/.test(r.message), "phone cannot be given a field level");
r = await as(A, false, `select set_profile_field_visibility('email', 'public')`);
ok(!r.ok, "unknown key refused");
r = await as(A, false, `select set_profile_field_visibility('bio', 'everyone')`);
ok(!r.ok, "unknown level refused");
r = await as(A, false, `update profiles set field_visibility = '{"phone":"friends"}' where id = '${A}'`);
ok(!r.ok && r.code === "23514", "CHECK refuses a phone key written directly");
r = await as(A, false, `update profiles set field_visibility = '{"bio":"everyone"}' where id = '${A}'`);
ok(!r.ok && r.code === "23514", "CHECK refuses an unknown level written directly");
r = await as(A, false, `select set_all_profile_field_visibility('only_me') fv`);
ok(r.ok && r.rows[0].fv._default === "only_me" && r.rows[0].fv.church === "only_me", "Set all writes every field and _default");
c = (await card(F, A)).rows[0];
ok(c.church === null && c.location === null && c.bio === null, "after Set all Only me, a friend sees no fields");
r = await as(A, false, `select set_profile_field_visibility('_default', 'public')`);
r = await as(A, false, `update profiles set field_visibility = field_visibility - 'church' where id = '${A}'`);
ok((await card(S, A)).rows[0].church === "Grace Church", "a field with no own level follows _default");
c = (await card(S, A)).rows[0];
ok(c.profile_visibility.church === true && !("hobbies" in c.profile_visibility), "profile_visibility lists exactly the fields this viewer may see");

// remap must not overwrite a choice made in the new UI
await db.exec(sql);
ok((await rows(`select field_visibility->>'_default' d from profiles where id='${A}'`))[0].d === "public", "re-running does not overwrite a three-level choice");

// account deletion cascades
await db.exec(`delete from auth.users where id = '${F}'`);
ok((await rows(`select count(*)::int n from private.phone_hashes where user_id='${F}'`))[0].n === 0, "deleting an account deletes its hash");

// sql/060_verify.sql runs and every PART 2 row says PASS.
const verify = await db.exec(readFileSync(path.join(REPO, "sql/060_verify.sql"), "utf8"));
const checks = verify.find((res) => res.fields.some((f) => f.name === "check_name"))?.rows ?? [];
ok(checks.length >= 19 && checks.every((c) => c.result === "PASS"),
  `060_verify.sql: ${checks.filter((c) => c.result === "PASS").length}/${checks.length} PASS ${checks.filter((c) => c.result !== "PASS").map((c) => c.check_name).join("; ")}`);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
