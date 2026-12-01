/**
 * Admin Console -> Themes, and the app reporting the reader's Theme (sql/062).
 *   node scripts/signed-in-harness/run.mjs --persona owner --viewport 375x667 --script scripts/signed-in-harness/examples/themes-admin.mjs
 *   (also --persona administrator / member, and --viewport 1280x800)
 * owner/administrator: a Themes tab; with fake admin_skin_counts rows every Theme in Settings -> Theme is listed
 *   (Default, Sky Reader, Slate, Dark, Kapow, Doodle, Outpost, Linen...), ordered by count, percentages are of the
 *   KNOWN total, Unknown shown separately, the note says counts fill in; no sideways overflow. Before sql/062
 *   (PGRST202) the tab says the database step isn't applied.
 * Any signed-in persona: set_my_skin is called on load and when the Theme changes; never with a guest/signed out.
 * The fake does not run SQL: who may call it and what it counts is proven by scripts/sql-rehearsal/062_user_skin.mjs.
 */
import { openAdminConsole, adminTabs } from "../lib/app.mjs";

const rowsFor = [
  { skin: "slate", users: "5" }, { skin: "default", users: "12" }, { skin: "dark", users: "5" },
  { skin: "kapow", users: "2" }, { skin: "unknown", users: "30" },
];
const overflowX = (h) => h.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1 ||
  [...document.querySelectorAll(".admin-console *")].some((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.right > window.innerWidth + 1; }));
const themeRows = (h) => h.evaluate(() => [...document.querySelectorAll("[data-theme-row]")].map((r) => [r.dataset.themeRow, r.querySelector(".admin-row-value").innerText.trim()]));

export default async (h) => {
  const sent = () => h.requests.filter((r) => /set_my_skin/.test(r.path));
  if (h.persona === "member") {
    await h.sleep(1500);
    h.assert(sent().length >= 1, "member: set_my_skin is called on load");
    h.assert(!h.requests.some((r) => /admin_skin_counts/.test(r.path)), "member: admin_skin_counts is never requested");
    h.assert(!(await openAdminConsole(h)), "member: no Admin Console");
    return;
  }
  for (const world of ["before", "after"]) {
    h.section(`${h.persona}: ${world} sql/062`);
    if (world === "before") h.backend.setRpc("admin_skin_counts", () => { throw { status: 404, code: "PGRST202", message: "Could not find the function public.admin_skin_counts" }; });
    else h.backend.setRpc("admin_skin_counts", rowsFor);
    h.backend.setRpc("set_my_skin", () => null);
    await h.reload();
    await h.sleep(1500);
    h.assert(sent().length >= 1, "set_my_skin called on load");
    h.assert(await openAdminConsole(h), "Admin Console opens");
    h.assert((await adminTabs(h)).includes("Themes"), "a Themes tab exists");
    await h.click({ css: '[aria-label="Admin sections"] [role=tab]', text: "Themes" });
    await h.sleep(800);
    if (world === "before") {
      h.assert(await h.evaluate(() => /sql\/062\) hasn't been applied/.test(document.body.innerText)), "before 062: says the database step isn't applied");
      continue;
    }
    const rows = await themeRows(h);
    console.log(JSON.stringify(rows));
    const ids = rows.map((r) => r[0]);
    h.assert(["default", "skyreader", "slate", "dark", "kapow", "doodle", "outpost", "linen", "unknown"].every((i) => ids.includes(i)), "every Theme in the dropdown is listed, plus Unknown");
    h.assert(ids.slice(0, 4).join() === "default,slate,dark,kapow", `ordered by count: ${ids.slice(0, 4).join()}`);
    h.assert(rows[0][1] === "12 · 50%" && rows[1][1] === "5 · 21%", `percent of known total (24): ${rows[0][1]} / ${rows[1][1]}`);
    h.assert(rows.find((r) => r[0] === "sticker")[1] === "0 · 0%", "an unused Theme shows 0");
    h.assert(rows.find((r) => r[0] === "unknown")[1] === "30", "Unknown count shown");
    h.assert(await h.evaluate(() => /Counts fill in as people open the app\./.test(document.body.innerText)), "note: counts fill in");
    h.assert(!(await overflowX(h)), "no sideways overflow");
  }
  // A Theme change is reported.
  const before = sent().length;
  await h.evaluate(() => { localStorage.setItem("app-skin", "linen"); });
  await h.reload();
  await h.sleep(1500);
  h.assert(sent().length > before && true, "set_my_skin is called again after a reload with a stored Theme");
};
