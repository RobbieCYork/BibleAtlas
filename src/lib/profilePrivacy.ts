import { useEffect, useState } from "react";
import { webOrigin, webPathname } from "./nativeShare";
import { supabase, type PersonMatch } from "./supabase";

/** Three-level profile-field visibility (sql/060). Enforced in get_profile_cards(), which is the
 * only way to read another account's profile — profiles SELECT is owner-only (sql/042):
 *   public  -> any signed-in account that is not blocked either way
 *   friends -> accepted friends only
 *   only_me -> nobody but the owner
 * Phone is not one of these fields: it has two levels (only_me / friends) and lives in private
 * tables as a keyed hash (always) plus, for "friends", an encrypted copy. */
export type VisibilityLevel = "public" | "friends" | "only_me";
export type PhoneLevel = "only_me" | "friends";

export const VISIBILITY_LEVELS: VisibilityLevel[] = ["public", "friends", "only_me"];

export const VISIBILITY_LABELS: Record<VisibilityLevel, string> = {
  public: "Public",
  friends: "Friends",
  only_me: "Only me",
};

export const VISIBILITY_HINTS: Record<VisibilityLevel, string> = {
  public: "Anyone signed in to Capstone Bible",
  friends: "Only your friends",
  only_me: "Only you",
};

/** Per-field defaults when nothing is set — the one copy on the client of
 * private.profile_field_defaults() in sql/060. Church, verse and bio default to Friends because
 * friends could always see them; the About fields default to Only me (the old "private"). */
export const PROFILE_VISIBILITY_DEFAULTS: Record<string, VisibilityLevel> = {
  church: "friends",
  favorite_verse: "friends",
  bio: "friends",
  location: "only_me",
  birthday: "only_me",
  relationship_status: "only_me",
  hobbies: "only_me",
  work_experience: "only_me",
  education: "only_me",
  favorite_band: "only_me",
  favorite_song: "only_me",
  favorite_tv_shows: "only_me",
  favorite_movies: "only_me",
  favorite_team_football: "only_me",
  favorite_team_basketball: "only_me",
  favorite_team_baseball: "only_me",
  favorite_team_hockey: "only_me",
  favorite_team_soccer: "only_me",
};

export type FieldVisibility = Record<string, VisibilityLevel>;

function isLevel(v: unknown): v is VisibilityLevel {
  return v === "public" || v === "friends" || v === "only_me";
}

/** Same resolution order as private.visible_profile_keys(): the field's own value, then the
 * account's "_default", then the per-field default. */
export function levelFor(fv: FieldVisibility | null | undefined, key: string): VisibilityLevel {
  const own = fv?.[key];
  if (isLevel(own)) return own;
  const dflt = fv?._default;
  if (isLevel(dflt)) return dflt;
  return PROFILE_VISIBILITY_DEFAULTS[key] ?? "only_me";
}

function isMissingFunction(error: { code?: string } | null): boolean {
  return !!error && (error.code === "PGRST202" || error.code === "42883");
}

export interface PhoneStatus {
  hasPhone: boolean;
  level: PhoneLevel;
}

/** null = sql/060 is not applied yet (the RPC does not exist). The app then shows no visibility
 * chips and no phone field — see MyProfileView. */
export async function fetchMyPhoneStatus(): Promise<PhoneStatus | null> {
  const { data, error } = await supabase.rpc("my_phone_status");
  if (isMissingFunction(error)) return null;
  const row = (data as { has_phone: boolean; level: PhoneLevel }[] | null)?.[0];
  return { hasPhone: !!row?.has_phone, level: row?.level === "friends" ? "friends" : "only_me" };
}

let available: boolean | null = null;
let availablePromise: Promise<boolean> | null = null;

/** True once sql/060 is applied (my_phone_status exists). Asked once per page load. */
export function profilePrivacyAvailable(): Promise<boolean> {
  if (available !== null) return Promise.resolve(available);
  if (!availablePromise) {
    availablePromise = fetchMyPhoneStatus()
      .then((s) => (available = s !== null))
      .catch(() => (available = false));
  }
  return availablePromise;
}

/** null while the first answer is on its way. */
export function useProfilePrivacyAvailable(): boolean | null {
  const [value, setValue] = useState<boolean | null>(available);
  useEffect(() => {
    if (value !== null) return;
    let cancelled = false;
    profilePrivacyAvailable().then((v) => {
      if (!cancelled) setValue(v);
    });
    return () => {
      cancelled = true;
    };
  }, [value]);
  return value;
}

/** Before sql/060: does this account have a phone in the old readable column? Asks for the row id
 * only, filtered on phone being present, so the number itself never comes back to the browser. */
export async function legacyHasPhone(userId: string): Promise<boolean> {
  const { data } = await supabase.from("profiles").select("id").eq("id", userId).not("phone", "is", null);
  return (data?.length ?? 0) > 0;
}

/** Before sql/060: clears the old readable column. The only phone write the app still makes there. */
export async function legacyClearPhone(userId: string): Promise<boolean> {
  const { error } = await supabase.from("profiles").update({ phone: null }).eq("id", userId);
  return !error;
}

export type PhoneSaveResult = "ok" | "invalid" | "taken" | "rate_limited" | "error";

