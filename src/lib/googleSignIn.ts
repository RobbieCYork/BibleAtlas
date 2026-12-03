import { useEffect, useState } from "react";
import { Capacitor } from "@capacitor/core";
import type { User } from "@supabase/supabase-js";
import { supabase } from "./supabase";
import { availableDisplayName } from "./signupName";

/**
 * "Continue with Google" — the readiness flag, the redirect, and what a first-time Google account needs.
 *
 * THE FLAG. The button is drawn only when `feature_release` has a row `google_signin` with live = true
 * (that table is readable by anyone, anon included — sql/039). It is NOT read through lib/features.ts:
 * that module treats a missing row, and a failed read, as Live ("fail open"), which is right for a
 * feature already shipped and exactly wrong for a sign-in method that breaks if the Google provider
 * is not configured. Here the opposite holds: no row, row with live = false, a failed read, a slow
 * read — all mean hidden. The landing page (main.tsx) draws AuthGate without the app, so this reads
 * through the supabase client directly and pulls in nothing else.
 *
 * To turn it on, once the Supabase Google provider is configured and a real Google login has been
 * tested (works whether or not the row exists yet):
 *   insert into feature_release (feature, live) values ('google_signin', true)
 *   on conflict (feature) do update set live = true, updated_at = now();
 * To turn it off again: set live = false (or delete the row).
 */
export const GOOGLE_SIGNIN_FEATURE = "google_signin";

/** HARD KILL SWITCH (12/1 incident: Google login failed with "Unable to exchange external code" until
 * the Supabase client secret was replaced). Now false: the feature_release row decides. Set to true to force
 * the button off whatever the row says. */
export const GOOGLE_SIGNIN_FORCE_OFF = false;

/** Never offered inside the native iOS/Android app: App Review 4.8 would then require Sign in with
 * Apple beside it, and Google refuses OAuth inside an embedded WebView. Email sign-in stays. The web
 * is unchanged. */
const googleHiddenHere = (): boolean => {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
};

export function useGoogleSignInReady(): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (GOOGLE_SIGNIN_FORCE_OFF || googleHiddenHere()) return;
    let alive = true;
    (async () => {
      try {
        const { data, error } = await supabase
          .from("feature_release")
          .select("live")
          .eq("feature", GOOGLE_SIGNIN_FEATURE)
          .maybeSingle();
        if (alive && !error && (data as { live?: unknown } | null)?.live === true) setReady(true);
      } catch {
        /* stays hidden */
      }
    })();
    return () => {
      alive = false;
    };
  }, []);
  return GOOGLE_SIGNIN_FORCE_OFF || googleHiddenHere() ? false : ready;
}

/** Where Google sends the reader back to: this site's front door. The destination a reader was
 * heading for (a library/article path, ?invite=, ?joinGroup=, ?joinChurch=) is already stashed in
 * localStorage by App.tsx before the card is ever shown, and is applied once a real session exists —
 * the same route an email-confirmation link takes — so it is deliberately not duplicated into the
 * redirect URL, which must also match Supabase's allowed redirect list. */
export const googleRedirectTo = () => window.location.origin;

/** Signed in through Google (as opposed to an email password). */
export function isGoogleUser(user: Pick<User, "app_metadata" | "identities">): boolean {
  return user.app_metadata?.provider === "google" || !!user.identities?.some((i) => i.provider === "google");
}

/**
 * A first-time Google account has no `display_name` in its metadata (Google supplies `full_name` /
 * `name`), so handle_new_user() leaves profiles.display_name NULL and DisplayNameGate would ask for a
 * name Google already told us. This fills it from the Google name, through the same taken-name suffix
 * logic as the sign-up form. Returns true when the profile now has a name. Never overwrites a name and
 * never throws; on any failure the reader simply gets DisplayNameGate, as before.
 */
export async function adoptGoogleDisplayName(user: User): Promise<boolean> {
  if (!isGoogleUser(user)) return false;
  const meta = user.user_metadata ?? {};
  const raw = [meta.full_name, meta.name].find((v): v is string => typeof v === "string" && v.trim() !== "");
  if (!raw) return false;
  const base = raw.trim().replace(/\s+/g, " ").slice(0, 60);
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const name = await availableDisplayName(base);
      const { error } = await supabase
        .from("profiles")
        .update({ display_name: name })
        .eq("id", user.id)
        .is("display_name", null);
      // No error means the profile has a name: ours, or one set meanwhile (the filter matched nothing).
      if (!error) return true;
      if (error.code !== "23505") return false; // taken between the check and the write: try once more
    } catch {
      return false;
    }
  }
  return false;
}
