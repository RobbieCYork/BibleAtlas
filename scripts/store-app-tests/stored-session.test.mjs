// storedSession() is synchronous. In the native app the session lives in Preferences (async), so a cold
// start must hydrate it first (hydrateStoredSession), or an offline launch shows sign-in. Browser: unchanged.
import { load, fakeStorage, check, done } from "./bundle.mjs";
const URLX = "https://abcd.supabase.co";
const KEY = "sb-abcd-auth-token";
const session = { access_token: "a", refresh_token: "r", expires_at: 1, user: { id: "u1", is_anonymous: false } };
async function fresh(native) {
  globalThis.__native = native;
  globalThis.__prefs = new Map();
  globalThis.window = { localStorage: fakeStorage(), sessionStorage: fakeStorage(), addEventListener() {} };
  globalThis.localStorage = window.localStorage;
  globalThis.document = { addEventListener() {}, visibilityState: "visible" };
  return load("src/lib/supabase.ts", {}, { VITE_SUPABASE_URL: URLX, VITE_SUPABASE_ANON_KEY: "anon" });
}
const hang = setTimeout(() => { console.log("FAIL: a call never settled"); process.exit(1); }, 20000);

let m = await fresh(false);
window.localStorage.setItem(KEY, JSON.stringify(session));
check("browser: storedSession reads localStorage synchronously, no hydrate", m.storedSession()?.user.id === "u1");
await m.hydrateStoredSession();
check("browser: hydrate is a no-op", m.storedSession()?.user.id === "u1");

m = await fresh(true);
globalThis.__prefs.set(KEY, JSON.stringify(session));
check("native: before hydrate, nothing is known (the gap)", m.storedSession() === null);
await m.hydrateStoredSession();
check("native: after hydrate, the saved reader is found", m.storedSession()?.user.id === "u1");
m.removeStoredSession();
check("native: removeStoredSession forgets it", m.storedSession() === null);

m = await fresh(true);
await m.hydrateStoredSession();
check("native: nothing saved -> null", m.storedSession() === null);
clearTimeout(hang);
done();
