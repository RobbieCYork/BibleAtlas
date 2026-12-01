import { useEffect, useSyncExternalStore } from "react";
import { supabase, storedSession } from "./supabase";

/* ============================================================================
 * Visual skins — a normal feature for every signed-in reader (2026-11).
 *
 * A skin is a set of CSS-variable and component overrides in skins.css, switched on by a
 * `data-skin` attribute on <html>. The default look has NO skin attribute, so it is byte-for-byte
 * the stylesheet that shipped before this file existed.
 *
 * THE RULE
 * ----------------------------------------------------------------------------
 *     active skin = signed in (a real account, not a guest) ? stored choice : null
 *
 * Choosing happens in Settings → Theme (SkinPicker, components/SkinPicker.tsx). Signed-out
 * visitors, guests and the sign-in gate are never skinned: they get the default look, whatever a
 * previous visitor left in localStorage.
 *
 * Persistence is per device, in localStorage; that is what applies the skin. Since sql/062 the choice is
 * ALSO reported to the server (set_my_skin, own row only) so the Admin Console can count users per Theme;
 * the server copy is never read back to apply anything. Every localStorage access is try/catch'd and an
 * unknown stored value reads as "default" (fail safe).
 *
 * FONTS
 * ----------------------------------------------------------------------------
 * Skin fonts are SELF-HOSTED (public/fonts/skins.css + woff2, SIL OFL). Nothing is requested from
 * Google. The stylesheet is injected only while a skin is active, and each family's files are only
 * fetched by the browser when an element actually uses that family, so a reader on Default (or on
 * one skin) downloads none of the other skins' fonts.
 *
 * THEME INTERPLAY
 * ----------------------------------------------------------------------------
 * The app's palettes are light/dark (`data-theme`) and some rules key off it. A skin is one fixed
 * mode, so while it is active the controller pins `data-theme` to the skin's mode (Midnight and Dark
 * are dark, the others light). There is no separate light/dark setting any more: Default is light, and
 * Dark is a Theme of its own (`plain`: the app's own dark palette, no data-skin).
 * ========================================================================== */

export type SkinId = "sticker" | "clarity" | "midnight" | "sage" | "skyreader" | "trailhead" | "highlighter" | "slate" | "dark"
  | "kapow" | "doodle" | "outpost" | "linen";
export type SkinChoice = SkinId | "default";

export interface SkinDef {
  id: SkinId;
  label: string;
  blurb: string;
  mode: "light" | "dark";
  swatch: [string, string, string];
  /** No data-skin attribute and no fonts: only the mode is pinned, so the look is exactly the app's own palette in that mode. */
  plain?: boolean;
}

