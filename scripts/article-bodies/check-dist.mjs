// Scans EVERY file of a built app (default ./dist: JS, HTML, JSON, the pre-rendered pages, the
// sitemap, the offline shell) for a distinctive sentence of every article body. Exit 1 if any is found.
// The build already fails on a leak into a JS chunk (vite-plugin-article-bodies.ts); this also covers
// what other plugins write after bundling.
//
//   node scripts/article-bodies/check-dist.mjs [distDir] [--show "<sentence>"]
import fs from "node:fs";
import path from "node:path";
import { loadArticleBodies, probeStrings } from "./lib.mjs";

const dist = path.resolve(process.argv[2] && !process.argv[2].startsWith("--") ? process.argv[2] : "dist");
const { rows, questions } = await loadArticleBodies();
const probes = probeStrings(rows, JSON.stringify(questions));
const files = [];
const walk = (d) => {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.(js|mjs|html|json|xml|txt|css|webmanifest)$/.test(e.name)) files.push(p);
  }
};
walk(dist);
let found = 0;
for (const f of files) {
  const text = fs.readFileSync(f, "utf8");
  for (const p of probes) if (text.includes(p.text)) { found++; if (found <= 10) console.log(`LEAK ${p.key} in ${path.relative(dist, f)}`); }
}
console.log(`${files.length} files, ${probes.length} body sentences checked, ${found} found`);
process.exit(found ? 1 : 0);
