// HTML for the public, pre-rendered article pages.
//
// These pages are NOT the React app. They are standalone documents built from the same data arrays
// the app renders, and they carry no script, no Supabase client and no session. That is the whole
// safety argument for them: the app stays entirely behind `AuthGate` — App.tsx is not touched and
// there is no pathname check anywhere ahead of the gate — while the article prose, which already
// ships inside the client bundle to anyone who opens the site, gets a URL a crawler can read.
//
// Everything here is escaped on the way out. The data is ours, but a stray `<` in a quotation
// should render as a `<`, not open a tag.

import { ORIGIN, SITE_NAME, absolute, indexPath, itemPath } from "./site.mjs";

// ---------------------------------------------------------------- text helpers
export const esc = (s) =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const collapse = (s) => String(s ?? "").replace(/\s+/g, " ").trim();

/** Meta descriptions are cut by search engines around 155-160 characters; cut on a word boundary so
 * the visible half is a sentence rather than a fragment ending mid-word. */
export function clip(s, max = 158) {
  const t = collapse(s);
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[,;:.\s]+$/, "")}…`;
}

/** JSON-LD has to survive being inside a <script> element: the only sequence that can end it early
 * is `</`, and `<` is the same character to a JSON parser. */
const ldJson = (obj) => JSON.stringify(obj, null, 0).replace(/</g, "\\u003c");

// ---------------------------------------------------------------- fragments
const p = (html) => `<p>${html}</p>`;
const section = (heading, inner) => (inner ? `<section><h2>${esc(heading)}</h2>${inner}</section>` : "");
/* The two named main sections every article shares, matching the app's ArticleSections.tsx:
 * "Snapshot" is the short lead summary, "Dig Deeper" the long-form body. Everything written inside
 * Dig Deeper is a `subsection` (h3) of it. */
const snapshot = (html) => section("Snapshot", `<p class="lead">${html}</p>`);
const subsection = (heading, inner) => (inner ? `<section><h3>${esc(heading)}</h3>${inner}</section>` : "");
const digDeeper = (...parts) => {
  const inner = parts.join("");
  return inner ? `<section class="dig"><h2>Dig Deeper</h2>${inner}</section>` : "";
};
const ul = (items) => (items.length ? `<ul>${items.map((i) => `<li>${i}</li>`).join("")}</ul>` : "");

const extLink = (url, label) =>
  `<a href="${esc(url)}" rel="noopener" target="_blank">${esc(label)}</a>`;

/** A definition row, skipped entirely when the value is absent — an empty "Population: " line is
 * worse than no line. */
const dl = (rows) => {
  const live = rows.filter(([, v]) => v !== undefined && v !== null && String(v).trim() !== "");
  return live.length
    ? `<dl class="facts">${live.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join("")}</dl>`
    : "";
};

// ---------------------------------------------------------------- page shell
const CSS = `
:root{color-scheme:light dark;--bg:#fbfaf7;--ink:#1b1a20;--muted:#5b5866;--rule:#e3dfd6;--accent:#6d28d9;--card:#ffffff;--shadow:0 1px 2px rgba(27,26,32,.06)}
@media (prefers-color-scheme:dark){:root{--bg:#141317;--ink:#eceaf2;--muted:#a39fb0;--rule:#2c2a33;--accent:#c4b5fd;--card:#1c1b21;--shadow:none}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font-family:Archivo,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;font-size:17px;line-height:1.65;-webkit-text-size-adjust:100%}
a{color:var(--accent);text-decoration-thickness:1px;text-underline-offset:2px}
.skip{position:absolute;left:-9999px}.skip:focus{left:8px;top:8px;background:var(--card);padding:8px 12px;border-radius:8px;z-index:9}
header.bar{border-bottom:1px solid var(--rule);background:var(--card)}
.bar .in{max-width:1080px;margin:0 auto;padding:12px 20px;display:flex;flex-wrap:wrap;gap:10px 20px;align-items:baseline}
.brand{font-family:"Cormorant Garamond",Georgia,serif;font-size:24px;font-weight:600;color:var(--ink);text-decoration:none;letter-spacing:.01em}
.bar nav{display:flex;flex-wrap:wrap;gap:4px 16px;font-size:14px}
.bar nav a{color:var(--muted);text-decoration:none}
.bar nav a:hover,.bar nav a[aria-current]{color:var(--accent);text-decoration:underline}
main{max-width:760px;margin:0 auto;padding:28px 20px 72px}
main.wide{max-width:1080px}
.crumbs{font-size:13.5px;color:var(--muted);margin:0 0 18px;padding:0;list-style:none;display:flex;flex-wrap:wrap;gap:6px}
.crumbs li:not(:last-child)::after{content:"›";margin-left:6px;opacity:.6}
.crumbs a{color:var(--muted)}
h1{font-family:"Cormorant Garamond",Georgia,serif;font-weight:600;font-size:clamp(34px,6vw,48px);line-height:1.12;margin:0 0 6px;letter-spacing:.005em}
.kicker{margin:0 0 4px;font-size:13px;letter-spacing:.09em;text-transform:uppercase;color:var(--accent);font-weight:600}
.sub{margin:0 0 22px;color:var(--muted);font-size:15.5px}
.lead{font-family:"EB Garamond",Georgia,serif;font-size:21px;line-height:1.55;margin:0 0 8px}
h2{font-family:"Cormorant Garamond",Georgia,serif;font-size:27px;font-weight:600;margin:38px 0 10px;padding-top:16px;border-top:1px solid var(--rule)}
h3{font-size:16px;margin:22px 0 4px;font-weight:600}
.dig h3{font-size:17px}
.dig>h2+section>h3{margin-top:6px}
.dig h4{font-size:15px;margin:16px 0 4px;font-weight:600}
section p,li{font-family:"EB Garamond",Georgia,serif;font-size:18.5px;line-height:1.68}
.bar nav,.crumbs,.kicker,.sub,.facts,.tag,.cta,footer{font-family:Archivo,-apple-system,sans-serif}
ul{padding-left:1.15em}
dl.facts{display:grid;grid-template-columns:minmax(9rem,auto) 1fr;gap:6px 18px;margin:14px 0;font-size:15px}
dl.facts dt{color:var(--muted)}
dl.facts dd{margin:0}
blockquote{margin:12px 0;padding:2px 0 2px 16px;border-left:3px solid var(--rule);color:var(--ink)}
blockquote cite{display:block;margin-top:4px;font-size:14px;font-style:normal;color:var(--muted);font-family:Archivo,sans-serif}
.ref{font-variant-numeric:tabular-nums}
.note{color:var(--muted)}
.evidence{border:1px solid var(--rule);background:var(--card);border-radius:12px;padding:14px 16px;margin:12px 0;box-shadow:var(--shadow)}
.evidence h3{margin-top:0}
.tag{display:inline-block;font-size:12px;letter-spacing:.04em;padding:2px 8px;border:1px solid var(--rule);border-radius:999px;color:var(--muted);margin-left:6px;vertical-align:2px}
.tag.warn{color:var(--accent);border-color:var(--accent)}
.cite-tier{display:inline-block;font-size:11px;letter-spacing:.04em;text-transform:uppercase;padding:1px 6px;border:1px solid var(--rule);border-radius:4px;color:var(--muted);margin-right:6px;font-family:Archivo,sans-serif}
.cite-supports{display:block;font-size:13.5px;font-style:italic;color:var(--muted)}
figure{margin:16px 0}
figure.likeness{margin:28px auto 0}
figure img{width:100%;height:auto;border-radius:10px;display:block;background:var(--rule)}
figcaption{font-size:13.5px;color:var(--muted);margin-top:6px;font-family:Archivo,sans-serif}
.cta{margin:44px 0 0;padding:18px 20px;border:1px solid var(--rule);background:var(--card);border-radius:14px;box-shadow:var(--shadow)}
.cta p{margin:0 0 10px;font-family:Archivo,sans-serif;font-size:15.5px;color:var(--muted)}
.cta a.btn{display:inline-block;background:var(--accent);color:#fff;padding:9px 18px;border-radius:999px;text-decoration:none;font-weight:600;font-size:15px}
@media (prefers-color-scheme:dark){.cta a.btn{color:#1b1a20}}
.more{margin-top:34px;font-size:15px}
.more h2{font-size:19px;border-top:1px solid var(--rule)}
.more ul{list-style:none;padding:0;display:flex;flex-wrap:wrap;gap:8px 14px}
.more li{font-family:Archivo,sans-serif;font-size:14.5px}
.index-list{list-style:none;padding:0;margin:22px 0 0;display:grid;gap:10px;grid-template-columns:repeat(auto-fill,minmax(260px,1fr))}
.index-list li{font-family:Archivo,sans-serif;font-size:15px;border:1px solid var(--rule);border-radius:12px;background:var(--card);box-shadow:var(--shadow)}
.index-list a{display:block;padding:11px 14px;text-decoration:none;color:var(--ink);height:100%}
.index-list a:hover{border-color:var(--accent)}
.index-list b{display:block;font-weight:600;font-size:16px}
.index-list span{display:block;color:var(--muted);font-size:13.5px;margin-top:2px}
.back{margin:0 0 14px;font-family:Archivo,-apple-system,sans-serif;font-size:14px}
.back a{display:inline-block;padding:7px 14px;border:1px solid var(--rule);border-radius:8px;color:var(--ink);text-decoration:none}
.back a:hover{border-color:var(--accent)}
blockquote.pull{margin:22px 0 28px;padding:4px 0 4px 20px;border-left:4px solid var(--accent);font-family:"Cormorant Garamond",Georgia,serif;font-size:clamp(23px,4.5vw,29px);font-weight:600;line-height:1.35}
footer{border-top:1px solid var(--rule);margin-top:56px;padding-top:18px;font-size:13.5px;color:var(--muted)}
footer a{color:var(--muted)}
`.trim();

const FONTS = `<link rel="stylesheet" href="/fonts/base.css">`;

// The library is behind sign-in, so the public pages that remain (/about, /terms, /privacy,
// /delete-account) carry no section nav and nothing that points at library routes.
const NAV = [];

const navHtml = (current) =>
  NAV.length
    ? `<nav aria-label="Sections">${NAV.map(
        ([href, label]) => `<a href="${href}"${href === current ? ' aria-current="page"' : ""}>${label}</a>`
      ).join("")}</nav>`
    : "";

const crumbsHtml = (trail) =>
  `<ol class="crumbs">${trail
    .map((c, i) =>
      i === trail.length - 1
        ? `<li aria-current="page">${esc(c.name)}</li>`
        : `<li><a href="${c.path}">${esc(c.name)}</a></li>`
    )
    .join("")}</ol>`;

const breadcrumbLd = (trail) => ({
  "@context": "https://schema.org",
  "@type": "BreadcrumbList",
  itemListElement: trail.map((c, i) => ({
    "@type": "ListItem",
    position: i + 1,
    name: c.name,
    item: absolute(c.path),
  })),
});

export const PUBLISHER = {
  "@type": "Organization",
  name: SITE_NAME,
  url: ORIGIN,
  logo: { "@type": "ImageObject", url: `${ORIGIN}/icon-512.png`, width: 512, height: 512 },
};

/**
 * The document every public page is poured into.
 * `canonical` is always the absolute, no-trailing-slash form, so the one URL a search engine keeps
 * is settled here rather than by whatever the edge happens to serve.
 */
/* The footer carries three standing commitments, all of which are load-bearing rather than
 * decorative and none of which is a place to trim words:
 *
 *  1. THE EDITORIAL POSITION. Every public page states where it stands, because the articles are
 *     written from it. AGENTS.md: "If the position moves, that string moves with it."
 *
 *  2. THE CONTACT ADDRESS. App Store Review Guideline 1.2 requires published contact information
 *     for any app carrying user-generated content, and "published" cannot mean "visible once you
 *     have an account". The same address appears on the sign-in card (AuthGate.tsx) and in the
 *     app's Safety & Contact screen (SafetySheet.tsx), where it comes from MODERATION_CONTACT_EMAIL
 *     in src/lib/moderationApi.ts. This generator reads src/data/*.ts and nothing else — by design,
 *     see AGENTS.md — so it cannot import that constant, and this is the one hand-kept copy. If the
 *     address ever changes, it changes in both places.
 *
 *  3. THE DELETION ROUTE. Google Play requires an account-deletion route reachable without
 *     installing the app, so every public page links /delete-account (see build-seo.mjs). The
 *     Terms of Service and Privacy Policy sit on the same line for the same reason: they have to be
 *     readable by someone who has no account. */
export function page({ title, description, canonical, trail, jsonLd = [], body, wide = false, current, ogType = "article" }) {
  const ogImage = `${ORIGIN}/og-default.png`;
  const graph = [breadcrumbLd(trail), ...jsonLd];
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${esc(absolute(canonical))}">
<meta name="robots" content="index,follow,max-image-preview:large,max-snippet:-1">
<meta property="og:type" content="${ogType}">
<meta property="og:site_name" content="${esc(SITE_NAME)}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${esc(absolute(canonical))}">
<meta property="og:image" content="${ogImage}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="Capstone Bible">
<meta property="og:locale" content="en_US">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(description)}">
<meta name="twitter:image" content="${ogImage}">
<meta name="theme-color" content="#7c3aed">
<link rel="icon" href="/favicon.ico" sizes="any">
<link rel="icon" type="image/svg+xml" href="/favicon.svg">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
${FONTS}
<style>${CSS}</style>
<script type="application/ld+json">${ldJson(graph.length === 1 ? graph[0] : { "@context": "https://schema.org", "@graph": graph.map(({ "@context": _c, ...rest }) => rest) })}</script>
</head>
<body>
<a class="skip" href="#content">Skip to content</a>
<header class="bar"><div class="in"><a class="brand" href="/">Capstone Bible</a>${navHtml(current)}</div></header>
<main${wide ? ' class="wide"' : ""} id="content">
${crumbsHtml(trail)}
${body}
<div class="cta"><p>Capstone Bible is a free interactive study app — a map of every place in Scripture, a timeline of biblical and church history, the Bible text with every name in it linked to its article and personal notes.</p><a class="btn" href="/">Open Capstone Bible</a></div>
<footer><p>Contact: <a href="mailto:admin@capstonebible.com">admin@capstonebible.com</a></p><p><a href="/about">About Capstone Bible</a> · <a href="/terms">Terms of Service</a> · <a href="/privacy">Privacy Policy</a> · <a href="/support">Support</a> · <a href="/delete-account">Delete your account</a></p></footer>
</main>
</body>
</html>`;
}

// ---------------------------------------------------------------- prose linking
/**
 * Runs the app's own shipped auto-linker over a block of prose and turns every entity it finds into
 * a real internal link. Reusing `computeLinkAnnotations` rather than re-implementing name matching
 * means the public pages cross-link exactly where the app cross-links, and the linker's existing
 * snapshot suite already guards the result.
 *
 * ── DO NOT LINKIFY A CITATION. ──────────────────────────────────────────────────────────────
 *
 * `credit`, `detail` and `supports` on a citation are deliberately NOT put through this function,
 * and `TopicPanel` renders all three as plain `<span>`s for the same reason. They are a
 * bibliography: the names in them are modern scholars, and the linker matches on bare forenames.
 *
 * Counted by running this very function over every one of them on 2026-09-10, not estimated:
 * 2,266 citation strings, which between them would fire 246 person links across 59 distinct
 * (surface -> person) pairs. Some are correct — Jerome, Eusebius of Caesarea, John Knox and
 * Johannes Gutenberg all have records and are matched by their full names. Most are a bare
 * forename belonging to somebody else entirely, read in its own citation: Joseph Naveh becomes
 * Joseph son of Jacob (five citations), John Van Seters and John S. Kloppenborg Verbin become John
 * the Baptist, James Tabor becomes James son of Zebedee, Titus Kennedy becomes Paul's companion,
 * Philip J. King and Philip Schaff become the apostle, Thomas L. Thompson the apostle Thomas, and
 * Aaron Demsky the brother of Moses.
 *
 * They would also arrive invisibly. A new wrong link is ADDITIVE — it appears in the snapshot diff
 * as a row that was not there before, which is exactly what every good link in a new article looks
 * like. `scripts/name-linker/modern-names.mjs` is the one check that would catch them, and it
 * would catch them by the dozen on the commit that wired them up.
 *
 * If a citation ever genuinely needs a link, link the one thing that has a page — the institution
 * or the artefact — by hand, in the citation itself. Not the author's forename.
 */
export function makeLinkifier(computeLinkAnnotations, urlFor) {
  return function linkify(text, excludeId) {
    const src = String(text ?? "");
    if (!src) return "";
    let anns;
    try {
      anns = computeLinkAnnotations(src, excludeId);
    } catch {
      return esc(src);
    }
    const keep = [];
    let last = -1;
    for (const a of anns.sort((x, y) => x.start - y.start || y.end - x.end)) {
      if (a.kind === "verse" || !a.id) continue; // verse refs have no page of their own
      const href = urlFor(a.kind, a.id);
      if (!href) continue; // never link at a page this build did not emit
      if (a.start < last) continue; // overlapping match — first one wins
      keep.push({ ...a, href });
      last = a.end;
    }
    let out = "";
    let cursor = 0;
    for (const a of keep) {
      out += esc(src.slice(cursor, a.start));
      out += `<a href="${a.href}">${esc(src.slice(a.start, a.end))}</a>`;
      cursor = a.end;
    }
    return out + esc(src.slice(cursor));
  };
}

// ---------------------------------------------------------------- shared article parts
const versesSection = (verses, heading = "Scripture references") =>
  section(
    heading,
    ul(
      (verses ?? []).map(
        (v) =>
          `<span class="ref"><strong>${esc(v.reference)}</strong></span>${v.note ? ` — ${esc(v.note)}` : ""}`
      )
    )
  );

const sourcesSection = (sources) =>
  section(
    "Further reading",
    ul(
      (sources ?? []).map(
        (s) => `${extLink(s.url, s.label)}${s.note ? ` <span class="note">— ${esc(s.note)}</span>` : ""}`
      )
    )
  );

const archaeologySection = (arch, name) => {
  if (!arch) return "";
  const photos = (arch.photos ?? [])
    .map(
      (ph) =>
        `<figure><img src="${esc(ph.url)}" alt="${esc(ph.caption || name)}" loading="lazy" decoding="async"><figcaption>${esc(
          ph.caption
        )} — ${extLink(ph.sourceUrl, "source & licence")}</figcaption></figure>`
    )
    .join("");
  return subsection("Archaeology", (arch.note ? p(esc(arch.note)) : "") + photos);
};

const reflectSection = (prompt) => (prompt ? section("Reflect", p(`<em>${esc(prompt)}</em>`)) : "");

const moreSection = (label, siblings) =>
  siblings.length
    ? `<div class="more"><h2>More ${esc(label)}</h2><ul>${siblings
        .map((s) => `<li><a href="${s.href}">${esc(s.name)}</a></li>`)
        .join("")}</ul></div>`
    : "";

/** The tier a source belongs to, spelled out for a reader. The tiers exist so a museum's own object
 * page and a Wikipedia article do not arrive looking like the same kind of evidence; printing the
 * tier is how that distinction reaches the person deciding which link to follow. */
const CITATION_TIER_LABEL = {
  institution: "Holding institution",
  scholarly: "Scholarship",
  primary: "Primary text",
  reference: "Reference",
  encyclopedic: "Encyclopedia",
};

/** `citations` is the tiered, creditable list carried by discovery and manuscript records;
 * `sources` remains the plain further-reading list every other record type uses. Both can appear on
 * one page, and they are two different sections on purpose — one is what the article is built on,
 * the other is where to go next. */
const citationsSection = (citations) =>
  section(
    "Sources",
    ul(
      (citations ?? []).map((c) => {
        const tier = `<span class="cite-tier">${esc(CITATION_TIER_LABEL[c.tier] ?? c.tier)}</span>`;
        // A citation with no URL is still a citation — print-only scholarship is checkable, and
        // dropping it would quietly bias the section towards whatever happens to be online.
        const label = c.url ? extLink(c.url, c.label) : `<strong>${esc(c.label)}</strong>`;
        const bits = [c.credit, c.detail, c.paywalled ? "paywalled" : ""].filter(Boolean).map(esc).join(" · ");
        return `${tier}${label}${bits ? ` <span class="note">— ${bits}</span>` : ""}${
          c.supports ? `<span class="cite-supports">Supports: ${esc(c.supports)}</span>` : ""
        }`;
      })
    )
  );

/** The facts block for a discovery, plus the two warnings that change how everything under them
 * should be weighed. Rendered from an ordered list rather than the object's keys so the same fact
 * sits in the same row on every article in the section. */
const discoveryFacts = (d, ctx) => {
  const site = d.findSiteId && d.findSiteKind ? ctx.urlFor(d.findSiteKind, d.findSiteId) : null;
  return dl([
    ["Object", esc(d.objectType)],
    ["Found at", site ? `<a href="${site}">${esc(d.findSite)}</a>` : esc(d.findSite)],
    ["Found in", esc(d.foundYear)],
    ["Found by", esc(d.foundBy)],
    [
      "Dates from",
      `${esc(d.objectDate)}${
        d.objectDateCertainty && d.objectDateCertainty !== "firm"
          ? ` <span class="tag">${esc(CERTAINTY_NOTE[d.objectDateCertainty] ?? d.objectDateCertainty)}</span>`
          : ""
      }`,
    ],
    ["Now held at", esc(d.currentLocation)],
  ]);
};

const manuscriptFacts = (m) =>
  dl([
    ["Siglum", esc(m.siglum ?? "")],
    ["Type", esc(m.manuscriptType)],
    ["Language", esc(m.language)],
    ["Contents", esc(m.contents)],
    [
      "Written",
      `${esc(m.dateAssigned)}${
        m.dateCertainty && m.dateCertainty !== "firm"
          ? ` <span class="tag">${esc(CERTAINTY_NOTE[m.dateCertainty] ?? m.dateCertainty)}</span>`
          : ""
      }`,
    ],
    ["Origin", esc(m.origin ?? "")],
    ["Found at", esc(m.findSite)],
    ["Found in", esc(m.foundYear)],
    ["Found by", esc(m.foundBy)],
    ["Now held at", esc(m.currentLocation)],
    ["Shelfmark", esc(m.shelfmark ?? "")],
    // The single most valuable link a manuscript article can carry: the reader can look at the
    // thing itself, free and legally, at full resolution.
    ["Facsimile", m.facsimileUrl ? extLink(m.facsimileUrl, "View the manuscript") : ""],
  ]);

/** A person's likeness, below Dig Deeper: the same allow-list the app reads (data/personLikeness.ts).
 * Fills the column up to the file's own pixel width and a height limit, centred, never cropped. The
 * page's social preview image is not affected. */
const likenessFigure = (img) => {
  if (!img) return "";
  const ratio = img.width / img.height;
  return `<figure class="likeness" style="max-width:min(100%,${img.width}px,calc(${ratio.toFixed(4)} * min(600px,75vh)))"><img src="${esc(
    img.src
  )}" alt="${esc(img.alt)}" width="${img.width}" height="${img.height}" loading="lazy" decoding="async"><figcaption>${esc(
    img.caption
  )} ${extLink(img.sourceUrl, img.credit)}</figcaption></figure>`;
};

const heading = (title, kicker, sub) =>
  `${kicker ? `<p class="kicker">${esc(kicker)}</p>` : ""}<h1>${esc(title)}</h1>${
    sub ? `<p class="sub">${sub}</p>` : ""
  }`;

/** The short note under a young-earth date (src/data/datingDebate.ts), with a link to the topic
 * that argues each side. Plain text, never linkified, so it adds no block to the seo-only-links
 * snapshot; the topic link is resolved through urlFor like any other explicit cross-reference, so a
 * missing topic renders the note without a dead link. */
const youngEarthNote = (record, ctx) => {
  const d = ctx.datingDebate;
  if (!record.youngEarthDate || !d) return "";
  const href = ctx.urlFor("topic", d.AGE_OF_EARTH_TOPIC_ID);
  return `<p class="note"><strong>${esc(d.YOUNG_EARTH_DATE_LABEL)}.</strong> ${esc(d.YOUNG_EARTH_DATE_NOTE)}${
    href ? ` <a href="${esc(href)}">Read the case for each view: ${esc(d.AGE_OF_EARTH_TOPIC_NAME)}</a>` : ""
  }</p>`;
};

const paras = (arr, id, ctx) => (arr ?? []).map((t) => p(ctx.linkify(t, id))).join("");

const splitParas = (text) =>
  String(text ?? "")
    .split(/\n{2,}/)
    .map((s) => s.trim())
    .filter(Boolean);

const coordLabel = ([lon, lat]) =>
  `${Math.abs(lat).toFixed(4)}° ${lat >= 0 ? "N" : "S"}, ${Math.abs(lon).toFixed(4)}° ${lon >= 0 ? "E" : "W"}`;

const CATEGORY_LABEL = {
  city: "City",
  region: "Region",
  province: "Province",
  nation: "Nation",
  sea: "Sea",
  river: "River",
  mountain: "Mountain",
  island: "Island",
};

const EVENT_CATEGORY_LABEL = {
  biblical: "Biblical history",
  church: "Church history",
  world: "World history",
  movement: "Movement",
  religion: "World religions",
};

const CERTAINTY_NOTE = {
  firm: "Anchored by contemporary records",
  traditional: "Traditional dating",
  disputed: "Disputed dating",
  legendary: "Legendary — a later convention, not an anchored date",
};

// ---------------------------------------------------------------- the five article types
export function locationPage(loc, ctx) {
  const cat = CATEGORY_LABEL[loc.category] ?? loc.category;
  const facts = loc.history?.notableFacts ?? [];
  // A Location has no `summary` field of its own, so the lead is composed from its name and category
  // alone, and the notable facts follow underneath. The modern name is NOT folded into the sentence:
  // the field often holds a hedge rather than a name ("Location disputed — ...", "Traditionally
  // identified with ...", "Exact site unidentified; ..."), and "known today as" turned each of those
  // into a false statement. It is printed under the title with its own label instead.
  const lead = `${loc.name} is a ${cat.toLowerCase()} of the biblical world.`;
  const description = clip(`${lead} ${facts[0] ?? ""}`);
  const trail = [
    { name: "Library", path: "/library" },
    { name: "Places", path: indexPath("places") },
    { name: loc.name, path: itemPath("place", loc.id) },
  ];
  const rulers = loc.history?.rulers ?? [];
  const body = [
    heading(
      loc.name,
      cat,
      [
        loc.pronunciation ? `<span class="note">${esc(loc.pronunciation)}</span>` : "",
        loc.modernName ? `Modern location: ${esc(loc.modernName)}` : "",
        loc.alternateNames?.length ? `Also called ${esc(loc.alternateNames.join(", "))}` : "",
      ]
        .filter(Boolean)
        .join(" · ")
    ),
    `<p class="lead">${esc(lead)}</p>`,
    digDeeper(
      facts.length ? subsection("What is known", ul(facts.map((f) => ctx.linkify(f, loc.id)))) : "",
      subsection(
        "History",
        dl([
          ["Founded", loc.history?.founded ? esc(loc.history.founded) : ""],
          ["Population", loc.history?.population ? esc(loc.history.population) : ""],
          ["Industry", loc.history?.industry ? esc(loc.history.industry) : ""],
          ["Coordinates", esc(coordLabel(loc.coordinates))],
        ]) +
          (rulers.length
            ? `<h4>Rulers and powers</h4>${ul(
                rulers.map((r) => `${ctx.linkify(r.name, loc.id)} <span class="note">— ${esc(r.period)}</span>`)
              )}`
            : "")
      ),
      archaeologySection(loc.archaeology, loc.name)
    ),
    versesSection(loc.verses),
    loc.modernMapUrl ? section("On a modern map", p(extLink(loc.modernMapUrl, `${loc.name} today`))) : "",
    sourcesSection(loc.sources),
    reflectSection(loc.reflectionPrompt),
    moreSection("places", ctx.siblings),
  ].join("");

  const ld = {
    "@context": "https://schema.org",
    "@type": "Place",
    name: loc.name,
    ...(loc.alternateNames?.length ? { alternateName: loc.alternateNames } : {}),
    description: clip(`${lead} ${facts[0] ?? ""}`, 300),
    url: absolute(itemPath("place", loc.id)),
    geo: { "@type": "GeoCoordinates", latitude: loc.coordinates[1], longitude: loc.coordinates[0] },
  };
  return page({
    title: `${loc.name} — ${cat} in the Bible | ${SITE_NAME}`,
    description,
    canonical: itemPath("place", loc.id),
    trail,
    jsonLd: [ld],
    body,
    current: "/places",
  });
}

export function poiPage(poi, ctx) {
  const description = clip(`${poi.name}${poi.modernName ? ` (${poi.modernName})` : ""} — ${poi.description}`);
  const trail = [
    { name: "Library", path: "/library" },
    { name: "Sites", path: indexPath("sites") },
    { name: poi.name, path: itemPath("site", poi.id) },
  ];
  const body = [
    heading(
      poi.name,
      poi.tag,
      [
        poi.pronunciation ? `<span class="note">${esc(poi.pronunciation)}</span>` : "",
        poi.modernName ? `Modern location: ${esc(poi.modernName)}` : "",
        poi.alternateNames?.length ? `Also called ${esc(poi.alternateNames.join(", "))}` : "",
        esc(coordLabel(poi.coordinates)),
      ]
        .filter(Boolean)
        .join(" · ")
    ),
    snapshot(ctx.linkify(poi.description, poi.id)),
    digDeeper(archaeologySection(poi.archaeology, poi.name)),
    poi.modernMapUrl ? section("On a modern map", p(extLink(poi.modernMapUrl, `${poi.name} today`))) : "",
    sourcesSection(poi.sources),
    reflectSection(poi.reflectionPrompt),
    moreSection("sites", ctx.siblings),
  ].join("");

  const ld = {
    "@context": "https://schema.org",
    "@type": "Place",
    name: poi.name,
    ...(poi.alternateNames?.length ? { alternateName: poi.alternateNames } : {}),
    description: clip(poi.description, 300),
    url: absolute(itemPath("site", poi.id)),
    geo: { "@type": "GeoCoordinates", latitude: poi.coordinates[1], longitude: poi.coordinates[0] },
  };
  return page({
    title: `${poi.name} — ${poi.tag} | ${SITE_NAME}`,
    description,
    canonical: itemPath("site", poi.id),
    trail,
    jsonLd: [ld],
    body,
    current: "/sites",
  });
}

export function personPage(person, ctx) {
  const isBiblical = (person.kind ?? "biblical") === "biblical";
  const evidenceHeading = isBiblical ? "Extra-biblical evidence" : "Historical evidence";
  const description = clip(`${person.name} — ${person.role}. ${person.summary}`);
  const trail = [
    { name: "Library", path: "/library" },
    { name: "People", path: indexPath("people") },
    { name: person.name, path: itemPath("person", person.id) },
  ];
  const evidence = (person.extraBiblicalReferences ?? [])
    .map(
      (r) =>
        `<div class="evidence"><h3>${esc(r.source)}${r.citation ? ` <span class="note">${esc(r.citation)}</span>` : ""}</h3>${p(
          ctx.linkify(r.summary, person.id)
        )}${p(`<span class="note">Weight: ${esc(r.reliability)}</span>`)}${
          r.url ? p(extLink(r.url, "Read the passage")) : ""
        }</div>`
    )
    .join("");

  const body = [
    heading(
      person.name,
      person.role,
      [
        person.pronunciation ? `<span class="note">${esc(person.pronunciation)}</span>` : "",
        person.lifespanLabel ? esc(person.lifespanLabel) : "",
        person.alternateNames?.length ? `Also called ${esc(person.alternateNames.join(", "))}` : "",
      ]
        .filter(Boolean)
        .join(" · ")
    ),
    youngEarthNote(person, ctx),
    snapshot(ctx.linkify(person.summary, person.id)),
    digDeeper(
      subsection("Life and work", paras(person.lifeStory, person.id, ctx)),
      dl([
        ["Occupation", person.occupation ? ctx.linkify(person.occupation, person.id) : ""],
        ["Places", person.placesLived ? ctx.linkify(person.placesLived, person.id) : ""],
        [
          "Dates",
          person.lifespanLabel
            ? `${esc(person.lifespanLabel)}${
                person.lifespanCertainty && person.lifespanCertainty !== "firm"
                  ? ` <span class="tag">${esc(CERTAINTY_NOTE[person.lifespanCertainty] ?? person.lifespanCertainty)}</span>`
                  : ""
              }`
            : "",
        ],
      ]),
      person.lifespanDatingNotes ? subsection("Dating", p(ctx.linkify(person.lifespanDatingNotes, person.id))) : "",
      person.controversies?.length
        ? subsection("Questions and debates", paras(person.controversies, person.id, ctx))
        : ""
    ),
    likenessFigure(ctx.personLikeness.likenessImage(person.id)),
    // Never for a modern person, and never a default sentence: data/personEvidence.ts, the same rule
    // the app applies.
    !ctx.personEvidence.showsHistoricalEvidence(person)
      ? ""
      : evidence
        ? section(evidenceHeading, evidence)
        : section(evidenceHeading, p(`<span class="note">${esc(person.noExtraBiblicalRecordNote)}</span>`)),
    person.quotes?.length
      ? section(
          "In their own words",
          person.quotes
            .map(
              (q) =>
                `<blockquote>${q.note ? esc(q.note) : ""}<cite>${esc(q.reference)}</cite></blockquote>`
            )
            .join("")
        )
      : "",
    versesSection(person.verses),
    sourcesSection(person.sources),
    reflectSection(person.reflectionPrompt),
    moreSection("people", ctx.siblings),
  ].join("");

  // No birthDate/deathDate: the dataset stores signed years whose certainty ranges from "firm" to
  // "legendary", and schema.org's date fields have no way to carry "c." or "or". Emitting
  // "-0004-01-01" for a traditional date would be asserting a precision the record does not claim.
  const ld = {
    "@context": "https://schema.org",
    "@type": "Person",
    name: person.name,
    ...(person.alternateNames?.length ? { alternateName: person.alternateNames } : {}),
    jobTitle: person.role,
    description: clip(person.summary, 300),
    ...(person.lifespanLabel ? { disambiguatingDescription: person.lifespanLabel } : {}),
    url: absolute(itemPath("person", person.id)),
  };
  return page({
    title: `${person.name} — ${person.role} | ${SITE_NAME}`,
    description,
    canonical: itemPath("person", person.id),
    trail,
    jsonLd: [ld, articleLd(`${person.name}: ${person.role}`, person.summary, itemPath("person", person.id))],
    body,
    current: "/people",
  });
}

export function topicPage(topic, ctx) {
  const description = clip(`${topic.name} — ${topic.summary}`);
  const trail = [
    { name: "Library", path: "/library" },
    { name: "Topics", path: indexPath("topics") },
    { name: topic.name, path: itemPath("topic", topic.id) },
  ];
  const d = topic.discovery;
  const m = topic.manuscript;
  const warnings = [
    d?.authenticityDisputed ? "Authenticity disputed" : "",
    d?.unprovenanced ? "No excavation context" : "",
  ]
    .filter(Boolean)
    .map((w) => `<span class="tag warn">${esc(w)}</span>`)
    .join("");
  const body = [
    heading(
      topic.name,
      topic.role,
      [
        topic.alternateNames?.length ? `Also called ${esc(topic.alternateNames.join(", "))}` : "",
        warnings,
      ]
        .filter(Boolean)
        .join(" ")
    ),
    snapshot(ctx.linkify(topic.summary, topic.id)),
    d ? discoveryFacts(d, ctx) : "",
    m ? manuscriptFacts(m) : "",
    digDeeper(...(topic.sections ?? []).map((s) => subsection(s.heading, paras(s.paragraphs, topic.id, ctx)))),
    versesSection(topic.verses),
    citationsSection(topic.citations),
    sourcesSection(topic.sources),
    reflectSection(topic.reflectionPrompt),
    moreSection("topics", ctx.siblings),
  ].join("");
  return page({
    // The headline names what the record IS. "The Tel Dan Stele in the Bible" would be wrong about
    // an object; "in the Bible" is right for a doctrine or a practice, which is what it was written
    // for. Same reason the `about` node below is not an Article: a page about a stone is a page
    // about a stone.
    title:
      d || m
        ? `${topic.name} — ${topic.role} | ${SITE_NAME}`
        : `${topic.name} in the Bible — ${topic.role} | ${SITE_NAME}`,
    description,
    canonical: itemPath("topic", topic.id),
    trail,
    jsonLd: topicJsonLd(topic),
    body,
    current: "/topics",
  });
}

/** What the page is, in structured data.
 *
 * Every topic page is an Article — that much has always been true and does not change. What changes
 * for archaeology is that the article is ABOUT a specific object, and schema.org can say so:
 * a manuscript gets schema.org/Manuscript, an excavated object gets CreativeWork, and both are
 * attached to the Article by `about` rather than replacing it.
 *
 * What is deliberately NOT emitted: `dateCreated`. These records carry human dates — "c. 840-835
 * BC", "1993 and 1994" — with a certainty field beside them that ranges from firm to legendary, and
 * schema.org's date fields have no way to carry "c." or a range. Emitting "-0840" would assert a
 * precision the record does not claim, which is the same reason personPage emits no birthDate. */
function topicJsonLd(topic) {
  const path = itemPath("topic", topic.id);
  const d = topic.discovery;
  const m = topic.manuscript;
  const headline = d || m ? `${topic.name}: ${topic.role}` : `${topic.name} in the Bible`;
  const article = articleLd(headline, topic.summary, path);
  if (!d && !m) return [article];
  // Only properties whose schema.org meaning is exactly the field's meaning. A find site is NOT
  // `locationCreated` — the Tel Dan Stele was cut in Damascus and dug up at Dan, and saying
  // "created at Tel Dan" to a crawler would be a false statement made for the sake of a richer
  // node. `holdingArchive` belongs to ArchiveComponent, not CreativeWork, so it is not used here
  // either. Both facts are on the page, in the facts block, where they are true and readable.
  const about = d
    ? {
        "@type": "CreativeWork",
        name: topic.name,
        ...(topic.alternateNames?.length ? { alternateName: topic.alternateNames } : {}),
        description: clip(`${d.objectType}. ${topic.summary}`, 300),
        url: absolute(path),
      }
    : {
        // schema.org/Manuscript — a written witness is one of the few things in this app that has an
        // exactly right type.
        "@type": "Manuscript",
        name: topic.name,
        ...(m.siglum ? { alternateName: m.siglum } : {}),
        description: clip(m.contents, 300),
        inLanguage: m.language,
        // Where it was copied, which is what `locationCreated` means and what `origin` records.
        ...(m.origin ? { locationCreated: m.origin } : {}),
        ...(m.shelfmark ? { identifier: m.shelfmark } : {}),
        // A digital facsimile is another page about this same manuscript, which is what `sameAs` is.
        ...(m.facsimileUrl ? { sameAs: m.facsimileUrl } : {}),
        url: absolute(path),
      };
  return [{ ...article, about: { "@id": `${absolute(path)}#subject` } }, { "@id": `${absolute(path)}#subject`, ...about }];
}

// ---------------------------------------------------------------- religions and denominations
const BELIEF_AREA_LABEL = {
  "world-religion": "World Religions and Worldviews",
  "christian-tradition": "Christian Traditions and Denominations",
};

const BELIEF_SOURCE_LABEL = {
  official: "Official",
  primary: "Primary text",
  scholarly: "Scholarship",
  data: "Survey / statistics",
  reference: "Reference",
  encyclopedic: "Encyclopedia",
};

/** A Religions and Denominations article. Built from the Topic-shaped record (so its sections are
 * exactly the app's), with the structured BeliefRecord on `topic.belief` for the facts block, the
 * classification notice and the typed source list. JSON-LD is a plain Article: schema.org has no
 * type for "a religion", and none is invented. */
export function beliefPage(topic, ctx) {
  const b = topic.belief;
  const a = b.adherents;
  // Same switch TopicPanel reads: no auto-links in an article on a tradition outside Scripture.
  const prose = b.noBibleLinks ? { ...ctx, linkify: (text) => esc(String(text ?? "")) } : ctx;
  const description = clip(`${topic.name} — ${topic.summary}`);
  const path = itemPath("religion", topic.id);
  const trail = [
    { name: "Library", path: "/library" },
    { name: "Religions and Denominations", path: indexPath("religions") },
    { name: topic.name, path },
  ];
  const facts = dl([
    [b.founding.founderKind === "single" ? "Founder" : "Founders", esc(b.founding.founders)],
    [
      "Founded",
      `${esc(b.founding.date)}${b.founding.place ? ` · ${esc(b.founding.place)}` : ""}${
        b.founding.dateNote ? ` <span class="note">${esc(b.founding.dateNote)}</span>` : ""
      }`,
    ],
    [
      "Adherents",
      `${esc(`${a.figure} (${a.year})`)} <span class="note">Counts ${esc(a.counts)}. Source: ${extLink(a.source.url, a.source.label)}${
        a.verified ? "" : " · figure not yet verified"
      }${a.note ? `. ${esc(a.note)}` : ""}</span>`,
    ],
    ["Group", esc(`${BELIEF_AREA_LABEL[b.area]} · ${b.group}`)],
  ]);
  const related = (b.relatedIds ?? [])
    .map((id) => ({ href: ctx.urlFor("belief", id), name: ctx.nameFor?.("belief", id) }))
    .filter((r) => r.href && r.name);
  const body = [
    heading(
      topic.name,
      topic.role,
      topic.alternateNames?.length ? `Also called ${esc(topic.alternateNames.join(", "))}` : ""
    ),
    snapshot(prose.linkify(topic.summary, topic.id)),
    b.classificationNote ? `<p class="note"><strong>About this classification.</strong> ${esc(b.classificationNote)}</p>` : "",
    facts,
    digDeeper(...(topic.sections ?? []).map((s) => subsection(s.heading, paras(s.paragraphs, topic.id, prose)))),
    versesSection(topic.verses),
    section(
      "Sources",
      ul(
        b.sources.map(
          (s) =>
            `<span class="cite-tier">${esc(BELIEF_SOURCE_LABEL[s.kind] ?? s.kind)}</span>${extLink(s.url, s.label)}${
              s.note ? ` <span class="note">— ${esc(s.note)}</span>` : ""
            }`
        )
      )
    ),
    related.length
      ? section("Related articles", ul(related.map((r) => `<a href="${r.href}">${esc(r.name)}</a>`)))
      : "",
    moreSection("religions and denominations", ctx.siblings),
  ].join("");
  return page({
    title: `${topic.name} — ${topic.role} | ${SITE_NAME}`,
    description,
    canonical: path,
    trail,
    jsonLd: [articleLd(`${topic.name}: ${topic.role}`, topic.summary, path)],
    body,
    current: "/religions",
  });
}

export function eventPage(ev, ctx) {
  const cat = EVENT_CATEGORY_LABEL[ev.category] ?? ev.category;
  const description = clip(`${ev.title} (${ev.dateLabel}) — ${ev.summary}`);
  const trail = [
    { name: "Library", path: "/library" },
    { name: "Timeline", path: indexPath("events") },
    { name: ev.title, path: itemPath("event", ev.id) },
  ];
  const body = [
    heading(
      ev.title,
      `${cat} · ${ev.era}`,
      `${esc(ev.dateLabel)}${
        ev.dateCertainty && ev.dateCertainty !== "firm"
          ? ` <span class="tag">${esc(CERTAINTY_NOTE[ev.dateCertainty] ?? ev.dateCertainty)}</span>`
          : ""
      }`
    ),
    youngEarthNote(ev, ctx),
    snapshot(ctx.linkify(ev.summary, ev.id)),
    digDeeper(
      subsection("The event", paras(splitParas(ev.article), ev.id, ctx)),
      ev.datingNotes ? subsection("Dating", p(ctx.linkify(ev.datingNotes, ev.id))) : ""
    ),
    ev.scriptureRefs?.length
      ? section("Scripture references", ul(ev.scriptureRefs.map((r) => `<span class="ref">${esc(r)}</span>`)))
      : "",
    ev.externalRefs?.length
      ? section("Other witnesses", ul(ev.externalRefs.map((r) => esc(r))))
      : "",
    sourcesSection(ev.sources),
    moreSection("timeline entries", ctx.siblings),
  ].join("");
  return page({
    title: `${ev.title} — ${ev.dateLabel} | ${SITE_NAME}`,
    description,
    canonical: itemPath("event", ev.id),
    trail,
    jsonLd: [articleLd(`${ev.title} (${ev.dateLabel})`, ev.summary, itemPath("event", ev.id))],
    body,
    current: "/events",
  });
}

/** No datePublished/dateModified: this is reference material with no publication event, and a
 * fabricated date is exactly the kind of padded structured data that gets a site penalised. */
const articleLd = (headline, summary, path) => ({
  "@context": "https://schema.org",
  "@type": "Article",
  headline: clip(headline, 110),
  description: clip(summary, 300),
  inLanguage: "en",
  isAccessibleForFree: true,
  author: PUBLISHER,
  publisher: PUBLISHER,
  mainEntityOfPage: { "@type": "WebPage", "@id": absolute(path) },
  url: absolute(path),
});

// ---------------------------------------------------------------- index + hub
export function indexPage(kind, records, describe) {
  const path = indexPath(kind.index);
  const trail = [
    { name: "Library", path: "/library" },
    { name: kind.indexTitle, path },
  ];
  const body = [
    heading(kind.indexTitle, `${records.length} articles`, ""),
    `<p class="lead">${esc(kind.indexBlurb)}</p>`,
    `<ul class="index-list">${records
      .map(
        (r) =>
          `<li><a href="${itemPath(kind.item, r.id)}"><b>${esc(r.name ?? r.title)}</b><span>${esc(
            clip(describe(r), 90)
          )}</span></a></li>`
      )
      .join("")}</ul>`,
  ].join("");
  return page({
    title: `${kind.indexTitle} — ${records.length} articles | ${SITE_NAME}`,
    description: clip(kind.indexBlurb),
    canonical: path,
    trail,
    jsonLd: [
      {
        "@context": "https://schema.org",
        "@type": "CollectionPage",
        name: kind.indexTitle,
        description: clip(kind.indexBlurb, 300),
        url: absolute(path),
        isPartOf: { "@type": "WebSite", name: SITE_NAME, url: ORIGIN },
      },
    ],
    body,
    wide: true,
    current: path,
    ogType: "website",
  });
}

export function hubPage(counts, total) {
  const trail = [{ name: "Library", path: "/library" }];
  const cards = [
    ["/places", "Places of the Bible", counts.locations, "Cities, regions, rivers, seas and mountains — history, archaeology and the passages that name each one."],
    ["/sites", "Biblical Sites & Archaeology", counts.pois, "Excavated sites, fortresses, pools and tombs, with what has actually been recovered at each."],
    ["/people", "People", counts.people, "Biblical figures, church fathers, reformers, and the rulers of the surrounding world."],
    ["/topics", "Topics & Doctrines", counts.topics, "Practices, doctrines, people groups and concepts the text assumes you already know."],
    ["/religions", "Religions and Denominations", counts.beliefTopics, "World religions, worldviews and the Christian traditions — founders, adherents, beliefs and practice, with an evangelical assessment and each one's own reply."],
    ["/events", "Bible & Church History Timeline", counts.timelineEvents, "Creation to the modern missions movement, with how firmly each date is established."],
  ];
  const body = [
    heading("The Capstone Bible Library", `${total} articles`, ""),
    `<p class="lead">A free reference library of the biblical world: every place, site, person, topic and dated event behind the Capstone Bible study app, written from a Protestant evangelical position and naming other traditions' views where they differ.</p>`,
    `<ul class="index-list">${cards
      .map(
        ([href, name, count, blurb]) =>
          `<li><a href="${href}"><b>${esc(name)} (${count})</b><span>${esc(blurb)}</span></a></li>`
      )
      .join("")}</ul>`,
    section(
      "How the dates are handled",
      p(
        "Every dated entry says how firmly its date is established — anchored by contemporary record, the traditional dating, genuinely disputed, or a later legendary convention — rather than presenting all four with the same confidence."
      )
    ),
  ].join("");
  return page({
    title: `Capstone Bible Library — ${total} articles on the people, places and history of the Bible`,
    description: clip(
      `A free reference library of the biblical world: ${counts.locations} places, ${counts.pois} archaeological sites, ${counts.people} people, ${counts.topics} topics and ${counts.timelineEvents} dated events.`
    ),
    canonical: "/library",
    trail,
    jsonLd: [
      {
        "@context": "https://schema.org",
        "@type": "CollectionPage",
        name: "The Capstone Bible Library",
        url: absolute("/library"),
        isPartOf: { "@type": "WebSite", name: SITE_NAME, url: ORIGIN },
      },
    ],
    body,
    wide: true,
    current: "/library",
    ogType: "website",
  });
}

// ---------------------------------------------------------------- about
/**
 * The public "About Capstone Bible" page at /about. The built-in words are Robbie's and live in
 * src/data/aboutPage.ts, which the app's own AboutView reads too. They are escaped and otherwise
 * untouched: no auto-linking, nothing added. "Back" is a plain link to the app.
 *
 * THE ONE PUBLIC PAGE THAT CARRIES A SCRIPT, AND WHY. The owner can change these words from the Admin
 * Console without a deploy (sql/051, lib/aboutContent.ts), and this address has to show the saved
 * text too. So the HTML below is the BUILT-IN text — what a crawler, a link preview and a reader
 * without JavaScript get, and what everyone gets if anything below fails — and `aboutLoaderScript`
 * then asks Supabase for the saved row and, only if one exists in the right shape, swaps the words.
 *
 * What that script is NOT, which is what AGENTS.md's "no script, no Supabase client, no session" rule
 * protects: it is not supabase-js, it has no session, sends no cookies (credentials: "omit"), stores
 * nothing, reads one row of one table that anon is granted SELECT on and that holds nothing but the
 * page's words, and it draws them with textContent — never innerHTML — so the saved text cannot become
 * markup. The anon key it carries is the same public key already in the app bundle. When the build has
 * no Supabase config, no script is emitted at all and the page is exactly the static document it was.
 */
export function aboutPage(about, supabase = null) {
  const trail = [{ name: about.ABOUT_TITLE, path: "/about" }];
  const body = [
    `<p class="back"><a href="/">‹ Back to Capstone Bible</a></p>`,
    heading(about.ABOUT_TITLE, "", ""),
    `<div id="about-words">`,
    `<blockquote class="pull">${esc(about.ABOUT_PULL_QUOTE)}</blockquote>`,
    ...about.ABOUT_SECTIONS.map((s) => {
      const inner = s.paragraphs.map((t) => p(esc(t))).join("");
      return s.heading ? section(s.heading, inner) : `<section>${inner}</section>`;
    }),
    `</div>`,
    aboutLoaderScript(supabase),
  ].join("");

  return page({
    title: about.ABOUT_TITLE,
    description: clip(about.ABOUT_PULL_QUOTE),
    canonical: "/about",
    trail,
    jsonLd: [
      {
        "@context": "https://schema.org",
        "@type": "AboutPage",
        name: about.ABOUT_TITLE,
        url: absolute("/about"),
        isPartOf: { "@type": "WebSite", name: SITE_NAME, url: ORIGIN },
      },
    ],
    body,
    current: "/about",
    ogType: "website",
  });
}

/** The inline loader for /about. See aboutPage() above. `ok` mirrors sql/051's
 * about_page_content_ok() and lib/aboutContent.ts's aboutContentProblem(): a row in any other shape
 * is ignored and the built-in text stays. Returns "" (no script) unless both values are present and
 * the URL is https. */
export function aboutLoaderScript(supabase) {
  const url = supabase?.url;
  const key = supabase?.anonKey;
  if (typeof url !== "string" || typeof key !== "string" || !/^https:\/\/[^\s"'<>]+$/.test(url) || !key) return "";
  const lit = (v) => JSON.stringify(v).replace(/</g, "\\u003c");
  return `<script>(function(){var U=${lit(url.replace(/\/+$/, ""))},K=${lit(key)};if(!window.fetch)return;
function str(v,max,blank){return typeof v==="string"&&v.length<=max&&(blank||v.trim().length>0)}
function ok(c){if(!c||typeof c!=="object"||Array.isArray(c)||Object.keys(c).length!==2||!str(c.quote,1000,true)||!Array.isArray(c.sections)||c.sections.length<1||c.sections.length>40)return false;
for(var i=0;i<c.sections.length;i++){var s=c.sections[i];if(!s||typeof s!=="object"||Object.keys(s).length!==2||!(s.heading===null||str(s.heading,200))||!Array.isArray(s.paragraphs)||s.paragraphs.length<1||s.paragraphs.length>100)return false;
for(var j=0;j<s.paragraphs.length;j++)if(!str(s.paragraphs[j],10000))return false}return true}
function el(tag,text,cls){var e=document.createElement(tag);e.textContent=text;if(cls)e.className=cls;return e}
fetch(U+"/rest/v1/about_page?id=eq.1&select=content",{headers:{apikey:K,Authorization:"Bearer "+K,Accept:"application/json"},credentials:"omit",cache:"no-store"})
.then(function(r){return r.ok?r.json():null}).then(function(rows){var c=rows&&rows[0]&&rows[0].content;var root=document.getElementById("about-words");if(!root||!ok(c))return;
var f=document.createDocumentFragment();if(c.quote.trim())f.appendChild(el("blockquote",c.quote,"pull"));
c.sections.forEach(function(s){var sec=document.createElement("section");if(s.heading)sec.appendChild(el("h2",s.heading));s.paragraphs.forEach(function(t){sec.appendChild(el("p",t))});f.appendChild(sec)});
while(root.firstChild)root.removeChild(root.firstChild);root.appendChild(f);root.setAttribute("data-source","saved")}).catch(function(){})})();</script>`;
}

// ---------------------------------------------------------------- account deletion
/**
 * The public account-deletion page at /delete-account.
 *
 * Google Play requires a deletion route reachable WITHOUT installing the app, at a public URL that
 * explains what is deleted and how to ask for it. "Sign in and look in settings" does not satisfy
 * that, because the reviewer checking it has not installed anything and has no account. So this is a
 * plain document with no script and no session — the same shape as every other page this generator
 * emits, and for the same reason: it has to be readable by something that will not run JavaScript
 * and will not log in.
 *
 * It is generated rather than hand-written because the words are a promise about what
 * `supabase/functions/delete-account/index.ts` actually does, and the in-app confirmation makes the
 * same promise. Both read src/data/accountDeletionNotice.ts, so the two cannot drift apart — which
 * is the whole reason AGENTS.md forbids hand-maintaining any part of the public site.
 */
export function deleteAccountPage(notice) {
  const trail = [{ name: "Delete your account", path: "/delete-account" }];
  const lines = (arr) =>
    `<ul class="index-list">${arr
      .map((l) => `<li><b>${esc(l.label)}</b><span>${esc(l.detail)}</span></li>`)
      .join("")}</ul>`;

  const body = [
    heading("Delete your Capstone Bible account", "Account deletion", ""),
    `<p class="lead">${esc(notice.ACCOUNT_DELETION_HEADLINE)}</p>`,
    section("How to delete your account", lines(notice.HOW_TO_DELETE)),
    section("What is deleted", lines(notice.DELETED_FOR_GOOD)),
    section("What is not deleted, and why", lines(notice.KEPT_AND_WHY)),
    section(
      "How long it takes",
      p(
        "Deletion runs immediately when you confirm it. Your account, your files and every row listed above are removed before the request finishes — there is no queue, no grace period and no way to reverse it. A request sent by email is completed once we have confirmed it came from the address on the account."
      )
    ),
    section(
      "Questions",
      p(
        `Write to <a href="mailto:${esc(notice.ACCOUNT_DELETION_CONTACT)}">${esc(notice.ACCOUNT_DELETION_CONTACT)}</a> and a person will answer.`
      )
    ),
  ].join("");

  return page({
    title: "Delete your Capstone Bible account",
    description: clip(
      "How to permanently delete your Capstone Bible account and everything in it — what is removed, what is kept and why, and how to ask if you cannot sign in."
    ),
    canonical: "/delete-account",
    trail,
    jsonLd: [
      {
        "@context": "https://schema.org",
        "@type": "WebPage",
        name: "Delete your Capstone Bible account",
        url: absolute("/delete-account"),
        isPartOf: { "@type": "WebSite", name: SITE_NAME, url: ORIGIN },
      },
    ],
    body,
    current: "/delete-account",
    ogType: "website",
  });
}

// ---------------------------------------------------------------- terms and privacy
/**
 * The public Terms of Service (/terms) and Privacy Policy (/privacy).
 *
 * Generated, not hand-written, for the same reason as /delete-account: the Privacy Policy is a
 * promise about what the app and its database actually do, and AGENTS.md forbids hand-maintaining
 * any part of the public site. The words live in src/data/legalDocuments.ts, which also holds the
 * single LEGAL_ENTITY constant the operator's legal name and address go into.
 *
 * The data uses two pieces of inline markup and nothing more: `[text](href)` and `**bold**`. Text is
 * escaped FIRST and the markup applied to the escaped string, so nothing in the data can open a tag;
 * an href is only honoured if it is site-relative, mailto: or https:.
 */
function legalInline(raw) {
  return esc(raw)
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/\[([^\]]+)\]\(((?:\/|mailto:|https:\/\/)[^)\s]*)\)/g, (_m, text, href) => `<a href="${href}">${text}</a>`);
}

export function legalPage(doc, { path, effectiveDate }) {
  const trail = [{ name: doc.title, path }];
  const block = (b) =>
    Array.isArray(b) ? `<ul>${b.map((li) => `<li>${legalInline(li)}</li>`).join("")}</ul>` : p(legalInline(b));
  const body = [
    heading(doc.title, "Capstone Bible", `Effective ${esc(effectiveDate)}`),
    ...doc.intro.map((t) => `<section>${p(legalInline(t))}</section>`),
    ...doc.sections.map((s) => section(s.heading, s.body.map(block).join(""))),
  ].join("");

  return page({
    title: `${doc.title} — Capstone Bible`,
    description: clip(doc.description),
    canonical: path,
    trail,
    jsonLd: [
      {
        "@context": "https://schema.org",
        "@type": "WebPage",
        name: `Capstone Bible ${doc.title}`,
        url: absolute(path),
        isPartOf: { "@type": "WebSite", name: SITE_NAME, url: ORIGIN },
      },
    ],
    body,
    current: path,
    ogType: "website",
  });
}

// ---------------------------------------------------------------- support
/**
 * The public Support page at /support — the "Support URL" both app stores ask for. Generated from
 * src/data/supportPage.ts for the same reason as /terms and /privacy: its sentences are promises about
 * how the app behaves, and AGENTS.md forbids hand-maintaining any part of the public site. Uses the
 * same inline markup as the legal pages (`[text](href)` and `**bold**`).
 */
export function supportPage(doc) {
  const path = "/support";
  const trail = [{ name: doc.title, path }];
  const block = (b) =>
    Array.isArray(b) ? `<ul>${b.map((li) => `<li>${legalInline(li)}</li>`).join("")}</ul>` : p(legalInline(b));
  const body = [
    heading(`${doc.title}`, "Capstone Bible", ""),
    ...doc.intro.map((t) => `<section>${p(legalInline(t))}</section>`),
    ...doc.sections.map((s) => section(s.heading, s.body.map(block).join(""))),
  ].join("");

  return page({
    title: `${doc.title} — Capstone Bible`,
    description: clip(doc.description),
    canonical: path,
    trail,
    jsonLd: [
      {
        "@context": "https://schema.org",
        "@type": "ContactPage",
        name: "Capstone Bible Support",
        url: absolute(path),
        isPartOf: { "@type": "WebSite", name: SITE_NAME, url: ORIGIN },
      },
    ],
    body,
    current: path,
    ogType: "website",
  });
}
