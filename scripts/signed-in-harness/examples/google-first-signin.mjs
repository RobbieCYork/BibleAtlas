/**
 * First-time Google account: profile gets its display name from the Google name (taken-name suffix
 * logic), the welcome tour opens, and after it the church card asks for the church NAME too.
 * Run with --persona member at 375x812 and 1280x800
 */
import { PERSONAS, STORAGE_KEY } from "../lib/personas.mjs";

export default async function (h) {
  h.backend.setRpc("is_display_name_available", ({ p_name } = {}) => p_name !== "Taken Name");
  for (const [label, googleName, expectName] of [["free name", "Mary Reader", "Mary Reader"], ["taken name", "Taken Name", null]]) {
    h.section(label);
    h.backend.setAccount({ createdAt: new Date().toISOString(), provider: "google", metadata: { full_name: googleName, name: googleName } });
    const session = h.backend.setPersona(h.persona); // resets profiles, so the no-name profile goes in after it
    h.backend.setTable("profiles", [{ id: PERSONAS[h.persona].id, display_name: null, church: null, church_website: null, location: null, role: "user", discoverable: true, avatar_url: null, created_at: new Date().toISOString() }]);
    await h.evaluate((k, v) => { for (const key of Object.keys(localStorage)) if (/^(welcome-tour-seen|church-card-seen)/.test(key)) localStorage.removeItem(key); localStorage.setItem(k, v); }, STORAGE_KEY, JSON.stringify(session));
    const before = h.backend.log.writes.length;
    await h.reload(); await h.sleep(3500);
    const w = h.backend.log.writes.slice(before).filter((x) => x.table === "profiles");
    console.log(JSON.stringify(w.map((x) => x.rows)));
    const nameWrite = w.flatMap((x) => x.rows).find((r) => r.display_name);
    h.assert(!!nameWrite && (expectName ? nameWrite.display_name === expectName : true), `profile display_name written from Google name (${nameWrite?.display_name})`);
    h.assert(!(await h.exists(".display-name-gate")) , "DisplayNameGate not shown");
    h.assert(await h.exists(".welcome-tour"), "tour opens as for a new user");
    h.assert(!(await h.exists(".church-card")), "church card not over the tour");
    await h.click(".welcome-tour-skip"); await h.sleep(1200);
    h.assert(await h.exists(".church-card"), "church card shown after the tour");
    const f = await h.evaluate(() => ({ labels: [...document.querySelectorAll(".church-card label")].map((l) => l.firstChild?.textContent?.trim()), iw: innerWidth,
      r: document.querySelector(".church-card").getBoundingClientRect().right, b: document.querySelector(".church-card").getBoundingClientRect().bottom, ih: innerHeight }));
    console.log(JSON.stringify(f));
    h.assert(f.labels[0] === "Church you attend" && f.r <= f.iw && f.b <= f.ih, "church name field included and card fits");
    await h.screenshot(`google-church-${f.iw}-${label.replace(" ", "-")}.png`);
    await h.type('.church-card input[maxlength="100"]', "Grace Community Church");
    const b2 = h.backend.log.writes.length;
    await h.click(".church-card-save"); await h.sleep(800);
    const w2 = h.backend.log.writes.slice(b2).filter((x) => x.table === "profiles").flatMap((x) => x.rows);
    h.assert(w2.some((r) => r.church === "Grace Community Church"), "church saved to profiles.church");
  }
}
