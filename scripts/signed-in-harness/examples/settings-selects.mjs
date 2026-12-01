/**
 * Settings selects (Theme, Bible version, Reset "Read" Marks) share one themed look, and the Reset
 * description sits directly above its dropdown with no rule between them.
 *   node scripts/signed-in-harness/run.mjs --persona member --viewport 375x812 \
 *        --script scripts/signed-in-harness/examples/settings-selects.mjs --out <dir>
 * Run at 375 and 1280. SHOT_PREFIX=before|after names the screenshots.
 */
const PREFIX = process.env.SHOT_PREFIX || "after";
const choose = (h, v) => h.evaluate((v) => { const s = document.querySelector("#myprofile-theme"); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(s, v); s.dispatchEvent(new Event("change", { bubbles: true })); }, v);
export default async function (h) {
  const w = await h.evaluate(() => window.innerWidth);
  await h.click('[aria-label="Settings and account"]'); await h.sleep(300);
  await h.click({ css: ".auth-menu-item", text: "Settings" });
  await h.waitFor(".settings-root"); await h.sleep(900);
  for (const [skin, mode] of [["skyreader", "light"], ["midnight", "dark"]]) {
    h.section(`${skin} ${w}`);
    await choose(h, skin); await h.sleep(600);
    await h.evaluate(() => document.querySelector("#myprofile-theme").closest(".auth-settings-section").scrollIntoView({ block: "start", behavior: "instant" }));
    await h.sleep(500);
    const info = await h.evaluate(() => [...document.querySelectorAll(".settings-root select")].map((s) => { const c = getComputedStyle(s); return { id: s.id || "(reset)", appearance: c.appearance, font: c.fontFamily.slice(0, 20), bg: c.backgroundColor, color: c.color, border: c.borderTopColor, radius: c.borderTopLeftRadius, prevBorder: s.previousElementSibling ? getComputedStyle(s.previousElementSibling).borderBottomWidth : null }; }));
    console.log(JSON.stringify(info));
    for (const s of info) h.assert(s.appearance === "none", `${s.id} appearance none`);
    h.assert(info.every((s) => s.prevBorder === "0px" || s.prevBorder === null), "no rule between description and its dropdown");
    console.log(await h.screenshot(`${PREFIX}-${skin}-${w}.png`));
  }
}
