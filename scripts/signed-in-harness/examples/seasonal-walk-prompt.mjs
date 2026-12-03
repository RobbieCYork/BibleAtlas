/**
 * The seasonal walk invitation (lib/seasonalWalkPrompt.ts, components/SeasonalWalkPrompt.tsx), which
 * replaced the banner on 2026-12-01. Needs the invitation let through:
 *
 *   HARNESS_WALK_PROMPT=1 node scripts/signed-in-harness/run.mjs --persona member --viewport 1280x800 --script scripts/signed-in-harness/examples/seasonal-walk-prompt.mjs
 *   ...and --viewport 375x667.
 *
 * The page's clock is moved to 10 December so The Road to Bethlehem is in season whatever the date.
 * Checks: no banner; opens by itself; fits, real modal, three 44px buttons, 4.5:1 text in light and
 * dark, Honthorst credit, focus on View the journey, Tab stays inside; Escape = this session only;
 * Maybe later saved on the account, not again that day, back on a later day; Don't show this again
 * saved and honoured on a clean device; the map's Options row starts the walk; View the journey opens
 * stop 1; a brand-new account gets the welcome tour and no invitation that session. Reads the DOM and
 * the fake backend's account metadata; screenshots are hints.
 */
const PROMPT = "dialog.walk-prompt";
const DAY = 86_400_000;

