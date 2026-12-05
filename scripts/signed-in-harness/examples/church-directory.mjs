/**
 * Church directory (sql/067) at the viewport given (run at 375x667 and desktop), as `member` and as `signedout`.
 *   node scripts/signed-in-harness/run.mjs --persona member --viewport 375x667 --script scripts/signed-in-harness/examples/church-directory.mjs
 *   node scripts/signed-in-harness/run.mjs --persona signedout --viewport 375x667 --script scripts/signed-in-harness/examples/church-directory.mjs
 *
 * BEFORE 067 (the directory rpcs answer PGRST202): Social -> Church has no search box, the rest as it was.
 * AFTER 067:
 *  - "Find your church" leads the Church screen; typing a city searches (debounced) and lists logo, name,
 *    "City, ST · denomination"; a light logo gets the dark tile (real seeded files from public/church-logos).
 *  - a result opens the church's page: logo, name, lead pastor, address, tap-to-call tel: link, website,
 *    the members heading, and the claim/correct mailto to admin@capstonebible.com.
 *  - member: "Join this church" sends ask_to_join_church with the opaque pick_key, the page then says
 *    "You're a member"; the opt-in switch starts OFF, turning it on calls set_church_member_listing(true)
 *    and the member list shows "You"; My Profile carries the same switch.
 *  - signed out: search and the page work; no Join button but the free-account card; the member NAMES rpc
 *    is never called; Register a Church is not offered.
 *  - nothing sideways at 375px.
 * Cannot prove: the SQL. That is scripts/sql-rehearsal/067_church_directory.mjs (66 checks, PGlite) and
 * automation/manager/apply-067/verify.mjs (production, rolled back).
 */
const SHOTDIR = process.env.SHOTS ?? null;
const missing = () => { throw { status: 404, code: "PGRST202", message: "Could not find the function" }; };
const RPCS = ["church_directory_search", "church_directory_profile", "church_directory_members", "my_church_member_listing", "set_church_member_listing"];

const CHURCHES = [
  { slug: "lakewood-church-houston-tx", name: "Lakewood Church", city: "Houston", region: "TX", denomination: "Nondenominational", logo_url: "/church-logos/lakewood-church-houston-tx.webp",
    address_line1: "3700 Southwest Fwy, Houston, TX 77027", phone: "(713) 635-4000", website: "https://www.lakewoodchurch.com/", lead_pastor: "Joel Osteen" },
  { slug: "second-baptist-church-houston-tx", name: "Second Baptist Church", city: "Houston", region: "TX", denomination: "Southern Baptist", logo_url: "/church-logos/second-baptist-church-houston-tx.svg",
    address_line1: null, phone: "(713) 465-3408", website: "https://www.second.org/", lead_pastor: "Ben Young" },
  { slug: "new-light-church-houston-tx", name: "New Light Church", city: "Houston", region: "TX", denomination: "Nondenominational", logo_url: "/church-logos/new-light-church-houston-tx.png",
    address_line1: null, phone: "(281) 875-4448", website: "https://example.org/", lead_pastor: "Dr. Irishea Hilliard" },
];

