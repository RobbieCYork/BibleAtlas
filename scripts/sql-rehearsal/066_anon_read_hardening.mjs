/**
 * Rehearses sql/066_anon_read_hardening.sql in PGlite on a stub carrying production's grants and
 * policies for the five objects it touches (as read from production, read-only, 2026-12-04).
 *   PGLITE=/path/to/node_modules/@electric-sql/pglite/dist/index.js node scripts/sql-rehearsal/066_anon_read_hardening.mjs
 * Proves: applies twice; before = the exposure; after = anon reads no high score, no updated_by, nothing
 * from admin_users / admin_users_legacy; anon and members still read feature, live, updated_at (and a
 * single "live" lookup); members still read the leaderboards with select *; admin_users still answers a
 * member's own row; SECURITY DEFINER writers still write high scores and feature stages.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
const { PGlite } = await import(process.env.PGLITE ?? "@electric-sql/pglite");
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const db = new PGlite();
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log("PASS", m); } else { fail++; console.log("FAIL", m); } };
const denied = async (sql, msg) => { try { await db.query(sql); ok(false, `${msg} (no error)`); } catch (e) { ok(e.code === "42501", `${msg} -> ${e.code}`); } };
const n = async (sql) => (await db.query(sql)).rows.length;
const U = (i) => `00000000-0000-0000-0000-0000000000${String(i).padStart(2, "0")}`;
const OWNER = U(1), A = U(2);

await db.exec(`
  create role anon nologin; create role authenticated nologin;
  create schema auth;
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth to anon, authenticated; grant execute on all functions in schema auth to anon, authenticated;
  grant usage on schema public to anon, authenticated;
  alter default privileges in schema public grant all on tables to anon, authenticated;
  create table user_roles (user_id uuid primary key, role text not null, granted_at timestamptz default now(), note text);
  alter table user_roles enable row level security;
  create function has_role_at_least(p text) returns boolean language sql stable security definer set search_path to 'public','pg_temp' as
    $$ select exists (select 1 from user_roles where user_id = auth.uid() and role in ('administrator','owner')) $$;
  create policy user_roles_select_self_or_staff on user_roles for select using (user_id = auth.uid() or has_role_at_least('administrator'));
  create view admin_users with (security_invoker = true) as select user_id, granted_at, note from user_roles r where role in ('administrator','owner');
  revoke all on admin_users from anon, authenticated;
  grant select, references, trigger, truncate, maintain on admin_users to anon, authenticated;
  create table admin_users_legacy (user_id uuid primary key, granted_at timestamptz, note text);
  alter table admin_users_legacy enable row level security;
  create policy admin_users_select_self on admin_users_legacy for select using (user_id = auth.uid());
  create table game_high_scores (id uuid primary key default gen_random_uuid(), user_id uuid, display_name text, score int, room_id uuid, achieved_at timestamptz default now());
  alter table game_high_scores enable row level security;
  create policy "high scores are public" on game_high_scores for select using (true);
  create table saving_peter_high_scores (like game_high_scores including all);
  alter table saving_peter_high_scores enable row level security;
  create policy "saving peter high scores are public" on saving_peter_high_scores for select using (true);
  create table feature_release (feature text primary key, live boolean not null default true, updated_by uuid, updated_at timestamptz default now());
  alter table feature_release enable row level security;
  create policy feature_release_select_all on feature_release for select using (true);
  revoke all on feature_release from anon, authenticated;
  grant select on feature_release to anon, authenticated;
  create function check_and_advance(p_user uuid, p_score int) returns void language sql security definer set search_path to 'public','pg_temp' as
    $$ insert into game_high_scores (user_id, display_name, score) values (p_user, 'X', p_score) $$;
  create function set_feature_stage(p_feature text, p_live boolean) returns void language sql security definer set search_path to 'public','pg_temp' as
    $$ update feature_release set live = p_live, updated_by = auth.uid(), updated_at = now() where feature = p_feature $$;
  grant execute on function check_and_advance(uuid,int), set_feature_stage(text,boolean) to authenticated;
  insert into user_roles values ('${OWNER}','owner',now(),null);
  insert into admin_users_legacy values ('${OWNER}',now(),null);
  insert into game_high_scores (user_id, display_name, score) values ('${OWNER}','Owner Name',10),('${A}','Member Name',5);
  insert into saving_peter_high_scores (user_id, display_name, score) values ('${A}','Member Name',3);
  insert into feature_release values ('timeline',true,'${OWNER}',now()),('google_signin',false,null,now());
`);
const as = async (role, uid) => { await db.exec(`reset role; select set_config('request.jwt.claim.sub','${uid ?? ""}',false);`); if (role) await db.exec(`set role ${role}`); };

await as("anon");
ok(await n(`select user_id, display_name from game_high_scores`) === 2, "BEFORE: anon reads every high score with user_id");
ok(await n(`select updated_by from feature_release where updated_by is not null`) === 1, "BEFORE: anon reads feature_release.updated_by");
ok(await n(`select * from admin_users`) === 0, "BEFORE: anon gets 0 rows from admin_users (RLS on user_roles)");

await as(null);
const sql = readFileSync(path.join(REPO, "sql/066_anon_read_hardening.sql"), "utf8");
await db.exec(sql); ok(true, "066 applies");
await db.exec(sql); ok(true, "066 applies a second time (idempotent)");

await as("anon");
await denied(`select display_name from game_high_scores`, "anon cannot read game_high_scores");
await denied(`select * from saving_peter_high_scores`, "anon cannot read saving_peter_high_scores");
await denied(`truncate game_high_scores`, "anon cannot truncate game_high_scores");
await denied(`select updated_by from feature_release`, "anon cannot read feature_release.updated_by");
await denied(`select * from feature_release`, "anon select * on feature_release refused (no client issues one)");
ok(await n(`select feature, live, updated_at from feature_release`) === 2, "anon still reads feature, live, updated_at (features.ts)");
ok(await n(`select live from feature_release where feature = 'google_signin'`) === 1, "anon still reads one live flag (googleSignIn.ts)");
await denied(`select * from admin_users`, "anon cannot read admin_users view");
await denied(`select * from admin_users_legacy`, "anon cannot read admin_users_legacy");
await denied(`truncate admin_users_legacy`, "anon cannot truncate admin_users_legacy");

await as("authenticated", A);
ok(await n(`select * from game_high_scores order by score desc limit 5`) === 2, "member still reads game leaderboard with select * (fetchTopHighScores)");
ok(await n(`select * from saving_peter_high_scores order by score desc limit 5`) === 1, "member still reads Saving Peter leaderboard with select *");
ok(await n(`select feature, live, updated_at from feature_release`) === 2, "member reads feature, live, updated_at");
await denied(`select updated_by from feature_release`, "member cannot read feature_release.updated_by");
ok(await n(`select user_id from admin_users where user_id = '${A}'`) === 0, "member: admin_users answers (not admin -> 0 rows, no error)");
await db.exec(`select check_and_advance('${A}', 7)`); ok(true, "SECURITY DEFINER high-score writer still writes");

await as("authenticated", OWNER);
ok(await n(`select user_id from admin_users where user_id = '${OWNER}'`) === 1, "owner: admin_users returns own row (adminApi.ts isAdmin)");
await db.exec(`select set_feature_stage('google_signin', true)`);
ok(await n(`select live from feature_release where feature='google_signin' and live`) === 1, "set_feature_stage still flips a flag");

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
