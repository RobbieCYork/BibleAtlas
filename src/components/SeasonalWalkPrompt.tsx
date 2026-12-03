import { useLayoutEffect, useRef } from "react";
import type { SeasonalWalk } from "../data/seasonalWalks";
import "./SeasonalWalkPrompt.css";

interface SeasonalWalkPromptProps {
  walk: SeasonalWalk;
  onStart: () => void;
  onLater: () => void;
  onNever: () => void;
  /** Escape or the × button: this session only. A backdrop click never closes it. */
  onClose: () => void;
}

/** The in-season invitation to a seasonal walk (when and how often: lib/seasonalWalkPrompt.ts). A
 * modal <dialog>, so focus stays inside it, the page behind is inert and Escape closes it. */
export default function SeasonalWalkPrompt({ walk, onStart, onLater, onNever, onClose }: SeasonalWalkPromptProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const startRef = useRef<HTMLButtonElement | null>(null);
  const art = walk.prompt;

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const opener = document.activeElement as HTMLElement | null;
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.setAttribute("open", "");
    startRef.current?.focus({ preventScroll: true });
    return () => {
      if (dialog.open && typeof dialog.close === "function") dialog.close();
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);

  return (
    <dialog
      ref={dialogRef}
      className="walk-prompt"
      aria-labelledby="walk-prompt-title"
      aria-describedby="walk-prompt-invite"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClose={(e) => {
        if (!e.currentTarget.open) onClose();
      }}
      onKeyDown={(e) => {
        // A modal dialog keeps the page behind inert, but Tab can still step out to the browser's
        // own controls; wrap it around inside the dialog instead.
        if (e.key !== "Tab") return;
        const items = [...e.currentTarget.querySelectorAll<HTMLElement>("button, a[href]")];
        if (items.length === 0) return;
        const first = items[0];
        const last = items[items.length - 1];
        if (e.shiftKey && (document.activeElement === first || !e.currentTarget.contains(document.activeElement))) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }}
      onClick={(e) => {
        // A click on the backdrop does NOT close it (Robbie closed it by accident that way): it only
        // nudges the card. Close is the ×, Maybe later, Don't show this again, or Escape.
        if (e.target !== e.currentTarget) return;
        const card = e.currentTarget.querySelector(".walk-prompt-card");
        card?.classList.remove("walk-prompt-nudge");
        void (card as HTMLElement | null)?.offsetWidth;
        card?.classList.add("walk-prompt-nudge");
      }}
    >
      <div className="walk-prompt-card">
        <button type="button" className="walk-prompt-close" onClick={onClose} aria-label="Close" title="Close">
          ×
        </button>
        <figure className="walk-prompt-figure">
          <img
            className="walk-prompt-image"
            src={art.image}
            alt={art.alt}
            style={{ objectPosition: art.focus }}
            decoding="async"
          />
          <figcaption className="walk-prompt-credit">
            <a href={art.sourceUrl} target="_blank" rel="noopener noreferrer">
              {art.credit}
            </a>
          </figcaption>
        </figure>
        <div className="walk-prompt-body">
          <p className="walk-prompt-eyebrow">
            <span aria-hidden="true">{walk.emoji}</span> Seasonal walk
          </p>
          <h2 id="walk-prompt-title" className="walk-prompt-title">
            {walk.title}
          </h2>
          <p id="walk-prompt-invite" className="walk-prompt-invite">
            {art.invite}
          </p>
          <div className="walk-prompt-actions">
            <button ref={startRef} type="button" className="walk-prompt-start" onClick={onStart}>
              View the journey
            </button>
            <button type="button" className="walk-prompt-later" onClick={onLater}>
              Maybe later
            </button>
            <button type="button" className="walk-prompt-never" onClick={onNever}>
              Don't show this again
            </button>
          </div>
          <p className="walk-prompt-where">You can start it any time from Options on the map.</p>
        </div>
      </div>
    </dialog>
  );
}
