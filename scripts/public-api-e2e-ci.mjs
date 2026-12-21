#!/usr/bin/env node
// Runs the public API end-to-end suite (gateway/e2e) against a running NEO, unattended — the
// form the full Jenkins pipelines use. See docs/public-api.md §4.9 "Running the suite in CI".
//
//   node scripts/public-api-e2e-ci.mjs install   (make public-api-e2e-ci-install)
//     Installs and builds gateway/ with @etendo-ai/api-gateway-core taken from the
//     published version pinned in gateway/package.json, installed by
//     scripts/lib/pack-gateway-core.mjs, the sequence deploy-public-api.yml uses too.
//     A second call with the same pin skips the dependencies and only rebuilds gateway/.
//
//   node scripts/public-api-e2e-ci.mjs run       (make public-api-e2e-ci)
//     1. signs in to NEO with an account's email + password and enters the environment it owns
//        (cookie session + CSRF token, the SPA's own flow);
//     2. deletes active e2e-ci-* keys a previous run left behind, then creates two API keys
//        through /oauth2/api-keys with a per-run name: read+write, and read;
//     3. starts the built gateway against that NEO on a free localhost port with a high rate
//        limit and waits for /healthz;
//     4. runs `npm run test:e2e` (the files in parallel), then `npm run test:e2e:serial` (the *.serial.ts files,
//        alone: they change a tenant rule that binds every other file) with PUBLIC_API_BASE_URL / PUBLIC_API_KEY / PUBLIC_API_KEY_READONLY;
//        when it fails, runs each FILE with a failing test once more (PUBLIC_API_E2E_RETRIES=0
//        disables it). A test that failed and then passed is FLAKY: junit.xml marks it with
//        <flakyFailure> and results.json lists it, so it never reads as a clean pass;
//     5. always stops the suite and the gateway, deletes both keys, closes the session and redacts
//        every credential it held from the results and PUBLIC_API_E2E_REDACT_PATHS;
//     6. exits with the suite's status after the retry (1 when the setup itself failed).
//
// Never prints a password, a session cookie, a CSRF token or a client secret.
import { execFileSync, spawn } from 'node:child_process';
import { copyFileSync, createWriteStream, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { installGatewayCore } from './lib/pack-gateway-core.mjs';

const REPO_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const GATEWAY_DIR = join(REPO_DIR, 'gateway');
const CORE_PACKAGE = '@etendo-ai/api-gateway-core';
const INSTALL_STAMP = join(GATEWAY_DIR, 'node_modules', '.public-api-e2e-ci-core');
const RESULTS_REPORTER = join(REPO_DIR, 'scripts', 'lib', 'e2e-results-reporter.mjs');
const TSX_BIN = join(GATEWAY_DIR, 'node_modules', '.bin', 'tsx');
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
/** Capabilities of the two keys the run creates: `process` lets the suite run business actions. */
export const FULL_CAPABILITIES = ['public-api:read', 'public-api:write', 'public-api:process'];
export const READONLY_CAPABILITIES = ['public-api:read'];
/** Suffix of the files the parallel glob skips and the serial pass runs alone (`npm run test:e2e:serial`). */
export const SERIAL_PASS = '-serial';
export const isSerialFile = (file) => /\.serial\.ts$/.test(file);
const HEALTH_TIMEOUT_MS = 60_000;
const REQUEST_TIMEOUT_MS = 30_000;
const DEFAULT_RUN_TIMEOUT_MINUTES = 30;

const log = (message) => console.log(`[public-api-e2e-ci] ${message}`);

// ---------------------------------------------------------------- pure helpers (unit-tested)

/** The exact published api-gateway-core pin in gateway/package.json; ranges are refused. */
export function pinnedCoreVersion(packageJson) {
  const version = packageJson?.dependencies?.[CORE_PACKAGE] ?? packageJson?.devDependencies?.[CORE_PACKAGE];
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) {
    throw new Error(`${CORE_PACKAGE} pin in package.json is '${version}', expected an exact x.y.z or prerelease`);
  }
  return version;
}

/**
 * The account to sign in with: PUBLIC_API_E2E_EMAIL + PUBLIC_API_E2E_PASSWORD, or
 * PUBLIC_API_E2E_CREDENTIALS_FILE (the `{ email, password }` JSON Playwright's onboarding writes).
 */
export function resolveCredentials(env, readFile = (path) => readFileSync(path, 'utf8')) {
  const email = env.PUBLIC_API_E2E_EMAIL?.trim();
  if (email) {
    if (!env.PUBLIC_API_E2E_PASSWORD) throw new Error('PUBLIC_API_E2E_EMAIL is set but PUBLIC_API_E2E_PASSWORD is not');
    return { email, password: env.PUBLIC_API_E2E_PASSWORD };
  }
  const file = env.PUBLIC_API_E2E_CREDENTIALS_FILE?.trim();
  if (!file) {
    throw new Error('Set PUBLIC_API_E2E_EMAIL + PUBLIC_API_E2E_PASSWORD, or PUBLIC_API_E2E_CREDENTIALS_FILE ({ "email", "password" })');
  }
  let parsed;
  try {
    parsed = JSON.parse(readFile(file));
  } catch (error) {
    throw new Error(`Cannot read the credentials file ${file}: ${error.code ?? error.message}`);
  }
  if (typeof parsed?.email !== 'string' || !parsed.email || typeof parsed?.password !== 'string' || !parsed.password) {
    throw new Error(`The credentials file ${file} has no email/password pair`);
  }
  return { email: parsed.email, password: parsed.password };
}

