import { useSyncExternalStore } from "react";

/* ============================================================================
 * Guest access (Robbie, 2026-12-04 — reverses 1734c5e "Require an account for the whole site").
 *
 * The Bible, the map, the timeline, the seasonal walks and the top of every article are open to a
 * visitor with no account. Everything that SAVES something, everything social, and Capstone Plus
 * still needs one. When a guest reaches for one of those, the app asks — gently, at that moment, in
 * one sentence — instead of putting a wall in front of the whole site.
 *
 * Two things live here, both app-wide:
 *   - askForAccount(message): the small "Create a free account to save this note" card
 *     (GuestPromptSheet, mounted once in App). Not now closes it; nothing else changes.
 *   - openAccountScreen(mode): the full welcome / sign-up screen (AuthGate), drawn over the app with a
 *     way back. Opened from the card above and from the Sign in / Create account control.
 *
 * Nothing here decides access. The database does (RLS, and get_article_body's EXECUTE grant, which
 * anon does not have); a guest who forced a write past this card would be refused there.
 * ========================================================================== */

/** Dispatched on window by the guest article gate to ask App to show the Articles browse list. */
export const OPEN_ARTICLES_INDEX_EVENT = "capstone:open-articles-index";

export type AccountMode = "signup" | "login";

interface AccountPromptState {
  /** The sentence on the small card, or null when it is closed. */
  prompt: string | null;
  /** The welcome screen, open on this tab, or null when closed. */
  screen: AccountMode | null;
}

let state: AccountPromptState = { prompt: null, screen: null };
const listeners = new Set<() => void>();
function set(next: AccountPromptState) {
  state = next;
  listeners.forEach((l) => l());
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
const getSnapshot = () => state;

/** Opens the small card with one sentence in the Capstone voice ("Create a free account to save this note."). */
export function askForAccount(message: string) {
  set({ prompt: message, screen: null });
}

/** Opens the welcome / sign-up screen. Closes the small card. */
export function openAccountScreen(mode: AccountMode = "signup") {
  set({ prompt: null, screen: mode });
}

export function closeAccountPrompt() {
  if (state.prompt !== null) set({ ...state, prompt: null });
}

export function closeAccountScreen() {
  if (state.screen !== null) set({ ...state, screen: null });
}

export function useAccountPrompt(): AccountPromptState {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/** The sentences, in one place so the voice stays the same everywhere. */
export const GUEST_PROMPTS = {
  note: "Create a free account to save this note.",
  highlight: "Create a free account to keep this highlight.",
  tag: "Create a free account to tag this verse.",
  keepPlace: "Create a free account to keep your place and mark chapters as read.",
  readingPlan: "Create a free account to follow a reading plan and keep your place in it.",
  notes: "Create a free account to keep notes, highlights and tags on every device.",
  sermonNotes: "Create a free account to write sermon notes.",
  prayer: "Create a free account to keep a prayer list.",
  article: "Create a free account to read more",
  games: "Create a free account to play the games and keep your scores.",
  profile: "Create a free account to have a profile, add friends and join groups.",
  friends: "Create a free account to add friends and send messages.",
  groups: "Create a free account to join and start groups.",
  church: "Create a free account to join your church on Capstone Bible.",
  report: "Create a free account to report a problem or suggest a feature, so we can write back to you.",
  journal: "Create a free account to keep a journal entry.",
} as const;
