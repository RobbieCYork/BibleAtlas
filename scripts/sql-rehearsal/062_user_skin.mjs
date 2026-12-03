/**
 * Rehearses sql/062_user_skin.sql and 062_verify.sql in PGlite on a stub of what they read.
 *   PGLITE=/path/to/node_modules/@electric-sql/pglite/dist/index.js node scripts/sql-rehearsal/062_user_skin.mjs
 * Proves: applies twice; verify all true; anon cannot call either function or touch the table; a member
 * writes only their own row and cannot read anyone's; a guest is never recorded; bad skin ids refused;
 * admin_skin_counts refuses anon / member / advisor, answers administrator and owner, returns only
 * (skin, users) with correct counts including 'unknown'; guests excluded; account deletion cascades.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
const { PGlite } = await import(process.env.PGLITE ?? "@electric-sql/pglite");
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const db = new PGlite();
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log("PASS", m); } else { fail++; console.log("FAIL", m); } };
const expectErr = async (sql, code, msg) => { try { await db.query(sql); ok(false, `${msg} (no error)`); } catch (e) { ok(e.code === code, `${msg} -> ${e.code}`); } };
const rows = async (s) => (await db.query(s)).rows;

await db.exec(`
  create role anon nologin; create role authenticated nologin;
  create schema auth;
  create table auth.users (id uuid primary key, is_anonymous boolean not null default false);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth to anon, authenticated; grant execute on all functions in schema auth to anon, authenticated;
  grant usage on schema public to anon, authenticated;
  alter default privileges in schema public grant all on tables to anon, authenticated;
  alter default privileges in schema public grant all on functions to anon, authenticated;
  create table user_roles (user_id uuid primary key references auth.users(id), role text not null);
  create function is_admin(uid uuid default auth.uid()) returns boolean language sql stable security definer set search_path to 'public','pg_temp' as
    $$ select uid is not null and exists (select 1 from user_roles r where r.user_id = uid and r.role in ('administrator','owner')) $$;
`);
const U = (n) => `00000000-0000-0000-0000-0000000000${String(n).padStart(2, "0")}`;
const OWNER = U(1), ADMIN = U(2), ADV = U(3), A = U(4), B = U(5), C = U(6), G = U(7);
await db.exec(`
  insert into auth.users values ('${OWNER}',false),('${ADMIN}',false),('${ADV}',false),('${A}',false),('${B}',false),('${C}',false),('${G}',true);
  insert into user_roles values ('${OWNER}','owner'),('${ADMIN}','administrator'),('${ADV}','advisor');
`);
const sql = readFileSync(path.join(REPO, "sql/062_user_skin.sql"), "utf8");
await db.exec(sql); ok(true, "062 applies");
await db.exec(sql); ok(true, "062 idempotent");
const verify = async () => (await db.query(readFileSync(path.join(REPO, "sql/062_verify.sql"), "utf8"))).rows;
let v = await verify();
ok(v.length === 5 && v.every((r) => r.ok === true), `verify: ${v.filter((r) => r.ok !== true).map((r) => r.check_name).join("; ") || "all 5 true"}`);

const as = async (role, uid) => { await db.exec(`reset role; select set_config('request.jwt.claim.sub','${uid ?? ""}',false);`); if (role) await db.exec(`set role ${role}`); };
await as("anon");
await expectErr(`select set_my_skin('slate')`, "42501", "anon cannot set_my_skin");
await expectErr(`select * from admin_skin_counts()`, "42501", "anon cannot admin_skin_counts");
await expectErr(`select * from user_skin`, "42501", "anon cannot read the table");
await as("authenticated", A);
await expectErr(`select * from user_skin`, "42501", "member cannot read the table");
await expectErr(`insert into user_skin values ('${A}','x')`, "42501", "member cannot write the table");
await expectErr(`select * from admin_skin_counts()`, "42501", "member refused admin_skin_counts");
await expectErr(`select set_my_skin('Bad Skin!')`, "22023", "bad skin id refused");
await db.exec(`select set_my_skin('slate')`); await db.exec(`select set_my_skin('kapow')`);
await as("authenticated", B); await db.exec(`select set_my_skin('slate')`);
await as("authenticated", C); await db.exec(`select set_my_skin('default')`);
await as("authenticated", G); await db.exec(`select set_my_skin('doodle')`);
await as("authenticated", ADV); await expectErr(`select * from admin_skin_counts()`, "42501", "advisor refused");
await as(null);
const stored = await rows(`select user_id, skin from user_skin order by user_id`);
ok(stored.length === 3 && stored.find((r) => r.user_id === A).skin === "kapow", "A's row updated to kapow; B, C present; guest NOT recorded");
for (const who of [ADMIN, OWNER]) {
  await as("authenticated", who);
  const r = await rows(`select * from admin_skin_counts()`);
  const m = Object.fromEntries(r.map((x) => [x.skin, Number(x.users)]));
  ok(Object.keys(r[0]).sort().join() === "skin,users", "result columns are only skin, users");
  // real accounts: OWNER, ADMIN, ADV, A, B, C = 6; skins: kapow 1, slate 1, default 1; unknown 3
  ok(m.kapow === 1 && m.slate === 1 && m.default === 1 && m.unknown === 3 && !m.doodle, `counts correct for ${who === OWNER ? "owner" : "administrator"} ${JSON.stringify(m)}`);
}
await as(null);
await db.exec(`delete from auth.users where id = '${B}'`);
ok((await rows(`select 1 from user_skin where user_id='${B}'`)).length === 0, "deleting the account removes its row (cascade)");
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
