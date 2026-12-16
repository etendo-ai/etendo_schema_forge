// @covers scripts/cloudfront-security-headers.mjs
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  POLICY_NAME,
  PROTECTED_ENVIRONMENT,
  loadDesiredPolicy,
  planPolicy,
  attachPolicy,
  verifyDistribution,
  verifyEnvironment,
  policyEnvironment,
  applyEnvironment,
  rollbackEnvironment,
  loadPolicyByName,
  assertPathsAllowed,
  DEPLOYED_REPORT_ONLY_POLICY_NAME,
  planReportOnlyUpdate,
  coveredByWildcard,
  validateApprovedOrigins,
  planDeployedReportOnlyUpdate,
  applyDeployedReportOnlyUpdate,
  rollbackDeployedReportOnlyUpdate,
  verifyDeployedReportOnly,
  writableReportOnlyConfig,
} from '../cloudfront-security-headers.mjs';

const desired = loadDesiredPolicy();
const PROTECTED = { GITHUB_ENVIRONMENT: PROTECTED_ENVIRONMENT };
const WRITE_POLICY = /create-response-headers-policy|update-response-headers-policy/;

const distConfig = (ids = {}, extra = {}) => ({
  CallerReference: 'x',
  DefaultCacheBehavior: { TargetOriginId: 's3', ResponseHeadersPolicyId: ids.default ?? '', ...extra.default },
  CacheBehaviors: {
    Quantity: 2,
    Items: [
      { PathPattern: '/etendo/*', TargetOriginId: 'alb', ResponseHeadersPolicyId: ids.a ?? '', ...extra.a },
      { PathPattern: '/mcp', TargetOriginId: 'alb', ResponseHeadersPolicyId: ids.b ?? '', ...extra.b },
    ],
  },
});

const storedPolicy = (config = desired, Id = 'POL1') => ({ Id, ResponseHeadersPolicyConfig: structuredClone(config) });

// In-memory fake of the aws CLI surface the script uses.
function fakeAws({ policies = [], dist = distConfig(), etag = 'E1' } = {}) {
  const state = { policies: [...policies], dist, etag, calls: [] };
  const aws = (args, body) => {
    state.calls.push(args.join(' '));
    const op = args[1];
    if (op === 'list-response-headers-policies') {
      return { ResponseHeadersPolicyList: { Items: state.policies.map((p) => ({ ResponseHeadersPolicy: p })) } };
    }
    if (op === 'create-response-headers-policy') {
      const p = storedPolicy(body, 'POL1');
      state.policies.push(p);
      return { ResponseHeadersPolicy: p, ETag: 'P1' };
    }
    if (op === 'update-response-headers-policy') {
      state.policies[0].ResponseHeadersPolicyConfig = body;
      return { ETag: 'P2' };
    }
    if (op === 'get-response-headers-policy') return { ResponseHeadersPolicy: state.policies[0], ETag: 'P1' };
    if (op === 'get-distribution-config') return { DistributionConfig: structuredClone(state.dist), ETag: state.etag };
    if (op === 'update-distribution') {
      if (args[args.indexOf('--if-match') + 1] !== state.etag) throw new Error('PreconditionFailed');
      state.dist = body;
      state.etag = `E${Number(state.etag.slice(1)) + 1}`;
      return { ETag: state.etag };
    }
    throw new Error(`unexpected ${args.join(' ')}`);
  };
  const count = (re) => state.calls.filter((c) => re.test(c)).length;
  return { aws, state, count };
}

const snapDir = () => mkdtempSync(join(tmpdir(), 'cfsnap-'));
const run = (fake, extra = {}) => applyEnvironment({ aws: fake.aws, distributionId: 'D1', snapshotDir: snapDir(), desired, ...extra });

describe('desired policy', () => {
  it('has the versioned name, keeps the live SAMEORIGIN, forbids CORS and CSP', () => {
    assert.equal(POLICY_NAME, 'etendo-go-security-headers-v1');
    assert.equal(desired.Name, POLICY_NAME);
    assert.equal(desired.CorsConfig, undefined);
    assert.equal(desired.SecurityHeadersConfig.ContentSecurityPolicy, undefined);
    assert.equal(desired.SecurityHeadersConfig.FrameOptions.FrameOption, 'SAMEORIGIN');
    assert.equal(desired.SecurityHeadersConfig.ContentTypeOptions.Override, true);
    assert.equal(desired.SecurityHeadersConfig.StrictTransportSecurity.Preload, true);
    assert.match(JSON.stringify(desired.CustomHeadersConfig ?? {}), /Permissions-Policy/);
  });
});

describe('planPolicy', () => {
  it('creates when absent, noops when equal, updates on drift', () => {
    assert.equal(planPolicy([], desired).action, 'create');
    assert.deepEqual(planPolicy([storedPolicy(desired, 'P')], desired), { action: 'noop', id: 'P' });
    const drift = structuredClone(desired);
    drift.SecurityHeadersConfig.FrameOptions.FrameOption = 'DENY';
    assert.equal(planPolicy([storedPolicy(drift)], desired).action, 'update');
  });
  it('refuses duplicates by name', () => {
    assert.throws(() => planPolicy([storedPolicy(desired, 'P'), storedPolicy(desired, 'Q')], desired), /duplicate/i);
  });
  it('ignores empty defaulted sections CloudFront may return', () => {
    const stored = structuredClone(desired);
    stored.CustomHeadersConfig.Quantity = 1;
    stored.RemoveHeadersConfig = { Quantity: 0 };
    stored.ServerTimingHeadersConfig = { Enabled: false };
    stored.CorsConfig = { Quantity: 0 };
    stored.SecurityHeadersConfig.XSSProtection = undefined;
    assert.equal(planPolicy([storedPolicy(stored)], desired).action, 'noop');
  });
});

describe('policy command (gated)', () => {
  it('refuses outside the protected environment and when the variable is unset', () => {
    for (const env of [{}, { GITHUB_ENVIRONMENT: 'experimental-cloudfront' }]) {
      const f = fakeAws();
      assert.throws(() => policyEnvironment({ aws: f.aws, desired, env }), /production-cloudfront/);
      assert.equal(f.state.calls.length, 0);
    }
  });
  it('creates, then noops, then updates on drift inside the protected environment', () => {
    const f = fakeAws();
    assert.equal(policyEnvironment({ aws: f.aws, desired, env: PROTECTED }).action, 'create');
    assert.equal(policyEnvironment({ aws: f.aws, desired, env: PROTECTED }).action, 'noop');
    assert.equal(f.state.policies.length, 1);
    f.state.policies[0].ResponseHeadersPolicyConfig.SecurityHeadersConfig.FrameOptions.FrameOption = 'DENY';
    assert.equal(policyEnvironment({ aws: f.aws, desired, env: PROTECTED }).action, 'update');
    assert.equal(f.state.policies[0].ResponseHeadersPolicyConfig.SecurityHeadersConfig.FrameOptions.FrameOption, 'SAMEORIGIN');
  });
});

