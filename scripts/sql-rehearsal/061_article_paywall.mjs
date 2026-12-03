/**
 * Rehearses sql/061_article_paywall.sql AND the real generated data load AND the generated verify, in
 * PGlite (Postgres in WASM, in-process, no server), on a stub of the production schema it depends on:
 * auth.users, auth.uid(), user_roles + role_rank + has_role_at_least (sql/025, production bodies), and
 * the REAL sql/039_feature_release.sql.
 *
 *   node scripts/article-bodies/build-sql.mjs /tmp/bodies-sql
 *   PGLITE=/path/to/node_modules/@electric-sql/pglite/dist/index.js \
 *     node scripts/sql-rehearsal/061_article_paywall.mjs /tmp/bodies-sql
 *
 * PGlite is not a dependency of this repo; install it outside it and point PGLITE at it. Exit 0 = every
 * check passed.
 *
 * Also proves the games lock: get_games_access gates the member trivia the same way; the members-only
 * trigger refuses a free account hosting or joining a room even inside a SECURITY DEFINER join, and lets
 * an entitled account, an admin and the SQL Editor through.
 *
 * Proves: the pre-flight refuses a database without 039 and changes nothing; the migration and every
 * generated step apply, twice (idempotent); the verify's every row is true; anon can neither call the
 * function nor read any table; authenticated cannot read article_bodies directly; paywall OFF = every
 * signed-in account reads; paywall ON = only admin/owner and unexpired / in-grace entitlements read;
 * "view as" is honoured for staff only and can only lower what they see; comps are owner-only and
 * audited; a member sees only their own entitlement rows and cannot write them; the prune removes a
 * stale article only once every expected article is current.
 * Cannot prove: Supabase's real PostgREST, or production's actual state (that is what the verify is for).
 */
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const { PGlite } = await import(process.env.PGLITE ?? "@electric-sql/pglite");
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const loadDir = process.argv[2];
if (!loadDir) throw new Error("usage: 061_article_paywall.mjs <dir written by scripts/article-bodies/build-sql.mjs>");
const steps = readdirSync(loadDir).filter((f) => f.endsWith(".sql")).sort();
const verifyFile = steps.find((f) => f.includes("verify"));
const loadSteps = steps.filter((f) => f !== verifyFile);

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; console.log("PASS", msg); } else { fail++; console.log("FAIL", msg); } };

const OWNER = "00000000-0000-0000-0000-0000000000a1";
const ADMIN = "00000000-0000-0000-0000-0000000000a2";
const ADVISOR = "00000000-0000-0000-0000-0000000000a3";
const MEMBER = "00000000-0000-0000-0000-0000000000b1";
const PAID = "00000000-0000-0000-0000-0000000000b2";
const EXPIRED = "00000000-0000-0000-0000-0000000000b3";
const GRACE = "00000000-0000-0000-0000-0000000000b4";

