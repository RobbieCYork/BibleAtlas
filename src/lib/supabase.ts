import { createClient, type Session } from "@supabase/supabase-js";

const REMEMBER_ME_KEY = "bible-atlas-remember-me";

/** Whether the current login session should persist across browser restarts (localStorage) or only
 * for this tab session (sessionStorage) — set by the "Remember me" checkbox at login time. */
function getRememberMe(): boolean {
  return localStorage.getItem(REMEMBER_ME_KEY) !== "false";
}

export const isRememberMe = () => getRememberMe();

/** Call before signing in/up so the session that Supabase is about to write lands in the right place. */
export function setRememberMe(remember: boolean) {
  localStorage.setItem(REMEMBER_ME_KEY, String(remember));
}

/** Routes Supabase's session storage to localStorage or sessionStorage per the "Remember me" choice,
 * instead of the SDK's default of always using localStorage. Clears any stale copy in the other store
 * so switching the preference doesn't leave a duplicate/expired session token behind. */
const rememberAwareStorage = {
  getItem: (key: string) => (getRememberMe() ? window.localStorage : window.sessionStorage).getItem(key),
  setItem: (key: string, value: string) => {
    const remember = getRememberMe();
    (remember ? window.localStorage : window.sessionStorage).setItem(key, value);
    (remember ? window.sessionStorage : window.localStorage).removeItem(key);
  },
  removeItem: (key: string) => {
    window.localStorage.removeItem(key);
    window.sessionStorage.removeItem(key);
  },
};

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL;
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;

/**
 * A request that would reach the database signed in as nobody, from a device that is signed in.
 *
 * supabase-js sends the public anon key in place of the reader's token whenever it has no session to
 * hand — including when renewing an expired token failed for a reason it treats as temporary (a
 * dropped connection as an iPhone wakes the page, a slow network). It keeps the saved session in that
 * case, so the app (see storedSession, used for offline reading) still shows the reader as signed in,
 * while row-level security answers every one of their reads with nothing: no name, no photo, no
 * notes, no chapters read, not an admin. Nothing errors, so nothing says why. That is what readers
 * saw on 2026-11-30.
 *
 * So while a session is saved on this device, a database request carrying only the anon key is never
 * sent: it fails like a dropped connection (screens treat it as "couldn't load", not as "you have
 * nothing"), and the token renewal is retried. Once it succeeds the page reloads, once, so every
 * screen loads again with the reader's own token. If the server refuses the renewal outright,
 * supabase-js removes the session and signs out, and the sign-in screen appears.
 */
const ANON_BEARER = `Bearer ${SUPABASE_ANON_KEY}`;
let heldWhileSignedIn = false;
let renewTimer: number | undefined;

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

/** Asks supabase-js to renew the token again. getSession() retries an expired token's renewal, and a
 * success is announced as TOKEN_REFRESHED (handled below). Deferred so it never runs inside a fetch
 * that supabase-js itself is waiting on. */
function scheduleRenewal(delayMs: number) {
  if (renewTimer !== undefined) return;
  renewTimer = window.setTimeout(() => {
    renewTimer = undefined;
    if (!storedSession() || !navigator.onLine) return;
    void supabase.auth.getSession().then(({ data }) => {
      if (!data.session && storedSession()) scheduleRenewal(Math.min(delayMs * 2, 60_000));
    });
  }, delayMs);
}

function signedInAwareFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = requestUrl(input);
  if (!url.includes("/auth/v1/")) {
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    if (headers.get("Authorization") === ANON_BEARER && storedSession()) {
      if (navigator.onLine) heldWhileSignedIn = true;
      scheduleRenewal(2000);
      return Promise.reject(new TypeError("Not sent: this device's sign-in has not been renewed yet"));
    }
  }
  const sent = fetchWithTimeout(url, input, init);
  if (url.includes("/rest/v1/")) void sent.then((res) => (res.status === 401 ? reportRefusedToken(res, init) : undefined), () => {});
  return sent;
}

/**
 * Diagnostics for 2026-11-30: the database refuses this device's sign-in token (401) while the sign-in
 * server accepts it. Once per page load, records why, as an anonymous usage event: the database's
 * error code and message, and the token's timing and type claims. Never the token, never the user id.
 */
