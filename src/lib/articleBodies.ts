import { useEffect, useState, useSyncExternalStore } from "react";
import { supabase } from "./supabase";
import { fetchCurrentRole, hasRoleAtLeast } from "./reportsApi";
import { wipePaidCopies } from "./articleBodyWipe";
import { BODY_HASH_KEY, OUTLINE_KEY, type ArticleBody, type ArticleKind } from "./articleBodySpec";

/* ============================================================================
 * Article bodies — the app half of the article paywall (sql/061).
 *
 * The bundle carries every article's HEADER only (lib/articleBodySpec.ts, vite-plugin-article-bodies.ts).
 * The body — Snapshot and everything below it — is fetched on open from get_article_body(), which
 * decides on the SERVER whether this account may read it. Nothing here decides access: a locked answer
 * is the database's answer, and the client cannot talk it round.
 *
 * Caching:
 *   - In memory for the session, per article and view. Re-opening an article costs nothing.
 *   - On the device (localStorage, ~1.5 MB, least-recently-read evicted) so an article read once still
 *     opens offline. Written ONLY from an entitled answer; wiped the moment the server says "locked" or
 *     the account signs out, so a device never keeps paid text for someone no longer entitled.
 *   - Offline (or the request fails): the device copy if there is one, else an error with Retry.
 * The offline Bible downloads (lib/offline) are separate and untouched.
 *
 * "View as" (admins only, Robbie 2026-12-01): Free member / Paid member / Admin, per device. Sent to the
 * server as p_view_as, which honours it ONLY for administrators/owners. It can only lower what an admin
 * sees, so a non-admin who plants the setting gains nothing — the server ignores it for them, and the
 * client does not even send it.
 * ========================================================================== */

export type ViewAs = "free" | "paid" | "admin";
export const VIEW_AS_LABELS: Record<ViewAs, string> = { free: "Free member", paid: "Paid member", admin: "Admin" };

const VIEW_AS_KEY = "article-view-as-v1";
const CACHE_PREFIX = "article-body-v1:";
const CACHE_INDEX = "article-body-v1-index";
const CACHE_MAX_CHARS = 1_500_000;

function readViewAs(): ViewAs | null {
  try {
    const v = localStorage.getItem(VIEW_AS_KEY);
    return v === "free" || v === "paid" ? v : null; // "admin" is the same as no setting
  } catch {
    return null;
  }
}

interface AccessState {
  /** The stored "View as" choice. Applied only when `staff` is true. */
  viewAs: ViewAs | null;
  /** administrator or owner, from current_user_role(). Fails closed. */
  staff: boolean;
  userId: string | null;
  /** Bumped whenever cached bodies must be forgotten (view change, sign-out, a locked answer). */
  epoch: number;
  /** False until supabase-js has said whether there is a session at all, so a signed-in reader never
   * sees the guest card flash up before their article loads. */
  resolved: boolean;
}

let access: AccessState = { viewAs: readViewAs(), staff: false, userId: null, epoch: 0, resolved: false };
const listeners = new Set<() => void>();
function setAccess(patch: Partial<AccessState>) {
  access = { ...access, ...patch };
  listeners.forEach((l) => l());
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  startAccessWatch();
  return () => listeners.delete(l);
};
const getSnapshot = () => access;

let watching = false;
/** Called once from main.tsx. Idempotent. */
export function startArticleAccess() {
  startAccessWatch();
}

