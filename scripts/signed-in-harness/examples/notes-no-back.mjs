/**
 * Prayer List and Sermon Notes editors have no Back button; tapping the already-active tab returns to the list.
 *   node scripts/signed-in-harness/run.mjs --persona owner --viewport 390x844 --script scripts/signed-in-harness/examples/notes-no-back.mjs
 *   (also 1440x900; SKIN=outpost for a skin; SHOTS_PREFIX names screenshots)
 */
import { MENU_BUTTON } from "../lib/app.mjs";

const isPhone = (h) => h.evaluate(() => window.innerWidth <= 768);
async function goTo(h, label) {
  if (await isPhone(h)) await h.click({ css: ".mobile-tab", text: label });
  else {
    await h.click(MENU_BUTTON); await h.sleep(250);
    const link = await h.exists({ css: ".panel-menu-link", text: label });
    await h.click(link ? { css: ".panel-menu-link", text: label } : { css: ".panel-menu-item", text: label });
    await h.evaluate(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  }
  await h.sleep(1200);
}
const tabBtn = (t) => ({ css: ".notes-tab-switcher button", text: t });
const backCount = (h) => h.evaluate(() => [...document.querySelectorAll(".sermon-notes-editor .back-btn")].length);
const editorOpen = (h) => h.evaluate(() => !!document.querySelector(".sermon-notes-editor"));

export default async (h) => {
  const skin = process.env.SKIN || "default";
  const dev = (await h.evaluate(() => window.innerWidth)) <= 768 ? "390" : "1440";
  const shot = (n) => h.screenshot(`notes-noback-${skin}-${dev}-${n}.png`);
  h.section(`notes no-back — ${skin} @ ${dev}`);
  const uid = await h.evaluate(() => { const k = Object.keys(localStorage).find((x) => x.endsWith("-auth-token")); return JSON.parse(localStorage.getItem(k)).user.id; });
  const now = new Date().toISOString();
  h.backend.setTable("prayer_items", [{ id: "p1", user_id: uid, item: "Employees", notes: "<p>pray</p>", answered: false, sort_order: 1, created_at: now, updated_at: now }]);
  h.backend.setTable("sermon_notes", [{ id: "s1", user_id: uid, title: "Sunday sermon", speaker: "", scripture_ref: "", body: "hello", created_at: now, updated_at: now }]);
  if (skin !== "default") await h.evaluate((s) => localStorage.setItem("app-skin", s), skin);
  await h.evaluate(() => location.reload()); await h.sleep(2500);

  await goTo(h, "Notes");
  // Prayer
  await h.click(tabBtn("Prayer List")); await h.sleep(600);
  await h.click({ css: ".prayer-list-item-body", text: "Employees" }); await h.sleep(600);
  h.assert(await editorOpen(h), "prayer editor open");
  h.assert((await backCount(h)) === 0, "prayer editor shows no Back button");
  await shot("prayer-editor");
  // type, then leave via tab: text saved
  await h.type(".sermon-notes-title-input", "Employees and families");
  await h.sleep(1500);
  await h.click(tabBtn("Prayer List")); await h.sleep(600);
  h.assert(!(await editorOpen(h)), "tapping the active Prayer List tab returns to the list");
  const saved = await h.evaluate(() => document.querySelector(".prayer-list")?.innerText ?? "");
  h.assert(/families/.test(saved), "edited prayer title saved and shown in the list: " + JSON.stringify(saved.slice(0, 80)));
  await shot("prayer-list");
  // Sermon
  await h.click(tabBtn("Sermon Notes")); await h.sleep(600);
  await h.click({ css: ".sermon-notes-list-item", text: "Sunday sermon" }); await h.sleep(600);
  h.assert(await editorOpen(h), "sermon editor open");
  h.assert((await backCount(h)) === 0, "sermon editor shows no Back button");
  await shot("sermon-editor");
  await h.type(".sermon-notes-title-input", "Sunday sermon two");
  await h.sleep(1500);
  await h.click(tabBtn("Sermon Notes")); await h.sleep(600);
  h.assert(!(await editorOpen(h)), "tapping the active Sermon Notes tab returns to the list");
  const s2 = await h.evaluate(() => document.querySelector(".sermon-notes-list")?.innerText ?? "");
  h.assert(/two/.test(s2), "edited sermon title saved: " + JSON.stringify(s2.slice(0, 80)));
  // flush on leave: type, then leave inside the 800ms debounce (well under 200ms), text must still be saved
  await h.click(tabBtn("Prayer List")); await h.sleep(500);
  await h.click({ css: ".prayer-list-item-body", text: "Employees" }); await h.sleep(500);
  await h.type(".sermon-notes-title-input", "Flushed prayer");
  await h.click(tabBtn("Prayer List")); await h.sleep(900);
  const f1 = await h.evaluate(() => document.querySelector(".prayer-list")?.innerText ?? "");
  h.assert(/Flushed prayer/.test(f1), "prayer edit made <200ms before leaving is saved");
  await h.click(tabBtn("Sermon Notes")); await h.sleep(500);
  await h.click({ css: ".sermon-notes-list-item", text: "Sunday sermon" }); await h.sleep(500);
  await h.type(".sermon-notes-title-input", "Flushed sermon");
  await h.click(tabBtn("My Notes")); await h.sleep(900);
  await h.click(tabBtn("Sermon Notes")); await h.sleep(600);
  const f2 = await h.evaluate(() => document.querySelector(".sermon-notes-list")?.innerText ?? "");
  h.assert(/Flushed sermon/.test(f2), "sermon edit made <200ms before switching tab is saved");
  // switching tabs still works, and My Notes tab tap is harmless
  await h.click(tabBtn("My Notes")); await h.sleep(400);
  await h.click(tabBtn("My Notes")); await h.sleep(400);
  h.assert(await h.exists(".my-notes-filters"), "My Notes tab still shows its list");
};
