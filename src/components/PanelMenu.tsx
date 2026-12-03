import { Fragment, useEffect, useId, useRef, useState } from "react";
import Icon, { type IconName } from "./Icon";
import { TestingMarker } from "./FeatureRelease";
import { useFeature, SOCIAL_CONNECTIONS_ENABLED, ARCHAEOLOGY_MENU_ROW_VISIBLE, type FeatureVisibility } from "../lib/features";
import { ABOUT_TITLE } from "../data/aboutPage";
import { TOUR_ANCHORS } from "../data/welcomeTour";

/** The panel slots the layout can show. There is deliberately no separate "details" slot: a single
 * article (a place/person/topic/POI/timeline event) is a *state* of the Articles panel, not a panel
 * of its own — see App.tsx's `showArticle`. */
export type PanelKey = "map" | "bible" | "notes" | "friends" | "articles";

/** The full-area takeovers this menu can navigate to. Not PanelKeys, and deliberately not modelled
 * as such: Timeline, Games and My Profile render outside the panel system (see App.tsx), cover the
 * whole work area, and are mutually exclusive with each other. */
export type DestinationKey = "timeline" | "profile" | "games";

interface PanelMenuProps {
  panels: Record<PanelKey, boolean>;
  onToggle: (key: PanelKey) => void;
  /** Pending incoming friend requests — shown as a badge on the Social row (and the menu button
   * itself) so a new request is noticeable without opening the Social panel first. */
  friendsBadgeCount?: number;
  /** The panel most recently auto-closed by App's 3-panel LRU cap — named briefly in the caption so
   * a checkbox flipping off on its own reads as "made room," not a misclick or a broken toggle. */
  lastAutoClosed?: { key: PanelKey; nonce: number } | null;
  /** Which takeover is on screen right now, or null when the panels are. */
  activeDestination?: DestinationKey | null;
  /** Go to a takeover. App owns the routing (it has to leave whichever other takeover is up first). */
  onNavigate?: (key: DestinationKey) => void;
  /** Leave the current takeover and return to the panels — what picking the already-open
   * destination does, mirroring the old footer strip's "click the active one again to close". */
  onLeaveDestination?: () => void;
  /** Go to Archaeology — the one "Go to" row that is not a takeover. App opens the Articles panel
   * and sends it to its Archaeology section; see `openArchaeology` there. */
  onGoToArchaeology?: () => void;
  /** True while the About page is on screen. */
  aboutOpen: boolean;
  /** Open the About Capstone Bible page, or close it when it is already on screen. */
  onToggleAbout: () => void;
  /** Open the welcome tour (components/WelcomeTour.tsx) over whatever is on screen. */
  onOpenTour: () => void;
  /** Whether this account has a profile page, i.e. is not a guest. My Profile has no Testing/Live
   * stage: it is listed in both views, as the phone's tab and menu row are. */
  hasProfile: boolean;
}

const PANEL_LABELS: Record<PanelKey, string> = {
  bible: "Bible",
  map: "Map",
  notes: "My Notes",
  // Labelled "Social" (not "Friends") to match the mobile tab bar's name for this same destination —
  // one name for one place on both platforms. The `friends` key itself stays as-is: it's the
  // PanelKey/localStorage identity, not copy. Friends/Groups/Messages remain the names of the three
  // lists *inside* the destination.
  friends: "Social",
  // One row for the whole article destination — it opens the browse/search list, and shows a single
  // article in that same slot once one is picked (map pin, in-text link, or a row in the list). It
  // used to be two rows ("Article", greyed out until something was selected, plus "Articles"), which
  // read as a duplicate with one half permanently unavailable.
  articles: "Articles",
};

/** Bible/Map above the rule, the content panels below — the visual split (plus the caption
 * under the list) hints that these aren't free-for-all checkboxes: only 3 panels fit at once,
 * so in practice the lower group trades places while Bible and Map usually stay put. */
const PANEL_GROUPS: PanelKey[][] = [
  ["bible", "map"],
  ["articles", "notes", "friends"],
];

/** What the "Go to" group offers, in render order. Icons match the mobile tab bar / MobileNavMenu
 * for these same destinations (lib/mobileTabs.tsx) so one place keeps one face on both platforms,
 * and this order matches the mobile menu's too.
 *
 * Archaeology sits directly below Timeline because that is where the owner asked for it, and it
 * earns the position: it is the other way into history, and the reader who has just been offered a
 * timeline is the reader most likely to want the objects the timeline is built out of.
 *
 * It is the one row here that is NOT a takeover — it opens the Articles panel at its Archaeology
 * section rather than covering the work area — which is why `key` is a union rather than a
 * DestinationKey, and why it never carries `aria-current`: there is no state in which the reader is
 * "in" Archaeology and this row means "leave it". Everything else about the row (the leading mark,
 * the trailing "→" that reads as travel, the keyboard behaviour) is deliberately
 * identical to its two neighbours, because from the reader's side it does the same thing they do:
 * it takes you somewhere. */