export const SKINS: ReadonlyArray<SkinDef> = [
  {
    id: "sticker",
    label: "Sticker Pop",
    blurb: "Bold, playful, chunky outlines. Light.",
    mode: "light",
    swatch: ["#FFD43B", "#FF6B3D", "#2F4BFF"],
  },
  {
    id: "clarity",
    label: "Clarity",
    blurb: "Clean, calm, sage accent. Light.",
    mode: "light",
    swatch: ["#FFFFFF", "#3E7B63", "#DCEBE3"],
  },
  {
    id: "midnight",
    label: "Midnight Signal",
    blurb: "Navy and charcoal, violet and teal. Dark.",
    mode: "dark",
    swatch: ["#0B1020", "#7C5CFF", "#2DD4BF"],
  },
  {
    id: "sage",
    label: "Sage Study",
    blurb: "Warm stone, sage green and gold. Light.",
    mode: "light",
    swatch: ["#F6F8F3", "#3F6B57", "#C58B3B"],
  },
  {
    id: "skyreader",
    label: "Sky Reader",
    blurb: "Sky blue, navy and orange; big friendly type. Light.",
    mode: "light",
    swatch: ["#E6F2FF", "#1B58C9", "#FF8A1F"],
  },
  {
    id: "trailhead",
    label: "Trailhead",
    blurb: "Sunny cream, forest green, big friendly controls. Light.",
    mode: "light",
    swatch: ["#FFF6DA", "#25683F", "#FFC83D"],
  },
  {
    id: "highlighter",
    label: "Highlighter",
    blurb: "Cool grey, indigo, yellow highlighter. Light.",
    mode: "light",
    swatch: ["#F2F4FA", "#3338C9", "#FFE45C"],
  },
  {
    id: "slate",
    label: "Slate",
    blurb: "Cool granite grey and deep navy. Light.",
    mode: "light",
    swatch: ["#EEF0F2", "#1F4A7A", "#8A3D1C"],
  },
  {
    id: "dark",
    label: "Dark",
    blurb: "The standard look, in warm dark. Dark.",
    mode: "dark",
    swatch: ["#14110E", "#E5B355", "#93A2E8"],
    plain: true,
  },
  /* Kapow, Doodle, Outpost, Linen (skins-unique.css): each changes shapes, type, pins, clusters and
   * the map popup, not only colours. */
  { id: "kapow", label: "Kapow", blurb: "Comic-book ink, halftone dots, star-badge pins. Light.", mode: "light", swatch: ["#E11D2A", "#FFD400", "#00AEEF"] },
  { id: "doodle", label: "Doodle", blurb: "Scrapbook paper, washi tape, heart pins. Light.", mode: "light", swatch: ["#FFD3E6", "#C2185B", "#E5DBFF"] },
  { id: "outpost", label: "Outpost", blurb: "Field journal: kraft, stencil type, brass and olive. Light.", mode: "light", swatch: ["#CDB68E", "#4A5A23", "#B08D3C"] },
  { id: "linen", label: "Linen", blurb: "Editorial serif, linen and pressed botanicals. Light.", mode: "light", swatch: ["#EFE8DE", "#8A3A47", "#7D8B6A"] },
];

const STORAGE_KEY = "app-skin";

function isSkinId(v: unknown): v is SkinId {
  return typeof v === "string" && SKINS.some((s) => s.id === v);
}

function readStored(): SkinChoice {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    return isSkinId(v) ? v : "default";
  } catch {
    return "default";
  }
}

/** The old Settings row "Light or dark" (key "app-theme") only ever mattered on the Default look: every
 * other Theme pins its own mode. Dark is now a Theme of its own, so a reader who had chosen dark with no
 * Theme gets "Dark" and sees the same screen; anyone with a Theme keeps it. The old key is then cleared,
 * so choosing Default later means light. Runs once at load; harmless when there is nothing to migrate. */
function migrateLegacyAppearance() {
  try {
    if (localStorage.getItem("app-theme") === "dark" && !isSkinId(localStorage.getItem(STORAGE_KEY))) {
      localStorage.setItem(STORAGE_KEY, "dark");
    }
    localStorage.removeItem("app-theme");
  } catch {
    /* blocked storage: nothing to migrate */
  }
}
migrateLegacyAppearance();

let stored: SkinChoice = readStored();
const listeners = new Set<() => void>();

function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

export function setSkin(choice: SkinChoice) {
  stored = choice;
  try {
    if (choice === "default") localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, choice);
  } catch {
    /* private mode / blocked storage: the choice just lasts this page view */
  }
  listeners.forEach((l) => l());
}

/** The reader's saved choice. NOT the active skin — use useActiveSkin() for that. */
export function useStoredSkin(): SkinChoice {
  return useSyncExternalStore(subscribe, () => stored, () => "default" as SkinChoice);
}

// Signed in as a real (non-guest) account. Starts false, so nothing is skinned until the session
// has actually been read; the sign-in gate and signed-out visitors therefore always stay Default.
let signedIn = false;
const authListeners = new Set<() => void>();
let authStarted = false;
function startAuthWatch() {
  if (authStarted) return;
  authStarted = true;
  supabase.auth.onAuthStateChange((event, session) => {
    // No connection to renew an expired token is not a sign-out (see storedSession).
    const current = session ?? (event === "SIGNED_OUT" ? null : storedSession());
    const next = !!current && !current.user.is_anonymous;
    if (next === signedIn) return;
    signedIn = next;
    authListeners.forEach((l) => l());
  });
}
function subscribeAuth(l: () => void) {
  startAuthWatch();
  authListeners.add(l);
  return () => {
    authListeners.delete(l);
  };
}

