/**
 * Flag `support-code-index` (Epic ETP-3504, 12-15): the local code index the support agent reads. The builder, its
 * rules, the ripgrep search and ranking, read_code and the tool set are tested on a small fixture index built in a
 * temporary directory; nothing touches a network. Searches need ripgrep (`rg`); without it those tests are skipped.
 *
 * @covers tools/ai-bff/src/codeIndex.js
 * @covers tools/ai-bff/src/codeSearchTool.js
 * @covers tools/ai-bff/src/systemPrompt.js
 * @covers tools/ai-bff/scripts/code-index-rules.mjs
 * @covers tools/ai-bff/scripts/build-code-index.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { includeFile } from '../scripts/code-index-rules.mjs';
import { buildIndex } from '../scripts/build-code-index.mjs';
import { codeIndexDir, kind, maskCode, parseTerms, readCodeIndex, searchCodeIndex } from '../src/codeIndex.js';
import { codeSearchTools, normalizeIndexRead, normalizeIndexSearch } from '../src/codeSearchTool.js';
import { CODE_INDEX_RULES, CODE_SEARCH_RULES, buildSystemPrompt } from '../src/systemPrompt.js';

const HAS_RG = (() => { try { execFileSync('rg', ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const rg = { skip: !HAS_RG && 'ripgrep (rg) is not installed' };

// --- what goes into the index ---

test('rules: source, model XML and the allowed dictionary tables go in; build output, binaries, secrets, big and front-end assets stay out', () => {
  const yes = [
    ['etendo_core', 'src/org/openbravo/Foo.java'],
    ['etendo_core', 'src-core/src/org/openbravo/Bar.java'],
    ['etendo_core', 'src-db/database/model/functions/AD_SEQUENCE_DOC.xml'],
    ['etendo_core', 'src-db/database/model/triggers/C_INVOICE_TRG.xml'],
    ['etendo_core', 'src-db/database/sourcedata/AD_MESSAGE.xml'],
    ['etendo_core', 'modules_core/org.openbravo.advpaymentmngt/src/org/openbravo/advpaymentmngt/X.java'],
    ['etendo_core', 'modules_core/org.openbravo.advpaymentmngt/src-db/database/model/tables/FIN_PAYMENT.xml'],
    ['com.etendoerp.go', 'src/com/etendoerp/go/Y.java'],
    ['com.etendoerp.go', 'src-test/src/com/etendoerp/go/YTest.java'],
    ['com.etendoerp.go', 'src-db/database/sourcedata/ETGO_SF_ENTITY.xml'],
    ['schema_forge', 'tools/app-shell/src/lib/documentTotals.js'],
    ['schema_forge', 'cli/src/data-fixes/sql/20261022T150000Z__R52-payment-terms-extended.sql'],
    ['schema_forge', 'artifacts/sales-invoice/decisions.json'],
    ['schema_forge', 'artifacts/product/generated/web/product/ProductForm.jsx'],
  ];
  for (const [repo, path] of yes) assert.equal(includeFile(repo, path, 1000), true, `${repo}/${path}`);
  const no = [
    ['etendo_core', 'src-db/database/sourcedata/AD_COLUMN.xml'], // layout dump
    ['etendo_core', 'src-db/database/sourcedata/AD_FIELD.xml'],
    ['etendo_core', 'modules_core/org.openbravo.client.kernel/web/js/x.js'],
    ['etendo_core', 'modules_core/org.openbravo.client.kernel/lib/x.jar'],
    ['etendo_core', 'src-util/buildvalidation/build/classes/org/X.java'],
    ['etendo_core', 'src-util/modulescript/build/javasqlc/src/org/openbravo/modulescript/DataX.java'],
    ['etendo_core', 'src-test/src/org/openbravo/test/ZTest.java'],
    ['etendo_core', 'referencedata/standard/Spain.xml'],
    ['etendo_core', 'config/Openbravo.properties'],
    ['etendo_core', 'src/org/openbravo/secrets/Vault.java'], // a secret-looking path
    ['etendo_core', 'src/credentials.java'],
    ['com.etendoerp.go', 'src/.env'],
    ['com.etendoerp.go', 'src/keys/server.pem'],
    ['com.etendoerp.go', 'web/js/app.js'],
    ['com.etendoerp.go', 'migrationscripts/x.sql'],
    ['schema_forge', 'tools/ai-bff/src/systemPrompt.js'], // the agent's own prompt is not a source of product facts
    ['schema_forge', 'agent-prompts/x.md'],
    ['schema_forge', 'docs/x.md'],
    ['schema_forge', 'artifacts/sales-invoice/contract.json'],
    ['schema_forge', 'tools/app-shell/node_modules/x/index.js'],
    ['schema_forge', 'tools/app-shell/src/assets/logo.png'],
    ['schema_forge', 'tools/app-shell/src/x.min.js'],
    ['elsewhere', 'src/A.java'],
    ['etendo_core', '../outside/A.java'],
    ['etendo_core', '/etc/passwd'],
  ];
  for (const [repo, path] of no) assert.equal(includeFile(repo, path, 1000), false, `${repo}/${path}`);
  assert.equal(includeFile('etendo_core', 'src/org/Big.java', 500_000), false, 'over the size cap');
  assert.equal(includeFile('etendo_core', 'src-db/database/sourcedata/AD_MESSAGE.xml', 1_800_000), true, 'the allowed dictionary tables get a bigger cap');
});

// --- fixture ---

const FILES = {
  'etendo_core/src-db/database/model/functions/AD_SEQUENCE_DOC.xml': [
    '<?xml version="1.0"?>',
    '<function name="AD_SEQUENCE_DOC">',
    '  <body><![CDATA[',
    '  SELECT CurrentNext INTO v_next FROM AD_Sequence WHERE Name = p_sequence_name;',
    '  UPDATE AD_Sequence SET CurrentNext = CurrentNext + IncrementNo WHERE Name = p_sequence_name;',
    '  ]]></body>',
    '</function>',
  ].join('\n'),
  'etendo_core/src/org/openbravo/Noise.java': Array.from({ length: 300 }, (_, i) => `// line ${i} document sequence`).join('\n'),
  'com.etendoerp.go/src-test/src/com/etendoerp/go/DocSequenceTest.java': 'class DocSequenceTest { /* AD_Sequence CurrentNext IncrementNo */ }',
  'com.etendoerp.go/src/com/etendoerp/go/Vault.java': [
    'class Vault {',
    '  String password = "hunter2-very-secret";',
    '  String key = "AKIAABCDEFGHIJKLMNOP";',
    '  String mail = "someone@example.com"; // CurrentNext',
    '  String token = "ghp_abcdefghijklmnopqrstuvwxyz0123456789";',
    '  String blob = "QWxhZGRpbjpvcGVuIHNlc2FtZVF1aWNrQnJvd25Gb3g5OTk5OTk5OTk5";',
    '  String longName = "testShouldNotReuseTheDocumentNumberWhenADraftInvoiceIsDeleted";',
    '}',
  ].join('\n'),
  'schema_forge/tools/app-shell/src/lib/documentTotals.js': 'export const total = (a, b) => a + b; // rounding of the invoice total',
};