const STUB = `
  create role anon nologin; create role authenticated nologin; create role service_role nologin;
  create schema auth;
  create table auth.users (id uuid primary key);
  create function auth.uid() returns uuid language sql stable as $$
    select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''),
                    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'))::uuid $$;
  create function auth.role() returns text language sql stable as $$
    select nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role' $$;
  grant usage on schema auth to anon, authenticated;
  grant execute on all functions in schema auth to anon, authenticated;
  grant usage on schema public to anon, authenticated;
  -- Supabase's default ACL: every new table and function is granted to the API roles.
  alter default privileges in schema public grant all on tables to anon, authenticated;
  alter default privileges in schema public grant all on sequences to anon, authenticated;
  alter default privileges in schema public grant all on functions to anon, authenticated;

  insert into auth.users values ('${OWNER}'),('${ADMIN}'),('${ADVISOR}'),('${MEMBER}'),('${PAID}'),('${EXPIRED}'),('${GRACE}');

  create function public.role_rank(p_role text) returns integer language sql immutable as $$
    select case p_role when 'user' then 0 when 'advisor' then 1 when 'administrator' then 2 when 'owner' then 3 else null end $$;
  create table public.user_roles (user_id uuid primary key references auth.users(id) on delete cascade,
    role text not null check (role in ('advisor','administrator','owner')));
  insert into public.user_roles values ('${OWNER}','owner'),('${ADMIN}','administrator'),('${ADVISOR}','advisor');
  -- The two multiplayer players tables on production (sql/001, sql/011), reduced to the columns the
  -- room functions insert, and one SECURITY DEFINER "join" shaped like join_game_room: it inserts the
  -- CALLER's player row. 061's trigger must refuse it for a free account while the paywall is ON.
  create table public.game_players (room_id uuid not null, user_id uuid not null references auth.users(id), display_name text,
    primary key (room_id, user_id));
  create table public.saving_peter_players (room_id uuid not null, user_id uuid not null references auth.users(id), display_name text,
    primary key (room_id, user_id));
  alter table public.game_players enable row level security;
  alter table public.saving_peter_players enable row level security;
  create function public.join_game_room_stub(p_room uuid) returns void language plpgsql security definer
    set search_path = public, pg_temp as $$
  begin insert into game_players (room_id, user_id, display_name) values (p_room, auth.uid(), 'x'); end; $$;
  create function public.join_saving_peter_room_stub(p_room uuid) returns void language plpgsql security definer
    set search_path = public, pg_temp as $$
  begin insert into saving_peter_players (room_id, user_id, display_name) values (p_room, auth.uid(), 'x'); end; $$;

  create function public.has_role_at_least(p_role text, p_uid uuid default auth.uid())
  returns boolean language plpgsql stable security definer set search_path = public, pg_temp as $$
  declare v_required integer := role_rank(p_role); v_actual integer;
  begin
    if v_required is null then raise exception 'unknown role %', p_role using errcode = '22023'; end if;
    if v_required = 0 then return p_uid is not null; end if;
    if p_uid is null then return false; end if;
    select role_rank(r.role) into v_actual from user_roles r where r.user_id = p_uid;
    return coalesce(v_actual, 0) >= v_required;
  end; $$;
`;

const db = new PGlite();
await db.exec(STUB);

const as = async (uid, role, sql, params) => {
  // One transaction per call, like one PostgREST request.
  return db.transaction(async (tx) => {
    if (uid) {
      await tx.query(`select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claims', $2, true)`,
        [uid, JSON.stringify({ sub: uid, role })]);
    }
    await tx.exec(`set local role ${role}`);
    return (await tx.query(sql, params)).rows;
  });
};
// A failed multi-statement script leaves the session inside its aborted BEGIN, as psql would without
// ON_ERROR_STOP; roll that back so the next step starts clean (a no-op warning when nothing is open).
const err = async (fn) => { try { await fn(); return null; } catch (e) { await db.exec("rollback").catch(() => {}); return e; } };
const body = (uid, kind, id, view) =>
  as(uid, "authenticated", `select public.get_article_body($1, $2, $3) as r`, [kind, id, view ?? null]).then((r) => r[0].r);

// ---------------------------------------------------------------- pre-flight
const migration = readFileSync(path.join(REPO, "sql/061_article_paywall.sql"), "utf8");
const pre = await err(() => db.exec(migration));
ok(pre && /pre-flight: public.feature_release is missing/.test(pre.message), "pre-flight refuses a database without sql/039");
ok((await db.query(`select to_regclass('public.article_bodies') as t`)).rows[0].t === null, "…and changed nothing");

await db.exec(readFileSync(path.join(REPO, "sql/039_feature_release.sql"), "utf8"));

// ---------------------------------------------------------------- the real load, twice
for (const round of [1, 2]) {
  for (const f of loadSteps) {
    const e = await err(() => db.exec(readFileSync(path.join(loadDir, f), "utf8")));
    ok(!e, `round ${round}: ${f} applies${e ? ` — ${e.message}` : ""}`);
  }
}

