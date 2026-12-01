import { useEffect, useRef, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import GameCenter, { GAMES } from "./GameCenter";
import { useFeatures } from "../lib/features";
import BibleTriviaView from "./BibleTriviaView";
import SavingPeterHub from "./SavingPeterHub";
import FillBlankView from "./FillBlankView";
import MemorizationView from "./MemorizationView";
import ChronologyView from "./ChronologyView";
import DailyNameView from "./DailyNameView";
import TwentyQuestionsHub from "./TwentyQuestionsHub";
import { twentyQMultiplayerEnabled } from "../lib/twentyQuestionsMultiplayer";
import type { OpenGameArticle } from "../lib/gameArticles";
import BackButton from "./BackButton";
import Icon from "./Icon";
import { useGamesAccess } from "../lib/gamesAccess";
import { MembersOnlyTeaser } from "./ArticleBodyGate";
import "./Game.css";

interface GameViewProps {
  session: Session;
  onClose: () => void;
  /** Bumped by App.tsx when the Games nav entry point is tapped while Games mode is ALREADY showing —
   * treated the same way re-tapping an already-active tab returns to that tab's root in many apps:
   * jump back to Game Center instead of silently doing nothing. */
  gameCenterNonce: number;
  /** Leaves Games mode and opens an article — a reveal's "Read about …" link. */
  onOpenArticle?: OpenGameArticle;
}

const GAME_FEATURE_KEYS = GAMES.map((g) => g.feature);

/** Full-screen "Games" takeover — same pattern as TimelineView/MyProfileView (a boolean in App.tsx
 * renders this over the whole app body; the map/Bible layout underneath stays mounted). A thin router:
 * GameCenter is the landing list; each selected game owns its own header/back-button/state entirely
 * (BibleTriviaView, FillBlankView) and hands back to GameCenter via onBack when done, rather than this
 * component needing to know anything about a given game's internals.
 *
 * Always starts at Game Center on mount (no persisted "resume where I left off") — App.tsx already
 * closes Games mode (unmounting this) the moment the reader taps any other nav tab, so the only way
 * back in is deliberately tapping Games again, and that should land on the list, not silently drop
 * them back into whatever they were playing before they navigated away. */
/** Games are members-only once the article paywall is ON (sql/061 §8; Robbie, 2026-12-01). The nav entry
 * stays; a free account lands on this screen instead of Game Center. While the paywall is OFF everyone
 * gets Game Center exactly as before. */
export default function GameView(props: GameViewProps) {
  const access = useGamesAccess();
  if (access.status === "open") return <GameViewInner {...props} />;
  return (
    <div className="game-root games-locked">
      <div className="games-locked-head">
        <BackButton onClick={props.onClose} />
        <h2>Games</h2>
      </div>
      {access.status === "loading" ? (
        <div className="article-body-skeleton" aria-busy="true" aria-label="Loading games" />
      ) : (
        <MembersOnlyTeaser
          title="Games are for members"
          line="Games are part of Capstone Plus: Bible Trivia with friends, Daily Name, Saving Peter and every other game."
          shapes={GAMES.slice(0, 3).map((g) => g.title)}
          preview={access.preview}
        />
      )}
    </div>
  );
}

function GameViewInner({ session, onClose, gameCenterNonce, onOpenArticle }: GameViewProps) {
  const [activeGame, setActiveGame] = useState<string | null>(null);

  const selectGame = (key: string) => setActiveGame(key);

  // Ask once, early, whether 20 Questions multiplayer exists yet (sql/057), so its first screen is
  // ready by the time anyone opens it.
  useEffect(() => {
    void twentyQMultiplayerEnabled();
  }, []);
  const backToCenter = () => setActiveGame(null);

  // Only react on an actual CHANGE to the nonce, not its initial value on mount — otherwise Games
  // mode would jump to Game Center a second, redundant time right as it opens.
  const prevNonceRef = useRef(gameCenterNonce);
  useEffect(() => {
    if (gameCenterNonce !== prevNonceRef.current) {
      prevNonceRef.current = gameCenterNonce;
      backToCenter();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameCenterNonce]);

  // Per-game stages (lib/features.ts). GameCenter hides a game's card; this handles a game that is
  // already open when it stops being visible to this viewer (in practice: the owner switching from
  // Test view to Live view, or flipping it to Testing, while inside it). A solo game goes straight
  // back to Game Center. The multiplayer games are told instead, and leave only once the player
  // is not in a room — a lobby or match already under way is never cut off; only creating, joining
  // or starting a fresh room from their entry screens is gated.
  const stages = useFeatures(GAME_FEATURE_KEYS);
  const activeDef = GAMES.find((g) => g.key === activeGame);
  const activeVisible = activeDef ? stages[activeDef.feature].visible : true;
  const isMultiplayerGame = activeGame === "bible-trivia" || activeGame === "saving-peter" || activeGame === "twenty-questions";
  useEffect(() => {
    if (activeGame && !activeVisible && !isMultiplayerGame) backToCenter();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeGame, activeVisible, isMultiplayerGame]);
  if (activeGame && !activeVisible && !isMultiplayerGame) return null;

  if (activeGame === "bible-trivia") return <BibleTriviaView session={session} onBack={backToCenter} available={activeVisible} />;
  if (activeGame === "saving-peter") return <SavingPeterHub session={session} onBack={backToCenter} available={activeVisible} />;
  if (activeGame === "fill-blank") return <FillBlankView onBack={backToCenter} />;
  if (activeGame === "memorization") return <MemorizationView onBack={backToCenter} />;
  if (activeGame === "chronology") return <ChronologyView onBack={backToCenter} />;
  if (activeGame === "daily-name") return <DailyNameView onBack={backToCenter} onOpenArticle={onOpenArticle} />;
  if (activeGame === "twenty-questions")
    return <TwentyQuestionsHub session={session} onBack={backToCenter} onOpenArticle={onOpenArticle} available={activeVisible} />;

  return (
    <div className="game-root" data-page-bg="game-center">
      {/* The page's one header: a filled banner, so it cannot be read as another game row. The name
          appears here only. Other game screens keep the plain .game-header bar. */}
      <header className="game-header game-center-header">
        <BackButton onClick={onClose} ariaLabel="Close Games" iconOnly />
        <h2 className="games-inline-icon">
          <Icon name="games" />
          Game Center
        </h2>
        <p>Pick a game to play with friends.</p>
      </header>
      <div className="game-body">
        <GameCenter onSelectGame={selectGame} />
      </div>
    </div>
  );
}
