/**
 * Every stop of the active seasonal walk: when a stop opens, its pin and its name pill must be on the
 * map and clear of the walk card, the top controls (Map/Satellite, "Show All Pins", zoom), the
 * header and the tab bar. Checks the overview beat when the walk opens, then each stop by Next, in
 * several skins (owner persona, as skins are owner-only). Holy Week stops must also be at street
 * scale (SeasonalWalk.stopZoom), so its Jerusalem stops do not collapse onto one spot.
 *
 *   node scripts/signed-in-harness/run.mjs --persona owner --viewport 375x812 --script scripts/signed-in-harness/examples/walk-stops-framing.mjs
 *   ...and --viewport 1280x800. WALK=easter moves the page's clock to 2 April (Holy Week in Jerusalem);
 *   default is 10 December (The Road to Bethlehem). SKINS=kapow,skyreader,midnight (default).
 *
 * Map tiles are blocked in the closed harness, so screenshots show pins on a blank sheet; the
 * geometry assertions do not need tiles. Reads the live DOM.
 */
export default async function (h) {
  const env = process.env;
  const walk = env.WALK === "easter" ? "easter" : "bethlehem";
  const skins = (env.SKINS ?? "kapow,skyreader,midnight").split(",");
  const when = walk === "easter" ? new Date(new Date().getFullYear() + 1, 3, 2, 12) : new Date(new Date().getFullYear(), 11, 10, 12);
  await h.addInitScript(`(() => { const R = Date; const off = ${when.getTime()} - R.now();
    try { sessionStorage.setItem("seasonal-walk-prompt-shown", "1"); } catch {}
    class D extends R { constructor(...a) { if (a.length) super(...a); else super(R.now() + off); } static now() { return R.now() + off; } }
    window.Date = D; })();`);
  const phone = (await h.evaluate(() => innerWidth)) <= 768;

  /** Waits for the camera to stop, then a beat for markers and the popup to settle. */
  const zoomNow = () => h.evaluate(() => {
    const el = document.querySelector(".maplibregl-map");
    const key = el && Object.keys(el).find((k) => k.startsWith("__reactFiber"));
    let f = key ? el[key] : null;
    for (let d = 0; f && d < 60; d++, f = f.return) {
      for (let hk = f.memoizedState, j = 0; hk && j < 200; hk = hk.next, j++) {
        const v = hk.memoizedState;
        if (v && typeof v === "object" && v.current && typeof v.current.getZoom === "function") return v.current.getZoom();
      }
    }
    return null;
  });
  const settle = async () => {
    for (let i = 0; i < 40; i++) {
      await h.sleep(250);
      const moving = await h.evaluate(() => {
        const el = document.querySelector(".maplibregl-map");
        const key = el && Object.keys(el).find((k) => k.startsWith("__reactFiber"));
        let f = key ? el[key] : null;
        for (let d = 0; f && d < 60; d++, f = f.return) {
          for (let hk = f.memoizedState, j = 0; hk && j < 200; hk = hk.next, j++) {
            const v = hk.memoizedState;
            if (v && typeof v === "object" && v.current && typeof v.current.isMoving === "function") return v.current.isMoving();
          }
        }
        return false;
      });
      if (!moving) break;
    }
    await h.sleep(500);
  };

  const measure = () => h.evaluate(() => {
    const R = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return r.width && r.height ? { l: r.left, t: r.top, r: r.right, b: r.bottom } : null; };
    const pin = R(document.querySelector(".map-pin.map-pin-active, .poi-pin.poi-pin-active"));
    const label = R(document.querySelector(".map-name-popup .map-name-pill"));
    const map = R(document.querySelector(".maplibregl-map"));
    const obstacles = {
      card: R(document.querySelector(".walk-panel")),
      showAll: R(document.querySelector(".clear-selection-button")),
      mapSat: R(document.querySelector(".then-now-toggle")),
      zoom: R(document.querySelector(".maplibregl-ctrl-top-right .maplibregl-ctrl-group")),
      header: R(document.querySelector(".app-header")),
      tabs: R(document.querySelector(".mobile-tab-bar")),
      options: R(document.querySelector(".layer-controls")),
    };
    const hit = (a, b) => a && b && a.l < b.r - 1 && a.r > b.l + 1 && a.t < b.b - 1 && a.b > b.t + 1;
    const inside = (a) => a && map && a.l >= map.l - 1 && a.r <= map.r + 1 && a.t >= map.t - 1 && a.b <= map.b + 1;
    const blocked = [];
    for (const [name, o] of Object.entries(obstacles)) {
      if (hit(pin, o)) blocked.push(`pin under ${name}`);
      if (hit(label, o)) blocked.push(`label under ${name}`);
    }
    return {
      title: document.querySelector(".walk-stop-label")?.textContent,
      progress: document.querySelector(".walk-panel-progress")?.textContent,
      pin: !!pin, label: label ? document.querySelector(".map-name-pill").textContent : null,
      pinInside: inside(pin), labelInside: inside(label), blocked,
    };
  });

  for (const skin of skins) {
    h.section(`${walk}, ${skin}, ${h.viewport}`);
    await h.evaluate((s) => localStorage.setItem("app-skin", s), skin);
    await h.reload();
    await h.sleep(2500);
    if (phone) { await h.click('.mobile-tab[data-menu="map"]'); await h.sleep(800); }
    if (await h.exists('[aria-label="Expand options"]')) await h.click('[aria-label="Expand options"]');
    await h.sleep(300);
    await h.click(".layer-walk-start");
    await h.sleep(800);
    await settle();
    const total = Number((await h.text(".walk-panel-progress")).match(/of (\d+)/)[1]);
    for (let i = 0; i < total; i++) {
      if (i > 0) { await h.click({ css: ".walk-nav-button", text: "Next" }); await h.sleep(400); await settle(); }
      const m = await measure();
      const step = i === 0 ? "overview + stop 1" : `stop ${i + 1}`;
      h.assert(m.pin && m.label && m.pinInside && m.labelInside && m.blocked.length === 0,
        `${step} "${m.title}": pin ${m.pin ? "shown" : "MISSING"}, label "${m.label}", inside ${m.pinInside}/${m.labelInside}${m.blocked.length ? ", " + m.blocked.join(", ") : ""}`);
      // Holy Week's stops are a few hundred metres apart: each stop must be at street scale.
      if (walk === "easter" && i > 0) {
        const z = await zoomNow();
        h.assert(z !== null && z >= 13.5, `${step}: street-scale zoom (${z?.toFixed(2)})`);
      }
      await h.screenshot(`walk-stop-${walk}-${skin}-${h.viewport}-${String(i + 1).padStart(2, "0")}.png`);
    }
  }
}