let refusalReported = false;
function decodeJwtPart(part: string | undefined): Record<string, unknown> | null {
  try {
    const b64 = (part ?? "").replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(atob(b64 + "===".slice((b64.length + 3) % 4))) as Record<string, unknown>;
  } catch {
    return null;
  }
}
async function reportRefusedToken(res: Response, init?: RequestInit) {
  if (refusalReported) return;
  refusalReported = true;
  try {
    const body = (await res.clone().json().catch(() => ({}))) as Record<string, unknown>;
    const bearer = (new Headers(init?.headers).get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    const [h, p] = bearer.split(".");
    const head = decodeJwtPart(h);
    const claims = decodeJwtPart(p);
    const stored = storedSession();
    // analytics_track keeps props up to 512 bytes, so the keys are short.
    const props = {
      c: String(body.code ?? ""),
      m: String(body.message ?? "").slice(0, 60),
      d: String(body.details ?? "").slice(0, 70),
      n: bearer ? bearer.split(".").length : 0,
      ak: bearer === SUPABASE_ANON_KEY,
      alg: String(head?.alg ?? ""),
      kid: String(head?.kid ?? "").slice(0, 8),
      exp: Number(claims?.exp ?? 0),
      iat: Number(claims?.iat ?? 0),
      now: Math.floor(Date.now() / 1000),
      aud: String(claims?.aud ?? "").slice(0, 20),
      role: String(claims?.role ?? "").slice(0, 20),
      sid: !!claims?.session_id,
      sub: !!stored && claims?.sub === stored.user.id,
      same: !!stored && stored.access_token === bearer,
      sexp: stored?.expires_at ?? 0,
      pwa: typeof matchMedia === "function" && matchMedia("(display-mode: standalone)").matches,
    };
    await fetch(`${SUPABASE_URL}/rest/v1/rpc/analytics_track`, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` },
      body: JSON.stringify({ p_session_id: crypto.randomUUID(), p_events: [{ e: "diag.rest401", p: props }] }),
    });
  } catch {
    // diagnostics only
  }
}

/** Sign-in and database requests give up after this long instead of waiting forever. On an iPhone a
 * request that was in flight when the phone slept can never settle; when that request is the token
 * renewal, supabase-js makes every later request wait on it, and every screen says "Loading…" until
 * the app is force-quit. Failing it lets supabase-js retry. File uploads (Storage) are left alone. */
const REQUEST_TIMEOUT_MS = 20_000;

function fetchWithTimeout(url: string, input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  if (!url.includes("/auth/v1/") && !url.includes("/rest/v1/")) return fetch(input, init);
  const controller = new AbortController();
  const outer = init?.signal ?? (input instanceof Request ? input.signal : undefined);
  if (outer?.aborted) controller.abort(outer.reason);
  else outer?.addEventListener("abort", () => controller.abort(outer.reason), { once: true });
  const timer = window.setTimeout(() => controller.abort(new TypeError("Request timed out")), REQUEST_TIMEOUT_MS);
  return fetch(input, { ...init, signal: controller.signal }).finally(() => window.clearTimeout(timer));
}

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { storage: rememberAwareStorage },
  global: { fetch: signedInAwareFetch },
});

const RELOAD_GUARD_KEY = "capstone-session-renewed-reload";

/** Reload once the token is renewed, if anything was held back while it was not — the screens that
 * asked already gave up, and none of them refetch when only the token changes. At most once in ten
 * minutes, so a renewal that keeps flapping can never loop the page. */
function reloadAfterRenewal() {
  try {
    const last = Number(window.sessionStorage.getItem(RELOAD_GUARD_KEY) ?? 0);
    if (Date.now() - last < 10 * 60_000) return;
    window.sessionStorage.setItem(RELOAD_GUARD_KEY, String(Date.now()));
  } catch {
    // No sessionStorage: reload anyway; heldWhileSignedIn is cleared first, so it is still once.
  }
  window.location.reload();
}

supabase.auth.onAuthStateChange((event, session) => {
  if (session && heldWhileSignedIn && (event === "TOKEN_REFRESHED" || event === "SIGNED_IN")) {
    heldWhileSignedIn = false;
    reloadAfterRenewal();
  }
  if (event === "SIGNED_OUT") heldWhileSignedIn = false;
});

if (typeof window !== "undefined") {
  window.addEventListener("online", () => {
    if (storedSession()) scheduleRenewal(0);
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && heldWhileSignedIn) scheduleRenewal(0);
  });
}

/** The key supabase-js stores the session under (its own default, derived from the project URL). */
const authStorageKey = () => `sb-${new URL(SUPABASE_URL).hostname.split(".")[0]}-auth-token`;

/**
 * The signed-in session still saved on this device, or null.
 *
 * With no connection supabase-js cannot renew an access token that has expired, and reports "no
 * session" — which would put the sign-in screen in front of a reader who is signed in and only
 * wants to read. It keeps the saved session in that case and removes it when the session is really
 * over (signed out, or the server refused to renew it). So: still saved means still signed in. This
 * opens the app's screens only; every read and write on the server still needs a valid token.
 */
export function storedSession(): Session | null {
  try {
    const raw = rememberAwareStorage.getItem(authStorageKey());
    const s = raw ? (JSON.parse(raw) as Session) : null;
    return s?.access_token && s.refresh_token && s.user?.id && !s.user.is_anonymous ? s : null;
  } catch {
    return null;
  }
}

/** Drops the saved session without asking the server — only for signing out with no connection (see
 * lib/offline/signOut.ts). */
export function removeStoredSession(): void {
  rememberAwareStorage.removeItem(authStorageKey());
}

// Kept in sync with the current session so flushReadingTimeReliably (below) can fire synchronously
// during page teardown, when there's no time to await supabase.auth.getSession().
let cachedAccessToken: string | null = null;
supabase.auth.onAuthStateChange((_event, session) => {
  cachedAccessToken = session?.access_token ?? null;
});
supabase.auth.getSession().then(({ data }) => {
  cachedAccessToken = data.session?.access_token ?? null;
});

/** Reports reading-time seconds via a raw `fetch(..., { keepalive: true })` instead of the normal
 * supabase-js client — used only when the page might be unloading (tab closing, a hard reload, a PWA
 * update swapping in a new build) since an ordinary fetch can be silently cancelled mid-flight during
 * teardown, but a keepalive one is guaranteed to still be sent. Silently no-ops without a cached
 * token (e.g. auth hasn't finished loading yet) — losing a few seconds here is an acceptable tradeoff
 * for never throwing or blocking while the page is closing. */
export function flushReadingTimeReliably(seconds: number) {
  const whole = Math.round(seconds);
  if (whole <= 0 || !cachedAccessToken) return;
  fetch(`${SUPABASE_URL}/rest/v1/rpc/increment_reading_time`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${cachedAccessToken}`,
    },
    body: JSON.stringify({ p_seconds: whole }),
    keepalive: true,
  }).catch(() => {});
}

