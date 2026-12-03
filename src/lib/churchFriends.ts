import { useEffect, useState } from "react";
import { supabase } from "./supabase";
import { invalidateMyChurches, isMissingSchema } from "./churchApi";

/**
 * Find friends by church (sql/065).
 *
 * "My church" is church_members — the churches you are a MEMBER of here — and nothing else. The
 * free-text "Church you attend" on your profile is never used to decide who can see whom (anyone can
 * type any church's name); it only pre-fills the church search.
 *
 * Each membership has its own opt-in, OFF until you turn it on. The list is reciprocal: you see the
 * people from your church who turned it on only while you have turned it on yourself.
 *
 * Before sql/065 is applied every rpc here answers PGRST202, `useChurchFriendsAvailable()` settles on
 * false, and every caller draws nothing.
 */

export interface MyChurchFinding {
  churchId: string;
  name: string;
  city: string | null;
  region: string | null;
  findable: boolean;
}

export interface ChurchPerson {
  churchId: string;
  churchName: string;
  userId: string;
  displayName: string;
  avatarUrl: string | null;
  relation: "none" | "sent" | "received";
}

export interface ChurchPick {
  pickKey: string;
  churchId: string | null;
  name: string;
  city: string | null;
  region: string | null;
  denomination: string | null;
  verified: boolean;
  myStatus: "member" | "pending" | "none";
}

export const CHURCH_SEARCH_MIN = 3;

let available: boolean | null = null;
let probe: Promise<boolean> | null = null;

/** The caller's churches with their opt-in, or `null` when sql/065 is not applied. Throws on any
 * other failure (a dropped connection must not read as "not installed"). */
export async function fetchMyChurchFinding(): Promise<MyChurchFinding[] | null> {
  const { data, error } = await supabase.rpc("my_church_friend_finding");
  if (error) {
    if (isMissingSchema(error)) {
      available = false;
      return null;
    }
    throw new Error(error.message);
  }
  available = true;
  return ((data ?? []) as Record<string, unknown>[]).map((r) => ({
    churchId: String(r.church_id),
    name: String(r.name ?? "Your church"),
    city: (r.city as string | null) ?? null,
    region: (r.region as string | null) ?? null,
    findable: r.findable === true,
  }));
}

export function churchFriendsAvailable(): Promise<boolean> {
  if (available !== null) return Promise.resolve(available);
  if (!probe) {
    probe = fetchMyChurchFinding()
      .then((rows) => rows !== null)
      .catch(() => false)
      .finally(() => {
        if (available === null) probe = null;
      });
  }
  return probe;
}

/** `null` while asking. Callers draw nothing for null or false. */
export function useChurchFriendsAvailable(enabled = true): boolean | null {
  const [value, setValue] = useState<boolean | null>(available);
  useEffect(() => {
    if (!enabled || value !== null) return;
    let cancelled = false;
    void churchFriendsAvailable().then((v) => {
      if (!cancelled) setValue(v);
    });
    return () => {
      cancelled = true;
    };
  }, [enabled, value]);
  return value;
}

export async function setChurchFindable(churchId: string, on: boolean): Promise<void> {
  const { error } = await supabase.rpc("set_church_friend_finding", { p_church_id: churchId, p_on: on });
  if (error) throw new Error(error.message);
}

export async function listChurchPeople(): Promise<ChurchPerson[]> {
  const { data, error } = await supabase.rpc("list_church_people_to_befriend");
  if (error) throw new Error(error.message);
  return ((data ?? []) as Record<string, unknown>[]).map((r) => ({
    churchId: String(r.church_id),
    churchName: String(r.church_name ?? ""),
    userId: String(r.user_id),
    displayName: String(r.display_name ?? "Someone"),
    avatarUrl: (r.avatar_url as string | null) ?? null,
    relation: r.relation === "sent" || r.relation === "received" ? r.relation : "none",
  }));
}

export async function searchChurches(query: string): Promise<ChurchPick[]> {
  const q = query.trim();
  if (q.length < CHURCH_SEARCH_MIN) return [];
  const { data, error } = await supabase.rpc("search_churches", { query: q });
  if (error) throw new Error(error.message);
  return ((data ?? []) as Record<string, unknown>[]).map((r) => ({
    pickKey: String(r.pick_key),
    churchId: (r.church_id as string | null) ?? null,
    name: String(r.name ?? ""),
    city: (r.city as string | null) ?? null,
    region: (r.region as string | null) ?? null,
    denomination: (r.denomination as string | null) ?? null,
    verified: r.verified === true,
    myStatus: r.my_status === "member" || r.my_status === "pending" ? r.my_status : "none",
  }));
}

export interface AskToJoinResult {
  churchName: string;
  joined: boolean;
  already: boolean;
}

export async function askToJoinChurch(pickKey: string): Promise<AskToJoinResult> {
  const { data, error } = await supabase.rpc("ask_to_join_church", { p_pick_key: pickKey });
  if (error) throw new Error(error.message);
  const raw = (data ?? {}) as Record<string, unknown>;
  if (raw.joined === true) invalidateMyChurches();
  return { churchName: String(raw.church_name ?? "that church"), joined: raw.joined === true, already: raw.already === true };
}

/** The sentence for a refusal from sql/065. */
export function humanizeChurchFriendsError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? "");
  if (raw.startsWith("church_request_rate_limited:")) return "You can ask to join five churches a day. Try again tomorrow.";
  if (raw.startsWith("guest_account:")) return "Make an account (not a guest) to use this.";
  if (raw.startsWith("not_a_member:")) return "You're no longer a member of that church.";
  if (raw.startsWith("church_missing:")) return "That church is no longer on Capstone Bible.";
  if (raw.startsWith("church_suspended:")) return "That church isn't accepting members right now.";
  return "Something went wrong. Try again.";
}
