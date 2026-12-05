#!/usr/bin/env node
/**
 * Church directory loader (sql/067). Re-runnable: run it again whenever a research batch lands.
 *
 *   node scripts/church-directory/load.mjs              # dry run: validate, copy logos, print the plan
 *   node scripts/church-directory/load.mjs --apply      # also upsert into the database
 *
 * Reads   <content>/batch-*.json   (format: automation/content/churches/SPEC.md)
 *         <content>/logos/*        (the logo_file each record names)
 * Writes  public/church-logos/<slug>.<ext>   (copied from logos/; commit + deploy to publish them)
 *         churches rows, upserted by slug     (only with --apply)
 *
 * Defaults: <content> = ../automation/content/churches next to this repo (override: CHURCH_CONTENT_DIR).
 * Database: SUPABASE_DB_URL from .env.local (override: CHURCH_DIRECTORY_DB_URL, used for rehearsal).
 * The URL is never printed.
 *
 * Rules it keeps:
 *  - Upsert by slug. A row is only ever written if it is a directory row (listing_source = 'directory')
 *    with NO church admin. Once a church is claimed (admin_set_church_admin), the loader leaves it alone.
 *  - Never hard-deletes. A slug that disappears from the batches stays live; removing a listing is a
 *    decision. The one exception is the Protestant-only rule below: those rows are soft-deleted.
 *  - Directory rows: is_listed, verification_state 'verified', open_join, no owner (created_by null).
 *  - Logos: png / jpg / webp / gif / ico, checked by magic bytes, and SVG only if it passes a strict
 *    check (no script, no event handlers, no foreignObject, no external references, no entities).
 *    Max 512 KB. /church-logos/* is also served with a `sandbox` CSP (vercel.json), so even an SVG
 *    opened directly cannot run anything on our origin. Light-on-transparent logos are handled in the
 *    app (ChurchDirectory.tsx samples each logo and gives light ones a dark tile).
 *  - Invalid records are skipped and listed, never guessed at.
 *  - pg: the repo has no pg dependency, so it is resolved from PG_MODULE_DIR, then this repo, then the
 *    automation/manager/apply-061 install.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, "../..");
// The repo normally sits in the project folder beside automation/; a /tmp worktree does not.
const PROJECT = fs.existsSync(path.resolve(REPO, "../automation"))
  ? path.resolve(REPO, "..")
  : "/Users/robbieyork/Documents/Claude/Projects/Capstone Bible";
const CONTENT = process.env.CHURCH_CONTENT_DIR ?? path.join(PROJECT, "automation/content/churches");
const LOGO_OUT = process.env.CHURCH_LOGO_OUT ?? path.join(REPO, "public/church-logos");
const APPLY = process.argv.includes("--apply");

const STATES = new Set(
  "AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY".split(" "),
);
const LOGO_TYPES = {
  ".png": (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  ".jpg": (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  ".jpeg": (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  ".webp": (b) => b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP",
  ".gif": (b) => b.subarray(0, 4).toString("latin1") === "GIF8",
  ".ico": (b) => b[0] === 0 && b[1] === 0 && b[2] === 1 && b[3] === 0,
  ".svg": (b) => /^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE svg[^>[]*>\s*)?(<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(b.toString("utf8")),
};
/** Why an SVG is refused, or null. Refuse rather than rewrite: a logo is never worth a sanitiser bug. */
function svgProblem(buf) {
  const t = buf.toString("utf8");
  if (/<script/i.test(t)) return "contains <script>";
  if (/\son[a-z]+\s*=/i.test(t)) return "contains an event handler";
  if (/<foreignObject/i.test(t)) return "contains <foreignObject>";
  if (/<!ENTITY/i.test(t)) return "declares an entity";
  if (/javascript:/i.test(t)) return "contains javascript:";
  if (/(?:xlink:)?href\s*=\s*["'](?!#|data:image\/(?:png|jpe?g|gif|webp);)/i.test(t)) return "references an external resource";
  if (/url\(\s*["']?(?!#|data:image\/)/i.test(t)) return "references an external url()";
  if (/<(iframe|embed|object|use[^>]+href\s*=\s*["'](?!#))/i.test(t)) return "embeds other content";
  return null;
}
const MAX_LOGO = 512 * 1024;

/** Robbie, 2026-12-05: the seeded directory is PROTESTANT ONLY. Catholic and Orthodox churches are
 * excluded, as are LDS, Jehovah's Witnesses and other non-trinitarian groups (SPEC.md). A record whose
 * name, denomination or notes say so is skipped, and with --apply any unclaimed directory row that
 * matches is soft-deleted (deleted_at), so it leaves search and its page at once. Users can still
 * register a church of any tradition themselves; this only governs what WE seed. */
const NOT_SEEDED =
  /\b(roman\s+catholic|catholic|orthodox(?!\s+presbyterian)|eastern\s+rite|byzantine|basilica|latter[-\s]day|lds|mormon|jehovah|kingdom\s+hall|christian\s+science|unitarian|iglesia\s+ni\s+cristo)\b/i;
const excludedTradition = (r) => {
  const hay = [r.name, r.denomination, r.notes].filter(Boolean).join(" ");
  const m = NOT_SEEDED.exec(hay);
  return m ? m[0] : null;
};

const str = (v, max) => {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  if (!s) return null;
  if (s.length > max) throw new Error(`longer than ${max} characters`);
  return s;
};
const url = (v, max) => {
  const s = str(v, max);
  if (s === null) return null;
  let u;
  try {
    u = new URL(s);
  } catch {
    throw new Error(`not a URL: ${s}`);
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error(`not http(s): ${s}`);
  return u.toString();
};

/** A research note is not a denomination. Strip parentheticals that cite a source; if what is left still
 * reads like a note, show nothing (the page hides the field and "Claim or correct" covers it). */
const NOTE_WORDS = /\b(per|source|sources|according to|outreach|hartford|disagree|directories|press|unconfirmed|unclear)\b/i;
function cleanDenomination(v) {
  let d = String(v ?? "").replace(/\s*\(([^)]*)\)/g, (whole, inner) => (NOTE_WORDS.test(inner) ? "" : whole)).trim();
  if (NOTE_WORDS.test(d)) return null;
  return str(d, 120);
}

function loadRecords() {
  if (!fs.existsSync(CONTENT)) throw new Error(`content folder not found: ${CONTENT}`);
  const files = fs.readdirSync(CONTENT).filter((f) => /^batch-.+\.json$/.test(f)).sort();
  const bySlug = new Map();
  const skipped = [];
  const excluded = [];
  for (const f of files) {
    let arr;
    try {
      arr = JSON.parse(fs.readFileSync(path.join(CONTENT, f), "utf8"));
    } catch (e) {
      skipped.push(`${f}: unreadable JSON (${e.message})`);
      continue;
    }
    if (!Array.isArray(arr)) {
      skipped.push(`${f}: not an array`);
      continue;
    }
    arr.forEach((r, i) => {
      const where = `${f}[${i}]${r && r.slug ? ` ${r.slug}` : ""}`;
      try {
        if (!r || typeof r !== "object") throw new Error("not an object");
        const slug = str(r.slug, 120);
        if (!slug || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) throw new Error("slug missing or not lower-case-hyphenated");
        const name = str(r.name, 120);
        if (!name) throw new Error("name missing");
        const why = excludedTradition(r);
        if (why) {
          excluded.push({ slug, where, why });
          return;
        }
        const state = str(r.state, 2)?.toUpperCase() ?? null;
        if (!state || !STATES.has(state)) throw new Error(`state "${r.state}" is not a US state code`);
        const rec = {
          slug,
          name,
          // Research notes sometimes ride along in the value ("Non-denominational (per church's own
          // About page)"); the page shows only the denomination.
          denomination: cleanDenomination(r.denomination),
          city: str(r.city, 100),
          region: state,
          address: str(r.address, 200),
          website: url(r.website, 300),
          phone: str(r.phone, 40),
          lead_pastor: str(r.lead_pastor, 120),
          logo_file: str(r.logo_file, 300),
          logo_source_url: url(r.logo_source_url, 500),
          checked: /^\d{4}-\d{2}-\d{2}$/.test(String(r.checked ?? "")) ? r.checked : null,
          from: f,
        };
        if (bySlug.has(slug)) {
          const prev = bySlug.get(slug);
          skipped.push(`${where}: duplicate slug (also in ${prev.from}); the later file wins`);
        }
        bySlug.set(slug, rec);
      } catch (e) {
        skipped.push(`${where}: ${e.message}`);
      }
    });
  }
  // A slug excluded in one file must not survive because another file listed it too.
  for (const x of excluded) bySlug.delete(x.slug);
  return { files, records: [...bySlug.values()], skipped, excluded };
}

function placeLogo(rec, notes) {
  if (!rec.logo_file) return null;
  const src = path.resolve(CONTENT, rec.logo_file);
  if (!src.startsWith(path.resolve(CONTENT) + path.sep)) {
    notes.push(`${rec.slug}: logo_file points outside the content folder; no logo`);
    return null;
  }
  if (!fs.existsSync(src)) {
    notes.push(`${rec.slug}: logo file missing (${rec.logo_file}); no logo`);
    return null;
  }
  const ext = path.extname(src).toLowerCase();
  const check = LOGO_TYPES[ext];
  if (!check) {
    notes.push(`${rec.slug}: logo type ${ext || "(none)"} not accepted (png/jpg/webp/gif/ico/svg only); no logo`);
    return null;
  }
  const buf = fs.readFileSync(src);
  if (buf.length > MAX_LOGO) {
    notes.push(`${rec.slug}: logo is ${Math.round(buf.length / 1024)} KB, over 512 KB; no logo`);
    return null;
  }
  if (!check(buf)) {
    notes.push(`${rec.slug}: logo contents are not really ${ext}; no logo`);
    return null;
  }
  if (ext === ".svg") {
    const why = svgProblem(buf);
    if (why) {
      notes.push(`${rec.slug}: SVG logo refused (${why}); no logo`);
      return null;
    }
  }
  const outExt = ext === ".jpeg" ? ".jpg" : ext;
  fs.mkdirSync(LOGO_OUT, { recursive: true });
  const out = path.join(LOGO_OUT, rec.slug + outExt);
  if (!fs.existsSync(out) || !fs.readFileSync(out).equals(buf)) fs.writeFileSync(out, buf);
  return `/church-logos/${rec.slug}${outExt}`;
}

function readDbUrl() {
  if (process.env.CHURCH_DIRECTORY_DB_URL) return process.env.CHURCH_DIRECTORY_DB_URL;
  const env = path.join(REPO, ".env.local");
  const alt = path.join(PROJECT, "capstone-bible/.env.local");
  const file = fs.existsSync(env) ? env : alt;
  if (!fs.existsSync(file)) throw new Error("no .env.local with SUPABASE_DB_URL found");
  const line = fs.readFileSync(file, "utf8").split(/\r?\n/).find((l) => /^\s*(export\s+)?SUPABASE_DB_URL\s*=/.test(l));
  if (!line) throw new Error("SUPABASE_DB_URL is not set in .env.local");
  return line.replace(/^\s*(export\s+)?SUPABASE_DB_URL\s*=\s*/, "").trim().replace(/^["']|["']$/g, "");
}

function loadPg() {
  const tries = [process.env.PG_MODULE_DIR, REPO, path.join(PROJECT, "automation/manager/apply-061")].filter(Boolean);
  for (const dir of tries) {
    try {
      return createRequire(path.join(dir, "package.json"))("pg");
    } catch {
      /* next */
    }
  }
  throw new Error("cannot find the pg module; set PG_MODULE_DIR to a folder with node_modules/pg");
}

const UPSERT = `
insert into public.churches as c (
  slug, name, denomination, city, region, country, address_line1, website, phone, lead_pastor,
  logo_url, logo_source_url, listing_checked, listing_source, is_listed, verification_state, open_join, created_by
) values ($1, $2, $3, $4, $5, 'US', $6, $7, $8, $9, $10, $11, $12, 'directory', true, 'verified', true, null)
on conflict (slug) do update set
  name = excluded.name, denomination = excluded.denomination, city = excluded.city, region = excluded.region,
  country = excluded.country, address_line1 = excluded.address_line1, website = excluded.website,
  phone = excluded.phone, lead_pastor = excluded.lead_pastor, logo_url = excluded.logo_url,
  logo_source_url = excluded.logo_source_url, listing_checked = excluded.listing_checked
where c.listing_source = 'directory'
  and not exists (select 1 from public.church_members m where m.church_id = c.id and m.role = 'admin')
returning (xmax = 0) as inserted`;

async function main() {
  const { files, records, skipped, excluded } = loadRecords();
  const notes = [];
  for (const r of records) r.logo_url = placeLogo(r, notes);
  console.log(`content: ${CONTENT}`);
  console.log(`batch files: ${files.length ? files.join(", ") : "(none)"}`);
  console.log(`valid records: ${records.length}; skipped: ${skipped.length}; with logo: ${records.filter((r) => r.logo_url).length}`);
  for (const s of skipped) console.log(`  SKIP ${s}`);
  for (const x of excluded) console.log(`  EXCLUDED ${x.where}: "${x.why}" (directory is Protestant only)`);
  for (const n of notes) console.log(`  NOTE ${n}`);
  if (!APPLY) {
    console.log("dry run: no database writes (pass --apply to upsert)");
    return;
  }
  if (!records.length && !excluded.length) {
    console.log("nothing to upsert");
    return;
  }
  const pg = loadPg();
  const dbUrl = readDbUrl();
  const local = /@(127\.0\.0\.1|localhost)[:/]/.test(dbUrl);
  const client = new pg.Client({ connectionString: dbUrl, ssl: local ? false : { rejectUnauthorized: false } });
  await client.connect();
  let inserted = 0, updated = 0, left = 0, hidden = 0;
  try {
    await client.query("begin");
    const pre = await client.query(`select to_regclass('public.church_member_listing') is not null as ok`);
    if (!pre.rows[0].ok) throw new Error("sql/067 is not applied on this database; nothing written");
    await client.query(`set local app.churches_privileged = 'on'`);
    for (const r of records) {
      const res = await client.query(UPSERT, [
        r.slug, r.name, r.denomination, r.city, r.region, r.address, r.website, r.phone, r.lead_pastor,
        r.logo_url, r.logo_source_url, r.checked,
      ]);
      if (!res.rows.length) {
        left++;
        console.log(`  LEFT ${r.slug}: claimed or not a directory row; not overwritten`);
      } else if (res.rows[0].inserted) inserted++;
      else updated++;
    }
    // Excluded traditions: hide any unclaimed directory row that is already live (by slug, or by the
    // same name test run in the database), so a bad entry from an earlier run does not stay up.
    const ex = await client.query(
      `update public.churches c set deleted_at = now()
        where c.listing_source = 'directory' and c.deleted_at is null
          and not exists (select 1 from public.church_members m where m.church_id = c.id and m.role = 'admin')
          and (c.slug = any($1::text[])
               or (coalesce(c.name, '') || ' ' || coalesce(c.denomination, '')) ~* $2)
        returning c.slug`,
      [excluded.map((x) => x.slug), NOT_SEEDED.source.replaceAll("\\b", "\\y")],
    );
    hidden = ex.rows.length;
    for (const r of ex.rows) console.log(`  HIDDEN ${r.slug}: excluded tradition; soft-deleted`);
    await client.query("commit");
  } catch (e) {
    await client.query("rollback").catch(() => {});
    throw e;
  } finally {
    await client.end();
  }
  console.log(`database: ${inserted} inserted, ${updated} updated, ${left} left alone, ${hidden} hidden (excluded tradition)`);
}

main().catch((e) => {
  console.error(`STOPPED: ${e.message}`);
  process.exit(1);
});
