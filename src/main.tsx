import { Component, StrictMode, Suspense, lazy, useEffect, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './lib/viewportHeight'
import { TextSizeProvider } from './lib/textSize.tsx'
import { startUpdateChecks } from './lib/updateCheck'
import { wipePaidCopies } from './lib/articleBodyWipe'
import { hydrateStoredSession, storedSession, supabase } from './lib/supabase'
import { isNativeAuthStorage } from './lib/authStorage'
import { startAnalytics } from './lib/analytics'
import AuthGate from './components/AuthGate'
import { initNativeApp } from './lib/nativeApp'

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

void initNativeApp()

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

/* ── NOT FOUND ────────────────────────────────────────────────────────────────────────────────────
 * Article URLs (/topic/<id> ...) are all rewritten to this shell (vercel.json), so a made-up id used to
 * show the landing page. /library-ids.json (written at build time from the data files, ids only) says
 * which ids exist; an unknown one gets a not-found screen. If the list cannot be fetched the visit
 * proceeds as before, so a network blip never blocks a real link. */
const ARTICLE_URL = /^\/(place|site|person|topic|religion|event)\/([^/]+)\/?$/

function articleUrlParts(): { kind: string; id: string } | null {
  const m = window.location.pathname.match(ARTICLE_URL)
  if (!m) return null
  try {
    return { kind: m[1], id: decodeURIComponent(m[2]) }
  } catch {
    return { kind: m[1], id: '' }
  }
}

function NotFoundScreen() {
  return (
    <div className="boot-opening" role="main">
      <img src="/favicon.svg" alt="" width="48" height="48" />
      <h1 style={{ margin: '12px 0 4px' }}>Page not found</h1>
      <p>We couldn&rsquo;t find that article. It may have been mistyped or moved.</p>
      <a className="boot-not-found-link" href="/" style={{ color: 'inherit', fontWeight: 600 }}>
        Go to Capstone Bible
      </a>
    </div>
  )
}

/** Wraps Boot: checks an article URL against the id list before drawing anything. */
function Root({ startOnLanding }: { startOnLanding: boolean }) {
  const target = articleUrlParts()
  const [state, setState] = useState<'checking' | 'ok' | 'missing'>(target ? 'checking' : 'ok')
  useEffect(() => {
    if (!target) return
    let live = true
    const ctrl = new AbortController()
    const timer = window.setTimeout(() => ctrl.abort(), 4000)
    fetch('/library-ids.json', { signal: ctrl.signal })
      .then((r) => (r.ok ? (r.json() as Promise<Record<string, string[]>>) : Promise.reject(new Error('list'))))
      .then((ids) => {
        const list = ids[target.kind]
        if (live) setState(Array.isArray(list) && !list.includes(target.id) ? 'missing' : 'ok')
      })
      .catch(() => {
        if (live) setState('ok')
      })
      .finally(() => window.clearTimeout(timer))
    return () => {
      live = false
      ctrl.abort()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  if (state === 'checking') return <OpeningApp />
  if (state === 'missing') return <NotFoundScreen />
  return <Boot startOnLanding={startOnLanding} />
}

/** Native app: the saved session lives in Preferences (async), so load it before deciding between the
 * landing card and the app. A browser starts at once, exactly as before. */
async function start() {
  if (isNativeAuthStorage()) await hydrateStoredSession()
  const startOnLanding = landingOnly()
  // No session on this device: no paid article text or member trivia stays on it (sql/061).
  if (startOnLanding) wipePaidCopies()
  if (!startOnLanding) void loadApp().catch(() => {})

  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <TextSizeProvider>
        <Root startOnLanding={startOnLanding} />
      </TextSizeProvider>
    </StrictMode>,
  )
}

void start()
