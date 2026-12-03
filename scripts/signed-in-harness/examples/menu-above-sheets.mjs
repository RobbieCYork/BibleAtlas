/**
 * The header hamburger menu must open ABOVE an open Settings sheet in every Theme (a skin that gave
 * .app-header its own z-index below the sheet's 60 put the menu behind it). Also measures the Settings
 * text-size control and content column so a clipped/off-screen layout fails here too.
 *   SHOT_PREFIX=after node scripts/signed-in-harness/run.mjs --persona owner --viewport 1370x850 \
 *        --script scripts/signed-in-harness/examples/menu-above-sheets.mjs --out <dir>
 */
const PREFIX = process.env.SHOT_PREFIX || "after";
const SKINS = ["default", "sticker", "clarity", "midnight", "sage", "skyreader", "trailhead", "highlighter", "slate", "dark", "kapow", "doodle", "outpost", "linen"];
export default async function (h) {
  const w = await h.evaluate(() => innerWidth);
  for (const skin of SKINS) {
    h.section(`${skin} ${w}`);
    await h.evaluate((s) => { if (s === "default") localStorage.removeItem("app-skin"); else localStorage.setItem("app-skin", s); }, skin);
    await h.reload(); await h.sleep(2200);
    await h.click('[aria-label="Settings and account"]'); await h.sleep(300);
    await h.click({ css: ".auth-menu-item", text: "Settings" });
    await h.waitFor(".settings-root"); await h.sleep(900);
    const layout = await h.evaluate(() => {
      const r = (s) => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return { x: Math.round(b.x), w: Math.round(b.width), h: Math.round(b.height), right: Math.round(b.right) }; };
      const rows = [...document.querySelectorAll(".settings-root select, .settings-root .auth-settings-section")].map((e) => Math.round(e.getBoundingClientRect().right));
      return { vw: innerWidth, root: r(".settings-root"), textSize: r(".settings-root .auth-text-size"), maxRight: Math.max(...rows), scrollW: document.scrollingElement.scrollWidth };
    });
    console.log("  layout", JSON.stringify(layout));
    h.assert(layout.textSize && layout.textSize.h > 20, `${skin}: text-size control has height`);
    h.assert(layout.maxRight <= layout.vw + 1, `${skin}: Settings content within viewport (max right ${layout.maxRight} of ${layout.vw})`);
    // open whichever hamburger is visible
    const btn = await h.evaluate(() => { const b = [...document.querySelectorAll(".panel-menu-button, .mobile-nav-menu-trigger")].find((e) => e.getClientRects().length); if (!b) return null; b.click(); return b.className; });
    await h.sleep(500);
    const res = await h.evaluate(() => {
      const d = [...document.querySelectorAll(".panel-menu-dropdown, .mobile-nav-menu-dropdown")].find((e) => e.getClientRects().length);
      if (!d) return { open: false };
      const b = d.getBoundingClientRect(); let hit = 0, tot = 0;
      for (const fx of [0.2, 0.5, 0.8]) for (const fy of [0.15, 0.5, 0.85]) { const el = document.elementFromPoint(b.x + b.width * fx, b.y + b.height * fy); tot++; if (el && d.contains(el)) hit++; }
      return { open: true, hit, tot };
    });
    h.assert(btn && res.open && res.hit === res.tot, `${skin}: hamburger menu on top of Settings (${btn}, ${res.hit}/${res.tot} probes hit the menu)`);
    console.log(await h.screenshot(`${PREFIX}-${skin}-${w}.png`));
  }
}