function startAccessWatch() {
  if (watching) return;
  watching = true;
  supabase.auth.onAuthStateChange((_event, session) => {
    // An anonymous session (the retired "Continue as Guest") is a guest here too, as it is in App.
    const uid = session && !session.user.is_anonymous ? session.user.id : null;
    if (!access.resolved) setAccess({ resolved: true });
    // Signed out (however it happened: Log Out, an expired session, another tab): no paid text stays
    // on the device.
    if (!uid) clearDeviceCache();
    if (uid === access.userId) return;
    // A different account (or none): nothing cached for the last one may be shown to this one.
    memory.clear();
    setAccess({ userId: uid, staff: false, epoch: access.epoch + 1 });
    if (!uid) return;
    // Deferred out of the auth callback (supabase-js can deadlock on a call made inside it).
    setTimeout(() => {
      void fetchCurrentRole().then((role) => {
        if (access.userId === uid) setAccess({ staff: hasRoleAtLeast(role, "administrator") });
      });
    }, 0);
  });
}

/** The whole access snapshot, for other members-only surfaces (lib/gamesAccess.ts). */
export function useAccessSnapshot(): { staff: boolean; viewAs: ViewAs | null; userId: string | null; epoch: number } {
  const s = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  return { staff: s.staff, viewAs: s.staff ? s.viewAs : null, userId: s.userId, epoch: s.epoch };
}

/** The effective "View as" for this session: the stored choice, for an admin only. */
export function useViewAs(): { staff: boolean; viewAs: ViewAs | null } {
  const s = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  return { staff: s.staff, viewAs: s.staff ? s.viewAs : null };
}

export function setViewAs(v: ViewAs) {
  const stored = v === "admin" ? null : v;
  try {
    if (stored) localStorage.setItem(VIEW_AS_KEY, stored);
    else localStorage.removeItem(VIEW_AS_KEY);
  } catch {
    /* Applies for this page load only. */
  }
  memory.clear();
  setAccess({ viewAs: stored, epoch: access.epoch + 1 });
}

/* --------------------------------------------------------------------------
 * Caches
 * ------------------------------------------------------------------------ */

interface Cached {
  body: ArticleBody;
  hash: string | null;
}

/** key = "<view>|<kind>:<id>" */
const memory = new Map<string, Cached>();

function readIndex(): string[] {
  try {
    const raw = localStorage.getItem(CACHE_INDEX);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((k): k is string => typeof k === "string") : [];
  } catch {
    return [];
  }
}

