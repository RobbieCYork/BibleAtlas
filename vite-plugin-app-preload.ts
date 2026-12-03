import type { Plugin } from 'vite'

/**
 * Lets a signed-in reader's browser start downloading the app the moment the page arrives.
 *
 * Since 2026-12-01 the app is a separate chunk (src/AppRoot.tsx) that src/main.tsx loads with
 * `import()`, so a signed-out visitor on the landing page never downloads it. On its own that would
 * cost every signed-in reader a round trip: the entry script would have to download and run before
 * it asked for the app. This writes a few lines into index.html that, for a page that WILL load the
 * app — a session is saved on this device, or the URL is one main.tsx sends to the app — add
 * <link rel="modulepreload"> (and preload for its stylesheets) for the app chunk and every chunk it
 * imports, in parallel with the entry. A signed-out visit to "/" adds nothing.
 *
 * The test mirrors main.tsx's landingOnly() loosely, and it only ever decides whether to WARM the
 * cache: a wrong guess costs a download or a round trip, never a wrong screen.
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
        const script = `(function(){try{var a=0,s=[localStorage,sessionStorage];for(var j=0;j<2;j++)for(var i=0;i<s[j].length;i++){var k=s[j].key(i);if(/^sb-.+-auth-token$/.test(k)&&(s[j].getItem(k)||'').indexOf('refresh_token')>-1)a=1}if(!a&&location.pathname!=='/')a=1;if(!a&&/[?&](code|invite|joinGroup|joinChurch)=/.test(location.search))a=1;if(!a)return;${JSON.stringify(list)}.forEach(function(p){var l=document.createElement('link');if(p[0]==='style'){l.rel='preload';l.as='style'}else{l.rel='modulepreload'}l.crossOrigin='';l.href=p[1];document.head.appendChild(l)})}catch(e){}})();`
        return { html, tags: [{ tag: 'script', children: script, injectTo: 'head' }] }
      },
    },
  }
}
