/**
 * A short notice that something the reader just did was not saved.
 *
 * Writes used to fail with nothing but a console line: tap a highlight colour, and if the request
 * was refused or never went out, nothing happened and nothing said why (2026-11-30). Plain DOM, so
 * any data path can call it without threading state through the component tree.
 */
const ID = "save-failed-notice";
let timer: number | undefined;

export function showSaveFailed(what: string): void {
  if (typeof document === "undefined") return;
  const text = navigator.onLine
    ? `${what} wasn't saved. Check your connection and try again; if it keeps happening, sign out and back in.`
    : `${what} wasn't saved because you're offline.`;
  let el = document.getElementById(ID);
  if (!el) {
    el = document.createElement("div");
    el.id = ID;
    el.setAttribute("role", "alert");
    Object.assign(el.style, {
      position: "fixed",
      left: "16px",
      right: "16px",
      bottom: "calc(env(safe-area-inset-bottom, 0px) + 84px)",
      margin: "0 auto",
      maxWidth: "420px",
      zIndex: "10050",
      padding: "12px 14px",
      borderRadius: "10px",
      background: "#2b2118",
      color: "#fff",
      font: "500 14px/1.4 system-ui, -apple-system, sans-serif",
      boxShadow: "0 6px 24px rgba(0,0,0,0.3)",
    } satisfies Partial<CSSStyleDeclaration>);
    el.addEventListener("click", () => el?.remove());
    document.body.appendChild(el);
  }
  el.textContent = text;
  window.clearTimeout(timer);
  timer = window.setTimeout(() => document.getElementById(ID)?.remove(), 6000);
}
