// Node-side half of the article paywall (sql/061, src/lib/articleBodySpec.ts).
//
// Loads the REAL data files, the REAL split spec and the REAL trivia generator into Node by bundling
// them with rolldown (the bundler Vite already ships), the same technique as
// scripts/name-linker/loadLinker.mjs and scripts/seo/loadData.mjs. From them it computes, once per
// process:
//
//   rows     — one { kind, id, body, hash } per article: what `article_bodies` must hold.
//   modules  — the replacement source of every data module the app bundle imports, header fields only.
//   questions — the trivia pool, generated from the FULL data at build time, so Bible Trivia keeps
//              every question although the bundle no longer carries the text it was generated from.
//
// Used by vite-plugin-article-bodies.ts (the app bundle) and scripts/article-bodies/build-sql.mjs (the
// data load). Both read the same rows, so the bundle and the table cannot disagree about the cut.

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { rolldown } from "rolldown";

export const REPO_ROOT = path.resolve(fileURLToPath(new URL("../..", import.meta.url)));

/** Every module whose single exported array is article data, and how its records are cut. */
export const DATA_MODULES = [
  { file: "src/data/locations.ts", exportName: "locations", kind: "place" },
  { file: "src/data/pois.ts", exportName: "pois", kind: "site" },
  { file: "src/data/people.ts", exportName: "people", kind: "person" },
  { file: "src/data/topics.ts", exportName: "topics", kind: "topic" },
  { file: "src/data/timelineEvents.ts", exportName: "timelineEvents", kind: "event" },
  { file: "src/data/beliefs/religions.ts", exportName: "worldReligions", kind: "belief" },
  { file: "src/data/beliefs/denominations.ts", exportName: "christianTraditions", kind: "belief" },
];

export const GAME_QUESTIONS_FILE = "src/data/gameQuestions.ts";

const cache = new Map();

async function bundleAndImport(entrySource, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const entryFile = path.join(dir, "entry.ts");
  const outFile = path.join(dir, "bundle.mjs");
  fs.writeFileSync(entryFile, entrySource);
  const build = await rolldown({ input: entryFile, logLevel: "silent" });
  await build.write({ file: outFile, format: "esm" });
  await build.close();
  const mod = await import(pathToFileURL(outFile).href);
  fs.rmSync(dir, { recursive: true, force: true });
  return mod;
}

/** Canonical JSON: keys sorted at every level, undefined dropped. The hash is taken over this, so it
 * does not depend on key order. */
export function canonicalJson(value) {
  const norm = (v) => {
    if (Array.isArray(v)) return v.map(norm);
    if (v && typeof v === "object") {
      const out = {};
      for (const k of Object.keys(v).sort()) if (v[k] !== undefined) out[k] = norm(v[k]);
      return out;
    }
    return v;
  };
  return JSON.stringify(norm(value));
}

export const sha256 = (s) => crypto.createHash("sha256").update(s, "utf8").digest("hex");

/** Loads and computes everything. Cached per process and root. */
export function loadArticleBodies(root = REPO_ROOT) {
  if (cache.has(root)) return cache.get(root);
  const p = (async () => {
    const abs = (f) => JSON.stringify(path.join(root, f.replace(/\.ts$/, "")));
    const entry = [
      ...DATA_MODULES.map((m) => `export { ${m.exportName} } from ${abs(m.file)};`),
      `export { beliefToTopic } from ${abs("src/data/beliefs/index.ts")};`,
      `export { ALL_QUESTIONS } from ${abs(GAME_QUESTIONS_FILE)};`,
      `export * as spec from ${abs("src/lib/articleBodySpec.ts")};`,
    ].join("\n");
    const mod = await bundleAndImport(entry, "capstone-article-bodies-");
    const { spec } = mod;

    const rows = [];
    const hashOf = new Map(); // "kind:id" -> full sha256
    const addRow = (kind, id, body) => {
      const key = `${kind}:${id}`;
      if (hashOf.has(key)) throw new Error(`article-bodies: duplicate article ${key}`);
      const hash = sha256(canonicalJson(body));
      hashOf.set(key, hash);
      rows.push({ kind, id, body, hash });
      return hash;
    };

    // Spanning timeline entries carry their members' summaries (see BodyExtras in the spec).
    const memberSummaries = new Map();
    for (const e of mod.timelineEvents) {
      if (!e.collapsedInto) continue;
      if (!memberSummaries.has(e.collapsedInto)) memberSummaries.set(e.collapsedInto, {});
      memberSummaries.get(e.collapsedInto)[e.id] = e.summary;
    }

    const modules = new Map();
    for (const m of DATA_MODULES) {
      const records = mod[m.exportName];
      if (!Array.isArray(records) || records.length === 0) throw new Error(`article-bodies: ${m.exportName} is empty or missing`);
      let free;
      if (m.kind === "belief") {
        free = records.map((b) => {
          const body = spec.bodyOf("topic", mod.beliefToTopic(b));
          addRow("topic", b.id, body);
          return spec.freeBelief(b);
        });
      } else {
        free = records.map((r) => {
          const body = spec.bodyOf(m.kind, r);
          if (m.kind === "event" && memberSummaries.has(r.id)) body.__extras = { memberSummaries: memberSummaries.get(r.id) };
          const hash = addRow(m.kind, r.id, body);
          return spec.freeRecord(m.kind, r, hash.slice(0, 16));
        });
      }
      // JSON.parse of one string literal: smaller to ship and faster to parse than an object literal.
      modules.set(path.join(root, m.file), `export const ${m.exportName} = JSON.parse(${JSON.stringify(JSON.stringify(free))});\n`);
    }

    rows.sort((a, b) => (a.kind === b.kind ? (a.id < b.id ? -1 : a.id > b.id ? 1 : 0) : a.kind < b.kind ? -1 : 1));

    // Trivia (Robbie, 2026-12-01: "lock trivia for free users too"). A question that quotes ANY article
    // body — a person's or topic's snapshot, a place's notable fact — is a MEMBER question: it lives in
    // `member_trivia` and reaches the app only through get_games_access(). Decided by text overlap, not
    // by which generator wrote it, so a future generator that quotes a body is caught the same way.
    const windows = bodyWindows(rows);
    const freeQuestions = [];
    const memberQuestions = [];
    for (const q of mod.ALL_QUESTIONS) {
      if (overlapsBody(JSON.stringify(q), windows)) {
        const hash = sha256(canonicalJson(q));
        memberQuestions.push({ id: q.id, question: q, hash });
      } else freeQuestions.push(q);
    }
    memberQuestions.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    return { rows, modules, questions: mod.ALL_QUESTIONS, freeQuestions, memberQuestions, spec };
  })();
  cache.set(root, p);
  return p;
}