const GO_TO_ROWS: { key: DestinationKey | "archaeology"; label: string; icon: IconName }[] = [
  { key: "timeline", label: "Timeline", icon: "timeline" },
  { key: "archaeology", label: "Archaeology", icon: "archaeology" },
  { key: "games", label: "Games", icon: "games" },
  { key: "profile", label: "My Profile", icon: "social" },
];

/** The desktop header's hamburger.
 *
 * It carries two genuinely different kinds of entry, and says so rather than flattening them:
 *
 *  - **Panels** are checkboxes. Multi-select, capped at three, order-independent — "show me Bible
 *    and Map at once". They keep their existing behaviour and their cap caption verbatim.
 *  - **Go to** rows are buttons, not checkboxes. Timeline, Games and My Profile are full-area
 *    takeovers (App.tsx), single-select, mutually exclusive, and they cover the
 *    panels rather than joining them. You don't have Timeline open *alongside* Bible — you go to
 *    it. A checkbox would promise a fourth simultaneous panel that cannot exist.
 *
 * So they sit in a separate labelled group below a rule, with a leading icon and a trailing "→" that reads as travel.
 * The one on screen is marked `aria-current="page"` and picking it again returns to the panels.
 *
 * Archaeology is the exception to the second bullet and only to it: a "Go to" row that opens a
 * panel. See GO_TO_ROWS for why it is still a row here and not a seventh checkbox — it names a
 * SHELF inside the Articles panel, not a panel, and a checkbox would offer to open something that
 * has no independent existence to open.
 */
