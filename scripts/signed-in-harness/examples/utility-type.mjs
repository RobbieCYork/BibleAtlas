/**
 * Utility-page type scale at Text Size 100%: Settings and Friends. Prints the font sizes found and shoots both.
 *   SHOT_PREFIX=after node scripts/signed-in-harness/run.mjs --persona member --viewport 1280x800 --script scripts/signed-in-harness/examples/utility-type.mjs --out <dir>
 */
const PREFIX = process.env.SHOT_PREFIX || "after";
const sizes = (h, root) => h.evaluate((r) => { const m = {}; const rt = document.querySelector(r) || document.querySelector("main") || document.body; console.log("root", r, !!document.querySelector(r)); const w = document.createTreeWalker(rt, NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) { if (!n.textContent.trim() || !n.parentElement.getClientRects().length) continue; const f = Math.round(parseFloat(getComputedStyle(n.parentElement).fontSize)); m[f] = (m[f] || 0) + 1; } return { sizes: m, over: document.documentElement.scrollWidth > innerWidth + 1 }; }, root);
export default async function (h) {
  const w = await h.evaluate(() => innerWidth); const phone = w <= 768;
  await h.evaluate(() => localStorage.setItem("app-skin", "skyreader")); await h.reload(); await h.sleep(2200);
  await h.click('[aria-label="Settings and account"]'); await h.sleep(300);
  await h.click({ css: ".auth-menu-item", text: "Settings" });
  await h.waitFor(".settings-root"); await h.sleep(900);
  console.log("SETTINGS", JSON.stringify(await sizes(h, ".settings-root")));
  console.log("sel/label", JSON.stringify(await h.evaluate(() => ({ sel: getComputedStyle(document.querySelector(".settings-root select")).fontSize, label: getComputedStyle(document.querySelector(".auth-settings-label")).fontSize, labelW: getComputedStyle(document.querySelector(".auth-settings-label")).fontWeight }))));
  await h.evaluate(() => document.querySelector("#myprofile-theme").closest(".auth-settings-section").scrollIntoView({ block: "start", behavior: "instant" })); await h.sleep(400);
  console.log(await h.screenshot(`${PREFIX}-settings-${w}.png`));
  await h.click({ css: "button", text: "Back" }); await h.sleep(500);
  if (phone) await h.click('[data-tour="tab-social"]');
  else { await h.click('[aria-label="Settings and account"]'); await h.sleep(300); await h.click({ css: "button", text: "My Profile" }); }
  await h.sleep(900);
  await h.click({ css: ".myprofile-social-links button", text: "Friends" }); await h.sleep(1000);
  console.log("FRIENDS-classes", JSON.stringify(await h.evaluate(() => [...document.querySelectorAll("[aria-label]")].map(e=>e.className+"/"+e.getAttribute("aria-label")).filter(s=>/Friend/i.test(s)).slice(0,6)))); console.log("FRIENDS", JSON.stringify(await sizes(h, ".friends-panel")));
  console.log(await h.screenshot(`${PREFIX}-friends-${w}.png`));
}
