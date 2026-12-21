/**
 * Hit@5 of the local code index on the code-search benchmark of the core repository
 * (scripts/code-search-benchmark/code-search-benchmark.json): for each question, the terms a model would write
 * (English, Spanish, and the oracle identifiers) are searched and the rank of the first expected file is printed.
 * `(core)` marks a hit on a file of the backend answer set (`expected`); a hit without it is on a file that GitHub
 * could already reach (`expected_indexed`).
 *
 *   node scripts/code-index-bench.mjs /tmp/code-index path/to/code-search-benchmark.json [terms-en]
 */
import { readFileSync } from 'node:fs';
import { codeIndexDir, searchCodeIndex } from '../src/codeIndex.js';
const REPO = { 'etendo-ai/etendo_core': 'etendo_core', 'etendo-ai/com.etendoerp.go': 'com.etendoerp.go', 'etendo-ai/etendo_schema_forge': 'schema_forge', 'etendo-ai/schema_forge_core': 'schema_forge' };
const [indexDir, benchmark, verbose] = process.argv.slice(2);
if (!indexDir || !benchmark) { console.error('usage: code-index-bench.mjs INDEX_DIR BENCHMARK_JSON [terms-en|terms-es|oracle]'); process.exit(2); }
const bench = JSON.parse(readFileSync(benchmark, 'utf8'));
const index = codeIndexDir({ AI_BFF_CODE_INDEX_DIR: indexDir });
if (!index) throw new Error('no index (is AI_BFF_CODE_INDEX_DIR built, and is ripgrep installed?)');
const variants = { 'terms-en': 'model_terms', 'terms-es': 'model_terms_es', oracle: 'oracle_terms' };
const tot = {};
for (const q of bench.questions) {
  const exp = new Set(q.expected.map(e => `${REPO[e.repo]}/${e.path}`));
  const expIdx = new Set((q.expected_indexed || []).map(e => `${REPO[e.repo]}/${e.path}`));
  let line = q.id + ' ';
  for (const [name, key] of Object.entries(variants)) {
    const t0 = Date.now();
    const r = await searchCodeIndex({ index, terms: q[key], area: q.area });
    const paths = r.results.map(x => x.path);
    const rank = paths.findIndex(p => exp.has(p) || expIdx.has(p));
    const rankCore = paths.findIndex(p => exp.has(p));
    line += `${name}:${rank >= 0 ? 'HIT@' + (rank + 1) : 'miss'}${rankCore >= 0 ? '(core)' : ''}/${Date.now() - t0}ms  `;
    tot[name] = (tot[name] || 0) + (rank >= 0 ? 1 : 0);
    tot[name + '-core'] = (tot[name + '-core'] || 0) + (rankCore >= 0 ? 1 : 0);
    if (verbose && name === verbose) { console.log('  ' + q.question_es); r.results.forEach(x => console.log('    ' + x.path + ' ' + x.lines)); }
  }
  console.log(line);
}
console.log(tot);
