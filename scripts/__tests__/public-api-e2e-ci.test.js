// @covers scripts/public-api-e2e-ci.mjs
// @covers scripts/lib/e2e-results-reporter.mjs
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  effectiveStatus, failingFiles, isSerialFile, SERIAL_PASS, junitXml, redactPaths, summarize, testKey, mergeAttempts, parseResultLines, passedFiles, redactSecrets, REDACTED, retryCount, withUnexplainedExit,
  childEnv, CookieJar, FULL_CAPABILITIES, READONLY_CAPABILITIES, keyName, leftoverKeys, runTimeoutMinutes, pickEnvironment, pinnedCoreVersion, reporterNodeOptions, resolveCredentials,
  resolveNeoBaseUrl, setCookiePairs,
} from '../public-api-e2e-ci.mjs';

const REPORTER = new URL('../lib/e2e-results-reporter.mjs', import.meta.url).pathname;

const headersWith = (cookies) => {
  const headers = new Headers();
  for (const cookie of cookies) headers.append('Set-Cookie', cookie);
  return headers;
};

describe('public-api-e2e-ci helpers', () => {
  describe('key capabilities', () => {
    it('gives the full key read, write and process (business actions), the other key read only', () => {
      assert.deepEqual(FULL_CAPABILITIES, ['public-api:read', 'public-api:write', 'public-api:process']);
      assert.deepEqual(READONLY_CAPABILITIES, ['public-api:read']);
    });
  });

  describe('pinnedCoreVersion', () => {
    it('returns the exact pin', () => {
      assert.equal(pinnedCoreVersion({ dependencies: { '@etendo-ai/api-gateway-core': '0.3.95' } }), '0.3.95');
    });
    it('refuses a range or a missing published pin', () => {
      assert.throws(() => pinnedCoreVersion({ dependencies: { '@etendo-ai/api-gateway-core': '^0.3.95' } }), /exact x\.y\.z/);
      assert.throws(() => pinnedCoreVersion({}), /exact x\.y\.z/);
    });
  });

  describe('resolveCredentials', () => {
    it('prefers the explicit email/password pair', () => {
      assert.deepEqual(resolveCredentials({ PUBLIC_API_E2E_EMAIL: ' a@b.c ', PUBLIC_API_E2E_PASSWORD: 'p' }), { email: 'a@b.c', password: 'p' });
    });
    it('requires the password when the email is given', () => {
      assert.throws(() => resolveCredentials({ PUBLIC_API_E2E_EMAIL: 'a@b.c' }), /PUBLIC_API_E2E_PASSWORD/);
    });
    it('reads the onboarding credentials file', () => {
      const read = () => JSON.stringify({ email: 'e2e@x.test', password: 'pw' });
      assert.deepEqual(resolveCredentials({ PUBLIC_API_E2E_CREDENTIALS_FILE: 'f.json' }, read), { email: 'e2e@x.test', password: 'pw' });
    });
    it('names the file but never its content when it is unusable', () => {
      assert.throws(() => resolveCredentials({ PUBLIC_API_E2E_CREDENTIALS_FILE: 'f.json' }, () => '{"email":"x"}'), /f\.json has no email\/password/);
      assert.throws(() => resolveCredentials({ PUBLIC_API_E2E_CREDENTIALS_FILE: 'f.json' }, () => 'not json'), /Cannot read the credentials file f\.json/);
    });
    it('fails with the accepted variables when nothing is configured', () => {
      assert.throws(() => resolveCredentials({}), /PUBLIC_API_E2E_CREDENTIALS_FILE/);
    });
  });

  describe('resolveNeoBaseUrl', () => {
    it('defaults to the local Tomcat and trims the trailing slash', () => {
      assert.equal(resolveNeoBaseUrl({}), 'http://localhost:8080/etendo');
      assert.equal(resolveNeoBaseUrl({ NEO_BASE_URL: 'http://127.0.0.1:8081/go/' }), 'http://127.0.0.1:8081/go');
    });
    it('refuses a remote NEO unless explicitly allowed', () => {
      assert.throws(() => resolveNeoBaseUrl({ NEO_BASE_URL: 'https://erp.example.com/etendo' }), /Refusing/);
      assert.equal(resolveNeoBaseUrl({ NEO_BASE_URL: 'https://erp.example.com/etendo', PUBLIC_API_E2E_ALLOW_REMOTE: '1' }), 'https://erp.example.com/etendo');
    });
  });

  describe('cookies', () => {
    it('keeps only name=value of every Set-Cookie', () => {
      const pairs = setCookiePairs(headersWith(['__Host-go_session=s1; Secure; HttpOnly; Path=/', '__Host-go_refresh=r=1; Path=/']));
      assert.deepEqual(pairs, [['__Host-go_session', 's1'], ['__Host-go_refresh', 'r=1']]);
    });
    it('splits a folded header on runtimes without getSetCookie', () => {
      const folded = { get: () => 'a=1; Expires=Wed, 21 Oct 2026 07:28:00 GMT; Path=/, b=2; Path=/' };
      assert.deepEqual(setCookiePairs(folded), [['a', '1'], ['b', '2']]);
    });
    it('replaces a rotated session cookie and drops an expired one', () => {
      const jar = new CookieJar();
      jar.update(headersWith(['__Host-go_session=s1; Path=/', '__Host-go_refresh=r1; Path=/']));
      jar.update(headersWith(['__Host-go_session=s2; Path=/', '__Host-go_refresh=; Path=/; Max-Age=0']));
      assert.equal(jar.header(), '__Host-go_session=s2');
    });
  });

  describe('pickEnvironment', () => {
    it('enters the first environment with an admin user, as the SPA does after login', () => {
      const chosen = pickEnvironment({ environments: [{ clientName: 'no user' }, { adminUserId: 'U1', orgId: 'O1' }, { adminUserId: 'U2' }] });
      assert.equal(chosen.adminUserId, 'U1');
    });
    it('prefers the tenant the account owns over one it was invited into', () => {
      const chosen = pickEnvironment({ environments: [
        { adminUserId: 'U1', relationship: 'INVITED' },
        { adminUserId: 'U2', relationship: 'OWNER' },
      ] });
      assert.equal(chosen.adminUserId, 'U2');
    });
    it('fails clearly when the account has none', () => {
      assert.throws(() => pickEnvironment({ environments: [] }), /no environment/);
      assert.throws(() => pickEnvironment(undefined), /no environment/);
    });
  });

  it('keyName is per run and within the 120-character limit', () => {
    assert.equal(keyName('abc', 'full'), 'e2e-ci-abc-full');
    assert.equal(keyName('x'.repeat(200), 'full').length, 120);
  });

  describe('reporterNodeOptions', () => {
    it('adds spec + JUnit reporters after the existing options', () => {
      assert.equal(
        reporterNodeOptions('--max-old-space-size=4096', '/r/junit.xml'),
        '--max-old-space-size=4096 --test-reporter=spec --test-reporter-destination=stdout --test-reporter=junit --test-reporter-destination=/r/junit.xml',
      );
    });
    it('leaves the options alone without a JUnit destination', () => {
      assert.equal(reporterNodeOptions(undefined, undefined), '');
      assert.equal(reporterNodeOptions(' --foo ', undefined), '--foo');
    });
  });

  describe('childEnv', () => {
    it('keeps the allowlist and the extras, drops everything else', () => {
      const env = {
        PATH: '/bin', HOME: '/h', NODE_ENV: 'test', npm_config_cache: '/c', PUBLIC_API_RATE_LIMIT: '5',
        GITHUB_TOKEN: 'secret', AWS_SECRET_ACCESS_KEY: 'secret', SONAR_TOKEN: 'secret',
      };
      assert.deepEqual(childEnv(env, { GATEWAY_PORT: '1234', PUBLIC_API_RATE_LIMIT: '100000' }), {
        PATH: '/bin', HOME: '/h', NODE_ENV: 'test', npm_config_cache: '/c', PUBLIC_API_RATE_LIMIT: '100000', GATEWAY_PORT: '1234',
      });
    });
    it('never hands on the account this script signs in with', () => {
      const env = { PUBLIC_API_E2E_EMAIL: 'a@b.c', PUBLIC_API_E2E_PASSWORD: 'pw', PUBLIC_API_E2E_CREDENTIALS_FILE: 'f', PUBLIC_API_E2E_JUNIT: '0' };
      assert.deepEqual(childEnv(env), { PUBLIC_API_E2E_JUNIT: '0' });
    });
  });

  describe('leftoverKeys', () => {
    const body = { apiKeys: [
      { id: '1', name: 'e2e-ci-old-full', isActive: true },
      { id: '2', name: 'e2e-ci-now-full', isActive: true },
      { id: '3', name: 'e2e-ci-old-readonly', isActive: false },
      { id: '4', name: 'Production integration', isActive: true },
    ] };
    it('selects active e2e-ci-* keys of other runs only', () => {
      assert.deepEqual(leftoverKeys(body, 'now').map((key) => key.id), ['1']);
    });
    it('tolerates an unexpected body', () => {
      assert.deepEqual(leftoverKeys(undefined, 'now'), []);
    });
  });

  describe('edge cases', () => {
    const CORE = '@etendo-ai/api-gateway-core';

    it('pinnedCoreVersion: falls back to devDependencies, accepts prerelease, refuses v prefix and null', () => {
      assert.equal(pinnedCoreVersion({ devDependencies: { [CORE]: '1.2.3' } }), '1.2.3');
      assert.equal(pinnedCoreVersion({ dependencies: { [CORE]: '0.3.95-rc.1' } }), '0.3.95-rc.1');
      assert.throws(() => pinnedCoreVersion({ dependencies: { [CORE]: 'v0.3.95' } }), /exact x\.y\.z/);
      assert.throws(() => pinnedCoreVersion(null), /exact x\.y\.z/);
    });

    it('resolveCredentials: a blank email falls back to the file, a real one wins over it', () => {
      const read = () => JSON.stringify({ email: 'file@x.test', password: 'pw' });
      assert.deepEqual(resolveCredentials({ PUBLIC_API_E2E_EMAIL: '   ', PUBLIC_API_E2E_CREDENTIALS_FILE: 'f.json' }, read), { email: 'file@x.test', password: 'pw' });
      assert.deepEqual(
        resolveCredentials({ PUBLIC_API_E2E_EMAIL: 'env@x.test', PUBLIC_API_E2E_PASSWORD: 'p2', PUBLIC_API_E2E_CREDENTIALS_FILE: 'f.json' }, read),
        { email: 'env@x.test', password: 'p2' },
      );
    });
    it('resolveCredentials: a non-string password in the file is refused', () => {
      assert.throws(() => resolveCredentials({ PUBLIC_API_E2E_CREDENTIALS_FILE: 'f.json' }, () => '{"email":"a@b.c","password":12345}'), /no email\/password/);
    });

    it('resolveNeoBaseUrl: invalid URL, the local hosts, look-alike and truthy-but-not-1 overrides', () => {
      assert.throws(() => resolveNeoBaseUrl({ NEO_BASE_URL: 'not a url' }), /not a valid URL/);
      for (const host of ['localhost', '127.0.0.1', '[::1]']) {
        assert.equal(resolveNeoBaseUrl({ NEO_BASE_URL: `http://${host}:8080/etendo` }), `http://${host}:8080/etendo`);
      }
      assert.throws(() => resolveNeoBaseUrl({ NEO_BASE_URL: 'http://localhost.evil.com/etendo' }), /Refusing/);
      assert.throws(() => resolveNeoBaseUrl({ NEO_BASE_URL: 'https://erp.example.com', PUBLIC_API_E2E_ALLOW_REMOTE: 'true' }), /Refusing/);
      assert.equal(resolveNeoBaseUrl({ NEO_BASE_URL: '  ' }), 'http://localhost:8080/etendo');
    });

    it('cookies: no header, an empty one and a pair without = leave the jar empty', () => {
      assert.deepEqual(setCookiePairs(new Headers()), []);
      assert.deepEqual(setCookiePairs({ get: () => null }), []);
      assert.deepEqual(setCookiePairs({ get: () => '' }), []);
      assert.deepEqual(setCookiePairs(headersWith(['garbage; Path=/'])), []);
      const jar = new CookieJar();
      jar.update(headersWith(['garbage; Path=/']));
      assert.equal(jar.size, 0);
      assert.equal(jar.header(), '');
      jar.update(headersWith(['a=1', 'b=2']));
      assert.equal(jar.size, 2);
    });

    it('pickEnvironment: an OWNER without adminUserId is skipped, odd bodies fail clearly', () => {
      const chosen = pickEnvironment({ environments: [{ relationship: 'OWNER' }, { adminUserId: 'U2', relationship: 'INVITED' }] });
      assert.equal(chosen.adminUserId, 'U2');
      assert.throws(() => pickEnvironment({}), /no environment/);
      assert.throws(() => pickEnvironment({ environments: { adminUserId: 'U1' } }), /no environment/);
    });

    it('leftoverKeys: missing isActive counts as active, malformed entries are ignored', () => {
      const body = { apiKeys: [
        { id: '1', name: 'e2e-ci-old-full' },
        { name: 'e2e-ci-old-readonly', isActive: true },
        { id: '3', name: 42, isActive: true },
        null,
      ] };
      assert.deepEqual(leftoverKeys(body, 'now').map((key) => key.id), ['1']);
    });
    it('leftoverKeys: a run whose id merely starts with this run id is another run', () => {
      const body = { apiKeys: [
        { id: 'own', name: 'e2e-ci-abc-full', isActive: true },
        { id: 'other', name: 'e2e-ci-abcd-full', isActive: true },
      ] };
      assert.deepEqual(leftoverKeys(body, 'abc').map((key) => key.id), ['other']);
    });

    it('childEnv: drops undefined values, keeps NPM_CONFIG_ in either case, extras override NODE_OPTIONS', () => {
      const env = { PATH: '/bin', HOME: undefined, NPM_CONFIG_CACHE: '/c', NODE_OPTIONS: '--inspect' };
      assert.deepEqual(childEnv(env, { NODE_OPTIONS: '' }), { PATH: '/bin', NPM_CONFIG_CACHE: '/c', NODE_OPTIONS: '' });
    });

    it('runTimeoutMinutes: 30 by default, a positive number when set, anything else refused', () => {
      assert.equal(runTimeoutMinutes({}), 30);
      assert.equal(runTimeoutMinutes({ PUBLIC_API_E2E_TIMEOUT_MINUTES: ' 12.5 ' }), 12.5);
      for (const raw of ['0', '-3', 'soon']) {
        assert.throws(() => runTimeoutMinutes({ PUBLIC_API_E2E_TIMEOUT_MINUTES: raw }), /positive number/);
      }
    });
  });

  // ETP-6471 review B1/B2: the retry must never turn a failure into a green run.
  describe('retry verdict', () => {
    const rec = (name, status, extra = {}) => ({ file: '/g/e2e/a.e2e.ts', path: ['flow'], name, status, durationMs: 0, ...extra });

    it('a failure is flaky only when the retry passes it', () => {
      const final = mergeAttempts([rec('t1', 'fail', { message: '412' })], [rec('t1', 'pass')], ['/g/e2e/a.e2e.ts']);
      assert.equal(final[0].status, 'flaky');
      assert.equal(final[0].message, '412');
    });

    it('a failure the retry skips stays failed (B1)', () => {
      const final = mergeAttempts([rec('t1', 'fail', { message: '412' })], [rec('t1', 'skip')], ['/g/e2e/a.e2e.ts']);
      assert.deepEqual(final.map((r) => r.status), ['fail']);
      assert.match(final[0].message, /^412 .*skip/);
    });

    it('a failure the retry marks todo stays failed', () => {
      const final = mergeAttempts([rec('t1', 'fail')], [rec('t1', 'todo')], ['/g/e2e/a.e2e.ts']);
      assert.deepEqual(final.map((r) => r.status), ['fail']);
    });

    it('a failure missing from the retry stays failed (B1)', () => {
      const final = mergeAttempts([rec('t1', 'fail'), rec('t2', 'pass')], [rec('t2', 'pass')], ['/g/e2e/a.e2e.ts']);
      assert.deepEqual(final.map((r) => `${r.name}:${r.status}`).sort(), ['t1:fail', 't2:pass']);
    });

    it('a file node failed with no failing line gets one, so it is retried', () => {
      const lines = [
        JSON.stringify(rec('ok', 'pass')),
        JSON.stringify({ file: '/g/e2e/a.e2e.ts', summary: true, success: false }),
        JSON.stringify({ file: '/g/e2e/b.e2e.ts', summary: true, success: true }),
      ].join('\n');
      const records = parseResultLines(lines);
      assert.deepEqual(failingFiles(records), ['/g/e2e/a.e2e.ts']);
    });

    // A test defined in a support module carries that module as its file; node fails the entry
    // file that registered it, which has no failing line of its own (sales-order.e2e.ts, 2026-12-15).
    describe('a test defined in a support module', () => {
      const entry = '/g/e2e/sales-order.e2e.ts';
      const support = '/g/e2e/support/orders.ts';
      const failing = { file: support, path: ['rules'], name: 'currency', status: 'fail', durationMs: 0, message: '412' };
      const firstLines = [JSON.stringify(failing), JSON.stringify({ file: entry, summary: true, success: false })].join('\n');
      const first = parseResultLines(firstLines);
      const retried = failingFiles(first);

      it('is green when the retry passes it and node passes the entry file', () => {
        const retryLines = [
          JSON.stringify({ ...failing, status: 'pass', message: undefined }),
          JSON.stringify({ file: entry, summary: true, success: true }),
        ].join('\n');
        const final = mergeAttempts(first, parseResultLines(retryLines), retried, passedFiles(retryLines));
        assert.deepEqual(final.map((r) => r.status), ['flaky', 'flaky']);
        assert.equal(final.some((r) => r.status === 'fail'), false);
      });

      it('stays failed when node fails the entry file again on the retry', () => {
        const retryLines = [
          JSON.stringify({ ...failing, status: 'pass', message: undefined }),
          JSON.stringify({ file: entry, summary: true, success: false }),
        ].join('\n');
        const final = mergeAttempts(first, parseResultLines(retryLines), retried, passedFiles(retryLines));
        assert.deepEqual(final.filter((r) => r.status === 'fail').map((r) => r.file), [entry]);
      });

      it('stays failed when the retry wrote nothing (a crash)', () => {
        const final = mergeAttempts(first, parseResultLines(''), retried, passedFiles(''));
        assert.deepEqual(final.map((r) => r.status).sort(), ['fail', 'fail']);
      });
    });

    it('a real failure the retry never reports stays failed even when its file passes', () => {
      const final = mergeAttempts([rec('t1', 'fail')], [], ['/g/e2e/a.e2e.ts'], new Set(['/g/e2e/a.e2e.ts']));
      assert.deepEqual(final.map((r) => r.status), ['fail']);
    });

    it('a non-zero exit with no failure on record adds one, so junit agrees with the exit code', () => {
      const final = withUnexplainedExit([rec('ok', 'pass')], 1);
      assert.equal(final.filter((r) => r.status === 'fail').length, 1);
      assert.equal(withUnexplainedExit([rec('ok', 'pass')], 0).length, 1);
    });

    it('an exit 0 with a recorded failure (a describe after hook) is a failure (W1)', () => {
      assert.equal(effectiveStatus(0, [rec('document rules', 'fail', { suite: true })]), 1);
      assert.equal(effectiveStatus(0, [rec('ok', 'pass'), rec('sk', 'skip')]), 0);
      assert.equal(effectiveStatus(3, [rec('ok', 'pass')]), 3);
    });

    it('retryCount: 1 by default, 0 or 1 only', () => {
      assert.equal(retryCount({}), 1);
      assert.equal(retryCount({ PUBLIC_API_E2E_RETRIES: '0' }), 0);
      assert.throws(() => retryCount({ PUBLIC_API_E2E_RETRIES: '2' }), /0 or 1/);
    });

    it('the reporter records nested describe paths, skip, todo, and an import failure with its file', () => {
      // realpath: on macOS tmpdir() is /var, a symlink node also reports as /private/var.
      const dir = realpathSync(mkdtempSync(join(tmpdir(), 'e2e-reporter-')));
      try {
        const good = join(dir, 'nested.test.mjs');
        writeFileSync(good, [
          "import { describe, it } from 'node:test';",
          "describe('outer', () => { describe('inner', () => {",
          "  it('passes', () => {}); it('skipped one', { skip: true }, () => {}); it('todo one', { todo: true }, () => {});",
          "  it('fails', () => { throw new Error('inner boom'); });",
          "}); });",
        ].join('\n'));
        const broken = join(dir, 'broken.test.mjs');
        writeFileSync(broken, "throw new Error('import boom');\n");
        const out = join(dir, 'out.jsonl');
        spawnSync(process.execPath, ['--test', `--test-reporter=${REPORTER}`, `--test-reporter-destination=${out}`, good, broken], {
          cwd: dir,
          env: Object.fromEntries(Object.entries(process.env).filter(([name]) => name !== 'NODE_TEST_CONTEXT')),
        });
        const records = parseResultLines(readFileSync(out, 'utf8'));
        const byName = Object.fromEntries(records.filter((r) => r.file === good).map((r) => [r.name, r]));
        assert.deepEqual(byName.passes.path, ['outer', 'inner']);
        assert.equal(byName.passes.status, 'pass');
        assert.equal(byName['skipped one'].status, 'skip');
        assert.equal(byName['todo one'].status, 'todo');
        assert.equal(byName.fails.status, 'fail');
        assert.match(byName.fails.message, /inner boom/);
        assert.ok(!records.some((r) => r.suite && r.file === good), 'a suite failing only through its tests is not a line of its own');
        const importFailure = records.find((r) => r.file === broken && r.status === 'fail');
        assert.ok(importFailure, JSON.stringify(records));
        assert.equal(importFailure.name, broken);
        assert.deepEqual(failingFiles(records), [broken, good].sort());
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });

    it('the reporter records a failing hook inside a describe as a failure of its file (B2)', () => {
      // realpath: on macOS tmpdir() is /var, a symlink node also reports as /private/var.
      const dir = realpathSync(mkdtempSync(join(tmpdir(), 'e2e-reporter-')));
      try {
        const file = join(dir, 'hook.test.mjs');
        writeFileSync(file, [
          "import { describe, it, after } from 'node:test';",
          "describe('document rules', () => { after(() => { throw new Error('cleanup boom'); }); it('ok', () => {}); });",
          "describe('body', () => { it('x', () => {}); throw new Error('body boom'); });",
        ].join('\n'));
        const out = join(dir, 'out.jsonl');
        spawnSync(process.execPath, ['--test', `--test-reporter=${REPORTER}`, `--test-reporter-destination=${out}`, file], {
          cwd: dir,
          // Without this, the child sees it runs under this test runner and reports to it instead.
          env: Object.fromEntries(Object.entries(process.env).filter(([name]) => name !== 'NODE_TEST_CONTEXT')),
        });
        const records = parseResultLines(readFileSync(out, 'utf8'));
        const failures = records.filter((r) => r.status === 'fail');
        assert.ok(failures.some((r) => r.name === 'document rules' && r.suite && /cleanup boom/.test(r.message)), JSON.stringify(failures));
        assert.ok(failures.some((r) => r.name === 'body' && /body boom/.test(r.message)), JSON.stringify(failures));
        assert.deepEqual(failingFiles(records), [file]);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
  });

  describe('redactSecrets', () => {
    it('replaces every credential in the files under the paths and reports counts, not values', () => {
      const dir = mkdtempSync(join(tmpdir(), 'e2e-redact-'));
      try {
        writeFileSync(join(dir, 'gateway.log'), 'auth s3cr3t-key and again s3cr3t-key; pw=hunter22 ñ\n');
        writeFileSync(join(dir, 'clean.log'), 'nothing here\n');
        const hits = redactSecrets([dir, join(dir, 'missing')], ['s3cr3t-key', 'hunter22', 'short', undefined]);
        assert.deepEqual(hits.map((h) => [h.file.endsWith('gateway.log'), h.count]), [[true, 3]]);
        assert.equal(readFileSync(join(dir, 'gateway.log'), 'utf8'), `auth ${REDACTED} and again ${REDACTED}; pw=${REDACTED} ñ\n`);
        assert.equal(readFileSync(join(dir, 'clean.log'), 'utf8'), 'nothing here\n');
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });

    it('ignores values too short to redact safely', () => {
      assert.deepEqual(redactSecrets([tmpdir()], ['abc']), []);
    });

    it('rewrites only the listed paths, leaves a clean file untouched and reports nothing but file and count', () => {
      const listed = mkdtempSync(join(tmpdir(), 'e2e-redact-in-'));
      const unlisted = mkdtempSync(join(tmpdir(), 'e2e-redact-out-'));
      try {
        writeFileSync(join(listed, 'a.log'), 'token=topsecret-value\n');
        writeFileSync(join(listed, 'clean.log'), 'nothing here\n');
        writeFileSync(join(unlisted, 'b.log'), 'token=topsecret-value\n');
        const cleanBefore = statSync(join(listed, 'clean.log')).mtimeMs;
        const hits = redactSecrets([listed], ['topsecret-value']);
        assert.equal(hits.length, 1);
        assert.deepEqual(Object.keys(hits[0]).sort(), ['count', 'file']);
        assert.equal(hits[0].file, join(listed, 'a.log'));
        assert.equal(hits[0].count, 1);
        assert.ok(!JSON.stringify(hits).includes('topsecret-value'));
        assert.equal(readFileSync(join(unlisted, 'b.log'), 'utf8'), 'token=topsecret-value\n');
        assert.equal(readFileSync(join(listed, 'clean.log'), 'utf8'), 'nothing here\n');
        assert.equal(statSync(join(listed, 'clean.log')).mtimeMs, cleanBefore);
      } finally {
        rmSync(listed, { recursive: true, force: true });
        rmSync(unlisted, { recursive: true, force: true });
      }
    });
  });

  describe('redactPaths', () => {
    it('is the results dir plus the colon-separated extra paths, blanks dropped', () => {
      assert.deepEqual(redactPaths({}, '/r'), ['/r']);
      assert.deepEqual(redactPaths({ PUBLIC_API_E2E_REDACT_PATHS: ' /a/x : :/b/y ' }, '/r'), ['/r', '/a/x', '/b/y']);
    });
  });

  describe('testKey', () => {
    const base = { file: '/g/a.ts', path: ['flow', 'step'], name: 't1' };
    it('is stable for the same file, describe path and name', () => {
      assert.equal(testKey(base), testKey({ ...base, status: 'pass', durationMs: 5 }));
    });
    it('differs when the file, the describe path or the name differs', () => {
      const keys = new Set([
        testKey(base), testKey({ ...base, file: '/g/b.ts' }), testKey({ ...base, path: ['flow'] }),
        testKey({ ...base, path: [] }), testKey({ ...base, name: 't2' }),
      ]);
      assert.equal(keys.size, 5);
    });
    it('tolerates a record without a path', () => {
      assert.equal(testKey({ file: '/g/a.ts', name: 't1' }), '/g/a.ts › t1');
    });
  });

  describe('summarize', () => {
    const rec = (name, status, extra = {}) => ({ file: '/g/e2e/a.e2e.ts', path: ['flow'], name, status, ...extra });

    it('counts each status and lists failing and flaky tests by relative file', () => {
      const out = summarize([
        rec('p', 'pass'), rec('f', 'fail', { message: 'boom' }), rec('fl', 'flaky', { message: 'first' }),
        rec('s', 'skip'), rec('t', 'todo'),
      ], '/g');
      assert.deepEqual([out.tests, out.passed, out.failed, out.flaky, out.skipped], [5, 1, 1, 1, 2]);
      assert.deepEqual(out.failures, [{ test: 'e2e/a.e2e.ts › flow › f', message: 'boom' }]);
      assert.deepEqual(out.flakyTests, [{ test: 'e2e/a.e2e.ts › flow › fl', firstFailure: 'first' }]);
    });

    it('maps a top-level hook failure named by absolute path to its relative file', () => {
      const file = '/g/e2e/hook.e2e.ts';
      const out = summarize([{ file, path: [], name: file, status: 'fail', message: 'import boom' }], '/g');
      assert.equal(out.failures[0].test, 'e2e/hook.e2e.ts › e2e/hook.e2e.ts');
      assert.ok(!out.failures[0].test.includes('/g/'));
    });
  });

  describe('junitXml', () => {
    const rec = (file, name, status, extra = {}) => ({ file, path: ['flow'], name, status, durationMs: 1500, ...extra });

    it('writes one testsuite per file with failure, flakyFailure and skipped children', () => {
      const out = junitXml([
        rec('/g/e2e/a.ts', 'ok', 'pass'), rec('/g/e2e/a.ts', 'bad', 'fail', { message: 'm', details: 'stack' }),
        rec('/g/e2e/b.ts', 'wobbly', 'flaky', { message: 'first try' }),
        rec('/g/e2e/b.ts', 'later', 'todo'), rec('/g/e2e/b.ts', 'off', 'skip'),
      ], '/g');
      assert.equal((out.match(/<testsuite /g) ?? []).length, 2);
      assert.match(out, /<testsuite name="e2e\/a.ts" tests="2" failures="1" errors="0" skipped="0" time="3">/);
      assert.match(out, /<testsuite name="e2e\/b.ts" tests="3" failures="0" errors="0" skipped="2"/);
      assert.match(out, /name="wobbly" time="1.5"><flakyFailure message="first try"/);
      assert.match(out, /<failure message="m" type="testCodeFailure">stack<\/failure>/);
      assert.match(out, /<skipped message="todo"\/>/);
      assert.match(out, /<skipped message="skip"\/>/);
      assert.match(out, /<testcase classname="e2e\/a.ts › flow" name="ok" time="1.5"\/>/);
    });

    it('escapes & < > " and \' in attributes and bodies', () => {
      const out = junitXml([rec('/g/a.ts', `n&<>"'`, 'fail', { message: `m&<>"'`, details: `d&<>"'` })], '/g');
      const escaped = '&amp;&lt;&gt;&quot;&apos;';
      assert.ok(out.includes(`name="n${escaped}"`));
      assert.ok(out.includes(`message="m${escaped}"`));
      assert.ok(out.includes(`>d${escaped}</failure>`));
    });

    it('removes characters XML 1.0 forbids (NUL, U+0001, a lone surrogate) and keeps the rest', () => {
      const out = junitXml([rec('/g/a.ts', 'a\u0000b\u0001c\ud800d\te\u00f1\u{1F600}', 'fail', { message: 'x' })], '/g');
      assert.ok(out.includes('name="abcd\te\u00f1\u{1F600}"'));
      // eslint-disable-next-line no-control-regex
      assert.doesNotMatch(out, /[\u0000-\u0008\u000B\u000C\u000E-\u001F\ud800-\udfff]/u);
    });
  });
});

describe('serial pass', () => {
  it('tells *.serial.ts files from the parallel ones', () => {
    assert.equal(isSerialFile('/g/e2e/custom-fields-mandatory.serial.ts'), true);
    assert.equal(isSerialFile('/g/e2e/custom-fields.e2e.ts'), false);
    assert.equal(isSerialFile('/g/e2e/serial.ts.e2e.ts'), false);
    assert.equal(SERIAL_PASS, '-serial');
  });

  it('a failing serial file is retried like any other: failingFiles keeps it and mergeAttempts replaces it', () => {
    const file = '/g/e2e/custom-fields-mandatory.serial.ts';
    const rec = (status, extra = {}) => ({ file, path: ['mandatory'], name: 't', status, durationMs: 0, ...extra });
    assert.deepEqual(failingFiles([rec('fail'), { ...rec('pass'), file: '/g/e2e/a.e2e.ts' }]), [file]);
    const final = mergeAttempts([rec('fail', { message: 'x' })], [rec('pass')], [file]);
    assert.equal(final[0].status, 'flaky');
  });
});
