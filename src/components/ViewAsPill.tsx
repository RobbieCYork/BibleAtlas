import { VIEW_AS_LABELS, setViewAs, useViewAs } from "../lib/articleBodies";
import Icon from "./Icon";
import "./ViewAsPill.css";

/** Fired to open the account menu straight on Admin Console → Paywall. AuthButton listens. */
export const OPEN_ADMIN_EVENT = "capstone:open-admin";

export function openAdminPaywall() {
  window.dispatchEvent(new CustomEvent(OPEN_ADMIN_EVENT, { detail: { section: "paywall" } }));
}

/**
 * The persistent reminder that an admin is looking at the app as someone else (Admin Console →
 * Paywall → View as). Drawn only for an administrator/owner with a non-Admin view chosen; nobody else
 * ever has one. One tap goes back to the Admin view, the other opens the console to change it.
 */
export default function ViewAsPill() {
  const { staff, viewAs } = useViewAs();
  if (!staff || !viewAs) return null;
  return (
    <div className="view-as-pill" role="status" aria-live="polite">
      <span className="view-as-pill-text">
        Viewing as <strong>{VIEW_AS_LABELS[viewAs]}</strong>
      </span>
      <button type="button" className="view-as-pill-btn" onClick={() => setViewAs("admin")}>
        Back to Admin
      </button>
      <button type="button" className="view-as-pill-btn view-as-pill-btn--quiet" onClick={openAdminPaywall} aria-label="Change the view in the Admin Console" title="Change the view">
        <Icon name="settings" />
      </button>
    </div>
  );
}
