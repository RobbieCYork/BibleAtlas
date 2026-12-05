/**
 * Rehearses sql/067_church_directory.sql AND scripts/church-directory/load.mjs against a PGlite model
 * of production (automation/manager/apply-window/rehearsal/prod-model.mjs: the 2026-09-11 baseline plus
 * every migration production carries, then 033, 064, 065, 066). Never touches production.
 *
 *   PGLITE_DIR=/private/tmp/pglite-rehearsal/node_modules node scripts/sql-rehearsal/067_church_directory.mjs
 *
 * Proves, as the real API roles (anon, a guest, members, a stranger, an app administrator):
 *  - 067 applies twice; refuses (changing nothing) without 065.
 *  - the loader inserts, is idempotent on a re-run, skips an excluded tradition, refuses SVG logos,
 *    soft-deletes an excluded directory row already live, and leaves a claimed church alone.
 *  - anon/guests: search + profile of public listings only; no id; never the member names.
 *  - one-tap join of a directory church; "ask to join" stays a request for a user-registered church.
 *  - "Capstone members who attend" = opted-in members only, block-aware; a plain member of a directory
 *    church reads neither the roster table nor the full roster function; staff/admins still do; a
 *    user-registered church's roster is unchanged.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const PD = process.env.PGLITE_DIR ?? "/private/tmp/pglite-rehearsal/node_modules";
const MODEL = process.env.PROD_MODEL ?? "/Users/robbieyork/Documents/Claude/Projects/Capstone Bible/automation/manager/apply-window/rehearsal/prod-model.mjs";
const { PGlite } = await import(`${PD}/@electric-sql/pglite/dist/index.js`);
const { pgcrypto } = await import(`${PD}/@electric-sql/pglite/dist/contrib/pgcrypto.js`);
const { PGLiteSocketServer } = await import(`${PD}/@electric-sql/pglite-socket/dist/index.js`);
const { buildProdModel, APPLIED } = await import(MODEL);

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log("PASS", m); } else { fail++; console.log("FAIL", m); } };
const SQL067 = fs.readFileSync(path.join(REPO, "sql/067_church_directory.sql"), "utf8");
APPLIED.prod = [...APPLIED.handoff, "033", "064", "034", "035", "036", "065", "066"];

// ---- 0. without 065 the migration refuses and changes nothing
{
  APPLIED.no065 = [...APPLIED.handoff, "033", "064"];
  const db = await PGlite.create({ extensions: { pgcrypto } });
  await buildProdModel(db, REPO, "no065");
  let err = null;
  try { await db.exec(SQL067); } catch (e) { err = e; }
  ok(err && /needs sql\/065/.test(err.message), "without 065: refuses with the 'needs sql/065' message");
  const t = (await db.query(`select to_regclass('public.church_member_listing') t`)).rows[0].t;
  ok(t === null, "without 065: nothing created");
  await db.close();
}

const db = await PGlite.create({ extensions: { pgcrypto } });
await buildProdModel(db, REPO, "prod", (m) => /model:/.test(m) && console.log("  " + m));
await db.exec(SQL067);
await db.exec(SQL067);
ok(true, "067 applied twice without error");

const U = (n) => `00000000-0000-0000-0000-0000000000${n}`;
const A1 = U("a1"), M1 = U("b1"), M2 = U("b2"), M3 = U("b3"), OUT = U("d1"), GUEST = U("c1"), ADM = U("e1"), CLAIM = U("f1");
await db.exec(`
  insert into auth.users (id, email) values ('${A1}','a1@x.test'),('${M1}','m1@x.test'),('${M2}','m2@x.test'),('${M3}','m3@x.test'),('${OUT}','out@x.test'),('${ADM}','adm@x.test'),('${CLAIM}','claim@x.test');
  insert into auth.users (id, is_anonymous) values ('${GUEST}', true);
  insert into profiles (id, email, display_name) values ('${A1}','a1@x.test','Admin Ann'),('${M1}','m1@x.test','Member One'),('${M2}','m2@x.test','Member Two'),
    ('${M3}','m3@x.test','Member Three'),('${OUT}','out@x.test','Outsider'),('${ADM}','adm@x.test','App Admin'),('${CLAIM}','claim@x.test','Pastor Claim') on conflict (id) do nothing;
  insert into user_roles (user_id, role) values ('${ADM}', 'administrator') on conflict do nothing;
  insert into churches (id, name, city, region, created_by) values ('11111111-1111-1111-1111-111111111111', 'Registered Fellowship', 'Boise', 'ID', '${A1}');
  insert into church_members (church_id, user_id, role) values ('11111111-1111-1111-1111-111111111111','${A1}','admin'),('11111111-1111-1111-1111-111111111111','${M1}','member');
`);
const REG = "11111111-1111-1111-1111-111111111111";

// ---- the loader, over a real wire connection
const content = fs.mkdtempSync(path.join(os.tmpdir(), "church-content-"));
const logoOut = fs.mkdtempSync(path.join(os.tmpdir(), "church-logos-"));
fs.mkdirSync(path.join(content, "logos"));
const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4c40000000049454e44ae426082", "hex");
fs.writeFileSync(path.join(content, "logos/grace-boise-id.png"), PNG);
fs.writeFileSync(path.join(content, "logos/hope-austin-tx.svg"), "<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>");
const rec = (o) => ({ denomination: null, address: "", website: "", phone: "", lead_pastor: "", logo_file: null, logo_source_url: null, attendance: null, rank_in_city: 1, checked: "2026-12-05", notes: "", ...o });
fs.writeFileSync(path.join(content, "batch-a.json"), JSON.stringify([
  rec({ slug: "grace-boise-id", name: "Grace Chapel", city: "Boise", state: "ID", denomination: "Non-denominational", address: "1 Main St, Boise, ID 83702", website: "https://grace.example.org", phone: "(208) 555-0100", lead_pastor: "Pastor Grace", logo_file: "logos/grace-boise-id.png" }),
  rec({ slug: "hope-austin-tx", name: "Hope Church", city: "Austin", state: "TX", denomination: "Baptist", logo_file: "logos/hope-austin-tx.svg" }),
  rec({ slug: "st-mary-austin-tx", name: "St. Mary Cathedral", city: "Austin", state: "TX", denomination: "Roman Catholic" }),
  rec({ slug: "BAD SLUG", name: "x", state: "TX" }),
]));
const port = 55300 + Math.floor(Math.random() * 300);
const server = new PGLiteSocketServer({ db, port, host: "127.0.0.1" });
await server.start();
const runLoader = (apply = true) => new Promise((resolve) => {
  const p = spawn(process.execPath, [path.join(REPO, "scripts/church-directory/load.mjs"), ...(apply ? ["--apply"] : [])], {
    env: { ...process.env, CHURCH_CONTENT_DIR: content, CHURCH_LOGO_OUT: logoOut, PG_MODULE_DIR: path.dirname(PD), CHURCH_DIRECTORY_DB_URL: `postgres://postgres@127.0.0.1:${port}/postgres` },
  });
  let out = "";
  p.stdout.on("data", (d) => (out += d)); p.stderr.on("data", (d) => (out += d));
  p.on("close", (code) => resolve({ code, out }));
});
let r = await runLoader();
console.log(r.out.trim().split("\n").map((l) => "  | " + l).join("\n"));
ok(r.code === 0 && /2 inserted, 0 updated/.test(r.out), "loader: 2 inserted");
ok(/EXCLUDED .*st-mary-austin-tx/.test(r.out), "loader: Catholic record excluded");
ok(/SKIP .*slug missing or not lower-case/.test(r.out), "loader: bad slug skipped");
ok(/hope-austin-tx: SVG logo refused \(contains <script>\)/.test(r.out), "loader: SVG with script refused");
ok(fs.existsSync(path.join(logoOut, "grace-boise-id.png")) && !fs.existsSync(path.join(logoOut, "hope-austin-tx.svg")), "loader: png copied, svg not");
r = await runLoader();
ok(r.code === 0 && /0 inserted, 2 updated/.test(r.out), "loader re-run: idempotent (0 inserted, 2 updated)");
// a Catholic row that slipped in earlier gets hidden
await db.exec(`insert into churches (slug, name, city, region, listing_source, is_listed, verification_state, denomination) values ('old-orthodox-x','Holy Trinity','Austin','TX','directory',true,'verified','Greek Orthodox')`);
r = await runLoader();
ok(/HIDDEN old-orthodox-x/.test(r.out), "loader: already-live Orthodox directory row soft-deleted");
const row = (await db.query(`select is_listed, verification_state, open_join, created_by, listing_source, logo_url, lead_pastor, address_line1, country from churches where slug='grace-boise-id'`)).rows[0];
ok(row.is_listed && row.verification_state === "verified" && row.open_join && row.created_by === null && row.listing_source === "directory", "directory row: listed, verified, open, no owner");
ok(row.logo_url === "/church-logos/grace-boise-id.png" && row.lead_pastor === "Pastor Grace" && row.country === "US", "directory row: logo, pastor, country");
ok((await db.query(`select logo_url from churches where slug='hope-austin-tx'`)).rows[0].logo_url === null, "svg-logo church has no logo_url");

// ---- as the API roles
const as = async (uid, sql, params = [], anon = false) => {
  await db.exec("begin");
  try {
    if (anon) {
      await db.exec(`set local role anon; select set_config('request.jwt.claims', '{"role":"anon"}', true); select set_config('request.jwt.claim.sub', '', true);`);
    } else {
      const claims = JSON.stringify({ sub: uid, role: "authenticated", is_anonymous: uid === GUEST });
      await db.exec(`set local role authenticated; select set_config('request.jwt.claims', '${claims}', true); select set_config('request.jwt.claim.sub', '${uid}', true);`);
    }
    const res = await db.query(sql, params);
    await db.exec("commit");
    return { rows: res.rows };
  } catch (e) {
    await db.exec("rollback");
    return { err: e };
  }
};
const ANON = null;
const search = (who, q) => as(who, `select * from church_directory_search($1)`, [q], who === ANON);

let s = await search(ANON, "boise");
ok(!s.err && s.rows.length === 1 && s.rows[0].slug === "grace-boise-id", "anon search 'boise': only the public listing (not the registered church)");
ok(s.rows && !("id" in s.rows[0]) && !("church_id" in s.rows[0]), "anon search: no id column");
s = await search(ANON, "grace idaho");
ok(s.rows?.length === 1, "anon search 'grace idaho': state name matches");
s = await search(ANON, "tx");
ok(s.rows?.length === 1 && s.rows[0].slug === "hope-austin-tx", "anon search 'tx': Hope only (Orthodox row hidden)");
s = await search(ANON, "%%");
ok(s.rows?.length === 0, "anon search '%%': LIKE escaped, nothing");
s = await search(ANON, "a");
ok(s.rows?.length === 0, "anon search one letter: nothing");
s = await search(GUEST, "registered");
ok(s.rows?.length === 0, "guest search: no user-registered churches");
s = await search(OUT, "registered");
ok(s.rows?.length === 1 && s.rows[0].listed === false && s.rows[0].slug === null && s.rows[0].logo_url === null, "signed-in search: registered church, unlisted, no slug");

let p = await as(ANON, `select church_directory_profile('grace-boise-id') j`, [], true);
const pj = p.rows?.[0]?.j;
ok(pj && pj.name === "Grace Chapel" && pj.church_id === null && pj.listed_member_count === 0 && pj.phone && pj.website, "anon profile: public fields, no church_id, 0 listed");
ok(!JSON.stringify(pj).includes("@"), "anon profile: no email anywhere");
p = await as(ANON, `select church_directory_profile('nope') j`, [], true);
ok(p.rows?.[0]?.j === null, "anon profile unknown slug: null");
p = await as(ANON, `select church_directory_profile('old-orthodox-x') j`, [], true);
ok(p.rows?.[0]?.j === null, "anon profile of hidden row: null");

let m = await as(ANON, `select * from church_directory_members('grace-boise-id')`, [], true);
ok(m.err?.code === "42501", `anon members list: denied (${m.err?.code})`);
m = await as(GUEST, `select * from church_directory_members('grace-boise-id')`);
ok(/guest_account/.test(m.err?.message ?? ""), "guest members list: refused");
ok((await as(ANON, `select * from churches`, [], true)).err?.code === "42501", "anon: churches table denied");
ok((await as(ANON, `select * from church_member_listing`, [], true)).err?.code === "42501", "anon: church_member_listing denied");
ok((await as(OUT, `select * from church_member_listing`)).err?.code === "42501", "authenticated: church_member_listing denied");
ok((await as(GUEST, `select set_church_member_listing(true)`)).err, "guest cannot opt in");

// join
const pick = (await search(M1, "grace boise")).rows[0].pick_key;
for (const u of [M1, M2, M3]) {
  const j = await as(u, `select ask_to_join_church($1) j`, [pick]);
  ok(j.rows?.[0]?.j?.joined === true, `${u.slice(-2)} joins directory church in one tap`);
}
ok((await as(GUEST, `select ask_to_join_church($1) j`, [pick])).err, "guest cannot join");
const regPick = (await search(OUT, "registered")).rows[0].pick_key;
const jr = await as(OUT, `select ask_to_join_church($1) j`, [regPick]);
ok(jr.rows?.[0]?.j?.joined === false, "registered church: ask to join stays a request");
s = await search(M1, "grace");
ok(s.rows[0].my_status === "member", "search shows my_status = member");
p = await as(M1, `select church_directory_profile('grace-boise-id') j`);
ok(typeof p.rows[0].j.church_id === "string" && p.rows[0].j.my_status === "member", "member's profile call returns church_id");
p = await as(OUT, `select church_directory_profile('grace-boise-id') j`);
ok(p.rows[0].j.church_id === null, "non-member's profile call: no church_id");

// opt-in
ok((await as(M2, `select set_church_member_listing(true) v`)).rows?.[0]?.v === true, "M2 opts in");
ok((await as(M2, `select my_church_member_listing() v`)).rows?.[0]?.v === true, "M2 reads own opt-in");
ok((await as(M1, `select my_church_member_listing() v`)).rows?.[0]?.v === false, "M1 default OFF");
m = await as(OUT, `select * from church_directory_members('grace-boise-id')`);
ok(m.rows?.length === 1 && m.rows[0].user_id === M2 && m.rows[0].display_name === "Member Two", "stranger sees only the opted-in member");
ok(m.rows && !Object.keys(m.rows[0]).includes("email"), "members list: no email column");
p = await as(ANON, `select church_directory_profile('grace-boise-id') j`, [], true);
ok(p.rows[0].j.listed_member_count === 1, "anon sees count 1, not names");
// OUT opted in but not a member: not listed
await as(OUT, `select set_church_member_listing(true)`);
m = await as(M1, `select * from church_directory_members('grace-boise-id')`);
ok(m.rows?.length === 1, "opted-in non-member is not listed");
// block
await db.exec(`insert into user_blocks (blocker_id, blocked_id) values ('${M2}', '${OUT}')`);
m = await as(OUT, `select * from church_directory_members('grace-boise-id')`);
ok(m.rows?.length === 0, "blocked: M2 hidden from OUT");
await db.exec(`delete from user_blocks where blocker_id = '${M2}'`);

// roster lockdown on a public listing
const DIR = (await db.query(`select id from churches where slug='grace-boise-id'`)).rows[0].id;
let t = await as(M1, `select user_id from church_members where church_id = $1`, [DIR]);
ok(t.rows?.length === 1 && t.rows[0].user_id === M1, "plain member reads only own church_members row of a directory church");
t = await as(M1, `select user_id from list_church_members($1)`, [DIR]);
ok(t.rows?.length === 2 && t.rows.every((x) => [M1, M2].includes(x.user_id)), "list_church_members to a plain member: self + opted-in only");
t = await as(M1, `select user_id from list_church_members($1)`, [REG]);
ok(t.rows?.length === 2, "registered church: roster unchanged for a member");
t = await as(M1, `select user_id from church_members where church_id = $1`, [REG]);
ok(t.rows?.length === 2, "registered church: church_members table read unchanged");
t = await as(A1, `select user_id from church_members where church_id = $1`, [REG]);
ok(t.rows?.length === 2, "registered church admin still reads roster");

// claim
ok((await as(OUT, `select admin_set_church_admin($1, $2)`, [DIR, CLAIM])).err?.code === "42501", "non-admin cannot assign a church admin");
ok(!(await as(ADM, `select admin_set_church_admin($1, $2)`, [DIR, CLAIM])).err, "app administrator assigns a church admin (claim)");
t = await as(CLAIM, `select user_id from list_church_members($1)`, [DIR]);
ok(t.rows?.length === 4, "claimed church admin sees the full roster");
t = await as(CLAIM, `select user_id from church_members where church_id = $1`, [DIR]);
ok(t.rows?.length === 4, "claimed church admin reads church_members");
ok(!(await as(CLAIM, `update churches set lead_pastor = 'Pastor Changed' where id = $1`, [DIR])).err, "church admin can correct lead_pastor");
r = await runLoader();
ok(/LEFT grace-boise-id/.test(r.out) && /0 inserted, 1 updated, 1 left alone/.test(r.out), "loader leaves the claimed church alone");
ok((await db.query(`select lead_pastor from churches where id=$1`, [DIR])).rows[0].lead_pastor === "Pastor Changed", "claimed church's edit survives the loader");
ok((await as(CLAIM, `update churches set is_listed = false where id = $1`, [DIR])).err?.code === "42501", "church admin still cannot touch is_listed");
ok((await as(CLAIM, `update churches set listing_source = null where id = $1`, [DIR])).err?.code === "42501", "church admin cannot touch listing_source");

// leave
ok(!(await as(M3, `delete from church_members where church_id = $1 and user_id = $2`, [DIR, M3])).err, "member can leave a directory church");
ok((await db.query(`select count(*)::int n from church_members where church_id=$1 and user_id=$2`, [DIR, M3])).rows[0].n === 0, "left");
ok((await as(M1, `delete from church_members where church_id = $1 and user_id = $2`, [DIR, M2])).rows !== undefined &&
   (await db.query(`select count(*)::int n from church_members where church_id=$1 and user_id=$2`, [DIR, M2])).rows[0].n === 1, "plain member cannot remove another member");

// grants on functions
const g = (await db.query(`select p.proname, has_function_privilege('anon', p.oid, 'execute') anon from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and p.proname in ('church_directory_search','church_directory_profile','church_directory_members','set_church_member_listing','my_church_member_listing','admin_set_church_admin','list_church_members','church_is_public_listing','us_state_name')`)).rows;
const anonOk = new Set(g.filter((x) => x.anon).map((x) => x.proname));
ok(anonOk.size === 2 && anonOk.has("church_directory_search") && anonOk.has("church_directory_profile"), `anon EXECUTE only on search + profile (${[...anonOk].join(",")})`);
const sd = (await db.query(`select count(*)::int n from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.prosecdef and p.proname in ('church_directory_search','church_directory_profile','church_directory_members','set_church_member_listing','my_church_member_listing','admin_set_church_admin','list_church_members','church_is_public_listing') and array_to_string(p.proconfig, ',') like '%search_path=public, pg_temp%'`)).rows[0].n;
ok(sd === 8, `all 8 SECURITY DEFINER functions pin search_path (${sd})`);

await server.stop();
await db.close();
fs.rmSync(content, { recursive: true, force: true });
fs.rmSync(logoOut, { recursive: true, force: true });
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
