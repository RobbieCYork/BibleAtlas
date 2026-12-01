import { useEffect, useRef, useState } from "react";
import { SIGNUP_CHURCH_MAX } from "../lib/signupChurch";
import { supabase, setRememberMe } from "../lib/supabase";
import Icon from "./Icon";
import SocialLinks from "./SocialLinks";
import "./AuthGate.css";

type Mode = "login" | "signup" | "reset";

/** Seconds a "Resend confirmation email" control stays disabled after firing — long enough that a
 * few impatient clicks in a row can't burn through Supabase's (very small) hourly email quota by
 * themselves. Doesn't prevent the quota being exhausted by other traffic, only by this button. */
const RESEND_COOLDOWN_SECONDS = 60;

/** Shortest password Supabase will accept for a *new* account, mirrored here so signup can say so in
 * the card instead of making the round trip. Matches ResetPasswordGate's own MIN_PASSWORD_LENGTH and
 * the project's auth setting; if that setting is ever raised, Supabase's own message still surfaces
 * through friendlyError() below, so this being stale degrades to a slower answer, not a wrong one.
 *
 * WHY THIS IS A CHECK IN handleSubmit AND NOT `minLength` ON THE INPUT. There is one password field
 * on this card and both tabs share it, so a `minLength` attribute applies to Log In as well — and a
 * login form has no business enforcing a password policy. The credential either matches what is
 * stored or it does not; a client-side minimum only locks out accounts whose password predates the
 * rule, which is exactly what happened to a real account here (a five-character password that had
 * been working stopped being accepted). Worse, `minLength` fails *silently* as far as this component
 * is concerned: the browser blocks the submit, handleSubmit never runs, no error state is ever set,
 * and all the reader gets is a native bubble that fades in a few seconds. Enforcing it here instead
 * means the rule applies to signup only, and that failing it produces a message that stays on screen. */
const MIN_NEW_PASSWORD_LENGTH = 6;

/** The front door of the entire app. Rendered by App.tsx above every panel, takeover, header and
 * tab bar whenever there is no *real* signed-in session — no session at all, or one that's merely
 * anonymous (Supabase's "Continue as Guest", now retired as an entry path but still sitting in the
 * live database for ~30 existing sessions we were told not to touch). Nothing behind this gate
 * mounts until sign-in or sign-up succeeds and hands back a non-anonymous session.
 *
 * Two deliberate exceptions live in App.tsx, not here: the password-recovery link flow
 * (ResetPasswordGate) and a first-time display name backfill (DisplayNameGate) both require a real
 * session to already exist, which by definition can't happen while this gate is showing — so there
 * is no ordering conflict to resolve on this end.
 *
 * IMPORTANT — what this gate is and isn't: it stops casual browsing and captures signups. It does
 * NOT make Scripture, articles, map or timeline content private — all of that ships in the public
 * JS bundle regardless of who's signed in, same as before this gate existed. The thing actually
 * protected by a real boundary is user data (notes, highlights, posts, profiles), via row-level
 * security in the database — signing up doesn't change that boundary, it was already there. */
/** What the landing page says the app does. Only things that exist and are switched on in the app
 * today (Reading Plans is deliberately absent: READING_PLANS_ENABLED is false in lib/features.ts). */
const FEATURES: { title: string; text: string; icon: React.ReactNode }[] = [
  {
    title: "Read with links",
    text: "Many names of people and places in the Bible text open an article about them.",
    icon: <path d="M12 6c-2-1.6-4.8-2.2-8-2.2v14.4c3.2 0 6 .6 8 2.2 2-1.6 4.8-2.2 8-2.2V3.8c-3.2 0-6 .6-8 2.2zM12 6v14.4" />,
  },
  {
    title: "Explore the map",
    text: "See where Bible events happened, and open a place to read about it.",
    icon: (
      <>
        <path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z" />
        <circle cx="12" cy="9.5" r="2.5" />
      </>
    ),
  },
  {
    title: "Follow the timeline",
    text: "Bible, church and world history side by side, from one screen.",
    icon: <path d="M3 12h18M7 12V7M12 12v5M17 12V8M5 7h4M10 17h4M15 8h4" />,
  },
  {
    title: "Browse articles",
    text: "Articles on the people, places and history of the Bible.",
    icon: <path d="M6 3h9l4 4v14H6zM14 3v5h5M9 12h7M9 16h7" />,
  },
  {
    title: "Notes and highlights",
    text: "Highlight verses and write notes that sync everywhere you sign in.",
    icon: <path d="M4 20l4.5-1L19 8.5a2.1 2.1 0 0 0-3-3L5.5 16zM14.5 7l3 3" />,
  },
  {
    title: "Play Bible games",
    text: "Test and build what you know with trivia and other games.",
    icon: (
      <>
        <rect x="3" y="7" width="18" height="11" rx="4" />
        <path d="M8 10.5v4M6 12.5h4M16 11.5h.01M18 13.5h.01" />
      </>
    ),
  },
  {
    title: "Friends and groups",
    text: "Add friends and join groups to study alongside other people.",
    icon: (
      <>
        <circle cx="9" cy="8" r="3" />
        <path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6M16 5.5a3 3 0 0 1 0 5.5M18 14.5c2 .8 3 2.6 3 5.5" />
      </>
    ),
  },
];

