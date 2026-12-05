import { useEffect, useRef, useState } from "react";
import { SIGNUP_CHURCH_MAX } from "../lib/signupChurch";
import { availableDisplayName } from "../lib/signupName";
import { isReturningDevice, markReturningDevice } from "../lib/returningDevice";
import { supabase, setRememberMe } from "../lib/supabase";
import { googleRedirectTo, useGoogleSignInReady } from "../lib/googleSignIn";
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

/** Digits in the email confirmation code (Supabase Auth's default OTP length). */
const CODE_LENGTH = 6;

/** The front door of the entire app. Drawn two ways: by main.tsx on its own for a signed-out visit
 * to "/" (the fast landing: the app chunk is not downloaded at all), and by App.tsx above every
 * panel, takeover, header and tab bar whenever there is no *real* signed-in session — no session at all, or one that's merely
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
 * app chunk (AppRoot), which anyone can still request directly, same as before this gate existed.
 * The fast landing simply doesn't ask for it. The thing actually
 * protected by a real boundary is user data (notes, highlights, posts, profiles), via row-level
 * security in the database — signing up doesn't change that boundary, it was already there. */
/** What the landing page says the app does: four things, not seven (conversion playbook, 2026-12-01 —
 * seven equal tiles split attention). Games, groups and the seasonal walks move to the one-line "Also
 * inside" row under them. Only things that exist and are switched on in the app today (Reading Plans
 * is deliberately absent: READING_PLANS_ENABLED is false in lib/features.ts). Nothing here quotes or
 * shows article text: the articles are described, never sampled. */
const FEATURES: { title: string; text: string; icon: React.ReactNode }[] = [
  {
    title: "Explore the map",
    text: "See where Bible events happened, from Ur to Rome, and open a place to read about it.",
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
    title: "Read the articles",
    text: "Articles on the people, places and history of the Bible, linked from the text as you read.",
    icon: <path d="M6 3h9l4 4v14H6zM14 3v5h5M9 12h7M9 16h7" />,
  },
  {
    title: "Notes and highlights",
    text: "Highlight verses and write notes that sync everywhere you sign in.",
    icon: <path d="M4 20l4.5-1L19 8.5a2.1 2.1 0 0 0-3-3L5.5 16zM14.5 7l3 3" />,
  },
];

/** Real phone screenshots of the app as a guest sees it (public/landing). Counts are the ones the
 * Articles screen itself shows: 117 places, 1,067 articles in all (1,000+). */
const GALLERY: { title: string; text: string; src: string; height: number; alt: string }[] = [
  {
    title: "Read the Bible in context",
    text: "Four public-domain versions. Tap a highlighted name to see who they were and where it happened.",
    src: "/landing/landing-phone-reader.webp",
    height: 752,
    alt: "The Bible reader on a phone, showing Matthew 1 with people's names linked.",
  },
  {
    title: "Explore the map of the Bible",
    text: "117 biblical places on a map of the ancient world. Open one to read its story.",
    src: "/landing/landing-phone-map.webp",
    height: 752,
    alt: "The map on a phone, centred on Israel and the Eastern Mediterranean with place markers.",
  },
  {
    title: "1,000+ in-depth articles",
    text: "People, places, topics, archaeology and history, written from a Protestant evangelical position with other views noted.",
    src: "/landing/landing-phone-browse.webp",
    height: 760,
    alt: "The Articles screen on a phone, listing Places, People, Topics, Archaeology and Timeline Events.",
  },
];

interface AuthGateProps {
  /** Called once, the first time the reader starts using the card (focus or typing). main.tsx uses it
   * to start fetching the app itself while they type, so logging in does not wait on the download.
   * Absent when App renders this gate after a sign-out: the app is already loaded then. */
  onIntent?: () => void;
  /** Which tab the card opens on. Absent: Sign Up for a new device, Log In for a returning one. */
  initialMode?: "login" | "signup";
  /** Present when this screen is drawn over the app for a guest (Sign in / Create account, or a guest
   * prompt): adds a way back to what they were reading, and brings the card straight into view. */
  onClose?: () => void;
  /** Present on the first-visit landing (App): adds "Continue as guest", which goes into the app. */
  onContinueGuest?: () => void;
}

