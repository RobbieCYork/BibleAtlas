import type { Plugin } from 'vite'

/**
 * Lets the browser start downloading the app the moment the page arrives.
 *
 * The app is a separate chunk (src/AppRoot.tsx) that src/main.tsx loads with `import()`. On its own
 * that would cost every visit a round trip: the entry script would have to download and run before it
 * asked for the app. This writes a few lines into index.html that add <link rel="modulepreload"> (and
 * preload for its stylesheets) for the app chunk and every chunk it imports, in parallel with the
 * entry.
 *
 * From 2026-12-01 to 2026-12-04 this was skipped for a signed-out visit to "/", which drew only the
 * landing and never loaded the app. Since guest access (2026-12-04) every visit loads the app, so the
 * hint is written for every visit. It only ever WARMS the cache: it never decides what is drawn.
 */
export function appPreloadPlugin(): Plugin {
  return {
    name: 'app-preload',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html, ctx) {
        const bundle = ctx.bundle
        if (!bundle) return html
        const app = Object.values(bundle).find(
          (c) => c.type === 'chunk' && !!c.facadeModuleId && /[\\/]src[\\/]AppRoot\.tsx$/.test(c.facadeModuleId),
        )
        if (!app || app.type !== 'chunk') throw new Error('app-preload: no chunk for src/AppRoot.tsx — is it still imported with import()?')
        const js = new Set<string>()
        const css = new Set<string>()
        const visit = (fileName: string) => {
          if (js.has(fileName)) return
          const c = bundle[fileName]
          if (!c || c.type !== 'chunk') return
          js.add(fileName)
          c.viteMetadata?.importedCss.forEach((f) => css.add(f))
          c.imports.forEach(visit)
        }
        visit(app.fileName)
        // Anything the page already names (the entry and its own imports) needs no second hint.
        const list = [...js].filter((f) => !html.includes(`/${f}`)).map((f) => ['modulepreload', `/${f}`])
        for (const f of css) if (!html.includes(`/${f}`)) list.push(['style', `/${f}`])
        const script = `(function(){try{${JSON.stringify(list)}.forEach(function(p){var l=document.createElement('link');if(p[0]==='style'){l.rel='preload';l.as='style'}else{l.rel='modulepreload'}l.crossOrigin='';l.href=p[1];document.head.appendChild(l)})}catch(e){}})();`
        return { html, tags: [{ tag: 'script', children: script, injectTo: 'head' }] }
      },
    },
  }
}