function makeIndex() {
  const root = mkdtempSync(join(tmpdir(), 'code-index-test-'));
  const sources = {};
  for (const [path, content] of Object.entries(FILES)) {
    const [repo, ...rest] = path.split('/');
    const file = join(root, 'src', repo, ...rest);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
    sources[repo] = join(root, 'src', repo);
  }
  // Files the rules must leave out.
  writeFileSync(join(root, 'src', 'etendo_core', 'src', 'org', 'openbravo', '.env'), 'SECRET=1');
  mkdirSync(join(root, 'src', 'etendo_core', 'modules_core', 'm', 'web'), { recursive: true });
  writeFileSync(join(root, 'src', 'etendo_core', 'modules_core', 'm', 'web', 'a.js'), 'CurrentNext');
  const out = join(root, 'index');
  const meta = buildIndex({ out, sources });
  return { root, out, meta, env: { AI_BFF_CODE_INDEX_DIR: out }, done: () => rmSync(root, { recursive: true, force: true }) };
}

test('the builder copies only what the rules accept, writes the manifest last and reports counts', () => {
  const fx = makeIndex();
  try {
    assert.equal(fx.meta.files, 5);
    assert.deepEqual(Object.keys(fx.meta.repos).sort(), ['com.etendoerp.go', 'etendo_core', 'schema_forge']);
    assert.ok(fx.meta.bytes > 0);
    const index = codeIndexDir(fx.env);
    if (HAS_RG) {
      assert.ok(index);
      assert.ok(index.bytes.has('etendo_core/src-db/database/model/functions/AD_SEQUENCE_DOC.xml'));
      assert.ok(!index.bytes.has('etendo_core/src/org/openbravo/.env'));
      assert.ok(![...index.bytes.keys()].some(p => p.includes('/web/')));
    }
  } finally { fx.done(); }
});

