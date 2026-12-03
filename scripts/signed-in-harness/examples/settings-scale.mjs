/**
 * Settings type scale: labels/descriptions/selects are 1.2x their literal size at Text Size 100%, scale with
 * the Text Size setting, nothing overflows sideways. SHOT_PREFIX names screenshots of Settings and the reader.
 *   node scripts/signed-in-harness/run.mjs --persona member --viewport 375x812 --script scripts/signed-in-harness/examples/settings-scale.mjs --out <dir>
 */
const PREFIX = process.env.SHOT_PREFIX || "after";
export default async function (h) {
  const w = await h.evaluate(() => window.innerWidth);
  await h.evaluate(() => localStorage.setItem("app-skin", "skyreader")); await h.reload(); await h.sleep(2500);
  console.log(await h.screenshot(`${PREFIX}-reader-${w}.png`));
  await h.click('[aria-label="Settings and account"]'); await h.sleep(300);
  await h.click({ css: ".auth-menu-item", text: "Settings" });
  await h.waitFor(".settings-root"); await h.sleep(900);
  const read = () => h.evaluate(() => ({ label: parseFloat(getComputedStyle(document.querySelector(".auth-settings-label")).fontSize), sel: parseFloat(getComputedStyle(document.querySelector(".settings-root select")).fontSize), head: parseFloat(getComputedStyle(document.querySelector(".app-header h1")||document.querySelector(".app-header")).fontSize), over: document.documentElement.scrollWidth > innerWidth + 1 }));
  const a = await read(); console.log(JSON.stringify(a));
  h.assert(a.label >= 15 && !a.over, `label ${a.label}px at 100%, no sideways scroll`);
  await h.evaluate(() => document.querySelector("#myprofile-theme").closest(".auth-settings-section").scrollIntoView({ block: "start", behavior: "instant" })); await h.sleep(400);
  console.log(await h.screenshot(`${PREFIX}-settings-${w}.png`));
  await h.evaluate(() => document.documentElement.style.setProperty("--text-scale", "1.5")); await h.sleep(300);
  const b = await read(); console.log(JSON.stringify(b));
  h.assert(Math.abs(b.label / a.label - 1.5) < 0.05, `Settings follows Text Size (${a.label} -> ${b.label})`);
  await h.evaluate(() => document.documentElement.style.setProperty("--text-scale", "1"));
}