/** NEO base URL without trailing slash; a non-local host needs PUBLIC_API_E2E_ALLOW_REMOTE=1. */
export function resolveNeoBaseUrl(env) {
  const raw = (env.NEO_BASE_URL?.trim() || 'http://localhost:8080/etendo').replace(/\/+$/, '');
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`NEO_BASE_URL is not a valid URL: ${raw}`);
  }
  if (!LOCAL_HOSTS.has(url.hostname) && env.PUBLIC_API_E2E_ALLOW_REMOTE !== '1') {
    throw new Error(`Refusing to run against NEO host "${url.hostname}": the suite creates and deletes records. `
      + 'Only localhost / 127.0.0.1 unless PUBLIC_API_E2E_ALLOW_REMOTE=1.');
  }
  return raw;
}

/** The `name=value` pairs of every Set-Cookie header of a response (attributes dropped). */
export function setCookiePairs(headers) {
  const lines = typeof headers.getSetCookie === 'function'
    ? headers.getSetCookie()
    // Older runtimes fold the headers into one value; a comma followed by `name=` starts a new cookie.
    : (headers.get('set-cookie') ?? '').split(/,(?=\s*[^;,=\s]+=)/);
  return lines
    .map((line) => line.split(';', 1)[0].trim())
    .filter((pair) => pair.includes('='))
    .map((pair) => {
      const at = pair.indexOf('=');
      return [pair.slice(0, at).trim(), pair.slice(at + 1).trim()];
    });
}

/** Minimal cookie jar: later Set-Cookie replace earlier ones, an empty value (Max-Age=0) removes. */
export class CookieJar {
  #cookies = new Map();

  update(headers) {
    for (const [name, value] of setCookiePairs(headers)) {
      if (value) this.#cookies.set(name, value); else this.#cookies.delete(name);
    }
  }