test('no index: no variable, a missing or empty directory, or no ripgrep all read as null (GitHub stays in use)', () => {
  assert.equal(codeIndexDir({}), null);
  assert.equal(codeIndexDir({ AI_BFF_CODE_INDEX_DIR: '' }), null);
  assert.equal(codeIndexDir({ AI_BFF_CODE_INDEX_DIR: '/nonexistent/dir' }), null);
  const empty = mkdtempSync(join(tmpdir(), 'code-index-empty-'));
  try { assert.equal(codeIndexDir({ AI_BFF_CODE_INDEX_DIR: empty }), null, 'a directory without the manifest is not an index'); } finally { rmSync(empty, { recursive: true, force: true }); }
  const fx = makeIndex();
  try { assert.equal(codeIndexDir({ ...fx.env, AI_BFF_RG_BIN: '/nonexistent/rg' }), null, 'no ripgrep, no index'); } finally { fx.done(); }
});

// --- search ---

test('terms: Spanish product words fold to English, filler goes, at most six, the first spelling is searched', () => {
  const t = parseTerms(['factura', 'número', 'la', 'borrador', 'AD_Sequence_Doc'], 'se vuelve');
  assert.deepEqual(t.map(x => x.primary), ['invoice', 'documentno', 'draft', 'ad_sequence_doc', 'vuelve']);
  assert.equal(t[3].weight, 1.5);
  assert.equal(parseTerms(['a', 'the', 'de'], '').length, 0);
  assert.equal(parseTerms(['one1x', 'two2x', 'three3', 'four44', 'five55', 'six666', 'seven7'], null).length, 6);
});

test('kind: source and model XML over docs over tests', () => {
  assert.ok(kind('etendo_core/src/org/A.java') > kind('com.etendoerp.go/docs/x.md'));
  assert.ok(kind('com.etendoerp.go/docs/x.md') <= kind('etendo_core/src-db/database/model/functions/F.xml'));
  assert.ok(kind('com.etendoerp.go/src-test/src/ATest.java') < kind('com.etendoerp.go/src/A.java'));
  assert.ok(kind('schema_forge/artifacts/sales-invoice/decisions.json') > kind('etendo_core/config/x.json'));
  assert.ok(kind('schema_forge/tools/app-shell/src/components/Page.jsx') < kind('com.etendoerp.go/src/com/etendoerp/go/A.java'), 'screens rank below the server code that decides');
});

test('search: the file that holds all the terms comes first, with a numbered excerpt of the match; tests rank below source', rg, async () => {
  const fx = makeIndex();
  try {
    const index = codeIndexDir(fx.env);
    const out = await searchCodeIndex({ index, terms: ['AD_Sequence', 'CurrentNext', 'IncrementNo'], area: 'invoice' });
    assert.equal(out.status, 'found');
    assert.equal(out.results[0].path, 'etendo_core/src-db/database/model/functions/AD_SEQUENCE_DOC.xml');
    assert.equal(out.results[0].repo, 'etendo_core');
    assert.match(out.results[0].fragmento, /^1\| /);
    assert.match(out.results[0].fragmento, /\d+\| .*CurrentNext/);
    assert.match(out.results[0].lines, /^\d+-\d+$/);
    const paths = out.results.map(r => r.path);
    assert.ok(paths.indexOf('com.etendoerp.go/src-test/src/com/etendoerp/go/DocSequenceTest.java') > 0, 'the test file is demoted');
    assert.ok(out.results.length <= 5);
    assert.ok(!paths.some(p => p.includes('/web/') || p.endsWith('.env')));
  } finally { fx.done(); }
});

