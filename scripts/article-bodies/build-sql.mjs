// Writes the article_bodies data load (sql/061) from the repo's data files, as a few SQL files the
// Supabase SQL Editor can run one after another.
//
//   node scripts/article-bodies/build-sql.mjs [outDir] [--max-bytes 1200000]
//   (npm run bodies:sql -- <outDir>)
//
// Output, in run order:
//   01-migration-and-bodies-1-of-N.sql
//                          sql/061_article_paywall.sql verbatim (its own transaction: pre-flight,
//                          schema, switch OFF), then the first chunk of bodies.
//   02-bodies-2-of-N.sql … the rest of the bodies, chunks of at most --max-bytes, evened out. Each
//                          chunk is one transaction that
//                          first checks article_bodies exists, then UPSERTs; a row whose content_hash
//                          is unchanged is not rewritten. Re-running any chunk is harmless.
//                          The LAST chunk also deletes rows for articles no longer in the repo, but
//                          only once every expected row is present with the expected hash. It also
//                          loads the member trivia questions and drops ones no longer generated.
//   NN-verify.sql          read-only: sql/061_verify.sql plus the digest this commit expects.
//
// Every chunk is idempotent. Never hand-edit the output; regenerate it.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { REPO_ROOT, loadArticleBodies, setDigest } from "./lib.mjs";

const args = process.argv.slice(2);
const maxIdx = args.indexOf("--max-bytes");
const MAX = maxIdx >= 0 ? Number(args[maxIdx + 1]) : 1_200_000;
const outDir = path.resolve(args.find((a, i) => !a.startsWith("--") && args[i - 1] !== "--max-bytes") ?? "article-bodies-sql");
const TAG = "$b061$";

const { rows, memberQuestions } = await loadArticleBodies();
const lit = (s) => `'${String(s).replace(/'/g, "''")}'`;
const digest = setDigest(rows);
const triviaDigest = crypto.createHash("md5").update(memberQuestions.map((q) => `${q.id}:${q.hash}`).join(","), "utf8").digest("hex");

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

const values = rows.map((r) => {
  const json = JSON.stringify(r.body);
  if (json.includes(TAG)) throw new Error(`body of ${r.kind}:${r.id} contains the dollar-quote tag ${TAG}`);
  return `  (${lit(r.kind)}, ${lit(r.id)}, ${TAG}${json}${TAG}::jsonb, ${lit(r.hash)})`;
});

// As few chunks as --max-bytes allows, evened out so none is a sliver. The member trivia rides in the
// last chunk, so it counts toward the total and the last chunk gets that much fewer bodies.
const triviaBytes = memberQuestions.reduce((n, q) => n + JSON.stringify(q.question).length + 100, 0);
const total = values.reduce((n, v) => n + v.length + 2, 0) + triviaBytes;
const target = total / Math.ceil(total / MAX);
const chunks = [];
let cur = [];
let size = 0;
for (const v of values) {
  cur.push(v);
  size += v.length + 2;
  if (size >= target && chunks.length < Math.ceil(total / MAX) - 1) { chunks.push(cur); cur = []; size = 0; }
}
if (cur.length) chunks.push(cur);

const pad = (n) => String(n).padStart(2, "0");
let step = 1;
const files = [];
const write = (name, text) => {
  const file = `${pad(step++)}-${name}.sql`;
  fs.writeFileSync(path.join(outDir, file), text);
  files.push({ file, bytes: Buffer.byteLength(text) });
};

const migration = fs.readFileSync(path.join(REPO_ROOT, "sql/061_article_paywall.sql"), "utf8");

const expectedList = rows.map((r) => `(${lit(r.kind)}, ${lit(r.id)}, ${lit(r.hash)})`).join(",\n    ");

const triviaValues = memberQuestions.map((q) => {
  const json = JSON.stringify(q.question);
  if (json.includes(TAG)) throw new Error(`member trivia ${q.id} contains the dollar-quote tag ${TAG}`);
  return `  (${lit(q.id)}, ${TAG}${json}${TAG}::jsonb, ${lit(q.hash)})`;
});
const triviaIds = memberQuestions.map((q) => lit(q.id)).join(", ");

