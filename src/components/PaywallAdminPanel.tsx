import { useEffect, useState } from "react";
import { supabase } from "../lib/supabase";
import { setFeatureStage, useFeatureAdmin, type FeatureKey } from "../lib/features";
import { VIEW_AS_LABELS, setViewAs, useViewAs, type ViewAs } from "../lib/articleBodies";
import "./ViewAsPill.css";

/**
 * Admin Console → Paywall (sql/061).
 *
 *  - ARTICLE_PAYWALL: the one switch. A row in feature_release where, for this row only, live = true
 *    means the paywall is ON. The owner flips it; everyone else with the console sees its state.
 *  - "View as": Free member / Paid member / Admin, for THIS device's own view only. The server honours
 *    it for administrators and owners only (get_article_body's p_view_as), and it can only lower what
 *    they see — so it works on the live site while the paywall is off, and nobody else can use it.
 */
export default function PaywallAdminPanel() {
  const { isOwner } = useFeatureAdmin();
  const { staff, viewAs } = useViewAs();
  const current: ViewAs = viewAs ?? "admin";
  const [paywallOn, setPaywallOn] = useState<boolean | null>(null);
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const { data, error: e } = await supabase.from("feature_release").select("live").eq("feature", "article_paywall").maybeSingle();
      if (cancelled) return;
      if (e || !data) {
        setMissing(true);
        setPaywallOn(false);
      } else setPaywallOn((data as { live: boolean }).live === true);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const flip = async () => {
    if (paywallOn === null) return;
    const next = !paywallOn;
    const question = next
      ? "Turn the paywall ON? Every account without a paid membership will see only article headers and will not be able to play games, starting now."
      : "Turn the article paywall OFF? Every signed-in account will read full articles again.";
    if (!window.confirm(question)) return;
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      // set_feature_stage is owner-only and audited; the key is not in FEATURES, hence the cast.
      await setFeatureStage("article_paywall" as FeatureKey, next);
      setPaywallOn(next);
      setStatus(next ? "The article paywall is ON." : "The article paywall is OFF.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't change the paywall.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="release-panel">
      <h4 className="admin-block-heading">Paywall (articles and games)</h4>
      {missing ? (
        <p className="admin-note">The paywall's database step (sql/061) hasn't been applied yet, so there is no switch to show.</p>
      ) : (
        <>
          <p className="admin-note">
            <strong>{paywallOn === null ? "Loading…" : paywallOn ? "ON" : "OFF"}</strong>
            {paywallOn === null
              ? ""
              : paywallOn
                ? " — members without a paid membership see only each article's header, and Games is locked."
                : " — every signed-in account reads full articles."}{" "}
            Admins always read everything. The check is made by the database on every article, not by the app.
          </p>
          {isOwner && paywallOn !== null && (
            <button type="button" className="paywall-flip" onClick={() => void flip()} disabled={busy}>
              {busy ? "Saving…" : paywallOn ? "Turn paywall off" : "Turn paywall on"}
            </button>
          )}
          {!isOwner && <p className="admin-note">Only the owner can turn it on or off.</p>}
        </>
      )}
      {error && <p className="auth-status auth-error">{error}</p>}
      {status && <p className="auth-status admin-action-status">{status}</p>}

      <h4 className="admin-block-heading">View as</h4>
      <p className="admin-note">
        See articles and Games exactly as each kind of account does, on this device only. Works whether the paywall is on or off;
        nobody else is affected. A pill stays on screen while you're not viewing as Admin.
      </p>
      <div className="release-view-switch admin-view-as" role="group" aria-label="View articles as">
        {(["free", "paid", "admin"] as ViewAs[]).map((v) => (
          <button
            key={v}
            type="button"
            className={`release-view-option${current === v ? " active" : ""}`}
            aria-pressed={current === v}
            disabled={!staff}
            onClick={() => setViewAs(v)}
          >
            {VIEW_AS_LABELS[v]}
          </button>
        ))}
      </div>
      {!staff && <p className="admin-note">Checking your role…</p>}
    </div>
  );
}
