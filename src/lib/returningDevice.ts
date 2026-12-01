/**
 * Has this browser been used to sign in (or sign up) before? Decides which tab the sign-in card opens
 * on: Sign Up for a first visit, Log In for someone coming back.
 *
 * Two signals, either is enough:
 *   - `cb-returning-device`, set here after any real session or a completed sign-up;
 *   - `bible-atlas-remember-me`, which lib/supabase.ts has written on every log-in and sign-up since
 *     long before this file, so devices that signed in before 2026-12-01 count as returning at once.
 * Nothing personal is stored: a single "1". Every storage call is wrapped, because private windows
 * and blocked site data throw, and a throw here must never cost anyone the sign-in card.
 */
const KEY = "cb-returning-device";
const LEGACY_REMEMBER_ME_KEY = "bible-atlas-remember-me";

export function isReturningDevice(): boolean {
  try {
    return localStorage.getItem(KEY) === "1" || localStorage.getItem(LEGACY_REMEMBER_ME_KEY) !== null;
  } catch {
    return false;
  }
}

export function markReturningDevice(): void {
  try {
    localStorage.setItem(KEY, "1");
  } catch {
    /* storage blocked: the card simply opens on Sign Up next time */
  }
}