export interface ReadingProgress {
  book: string;
  chapter: number;
  translation: string;
}

/** One completed chapter, toggled from the "Mark chapter as read" control in the Bible panel.
 * Distinct from ReadingProgress above, which tracks only the single most-recent position, not history. */
export interface ChapterRead {
  user_id: string;
  book: string;
  chapter: number;
  read_at: string;
}

export const HIGHLIGHT_COLORS = ["yellow", "green", "blue", "pink"] as const;
export type NamedHighlightColor = (typeof HIGHLIGHT_COLORS)[number];
/** A reader-picked colour, stored in the same `highlights.color` text column as the four names:
 * `#rrggbb@NN` (lowercase hex, NN = opacity percent 1-100), e.g. `#3a7bd5@60`. The column has no
 * CHECK/enum, so no migration. Parse and validate ONLY through lib/highlightColor.ts. */
export type CustomHighlightColor = `#${string}@${number}`;
export type HighlightColor = NamedHighlightColor | CustomHighlightColor;

/** start_verse === end_verse for a highlight entirely within one verse; a span across verses has
 * start_offset relative to start_verse's text and end_offset relative to end_verse's text — verses
 * strictly between the two are covered in full. */
export interface Highlight {
  id: string;
  book: string;
  chapter: number;
  start_verse: number;
  end_verse: number;
  translation: string;
  start_offset: number;
  end_offset: number;
  color: HighlightColor;
}

export interface Note {
  id: string;
  book: string;
  chapter: number;
  start_verse: number;
  end_verse: number;
  translation: string;
  quoted_text: string | null;
  /** Exact character offsets the quoted text was captured from (start_offset relative to start_verse's
   * text, end_offset relative to end_verse's text — same coordinate system as Highlight). Null for
   * notes saved before this was tracked, which can't be one-tap highlighted from My Notes. */
  quoted_start_offset: number | null;
  quoted_end_offset: number | null;
  note_text: string;
  created_at: string;
  updated_at: string;
  /** When true, this note shows as a post on the owner's profile and friends can comment on it —
   * defaults to false so notes stay private unless the reader deliberately shares one. */
  is_public: boolean;
}

