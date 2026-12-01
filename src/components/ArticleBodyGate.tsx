import { useState, type ReactNode } from "react";
import Icon from "./Icon";
import type { ArticleBodyState } from "../lib/articleBodies";
import "./ArticleBodyGate.css";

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
  if (state.status === "locked") return <LockedTeaser preview={state.preview} />;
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

const SHAPE_SECTIONS = ["Snapshot", "Bible References", "Dig Deeper"];

function LockedTeaser({ preview }: { preview: boolean }) {
  const [askedToJoin, setAskedToJoin] = useState(false);
  return (
    <section className="article-locked" aria-labelledby="article-locked-title">
      <div className="article-locked-shapes" aria-hidden="true">
        {SHAPE_SECTIONS.map((title) => (
          <div key={title} className="article-locked-shape">
            <span className="article-locked-shape-title">{title}</span>
            <Lines n={2} />
          </div>
        ))}
      </div>
      <div className="article-locked-card">
        <span className="article-locked-icon" aria-hidden="true">
          <Icon name="lock" />
        </span>
        <h4 id="article-locked-title">The full article is for members</h4>
        <p>Members get the full article: snapshot, Bible references, deeper study and reflection.</p>
        {askedToJoin ? (
          <p className="article-locked-soon" role="status">
            Memberships are coming soon. We'll let you know in the app as soon as you can join.
          </p>
        ) : (
          <button type="button" className="article-locked-join" onClick={() => setAskedToJoin(true)}>
            Become a member
          </button>
        )}
        {preview && <p className="article-locked-preview-note">Admin preview: this is what a free member sees.</p>}
      </div>
    </section>
  );
}
