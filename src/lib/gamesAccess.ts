import { useEffect, useState } from "react";
import { supabase } from "./supabase";
import { clearDeviceCache, useAccessSnapshot } from "./articleBodies";
import { addMemberQuestions, type QuizQuestion } from "../data/gameQuestions";

/* ============================================================================
 * Games access (sql/061 §8). Robbie, 2026-12-01: "Lock all games for free users." Once the article
 * paywall is ON, every game is members-only.
 *
 * GameView asks get_games_access() once per account / view. The server decides; this only follows:
 *   entitled  -> Game Center as always, plus the member trivia questions (the Bible Trivia questions
 *                that quote an article body, which are not in the bundle) added to the pool.
 *   locked    -> the locked Games screen. Device copies of member trivia are wiped.
 * Hosting or joining a multiplayer room is ALSO refused by the server for a free account (a trigger on
 * the players tables), so this screen is the courtesy, not the lock.
 *
 * Offline or the request failing: the last answer this account got on this device decides. A device
 * that has never had an answer is let in (the Scripture-only games are public text; member trivia
 * simply is not there without its copy, and multiplayer needs the server anyway). Before sql/061 is
 * applied the function does not exist and games behave exactly as today.
 * ========================================================================== */

export type GamesAccessState = { status: "loading" } | { status: "open" } | { status: "locked"; preview: boolean };

interface Saved {
  entitled: boolean;
  trivia?: QuizQuestion[];
}

const keyFor = (uid: string) => `games-access-v1:${uid}`;

function readSaved(uid: string): Saved | null {
  try {
    const raw = localStorage.getItem(keyFor(uid));
    const parsed = raw ? (JSON.parse(raw) as Saved) : null;
    return parsed && typeof parsed.entitled === "boolean" ? parsed : null;
  } catch {
    return null;
  }
}

function writeSaved(uid: string, value: Saved) {
  try {
    localStorage.setItem(keyFor(uid), JSON.stringify(value));
  } catch {
    try {
      // Too big for what is left: keep the answer without the questions.
      localStorage.setItem(keyFor(uid), JSON.stringify({ entitled: value.entitled }));
    } catch {
      /* storage blocked */
    }
  }
}

/** Answers already fetched this session, per "<uid>|<view>|<epoch>". */
const answered = new Map<string, GamesAccessState>();

/** Is the message the server's members-only refusal (a join or host refused by the trigger)? */
export const isMembersOnlyError = (e: unknown): boolean =>
  /members only/i.test(e instanceof Error ? e.message : typeof e === "object" && e && "message" in e ? String((e as { message: unknown }).message) : String(e ?? ""));

const LOCKED_EVENT = "capstone:games-locked";

/**
 * The server refused to host or join a room with "members only: games" (the paywall went on after
 * Game Center opened, or a stale client). Switch the Games screen to the locked screen at once, so a
 * free friend a member invited sees the upgrade prompt rather than an error. Pass the error through
 * untouched otherwise. Returns the error, for `throw lockGamesIfMembersOnly(error)`.
 */
export function lockGamesIfMembersOnly<E>(error: E): E {
  if (isMembersOnlyError(error)) {
    answered.clear();
    window.dispatchEvent(new Event(LOCKED_EVENT));
  }
  return error;
}

export function useGamesAccess(): GamesAccessState {
  const { viewAs, userId, epoch } = useAccessSnapshot();
  const key = `${userId ?? "none"}|${viewAs ?? "self"}|${epoch}`;
  const [state, setState] = useState<{ key: string; value: GamesAccessState }>({ key: "", value: { status: "loading" } });

  useEffect(() => {
    const done = answered.get(key);
    if (done) {
      setState({ key, value: done });
      return;
    }
    if (!userId) return; // auth not resolved yet; GameView only exists for a signed-in reader
    let cancelled = false;
    const settle = (value: GamesAccessState) => {
      answered.set(key, value);
      if (!cancelled) setState({ key, value });
    };
    const fallBack = () => {
      if (viewAs === "free") return settle({ status: "locked", preview: true });
      const saved = readSaved(userId);
      if (saved && !saved.entitled) return settle({ status: "locked", preview: false });
      if (saved?.trivia) addMemberQuestions(saved.trivia);
      settle({ status: "open" });
    };
    void (async () => {
      try {
        const { data, error } = await supabase.rpc("get_games_access", { p_view_as: viewAs });
        if (cancelled) return;
        if (error) throw error;
        const answer = (data ?? {}) as { entitled?: boolean; view?: string; trivia?: QuizQuestion[] };
        if (answer.entitled !== true) {
          if (answer.view !== "free") {
            clearDeviceCache();
            writeSaved(userId, { entitled: false });
          }
          return settle({ status: "locked", preview: answer.view === "free" });
        }
        const trivia = Array.isArray(answer.trivia) ? answer.trivia : [];
        addMemberQuestions(trivia);
        if (viewAs !== "free") writeSaved(userId, { entitled: true, trivia });
        settle({ status: "open" });
      } catch {
        if (!cancelled) fallBack();
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  useEffect(() => {
    const onLocked = () => {
      const value: GamesAccessState = { status: "locked", preview: false };
      answered.set(key, value);
      setState({ key, value });
    };
    window.addEventListener(LOCKED_EVENT, onLocked);
    return () => window.removeEventListener(LOCKED_EVENT, onLocked);
  }, [key]);

  return state.key === key ? state.value : { status: "loading" };
}