export default function AuthGate({ onIntent, initialMode, onClose, onContinueGuest }: AuthGateProps = {}) {
  // Sign Up for a first visit, Log In for a device that has signed in or signed up before
  // (lib/returningDevice.ts). It used to open on Log In for everyone, which made every new visitor —
  // the people every social post sends here — switch tabs before they could type (conversion
  // playbook, 2026-12-01). Read once, on mount; nothing deep-links in expecting a particular tab:
  // the only query params the app reads (`invite`, `joinGroup`, `joinChurch`, recovery `code`)
  // either stash to localStorage and apply after *any* successful auth, or bypass this gate.
  const [mode, setMode] = useState<Mode>(() => initialMode ?? (isReturningDevice() ? "login" : "signup"));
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
  // The 6-digit code typed on the "enter your code" screen (see handleVerifyCode).
  const [code, setCode] = useState("");
  const [verifying, setVerifying] = useState(false);

  // Ticks the resend cooldown down to zero once a second.
  const cardRef = useRef<HTMLDivElement>(null);

  // "Continue with Google" is drawn only while feature_release says google_signin is live
  // (lib/googleSignIn.ts) — hidden for no row, a false row, or a failed read.
  const googleReady = useGoogleSignInReady();
  const handleGoogle = async () => {
    resetStatus();
    setLoading(true);
    try {
      setRememberMe(true);
      markReturningDevice();
      const { error: err } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo: googleRedirectTo() },
      });
      if (err) throw err;
      // On success the browser is already navigating to Google; loading stays true until it leaves.
    } catch (err) {
      setError(friendlyError(err));
      setLoading(false);
    }
  };

  // The email field used to take focus through `autoFocus`, which also scrolls it into view. With a
  // landing page above the card that would jump a phone straight past the hero and raise the
  // keyboard. Where the card sits beside the hero (wide screens, nothing to scroll past) focus it as
  // before, without scrolling; on a phone the hero's buttons take the reader to the card instead.
  //
  // The first field, not always the email: on the Sign Up tab that is Name. (The Name field used to
  // carry `autoFocus`, which on a phone scrolled straight past the hero and raised the keyboard the
  // moment the page opened on Sign Up.)
  useEffect(() => {
    if (window.matchMedia("(min-width: 900px)").matches) {
      cardRef.current?.querySelector<HTMLInputElement>(".auth-gate-form input")?.focus({ preventScroll: true });
    } else if (onClose) {
      // Opened over the app by a guest who asked to sign in or sign up: they have already chosen, so
      // the card, not the hero, is what they should see first. Instant: a smooth scroll needs frames.
      cardRef.current?.scrollIntoView({ behavior: "instant", block: "start" });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Escape closes the screen when it was opened over the app.
  useEffect(() => {
    if (!onClose) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // Fires onIntent once, on the first focus or keystroke inside the card.
  const intentSent = useRef(false);
  const noteIntent = () => {
    if (intentSent.current || !onIntent) return;
    intentSent.current = true;
    onIntent();
  };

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

  /** Sends a fresh confirmation email (the project's template carries a 6-digit code; a template that
   * still sends a link works too, the link path is untouched). `openCodeScreen` is for the Log In
   * path: an unconfirmed account gets its code and lands on the same entry screen a new sign-up does. */
  const handleResend = async (target: string, openCodeScreen = false) => {
    resetStatus();
    setResending(true);
    try {
      const { error: err } = await supabase.auth.resend({ type: "signup", email: target });
      if (err) throw err;
      setResendCooldown(RESEND_COOLDOWN_SECONDS);
      setCode("");
      if (openCodeScreen) {
        setPendingEmail(target);
        setUnconfirmedEmail(null);
      }
      setInfo("New code sent — check your inbox (and your spam or junk folder).");
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setResending(false);
    }
  };

  /** Confirms the account with the 6-digit code from the email. On success supabase-js stores the
   * session and fires SIGNED_IN, which is exactly what clicking the old link did: main.tsx / App.tsx
   * react to it and the normal first-run path (welcome tour, saved destination, church card) runs. */
  const handleVerifyCode = async (target: string, token: string) => {
    if (verifying || token.length !== CODE_LENGTH) return;
    resetStatus();
    setVerifying(true);
    try {
      setRememberMe(true);
      const { error: err } = await supabase.auth.verifyOtp({ email: target, token, type: "signup" });
      if (err) throw err;
      markReturningDevice();
    } catch (err) {
      const status = errorStatus(err);
      const lower = (err instanceof Error ? err.message : "").toLowerCase();
      const errCode = (err as { code?: unknown } | null)?.code;
      if (errCode === "otp_expired" || lower.includes("expired") || lower.includes("invalid") || status === 403 || status === 422) {
        setError("That code didn't work. It's either mistyped or has expired (codes last about an hour). Check the digits, or tap Resend code for a new one.");
      } else {
        setError(friendlyError(err));
      }
      setCode("");
    } finally {
      setVerifying(false);
    }
  };

  /** Keeps digits only (so a pasted "123 456" or "123-456" works) and submits on the sixth. */
  const onCodeChange = (target: string, raw: string) => {
    const digits = raw.replace(/\D/g, "").slice(0, CODE_LENGTH);
    setCode(digits);
    if (digits.length === CODE_LENGTH) void handleVerifyCode(target, digits);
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
      return "Almost there — this account needs its email confirmed before you can log in.";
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
        markReturningDevice();
      } else {
        // Checked before signUp so a password Supabase would reject anyway never costs a round trip.
        if (password.length < MIN_NEW_PASSWORD_LENGTH) {
          setError(`That password is too short — use at least ${MIN_NEW_PASSWORD_LENGTH} characters.`);
          return;
        }
        // A name someone else already has is no longer a reason to refuse the sign-up: it gets a short
        // number added, and can be changed in My Profile (lib/signupName.ts).
        const trimmedName = await availableDisplayName(displayName);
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
        markReturningDevice();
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
        {/* Top bar: logo and name only. Returning members log in from the card's Log in / Sign up tabs,
          * which sit on the first screen on desktop and phones (Robbie, 2026-12-01). */}
        <header className={`auth-gate-topbar${onClose ? " auth-gate-topbar-over-app" : ""}`}>
          <span className="auth-gate-topbar-brand">
            <img src="/favicon.svg" className="auth-gate-logo" alt="" aria-hidden="true" width="32" height="32" />
            Capstone Bible
          </span>
          {onClose && (
            <button
              type="button"
              className="auth-gate-topbar-back"
              onClick={onClose}
              aria-label="Keep reading without an account"
            >
              &larr; Keep reading
            </button>
          )}
        </header>

        <section className="auth-gate-hero">
        <div className="auth-gate-intro">
          <h1>Read Scripture alongside the places, people and history behind it.</h1>
          <p className="auth-gate-pitch">
            Open any chapter and tap a name or a place: the map shows where it happened, and the
            timeline shows what else was going on.
          </p>
          <div className="auth-gate-cta">
            <button type="button" className="auth-gate-cta-primary" onClick={() => goToCard("signup")}>
              Create a free account
            </button>
            {onContinueGuest && (
              <button type="button" className="auth-gate-cta-secondary" onClick={onContinueGuest}>
                Continue as guest
              </button>
            )}
          </div>
          <p className="auth-gate-signin-line">
            Already have an account?{" "}
            <button type="button" className="auth-gate-link" onClick={() => goToCard("login")}>
              Sign in
            </button>
          </p>
          {/* Each claim is in the Privacy Policy (src/data/legalDocuments.ts, section 2): no sale of
            * personal information, no ads, no advertising or third-party analytics trackers. */}
          <p className="auth-gate-trust">Free account. No ads. We don&rsquo;t sell your data.</p>
        </div>

        <div className="auth-gate-card" id="auth-card" ref={cardRef} onFocusCapture={noteIntent} onInputCapture={noteIntent}>
          {pendingEmail ? (
            <div className="auth-gate-check-email">
              {/* Says the account was created *and* names the address, because those are the two
                * things a new reader can't otherwise tell: whether the click did anything at all,
                * and whether the address they typed is the one the mail is going to. A typo here is
                * the other reason a confirmation email never arrives, and it can only be caught by
                * showing it back to them. */}
              <h2>Enter your 6-digit code</h2>
              <p>
                We emailed a code to <strong>{pendingEmail}</strong>. Type it below to confirm your
                account and sign in.
              </p>
              <form
                className="auth-gate-code-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleVerifyCode(pendingEmail, code);
                }}
              >
                <input
                  type="text"
                  name="code"
                  className="auth-gate-code-input"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  autoComplete="one-time-code"
                  maxLength={CODE_LENGTH + 4}
                  placeholder="123456"
                  aria-label="6-digit confirmation code"
                  value={code}
                  onChange={(e) => onCodeChange(pendingEmail, e.target.value)}
                  autoFocus
                />
                <button type="submit" className="auth-gate-submit" disabled={verifying || code.length !== CODE_LENGTH}>
                  {verifying ? "Checking…" : "Confirm and sign in"}
                </button>
              </form>
              <p className="auth-gate-spam-note">
                Don&rsquo;t see it after a few minutes? Check your spam or junk folder — first-time mail
                from a new sender often lands there. If your email has a link instead of a code, open
                the link on this device and you&rsquo;ll be signed in.
              </p>
              <button
                type="button"
                className="auth-gate-resend-link"
                disabled={resending || resendCooldown > 0}
                onClick={() => handleResend(pendingEmail)}
              >
                {resending ? "Sending…" : resendCooldown > 0 ? `Resend code in ${resendCooldown}s` : "Resend code"}
              </button>
              <button
                type="button"
                className="auth-gate-back auth-gate-check-email-back"
                onClick={() => {
                  setPendingEmail(null);
                  setCode("");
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
              {googleReady && mode !== "reset" && (
                <>
                  <button type="button" className="auth-gate-google" onClick={handleGoogle} disabled={loading}>
                    <svg className="auth-gate-google-g" viewBox="0 0 48 48" width="18" height="18" aria-hidden="true">
                      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
                    </svg>
                    <span>Continue with Google</span>
                  </button>
                  <div className="auth-gate-or" role="separator" aria-label="or">
                    <span>or</span>
                  </div>
                </>
              )}
              <div className="auth-gate-mode-toggle" role="tablist" aria-label="Sign in or sign up">
                {/* Log In first, Sign Up second. Which one is selected when the card opens depends on
                  * the device (see `mode` above), not on this order. `mode` is the only source of
                  * truth for the selected tab — nothing here or in AuthGate.css derives it from
                  * position or index — and the shared password input below is a sibling of this
                  * toggle, so neither tab switch remounts it or disturbs its `autocomplete`. */}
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

              {mode === "signup" && <p className="auth-gate-free">Signing up is free.</p>}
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
                    aria-label="Your name"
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
                      placeholder={mode === "signup" ? `Password (${MIN_NEW_PASSWORD_LENGTH}+ characters)` : "Password"}
                      aria-label="Password"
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
                  <p>This account isn&rsquo;t confirmed yet. We&rsquo;ll email you a 6-digit code to finish.</p>
                  <button
                    type="button"
                    className="auth-gate-resend-link"
                    disabled={resending}
                    onClick={() => handleResend(unconfirmedEmail, true)}
                  >
                    {resending ? "Sending…" : "Send me a code"}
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

        {/* Below the hero, in the order the conversion playbook (2026-12-01) sets out: how it works,
          * what is inside, who it is for, where we stand, common questions, one closing button.
          * Every claim here is true of the app today; there are no testimonials, user counts or
          * ratings because there are none on file yet, and none may be invented. No article text is
          * quoted or pictured: the screenshots show Scripture, the map and timeline titles only. */}
        <section className="auth-gate-showcase" aria-labelledby="auth-gate-showcase-title">
          <h2 id="auth-gate-showcase-title">How it works</h2>

          <ol className="auth-gate-steps">
            <li>
              <span className="auth-gate-step-num" aria-hidden="true">1</span>
              <h3>Open any chapter</h3>
              <p>Read in the World English Bible, King James Version, American Standard Version or Berean Standard Bible.</p>
            </li>
            <li>
              <span className="auth-gate-step-num" aria-hidden="true">2</span>
              <h3>Tap a name or a place</h3>
              <p>Many names in the text are links. Tap one to see where it happened on the map and who was there.</p>
            </li>
            <li>
              <span className="auth-gate-step-num" aria-hidden="true">3</span>
              <h3>Follow it on the timeline</h3>
              <p>See the passage beside the rest of Bible, church and world history.</p>
            </li>
          </ol>

          <ul className="auth-gate-gallery">
            {GALLERY.map((g) => (
              <li key={g.title}>
                <img src={g.src} width="400" height={g.height} loading="lazy" decoding="async" alt={g.alt} />
                <h3>{g.title}</h3>
                <p>{g.text}</p>
              </li>
            ))}
          </ul>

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
          <p className="auth-gate-also">
            <strong>Also inside:</strong> Bible games and trivia, friends and study groups, and seasonal
            walks for Advent and Holy Week.
          </p>

          <div className="auth-gate-split">
            <div>
              <h3>The whole story in one timeline</h3>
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

          <div className="auth-gate-audience">
            <h2>Who it&rsquo;s for</h2>
            <ul>
              <li>
                <h3>On your own</h3>
                <p>Understand what you&rsquo;re reading: where it happened, who was there and when.</p>
              </li>
              <li>
                <h3>Families and homeschool</h3>
                <p>See the journeys on a map, and test what you know with Bible games.</p>
              </li>
              <li>
                <h3>Small groups and churches</h3>
                <p>Add friends, start a group and study together.</p>
              </li>
            </ul>
          </div>

          <div className="auth-gate-stand">
            <h2>Where we stand</h2>
            <p>
              Capstone Bible&rsquo;s articles are written from a Protestant evangelical position. Where
              Catholic, Orthodox, Jewish or other traditions see a question differently, the articles
              say so and describe that view fairly.
            </p>
            <p>
              Spot a mistake? Every screen has a way to report it. <a href="/about">Read why Capstone Bible was built.</a>
            </p>
          </div>

          <div className="auth-gate-faq">
            <h2>Questions</h2>
            <details>
              <summary>Is it really free?</summary>
              <p>Yes. The core app is free, creating an account costs nothing, and there are no ads. An optional Capstone Plus membership is coming; it is not required to get started.</p>
            </details>
            <details>
              <summary>Which Bible translations can I read?</summary>
              <p>The World English Bible, the King James Version, the American Standard Version and the Berean Standard Bible.</p>
            </details>
            <details>
              <summary>Where do you stand theologically?</summary>
              <p>
                The articles are written from a Protestant evangelical position, and note where other
                traditions disagree. Where evangelicals themselves differ, they say that too.
              </p>
            </details>
            <details>
              <summary>Do I need to download anything?</summary>
              <p>No. It runs in the web browser on your phone, tablet or computer.</p>
            </details>
            <details>
              <summary>What do you do with my data?</summary>
              <p>
                We don&rsquo;t sell your personal information, show ads or use third-party analytics
                trackers. Your private notes are visible only to you. The{" "}
                <a href="/privacy">Privacy Policy</a> has the details.
              </p>
            </details>
            <details>
              <summary>Is it OK for kids?</summary>
              <p>Accounts are for ages 13 and up.</p>
            </details>
          </div>

          <div className="auth-gate-closing">
            <div className="auth-gate-cta">
              <button type="button" className="auth-gate-cta-primary" onClick={() => goToCard("signup")}>
                Create a free account
              </button>
              {onContinueGuest && (
                <button type="button" className="auth-gate-cta-secondary" onClick={onContinueGuest}>
                  Continue as guest
                </button>
              )}
            </div>
            <p className="auth-gate-closing-note">Signing up is free.</p>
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
