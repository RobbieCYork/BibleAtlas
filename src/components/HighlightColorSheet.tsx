import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import {
  COLOR_GRID,
  GRID_COLS,
  MIN_OPACITY,
  encodeCustomColor,
  hexToRgb,
  parseHexInput,
  parseHighlightColor,
} from "../lib/highlightColor";
import { initialRecent, loadRecentColors, rememberRecentColor } from "../lib/recentHighlightColors";
import type { CustomHighlightColor } from "../lib/supabase";
import { SlidersPanel, SpectrumPanel } from "./HighlightColorPanels";

interface Props {
  /** Colour already on the selected range (hex) and its opacity, to preselect. */
  initialHex: string | null;
  initialOpacity: number;
  /** True when the selected range already wears a highlight, so a Remove action is offered. */
  hasHighlight: boolean;
  /** Signed-in user, whose own highlights supply the "Recent" row across devices. */
  userId?: string | null;
  onApply: (color: string) => void;
  onRemove: () => void;
  onClose: () => void;
}

const TABS = [
  { id: "grid", label: "Grid" },
  { id: "spectrum", label: "Spectrum" },
  { id: "sliders", label: "Sliders" },
] as const;
type TabId = (typeof TABS)[number]["id"];

/** The screen eyedropper (Chromium desktop only; not in Safari or Firefox, so the button is not drawn
 * there). Not in TypeScript's DOM types. */
type EyeDropperCtor = new () => { open: () => Promise<{ sRGBHex: string }> };
const getEyeDropper = () => (window as Window & { EyeDropper?: EyeDropperCtor }).EyeDropper;

/** The "Colors" sheet behind the rainbow button: Grid / Spectrum / Sliders tabs, an opacity slider, a
 * recent colours and (where the browser has one) an eyedropper. Nothing is written to a
 * highlight until "Highlight" is pressed. */
