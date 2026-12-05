/**
 * The front door, since guest access (2026-12-04). It used to be a landing that never loaded the app;
 * now "/" IS the app (guest-access.mjs covers what a guest can do there), and the landing's content is
 * the welcome / sign-up screen a guest opens from Sign in / Create account.
 *
 *   node scripts/signed-in-harness/run.mjs --persona signedout --viewport 375x812 --script scripts/signed-in-harness/examples/landing-door.mjs
 *   ...and --viewport 1280x800. Run with --persona member for the signed-in half.
 *
 * Signed out:
 *   - "/" loads the app (the AppRoot chunk), and no welcome screen is drawn until asked for;
 *   - Create a free account opens the welcome screen on Sign Up; the hero has one main button and no
 *     top-bar Log in, a "Keep reading" way back; headline, trust line, How it works, four features, Also
 *     inside, Who it's for, Where we stand, Questions, closing button; no article screenshot;
 *   - nothing sideways at this width;
 *   - a taken name no longer refuses the sign-up: the metadata carries the name with a number;
 *     a free name goes through as typed;
 *   - Log In closes the screen and leaves the app signed in (no reload);
 *   - "/?invite=" opens the welcome screen on Sign Up and remembers the invite.
 * Signed in: the app loads, the AppRoot chunk is preloaded from the HTML, no welcome screen.
 */
import { openWelcomeScreen } from "../lib/app.mjs";

const appChunkRequested = (h) =>
  h.evaluate(() => performance.getEntriesByType("resource").some((e) => /\/assets\/AppRoot-[^/]+\.js$/.test(e.name)));

