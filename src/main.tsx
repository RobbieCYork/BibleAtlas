import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './lib/viewportHeight'
import App from './App.tsx'
import { TextSizeProvider } from './lib/textSize.tsx'
import { MobileTabsProvider } from './lib/mobileTabs.tsx'
import { startUpdateChecks } from './lib/updateCheck'
import { startFeatureRelease } from './lib/features'
import { initOfflineBibles } from './lib/offline/bibles'
import { SkinController } from './lib/skin'
import { installScreenCapture } from './lib/screenCapture'
// Skins (every signed-in reader). Must load AFTER App.css (imported via App above) so its overrides win ties.
import './skins.css'
// Photographs behind the bare landing screens. After skins.css for the same reason.
import './pageBackgrounds.css'

// Applied synchronously, before the first paint, so a reader whose saved Theme is a dark one
// (Midnight, Dark) doesn't see a flash of light first. SkinController takes over once React mounts.
// The old Light/Dark setting ("app-theme") is migrated into a Theme by lib/skin.tsx and then ignored.
try {
  const savedSkin = localStorage.getItem('app-skin')
  const legacyDark = localStorage.getItem('app-theme') === 'dark' && !savedSkin
  document.documentElement.setAttribute('data-theme', savedSkin === 'midnight' || savedSkin === 'dark' || legacyDark ? 'dark' : 'light')
} catch {
  document.documentElement.setAttribute('data-theme', 'light')
}

startUpdateChecks()

// Report a Problem screenshots: start noting which fonts and images the page loads (lib/screenCapture.ts).
installScreenCapture()
// Fidelity probe for the screenshot capture. Only in builds made with VITE_CAPTURE_PROBE=1; the
// constant comparison lets the bundler drop the import from every other build.
if (import.meta.env.VITE_CAPTURE_PROBE === '1') {
  void import('./lib/screenCaptureProbe').then((m) => m.installCaptureProbe())
}

// Testing / Live feature stages (sql/039). Loads once, fails open to Live — see lib/features.ts.
startFeatureRelease()

// Downloaded Bibles: read what is on this device, resume a download that was cut off, and keep the
// offline copy of the app in step.
void initOfflineBibles()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <TextSizeProvider>
      <MobileTabsProvider>
        <SkinController />
        <App />
      </MobileTabsProvider>
    </TextSizeProvider>
      </StrictMode>,
)
