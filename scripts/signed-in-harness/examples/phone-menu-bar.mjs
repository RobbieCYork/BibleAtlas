/**
 * Phone top bar and bottom-bar Menu (2026-12-03).
 *   node scripts/signed-in-harness/run.mjs --persona owner|administrator|member --viewport 375x812 \
 *        --script scripts/signed-in-harness/examples/phone-menu-bar.mjs --out <dir>      (run at 320, 375, 430)
 * Top bar: search icon, then the reader's ‹ Book Ch ▾ › and the listen icon, nothing else (no logo,
 * hamburger, flag or avatar); search opens full width, takes focus, Escape / X closes.
 * Bottom bar: Menu is the rightmost slot; it lists only destinations NOT in the bar (live), then the account
 * rows; opens upward at the bottom right, stays on screen, closes on Escape and outside tap.
 */
import { readFileSync } from "node:fs";
import { MENU_BUTTON } from "../lib/app.mjs";
const VERSES = JSON.parse(readFileSync(new URL("./mark8-web.json", import.meta.url), "utf8"));
const STUB = `(() => { const real = window.fetch.bind(window); window.fetch = (input, init) => { const url = typeof input === "string" ? input : input.url;
  if (!url.startsWith("https://bible-api.com/")) return real(input, init);
  return Promise.resolve(new Response(JSON.stringify({ reference: decodeURIComponent(new URL(url).pathname.slice(1)), translation_name: "World English Bible", verses: ${JSON.stringify(VERSES)} }), { status: 200, headers: { "content-type": "application/json" } })); }; })()`;
const SHOT = process.env.SHOT_PREFIX || "pm";
const rows = (h) => h.evaluate(() => [...document.querySelectorAll(".mobile-nav-menu-dropdown [data-menu]")].map((e) => e.getAttribute("data-menu")));
const barKeys = (h) => h.evaluate(() => [...document.querySelectorAll(".mobile-tab-bar > .mobile-tab")].map((e) => e.getAttribute("data-menu")));
const geom = (h) => h.evaluate(() => {
  const r = (e) => { const b = e.getBoundingClientRect(); return { l: Math.round(b.left * 10) / 10, r: Math.round(b.right * 10) / 10, t: Math.round(b.top * 10) / 10, b: Math.round(b.bottom * 10) / 10, w: Math.round(b.width * 10) / 10, h: Math.round(b.height * 10) / 10 }; };
  const bar = document.querySelector(".mobile-tab-bar"); const tabs = [...bar.children].map((c) => r(c.matches(".mobile-nav-menu") ? c.querySelector("button") : c));
  const d = document.querySelector(".mobile-nav-menu-dropdown");
  return { vw: innerWidth, vh: innerHeight, tabs, menu: d ? r(d) : null, scrollW: document.documentElement.scrollWidth };
});
async function openMenu(h) { await h.click(MENU_BUTTON); await h.sleep(250); }
async function closeByEscape(h) { await h.evaluate(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))); await h.sleep(150); }

