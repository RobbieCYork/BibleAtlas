/**
 * The phone's single top row in every Theme: [search] ‹ Book Ch ▾ › [listen]. Long book names must
 * fit (FitLabel abbreviates), nothing overlaps, all controls on screen and ≥44px (search, listen).
 *   SKINS=kapow,doodle  REFS="2 Thessalonians 3,Song of Solomon 8"  SHOT_PREFIX=x
 *   node scripts/signed-in-harness/run.mjs --persona member --viewport 320x640 --script <this> --out <dir>
 */
import { readFileSync } from "node:fs";
const VERSES = JSON.parse(readFileSync(new URL("./mark8-web.json", import.meta.url), "utf8"));
const STUB = `(() => { const real = window.fetch.bind(window); window.fetch = (input, init) => { const url = typeof input === "string" ? input : input.url;
  if (!url.startsWith("https://bible-api.com/")) return real(input, init);
  return Promise.resolve(new Response(JSON.stringify({ reference: decodeURIComponent(new URL(url).pathname.slice(1)), translation_name: "World English Bible", verses: ${JSON.stringify(VERSES)} }), { status: 200, headers: { "content-type": "application/json" } })); }; })()`;
const ALL = ["default", "sticker", "clarity", "midnight", "sage", "skyreader", "trailhead", "highlighter", "slate", "dark", "kapow", "doodle", "outpost", "linen"];
const SKINS = (process.env.SKINS ?? ALL.join(",")).split(",");
const REFS = (process.env.REFS ?? "Matthew 1,2 Thessalonians 3,Song of Solomon 8,1 Chronicles 29").split(",").map((x) => x.trim());
const PREFIX = process.env.SHOT_PREFIX || "rt";
async function goTo(h, ref) {
  const m = ref.match(/^(.*) (\d+)$/);
  await h.click(".bible-passage-title-btn"); await h.waitFor(".ref-picker");
  await h.click({ css: ".ref-picker-book", text: m[1] });
  await h.click(`.ref-picker-cell:nth-child(${m[2]})`);
  await h.sleep(1000);
}
const measure = (h) => h.evaluate(() => {
  const hd = document.querySelector(".app-header"), btn = document.querySelector(".header-reader .bible-passage-title-btn"), label = btn.querySelector(".bible-passage-title-label");
  const vis = [...label.children].find((c) => getComputedStyle(c).display !== "none") ?? label;
  const ctl = [...hd.querySelectorAll("button")].filter((e) => e.getClientRects().length).map((e) => { const b = e.getBoundingClientRect(); return { n: e.getAttribute("aria-label") || e.className, l: b.left, r: b.right, t: b.top, b: b.bottom }; });
  const arrows = ctl.filter((c) => /Previous|Next/.test(c.n)), others = ctl.filter((c) => !/Previous|Next/.test(c.n));
  // visible boxes only: the title chip against arrows and the two icons
  let overlap = 0; for (let i = 0; i < ctl.length; i++) for (let j = i + 1; j < ctl.length; j++) { const a = ctl[i], b = ctl[j]; const w = Math.min(a.r, b.r) - Math.max(a.l, b.l); if (w > 0.5 && Math.min(a.b, b.b) - Math.max(a.t, b.t) > 0.5) overlap = Math.max(overlap, w); }
  const lb = label.getBoundingClientRect();
  return { shown: vis.textContent, clipped: label.scrollWidth > label.clientWidth + 1, overlap: Math.round(overlap * 10) / 10, inside: ctl.every((c) => c.l >= -0.5 && c.r <= innerWidth + 0.5), hdrH: Math.round(hd.getBoundingClientRect().height), overflow: document.documentElement.scrollWidth > innerWidth + 1, labelW: Math.round(lb.width), fs: getComputedStyle(label).fontSize,
    big: others.filter((c) => /Search|Listen/.test(c.n)).map((c) => Math.round(c.r - c.l)) };
});
export default async function (h) {
  await h.addInitScript(STUB);
  const w = h.viewport.split("x")[0];
  for (const skin of SKINS) {
    h.section(`skin=${skin} ${w}`);
    await h.evaluate((s) => { try { s === "default" ? localStorage.removeItem("app-skin") : localStorage.setItem("app-skin", s); } catch {} }, skin);
    await h.reload(); await h.sleep(2600);
    for (const ref of REFS) {
      if (ref !== REFS[0] || (await h.evaluate(() => document.querySelector(".bible-passage-title-btn")?.textContent ?? "")) !== ref) await goTo(h, ref);
      const m = await measure(h), tag = `${skin} ${ref}`;
      console.log("  ", tag, JSON.stringify(m));
      h.assert(!m.clipped, `${tag}: label not clipped (shows "${m.shown}")`);
      h.assert(m.overlap <= 0.5, `${tag}: no control overlaps another (${m.overlap}px)`);
      h.assert(m.inside && !m.overflow, `${tag}: everything on screen, no sideways scroll`);
      h.assert(m.big.every((x) => x >= 44), `${tag}: search/listen ≥44px (${m.big})`);
      const fx = await h.evaluate(() => {
        const bad = [], hd = document.querySelector(".app-header");
        const fxOn = (c) => (c.filter && c.filter !== "none") || (c.backdropFilter && c.backdropFilter !== "none") || parseFloat(c.opacity) < 1;
        for (let n = hd; n; n = n.parentElement) { const c = getComputedStyle(n); if (fxOn(c) || (c.maskImage && c.maskImage !== "none") || (c.webkitMaskImage && c.webkitMaskImage !== "none")) bad.push(String(n.className || n.tagName)); }
        // Doodle deliberately wobbles its line icons with an SVG displacement filter (skins-unique.css, svg.lucide); that is the
        // skin's hand-drawn look, not a haze, so only those icons are exempt, and only in that skin.
        for (const n of hd.querySelectorAll("*")) { if (fxOn(getComputedStyle(n)) && !(document.documentElement.dataset.skin === "doodle" && n.matches("svg.lucide"))) bad.push(String(n.className?.baseVal ?? n.className ?? n.tagName)); }
        const bg = getComputedStyle(hd).backgroundColor, left = hd.querySelector("button").getBoundingClientRect().left;
        const sb = document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]')?.content;
        return { bad, bg, left, sb };
      });
      h.assert(fx.bad.length === 0, `${tag}: header, its ancestors and children have no filter, backdrop-filter, opacity<1 or mask (${fx.bad})`);
      h.assert(fx.bg !== "transparent" && !/, 0\)$/.test(fx.bg), `${tag}: header background is solid (${fx.bg})`);
      h.assert(fx.left >= 0, `${tag}: search icon fully on screen (left ${fx.left})`);
      h.assert(fx.sb === "default", `${tag}: status bar style is "default", not black-translucent (${fx.sb})`);
      if (["kapow", "doodle", "outpost", "linen"].includes(skin) && ref !== REFS[0] || REFS.length === 1) console.log("  shot:", await h.screenshot(`${PREFIX}-${skin}-${ref.replace(/\W+/g, "_")}-${w}.png`));
    }
  }
  await h.evaluate(() => { try { localStorage.removeItem("app-skin"); } catch {} });
}