const WINDOW = 48;

const stringsOf = (v, acc = []) => {
  if (typeof v === "string") acc.push(v);
  else if (Array.isArray(v)) v.forEach((x) => stringsOf(x, acc));
  else if (v && typeof v === "object") Object.values(v).forEach((x) => stringsOf(x, acc));
  return acc;
};

/** Every 48-character window of every body string, at a stride of 24 — any run of 72+ characters
 * copied from a body contains at least one of them. */
export function bodyWindows(rows) {
  const set = new Set();
  for (const r of rows) for (const s of stringsOf(r.body)) for (let i = 0; i + WINDOW <= s.length; i += 24) set.add(s.slice(i, i + WINDOW));
  return set;
}

/** Does `text` contain any window of `windows`? Checked at every position. */
export function overlapsBody(text, windows) {
  for (let i = 0; i + WINDOW <= text.length; i++) if (windows.has(text.slice(i, i + WINDOW))) return true;
  return false;
}

/** One digest over every (kind, id, hash), in the same order Postgres sorts them in verify-061: lets
 * a single number say "the table holds exactly what this commit's bundle expects". */
export function setDigest(rows) {
  return crypto
    .createHash("md5")
    .update(rows.map((r) => `${r.kind}:${r.id}:${r.hash}`).join(","), "utf8")
    .digest("hex");
}

/** Every string that must NOT be in a built app: a sentence of every article body (except one also in
 * a free trivia question, which cannot be a body quote by construction) and of every member trivia
 * question. One list for the build's own check and for check-dist. */
export function allProbes(result) {
  const out = probeStrings(result.rows, JSON.stringify(result.freeQuestions));
  // For a member question: the first run of its text that is copied from an article body (the reason
  // it is a member question), not its keywords or choices, which repeat header data on purpose.
  const windows = bodyWindows(result.rows);
  for (const m of result.memberQuestions) {
    let text = null;
    for (const t of stringsOf(m.question)) {
      for (let i = 0; i + WINDOW <= t.length && !text; i++) {
        const w = t.slice(i, i + WINDOW);
        if (windows.has(w) && !/["\\\n]/.test(w)) text = w;
      }
      if (text) break;
    }
    if (text) out.push({ key: `trivia:${m.id}`, text });
  }
  return out;
}

/**
 * Distinctive sentences of body text to look for in a built bundle: for each body, its longest string
 * field (a Dig Deeper paragraph, a life-story paragraph, a history fact) that does not also appear in
 * `allowed` (the precomputed trivia pool, which by design quotes some snapshots — see the README), cut
 * to 80 characters from its middle so JSON escaping at either end cannot hide it.
 */
export function probeStrings(rows, allowed = "") {
  const out = [];
  const strings = (v, acc) => {
    if (typeof v === "string") acc.push(v);
    else if (Array.isArray(v)) v.forEach((x) => strings(x, acc));
    else if (v && typeof v === "object") Object.values(v).forEach((x) => strings(x, acc));
    return acc;
  };
  for (const r of rows) {
    const candidates = strings(r.body, [])
      .filter((s) => s.length >= 120 && !/["\\\n]/.test(s))
      .sort((a, b) => b.length - a.length)
      .map((s) => s.slice(Math.floor(s.length / 2) - 40, Math.floor(s.length / 2) + 40));
    const text = candidates.find((t) => !allowed.includes(t));
    if (text) out.push({ key: `${r.kind}:${r.id}`, text });
  }
  return out;
}
