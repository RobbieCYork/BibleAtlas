/**
 * Find friends by church (sql/065), as `member`, at whatever viewport is given (run at 390x844 and 1440x900).
 *   node scripts/signed-in-harness/run.mjs --persona member --viewport 390x844 --script scripts/signed-in-harness/examples/church-friends.mjs
 *
 * BEFORE sql/065 (every new rpc answers 404 PGRST202): nothing church-friends-shaped on My Profile or in Friends,
 *   and Friends still works (search box, invite link).
 * AFTER sql/065, in no church yet: the church typed at sign-up pre-fills the church search and is searched once;
 *   a result offers "Ask to join", which sends the opaque pick_key (never a church id) and shows "Requested";
 *   "Register your church" opens Social → Church.
 * AFTER sql/065, a member with the switch OFF (the default): the switch and its honest note; no people listed and
 *   list_church_people_to_befriend is never called. Turning it on calls set_church_friend_finding(church, true) and
 *   lists the people who opted in; "Add friend" inserts one pending friend_request; "Requested" / "Asked you" for
 *   pending ones. On My Profile the same switch sits under the church line.
 *
 * Cannot prove: the SQL (reciprocity, blocks, cascade, rate limit, no anon). That is
 * automation/manager/apply-065/rehearse-065.mjs (58 checks in PGlite).
 */
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const CHURCH = id(901), RUTH = id(61), BOAZ = id(62), NAOMI = id(63);
const T0 = "2026-10-01T00:00:00Z";
const missing = () => { throw { status: 404, code: "PGRST202", message: "Could not find the function" }; };
const NEW_RPCS = ["my_church_friend_finding", "set_church_friend_finding", "list_church_people_to_befriend", "search_churches", "ask_to_join_church"];
const SHOT = (name) => `church-search-${name}.png`;

