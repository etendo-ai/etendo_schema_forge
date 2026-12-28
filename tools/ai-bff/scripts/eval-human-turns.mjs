/**
 * Accuracy check of the `support-human-turns` classifier (src/humanTurns.js) against the REAL base model, over the
 * labelled conversations of test/fixtures/humanTurns.labelled.json. It costs model calls: run it by hand, it is not
 * part of the test suite.
 *
 *   OPENCODE_API_KEY=... OPENCODE_BASE_URL=... OPENCODE_MODEL=... node scripts/eval-human-turns.mjs [tune|holdout]
 *
 * `tune` is the set the prompt may be adjusted on; `holdout` is only reported. A case expected `either` is right
 * with both answers (a bare thanks after the assistant when the person asked nothing).
 */
import { readFileSync } from 'node:fs';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { CLASSIFY_TIMEOUT_MS, classifyHumanTurn } from '../src/humanTurns.js';
import { sdkGenerate } from '../src/preLookup.js';
import { agentModelId, opencodeProviderOptions } from '../src/server.js';
import { toRequest } from '../test/humanTurnsFixture.js';

const CONCURRENCY = 8;
const only = process.argv[2];
const cases = JSON.parse(readFileSync(new URL('../test/fixtures/humanTurns.labelled.json', import.meta.url), 'utf8'))
  .filter(c => !only || c.half === only);
const model = createOpenAICompatible(opencodeProviderOptions('eval-human-turns')).chatModel(agentModelId({}));

const results = [];
let next = 0;
await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
  while (next < cases.length) {
    const item = cases[next++];
    const started = Date.now();
    const answer = await classifyHumanTurn({ generate: sdkGenerate({ model, timeoutMs: CLASSIFY_TIMEOUT_MS }), ...toRequest(item) });
    results.push({ ...item, ...answer, ms: Date.now() - started });
  }
}));

console.log(`model: ${agentModelId({})}`);
for (const half of ['tune', 'holdout']) {
  const rows = results.filter(r => r.half === half).sort((a, b) => a.id.localeCompare(b.id));
  if (!rows.length) continue;
  const count = (expected, to) => rows.filter(r => r.expected === expected && r.to === to).length;
  const wrong = rows.filter(r => r.expected !== 'either' && r.to !== r.expected);
  console.log(`\n${half}: ${rows.length - wrong.length}/${rows.length} correct, ${rows.filter(r => r.source === 'fallback').length} fallback`);
  console.log('  expected \\ decided   person  assistant');
  for (const expected of ['person', 'assistant', 'either']) {
    console.log(`  ${expected.padEnd(19)} ${String(count(expected, 'person')).padStart(6)} ${String(count(expected, 'assistant')).padStart(10)}`);
  }
  for (const r of wrong) {
    console.log(`  WRONG ${r.id} [${r.category}] ${r.expected} -> ${r.to} (${r.source}): ${r.last}`);
  }
}
const times = results.map(r => r.ms).sort((a, b) => a - b);
console.log(`\nlatency ms: median ${times[Math.floor(times.length / 2)]}, max ${times[times.length - 1]}`);