export default async (h) => {
  if (h.persona !== "signedout") {
    h.section(`signed in — ${h.viewport}`);
    await h.waitFor(".app-shell", { timeout: 20000 });
    h.assert(!(await h.exists(".auth-gate")), "no sign-in gate for a signed-in reader");
    const preload = await h.evaluate(() => [...document.querySelectorAll('link[rel="modulepreload"]')].map((l) => l.getAttribute("href")));
    h.assert(preload.some((p) => /AppRoot-/.test(p)), `app chunk preloaded from the HTML: ${preload.join(", ")}`);
    await h.screenshot(`landing-door-signedin-${h.viewport}.png`);
    return;
  }

  h.section(`signed-out front door — ${h.viewport}`);
  await h.evaluate(() => { try { localStorage.clear(); } catch { /* */ } });
  await h.reload();
  await h.waitFor(".app-shell", { timeout: 20000 });
  await h.sleep(1500);
  h.assert(await appChunkRequested(h), "the app loads for a signed-out visit");
  // First visit (storage cleared): the welcome landing is drawn over the app; "Continue as guest" goes in.
  h.assert(await h.exists(".auth-gate-cta-secondary"), "first visit: the welcome landing with Continue as guest");
  await h.click(".auth-gate-hero .auth-gate-cta-secondary");
  await h.sleep(400);
  h.assert(!(await h.exists(".auth-gate")), "no welcome screen after choosing guest, until asked for");

  await openWelcomeScreen(h, "signup");
  const s = await h.evaluate(() => {
    const gate = document.querySelector(".auth-gate");
    const txt = gate.innerText;
    const tab = document.querySelector('.auth-gate-mode-toggle [aria-selected="true"]')?.textContent;
    return {
      h1: document.querySelector(".auth-gate h1")?.textContent,
      tab,
      heroButtons: [...document.querySelectorAll(".auth-gate-intro .auth-gate-cta button")].map((b) => b.textContent),
      topLogin: document.querySelector(".auth-gate-topbar-login")?.textContent,
      back: document.querySelector(".auth-gate-topbar-back")?.getAttribute("aria-label"),
      trust: document.querySelector(".auth-gate-trust")?.textContent,
      steps: document.querySelectorAll(".auth-gate-steps li").length,
      features: [...document.querySelectorAll(".auth-gate-features h3")].map((x) => x.textContent),
      also: !!document.querySelector(".auth-gate-also"),
      faq: document.querySelectorAll(".auth-gate-faq details").length,
      stand: /Protestant evangelical/.test(document.querySelector(".auth-gate-stand")?.textContent ?? ""),
      tagline: /God.s Word\. Every day/i.test(txt),
      phoneShot: !!document.querySelector('img[src*="landing-phone-article"]'),
      freeCard: document.querySelector(".auth-gate-card .auth-gate-free")?.textContent,
      closing: document.querySelector(".auth-gate-closing-note")?.textContent,
      sideways: gate.scrollWidth > innerWidth + 1,
    };
  });
  console.log(JSON.stringify(s));
  h.assert(s.h1 === "Read Scripture alongside the places, people and history behind it.", `h1 is the headline: ${s.h1}`);
  h.assert(s.tab === "Sign Up", `Create a free account opens on Sign Up: ${s.tab}`);
  h.assert(s.heroButtons.length === 1 && s.heroButtons[0] === "Create a free account", `one hero button: ${s.heroButtons}`);
  h.assert(!s.topLogin, "no top-bar Log in");
  h.assert(s.back === "Keep reading without an account", `a way back to the app: ${s.back}`);
  h.assert(s.trust === "Free account. No ads. We don’t sell your data.", `trust line: ${s.trust}`);
  h.assert(s.steps === 3 && s.features.length === 4 && s.also && s.faq === 5 && s.stand, "How it works 3, features 4, Also inside, Where we stand, 5 questions");
  h.assert(!s.tagline, "old tagline not on the welcome screen");
  h.assert(!s.phoneShot, "no article screenshot");
  h.assert(s.freeCard === "Signing up is free." && s.closing === "Signing up is free.", "'Signing up is free.' in the card and under the closing button");
  h.assert(!s.sideways, "nothing sideways");
  await h.screenshot(`landing-door-welcome-${h.viewport}.png`);

  // The card's Log In tab switches the tab; hero button switches back.
  await h.click({ css: ".auth-gate-mode-toggle button", text: "Log In" });
  await h.sleep(600);
  h.assert((await h.text('.auth-gate-mode-toggle [aria-selected="true"]')) === "Log In", "the card's Log In tab opens Log In");
  await h.click(".auth-gate-intro .auth-gate-cta-primary");
  await h.sleep(600);
  h.assert((await h.text('.auth-gate-mode-toggle [aria-selected="true"]')) === "Sign Up", "Create a free account opens the Sign Up tab");
  const ph = await h.evaluate(() => document.querySelector('input[name="password"]').placeholder);
  h.assert(ph === "Password (6+ characters)", `sign-up password hint: ${ph}`);
  const church = await h.evaluate(() => { const c = document.querySelector('input[name="church"]'); return c && !c.required; });
  h.assert(church, "optional church field still on Sign Up");

  // Sign-up: a taken name gets a number, never an error.
  await h.evaluate(() => {
    window.__signups = [];
    const f = window.fetch;
    window.fetch = (u, o) => { if (String(u).includes("/auth/v1/signup")) window.__signups.push(JSON.parse(o?.body ?? "{}")); return f(u, o); };
  });
  h.backend.setRpc("is_display_name_available", (args) => !/^john smith$/i.test(args.p_name ?? ""));
  await h.type('input[name="name"]', "John Smith");
  await h.type('input[name="email"]', "new-reader@harness.invalid");
  await h.type('input[name="password"]', "harness-pass-123");
  await h.click(".auth-gate-submit");
  await h.sleep(1500);
  const sent = await h.evaluate(() => window.__signups.at(-1));
  const err = await h.evaluate(() => document.querySelector(".auth-gate-error")?.textContent ?? null);
  h.assert(/^John Smith \d{2}$/.test(sent?.data?.display_name ?? ""), `taken name sent with a number: ${sent?.data?.display_name}`);
  h.assert(!err || !/taken/i.test(err), `no 'taken' error: ${err}`);

  // A free name goes through exactly as typed.
  await h.reload();
  await h.sleep(1200);
  await openWelcomeScreen(h, "signup");
  await h.evaluate(() => { window.__signups = []; const f = window.fetch; window.fetch = (u, o) => { if (String(u).includes("/auth/v1/signup")) window.__signups.push(JSON.parse(o?.body ?? "{}")); return f(u, o); }; });
  await h.type('input[name="name"]', "Mary Jones");
  await h.type('input[name="email"]', "second@harness.invalid");
  await h.type('input[name="password"]', "harness-pass-123");
  await h.click(".auth-gate-submit");
  await h.sleep(1500);
  const sent2 = await h.evaluate(() => window.__signups.at(-1));
  h.assert(sent2?.data?.display_name === "Mary Jones", `free name as typed: ${sent2?.data?.display_name}`);

  // Log In closes the screen; the app is signed in, no reload.
  await h.reload();
  await h.sleep(1200);
  await openWelcomeScreen(h, "login");
  await h.type('input[name="email"]', "member@harness.invalid");
  await h.type('input[name="password"]', "harness-pass-123");
  await h.click(".auth-gate-submit");
  await h.sleep(2500);
  h.assert(!(await h.exists(".auth-gate")) && !(await h.exists('[data-menu="guest-signin"]')), "Log In closes the welcome screen and signs the app in");
  await h.screenshot(`landing-door-loggedin-${h.viewport}.png`);

  h.section("invite link");
  await h.asPersona("signedout");
  await h.goto("/?invite=00000000-0000-0000-0000-000000000001");
  await h.waitFor(".auth-gate-card", { timeout: 20000 });
  await h.sleep(800);
  const pendingInvite = await h.evaluate(() => localStorage.getItem("pending-invite-from"));
  h.assert(pendingInvite === "00000000-0000-0000-0000-000000000001", `invite remembered: ${pendingInvite}`);
  h.assert((await h.text('.auth-gate-mode-toggle [aria-selected="true"]')) === "Sign Up", "an invite opens the welcome screen on Sign Up");
};