test('search: passes fall back to fewer terms; nothing found and no usable word read not_found; a free query works', rg, async () => {
  const fx = makeIndex();
  try {
    const index = codeIndexDir(fx.env);
    const partial = await searchCodeIndex({ index, terms: ['CurrentNext', 'IncrementNo', 'zzzznotthere', 'yyyynotthere'] });
    assert.equal(partial.status, 'found');
    assert.equal(partial.results[0].path, 'etendo_core/src-db/database/model/functions/AD_SEQUENCE_DOC.xml');
    assert.deepEqual(await searchCodeIndex({ index, terms: ['zzzznotthere', 'yyyynotthere'] }), { status: 'not_found', results: [] });
    assert.deepEqual(await searchCodeIndex({ index, terms: ['de', 'la'] }), { status: 'not_found', results: [] });
    assert.equal((await searchCodeIndex({ index, query: 'CurrentNext IncrementNo' })).status, 'found');
    // Regex characters are plain text: no failure, no match.
    assert.deepEqual(await searchCodeIndex({ index, terms: ['(.*)', '[a-z]+(', 'a**b'] }), { status: 'not_found', results: [] });
  } finally { fx.done(); }
});

test('search: ripgrep failing reads unavailable, never an exception', rg, async () => {
  const fx = makeIndex();
  try {
    const index = codeIndexDir(fx.env);
    const out = await searchCodeIndex({ index, terms: ['CurrentNext', 'IncrementNo'], env: { AI_BFF_RG_BIN: '/nonexistent/rg' } });
    assert.deepEqual(out, { status: 'unavailable', results: [] });
  } finally { fx.done(); }
});

// --- masking ---

test('masking: credentials, tokens, long opaque strings, e-mails and ticket keys go; long identifiers and the number of lines stay', () => {
  const text = [
    'String password = "hunter2-very-secret";',
    'String key = "AKIAABCDEFGHIJKLMNOP"; // ETP-4321 fix',
    'String mail = "someone@example.com"; see https://internal.example.com/x',
    'String token = "ghp_abcdefghijklmnopqrstuvwxyz0123456789";',
    '-----BEGIN RSA PRIVATE KEY-----',
    'MIIEowIBAAKCAQEAx4yzQ8',
    '-----END RSA PRIVATE KEY-----',
    'String blob = "QWxhZGRpbjpvcGVuIHNlc2FtZVF1aWNrQnJvd25Gb3g5OTk5OTk5OTk5";',
    'void testShouldNotReuseTheDocumentNumberWhenADraftInvoiceIsDeleted() {}',
    'Authorization: Bearer abcdefghijklmnopqrstu',
  ].join('\n');
  const masked = maskCode(text);
  for (const leak of ['hunter2', 'AKIAABCD', 'someone@example', 'internal.example', 'ghp_', 'MIIEow', 'QWxhZGRp', 'abcdefghijklmnopqrstu', 'ETP-4321']) assert.ok(!masked.includes(leak), leak);
  assert.ok(masked.includes('testShouldNotReuseTheDocumentNumberWhenADraftInvoiceIsDeleted'));
  assert.ok(masked.includes('<secreto>'));
  assert.equal(masked.split('\n').length, text.split('\n').length, 'line numbers stay stable');
});

test('the excerpt of a search and of read_code never carries a credential', rg, async () => {
  const fx = makeIndex();
  try {
    const index = codeIndexDir(fx.env);
    const found = await searchCodeIndex({ index, terms: ['password', 'CurrentNext', 'token'] });
    const all = JSON.stringify(found) + JSON.stringify(await readCodeIndex({ index, path: 'com.etendoerp.go/src/com/etendoerp/go/Vault.java', from: 1, to: 20 }));
    for (const leak of ['hunter2', 'AKIAABCD', 'someone@example', 'ghp_abc', 'QWxhZGRp']) assert.ok(!all.includes(leak), leak);
    assert.match(all, /<secreto>/);
  } finally { fx.done(); }
});

