# Article bodies — the article paywall (sql/061)

Robbie, 2026-12-01: free members see only an article's **header**; everything from the **Snapshot**
down is for paying members — "a real paywall". So article bodies are **not in the app bundle**. They
live in `article_bodies` in Supabase and the only way to read one is `get_article_body()`, which
checks entitlement on every call.

| Piece | What it does |
|---|---|
| `src/lib/articleBodySpec.ts` | THE cut: which fields of each record type are body. One list, used by everything below. |
| `vite-plugin-article-bodies.ts` | Ships header-only data modules; precomputes the trivia pool; **fails the build** if any body sentence reaches a JS chunk. |
| `scripts/article-bodies/lib.mjs` | Loads the real data + spec into Node (rolldown) and computes the rows, the header-only modules and the trivia pool. |
| `scripts/article-bodies/build-sql.mjs` | Writes the SQL Editor steps: migration + body chunks + verify. `npm run bodies:sql -- <outDir>` |
| `scripts/article-bodies/check-dist.mjs` | Scans every file of a build (JS, HTML, JSON, sitemap) for body sentences. `npm run check:bodies` |
| `sql/061_article_paywall.sql` | Tables, the switch, `get_article_body`, entitlements, comps. |
| `sql/061_verify.sql` | Read-only check (template; the generated copy has the expected digest filled in). |
| `scripts/sql-rehearsal/061_article_paywall.mjs` | Applies 039 + 061 + the REAL generated load + verify in PGlite, twice, and proves the access rules. |
| `src/lib/articleBodies.ts` | The app: fetch on open, memory + device cache, offline fallback, "View as". |
| `src/components/ArticleBodyGate.tsx` | Loading / locked teaser / unavailable / error states. |
| `scripts/signed-in-harness/examples/article-paywall.mjs` | The whole flow in real Chrome against the real bodies. |

## The switch: ARTICLE_PAYWALL

A row in `feature_release`: `feature = 'article_paywall'`. **For this row only, `live = true` means the
paywall is ON.** Ships OFF. A missing row reads as OFF.

- In the app: Admin Console → **Paywall** → *Turn paywall on* (owner only; audited in `feature_release_log`).
- In the SQL Editor: `update feature_release set live = true, updated_at = now() where feature = 'article_paywall';`

While OFF every signed-in account reads every body — exactly as before. Admins (user_roles administrator /
owner) always read everything. While ON, only an unexpired `entitlements` row (`plus`; sources stripe,
app_store, play_store, comp, founding) reads bodies. `grant_comp(user_id, until, note)` /
`revoke_comp(user_id, note)` are owner-only.

## Games (Robbie, 2026-12-01: "Lock all games for free users")

Once the paywall is ON, every game is members-only, on the same entitlement:

- **Screen.** GameView asks `get_games_access(view_as)` once; a free account gets the locked Games screen
  ("Games are part of Capstone Plus") instead of Game Center. The Games tab and menu row stay.
- **Server.** A `BEFORE INSERT` trigger (`enforce_games_access`) on `game_players`, `saving_peter_players`
  and, once sql/057 exists, `twenty_q_players` refuses a free account's player row — so hosting and joining
  fail inside the existing create_*/join_* functions, which are not redefined. The app turns that refusal
  ("members only: games") into the upgrade screen, so a free friend a member invites sees the prompt, not
  an error. **If sql/057 is applied after 061, re-run 061's games trigger block.**
- **Member trivia.** Bible Trivia questions whose text overlaps any article body (386: person and topic
  snapshots, place facts, a few roles) are classified by text overlap in `lib.mjs`, removed from the
  bundle, loaded into `member_trivia` with the last body chunk, and returned by `get_games_access` to an
  entitled account, which adds them to the pool (`addMemberQuestions`).
- **Not gated server-side:** solo high-score writes (`game_high_scores`, `saving_peter_high_scores`) and the
  Scripture-only game data (public-domain Bible text), which stays in the bundle. Their UI is gated.
- Offline or the request failing: the last answer this account got on this device decides; a device
  with no answer yet is let in (no member trivia without its copy, and multiplayer needs the server).

## "View as" (admins)

Admin Console → Paywall → **View as**: Free member / Paid member / Admin. This device only; a pill stays on
screen with *Back to Admin* and a settings button that reopens the tab. Sent to the server as
`p_view_as`, which honours it for administrators/owners only and can only lower what they see; for
anyone else it is ignored (and the app does not send it).

## When article content changes — READ THIS, capstone-content

The repo is still the source of truth, but **the live site reads bodies from the database**. Editing
`src/data/*.ts` and deploying changes the headers immediately and the bodies **not at all** until the
load is re-run against production:

    npm run bodies:sql -- /tmp/bodies-sql     # regenerate every step
    # Robbie runs the body steps (each skips rows whose hash is unchanged) and then the verify.

A new article whose body is not loaded yet opens with "This article isn't available right now". The
app logs one console warning when the database holds a different version than the build. Ship the
content commit and the load together. (A deploy-time sync with the service-role key would remove this
manual step; it needs a Vercel secret, which is Robbie's.)

## Known residuals — by decision, listed so nobody rediscovers them

- **Other overlaps with body text left in the bundle** (a 48-character window scan of the built JS finds
  42): Scripture verses quoted both in an article and in a game or the reader, the name linker's phrase
  tables, the Religions records' header `role`, book introductions, and image credits. None is article
  prose.
- **Search** no longer matches or shows snapshot text or Bible references (they are not in the bundle);
  names, alternate names, roles and categories still match.
- **Share cards** made by a reader who can't read the body have no excerpt line; an entitled reader's
  card is unchanged.
- **Custom Map** (owner-only) can no longer match places to a passage by a place's Bible references.
- `public/audio/profiles/` is served statically. It is empty today; narration files added there would be
  public to anyone with the URL.
- Book introductions (`bookIntros.ts`) are reader material, not articles, and stay in the bundle.
