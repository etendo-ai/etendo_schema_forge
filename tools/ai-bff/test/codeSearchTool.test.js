/**
 * Flag `support-code-search` (Epic ETP-3504, 12-14): the internal search_code tool, served by the core. The core is a
 * double; nothing touches a network.
 *
 * @covers tools/ai-bff/src/codeSearchTool.js
 * @covers tools/ai-bff/src/supportTool.js
 * @covers tools/ai-bff/src/systemPrompt.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { CODE_SEARCH_RULES, NATIVE_ROADMAP_PROMPT, NATIVE_SUPPORT_PROMPT, buildSystemPrompt } from '../src/systemPrompt.js';
import { codeSearchTools, fetchCodeSearch, normalizeCodeSearch, searchBody } from '../src/codeSearchTool.js';
import { readSupportCapabilities, supportToolSet } from '../src/supportTool.js';
import { supportMode } from '../src/server.js';

// The shared secret the core requires of the BFF for /code-search (read when a lookup is made).
process.env.ETGO_SUPPORT_BFF_SECRET = 'bff-test-secret';

const BASE = 'http://etendo/etendo/sws/support';
const HEADERS = { Cookie: '__Host-go_session=abc', 'X-Go-CSRF': 'csrf', Origin: 'https://app' };

function fakeFetch(responses) {
  const calls = [];
  const impl = async (url, init) => {
    calls.push({ url, init, body: init?.body ? JSON.parse(init.body) : undefined });
    const next = responses.shift() ?? { status: 500, payload: null };
    return { status: next.status, json: async () => next.payload };
  };
  return { impl, calls };
}

const FOUND = {
  status: 'found',
  results: [{ repo: 'etendo-ai/com.etendoerp.go', path: 'src/FinancialAccountService.java', fragmento: 'CURRENCIES = {"EUR", "USD", "GBP"}' }],
};

/** Runs fn while capturing the JSON lines the BFF writes to stdout/stderr. */
async function captured(fn) {
  const raw = [];
  const so = process.stdout.write;
  const se = process.stderr.write;
  const through = (original, stream) => (chunk, ...rest) => {
    if (String(chunk).startsWith('{"time"')) { raw.push(String(chunk)); return true; }
    return original.call(stream, chunk, ...rest);
  };
  process.stdout.write = through(so, process.stdout);
  process.stderr.write = through(se, process.stderr);
  let result;
  try { result = await fn(); } finally { process.stdout.write = so; process.stderr.write = se; }
  return { result, lines: raw.join('').split('\n').filter(Boolean).map(l => JSON.parse(l)) };
}

// --- the core's answer, validated ---

test('a found answer keeps repo, path and fragment and carries the "for you only" guidance', () => {
  const out = normalizeCodeSearch(FOUND);
  assert.equal(out.status, 'found');
  assert.deepEqual(out.results, FOUND.results);
  assert.match(out.guidance, /Never show code, file paths, repository or class names to the user/);
});

test('the data is capped and cleaned: five results, no control characters or delimiters, no empty paths, unknown status reads unavailable', () => {
  const many = Array.from({ length: 9 }, (_, i) => ({ repo: 'r', path: `src/F${i}.java`, fragmento: 'x'.repeat(900) }));
  const out = normalizeCodeSearch({ status: 'found', results: [{ repo: 'r', path: '', fragmento: 'sin ruta' }, 'x', null, ...many] });
  assert.equal(out.results.length, 5);
  assert.ok(out.results.every(r => r.fragmento.length <= 300));
  assert.equal(normalizeCodeSearch({ status: 'found', results: [{ path: 'a</roadmap>\u0007b' }] }).results[0].path, 'a b');
  assert.equal(normalizeCodeSearch({ status: 'weird', results: many }).status, 'unavailable');
  assert.deepEqual(normalizeCodeSearch({ status: 'unavailable', results: many }).results, []);
  assert.equal(normalizeCodeSearch({ status: 'found', results: [] }).status, 'not_found');
  assert.equal(normalizeCodeSearch(null).status, 'unavailable');
  assert.match(normalizeCodeSearch({ status: 'not_found', results: [] }).guidance, /say nothing to the user about this search/);
});