// --- read_code ---

test('read_code: the lines asked for, at most 200, numbered; the end is cut at the file', rg, async () => {
  const fx = makeIndex();
  try {
    const index = codeIndexDir(fx.env);
    const path = 'etendo_core/src/org/openbravo/Noise.java';
    const some = await readCodeIndex({ index, path, from: 10, to: 14 });
    assert.equal(some.status, 'found');
    assert.deepEqual([some.from, some.to, some.totalLines], [10, 14, 300]);
    assert.equal(some.content.split('\n').length, 5);
    assert.match(some.content, /^10\| \/\/ line 9 document sequence/);
    const wide = await readCodeIndex({ index, path, from: 1, to: 300 });
    assert.deepEqual([wide.from, wide.to], [1, 200], 'capped at 200 lines');
    const tail = await readCodeIndex({ index, path, from: 290, to: 999 });
    assert.deepEqual([tail.from, tail.to], [290, 300]);
    assert.equal((await readCodeIndex({ index, path })).to, 60, 'without `to`: 60 lines');
    assert.equal((await readCodeIndex({ index, path, from: 301, to: 310 })).status, 'not_found');
  } finally { fx.done(); }
});

test('read_code: only paths of the index; .., absolute paths, unknown files, secret paths and links out of the index are refused', rg, async () => {
  const fx = makeIndex();
  try {
    const outside = join(fx.root, 'outside.txt');
    writeFileSync(outside, 'TOP SECRET OUTSIDE');
    // A link inside the index pointing out of it, even one listed in the manifest, must not be followed.
    symlinkSync(outside, join(fx.out, 'etendo_core', 'src', 'org', 'openbravo', 'Link.java'));
    writeFileSync(join(fx.out, '.code-index-manifest.txt'), `${[
      'etendo_core/src/org/openbravo/Noise.java\t10',
      'etendo_core/src/org/openbravo/Link.java\t10',
    ].join('\n')}\n`);
    const index = codeIndexDir(fx.env);
    for (const path of ['../outside.txt', 'etendo_core/../../outside.txt', '/etc/passwd', outside, 'etendo_core/src/org/openbravo/Missing.java',
      'etendo_core/src/org/openbravo/Link.java', '.code-index.json', 'etendo_core/src/.env', 'a\0b', '', '..']) {
      const out = await readCodeIndex({ index, path, from: 1, to: 5 });
      assert.notEqual(out.status, 'found', JSON.stringify(path));
      assert.ok(!JSON.stringify(out).includes('TOP SECRET'));
    }
    assert.equal((await readCodeIndex({ index, path: './etendo_core/src/org/openbravo/Noise.java', from: 1, to: 2 })).status, 'found', 'a leading ./ is fine');
  } finally { fx.done(); }
});

// --- the tools ---

test('tools: with an index search_code reads it and read_code exists, and the core is never asked; without one, the GitHub tool alone', rg, async () => {
  const fx = makeIndex();
  try {
    const noFetch = async () => { throw new Error('the core must not be asked in index mode'); };
    const tools = codeSearchTools({ credentialHeaders: {}, baseUrl: 'http://core', fetchImpl: noFetch, bffSecret: 's', env: fx.env });
    assert.deepEqual(Object.keys(tools).sort(), ['read_code', 'search_code']);
    const found = await tools.search_code.execute({ terms: ['AD_Sequence', 'CurrentNext'] });
    assert.equal(found.status, 'found');
    assert.match(found.guidance, /read_code/);
    assert.match(found.guidance, /Never show code, file paths, repository, class or function names to the user/);
    const read = await tools.read_code.execute({ path: found.results[0].path, from: 1, to: 6 });
    assert.equal(read.status, 'found');
    assert.match(read.content, /AD_Sequence/);
    assert.match(read.guidance, /for YOUR understanding only/);
    assert.equal((await tools.read_code.execute({ path: '../../etc/passwd' })).status, 'not_found');

    const github = codeSearchTools({ credentialHeaders: {}, baseUrl: 'http://core', fetchImpl: noFetch, bffSecret: 's', env: {} });
    assert.deepEqual(Object.keys(github), ['search_code']);
    const broken = codeSearchTools({ credentialHeaders: {}, baseUrl: 'http://core', fetchImpl: noFetch, bffSecret: 's', env: { ...fx.env, AI_BFF_RG_BIN: '/nonexistent/rg' } });
    assert.deepEqual(Object.keys(broken), ['search_code'], 'no ripgrep: the GitHub tool');
  } finally { fx.done(); }
});

