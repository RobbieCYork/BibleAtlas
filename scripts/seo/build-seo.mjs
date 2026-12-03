#!/usr/bin/env node
// Pre-renders the public article site and the sitemap from the real data files.
//
//   node scripts/seo/build-seo.mjs [outDir]     default outDir: dist
//
// It runs automatically at the end of every `vite build` (see vite-plugin-seo.ts), which is the
// point: the sitemap and the pages are derived from `src/data/*.ts` on every build, so they cannot
// drift from the data the way a hand-maintained sitemap does. Adding a record to a data file
// publishes its page; deleting one unpublishes it. There is no second list to remember.
//
// WHY PRE-RENDER RATHER THAN SSR THIS APP
// The five data sets are static TypeScript compiled into the client bundle — there is no database
// read and no per-request state behind an article, so nothing about these pages needs a server.
// Standing up vike/vite-plugin-ssr instead would mean giving `App.tsx` — 1,800 lines built around
// MapLibre, a Supabase session, localStorage read at module scope and a full-screen auth gate — a
// server-rendered entry point, which is a rewrite of the app, not an SEO change. Emitting plain
// documents from the same arrays gets a crawler the same words at a fraction of the risk.
//
// WHY THESE PAGES ARE NOT THE APP
// The output carries no script tag, no Supabase client and no session, and `App.tsx` is untouched:
// there is no pathname check placed ahead of `if (showAuthGate) return <AuthGate />`. The public
// surface is a set of build artefacts sitting beside the app, not a branch inside it, so it cannot
// be widened by accident — widening it would mean adding a data set to KINDS in site.mjs on
// purpose. Personal data (notes, highlights, posts, groups, messages, profiles, admin) lives behind
// Supabase RLS and is never read here; this generator only ever touches `src/data/*.ts`.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadData, REPO_ROOT } from "./loadData.mjs";
import { KINDS, ORIGIN, absolute, fileForPath, indexPath, itemPath } from "./site.mjs";
import {
  aboutPage,
  deleteAccountPage,
  eventPage,
  hubPage,
  indexPage,
  legalPage,
  supportPage,
  locationPage,
  makeLinkifier,
  personPage,
  poiPage,
  topicPage,
  beliefPage,
} from "./render.mjs";

const RENDERERS = {
  locations: locationPage,
  pois: poiPage,
  people: personPage,
  topics: topicPage,
  beliefTopics: beliefPage,
  timelineEvents: eventPage,
};

/** The one-line blurb under each entry on an index page — the record's own words, never invented. */
const DESCRIBERS = {
  locations: (r) => r.history?.notableFacts?.[0] ?? `${r.category}${r.modernName ? `, today ${r.modernName}` : ""}`,
  pois: (r) => r.description,
  people: (r) => r.role,
  topics: (r) => r.summary,
  beliefTopics: (r) => `${r.role} — ${r.summary}`,
  timelineEvents: (r) => `${r.dateLabel} — ${r.summary}`,
};

const write = (outDir, relPath, contents) => {
  const full = path.join(outDir, relPath);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, contents);
};

/** A window of neighbours around a record, wrapping at the ends, so every article links onward to
 * others of its kind. A crawler that reaches any one page can walk the whole set from there even if
 * it never loads an index page. */
function siblingsFor(records, i, item, span = 8) {
  const out = [];
  for (let k = 1; out.length < Math.min(span, records.length - 1); k++) {
    const r = records[(i + k) % records.length];
    if (r.id === records[i].id) break;
    out.push({ name: r.name ?? r.title, href: itemPath(item, r.id) });
  }
  return out;
}

/**
 * `supabase` ({ url, anonKey }) is only for /about's saved-text loader (render.mjs, aboutPage). It is
 * optional: without it /about is emitted with the built-in text and no script, exactly as before.
 * vite-plugin-seo.ts passes the build's own VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY — the public
 * values already in the app bundle.
 */