// ---------------------------------------------------------------- the generated verify
const verify = readFileSync(path.join(loadDir, verifyFile), "utf8");
const vres = await db.exec(verify);
const vrows = vres[vres.length - 1].rows;
ok(vrows.length === 19, `verify returned ${vrows.length} checks (expected 19)`);
for (const r of vrows) ok(r.ok === true, `verify #${r.n}: ${r.check_name}${r.ok ? "" : ` — ${r.detail}`}`);

// ---------------------------------------------------------------- privileges, directly
const { kind: K, id: I } = (await db.query(`select kind, id from article_bodies order by kind, id limit 1`)).rows[0];
ok(/permission denied/.test((await err(() => as(null, "anon", `select public.get_article_body('${K}', '${I}')`)))?.message ?? ""), "anon: get_article_body refused");
ok(/permission denied/.test((await err(() => as(null, "anon", `select * from article_bodies limit 1`)))?.message ?? ""), "anon: article_bodies refused");
ok(/permission denied/.test((await err(() => as(null, "anon", `select * from entitlements limit 1`)))?.message ?? ""), "anon: entitlements refused");
ok(/permission denied/.test((await err(() => as(MEMBER, "authenticated", `select * from article_bodies limit 1`)))?.message ?? ""), "member: article_bodies cannot be read directly");
ok(/permission denied/.test((await err(() => as(MEMBER, "authenticated", `select public.article_paywall_on()`)))?.message ?? ""), "member: helper article_paywall_on not callable");
ok(/permission denied/.test((await err(() => as(MEMBER, "authenticated", `select public.article_caller_is_staff()`)))?.message ?? ""), "member: helper article_caller_is_staff not callable");
ok(/permission denied/.test((await err(() => as(MEMBER, "authenticated", `update feature_release set live = true where feature = 'article_paywall'`)))?.message ?? ""), "member: cannot flip the switch directly");
ok(/not authorized/.test((await err(() => as(ADMIN, "authenticated", `select set_feature_stage('article_paywall', true)`)))?.message ?? ""), "administrator: cannot flip the switch (owner only)");
ok(/sign in required/.test((await err(() => as(null, "authenticated", `select public.get_article_body('${K}', '${I}')`)))?.message ?? ""), "authenticated role with no user id: refused");
ok(/unknown article kind/.test((await err(() => body(MEMBER, "book", "x")))?.message ?? ""), "unknown kind refused");
ok(/unknown view/.test((await err(() => body(OWNER, K, I, "superuser")))?.message ?? ""), "unknown view refused");

// ---------------------------------------------------------------- entitlements
ok(/not authorized/.test((await err(() => as(ADMIN, "authenticated", `select grant_comp('${MEMBER}')`)))?.message ?? ""), "administrator cannot grant a comp (owner only)");
ok(/permission denied/.test((await err(() => as(MEMBER, "authenticated", `insert into entitlements (user_id, entitlement, source) values ('${MEMBER}', 'plus', 'comp')`)))?.message ?? ""), "member cannot write their own entitlement");
await as(OWNER, "authenticated", `select grant_comp('${PAID}', null, 'tester')`);
await as(OWNER, "authenticated", `select grant_comp('${EXPIRED}', now() + interval '1 day', 'short')`);
await db.exec(`update entitlements set expires_at = now() - interval '1 hour' where user_id = '${EXPIRED}';
               insert into entitlements (user_id, entitlement, source, expires_at, grace_until)
               values ('${GRACE}', 'plus', 'stripe', now() - interval '1 hour', now() + interval '2 days');`);
ok((await db.query(`select count(*)::int as n from entitlement_events where event = 'grant'`)).rows[0].n === 2, "comps are audited in entitlement_events");
ok((await as(PAID, "authenticated", `select user_id from entitlements`)).every((r) => r.user_id === PAID), "a member sees only their own entitlement rows");
ok((await as(OWNER, "authenticated", `select count(*)::int as n from entitlements`))[0].n === 3, "the owner sees every entitlement row");
ok((await as(MEMBER, "authenticated", `select count(*)::int as n from entitlement_events`))[0].n === 0, "a member sees no entitlement events");

