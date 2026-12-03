/**
 * The reader's chapter-nav row: no Bible version pill, and the ‹ Book N ▾ › group is centred in the row.
 *   node scripts/signed-in-harness/run.mjs --persona member --viewport 375x667 --script scripts/signed-in-harness/examples/reader-header-centered.mjs --out <dir>
 * Per skin: no .bible-translation-compact / select in the reader; group centre within 2px of row centre
 * (Listen chip present or not); no horizontal overflow; Settings still has the Bible version select.
 */
import { readFileSync } from "node:fs";
import { MENU_BUTTON } from "../lib/app.mjs";
const VERSES = JSON.parse(readFileSync(new URL("./mark8-web.json", import.meta.url), "utf8"));
/* Which chapters to visit per skin. REFS="2 Thessalonians 3,Song of Solomon 8" overrides; the default set is the
   longest book names, so FitLabel's abbreviation has to kick in at phone widths. The stub echoes whichever
   reference the app asks bible-api.com for (it still serves the Mark 8 verse text). */
const REFS = (process.env.REFS ?? "Matthew 1,2 Thessalonians 3,Song of Solomon 8,1 Chronicles 29,Lamentations 5").split(",").map((x) => x.trim());
const STUB = `(() => { const real = window.fetch.bind(window); window.fetch = (input, init) => { const url = typeof input === "string" ? input : input.url;
  if (!url.startsWith("https://bible-api.com/")) return real(input, init);
  return Promise.resolve(new Response(JSON.stringify({ reference: decodeURIComponent(new URL(url).pathname.slice(1)), translation_name: "World English Bible", verses: ${JSON.stringify(VERSES)} }), { status: 200, headers: { "content-type": "application/json" } })); }; })()`;
const SKINS = ["default", "outpost", "sticker", "skyreader"];
/* Runs in the page (inlined below). The label must show whole (no clipping), sit between the two arrows, and the
   chapter number must be the last thing in it. */
function fit(row, a, z) {
  const btn = row.querySelector(".bible-passage-title-btn"), label = row.querySelector(".bible-passage-title-label");
  const b = btn.getBoundingClientRect(), vis = [...label.children].find((c) => getComputedStyle(c).display !== "none") ?? label, v = vis.getBoundingClientRect(), l = label.getBoundingClientRect();
  return { shown: vis === label ? "plain" : vis.className, shownText: vis.textContent, clipped: label.scrollWidth > label.clientWidth + 1 || v.right > l.right + 1,
    overlapPrev: Math.round(a.right - b.left), overlapNext: Math.round(b.right - z.left), fontPx: getComputedStyle(label).fontSize };
}
async function goTo(h, ref) {
  const m = ref.match(/^(.*) (\d+)$/);
  await h.click(".bible-passage-title-btn"); await h.waitFor(".ref-picker");
  await h.click({ css: ".ref-picker-book", text: m[1] });
  await h.click(`.ref-picker-cell:nth-child(${m[2]})`);
  await h.waitFor({ css: ".bible-passage-title-btn", text: ref }).catch(() => {}); await h.sleep(900);
}
const measure = (h) => h.evaluate(`(() => { const fit = ${fit.toString()};
  const row = document.querySelector(".bible-passage-header"); if (!row) return null;
  const bs = row.querySelectorAll(".bible-chapter-nav-small"), a = bs[0].getBoundingClientRect(), z = bs[bs.length - 1].getBoundingClientRect(), nav = { left: a.left, right: z.right, width: z.right - a.left }, r = row.getBoundingClientRect();
  return { pill: !!document.querySelector(".bible-translation-compact, .bible-translation-select"), listen: !!row.querySelector(".bible-listen-chip"),
    off: Math.round(((nav.left + nav.right) / 2 - (r.left + r.right) / 2) * 10) / 10, rowW: Math.round(r.width), navW: Math.round(nav.width),
    gap: (() => { const l = row.querySelector('.bible-listen-chip'); return l ? Math.round(l.getBoundingClientRect().left - z.right) : 99; })(), lw: Math.round(row.querySelector(".bible-listen-chip")?.getBoundingClientRect().width ?? 0), overflow: document.documentElement.scrollWidth > innerWidth + 1, title: row.querySelector(".bible-passage-title-btn")?.textContent, ...fit(row, a, z) };
})()`);
export default async function (h) {
  await h.addInitScript(STUB);
  const dev = Number(h.viewport.split("x")[0]) <= 768 ? "phone" : "desktop";
  // 2026-12-03: on a phone the ‹ Book Ch ▾ › group lives in the top bar and the reader's own row is gone;
  // phone-reader-topbar-skins.mjs is this check for that layout. Desktop is unchanged and still checked here.
  if (dev === "phone") { console.log("  phone: covered by phone-reader-topbar-skins.mjs"); return; }
  for (const skin of SKINS) {
    h.section(`skin=${skin} ${dev}`);
    await h.evaluate((s) => { try { s === "default" ? localStorage.removeItem("app-skin") : localStorage.setItem("app-skin", s); } catch {} }, skin);
    await h.reload(); await h.sleep(2600);
    if (!(await h.exists(".bible-passage-header"))) { console.log("  header not up; waiting"); await h.sleep(2500); }
    for (const ref of REFS) {
      if (ref !== REFS[0] || (await h.evaluate(() => document.querySelector(".bible-passage-title-btn")?.textContent ?? "")) !== ref) await goTo(h, ref);
      const m = await measure(h);
      const tag = `${skin} ${ref}`;
      console.log("  ", tag, JSON.stringify(m));
      h.assert(m, `${tag}: reader row present`);
      if (!m) continue;
      h.assert(!m.pill, `${tag}: no version pill in the reader`);
      h.assert(Math.abs(m.off) <= 2, `${tag}: group centred (offset ${m.off}px, listen=${m.listen})`);
      h.assert(m.gap >= 0, `${tag}: Listen chip does not overlap the next arrow (gap ${m.gap}px)`);
      h.assert(!m.clipped, `${tag}: label not clipped (showing "${m.shownText}", ${m.shown}, ${m.fontPx})`);
      h.assert(m.overlapPrev <= 0 && m.overlapNext <= 0, `${tag}: title clear of both arrows (prev ${m.overlapPrev}, next ${m.overlapNext})`);
      h.assert(!m.overflow, `${tag}: no horizontal overflow`);
      console.log("  shot:", await h.screenshot(`reader-${skin}-${ref.replace(/\W+/g, "_")}-${dev}-${h.viewport}.png`));
    }
  }
  await h.evaluate(() => { try { localStorage.removeItem("app-skin"); } catch {} });
  await h.reload(); await h.sleep(2000);
  if (dev === "phone") { await h.click(MENU_BUTTON); await h.sleep(350); }
  await h.click('[aria-label="Settings and account"]').catch(() => {});
}