export interface NoteComment {
  id: string;
  note_id: string;
  author_id: string;
  body: string;
  created_at: string;
}

/** A standalone status update for "My Posts" — unlike Note, not anchored to any Bible passage, so
 * it can carry photos/video and tagged friends instead. See sql/008_posts.sql. */
export interface Post {
  id: string;
  user_id: string;
  body: string;
  image_urls: string[];
  video_url: string | null;
  tagged_user_ids: string[];
  is_public: boolean;
  created_at: string;
  /** Added by sql/015_posts_updated_at.sql and backfilled to created_at, so a post that was never
   * revised reads as unrevised — see isEdited(). */
  updated_at: string;
}

export interface PostComment {
  id: string;
  post_id: string;
  author_id: string;
  body: string;
  created_at: string;
}

export interface Tag {
  id: string;
  name: string;
  created_at: string;
}

/** A standalone saved document (unlike Note, not anchored to a specific verse) — one per sermon,
 * browsable as a list, each started fresh rather than appended to an ongoing one. */
export interface SermonNote {
  id: string;
  user_id: string;
  title: string;
  speaker: string | null;
  scripture_ref: string | null;
  body: string;
  created_at: string;
  updated_at: string;

  // --- Provenance, added by sql/033 (Capstone for Churches). Five nullable columns and NOT ONE
  // new policy — the table's RLS stays `auth.uid() = user_id`, which is what makes "a church can
  // never delete or alter a member's notes" a fact about the schema rather than a promise about
  // the UI. Null on every note that was typed rather than forked, which is almost all of them.
  //
  // A fork is a SNAPSHOT taken at the moment "Take notes on this" was tapped. It is never
  // live-linked: the church editing its outline afterwards does not change one character here.
  /** The outline this note was forked from. Goes NULL if that outline is ever hard-deleted — the FK
   * is `on delete set null`, deliberately not cascade, because cascade would delete a member's
   * notes when a church tidied up its library. */
  source_church_sermon_id?: string | null;
  /** church_sermons.version at the moment of the fork. Stage 2's "the church updated this" banner
   * compares against it; Stage 1 only records it. */
  source_version?: number | null;
  /** SNAPSHOT of the church's name as plain text, not a join. This and the title below are what let
   * the note go on saying where it came from after the church has deleted the outline, renamed
   * itself, or left the platform entirely. */
  source_church_name?: string | null;
  source_sermon_title?: string | null;
  forked_at?: string | null;
}

/** A row of `prayer_items` (sql/037, sql/038). `notes` holds the exact same shape SermonNote.body
 * does (legacy plain text, or sanitised rich-text behind the `<!--capstone-rich:1-->` sentinel —
 * see lib/richText.ts), so it goes through the same noteBodyToHtml / buildStoredBody /
 * noteBodyToPlainText helpers. Owner-only: RLS is `auth.uid() = user_id` on all four operations,
 * nobody else can ever read a row here.
 *
 * `sort_order` (sql/038) is a plain integer, not a rank with gaps — PrayerListView renumbers the
 * whole visible group to 0..n-1 on every move, which is cheap at the size a personal list ever
 * reaches. Ordering is (answered, sort_order) together: unanswered and answered rows share one
 * sequence rather than each having their own, so the two groups never tie at the boundary. */
