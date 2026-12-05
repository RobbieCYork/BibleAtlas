import { useState, type ReactNode } from "react";
import Icon from "./Icon";
import type { ArticleBodyState } from "../lib/articleBodies";
import "./ArticleBodyGate.css";
import { GuestPromptCard } from "./GuestPrompt";
import { GUEST_PROMPTS, OPEN_ARTICLES_INDEX_EVENT } from "../lib/accountPrompt";

/**
 * Everything an article shows where its body would be when the body is not (yet) readable: loading,
 * locked behind the membership, unavailable, or failed. The header above it is always there.
 *
 * The locked teaser contains NO article text at all — the "preview" is shapes, not blurred words —
 * because the body never reached this device. That is the point of the paywall (sql/061).
 */
export default function ArticleBodyGate({ state, children }: { state: ArticleBodyState; children: () => ReactNode }) {
  if (state.status === "ready") {
    return (
      <>
        {state.offlineCopy && <p className="article-body-offline-note">Saved copy — you're offline.</p>}
        {children()}
      </>
    );
  }
  if (state.status === "loading") {
    return (
      <div className="article-body-skeleton" aria-busy="true" aria-label="Loading the article">
        <Lines n={4} />
        <Lines n={3} />
      </div>
    );
  }
  if (state.status === "guest") {
    // No account: the header above is the free top of the article (the same part the public pages
    // showed); the rest is one free account away. Shapes only, no article text, as for the paywall.
    return (
      <section className="article-locked article-guest">
        <div className="article-locked-shapes" aria-hidden="true">
          {GUEST_SHAPE_SECTIONS.map((t) => (
            <div key={t} className="article-locked-shape">
              <span className="article-locked-shape-title">{t}</span>
              <Lines n={2} />
            </div>
          ))}
        </div>
        <GuestGateCard />
      </section>
    );
  }
  if (state.status === "locked")
    return (
      <MembersOnlyTeaser
        title="The full article is part of Capstone Plus"
        line="Capstone Plus includes the full article: snapshot, Bible references, deeper study and reflection."
        shapes={SHAPE_SECTIONS}
        preview={state.preview}
      />
    );
  if (state.status === "missing") {
    return (
      <div className="article-body-message" role="status">
        <p>This article isn't available right now. Please try again later.</p>
      </div>
    );
  }
  return (
    <div className="article-body-message" role="alert">
      <p>
        {state.offline
          ? "This article needs a connection the first time you open it."
          : "Couldn't load this article. Check your connection and try again."}
      </p>
      <button type="button" className="article-body-retry" onClick={state.retry}>
        Try again
      </button>
    </div>
  );
}

function Lines({ n }: { n: number }) {
  return (
    <div className="article-body-lines" aria-hidden="true">
      {Array.from({ length: n }, (_, i) => (
        <span key={i} className="article-body-line" style={{ width: i === n - 1 ? "62%" : `${94 - i * 5}%` }} />
      ))}
    </div>
  );
}

/** The article gate is deliberately two lines on a phone (message + this) so the faded sections show behind it. */
function GuestGateCard() {
  return (
    <GuestPromptCard
      message={GUEST_PROMPTS.article}
      why={
        <>
          Free access to{" "}
          <button
            type="button"
            className="article-guest-link"
            onClick={() => window.dispatchEvent(new Event(OPEN_ARTICLES_INDEX_EVENT))}
          >
            1,000+ articles
          </button>
          , plus notes and highlights.
        </>
      }
      className="article-guest-card"
    />
  );
}

/** Guests see more sections than a locked member (the card sits at the foot of the screen over them). */
const GUEST_SHAPE_SECTIONS = ["Snapshot", "Bible References", "Dig Deeper", "Historical Background", "Archaeology", "Reflection", "Further Reading"];

const SHAPE_SECTIONS = ["Snapshot", "Bible References", "Dig Deeper"];

/** The members-only card over faded shapes of what a member would see. Used by articles and by the
 * locked Games screen (GameView). Contains no member content at all. */
export function MembersOnlyTeaser({
  title,
  line,
  shapes,
  preview,
}: {
  title: string;
  line: string;
  shapes: string[];
  preview: boolean;
}) {
  const [askedToJoin, setAskedToJoin] = useState(false);
  return (
    <section className="article-locked" aria-labelledby="article-locked-title">
      <div className="article-locked-shapes" aria-hidden="true">
        {shapes.map((t) => (
          <div key={t} className="article-locked-shape">
            <span className="article-locked-shape-title">{t}</span>
            <Lines n={2} />
          </div>
        ))}
      </div>
      <div className="article-locked-card">
        <span className="article-locked-icon" aria-hidden="true">
          <Icon name="lock" />
        </span>
        <h4 id="article-locked-title">{title}</h4>
        <p>{line}</p>
        {askedToJoin ? (
          <p className="article-locked-soon" role="status">
            Capstone Plus is coming soon. It isn't available to join yet.
          </p>
        ) : (
          <button type="button" className="article-locked-join" onClick={() => setAskedToJoin(true)}>
            About Capstone Plus
          </button>
        )}
        {preview && <p className="article-locked-preview-note">Admin preview: this is what a free member sees.</p>}
      </div>
    </section>
  );
}
