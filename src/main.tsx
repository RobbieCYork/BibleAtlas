import { Component, StrictMode, Suspense, lazy, useEffect, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './lib/viewportHeight'
import { TextSizeProvider } from './lib/textSize.tsx'
import { startUpdateChecks } from './lib/updateCheck'
import { wipePaidCopies } from './lib/articleBodyWipe'
import { storedSession, supabase } from './lib/supabase'
import { startAnalytics } from './lib/analytics'
import AuthGate from './components/AuthGate'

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

/* ── TWO WAYS IN ──────────────────────────────────────────────────────────────────────────────────
 * The app (App.tsx and everything under it: the map, the timeline, every data file) is ~2.3 MB of
 * compressed script. Until 2026-12-01 it was the only script, so a phone on a slow connection saw
 * nothing — not even the landing headline — until all of it had arrived (about 13 s on a throttled
 * mobile profile). The landing does not need any of it.
 *
 * So the app is its own chunk (AppRoot.tsx) and this entry decides which to draw:
 *   - a signed-out visit to the bare front door gets AuthGate straight from this small bundle;
 *   - anything else — a device with a saved session, or a URL the app itself must read (a
 *     `?code=` sign-in link, `?invite=` / `?joinGroup=` / `?joinChurch=`, a library path, a hash) —
 *     loads the app, which then shows AuthGate itself if there turns out to be no session, exactly
 *     as before. Those URLs stash their destination inside App.tsx, so they must reach it.
 * Signing in on the landing swaps to the app; the card starts fetching it as soon as the visitor
 * focuses a field, so by the time they press Log In it is usually already here.
 * ─────────────────────────────────────────────────────────────────────────────────────────────── */

/** Query parameters that say nothing to the app (campaign tags added by social sites and links). */
const HARMLESS_PARAM = /^(utm_[a-z]+|fbclid|gclid|igshid|mc_cid|mc_eid|ref)$/i

function landingOnly(): boolean {
  if (storedSession()) return false
  if (window.location.pathname !== '/' || window.location.hash) return false
  for (const key of new URLSearchParams(window.location.search).keys()) {
    if (!HARMLESS_PARAM.test(key)) return false
  }
  return true
}

let appImport: Promise<typeof import('./AppRoot.tsx')> | null = null
/** Starts (or joins) the download of the app chunk. A failure is not cached, so the next call
 * retries; the error boundary below handles the one the render is waiting on. */
function loadApp() {
  appImport ??= import('./AppRoot.tsx').catch((err) => {
    appImport = null
    throw err
  })
  return appImport
}
const AppRoot = lazy(loadApp)

/** Shown for the moment between signing in and the app chunk arriving. */
function OpeningApp() {
  return (
    <div className="boot-opening" role="status">
      <img src="/favicon.svg" alt="" width="48" height="48" />
      <p>Opening Capstone Bible…</p>
    </div>
  )
}

const CHUNK_RELOAD_KEY = 'cb:app-chunk-reload'

/** The app chunk failed to load. After a deploy the HTML this page came from can name a chunk the
 * server no longer has (the same stale-deploy case index.html's inline listener handles for the
 * entry files, which does not see a failed import()). One reload fetches the current page; a second
 * failure within a minute stops and says so instead of looping. */
class AppLoadBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  componentDidCatch() {
    let last = 0
    try {
      last = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY)) || 0
    } catch {
      return
    }
    if (Date.now() - last < 60_000) return
    try {
      sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()))
    } catch {
      return
    }
    window.location.reload()
  }
  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div className="boot-opening" role="alert">
        <p>Capstone Bible couldn&rsquo;t finish loading. Check your connection, then reload the page.</p>
        <button type="button" onClick={() => window.location.reload()}>
          Reload
        </button>
      </div>
    )
  }
}

function Boot({ startOnLanding }: { startOnLanding: boolean }) {
  const [onLanding, setOnLanding] = useState(startOnLanding)

  useEffect(() => {
    if (!onLanding) return
    // App.tsx starts usage analytics on mount; on the landing App is not mounted, so start it here
    // (idempotent — App's own call is then a no-op). Same first-party session counting as before.
    startAnalytics()
    // A real (non-anonymous) session from the card's Log In — or from another tab — opens the app.
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      if (session && !session.user.is_anonymous) setOnLanding(false)
    })
    return () => data.subscription.unsubscribe()
  }, [onLanding])

  if (onLanding) return <AuthGate onIntent={() => void loadApp().catch(() => {})} />
  return (
    <AppLoadBoundary>
      <Suspense fallback={<OpeningApp />}>
        <AppRoot />
      </Suspense>
    </AppLoadBoundary>
  )
}

const startOnLanding = landingOnly()
// No session on this device: no paid article text or member trivia stays on it (sql/061).
if (startOnLanding) wipePaidCopies()
if (!startOnLanding) void loadApp().catch(() => {})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <TextSizeProvider>
      <Boot startOnLanding={startOnLanding} />
    </TextSizeProvider>
  </StrictMode>,
)