function readDevice(key: string): Cached | null {
  try {
    const raw = localStorage.getItem(CACHE_PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Cached;
    return parsed && typeof parsed.body === "object" && parsed.body ? parsed : null;
  } catch {
    return null;
  }
}

function writeDevice(key: string, value: Cached) {
  try {
    const text = JSON.stringify(value);
    if (text.length > CACHE_MAX_CHARS / 3) return;
    const index = readIndex().filter((k) => k !== key);
    index.push(key);
    // Evict the least recently read until the new entry fits.
    let total = text.length;
    const sizes = index.slice(0, -1).map((k) => localStorage.getItem(CACHE_PREFIX + k)?.length ?? 0);
    total += sizes.reduce((a, b) => a + b, 0);
    while (total > CACHE_MAX_CHARS && index.length > 1) {
      const drop = index.shift()!;
      total -= sizes.shift() ?? 0;
      localStorage.removeItem(CACHE_PREFIX + drop);
    }
    localStorage.setItem(CACHE_PREFIX + key, text);
    localStorage.setItem(CACHE_INDEX, JSON.stringify(index));
  } catch {
    /* Storage full or blocked: the body still shows for this session. */
  }
}

export function clearDeviceCache() {
  // Bodies, the index, member trivia and the last games answer (lib/gamesAccess.ts).
  wipePaidCopies();
}

/* --------------------------------------------------------------------------
 * The hook
 * ------------------------------------------------------------------------ */

export type ArticleBodyState =
  | { status: "loading" }
  | { status: "ready"; body: ArticleBody; offlineCopy: boolean }
  | { status: "locked"; preview: boolean }
  /** No account. get_article_body is not executable by anon (sql/061), so nothing is asked of the
   * server: a guest gets the article's header from the bundle and the prompt to make a free account. */
  | { status: "guest" }
  | { status: "missing" }
  | { status: "error"; offline: boolean; retry: () => void };

interface RpcAnswer {
  entitled?: boolean;
  view?: string;
  body?: ArticleBody | null;
  hash?: string | null;
}

let warnedStale = false;

/**
 * The body of one article, for the panel that shows it. `bundleHash` is the short hash the free
 * record carries (BODY_HASH_KEY): a cached copy whose hash differs is from an older deploy and is
 * used only offline.
 */
export function useArticleBody(kind: ArticleKind, id: string | undefined, bundleHash?: string): ArticleBodyState {
  const s = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const viewAs = s.staff ? s.viewAs : null;
  const key = id ? `${viewAs ?? "self"}|${kind}:${id}` : "";
  const [state, setState] = useState<{ key: string; value: ArticleBodyState }>({ key: "", value: { status: "loading" } });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!id || !s.resolved) return;
    if (!s.userId) {
      setState({ key, value: { status: "guest" } });
      return;
    }
    const hit = memory.get(key);
    if (hit) {
      setState({ key, value: { status: "ready", body: hit.body, offlineCopy: false } });
      return;
    }
    let cancelled = false;
    setState({ key, value: { status: "loading" } });
    const retry = () => setAttempt((n) => n + 1);
    // Device copies are per account: another account on the same device never reads them.
    const deviceKey = `${s.userId ?? "none"}:${kind}:${id}`;
    const fallBack = (offline: boolean) => {
      // The device copy is the reader's own, from an earlier entitled answer — but never offered
      // inside an admin's "Free member" preview, which must look exactly like a free member's screen.
      const local = viewAs === "free" ? null : readDevice(deviceKey);
      if (local) setState({ key, value: { status: "ready", body: local.body, offlineCopy: true } });
      else setState({ key, value: { status: "error", offline, retry } });
    };

    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      fallBack(true);
      return;
    }

    void (async () => {
      try {
        const { data, error } = await supabase.rpc("get_article_body", {
          p_kind: kind,
          p_id: id,
          p_view_as: viewAs,
        });
        if (cancelled) return;
        if (error) throw error;
        const answer = (data ?? {}) as RpcAnswer;
        if (answer.entitled !== true) {
          // The server's answer, not ours. Paid text this account can no longer read leaves the device.
          if (answer.view !== "free") clearDeviceCache();
          memory.clear();
          setState({ key, value: { status: "locked", preview: answer.view === "free" } });
          return;
        }
        if (!answer.body || typeof answer.body !== "object") {
          setState({ key, value: { status: "missing" } });
          return;
        }
        if (!warnedStale && bundleHash && answer.hash && !answer.hash.startsWith(bundleHash)) {
          warnedStale = true;
          console.warn("article-bodies: the database holds a different version of some articles than this build — run the body load (scripts/article-bodies/README.md).");
        }
        const cached = { body: answer.body, hash: answer.hash ?? null };
        memory.set(key, cached);
        if (viewAs !== "free") writeDevice(deviceKey, cached);
        setState({ key, value: { status: "ready", body: answer.body, offlineCopy: false } });
      } catch {
        if (!cancelled) fallBack(typeof navigator !== "undefined" && navigator.onLine === false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // `s.epoch` re-runs the fetch when the view or the account changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, attempt, s.epoch, s.resolved]);

  if (!id) return { status: "loading" };
  return state.key === key ? state.value : { status: "loading" };
}

/** The short body hash a bundled (header-only) record carries. */
export const bundleHashOf = (record: object | null | undefined): string | undefined =>
  record ? ((record as Record<string, unknown>)[BODY_HASH_KEY] as string | undefined) : undefined;

/** What an article contains (labels and counts), carried by the bundled record; undefined in dev. */
export const outlineOfHeader = (record: object | null | undefined): string[] | undefined => {
  const o = record ? (record as Record<string, unknown>)[OUTLINE_KEY] : undefined;
  return Array.isArray(o) ? (o as string[]) : undefined;
};
