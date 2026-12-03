import { useEffect, useState } from "react";
import { supabase } from "../lib/supabase";
import { SKINS } from "../lib/skin";

/**
 * Admin Console -> Themes (sql/062).
 *
 * How many accounts currently have each Theme selected. admin_skin_counts() returns AGGREGATE counts only
 * (skin, users) and answers owner/administrator only. Every Theme in Settings -> Theme is listed, with 0 when
 * nobody has it. The percentage is of accounts whose Theme is known; "unknown" are accounts that haven't
 * opened the app since the app began reporting it.
 */
const LABELS: Record<string, string> = { default: "Default", ...Object.fromEntries(SKINS.map((s) => [s.id, s.label])) };
const ORDER = ["default", ...SKINS.map((s) => s.id)];

interface CountRow {
  skin: string;
  users: number | string;
}

export default function ThemesAdminPanel() {
  const [rows, setRows] = useState<CountRow[] | null>(null);
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const { data, error: e } = await supabase.rpc("admin_skin_counts");
      if (cancelled) return;
      if (e) {
        if (e.code === "PGRST202" || e.code === "42883") setMissing(true);
        else setError(e.message || "Couldn't load the theme counts.");
        return;
      }
      setRows((data ?? []) as CountRow[]);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  if (missing) {
    return (
      <div className="admin-block">
        <h4 className="admin-block-heading">Themes</h4>
        <p className="admin-note">The database step for this view (sql/062) hasn't been applied yet, so there are no counts to show.</p>
      </div>
    );
  }
  if (error) return <p className="auth-status auth-error">{error}</p>;
  if (!rows) return <p className="admin-note">Loading…</p>;

  const n = (r: CountRow) => Number(r.users) || 0;
  const unknown = rows.filter((r) => r.skin === "unknown").reduce((a, r) => a + n(r), 0);
  const known = new Map<string, number>();
  for (const r of rows) if (r.skin !== "unknown") known.set(r.skin, (known.get(r.skin) ?? 0) + n(r));
  // Every Theme in the dropdown, plus any id a newer build reports that this one doesn't know.
  const ids = [...ORDER, ...[...known.keys()].filter((k) => !ORDER.includes(k))];
  const list = ids
    .map((id) => ({ id, label: LABELS[id] ?? id, count: known.get(id) ?? 0 }))
    .sort((a, b) => b.count - a.count || ORDER.indexOf(a.id) - ORDER.indexOf(b.id));
  const total = list.reduce((a, r) => a + r.count, 0);
  const max = Math.max(1, ...list.map((r) => r.count));

  return (
    <div className="admin-block">
      <h4 className="admin-block-heading">Themes</h4>
      <ul className="admin-rows" data-testid="themes-rows">
        {list.map((r) => (
          <li key={r.id} className="admin-row" data-theme-row={r.id}>
            <span className="admin-row-label">{r.label}</span>
            <span className="admin-bar" aria-hidden="true">
              <span className="admin-bar-fill" style={{ width: `${r.count > 0 ? Math.max(2, Math.round((r.count / max) * 100)) : 0}%` }} />
            </span>
            <span className="admin-row-value">
              {r.count} · {total > 0 ? Math.round((r.count / total) * 100) : 0}%
            </span>
          </li>
        ))}
        <li className="admin-row" data-theme-row="unknown">
          <span className="admin-row-label">Unknown</span>
          <span className="admin-bar" aria-hidden="true" />
          <span className="admin-row-value">{unknown}</span>
        </li>
      </ul>
      <p className="admin-note">
        {total} {total === 1 ? "account has" : "accounts have"} a known Theme; the percentages are of those. Unknown is accounts that haven't
        opened the app since it began reporting Themes. Counts fill in as people open the app.
      </p>
    </div>
  );
}
