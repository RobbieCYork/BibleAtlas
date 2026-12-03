import { supabase } from "./supabase";

/**
 * The display name a new account is created with — never a reason to refuse a sign-up.
 *
 * Display names ARE unique in the database: `profiles_display_name_unique` is a unique index on
 * lower(display_name), and handle_new_user() (the auth trigger that makes the profiles row) quietly
 * stores NULL instead of a name someone already has, which then puts DisplayNameGate in front of the
 * new reader on their first sign-in. Until 2026-12-01 the sign-up card checked availability first and
 * refused with "That display name is taken", which turned a second "John Smith" into a dead end at the
 * front door.
 *
 * Now the reader's own name is used as typed when it is free, and when it is not, a short number is
 * added ("John Smith 27") — a default, not a choice, which they can change any time in My Profile.
 * No migration: the index and the trigger are unchanged, so two accounts still never share a name.
 *
 * Fails open. If the availability lookup errors (offline, rate limit), the typed name goes through
 * unchanged; at worst the trigger drops it and DisplayNameGate asks once, which is exactly the old
 * behaviour for that case.
 */
export async function availableDisplayName(typed: string): Promise<string> {
  const base = typed.trim().replace(/\s+/g, " ");
  if (!base) return base;
  const free = async (candidate: string): Promise<boolean | null> => {
    try {
      const { data, error } = await supabase.rpc("is_display_name_available", { p_name: candidate });
      if (error || typeof data !== "boolean") return null;
      return data;
    } catch {
      return null;
    }
  };
  const first = await free(base);
  if (first !== false) return base;
  // Two-digit suffixes read like a name; four digits only if those keep colliding.
  for (let i = 0; i < 6; i++) {
    const n = i < 3 ? 10 + Math.floor(Math.random() * 90) : 1000 + Math.floor(Math.random() * 9000);
    const candidate = `${base} ${n}`;
    const ok = await free(candidate);
    if (ok === null) return candidate;
    if (ok) return candidate;
  }
  return base;
}
