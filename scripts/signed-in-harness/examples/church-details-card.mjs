/**
 * "Tell us about your church" card (ChurchDetailsCard): new account with a church name, shown once,
 * only after the welcome tour closes; Save writes normalised church_website and location; Skip writes
 * nothing; never shown again. Run with --persona member at 375x812 and 1280x800.
 */
export default async function (h) {
  const ok = (c, m) => console.log(`${c ? "PASS" : "FAIL"}  ${m}`);
  const card = () => h.evaluate(() => !!document.querySelector(".church-card"));
  const tour = () => h.evaluate(() => !!document.querySelector(".welcome-tour"));
  const run = async (action) => {
    h.backend.setAccount({ createdAt: new Date().toISOString(), metadata: { church: "Grace Community Church" } });
    await h.evaluate(() => localStorage.clear());
    await h.asPersona(h.persona); await h.sleep(3500);
    ok(await tour(), "tour opens first");
    ok(!(await card()), "card NOT shown over the tour");
    await h.click(".welcome-tour-skip"); await h.sleep(1200);
    ok(!(await tour()) && (await card()), "card shown after the tour closes");
    const m = await h.evaluate(() => { const r = document.querySelector(".church-card").getBoundingClientRect(); return { l: r.left, r: r.right, b: r.bottom, iw: innerWidth, ih: innerHeight, so: document.documentElement.scrollWidth > innerWidth + 1 }; });
    ok(m.l >= 0 && m.r <= m.iw && m.b <= m.ih && !m.so, "card fits viewport");
    await h.screenshot(`church-card-${m.iw}-${action}.png`);
    const before = h.backend.log.writes.length;
    if (action === "save") {
      await h.type('.church-card input[placeholder="gracechurch.org"]', "HTTPS://www.GraceChurch.org/visit?utm_source=fb&fbclid=1");
      const ins = await h.evaluate(() => [...document.querySelectorAll(".church-card input")].map((i) => i.placeholder + "|" + i.autocomplete));
      await h.type('.church-card input[autocomplete="address-level2"]', "Boise");
      await h.type('.church-card input[autocomplete="address-level1"]', "ID");
      await h.click(".church-card-save");
    } else await h.click(".church-card-skip");
    await h.sleep(700);
    ok(!(await card()), "card closed");
    const w = h.backend.log.writes.slice(before).filter((x) => x.table === "profiles");
    console.log(JSON.stringify(w.map((x) => x.rows)));
    if (action === "save") ok(w.some((x) => x.rows.some((r) => r.church_website === "gracechurch.org" && r.location === "Boise, ID")), "saved bare domain + 'Boise, ID'");
    else ok(!w.some((x) => x.rows.some((r) => "location" in r && r.location)), "skip wrote no church details");
    await h.reload(); await h.sleep(2500);
    ok(!(await card()), "not shown again after reload");
  };
  await run(process.env.ACTION ?? "save");
}
