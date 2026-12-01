/**
 * The whole app, loaded as its own chunk.
 *
 * main.tsx imports this with `import()` so that a signed-out visitor on the landing page never
 * downloads it: the landing (AuthGate) is drawn by the small entry bundle, and this module — App, the
 * map, the timeline, every data file and panel — arrives only for a device with a session, a link the
 * app has to handle (`?code=`, `?invite=`, a library path), or the moment someone signs in.
 *
 * Everything below used to sit in main.tsx and still runs exactly once, before App first renders.
 * The two stylesheets stay AFTER App (and so after App.css) in import { startArticleAccess } from "./lib/articleBodies";
import order, as before: skins.css's
 * overrides must win ties against App.css, and pageBackgrounds.css after that.
 */
import App from "./App.tsx";
import { MobileTabsProvider } from "./lib/mobileTabs.tsx";
import { startFeatureRelease } from "./lib/features";
import { initOfflineBibles } from "./lib/offline/bibles";
import { SkinController } from "./lib/skin";
import { installScreenCapture } from "./lib/screenCapture";
// Skins (every signed-in reader). Must load AFTER App.css (imported via App above) so its overrides win ties.
import "./skins.css";
// Kapow, Doodle, Outpost and Linen. Same scoping rules as skins.css.
import "./skins-unique.css";
// Photographs behind the bare landing screens. After skins.css for the same reason.
import "./pageBackgrounds.css";

// Report a Problem screenshots: start noting which fonts and images the page loads (lib/screenCapture.ts).
// Resource Timing is buffered, so what the landing loaded before this chunk arrived is still seen.
installScreenCapture();
// Fidelity probe for the screenshot capture. Only in builds made with VITE_CAPTURE_PROBE=1; the
// constant comparison lets the bundler drop the import from every other build.
if (import.meta.env.VITE_CAPTURE_PROBE === "1") {
  void import("./lib/screenCaptureProbe").then((m) => m.installCaptureProbe());
}

// Testing / Live feature stages (sql/039). Loads once, fails open to Live — see lib/features.ts.
startFeatureRelease();
// Before the first render of the app, so a start with no session wipes any paid article text a
// previous account left on this device (lib/articleBodies.ts).
startArticleAccess();

// Downloaded Bibles: read what is on this device, resume a download that was cut off, and keep the
// offline copy of the app in step.
void initOfflineBibles();

export default function AppRoot() {
  return (
    <MobileTabsProvider>
      <SkinController />
      <App />
    </MobileTabsProvider>
  );
}
