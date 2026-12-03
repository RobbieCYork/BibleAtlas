import { useEffect, useRef } from "react";
import type { User } from "@supabase/supabase-js";
import { supabase } from "./supabase";
import type { SeasonalWalk } from "../data/seasonalWalks";

/* ============================================================================
 * The in-season invitation to a seasonal walk (components/SeasonalWalkPrompt.tsx): who sees it,
 * when, and how their answer is remembered. No database table, no migration.
 *
 *   "Maybe later"           comes back on a later day (not later the same day).
 *   "Don't show this again" never for that walk again, any year.
 *   Escape / the close box  this session only.
 *
 *   The answer lives in the account's Supabase Auth user metadata, so it follows the reader to every
 *   device, with a copy in localStorage for when the account write fails or is slow. Same pattern as
 *   lib/welcomeTourSeen.ts. user_metadata is owner-writable; that is fine for a reminder and must
 *   never decide access to anything.
 *
 *   It opens at most once per browser session, never on a first run that opened the welcome tour,
 *   never while the tour or any other modal is open, and never while the walk itself is open.
 * ========================================================================== */

export const PROMPT_METADATA_KEY = "seasonal_walk_prompt";
type Choice = { never?: boolean; laterOn?: string };
type Answers = Record<string, Choice>;

const localKey = (userId: string) => `seasonal-walk-prompt:${userId}`;
const SESSION_KEY = "seasonal-walk-prompt-shown";
/** Wait this long after the app is ready, so the prompt never lands on a half-drawn screen. */
const OPEN_DELAY_MS = 1500;
/** While another modal is open, look again this often. */
const RETRY_MS = 3000;

/** Local calendar date, YYYY-MM-DD — "later" means a later one of these. */
export function localDay(date = new Date()): string {
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${m}-${d}`;
}

function readLocal(userId: string): Answers {
  try {
    const raw = localStorage.getItem(localKey(userId));
    const parsed = raw ? (JSON.parse(raw) as unknown) : null;
    return parsed && typeof parsed === "object" ? (parsed as Answers) : {};
  } catch {
    return {};
  }
}

function writeLocal(userId: string, answers: Answers) {
  try {
    localStorage.setItem(localKey(userId), JSON.stringify(answers));
  } catch {
    /* Blocked or full: the account copy still holds it. */
  }
}

function readAccount(user: User): Answers {
  const v = user.user_metadata?.[PROMPT_METADATA_KEY] as unknown;
  return v && typeof v === "object" ? (v as Answers) : {};
}

/** Never wins over anything; otherwise the latest "later" date. */
function merge(a: Answers, b: Answers): Answers {
  const out: Answers = { ...a };
  for (const [id, choice] of Object.entries(b)) {
    const prev = out[id] ?? {};
    const laterOn = [prev.laterOn, choice.laterOn].filter((x): x is string => !!x).sort().pop();
    out[id] = { ...(prev.never || choice.never ? { never: true } : {}), ...(laterOn ? { laterOn } : {}) };
  }
  return out;
}

function sessionShown(): boolean {
  try {
    return sessionStorage.getItem(SESSION_KEY) === "1";
  } catch {
    return false;
  }
}

function markSessionShown() {
  try {
    sessionStorage.setItem(SESSION_KEY, "1");
  } catch {
    /* The in-memory flag in the hook still holds for this page load. */
  }
}

export function shouldOfferWalk(walk: SeasonalWalk, user: User, today = localDay()): boolean {
  const choice = merge(readLocal(user.id), readAccount(user))[walk.id];
  if (!choice) return true;
  if (choice.never) return false;
  return !choice.laterOn || choice.laterOn < today;
}

/** Records "later" or "never" for this walk, here and on the account. */
export async function rememberWalkAnswer(walk: SeasonalWalk, user: User, answer: "later" | "never") {
  const choice: Choice = answer === "never" ? { never: true } : { laterOn: localDay() };
  const merged = merge(merge(readLocal(user.id), readAccount(user)), { [walk.id]: choice });
  writeLocal(user.id, merged);
  try {
    await supabase.auth.updateUser({ data: { [PROMPT_METADATA_KEY]: merged } });
  } catch {
    /* The local copy stops a repeat on this device. */
  }
}

/** Something modal already on screen: a native modal <dialog> or an aria-modal element. */
function anotherModalOpen(): boolean {
  return !!document.querySelector('dialog[open], [aria-modal="true"]');
}

/**
 * Calls `open` at most once per session when the invitation is due. Pass `user` as null until the
 * app is ready to be covered (signed in, prompts answered, the welcome tour's first-run decision
 * made). `blocked` holds it back while the tour or the walk is open.
 */
export function useSeasonalWalkPrompt(walk: SeasonalWalk | null, user: User | null, blocked: boolean, open: () => void) {
  const latest = useRef({ open, blocked });
  latest.current = { open, blocked };
  const done = useRef(false);
  const userId = user?.id ?? null;

  useEffect(() => {
    if (!walk || !user || blocked || done.current || sessionShown()) return;
    if (!shouldOfferWalk(walk, user)) {
      done.current = true;
      return;
    }
    let timer = 0;
    const attempt = () => {
      if (done.current) return;
      if (latest.current.blocked || anotherModalOpen()) {
        timer = window.setTimeout(attempt, RETRY_MS);
        return;
      }
      done.current = true;
      markSessionShown();
      latest.current.open();
    };
    timer = window.setTimeout(attempt, OPEN_DELAY_MS);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on who and what, not on every render's user object
  }, [walk, userId, blocked]);
}
