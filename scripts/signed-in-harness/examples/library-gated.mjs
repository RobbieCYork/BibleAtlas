/**
 * The library is behind sign-in.
 *   node scripts/signed-in-harness/run.mjs --persona signedout --viewport 375x667 --script scripts/signed-in-harness/examples/library-gated.mjs
 *   (also at 1280x800)
 * Signed out: the footer reads About · Terms · Privacy and no Library link; /library and an article URL
 * show the sign-in screen; then signing in as a member (same page, same fake database) opens the article
 * the visitor was headed for, and the URL is reset to "/".
 */
export default async (h) => {
  h.section(`library gated — ${h.viewport}`);
  await h.waitFor(".auth-gate-contact");
  const foot = await h.evaluate(() => [...document.querySelectorAll(".auth-gate-contact")].pop().textContent);
  h.assert(foot === "About Capstone Bible · Terms of Service · Privacy Policy", `footer reads: ${foot}`);
  const body = await h.evaluate(() => document.body.innerText);
  h.assert(!/library/i.test(body), "no word 'library' anywhere on the signed-out screen");
  h.assert(!(await h.exists('a[href="/library"]')), "no /library link");

  await h.goto("/library");
  await h.waitFor(".auth-gate-contact");
  h.assert(await h.exists(".auth-gate-contact"), "/library shows the sign-in screen");
  await h.goto("/person/paul-of-tarsus");
  await h.waitFor(".auth-gate-contact");
  h.assert(await h.exists(".auth-gate-contact"), "/person/paul-of-tarsus shows the sign-in screen");
  const pending = await h.evaluate(() => localStorage.getItem("pending-library-destination"));
  h.assert(pending && pending.includes("paul-of-tarsus"), `destination remembered: ${pending}`);
  h.assert((await h.evaluate(() => location.pathname)) === "/", "URL reset to /");
  await h.screenshot(`library-gated-signedout-${h.viewport}.png`);

  await h.asPersona("member");
  await h.sleep(2500);
  const state = await h.evaluate(() => ({
    gate: !!document.querySelector(".auth-gate-contact"),
    paul: /Paul/.test(document.body.innerText),
    pending: localStorage.getItem("pending-library-destination"),
    path: location.pathname,
  }));
  h.assert(!state.gate, "signed in: gate gone");
  h.assert(state.paul, "signed in: Paul's article is open");
  h.assert(state.pending === null, "pending destination consumed");
  await h.screenshot(`library-gated-signedin-${h.viewport}.png`);
};
