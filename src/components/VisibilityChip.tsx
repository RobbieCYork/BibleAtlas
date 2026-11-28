import { useEffect, useRef, useState } from "react";
import Icon, { type IconName } from "./Icon";
import { VISIBILITY_HINTS, VISIBILITY_LABELS, type VisibilityLevel } from "../lib/profilePrivacy";

export const VISIBILITY_ICONS: Record<VisibilityLevel, IconName> = {
  public: "globe",
  friends: "players",
  only_me: "lock",
};

/** Matches .visibility-menu's min-width in App.css. */
const MENU_WIDTH = 200;

/** One small tappable chip beside a profile field: its icon says who can see the field, a tap opens
 * a compact menu of the allowed levels. Icon-only on purpose so every row stays one line at 375px;
 * the full words are in the menu and in the accessible name. */
export default function VisibilityChip({
  level,
  onChange,
  options = ["public", "friends", "only_me"],
  fieldLabel,
  disabled,
}: {
  level: VisibilityLevel;
  onChange: (next: VisibilityLevel) => void;
  options?: VisibilityLevel[];
  fieldLabel: string;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  /** Which edge of the chip the menu hangs from: the menu opens toward whichever side has room, so
   * a chip near the left of a narrow screen never pushes it off the edge. */
  const [alignLeft, setAlignLeft] = useState(false);
  const ref = useRef<HTMLSpanElement | null>(null);

  const toggle = () => {
    if (!open && ref.current) {
      const r = ref.current.getBoundingClientRect();
      setAlignLeft(r.right < MENU_WIDTH + 8);
    }
    setOpen((o) => !o);
  };

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | TouchEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("touchstart", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("touchstart", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  return (
    <span className="visibility-chip-wrap" ref={ref}>
      <button
        type="button"
        className={`visibility-chip visibility-chip-${level}`}
        onClick={toggle}
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`${fieldLabel}: ${VISIBILITY_LABELS[level]}. Change who can see it`}
        title={VISIBILITY_LABELS[level]}
      >
        <Icon name={VISIBILITY_ICONS[level]} />
      </button>
      {open && (
        <span className={`visibility-menu ${alignLeft ? "visibility-menu-left" : ""}`} role="menu">
          {options.map((opt) => (
            <button
              key={opt}
              type="button"
              role="menuitemradio"
              aria-checked={opt === level}
              className={`visibility-menu-item ${opt === level ? "visibility-menu-item-active" : ""}`}
              onClick={() => {
                setOpen(false);
                if (opt !== level) onChange(opt);
              }}
            >
              <Icon name={VISIBILITY_ICONS[opt]} inline />
              <span className="visibility-menu-label">{VISIBILITY_LABELS[opt]}</span>
              <span className="visibility-menu-hint">{VISIBILITY_HINTS[opt]}</span>
            </button>
          ))}
        </span>
      )}
    </span>
  );
}