export interface PrayerItem {
  id: string;
  user_id: string;
  item: string;
  notes: string;
  answered: boolean;
  answered_at: string | null;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface VerseTag {
  id: string;
  book: string;
  chapter: number;
  start_verse: number;
  end_verse: number;
  translation: string;
  tag_id: string;
  created_at: string;
}

export interface ProfileLike {
  /** Null on a card for someone you are not friends with yet (see fetchProfileCards / sql/042). */
  email: string | null;
  display_name: string | null;
}

/** Falls back to email for the small number of accounts that existed before display names did and
 * haven't logged in yet to set one (see DisplayNameGate) — display_name is otherwise required. A
 * pending requester's card carries no email (sql/042), hence the last fallback. */
export function displayFor(profile: ProfileLike): string {
  return profile.display_name ?? profile.email ?? "A Capstone member";
}

/** The one way the app reads OTHER people's profiles.
 *
 * sql/042 makes the profiles table owner-only and adds get_profile_cards(), which returns the same
 * columns masked per viewer: an accepted friend gets the public fields plus whatever the owner's
 * profile_visibility allows; someone with a pending friend request either way gets only id,
 * display_name and avatar_url; anyone else (and anyone blocked either way) gets no row. Your own
 * id comes back complete.
 *
 * Until sql/042 is applied the function does not exist (PostgREST PGRST202) and this falls back
 * to the old direct select, so this code is safe to ship before the migration. Once it is
 * applied the fallback never runs. Any other error answers [] — a name that does not load is the
 * right failure, not a crash. */
export async function fetchProfileCards(ids: string[]): Promise<Profile[]> {
  const unique = [...new Set(ids)].filter(Boolean);
  if (unique.length === 0) return [];
  const { data, error } = await supabase.rpc("get_profile_cards", { p_ids: unique });
  if (!error) return (data as Profile[] | null) ?? [];
  if (error.code === "PGRST202" || error.code === "42883") {
    const fallback = await supabase.from("profiles").select("*").in("id", unique);
    return (fallback.data as Profile[] | null) ?? [];
  }
  return [];
}

export interface Profile {
  id: string;
  email: string;
  /** Required for every account going forward — shown instead of raw email everywhere a friend's
   * identity appears. Nullable at the DB level only because accounts created before this existed
   * don't have one yet; the app prompts those users to set one on their next login. */
  display_name: string | null;
  /** Never the owner's own number. Since sql/060 this is only the copy a FRIEND chose to share with
   * you (decrypted by get_profile_cards for accepted friends); the column itself is always NULL and
   * lookups go through a keyed hash. The app never writes it. See lib/profilePrivacy.ts. */
  phone: string | null;
  created_at: string;
  /** Public URL of an uploaded profile photo (avatars storage bucket) — null shows the initial-letter
   * avatar circle used everywhere else in the app. */
  avatar_url: string | null;
  church: string | null;
  /** Optional — when set, the church name on the profile links out to this instead of being shown as
   * its own separate field/row. */
  church_website: string | null;
  /** Free text, not a structured verse reference — shown as-is on the profile, only parsed if the
   * viewer clicks it to jump to the Bible (best-effort; not every string a person types is a valid
   * "Book Chapter:Verse" the Bible panel can resolve). */
  favorite_verse: string | null;
  bio: string | null;
  /** How long a "mark chapter as read" checkmark sticks before it silently stops counting as read —
   * lets an account re-read the Bible on a yearly (or monthly) cycle without manually clearing last
   * cycle's marks. Enforced at query time (a cutoff on chapter_reads.read_at), not by deleting rows. */
  chapter_read_reset: "never" | "monthly" | "yearly";

