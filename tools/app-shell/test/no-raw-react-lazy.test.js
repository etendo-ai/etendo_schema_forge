import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * ETP-6975 guardrail — lazy components go through `lazyWithPreloadRecovery`.
 *
 * `vitePreloadRecovery` prevents `vite:preloadError` before reloading, which makes a dynamic
 * import resolve `undefined`; a raw `React.lazy` then throws a TypeError reading `.default`.
 * Use `lazyWithPreloadRecovery` from `src/lib/lazyWithPreloadRecovery.js`.
 *
 * Way out, deliberately visible in a diff: a `raw-lazy-ok: <reason>` comment on the line or
 * directly above it.
 */

const __dirname = dirname(fileURLToPath(import.meta.url));
const SRC = join(__dirname, '..', 'src');
const HELPER = join('lib', 'lazyWithPreloadRecovery.js');
const OPT_OUT = 'raw-lazy-ok';
const RAW_LAZY = /(?<![\w$])(?:React\.)?lazy\s*\(/;

export function isRawLazyLine(line) {
  const trimmed = line.trim();
  if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) return false;
  return RAW_LAZY.test(line);
}

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name !== '__tests__' && name !== 'node_modules') walk(p, out);
    } else if (/\.(js|jsx)$/.test(name) && !/\.(vitest|spec|test)\./.test(name)) out.push(p);
  }
  return out;
}

describe('isRawLazyLine', () => {
  it('flags raw lazy calls', () => {
    assert.ok(isRawLazyLine("const A = lazy(() => import('./A.jsx'));"));
    assert.ok(isRawLazyLine("const A = React.lazy(() => import('./A.jsx'));"));
  });
  it('ignores the helper, lookalike identifiers and comments', () => {
    assert.ok(!isRawLazyLine("const A = lazyWithPreloadRecovery(() => import('./A.jsx'));"));
    assert.ok(!isRawLazyLine('const a = lazyByAttempt.get(1);'));
    assert.ok(!isRawLazyLine('// lazy(() => x) is wrong here'));
    assert.ok(!isRawLazyLine(' * a lazy( thing'));
  });
});

describe('no raw React.lazy in production code', () => {
  it('every lazy component uses lazyWithPreloadRecovery', () => {
    const offenders = [];
    for (const file of walk(SRC)) {
      const rel = relative(SRC, file);
      if (rel === HELPER) continue;
      const lines = readFileSync(file, 'utf8').split('\n');
      lines.forEach((line, i) => {
        if (!isRawLazyLine(line)) return;
        if (line.includes(OPT_OUT) || (lines[i - 1] || '').includes(OPT_OUT)) return;
        offenders.push(`${rel.split(sep).join('/')}:${i + 1}`);
      });
    }
    assert.deepEqual(offenders, [], `use lazyWithPreloadRecovery:\n${offenders.join('\n')}`);
  });
});