export default function AuthGate() {
  // Opens on Log In, not Sign Up. Nearly everyone who reaches this gate already has an account —
  // signed out, or back on a new device — and defaulting to signup made all of them click across
  // before they could type. Sign Up is one tap away in the toggle below and otherwise unchanged.
  // Nothing deep-links in expecting a particular tab: this component takes no props, and the only
  // query params the app reads (`invite`, `joinGroup`, recovery `code`) either stash to
  // localStorage and apply after *any* successful auth, or bypass this gate entirely.
  const [mode, setMode] = useState<Mode>("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [displayName, setDisplayName] = useState("");
  const [church, setChurch] = useState("");
  const [rememberMe, setRememberMeChecked] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  // Set right after a successful signup — while this holds an address, the card shows the
  // "check your email" screen instead of the login/signup form. Cleared by "Back to Log In".
  const [pendingEmail, setPendingEmail] = useState<string | null>(null);
  // Set when a *login* attempt bounces off "email not confirmed" — offers the same resend action
  // without leaving login mode, for someone who signed up earlier and is coming back unconfirmed.
  const [unconfirmedEmail, setUnconfirmedEmail] = useState<string | null>(null);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [resending, setResending] = useState(false);

  // Ticks the resend cooldown down to zero once a second.
  const cardRef = useRef<HTMLDivElement>(null);

  // The email field used to take focus through `autoFocus`, which also scrolls it into view. With a
  // landing page above the card that would jump a phone straight past the hero and raise the
  // keyboard. Where the card sits beside the hero (wide screens, nothing to scroll past) focus it as
  // before, without scrolling; on a phone the hero's buttons take the reader to the card instead.
  useEffect(() => {
    if (window.matchMedia("(min-width: 900px)").matches) {
      cardRef.current?.querySelector<HTMLInputElement>('input[name="email"]')?.focus({ preventScroll: true });
    }
  }, []);

  /** The hero's "Sign up free" / "Log in" buttons: pick the tab, then bring the card on screen. */
  const goToCard = (next: "login" | "signup") => {
    if (!pendingEmail) {
      setMode(next);
      setUnconfirmedEmail(null);
      resetStatus();
    }
    cardRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  };

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const t = setInterval(() => setResendCooldown((s) => Math.max(0, s - 1)), 1000);
    return () => clearInterval(t);
  }, [resendCooldown]);

  const resetStatus = () => {
    setError(null);
    setInfo(null);
  };

  const handleResend = async (target: string) => {
    resetStatus();
    setResending(true);
    try {
      const { error: err } = await supabase.auth.resend({ type: "signup", email: target });
      if (err) throw err;
      setInfo("Confirmation email sent again — check your inbox (and your spam or junk folder).");
      setResendCooldown(RESEND_COOLDOWN_SECONDS);
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setResending(false);
    }
  };

  /** HTTP status carried by supabase-js's auth errors (AuthApiError and AuthRetryableFetchError both
   * have one; AuthRetryableFetchError uses 0 for a fetch that never got a response at all). */
  const errorStatus = (err: unknown): number | undefined => {
    const status = (err as { status?: unknown } | null)?.status;
    return typeof status === "number" ? status : undefined;
  };

  const friendlyError = (err: unknown): string => {
    const raw = err instanceof Error ? err.message : "";
    const status = errorStatus(err);
    // supabase-js throws away the response body for every 5xx before anyone can read it: handleError()
    // in @supabase/auth-js short-circuits on status 500-504/520-530 and builds an
    // AuthRetryableFetchError from the *Response object* rather than the JSON inside it. Its message
    // helper then falls through to JSON.stringify(response) — which for a Response is "{}". So the
    // literal two characters "{}" is what a server-side auth failure hands this function, and until
    // now it was passed straight through to the card as the error text. A reader who has just had a
    // signup fail sees "{}" under the button, reads it as nothing at all, and reasonably concludes
    // the click did nothing — which is exactly what happened on the live site when Resend rejected
    // the SMTP credentials, GoTrue answered /signup with a 500, and the half-made account was rolled
    // back. Treat that placeholder as no message, and answer from the status instead.
    const msg = raw.trim() === "{}" ? "" : raw;
    const lower = msg.toLowerCase();
    if (lower.includes("already registered") || lower.includes("already exists") || lower.includes("user already"))
      return "That email already has an account — try logging in instead, or use “Forgot password?”";
    if (lower.includes("invalid login credentials"))
      return "Email or password didn't match — check both and try again.";
    if (lower.includes("email not confirmed"))
      return "Almost there — check your email for a confirmation link before logging in.";
    if (lower.includes("password") && (lower.includes("least") || lower.includes("short") || lower.includes("weak")))
      return `That password's too short — use at least ${MIN_NEW_PASSWORD_LENGTH} characters.`;
    if (lower.includes("rate limit"))
      return "Too many attempts — wait a minute and try again.";
    // Status 0 is supabase-js's "the fetch itself failed" — no response, so genuinely the reader's
    // connection (or ours being unreachable), not a server that answered with a fault.
    if (status === 0 || lower.includes("failed to fetch") || lower.includes("network"))
      return "Couldn't reach the server — check your connection and try again.";
    if (status !== undefined && status >= 500) {
      // Deliberately does NOT promise the account/email was or wasn't created: a 500 can land either
      // side of that line, and telling someone "nothing was saved" when something was is worse than
      // telling them less. What it does promise is true of every 5xx — the fault is ours, and what
      // they typed is not the problem.
      console.error("[auth-gate] server error, body unavailable (supabase-js discards 5xx bodies):", {
        status,
        name: err instanceof Error ? err.name : typeof err,
        rawMessage: raw,
      });
      return "Something went wrong on our end and the request didn't complete — this isn't a problem with what you typed. Wait a minute and try again; if it keeps happening, email admin@capstonebible.com.";
    }
    if (msg) return msg;
    console.error("[auth-gate] unhandled auth error, showing the generic message instead:", err);
    return "Something went wrong — try again.";
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    resetStatus();
    setLoading(true);
    try {
      if (mode === "reset") {
        const { error: err } = await supabase.auth.resetPasswordForEmail(email, {
          redirectTo: window.location.origin,
        });
        if (err) throw err;
        setInfo("Check your email for a link to reset your password.");
      } else if (mode === "login") {
        setRememberMe(rememberMe);
        const { error: err } = await supabase.auth.signInWithPassword({ email, password });
        if (err) {
          // A returning user who signed up, never clicked the link, and is now trying to log
          // in — give them a way forward right here instead of just a dead-end error.
          if (err.message.toLowerCase().includes("email not confirmed")) setUnconfirmedEmail(email);
          throw err;
        }
      } else {
        // Checked before the display-name lookup so the reader gets the cheapest failure first, and
        // before signUp so a password Supabase would reject anyway never costs a round trip.
        if (password.length < MIN_NEW_PASSWORD_LENGTH) {
          setError(`That password is too short — use at least ${MIN_NEW_PASSWORD_LENGTH} characters.`);
          return;
        }
        const trimmedName = displayName.trim();
        const { data: available } = await supabase.rpc("is_display_name_available", { p_name: trimmedName });
        if (available === false) {
          setError("That display name is taken — try another.");
          setLoading(false);
          return;
        }
        setRememberMe(true);
        const { data, error: err } = await supabase.auth.signUp({
          email,
          password,
          options: { emailRedirectTo: window.location.origin, data: { display_name: trimmedName, ...(church.trim() ? { church: church.trim().slice(0, SIGNUP_CHURCH_MAX) } : {}) } },
        });
        if (err) throw err;
        // Supabase deliberately doesn't return an error for signing up with an email that's already
        // registered and confirmed — it answers with a look-alike "success" payload instead, to
        // avoid letting this form be used to test which emails have accounts. The tell is an empty
        // `identities` array (a brand-new signup always has exactly one, for the email provider).
        if (data.user && data.user.identities?.length === 0) {
          setError("That email already has an account — try logging in instead, or use “Forgot password?”");
          setLoading(false);
          return;
        }
        setPendingEmail(email);
      }
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="auth-gate">
      <div className="auth-gate-backdrop" aria-hidden="true" />
      <div className="auth-gate-scrim" aria-hidden="true" />
      <div className="auth-gate-content">
        <section className="auth-gate-hero">
        <div className="auth-gate-intro">
          <div className="auth-gate-brand">
            <img src="/favicon.svg" className="auth-gate-logo" alt="" aria-hidden="true" />
            <p className="auth-gate-tagline">God&rsquo;s Word. Every day.</p>
          </div>
          <h1>Capstone Bible</h1>
          <p className="auth-gate-headline">Read Scripture alongside the places, people and history behind it.</p>
          <p className="auth-gate-pitch">
            An interactive map, a timeline, articles and games, with notes and highlights that sync
            everywhere you sign in.
          </p>
          <p className="auth-gate-free">Signing up is free.</p>
          <div className="auth-gate-cta">
            <button type="button" className="auth-gate-cta-primary" onClick={() => goToCard("signup")}>
              Sign up free
            </button>
            <button type="button" className="auth-gate-cta-secondary" onClick={() => goToCard("login")}>
              Log in
            </button>
          </div>
        </div>

        <div className="auth-gate-card" id="auth-card" ref={cardRef}>
          {pendingEmail ? (
            <div className="auth-gate-check-email">
              {/* Says the account was created *and* names the address, because those are the two
                * things a new reader can't otherwise tell: whether the click did anything at all,
                * and whether the address they typed is the one the mail is going to. A typo here is
                * the other reason a confirmation email never arrives, and it can only be caught by
                * showing it back to them. */}
              <h2>Account created — check your email</h2>
              <p>
                Your account is set up, and a confirmation email is on its way to{" "}
                <strong>{pendingEmail}</strong>. Click the link in it to activate the account, then come
                back here and log in.
              </p>
              <p className="auth-gate-spam-note">
                Don&rsquo;t see it after a few minutes? Check your spam or junk folder — first-time mail
                from a new sender often lands there.
              </p>
              <button
                type="button"
                className="auth-gate-submit"
                disabled={resending || resendCooldown > 0}
                onClick={() => handleResend(pendingEmail)}
              >
                {resending ? "Sending…" : resendCooldown > 0 ? `Resend available in ${resendCooldown}s` : "Resend confirmation email"}
              </button>
              <button
                type="button"
                className="auth-gate-back auth-gate-check-email-back"
                onClick={() => {
                  setPendingEmail(null);
                  setMode("login");
                  resetStatus();
                }}
              >
                ← Back to Log In
              </button>
              {error && (
                <p className="auth-gate-status auth-gate-error" role="alert">
                  {error}
                </p>
              )}
              {info && (
                <p className="auth-gate-status" role="status">
                  {info}
                </p>
              )}
            </div>
          ) : (
            <>
              <div className="auth-gate-mode-toggle" role="tablist" aria-label="Sign in or sign up">
                {/* Log In sits first, Sign Up second, so reading order matches the tab this card
                  * opens on. Safe to reorder: `mode` is the only source of truth for which tab is
                  * selected — nothing here or in AuthGate.css derives it from position or index
                  * (the toggle is a plain flex row with no :nth-child rules), and the shared
                  * password input below is a sibling of this toggle, not a child, so moving these
                  * two buttons doesn't remount it or disturb its mode-driven `autocomplete`. */}
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === "login"}
                  className={mode === "login" ? "active" : ""}
                  onClick={() => {
                    setMode("login");
                    setUnconfirmedEmail(null);
                    resetStatus();
                  }}
                >
                  Log In
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === "signup"}
                  className={mode === "signup" ? "active" : ""}
                  onClick={() => {
                    setMode("signup");
                    setUnconfirmedEmail(null);
                    resetStatus();
                  }}
                >
                  Sign Up
                </button>
              </div>

              {mode === "signup" && <p className="auth-gate-free">Free to join — just a name and email.</p>}
              {mode === "reset" && (
                <button
                  type="button"
                  className="auth-gate-back"
                  onClick={() => {
                    setMode("login");
                    resetStatus();
                  }}
                >
                  ← Back to Log In
                </button>
              )}

              <form className="auth-gate-form" onSubmit={handleSubmit}>
                {mode === "signup" && (
                  <input
                    type="text"
                    name="name"
                    placeholder="Name"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    required
                    autoComplete="name"
                    autoFocus
                  />
                )}
                {/* `username`, not `email`. Both autofill an address, but only `username` tells a
                 * password manager this is the *account identifier* half of a credential pair, so
                 * it has something to file the password under and something to fill next to it
                 * later. Chrome and iOS Safari both want it on sign-in and sign-up alike. The
                 * `name` attributes on these three fields are the same story from the other end:
                 * Safari's heuristics key off them, and a form of anonymous inputs is a form it
                 * can decline to offer to save. Nothing here stores a password — the browser's
                 * own manager does that, which is the only place it belongs. */}
                <input
                  type="email"
                  name="email"
                  placeholder="Email"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    if (unconfirmedEmail) setUnconfirmedEmail(null);
                  }}
                  required
                  autoComplete="username"
                />
                {mode !== "reset" && (
                  <div className="auth-gate-password-field">
                    {/* Already mode-aware, and left that way deliberately: React writes the new
                     * `autocomplete` onto this same DOM node when the tab flips, so the field
                     * never sits there advertising `new-password` on the Log In tab. Not keyed to
                     * `mode` on purpose — remounting it would make managers treat each tab switch
                     * as a brand-new form.
                     *
                     * Deliberately carries no `minLength`: this one node serves both tabs, so the
                     * attribute enforced a signup rule on Log In and locked out an existing shorter
                     * password. The signup minimum is MIN_NEW_PASSWORD_LENGTH, applied in
                     * handleSubmit — see the constant at the top of this file. */}
                    <input
                      type={showPassword ? "text" : "password"}
                      name="password"
                      placeholder="Password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      required
                      autoComplete={mode === "login" ? "current-password" : "new-password"}
                    />
                    <button
                      type="button"
                      className="auth-gate-password-toggle"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? "Hide password" : "Show password"}
                    >
                      <Icon name={showPassword ? "eyeOff" : "eye"} />
                    </button>
                  </div>
                )}
                {mode === "login" && (
                  <div className="auth-gate-form-extras">
                    <label className="auth-gate-remember-me">
                      <input
                        type="checkbox"
                        checked={rememberMe}
                        onChange={(e) => setRememberMeChecked(e.target.checked)}
                      />
                      Remember me
                    </label>
                    <button
                      type="button"
                      className="auth-gate-forgot-link"
                      onClick={() => {
                        setMode("reset");
                        resetStatus();
                      }}
                    >
                      Forgot password?
                    </button>
                  </div>
                )}
                {mode === "signup" && (
                  <>
                    <input
                      type="text"
                      name="church"
                      placeholder="Church you attend (optional)"
                      aria-label="Church you attend (optional)"
                      value={church}
                      onChange={(e) => setChurch(e.target.value)}
                      maxLength={SIGNUP_CHURCH_MAX}
                      autoComplete="off"
                    />
                    <p className="auth-gate-church-note">Only your friends see this. Change it anytime in your profile.</p>
                  </>
                )}
                <button type="submit" className="auth-gate-submit" disabled={loading}>
                  {loading ? "…" : mode === "login" ? "Log In" : mode === "signup" ? "Create Free Account" : "Send Reset Link"}
                </button>
                {/* The agreement notice, at the action it applies to. Sign-up only: a returning reader
                  * agreed when they made the account. New tab, so following a link does not throw
                  * away a half-filled form. No checkbox and no database column — the act of creating
                  * the account is the agreement, and the text says so in plain words. */}
                {mode === "signup" && (
                  <p className="auth-gate-legal-notice">
                    By creating an account, you agree to the{" "}
                    <a href="/terms" target="_blank" rel="noopener noreferrer">Terms of Service</a> and{" "}
                    <a href="/privacy" target="_blank" rel="noopener noreferrer">Privacy Policy</a>, and confirm you
                    are at least 13 years old.
                  </p>
                )}
              </form>
              {error && (
                <p className="auth-gate-status auth-gate-error" role="alert">
                  {error}
                </p>
              )}
              {mode === "login" && unconfirmedEmail && (
                <div className="auth-gate-unconfirmed">
                  <p>Haven&rsquo;t gotten the confirmation email, or lost it?</p>
                  <button
                    type="button"
                    className="auth-gate-resend-link"
                    disabled={resending || resendCooldown > 0}
                    onClick={() => handleResend(unconfirmedEmail)}
                  >
                    {resending
                      ? "Sending…"
                      : resendCooldown > 0
                        ? `Resend available in ${resendCooldown}s`
                        : "Resend confirmation email"}
                  </button>
                </div>
              )}
              {info && (
                <p className="auth-gate-status" role="status">
                  {info}
                </p>
              )}
            </>
          )}
        </div>
        </section>

        <section className="auth-gate-showcase" aria-labelledby="auth-gate-showcase-title">
          <h2 id="auth-gate-showcase-title">Read the Bible with the world around it</h2>
          <p className="auth-gate-showcase-lead">
            Open a passage and see where it happened, who was there and what else was going on.
          </p>

          <figure className="auth-gate-shots">
            <div className="auth-gate-browser">
              <div className="auth-gate-browser-bar" aria-hidden="true"><i /><i /><i /><span>capstonebible.com</span></div>
              <img
                src="/landing/landing-map.webp"
                width="1400"
                height="875"
                loading="lazy"
                decoding="async"
                alt="Capstone Bible on a computer: John 4 in the reading panel beside a map centred on Samaria."
              />
            </div>
            <div className="auth-gate-phone">
              <img
                src="/landing/landing-phone-article.webp"
                width="440"
                height="952"
                loading="lazy"
                decoding="async"
                alt="Capstone Bible on a phone: the article about Sychar, with its location, Bible reference and notable facts."
              />
            </div>
          </figure>

          <ul className="auth-gate-features">
            {FEATURES.map((f) => (
              <li key={f.title}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  {f.icon}
                </svg>
                <h3>{f.title}</h3>
                <p>{f.text}</p>
              </li>
            ))}
          </ul>

          <div className="auth-gate-split">
            <div>
              <h3>Follow the timeline</h3>
              <p>Bible, church and world history side by side. Move through the years and open an event to read about it.</p>
            </div>
            <div className="auth-gate-browser">
              <div className="auth-gate-browser-bar" aria-hidden="true"><i /><i /><i /><span>capstonebible.com</span></div>
              <img
                src="/landing/landing-timeline.webp"
                width="1200"
                height="760"
                loading="lazy"
                decoding="async"
                alt="The Capstone Bible timeline around AD 30, showing biblical and church history events and lifespans."
              />
            </div>
          </div>

          <div className="auth-gate-closing">
            <p className="auth-gate-closing-title">Signing up is free.</p>
            <div className="auth-gate-cta">
              <button type="button" className="auth-gate-cta-primary" onClick={() => goToCard("signup")}>
                Sign up free
              </button>
              <button type="button" className="auth-gate-cta-secondary" onClick={() => goToCard("login")}>
                Log in
              </button>
            </div>
          </div>
        </section>

        <footer className="auth-gate-footer">

        {/* Under the card, not above it. Every social post drives a stranger to this screen, and a
          * brand with no visible social presence on its own front door reads thinner than it is —
          * but the card is what they came to use, so the marks go below the fold of attention
          * rather than between the pitch and the form. Placement matters mechanically too: this
          * column is centred (see .auth-gate-content), so a row added *below* the card lifts the
          * card slightly rather than pushing it down, which is the opposite of what a row above it
          * would have done to the phone layout that was just tightened. */}
        {/* PUBLISHED CONTACT INFORMATION — App Store Review Guideline 1.2's fourth requirement, on
          * the one screen every visitor sees whether or not they ever get an account. The in-app
          * copy (account menu → Safety & Contact) is behind this gate by definition, and the
          * pre-rendered public pages are a different site; a reviewer who stops here still has to
          * be able to reach a person. Deliberately a plain mailto and a plain sentence: an address
          * that needs a form to reach is not published. */}
        <p className="auth-gate-contact">
          Questions, or something to report? <a href="mailto:admin@capstonebible.com">admin@capstonebible.com</a>
        </p>
        <p className="auth-gate-contact">
          <a href="/about">About Capstone Bible</a> · <a href="/terms">Terms of Service</a> ·{" "}
          <a href="/privacy">Privacy Policy</a>
        </p>

        <SocialLinks className="auth-gate-social" />
        </footer>
      </div>
    </div>
  );
}