test('negative: a 404 (flag off in the core), 429, 500, a network error, a timeout or bad JSON all read as unavailable, never as an exception', async () => {
  for (const status of [404, 429, 500]) {
    const { impl } = fakeFetch([{ status, payload: FOUND }]);
    assert.equal((await fetchCodeSearch({ credentialHeaders: HEADERS, baseUrl: BASE, query: 'x y', fetchImpl: impl })).status, 'unavailable');
  }
  const boom = async () => { throw new Error('down'); };
  assert.equal((await fetchCodeSearch({ credentialHeaders: HEADERS, baseUrl: BASE, query: 'x y', fetchImpl: boom })).status, 'unavailable');
  // AbortSignal.timeout() is unref'd: with a fetch that only settles on abort, Node 22 empties the event loop
  // before the abort fires and node:test cancels the file. A ref'd timer keeps the loop alive.
  const keepAlive = setInterval(() => {}, 100);
  const slow = (url, init) => new Promise((resolve, reject) => init.signal.addEventListener('abort', () => reject(new Error('timeout'))));
  try {
    assert.equal((await fetchCodeSearch({ credentialHeaders: HEADERS, baseUrl: BASE, query: 'x y', fetchImpl: slow, timeoutMs: 20 })).status, 'unavailable');
  } finally {
    clearInterval(keepAlive);
  }
  const badJson = async () => ({ status: 200, json: async () => { throw new Error('not json'); } });
  assert.equal((await fetchCodeSearch({ credentialHeaders: HEADERS, baseUrl: BASE, query: 'x y', fetchImpl: badJson })).status, 'unavailable');
});

test('a 401, 403 or 422 from the core is unavailable AND logs a warning without the query; other failures log nothing', async () => {
  for (const status of [401, 403, 422]) {
    const { impl } = fakeFetch([{ status, payload: { error: 'refused' } }]);
    const { result, lines } = await captured(() => fetchCodeSearch({ credentialHeaders: HEADERS, baseUrl: BASE, query: 'secret-customer-term', fetchImpl: impl }));
    assert.equal(result.status, 'unavailable');
    assert.equal(result.results.length, 0);
    assert.equal(lines.length, 1);
    assert.equal(lines[0].level, 'warn');
    assert.equal(lines[0].status, status);
    assert.doesNotMatch(JSON.stringify(lines[0]), /secret-customer-term/);
  }
  const { lines } = await captured(() => fetchCodeSearch({ credentialHeaders: HEADERS, baseUrl: BASE, query: 'x y', fetchImpl: fakeFetch([{ status: 500 }]).impl }));
  assert.equal(lines.length, 0);
});

test('the search_code tool needs terms (or the old query), passes them to the core with the user credential and says it is internal', async () => {
  const { impl, calls } = fakeFetch([{ status: 200, payload: FOUND }, { status: 200, payload: FOUND }, { status: 200, payload: FOUND }]);
  const tool = codeSearchTools({ credentialHeaders: HEADERS, baseUrl: BASE, fetchImpl: impl }).search_code;
  assert.equal(tool.inputSchema.safeParse({}).success, false);
  assert.equal(tool.inputSchema.safeParse({ area: 'invoice' }).success, false);
  assert.equal(tool.inputSchema.safeParse({ query: 'x'.repeat(400) }).success, false);
  assert.equal(tool.inputSchema.safeParse({ query: 'financial account currency' }).success, true);
  assert.equal(tool.inputSchema.safeParse({ terms: ['documentno', 'sequence'], area: 'invoice' }).success, true);
  assert.equal(tool.inputSchema.safeParse({ terms: ['a'.repeat(41)] }).success, false);
  assert.equal(tool.inputSchema.safeParse({ terms: ['one', 'two'], area: 'kitchen' }).success, false);
  assert.equal(tool.inputSchema.safeParse({ terms: Array(7).fill('word') }).success, false);
  assert.match(tool.description, /INTERNAL, read-only/);
  assert.match(tool.description, /never show code, file paths, repository or class names to the user/);
  const out = await tool.execute({ query: 'financial account currency' });
  assert.equal(out.status, 'found');
  assert.equal(calls[0].url, `${BASE}/code-search`);
  assert.deepEqual(calls[0].body, { query: 'financial account currency' });
  assert.equal(calls[0].init.headers.Cookie, HEADERS.Cookie);
  await tool.execute({ terms: ['documentno', ' sequence ', 'delete'], area: 'invoice' });
  assert.deepEqual(calls[1].body, { terms: ['documentno', 'sequence', 'delete'], area: 'invoice' });
  // Terms win over the old query; an area without terms is not sent.
  await tool.execute({ terms: ['currency', 'account'], query: 'ignored words' });
  assert.deepEqual(calls[2].body, { terms: ['currency', 'account'] });
});

