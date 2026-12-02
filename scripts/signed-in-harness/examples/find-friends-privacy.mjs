/**
 * Find friends by email / phone, invites, the friend-request banner, and three-level profile privacy
 * (sql/060), as `member`, at whatever viewport is given (run at 375x667 and 1280x800).
 *   node scripts/signed-in-harness/run.mjs --persona member --viewport 375x667 --script scripts/signed-in-harness/examples/find-friends-privacy.mjs
 *
 * BEFORE sql/060 (every new rpc answers 404 PGRST202):
 *   - My Profile never draws the stored phone number; it says "Phone added" and offers Remove only.
 *   - No visibility chips; the old globe toggles in the editor.
 *   - Friends: an email search uses the old exact-match rpc and, once confirmed, sends a request; "No one found" offers
 *     Text / Email invites pre-filled with the invite link; a half-typed address sends nothing.
 * AFTER sql/060 (stateful fakes of the new rpcs):
 *   - a chip beside each field; its menu offers Public / Friends / Only me; a pick is sent at once and
 *     the chip changes; a refused save rolls back; every edit row is one line at this width.
 *   - phone: "Phone added ✓ · used only so friends can find you", the Only me wording, Replace and
 *     Remove; a saved number is cleared from the page; choosing Friends asks for the number again.
 *   - Default visibility + Set all.
 *   - header "Search people": an email waits for Enter, then finds the person by find_people_by_contact.
 *   - a pending incoming request shows a banner on any screen; X hides it across a reload; Accept
 *     answers the request.
 *
 * Cannot prove: the SQL (hashing, encryption, masking, rate limit, RLS). That is
 * scripts/sql-rehearsal/060_contact_lookup_and_field_privacy.mjs. Realtime is not available here, so
 * the banner is shown from its on-open load, not from a live insert.
 */
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const FAY = id(51), PAT = id(52), QUINN = id(53);
const T0 = "2026-10-01T00:00:00Z";
const RAW = "3609471220";
const missing = () => { throw { status: 404, code: "PGRST202", message: "Could not find the function" }; };
const NEW_RPCS = ["my_phone_status", "find_people_by_contact", "set_my_phone", "set_my_phone_level", "clear_my_phone",
  "set_profile_field_visibility", "set_all_profile_field_visibility"];