// ---------------------------------------------------------------- the switch OFF (as shipped)
const off = await Promise.all([MEMBER, PAID, ADVISOR, ADMIN, OWNER].map((u) => body(u, K, I)));
ok(off.every((r) => r.entitled === true && r.body && typeof r.body === "object" && /^[0-9a-f]{64}$/.test(r.hash)), "paywall OFF: every signed-in account gets the body");
ok((await body(MEMBER, K, "no-such-article")).body === null, "entitled + missing row: body null (client shows 'unavailable')");

// ---------------------------------------------------------------- view as (switch OFF)
let r = await body(OWNER, K, I, "free");
ok(r.entitled === false && !("body" in r) && r.view === "free", "owner 'view as free member' gets NO body even with the paywall OFF");
r = await body(ADMIN, K, I, "free");
ok(r.entitled === false && r.view === "free", "administrator 'view as free member' gets NO body");
r = await body(OWNER, K, I, "paid");
ok(r.entitled === true && r.body && r.view === "paid", "owner 'view as paid member' gets the body");
r = await body(MEMBER, K, I, "free");
ok(r.entitled === true && r.view === "member", "a member's view_as is ignored (judged as themselves)");
r = await body(ADVISOR, K, I, "free");
ok(r.view === "member", "an advisor is not staff for view_as");

// ---------------------------------------------------------------- the switch ON
await db.exec(`update feature_release set live = true where feature = 'article_paywall'`);
const on = async (u, v) => body(u, K, I, v);
r = await on(MEMBER); ok(r.entitled === false && !("body" in r), "paywall ON: member with no entitlement gets NO body");
r = await on(ADVISOR); ok(r.entitled === false, "paywall ON: advisor with no entitlement gets NO body");
r = await on(EXPIRED); ok(r.entitled === false, "paywall ON: expired comp gets NO body");
r = await on(GRACE); ok(r.entitled === true && r.body, "paywall ON: lapsed subscription inside grace_until gets the body");
r = await on(PAID); ok(r.entitled === true && r.body, "paywall ON: comped member gets the body");
r = await on(ADMIN); ok(r.entitled === true && r.body && r.view === "admin", "paywall ON: administrator gets the body");
r = await on(OWNER); ok(r.entitled === true && r.body, "paywall ON: owner gets the body");
r = await on(MEMBER, "admin"); ok(r.entitled === false && r.view === "member", "paywall ON: a member passing view_as=admin is still locked (no escalation)");
r = await on(MEMBER, "paid"); ok(r.entitled === false && r.view === "member", "paywall ON: a member passing view_as=paid is still locked (no escalation)");
r = await on(OWNER, "free"); ok(r.entitled === false, "paywall ON: owner viewing as free is locked");
await as(OWNER, "authenticated", `select revoke_comp('${PAID}', 'done')`);
r = await on(PAID); ok(r.entitled === false, "paywall ON: a revoked comp loses access at once");
await db.exec(`delete from feature_release where feature = 'article_paywall'`);
r = await body(MEMBER, K, I); ok(r.entitled === true, "a MISSING switch row reads as OFF (never locks everyone out)");
await db.exec(`insert into feature_release (feature, live) values ('article_paywall', false)`);