describe('attachPolicy / verifyDistribution', () => {
  it('attaches to default and every cache behavior, no diff when rerun', () => {
    const r = attachPolicy(distConfig(), 'POL1');
    assert.equal(r.changed, true);
    assert.deepEqual(r.attach, ['default', '/etendo/*', '/mcp']);
    assert.deepEqual(verifyDistribution(r.config, 'POL1'), { ok: true, missing: [] });
    assert.equal(attachPolicy(r.config, 'POL1').changed, false);
  });
  it('reports every behavior without the policy', () => {
    const v = verifyDistribution(distConfig({ default: 'POL1', a: 'OTHER' }), 'POL1');
    assert.deepEqual(v, { ok: false, missing: ['/etendo/*', '/mcp'] });
  });
  it('reports a different policy id and does not replace it by default', () => {
    const r = attachPolicy(distConfig({ default: 'POL1', a: 'OTHER' }), 'POL1');
    assert.deepEqual(r.conflicts, [{ label: '/etendo/*', current: 'OTHER' }]);
    assert.equal(r.config.CacheBehaviors.Items[0].ResponseHeadersPolicyId, 'OTHER');
    const forced = attachPolicy(distConfig({ default: 'POL1', a: 'OTHER' }), 'POL1', { replaceExisting: true });
    assert.equal(forced.config.CacheBehaviors.Items[0].ResponseHeadersPolicyId, 'POL1');
  });
  it('reports viewer-response / origin-response edge associations', () => {
    const cfg = distConfig({}, {
      default: { FunctionAssociations: { Quantity: 1, Items: [{ EventType: 'viewer-response', FunctionARN: 'f' }] } },
      a: { FunctionAssociations: { Quantity: 1, Items: [{ EventType: 'viewer-request', FunctionARN: 'f' }] } },
      b: { LambdaFunctionAssociations: { Quantity: 1, Items: [{ EventType: 'origin-response', LambdaFunctionARN: 'l' }] } },
    });
    assert.deepEqual(attachPolicy(cfg, 'POL1').edgeHooks, ['default', '/mcp']);
  });
});

describe('applyEnvironment (attach-only)', () => {
  it('fails when the policy does not exist and never creates it', () => {
    const f = fakeAws();
    assert.throws(() => run(f), /policy.*(not found|missing)/i);
    assert.equal(f.count(WRITE_POLICY), 0);
  });

  it('fails on policy content drift and never updates it', () => {
    const drift = structuredClone(desired);
    drift.SecurityHeadersConfig.FrameOptions.FrameOption = 'DENY';
    const f = fakeAws({ policies: [storedPolicy(drift)] });
    assert.throws(() => run(f), /drift/i);
    assert.equal(f.count(WRITE_POLICY), 0);
    assert.equal(f.count(/update-distribution/), 0);
  });

  it('attaches, snapshots, verifies; rerun changes nothing and never writes the policy', () => {
    const f = fakeAws({ policies: [storedPolicy()] });
    const dir = snapDir();
    const first = run(f, { snapshotDir: dir });
    assert.equal(first.updated, true);
    assert.equal(readdirSync(dir).length, 1);
    const second = run(f);
    assert.equal(second.updated, false);
    assert.equal(f.count(/update-distribution/), 1);
    assert.equal(f.count(WRITE_POLICY), 0);
  });

  it('dry-run never writes and reports the attach plan, also when the policy does not exist yet', () => {
    const f = fakeAws();
    const r = run(f, { dryRun: true });
    assert.equal(r.updated, false);
    assert.equal(r.policy.action, 'missing');
    assert.deepEqual(r.plan.attach, ['default', '/etendo/*', '/mcp']);
    assert.equal(f.count(/create-|update-/), 0);
  });

  it('refuses to replace a different policy id without --replace-existing, reports it in dry-run and the snapshot', () => {
    const f = fakeAws({ policies: [storedPolicy()], dist: distConfig({ a: 'OTHER' }) });
    const dry = run(f, { dryRun: true });
    assert.deepEqual(dry.plan.conflicts, [{ label: '/etendo/*', current: 'OTHER' }]);
    const dir = snapDir();
    assert.throws(() => run(f, { snapshotDir: dir }), /OTHER/);
    assert.equal(f.count(/update-distribution/), 0);
    const snap = JSON.parse(readFileSync(join(dir, readdirSync(dir)[0]), 'utf8'));
    assert.deepEqual(snap.Report.conflicts, [{ label: '/etendo/*', current: 'OTHER' }]);
    assert.equal(run(f, { replaceExisting: true }).updated, true);
  });

  it('reports edge response hooks in the dry-run plan and the snapshot', () => {
    const hooked = distConfig({}, {
      a: { FunctionAssociations: { Quantity: 1, Items: [{ EventType: 'viewer-response', FunctionARN: 'f' }] } },
    });
    const f = fakeAws({ policies: [storedPolicy()], dist: hooked });
    assert.deepEqual(run(f, { dryRun: true }).plan.edgeHooks, ['/etendo/*']);
    const dir = snapDir();
    run(f, { snapshotDir: dir });
    const snap = JSON.parse(readFileSync(join(dir, readdirSync(dir)[0]), 'utf8'));
    assert.deepEqual(snap.Report.edgeHooks, ['/etendo/*']);
  });

  it('fails cleanly on ETag conflict without retrying', () => {
    const f = fakeAws({ policies: [storedPolicy()] });
    const racing = (args, body) => {
      if (args[1] === 'update-distribution') f.state.etag = 'E99';
      return f.aws(args, body);
    };
    assert.throws(() => run(f, { aws: racing }), /PreconditionFailed/);
    assert.equal(f.count(/update-distribution/), 1);
  });

  it('fails when post-update verification finds a behavior without the policy', () => {
    const f = fakeAws({ policies: [storedPolicy()] });
    const lossy = (args, body) => {
      if (args[1] === 'update-distribution') body.CacheBehaviors.Items[1].ResponseHeadersPolicyId = '';
      return f.aws(args, body);
    };
    assert.throws(() => run(f, { aws: lossy }), /\/mcp/);
  });
});