test('the tool answers are validated and capped like the core one', () => {
  const many = Array.from({ length: 9 }, (_, i) => ({ repo: 'r', path: `r/src/F${i}.java`, lines: '1-13', fragmento: 'x'.repeat(5000) }));
  const out = normalizeIndexSearch({ status: 'found', results: [{ path: '' }, null, 'x', ...many] });
  assert.equal(out.results.length, 5);
  assert.ok(out.results.every(r => r.fragmento.length <= 1800));
  assert.equal(normalizeIndexSearch({ status: 'found', results: [] }).status, 'not_found');
  assert.equal(normalizeIndexSearch({ status: 'weird' }).status, 'unavailable');
  assert.equal(normalizeIndexSearch(null).status, 'unavailable');
  assert.match(normalizeIndexSearch({ status: 'not_found' }).guidance, /cannot confirm/);
  assert.equal(normalizeIndexRead({ status: 'found', content: '' }).status, 'not_found');
  assert.deepEqual(Object.keys(normalizeIndexRead({ status: 'found', path: 'p', from: 1, to: 2, totalLines: 5, content: '1| a' })).sort(), ['content', 'from', 'guidance', 'path', 'status', 'to', 'totalLines']);
});

// --- the prompt ---

test('prompt: the index rules replace the search ones only with the index; without it the prompt is the old one byte for byte', () => {
  const base = { mode: 'chat', unifiedSupport: true, nativeSupport: true, codeSearch: true };
  const old = buildSystemPrompt(base);
  assert.ok(old.includes(CODE_SEARCH_RULES) && !old.includes(CODE_INDEX_RULES));
  assert.equal(buildSystemPrompt({ ...base, codeIndex: false }), old);
  const withIndex = buildSystemPrompt({ ...base, codeIndex: true });
  assert.ok(withIndex.includes(CODE_INDEX_RULES) && !withIndex.includes(CODE_SEARCH_RULES));
  assert.equal(buildSystemPrompt({ ...base, codeSearch: false, codeIndex: true }), buildSystemPrompt({ ...base, codeSearch: false }), 'no code search, no rules');
});

test('prompt rules: search first, read the whole function before answering, answer only what the code shows, show nothing, offer a person; no product facts as examples', () => {
  assert.match(CODE_INDEX_RULES, /you MUST look it up in the code BEFORE answering/);
  assert.match(CODE_INDEX_RULES, /read_code/);
  assert.match(CODE_INDEX_RULES, /Before you state what the product does, call read_code/);
  assert.match(CODE_INDEX_RULES, /Check before you answer\. For each fact you are about to state, find the line you READ that shows it/);
  assert.match(CODE_INDEX_RULES, /A fact that no line you read shows is dropped/);
  assert.match(CODE_INDEX_RULES, /NEVER show code, file paths, repository, class, table, column or function names to the user/);
  assert.match(CODE_INDEX_RULES, /offer to pass it to a person/);
  assert.match(CODE_INDEX_RULES, /Do NOT state, guess or suggest the behaviour/);
  // Only placeholders as examples: no concrete product fact (a number reused, a tax, a currency...) the agent could repeat.
  assert.ok(!/\b(gap|reuse[sd]?|EUR|USD|IVA|sequence|CurrentNext)\b|21 ?%|invoice number/i.test(CODE_INDEX_RULES.replace(/"<domain noun>", "<field or table>"/, '').replace(/invoice, payment, bank, product, tax or accounting/, '')));
});
