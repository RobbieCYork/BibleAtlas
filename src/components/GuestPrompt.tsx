import { useEffect } from "react";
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
export function GuestPromptCard({ message, className }: { message: string; className?: string }) {
  return (
    <section className={`guest-prompt-card no-print${className ? ` ${className}` : ""}`} aria-label="Account needed">
      <span className="guest-prompt-icon" aria-hidden="true">
        <Icon name="people" />
      </span>
      <p className="guest-prompt-message">{message}</p>
      <p className="guest-prompt-why">{WHY}</p>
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
 * What a guest sees the moment they tap something that saves (a note, a highlight, marking a chapter
 * read): a small NON-BLOCKING note at the foot of the screen, not a modal. Nothing is dimmed, focus is
 * not taken and the reader can keep reading; it goes away by itself, or with the x. Mounted once in
 * App; opened by askForAccount(). It is only ever shown in answer to a tap that needs an account,
 * never to someone just reading or browsing.
 */
export default function GuestPromptSheet() {
  const { prompt } = useAccountPrompt();
  useEffect(() => {
    if (!prompt) return;
    track("guest.prompt", { action: "shown" });
    const t = window.setTimeout(closeAccountPrompt, 9000);
    return () => window.clearTimeout(t);
  }, [prompt]);
  if (!prompt) return null;
  return (
    <div className="guest-toast no-print" role="status" aria-live="polite">
      <p className="guest-toast-message">{prompt}</p>
      <div className="guest-toast-actions">
        <button
          type="button"
          className="guest-toast-primary"
          onClick={() => {
            track("guest.prompt", { action: "signup", where: "toast" });
            openAccountScreen("signup");
          }}
        >
          Create account
        </button>
        <button
          type="button"
          className="guest-toast-secondary"
          onClick={() => {
            track("guest.prompt", { action: "login", where: "toast" });
            openAccountScreen("login");
          }}
        >
          Sign in
        </button>
        <button type="button" className="guest-toast-close" onClick={closeAccountPrompt} aria-label="Dismiss" title="Dismiss">
          ×
        </button>
      </div>
    </div>
  );
}