export default function HighlightColorSheet({ initialHex, initialOpacity, hasHighlight, userId, onApply, onRemove, onClose }: Props) {
  const titleId = useId();
  const [hex, setHex] = useState<string | null>(initialHex ? initialHex.toLowerCase() : null);
  const [opacity, setOpacity] = useState(Math.max(MIN_OPACITY, initialOpacity));
  const [tab, setTab] = useState<TabId>("grid");
  const [recent, setRecent] = useState<CustomHighlightColor[]>(initialRecent);
  const [picking, setPicking] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);

  const encoded = hex ? encodeCustomColor(hex, opacity) : null;
  const EyeDropper = getEyeDropper();
  // With no preview box, the Highlight button wears the chosen colour (dark or light text for contrast).
  const tint: CSSProperties | undefined = hex
    ? (() => {
        const [r, g, b] = hexToRgb(hex);
        const dark = (0.299 * r + 0.587 * g + 0.114 * b) / 255 < 0.55 && opacity >= 50;
        return {
          background: `rgba(${r}, ${g}, ${b}, ${opacity / 100})`,
          borderColor: hex,
          color: dark ? "#fff" : "#1a1a1a",
        };
      })()
    : undefined;

  useEffect(() => {
    let live = true;
    void loadRecentColors(userId).then((r) => live && setRecent(r));
    return () => {
      live = false;
    };
  }, [userId]);

  const pickFromScreen = async () => {
    if (!EyeDropper) return;
    // The backdrop's dimming is lifted while picking, or every colour behind it would sample darker.
    setPicking(true);
    try {
      const picked = parseHexInput((await new EyeDropper().open()).sRGBHex);
      if (picked) setHex(picked);
    } catch {
      /* cancelled */
    } finally {
      setPicking(false);
    }
  };

  const onTabKey = (e: React.KeyboardEvent, index: number) => {
    const to = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: TABS.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    const next = TABS[(to + TABS.length) % TABS.length].id;
    setTab(next);
    dialogRef.current?.querySelector<HTMLElement>(`[data-tab="${next}"]`)?.focus();
  };

  // Move focus into the dialog on open (the selected swatch, else the first) and hand it back to
  // whatever opened it on close.
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const target = gridRef.current?.querySelector<HTMLElement>('[tabindex="0"]');
    target?.focus({ preventScroll: true });
    return () => opener?.focus?.({ preventScroll: true });
  }, []);

  const selectedIndex = hex ? COLOR_GRID.findIndex((s) => s.hex === hex) : -1;
  const tabbableIndex = selectedIndex >= 0 ? selectedIndex : 0;

  const moveFocus = (to: number) => {
    const buttons = gridRef.current?.querySelectorAll<HTMLElement>('[role="radio"]');
    buttons?.[Math.max(0, Math.min(COLOR_GRID.length - 1, to))]?.focus();
  };

  const onGridKey = (e: React.KeyboardEvent, index: number) => {
    const step: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: GRID_COLS, ArrowUp: -GRID_COLS };
    if (e.key in step) {
      e.preventDefault();
      moveFocus(index + step[e.key]);
    } else if (e.key === "Home") {
      e.preventDefault();
      moveFocus(0);
    } else if (e.key === "End") {
      e.preventDefault();
      moveFocus(COLOR_GRID.length - 1);
    }
  };

  // Escape closes only this sheet (stopPropagation keeps the verse sheet's own Escape handler from
  // also dismissing the selection); Tab is trapped inside the dialog.
  const onDialogKey = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      e.nativeEvent.stopImmediatePropagation();
      onClose();
      return;
    }
    if (e.key !== "Tab") return;
    const focusable = Array.from(
      dialogRef.current?.querySelectorAll<HTMLElement>('button:not([disabled]), input, [tabindex="0"]') ?? []
    ).filter((el) => el.tabIndex >= 0);
    if (focusable.length === 0) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  return (
    <div className={`hl-colors-backdrop${picking ? " is-picking" : ""}`} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={dialogRef}
        className="hl-colors-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDown={onDialogKey}
      >
        <div className="hl-colors-head">
          <button type="button" className="hl-colors-iconbtn hl-colors-close" onClick={onClose} aria-label="Close colors">
            <span aria-hidden="true">×</span>
          </button>
          <h2 id={titleId}>Colors</h2>
          {EyeDropper && (
            <button
              type="button"
              className="hl-colors-iconbtn hl-colors-eyedropper"
              onClick={pickFromScreen}
              aria-label="Pick a color from the screen"
              title="Pick a color from the screen"
            >
              <svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="m14 7 3 3M12.5 8.5 4 17v3h3l8.5-8.5" />
                <path d="m13 6 1.5-1.5a2.8 2.8 0 0 1 4 0l1 1a2.8 2.8 0 0 1 0 4L18 11Z" fill="currentColor" />
              </svg>
            </button>
          )}
        </div>

        <div className="hl-colors-tabs" role="tablist" aria-label="Color picker type">
          {TABS.map((t, i) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              id={`${titleId}-tab-${t.id}`}
              data-tab={t.id}
              aria-selected={tab === t.id}
              aria-controls={tab === t.id ? `${titleId}-panel` : undefined}
              tabIndex={tab === t.id ? 0 : -1}
              onClick={() => setTab(t.id)}
              onKeyDown={(e) => onTabKey(e, i)}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="hl-colors-panel" id={`${titleId}-panel`} role="tabpanel" aria-labelledby={`${titleId}-tab-${tab}`}>
          {tab === "grid" && (
            <div ref={gridRef} className="hl-colors-grid" role="radiogroup" aria-label="Highlight color">
              {COLOR_GRID.map((s, i) => (
                <button
                  key={i}
                  type="button"
                  role="radio"
                  aria-checked={s.hex === hex}
                  aria-label={s.label}
                  title={s.label}
                  tabIndex={i === tabbableIndex ? 0 : -1}
                  className={`hl-colors-swatch${s.hex === hex ? " is-selected" : ""}`}
                  style={{ background: s.hex }}
                  onClick={() => setHex(s.hex)}
                  onKeyDown={(e) => onGridKey(e, i)}
                />
              ))}
            </div>
          )}
          {tab === "spectrum" && <SpectrumPanel hex={hex} onPick={setHex} />}
          {tab === "sliders" && <SlidersPanel hex={hex} onPick={setHex} />}
        </div>

        <div className="hl-colors-opacity">
          <label htmlFor={`${titleId}-opacity`}>Opacity</label>
          <input
            id={`${titleId}-opacity`}
            type="range"
            min={MIN_OPACITY}
            max={100}
            step={1}
            value={opacity}
            onChange={(e) => setOpacity(Number(e.target.value))}
            aria-valuetext={`${opacity} percent`}
          />
          <output htmlFor={`${titleId}-opacity`} className="hl-colors-opacity-value">
            {opacity}%
          </output>
        </div>

        {recent.length > 0 && (
          <div className="hl-colors-recent" role="group" aria-label="Recent colors">
            <span className="hl-colors-recent-label">Recent</span>
            {recent.map((c) => {
              const p = parseHighlightColor(c);
              if (p.kind !== "custom") return null;
              return (
                <button
                  key={c}
                  type="button"
                  className="hl-colors-saved-swatch"
                  aria-pressed={c === encoded}
                  aria-label={`Recent color ${p.hex.toUpperCase()}, ${p.opacity}% opacity`}
                  title={`${p.hex.toUpperCase()} · ${p.opacity}%`}
                  style={{ "--hl-saved": `rgba(${hexToRgb(p.hex).join(", ")}, ${p.opacity / 100})` } as CSSProperties}
                  onClick={() => {
                    setHex(p.hex);
                    setOpacity(Math.max(MIN_OPACITY, p.opacity));
                  }}
                />
              );
            })}
          </div>
        )}

        <div className="hl-colors-actions">
          {hasHighlight && (
            <button type="button" className="hl-colors-remove" onClick={onRemove}>
              Remove highlight
            </button>
          )}
          <button type="button" className="hl-colors-confirm" disabled={!encoded}
            style={tint}
            onClick={() => {
              if (!encoded) return;
              rememberRecentColor(encoded);
              onApply(encoded);
            }}
          >
            Highlight
          </button>
        </div>
      </div>
    </div>
  );
}
