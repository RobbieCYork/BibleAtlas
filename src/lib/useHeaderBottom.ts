import { useEffect, useState } from "react";

/** Where the visible app header ends, in px from the top of the viewport, or null when there is no
 * header on screen. Lets a fixed banner sit just under the header on a phone instead of covering it. */
export function useHeaderBottom(active: boolean): number | null {
  const [bottom, setBottom] = useState<number | null>(null);
  useEffect(() => {
    if (!active) return;
    const measure = () => {
      const headers = [...document.querySelectorAll<HTMLElement>("header, .app-header")].filter((el) => {
        const r = el.getBoundingClientRect();
        return r.height > 0 && r.top <= 1 && r.bottom > 0;
      });
      const b = headers.reduce((max, el) => Math.max(max, el.getBoundingClientRect().bottom), 0);
      setBottom(b > 0 ? Math.round(b) : null);
    };
    measure();
    const t = window.setTimeout(measure, 400);
    window.addEventListener("resize", measure);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("resize", measure);
    };
  }, [active]);
  return bottom;
}
