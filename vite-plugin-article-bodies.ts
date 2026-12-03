import path from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Plugin } from 'vite'

/**
 * The article paywall's bundle half (sql/061, src/lib/articleBodySpec.ts,
 * scripts/article-bodies/README.md).
 *
 * 1. Replaces every article data module (locations, pois, people, topics, timelineEvents and the two
 *    belief files) with its HEADER-ONLY emission, so no article body is in any file a browser can
 *    download. The files on disk are untouched: capstone-content keeps editing them, and the name
 *    linker suite, the validators and scripts/article-bodies/build-sql.mjs keep reading every word.
 *    Only what is SHIPPED changes. Bodies reach a reader from `article_bodies` through
 *    get_article_body(), which checks entitlement.
 *
 * 2. Replaces the initialiser of ALL_QUESTIONS in src/data/gameQuestions.ts with the FREE part of the
 *    pool generated from the FULL data at build time (the generator is seeded, so every question is
 *    byte-identical to before). Questions that quote an article body ("member trivia", ~386) are not
 *    in the bundle: they live in `member_trivia` and arrive through get_games_access()
 *    (src/lib/gamesAccess.ts adds them to the pool for an entitled account).
 *
 * 3. After bundling, scans every emitted JS chunk for a distinctive sentence of every article body and member trivia question
 *    and FAILS THE BUILD if one is found. A paywall that leaks into the bundle must not deploy.
 */
export function articleBodiesPlugin(): Plugin {
  let root = process.cwd()
  let modules: Map<string, string> | null = null
  let questionsJson = ''
  let probes: { key: string; text: string }[] = []

  const loadLib = async () => {
    const lib = pathToFileURL(path.join(root, 'scripts/article-bodies/lib.mjs')).href
    return import(/* @vite-ignore */ lib)
  }

  return {
    name: 'article-bodies',
    enforce: 'pre',
    configResolved(config) {
      root = config.root
    },
    async buildStart() {
      const lib = await loadLib()
      const result = await lib.loadArticleBodies(root)
      modules = result.modules
      questionsJson = JSON.stringify(JSON.stringify(result.freeQuestions))
      probes = lib.allProbes(result)
      this.info(`article-bodies: ${result.rows.length} article bodies and ${result.memberQuestions.length} member trivia questions kept out of the bundle; ${result.freeQuestions.length} trivia questions precomputed`)
    },
    load(id) {
      if (!modules) return null
      return modules.get(id.split('?')[0]) ?? null
    },
    transform(code, id) {
      if (!modules || id.split('?')[0] !== path.join(root, 'src/data/gameQuestions.ts')) return null
      const start = code.indexOf('export const ALL_QUESTIONS: QuizQuestion[] = [')
      const end = start < 0 ? -1 : code.indexOf('\n];\n', start)
      if (start < 0 || end < 0 || code.indexOf('export const ALL_QUESTIONS', start + 1) >= 0) {
        throw new Error('article-bodies: could not find the ALL_QUESTIONS initialiser in gameQuestions.ts — update vite-plugin-article-bodies.ts')
      }
      const replaced =
        code.slice(0, start) +
        `export const ALL_QUESTIONS: QuizQuestion[] = JSON.parse(${questionsJson});\n` +
        code.slice(end + '\n];\n'.length)
      return { code: replaced, map: null }
    },
    generateBundle(_options, bundle) {
      const found: string[] = []
      for (const file of Object.values(bundle)) {
        if (file.type !== 'chunk') continue
        for (const p of probes) if (file.code.includes(p.text)) found.push(`${p.key} in ${file.fileName}`)
      }
      if (found.length > 0) {
        this.error(`article-bodies: ${found.length} article bodies / member questions leaked into the bundle, e.g. ${found.slice(0, 5).join('; ')}`)
      }
      this.info(`article-bodies: bundle scanned for ${probes.length} body and member-trivia sentences, none found`)
    },
  }
}
