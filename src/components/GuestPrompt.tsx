import { useLayoutEffect, useRef, type ReactNode } from "react";
import Icon from "./Icon";
import { closeAccountPrompt, openAccountScreen, useAccountPrompt } from "../lib/accountPrompt";
import { track } from "../lib/analytics";
import "./GuestPrompt.css";

/** The line under every guest prompt: what the account is for, and that it costs nothing. */
const WHY = "It's free. Your notes, highlights and place come with you on every device.";

/**
 * In place of an account-only screen (My Notes, Prayer List, Friends, Groups, Games...) for a visitor
 * with no account: one sentence, what the account is for, and the two ways in. Not a wall — the rest of
 * the app is one tap away in the same bar.
 */
export function GuestPromptCard({
  message,
  why = WHY,
  className,
}: {
  message: string;
  /** The line under the message. Defaults to the shared WHY sentence. */
  why?: ReactNode;
  className?: string;
}) {
  return (
    <section className={`guest-prompt-card no-print${className ? ` ${className}` : ""}`} aria-label="Account needed">
      <span className="guest-prompt-icon" aria-hidden="true">
        <Icon name="people" />
      </span>
      <p className="guest-prompt-message">{message}</p>
      <p className="guest-prompt-why">{why}</p>
      <div className="guest-prompt-actions">
        <button
          type="button"
          className="guest-prompt-primary"
          onClick={() => {
            track("guest.prompt", { action: "signup", where: "card" });
            openAccountScreen("signup");
          }}
        >
          Create a free account
        </button>
        <button
          type="button"
          className="guest-prompt-secondary"
          onClick={() => {
            track("guest.prompt", { action: "login", where: "card" });
            openAccountScreen("login");
          }}
        >
          Sign in
        </button>
      </div>
    </section>
  );
}

/**
 * The small card a guest sees the moment they reach for something that saves (a note, a highlight,
 * marking a chapter read). Mounted once in App; opened by askForAccount(). "Not now", Escape and the ×
 * all close it and leave the reader exactly where they were.
 */
export default function GuestPromptSheet() {
  const { prompt } = useAccountPrompt();
  if (!prompt) return null;
  return <GuestPromptDialog message={prompt} />;
}

function GuestPromptDialog({ message }: { message: string }) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const primaryRef = useRef<HTMLButtonElement | null>(null);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const opener = document.activeElement as HTMLElement | null;
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.setAttribute("open", "");
    primaryRef.current?.focus({ preventScroll: true });
    track("guest.prompt", { action: "shown" });
    return () => {
      if (dialog.open && typeof dialog.close === "function") dialog.close();
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);

  return (
    <dialog
      ref={dialogRef}
      className="guest-prompt-dialog"
      aria-labelledby="guest-prompt-title"
      onCancel={(e) => {
        e.preventDefault();
        closeAccountPrompt();
      }}
      onClose={(e) => {
        if (!e.currentTarget.open) closeAccountPrompt();
      }}
      onClick={(e) => {
        // A tap on the dimmed page behind the card closes it: this is a suggestion, not a gate.
        if (e.target === e.currentTarget) closeAccountPrompt();
      }}
    >
      <div className="guest-prompt-dialog-card">
        <button type="button" className="guest-prompt-close" onClick={closeAccountPrompt} aria-label="Close" title="Close">
          ×
        </button>
        <h2 id="guest-prompt-title" className="guest-prompt-message">
          {message}
        </h2>
        <p className="guest-prompt-why">{WHY}</p>
        <div className="guest-prompt-actions">
          <button
            ref={primaryRef}
            type="button"
            className="guest-prompt-primary"
            onClick={() => {
              track("guest.prompt", { action: "signup", where: "sheet" });
              openAccountScreen("signup");
            }}
          >
            Create a free account
          </button>
          <button
            type="button"
            className="guest-prompt-secondary"
            onClick={() => {
              track("guest.prompt", { action: "login", where: "sheet" });
              openAccountScreen("login");
            }}
          >
            Sign in
          </button>
          <button type="button" className="guest-prompt-later" onClick={closeAccountPrompt}>
            Not now
          </button>
        </div>
      </div>
    </dialog>
  );
}