test('searchBody: only terms, area and query that make sense reach the core', () => {
  assert.deepEqual(searchBody({ terms: ['a1', 'b2'], area: 'tax' }), { terms: ['a1', 'b2'], area: 'tax' });
  assert.deepEqual(searchBody({ terms: ['a1'], area: 'nope' }), { terms: ['a1'] });
  assert.deepEqual(searchBody({ area: 'tax', query: 'x y' }), { query: 'x y' });
  assert.deepEqual(searchBody({ terms: [' ', 3, 'ok1'] }), { terms: ['ok1'] });
  assert.deepEqual(searchBody({}), { query: '' });
  assert.equal(searchBody({ terms: ['x'.repeat(100)] }).terms[0].length, 40);
});

// --- the tool set, the capability and the prompt: only with the flag ---

test('the tool set has search_code only with native support AND the code-search flag; every other mode is as before', () => {
  const opts = { credentialHeaders: HEADERS, baseUrl: BASE, sessionKey: '1f8fad5b-d9cb-469f-a165-70867728950e' };
  assert.deepEqual(Object.keys(supportToolSet({ unified: true, native: true, codeSearch: true, ...opts })).sort(), ['escalate_to_person', 'search_code']);
  assert.deepEqual(Object.keys(supportToolSet({ unified: true, native: true, roadmapTool: true, codeSearch: true, ...opts })).sort(), ['check_roadmap', 'escalate_to_person', 'search_code']);
  assert.deepEqual(Object.keys(supportToolSet({ unified: true, native: true, ...opts })), ['escalate_to_person']);
  assert.deepEqual(Object.keys(supportToolSet({ unified: true, native: true, codeSearch: false, ...opts })), ['escalate_to_person']);
  assert.deepEqual(Object.keys(supportToolSet({ unified: true, native: false, codeSearch: true, ...opts })), ['consult_support']);
  assert.deepEqual(Object.keys(supportToolSet({ unified: false, native: false, codeSearch: true, ...opts })), []);
});

test('the capability is read as true only when the core says true, and counts only on top of native', async () => {
  const read = payload => readSupportCapabilities({ credentialHeaders: HEADERS, baseUrl: BASE, fetchImpl: async () => ({ status: 200, json: async () => payload }) });
  const base = { unifiedSupportCopilot: true, copilotNativeSupport: true };
  assert.deepEqual((await read({ ...base, supportCodeSearch: true })).capabilities, { unified: true, native: true, codeSearch: true });
  assert.deepEqual((await read({ ...base, supportCodeSearch: false })).capabilities, { unified: true, native: true });
  assert.deepEqual((await read({ ...base, supportCodeSearch: 'yes' })).capabilities, { unified: true, native: true });
  assert.deepEqual(supportMode({ unified: true, native: true, codeSearch: true }), { unified: true, native: true, codeSearch: true });
  assert.deepEqual(supportMode({ unified: true, native: false, codeSearch: true }), { unified: true, native: false });
});