export default async function (h) {
  const me = h.backend.persona.id;
  const vw = await h.evaluate(() => window.innerWidth);
  const narrow = vw < 768;
  const calls = [];
  const rec = (name, fn) => (args) => { calls.push({ name, args }); return fn(args); };
  const called = (name) => calls.filter((c) => c.name === name);
  const body = () => h.evaluate(() => document.body.innerText);

  h.backend.setTable("profiles", [
    { id: me, email: "member@harness.invalid", display_name: "Harness Member", avatar_url: null, created_at: T0, church: "Grace Chapel", church_website: null, discoverable_by_name: true },
  ]);
  h.backend.setTable("friend_requests", []);
  h.backend.setRpc("list_my_churches", () => []);

  const openProfile = async () => {
    if (narrow) { await h.click('[data-tour="tab-social"]'); await h.sleep(1200); }
    if (!(await h.exists(".myprofile-mode"))) {
      await h.click('[aria-label^="Menu"]'); await h.sleep(300);
      await h.click('.panel-menu-link[data-menu="profile"]'); await h.sleep(1200);
    }
  };
  const openFriends = async () => {
    await openProfile();
    await h.click({ css: ".myprofile-mode .myprofile-social-links button", text: "Friends" }); await h.sleep(1400);
  };
  const fits = async (sel) => h.evaluate((s) => {
    const el = document.querySelector(s);
    if (!el) return { found: false };
    const r = el.getBoundingClientRect();
    return { found: true, l: r.left, r: r.right, iw: innerWidth, sideways: document.documentElement.scrollWidth > innerWidth + 1,
      inner: [...el.querySelectorAll("*")].every((c) => { const b = c.getBoundingClientRect(); return b.width === 0 || (b.left >= r.left - 1 && b.right <= r.right + 1); }) };
  }, sel);

  // =====================================================================================================
  h.section("BEFORE sql/065: nothing drawn, Friends unchanged");
  for (const n of NEW_RPCS) h.backend.setRpc(n, missing);
  await h.reload(); await h.sleep(1500);
  await openProfile();
  h.assert(!(await h.exists("[data-church-friends]")), "My Profile: no church-friends block before 065");
  await openFriends();
  h.assert(!(await h.exists("[data-church-friends]")), "Friends: no 'People from my church' before 065");
  h.assert(await h.exists(".friends-add-form input"), "Friends: the people search is still there");
  h.assert(await h.exists({ css: ".friends-invite-link-button", text: "Copy invite link" }), "Friends: Copy invite link still there");
  await h.screenshot(SHOT(`before-065-${vw}`));

  // =====================================================================================================
  h.section("AFTER sql/065, in no church: the sign-up church pre-fills the search; Ask to join");
  const results = [
    { pick_key: "a".repeat(32), church_id: null, name: "Grace Chapel", city: "Boise", region: "ID", denomination: "Baptist", verified: false, my_status: "none" },
    { pick_key: "b".repeat(32), church_id: null, name: "Grace Chapel North", city: "Eagle", region: "ID", denomination: null, verified: false, my_status: "none" },
  ];
  h.backend.setRpc("my_church_friend_finding", rec("my_church_friend_finding", () => []));
  h.backend.setRpc("search_churches", rec("search_churches", () => results));
  h.backend.setRpc("ask_to_join_church", rec("ask_to_join_church", () => ({ church_name: "Grace Chapel", joined: false, already: false })));
  h.backend.setRpc("list_church_people_to_befriend", rec("list_church_people_to_befriend", () => []));
  h.backend.setRpc("set_church_friend_finding", rec("set_church_friend_finding", ({ p_on }) => p_on));
  await h.reload(); await h.sleep(1500);
  await openFriends();
  h.assert(await h.evaluate(() => document.querySelector("[data-church-friends=friends] h4")?.textContent === "People from my church"), "Friends: 'People from my church' heading");
  h.assert(called("search_churches").some((c) => c.args.query === "Grace Chapel"), "the sign-up church 'Grace Chapel' was searched once");
  const q = await h.evaluate(() => document.querySelector("[data-church-friends] input[type=search]")?.value);
  h.assert(q === "Grace Chapel", `search box pre-filled: ${q}`);
  h.assert((await h.count("[data-church-friends] .church-friends-results li")) === 2, "two results listed");
  h.assert(await h.exists({ css: "[data-church-friends] button", text: "Register your church" }), "'Register your church' offered");
  h.assert(called("list_church_people_to_befriend").length === 0, "no people requested while in no church");
  let f = await fits("[data-church-friends]");
  h.assert(f.found && !f.sideways && f.inner, `picker fits at ${vw}px (no sideways scroll, nothing outside the block)`);
  await h.screenshot(SHOT(`picker-${vw}`));
  await h.click({ css: "[data-church-friends] .church-friends-results li:first-child button", text: "Ask to join" }); await h.sleep(700);
  const ask = called("ask_to_join_church");
  h.assert(ask.length === 1 && ask[0].args.p_pick_key === "a".repeat(32) && !("p_church_id" in ask[0].args), "Ask to join sends the pick_key, not a church id");
  h.assert(await h.exists({ css: "[data-church-friends] .church-friends-results li:first-child .church-friends-state", text: "Requested" }), "row now says Requested");
  h.assert(/One of its admins will approve it/.test(await body()), "explains an admin approves it");
  await h.screenshot(SHOT(`asked-${vw}`));
  // three-letter minimum
  await h.type("[data-church-friends] input[type=search]", "Gr");
  const before = called("search_churches").length;
  await h.click({ css: "[data-church-friends] .church-friends-search button", text: "Search" }); await h.sleep(500);
  h.assert(called("search_churches").length === before && /at least 3 letters/.test(await body()), "a 2-letter church search sends nothing and says why");
  await h.click({ css: "[data-church-friends] button", text: "Register your church" }); await h.sleep(1000);
  h.assert(!(await h.exists("[data-church-friends=friends]")) && (/Register/.test(await body())), "Register your church opens the Church view");

  // =====================================================================================================
  h.section("AFTER sql/065, a member with the switch OFF");
  let findable = false;
  const people = [
    { church_id: CHURCH, church_name: "Grace Chapel", user_id: RUTH, display_name: "Ruth Reader", avatar_url: null, relation: "none" },
    { church_id: CHURCH, church_name: "Grace Chapel", user_id: BOAZ, display_name: "Boaz Bethlehem", avatar_url: null, relation: "sent" },
    { church_id: CHURCH, church_name: "Grace Chapel", user_id: NAOMI, display_name: "Naomi Moab", avatar_url: null, relation: "received" },
  ];
  h.backend.setRpc("my_church_friend_finding", rec("my_church_friend_finding", () => [{ church_id: CHURCH, name: "Grace Chapel", city: "Boise", region: "ID", findable }]));
  h.backend.setRpc("set_church_friend_finding", rec("set_church_friend_finding", ({ p_church_id, p_on }) => { if (p_church_id === CHURCH) findable = p_on; return p_on; }));
  h.backend.setRpc("list_church_people_to_befriend", rec("list_church_people_to_befriend", () => (findable ? people : [])));
  const nSearch = called("search_churches").length;
  calls.length = 0;
  await h.reload(); await h.sleep(1500);
  await openFriends();
  const sw = "[data-church-friends=friends] .church-friends-toggle input";
  h.assert(await h.exists(sw), "Friends: the switch is there");
  h.assert(!(await h.evaluate((s) => document.querySelector(s)?.checked, sw)), "...OFF by default");
  h.assert(/Let people from my church find me/.test(await body()), "...labelled 'Let people from my church find me'");
  h.assert(/Only members of your church on Capstone Bible who turned it on too can see you/.test(await body()), "...with the honest note");
  h.assert(/Turn it on to see who from your church is here/.test(await body()), "...and says what turning it on does");
  h.assert(called("list_church_people_to_befriend").length === 0, "switch OFF: the people list is never requested");
  h.assert(called("search_churches").length === 0 && nSearch > 0, "a member is not shown the church search");
  await h.screenshot(SHOT(`off-${vw}`));

  h.section("turning it on lists people; Add friend sends one request");
  await h.click(sw); await h.sleep(1200);
  const set = called("set_church_friend_finding");
  h.assert(set.length === 1 && set[0].args.p_church_id === CHURCH && set[0].args.p_on === true, "set_church_friend_finding(church, true) sent");
  h.assert(await h.evaluate((s) => document.querySelector(s)?.checked, sw), "switch now ON");
  h.assert((await h.count("[data-church-friends] .church-friends-people li")) === 3, "three people listed");
  h.assert(await h.exists({ css: "[data-church-friends] .church-friends-people li", text: "Boaz Bethlehem" }) &&
    await h.exists({ css: "[data-church-friends] .church-friends-people .church-friends-state", text: "Requested" }), "pending sent request shows Requested");
  h.assert(await h.exists({ css: "[data-church-friends] .church-friends-people .church-friends-state", text: "Asked you" }), "pending received request shows Asked you");
  f = await fits("[data-church-friends]");
  h.assert(f.found && !f.sideways && f.inner, `people list fits at ${vw}px`);
  await h.screenshot(SHOT(`on-${vw}`));
  const w0 = h.writes.length;
  await h.click({ css: "[data-church-friends] .church-friends-people li:first-child button", text: "Add friend" }); await h.sleep(400);
  h.assert(h.writes.slice(w0).filter((w) => w.table === "friend_requests").length === 0, "one tap on Add friend sends nothing");
  h.assert(await h.exists({ css: "[data-church-friends] .church-friends-confirm", text: "Send a friend request to Ruth" }), "it asks 'Send a friend request to Ruth...?'");
  await h.click({ css: "[data-church-friends] .church-friends-confirm button", text: "Send request" }); await h.sleep(1000);
  const ins = h.writes.slice(w0).filter((w) => w.table === "friend_requests" && w.op === "insert");
  h.assert(ins.length === 1 && ins[0].rows[0].sender_id === me && ins[0].rows[0].receiver_id === RUTH && ins[0].rows[0].status === "pending", "one pending friend request me -> Ruth");
  h.assert(await h.exists({ css: "[data-church-friends] .church-friends-people li:first-child .church-friends-state", text: "Requested" }), "Ruth's row now says Requested");
  await h.screenshot(SHOT(`added-${vw}`));

  h.section("turning it off again hides the list");
  await h.click(sw); await h.sleep(1000);
  h.assert(called("set_church_friend_finding").at(-1)?.args.p_on === false, "set_church_friend_finding(church, false) sent");
  h.assert(!(await h.exists("[data-church-friends] .church-friends-people")), "people list gone");

  h.section("a refused save rolls back");
  h.backend.setRpc("set_church_friend_finding", () => { throw { status: 403, code: "42501", message: "not_a_member: you are not in this church" }; });
  await h.click(sw); await h.sleep(900);
  h.assert(!(await h.evaluate((s) => document.querySelector(s)?.checked, sw)), "switch rolled back to OFF");
  h.assert(/no longer a member of that church/.test(await body()), "and says why");
  h.backend.setRpc("set_church_friend_finding", rec("set_church_friend_finding", ({ p_on }) => { findable = p_on; return p_on; }));

  h.section("My Profile: the same switch under the church line");
  await h.goto("/"); await h.sleep(1500);
  await openProfile();
  h.assert(await h.exists("[data-church-friends=profile] .church-friends-toggle input"), "My Profile has the switch");
  h.assert(/Let people from my church find me \(Grace Chapel\)/.test(await body()), "...naming the church");
  const order = await h.evaluate(() => {
    const ch = [...document.querySelectorAll(".myprofile-mode .profile-view-field")].find((p) => /Church:/.test(p.textContent));
    const sw = document.querySelector("[data-church-friends=profile]");
    return !!ch && !!sw && !!(ch.compareDocumentPosition(sw) & Node.DOCUMENT_POSITION_FOLLOWING);
  });
  h.assert(order, "...placed after the Church line");
  f = await fits("[data-church-friends=profile]");
  h.assert(f.found && !f.sideways && f.inner, `profile block fits at ${vw}px`);
  await h.evaluate(() => document.querySelector("[data-church-friends=profile]")?.scrollIntoView({ block: "center", behavior: "instant" }));
  await h.sleep(300);
  await h.screenshot(SHOT(`profile-${vw}`));
}
