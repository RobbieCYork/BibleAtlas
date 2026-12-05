import { useEffect, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "../lib/supabase";
import { useIsAdmin } from "../lib/adminApi";
import { fetchReportCounts, hasRoleAtLeast, useCurrentRole } from "../lib/reportsApi";
import { requestAccountAction } from "../lib/accountActions";
import SocialLinks from "./SocialLinks";
import { MOBILE_TAB_ORDER, MOBILE_TAB_META, useMobileTabs, type MobileTabKey } from "../lib/mobileTabs";
import Icon from "./Icon";
import { TestingMarker } from "./FeatureRelease";
import { useFeature, ARCHAEOLOGY_MENU_ROW_VISIBLE, SOCIAL_CONNECTIONS_ENABLED, type FeatureVisibility } from "../lib/features";
import { ABOUT_TITLE } from "../data/aboutPage";
import { TOUR_ANCHORS } from "../data/welcomeTour";
import { openAccountScreen } from "../lib/accountPrompt";
import "./GuestPrompt.css";

interface MobileNavMenuProps {
  /** Which of the seven destinations is on screen right now (App derives this in the same
   * precedence the tab bar's active styling uses — takeovers win over the mounted panel). */
  current: MobileTabKey;
  /** Navigate to a destination. App owns the actual routing, including the Timeline/Games/My
   * Profile takeovers, which are not panels. */
  onNavigate: (key: MobileTabKey) => void;
  /** Go to Archaeology — the one row here that is not a bottom-bar destination. App opens the
   * Articles panel at its Archaeology section; see `openArchaeology` there. */
  onGoToArchaeology: () => void;
  /** True while the About page is on screen: its row is then the current one, and no other is. */
  aboutOpen: boolean;
  /** Open the About Capstone Bible page, listed last under a rule. Not a bottom-bar destination. */
  onGoToAbout: () => void;
  /** Open the welcome tour (components/WelcomeTour.tsx) over whatever is on screen. */
  onOpenTour: () => void;
  /** The signed-in account, for the compact account header and the rows that were the avatar menu's. */
  session: Session | null;
  /** Bumped when My Profile saves a new display name, so the header here refreshes. */
  profileVersion?: number;
  /** Full-screen Settings, the same handler the avatar menu's Settings row used. */
  onOpenSettings: () => void;
  /** Reading Plans, only passed while READING_PLANS_ENABLED (see App). */
  onOpenReadingPlans?: () => void;
}

/** What the account header and the admin rows need: display name, email, admin / reports gates and
 * the untriaged count. The same sources AuthButton reads (profiles, useIsAdmin, useCurrentRole,
 * report_counts), so the two cannot disagree. */
function useAccountSummary(session: Session | null, profileVersion?: number, refreshKey?: unknown) {
  const userId = session?.user.id ?? null;
  const real = !!session && !session.user.is_anonymous;
  const [name, setName] = useState<string | null>(null);
  useEffect(() => {
    if (!real || !userId) {
      setName(null);
      return;
    }
    let off = false;
    void supabase
      .from("profiles")
      .select("display_name")
      .eq("id", userId)
      .maybeSingle()
      .then(({ data, error }) => {
        if (off || error) return;
        setName((data as { display_name: string | null } | null)?.display_name ?? null);
      });
    return () => {
      off = true;
    };
  }, [real, userId, profileVersion]);
  const isAdmin = useIsAdmin(userId);
  const { role, loading } = useCurrentRole(userId);
  const canSeeReports = !loading && hasRoleAtLeast(role, "advisor");
  const [untriaged, setUntriaged] = useState(0);
  useEffect(() => {
    if (!canSeeReports) {
      setUntriaged(0);
      return;
    }
    let off = false;
    void fetchReportCounts()
      .then((c) => {
        if (!off) setUntriaged(c.untriaged ?? 0);
      })
      .catch(() => {});
    return () => {
      off = true;
    };
  }, [canSeeReports, refreshKey]);
  const label = !session ? null : session.user.is_anonymous ? "Guest" : (name ?? session.user.email ?? "Account");
  return { label, email: real ? (session?.user.email ?? null) : null, hasName: !!name, isAdmin, canSeeReports, untriaged, real };
}

/** What this menu lists, in order: the seven bottom-bar destinations, plus Archaeology inserted
 * directly below Timeline — the same row in the same position the desktop menu's "Go to" group puts
 * it (see GO_TO_ROWS in PanelMenu.tsx), because a menu entry that exists on one platform and not the
 * other is a bug, not a platform difference.
 *
 * Archaeology is deliberately NOT an eighth MobileTabKey. A MobileTabKey is a slot in the
 * customisable bottom bar, with a stored visibility record and a floor of three visible tabs
 * (lib/mobileTabs.tsx); adding one would put an eighth tab in every reader's bar, change the shape
 * of a preference already saved on their device, and claim Archaeology is a destination on a par
 * with Bible and Map rather than a shelf inside Articles. So it is a row in this menu and nothing
 * else, which is exactly what it is on desktop too. */
type Row = { kind: "tab"; key: MobileTabKey } | { kind: "archaeology" };

const ROWS: Row[] = MOBILE_TAB_ORDER.flatMap<Row>((key) =>
  key === "timeline" && ARCHAEOLOGY_MENU_ROW_VISIBLE ? [{ kind: "tab", key }, { kind: "archaeology" }] : [{ kind: "tab", key }],
);

/** The mobile header's hamburger.
 *
 * Deliberately NOT the desktop `PanelMenu`: that one is a set of checkboxes toggling which panels
 * are open (several at once, capped at three) over five PanelKeys. This is single-select
 * navigation over the seven mobile destinations, three of which (Timeline, Games, Social) are not
 * panels at all. Same glyph, different verb — sharing a component would mean a prop-driven fork at
 * every line of both the markup and the behaviour.
 *
 * Where it lives: the rightmost slot of the bottom bar (MobileTabBar renders it), labelled "Menu",
 * opening upward from the bottom right. It used to be a hamburger at the top left of the header.
 *
 * Why it exists at all: the bar is customisable (Settings → Navigation Bar), and Timeline, Games and
 * Notes have no other mobile entry point. So the menu lists exactly the destinations that are NOT in
 * the bar — a destination the reader switched off in the bar appears here, and one they switched on
 * leaves, live (useMobileTabs is the same state the bar reads). Welcome tour and About always stay,
 * and so does Archaeology, which is never a bar destination. The bar always carries at least three
 * destinations, so the menu may legitimately list none and then shows only those rows.
 */
export default function MobileNavMenu({
  current,
  onNavigate,
  onGoToArchaeology,
  aboutOpen,
  onGoToAbout,
  onOpenTour,
  session,
  profileVersion,
  onOpenSettings,
  onOpenReadingPlans,
}: MobileNavMenuProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const menuId = useId();
  // The reader's bar (Settings → Navigation Bar). A destination in the bar is not listed here.
  const { visible: inBar } = useMobileTabs();
  const acct = useAccountSummary(session, profileVersion, open);
  // Feature stages (lib/features.ts). Rows for a feature this viewer can't see are not drawn.
  const timelineFeature = useFeature("timeline");
  const gamesFeature = useFeature("games_trivia");
  const articlesFeature = useFeature("library_articles");
  const rowFeature = (row: Row): FeatureVisibility | null =>
    row.kind === "archaeology"
      ? articlesFeature
      : row.key === "timeline"
        ? timelineFeature
        : row.key === "games"
          ? gamesFeature
          : row.key === "articles"
            ? articlesFeature
            : null;

  useEffect(() => {
    if (!open) return;
    const handlePointer = (e: MouseEvent | TouchEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) setOpen(false);
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener("mousedown", handlePointer);
    document.addEventListener("touchstart", handlePointer);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handlePointer);
      document.removeEventListener("touchstart", handlePointer);
      document.removeEventListener("keydown", handleKey);
    };
  }, [open]);

  // Opening with the keyboard should land inside the menu, not leave focus parked on the button
  // with an invisible cursor. Prefer the row for wherever the reader currently is.
  useEffect(() => {
    if (!open || !listRef.current) return;
    const target =
      listRef.current.querySelector<HTMLButtonElement>('[aria-current="page"]') ??
      listRef.current.querySelector<HTMLButtonElement>("button");
    target?.focus();
  }, [open]);

  const rows = ROWS.filter((row) => rowFeature(row)?.visible !== false).filter(
    (row) => row.kind === "archaeology" || !inBar[row.key],
  );

  const select = (key: MobileTabKey) => {
    setOpen(false);
    buttonRef.current?.focus();
    onNavigate(key);
  };

  const selectArchaeology = () => {
    setOpen(false);
    buttonRef.current?.focus();
    onGoToArchaeology();
  };

  // Account rows: close the menu first (synchronously, so it is gone from the DOM), then ask AuthButton to
  // act. A report's screenshot is therefore the screen itself, not the screen with this menu on top of it.
  const account = (action: Parameters<typeof requestAccountAction>[0]) => {
    flushSync(() => setOpen(false));
    requestAccountAction(action);
  };

  const selectTour = () => {
    setOpen(false);
    buttonRef.current?.focus();
    onOpenTour();
  };

  const selectAbout = () => {
    setOpen(false);
    buttonRef.current?.focus();
    onGoToAbout();
  };

  return (
    <div className="mobile-nav-menu" ref={containerRef}>
      <button
        type="button"
        ref={buttonRef}
        data-tour={TOUR_ANCHORS.menu}
        data-menu="menu"
        data-menu-button=""
        className={`mobile-tab mobile-nav-menu-trigger${open ? " active" : ""}`}
        aria-label="Menu — more places to go, the welcome tour and About"
        aria-expanded={open}
        aria-haspopup="menu"
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="mobile-tab-icon" aria-hidden="true">
          <Icon name="menu" />
          {(acct.isAdmin || acct.canSeeReports) && acct.untriaged > 0 && (
            <span className="mobile-tab-dot" data-testid="menu-admin-dot" title="Admin Console has items waiting" />
          )}
        </span>
        <span className="mobile-tab-label">
          Menu
          {(acct.isAdmin || acct.canSeeReports) && acct.untriaged > 0 && (
            <span className="sr-only"> ({acct.untriaged} waiting in the Admin Console)</span>
          )}
        </span>
      </button>
      {open && (
        <div className="mobile-nav-menu-dropdown" id={menuId} role="menu" ref={listRef}>
          {session && (
            <div className="mobile-nav-menu-account" data-menu="account">
              <span className="auth-avatar auth-avatar-lg" aria-hidden="true">
                {acct.real ? (acct.label ?? "?").charAt(0).toUpperCase() : <Icon name="people" />}
              </span>
              <span className="mobile-nav-menu-account-text">
                <span className="auth-current-user">{acct.label}</span>
                {acct.email && acct.hasName && <span className="auth-guest-note">{acct.email}</span>}
                {session.user.is_anonymous && <span className="auth-guest-note">Browsing as a guest</span>}
              </span>
            </div>
          )}
          {!session && (
            // No account: the phone's Sign in / Create account control, first thing in the Menu. Both
            // open the welcome screen over the app; nothing here is required to keep reading.
            <div className="mobile-nav-menu-guest" data-menu="guest-account">
              <p className="auth-benefits">Reading is open to everyone. A free account saves your notes, highlights and place.</p>
              <div className="guest-prompt-actions">
                <button type="button" role="menuitem" data-menu="guest-signup" className="guest-prompt-primary"
                  onClick={() => { setOpen(false); openAccountScreen("signup"); }}>
                  Create a free account
                </button>
                <button type="button" role="menuitem" data-menu="guest-login" className="guest-prompt-secondary"
                  onClick={() => { setOpen(false); openAccountScreen("login"); }}>
                  Sign in
                </button>
              </div>
            </div>
          )}
          {rows.length > 0 && <div className="mobile-nav-menu-separator" role="separator" />}
          {rows.map((row) => {
            const inTesting = !!rowFeature(row)?.inTesting;
            // The one row that is not a bottom-bar destination — see ROWS above. It never carries
            // aria-current: `current` is a MobileTabKey, and while the reader is on the Archaeology
            // shelf the destination they are actually in is Articles, which is the row that says so.
            if (row.kind === "archaeology") {
              return (
                <button
                  key="archaeology"
                  data-menu="archaeology"
                  type="button"
                  role="menuitem"
                  className="mobile-nav-menu-item"
                  onClick={selectArchaeology}
                >
                  <span className="mobile-nav-menu-icon" aria-hidden="true">
                    <Icon name="archaeology" />
                  </span>
                  <span className="mobile-nav-menu-label">
                    Archaeology
                    <TestingMarker show={inTesting} />
                  </span>
                </button>
              );
            }
            const key = row.key;
            const { label, icon } = MOBILE_TAB_META[key];
            const isCurrent = !aboutOpen && key === current;
            return (
              <button
                key={key}
                data-menu={key}
                type="button"
                role="menuitem"
                className={`mobile-nav-menu-item${isCurrent ? " active" : ""}`}
                aria-current={isCurrent ? "page" : undefined}
                onClick={() => select(key)}
              >
                <span className="mobile-nav-menu-icon" aria-hidden="true">
                  <Icon name={icon} />
                </span>
                <span className="mobile-nav-menu-label">
                  {label}
                  <TestingMarker show={inTesting} />
                </span>
              </button>
            );
          })}
          {rows.length > 0 && <div className="mobile-nav-menu-separator" role="separator" />}
          {session && (
            <>
              {/* These rows keep the avatar menu's own class names (auth-menu-item, auth-signout) so
                  every script and style that found them there still does; the phone block at the end
                  of App.css restyles them as menu rows. */}
              <button type="button" role="menuitem" data-menu="settings" className="mobile-nav-menu-item auth-menu-item"
                onClick={() => { setOpen(false); onOpenSettings(); }}>
                <span className="mobile-nav-menu-icon" aria-hidden="true"><Icon name="settings" /></span>
                <span className="mobile-nav-menu-label">Settings</span>
              </button>
              {acct.canSeeReports && !acct.isAdmin && (
                <button type="button" role="menuitem" data-menu="reports" className="mobile-nav-menu-item auth-menu-item" onClick={() => account("reports")}>
                  <span className="mobile-nav-menu-icon" aria-hidden="true"><Icon name="flag" /></span>
                  <span className="mobile-nav-menu-label">Reports</span>
                  {acct.untriaged > 0 && <span className="panel-menu-item-badge">{acct.untriaged}</span>}
                </button>
              )}
              {acct.isAdmin && (
                <button type="button" role="menuitem" data-menu="admin" className="mobile-nav-menu-item auth-menu-item" onClick={() => account("admin")}>
                  <span className="mobile-nav-menu-icon" aria-hidden="true"><Icon name="shield" /></span>
                  <span className="mobile-nav-menu-label">Admin Console</span>
                  {acct.untriaged > 0 && <span className="panel-menu-item-badge">{acct.untriaged}</span>}
                </button>
              )}
              {onOpenReadingPlans && (
                <button type="button" role="menuitem" data-menu="reading-plans" className="mobile-nav-menu-item auth-menu-item"
                  onClick={() => { setOpen(false); onOpenReadingPlans(); }}>
                  <span className="mobile-nav-menu-icon" aria-hidden="true"><Icon name="calendar" /></span>
                  <span className="mobile-nav-menu-label">Reading Plans</span>
                </button>
              )}
              <button type="button" role="menuitem" data-menu="report" className="mobile-nav-menu-item auth-menu-item" onClick={() => account("report")}>
                <span className="mobile-nav-menu-icon" aria-hidden="true"><Icon name="flag" /></span>
                <span className="mobile-nav-menu-label">Report a Problem or Suggest a Feature</span>
              </button>
              {SOCIAL_CONNECTIONS_ENABLED && (
                <button type="button" role="menuitem" data-menu="safety" className="mobile-nav-menu-item auth-menu-item" onClick={() => account("safety")}>
                  <span className="mobile-nav-menu-icon" aria-hidden="true"><Icon name="shield" /></span>
                  <span className="mobile-nav-menu-label">Safety &amp; Contact</span>
                </button>
              )}
            </>
          )}
          {!session && (
            <button type="button" role="menuitem" data-menu="settings" className="mobile-nav-menu-item auth-menu-item"
              onClick={() => { setOpen(false); onOpenSettings(); }}>
              <span className="mobile-nav-menu-icon" aria-hidden="true"><Icon name="settings" /></span>
              <span className="mobile-nav-menu-label">Settings</span>
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            data-menu="tour"
            className="mobile-nav-menu-item mobile-nav-menu-tour"
            onClick={selectTour}
          >
            <span className="mobile-nav-menu-icon" aria-hidden="true">
              <Icon name="play" />
            </span>
            <span className="mobile-nav-menu-label">Welcome tour</span>
          </button>
          <button
            type="button"
            role="menuitem"
            data-menu="about"
            className={`mobile-nav-menu-item mobile-nav-menu-about${aboutOpen ? " active" : ""}`}
            aria-current={aboutOpen ? "page" : undefined}
            onClick={selectAbout}
          >
            <span className="mobile-nav-menu-icon" aria-hidden="true">
              <Icon name="info" />
            </span>
            <span className="mobile-nav-menu-label">{ABOUT_TITLE}</span>
          </button>
          {session && (
            <button type="button" role="menuitem" data-menu="sign-out" className="mobile-nav-menu-item auth-menu-item auth-signout" onClick={() => account("signout")}>
              <span className="mobile-nav-menu-label">Log Out</span>
            </button>
          )}
          <SocialLinks className="mobile-nav-menu-social" />
        </div>
      )}
    </div>
  );
}
