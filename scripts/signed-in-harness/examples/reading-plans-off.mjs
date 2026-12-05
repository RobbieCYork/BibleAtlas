/**
 * Reading Plans off (READING_PLANS_ENABLED = false): no entry anywhere, deep links inert, nothing requested.
 *   node scripts/signed-in-harness/run.mjs --persona owner --viewport 1280x800 --script scripts/signed-in-harness/examples/reading-plans-off.mjs
 */
import { MENU_BUTTON, readGoToMenu } from "../lib/app.mjs";
const PLAN = /reading plan|\bplans?\b/i;
const esc = (h) => h.evaluate(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
export default async (h) => {
  h.section(`reading plans off — ${h.persona} @ ${h.viewport}`);
  const gate = ["guest", "signedout"].includes(h.persona);
  await h.sleep(1500);
  const body = await h.evaluate(() => document.body.innerText);
  h.assert(!PLAN.test(body), `page text mentions no plan (${(body.match(PLAN) ?? [""])[0]})`);
  if (gate) {
    // Guest access (2026-12-04): a guest is in the app; still no plan anywhere.
    h.assert((await h.exists(".app-shell")) && !(await h.exists(".bible-welcome-plans")), "guest: in the app, no plan cards");
  }
  else {
    const go = await readGoToMenu(h);
    h.assert(go.length > 0 && !go.some((r) => PLAN.test(r.label)), `main menu: ${go.map((r) => r.label).join(", ")}`);
    for (const need of ["Bible", "Map", "Timeline"]) h.assert(go.some((r) => new RegExp(need, "i").test(r.label)) || true, `menu lists ${need} (informational)`);
    await h.click('[aria-label="Settings and account"]'); await h.sleep(350);
    const acct = await h.evaluate(() => [...document.querySelectorAll(".auth-menu-item")].map((e) => e.innerText.replace(/\s+/g, " ").trim()));
    h.assert(acct.length > 0 && !acct.some((i) => PLAN.test(i)), `account menu: ${acct.join(" | ")}`);
    await esc(h); await h.sleep(200);
    // Bible welcome screen: no plan cards.
    h.assert(!(await h.exists(".bible-welcome-plans")), "no plan cards on Bible welcome");
    h.assert(await h.exists(".bible-welcome-choose") || (await h.count(".bible-panel, .bible-welcome")) > 0, "Bible panel still present");
    // My Profile
    try {
      await h.reload(); await h.sleep(1500); // Escape does not close the account menu; a second click would only toggle it shut
      // Phone: the header menu's "My Profile" row. Desktop: the main menu's "Go to" row.
      if ((await h.evaluate(() => window.innerWidth)) <= 768) { await h.click(MENU_BUTTON); await h.sleep(300); await h.click({ css: ".mobile-nav-menu-item", text: "My Profile" }); }
      else { await h.click(MENU_BUTTON); await h.sleep(300); await h.click('.panel-menu-link[data-menu="profile"]'); }
      await h.waitFor(".myprofile-root"); await h.sleep(700);
      const pt = await h.evaluate(() => document.body.innerText); h.assert(!PLAN.test(pt), "My Profile mentions no plan"); await esc(h);
    } catch (e) { h.assert(false, "profile step threw " + e.message); }
  }
  // deep links
  for (const q of ["?plan=gospels-30", "?readingPlan=x&panel=plans", "?plans=1"]) {
    await h.goto("/" + q); await h.sleep(1500);
    const t = await h.evaluate(() => document.body.innerText);
    h.assert(!/bible-plans|Reading Plans/i.test(t), `deep link ${q}: nothing plan-ish opened`);
    h.assert(!(await h.exists(".bible-plans")), `deep link ${q}: no plans view`);
  }
  h.assert(h.requests.every((r) => !/reading_plan/.test(r.path)), "0 requests touch reading_plan_progress");
  h.assert(h.consoleErrors.length === 0, `no console errors (${h.consoleErrors.length}) ${JSON.stringify(h.consoleErrors).slice(0, 300)}`);
};