/** The skin actually in force: the stored choice for a signed-in reader, null for everybody else. */
export function useActiveSkin(): SkinDef | null {
  const isSignedIn = useSyncExternalStore(subscribeAuth, () => signedIn, () => false);
  const choice = useStoredSkin();
  if (!isSignedIn || choice === "default") return null;
  return SKINS.find((s) => s.id === choice) ?? null;
}

const FONT_LINK_ID = "skin-fonts";
let appliedPlain = false;
const DEFS_ID = "skin-svg-defs";

/* SVG filters a skin can reference from CSS with `filter: url(#…)`. A CSS filter can only point at a
 * filter in the same document, so they are mounted while a skin is active and removed with it.
 *   sk-wobble  hand-drawn jitter for line icons (Doodle). */
const SVG_DEFS = `<filter id="sk-wobble" x="-10%" y="-10%" width="120%" height="120%">
  <feTurbulence type="fractalNoise" baseFrequency="0.06" numOctaves="2" seed="7" result="n"/>
  <feDisplacementMap in="SourceGraphic" in2="n" scale="1.6" xChannelSelector="R" yChannelSelector="G"/>
</filter>`;

function mountDefs() {
  if (document.getElementById(DEFS_ID)) return;
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.id = DEFS_ID;
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("width", "0");
  svg.setAttribute("height", "0");
  svg.style.position = "absolute";
  svg.style.width = "0";
  svg.style.height = "0";
  svg.style.overflow = "hidden";
  svg.innerHTML = `<defs>${SVG_DEFS}</defs>`;
  document.body.appendChild(svg);
}

// sql/062 reporting. `reported` is what the server already holds for the current sign-in; `syncOff` flips
// once the function turns out not to exist (migration not applied), so the app stops asking.
let reported: SkinChoice | null = null;
let syncOff = false;

/** Tells the server which Theme this signed-in reader has, on load and whenever it changes. Failure is silent. */
function useReportSkin() {
  const isSignedIn = useSyncExternalStore(subscribeAuth, () => signedIn, () => false);
  const choice = useStoredSkin();
  useEffect(() => {
    if (!isSignedIn) {
      reported = null;
      return;
    }
    if (syncOff || reported === choice) return;
    const sending = choice;
    void supabase.rpc("set_my_skin", { p_skin: sending }).then(
      ({ error }) => {
        if (!error) reported = sending;
        else if (error.code === "PGRST202" || error.code === "42883") syncOff = true;
      },
      () => {
        /* offline: the next load reports it */
      },
    );
  }, [isSignedIn, choice]);
}

/** Mounts once, renders nothing. Applies / removes data-skin, the skin's fonts and its theme mode. */
export function SkinController() {
  const skin = useActiveSkin();
  useReportSkin();

  useEffect(() => {
    const root = document.documentElement;
    const clearSkin = () => {
      if (root.hasAttribute("data-skin")) root.removeAttribute("data-skin");
      document.getElementById(FONT_LINK_ID)?.remove();
      document.getElementById(DEFS_ID)?.remove();
    };
    if (!skin) {
      // Default look is light. Touch nothing unless a skin (or Dark) was actually applied, so the first
      // render before the session is read cannot flash a dark reader to light and back.
      const had = root.hasAttribute("data-skin") || appliedPlain;
      appliedPlain = false;
      clearSkin();
      if (had) root.setAttribute("data-theme", "light");
      return;
    }

    appliedPlain = !!skin.plain;
    if (skin.plain) {
      clearSkin();
    } else {
      let link = document.getElementById(FONT_LINK_ID) as HTMLLinkElement | null;
      if (!link) {
        link = document.createElement("link");
        link.id = FONT_LINK_ID;
        link.rel = "stylesheet";
        document.head.appendChild(link);
      }
      link.href = "/fonts/skins.css";
      mountDefs();
      root.setAttribute("data-skin", skin.id);
    }
    const pin = () => {
      if (root.getAttribute("data-theme") !== skin.mode) root.setAttribute("data-theme", skin.mode);
    };
    pin();
    const mo = new MutationObserver(pin);
    mo.observe(root, { attributes: true, attributeFilter: ["data-theme"] });
    return () => mo.disconnect();
  }, [skin]);

  return null;
}
