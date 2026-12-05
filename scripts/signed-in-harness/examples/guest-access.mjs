/**
 * Guest access (2026-12-04, reverses 1734c5e "Require an account for the whole site").
 *
 *   node scripts/signed-in-harness/run.mjs --persona signedout --viewport 375x812 --script scripts/signed-in-harness/examples/guest-access.mjs
 *   node scripts/signed-in-harness/run.mjs --persona signedout --viewport 1280x800 --script scripts/signed-in-harness/examples/guest-access.mjs
 *   node scripts/signed-in-harness/run.mjs --persona member    --viewport 375x812 --script scripts/signed-in-harness/examples/guest-access.mjs
 *   node scripts/signed-in-harness/run.mjs --persona member    --viewport 1280x800 --script scripts/signed-in-harness/examples/guest-access.mjs
 *   (--persona guest: an anonymous session left by the retired "Continue as Guest" — treated as signed out)
 *
 * Signed out (and guest):
 *   - "/" opens the app, not a wall: no .auth-gate, the app shell, a Sign in control;
 *   - the Bible reads (bible-api.com stubbed with Mark 8 WEB); selecting a verse offers Highlight / Note /
 *     Tag, and Note opens the gentle prompt ("Join free and this note goes with you on every device.") — no write;
 *     "Not now" closes it and the reader is still there; "Mark ... as read" asks to keep your place;
 *   - the map and the timeline open; an article shows its header and the free-account card, and the
 *     server is never asked for the body (get_article_body is not executable by anon);
 *   - My Notes, Friends/Profile and Games show the prompt, not a blank or an error;
 *   - Create a free account opens the welcome screen over the app on Sign Up, "Keep reading" closes
 *     it; Sign in opens it on Log In; logging in there closes it and leaves the app signed in;
 *   - an /person/<id> link opens that article for a guest;
 *   - not one write to any table, and no anonymous sign-in is ever attempted;
 *   - the welcome tour (from the Menu) has the guest-only "Read freely" step.
 * Signed in (member): no Sign in control, no guest prompt, the verse sheet has the real colours, the
 *   tour has no guest step.
 */
import { readFileSync } from "node:fs";
import { MENU_BUTTON, openArticle } from "../lib/app.mjs";

const VERSES = JSON.parse(readFileSync(new URL("./mark8-web.json", import.meta.url), "utf8"));
const stub = (verses) => `(() => {
  const real = window.fetch.bind(window);
  const verses = ${JSON.stringify(verses)};
  window.fetch = (input, init) => {
    const url = typeof input === "string" ? input : input.url;
    if (!url.startsWith("https://bible-api.com/")) return real(input, init);
    const body = { reference: "Mark 8", translation_name: "World English Bible", verses };
    return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } }));
  };
})()`;

const escape = (h) => h.evaluate(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));

