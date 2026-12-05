/**
 * articleBodySpec.ts — WHERE EVERY ARTICLE IS CUT IN TWO, in one place (sql/061).
 *
 * Robbie, 2026-12-01: "On articles, we're only going to show what's above the snapshot for
 * non-paying members", then "Do what's needed to make it a real paywall." So:
 *
 *   HEADER (ships in the app bundle, always free): title, subtitle (role / category / tag / era),
 *     pronunciation, dates and their certainty chip, also called / known as, modern location and
 *     the Google Maps link, plus everything the map, the timeline, search-by-name, the name linker
 *     and the games need to work (ids, names, matchNames, coordinates, years, lanes...).
 *   BODY (lives in `article_bodies` in Supabase, served only by get_article_body()): the Snapshot
 *     and EVERYTHING below it — Bible references, quotes, Reflect, Dig Deeper, history, archaeology,
 *     evidence, facts blocks, dating notes, sources, further reading.
 *
 * Imported by three things, which is the point of it existing once:
 *   1. vite-plugin-article-bodies.ts — replaces the data modules in the app bundle with
 *      `freeRecord()` of every record, so no body text is in any file a browser can download;
 *   2. scripts/article-bodies/build-sql.mjs — writes the `article_bodies` rows from `bodyOf()`;
 *   3. the app (src/lib/articleBodies.ts) — merges a fetched body back onto the free record.
 * A field moved across the line here moves in all three at once. Nothing else may hard-code the list.
 *
 * Types-only imports: the plugin and the scripts bundle this file with rolldown into Node.
 */
import type { Location, Person, PointOfInterest, TimelineEvent, Topic } from "../data/types";
import type { BeliefRecord } from "../data/beliefs/types";

/** Same vocabulary as `article_reads.kind` (sql/041) and ArticleKind in lib/articleReads.ts. */
export type ArticleKind = "place" | "site" | "person" | "topic" | "event";

export const ARTICLE_KINDS: readonly ArticleKind[] = ["place", "site", "person", "topic", "event"];

export interface RecordByKind {
  place: Location;
  site: PointOfInterest;
  person: Person;
  topic: Topic;
  event: TimelineEvent;
}

/**
 * The body keys of each record type: every top-level field rendered from the Snapshot down.
 * Everything not listed is header / structural data and stays in the bundle.
 */
export const BODY_KEYS = {
  place: ["verses", "reflectionPrompt", "history", "archaeology", "sources"],
  site: ["description", "reflectionPrompt", "archaeology", "sources"],
  person: [
    "summary",
    "verses",
    "quotes",
    "reflectionPrompt",
    "lifeStory",
    "occupation",
    "placesLived",
    "controversies",
    "lifespanDatingNotes",
    "extraBiblicalReferences",
    "noExtraBiblicalRecordNote",
    "sources",
  ],
  topic: ["summary", "verses", "sections", "sources", "discovery", "manuscript", "belief", "citations", "reflectionPrompt"],
  event: ["summary", "article", "datingNotes", "scriptureRefs", "externalRefs", "sources"],
} as const satisfies { [K in ArticleKind]: readonly (keyof RecordByKind[K])[] };

/** Build-time extras a body carries that are not fields of the record itself. */
export interface BodyExtras {
  /** Spanning timeline entries list their members with each member's summary. The members'
   * summaries are body text too, so the spanning entry's body carries them. */
  memberSummaries?: Record<string, string>;
}

export type ArticleBody = Record<string, unknown> & { __extras?: BodyExtras };

/** The free record carries a short hash of its body under this key, so a cached body from an older
 * deploy can be recognised. Never authored, never in src/data. */
export const BODY_HASH_KEY = "__bh" as const;

/** The free record also carries a short OUTLINE of what its body holds: fixed labels and counts only
 * ("Snapshot", "6 Bible references"), never any authored text. It lets a guest see what an article
 * contains without the body. Built from the record at build time, by outlineOf(). */
export const OUTLINE_KEY = "__outline" as const;

type AnyRecord = Record<string, unknown>;

/** The body of one record: exactly its body keys, those it has. Key order follows the record. */
export function bodyOf<K extends ArticleKind>(kind: K, record: RecordByKind[K]): ArticleBody {
  const keys = new Set<string>(BODY_KEYS[kind]);
  const out: ArticleBody = {};
  for (const [k, v] of Object.entries(record as unknown as AnyRecord)) if (keys.has(k)) out[k] = v;
  return out;
}