export default async function (h) {
  const me = h.backend.persona.id;
  const vw = await h.evaluate(() => window.innerWidth);
  const narrow = vw < 768;
  const calls = [];
  const rec = (name, fn) => (args) => { calls.push({ name, args }); return fn(args); };
  const called = (name) => calls.filter((c) => c.name === name);
  const html = () => h.evaluate(() => document.documentElement.outerHTML);
  const body = () => h.evaluate(() => document.body.innerText);

  const profileRow = (extra) => ({
    id: me, email: "member@harness.invalid", display_name: "Harness Member", avatar_url: null, created_at: T0,
    church: "Grace Chapel", church_website: null, favorite_verse: null, bio: "Hello there", location: "Boise", hobbies: "Hiking",
    chapter_read_reset: "never", discoverable_by_name: true, profile_visibility: { location: true, phone: true }, ...extra,
  });
  const cards = ({ p_ids }) => p_ids.map((x) => ({
    [FAY]: { id: FAY, display_name: "Fay Friend", avatar_url: null },
    [PAT]: { id: PAT, display_name: "Pat Pending", avatar_url: null },
    [QUINN]: { id: QUINN, display_name: "Quinn Query", avatar_url: null },
  }[x])).filter(Boolean).map((c) => ({ email: null, profile_visibility: null, ...c }));
  h.backend.setRpc("get_profile_cards", cards);

  const openProfile = async () => {
    if (narrow) await h.click('[data-tour="tab-social"]');
    else await h.evaluate(() => [...document.querySelectorAll("button")].find((b) => /My Profile/.test(b.textContent) && b.offsetParent)?.click());
    await h.sleep(1200);
    if (!(await h.exists(".myprofile-mode"))) {
      await h.click('[aria-label="Settings and account"]'); await h.sleep(400);
      await h.click(".auth-identity-link"); await h.sleep(1200); /* the account menu's identity row opens My Profile */
    }
    if (await h.exists({ css: ".profile-view-toggle", text: "Show About Me" })) {
      await h.click({ css: ".profile-view-toggle", text: "Show About Me" }); await h.sleep(400);
    }
  };
  const openFriends = async () => {
    await openProfile();
    await h.click({ css: ".myprofile-mode .myprofile-social-links button", text: "Friends" }); await h.sleep(1200);
  };
  const search = async (q) => {
    await h.type(".friends-add-form input", q);
    await h.click(".friends-add-form button[type=submit]"); await h.sleep(900);
  };

  // =====================================================================================================
  h.section("BEFORE sql/060: no number is drawn, no chips");
  for (const name of NEW_RPCS) h.backend.setRpc(name, missing);
  h.backend.setTable("profiles", [profileRow({ phone: RAW })]);
  h.backend.setRpc("find_user_id_by_email", ({ lookup_email }) => (lookup_email === "fay@harness.invalid" ? FAY : null));
  h.backend.setRpc("find_user_by_contact", () => null);
  await h.reload(); await h.sleep(1500);
  await openProfile();
  h.assert(!(await html()).includes(RAW), "the stored number appears nowhere in the page");
  h.assert(/Phone number added/.test(await body()), "My Profile says Phone number added");
  h.assert(await h.exists({ css: ".phone-setting button", text: "Delete phone number" }), "...with Delete phone number");
  h.assert(!(await h.exists({ css: ".phone-setting button", text: "Change phone number" })), "...and no Change phone number (no scrambled store yet)");
  h.assert(!(await h.exists(".visibility-chip")), "no visibility chips before sql/060");
  const selStar = h.requests.filter((r) => r.method === "GET" && r.path.startsWith("/rest/v1/profiles") && /select=\*(&|$)/.test(r.path) && r.path.includes(`id=eq.${me}`));
  h.assert(selStar.length === 0, `own profile is never read with select=* (${selStar.length})`);
  await h.click({ css: ".myprofile-edit-btn" }); await h.sleep(500);
  h.assert(!(await h.exists('.auth-settings-section input[type="tel"]')), "the editor has no raw phone input");
  h.assert(await h.exists(".profile-field-visibility-toggle"), "the editor keeps the old globe toggles");
  await h.click({ css: ".profile-edit-actions button", text: "Cancel" }); await h.sleep(300);

  h.section("BEFORE sql/060: Friends search by email, not found, invites");
  await openFriends();
  await search("fay@harness.invalid");
  // Since launch fix lane A (2026-12-01) a match is shown first and sent only after Add friend and
  // Send request: see examples/social-launch-fixes.mjs.
  h.assert(h.writes.filter((w) => w.table === "friend_requests" && w.op === "insert").length === 0, "an exact email match sends nothing by itself");
  await h.click({ css: ".friends-search-result-add", text: "Add friend" }); await h.sleep(200);
  await h.click({ css: ".friends-search-result-add", text: "Send request" }); await h.sleep(800);
  const fr = h.writes.filter((w) => w.table === "friend_requests" && w.op === "insert");
  h.assert(fr.length === 1 && fr[0].rows[0].receiver_id === FAY && fr[0].rows[0].status === "pending", "Add friend, then Send request, sends one pending request");
  h.assert(/Friend request sent/.test(await body()), "and says so");
  await search("nobody@harness.invalid");
  h.assert(/No one found/.test(await body()), "an unknown email: No one found");
  const mail = await h.evaluate(() => document.querySelector(".invite-actions a[href^='mailto:']")?.getAttribute("href") ?? null);
  h.assert(!!mail && mail.startsWith("mailto:nobody%40harness.invalid?") && mail.includes(encodeURIComponent(`?invite=${me}`)), `mailto invite pre-filled with the invite link (${mail?.slice(0, 60)})`);
  h.assert(!(await h.exists(".invite-actions a[href^='sms:']")), "no Text option for an email address");
  await search("(208) 555-0100");
  const sms = await h.evaluate(() => document.querySelector(".invite-actions a[href^='sms:']")?.getAttribute("href") ?? null);
  h.assert(!!sms && sms.startsWith("sms:2085550100?&body=") && sms.includes(encodeURIComponent(`?invite=${me}`)), `sms invite to that number, pre-filled (${sms?.slice(0, 40)})`);
  const before = h.requests.length;
  await search("fay@harness");
  h.assert(/whole email address/.test(await body()), "a half-typed email asks for the whole address");
  h.assert(!h.requests.slice(before).some((r) => r.path.includes("/rpc/find_")), "...and sends no lookup");

  // =====================================================================================================
  h.section("AFTER sql/060: chips, inline saves, rollback");
  let phone = { has_phone: true, level: "only_me" };
  let fv = { location: "public", hobbies: "only_me" };
  h.backend.setTable("profiles", [profileRow({ phone: null, field_visibility: fv })]);
  h.backend.setRpc("my_phone_status", rec("my_phone_status", () => [phone]));
  h.backend.setRpc("set_my_phone", rec("set_my_phone", ({ p_level }) => { phone = { has_phone: true, level: p_level }; return null; }));
  h.backend.setRpc("set_my_phone_level", rec("set_my_phone_level", ({ p_level }) => { phone = { ...phone, level: p_level }; return null; }));
  h.backend.setRpc("clear_my_phone", rec("clear_my_phone", () => { phone = { has_phone: false, level: "only_me" }; return null; }));
  h.backend.setRpc("set_profile_field_visibility", rec("set_profile_field_visibility", ({ p_key, p_level }) => (fv = { ...fv, [p_key]: p_level })));
  h.backend.setRpc("set_all_profile_field_visibility", rec("set_all_profile_field_visibility", ({ p_level }) => (fv = { _default: p_level, location: p_level, church: p_level, bio: p_level, hobbies: p_level })));
  h.backend.setRpc("find_people_by_contact", rec("find_people_by_contact", ({ p_query }) => (p_query.toLowerCase() === "fay@harness.invalid" ? [{ id: FAY, display_name: "Fay Friend", avatar_url: null }] : [])));
  await h.reload(); await h.sleep(1500);
  await openProfile();
  const chips = await h.count(".myprofile-mode .visibility-chip");
  h.assert(chips >= 4, `chips beside the fields (${chips})`);
  const locChip = await h.evaluate(() => {
    const row = [...document.querySelectorAll(".profile-view-field")].find((p) => /Where I live/.test(p.textContent));
    return row?.querySelector(".visibility-chip")?.className ?? null;
  });
  h.assert(/visibility-chip-public/.test(locChip ?? ""), `Where I live shows Public (${locChip})`);
  await h.evaluate(() => [...document.querySelectorAll(".profile-view-field")].find((p) => /Where I live/.test(p.textContent)).querySelector(".visibility-chip").click());
  await h.sleep(300);
  const opts = await h.evaluate(() => [...document.querySelectorAll(".visibility-menu-label")].map((e) => e.textContent));
  h.assert(JSON.stringify(opts) === JSON.stringify(["Public", "Friends", "Only me"]), `menu offers ${opts.join(" / ")}`);
  const menuRect = await h.rect(".visibility-menu");
  const menuLeft = menuRect ? menuRect.x ?? menuRect.left : NaN;
  h.assert(menuLeft >= 0 && menuLeft + menuRect.width <= vw, `menu stays on screen (${Math.round(menuLeft)}..${Math.round(menuLeft + menuRect?.width)})`);
  await h.click({ css: ".visibility-menu-item", text: "Friends" }); await h.sleep(600);
  const sent = called("set_profile_field_visibility").at(-1)?.args;
  h.assert(sent?.p_key === "location" && sent?.p_level === "friends", `the pick is saved at once (${JSON.stringify(sent)})`);
  const locAfter = await h.evaluate(() => [...document.querySelectorAll(".profile-view-field")].find((p) => /Where I live/.test(p.textContent))?.querySelector(".visibility-chip")?.className);
  h.assert(/visibility-chip-friends/.test(locAfter ?? ""), "the chip now shows Friends");

  h.backend.setRpc("set_profile_field_visibility", () => { throw { status: 400, code: "P0001", message: "nope" }; });
  await h.evaluate(() => [...document.querySelectorAll(".profile-view-field")].find((p) => /Church/.test(p.textContent)).querySelector(".visibility-chip").click());
  await h.sleep(200);
  await h.click({ css: ".visibility-menu-item", text: "Public" }); await h.sleep(800);
  const churchAfter = await h.evaluate(() => [...document.querySelectorAll(".profile-view-field")].find((p) => /Church/.test(p.textContent))?.querySelector(".visibility-chip")?.className);
  h.assert(/visibility-chip-friends/.test(churchAfter ?? ""), `a refused save rolls back to Friends (${churchAfter})`);
  h.assert(/Couldn't change who can see that/.test(await body()), "...and says so");
  h.backend.setRpc("set_profile_field_visibility", rec("set_profile_field_visibility", ({ p_key, p_level }) => (fv = { ...fv, [p_key]: p_level })));

  h.section("AFTER sql/060: phone is opt-in, scrambled wording, never shown back");
  const txt = await body();
  h.assert(/Phone number added/.test(txt) && /used only so friends can find you/.test(txt), "Phone number added ✓ · used only so friends can find you");
  h.assert(txt.includes("Never shown to anyone, not even our team. Stored scrambled and used only so friends can find you."), "Only me wording");
  await h.click({ css: ".phone-setting-btn", text: "Change phone number" }); await h.sleep(300);
  h.assert((await h.evaluate(() => document.querySelector(".phone-setting input[type=tel]")?.value)) === "", "Change phone number opens an EMPTY field");
  await h.type(".phone-setting input[type=tel]", "(360) 947-1220");
  await h.click({ css: ".phone-setting button[type=submit]" }); await h.sleep(800);
  h.assert(called("set_my_phone").at(-1)?.args?.p_phone === "(360) 947-1220", "the number is sent to set_my_phone once");
  h.assert(!(await h.exists(".phone-setting input[type=tel]")), "the field closes");
  const page = await html();
  h.assert(!page.includes("947-1220") && !page.includes(RAW), "the number is gone from the page");
  await h.click(".phone-setting .visibility-chip"); await h.sleep(200);
  const phoneOpts = await h.evaluate(() => [...document.querySelectorAll(".visibility-menu-label")].map((e) => e.textContent));
  h.assert(JSON.stringify(phoneOpts) === JSON.stringify(["Friends", "Only me"]), `phone offers ${phoneOpts.join(" / ")} (no Public)`);
  await h.click({ css: ".visibility-menu-item", text: "Friends" }); await h.sleep(300);
  h.assert(await h.exists(".phone-setting input[type=tel]"), "Friends asks for the number again");
  h.assert((await body()).includes("Shown only to your friends."), "Friends wording");
  await h.click({ css: ".phone-setting-btn", text: "Cancel" }); await h.sleep(200);
  await h.click({ css: ".phone-setting-btn", text: "Delete phone number" }); await h.sleep(300);
  await h.click({ css: ".phone-setting-confirm .phone-setting-btn-danger", text: "Delete" }); await h.sleep(600);
  h.assert(called("clear_my_phone").length === 1, "Delete phone number clears it on the server");
  h.assert(await h.exists({ css: ".phone-setting-add", text: "Add a phone number so friends can find me (optional)" }), "then offers the opt-in again");

  h.section("AFTER sql/060: editor, default visibility, one line per row");
  await h.click({ css: ".myprofile-edit-btn" }); await h.sleep(500);
  h.assert(await h.exists(".visibility-default-row"), "Default visibility control at the top of the editor");
  const tall = await h.evaluate(() => {
    const out = [];
    for (const row of document.querySelectorAll(".profile-edit-field-row, .visibility-default-row")) {
      if (row.querySelector("textarea") || !row.offsetParent) continue;
      const r = row.getBoundingClientRect();
      if (r.height > 48) out.push(`${row.textContent.trim().slice(0, 20) || row.querySelector("input")?.placeholder}: ${Math.round(r.height)}px`);
    }
    return out;
  });
  h.assert(tall.length === 0, `every input row is one line (${tall.join(", ") || "all <= 48px"})`);
  const overflow = await h.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  h.assert(overflow <= 0, `nothing sideways (${overflow}px)`);
  await h.evaluate(() => document.querySelector(".visibility-default-row .visibility-chip").click()); await h.sleep(200);
  await h.click({ css: ".visibility-menu-item", text: "Friends" }); await h.sleep(500);
  await h.click({ css: ".visibility-default-setall" }); await h.sleep(600);
  h.assert(called("set_all_profile_field_visibility").at(-1)?.args?.p_level === "friends", "Set all applies the default to every field");
  await h.screenshot(`find-friends-editor-${vw}.png`);
  await h.click({ css: ".profile-edit-actions button", text: "Cancel" }); await h.sleep(300);

  h.section("AFTER sql/060: header Search people by email waits for Enter");
  if (await h.exists('input[aria-label="Search people by name, email or phone"]')) {
    const n0 = called("find_people_by_contact").length;
    await h.type('input[aria-label="Search people by name, email or phone"]', "fay@harness.invalid"); await h.sleep(700);
    h.assert(called("find_people_by_contact").length === n0, "typing an address sends nothing");
    await h.evaluate(() => document.querySelector('input[aria-label="Search people by name, email or phone"]').dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    await h.sleep(800);
    h.assert(called("find_people_by_contact").length === n0 + 1, "Enter runs one lookup");
    h.assert(/Fay Friend/.test(await h.text(".search-results")), "and shows the person's name");
  } else h.assert(false, "header people search is present on My Profile");

  // =====================================================================================================
  h.section("Friend request banner");
  h.backend.setTable("friend_requests", [
    { id: id(951), sender_id: PAT, receiver_id: me, status: "pending", created_at: T0, responded_at: null },
  ]);
  await h.goto("/"); await h.sleep(1800);
  h.assert(/Pat Pending sent you a friend request/.test(await h.text(".friend-request-banner")), "a pending request shows the banner on the opening screen");
  h.assert(await h.exists({ css: ".friend-request-banner button", text: "Accept" }) && await h.exists({ css: ".friend-request-banner button", text: "Decline" }), "with Accept and Decline");
  const bannerRect = await h.rect(".friend-request-banner");
  const bl = bannerRect.x ?? bannerRect.left;
  h.assert(bl >= 0 && bl + bannerRect.width <= vw, "fits the screen");
  await h.click(".friend-request-banner-close"); await h.sleep(300);
  h.assert(!(await h.exists(".friend-request-banner")), "X hides it");
  h.assert(h.writes.filter((w) => w.table === "friend_requests" && w.op === "update").length === 0, "...without answering the request");
  await h.reload(); await h.sleep(1800);
  h.assert(!(await h.exists(".friend-request-banner")), "and it stays hidden after a reload");
  h.backend.setTable("friend_requests", [
    { id: id(951), sender_id: PAT, receiver_id: me, status: "pending", created_at: T0, responded_at: null },
    { id: id(952), sender_id: QUINN, receiver_id: me, status: "pending", created_at: "2026-10-02T00:00:00Z", responded_at: null },
  ]);
  await h.reload(); await h.sleep(1800);
  h.assert(/Quinn Query/.test(await h.text(".friend-request-banner")), "a new request brings it back");
  await h.click({ css: ".friend-request-banner button", text: "Accept" }); await h.sleep(800);
  const upd = h.writes.filter((w) => w.table === "friend_requests" && w.op === "update").at(-1);
  h.assert(upd?.rows?.[0]?.id === id(952) && upd.rows[0].status === "accepted", "Accept answers that request");
  h.assert(!(await h.exists(".friend-request-banner")), "and the banner goes (Pat's stays dismissed)");
  await openFriends();
  h.assert(/Pat Pending/.test(await body()), "the dismissed request is still under Requests in Friends");
}
