/**
 * The old "Light or dark" setting is gone; Dark is a Theme. A reader who had chosen dark (app-theme=dark)
 * with no Theme lands on Theme "Dark" and the same screen; one with a Theme keeps it; the row is gone from
 * Settings; choosing Default afterwards is light.
 *   node scripts/signed-in-harness/run.mjs --persona member --viewport 375x812 --script scripts/signed-in-harness/examples/appearance-migration.mjs --out <dir>
 */
const st = (h) => h.evaluate(() => ({ theme: document.documentElement.dataset.theme, skin: document.documentElement.dataset.skin || null, stored: localStorage.getItem("app-skin"), legacy: localStorage.getItem("app-theme") }));
const choose = (h, v) => h.evaluate((v) => { const s = document.querySelector("#myprofile-theme"); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(s, v); s.dispatchEvent(new Event("change", { bubbles: true })); }, v);
export default async function (h) {
  const cases = [["dark, no Theme", { t: "dark", s: null }, { theme: "dark", skin: null, stored: "dark" }],
    ["light, no Theme", { t: "light", s: null }, { theme: "light", skin: null, stored: null }],
    ["dark + Sky Reader", { t: "dark", s: "skyreader" }, { theme: "light", skin: "skyreader", stored: "skyreader" }],
    ["dark + Midnight", { t: "dark", s: "midnight" }, { theme: "dark", skin: "midnight", stored: "midnight" }]];
  for (const [name, seed, want] of cases) {
    h.section(name);
    await h.evaluate((s) => { localStorage.setItem("app-theme", s.t); if (s.s) localStorage.setItem("app-skin", s.s); else localStorage.removeItem("app-skin"); }, seed);
    await h.reload(); await h.sleep(2200);
    const got = await st(h); console.log(name, JSON.stringify(got));
    h.assert(got.theme === want.theme && got.skin === want.skin && got.stored === want.stored && got.legacy === null, `${name}: ${JSON.stringify(want)}`);
  }
  h.section("Settings row and Dark/Default round trip");
  await h.evaluate(() => { localStorage.setItem("app-theme", "dark"); localStorage.removeItem("app-skin"); });
  await h.reload(); await h.sleep(2200);
  await h.click('[aria-label="Settings and account"]'); await h.sleep(300);
  await h.click({ css: ".auth-menu-item", text: "Settings" });
  await h.waitFor(".settings-root"); await h.sleep(800);
  h.assert(!(await h.evaluate(() => /Light or dark/.test(document.querySelector(".settings-root").innerText))), "no Light or dark row");
  h.assert(await h.evaluate(() => document.querySelector("#myprofile-theme").value) === "dark", "dropdown shows Dark");
  h.assert(await h.evaluate(() => [...document.querySelectorAll("#myprofile-theme option")].some((o) => o.textContent === "Dark")), "Dark is in the list");
  await choose(h, "default"); await h.sleep(500);
  let g = await st(h); h.assert(g.theme === "light" && g.skin === null, "Default is light " + JSON.stringify(g));
  await choose(h, "dark"); await h.sleep(500);
  g = await st(h); h.assert(g.theme === "dark" && g.skin === null && g.stored === "dark", "Dark is dark, no data-skin " + JSON.stringify(g));
  await choose(h, "slate"); await h.sleep(500);
  g = await st(h); h.assert(g.theme === "light" && g.skin === "slate", "Slate light " + JSON.stringify(g));
}