describe('verifyEnvironment (read-only)', () => {
  it('lists missing path patterns and writes nothing', () => {
    const f = fakeAws({ policies: [storedPolicy()], dist: distConfig({ default: 'POL1' }) });
    assert.deepEqual(verifyEnvironment({ aws: f.aws, distributionId: 'D1' }), { ok: false, drift: false, missing: ['/etendo/*', '/mcp'], policyId: 'POL1' });
    assert.equal(f.count(/create-|update-/), 0);
  });
  it('is not ok when the stored policy drifted from the repo JSON', () => {
    const drift = structuredClone(desired);
    drift.SecurityHeadersConfig.FrameOptions.FrameOption = 'DENY';
    const f = fakeAws({ policies: [storedPolicy(drift)], dist: distConfig({ default: 'POL1', a: 'POL1', b: 'POL1' }) });
    const v = verifyEnvironment({ aws: f.aws, distributionId: 'D1' });
    assert.equal(v.ok, false);
    assert.equal(v.drift, true);
  });
  it('is ok when every behavior has the policy and fails when the policy is absent', () => {
    const ok = fakeAws({ policies: [storedPolicy()], dist: distConfig({ default: 'POL1', a: 'POL1', b: 'POL1' }) });
    assert.equal(verifyEnvironment({ aws: ok.aws, distributionId: 'D1' }).ok, true);
    assert.throws(() => verifyEnvironment({ aws: fakeAws().aws, distributionId: 'D1' }), /not found/);
  });
});

describe('rollbackEnvironment', () => {
  const applied = () => {
    const f = fakeAws({ policies: [storedPolicy()] });
    const dir = snapDir();
    run(f, { snapshotDir: dir });
    return { f, snap: join(dir, readdirSync(dir)[0]) };
  };

  it('restores only the policy ids and preserves unrelated drift', () => {
    const { f, snap } = applied();
    f.state.dist.Origins = { Quantity: 1, Items: [{ Id: 'new-origin' }] };
    f.state.dist.CacheBehaviors.Items[0].TargetOriginId = 'changed';
    rollbackEnvironment({ aws: f.aws, distributionId: 'D1', snapshotFile: snap });
    assert.equal(f.state.dist.DefaultCacheBehavior.ResponseHeadersPolicyId, '');
    assert.equal(f.state.dist.CacheBehaviors.Items[0].ResponseHeadersPolicyId, '');
    assert.equal(f.state.dist.CacheBehaviors.Items[1].ResponseHeadersPolicyId, '');
    assert.deepEqual(f.state.dist.Origins.Items, [{ Id: 'new-origin' }]);
    assert.equal(f.state.dist.CacheBehaviors.Items[0].TargetOriginId, 'changed');
  });

  it('rejects a changed behavior set without writing', () => {
    const { f, snap } = applied();
    f.state.dist.CacheBehaviors.Items.push({ PathPattern: '/new', TargetOriginId: 'alb', ResponseHeadersPolicyId: 'POL1' });
    f.state.dist.CacheBehaviors.Quantity = 3;
    const before = f.count(/update-distribution/);
    assert.throws(() => rollbackEnvironment({ aws: f.aws, distributionId: 'D1', snapshotFile: snap }), /behavior/i);
    assert.equal(f.count(/update-distribution/), before);
  });

  it('refuses a snapshot of another distribution', () => {
    const { f, snap } = applied();
    assert.throws(() => rollbackEnvironment({ aws: f.aws, distributionId: 'D2', snapshotFile: snap }), /distribution/i);
  });

  it('takes the single snapshot file from a downloaded artifact directory only', () => {
    const { f, snap } = applied();
    const dir = snapDir();
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'D1-a.json'), readFileSync(snap));
    rollbackEnvironment({ aws: f.aws, distributionId: 'D1', snapshotDir: dir });
    assert.equal(f.state.dist.DefaultCacheBehavior.ResponseHeadersPolicyId, '');
    writeFileSync(join(dir, 'D1-b.json'), readFileSync(snap));
    assert.throws(() => rollbackEnvironment({ aws: f.aws, distributionId: 'D1', snapshotDir: dir }), /exactly one/);
  });
});

const ENV = { CSP_CONNECT_ORIGINS: 'https://glitchtip.example.com' };
const HTML = 'etendo-go-security-headers-enforced-v3';
const ASSETS = 'etendo-go-assets-headers-enforced-v3';