// ---------------------------------------------------------------- games (Robbie: "Lock all games for free users")
const nTrivia = (await db.query(`select count(*)::int as n from member_trivia`)).rows[0].n;
ok(nTrivia > 300, `member trivia loaded (${nTrivia} questions)`);
const games = (uid, view) => as(uid, "authenticated", `select public.get_games_access($1) as r`, [view ?? null]).then((x) => x[0].r);
const join = (uid, fn, room) => as(uid, "authenticated", `select public.${fn}($1)`, [room]);
const room = () => crypto.randomUUID();
ok(/permission denied/.test((await err(() => as(null, "anon", `select public.get_games_access()`)))?.message ?? ""), "anon: get_games_access refused");
ok(/permission denied/.test((await err(() => as(MEMBER, "authenticated", `select * from member_trivia limit 1`)))?.message ?? ""), "member: member_trivia cannot be read directly");
ok(/permission denied/.test((await err(() => as(MEMBER, "authenticated", `select public.member_access()`)))?.message ?? ""), "member: member_access not callable");
r = await games(MEMBER);
ok(r.entitled === true && Array.isArray(r.trivia) && r.trivia.length === nTrivia, "paywall OFF: member may play and gets every member question");
ok(!(await err(() => join(MEMBER, "join_game_room_stub", room()))), "paywall OFF: member joins a trivia room");
r = await games(OWNER, "free");
ok(r.entitled === false && !("trivia" in r), "owner viewing as free: games locked even with the paywall OFF");
await db.exec(`update feature_release set live = true where feature = 'article_paywall'`);
r = await games(MEMBER);
ok(r.entitled === false && !("trivia" in r), "paywall ON: member may NOT play and gets no trivia");
r = await games(MEMBER, "paid");
ok(r.entitled === false, "paywall ON: member passing view_as=paid still may not play");
let e = await err(() => join(MEMBER, "join_game_room_stub", room()));
ok(e && /members only: games/.test(e.message), "paywall ON: member cannot host/join Bible Trivia (trigger inside the SECURITY DEFINER join)");
e = await err(() => join(MEMBER, "join_saving_peter_room_stub", room()));
ok(e && /members only: games/.test(e.message), "paywall ON: member cannot host/join Saving Peter");
ok(/permission denied|row-level security|members only/.test((await err(() => as(MEMBER, "authenticated", `insert into game_players values ('${room()}', '${MEMBER}', 'x')`)))?.message ?? ""), "paywall ON: a direct insert is refused too");
await as(OWNER, "authenticated", `select grant_comp('${PAID}')`);
r = await games(PAID);
ok(r.entitled === true && r.trivia.length === nTrivia, "paywall ON: comped member may play and gets the trivia");
ok(!(await err(() => join(PAID, "join_game_room_stub", room()))), "paywall ON: comped member joins");
ok(!(await err(() => join(ADMIN, "join_saving_peter_room_stub", room()))), "paywall ON: administrator joins");
ok(!(await err(() => db.query(`insert into game_players values ('${room()}', '${MEMBER}', 'sql editor')`))), "paywall ON: SQL Editor / service (no user id) is not blocked");
await as(OWNER, "authenticated", `select revoke_comp('${PAID}')`);
await db.exec(`update feature_release set live = false where feature = 'article_paywall'`);

// ---------------------------------------------------------------- prune
await db.exec(`insert into article_bodies (kind, id, body, content_hash) values ('person', 'zz-deleted', '{}', repeat('0', 64))`);
await db.exec(readFileSync(path.join(loadDir, loadSteps[loadSteps.length - 1]), "utf8"));
ok((await db.query(`select count(*)::int as n from article_bodies where id = 'zz-deleted'`)).rows[0].n === 0, "last step prunes an article no longer in the repo");
await db.exec(`update article_bodies set content_hash = repeat('1', 64) where kind = '${K}' and id = '${I}';
               insert into article_bodies (kind, id, body, content_hash) values ('person', 'zz-deleted', '{}', repeat('0', 64))`);
await db.exec(readFileSync(path.join(loadDir, loadSteps[loadSteps.length - 1]), "utf8"));
ok((await db.query(`select count(*)::int as n from article_bodies where id = 'zz-deleted'`)).rows[0].n === 1, "…but not while an earlier step is missing or stale");

// ---------------------------------------------------------------- account deletion
await db.exec(`delete from auth.users where id = '${GRACE}'`);
ok((await db.query(`select count(*)::int as n from entitlements where user_id = '${GRACE}'`)).rows[0].n === 0, "deleting an account removes its entitlements (no FK blocks deletion)");

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
