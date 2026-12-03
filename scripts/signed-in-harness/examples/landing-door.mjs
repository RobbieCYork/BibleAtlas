/**
 * The signed-out front door (2026-12-01): fast landing, sign-up door, landing content.
 *
 *   node scripts/signed-in-harness/run.mjs --persona signedout --viewport 375x812 --script scripts/signed-in-harness/examples/landing-door.mjs
 *   ...and --viewport 1280x800. Run with --persona member for the signed-in half.
 *
 * Signed out:
 *   - "/" draws AuthGate from the entry bundle alone: the app chunk (AppRoot-*.js) and the map/data
 *     chunk are NOT fetched, and the page names no modulepreload for them;
 *   - a new device opens the card on Sign Up; nothing has focus on a phone and nothing scrolled;
 *   - the hero has one main button and no top-bar Log in (the card's tabs are the way in); headline, trust line, How it works,
 *     four features, Also inside, Who it's for, Where we stand, Questions, closing button; no
 *     "God's Word. Every day." tagline; no article screenshot (landing-phone-article.webp);
 *   - nothing sideways at this width;
 *   - a taken name no longer refuses the sign-up: the metadata carries the name with a number;
 *     a free name goes through as typed;
 *   - after a sign-up, a reload opens the card on Log In (returning device);
 *   - focusing a card field starts fetching the app; Log In opens the app (no reload);
 *   - "/" with ?invite= goes straight to the app path (the app reads that parameter).
 * Signed in: the app loads, the AppRoot chunk is preloaded from the HTML, no landing.
 */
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

  h.section(`signed-out landing — ${h.viewport}`);
  await h.evaluate(() => { try { localStorage.clear(); } catch { /* */ } });
  await h.reload();
  await h.waitFor(".auth-gate h1");
  await h.sleep(1500);
  h.assert(!(await appChunkRequested(h)), "app chunk not downloaded on the landing");
  const noPreload = await h.evaluate(() => [...document.querySelectorAll('link[rel="modulepreload"]')].every((l) => !/AppRoot-|biblePassage-/.test(l.href)));
  h.assert(noPreload, "no modulepreload for the app on a signed-out visit");

  const s = await h.evaluate(() => {
    const txt = document.body.innerText;
    const tab = document.querySelector('.auth-gate-mode-toggle [aria-selected="true"]')?.textContent;
    return {
      h1: document.querySelector(".auth-gate h1")?.textContent,
      tab,
      focused: document.activeElement?.tagName,
      scrollTop: document.querySelector(".auth-gate")?.scrollTop,
      heroButtons: [...document.querySelectorAll(".auth-gate-intro button")].map((b) => b.textContent),
      topLogin: document.querySelector(".auth-gate-topbar-login")?.textContent,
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
      sideways: document.documentElement.scrollWidth > innerWidth + 1 || document.querySelector(".auth-gate").scrollWidth > innerWidth + 1,
      library: /library/i.test(txt),
    };
  });
  console.log(JSON.stringify(s));
  h.assert(s.h1 === "Read Scripture alongside the places, people and history behind it.", `h1 is the headline: ${s.h1}`);
  h.assert(s.tab === "Sign Up", `new device opens on Sign Up: ${s.tab}`);
  const wide = h.viewport.startsWith("1280");
  h.assert(wide ? s.focused === "INPUT" : s.focused !== "INPUT", `focus: ${s.focused} (desktop focuses the first field, phone focuses nothing)`);
  h.assert(s.scrollTop === 0, `page not scrolled on open: ${s.scrollTop}`);
  h.assert(s.heroButtons.length === 1 && s.heroButtons[0] === "Start reading, free", `one hero button: ${s.heroButtons}`);
  h.assert(!s.topLogin, "no top-bar Log in (removed in dacb060; the card's Log In tab is on the first screen)");
  h.assert(s.trust === "Free account. No ads. We don’t sell your data.", `trust line: ${s.trust}`);
  h.assert(s.steps === 3 && s.features.length === 4 && s.also && s.faq === 6 && s.stand, "How it works 3, features 4, Also inside, Where we stand, 6 questions");
  h.assert(!s.tagline, "old tagline gone");
  h.assert(!s.phoneShot, "no article screenshot on the landing");
  h.assert(s.freeCard === "Signing up is free." && s.closing === "Signing up is free.", "'Signing up is free.' in the card and under the closing button");
  h.assert(!s.sideways, "nothing sideways");
  h.assert(!s.library, "no 'library' on the landing (library stays behind sign-in)");
  await h.screenshot(`landing-door-top-${h.viewport}.png`);

  // The card's Log In tab switches the tab; hero button switches back.
  await h.click({ css: ".auth-gate-mode-toggle button", text: "Log In" });
  await h.sleep(600);
  h.assert((await h.text('.auth-gate-mode-toggle [aria-selected="true"]')) === "Log In", "the card's Log In tab opens Log In");
  await h.click(".auth-gate-intro .auth-gate-cta-primary");
  await h.sleep(600);
  h.assert((await h.text('.auth-gate-mode-toggle [aria-selected="true"]')) === "Sign Up", "Start reading, free opens the Sign Up tab");
  const cardOnScreen = await h.evaluate(() => { const r = document.querySelector(".auth-gate-card").getBoundingClientRect(); return r.top < innerHeight && r.bottom > 0; });
  h.assert(cardOnScreen, "card brought on screen");
  const ph = await h.evaluate(() => document.querySelector('input[name="password"]').placeholder);
  h.assert(ph === "Password (6+ characters)", `sign-up password hint: ${ph}`);
  const church = await h.evaluate(() => { const c = document.querySelector('input[name="church"]'); return c && !c.required; });
  h.assert(church, "optional church field still on Sign Up");
  await h.screenshot(`landing-door-card-${h.viewport}.png`);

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
  await h.sleep(300);
  h.assert(await appChunkRequested(h), "typing in the card starts fetching the app");
  await h.click(".auth-gate-submit");
  await h.sleep(1500);
  const sent = await h.evaluate(() => window.__signups.at(-1));
  const err = await h.evaluate(() => document.querySelector(".auth-gate-error")?.textContent ?? null);
  console.log(JSON.stringify({ sent: sent?.data, err }));
  h.assert(/^John Smith \d{2}$/.test(sent?.data?.display_name ?? ""), `taken name sent with a number: ${sent?.data?.display_name}`);
  h.assert(!err || !/taken/i.test(err), `no 'taken' error: ${err}`);
  await h.screenshot(`landing-door-after-signup-${h.viewport}.png`);

  // Returning device: the card now opens on Log In.
  await h.reload();
  await h.waitFor(".auth-gate h1");
  await h.sleep(500);
  h.assert((await h.text('.auth-gate-mode-toggle [aria-selected="true"]')) === "Log In", "after a sign-up, this device opens on Log In");

  // A free name goes through exactly as typed.
  await h.evaluate(() => { window.__signups = []; const f = window.fetch; window.fetch = (u, o) => { if (String(u).includes("/auth/v1/signup")) window.__signups.push(JSON.parse(o?.body ?? "{}")); return f(u, o); }; });
  await h.click('.auth-gate-mode-toggle [role="tab"]:nth-child(2)');
  await h.sleep(300);
  await h.type('input[name="name"]', "Mary Jones");
  await h.type('input[name="email"]', "second@harness.invalid");
  await h.type('input[name="password"]', "harness-pass-123");
  await h.click(".auth-gate-submit");
  await h.sleep(1500);
  const sent2 = await h.evaluate(() => window.__signups.at(-1));
  h.assert(sent2?.data?.display_name === "Mary Jones", `free name as typed: ${sent2?.data?.display_name}`);

  // Log In opens the app on the same page.
  await h.reload();
  await h.waitFor(".auth-gate h1");
  await h.sleep(500);
  await h.type('input[name="email"]', "member@harness.invalid");
  await h.type('input[name="password"]', "harness-pass-123");
  await h.click(".auth-gate-submit");
  await h.waitFor(".app-shell", { timeout: 20000 });
  h.assert(!(await h.exists(".auth-gate")), "Log In from the landing opens the app");
  await h.sleep(1500);
  await h.screenshot(`landing-door-loggedin-${h.viewport}.png`);

  // Sign out from the app: the gate (now drawn by App) opens on Log In.
  await h.evaluate(async () => { localStorage.removeItem("cb-returning-device"); });
  h.section("app-path URL");
  await h.asPersona("signedout");
  await h.goto("/?invite=00000000-0000-0000-0000-000000000001");
  await h.waitFor(".auth-gate h1");
  await h.sleep(1500);
  h.assert(await appChunkRequested(h), "?invite= loads the app (App reads that parameter)");
  const pendingInvite = await h.evaluate(() => localStorage.getItem("pending-invite-from"));
  h.assert(pendingInvite === "00000000-0000-0000-0000-000000000001", `invite remembered: ${pendingInvite}`);
  h.assert((await h.text('.auth-gate-mode-toggle [aria-selected="true"]')) === "Log In", "app-drawn gate on a returning device opens on Log In");
};
