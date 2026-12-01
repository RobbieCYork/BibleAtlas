/**
 * The fake get_article_body (sql/061) every harness run starts with, so an article opens exactly as it
 * will on production once sql/061 is applied and loaded: the REAL bodies computed from the repo
 * (scripts/article-bodies/lib.mjs — the same rows the SQL load writes), and sql/061's rules re-implemented:
 *
 *   paywall    feature_release row `article_paywall`, live = true means ON; no row = OFF
 *   staff      the persona's role is administrator or owner
 *   view_as    honoured for staff only: 'free' = locked even with the paywall off, 'paid' = entitled
 *   entitled   `entitledIds` (a Set of persona ids a check may add to)
 *
 * get_games_access is faked the same way (member trivia = the real member questions).
 * The SQL itself is proven by scripts/sql-rehearsal/061_article_paywall.mjs, not by this fake.
 */
import { loadArticleBodies } from "../../article-bodies/lib.mjs";

export async function installArticleBodies(backend) {
  const { rows, memberQuestions } = await loadArticleBodies();
  const byKey = new Map(rows.map((r) => [`${r.kind}:${r.id}`, r]));
  const state = { entitledIds: new Set(), calls: [], gameCalls: [], fail: false, rows, byKey, memberQuestions };
  // sql/061 member_access(), re-implemented.
  const access = (me, p_view_as) => {
    const staff = me.role === "administrator" || me.role === "owner";
    const paywall = backend.tables.feature_release?.find((r) => r.feature === "article_paywall")?.live === true;
    if (staff && p_view_as === "free") return { entitled: false, paywall: true, view: "free" };
    if (staff && p_view_as === "paid") return { entitled: true, paywall, view: "paid" };
    if (staff) return { entitled: true, paywall, view: "admin" };
    return { entitled: !paywall || state.entitledIds.has(me.id), paywall, view: "member" };
  };
  state.access = access;
  backend.setRpc("get_games_access", ({ p_view_as }) => {
    const me = backend.persona;
    state.gameCalls.push({ who: me?.role ?? "member", view: p_view_as ?? null });
    if (state.fail) throw { status: 503, code: "503", message: "harness: network down" };
    if (!me) throw { status: 401, code: "42501", message: "sign in required" };
    const a = access(me, p_view_as);
    return a.entitled ? { ...a, trivia: memberQuestions.map((q) => q.question) } : a;
  });
  backend.setRpc("get_article_body", ({ p_kind, p_id, p_view_as }) => {
    const me = backend.persona;
    state.calls.push({ who: me?.role ?? "member", kind: p_kind, id: p_id, view: p_view_as ?? null });
    if (state.fail) throw { status: 503, code: "503", message: "harness: network down" };
    if (!me) throw { status: 401, code: "42501", message: "sign in required" };
    const staff = me.role === "administrator" || me.role === "owner";
    let paywall = backend.tables.feature_release?.find((r) => r.feature === "article_paywall")?.live === true;
    let view, ok;
    if (staff && p_view_as === "free") { view = "free"; paywall = true; ok = false; }
    else if (staff && p_view_as === "paid") { view = "paid"; ok = true; }
    else if (staff) { view = "admin"; ok = true; }
    else { view = "member"; ok = !paywall || state.entitledIds.has(me.id); }
    if (!ok) return { entitled: false, paywall: true, view };
    const row = byKey.get(`${p_kind}:${p_id}`);
    return { entitled: true, paywall, view, body: row?.body ?? null, hash: row?.hash ?? null };
  });
  backend.articleBodies = state;
  return state;
}
