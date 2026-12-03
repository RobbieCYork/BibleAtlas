import { useLayoutEffect, useRef } from "react";
import { abbreviateReference } from "../data/bibleBooks";

/**
 * A scripture reference that always fits on one line, never with an ellipsis: the full name when it
 * fits ("2 Thessalonians 3"), the SBL-style abbreviation when it does not ("2 Thess 3").
 *
 * It is measured, not guessed, because what fits depends on the skin's font, the reader's text size
 * and the row's width, and a breakpoint can only know one of those. Both spellings are in the DOM;
 * `data-compact` on the wrapper picks which is displayed (CSS in App.css), toggled imperatively so
 * there is no React state to loop on. Each pass tries the full name first, then, only if it is clipped,
 * the abbreviation, and only if that is still clipped, the abbreviation at a smaller size.
 */
export default function FitLabel({ reference }: { reference: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const abbr = abbreviateReference(reference);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (abbr === reference) return;
    const fit = () => {
      delete el.dataset.compact;
      el.style.removeProperty("font-size");
      if (el.scrollWidth <= el.clientWidth + 0.5) return;
      el.dataset.compact = "";
      // Last resort, for a display face at the largest text sizes: the abbreviation still does not
      // fit, so shrink its type just enough that the chapter number is never the part that is cut.
      // Stepped, not one proportional jump: letter-spacing in the display skins is fixed in px, so the
      // text does not shrink in step with the font.
      let fs = parseFloat(getComputedStyle(el).fontSize);
      while (el.scrollWidth > el.clientWidth + 0.5 && fs > 11) {
        fs *= 0.95;
        el.style.fontSize = `${fs}px`;
      }
    };
    fit();
    const ro = new ResizeObserver(fit);
    const nav = el.closest(".bible-passage-nav") ?? el.parentElement;
    if (nav) ro.observe(nav);
    const mo = new MutationObserver(fit);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-skin", "style", "class", "data-text-size"] });
    window.addEventListener("resize", fit);
    void document.fonts?.ready.then(fit);
    return () => {
      ro.disconnect();
      mo.disconnect();
      window.removeEventListener("resize", fit);
    };
  }, [reference, abbr]);

  if (abbr === reference) return <span className="bible-passage-title-label">{reference}</span>;
  return (
    <span ref={ref} className="bible-passage-title-label">
      <span className="bible-ref-full">{reference}</span>
      <span className="bible-ref-abbr" aria-hidden="true">{abbr}</span>
    </span>
  );
}