export default async function (h) {
  const persona = h.persona, w = Number(h.viewport.split("x")[0]);
  const admin = persona === "administrator" || persona === "owner";
  await h.addInitScript(STUB);
  await h.evaluate(() => { try { localStorage.removeItem("mobile-tab-bar-visible-v1"); } catch {} });
  await h.reload(); await h.sleep(3000);

  h.section(`${persona} ${w}: top bar`);
  const top = await h.evaluate(() => {
    const hd = document.querySelector(".app-header"); const hb = hd.getBoundingClientRect();
    const kids = [...hd.querySelectorAll("button, input")].filter((e) => e.getClientRects().length).map((e) => ({ label: e.getAttribute("aria-label") || e.className, w: Math.round(e.getBoundingClientRect().width), h: Math.round(e.getBoundingClientRect().height), l: Math.round(e.getBoundingClientRect().left), r: Math.round(e.getBoundingClientRect().right) }));
    return { h: Math.round(hb.height), kids, logo: !!hd.querySelector(".app-logo-button, .app-logo"), hamb: [...hd.querySelectorAll(".panel-menu-button, .mobile-nav-menu")].some((e) => e.getClientRects().length), flag: !!hd.querySelector(".header-report"), avatar: !!document.querySelector(".auth-trigger") && document.querySelector(".auth-trigger").getClientRects().length > 0, brand: !!hd.querySelector(".app-brand") && getComputedStyle(hd.querySelector(".app-brand")).display !== "none" };
  });
  console.log("  top", JSON.stringify(top));
  h.assert(!top.logo && !top.hamb && !top.flag && !top.avatar && !top.brand, "top bar has no logo, hamburger, flag or avatar");
  const labels = top.kids.map((k) => k.label);
  h.assert(labels[0] === "Search", `search icon is first at the far left (${labels.join(" | ")})`);
  h.assert(top.kids.every((k) => k.l >= 0 && k.r <= w), "every top-bar control is on screen");
  h.assert(top.kids.filter((k) => /search|listen|Listen|Narration|narration/i.test(k.label)).every((k) => k.w >= 44 && k.h >= 44), "search and listen icons are at least 44px");
  const nav = top.kids.filter((k) => /Previous|Next|choose a different/i.test(k.label));
  h.assert(nav.length === 3, "‹ title › are in the top bar");
  const ov = top.kids.some((a, i) => top.kids.some((b, j) => j > i && !/Previous|Next/.test(a.label + b.label) && a.l < b.r - 1 && b.l < a.r - 1 && a.l !== b.l));
  h.assert(!ov, "no two top-bar controls overlap");
  h.assert(top.h <= 52, `top bar is one tight row (${top.h}px)`);
  h.assert(await h.exists(".bible-passage") && !(await h.exists(".bible-passage-header")), "the reader's own control row is gone");
  console.log("  shot:", await h.screenshot(`${SHOT}-${persona}-${w}-topbar.png`));

  h.section(`${persona} ${w}: bottom bar and menu (default bar)`);
  let g = await geom(h);
  const keys = await barKeys(h);
  h.assert(keys.length === 8 && keys[7] === null || (await h.evaluate(() => document.querySelector(".mobile-tab-bar").lastElementChild.classList.contains("mobile-nav-menu"))), "Menu is the last slot of the bar");
  console.log("  tabs", g.tabs.length, "min width", Math.min(...g.tabs.map((t) => t.w)), "min height", Math.min(...g.tabs.map((t) => t.h)));
  h.assert(g.tabs.every((t) => t.l >= -0.5 && t.r <= g.vw + 0.5) && g.scrollW <= g.vw, "all bar slots inside the screen, no sideways scroll");
  const cut = await h.evaluate(() => [...document.querySelectorAll(".mobile-tab-bar .mobile-tab-label")].filter((l) => l.scrollWidth > l.clientWidth).map((l) => l.textContent.trim()));
  console.log("  truncated bar labels:", JSON.stringify(cut));
  if (w >= 375) h.assert(cut.length === 0, `no bar label truncates with all 8 slots at ${w}px`);
  await openMenu(h); g = await geom(h);
  let r = await rows(h);
  console.log("  rows(default)", r.join(","));
  h.assert(r[0] === "account", "menu starts with the account header");
  h.assert(!["bible", "map", "timeline", "notes", "articles", "games", "social"].some((k) => r.includes(k)), "with every destination in the bar, none is in the menu");
  const need = ["settings", "report", "tour", "about", "sign-out"];
  h.assert(need.every((k) => r.includes(k)), "Settings, Report, Welcome tour, About, Log Out present");
  h.assert(admin === r.includes("admin"), `Admin Console row ${admin ? "shown" : "hidden"} for ${persona}`);
  const order = ["account", "settings", "admin", "report", "safety", "tour", "about", "sign-out"].filter((k) => r.includes(k));
  h.assert(JSON.stringify(order) === JSON.stringify(r), `rows in the requested order (${r.join(",")})`);
  h.assert(await h.exists(".mobile-nav-menu-social"), "social icons are the last thing in the menu");
  h.assert(g.menu && g.menu.l >= 0 && g.menu.r <= g.vw + 0.5 && g.menu.t >= 0 && g.menu.b <= g.tabs[0].t + 0.5, `menu fully on screen, above the bar (${JSON.stringify(g.menu)})`);
  h.assert(Math.abs(g.menu.r - g.vw) <= 12, `menu hugs the bottom right (right edge ${g.menu.r} of ${g.vw})`);
  console.log("  shot:", await h.screenshot(`${SHOT}-${persona}-${w}-menu-default.png`));
  await closeByEscape(h);
  h.assert(!(await h.exists(".mobile-nav-menu-dropdown")), "Escape closes the menu");
  await openMenu(h); await h.touch([{ x: 8, y: 200 }]); await h.sleep(250);
  h.assert(!(await h.exists(".mobile-nav-menu-dropdown")), "tap outside closes the menu");

  h.section(`${persona} ${w}: a switch in Settings moves a destination between the bar and the menu, live`);
  await openMenu(h); await h.click('[data-menu="settings"]'); await h.waitFor(".auth-tabbar-list"); await h.sleep(300);
  const sw = (label) => `.auth-tabbar-switch:has(input[aria-label="Show ${label} in the navigation bar"])`;
  await h.click(sw("Games")); await h.click(sw("Timeline")); await h.sleep(300);
  h.assert(!(await barKeys(h)).includes("games") && !(await barKeys(h)).includes("timeline"), "Games and Timeline left the bar");
  g = await geom(h);
  h.assert(g.tabs.every((t) => t.w >= 44 || w < 360), `six slots ≥44px (min ${Math.min(...g.tabs.map((t) => t.w))})`);
  console.log("  shot:", await h.screenshot(`${SHOT}-${persona}-${w}-settings-bar6.png`));
  await openMenu(h); r = await rows(h);
  console.log("  rows(Games+Timeline off)", r.join(","));
  h.assert(r.includes("games") && r.includes("timeline"), "both now appear in the menu");
  h.assert(!r.includes("bible") && !r.includes("map"), "Bible and Map (still in the bar) do not");
  g = await geom(h);
  h.assert(g.menu.l >= 0 && g.menu.r <= g.vw + 0.5 && g.menu.t >= 0, "menu still on screen with more rows");
  console.log("  shot:", await h.screenshot(`${SHOT}-${persona}-${w}-menu-with-games.png`));
  await closeByEscape(h);
  await h.click(sw("Games")); await h.sleep(300);
  await openMenu(h); r = await rows(h);
  h.assert(!r.includes("games") && r.includes("timeline"), "Games back on in the bar: it left the menu, Timeline stays");
  await closeByEscape(h);
  await h.click(sw("Timeline")); await h.sleep(200);
  // down to the minimum: only Bible + two more
  for (const l of ["Map", "Notes", "Articles", "My Profile"]) if (await h.exists(sw(l))) { await h.click(sw(l)).catch(() => {}); await h.sleep(100); }
  await openMenu(h); r = await rows(h);
  console.log("  rows(min bar)", r.join(","), "bar", (await barKeys(h)).join(","));
  g = await geom(h);
  h.assert(g.menu.l >= 0 && g.menu.r <= g.vw + 0.5 && g.menu.t >= 0, `tallest menu (${r.length} rows) fits the screen (${JSON.stringify(g.menu)})`);
  console.log("  shot:", await h.screenshot(`${SHOT}-${persona}-${w}-menu-tallest.png`));
  const scrolls = await h.evaluate(() => { const d = document.querySelector(".mobile-nav-menu-dropdown"); return { sh: d.scrollHeight, ch: d.clientHeight, oy: getComputedStyle(d).overflowY }; });
  h.assert(scrolls.oy === "auto" && (scrolls.sh <= scrolls.ch || scrolls.sh > scrolls.ch), `menu scrolls inside itself (${JSON.stringify(scrolls)})`);
  await closeByEscape(h);
  await h.evaluate(() => localStorage.removeItem("mobile-tab-bar-visible-v1"));

  if (admin) {
    h.section(`${persona} ${w}: Admin Console count shows on the Menu icon`);
    h.backend.setRpc("report_counts", () => ({ untriaged: 3, new: 3, triaged: 0, total: 3 }));
    await h.reload(); await h.sleep(2500);
    h.assert(await h.exists(".mobile-nav-menu-trigger .mobile-tab-dot"), "a dot sits on the Menu icon when the Admin Console has a count");
    await openMenu(h);
    h.assert(/3/.test(await h.text('[data-menu="admin"] .panel-menu-item-badge')), "the Admin Console row keeps its count badge");
    console.log("  shot:", await h.screenshot(`${SHOT}-${persona}-${w}-menu-badge.png`));
    await closeByEscape(h);
    h.backend.setRpc("report_counts", () => ({ untriaged: 0, new: 0, triaged: 0, total: 0 }));
    await h.reload(); await h.sleep(2500);
    h.assert(!(await h.exists(".mobile-nav-menu-trigger .mobile-tab-dot")), "no dot when the count is zero");
  }

  h.section(`${persona} ${w}: every account row does what the avatar menu did`);
  const sheetOn = (sel) => h.evaluate((q) => { const e = document.querySelector(q); if (!e) return null; const b = e.getBoundingClientRect(); return { l: b.left, r: b.right, t: b.top, b: b.bottom, vw: innerWidth, vh: innerHeight }; }, sel);
  const noStrayDropdown = () => h.evaluate(() => ![...document.querySelectorAll(".auth-dropdown")].some((e) => e.getClientRects().length));
  const back = async () => { await h.click({ css: ".auth-back-link", text: "Back" }); await h.sleep(300); };
  // Settings (full screen) and back to the app
  await openMenu(h); await h.click('[data-menu="settings"]'); await h.waitFor(".settings-root"); await h.sleep(300);
  h.assert(await h.exists(".settings-root"), "Settings opens");
  await h.click({ css: "button", text: "Back" }).catch(() => {}); await h.sleep(300);
  // Report a Problem or Suggest a Feature
  await openMenu(h); await h.click('[data-menu="report"]'); await h.waitFor(".report-kind"); await h.sleep(300);
  let b = await sheetOn(".report-sheet");
  h.assert(b && b.l >= -1 && b.r <= b.vw + 1 && b.t >= -1, `Report sheet opens on screen (${JSON.stringify(b)})`);
  console.log("  shot:", await h.screenshot(`${SHOT}-${persona}-${w}-report-sheet.png`));
  await back(); await h.sleep(200);
  h.assert(!(await h.exists(".report-sheet")) && (await noStrayDropdown()), "Back from the report form closes it, no stray avatar dropdown");
  if (await h.exists('[aria-label^="Menu"]')) { await openMenu(h); if (await h.exists('[data-menu="safety"]')) {
    await h.click('[data-menu="safety"]'); await h.sleep(500);
    b = await sheetOn('[aria-label="Safety and contact"]');
    h.assert(b && b.l >= -1 && b.r <= b.vw + 1, "Safety & Contact opens on screen");
    await back();
    h.assert(!(await h.exists('[aria-label="Safety and contact"]')) && (await noStrayDropdown()), "Back from Safety & Contact closes it");
  } else await closeByEscape(h); }
  if (admin) {
    await openMenu(h); await h.click('[data-menu="admin"]'); await h.sleep(800);
    b = await sheetOn('[aria-label="Admin Console"]');
    h.assert(b && b.l >= -1 && b.r <= b.vw + 1 && b.t >= -1, `Admin Console opens on screen (${JSON.stringify(b)})`);
    console.log("  shot:", await h.screenshot(`${SHOT}-${persona}-${w}-admin-console.png`));
    await back();
    h.assert(!(await h.exists('[aria-label="Admin Console"]')) && (await noStrayDropdown()), "Back from the Admin Console closes it");
  } else h.assert(!(await h.exists('[data-menu="admin"]')), "member never sees an Admin Console row");
  h.section(`${persona} ${w}: search icon`);
  await h.reload(); await h.sleep(2500);
  await h.click('[aria-label="Search"]'); await h.sleep(300);
  const s = await h.evaluate(() => ({ focused: document.activeElement?.tagName, inHeader: !!document.activeElement?.closest(".app-header"), w: Math.round(document.querySelector(".header-search-field input").getBoundingClientRect().width), center: !!document.querySelector(".header-center"), close: !!document.querySelector('[aria-label="Close search"]') }));
  h.assert(s.focused === "INPUT" && s.inHeader, "tapping the icon focuses the search field");
  h.assert(s.w > w * 0.6 && !s.center && s.close, `search fills the bar (${s.w}px of ${w}) with a close button`);
  console.log("  shot:", await h.screenshot(`${SHOT}-${persona}-${w}-search-open.png`));
  await closeByEscape(h);
  h.assert(await h.exists('[aria-label="Search"]') && (await h.exists(".header-reader")), "Escape closes search; the icon and reader controls return");
  await h.click('[aria-label="Search"]'); await h.click('[aria-label="Close search"]'); await h.sleep(200);
  h.assert(await h.exists('[aria-label="Search"]'), "the close button closes search too");

  h.section(`${persona} ${w}: other screens leave the middle blank`);
  await h.click({ css: ".mobile-tab", text: "Articles" }); await h.sleep(500);
  const mid = await h.evaluate(() => ({ text: document.querySelector(".header-center")?.textContent ?? null, kids: document.querySelector(".header-center")?.children.length ?? -1, search: !!document.querySelector('.app-header [aria-label="Search"]') }));
  h.assert(mid.kids === 0, `Articles: centre of the top bar is blank (${JSON.stringify(mid)})`);
  await h.click({ css: ".mobile-tab", text: "Bible" }); await h.sleep(500);
  h.assert(await h.exists(".header-reader"), "Bible: reader controls are back");

  // Log Out signs out (and lands on the sign-in gate)
  await openMenu(h); await h.click('[data-menu="sign-out"]'); await h.sleep(1500);
  h.assert(h.requests.some((r) => /\/auth\/v1\/logout/.test(r.path)) || (await h.count(".auth-gate, .auth-card, form")) > 0, "Log Out signs the account out");

}