export async function generateSeo(outDir, { supabase = null } = {}) {
  const data = await loadData();
  const sets = Object.fromEntries(KINDS.map((k) => [k.key, data[k.key]]));

  // Only ever link at a page this same run emits — a dangling internal link is worse than plain text.
  const idsByLinkKind = new Map(KINDS.map((k) => [k.linkKind, new Set(sets[k.key].map((r) => r.id))]));
  const itemByLinkKind = new Map(KINDS.map((k) => [k.linkKind, k.item]));
  const urlFor = (linkKind, id) =>
    idsByLinkKind.get(linkKind)?.has(id) ? itemPath(itemByLinkKind.get(linkKind), id) : null;
  const linkify = makeLinkifier(data.computeLinkAnnotations, urlFor);
  // A record's display name by kind and id, for hand-written cross-references (`relatedIds` on the
  // Religions and Denominations records) that need a label as well as a URL.
  const namesByLinkKind = new Map(
    KINDS.map((k) => [k.linkKind, new Map(sets[k.key].map((r) => [r.id, r.name ?? r.title]))])
  );
  const nameFor = (linkKind, id) => namesByLinkKind.get(linkKind)?.get(id) ?? null;

  const urls = ["/", "/about", "/delete-account", "/terms", "/privacy", "/support"];
  let pages = 0;

  // THE LIBRARY IS BEHIND SIGN-IN (Robbie, 2026-11-30). The article, index and hub pages below are no
  // longer emitted, so nothing under /library, /places, /sites, /people, /topics, /religions, /events
  // or /place|site|person|topic|religion|event/<id> exists as a public static document, and none is in
  // the sitemap. Those paths are rewritten to the app shell in vercel.json, which shows the sign-in
  // screen to a signed-out visitor. The renderers stay so the link-snapshot suite keeps running.
  const PUBLISH_LIBRARY = false;
  for (const kind of PUBLISH_LIBRARY ? KINDS : []) {
    const records = sets[kind.key];
    const render = RENDERERS[kind.key];
    records.forEach((record, i) => {
      const p = itemPath(kind.item, record.id);
      // `urlFor` rides along with `linkify` so a renderer can resolve an explicit cross-reference —
      // a discovery's `findSiteId` pointing at the Location or POI it was dug out of — under the
      // same rule the linkifier already follows: it returns null for a record this run did not
      // emit, so a stale id renders as plain text instead of a dead link.
      write(outDir, fileForPath(p), render(record, { linkify, urlFor, nameFor, datingDebate: data.datingDebate, personEvidence: data.personEvidence, personLikeness: data.personLikeness, siblings: siblingsFor(records, i, kind.item) }));
      urls.push(p);
      pages++;
    });
    const ip = indexPath(kind.index);
    write(outDir, fileForPath(ip), indexPage(kind, records, DESCRIBERS[kind.key]));
    urls.push(ip);
    pages++;
  }

  // The ids that exist behind each article URL (/person/<id> ...), for the front door's not-found
  // check (src/main.tsx): a junk /topic/zzzz must say "not found" instead of showing the landing page.
  // Ids only, no text; they are already in the app bundle.
  const libraryIds = {};
  for (const k of KINDS) libraryIds[k.item] = sets[k.key].map((r) => r.id);
  write(outDir, "library-ids.json", JSON.stringify(libraryIds));

  const counts = Object.fromEntries(KINDS.map((k) => [k.key, sets[k.key].length]));
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  if (PUBLISH_LIBRARY) {
    write(outDir, fileForPath("/library"), hubPage(counts, total));
    pages++;
  }

  // About Capstone Bible, for readers without an account. The app shows the same words from the same
  // module (src/data/aboutPage.ts) in AboutView. Linked from the sign-in card and every footer. When
  // the owner has saved new words (sql/051), the page's one small loader swaps them in — see aboutPage.
  write(outDir, fileForPath("/about"), aboutPage(data.aboutContent, supabase));
  pages++;

  // Google Play rejects an app that has no account-deletion route reachable without installing it,
  // and GDPR/CCPA require one whether or not a store is asking. This is that route: a public page,
  // no script, no session, generated from the same notice the in-app confirmation shows so the two
  // cannot say different things. Linked from every page's footer.
  write(outDir, fileForPath("/delete-account"), deleteAccountPage(data.accountDeletionNotice));
  pages++;

  // The Terms of Service and Privacy Policy. Public for the same reason as the deletion page — a
  // person deciding whether to sign up, and an app-store reviewer, must be able to read both without
  // an account — and generated from src/data/legalDocuments.ts so there is one copy of the words.
  const legal = data.legalDocuments;
  write(outDir, fileForPath("/terms"), legalPage(legal.TERMS_OF_SERVICE, { path: "/terms", effectiveDate: legal.TERMS_EFFECTIVE_DATE }));
  write(outDir, fileForPath("/privacy"), legalPage(legal.PRIVACY_POLICY, { path: "/privacy", effectiveDate: legal.PRIVACY_EFFECTIVE_DATE }));
  pages += 2;

  // The Support page: the "Support URL" required by App Store Connect and Play Console. Generated from
  // src/data/supportPage.ts so the FAQ and the Terms / Privacy / deletion pages cannot drift apart.
  write(outDir, fileForPath("/support"), supportPage(data.supportPage.SUPPORT_PAGE));
  pages++;

  // One sitemap file: 880-odd URLs is far inside the 50,000-URL / 50 MB limit, so an index would be
  // a second thing to keep in step for no benefit. No <lastmod>, <priority> or <changefreq> — we
  // have no per-record modification date, and inventing one is exactly the sort of padding that
  // teaches a crawler to ignore the file.
  const sitemap = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls
    .map((u) => `  <url><loc>${absolute(u === "/" ? "/" : u)}</loc></url>`)
    .join("\n")}\n</urlset>\n`;
  write(outDir, "sitemap.xml", sitemap);

  return { pages, urls: urls.length, counts, total };
}

// Run directly: `node scripts/seo/build-seo.mjs [outDir]`
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const outDir = path.resolve(process.argv[2] ?? path.join(REPO_ROOT, "dist"));
  const started = Date.now();
  const env = process.env;
  const result = await generateSeo(outDir, {
    supabase: env.VITE_SUPABASE_URL && env.VITE_SUPABASE_ANON_KEY ? { url: env.VITE_SUPABASE_URL, anonKey: env.VITE_SUPABASE_ANON_KEY } : null,
  });
  console.log(
    `seo: ${result.pages} pages + sitemap.xml (${result.urls} urls) → ${outDir} in ${Date.now() - started}ms`
  );
  console.log(`     ${Object.entries(result.counts).map(([k, v]) => `${k} ${v}`).join(", ")} · ${ORIGIN}`);
}
