/**
 * Settings -> Theme is a heading and a native select, built like "Bible version". Neither has a helper line.
 *   node scripts/signed-in-harness/run.mjs --persona member --viewport 390x844 \
 *        --script scripts/signed-in-harness/examples/theme-dropdown.mjs --out <dir>
 * Run at 390x844 and 1280x800. Per theme: choosing it applies at once, is saved on this device and is
 * still selected after a reload. Also: Settings calls its light/dark control "Light or dark", and My Profile has neither select.
 * It also PRINTS (does not assert) two layout facts: the gap under the phone's bottom bar, and the rule
 * between the "Back Up My Data" text and its button.
 */
const THEMES = { default: "Default", sticker: "Sticker Pop", clarity: "Clarity", midnight: "Midnight Signal", sage: "Sage Study", skyreader: "Sky Reader", trailhead: "Trailhead", highlighter: "Highlighter", slate: "Slate", dark: "Dark", kapow: "Kapow", doodle: "Doodle", outpost: "Outpost", linen: "Linen" };
const isPhone = (h) => h.evaluate(() => window.innerWidth <= 768);
async function openSettings(h) {
  await h.click('[aria-label="Settings and account"]'); await h.sleep(300);
  await h.click({ css: ".auth-menu-item", text: "Settings" });
  await h.waitFor(".settings-root"); await h.sleep(800);
}
const choose = (h, value) => h.evaluate((v) => {
  const s = document.querySelector("#myprofile-theme");
  Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(s, v);
  s.dispatchEvent(new Event("change", { bubbles: true }));
}, value);
const applied = (h) => h.evaluate(() => ({ attr: document.documentElement.getAttribute("data-skin") ?? "default", saved: localStorage.getItem("app-skin") ?? "default", value: document.querySelector("#myprofile-theme")?.value ?? null }));
/** The two sections side by side: same structure, same computed look. */
const compare = (h) => h.evaluate(() => {
  const read = (id) => {
    const s = document.getElementById(id); const sec = s?.parentElement; if (!sec) return null;
    const label = sec.querySelector("label");
    const look = (el, props) => props.map((p) => getComputedStyle(el).getPropertyValue(p)).join("|");
    const r = s.getBoundingClientRect();
    return {
      shape: [...sec.children].map((c) => `${c.tagName}.${c.className}`).join(" "),
      select: look(s, ["appearance", "font-family", "font-size", "font-weight", "color", "background-color", "border-top-width", "border-top-style", "border-top-color", "border-radius", "padding-top", "padding-left", "height"]),
      label: look(label, ["font-family", "font-size", "font-weight", "color"]),
      gap: Math.round((r.top - label.getBoundingClientRect().bottom) * 10) / 10,
      name: [...s.labels].map((l) => l.textContent.trim()).join(" "), paragraphs: sec.querySelectorAll("p").length,
      x: Math.round(r.x), w: Math.round(r.width), h: Math.round(r.height), heading: label.textContent,
    };
  };
  return { bible: read("myprofile-bible-version"), theme: read("myprofile-theme"), overflow: document.documentElement.scrollWidth > innerWidth + 1 };
});
const showSections = (h) => h.evaluate(() => document.querySelector("#myprofile-bible-version").parentElement.scrollIntoView({ block: "start", behavior: "instant" }));