const len = (v: unknown): number => (Array.isArray(v) ? v.length : 0);
const has = (v: unknown): boolean => (typeof v === "string" ? v.trim().length > 0 : v != null && (!Array.isArray(v) || v.length > 0));
const n = (count: number, one: string, many = one + "s") => `${count} ${count === 1 ? one : many}`;

/** What a record's body contains, as labels and counts only (see OUTLINE_KEY). No authored text. */
export function outlineOf(kind: ArticleKind, record: AnyRecord): string[] {
  const out: string[] = ["Snapshot"];
  const add = (cond: boolean, label: string) => {
    if (cond) out.push(label);
  };
  switch (kind) {
    case "place": {
      const hist = (record.history ?? {}) as AnyRecord;
      add(len(hist.rulers) > 0, "Rulers");
      add(len(record.verses) > 0, n(len(record.verses), "Bible reference"));
      add(has(record.reflectionPrompt), "Reflect");
      add(has(record.archaeology), "Archaeology");
      break;
    }
    case "site":
      add(len((record.archaeology as AnyRecord | undefined)?.photos) > 0, n(len((record.archaeology as AnyRecord).photos), "photo"));
      add(has(record.reflectionPrompt), "Reflect");
      break;
    case "person":
      add(len(record.verses) > 0, n(len(record.verses), "Bible reference"));
      add(len(record.quotes) > 0, n(len(record.quotes), "quote"));
      add(len(record.lifeStory) > 0, "Life story");
      add(len(record.placesLived) > 0, "Places lived");
      add(has(record.reflectionPrompt), "Reflect");
      add(len(record.extraBiblicalReferences) > 0, "Outside sources");
      break;
    case "topic":
      add(len(record.sections) > 0, n(len(record.sections), "section"));
      add(len(record.verses) > 0, n(len(record.verses), "Bible reference"));
      add(has(record.reflectionPrompt), "Reflect");
      break;
    case "event":
      add(has(record.article), "Full article");
      add(len(record.scriptureRefs) > 0, n(len(record.scriptureRefs), "Bible reference"));
      add(has(record.datingNotes), "Dating notes");
      break;
  }
  return out;
}

/**
 * The record as it ships in the app bundle: header fields only, plus inert placeholders for the
 * REQUIRED body fields, so code that still reads one (search, share cards, the custom map) gets an
 * empty value instead of a crash. Contains no body text.
 */
export function freeRecord<K extends ArticleKind>(kind: K, record: RecordByKind[K], bodyHash: string): AnyRecord {
  const keys = new Set<string>(BODY_KEYS[kind]);
  const free: AnyRecord = {};
  for (const [k, v] of Object.entries(record as unknown as AnyRecord)) if (!keys.has(k)) free[k] = v;
  switch (kind) {
    case "place":
      free.verses = [];
      free.history = { notableFacts: [] };
      break;
    case "site":
      free.description = "";
      free.archaeology = { note: "", photos: [] };
      break;
    case "person":
      free.summary = "";
      free.verses = [];
      free.lifeStory = [];
      break;
    case "topic":
      free.summary = "";
      free.verses = [];
      free.sections = [];
      break;
    case "event":
      free.summary = "";
      free.article = "";
      break;
  }
  free[BODY_HASH_KEY] = bodyHash;
  free[OUTLINE_KEY] = outlineOf(kind, record as unknown as AnyRecord);
  return free;
}

/** Keys of a BeliefRecord that stay in the bundle: what the Articles page, search, the topic header
 * and the "related" list need. Everything else of a belief record is body (it rides inside the
 * belief topic's body as `belief`). */
const BELIEF_FREE_KEYS = new Set(["id", "name", "alternateNames", "area", "noBibleLinks", "group", "role", "relatedIds"]);

/** A belief record as it ships in the bundle, shaped so `beliefToTopic()` builds a topic with no body. */
export function freeBelief(record: BeliefRecord): AnyRecord {
  const free: AnyRecord = {};
  for (const [k, v] of Object.entries(record as unknown as AnyRecord)) if (BELIEF_FREE_KEYS.has(k)) free[k] = v;
  Object.assign(free, {
    summary: "",
    selfDescription: "",
    evangelicalFraming: "",
    distinctives: [],
    beliefs: [],
    practices: [],
    structure: [],
    relationships: [],
    evangelicalView: { agreements: [], disagreements: [] },
    ownAnswer: [],
    answeredBy: "",
    sources: [],
  });
  return free;
}

/** Merges a fetched body back onto the free record the app holds. */
export function mergeBody<T extends object>(free: T, body: ArticleBody): T {
  const { __extras: _extras, ...fields } = body;
  void _extras;
  return { ...free, ...fields } as T;
}
