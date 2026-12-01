/**
 * Control contrast on Settings, My Profile and Friends, in every Theme. Measures, from the live DOM, each
 * control's edge against the page behind it and against its own fill (WCAG 1.4.11 wants 3:1), its fill
 * against the page, and its label against its fill (4.5:1). Prints a TABLE: line per skin and fails the run
 * when an edge is under 3:1 or a label under 4.5:1. Screenshots Settings at the run's viewport per skin.
 *   SHOT_PREFIX=after node scripts/signed-in-harness/run.mjs --persona owner --viewport 375x812 \
 *        --script scripts/signed-in-harness/examples/settings-contrast.mjs --out <dir>
 */
const PREFIX = process.env.SHOT_PREFIX || "after";
const SKINS = ["default", "sticker", "clarity", "midnight", "sage", "skyreader", "trailhead", "highlighter", "slate", "dark", "kapow", "doodle", "outpost", "linen"];
const CATS = {
  settings: {
    select: ".settings-root #myprofile-theme",
    "text-size btn": ".settings-root .auth-text-size button",
    "toggle card": ".settings-root .auth-tabbar-list",
    "reset btn": ".settings-root .auth-tabbar-reset",
    "action btn": ".settings-root .auth-settings-section-stacked > button",
    "link row": ".settings-root .myprofile-link-row",
  },
  profile: { "social btn": ".myprofile-root .myprofile-social-links button", "link row": ".myprofile-root .myprofile-link-row" },
  friends: { "list card": ".friends-panel .friends-list-item", "invite btn": ".friends-panel .friends-invite-link-button", "add input": ".friends-panel .friends-add-form input", select: ".friends-panel select" },
};
const measure = (h, cats) => h.evaluate((cats) => {
  const cv = document.createElement("canvas"); cv.width = cv.height = 1; const cx = cv.getContext("2d", { willReadFrequently: true });
  const rgba = (c) => { cx.clearRect(0, 0, 1, 1); cx.fillStyle = "#000"; cx.fillStyle = c; cx.fillRect(0, 0, 1, 1); const d = cx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
  const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const cr = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const behind = (el) => { for (let e = el.parentElement; e; e = e.parentElement) { const c = rgba(getComputedStyle(e).backgroundColor); if (c[3] > 0.95) return c; } return [255, 255, 255, 1]; };
  const out = {};
  for (const [name, sel] of Object.entries(cats)) {
    const els = [...document.querySelectorAll(sel)].filter((e) => e.getClientRects().length && !e.disabled);
    if (!els.length) { out[name] = null; continue; }
    let edge = 99, edgeFill = 99, fillPage = 99, label = 99, shadow = false, desc = "";
    for (const e of els) {
      const s = getComputedStyle(e); const page = behind(e);
      let fill = rgba(s.backgroundColor); if (fill[3] < 0.95) fill = page;
      const bw = parseFloat(s.borderTopWidth) || 0; const bc = rgba(s.borderTopColor);
      const edgeC = bw >= 1 ? bc : fill;
      edge = Math.min(edge, cr(edgeC, page)); edgeFill = Math.min(edgeFill, cr(edgeC, fill)); fillPage = Math.min(fillPage, cr(fill, page));
      const tc = rgba(s.color); label = Math.min(label, cr(tc, fill));
      shadow = shadow || (s.boxShadow !== "none");
      desc = `${s.backgroundColor}|${s.borderTopColor}`;
    }
    out[name] = { n: els.length, edge: +edge.toFixed(2), edgeFill: +edgeFill.toFixed(2), fillPage: +fillPage.toFixed(2), label: +label.toFixed(2), shadow };
  }
  return out;
}, cats);
export default async function (h) {
  const w = await h.evaluate(() => innerWidth); const phone = w <= 768;
  const problems = [];
  for (const skin of SKINS) {
    h.section(`${skin} ${w}`);
    await h.evaluate((s) => { if (s === "default") localStorage.removeItem("app-skin"); else localStorage.setItem("app-skin", s); }, skin);
    await h.reload(); await h.sleep(2200);
    // Settings
    await h.click('[aria-label="Settings and account"]'); await h.sleep(300);
    await h.click({ css: ".auth-menu-item", text: "Settings" });
    await h.waitFor(".settings-root"); await h.sleep(900);
    await h.evaluate(() => document.querySelector("#myprofile-theme").closest(".auth-settings-section").scrollIntoView({ block: "start", behavior: "instant" })); await h.sleep(500);
    const page = await h.evaluate(() => { const r = getComputedStyle(document.querySelector(".settings-root")).backgroundColor; return { page: r, theme: document.documentElement.dataset.theme, skin: document.documentElement.dataset.skin || "-" }; });
    const set = await measure(h, CATS.settings);
    console.log(await h.screenshot(`${PREFIX}-settings-${skin}-${w}.png`));
    await h.click({ css: "button", text: "Back" }); await h.sleep(500);
    // My Profile
    if (phone) await h.click('[data-tour="tab-social"]');
    else { await h.click('[aria-label="Settings and account"]'); await h.sleep(300); await h.click(".auth-identity-link"); }
    await h.sleep(900);
    const prof = await measure(h, CATS.profile);
    console.log(await h.screenshot(`${PREFIX}-profile-${skin}-${w}.png`));
    await h.click({ css: ".myprofile-social-links button", text: "Friends" }); await h.sleep(1000);
    const fr = await measure(h, CATS.friends);
    console.log(await h.screenshot(`${PREFIX}-friends-${skin}-${w}.png`));
    const all = { ...Object.fromEntries(Object.entries(set).map(([k, v]) => ["S:" + k, v])), ...Object.fromEntries(Object.entries(prof).map(([k, v]) => ["P:" + k, v])), ...Object.fromEntries(Object.entries(fr).map(([k, v]) => ["F:" + k, v])) };
    console.log("TABLE", skin, JSON.stringify(page), JSON.stringify(all));
    for (const [k, v] of Object.entries(all)) {
      if (!v) continue;
      if (Math.min(v.edge, v.edgeFill) < 3) problems.push(`${skin} ${k} edge ${v.edge} / vs fill ${v.edgeFill}`);
      if (v.label < 4.5) problems.push(`${skin} ${k} label ${v.label}`);
    }
  }
  console.log("PROBLEMS", problems.length, JSON.stringify(problems));
  h.assert(problems.length === 0, "every control edge >= 3:1 and label >= 4.5:1 in every Theme");
}