describe('deployed Report-Only plan', () => {
  const fixture = () => ({
    Name: DEPLOYED_REPORT_ONLY_POLICY_NAME,
    SecurityHeadersConfig: { FrameOptions: { FrameOption: 'SAMEORIGIN', Override: true }, ContentSecurityPolicy: {} },
    CustomHeadersConfig: {
      Quantity: 3,
      Items: [
        {
          Header: 'Content-Security-Policy-Report-Only',
          Value: "default-src 'self'; script-src 'self' https://www.googletagmanager.com; img-src 'self' https://track.hubspot.com *.example.test  ; connect-src 'self' https://www.google-analytics.com *.telemetry.example.test; report-to existing; report-uri /collector; ",
          Override: true,
        },
        { Header: 'Reporting-Endpoints', Value: 'existing="https://collector.example.test/embedded"', Override: true },
        { Header: 'X-Existing', Value: 'unchanged', Override: false },
      ],
    },
  });

  it('appends only missing exact origins without mutating the input or changing other headers', () => {
    const live = fixture();
    const baseline = structuredClone(live);
    const result = planReportOnlyUpdate(live);
    const revised = result.reportOnly.CustomHeadersConfig.Items[0].Value;
    assert.deepEqual(live, baseline);
    assert.deepEqual(result.additions['img-src'], ['https://d1uuj3mi6rzwpm.cloudfront.net']);
    assert.ok(result.additions['connect-src'].includes('https://www.googletagmanager.com'));
    assert.ok(result.additions['connect-src'].includes('https://pagead2.googlesyndication.com'));
    assert.equal(result.additions['connect-src'].at(-1), 'blob:');
    assert.doesNotMatch(loadPolicyByName(HTML, ENV).SecurityHeadersConfig.ContentSecurityPolicy.ContentSecurityPolicy, /pagead2/);
    assert.ok(!result.additions['connect-src'].includes('https://www.google-analytics.com'));
    assert.equal(
      revised,
      live.CustomHeadersConfig.Items[0].Value
        .replace("script-src 'self' https://www.googletagmanager.com;", `script-src 'self' https://www.googletagmanager.com ${result.additions['script-src'].join(' ')};`)
        .replace('*.example.test  ;', `*.example.test ${result.additions['img-src'].join(' ')}  ;`)
        .replace('*.telemetry.example.test;', `*.telemetry.example.test ${result.additions['connect-src'].join(' ')};`),
    );
    const unchanged = structuredClone(result.reportOnly);
    unchanged.CustomHeadersConfig.Items[0].Value = live.CustomHeadersConfig.Items[0].Value;
    assert.deepEqual(unchanged, writableReportOnlyConfig(live));
    assert.deepEqual(planReportOnlyUpdate(result.reportOnly).additions, { 'script-src': [], 'img-src': [], 'connect-src': [] });
  });

  const WASM = "'wasm-unsafe-eval'";
  const HUBSPOT_SCRIPTS = ['https://js.hs-scripts.com', 'https://js.hs-analytics.net', 'https://js.hs-banner.com', 'https://js.hscollectedforms.net'];

  it('proposes the HubSpot script origins that GTM loads, and nothing broader', () => {
    const { additions, reportOnly } = planReportOnlyUpdate(fixture());
    assert.deepEqual(additions['script-src'], [...HUBSPOT_SCRIPTS, WASM]);
    const script = reportOnly.CustomHeadersConfig.Items[0].Value.split(';').find((d) => d.trim().startsWith('script-src'));
    assert.doesNotMatch(script, /'unsafe-inline'|'unsafe-eval'|\*|\shttps:(\s|$)/);
    assert.match(script, /\s'wasm-unsafe-eval'(\s|$)/);
  });

  it('skips origins already covered by a deployed host wildcard (same scheme, port, subdomain only)', () => {
    const wild = ['https://*.googletagmanager.com', 'https://*.analytics.google.com'];
    assert.equal(coveredByWildcard('https://www.googletagmanager.com', wild), true);
    assert.equal(coveredByWildcard('https://a.b.googletagmanager.com', wild), true);
    assert.equal(coveredByWildcard('https://analytics.google.com', wild), false);
    assert.equal(coveredByWildcard('https://googletagmanager.com', wild), false);
    assert.equal(coveredByWildcard('https://a.googletagmanager.com:8443', wild), false);
    assert.equal(coveredByWildcard('https://a.googletagmanager.com:443', wild), true);
    assert.equal(coveredByWildcard('https://a.googletagmanager.com', ['https://*.googletagmanager.com:8443']), false);
    assert.equal(coveredByWildcard('https://a.googletagmanager.com', ['*.googletagmanager.com', 'http://*.googletagmanager.com']), false);
    const live = fixture();
    live.CustomHeadersConfig.Items[0].Value = live.CustomHeadersConfig.Items[0].Value
      .replace("connect-src 'self'", "connect-src 'self' https://*.googletagmanager.com https://*.analytics.google.com");
    const { additions } = planReportOnlyUpdate(live);
    assert.ok(!additions['connect-src'].includes('https://www.googletagmanager.com'));
    assert.ok(!additions['connect-src'].includes('https://region1.analytics.google.com'));
    assert.ok(additions['connect-src'].includes('https://analytics.google.com'));
  });

  it('rejects unsafe or non-origin script sources', () => {
    assert.deepEqual(validateApprovedOrigins('script-src', [WASM]), [WASM]);
    for (const bad of ["'unsafe-eval'", "'strict-dynamic'", "'wasm-unsafe-eval' ", 'wasm-unsafe-eval', "'unsafe-inline'", '*', 'https:', 'https://*.hubspot.com', 'http://js.hs-scripts.com', 'https://x.com/path']) {
      assert.throws(() => validateApprovedOrigins('script-src', [bad]), /invalid approved origins for script-src/);
    }
    assert.throws(() => validateApprovedOrigins('script-src', 'https://js.hs-scripts.com'));
    for (const name of ['img-src', 'connect-src']) {
      assert.throws(() => validateApprovedOrigins(name, [WASM]), new RegExp(`invalid approved origins for ${name}`));
    }
    const committed = JSON.parse(readFileSync(new URL('../../infra/cloudfront-response-headers/etendo-go-report-only-additions.json', import.meta.url), 'utf8'));
    assert.deepEqual(validateApprovedOrigins('script-src', committed['script-src']), [...HUBSPOT_SCRIPTS, WASM]);
    assert.deepEqual(validateApprovedOrigins('connect-src', committed['connect-src']), ['https://pagead2.googlesyndication.com', 'blob:']);
  });

  it('approves blob: only in connect-src and only as the exact scheme source', () => {
    assert.deepEqual(validateApprovedOrigins('connect-src', ['blob:']), ['blob:']);
    for (const name of ['script-src', 'img-src']) {
      assert.throws(() => validateApprovedOrigins(name, ['blob:']), new RegExp(`invalid approved origins for ${name}`));
    }
    for (const bad of ['blob', 'blob: ', 'BLOB:', 'blob:https://app.etendo.ai', 'data:', 'filesystem:', 'https:', "'self' blob:"]) {
      assert.throws(() => validateApprovedOrigins('connect-src', [bad]), /invalid approved origins for connect-src/);
    }
    const live = fixture();
    live.CustomHeadersConfig.Items[0].Value = live.CustomHeadersConfig.Items[0].Value.replace("connect-src 'self'", "connect-src 'self' blob:");
    assert.ok(!planReportOnlyUpdate(live).additions['connect-src'].includes('blob:'));
  });

  // Pins the reviewed template on purpose. If this fails after a template refresh, the header budget
  // is exhausted: it is a signal to trim sources, never a reason to raise CUSTOM_HEADER_MAX_LENGTH.
  it('fits the real template plus every approved addition inside the CloudFront header limit', () => {
    const dir = new URL('../../infra/cloudfront-response-headers/', import.meta.url);
    const template = JSON.parse(readFileSync(new URL('etendo-go-report-only-template.json', dir), 'utf8'));
    const collector = `https://browser-intake-datadoghq.eu/api/v2/logs?dd-api-key=${'a'.repeat(32)}&dd-evp-origin=content-security-policy&ddsource=csp-report&ddtags=service%3Aetendo-go-web`;
    const live = fixture();
    live.CustomHeadersConfig.Items[0].Value = template.directives.join('; ').replace('{{REPORT_URI}}', () => collector);
    live.CustomHeadersConfig.Items[1].Value = template.reportingEndpoints.replace('{{REPORT_URI}}', () => collector);
    const result = planReportOnlyUpdate(live);
    assert.ok(result.proposedLength <= 1783, `proposed ${result.proposedLength} bytes`);
    // The template records the deployed header (ETP-6737 refresh): only the pending addition remains.
    assert.deepEqual(result.additions, { 'script-src': [], 'img-src': [], 'connect-src': ['blob:'] });
  });

  it('omits only the AWS empty native CSP object when preparing an update or rollback payload', () => {
    const live = fixture();
    const out = writableReportOnlyConfig(live);
    assert.deepEqual(live.SecurityHeadersConfig.ContentSecurityPolicy, {});
    assert.equal(out.SecurityHeadersConfig.ContentSecurityPolicy, undefined);
    assert.deepEqual(out.SecurityHeadersConfig.FrameOptions, live.SecurityHeadersConfig.FrameOptions);
    assert.deepEqual(out.CustomHeadersConfig, live.CustomHeadersConfig);
    assert.equal(planReportOnlyUpdate(live).reportOnly.SecurityHeadersConfig.ContentSecurityPolicy, undefined);
  });
  it('fails closed when the deployed policy is enforced or no longer has the expected header shape', () => {
    for (const update of [
      (p) => { p.SecurityHeadersConfig.ContentSecurityPolicy = { ContentSecurityPolicy: "default-src 'self'" }; },
      (p) => { p.CustomHeadersConfig.Items.push({ Header: 'content-security-policy', Value: "default-src 'none'" }); },
      (p) => { p.CustomHeadersConfig.Items.push(p.CustomHeadersConfig.Items[0]); },
      (p) => { p.SecurityHeadersConfig.ContentSecurityPolicy = { Override: false }; },
      (p) => { p.CustomHeadersConfig.Items[0].Override = false; },
      (p) => { p.CustomHeadersConfig.Items[1].Value = ''; },
      (p) => { p.CustomHeadersConfig.Items[1].Override = false; },
      (p) => { p.CustomHeadersConfig.Items[0].Value = "default-src 'self'"; },
      (p) => { p.CustomHeadersConfig.Items[0].Value += "connect-src 'none';"; },
      (p) => { p.CustomHeadersConfig.Items[0].Value = p.CustomHeadersConfig.Items[0].Value.replace("img-src 'self' https://track.hubspot.com *.example.test", "img-src 'none'"); },
    ]) {
      const policy = fixture();
      update(policy);
      assert.throws(() => planReportOnlyUpdate(policy));
    }
  });

  it('fails before producing an over-limit custom header value', () => {
    const policy = fixture();
    policy.CustomHeadersConfig.Items[0].Value += `font-src https://${'a'.repeat(1700)}.example.test;`;
    assert.throws(() => planReportOnlyUpdate(policy), /CloudFront custom header limit/);
  });

  it('enforces the UTF-8 byte quota even when the header has fewer characters', () => {
    const policy = fixture();
    policy.CustomHeadersConfig.Items[0].Value += `font-src https://${'é'.repeat(950)}.example.test;`;
    assert.ok(policy.CustomHeadersConfig.Items[0].Value.length < 1783);
    assert.throws(() => planReportOnlyUpdate(policy), /1783 bytes/);
  });

  const template = JSON.parse(readFileSync(new URL(
    '../../infra/cloudfront-response-headers/etendo-go-report-only-template.json', import.meta.url,
  ), 'utf8'));
  const fakeCollector = `${template.collectorOrigin}${template.collectorPath}?token=fixture-policy-secret`;
  function deployedFixture() {
    const config = fixture();
    config.CustomHeadersConfig.Items[0].Value = template.directives.join('; ').replace('{{REPORT_URI}}', fakeCollector);
    config.CustomHeadersConfig.Items[1].Value = template.reportingEndpoints.replace('{{REPORT_URI}}', fakeCollector);
    return config;
  }

  function setup(t, config = deployedFixture()) {
    const policyId = 'TESTPOLICY';
    const distributionId = 'PROD1';
    const distribution = {
      Id: distributionId, Aliases: { Items: ['app.etendo.software', 'app.etendo.ai'] },
      DefaultCacheBehavior: { ResponseHeadersPolicyId: policyId },
    };
    const state = {
      config: structuredClone(config), revision: 'revision-1', calls: [], writes: 0,
      attachments: [distribution, {
        Id: 'EXPERIMENTAL1', Aliases: { Items: ['go.experimental.etendo.cloud'] },
        DefaultCacheBehavior: { ResponseHeadersPolicyId: policyId },
      }],
    };
    const aws = ([, op, ...args], body) => {
      state.calls.push(op);
      const id = args[args.indexOf('--id') + 1];
      if (op === 'get-distribution') {
        assert.equal(id, distributionId);
        return { Distribution: { Id: distributionId, DistributionConfig: structuredClone(distribution) } };
      }
      if (op === 'get-response-headers-policy') {
        assert.equal(id, policyId);
        if (state.failReadAfterWrite && state.writes) throw new Error('fixture-policy-secret');
        return { ETag: state.revision, ResponseHeadersPolicy: storedPolicy(state.config, policyId) };
      }
      if (op === 'list-distributions') return {
        DistributionList: { Items: structuredClone(state.attachments), IsTruncated: state.truncated },
      };
      if (op === 'update-response-headers-policy') {
        assert.equal(id, policyId);
        assert.equal(args[args.indexOf('--if-match') + 1], state.revision);
        if (state.failWrite) throw new Error('fixture-policy-secret');
        state.writes += 1;
        state.config = structuredClone(body);
        state.revision = `revision-${state.writes + 1}`;
        return {
          ETag: state.revision,
          ...(state.fullAcknowledgment ? { ResponseHeadersPolicy: storedPolicy(state.config, policyId) } : {}),
        };
      }
      throw new Error(`unexpected ${op}`);
    };
    const dir = snapDir();
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const receiptPath = join(dir, 'receipt.json');
    const options = { aws, distributionId, approveSharedScope: true, env: PROTECTED, receiptPath };
    return {
      state, options, plan: () => planDeployedReportOnlyUpdate(options),
      apply: (expectedPlan) => applyDeployedReportOnlyUpdate({ ...options, expectedPlan }),
      rollback: () => rollbackDeployedReportOnlyUpdate(options),
      receipt: () => JSON.parse(readFileSync(receiptPath, 'utf8')),
    };
  }

  it('binds the read-only plan to the exact AWS policy revision and shared attachment scope', (t) => {
    const { state, plan } = setup(t);
    const result = plan();
    assert.deepEqual(state.calls, ['get-distribution', 'get-response-headers-policy', 'list-distributions']);
    assert.equal(result.policy, DEPLOYED_REPORT_ONLY_POLICY_NAME);
    assert.ok(result.proposedLength > result.previousLength);
    assert.deepEqual(result.attachments, [
      { aliases: ['app.etendo.ai', 'app.etendo.software'], behavior: 'default' },
      { aliases: ['go.experimental.etendo.cloud'], behavior: 'default' },
    ]);
    assert.doesNotMatch(JSON.stringify(result), /TESTPOLICY|PROD1|EXPERIMENTAL1|revision-1|collector\.example\.test/);
    state.revision = 'changed';
    assert.notEqual(plan().planFingerprint, result.planFingerprint);
  });

  it('pins the full deployed header, accepted collector and report-to linkage', (t) => {
    for (const mutate of [
      (items) => { items[0].Value = items[0].Value.replace("script-src 'self'", "script-src 'none'"); },
      (items) => { items[0].Value = items[0].Value.replace("frame-ancestors 'self'", "frame-ancestors 'none'"); },
      (items) => { items[0].Value = items[0].Value.replace('report-to csp-datadog', 'report-to alternative'); },
      (items) => { items[0].Value = items[0].Value.replace('img-src ', 'img-src https://unapproved.example.test '); },
      (items) => { items[0].Value = items[0].Value.replace(template.collectorPath, '/different'); },
      (items) => { items[0].Value = items[0].Value.replace(template.collectorOrigin, 'https://unapproved.example.test'); },
      (items) => { items[1].Value = items[1].Value.replace('fixture-policy-secret', 'unlinked-placeholder'); },
    ]) {
      const { state, plan } = setup(t);
      mutate(state.config.CustomHeadersConfig.Items);
      assert.throws(plan, (error) => !/fixture-policy-secret|unlinked-placeholder/.test(error.message));
      assert.equal(state.writes, 0);
    }
  });

  it('fails closed on extra aliases, cache behaviors, distributions or incomplete inventory', (t) => {
    for (const mutate of [
      ({ attachments }) => attachments[1].Aliases.Items.push('unexpected.example.test'),
      ({ attachments }) => Object.assign(attachments[1], {
        CacheBehaviors: { Items: [{ PathPattern: '/extra/*', ResponseHeadersPolicyId: 'TESTPOLICY' }] },
      }),
      ({ attachments }) => attachments.push({ ...attachments[1], Id: 'ANOTHER' }),
      (state) => { state.truncated = true; },
    ]) {
      const { state, plan } = setup(t);
      mutate(state);
      assert.throws(plan, /attachments differ|complete.*inventory/);
      assert.equal(state.writes, 0);
    }
  });

  it('requires reviewed production scope, the exact plan and an unused receipt path before writing', (t) => {
    const { state, plan, apply, options } = setup(t);
    const { planFingerprint } = plan();
    assert.throws(() => applyDeployedReportOnlyUpdate({ ...options, expectedPlan: planFingerprint, env: {} }), /production-cloudfront/);
    assert.throws(() => applyDeployedReportOnlyUpdate({ ...options, expectedPlan: planFingerprint, approveSharedScope: false }), /shared.*scope/);
    assert.throws(() => apply('f'.repeat(64)), /plan has changed/);
    writeFileSync(options.receiptPath, 'preexisting');
    assert.throws(() => apply(planFingerprint), /EEXIST/);
    assert.equal(readFileSync(options.receiptPath, 'utf8'), 'preexisting');
    assert.equal(state.writes, 0);
  });

  it('applies once, confirms AWS, then rolls back only the recorded suffix additions', (t) => {
    const { state, plan, apply, rollback, receipt } = setup(t);
    const prior = writableReportOnlyConfig(state.config);
    const outcome = apply(plan().planFingerprint);
    assert.equal(outcome.updated, true);
    assert.equal(outcome.awsReadBackConfirmed, true);
    const confirmed = receipt();
    assert.equal(confirmed.status, 'applied');
    assert.deepEqual(confirmed.additions, { 'script-src': [], 'img-src': [], 'connect-src': ['blob:'] });
    assert.match(confirmed.afterRevisionFingerprint, /^[a-f0-9]{64}$/);
    assert.deepEqual(plan().additions, { 'script-src': [], 'img-src': [], 'connect-src': [] });
    assert.doesNotMatch(JSON.stringify(confirmed), /TESTPOLICY|PROD1|EXPERIMENTAL1|revision-[12]|collector\.example\.test/);
    assert.equal(rollback().rolledBack, true);
    assert.deepEqual(state.config, prior);
    assert.throws(rollback, /current policy identity and revision/);
    assert.equal(state.writes, 2);
  });

  it('treats an approved converged plan as a no-op without creating a receipt', (t) => {
    const { state, plan, apply, receipt } = setup(t, planReportOnlyUpdate(deployedFixture()).reportOnly);
    assert.equal(apply(plan().planFingerprint).updated, false);
    assert.equal(state.writes, 0);
    assert.throws(receipt, /ENOENT/);
  });

  it('rejects missing, tampered and stale rollback receipts without AWS mutations', (t) => {
    const { state, options, plan, apply, rollback, receipt } = setup(t);
    assert.throws(rollback, /applied Report-Only receipt/);
    apply(plan().planFingerprint);
    const confirmed = receipt();
    confirmed.additions['img-src'] = ['https://not-approved.example.test'];
    writeFileSync(options.receiptPath, JSON.stringify(confirmed));
    assert.throws(rollback, /invalid/);
    confirmed.additions['img-src'] = [];
    confirmed.additions['script-src'] = ["'unsafe-eval'"];
    writeFileSync(options.receiptPath, JSON.stringify(confirmed));
    assert.throws(rollback, /invalid/);
    confirmed.additions['script-src'] = [...HUBSPOT_SCRIPTS, WASM];
    writeFileSync(options.receiptPath, JSON.stringify(confirmed));
    assert.throws(rollback, /reconstruct|differs from both reviewed templates/);
    assert.equal(state.writes, 1);
  });

  it('rejects ambiguous or unsupported CLI options before any AWS call', () => {
    const script = fileURLToPath(new URL('../cloudfront-security-headers.mjs', import.meta.url));
    for (const [args, message] of [
      [['--dry-run=true'], /Unknown option.*dry-run/],
      [['--distribution', 'PROD2'], /options must not be repeated/],
      [['--approve-shared-scope=false'], /does not take an argument/],
    ]) {
      const result = spawnSync(process.execPath, [
        script, 'apply-report-only', '--distribution', 'PROD1', ...args,
      ], { encoding: 'utf8' });
      assert.equal(result.status, 1);
      assert.match(result.stderr, message);
    }
  });

  it('redacts AWS errors, does not retry and rejects rollback of an uncertain mutation', (t) => {
    const { state, plan, apply, rollback, receipt } = setup(t);
    state.failWrite = true;
    assert.throws(() => apply(plan().planFingerprint), (error) =>
      /CloudFront update-response-headers-policy failed/.test(error.message) && !/fixture-policy-secret/.test(error.message));
    assert.equal(receipt().status, 'pending');
    assert.throws(rollback, /invalid or its apply was not confirmed/);
    assert.equal(state.calls.filter((op) => op === 'update-response-headers-policy').length, 1);
  });

  it('keeps a verified AWS update receipt when the immediate follow-up read fails', (t) => {
    const { state, plan, apply, rollback, receipt } = setup(t);
    state.fullAcknowledgment = true;
    state.failReadAfterWrite = true;
    const outcome = apply(plan().planFingerprint);
    assert.equal(outcome.updated, true);
    assert.equal(outcome.awsReadBackConfirmed, false);
    assert.match(outcome.warning, /acknowledged the exact write/);
    assert.doesNotMatch(outcome.warning, /fixture-policy-secret/);
    assert.equal(receipt().status, 'applied');
    state.failReadAfterWrite = false;
    assert.equal(rollback().rolledBack, true);
  });

  it('does not create a rollback-eligible receipt when readback is unavailable and the response lacks a confirmed config', (t) => {
    const { state, plan, apply, receipt } = setup(t);
    state.failReadAfterWrite = true;
    assert.throws(() => apply(plan().planFingerprint), /get-response-headers-policy failed/);
    assert.equal(receipt().status, 'pending');
  });

  it('checks all public aliases against the exact AWS policy and validates CDN rollback parity', async (t) => {
    const { state, options, plan, apply, rollback } = setup(t);
    const seen = [];
    const fetchFn = async (url, init) => {
      seen.push(new URL(url).hostname);
      assert.equal(init.method, 'HEAD');
      assert.equal(init.redirect, 'error');
      return { status: 200, headers: new Headers(state.config.CustomHeadersConfig.Items.map((entry) => [entry.Header, entry.Value])) };
    };
    const prior = await verifyDeployedReportOnly({ ...options, fetchFn });
    assert.equal(prior.parity, true);
    assert.equal(prior.ok, false);
    assert.deepEqual(seen, ['app.etendo.ai', 'app.etendo.software', 'go.experimental.etendo.cloud']);
    apply(plan().planFingerprint);
    assert.equal((await verifyDeployedReportOnly({ ...options, fetchFn })).ok, true);
    await assert.rejects(verifyDeployedReportOnly({ ...options, fetchFn, rollbackReceiptPath: options.receiptPath }), /restored AWS policy/);
    rollback();
    assert.equal((await verifyDeployedReportOnly({ ...options, fetchFn, rollbackReceiptPath: options.receiptPath })).ok, true);
    const bad = async () => ({
      status: 200, headers: new Headers({
        'content-security-policy': 'report-uri /fixture-policy-secret',
        'content-security-policy-report-only': 'report-uri /another-private-collector',
      }),
    });
    const mismatch = await verifyDeployedReportOnly({ ...options, fetchFn: bad });
    assert.equal(mismatch.parity, false);
    assert.ok(mismatch.results.every(({ failures }) => failures.length === 3));
    assert.doesNotMatch(JSON.stringify(mismatch), /fixture-policy-secret|private-collector|collector\.example\.test/);
  });
});

