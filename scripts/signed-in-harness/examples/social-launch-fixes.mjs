/**
 * Launch fix lane A (2026-12-01): friends and social, as `member`, at the viewport given (run at
 * 390x844 and 1440x900). SKINS="default,kapow,linen,slate" (the default) sets which skins the
 * friend-request banner is measured in. SHOTS=<dir> saves screenshots there.
 *
 *   - Invite link: "?invite=<inviter>" sends ONE request FROM the new account TO the inviter (the old
 *     code inserted sender = inviter, which RLS refuses) and says so; a refusal says so too and the
 *     invite is not kept for a retry.
 *   - Friends > Search: a name with one match sends NOTHING until "Add friend" and "Send request".
 *   - Header search > a stranger's profile: Add friend, no Message, no reading progress, no "No posts
 *     yet", one line saying what friends can see; Add friend sends one request, then Cancel request.
 *   - A friend's profile: Message, Reading Progress, Remove friend asks first and deletes one row.
 *   - Friend-request banner: Accept text at 4.5:1 or better and a styled Decline in every skin; on a
 *     phone it sits below the header, not over it.
 *   - Delete note and post Remove ask first; Leave group asks first; "Friends" not "Public".
 *   - My Profile says friends can see reading progress.
 *
 * Cannot prove: RLS (the fake does not enforce it), Realtime, real unique-index errors.
 */
import { MENU_BUTTON } from "../lib/app.mjs";

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const FAY = id(61), PAT = id(62), QUINN = id(63), IVY = id(64);
const T0 = "2026-10-01T00:00:00Z";
const NAMES = { [FAY]: "Fay Friend", [PAT]: "Pat Pending", [QUINN]: "Quinn Query", [IVY]: "Ivy Inviter" };