export default async function (h) {
  const signedOut = h.persona === "signedout" || h.persona === "guest";
  const me = h.backend.persona?.id ?? null;
  const vw = await h.evaluate(() => window.innerWidth);
  const narrow = vw < 768;
  const calls = [];
  const rec = (name, fn) => (args) => { calls.push({ name, args }); return fn(args); };
  const called = (name) => calls.filter((c) => c.name === name);
  const shot = async (name) => {
    const p = await h.screenshot(`church-directory-${h.persona}-${vw}-${name}.png`);
    if (SHOTDIR && p) (await import("node:fs")).copyFileSync(p, `${SHOTDIR}/church-directory-${h.persona}-${vw}-${name}.png`);
  };
  const sideways = () => h.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);

  // stateful fake of the 067 functions (the SQL rules are proven elsewhere; this is the client contract)
  const state = { member: new Set(), listed: false };
  const pick = (slug) => `pick-${slug}`.padEnd(32, "0");
  const status = (slug) => (state.member.has(slug) ? "member" : "none");
  const install = () => {
    h.backend.setRpc("church_directory_search", rec("church_directory_search", ({ query }) =>
      CHURCHES.filter((c) => `${c.name} ${c.city} ${c.region} Texas ${c.denomination}`.toLowerCase().includes(String(query).toLowerCase().split(/\s+/)[0]))
        .map((c) => ({ slug: c.slug, pick_key: pick(c.slug), name: c.name, city: c.city, region: c.region, denomination: c.denomination, logo_url: c.logo_url, listed: true, my_status: signedOut ? "none" : status(c.slug) }))));
    h.backend.setRpc("church_directory_profile", rec("church_directory_profile", ({ p_slug }) => {
      const c = CHURCHES.find((x) => x.slug === p_slug);
      if (!c) return null;
      return { ...c, address_line2: null, postal_code: null, country: "US", about: null, service_times: null, open_join: true, claimed: false,
        pick_key: pick(c.slug), church_id: state.member.has(c.slug) ? "11111111-1111-4111-8111-111111111111" : null,
        listed_member_count: state.member.has(c.slug) && state.listed ? 1 : 0, my_status: signedOut ? "none" : status(c.slug) };
    }));
    h.backend.setRpc("church_directory_members", rec("church_directory_members", ({ p_slug }) =>
      state.member.has(p_slug) && state.listed ? [{ user_id: me, display_name: "Harness Member", avatar_url: null, is_me: true }] : []));
    h.backend.setRpc("my_church_member_listing", rec("my_church_member_listing", () => state.listed));
    h.backend.setRpc("set_church_member_listing", rec("set_church_member_listing", ({ p_on }) => (state.listed = !!p_on)));
    h.backend.setRpc("ask_to_join_church", rec("ask_to_join_church", ({ p_pick_key }) => {
      const c = CHURCHES.find((x) => pick(x.slug) === p_pick_key);
      state.member.add(c.slug);
      return { church_name: c.name, joined: true, already: false, church_id: "11111111-1111-4111-8111-111111111111" };
    }));
    h.backend.setRpc("list_my_churches", rec("list_my_churches", () => (signedOut ? [] : [])));
  };

  const openChurch = async () => {
    if (narrow) { await h.click('[data-tour="tab-social"]'); await h.sleep(1200); }
    if (!(await h.exists(".myprofile-mode")) && !(await h.exists(".myprofile-social-links"))) {
      await h.click('[aria-label^="Menu"]'); await h.sleep(300);
      if (await h.exists('.panel-menu-link[data-menu="profile"]')) { await h.click('.panel-menu-link[data-menu="profile"]'); await h.sleep(1200); }
    }
    if (await h.exists({ css: ".myprofile-social-links button", text: "Church" })) {
      await h.click({ css: ".myprofile-social-links button", text: "Church" }); await h.sleep(1400);
      return true;
    }
    // Friends first, then the Church switch
    if (await h.exists({ css: ".myprofile-social-links button", text: "Friends" })) {
      await h.click({ css: ".myprofile-social-links button", text: "Friends" }); await h.sleep(1200);
      if (await h.exists({ css: "button", text: "Church" })) { await h.click({ css: ".view-switcher button, button", text: "Church" }); await h.sleep(1200); return true; }
    }
    return false;
  };

  // ===========================================================================================
  if (!signedOut) {
    h.section("BEFORE 067: no search box");
    h.backend.setRpc("list_my_churches", () => []);
    for (const n of RPCS) h.backend.setRpc(n, missing);
    await h.reload(); await h.sleep(1500);
    const reached = await openChurch();
    h.assert(reached, "reached Social -> Church");
    h.assert(!(await h.exists("[data-church-directory-search]")), "no directory search before 067");
    h.assert(await h.exists({ css: ".friends-invite-link-button", text: "Register a Church" }), "Register a Church still there");
  }

  // ===========================================================================================
  h.section("AFTER 067: search");
  install();
  await h.reload(); await h.sleep(1500);
  if (signedOut) {
    // Guests (no session) have no Profile / Social area since guest access (2026-12-04): the Profile tab asks
    // for an account (App.tsx openMyProfile). So the directory is not reachable for them in the app, and must
    // not be called or written to. The anon-readable SQL is proven in the rehearsal and on production.
    if (narrow) { await h.click('[data-tour="tab-social"]'); await h.sleep(1200); }
    else { await h.click('[aria-label^="Menu"]'); await h.sleep(300); if (await h.exists('.panel-menu-link[data-menu="profile"]')) await h.click('.panel-menu-link[data-menu="profile"]'); await h.sleep(1200); }
    const prompt = await h.evaluate(() => document.body.innerText);
    h.assert(/free account|Create a free account|Sign in/i.test(prompt), "guest: Profile asks for a free account");
    h.assert(!(await h.exists("[data-church-directory-search]")), "guest: no church directory drawn");
    const dir = calls.filter((c) => c.name !== "list_my_churches");
    h.assert(dir.length === 0, `guest: no directory rpc or join/opt-in write (${dir.map((c) => c.name).join(",") || "none"})`);
    await shot("guest-prompt");
    return;
  }
  const reached = await openChurch();
  h.assert(reached, `reached Church screen as ${h.persona}`);
  h.assert(await h.exists("[data-church-directory-search]"), "Find your church search box is drawn");
  const order = await h.evaluate(() => {
    const s = document.querySelector("[data-church-directory-search]");
    const reg = [...document.querySelectorAll(".friends-invite-link-button")].find((b) => /Register a Church/.test(b.textContent));
    return { hasReg: !!reg, searchFirst: !!(s && reg && s.compareDocumentPosition(reg) & Node.DOCUMENT_POSITION_FOLLOWING) };
  });
  if (signedOut) h.assert(!order.hasReg, "signed out: no Register a Church");
  else h.assert(order.searchFirst, "search comes before Register a Church");
  await shot("1-empty");
  await h.type("#church-dir-search-input", "houston");
  await h.sleep(1500);
  const rows = await h.count(".church-dir-results li");
  h.assert(rows === 3, `3 results for 'houston' (${rows})`);
  h.assert(called("church_directory_search").some((c) => c.args.query === "houston"), "search rpc called with the typed text");
  h.assert(called("church_directory_search").every((c) => String(c.args.query).length >= 2), "never searched with under 2 letters");
  const sub = await h.text(".church-dir-results li .church-dir-sub");
  h.assert(/Houston, TX · Nondenominational/.test(sub ?? ""), `result line: ${sub}`);
  await h.sleep(800);
  const tones = await h.evaluate(() => [...document.querySelectorAll(".church-dir-results li")].map((li) => ({
    slug: li.dataset.churchSlug, tone: li.querySelector("[data-logo-tone]")?.dataset.logoTone,
    loaded: !!li.querySelector("img") && li.querySelector("img").naturalWidth > 0 })));
  console.log("  logo tones:", JSON.stringify(tones));
  h.assert(tones.every((t) => t.loaded), "all three logos loaded from /church-logos (webp, svg, png)");
  h.assert(tones.find((t) => t.slug === "lakewood-church-houston-tx")?.tone === "dark", "Lakewood (white logo) on the dark tile");
  h.assert(!(await sideways()), "nothing sideways with results");
  await shot("2-results");

  // ===========================================================================================
  h.section("the church's page");
  await h.click({ css: ".church-dir-results li", text: "Lakewood Church" }); await h.sleep(1500);
  h.assert(await h.exists('[data-church-listing="lakewood-church-houston-tx"]'), "Lakewood page open");
  const page = await h.evaluate(() => {
    const root = document.querySelector("[data-church-listing]");
    const a = (sel) => [...root.querySelectorAll(sel)].map((x) => x.getAttribute("href"));
    return { text: root.innerText, tel: a('a[href^="tel:"]')[0], web: a('a[target="_blank"]')[0], mail: a('a[href^="mailto:"]')[0],
      tone: root.querySelector("[data-logo-tone]")?.dataset.logoTone, join: [...root.querySelectorAll("button")].map((b) => b.textContent.trim()) };
  });
  h.assert(/Joel Osteen/.test(page.text) && /Lead pastor/i.test(page.text), "lead pastor shown");
  h.assert(/3700 Southwest Fwy/.test(page.text), "address shown");
  h.assert(page.tel === "tel:7136354000", `tap-to-call link: ${page.tel}`);
  h.assert(page.web === "https://www.lakewoodchurch.com/", `website link: ${page.web}`);
  h.assert(/^mailto:admin@capstonebible\.com\?subject=/.test(page.mail ?? "") && /Is this your church\? Claim or correct this listing/.test(page.text), "claim/correct mailto");
  h.assert(/Capstone members who attend/.test(page.text), "members heading");
  h.assert(!(await sideways()), "page: nothing sideways");
  await shot("3-page");

  if (signedOut) {
    h.assert(!page.join.some((b) => /Join this church/.test(b)), "signed out: no Join button");
    h.assert(await h.exists("[data-church-listing] .guest-prompt-card, [data-church-listing] [class*=guest]"), "signed out: free-account card");
    h.assert(called("church_directory_members").length === 0, "signed out: member names rpc never called");
    h.assert(called("set_church_member_listing").length === 0 && called("ask_to_join_church").length === 0, "signed out: no writes");
  } else {
    h.section("join, then opt in");
    h.assert(page.join.includes("Join this church"), "Join this church button");
    await h.click({ css: "[data-church-listing] button", text: "Join this church" }); await h.sleep(1500);
    const j = called("ask_to_join_church");
    h.assert(j.length === 1 && j[0].args.p_pick_key === "pick-lakewood-church-houston-tx".padEnd(32, "0"), "joined with the opaque pick_key, one call");
    h.assert(/You're a member/.test(await h.text("[data-church-listing]")), "page says You're a member");
    const box = await h.evaluate(() => document.querySelector(".church-dir-listed-toggle input")?.checked);
    h.assert(box === false, "opt-in switch present and OFF by default");
    await shot("4-joined");
    await h.click(".church-dir-listed-toggle input"); await h.sleep(1200);
    h.assert(called("set_church_member_listing").some((c) => c.args.p_on === true), "set_church_member_listing(true) sent");
    const listText = await h.text(".church-dir-member-list");
    h.assert(/Harness Member/.test(listText ?? "") && /you/i.test(listText ?? ""), `member list shows me: ${listText}`);
    h.assert(!(await sideways()), "after opt-in: nothing sideways");
    await shot("5-listed");

    h.section("My Profile carries the switch");
    if (narrow) { await h.click('[data-tour="tab-social"]'); await h.sleep(1200); }
    await h.reload(); await h.sleep(1500);
    if (narrow) { await h.click('[data-tour="tab-social"]'); await h.sleep(1500); }
    else { await h.click('[aria-label^="Menu"]'); await h.sleep(300); await h.click('.panel-menu-link[data-menu="profile"]'); await h.sleep(1500); }
    h.assert(await h.exists("[data-church-listing-setting]"), "My Profile: 'Show me in my church's member list' switch");
    const pchecked = await h.evaluate(() => document.querySelector("[data-church-listing-setting] input")?.checked);
    h.assert(pchecked === true, "My Profile switch reflects ON");
    await shot("6-profile-setting");
  }
}