function phoneErrorResult(error: { message?: string; code?: string } | null): PhoneSaveResult {
  if (!error) return "ok";
  const msg = error.message ?? "";
  if (msg.includes("invalid_phone")) return "invalid";
  if (msg.includes("phone_taken") || error.code === "23505") return "taken";
  if (msg.includes("rate_limited")) return "rate_limited";
  return "error";
}

/** The number goes to the server once, inside this call, and is hashed there. Nothing on the
 * client keeps it: the caller clears its input as soon as this resolves. */
export async function saveMyPhone(phone: string, level: PhoneLevel): Promise<PhoneSaveResult> {
  const { error } = await supabase.rpc("set_my_phone", { p_phone: phone, p_level: level });
  return phoneErrorResult(error);
}

export async function setMyPhoneLevelOnlyMe(): Promise<boolean> {
  const { error } = await supabase.rpc("set_my_phone_level", { p_level: "only_me" });
  return !error;
}

export async function clearMyPhone(): Promise<boolean> {
  const { error } = await supabase.rpc("clear_my_phone");
  return !error;
}

export async function saveFieldVisibility(key: string, level: VisibilityLevel): Promise<FieldVisibility | null> {
  const { data, error } = await supabase.rpc("set_profile_field_visibility", { p_key: key, p_level: level });
  if (error) return null;
  return (data as FieldVisibility | null) ?? {};
}

export async function saveAllFieldVisibility(level: VisibilityLevel): Promise<FieldVisibility | null> {
  const { data, error } = await supabase.rpc("set_all_profile_field_visibility", { p_level: level });
  if (error) return null;
  return (data as FieldVisibility | null) ?? {};
}

/** The account's own three-level settings (its own row — profiles SELECT is owner-only). Asks for
 * that one column; null when the column does not exist yet (sql/060 not applied). */
export async function fetchMyFieldVisibility(userId: string): Promise<FieldVisibility | null> {
  if (!(await profilePrivacyAvailable())) return null;
  const { data, error } = await supabase.from("profiles").select("field_visibility").eq("id", userId).maybeSingle();
  if (error) return null;
  return ((data as { field_visibility: FieldVisibility } | null)?.field_visibility ?? {}) as FieldVisibility;
}

// ---------------------------------------------------------------------------------------------
// Contact lookup — exact email or phone, never returns either.

export type ContactKind = "email" | "phone";

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** "email" for a complete-looking address, "phone" for something made of phone characters with
 * at least 10 digits (a US number, or an international one), null for anything else (a name). */
export function contactKindOf(query: string): ContactKind | null {
  const q = query.trim();
  if (q.includes("@")) return EMAIL_RE.test(q) ? "email" : null;
  const digits = q.replace(/\D/g, "");
  if (/^[0-9()+\-.\s]+$/.test(q) && digits.length >= 10 && digits.length <= 15) return "phone";
  return null;
}

export type ContactLookup =
  | { status: "found"; person: PersonMatch | { id: string; display_name: string | null; avatar_url: string | null } }
  | { status: "none" }
  | { status: "rate_limited" }
  | { status: "error" };

/** The one place the app looks a person up by email or phone. find_people_by_contact (sql/060)
 * normalises on the server (lower-case email; phone to E.164, US by default), compares exactly —
 * the phone against a keyed hash — and returns id, display name and photo only. Until sql/060 is
 * applied it falls back to the older exact-match RPCs, which return an id and nothing else. */
export async function lookupPersonByContact(query: string): Promise<ContactLookup> {
  const kind = contactKindOf(query);
  if (!kind) return { status: "none" };
  const q = query.trim();
  const { data, error } = await supabase.rpc("find_people_by_contact", { p_query: q });
  if (!error) {
    const row = (data as PersonMatch[] | null)?.[0];
    return row ? { status: "found", person: row } : { status: "none" };
  }
  if ((error.message ?? "").includes("rate_limited")) return { status: "rate_limited" };
  if (!isMissingFunction(error)) return { status: "error" };

  const legacy =
    kind === "email"
      ? await supabase.rpc("find_user_id_by_email", { lookup_email: q })
      : await supabase.rpc("find_user_by_contact", { query: q.replace(/\D/g, "") });
  if (legacy.error) return { status: "none" };
  const id = legacy.data as string | null;
  return id ? { status: "found", person: { id, display_name: null, avatar_url: null } } : { status: "none" };
}

// ---------------------------------------------------------------------------------------------
// Invites — opened on the user's own device; the app never sends a text or an email itself.

export function inviteLinkFor(userId: string): string {
  return `${webOrigin()}${webPathname()}?invite=${userId}`;
}

export function inviteMessageFor(link: string): string {
  return `I'm using Capstone Bible to read and study the Bible. Join me — sign up with this link and you'll send me a friend request: ${link}`;
}

/** sms: and mailto: links for a contact the search did not find. Both open the user's own app with
 * the message filled in; nothing is sent until they press Send there. */
export function inviteHrefs(contact: string, kind: ContactKind | null, message: string) {
  const body = encodeURIComponent(message);
  const phone = kind === "phone" ? contact.replace(/[^\d+]/g, "") : "";
  const email = kind === "email" ? contact.trim() : "";
  // iOS reads `&body=`, Android `?body=`; "?&body=" works on both.
  const sms = `sms:${phone}?&body=${body}`;
  const mailto = `mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent("Join me on Capstone Bible")}&body=${body}`;
  return { sms, mailto };
}
