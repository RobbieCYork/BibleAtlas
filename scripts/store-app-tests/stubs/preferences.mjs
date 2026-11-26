// Behaves like the real plugin object in one way that matters: Capacitor hands out a Proxy that
// answers ANY property with a callable, `then` included. Resolve a promise with it and the promise
// never settles. A plain-object stub hid exactly that bug.
const methods = {
  async get({ key }) { return { value: globalThis.__prefs.has(key) ? globalThis.__prefs.get(key) : null }; },
  async set({ key, value }) { globalThis.__prefs.set(key, value); },
  async remove({ key }) { globalThis.__prefs.delete(key); },
};
export const Preferences = new Proxy(methods, {
  get: (target, prop) => target[prop] ?? (() => Promise.reject(new Error(`"Preferences.${String(prop)}()" is not implemented on ios`)).catch(() => {})),
});