async function openMark8(h, phone) {
  if (phone) {
    await h.click({ css: ".mobile-tab", text: "Bible" });
    await h.sleep(300);
    if (await h.exists(".header-search-icon")) await h.click(".header-search-icon");
  }
  await h.waitFor('.app-header input[aria-label="Search anything"]');
  await h.evaluate(() => document.querySelector('.app-header input[aria-label="Search anything"]').setAttribute("data-harness-q", "1"));
  await h.type("[data-harness-q]", "Mark 8");
  await h.sleep(600);
  await h.evaluate(() => document.querySelector("[data-harness-q]").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  await h.waitFor(".bible-verses p", { timeout: 15000 });
  await h.sleep(600);
}

async function selectVerse(h, v) {
  await h.evaluate((v) => {
    const el = [...document.querySelectorAll(".bible-verses p")].find((p) => p.textContent.trim().startsWith(String(v)));
    el.scrollIntoView({ block: "center", behavior: "instant" });
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let n, best = null;
    while ((n = walker.nextNode())) if (n.textContent.trim().length > 12) { best = n; break; }
    const r = document.createRange();
    r.setStart(best, 2);
    r.setEnd(best, Math.min(best.textContent.length, 20));
    const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
    document.querySelector(".bible-verses").dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  }, v);
  await h.waitFor(".verse-sheet");
  await h.sleep(400);
}

const promptText = (h) => h.evaluate(() => document.querySelector(".guest-toast .guest-toast-message")?.textContent ?? null);
const writes = (h) => h.writes.filter((w) => !/analytics/.test(w.path ?? w.table ?? JSON.stringify(w)));

export default async (h) => {
  const phone = h.viewport.split("x")[0] <= 768;
  await h.addInitScript(stub(VERSES));
  // The harness seeds "bible-atlas-remember-me" (a returning device); a true first visit has neither it
  // nor the guest choice, so the landing shows. (Only the init script clears it: the guest choice sticks.)
  if (h.persona === "signedout") await h.addInitScript(`try { localStorage.removeItem("bible-atlas-remember-me"); } catch (e) {}`);
  await h.reload();
  await h.sleep(1800);
  const guest = h.persona === "signedout" || h.persona === "guest";

  if (!guest) {
    h.section(`signed in (${h.persona}) — ${h.viewport}`);
    await h.waitFor(".app-shell", { timeout: 20000 });
    h.assert(!(await h.exists(".auth-gate")), "no welcome screen over the app");
    h.assert(!(await h.exists('[data-menu="guest-signin"]')), "no Sign in control for an account");
    await openMark8(h, phone);
    await selectVerse(h, 3);
    h.assert(await h.exists(".verse-popup-color-wheel"), "verse sheet: the real colour controls");
    await h.click(".verse-popup-note-btn");
    await h.sleep(500);
    h.assert(!(await promptText(h)), "Note opens the note editor, not a guest prompt");
    await escape(h);
    await h.screenshot(`guest-access-member-${h.viewport}.png`);
    return;
  }

  h.section(`guest: first visit shows the welcome landing — ${h.viewport}`);
  await h.waitFor(".app-shell", { timeout: 20000 });
  await h.waitFor(".auth-gate-cta-secondary");
  const heroBtns = await h.evaluate(() => [...document.querySelectorAll(".auth-gate-hero .auth-gate-cta button")].map((b) => ({ t: b.textContent.trim(), bottom: b.getBoundingClientRect().bottom, inH: b.getBoundingClientRect().bottom <= innerHeight })));
  h.assert(heroBtns.length === 2 && heroBtns.every((b) => b.inH), `guest + create-account buttons above the fold: ${JSON.stringify(heroBtns)}`);
  h.assert(!(await h.exists(".auth-gate-plus")), "no Capstone Plus card while the paywall is off");
  await h.screenshot(`guest-access-landing-${h.viewport}.png`);
  await h.click(".auth-gate-hero .auth-gate-cta-secondary");
  await h.sleep(500);
  h.assert(!(await h.exists(".auth-gate")), "Continue as guest goes into the app");
  await h.reload();
  await h.sleep(1800);
  await h.waitFor(".app-shell", { timeout: 20000 });
  h.assert(!(await h.exists(".auth-gate")), "a reload does not show the landing again");
  h.assert(await h.exists('[data-menu="guest-signin"]'), "a Sign in control in the header");
  const anon = h.requests.filter((r) => /\/auth\/v1\/signup/.test(r.path) && r.method === "POST");
  h.assert(anon.length === 0, "no anonymous sign-in attempted");
  if (h.persona === "guest") {
    const left = await h.evaluate(() => Object.keys(localStorage).filter((k) => /auth-token/.test(k)).map((k) => localStorage.getItem(k)));
    h.assert(left.every((v) => !v || !/"is_anonymous":true/.test(v)), "the anonymous session is dropped from this device");
  }
  await h.screenshot(`guest-access-arrival-${h.viewport}.png`);

  h.section("guest: the Bible");
  await openMark8(h, phone);
  h.assert((await h.count(".bible-verses p")) >= 10, "Mark 8 reads with no account");
  await selectVerse(h, 3);
  const actions = await h.evaluate(() => [...document.querySelectorAll(".verse-sheet-actions button")].map((b) => b.getAttribute("aria-label")));
  h.assert(["Highlight yellow", "Note", "Tag", "Share"].every((a) => actions.includes(a)), `guest verse actions: ${actions.join(", ")}`);
  await h.click(".verse-popup-note-btn");
  await h.sleep(400);
  h.assert((await promptText(h)) === "Join free and this note goes with you on every device.", `Note shows the toast: ${await promptText(h)}`);
  h.assert(!(await h.exists("dialog[open]")), "the note is a toast, not a modal dialog");
  const dlg = await h.evaluate(() => [...document.querySelectorAll(".guest-toast button")].map((b) => b.textContent.trim()));
  h.assert(dlg.includes("Join free") && dlg.includes("Sign in"), `toast buttons: ${dlg.join(" | ")}`);
  await h.screenshot(`guest-access-note-toast-${h.viewport}.png`);
  await h.click(".guest-toast-close");
  await h.sleep(300);
  h.assert(!(await h.exists(".guest-toast")) && (await h.exists(".bible-verses p")), "dismissed: toast closed, still reading");
  await escape(h);
  await h.evaluate(() => document.querySelector(".bible-mark-read")?.scrollIntoView({ block: "center", behavior: "instant" }));
  await h.click(".bible-mark-read input");
  await h.sleep(400);
  h.assert(/keep your place/.test((await promptText(h)) ?? ""), `Mark as read prompts: ${await promptText(h)}`);
  h.assert(!(await h.evaluate(() => document.querySelector(".bible-mark-read input").checked)), "the box stays unticked");
  await h.click(".guest-toast-close");
  await h.sleep(300);

  h.section("guest: map and timeline");
  if (phone) await h.click({ css: ".mobile-tab", text: "Map" });
  await h.sleep(800);
  h.assert(await h.exists(".map-area canvas, .maplibregl-canvas"), "the map draws");
  if (phone) await h.click({ css: ".mobile-tab", text: "Timeline" });
  else {
    await h.click(MENU_BUTTON);
    await h.sleep(300);
    await h.click({ css: ".panel-menu-link", text: "Timeline" });
  }
  await h.sleep(1500);
  h.assert(await h.exists(".timeline-mode"), "the timeline opens");
  await h.screenshot(`guest-access-timeline-${h.viewport}.png`);
  if (phone) await h.click({ css: ".mobile-tab", text: "Bible" });
  else {
    await h.click(MENU_BUTTON);
    await h.sleep(300);
    await h.click({ css: ".panel-menu-link", text: "Timeline" });
  }
  await h.sleep(500);

  h.section("guest: an article — header free, body behind a free account");
  const before = h.requests.length;
  await openArticle(h, "Bethlehem");
  await h.sleep(800);
  h.assert(await h.exists(".article-head"), "the article's header shows");
  h.assert(await h.exists(".article-guest-invite"), "a warm inline invitation where the body would be");
  h.assert(!(await h.exists(".article-guest-card, .article-locked-shapes, dialog[open]")), "no overlay card, no blurred shapes, no modal");
  const inline = await h.text(".article-guest-invite");
  h.assert(/full story is waiting for you/.test(inline) && /Your free account opens every article/.test(inline), `article invitation: ${inline.slice(0, 160)}`);
  h.assert(!/rest|unlock|locked|only members/i.test(inline), "the invitation never reads as withholding");
  h.assert(await h.exists(".article-guest-join"), "a Join free button");
  h.assert(!h.requests.slice(before).some((r) => /get_article_body/.test(r.path)), "get_article_body never asked for a guest");
  await h.screenshot(`guest-access-article-${h.viewport}.png`);

  h.section("guest: account-only places show the prompt");
  if (phone) await h.click({ css: ".mobile-tab", text: "Notes" });
  else {
    await h.click(MENU_BUTTON);
    await h.sleep(300);
    await h.click({ css: ".panel-menu-item", text: "My Notes" });
    await escape(h);
  }
  await h.sleep(600);
  h.assert(await h.exists(".my-notes-panel .guest-prompt-card"), "My Notes: the free-account card");
  if (phone) {
    await h.click({ css: ".mobile-tab", text: "Profile" });
    await h.sleep(500);
    h.assert(/profile/.test((await promptText(h)) ?? ""), `Profile prompts: ${await promptText(h)}`);
    await h.click(".guest-toast-close");
    await h.sleep(300);
    await h.click({ css: ".mobile-tab", text: "Games" });
  } else {
    await h.click(MENU_BUTTON);
    await h.sleep(300);
    await h.click({ css: ".panel-menu-link", text: "Games" });
  }
  await h.sleep(800);
  h.assert(await h.exists(".game-signin-prompt .guest-prompt-card"), "Games: the free-account card");
  await h.screenshot(`guest-access-games-${h.viewport}.png`);
  if (phone) await h.click({ css: ".mobile-tab", text: "Bible" });
  else {
    await h.click(MENU_BUTTON);
    await h.sleep(300);
    await h.click({ css: ".panel-menu-link", text: "Games" });
  }
  await h.sleep(500);

  h.section("guest: the welcome screen, on request");
  if (phone) {
    await h.click(MENU_BUTTON);
    await h.sleep(300);
    h.assert(await h.exists('[data-menu="guest-signup"]'), "phone Menu: Create a free account");
    await h.click('[data-menu="guest-signup"]');
  } else {
    await h.click('[data-menu="guest-signin"]');
    await h.sleep(300);
    await h.click({ css: ".auth-dropdown button", text: "Create a free account" });
  }
  await h.waitFor(".auth-gate-card");
  await h.sleep(500);
  h.assert((await h.text('.auth-gate-mode-toggle [aria-selected="true"]')) === "Sign Up", "Create a free account opens on Sign Up");
  const cardOnScreen = await h.evaluate(() => { const r = document.querySelector(".auth-gate-card").getBoundingClientRect(); return r.top < innerHeight && r.bottom > 0; });
  h.assert(cardOnScreen, "the sign-up card is on screen");
  const sideways = await h.evaluate(() => document.querySelector(".auth-gate").scrollWidth > innerWidth + 1);
  h.assert(!sideways, "welcome screen: nothing sideways");
  await h.screenshot(`guest-access-welcome-${h.viewport}.png`);
  await h.click(".auth-gate-topbar-back");
  await h.sleep(400);
  h.assert(!(await h.exists(".auth-gate")) && (await h.exists(".app-shell")), "Keep reading closes it");

  h.section("guest: library link");
  await h.goto("/person/paul-of-tarsus");
  await h.sleep(2500);
  h.assert(/Paul/.test(await h.evaluate(() => document.querySelector(".article-head")?.textContent ?? "")), "/person/paul-of-tarsus opens Paul's article for a guest");
  h.assert(!(await h.exists(".auth-gate")), "and no welcome screen over it");

  h.section("guest: tour");
  await h.click(MENU_BUTTON);
  await h.sleep(300);
  await h.click('[data-menu="tour"]');
  await h.waitFor(".welcome-tour-card");
  await h.sleep(300);
  // Step 2 is the guest-only one.
  await h.click({ css: ".welcome-tour-card button", text: "Next" });
  await h.sleep(400);
  const step = await h.evaluate(() => ({ id: document.querySelector(".welcome-tour-card")?.dataset.step, text: document.querySelector(".welcome-tour-card")?.innerText ?? "" }));
  h.assert(step.id === "account" && /Read freely/.test(step.text), `tour step 2 for a guest: ${step.id}`);
  await h.click(".welcome-tour-skip");
  await h.sleep(300);

  h.section("guest: no writes");
  const w = writes(h);
  h.assert(w.length === 0, `no table writes as a guest: ${JSON.stringify(w).slice(0, 200)}`);

  // The fake backend signs in as the CURRENT persona whatever is typed, and for `guest` that is the
  // anonymous session the app (rightly) refuses. The real-login half runs as `signedout` only.
  if (h.persona !== "signedout") return;
  h.section("guest: Sign in -> Log In -> the app, signed in");
  if (phone) await h.click('[data-menu="guest-signin"]');
  else {
    await h.click('[data-menu="guest-signin"]');
    await h.sleep(300);
    await h.click({ css: ".auth-dropdown button", text: "Sign in" });
  }
  await h.waitFor(".auth-gate-card");
  await h.sleep(400);
  h.assert((await h.text('.auth-gate-mode-toggle [aria-selected="true"]')) === "Log In", "Sign in opens on Log In");
  await h.type('input[name="email"]', "member@harness.invalid");
  await h.type('input[name="password"]', "harness-pass-123");
  await h.click(".auth-gate-submit");
  await h.sleep(2500);
  h.assert(!(await h.exists(".auth-gate")), "after Log In the welcome screen is gone");
  h.assert(!(await h.exists('[data-menu="guest-signin"]')), "and the Sign in control with it");
  await h.screenshot(`guest-access-signedin-${h.viewport}.png`);
};
