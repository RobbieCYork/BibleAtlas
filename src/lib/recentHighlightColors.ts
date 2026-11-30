/**
 * The Colors sheet's "Recent" row: the user's most recently used custom highlight colours, newest first.
 * Two sources are merged. This device's list (localStorage, bumped the moment a colour is applied, so it
 * also works signed out or offline) and the user's own highlight rows (so the list follows them across
 * devices). Each entry is the strict "#rrggbb@NN" string a highlight stores, opacity included.
 * The old per-device "saved colors" list is never written or deleted; it only seeds an empty history.
 */
import { parseHighlightColor } from "./highlightColor";
import { loadSavedColors } from "./savedHighlightColors";
import { supabase, type CustomHighlightColor } from "./supabase";

export const RECENT_COLORS_KEY = "highlight-recent-colors";
export const MAX_RECENT_COLORS = 6;

const isCustom = (v: unknown): v is CustomHighlightColor => typeof v === "string" && parseHighlightColor(v).kind === "custom";

/** Distinct, valid, newest-first, capped. */
export function mergeRecent(...lists: unknown[][]): CustomHighlightColor[] {
  const out: CustomHighlightColor[] = [];
  for (const list of lists) for (const c of list) if (isCustom(c) && !out.includes(c)) out.push(c);
  return out.slice(0, MAX_RECENT_COLORS);
}

export function loadLocalRecent(): CustomHighlightColor[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(RECENT_COLORS_KEY) ?? "[]");
    return Array.isArray(parsed) ? mergeRecent(parsed) : [];
  } catch {
    return [];
  }
}

/** Record a use of `color`: it goes to the front of this device's list. */
export function rememberRecentColor(color: string): void {
  if (!isCustom(color)) return;
  try {
    localStorage.setItem(RECENT_COLORS_KEY, JSON.stringify(mergeRecent([color], loadLocalRecent())));
  } catch {
    /* storage blocked or full: the account's highlights still carry the history */
  }
}

/** What to show at once, before (or without) the network: this device's list, else the old saved swatches. */
export function initialRecent(): CustomHighlightColor[] {
  const local = loadLocalRecent();
  return local.length ? local : mergeRecent([...loadSavedColors()].reverse());
}

/** Local list first (it is the freshest on this device), then the account's highlights newest-first. */
export async function loadRecentColors(userId: string | null | undefined): Promise<CustomHighlightColor[]> {
  const local = initialRecent();
  if (!userId) return local;
  try {
    const { data, error } = await supabase
      .from("highlights")
      .select("color")
      .eq("user_id", userId)
      .like("color", "#%")
      .order("created_at", { ascending: false })
      .limit(60);
    if (error || !data) return local;
    return mergeRecent(loadLocalRecent(), data.map((r: { color: unknown }) => r.color) as unknown[], local);
  } catch {
    return local;
  }
}