describe('v3 candidate CLI guard', () => {
  const script = fileURLToPath(new URL('../cloudfront-security-headers.mjs', import.meta.url));
  it('requires an explicit value when --policy is supplied', () => {
    const result = spawnSync(process.execPath, [script, 'policy', '--policy', '--dry-run'], { encoding: 'utf8' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /--policy requires a valid policy name/);
  });
  for (const name of [HTML, ASSETS]) {
    it(`refuses ${name} writes before contacting AWS`, () => {
      for (const args of [['policy'], ['apply', '--distribution', 'D1', '--paths', '/assets/*']]) {
        const result = spawnSync(process.execPath, [script, ...args, '--policy', name], { encoding: 'utf8' });
        assert.equal(result.status, 1);
        assert.match(result.stderr, /writes are disabled pending reconciliation/);
      }
    });
  }
});

describe('production write entry points', () => {
  it('refuses direct policy writes and attachment, including callers outside the CLI', () => {
    const fake = fakeAws();
    for (const name of [HTML, ASSETS]) {
      const candidate = loadPolicyByName(name, ENV);
      assert.throws(() => policyEnvironment({ aws: fake.aws, desired: candidate, env: PROTECTED }), /writes are disabled/);
      assert.throws(() => applyEnvironment({
        aws: fake.aws, desired: candidate, distributionId: 'D1', paths: ['default'],
      }), /writes are disabled/);
    }
    assert.deepEqual(fake.state.calls, []);
  });
});

describe('v3 policies scoped by path', () => {
  it('requires an explicit paths list for every policy except v1', () => {
    assert.doesNotThrow(() => assertPathsAllowed(desired, undefined));
    for (const name of [HTML, ASSETS]) {
      for (const paths of [undefined, []]) {
        assert.throws(() => assertPathsAllowed(loadPolicyByName(name, ENV), paths), /requires an explicit --paths/);
      }
    }
    assert.doesNotThrow(() => assertPathsAllowed(loadPolicyByName(HTML, ENV), ['default']));
  });
  it('refuses the assets policy on the default (HTML) behavior', () => {
    const assets = loadPolicyByName(ASSETS, ENV);
    assert.throws(() => assertPathsAllowed(assets, ['/assets/*', 'default']), /default \(HTML\) behavior/);
    assert.doesNotThrow(() => assertPathsAllowed(assets, ['/assets/*']));
  });
  it('applyEnvironment with the assets policy and empty paths or on default writes nothing', () => {
    const calls = [];
    const aws = (args) => { calls.push(args[1]); throw new Error('unexpected aws call'); };
    for (const paths of [undefined, ['default']]) {
      assert.throws(() => applyEnvironment({
        aws, distributionId: 'D', snapshotDir: mkdtempSync(join(tmpdir(), 's-')),
        desired: loadPolicyByName(ASSETS, ENV), paths, dryRun: true,
      }), /--paths|default \(HTML\)/);
    }
    assert.deepEqual(calls, []);
  });
  it('verifyEnvironment refuses a v3 policy without paths', () => {
    assert.throws(() => verifyEnvironment({ aws: () => { throw new Error('x'); }, distributionId: 'D', desired: loadPolicyByName(HTML, ENV) }), /requires an explicit --paths/);
  });
});

describe('attaching by path pattern', () => {
  const config = {
    DefaultCacheBehavior: { TargetOriginId: 's3' },
    CacheBehaviors: { Quantity: 2, Items: [{ PathPattern: '/assets/*' }, { PathPattern: '/etendo/*' }] },
  };
  it('attaches only the listed behaviors and verifies only those', () => {
    const r = attachPolicy(config, 'A', { paths: ['/assets/*'] });
    assert.deepEqual(r.attach, ['/assets/*']);
    assert.equal(r.config.DefaultCacheBehavior.ResponseHeadersPolicyId, undefined);
    assert.equal(verifyDistribution(r.config, 'A', { paths: ['/assets/*'] }).ok, true);
    assert.equal(verifyDistribution(r.config, 'A').ok, false);
  });
  it('rejects a path that is not a behavior of the distribution', () => {
    assert.throws(() => attachPolicy(config, 'A', { paths: ['/nope/*'] }), /\/nope\/\*/);
  });
});


describe('applyEnvironment with paths', () => {
  it('applyEnvironment refuses an unknown path before any update-distribution', () => {
    const calls = [];
    const aws = (args) => {
      calls.push(args[1]);
      if (args[1] === 'list-response-headers-policies') {
        return { ResponseHeadersPolicyList: { Items: [{ ResponseHeadersPolicy: { Id: 'P', ResponseHeadersPolicyConfig: loadPolicyByName(ASSETS, ENV) } }] } };
      }
      if (args[1] === 'get-distribution-config') {
        return { ETag: 'E', DistributionConfig: { DefaultCacheBehavior: {}, CacheBehaviors: { Quantity: 0 } } };
      }
      throw new Error('unexpected');
    };
    assert.throws(() => applyEnvironment({
      aws, distributionId: 'D', snapshotDir: mkdtempSync(join(tmpdir(), 's-')),
      desired: loadPolicyByName(ASSETS, ENV), paths: ['/assets/*'], dryRun: true,
    }), /\/assets\/\*/);
    assert.ok(!calls.includes('update-distribution'));
  });
});


describe('rollback after two applies with different policies on disjoint behaviors', () => {
  const simulated = (name) => ({ ...loadPolicyByName(name, ENV), Name: `test-${name}` });
  const dist = () => ({
    DefaultCacheBehavior: { TargetOriginId: 's3', ResponseHeadersPolicyId: 'V1' },
    CacheBehaviors: { Quantity: 1, Items: [{ PathPattern: '/assets/*', ResponseHeadersPolicyId: 'V1' }] },
  });
  const policies = () => [
    { Id: 'HTML2', ResponseHeadersPolicyConfig: simulated(HTML) },
    { Id: 'ASSETS2', ResponseHeadersPolicyConfig: simulated(ASSETS) },
  ];
  function setup() {
    const state = { dist: dist(), etag: 'E1', policies: policies() };
    const aws = (args, body) => {
      const op = args[1];
      if (op === 'list-response-headers-policies') {
        return { ResponseHeadersPolicyList: { Items: state.policies.map((p) => ({ ResponseHeadersPolicy: p })) } };
      }
      if (op === 'get-distribution-config') return { DistributionConfig: structuredClone(state.dist), ETag: state.etag };
      if (op === 'update-distribution') { state.dist = body; state.etag += '1'; return {}; }
      throw new Error(`unexpected ${op}`);
    };
    const apply = (desired, paths) => applyEnvironment({
      aws, distributionId: 'D', snapshotDir: mkdtempSync(join(tmpdir(), 'snap-')), desired, paths, replaceExisting: true,
    }).snapshotFile;
    const ids = () => [state.dist.DefaultCacheBehavior.ResponseHeadersPolicyId, state.dist.CacheBehaviors.Items[0].ResponseHeadersPolicyId];
    return { aws, apply, ids };
  }
  const twoApplies = () => {
    const t = setup();
    const snapA = t.apply(simulated(ASSETS), ['/assets/*']);
    const snapB = t.apply(simulated(HTML), ['default']);
    assert.deepEqual(t.ids(), ['HTML2', 'ASSETS2']);
    return { ...t, snapA, snapB };
  };
  it('oldest snapshot alone restores every behavior to its prior id', () => {
    const t = twoApplies();
    rollbackEnvironment({ aws: t.aws, distributionId: 'D', snapshotFile: t.snapA });
    assert.deepEqual(t.ids(), ['V1', 'V1']);
  });
  it('newest first, then oldest, also ends on the prior ids', () => {
    const t = twoApplies();
    rollbackEnvironment({ aws: t.aws, distributionId: 'D', snapshotFile: t.snapB });
    assert.deepEqual(t.ids(), ['V1', 'ASSETS2']);
    rollbackEnvironment({ aws: t.aws, distributionId: 'D', snapshotFile: t.snapA });
    assert.deepEqual(t.ids(), ['V1', 'V1']);
  });
  it('oldest first, then newest, leaves /assets/* on the assets policy (wrong order)', () => {
    const t = twoApplies();
    rollbackEnvironment({ aws: t.aws, distributionId: 'D', snapshotFile: t.snapA });
    rollbackEnvironment({ aws: t.aws, distributionId: 'D', snapshotFile: t.snapB });
    assert.deepEqual(t.ids(), ['V1', 'ASSETS2']);
  });
});
