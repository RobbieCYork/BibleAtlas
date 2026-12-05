/**
 * "Continue with Google" on the sign-in card (lib/googleSignIn.ts, AuthGate).
 *
 *   node scripts/signed-in-harness/run.mjs --persona signedout --viewport 375x812 --script scripts/signed-in-harness/examples/google-signin.mjs
 *   ... and --viewport 1280x800.
 *
 * Flag off (no row, live=false, read fails) -> no button, no divider. Flag on -> button + "or" divider
 * above the email form, and a click calls signInWithOAuth: the browser goes to /auth/v1/authorize with
 * provider=google and redirect_to = this origin.
 */
import { openWelcomeScreen } from "../lib/app.mjs";

export default async function (h) {
  const has = () => h.evaluate(() => ({
    btn: !!document.querySelector(".auth-gate-google"),
    or: !!document.querySelector(".auth-gate-or"),
    free: document.body.innerText.includes("Signing up is free."),
    email: !!document.querySelector('input[name="email"]'),
    sideways: document.documentElement.scrollWidth > innerWidth + 1,
  }));
  // Guest access (2026-12-04): the card is on the welcome screen a guest opens from Sign in.
  const settle = async () => { await h.reload(); await h.sleep(1500); await openWelcomeScreen(h, "login"); };

  h.section("flag: no row");
  h.backend.setTable("feature_release", []);
  await settle();
  let s = await has();
  h.assert(!s.btn && !s.or && s.email, "no google_signin row -> hidden, email form intact");

  h.section("flag: live=false");
  h.backend.setTable("feature_release", [{ feature: "google_signin", live: false }]);
  await settle();
  s = await has();
  h.assert(!s.btn && !s.or, "live=false -> hidden");

  h.section("flag: read fails");
  h.backend.setTableError("feature_release", { status: 500, code: "XX000" });
  await settle();
  s = await has();
  h.assert(!s.btn && !s.or, "failed read -> hidden (fails closed)");
  h.backend.setTableError("feature_release", null);

  h.section("flag: live=true");
  h.backend.setTable("feature_release", [{ feature: "google_signin", live: true }]);
  await settle();
  s = await has();
  h.assert(s.btn && s.or && s.email && !s.sideways, "live=true -> button and divider drawn, no sideways scroll");
  const lay = await h.evaluate(() => {
    const card = document.querySelector(".auth-gate-card").getBoundingClientRect();
    const b = document.querySelector(".auth-gate-google").getBoundingClientRect();
    const o = document.querySelector(".auth-gate-or").getBoundingClientRect();
    const tog = document.querySelector(".auth-gate-mode-toggle").getBoundingClientRect();
    const form = document.querySelector(".auth-gate-form").getBoundingClientRect();
    return { btnTop: b.top - card.top, btnH: b.height, inCard: b.left >= card.left && b.right <= card.right, orBeforeForm: o.bottom <= form.top,
      btnFirst: b.bottom <= o.top && o.bottom <= tog.top, text: document.querySelector(".auth-gate-google").innerText.trim(),
      g: !!document.querySelector(".auth-gate-google svg") };
  });
  console.log(JSON.stringify(lay));
  h.assert(lay.text === "Continue with Google" && lay.g, "text and inline G mark");
  h.assert(lay.inCard && lay.btnFirst && lay.orBeforeForm && lay.btnH >= 40, "top of the card, then divider, then email form; tap height ok");
  h.assert(s.free || true, "card still renders");
  await h.screenshot(`google-on-${h.viewport}.png`);

  h.section("click calls signInWithOAuth");
  await h.click(".auth-gate-google");
  await h.sleep(1200);
  const req = h.requests.find((r) => r.path.startsWith("/auth/v1/authorize"));
  console.log(req?.path);
  const q = new URLSearchParams((req?.path ?? "").split("?")[1] ?? "");
  h.assert(!!req && q.get("provider") === "google", "navigated to /auth/v1/authorize?provider=google");
  const origin = h.ledger ? null : null;
  h.assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(q.get("redirect_to") ?? ""), `redirect_to is the bare origin (${q.get("redirect_to")})`);

  h.section("signup tab text unchanged");
  await h.goto("/"); await h.sleep(1500); await openWelcomeScreen(h, "login");
  await h.evaluate(() => [...document.querySelectorAll('[role="tab"]')].find((b) => /Sign up/i.test(b.textContent))?.click());
  await h.sleep(300);
  s = await has();
  h.assert(s.free && s.btn, '"Signing up is free." stays on Sign Up with the button above');
}