export default async function (h) {
  const dev = (await isPhone(h)) ? "phone" : "desktop";
  await h.evaluate(() => { try { localStorage.removeItem("app-skin"); } catch {} });
  await h.reload(); await h.sleep(1600); await openSettings(h);

  h.section(`Theme section, ${dev}`);
  const options = await h.evaluate(() => [...document.querySelectorAll("#myprofile-theme option")].map((o) => [o.value, o.textContent]));
  h.assert(JSON.stringify(options) === JSON.stringify(Object.entries(THEMES)), `options in order: ${options.map((o) => o[1]).join(", ")}`);
  const text = await h.evaluate(() => document.querySelector(".settings-root").innerText);
  h.assert(!/appearance/i.test(text), "Settings does not say Appearance");
  h.assert(!/Bible tab opens and reads in|look of the app/i.test(text), "both helper lines are gone");
  h.assert((await h.count(".skin-picker, .skin-toggle, .skin-card")) === 0, "old collapsible row and cards are gone");

  for (const [id, label] of Object.entries(THEMES)) {
    h.section(`theme=${id} ${dev}`);
    await choose(h, id); await h.sleep(700);
    let a = await applied(h);
    h.assert(a.attr === (id === "dark" ? "default" : id) && a.saved === id && a.value === id, `choosing ${label} applies and saves at once (${JSON.stringify(a)})`);
    await h.reload(); await h.sleep(1600); await openSettings(h);
    a = await applied(h);
    h.assert(a.attr === (id === "dark" ? "default" : id) && a.saved === id && a.value === id, `${label} still applied and selected after reload (${JSON.stringify(a)})`);
    await showSections(h); await h.sleep(500);
    const c = await compare(h);
    for (const [s, name] of [[c.bible, "Bible version"], [c.theme, "Theme"]]) {
      h.assert(s.heading.trim() === name && s.name === name, `${name}: heading shown and names the select ("${s.name}")`);
      h.assert(s.paragraphs === 0 && s.gap === 6, `${name}: no helper line, ${s.gap}px from heading to select`);
    }
    for (const k of ["shape", "select", "label", "gap", "x"]) h.assert(c.theme[k] === c.bible[k], `${id}: Theme ${k} matches Bible version (${c.theme[k]}${c.theme[k] === c.bible[k] ? "" : ` vs ${c.bible[k]}`})`);
    console.log(`  select sizes: bible ${c.bible.w}x${c.bible.h}, theme ${c.theme.w}x${c.theme.h}`);
    h.assert(!c.overflow, `${id}: no horizontal overflow`);
    console.log("  shot:", await h.screenshot(`theme-${id}-${dev}.png`));
  }

  // Layout notes asked for alongside this change. Printed, not asserted.
  h.section(`layout notes, ${dev}`);
  await choose(h, "skyreader"); await h.sleep(700);
  console.log("  bottom bar:", JSON.stringify(await h.evaluate(() => {
    const bar = document.querySelector(".mobile-tab-bar"); if (!bar || !bar.getClientRects().length) return "not drawn";
    const r = bar.getBoundingClientRect(), root = document.getElementById("root").getBoundingClientRect();
    return { innerHeight, barTop: Math.round(r.top), barBottom: Math.round(r.bottom), gapBelow: Math.round(innerHeight - r.bottom), rootBottom: Math.round(root.bottom), scrollHeight: document.documentElement.scrollHeight };
  })));
  console.log("  backup section:", JSON.stringify(await h.evaluate(() => {
    const label = [...document.querySelectorAll(".settings-root .auth-settings-label")].find((e) => e.textContent.trim() === "Back Up My Data"); if (!label) return "not drawn";
    label.parentElement.scrollIntoView({ block: "center", behavior: "instant" });
    const p = label.parentElement.querySelector("p"), cs = getComputedStyle(p);
    return { paragraphClass: p.className, borderBottom: `${cs.borderBottomWidth} ${cs.borderBottomStyle} ${cs.borderBottomColor}`, paddingBottom: cs.paddingBottom, marginBottom: cs.marginBottom };
  })));
  await h.sleep(500);
  console.log("  shot:", await h.screenshot(`backup-section-${dev}.png`));
  await choose(h, "default"); await h.sleep(500);
  h.assert((await h.evaluate(() => localStorage.getItem("app-skin") === null && !document.documentElement.hasAttribute("data-skin"))), "Default clears the saved choice and data-skin");

  h.section(`Settings labels, ${dev}`);
  const s = await h.evaluate(() => ({ labels: [...document.querySelectorAll(".settings-root .auth-settings-label")].map((e) => e.textContent.trim()), toggle: [...document.querySelectorAll(".settings-root .auth-appearance-toggle button")].map((b) => b.innerText.trim()), text: document.querySelector(".settings-root").innerText }));
  h.assert(["Theme", "Bible version"].every((l) => s.labels.includes(l)) && !s.labels.includes("Light or dark") && !/appearance/i.test(s.text), `Settings has Theme and Bible version and no "Light or dark" (${s.labels.join(", ")})`);
  h.assert(s.toggle.length === 0, `no Light/Dark toggle (${s.toggle})`);
  console.log("  shot:", await h.screenshot(`settings-${dev}.png`));
  await h.click('[aria-label="Close Settings"]'); await h.sleep(500);
  if (await isPhone(h)) await h.click('[data-tour="tab-social"]');
  else { await h.click('[aria-label="Settings and account"]'); await h.sleep(300); await h.click(".auth-identity-link"); }
  await h.waitFor(".myprofile-root"); await h.sleep(800);
  h.assert((await h.count("#myprofile-theme, #myprofile-bible-version")) === 0, "neither select is on My Profile");
}
