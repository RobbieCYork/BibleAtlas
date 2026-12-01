/** Removes every paid article body and member-trivia copy this device holds (lib/articleBodies.ts,
 * lib/gamesAccess.ts). Dependency-free on purpose: main.tsx calls it on the signed-out landing, which
 * does not load the app. */
export function wipePaidCopies(): void {
  try {
    for (const k of Object.keys(localStorage)) {
      if (k.startsWith("article-body-v1") || k.startsWith("games-access-v1:")) localStorage.removeItem(k);
    }
  } catch {
    /* storage blocked: nothing stored either */
  }
}