export default async function (h) {
  const vp = h.viewport;
  const shot = (n) => h.screenshot(`walk-prompt-${n}-${vp}.png`);
  const promptOpen = () => h.evaluate(() => !!document.querySelector("dialog.walk-prompt[open]"));
  const fresh = async ({ clearLocal = false } = {}) => {
    // Let a pending open on the current page land first, or it can mark the new session as shown
    // between the clear below and the reload.
    await h.sleep(2500);
    await h.evaluate((c) => { try { sessionStorage.removeItem("seasonal-walk-prompt-shown"); if (c) Object.keys(localStorage).filter((k) => k.startsWith("seasonal-walk-prompt")).forEach((k) => localStorage.removeItem(k)); } catch {} }, clearLocal);
    await h.reload();
  };
  const waitPrompt = async (ms = 9000) => {
    for (let t = 0; t < ms; t += 250) { if (await promptOpen()) return true; await h.sleep(250); }
    return false;
  };
  const esc = async () => {
    for (const type of ["keyDown", "keyUp"]) await h.cdp("Input.dispatchKeyEvent", { type, key: "Escape", code: "Escape", windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
  };
  const tab = async () => {
    for (const type of ["keyDown", "keyUp"]) await h.cdp("Input.dispatchKeyEvent", { type, key: "Tab", code: "Tab", windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9 });
  };

  /** Contrast of every text-bearing element in the prompt against its painted background. */
  const contrast = () => h.evaluate(() => {
    const parse = (c) => { const m = c.match(/[\d.]+/g)?.map(Number) ?? [0, 0, 0, 0]; return { r: m[0], g: m[1], b: m[2], a: m.length > 3 ? m[3] : 1 }; };
    const lum = ({ r, g, b }) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
    const bgOf = (el) => { for (let e = el; e; e = e.parentElement) { const c = parse(getComputedStyle(e).backgroundColor); if (c.a > 0.5) return c; } return { r: 255, g: 255, b: 255, a: 1 }; };
    const out = [];
    for (const el of document.querySelectorAll("dialog.walk-prompt .walk-prompt-body *, dialog.walk-prompt .walk-prompt-credit a")) {
      if (!el.childNodes.length || ![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
      const fg = parse(getComputedStyle(el).color), bg = bgOf(el);
      const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x);
      out.push({ text: el.textContent.trim().slice(0, 28), ratio: +((a + 0.05) / (b + 0.05)).toFixed(2) });
    }
    return out;
  });
  const checkLook = async (label) => {
    const look = await h.evaluate(() => {
      const d = document.querySelector("dialog.walk-prompt");
      const r = d.getBoundingClientRect();
      const img = d.querySelector("img");
      const buttons = [...d.querySelectorAll(".walk-prompt-actions button")].map((b) => {
        const br = b.getBoundingClientRect();
        const hit = document.elementFromPoint(br.left + br.width / 2, br.top + br.height / 2);
        return { text: b.textContent.trim(), h: Math.round(br.height), clickable: hit === b || b.contains(hit), inView: br.bottom <= innerHeight && br.top >= 0 };
      });
      return {
        inside: r.left >= 0 && r.top >= 0 && r.right <= innerWidth + 0.5 && r.bottom <= innerHeight + 0.5,
        sideways: document.documentElement.scrollWidth > innerWidth + 1 || d.scrollWidth > d.clientWidth + 1,
        img: { loaded: img.complete && img.naturalWidth > 0, w: img.naturalWidth, src: img.getAttribute("src") },
        title: d.querySelector("h2").textContent, credit: d.querySelector(".walk-prompt-credit").textContent,
        focus: document.activeElement?.textContent?.trim(), buttons,
        modal: d.matches(":modal"),
      };
    });
    console.log(`  ${label}: ${JSON.stringify(look)}`);
    h.assert(look.inside && !look.sideways, `${label}: prompt fits on screen, nothing sideways`);
    h.assert(look.img.loaded, `${label}: painting loaded (${look.img.src}, ${look.img.w}px)`);
    h.assert(look.modal, `${label}: it is a real modal (page behind inert)`);
    h.assert(look.buttons.map((b) => b.text).join("|") === "View the journey|Maybe later|Don't show this again", `${label}: three buttons in order`);
    h.assert(look.buttons.every((b) => b.clickable && b.inView && b.h >= 44), `${label}: every button on screen, clickable, 44px+`);
    const c = await contrast();
    const low = c.filter((x) => x.ratio < 4.5);
    h.assert(low.length === 0, `${label}: all prompt text 4.5:1 or better ${JSON.stringify(low.length ? low : c.map((x) => x.ratio))}`);
    return look;
  };

  const today = new Date();
  let december = new Date(today.getFullYear(), 11, 10, 12);
  if (today.getMonth() === 11 || (today.getMonth() === 0 && today.getDate() <= 6)) december = today;
  await h.addInitScript(`(() => { const R = Date; const off = ${december.getTime()} - R.now();
    if (Math.abs(off) < 1000) return;
    class D extends R { constructor(...a) { if (a.length) super(...a); else super(R.now() + off); } static now() { return R.now() + off; } }
    window.Date = D; })();`);

  h.section(`invitation, ${h.persona}, ${vp}`);
  await fresh({ clearLocal: true });
  h.assert(!(await h.exists(".walk-banner, .walk-banner-pill", { visible: false })), "no banner anywhere");
  h.assert(await waitPrompt(), "the invitation opens on its own");
  await h.sleep(600);
  const look = await checkLook("light");
  h.assert(look.title === "The Road to Bethlehem" && look.focus === "View the journey", "titled with the walk, focus on View the journey");
  h.assert(/Honthorst.*1622/.test(look.credit), "credits Honthorst, 1622");
  await shot("light");

  // A click on the backdrop never closes it (2026-12-01) and records nothing; the × is visible.
  const writesBefore = h.backend.log.authUpdates.length;
  for (const type of ["mousePressed", "mouseReleased"]) await h.cdp("Input.dispatchMouseEvent", { type, x: 4, y: 4, button: "left", buttons: type === "mousePressed" ? 1 : 0, clickCount: 1 });
  await h.sleep(500);
  h.assert(await promptOpen(), "a backdrop click leaves it open");
  h.assert(h.backend.log.authUpdates.length === writesBefore, "and records nothing");
  const x = await h.evaluate(() => {
    const b = document.querySelector("dialog.walk-prompt .walk-prompt-close"); const r = b.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return { w: Math.round(r.width), h: Math.round(r.height), visible: hit === b || b.contains(hit), text: b.textContent.trim(), label: b.getAttribute("aria-label") };
  });
  h.assert(x.visible && x.w >= 44 && x.h >= 44 && x.text === "×" && x.label === "Close", `visible 44px × in the corner ${JSON.stringify(x)}`);

  // Focus stays in the dialog.
  let escaped = false;
  for (let i = 0; i < 8; i++) { await tab(); if (!(await h.evaluate(() => !!document.activeElement?.closest("dialog.walk-prompt")))) escaped = true; }
  h.assert(!escaped, "Tab never leaves the invitation");

  // Escape: gone, and not back this session.
  await esc(); await h.sleep(300);
  h.assert(!(await promptOpen()), "Escape closes it");
  // The × does the same.
  await fresh();
  h.assert(await waitPrompt(), "back in a new session");
  await h.click("dialog.walk-prompt .walk-prompt-close"); await h.sleep(300);
  h.assert(!(await promptOpen()), "the × closes it");
  h.assert(h.backend.log.authUpdates.every((u) => !u.data.seasonal_walk_prompt), "Escape records nothing on the account");
  await h.reload();
  h.assert(!(await waitPrompt(5000)), "not again in the same session (reload)");

  // Dark theme look.
  await h.setTheme("dark");
  await fresh();
  h.assert(await waitPrompt(), "dark: opens in a new session");
  await h.sleep(600);
  await checkLook("dark");
  await shot("dark");
  await esc();
  await h.setTheme("light");

  // Maybe later: on the account and locally; not today; back on a later day.
  await fresh();
  h.assert(await waitPrompt(), "opens again in a new session after Escape");
  await h.click({ css: ".walk-prompt button", text: "Maybe later" }); await h.sleep(500);
  h.assert(!(await promptOpen()), "Maybe later closes it");
  const later = h.backend.accountMetadata?.seasonal_walk_prompt?.["road-to-bethlehem"];
  h.assert(later?.laterOn && !later.never, `Maybe later saved on the account ${JSON.stringify(later)}`);
  await fresh();
  h.assert(!(await waitPrompt(5000)), "Maybe later: not again the same day, even in a new session");
  // A later day, as another device would see it: only the account copy, dated yesterday.
  h.backend.setAccount({ metadata: { seasonal_walk_prompt: { "road-to-bethlehem": { laterOn: "2000-01-01" } } } });
  await h.evaluate(() => { try { sessionStorage.removeItem("seasonal-walk-prompt-shown"); Object.keys(localStorage).filter((k) => k.startsWith("seasonal-walk-prompt")).forEach((k) => localStorage.removeItem(k)); } catch {} });
  await h.asPersona(h.persona);
  h.assert(await waitPrompt(), "Maybe later: back on a later day");

  // Don't show this again: on the account; a fresh device never sees it.
  await h.click({ css: ".walk-prompt button", text: "Don't show this again" }); await h.sleep(500);
  const never = h.backend.accountMetadata?.seasonal_walk_prompt?.["road-to-bethlehem"];
  h.assert(never?.never === true, `Don't show again saved on the account ${JSON.stringify(never)}`);
  await h.evaluate(() => { try { sessionStorage.removeItem("seasonal-walk-prompt-shown"); Object.keys(localStorage).filter((k) => k.startsWith("seasonal-walk-prompt")).forEach((k) => localStorage.removeItem(k)); } catch {} });
  await h.asPersona(h.persona);
  h.assert(!(await waitPrompt(5000)), "never: not shown on a clean device for the same account");

  // The way back: the map's Options row starts the walk.
  h.section(`map Options entry, ${vp}`);
  if (vp.startsWith("375")) { await h.click('.mobile-tab[data-menu="map"]'); await h.sleep(800); }
  await h.click('[aria-label="Expand options"]'); await h.sleep(300);
  h.assert(await h.exists(".layer-walk-start"), "Options lists the seasonal walk first");
  const firstRow = await h.evaluate(() => document.querySelector(".layer-controls > :nth-child(2)")?.className);
  h.assert(firstRow === "layer-walk-start", `it is the first row (${firstRow})`);
  await shot("options-row");
  await h.click(".layer-walk-start"); await h.sleep(1500);
  h.assert(await h.exists(".walk-panel"), "the Options row opens the walk");

  // View the journey from the invitation.
  h.section(`View the journey, ${vp}`);
  h.backend.setAccount({ metadata: {} });
  await h.evaluate(() => { try { sessionStorage.removeItem("seasonal-walk-prompt-shown"); Object.keys(localStorage).filter((k) => k.startsWith("seasonal-walk-prompt")).forEach((k) => localStorage.removeItem(k)); } catch {} });
  await h.asPersona(h.persona);
  h.assert(await waitPrompt(), "invitation back for a clean account");
  await h.click({ css: ".walk-prompt button", text: "View the journey" }); await h.sleep(2500);
  h.assert(!(await promptOpen()) && (await h.exists(".walk-panel")), "View the journey closes it and opens the walk");
  h.assert((await h.text(".walk-stop-label")).startsWith("Nazareth"), "at stop 1");

  // First run: a brand-new account gets the welcome tour, and no invitation for the whole session.
  h.section(`first run, ${vp}`);
  h.backend.setAccount({ createdAt: new Date(december.getTime() - DAY / 24).toISOString(), metadata: {} });
  await h.evaluate(() => { try { sessionStorage.removeItem("seasonal-walk-prompt-shown"); Object.keys(localStorage).filter((k) => k.startsWith("seasonal-walk-prompt") || k.startsWith("welcome-tour-seen")).forEach((k) => localStorage.removeItem(k)); } catch {} });
  await h.asPersona(h.persona);
  await h.waitFor("dialog.welcome-tour", { timeout: 12000 });
  await h.sleep(5000);
  h.assert(!(await promptOpen()), "no invitation while the welcome tour is open");
  await h.click({ css: ".welcome-tour button", text: "Skip tour" }); await h.sleep(300);
  h.assert(!(await waitPrompt(6000)), "and none after the tour closes, on that first run");
  h.backend.setAccount({ createdAt: "2026-01-01T00:00:00Z" });
}