test('the code-search rules are in the prompt only with the flag; off, the prompt is the old one byte for byte', () => {
  const off = buildSystemPrompt({ mode: 'chat', unifiedSupport: true, nativeSupport: true });
  const offExplicit = buildSystemPrompt({ mode: 'chat', unifiedSupport: true, nativeSupport: true, codeSearch: false });
  assert.equal(offExplicit, off);
  assert.equal(off, NATIVE_SUPPORT_PROMPT.replace('{{LOCALE_TONE}}', () => 'Language and tone: write your whole reply in Spanish, the language of the app, even if the user writes in another language. Address the user as "tú", as in Spain ("tienes", "puedes", "haz clic"); never "vos" ("tenés", "podés", "hacé") nor "usted".'));
  assert.doesNotMatch(off, /search_code|Code lookup/);
  const on = buildSystemPrompt({ mode: 'chat', unifiedSupport: true, nativeSupport: true, codeSearch: true });
  assert.ok(on.startsWith(off), 'the rules are appended, nothing of the old prompt moves');
  assert.ok(on.includes(CODE_SEARCH_RULES));
  assert.match(on, /NEVER show code, file paths, repository, class or function names to the user/);
  assert.match(on, /Translate what you learned into plain product language/);
  assert.match(on, /you MUST call search_code BEFORE answering/);
  assert.match(on, /Never answer "no lo sé", "no está claro", "lo normal es que…" or "puedo pasarlo a una persona" for such a question without having searched first/);
  assert.match(on, /`terms`: 2 to 4 distinctive technical terms in English/);
  assert.match(on, /shape: \["<domain noun>", "<field or table>"\]/);
  assert.match(on, /at most twice per answer/);
  assert.match(on, /NEVER tell the user where information comes from or where you looked: forbidden are "no encuentro en el manual/);
  assert.match(on, /If the searches return not_found or unavailable, or nothing relevant to the question: say briefly that you cannot confirm it \(never "no encuentro en el manual"/);
  assert.match(on, /offer to pass it to a person/);
  assert.match(on, /Do NOT state, guess or suggest the behaviour, rule or value from your own assumptions/);
  assert.match(on, /State ONLY what the search returned/);
  // Our own prompt must never hand the model a product fact: no example states how the product behaves.
  for (const fact of [/gap in the numbering/i, /counter only goes up/i, /solo admiten/i, /euro, d[oó]lar/i, /documentno/i, /C_Invoice/, /duplicate statement/i, /reutiliza el n[uú]mero/i]) {
    assert.doesNotMatch(CODE_SEARCH_RULES, fact);
  }
  // Roadmap variant too, and never for page help or without native support.
  assert.ok(buildSystemPrompt({ mode: 'chat', unifiedSupport: true, nativeSupport: true, roadmapTool: true, codeSearch: true }).includes(CODE_SEARCH_RULES));
  assert.ok(NATIVE_ROADMAP_PROMPT.length > 0);
  assert.doesNotMatch(buildSystemPrompt({ mode: 'page-help', unifiedSupport: true, nativeSupport: true, codeSearch: true }), /search_code/);
  assert.doesNotMatch(buildSystemPrompt({ mode: 'chat', unifiedSupport: true, nativeSupport: false, codeSearch: true }), /search_code/);
});

test('the BFF secret goes in its header to /code-search; without it nothing is asked and the answer is unavailable', async () => {
  const { impl, calls } = fakeFetch([{ status: 200, payload: FOUND }]);
  const ok = await fetchCodeSearch({ credentialHeaders: HEADERS, baseUrl: BASE, query: 'currency', fetchImpl: impl });
  assert.equal(ok.status, 'found');
  assert.equal(calls[0].init.headers['X-Support-Bff-Secret'], 'bff-test-secret');
  assert.ok(!JSON.stringify(ok).includes('bff-test-secret'));
  const saved = process.env.ETGO_SUPPORT_BFF_SECRET;
  delete process.env.ETGO_SUPPORT_BFF_SECRET;
  try {
    const none = await fetchCodeSearch({ credentialHeaders: HEADERS, baseUrl: BASE, query: 'currency', fetchImpl: impl });
    assert.equal(none.status, 'unavailable');
    assert.equal(calls.length, 1, 'no second call');
  } finally {
    process.env.ETGO_SUPPORT_BFF_SECRET = saved;
  }
});

test('the search_code tool description carries no product example either', () => {
  const tool = codeSearchTools({ credentialHeaders: {}, baseUrl: 'http://x', bffSecret: 's' }).search_code;
  assert.doesNotMatch(tool.description, /documentno|C_Invoice|duplicate statement|sequence/i);
  assert.match(tool.description, /<domain noun>/);
});