export default function PanelMenu({
  panels,
  onToggle,
  friendsBadgeCount = 0,
  lastAutoClosed = null,
  activeDestination = null,
  onNavigate,
  onLeaveDestination,
  onGoToArchaeology,
  aboutOpen,
  onToggleAbout,
  onOpenTour,
  hasProfile,
}: PanelMenuProps) {
  const [open, setOpen] = useState(false);
  // Swaps the caption to name the auto-closed panel for a few seconds, then falls back to the
  // standing "up to 3 panels" hint. Re-runs per nonce so back-to-back evictions restart the timer.
  const [showAutoClosed, setShowAutoClosed] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const menuId = useId();
  // Feature stages (lib/features.ts). A Testing feature's rows are simply not drawn for anyone who
  // can't see it; for the owner in Test view they carry the orange marker.
  const timelineFeature = useFeature("timeline");
  const gamesFeature = useFeature("games_trivia");
  const articlesFeature = useFeature("library_articles");
  const goToFeature: Record<DestinationKey | "archaeology", FeatureVisibility> = {
    timeline: timelineFeature,
    profile: { visible: hasProfile, inTesting: false },
    games: gamesFeature,
    // Archaeology is a shelf of the Articles panel, so it follows Articles' stage.
    archaeology: articlesFeature,
  };
  const panelFeature = (key: PanelKey): FeatureVisibility | null => (key === "articles" ? articlesFeature : null);

  useEffect(() => {
    if (!lastAutoClosed) return;
    setShowAutoClosed(true);
    const timer = setTimeout(() => setShowAutoClosed(false), 4000);
    return () => clearTimeout(timer);
  }, [lastAutoClosed]);

  useEffect(() => {
    if (!open) return;
    const handleClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    // Escape closes and hands focus back to the trigger, so keyboard users aren't left with the
    // cursor parked inside a dropdown that has just unmounted.
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener("mousedown", handleClick);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleClick);
      document.removeEventListener("keydown", handleKey);
    };
  }, [open]);

  const selectGoTo = (key: DestinationKey | "archaeology") => {
    setOpen(false);
    buttonRef.current?.focus();
    if (key === "archaeology") onGoToArchaeology?.();
    else if (key === activeDestination) onLeaveDestination?.();
    else onNavigate?.(key);
  };

  const selectTour = () => {
    setOpen(false);
    buttonRef.current?.focus();
    onOpenTour();
  };

  const selectAbout = () => {
    setOpen(false);
    buttonRef.current?.focus();
    onToggleAbout();
  };

  return (
    <div className="panel-menu" ref={containerRef}>
      <button
        type="button"
        ref={buttonRef}
        data-tour={TOUR_ANCHORS.menu}
        className="panel-menu-button"
        onClick={() => setOpen((o) => !o)}
        aria-label="Menu — show or hide panels, or go to Timeline, Games or My Profile"
        aria-expanded={open}
        aria-haspopup="menu"
        aria-controls={open ? menuId : undefined}
      >
        <Icon name="menu" />
        {SOCIAL_CONNECTIONS_ENABLED && friendsBadgeCount > 0 && <span className="panel-menu-badge" aria-hidden="true" />}
      </button>
      {open && (
        <div className="panel-menu-dropdown" id={menuId}>
          <div className="panel-menu-group" role="group" aria-label="Panels">
            <p className="panel-menu-heading">Panels</p>
            {PANEL_GROUPS.map((group, groupIndex) => (
              <Fragment key={groupIndex}>
                {groupIndex > 0 && <div className="panel-menu-separator" role="separator" />}
                {group.filter((key) => (key !== "friends" || SOCIAL_CONNECTIONS_ENABLED) && panelFeature(key)?.visible !== false).map((key) => (
                  <label key={key} data-menu={key} className="panel-menu-item">
                    <input type="checkbox" checked={panels[key]} onChange={() => onToggle(key)} />
                    {PANEL_LABELS[key]}
                    <TestingMarker show={!!panelFeature(key)?.inTesting} />
                    {key === "friends" && friendsBadgeCount > 0 && (
                      <span className="panel-menu-item-badge">{friendsBadgeCount}</span>
                    )}
                  </label>
                ))}
              </Fragment>
            ))}
            <p className="panel-menu-caption" aria-live="polite">
              {showAutoClosed && lastAutoClosed
                ? `${PANEL_LABELS[lastAutoClosed.key]} closed to make room`
                : "Up to 3 panels can be open at once"}
            </p>
          </div>
          <div className="panel-menu-separator panel-menu-separator-strong" role="separator" />
          <div className="panel-menu-group" role="group" aria-label="Go to">
            <p className="panel-menu-heading">Go to</p>
            {GO_TO_ROWS.filter(({ key }) => (key !== "archaeology" || ARCHAEOLOGY_MENU_ROW_VISIBLE) && goToFeature[key].visible).map(({ key, label, icon }) => {
              const isCurrent = key === activeDestination;
              return (
                <button
                  key={key}
                  data-menu={key}
                  type="button"
                  className={`panel-menu-link${isCurrent ? " active" : ""}`}
                  aria-current={isCurrent ? "page" : undefined}
                  aria-label={isCurrent ? `${label} — on screen now; return to panels` : undefined}
                  onClick={() => selectGoTo(key)}
                >
                  <span className="panel-menu-link-icon">
                    <Icon name={icon} />
                  </span>
                  <span className="panel-menu-link-text">
                    <span className="panel-menu-link-label">
                      {label}
                      <TestingMarker show={goToFeature[key].inTesting} />
                    </span>
                    {/* No standing subtitle under each row — Robbie, 2026-12-01: "why are there
                        explanations under Timelines, games and my profile?" Only the on-screen hint
                        remains, same as the About row below. */}
                    {isCurrent && <span className="panel-menu-link-blurb">On screen — return to panels</span>}
                  </span>
                  <span className="panel-menu-link-go" aria-hidden="true">
                    {isCurrent ? "✓" : "→"}
                  </span>
                </button>
              );
            })}
          </div>
          <div className="panel-menu-separator panel-menu-separator-strong" role="separator" />
          <button type="button" data-menu="tour" className="panel-menu-link panel-menu-tour" onClick={selectTour}>
            <span className="panel-menu-link-icon">
              <Icon name="play" />
            </span>
            <span className="panel-menu-link-text">
              <span className="panel-menu-link-label">Welcome tour</span>
            </span>
            <span className="panel-menu-link-go" aria-hidden="true">
              →
            </span>
          </button>
          <button
            type="button"
            data-menu="about"
            className={`panel-menu-link panel-menu-about${aboutOpen ? " active" : ""}`}
            aria-current={aboutOpen ? "page" : undefined}
            aria-label={aboutOpen ? `${ABOUT_TITLE} — on screen now; return to panels` : undefined}
            onClick={selectAbout}
          >
            <span className="panel-menu-link-icon">
              <Icon name="info" />
            </span>
            <span className="panel-menu-link-text">
              <span className="panel-menu-link-label">{ABOUT_TITLE}</span>
              {aboutOpen && <span className="panel-menu-link-blurb">On screen — return to panels</span>}
            </span>
            <span className="panel-menu-link-go" aria-hidden="true">
              {aboutOpen ? "✓" : "→"}
            </span>
          </button>
        </div>
      )}
    </div>
  );
}
