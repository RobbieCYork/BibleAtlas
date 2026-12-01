import { supabase } from "./supabase";

/** Longest church name the sign-up form accepts (also its input's maxLength). */
export const SIGNUP_CHURCH_MAX = 100;

/**
 * The optional "church you attend" answer from the sign-up form travels in the new account's own
 * auth user_metadata (`church`), which survives the email-confirmation round trip and is readable
 * only by that user. On the first signed-in load it is copied into `profiles.church` — which
 * already defaults to Friends-only visibility (sql/060) — and then removed from the metadata.
 * An existing church on the profile is never overwritten. Best-effort: a failure leaves the
 * metadata in place so the next load tries again.
 */
export async function applySignupChurch(userId: string, metadata: Record<string, unknown> | undefined) {
  const raw = metadata?.church;
  if (typeof raw !== "string") return;
  const church = raw.trim().slice(0, SIGNUP_CHURCH_MAX);
  try {
    if (church) {
      const { data, error } = await supabase.from("profiles").select("church").eq("id", userId).single();
      if (error) return;
      if (!(data as { church: string | null } | null)?.church?.trim()) {
        const { error: upErr } = await supabase.from("profiles").update({ church }).eq("id", userId);
        if (upErr) return;
      }
    }
    await supabase.auth.updateUser({ data: { church: null } });
  } catch {
    /* retried on the next load */
  }
}