function lum(c) {
  const m = c.match(/rgba?\(([^)]+)\)/);
  if (!m) return null;
  const [r, g, b] = m[1].split(",").slice(0, 3).map((x) => parseFloat(x) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const ratio = (a, b) => {
  const [l1, l2] = [lum(a), lum(b)];
  if (l1 == null || l2 == null) return 0;
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
};

export default async function (h) {
  const me = h.backend.persona.id;
  const vw = await h.evaluate(() => window.innerWidth);
  const narrow = vw < 768;
  const shotDir = process.env.SHOTS || null;
  const shot = async (name) => {
    if (!shotDir) return;
    const tag = (process.env.LOOK_SKIN || "default") === "default" ? "" : `-${process.env.LOOK_SKIN}`;
    const p = await h.screenshot(`fixA-${name}${tag}-${vw}.png`);
    const { copyFileSync } = await import("node:fs");
    copyFileSync(p, `${shotDir}/fixA-${name}${tag}-${vw}.png`);
  };
  const body = () => h.evaluate(() => document.body.innerText);
  const writes = (table, op) => h.writes.filter((w) => w.table === table && w.op === op);
  // LOOK_SKIN=<skin> runs every screen in that skin (the banner loop below still walks SKINS).
  const look = process.env.LOOK_SKIN || "default";
  const applyLook = () => h.evaluate((sk) => { sk === "default" ? localStorage.removeItem("app-skin") : localStorage.setItem("app-skin", sk); }, look);
  await applyLook();
  /** Text contrast of the first element matching `sel`, against the first opaque background behind it. */
  const contrastOf = async (sel) => {
    const m = await h.evaluate((q) => {
      const el = typeof q === "string" ? document.querySelector(q) : [...document.querySelectorAll(q.css)].find((e) => e.textContent.includes(q.text));
      if (!el) return null;
      let bg = "rgb(255, 255, 255)";
      for (let e = el; e; e = e.parentElement) {
        const c = getComputedStyle(e).backgroundColor;
        if (c && !/rgba\(0, 0, 0, 0\)|transparent/.test(c)) { bg = c; break; }
      }
      return { fg: getComputedStyle(el).color, bg };
    }, sel);
    return m ? { r: ratio(m.fg, m.bg), ...m } : null;
  };
  const assertContrast = async (sel, label) => {
    const c = await contrastOf(sel);
    h.assert(!!c && c.r >= 4.5, `${label}: ${c ? c.r.toFixed(2) : "missing"}:1 in ${look}${c ? ` (${c.fg} on ${c.bg})` : ""}`);
  };

  // get_profile_cards as sql/042 has it: a card for self, friends and pending either way; NONE for a
  // stranger. Reads the live friend_requests table so it follows the relationship.
  h.backend.setRpc("get_profile_cards", ({ p_ids }) => {
    const reqs = h.backend.tables.friend_requests ?? [];
    return p_ids
      .filter((x) => x === me || reqs.some((r) => (r.sender_id === x && r.receiver_id === me) || (r.receiver_id === x && r.sender_id === me)))
      .map((x) => ({ id: x, display_name: NAMES[x] ?? "Harness Member", avatar_url: null, email: null, profile_visibility: {}, church: x === FAY ? "Grace Chapel" : null, created_at: T0 }));
  });
  h.backend.setRpc("find_users_by_display_name", ({ query } = {}) => {
    const term = String(query ?? "").toLowerCase();
    return Object.entries(NAMES).filter(([, n]) => n.toLowerCase().includes(term)).map(([pid, n]) => ({ id: pid, display_name: n, avatar_url: null }));
  });

  const openProfile = async () => {
    if (narrow) await h.click('[data-tour="tab-social"]');
    else { await h.click('[aria-label="Settings and account"]'); await h.sleep(300); await h.click(".auth-identity-link"); }
    await h.sleep(1200);
  };
  const openFriends = async () => {
    await openProfile();
    await h.click({ css: ".myprofile-mode .myprofile-social-links button", text: "Friends" }); await h.sleep(1200);
  };

  // ===================================================================================================
  h.section("Invite link connects: request goes from the new account to the inviter");
  h.backend.setTable("friend_requests", []);
  const ins0 = writes("friend_requests", "insert").length;
  await h.goto(`/?invite=${IVY}`); await h.sleep(2500);
  const inv = writes("friend_requests", "insert").slice(ins0);
  h.assert(inv.length === 1, `one request written (${inv.length})`);
  h.assert(inv[0]?.rows?.[0]?.sender_id === me && inv[0]?.rows?.[0]?.receiver_id === IVY && inv[0]?.rows?.[0]?.status === "pending",
    `sender is the signed-in account, receiver the inviter (${JSON.stringify(inv[0]?.rows?.[0] ?? null)})`);
  const notice = (await h.exists(".friend-invite-notice")) ? await h.text(".friend-invite-notice") : "";
  h.assert(/We sent Ivy Inviter a friend request/.test(notice) && /once they accept/.test(notice), `says what happened, not "connected" (${notice})`);
  h.assert(!(await h.evaluate(() => localStorage.getItem("pending-invite-from"))), "the invite is used up");
  await shot("invite-notice");
  await h.reload(); await h.sleep(2000);
  h.assert(writes("friend_requests", "insert").length === ins0 + 1, "a reload does not send it again");

  h.section("Invite link refused (block / RLS): says so, does not pretend");
  h.backend.setTableError("friend_requests", { status: 403, code: "42501", message: "new row violates row-level security policy" });
  await h.goto(`/?invite=${QUINN}`); await h.sleep(2500);
  const refused = (await h.exists(".friend-invite-notice")) ? await h.text(".friend-invite-notice") : "";
  h.assert(/couldn't send a friend request/i.test(refused), `a refused invite says so (${refused})`);
  h.assert(!/friends/i.test(refused.replace(/friend request|in Friends/gi, "")), "and never claims a friendship");
  h.backend.setTableError("friend_requests", null);
  await h.evaluate(() => document.querySelector(".friend-invite-notice .friend-request-banner-close")?.click());

  // ===================================================================================================
  h.section("Friends > Search: nothing is sent until Add friend and Send request");
  h.backend.setTable("friend_requests", [
    { id: id(901), sender_id: me, receiver_id: FAY, status: "accepted", created_at: T0, responded_at: T0 },
  ]);
  await h.goto("/"); await h.sleep(1800);
  await openFriends();
  h.assert(/you'll get a\s+friend request from them/i.test(await body()), "invite hint no longer promises an automatic connection");
  const ins1 = writes("friend_requests", "insert").length;
  await h.type(".friends-add-form input", "Quinn");
  await h.click(".friends-add-form button[type=submit]"); await h.sleep(1000);
  h.assert(writes("friend_requests", "insert").length === ins1, "a single match sends nothing");
  h.assert(await h.exists({ css: ".friends-search-result", text: "Quinn Query" }), "it is shown as a result");
  await h.click({ css: ".friends-search-result-add", text: "Add friend" }); await h.sleep(300);
  h.assert(writes("friend_requests", "insert").length === ins1, "Add friend alone sends nothing");
  h.assert(/Send a friend request to Quinn Query\?/.test(await body()), "it asks, naming the person");
  await assertContrast({ css: ".friends-search-result-add", text: "Send request" }, "Send request text");
  await assertContrast(".friends-search-result-confirm span", "confirm question text");
  await shot("search-confirm");
  await h.click({ css: ".friends-search-result-confirm .friends-decline", text: "Cancel" }); await h.sleep(200);
  h.assert(writes("friend_requests", "insert").length === ins1, "Cancel sends nothing");
  await h.click({ css: ".friends-search-result-add", text: "Add friend" }); await h.sleep(200);
  await h.click({ css: ".friends-search-result-add", text: "Send request" }); await h.sleep(800);
  const sent = writes("friend_requests", "insert").slice(ins1);
  h.assert(sent.length === 1 && sent[0].rows[0].receiver_id === QUINN && sent[0].rows[0].sender_id === me, "Send request sends one, to Quinn");
  h.assert(/Friend request sent to Quinn Query/.test(await body()), "and says so");
  await h.type(".friends-add-form input", "Fay");
  await h.click(".friends-add-form button[type=submit]"); await h.sleep(900);
  h.assert(/Friends/.test(await h.text(".friends-search-result")) && !(await h.exists({ css: ".friends-search-result-add", text: "Add friend" })),
    "an existing friend is labelled Friends, with no Add friend");

  // ===================================================================================================
  h.section("A friend's profile: Message, reading progress, Remove friend asks first");
  h.backend.setTable("friend_requests", [
    { id: id(901), sender_id: me, receiver_id: FAY, status: "accepted", created_at: T0, responded_at: T0 },
  ]);
  await h.goto("/"); await h.sleep(1800);
  await openFriends();
  await h.click({ css: ".friends-list-item-row", text: "Fay Friend" }); await h.sleep(1500);
  h.assert(await h.exists({ css: ".friend-profile-message-button", text: "Message" }), "Message is offered to a friend");
  h.assert(/Reading Progress/.test(await body()), "reading progress is shown to a friend");
  const del0 = writes("friend_requests", "delete").length;
  await h.click({ css: ".friend-profile-remove button", text: "Remove friend" }); await h.sleep(300);
  h.assert(writes("friend_requests", "delete").length === del0, "Remove friend alone deletes nothing");
  h.assert(/Remove Fay Friend from your friends\?/.test(await body()), "it asks first, naming them");
  await assertContrast({ css: ".friend-profile-remove button", text: "Yes, remove friend" }, "Yes, remove friend text");
  await shot("remove-friend-confirm");
  await h.click({ css: ".friend-profile-remove button", text: "Yes, remove friend" }); await h.sleep(1200);
  const dels = writes("friend_requests", "delete").slice(del0);
  h.assert(dels.length === 1, `one delete (${dels.length})`);
  h.assert(/no longer your friend/.test(await body()), "says it is done");
  h.assert(!(await h.exists({ css: ".friend-profile-message-button", text: "Message" })), "Message is gone once not friends");

  // ===================================================================================================
  h.section("Header search > a stranger: Add friend, no Message, no false zeros");
  h.backend.setTable("friend_requests", []);
  await h.goto("/"); await h.sleep(1800);
  await openProfile();
  const searchInput = 'input[aria-label="Search people by name, email or phone"]';
  if (narrow && !(await h.exists(searchInput))) {
    await h.evaluate(() => document.querySelector('[aria-label*="earch"]')?.click()); await h.sleep(300);
  }
  await h.type(searchInput, "Quinn"); await h.sleep(900);
  await h.evaluate(() => document.querySelector(".people-search-result")?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })));
  await h.sleep(1500);
  const strangerText = await body();
  h.assert(/Quinn Query/.test(strangerText), "the stranger's name is shown (from the search, sql/042 gives no card)");
  h.assert(await h.exists({ css: ".friend-profile-message-button", text: "Add friend" }), "Add friend is offered");
  h.assert(!(await h.exists({ css: ".friend-profile-message-button", text: "Message" })), "no Message button");
  h.assert(!/Reading Progress|chapters read|No public posts|No posts yet/.test(strangerText), "no reading progress and no empty posts list");
  h.assert(/shared with their friends only/.test(strangerText), "says what is friends-only");
  await shot("stranger-profile");
  const ins2 = writes("friend_requests", "insert").length;
  await h.click({ css: ".friend-profile-message-button", text: "Add friend" }); await h.sleep(1200);
  const add2 = writes("friend_requests", "insert").slice(ins2);
  h.assert(add2.length === 1 && add2[0].rows[0].receiver_id === QUINN, "Add friend sends one request to them");
  h.assert(await h.exists({ css: ".friend-profile-secondary-button", text: "Cancel friend request" }), "then offers Cancel friend request");

  // ===================================================================================================
  h.section("My Profile: reading progress disclosure");
  await h.goto("/"); await h.sleep(1500);
  await openProfile();
  h.assert(/Your friends can see your reading progress\./.test(await body()), "My Reading says friends can see it");

  h.section("My posts: Remove asks first; Friends, not Public");
  h.backend.setTable("posts", [{ id: id(711), user_id: me, body: "Harness post body", image_urls: [], video_url: null, tagged_user_ids: [], is_public: true, created_at: T0, updated_at: T0 }]);
  await h.reload(); await h.sleep(1800);
  await openProfile();
  if (await h.exists({ css: ".myprofile-posts-tab", text: "My Posts" })) { await h.click({ css: ".myprofile-posts-tab", text: "My Posts" }); await h.sleep(1000); }
  if (await h.exists({ css: ".my-notes-delete", text: "Remove" })) {
    h.assert(/Friends — shows on your profile to your friends/.test(await body()) && !/Public — shows on your profile/.test(await body()), "composer says Friends, not Public");
    const p0 = writes("posts", "delete").length;
    await h.click({ css: ".my-notes-delete", text: "Remove" }); await h.sleep(300);
    h.assert(writes("posts", "delete").length === p0, "Remove alone deletes nothing");
    h.assert(/Remove this post\?/.test(await body()), "it asks first");
    await shot("remove-post-confirm");
    await h.click({ css: ".confirm-inline-yes", text: "Yes, remove" }); await h.sleep(800);
    h.assert(writes("posts", "delete").length === p0 + 1, "Yes, remove removes it");
  } else {
    h.assert(false, "My Profile shows the seeded post with Remove");
  }

  // ===================================================================================================
  const skins = (process.env.SKINS || "default,kapow,linen,slate").split(",");
  for (const skin of skins) {
    h.section(`Friend-request banner: ${skin}`);
    await h.evaluate((s) => { s === "default" ? localStorage.removeItem("app-skin") : localStorage.setItem("app-skin", s); }, skin);
    h.backend.setTable("friend_requests", [
      { id: id(951), sender_id: PAT, receiver_id: me, status: "pending", created_at: T0, responded_at: null },
    ]);
    await h.evaluate((uid) => localStorage.removeItem(`cb:dismissed-friend-requests:${uid}`), me);
    await h.goto("/"); await h.sleep(2200);
    if (!(await h.exists(".friend-request-banner"))) { h.assert(false, "banner shows"); continue; }
    const m = await h.evaluate(() => {
      const bg = (el) => {
        for (let e = el; e; e = e.parentElement) {
          const c = getComputedStyle(e).backgroundColor;
          if (c && !/rgba\(0, 0, 0, 0\)|transparent/.test(c)) return c;
        }
        return "rgb(255, 255, 255)";
      };
      const acc = document.querySelector(".friend-request-banner-accept");
      const den = document.querySelector(".friend-request-banner-deny");
      const banner = document.querySelector(".friend-request-banner").getBoundingClientRect();
      const header = [...document.querySelectorAll("header, .app-header")].map((e) => e.getBoundingClientRect()).filter((r) => r.height > 0 && r.top <= 1)
        .reduce((b, r) => Math.max(b, r.bottom), 0);
      const ds = getComputedStyle(den);
      return {
        skin: document.documentElement.getAttribute("data-skin"),
        accFg: getComputedStyle(acc).color, accBg: bg(acc),
        denFg: ds.color, denBg: bg(den), denBorder: ds.borderTopStyle + " " + ds.borderTopWidth, denText: den.textContent.trim(),
        denH: den.getBoundingClientRect().height,
        bannerTop: banner.top, bannerRight: banner.right, headerBottom: header,
      };
    });
    const accR = ratio(m.accFg, m.accBg), denR = ratio(m.denFg, m.denBg);
    h.assert(accR >= 4.5, `Accept text ${accR.toFixed(2)}:1 (${m.accFg} on ${m.accBg}, data-skin=${m.skin})`);
    h.assert(denR >= 4.5, `Decline text ${denR.toFixed(2)}:1`);
    h.assert(m.denText === "Decline" && /solid/.test(m.denBorder) && m.denH >= 32, `Decline is a styled button (${m.denText}, ${m.denBorder}, ${m.denH}px)`);
    h.assert(m.bannerRight <= vw + 0.5, "banner fits the width");
    if (narrow) h.assert(m.bannerTop >= m.headerBottom - 0.5, `on a phone the banner is under the header (top ${m.bannerTop}, header ends ${m.headerBottom})`);
    await shot(`banner-${skin}`);
  }
  await applyLook();

  // ===================================================================================================
  h.section("Delete note asks first; Friends, not Public");
  h.backend.setTable("friend_requests", []);
  h.backend.setTable("notes", [{
    id: id(701), user_id: me, book: "John", chapter: 3, start_verse: 16, end_verse: 16, translation: "web",
    quoted_text: null, quoted_start_offset: null, quoted_end_offset: null, note_text: "God so loved", created_at: T0, updated_at: T0, is_public: true,
  }]);
  await h.goto("/"); await h.sleep(1800);
  if (narrow) await h.click('[data-tour="tab-notes"]');
  else { await h.click(MENU_BUTTON); await h.sleep(300); await h.click('.panel-menu-item[data-menu="notes"]'); await h.sleep(300); await h.evaluate(() => document.body.click()); }
  await h.sleep(1500);
  if (await h.exists({ css: "button", text: "Delete note" })) {
    h.assert(/Friends — shows on your profile to your friends/.test(await body()) && !/Public — shows on your profile/.test(await body()), "a shared note says Friends");
    const d0 = writes("notes", "delete").length;
    await h.click({ css: "button", text: "Delete note" }); await h.sleep(300);
    h.assert(writes("notes", "delete").length === d0, "Delete note alone deletes nothing");
    h.assert(/Delete this note\?/.test(await body()), "it asks first");
    await assertContrast(".confirm-inline-yes", "Yes, delete text");
    await assertContrast(".confirm-inline-no", "Cancel text");
    await shot("delete-note-confirm");
    await h.click({ css: ".confirm-inline-no", text: "Cancel" }); await h.sleep(200);
    h.assert(writes("notes", "delete").length === d0 && /God so loved/.test(await body()), "Cancel keeps it");
    await h.click({ css: "button", text: "Delete note" }); await h.sleep(200);
    await h.click({ css: ".confirm-inline-yes", text: "Yes, delete" }); await h.sleep(800);
    h.assert(writes("notes", "delete").length === d0 + 1, "Yes, delete deletes it");
  } else {
    h.assert(false, "My Notes opened with the seeded note (could not reach it at this width)");
  }

  // ===================================================================================================
  h.section("Leave group asks first; styled actions");
  h.backend.setRpc("list_my_groups", [{ group_id: id(801), name: "Harness Study", description: null, my_role: "member", member_count: 2, unread_count: 0, last_message_at: null }]);
  h.backend.setTable("groups", [{ id: id(801), name: "Harness Study", description: null, created_by: FAY, is_public: false, created_at: T0 }]);
  h.backend.setTable("group_members", [
    { group_id: id(801), user_id: me, role: "member", joined_at: T0 },
    { group_id: id(801), user_id: FAY, role: "owner", joined_at: T0 },
  ]);
  await h.goto("/"); await h.sleep(1800);
  await openProfile();
  await h.click({ css: ".myprofile-mode .myprofile-social-links button", text: "Groups" }); await h.sleep(1200);
  await h.click({ css: ".friends-list-item", text: "Harness Study" }); await h.sleep(1200);
  await h.evaluate(() => [...document.querySelectorAll("button")].find((b) => /^\s*Members/.test(b.textContent))?.click()); await h.sleep(800);
  if (await h.exists({ css: ".group-danger-zone button", text: "Leave group" })) {
    const l0 = writes("group_members", "delete").length;
    const btn = await h.rect({ css: ".group-danger-zone button", text: "Leave group" });
    h.assert(btn.height >= 40, `Leave group is a full-size button (${btn.height}px)`);
    await h.click({ css: ".group-danger-zone button", text: "Leave group" }); await h.sleep(300);
    h.assert(writes("group_members", "delete").length === l0, "Leave group alone does nothing");
    h.assert(/Leave this group\?/.test(await body()), "it asks first");
    await assertContrast({ css: ".group-danger-zone button", text: "Yes, leave group" }, "Yes, leave group text");
    await shot("leave-group-confirm");
    await h.click({ css: ".group-danger-zone button", text: "Cancel" }); await h.sleep(200);
    h.assert(writes("group_members", "delete").length === l0, "Cancel keeps you in");
  } else {
    h.assert(false, "reached the group's Members tab");
  }
}