// Member trivia rides in the LAST chunk (it is small), so the step count does not grow.
const triviaLoad = `
-- Member trivia: the ${memberQuestions.length} Bible Trivia questions that quote an article body (sql/061 §8).
do $pre2$ begin
  if to_regclass('public.member_trivia') is null then
    raise exception '061 load: public.member_trivia does not exist — run the migration step first. Nothing changed.';
  end if;
end $pre2$;

insert into public.member_trivia (id, question, content_hash) values
${triviaValues.join(",\n")}
on conflict (id) do update
  set question = excluded.question, content_hash = excluded.content_hash, updated_at = now()
  where public.member_trivia.content_hash is distinct from excluded.content_hash;

-- Questions no longer generated are removed (the load above always holds the full set).
delete from public.member_trivia where id not in (${triviaIds});
`;

chunks.forEach((chunk, i) => {
  const last = i === chunks.length - 1;
  const prune = !last ? "" : triviaLoad + `
-- Remove bodies of articles that no longer exist in the repo — only when every expected article is
-- present with the expected hash (i.e. every earlier chunk has been run). Otherwise: a notice, no delete.
do $prune$
declare v_ok integer; v_gone integer;
begin
  with expected(kind, id, hash) as (values
    ${expectedList})
  select count(*) into v_ok from expected e join public.article_bodies b
    on b.kind = e.kind and b.id = e.id and b.content_hash = e.hash;
  if v_ok <> ${rows.length} then
    raise notice '061 load: % of ${rows.length} articles present and current, so nothing was pruned. Run the earlier body steps, then this one again.', v_ok;
    return;
  end if;
  with expected(kind, id) as (values
    ${rows.map((r) => `(${lit(r.kind)}, ${lit(r.id)})`).join(", ")})
  delete from public.article_bodies b
   where not exists (select 1 from expected e where e.kind = b.kind and e.id = b.id);
  get diagnostics v_gone = row_count;
  raise notice '061 load: all ${rows.length} articles present and current; % stale rows removed.', v_gone;
end
$prune$;
`;
  write(
    i === 0 ? `migration-and-bodies-1-of-${chunks.length}` : `bodies-${i + 1}-of-${chunks.length}`,
    `${i === 0 ? migration + "\n\n" : ""}-- 061 article bodies, part ${i + 1} of ${chunks.length} (${chunk.length} articles). Generated by
-- scripts/article-bodies/build-sql.mjs — do not edit. Idempotent: safe to run again.
-- Set digest this load is for: ${digest}
begin;
do $pre$ begin
  if to_regclass('public.article_bodies') is null then
    raise exception '061 load: public.article_bodies does not exist — run the migration step first. Nothing changed.';
  end if;
end $pre$;

insert into public.article_bodies (kind, id, body, content_hash) values
${chunk.join(",\n")}
on conflict (kind, id) do update
  set body = excluded.body, content_hash = excluded.content_hash, updated_at = now()
  where public.article_bodies.content_hash is distinct from excluded.content_hash;
${prune}
commit;
`
  );
});

const verifyStatic = fs.readFileSync(path.join(REPO_ROOT, "sql/061_verify.sql"), "utf8");
write(
  "verify",
  verifyStatic
    .replaceAll("__EXPECTED_COUNT__", String(rows.length))
    .replaceAll("__EXPECTED_DIGEST__", digest)
    .replaceAll("__EXPECTED_TRIVIA_COUNT__", String(memberQuestions.length))
    .replaceAll("__EXPECTED_TRIVIA_DIGEST__", triviaDigest)
);

console.log(`${rows.length} articles, digest ${digest}; ${memberQuestions.length} member trivia questions, digest ${triviaDigest}`);
for (const f of files) console.log(`${f.file}  ${(f.bytes / 1e6).toFixed(2)} MB`);
console.log(`written to ${outDir}`);