  // --- About Me / Work / Education / Interests — see PROFILE_FIELD_CONFIGS in MyProfileView.tsx and
  // sql/009_profile_details.sql. Every one of these is optional to fill out at all, and independently
  // public or private via `profile_visibility` below. ---
  location: string | null;
  birthday: string | null;
  relationship_status: string | null;
  hobbies: string | null;
  work_experience: string | null;
  education: string | null;
  favorite_band: string | null;
  favorite_song: string | null;
  favorite_tv_shows: string | null;
  favorite_movies: string | null;
  favorite_team_football: string | null;
  favorite_team_basketball: string | null;
  favorite_team_baseball: string | null;
  favorite_team_hockey: string | null;
  favorite_team_soccer: string | null;
  /** Which of the fields above (plus "phone") show on FriendProfileView — a key that's missing or
   * false is private. MyProfileView always shows every filled-in field regardless, since that's the
   * owner's own view; this only governs what a friend sees. */
  profile_visibility: Record<string, boolean>;
  /** Lets someone find this account by display name (a partial, possibly-ambiguous match) via
   * find_users_by_display_name, alongside the always-on exact email/phone lookups. Surfaced as
   * "Let people find me by searching my name" in the profile editor.
   *
   * The column default is being changed to TRUE by sql/036 — new accounts are discoverable and opt
   * OUT, which is what "search people like on Facebook" means. Accounts created before that
   * migration is applied keep whatever they have; nothing flips them. Read the value, never assume
   * a default here. */
  discoverable_by_name: boolean;
}

/** One person the name search turned up. Name and photo only — deliberately not the rest of the
 * profile row. A search result is a pointer to a profile, not a copy of one, and everything else
 * (email, phone, church, city) stays behind the profile's own RLS. */
export interface PersonMatch {
  id: string;
  display_name: string;
  avatar_url: string | null;
}

/** The minimum a people-search query has to be before it is worth sending. Two real characters.
 *
 * Not a nicety — at 20 rows a page and an alphabetical sort, a one-character query is a usable way
 * to walk the whole user table, and an empty one used to return everybody. sql/036 puts this same
 * minimum inside find_users_by_display_name(), which is the enforcement that actually counts since
 * the RPC is reachable with nothing but the anon key. This copy is the UI half of it and holds even
 * with that migration unapplied. */
export const PEOPLE_SEARCH_MIN_QUERY = 2;

/** True if `query` is worth sending to the people search.
 *
 * Two conditions, and the second is the interesting one. The RPC pastes the query into a LIKE
 * pattern, so `%` and `_` are wildcards: `%%` is two characters, clears any naive length check, and
 * matches every discoverable name in the table. So the length test counts only characters that are
 * not LIKE metacharacters. sql/036 escapes them server-side as well; this keeps the shipped UI from
 * being the tool, migration or no migration. */
export function isSearchablePeopleQuery(query: string): boolean {
  return query.trim().replace(/[%_]/g, "").length >= PEOPLE_SEARCH_MIN_QUERY;
}

/** The one place the app calls find_users_by_display_name().
 *
 * Every people-search surface goes through here so the guard above cannot be forgotten by the next
 * one, and so there is a single answer to "what can a search return" — see PersonMatch. Returns []
 * on a rejected query or an error: a search box that quietly finds nobody is the right failure, and
 * this is also what makes the feature safe to ship ahead of sql/036.
 *
 * Discoverability, self-exclusion and blocking in both directions (sql/032) are all enforced inside
 * the SECURITY DEFINER function, not here — the caller filter below is belt-and-braces on the one
 * case a client can actually check. */
export async function searchPeopleByName(query: string, viewerId: string): Promise<PersonMatch[]> {
  if (!isSearchablePeopleQuery(query)) return [];
  const { data, error } = await supabase.rpc("find_users_by_display_name", { query: query.trim() });
  if (error) return [];
  return ((data as PersonMatch[] | null) ?? []).filter((r) => r.id !== viewerId);
}

/** Fired on `window` after the "Reset read marks" setting is saved. Settings draws over My Profile
 * without unmounting it, so a mounted reading-progress grid has to be told to reload. */
export const CHAPTER_READ_RESET_EVENT = "chapter-read-reset-changed";

/** ISO timestamp before which a chapter_reads row no longer counts as "read", per an account's
 * chapter_read_reset setting — null means no cutoff (marks never expire). Purely a query-time filter;
 * nothing deletes the underlying row, so switching back to "Never" instantly un-hides old marks. */
export function chapterReadCutoff(reset: Profile["chapter_read_reset"]): string | null {
  if (reset === "never") return null;
  const cutoff = new Date();
  if (reset === "monthly") cutoff.setMonth(cutoff.getMonth() - 1);
  else cutoff.setFullYear(cutoff.getFullYear() - 1);
  return cutoff.toISOString();
}

/** "March 2026" style — shown on a profile as "Joined {this}", from Profile.created_at. */
export function formatJoinDate(createdAt: string): string {
  return new Date(createdAt).toLocaleDateString(undefined, { month: "long", year: "numeric" });
}

/** "Jan 5, 2026" style — shown under every post (Newsfeed, My Posts, daily-verse responses) so a
 * reader can tell when something was written, not just what it says. */
export function formatPostDate(createdAt: string): string {
  return new Date(createdAt).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

/** True once a note or post has actually been revised after it was written. created_at and
 * updated_at are both defaulted to now() on insert (and posts' updated_at was backfilled to
 * created_at by sql/015), landing microseconds apart, so a small tolerance keeps never-edited rows
 * from claiming they were. Mirrors MyNotesPanel's local isEdited, which predates this. */
export function isEdited(row: { created_at: string; updated_at: string | null }): boolean {
  if (!row.updated_at) return false;
  return new Date(row.updated_at).getTime() - new Date(row.created_at).getTime() > 2000;
}

/** How many chapters this reader has marked read since the 1st of the current month.
 *
 * WHY A COUNT AND NOT A DURATION. This replaced "N mins read this month" on both the profile grid
 * and the top of the Bible panel. Minutes measured how long the tab sat open, which rewarded
 * leaving it open and told you nothing about how much of the Bible you had actually got through.
 * Chapters are the thing the reader is choosing to do, and the thing the rest of this screen is
 * already counting.
 *
 * WHY IT IS COUNTED HERE RATHER THAN IN AN RPC. `reading_seconds_this_month` had to be a database
 * function because per-day reading seconds have to be summed server-side. A chapter count is one
 * indexed COUNT over rows this user is already allowed to read, so `head: true` returns the number
 * without shipping a single row — no migration, and nothing new to keep in step.
 *
 * THE MONTH BOUNDARY IS THE READER'S OWN. `new Date(y, m, 1)` is local midnight on the 1st, sent as
 * an instant, so someone reading at 11pm on the 31st sees it roll over when their calendar does and
 * not when UTC's does. That is a deliberate difference from the old seconds RPC, which trimmed the
 * month in the database's zone.
 *
 * Re-reading a chapter does not double count: chapter_reads is keyed on (user, book, chapter) and
 * re-checking an old one upserts `read_at` forward, so it counts once, in the month it was last read.
 */
export async function chaptersReadThisMonth(userId: string): Promise<number> {
  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
  const { count, error } = await supabase
    .from("chapter_reads")
    .select("*", { count: "exact", head: true })
    .eq("user_id", userId)
    .gte("read_at", monthStart);
  // A failed read is not a zero — zero is a real answer meaning "read nothing yet this month", and
  // the callers show nothing at all rather than tell someone they have read nothing when we simply
  // could not find out.
  if (error) throw error;
  return count ?? 0;
}

/** "42 sec" below a minute, "3 min" at or above one — so a reading session shorter than a minute still
 * shows real progress instead of floor-dividing to a flat, misleadingly-looking-broken "0 mins". */
export function formatReadingTime(totalSeconds: number): string {
  if (totalSeconds < 60) return `${totalSeconds} sec`;
  const minutes = Math.floor(totalSeconds / 60);
  return `${minutes} min${minutes === 1 ? "" : "s"}`;
}

/** One completed reading-plan day (see data/readingPlans.ts). PK is (user_id, plan_id, day_number),
 * so marking a day done twice is an upsert, not a duplicate. */
export interface ReadingPlanProgress {
  user_id: string;
  plan_id: string;
  day_number: number;
  completed_at: string;
}

/** localStorage mirror of plan progress — the only store for logged-out readers, and the silent
 * fallback when the reading_plan_progress table hasn't been created in this environment yet. */
const planProgressStorageKey = (planId: string) => `plan-progress:${planId}`;

export function readLocalPlanProgress(planId: string): number[] {
  try {
    const raw = localStorage.getItem(planProgressStorageKey(planId));
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((d): d is number => typeof d === "number") : [];
  } catch {
    return [];
  }
}

function writeLocalPlanProgress(planId: string, days: number[]) {
  try {
    localStorage.setItem(planProgressStorageKey(planId), JSON.stringify([...days].sort((a, b) => a - b)));
  } catch {
    // Storage full/blocked — losing a checkmark is not worth surfacing an error over.
  }
}

/** True when an error means the reading_plan_progress table doesn't exist in this database yet —
 * either Postgres's own undefined_table (42P01) or PostgREST's schema-cache miss (PGRST205 /
 * "Could not find the table..."). Those degrade silently to localStorage rather than surfacing. */
function isMissingPlanTableError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  if (error.code === "42P01" || error.code === "PGRST205") return true;
  const msg = error.message ?? "";
  return msg.includes("reading_plan_progress") && /does not exist|could not find|schema cache/i.test(msg);
}

/** Day numbers this user has completed for one plan — Supabase when logged in (falling back to the
 * localStorage mirror if the table is missing or the query fails), localStorage otherwise. */
export async function fetchPlanProgress(userId: string | null | undefined, planId: string): Promise<number[]> {
  if (!userId) return readLocalPlanProgress(planId);
  try {
    const { data, error } = await supabase
      .from("reading_plan_progress")
      .select("day_number")
      .eq("user_id", userId)
      .eq("plan_id", planId);
    if (error) {
      if (!isMissingPlanTableError(error)) console.error("Failed to load plan progress:", error.message);
      return readLocalPlanProgress(planId);
    }
    return ((data as { day_number: number }[] | null) ?? []).map((r) => r.day_number);
  } catch {
    return readLocalPlanProgress(planId);
  }
}

/** Marks/unmarks one plan day done. Always writes the localStorage mirror (guest store + warm
 * fallback), then best-effort syncs Supabase for logged-in users — a missing table is silently
 * tolerated, so this environment works before the migration lands. */
export async function setPlanDayDone(
  userId: string | null | undefined,
  planId: string,
  dayNumber: number,
  done: boolean
): Promise<void> {
  const local = readLocalPlanProgress(planId);
  writeLocalPlanProgress(planId, done ? [...new Set([...local, dayNumber])] : local.filter((d) => d !== dayNumber));
  if (!userId) return;
  try {
    if (done) {
      const { error } = await supabase
        .from("reading_plan_progress")
        .upsert(
          { user_id: userId, plan_id: planId, day_number: dayNumber, completed_at: new Date().toISOString() },
          { onConflict: "user_id,plan_id,day_number" }
        );
      if (error && !isMissingPlanTableError(error)) console.error("Failed to save plan progress:", error.message);
    } else {
      const { error } = await supabase
        .from("reading_plan_progress")
        .delete()
        .eq("user_id", userId)
        .eq("plan_id", planId)
        .eq("day_number", dayNumber);
      if (error && !isMissingPlanTableError(error)) console.error("Failed to remove plan progress:", error.message);
    }
  } catch {
    // Network hiccup — the localStorage mirror already holds the change.
  }
}

/** Best-effort one-way merge of any locally-tracked plan progress into Supabase on login, so days a
 * reader checked off before signing in aren't lost. ignoreDuplicates keeps the server's original
 * completed_at for days that were already synced. The local mirror is deliberately left in place. */
export async function mergeLocalPlanProgress(userId: string, planIds: string[]): Promise<void> {
  try {
    const now = new Date().toISOString();
    const rows = planIds.flatMap((planId) =>
      readLocalPlanProgress(planId).map((day) => ({
        user_id: userId,
        plan_id: planId,
        day_number: day,
        completed_at: now,
      }))
    );
    if (rows.length === 0) return;
    await supabase
      .from("reading_plan_progress")
      .upsert(rows, { onConflict: "user_id,plan_id,day_number", ignoreDuplicates: true });
  } catch {
    // Best-effort only — the local copy still exists, and the next login retries.
  }
}

export type FriendRequestStatus = "pending" | "accepted" | "declined";

export interface FriendRequest {
  id: string;
  sender_id: string;
  receiver_id: string;
  status: FriendRequestStatus;
  created_at: string;
  responded_at: string | null;
}

export interface Message {
  id: string;
  sender_id: string;
  receiver_id: string;
  body: string;
  created_at: string;
  read_at: string | null;
  pinned: boolean;
}

export type GroupRole = "owner" | "admin" | "member";

export interface GroupMember {
  group_id: string;
  user_id: string;
  role: GroupRole;
  joined_at: string;
}

export interface GroupMessage {
  id: string;
  group_id: string;
  sender_id: string;
  body: string;
  created_at: string;
  pinned: boolean;
}

export type GroupJoinRequestStatus = "pending" | "approved" | "declined";

export interface GroupJoinRequest {
  id: string;
  group_id: string;
  user_id: string;
  status: GroupJoinRequestStatus;
  created_at: string;
  responded_at: string | null;
}

/** One row per group the caller is in — the return shape of the list_my_groups() RPC, which
 * pre-joins the last message and unread count server-side instead of N+1 client queries. */
export interface GroupSummary {
  group_id: string;
  name: string;
  description: string | null;
  is_public: boolean;
  last_message: string | null;
  last_message_at: string | null;
  last_sender_id: string | null;
  unread_count: number;
  my_role: GroupRole;
}

/** One row per match — the return shape of the find_public_groups_by_name() RPC (sql/014), the
 * "Search Groups" counterpart to find_users_by_display_name(). Only ever includes public groups the
 * caller isn't already a member of. */
export interface PublicGroupResult {
  id: string;
  name: string;
  description: string | null;
  member_count: number;
}
