/**
 * Optional "Church you attend" on the sign-up form (AuthGate) and its copy into profiles.church on
 * the first signed-in load (lib/signupChurch.ts).
 *
 *   node scripts/signed-in-harness/run.mjs --persona signedout --viewport 375x812 --script scripts/signed-in-harness/examples/signup-church.mjs
 *   ...also --viewport 1280x800. Run again with --persona member for the profile-copy half.
 */
import { openWelcomeScreen } from "../lib/app.mjs";

export default async function (h) {
  const ok = (c, m) => console.log(`${c ? "PASS" : "FAIL"}  ${m}`);
  if (h.persona === "signedout") {
    await openWelcomeScreen(h, "signup");
    await h.evaluate(() => {
      window.__signups = [];
      const f = window.fetch;
      window.fetch = (u, o) => { if (String(u).includes("/auth/v1/signup")) window.__signups.push(JSON.parse(o?.body ?? "{}")); return f(u, o); };
    });
    await h.evaluate(() => [...document.querySelectorAll("button")].find((b) => /Sign up/i.test(b.textContent) && b.getAttribute("role") === "tab")?.click());
    await h.sleep(300);
    const info = await h.evaluate(() => {
      const c = document.querySelector('input[name="church"]');
      const r = c?.getBoundingClientRect();
      return { has: !!c, required: c?.required, max: c?.maxLength, ph: c?.placeholder, w: r?.width, right: r?.right, iw: innerWidth,
        sideways: document.documentElement.scrollWidth > innerWidth + 1,
        note: document.querySelector(".auth-gate-church-note")?.textContent };
    });
    console.log(JSON.stringify(info));
    ok(info.has && !info.required && info.max === 100 && info.right <= info.iw && !info.sideways, "church field present, optional, capped, fits viewport");
    await h.evaluate(() => document.querySelector('input[name="church"]').scrollIntoView({ block: "center", behavior: "instant" }));
    await h.sleep(200);
    await h.screenshot(`signup-church-${info.iw}.png`);
    const submit = async (church) => {
      await h.evaluate(() => { document.querySelector("form.auth-gate-form").reset?.(); });
      await h.type('input[name="name"]', "New Reader");
      await h.type('input[name="email"]', `new${Math.random().toString(36).slice(2, 6)}@harness.invalid`);
      await h.type('input[name="password"]', "harness-pass-123");
      if (church) await h.type('input[name="church"]', church);
      await h.click(".auth-gate-submit"); await h.sleep(900);
      return h.evaluate(() => window.__signups.at(-1));
    };
    const a = await submit("  Grace Community Church  ");
    console.log(JSON.stringify(a?.data));
    ok(a?.data?.church === "Grace Community Church", "signUp metadata carries trimmed church");
    await h.reload(); await h.sleep(1200); await openWelcomeScreen(h, "signup");
    await h.evaluate(() => { window.__signups = []; const f = window.fetch; window.fetch = (u, o) => { if (String(u).includes("/auth/v1/signup")) window.__signups.push(JSON.parse(o?.body ?? "{}")); return f(u, o); }; });
    await h.evaluate(() => [...document.querySelectorAll("button")].find((b) => /Sign up/i.test(b.textContent) && b.getAttribute("role") === "tab")?.click());
    await h.sleep(300);
    const b = await submit("");
    console.log(JSON.stringify(b?.data));
    ok(b && b.data && !("church" in b.data), "no church typed: metadata has no church key");
  } else {
    // Half 2: an account whose metadata carries a church, first signed-in load.
    h.backend.setAccount({ metadata: { church: "Grace Community Church" } });
    await h.asPersona(h.persona); await h.sleep(2000);
    const w = h.backend.log.writes.filter((x) => x.table === "profiles" && x.op === "update");
    console.log(JSON.stringify(w.map((x) => x.rows)));
    ok(w.some((x) => x.rows.some((r) => r.church === "Grace Community Church")), "profiles.church written on first load");
    ok(h.backend.log.authUpdates.some((u) => u.data.church === null), "metadata church cleared after copy");
    ok(h.backend.accountMetadata.church == null, "metadata no longer holds church");
    await h.click('[aria-label="Settings and account"]').catch(() => {});
    await h.evaluate(() => location.hash);
    const txt = await h.evaluate(async () => { const r = await fetch("/rest/v1/profiles?select=church"); return r.ok ? await r.text() : "n/a"; }).catch(() => "n/a");
    console.log("profile rows via fake:", txt);
  }
}
