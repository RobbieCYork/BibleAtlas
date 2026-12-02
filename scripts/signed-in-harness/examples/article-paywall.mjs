/**
 * The article paywall (sql/061) and the admin "View as" preview, against the REAL article bodies.
 *
 *   node scripts/signed-in-harness/run.mjs --persona member --viewport 375x667 --out <dir> \
 *     --script scripts/signed-in-harness/examples/article-paywall.mjs        (and at 1280x800)
 *
 * The fake get_article_body (lib/articleBodies.mjs, on every run) re-implements sql/061 rules (paywall from the feature_release row
 * `article_paywall`, staff from the persona's role, view_as honoured for staff only, entitlements from a
 * set) and serves the bodies scripts/article-bodies/lib.mjs computes from the repo — the same rows the
 * SQL load writes. The SQL itself is proven by scripts/sql-rehearsal/061_article_paywall.mjs, not here.
 *
 * Proves, for a place, a site, a person, a topic, a belief topic and a timeline event:
 *  - the bundle served to the browser holds no body sentence (checked on the real JS);
 *  - paywall OFF: a member reads the whole article, header unchanged, through one rpc per article;
 *  - paywall ON: a member sees the header and the locked teaser, and no body text reaches the page;
 *    the join button says Capstone Plus is coming soon; an entitled member reads everything;
 *  - an administrator reads everything with the paywall ON; "View as" Free member / Paid member / Admin
 *    from Admin Console → Paywall, the pill, its Back to Admin and Change; a member who plants the
 *    setting gains nothing and never sends it;
 *  - a body read once opens offline from the device copy; one never read says it needs a connection;
 *    signing out wipes the device copies.
 */
import { copyFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { openAdminConsole, openArticle } from "../lib/app.mjs";

const SHOT_DIR = process.env.PAYWALL_SHOTS; // copy screenshots here too (automation/manager/screenshots)

const ARTICLES = [
  { name: "Bethlehem", kind: "place", id: "bethlehem", header: ".modern-map-link" },
  { name: "Bethany Beyond the Jordan", kind: "site", id: "al-maghtas", header: ".modern-map-link" },
  { name: "Jesus of Nazareth", kind: "person", id: "jesus-of-nazareth", header: ".pronunciation" },
  { name: "Jews", kind: "topic", id: "jews", header: ".article-head" },
  { name: "Islam", kind: "topic", id: "islam", header: ".article-head" },
  { name: "Birth of Jesus in Bethlehem", kind: "event", id: "bib-loc-birth-of-jesus", header: ".date-with-pill" },
];

export default async (h) => {
  const vp = h.viewport;
  // The default fake (lib/articleBodies.mjs) re-implements sql/061; this check drives its state.
  const fake = h.backend.articleBodies;
  const { byKey, calls } = fake;
  const entitled = fake.entitledIds;
  const paywallRow = () => h.backend.tables.feature_release.find((r) => r.feature === "article_paywall");
  h.backend.setTable("feature_release", [
    ...h.backend.tables.feature_release.filter((r) => r.feature !== "article_paywall"),
    { feature: "article_paywall", live: false, updated_at: null, updated_by: null },
  ]);
  const setPaywall = (on) => { paywallRow().live = on; };
  const setFail = (on) => { fake.fail = on; };

  const shot = async (name) => {
    const file = await h.screenshot(`${name}-${vp}.png`);
    if (SHOT_DIR) { mkdirSync(SHOT_DIR, { recursive: true }); copyFileSync(file, path.join(SHOT_DIR, `article-paywall-${name}-${vp}.png`)); }
  };

  /** A distinctive sentence of the article's body (its longest string). */
  const bodySentence = (a) => {
    const strings = [];
    const walk = (v) => (typeof v === "string" ? strings.push(v) : Array.isArray(v) ? v.forEach(walk) : v && typeof v === "object" ? Object.values(v).forEach(walk) : 0);
    walk(byKey.get(`${a.kind}:${a.id}`).body);
    const s = strings.sort((x, y) => y.length - x.length)[0];
    return s.slice(20, 80);
  };

  const pageText = () => h.evaluate(() => document.body.innerText);
  const panelState = () =>
    h.evaluate(() => ({
      locked: !!document.querySelector(".article-locked"),
      snapshot: !!document.querySelector(".article-snapshot"),
      verses: !!document.querySelector(".verse-list"),
      loading: !!document.querySelector(".article-body-skeleton"),
      error: document.querySelector(".article-body-message")?.innerText ?? null,
      offline: !!document.querySelector(".article-body-offline-note"),
      preview: !!document.querySelector(".article-locked-preview-note"),
      overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
    }));
  const open = async (a) => {
    await h.goto("/");
    await h.sleep(800);
    await openArticle(h, a.name);
    for (let i = 0; i < 30; i++) {
      const s = await panelState();
      if (!s.loading) break;
      await h.sleep(100);
    }
    return panelState();
  };

  // ------------------------------------------------------------------ the bundle
  h.section(`bundle — ${vp}`);
  const scripts = await h.evaluate(() => [...document.querySelectorAll("script[src]")].map((s) => s.src));
  const probes = ARTICLES.map(bodySentence);
  let leaked = 0;
  for (const src of scripts) {
    const js = await h.evaluate(async (u) => (await fetch(u)).text(), src);
    for (const p of probes) if (js.includes(p)) leaked++;
  }
  h.assert(scripts.length > 0 && leaked === 0, `no body sentence in the ${scripts.length} served script(s) (${leaked} found)`);

  // ------------------------------------------------------------------ member, paywall OFF
  h.section(`member, paywall OFF — ${vp}`);
  await h.asPersona("member");
  for (const a of ARTICLES) {
    const s = await open(a);
    const text = await pageText();
    h.assert(!s.locked && text.includes(probes[ARTICLES.indexOf(a)]), `${a.name}: whole article readable`);
    h.assert(await h.exists(a.header), `${a.name}: header intact (${a.header})`);
    h.assert(!s.overflow, `${a.name}: nothing sideways`);
  }
  h.assert(calls.filter((c) => c.who === "member").every((c) => c.view === null), "member never sends view_as");
  await open(ARTICLES[0]);
  await shot("member-paywall-off-bethlehem");

  // ------------------------------------------------------------------ member, paywall ON
  h.section(`member, paywall ON — ${vp}`);
  setPaywall(true);
  await h.reload();
  for (const a of ARTICLES) {
    const s = await open(a);
    const text = await pageText();
    h.assert(s.locked && !s.snapshot && !s.verses, `${a.name}: locked teaser, no Snapshot, no references`);
    h.assert(!text.includes(probes[ARTICLES.indexOf(a)]), `${a.name}: no body text on the page`);
    h.assert(await h.exists(a.header), `${a.name}: header still shown`);
    h.assert(text.includes("Capstone Plus includes the full article: snapshot, Bible references, deeper study and reflection"), `${a.name}: teaser line`);
    h.assert(!s.overflow, `${a.name}: nothing sideways`);
    if (a.kind === "place" || a.kind === "person" || a.kind === "topic") await shot(`member-locked-${a.id}`);
  }
  const stored = await h.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("article-body-v1")).length);
  h.assert(stored === 0, `a locked answer wiped the device copies (${stored} left)`);
  await h.click(".article-locked-join");
  h.assert((await pageText()).includes("Capstone Plus is coming soon"), "Become a member → coming soon");
  await shot("member-locked-coming-soon");

  // the member plants "view as paid": ignored, never sent
  await h.evaluate(() => localStorage.setItem("article-view-as-v1", "paid"));
  await h.reload();
  const before = calls.length;
  let s = await open(ARTICLES[2]);
  h.assert(s.locked, "member with a planted 'view as paid' is still locked");
  h.assert(calls.slice(before).every((c) => c.view === null), "…and the setting was never sent");
  h.assert(!(await h.exists(".view-as-pill")), "…and no pill");
  await h.evaluate(() => localStorage.removeItem("article-view-as-v1"));

  // entitled member
  entitled.add(h.backend.persona.id);
  await h.reload();
  s = await open(ARTICLES[2]);
  h.assert(!s.locked && s.snapshot, "paywall ON: an entitled member reads the article");
  entitled.clear();

  // ------------------------------------------------------------------ administrator + View as
  h.section(`administrator, paywall ON, View as — ${vp}`);
  await h.asPersona("administrator");
  s = await open(ARTICLES[0]);
  h.assert(!s.locked && (await pageText()).includes(probes[0]), "administrator reads everything with the paywall ON");
  setPaywall(false);
  await h.goto("/");
  await h.sleep(800);
  h.assert(await openAdminConsole(h), "Admin Console opens");
  await h.click({ css: "[role=tab]", text: "Paywall" });
  await h.waitFor(".admin-view-as");
  const panel = await h.text(".release-panel");
  h.assert(/OFF/.test(panel) && /Only the owner can turn it on or off/.test(panel), "Paywall tab: switch state shown, administrator cannot flip it");
  await h.sleep(500);
  await h.click({ css: ".admin-view-as button", text: "Free member" });
  await shot("admin-paywall-tab-view-as-free");
  s = await open(ARTICLES[0]);
  h.assert(await h.exists(".view-as-pill"), "pill appears for View as Free member once the console is closed");
  h.assert(s.locked && s.preview, "View as Free member (paywall OFF): locked, with the admin preview note");
  h.assert(!(await pageText()).includes(probes[0]), "…and no body text on the page");
  h.assert(calls.at(-1).view === "free", "…sent view_as = free");
  await shot("admin-view-as-free-bethlehem");
  s = await open(ARTICLES[2]);
  await shot("admin-view-as-free-jesus");
  // the pill's Change button opens the console on Paywall
  await h.click(".view-as-pill-btn--quiet");
  await h.waitFor(".admin-view-as");
  h.assert(true, "pill → Change opens Admin Console → Paywall");
  await h.click({ css: ".admin-view-as button", text: "Paid member" });
  h.assert((await h.evaluate(() => document.querySelector(".view-as-pill")?.textContent ?? "")).includes("Paid member"), "pill reads Paid member (hidden while the console is open)");
  h.assert(!(await h.evaluate(() => { const p = document.querySelector(".view-as-pill"); return p && getComputedStyle(p).display !== "none"; })), "pill is not drawn over the open console");
  s = await open(ARTICLES[2]);
  h.assert(!s.locked && s.snapshot, "View as Paid member: full article");
  await h.click({ css: ".view-as-pill-btn", text: "Back to Admin" });
  await h.sleep(300);
  h.assert(!(await h.exists(".view-as-pill")), "Back to Admin: pill gone");
  h.assert((await h.evaluate(() => localStorage.getItem("article-view-as-v1"))) === null, "…and the device setting cleared");
  await h.evaluate(() => localStorage.setItem("article-view-as-v1", "free"));
  await h.reload();
  await h.sleep(1200);
  h.assert(await h.exists(".view-as-pill"), "View as persists across a reload on this device");
  await h.evaluate(() => localStorage.removeItem("article-view-as-v1"));

  // ------------------------------------------------------------------ owner flips the switch
  h.section(`owner flips the switch — ${vp}`);
  await h.asPersona("owner");
  await h.goto("/");
  await h.sleep(800);
  await openAdminConsole(h);
  await h.click({ css: "[role=tab]", text: "Paywall" });
  await h.waitFor(".paywall-flip");
  await h.evaluate(() => { window.confirm = () => true; });
  await h.click(".paywall-flip");
  await h.sleep(500);
  h.assert(paywallRow().live === true && h.audit.some((e) => e.feature === "article_paywall" && e.to_live === true), "owner turns the paywall ON through set_feature_stage (audited)");
  await h.click(".paywall-flip");
  await h.sleep(500);
  h.assert(paywallRow().live === false, "…and OFF again");

  // ------------------------------------------------------------------ offline
  h.section(`offline — ${vp}`);
  await h.asPersona("member");
  s = await open(ARTICLES[3]);
  h.assert(!s.locked && s.snapshot, "member reads Jews online");
  setFail(true);
  await h.reload();
  s = await open(ARTICLES[3]);
  h.assert(!s.locked && s.snapshot && s.offline, "request failing: the device copy opens, marked as a saved copy");
  s = await open(ARTICLES[5]);
  h.assert(s.error && /Try again/.test(s.error), `never-read article with the request failing: error + Try again (${s.error})`);
  await shot("member-error");
  setFail(false);
  await h.click(".article-body-retry");
  await h.sleep(800);
  s = await panelState();
  h.assert(!s.error && s.snapshot, "Try again loads it");
  await h.asPersona("signedout");
  await h.sleep(800);
  const left = await h.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("article-body-v1")).length);
  h.assert(left === 0, `signing out wiped the device copies (${left} left)`);

  // ------------------------------------------------------------------ games (Robbie: "Lock all games for free users")
  h.section(`games — ${vp}`);
  const phone = (await h.evaluate(() => window.innerWidth)) <= 768;
  const memberIds = new Set(fake.memberQuestions.map((q) => q.id));
  const openGames = async () => {
    await h.goto("/");
    await h.sleep(900);
    if (phone) await h.click({ css: ".mobile-tab", text: "Games" });
    else {
      await h.click('[aria-label^="Menu"]');
      await h.click({ css: ".panel-menu-link", text: "Games" });
    }
    for (let i = 0; i < 40; i++) {
      if (await h.evaluate(() => !!document.querySelector(".game-center-card, .games-locked .article-locked"))) break;
      await h.sleep(100);
    }
    return h.evaluate(() => ({
      center: !!document.querySelector(".game-center-card"),
      locked: !!document.querySelector(".games-locked .article-locked"),
      preview: !!document.querySelector(".games-locked .article-locked-preview-note"),
      text: document.body.innerText,
      overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
    }));
  };
  const created = [];
  h.backend.setRpc("create_game_room", (a) => {
    const me = h.backend.persona;
    if (!fake.access(me, null).entitled) throw { status: 403, code: "42501", message: "members only: games" };
    created.push(a.p_question_ids);
    const r = { id: `room-${created.length}`, code: "ABC123", host_id: me.id, status: "lobby", question_ids: a.p_question_ids, current_question_index: -1, current_question_started_at: null, target_score: a.p_target_score, winner_id: null, created_at: new Date().toISOString() };
    h.backend.setTable("game_rooms", [r]);
    h.backend.setTable("game_players", [{ room_id: r.id, user_id: me.id, display_name: me.name, score: 0, joined_at: r.created_at }]);
    h.backend.setTable("game_buzzes", []);
    return r;
  });
  h.backend.setRpc("leave_game_room", () => { h.backend.setTable("game_rooms", []); return null; });

  await h.asPersona("member");
  setPaywall(false);
  let g = await openGames();
  h.assert(g.center && !g.locked, "paywall OFF: member gets Game Center as before");
  h.assert(fake.gameCalls.at(-1)?.view === null, "…asked get_games_access once, with no view_as");
  // Host a trivia room: the question pool includes member questions again (they came from the server).
  await h.evaluate(() => sessionStorage.removeItem("bible-atlas-active-game-room"));
  await h.click({ css: ".game-center-card", text: "Bible Trivia" });
  await h.click({ css: ".game-entry-card", text: "Create multiplayer game" });
  await h.waitFor(".games-difficulty");
  await h.click(".game-start-button");
  await h.sleep(1200);
  const ids = created.at(-1) ?? [];
  h.assert(ids.length > 0 && ids.some((id) => memberIds.has(id)), `paywall OFF: a hosted round draws member questions too (${ids.filter((id) => memberIds.has(id)).length} of ${ids.length})`);
  await h.evaluate(() => sessionStorage.removeItem("bible-atlas-active-game-room"));

  setPaywall(true);
  await h.reload();
  g = await openGames();
  h.assert(g.locked && !g.center, "paywall ON: member gets the locked Games screen, not Game Center");
  h.assert(g.text.includes("Games are part of Capstone Plus"), "…with the pitch line");
  h.assert(!g.overflow, "…nothing sideways");
  await shot("member-games-locked");
  await h.click(".article-locked-join");
  h.assert((await pageText()).includes("Capstone Plus is coming soon"), "Games: Become a member → coming soon");
  h.assert(phone ? await h.exists({ css: ".mobile-tab", text: "Games" }) : true, "the Games tab is still in the bar");

  entitled.add(h.backend.persona.id);
  await h.reload();
  g = await openGames();
  h.assert(g.center, "paywall ON: entitled member gets Game Center");
  entitled.clear();

  // The server refuses a host/join (paywall flipped after Game Center opened): upgrade screen, not an error.
  setPaywall(false);
  await h.reload();
  g = await openGames();
  setPaywall(true);
  await h.evaluate(() => sessionStorage.removeItem("bible-atlas-active-game-room"));
  await h.click({ css: ".game-center-card", text: "Bible Trivia" });
  await h.click({ css: ".game-entry-card", text: "Create multiplayer game" });
  await h.waitFor(".games-difficulty");
  await h.click(".game-start-button");
  await h.sleep(1200);
  g = await h.evaluate(() => ({ locked: !!document.querySelector(".games-locked .article-locked"), text: document.body.innerText }));
  h.assert(g.locked && !/members only/i.test(g.text), "server refuses hosting (members only): the screen becomes the upgrade prompt, no raw error");
  await shot("member-games-refused-to-upgrade");

  await h.asPersona("administrator");
  setPaywall(true);
  g = await openGames();
  h.assert(g.center, "paywall ON: administrator gets Game Center");
  await h.evaluate(() => localStorage.setItem("article-view-as-v1", "free"));
  await h.reload();
  await h.sleep(1200);
  g = await openGames();
  h.assert(g.locked && g.preview, "administrator viewing as Free member: locked Games with the preview note");
  await shot("admin-view-as-free-games");
  await h.evaluate(() => localStorage.removeItem("article-view-as-v1"));
  setPaywall(false);
};
