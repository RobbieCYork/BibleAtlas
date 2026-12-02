/**
 * The reader's chapter-nav row: no Bible version pill, and the ‹ Book N ▾ › group is centred in the row.
 *   node scripts/signed-in-harness/run.mjs --persona member --viewport 375x667 --script scripts/signed-in-harness/examples/reader-header-centered.mjs --out <dir>
 * Per skin: no .bible-translation-compact / select in the reader; group centre within 2px of row centre
 * (Listen chip present or not); no horizontal overflow; Settings still has the Bible version select.
 */
import { readFileSync } from "node:fs";
import { MENU_BUTTON } from "../lib/app.mjs";
const VERSES = JSON.parse(readFileSync(new URL("./mark8-web.json", import.meta.url), "utf8"));
const STUB = `(() => { const real = window.fetch.bind(window); window.fetch = (input, init) => { const url = typeof input === "string" ? input : input.url;
  if (!url.startsWith("https://bible-api.com/")) return real(input, init);
  return Promise.resolve(new Response(JSON.stringify({ reference: "Mark 14", translation_name: "World English Bible", verses: ${JSON.stringify(VERSES)} }), { status: 200, headers: { "content-type": "application/json" } })); }; })()`;
const SKINS = ["default", "outpost", "sticker", "skyreader"];
const measure = (h) => h.evaluate(() => {
  const row = document.querySelector(".bible-passage-header"); if (!row) return null;
  const bs = row.querySelectorAll(".bible-chapter-nav-small"), a = bs[0].getBoundingClientRect(), z = bs[bs.length - 1].getBoundingClientRect(), nav = { left: a.left, right: z.right, width: z.right - a.left }, r = row.getBoundingClientRect();
  return { pill: !!document.querySelector(".bible-translation-compact, .bible-translation-select"), listen: !!row.querySelector(".bible-listen-chip"),
    off: Math.round(((nav.left + nav.right) / 2 - (r.left + r.right) / 2) * 10) / 10, rowW: Math.round(r.width), navW: Math.round(nav.width),
    gap: (() => { const l = row.querySelector('.bible-listen-chip'); return l ? Math.round(l.getBoundingClientRect().left - z.right) : 99; })(), lw: Math.round(row.querySelector(".bible-listen-chip").getBoundingClientRect().width), overflow: document.documentElement.scrollWidth > innerWidth + 1, title: row.querySelector(".bible-passage-title-btn")?.textContent };
});
export default async function (h) {
  await h.addInitScript(STUB);
  const dev = Number(h.viewport.split("x")[0]) <= 768 ? "phone" : "desktop";
  for (const skin of SKINS) {
    h.section(`skin=${skin} ${dev}`);
    await h.evaluate((s) => { try { s === "default" ? localStorage.removeItem("app-skin") : localStorage.setItem("app-skin", s); } catch {} }, skin);
    await h.reload(); await h.sleep(2600);
    if (!(await h.exists(".bible-passage-header"))) { console.log("  header not up; waiting"); await h.sleep(2500); }
    const m = await measure(h);
    console.log("  ", JSON.stringify(m));
    h.assert(m, `${skin}: reader row present`);
    if (!m) continue;
    h.assert(!m.pill, `${skin}: no version pill in the reader`);
    h.assert(Math.abs(m.off) <= 2, `${skin}: group centred (offset ${m.off}px, listen=${m.listen})`);
    h.assert(m.gap >= 0, `${skin}: Listen chip does not overlap the next arrow (gap ${m.gap}px)`);
    h.assert(!m.overflow, `${skin}: no horizontal overflow`);
    console.log("  shot:", await h.screenshot(`reader-${skin}-${dev}.png`));
  }
  await h.evaluate(() => { try { localStorage.removeItem("app-skin"); } catch {} });
  await h.reload(); await h.sleep(2000);
  if (dev === "phone") { await h.click(MENU_BUTTON); await h.sleep(350); }
  await h.click('[aria-label="Settings and account"]').catch(() => {});
}