  get size() { return this.#cookies.size; }

  /** Every cookie value held, for the redaction of the uploaded logs. */
  values() { return [...this.#cookies.values()]; }

  header() {
    return [...this.#cookies].map(([name, value]) => `${name}=${value}`).join('; ');
  }
}

/**
 * The environment to enter: the first one the account OWNS, else the first one (what the SPA
 * enters after login). Owned first because an account can also be invited into another tenant —
 * the Playwright invitation spec does exactly that to the second onboarding account — and this
 * run must stay in its own tenant.
 */
export function pickEnvironment(body) {
  const environments = (Array.isArray(body?.environments) ? body.environments : [])
    .filter((environment) => typeof environment?.adminUserId === 'string' && environment.adminUserId);
  const chosen = environments.find((environment) => environment.relationship === 'OWNER') ?? environments[0];
  if (!chosen) throw new Error('The account has no environment to enter (GET /sws/go/environments returned none)');
  return chosen;
}

/** A per-run key name: unique, recognisable as CI leftovers, within the 120-character limit. */
export function keyName(runId, label) {
  return `e2e-ci-${runId}-${label}`.slice(0, 120);
}

/** Variables a child process inherits, by exact name or prefix; everything else is dropped. */
const INHERITED_VARS = new Set(['PATH', 'HOME', 'TMPDIR', 'TMP', 'TEMP', 'LANG', 'LC_ALL', 'TZ', 'CI', 'USER', 'SHELL']);
const INHERITED_PREFIXES = ['NODE_', 'npm_config_', 'NPM_CONFIG_', 'PUBLIC_API_'];
/** The account this script signs in with: never handed to the gateway or the suite. */
const WITHHELD_VARS = new Set(['PUBLIC_API_E2E_EMAIL', 'PUBLIC_API_E2E_PASSWORD', 'PUBLIC_API_E2E_CREDENTIALS_FILE']);

/**
 * Minimal environment for the gateway and the suite: the allowlist above plus `extra` (which wins).
 * Keeps unrelated CI secrets (tokens, cloud keys) out of both processes.
 */
export function childEnv(env, extra = {}) {
  const picked = {};
  for (const [name, value] of Object.entries(env)) {
    if (value === undefined || WITHHELD_VARS.has(name)) continue;
    if (INHERITED_VARS.has(name) || INHERITED_PREFIXES.some((prefix) => name.startsWith(prefix))) picked[name] = value;
  }
  return { ...picked, ...extra };
}

/** Active keys named e2e-ci-* that a previous (crashed or cancelled) run did not delete. */
export function leftoverKeys(body, runId) {
  const keys = Array.isArray(body?.apiKeys) ? body.apiKeys : [];
  return keys.filter((key) => key?.isActive !== false
    && typeof key?.id === 'string'
    && typeof key?.name === 'string'
    && key.name.startsWith('e2e-ci-')
    && !key.name.startsWith(`e2e-ci-${runId}-`));
}

/** Overall limit of `run`, in minutes: PUBLIC_API_E2E_TIMEOUT_MINUTES (a positive number) or 30. */
export function runTimeoutMinutes(env) {
  const raw = env.PUBLIC_API_E2E_TIMEOUT_MINUTES?.trim();
  if (!raw) return DEFAULT_RUN_TIMEOUT_MINUTES;
  const minutes = Number(raw);
  if (!Number.isFinite(minutes) || minutes <= 0) {
    throw new Error(`PUBLIC_API_E2E_TIMEOUT_MINUTES must be a positive number of minutes, got '${raw}'`);
  }
  return minutes;
}

/**
 * NODE_OPTIONS for the suite: spec to stdout, plus JUnit XML and/or the per-test JSON lines of
 * scripts/lib/e2e-results-reporter.mjs when a destination is given for them.
 */
export function reporterNodeOptions(existing, junitFile, resultsFile) {
  const extra = [];
  if (junitFile) extra.push('--test-reporter=junit', `--test-reporter-destination=${junitFile}`);
  if (resultsFile) extra.push(`--test-reporter=${RESULTS_REPORTER}`, `--test-reporter-destination=${resultsFile}`);
  const flags = extra.length ? ['--test-reporter=spec', '--test-reporter-destination=stdout', ...extra] : [];
  return [existing?.trim(), ...flags].filter(Boolean).join(' ');
}

/** How many times a failing file is run again: PUBLIC_API_E2E_RETRIES, 0 or 1 (default 1). */
export function retryCount(env) {
  const raw = env.PUBLIC_API_E2E_RETRIES?.trim();
  if (!raw) return 1;
  if (raw !== '0' && raw !== '1') throw new Error(`PUBLIC_API_E2E_RETRIES must be 0 or 1, got '${raw}'`);
  return Number(raw);
}

/**
 * The test lines e2e-results-reporter.mjs wrote; a line that does not parse is skipped. A file
 * node reported as failed (its summary line) with no failing line of its own gets one, named after
 * the file, so it is retried and never reads as passed.
 */
export function parseResultLines(text) {
  const records = [];
  const failedFiles = new Set();
  for (const line of (text ?? '').split('\n')) {
    if (!line.trim()) continue;
    let record;
    try { record = JSON.parse(line); } catch { continue; } // a truncated last line when the suite was killed
    if (!record || typeof record.file !== 'string') continue;
    if (record.summary === true) {
      if (record.success === false) failedFiles.add(record.file);
    } else if (typeof record.name === 'string') {
      records.push(record);
    }
  }
  for (const file of failedFiles) {
    if (!records.some((r) => r.file === file && r.status === 'fail')) {
      records.push({ file, path: [], name: file, status: 'fail', durationMs: 0, message: UNEXPLAINED_FILE_FAILURE, unexplained: true });
    }
  }
  return records;
}

const UNEXPLAINED_FILE_FAILURE = 'node reported this file as failed, but no failing test or hook was recorded (see the step log)';

/**
 * The files node reported as passed (their summary line). A test defined in a support module
 * carries that module as its file, so the entry file that registered it has no line of its own:
 * its summary is the only proof that it passed.
 */
export function passedFiles(text) {
  const passed = new Set();
  for (const line of (text ?? '').split('\n')) {
    if (!line.trim()) continue;
    let record;
    try { record = JSON.parse(line); } catch { continue; }
    if (record?.summary === true && record.success !== false && typeof record.file === 'string') passed.add(record.file);
  }
  return passed;
}

/** Identity of a test across attempts: its file, its describe() chain and its name. */
export function testKey(record) {
  return [record.file, ...(record.path ?? []), record.name].join(' › ');
}

/** The files with at least one failing test, sorted: what the retry runs again. */
export function failingFiles(records) {
  return [...new Set(records.filter((r) => r.status === 'fail').map((r) => r.file))].sort();
}

/**
 * Final verdict of every test. A file that failed is run again as a whole (its tests depend on
 * each other: create, then read, then patch); its result is the retry's. A test that failed the
 * first time is `flaky` only when the retry says `pass` (it keeps the first failure's message);
 * any other retry result (fail, skip, todo) or none at all leaves it `fail`: it was not proven to
 * pass. A runtime skip on the retry must never turn a failure into a green run.
 * The unexplained failure parseResultLines adds for a file has no counterpart on a retry that
 * passed; it is `flaky` only when node reports that same file as passed on the retry
 * (`retryPassedFiles`, from passedFiles).
 */
export function mergeAttempts(first, retry, retriedFiles, retryPassedFiles = new Set()) {
  const retried = new Set(retriedFiles);
  const firstFailures = new Map(first.filter((r) => r.status === 'fail').map((r) => [testKey(r), r]));
  const final = first.filter((r) => !retried.has(r.file)).map((r) => ({ ...r, attempts: 1 }));
  const seen = new Set();
  for (const record of retry.filter((r) => retried.has(r.file))) {
    const key = testKey(record);
    seen.add(key);
    const earlier = firstFailures.get(key);
    if (!earlier) {
      final.push({ ...record, attempts: 2 });
    } else if (record.status === 'pass') {
      final.push({ ...record, status: 'flaky', attempts: 2, message: earlier.message, details: earlier.details });
    } else if (record.status === 'fail') {
      final.push({ ...record, attempts: 2 });
    } else {
      final.push({ ...earlier, attempts: 2, message: `${earlier.message ?? 'failed'} (the retry reported ${record.status}, not a pass)` });
    }
  }
  for (const [key, earlier] of firstFailures) {
    if (!retried.has(earlier.file) || seen.has(key)) continue;
    if (earlier.unexplained && retryPassedFiles.has(earlier.file)) {
      final.push({ ...earlier, status: 'flaky', attempts: 2 });
    } else {
      final.push({ ...earlier, attempts: 1 });
    }
  }
  return final;
}

/**
 * The suite's exit status, never better than its records: node 22 exits 0 when only a describe's
 * `after` hook throws, while the reporter records that as a failure. Such a run is a failure (and
 * is retried like any other), so the step cannot go green while the summary says FAILED.
 */
export function effectiveStatus(status, records) {
  return status === 0 && records.some((r) => r.status === 'fail') ? 1 : status;
}

/**
 * A suite that exited non-zero must not read as passed: when no failing record explains the exit
 * code, a failure naming it is added, so junit.xml and results.json agree with the exit status.
 */
export function withUnexplainedExit(final, status) {
  if (status === 0 || final.some((r) => r.status === 'fail')) return final;
  return [...final, {
    file: 'suite', path: [], name: `exit status ${status}`, status: 'fail', durationMs: 0, attempts: 1,
    message: `the suite exited ${status} without a failing test on record (a crash, a kill or a hook; see the step log)`,
  }];
}

/** Totals and the failing and flaky tests of a final verdict, for results.json and the summary. */
export function summarize(final, relativeTo) {
  const counts = { tests: final.length, passed: 0, failed: 0, flaky: 0, skipped: 0 };
  const label = (r) => [relativeFile(r.file, relativeTo), ...(r.path ?? []), testName(r, relativeTo)].join(' › ');
  for (const r of final) {
    if (r.status === 'pass') counts.passed += 1;
    else if (r.status === 'fail') counts.failed += 1;
    else if (r.status === 'flaky') counts.flaky += 1;
    else counts.skipped += 1;
  }
  return {
    ...counts,
    failures: final.filter((r) => r.status === 'fail').map((r) => ({ test: label(r), message: r.message ?? '' })),
    flakyTests: final.filter((r) => r.status === 'flaky').map((r) => ({ test: label(r), firstFailure: r.message ?? '' })),
  };
}

function relativeFile(file, base) {
  return base && file.startsWith(`${base}/`) ? file.slice(base.length + 1) : file;
}

/** A failing top-level hook is reported as a test named after the absolute file path. */
function testName(record, base) {
  return record.name === record.file ? relativeFile(record.name, base) : record.name;
}

/** Whether XML 1.0 allows a code point at all (escaping cannot save the others). */
function xmlAllowed(codePoint) {
  return codePoint === 0x9 || codePoint === 0xA || codePoint === 0xD
    || (codePoint >= 0x20 && codePoint <= 0xD7FF) || (codePoint >= 0xE000 && codePoint <= 0xFFFD) || codePoint >= 0x10000;
}

function xml(value) {
  return Array.from(String(value ?? '')).filter((ch) => xmlAllowed(ch.codePointAt(0))).join('')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

/**
 * JUnit XML of a final verdict: a <testsuite> per file. A flaky test passes and carries a
 * <flakyFailure> with the first attempt's failure, the convention of Maven Surefire's rerun
 * (`rerunFailingTestsCount`) that Jenkins' JUnit plugin reads.
 */
export function junitXml(final, relativeTo) {
  const byFile = new Map();
  for (const r of final) {
    const file = relativeFile(r.file, relativeTo);
    if (!byFile.has(file)) byFile.set(file, []);
    byFile.get(file).push(r);
  }
  const out = ['<?xml version="1.0" encoding="utf-8"?>', '<testsuites>'];
  for (const [file, records] of [...byFile].sort(([a], [b]) => a.localeCompare(b))) {
    const failures = records.filter((r) => r.status === 'fail').length;
    const skipped = records.filter((r) => r.status === 'skip' || r.status === 'todo').length;
    const time = records.reduce((sum, r) => sum + (r.durationMs ?? 0), 0) / 1000;
    out.push(`  <testsuite name="${xml(file)}" tests="${records.length}" failures="${failures}" errors="0" skipped="${skipped}" time="${time}">`);
    for (const r of records) {
      const open = `    <testcase classname="${xml([file, ...(r.path ?? [])].join(' › '))}" name="${xml(testName(r, relativeTo))}" time="${(r.durationMs ?? 0) / 1000}"`;
      if (r.status === 'pass') out.push(`${open}/>`);
      else if (r.status === 'skip' || r.status === 'todo') out.push(`${open}><skipped message="${r.status}"/></testcase>`);
      else {
        const tag = r.status === 'flaky' ? 'flakyFailure' : 'failure';
        out.push(`${open}><${tag} message="${xml(r.message)}" type="testCodeFailure">${xml(r.details ?? r.message)}</${tag}></testcase>`);
      }
    }
    out.push('  </testsuite>');
  }
  out.push('</testsuites>', '');
  return out.join('\n');
}

// ---------------------------------------------------------------- redaction

/** Shorter values are not redacted: replacing a short common string would garble the logs. */
export const MIN_REDACTED_LENGTH = 6;
export const REDACTED = '[REDACTED]';

/** The paths to redact: the results dir plus PUBLIC_API_E2E_REDACT_PATHS (`:`-separated). */
export function redactPaths(env, resultsDir) {
  const extra = (env.PUBLIC_API_E2E_REDACT_PATHS ?? '').split(':').map((p) => p.trim()).filter(Boolean);
  return [resultsDir, ...extra];
}

function filesUnder(path) {
  let stat;
  try { stat = lstatSync(path); } catch { return []; }
  if (stat.isSymbolicLink()) return [];
  if (stat.isFile()) return [path];
  if (!stat.isDirectory()) return [];
  return readdirSync(path).flatMap((name) => filesUnder(join(path, name)));
}

/**
 * Replaces every occurrence of each secret in the files under `paths` with [REDACTED], byte for
 * byte (latin1 round trip, so a binary or non-UTF-8 file is left intact around the hit). The
 * public repos publish these files as artifacts: a password, an API key secret, a session cookie
 * or a CSRF token in a log must not leave the runner. Compressed files are not looked into.
 * Returns where something was redacted and how many times, never the secret.
 */
export function redactSecrets(paths, secrets) {
  const needles = [...new Set(secrets.filter((v) => typeof v === 'string' && v.length >= MIN_REDACTED_LENGTH))]
    .map((v) => Buffer.from(v, 'utf8').toString('latin1'))
    .sort((a, b) => b.length - a.length); // a secret that contains another goes first
  const hits = [];
  if (!needles.length) return hits;
  for (const file of paths.flatMap(filesUnder)) {
    let text;
    try { text = readFileSync(file).toString('latin1'); } catch { continue; }
    let count = 0;
    for (const needle of needles) {
      const parts = text.split(needle);
      if (parts.length > 1) { count += parts.length - 1; text = parts.join(REDACTED); }
    }
    if (count) {
      writeFileSync(file, Buffer.from(text, 'latin1'));
      hits.push({ file, count });
    }
  }
  return hits;
}

// ---------------------------------------------------------------- install

function readIfExists(path) {
  return existsSync(path) ? readFileSync(path, 'utf8') : '';
}

function sh(command, args, options = {}) {
  execFileSync(command, args, { stdio: 'inherit', ...options });
}

function install() {
  const version = pinnedCoreVersion(JSON.parse(readFileSync(join(GATEWAY_DIR, 'package.json'), 'utf8')));
  const stamp = existsSync(INSTALL_STAMP) ? readFileSync(INSTALL_STAMP, 'utf8').trim() : '';
  if (stamp === version) {
    // Dependencies are current; the build is cheap and follows gateway/src, so it always runs.
    log(`gateway dependencies already installed with api-gateway-core ${version}`);
    sh('npm', ['run', 'build'], { cwd: GATEWAY_DIR });
    return;
  }
  installGatewayCore({ gatewayDir: GATEWAY_DIR, build: true });
  writeFileSync(INSTALL_STAMP, `${version}\n`);
  log(`gateway installed and built with published api-gateway-core ${version}`);
}

// ---------------------------------------------------------------- run

async function request(url, { method = 'GET', jar, csrf, origin, body } = {}) {
  const headers = { Accept: 'application/json' };
  if (jar?.size) headers.Cookie = jar.header();
  if (csrf) headers['X-Go-CSRF'] = csrf;
  if (origin) headers.Origin = origin;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(url, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  jar?.update(res.headers);
  const text = await res.text();
  let json;
  try { json = text ? JSON.parse(text) : undefined; } catch { json = undefined; }
  return { status: res.status, json, text };
}

/** Error text for a failed call: status plus the server's message, never a request header. */
function failure(what, res) {
  if (res.json?.clientSecret) return new Error(`${what} answered ${res.status}`); // never echo a secret
  const detail = res.json?.error_description ?? res.json?.error?.message ?? res.json?.message ?? res.json?.error ?? res.text?.slice(0, 200);
  return new Error(`${what} answered ${res.status}${detail ? `: ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`);
}

function freePort() {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolvePort(port));
    });
  });
}

async function waitForHealth(baseUrl, gateway) {
  const deadline = Date.now() + HEALTH_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (gateway.exitCode !== null) throw new Error(`the gateway exited with code ${gateway.exitCode} before answering /healthz`);
    try {
      const res = await fetch(`${baseUrl}/healthz`, { signal: AbortSignal.timeout(2_000) });
      if (res.ok) return;
    } catch { /* not listening yet */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`the gateway did not answer /healthz within ${HEALTH_TIMEOUT_MS / 1000}s`);
}

/** SIGTERM, then SIGKILL after 5 s. `group` signals the child's whole process group (detached). */
function stopProcess(child, { group = false } = {}) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  const signal = (name) => {
    try {
      if (group) process.kill(-child.pid, name); else child.kill(name);
    } catch { /* already gone */ }
  };
  return new Promise((done) => {
    const kill = setTimeout(() => signal('SIGKILL'), 5_000);
    child.once('exit', () => { clearTimeout(kill); done(); });
    signal('SIGTERM');
  });
}

async function run() {
  const env = process.env;
  const neo = resolveNeoBaseUrl(env);
  const origin = new URL(neo).origin; // same-origin always passes the session's Origin check
  const credentials = resolveCredentials(env);
  const resultsDir = resolve(env.PUBLIC_API_E2E_RESULTS_DIR?.trim() || join(GATEWAY_DIR, 'e2e-results'));
  const writeJunit = env.PUBLIC_API_E2E_JUNIT !== '0';
  const junitFile = join(resultsDir, 'junit.xml');
  const attemptFile = (attempt, ext, pass = '') => join(resultsDir, `attempt-${attempt}${pass}.${ext}`);
  const retries = retryCount(env);
  const runId = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const timeoutMinutes = runTimeoutMinutes(env);
  mkdirSync(resultsDir, { recursive: true });
  // A reused results dir must not lend this run a previous run's verdict.
  for (const name of ['junit.xml', 'results.json', ...[1, 2].flatMap((n) => [`attempt-${n}.junit.xml`, `attempt-${n}.jsonl`])]) {
    rmSync(join(resultsDir, name), { force: true });
  }
  if (!existsSync(join(GATEWAY_DIR, 'dist', 'main.js'))) {
    throw new Error('gateway/dist/main.js not found: run `make public-api-e2e-ci-install` first');
  }

  const jar = new CookieJar();
  const keys = [];
  let csrf;
  let gateway;
  let logStream;
  let suite;
  let cleaningUp;
  const heldSecrets = new Set([credentials.password]); // session cookies and CSRF tokens join as issued

  const cleanup = () => {
    cleaningUp ??= (async () => {
      // The suite first: it must not keep calling the gateway (or create records) while the keys go.
      await stopProcess(suite, { group: true });
      await stopProcess(gateway);
      if (logStream) await new Promise((done) => logStream.end(done));
      for (const key of keys) {
        try {
          const res = await request(`${neo}/oauth2/api-keys/${encodeURIComponent(key.id)}`, { method: 'DELETE', jar, csrf, origin });
          if (res.status === 200 && res.json?.deleted === true) log(`deleted API key ${key.clientId}`);
          else console.error(`[public-api-e2e-ci] could not delete API key ${key.clientId} (${key.name}): ${failure('DELETE', res).message}`);
        } catch (error) {
          console.error(`[public-api-e2e-ci] could not delete API key ${key.clientId} (${key.name}): ${error.message}`);
        }
      }
      for (const value of jar.values()) heldSecrets.add(value); // before the logout clears them
      if (jar.size) {
        await request(`${neo}/sws/go/session`, { method: 'DELETE', jar, csrf, origin }).catch(() => {});
      }
      // Last, so it also covers what the cleanup itself made the gateway or Etendo log.
      const secrets = [...heldSecrets, ...keys.map((key) => key.secret)];
      for (const { file, count } of redactSecrets(redactPaths(env, resultsDir), secrets)) {
        const note = `redacted ${count} credential occurrence(s) in ${file}: something logs a credential, find and fix it`;
        console.error(env.GITHUB_ACTIONS === 'true' ? `::warning::${note}` : `[public-api-e2e-ci] ${note}`);
      }
    })();
    return cleaningUp;
  };
  // A cancelled build stops the pipeline with SIGTERM: clean up before leaving.
  for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143]]) {
    process.once(signal, () => { cleanup().finally(() => process.exit(code)); });
  }
  // Overall bound: a hung NEO, gateway or suite must not hold the pipeline. Same cleanup as a signal.
  const killTimer = setTimeout(() => {
    console.error(`[public-api-e2e-ci] timed out after ${timeoutMinutes} min (PUBLIC_API_E2E_TIMEOUT_MINUTES): `
      + 'stopping the suite and the gateway and deleting the keys');
    cleanup().finally(() => process.exit(124));
  }, timeoutMinutes * 60_000);

  try {
    log(`signing in to ${neo}`);
    const session = await request(`${neo}/sws/go/session`, { method: 'POST', jar, origin, body: credentials });
    if (session.status !== 200 || !session.json?.csrfToken) throw failure('POST /sws/go/session', session);
    csrf = session.json.csrfToken;
    for (const value of [csrf, ...jar.values()]) heldSecrets.add(value);

    const environments = await request(`${neo}/sws/go/environments`, { jar, origin });
    if (environments.status !== 200) throw failure('GET /sws/go/environments', environments);
    const environment = pickEnvironment(environments.json);
    const entered = await request(`${neo}/sws/go/session/environment`, {
      method: 'POST', jar, csrf, origin,
      body: {
        userId: environment.adminUserId,
        ...(environment.roleId ? { roleId: environment.roleId } : {}),
        ...(environment.orgId ? { orgId: environment.orgId } : {}),
      },
    });
    if (entered.status !== 200 || !entered.json?.csrfToken) throw failure('POST /sws/go/session/environment', entered);
    csrf = entered.json.csrfToken; // entering rotates the session and its CSRF token
    for (const value of [csrf, ...jar.values()]) heldSecrets.add(value);
    log(`entered environment "${environment.clientName ?? environment.clientId}"`);

    // A cancelled or crashed run can leave its keys behind; the owner may hold only 10 active ones.
    const existing = await request(`${neo}/oauth2/api-keys`, { jar, origin });
    if (existing.status !== 200) throw failure('GET /oauth2/api-keys', existing);
    for (const stale of leftoverKeys(existing.json, runId)) {
      const res = await request(`${neo}/oauth2/api-keys/${encodeURIComponent(stale.id)}`, { method: 'DELETE', jar, csrf, origin });
      if (res.status === 200 && res.json?.deleted === true) log(`deleted leftover API key ${stale.clientId} (${stale.name})`);
      else console.error(`[public-api-e2e-ci] could not delete leftover API key ${stale.clientId} (${stale.name}): ${failure('DELETE', res).message}`);
    }

    for (const [label, capabilities] of [['full', FULL_CAPABILITIES], ['readonly', READONLY_CAPABILITIES]]) {
      const name = keyName(runId, label);
      const created = await request(`${neo}/oauth2/api-keys`, { method: 'POST', jar, csrf, origin, body: { name, capabilities } });
      // Registered for deletion before anything is checked: a key the server made must not outlive the run.
      if (typeof created.json?.id === 'string') {
        keys.push({ id: created.json.id, name, clientId: created.json.clientId, secret: created.json.clientSecret });
      }
      if (created.status === 409) {
        const error = failure(`POST /oauth2/api-keys (${label})`, created);
        error.message += ' — the account already holds 10 active API keys or one with this name;'
          + ' leftover e2e-ci-* keys were deleted above, so the rest belong to someone else: free some in the account';
        throw error;
      }
      if (created.status !== 201 || !created.json?.clientSecret) throw failure(`POST /oauth2/api-keys (${label})`, created);
      log(`created API key ${created.json.clientId} [${capabilities.join(', ')}] (secret withheld)`);
    }

    const port = Number(env.PUBLIC_API_E2E_GATEWAY_PORT) || await freePort();
    const gatewayUrl = `http://127.0.0.1:${port}`;
    const gatewayLog = join(resultsDir, 'gateway.log');
    logStream = createWriteStream(gatewayLog);
    gateway = spawn(process.execPath, ['dist/main.js'], {
      cwd: GATEWAY_DIR,
      env: childEnv(env, {
        NODE_OPTIONS: '',
        GATEWAY_PORT: String(port),
        NEO_BASE_URL: neo,
        // The suite measures the API, not the throttle: lift the per-key limit far above its volume.
        PUBLIC_API_RATE_LIMIT: env.PUBLIC_API_RATE_LIMIT || '100000',
        PUBLIC_API_RATE_WINDOW_SECONDS: env.PUBLIC_API_RATE_WINDOW_SECONDS || '60',
      }),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    gateway.stdout.pipe(logStream);
    gateway.stderr.pipe(logStream);
    log(`starting the gateway on ${gatewayUrl} (log: ${gatewayLog})`);
    await waitForHealth(gatewayUrl, gateway);

    const [full, readonly] = keys;
    const suiteEnv = (attempt, pass) => childEnv(env, {
      NODE_OPTIONS: reporterNodeOptions(env.NODE_OPTIONS, writeJunit ? attemptFile(attempt, 'junit.xml', pass) : undefined, attemptFile(attempt, 'jsonl', pass)),
      PUBLIC_API_BASE_URL: gatewayUrl,
      // The suite seeds a custom field definition through NEO with the key it holds (e2e/support/definitions.ts).
      PUBLIC_API_E2E_NEO_URL: neo,
      PUBLIC_API_KEY: `${full.clientId}:${full.secret}`,
      PUBLIC_API_KEY_READONLY: `${readonly.clientId}:${readonly.secret}`,
    });
    // Own process group (detached) so cleanup can stop npm, tsx and every test process at once.
    // `pass` is '' for the parallel files and SERIAL_PASS for the serial ones (see isSerialFile).
    const runSuite = (attempt, files, pass = '') => new Promise((done) => {
      const [command, args] = files
        ? [TSX_BIN, ['--test', ...(pass ? ['--test-concurrency=1'] : []), ...files]]
        : ['npm', ['run', pass ? 'test:e2e:serial' : 'test:e2e']];
      suite = spawn(command, args, { cwd: GATEWAY_DIR, stdio: 'inherit', detached: true, env: suiteEnv(attempt, pass) });
      suite.once('error', (error) => { console.error(`[public-api-e2e-ci] could not start the suite: ${error.message}`); done(1); });
      suite.once('exit', (code, signal) => done(code ?? (signal ? 1 : 0)));
    });
    // One attempt = the parallel pass, then the serial pass alone (its files change the tenant's
    // rules while they run, so no other file may run beside them). Its status is the worse of both.
    const runAttempt = async (attempt, files) => {
      const serialFiles = files?.filter(isSerialFile);
      const parallelFiles = files?.filter((file) => !isSerialFile(file));
      let attemptStatus = 0;
      if (!files || parallelFiles.length) {
        attemptStatus = await runSuite(attempt, files && parallelFiles);
      }
      if (!files || serialFiles.length) {
        if (!cleaningUp) {
          log('running the serial pass (files that must not run beside the others)');
          attemptStatus = (await runSuite(attempt, files && serialFiles, SERIAL_PASS)) || attemptStatus;
        }
      }
      const lines = [readIfExists(attemptFile(attempt, 'jsonl')), readIfExists(attemptFile(attempt, 'jsonl', SERIAL_PASS))];
      const records = lines.flatMap((text) => parseResultLines(text));
      const passed = new Set(lines.flatMap((text) => [...passedFiles(text)]));
      return { attemptStatus, records, passed };
    };

    log('running the end-to-end suite');
    const { attemptStatus: firstStatus, records: first } = await runAttempt(1);
    let status = effectiveStatus(firstStatus, first);
    let final = first.map((record) => ({ ...record, attempts: 1 }));
    let retried = [];
    // Not while a signal or the timer is cleaning up: a detached retry would outlive the keys.
    if (status !== 0 && retries > 0 && !cleaningUp) {
      retried = failingFiles(first);
      if (retried.length) {
        // Not keyed on a status code (a 412 is a contract answer): any failure, once, the whole file.
        log(`suite failed (exit ${status}): running the ${retried.length} failing file(s) once more: `
          + retried.map((file) => relativeFile(file, GATEWAY_DIR)).join(', '));
        const { attemptStatus: retryStatus, records: retryRecords, passed: retryPassed } = await runAttempt(2, retried);
        final = mergeAttempts(first, retryRecords, retried, retryPassed);
        status = retryStatus !== 0 || final.some((record) => record.status === 'fail') ? 1 : 0;
      } else {
        log('the suite failed without a failing test on record (a crash or a kill): nothing to retry');
      }
    }

    final = withUnexplainedExit(final, status);
    const summary = summarize(final, GATEWAY_DIR);
    writeFileSync(join(resultsDir, 'results.json'), `${JSON.stringify({
      status, retries, retriedFiles: retried.map((file) => relativeFile(file, GATEWAY_DIR)), ...summary,
    }, null, 2)}\n`);
    if (writeJunit && final.length) writeFileSync(junitFile, junitXml(final, GATEWAY_DIR));
    else if (writeJunit && existsSync(attemptFile(1, 'junit.xml'))) copyFileSync(attemptFile(1, 'junit.xml'), junitFile);
    for (const flaky of summary.flakyTests) log(`FLAKY (failed, then passed on the retry): ${flaky.test} — first failure: ${flaky.firstFailure}`);
    log(`${summary.tests} tests: ${summary.passed} passed, ${summary.failed} failed, ${summary.flaky} flaky, ${summary.skipped} skipped`);
    log(status === 0 ? 'suite passed' : `suite failed (exit ${status})${writeJunit ? ` — JUnit: ${junitFile}` : ''}`);
    return status;
  } finally {
    clearTimeout(killTimer);
    await cleanup();
  }
}

// ---------------------------------------------------------------- entry point

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
  const command = process.argv[2] ?? 'run';
  try {
    if (command === 'install') {
      install();
    } else if (command === 'run') {
      process.exitCode = await run();
    } else {
      throw new Error(`unknown command "${command}" (expected: install | run)`);
    }
  } catch (error) {
    console.error(`[public-api-e2e-ci] ${error.message}`);
    process.exitCode = 1;
  }
}
