#!/usr/bin/env node
// Idempotent CloudFront Response Headers Policy automation (ETP-4573, ADR-0002).
//
// A Response Headers Policy is account-global: changing its contents changes every
// distribution that uses it at once. So the lifecycle is split in two:
//   policy   creates/updates the policy named by --policy (default etendo-go-security-headers-v1) from
//            infra/cloudfront-response-headers/<name>.json. Refuses to run unless
//            GITHUB_ENVIRONMENT=production-cloudfront (reviewed environment).
//   apply    attach-only, per distribution: sets the policy id on the default behavior
//            and EVERY cache behavior (get-distribution-config -> ETag ->
//            update-distribution --if-match). Never writes the policy; fails on drift.
//   verify   read-only; exits non-zero listing behaviors without the policy.
//   plan-report-only compares approved sources to the deployed ETP-6444 policy without writing.
//   rollback restores only ResponseHeadersPolicyId per behavior from a snapshot.
//
// Usage:
//   node scripts/cloudfront-security-headers.mjs plan-report-only --distribution <id>
//   node scripts/cloudfront-security-headers.mjs verify-report-only --distribution <id> [--rollback-receipt <file>]
//   node scripts/cloudfront-security-headers.mjs apply-report-only --distribution <id> --expected-plan <sha256> --receipt <new-file> --approve-shared-scope
//   node scripts/cloudfront-security-headers.mjs rollback-report-only --distribution <id> --receipt <file> --approve-shared-scope
//   node scripts/cloudfront-security-headers.mjs policy   [--policy name] [--dry-run]
//   node scripts/cloudfront-security-headers.mjs apply    --distribution <id> [--policy name] [--paths default,/assets/*] [--snapshot-dir dir] [--dry-run] [--replace-existing]
//   node scripts/cloudfront-security-headers.mjs verify   --distribution <id> [--policy name] [--paths a,b]
//   node scripts/cloudfront-security-headers.mjs rollback --distribution <id> (--snapshot <file> | --snapshot-dir <dir>)
//
// --policy picks another policy file (default v1); --paths limits apply/verify to those behaviors
// ('default' or path patterns). It is mandatory for every policy except v1, and the assets policy
// refuses 'default'. The v3 policies are enforcement candidates. An ETag conflict fails the
// run (re-run to re-read); it is never retried blindly.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

export const POLICY_NAME = 'etendo-go-security-headers-v1';
export const DEPLOYED_REPORT_ONLY_POLICY_NAME = 'etendo-go-security-headers-v2';
export const HTML_POLICY_NAME = 'etendo-go-security-headers-enforced-v3';
export const ASSETS_POLICY_NAME = 'etendo-go-assets-headers-enforced-v3';
export const PROTECTED_ENVIRONMENT = 'production-cloudfront';
const POLICY_FILE = join(
  dirname(fileURLToPath(import.meta.url)),
  '..', 'infra', 'cloudfront-response-headers', `${POLICY_NAME}.json`,
);
const UPDATE_DISTRIBUTION = 'update-distribution';
const PLACEHOLDER_ID = '<policy-id-after-policy-step>';
const EDGE_RESPONSE_EVENTS = new Set(['viewer-response', 'origin-response']);

// One place for the service name and the operations used, so call sites stay readable.
const cf = (aws, op, args = [], body) => aws(['cloudfront', op, ...args], body);
const listPolicies = (aws) =>
  (cf(aws, 'list-response-headers-policies', ['--type', 'custom']).ResponseHeadersPolicyList?.Items ?? [])
    .map((i) => i.ResponseHeadersPolicy);
const IF_MATCH = '--if-match';
const getDistributionConfig = (aws, id) => cf(aws, 'get-distribution-config', ['--id', id]);
const updateDistribution = (aws, id, etag, config) =>
  cf(aws, UPDATE_DISTRIBUTION, ['--id', id, IF_MATCH, etag], config);

const POLICY_DIR = dirname(POLICY_FILE);
const BASELINE_FILE = join(POLICY_DIR, 'csp-report-only.json');
const loadCspBaseline = () => JSON.parse(readFileSync(BASELINE_FILE, 'utf8'));
const loadReportOnlyAdditions = () => JSON.parse(readFileSync(join(POLICY_DIR, 'etendo-go-report-only-additions.json'), 'utf8'));
const loadReportOnlyTemplate = () => JSON.parse(readFileSync(join(POLICY_DIR, 'etendo-go-report-only-template.json'), 'utf8'));
const REPORT_URI_TEMPLATE = '{{REPORT_URI}}';
const REPORT_ONLY_HOST = 'app.etendo.ai';
const REPORT_ONLY_HEADER = 'content-security-policy-report-only';
const SOURCE_DIRECTIVES = ['script-src', 'img-src', 'connect-src'];
const FINGERPRINT = /^[a-f0-9]{64}$/;
const CUSTOM_HEADER_MAX_LENGTH = 1783;
const POLICY_NAME_RE = /^[a-z0-9][a-z0-9-]*$/;
const CSP_TEMPLATE = '{{CSP}}';
const REPORTING_TEMPLATE = '{{CSP_REPORTING_ENDPOINTS}}';
const HTTPS_ORIGIN = /^https:\/\/[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?(:\d{1,5})?$/;

export function connectOrigins(env = process.env) {
  const origins = (env.CSP_CONNECT_ORIGINS ?? '').split(/[\s,]+/).filter(Boolean);
  const bad = origins.find((o) => !HTTPS_ORIGIN.test(o));
  if (origins.length === 0 || bad) {
    throw new Error(`CSP_CONNECT_ORIGINS must list https origins${bad ? ` (invalid origin: ${bad})` : ''}`);
  }
  return origins;
}

export function loadDesiredPolicy(file = POLICY_FILE, env = process.env) {
  const policy = JSON.parse(readFileSync(file, 'utf8'));
  const csp = policy.SecurityHeadersConfig?.ContentSecurityPolicy;
  if (csp?.ContentSecurityPolicy === CSP_TEMPLATE) {
    const baseline = loadCspBaseline();
    const extraOrigins = connectOrigins(env);
    const directives = baseline.directives.map((directive) => directive.startsWith('connect-src ')
      ? [directive, ...extraOrigins].join(' ')
      : directive);
    directives.push('upgrade-insecure-requests', `report-uri ${baseline.reportPath}`, `report-to ${baseline.reportingGroup}`);
    csp.ContentSecurityPolicy = directives.join('; ');
    const reporting = policy.CustomHeadersConfig?.Items.find(({ Value }) => Value === REPORTING_TEMPLATE);
    if (reporting) reporting.Value = `${baseline.reportingGroup}="${baseline.reportPath}"`;
  }
  return policy;
}

export function loadPolicyByName(name, env = process.env) {
  if (!POLICY_NAME_RE.test(name)) throw new Error(`invalid policy name: ${name}`);
  return loadDesiredPolicy(join(POLICY_DIR, `${name}.json`), env);
}

// The read API can return an empty optional CSP object; the write API requires both fields.
export function writableReportOnlyConfig(policy) {
  const result = structuredClone(policy);
  const nativeCsp = result.SecurityHeadersConfig?.ContentSecurityPolicy;
  if (nativeCsp && Object.keys(nativeCsp).length === 0) delete result.SecurityHeadersConfig.ContentSecurityPolicy;
  return result;
}

// Propose additions to the existing ETP-6444 header while retaining its reporting pipeline.
export function planReportOnlyUpdate(policy) {
  if (policy.Name !== DEPLOYED_REPORT_ONLY_POLICY_NAME) throw new Error('unexpected Report-Only policy name');
  const reportOnly = writableReportOnlyConfig(policy);
  const first = getReportOnlyHeader(reportOnly);
  const directives = first.Value.split(';');
  const additions = {};
  for (const name of SOURCE_DIRECTIVES) {
    const { directive, index } = findSourceDirective(directives, name);
    const [, ...current] = directive.trim().split(/\s+/);
    additions[name] = approvedSources(name).filter((origin) => !current.includes(origin) && !coveredByWildcard(origin, current));
    const trailing = directive.match(/\s*$/)[0];
    if (additions[name].length > 0) directives[index] = `${directive.trimEnd()} ${additions[name].join(' ')}${trailing}`;
  }
  const previousLength = Buffer.byteLength(first.Value);
  first.Value = directives.join(';');
  const proposedLength = Buffer.byteLength(first.Value);
  if (proposedLength > CUSTOM_HEADER_MAX_LENGTH) {
    throw new Error(`proposed Report-Only value exceeds the CloudFront custom header limit of ${CUSTOM_HEADER_MAX_LENGTH} bytes`);
  }
  return { reportOnly, additions, previousLength, proposedLength };
}

function reviewReportOnlyTemplate(policy) {
  const current = getReportOnlyHeader(policy).Value;
  const template = loadReportOnlyTemplate();
  const uri = current.split(';').map((value) => value.trim()).find((value) => value.startsWith('report-uri '))?.slice('report-uri '.length);
  const collector = parseApprovedCollector(uri, template);
  const existingReporting = requireReportOnlyHeader(policy.CustomHeadersConfig.Items, 'reporting-endpoints').Value;
  if (existingReporting !== template.reportingEndpoints.replace(REPORT_URI_TEMPLATE, () => collector)) {
    throw new Error('the deployed Reporting-Endpoints header does not match the Report-Only collector');
  }
  const before = template.directives.join('; ').replace(REPORT_URI_TEMPLATE, () => collector);
  const baseline = writableReportOnlyConfig(policy);
  getReportOnlyHeader(baseline).Value = before;
  const candidate = planReportOnlyUpdate(baseline);
  const after = getReportOnlyHeader(candidate.reportOnly).Value;
  if (current === before) return candidate;
  if (current === after) return planReportOnlyUpdate(policy);
  throw new Error('the deployed Report-Only policy differs from both reviewed templates');
}

function parseApprovedCollector(uri, template) {
  let collector;
  try {
    collector = new URL(uri);
  } catch {
    throw new Error('the deployed Report-Only report-uri is invalid');
  }
  if (collector.origin !== template.collectorOrigin || collector.pathname !== template.collectorPath ||
      collector.username || collector.password || collector.hash || !collector.search || /[\s"<>]/.test(uri)) {
    throw new Error('the deployed Report-Only report-uri does not use the approved collector');
  }
  return uri;
}

function getReportOnlyHeader(policy) {
  const headers = policy.CustomHeadersConfig?.Items ?? [];
  const native = policy.SecurityHeadersConfig?.ContentSecurityPolicy;
  if ((native !== undefined && (!native || typeof native !== 'object' || Array.isArray(native) || Object.keys(native).length > 0)) ||
      headers.some(({ Header }) => Header.toLowerCase() === 'content-security-policy')) {
    throw new Error('the deployed policy contains enforced CSP');
  }
  const first = requireReportOnlyHeader(headers, REPORT_ONLY_HEADER);
  requireReportOnlyHeader(headers, 'reporting-endpoints');
  if (!first.Value.split(';').some((directive) => /^\s*report-(?:to|uri)\s+\S/i.test(directive))) {
    throw new Error('the deployed Report-Only policy must have an existing report collector');
  }
  return first;
}

function requireReportOnlyHeader(headers, name) {
  const [entry, ...duplicates] = headers.filter(({ Header }) => Header.toLowerCase() === name);
  if (duplicates.length > 0 || typeof entry?.Value !== 'string' || !entry.Value.trim() || entry.Override !== true) {
    throw new Error(`the deployed policy must have exactly one non-empty overriding ${name} header`);
  }
  return entry;
}

function findSourceDirective(directives, name) {
  const matches = directives
    .map((directive, index) => ({ directive, index }))
    .filter(({ directive }) => directive.trim().split(/\s+/, 1)[0].toLowerCase() === name);
  if (matches.length !== 1) throw new Error(`expected exactly one deployed ${name} directive`);
  const [match] = matches;
  const [, ...current] = match.directive.trim().split(/\s+/);
  if (current.length === 0 || current.includes("'none'")) {
    throw new Error(`unexpected empty or disabled deployed ${name} directive`);
  }
  return match;
}

// A deployed `https://*.example.com` source already allows `https://a.example.com`, so appending it
// only spends header budget (CUSTOM_HEADER_MAX_LENGTH). CSP3 host matching: same scheme, a
// subdomain at any depth, never the apex, and a port the wildcard accepts (none = the default port).
export function coveredByWildcard(origin, currentSources) {
  const target = parseHttpsSource(origin);
  if (!target || target.host.startsWith('*.')) return false;
  return currentSources.some((source) => {
    const wildcard = parseHttpsSource(source);
    return wildcard?.host.startsWith('*.') && wildcard.port === target.port &&
      target.host.endsWith(wildcard.host.slice(1));
  });
}

function parseHttpsSource(source) {
  const match = /^https:\/\/((?:\*\.)?[A-Za-z0-9.-]+)(?::(\d{1,5}))?$/.exec(source);
  if (!match) return null;
  return { host: match[1].toLowerCase(), port: match[2] && match[2] !== '443' ? match[2] : '443' };
}

// The only non-origin sources approvable, each in one directive and matched exactly:
// - script-src `'wasm-unsafe-eval'`: WebAssembly compilation only (etendo-ai/etendo-ai#291).
// - connect-src `blob:`: the SPA reading back blob: URLs it created itself, e.g. the PDF preview
//   (ETP-6737). A blob: URL can only be minted by a document of the same origin.
// `'unsafe-eval'` and `'unsafe-inline'` are never approvable.
const APPROVED_KEYWORDS = {
  'script-src': new Set(["'wasm-unsafe-eval'"]),
  'connect-src': new Set(['blob:']),
};

// Pure validator: an approved source is a plain https origin (or one of the exact keywords above,
// only in its directive), so `'unsafe-inline'`, `'unsafe-eval'`, `*`, `https:`, `data:`, wildcard
// hosts and non-https schemes can never reach the header.
export function validateApprovedOrigins(name, additional) {
  const approved = (source) => typeof source === 'string'
    && (HTTPS_ORIGIN.test(source) || APPROVED_KEYWORDS[name]?.has(source) === true);
  if (!Array.isArray(additional) || !additional.every(approved)) {
    throw new Error(`invalid approved origins for ${name}`);
  }
  return additional;
}

function approvedSources(name) {
  const { directives } = loadCspBaseline();
  const edge = loadReportOnlyAdditions();
  const baseline = directives.find((value) => value.startsWith(`${name} `));
  const common = baseline ? baseline.split(' ').filter((value) => HTTPS_ORIGIN.test(value)) : [];
  const additional = validateApprovedOrigins(name, edge[name] ?? []);
  return [...new Set([...common, ...additional])];
}

const fingerprint = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

function sortedConfig(value) {
  if (Array.isArray(value)) return value.map(sortedConfig);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, sortedConfig(value[key])]));
  }
  return value;
}

const policyFingerprint = (config) => fingerprint(sortedConfig(writableReportOnlyConfig(config)));
const hasAdditions = (additions) => SOURCE_DIRECTIVES.some((name) => additions[name].length > 0);

// AWS error output can include the unredacted configuration in validation failures.
function reportOnlyAws(aws, operation, args, body) {
  try {
    return cf(aws, operation, args, body);
  } catch {
    throw new Error(`CloudFront ${operation} failed. Check role, attachment and current revision before retrying.`);
  }
}

function reportOnlyAttachments(aws, policyId, productionId) {
  const { DistributionList: list } = reportOnlyAws(aws, 'list-distributions', []);
  if (!Array.isArray(list?.Items) || list.IsTruncated || list.NextMarker) {
    throw new Error('could not read the complete CloudFront attachment inventory');
  }
  const attached = list.Items.flatMap((distribution) => {
    const aliases = [...(distribution.Aliases?.Items ?? [])].sort();
    return behaviors(distribution)
      .filter(({ behavior }) => behavior?.ResponseHeadersPolicyId === policyId)
      .map(({ label }) => ({ id: distribution.Id, aliases, behavior: label }));
  }).sort((a, b) => a.aliases.join(',').localeCompare(b.aliases.join(',')) || a.behavior.localeCompare(b.behavior));
  const attachments = attached.map(({ aliases, behavior }) => ({ aliases, behavior }));
  const approved = loadReportOnlyAdditions().attachments;
  const production = attached.find(({ aliases }) => aliases.includes(REPORT_ONLY_HOST));
  if (JSON.stringify(attachments) !== JSON.stringify(approved) || production?.id !== productionId ||
      attached.some(({ id }) => typeof id !== 'string' || !id) || new Set(attached.map(({ id }) => id)).size !== approved.length) {
    throw new Error('the deployed Report-Only policy attachments differ from the approved production and experimental scope');
  }
  return { attachments, attachmentFingerprint: fingerprint(attached) };
}

function readReportOnlyPolicy(aws, distributionId) {
  if (!/^[A-Z0-9]+$/.test(distributionId ?? '')) throw new Error('a production distribution ID is required');
  const { Distribution: distribution } = reportOnlyAws(aws, 'get-distribution', ['--id', distributionId]);
  const distributionConfig = distribution?.DistributionConfig;
  const id = distributionConfig?.DefaultCacheBehavior?.ResponseHeadersPolicyId;
  if (distribution?.Id !== distributionId || !distributionConfig?.Aliases?.Items?.includes(REPORT_ONLY_HOST) || !id) {
    throw new Error('the specified distribution must serve app.etendo.ai with a default response headers policy');
  }
  const { ResponseHeadersPolicy: policy, ETag: revision } = reportOnlyAws(aws, 'get-response-headers-policy', ['--id', id]);
  const config = policy?.ResponseHeadersPolicyConfig;
  if (policy?.Id !== id || config?.Name !== DEPLOYED_REPORT_ONLY_POLICY_NAME || typeof revision !== 'string' || !revision) {
    throw new Error('the app.etendo.ai default behavior must use the deployed ETP-6444 policy');
  }
  const plan = reviewReportOnlyTemplate(config);
  return {
    id, revision, config, plan, identityFingerprint: fingerprint([distributionId, id, config.Name]),
    ...reportOnlyAttachments(aws, id, distributionId),
  };
}

function planFromState(state) {
  const { reportOnly, additions, previousLength, proposedLength } = state.plan;
  const beforeFingerprint = policyFingerprint(state.config);
  const afterFingerprint = policyFingerprint(reportOnly);
  const planFingerprint = fingerprint([state.identityFingerprint, state.attachmentFingerprint, state.revision, beforeFingerprint, afterFingerprint, additions]);
  return {
    reportOnly, beforeFingerprint, afterFingerprint,
    summary: { policy: DEPLOYED_REPORT_ONLY_POLICY_NAME, planFingerprint, attachments: state.attachments, additions, previousLength, proposedLength },
  };
}

export function planDeployedReportOnlyUpdate({ aws, distributionId }) {
  return planFromState(readReportOnlyPolicy(aws, distributionId)).summary;
}

function requireReportOnlyWriteEnvironment(env, approveSharedScope) {
  if (env.GITHUB_ENVIRONMENT !== PROTECTED_ENVIRONMENT) {
    throw new Error(`Report-Only writes require the ${PROTECTED_ENVIRONMENT} environment`);
  }
  if (approveSharedScope !== true) throw new Error('explicit approval of the shared production and experimental scope is required');
}

function writeAndConfirmReportOnly({ aws, distributionId, state, config, expectedFingerprint, onAcknowledged }) {
  const result = reportOnlyAws(aws, 'update-response-headers-policy', ['--id', state.id, IF_MATCH, state.revision], config);
  const updated = result.ResponseHeadersPolicy;
  const revision = result.ETag;
  const matchingResponse = updated?.Id === state.id && updated.ResponseHeadersPolicyConfig &&
    typeof revision === 'string' && revision && revision !== state.revision &&
    policyFingerprint(updated.ResponseHeadersPolicyConfig) === expectedFingerprint;
  if (matchingResponse) onAcknowledged?.(revision);
  try {
    const confirmed = readReportOnlyPolicy(aws, distributionId);
    if (confirmed.identityFingerprint !== state.identityFingerprint || confirmed.revision !== revision ||
        confirmed.attachmentFingerprint !== state.attachmentFingerprint || confirmed.revision === state.revision ||
        policyFingerprint(confirmed.config) !== expectedFingerprint) {
      throw new Error('CloudFront Report-Only write could not be confirmed against its exact revision and policy');
    }
    if (!matchingResponse) onAcknowledged?.(confirmed.revision);
    return { awsReadBackConfirmed: true };
  } catch (error) {
    if (!matchingResponse) throw error;
    return {
      awsReadBackConfirmed: false,
      warning: 'CloudFront acknowledged the exact write. Verify the current policy, attachment scope and public headers before continuing.',
    };
  }
}

export function applyDeployedReportOnlyUpdate({
  aws, distributionId, expectedPlan, receiptPath, approveSharedScope, env = process.env,
}) {
  requireReportOnlyWriteEnvironment(env, approveSharedScope);
  if (!FINGERPRINT.test(expectedPlan ?? '') || !receiptPath) throw new Error('an expected plan fingerprint and a new receipt path are required');
  const state = readReportOnlyPolicy(aws, distributionId);
  const { reportOnly, beforeFingerprint, afterFingerprint, summary } = planFromState(state);
  if (expectedPlan !== summary.planFingerprint) throw new Error('the Report-Only plan has changed; review a fresh plan before applying');
  if (!hasAdditions(summary.additions)) return { updated: false, ...summary };

  const receipt = {
    version: 1, status: 'pending', identityFingerprint: state.identityFingerprint, attachmentFingerprint: state.attachmentFingerprint,
    beforeFingerprint, afterFingerprint, planFingerprint: summary.planFingerprint, additions: summary.additions,
  };
  // Reserve the published path before the write and preflight atomic receipt replacement.
  const receiptDir = mkdtempSync(join(dirname(resolve(receiptPath)), '.report-only-receipt-'));
  const completePath = join(receiptDir, 'completed.json');
  try {
    writeFileSync(receiptPath, JSON.stringify(receipt), { flag: 'wx', mode: 0o600 });
    writeFileSync(completePath, '', { flag: 'wx', mode: 0o600 });
    const outcome = writeAndConfirmReportOnly({
      aws, distributionId, state, config: reportOnly, expectedFingerprint: afterFingerprint,
      onAcknowledged: (revision) => {
        receipt.status = 'applied';
        receipt.afterRevisionFingerprint = fingerprint(revision);
        writeFileSync(completePath, JSON.stringify(receipt), { mode: 0o600 });
        renameSync(completePath, receiptPath);
      },
    });
    return { updated: true, ...summary, ...outcome };
  } finally {
    rmSync(receiptDir, { recursive: true, force: true });
  }
}

function readAppliedReceipt(receiptPath) {
  let receipt;
  try {
    receipt = JSON.parse(readFileSync(receiptPath, 'utf8'));
  } catch {
    throw new Error('a readable applied Report-Only receipt is required');
  }
  if (receipt?.version !== 1 || receipt.status !== 'applied' ||
      !['identityFingerprint', 'attachmentFingerprint', 'beforeFingerprint', 'afterFingerprint', 'planFingerprint', 'afterRevisionFingerprint']
        .every((field) => typeof receipt[field] === 'string' && FINGERPRINT.test(receipt[field])) ||
      !SOURCE_DIRECTIVES.every((name) => {
        const added = receipt.additions?.[name];
        const approved = approvedSources(name);
        return Array.isArray(added) && added.every((origin) => approved.includes(origin)) && new Set(added).size === added.length;
      }) || !hasAdditions(receipt.additions)) {
    throw new Error('the Report-Only receipt is invalid or its apply was not confirmed');
  }
  return receipt;
}

export function rollbackDeployedReportOnlyUpdate({ aws, distributionId, receiptPath, approveSharedScope, env = process.env }) {
  requireReportOnlyWriteEnvironment(env, approveSharedScope);
  const receipt = readAppliedReceipt(receiptPath);
  const state = readReportOnlyPolicy(aws, distributionId);
  if (receipt.identityFingerprint !== state.identityFingerprint || receipt.attachmentFingerprint !== state.attachmentFingerprint ||
      receipt.afterRevisionFingerprint !== fingerprint(state.revision) ||
      receipt.afterFingerprint !== policyFingerprint(state.config)) {
    throw new Error('the Report-Only receipt does not match the current policy identity and revision');
  }
  const restored = writableReportOnlyConfig(state.config);
  const header = getReportOnlyHeader(restored);
  const directives = header.Value.split(';');
  for (const name of SOURCE_DIRECTIVES) {
    const sources = receipt.additions[name];
    if (sources.length === 0) continue;
    const { directive, index } = findSourceDirective(directives, name);
    const suffix = ` ${sources.join(' ')}`;
    const trimmed = directive.trimEnd();
    if (!trimmed.endsWith(suffix)) throw new Error('the Report-Only receipt does not match an appended source suffix');
    directives[index] = trimmed.slice(0, -suffix.length) + directive.slice(trimmed.length);
  }
  header.Value = directives.join(';');
  reviewReportOnlyTemplate(restored);
  if (policyFingerprint(restored) !== receipt.beforeFingerprint) {
    throw new Error('the Report-Only receipt does not reconstruct the verified prior policy');
  }
  const outcome = writeAndConfirmReportOnly({ aws, distributionId, state, config: restored, expectedFingerprint: receipt.beforeFingerprint });
  return { rolledBack: true, policy: DEPLOYED_REPORT_ONLY_POLICY_NAME, removed: receipt.additions, ...outcome };
}

export async function verifyDeployedReportOnly({ aws, distributionId, fetchFn = fetch, rollbackReceiptPath }) {
  const state = readReportOnlyPolicy(aws, distributionId);
  const { summary, beforeFingerprint } = planFromState(state);
  if (rollbackReceiptPath) {
    const receipt = readAppliedReceipt(rollbackReceiptPath);
    if (receipt.identityFingerprint !== state.identityFingerprint || receipt.attachmentFingerprint !== state.attachmentFingerprint ||
        receipt.beforeFingerprint !== beforeFingerprint) {
      throw new Error('the Report-Only receipt does not match the restored AWS policy');
    }
  }
  const expected = getReportOnlyHeader(state.config).Value;
  const expectedCollector = requireReportOnlyHeader(state.config.CustomHeadersConfig.Items, 'reporting-endpoints').Value;
  const results = await Promise.all(state.attachments.flatMap(({ aliases }) => aliases).map(async (host) => {
    const failures = [];
    try {
      const response = await fetchFn(`https://${host}/`, {
        method: 'HEAD', redirect: 'error', signal: AbortSignal.timeout(15_000),
      });
      if (response.status !== 200) failures.push('the document did not return HTTP 200');
      if (response.headers.get(REPORT_ONLY_HEADER) !== expected) failures.push('the served Report-Only header differs from CloudFront');
      if (response.headers.has('content-security-policy')) failures.push('the document serves enforced CSP');
      if (response.headers.get('reporting-endpoints') !== expectedCollector) {
        failures.push('the served reporting configuration differs from CloudFront');
      }
    } catch {
      failures.push('could not read the document headers');
    }
    return { host, ok: failures.length === 0, failures };
  }));
  const parity = results.every(({ ok }) => ok);
  const converged = !hasAdditions(summary.additions);
  return {
    policy: DEPLOYED_REPORT_ONLY_POLICY_NAME, ok: parity && (Boolean(rollbackReceiptPath) || converged), parity, converged, results,
    pendingAdditions: summary.additions, headerLength: Buffer.byteLength(expected),
  };
}

// Sorted keys; drops undefined/null and empty or defaulted sections (e.g. `{ Quantity: 0 }`,
// `{ Enabled: false }`) that CloudFront returns, so an unchanged policy never looks drifted.
const isEmpty = (v) =>
  v === undefined || v === null || v === false ||
  (Array.isArray(v) && v.length === 0) ||
  (typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === 0);
const canonical = (v) => {
  if (Array.isArray(v)) return v.map(canonical);
  if (v && typeof v === 'object') {
    const out = {};
    for (const k of Object.keys(v).sort()) {
      const c = canonical(v[k]);
      if (!isEmpty(c) && !(c && typeof c === 'object' && Object.keys(c).every((x) => x === 'Quantity') && c.Quantity === 0)) {
        out[k] = c;
      }
    }
    return out;
  }
  return v;
};
const sameConfig = (a, b) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));

export function planPolicy(existing, desired) {
  const matches = existing.filter((p) => p.ResponseHeadersPolicyConfig?.Name === desired.Name);
  if (matches.length > 1) throw new Error(`duplicate policies named ${desired.Name}: ${matches.map((m) => m.Id).join(', ')}`);
  if (matches.length === 0) return { action: 'create' };
  const [m] = matches;
  return sameConfig(m.ResponseHeadersPolicyConfig, desired)
    ? { action: 'noop', id: m.Id }
    : { action: 'update', id: m.Id };
}

function assertCandidateWriteAllowed(name, dryRun) {
  if (!dryRun && [HTML_POLICY_NAME, ASSETS_POLICY_NAME].includes(name)) {
    throw new Error('v3 CSP writes are disabled pending reconciliation with the deployed Report-Only policy (docs/ops/cloudfront-security-headers.md)');
  }
}

export function policyEnvironment({ aws, desired = loadDesiredPolicy(), dryRun = false, env = process.env }) {
  if (env.GITHUB_ENVIRONMENT !== PROTECTED_ENVIRONMENT) {
    throw new Error(`policy changes are account-global and only run in the ${PROTECTED_ENVIRONMENT} environment`);
  }
  assertCandidateWriteAllowed(desired.Name, dryRun);
  const plan = planPolicy(listPolicies(aws), desired);
  if (plan.action === 'noop' || dryRun) return plan;
  if (plan.action === 'create') {
    return { action: 'create', id: cf(aws, 'create-response-headers-policy', [], desired).ResponseHeadersPolicy.Id };
  }
  const { ETag } = cf(aws, 'get-response-headers-policy', ['--id', plan.id]);
  cf(aws, 'update-response-headers-policy', ['--id', plan.id, IF_MATCH, ETag], desired);
  return plan;
}

// Fails closed: any policy other than v1 is scoped, so an empty selection can never attach a
// document policy to asset behaviors (or the reverse). The assets policy never goes on `default`
// (the HTML document behavior).
export function assertPathsAllowed(desired, paths) {
  if (desired.Name === POLICY_NAME) return;
  if (!paths?.length) throw new Error(`${desired.Name} requires an explicit --paths (v1 is the only policy that defaults to every behavior)`);
  if (desired.Name === ASSETS_POLICY_NAME && paths.includes('default')) {
    throw new Error(`${desired.Name} must not be attached to the default (HTML) behavior`);
  }
}

const behaviors = (config) => [
  { label: 'default', behavior: config.DefaultCacheBehavior },
  ...(config.CacheBehaviors?.Items ?? []).map((b) => ({ label: b.PathPattern, behavior: b })),
];

const hasEdgeResponseHook = (b) =>
  [...(b.FunctionAssociations?.Items ?? []), ...(b.LambdaFunctionAssociations?.Items ?? [])]
    .some((a) => EDGE_RESPONSE_EVENTS.has(a.EventType));

// `paths` limits the operation to those behaviors ('default' or a path pattern); unknown ones throw.
const selectBehaviors = (config, paths) => {
  const all = behaviors(config);
  if (!paths?.length) return all;
  const unknown = paths.filter((p) => !all.some(({ label }) => label === p));
  if (unknown.length > 0) throw new Error(`not behaviors of this distribution: ${unknown.join(', ')}`);
  return all.filter(({ label }) => paths.includes(label));
};

export function attachPolicy(config, policyId, { replaceExisting = false, paths } = {}) {
  const next = structuredClone(config);
  const attach = [];
  const conflicts = [];
  const edgeHooks = [];
  for (const { label, behavior } of selectBehaviors(next, paths)) {
    const current = behavior.ResponseHeadersPolicyId;
    if (hasEdgeResponseHook(behavior)) edgeHooks.push(label);
    if (current === policyId) continue;
    if (current && !replaceExisting) {
      conflicts.push({ label, current });
      continue;
    }
    behavior.ResponseHeadersPolicyId = policyId;
    attach.push(label);
  }
  return { config: next, changed: attach.length > 0, attach, conflicts, edgeHooks };
}

export function verifyDistribution(config, policyId, { paths } = {}) {
  const missing = selectBehaviors(config, paths)
    .filter(({ behavior }) => behavior.ResponseHeadersPolicyId !== policyId)
    .map(({ label }) => label);
  return { ok: missing.length === 0, missing };
}

function findPolicy(aws, desired) {
  const existing = listPolicies(aws);
  const plan = planPolicy(existing, desired);
  return { plan, found: plan.action !== 'create' };
}

export function verifyEnvironment({ aws, distributionId, desired = loadDesiredPolicy(), paths }) {
  assertPathsAllowed(desired, paths);
  const { plan, found } = findPolicy(aws, desired);
  if (!found) throw new Error(`policy ${desired.Name} not found`);
  const v = verifyDistribution(getDistributionConfig(aws, distributionId).DistributionConfig, plan.id, { paths });
  const drift = plan.action === 'update';
  return { ...v, ok: v.ok && !drift, drift, policyId: plan.id };
}

const stamp = () => new Date().toISOString().replace(/[:.]/g, '-');

export function applyEnvironment({
  aws, distributionId, snapshotDir, desired = loadDesiredPolicy(), dryRun = false, replaceExisting = false, paths,
}) {
  assertCandidateWriteAllowed(desired.Name, dryRun);
  assertPathsAllowed(desired, paths);
  const { plan: found, found: exists } = findPolicy(aws, desired);
  if (!exists && !dryRun) throw new Error(`policy ${desired.Name} not found: run the policy step first`);
  if (found.action === 'update') {
    throw new Error(`policy ${desired.Name} drift: stored content differs from the repo JSON; run the policy step first`);
  }
  const policy = exists ? { action: 'noop', id: found.id } : { action: 'missing' };

  const got = getDistributionConfig(aws, distributionId);
  const { config, changed, attach, conflicts, edgeHooks } =
    attachPolicy(got.DistributionConfig, policy.id ?? PLACEHOLDER_ID, { replaceExisting, paths });
  const report = { attach, conflicts, edgeHooks };

  mkdirSync(snapshotDir, { recursive: true });
  const snapshotFile = join(snapshotDir, `${distributionId}-${stamp()}.json`);
  writeFileSync(snapshotFile, JSON.stringify({
    DistributionId: distributionId, ETag: got.ETag, Report: report, DistributionConfig: got.DistributionConfig,
  }, null, 2));

  const result = { policy, plan: report, updated: false, snapshotFile };
  if (dryRun || !changed && conflicts.length === 0) return result;
  if (conflicts.length > 0) {
    throw new Error(`behaviors already use another policy (pass --replace-existing): ${conflicts.map((c) => `${c.label}=${c.current}`).join(', ')}`);
  }

  updateDistribution(aws, distributionId, got.ETag, config);
  const check = verifyDistribution(getDistributionConfig(aws, distributionId).DistributionConfig, policy.id, { paths });
  if (!check.ok) throw new Error(`policy missing on behaviors: ${check.missing.join(', ')}`);
  return { ...result, updated: true };
}

function resolveSnapshot({ snapshotFile, snapshotDir, distributionId }) {
  if (snapshotFile) return snapshotFile;
  const files = existsSync(snapshotDir ?? '')
    ? readdirSync(snapshotDir).filter((f) => f.startsWith(`${distributionId}-`) && f.endsWith('.json'))
    : [];
  if (files.length !== 1) throw new Error(`expected exactly one snapshot for ${distributionId} in ${snapshotDir}, found ${files.length}`);
  return join(snapshotDir, files[0]);
}

// Restores only ResponseHeadersPolicyId per behavior; anything else changed since the snapshot stays.
export function rollbackEnvironment({ aws, distributionId, snapshotFile, snapshotDir }) {
  const snap = JSON.parse(readFileSync(resolveSnapshot({ snapshotFile, snapshotDir, distributionId }), 'utf8'));
  if (snap.DistributionId !== distributionId) {
    throw new Error(`snapshot is for distribution ${snap.DistributionId}, not ${distributionId}`);
  }
  const cur = getDistributionConfig(aws, distributionId);
  const saved = new Map(behaviors(snap.DistributionConfig).map(({ label, behavior }) => [label, behavior]));
  const live = behaviors(cur.DistributionConfig);
  const same = saved.size === live.length && live.every(({ label }) => saved.has(label));
  if (!same) {
    throw new Error(`behavior set changed since the snapshot (snapshot: ${[...saved.keys()].join(', ')}; now: ${live.map((l) => l.label).join(', ')})`);
  }
  let changed = false;
  for (const { label, behavior } of live) {
    const before = saved.get(label).ResponseHeadersPolicyId;
    if (behavior.ResponseHeadersPolicyId === before) continue;
    if (before === undefined) delete behavior.ResponseHeadersPolicyId;
    else behavior.ResponseHeadersPolicyId = before;
    changed = true;
  }
  if (changed) updateDistribution(aws, distributionId, cur.ETag, cur.DistributionConfig);
  return { restored: changed };
}

// Real AWS CLI runner. `body` is passed through a temp file (file://).
const BODY_FLAG = {
  'create-response-headers-policy': '--response-headers-policy-config',
  'update-response-headers-policy': '--response-headers-policy-config',
  [UPDATE_DISTRIBUTION]: '--distribution-config',
};
export function cliAws(args, body) {
  const dir = mkdtempSync(join(tmpdir(), 'cf-'));
  try {
    const full = [...args];
    if (body !== undefined) {
      const f = join(dir, 'body.json');
      writeFileSync(f, JSON.stringify(body), { mode: 0o600 });
      full.push(BODY_FLAG[args[1]], `file://${f}`);
    }
    const out = execFileSync('aws', [...full, '--output', 'json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    return out.trim() ? JSON.parse(out) : {};
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const USAGE = 'usage: cloudfront-security-headers.mjs policy|apply|verify|rollback|plan-report-only|apply-report-only|verify-report-only|rollback-report-only [--distribution <id>] [--policy name] [--paths a,b] [--snapshot-dir d] [--snapshot f] [--dry-run] [--replace-existing]';

const loadSelected = (name) => (name ? loadPolicyByName(name) : loadDesiredPolicy());

const REPORT_ONLY_OPTIONS = {
  'plan-report-only': {},
  'verify-report-only': { 'rollback-receipt': { type: 'string' } },
  'apply-report-only': { 'expected-plan': { type: 'string' }, receipt: { type: 'string' }, 'approve-shared-scope': { type: 'boolean' } },
  'rollback-report-only': { receipt: { type: 'string' }, 'approve-shared-scope': { type: 'boolean' } },
};

async function runReportOnly(cmd, args) {
  const { values, tokens } = parseArgs({
    args, tokens: true, options: { distribution: { type: 'string' }, ...REPORT_ONLY_OPTIONS[cmd] },
  });
  if (new Set(tokens.map(({ name }) => name)).size !== tokens.length) throw new Error('report-only options must not be repeated');
  const options = { aws: cliAws, distributionId: values.distribution };
  if (cmd === 'plan-report-only') return planDeployedReportOnlyUpdate(options);
  if (cmd === 'verify-report-only') {
    const result = await verifyDeployedReportOnly({ ...options, rollbackReceiptPath: values['rollback-receipt'] });
    if (!result.ok) process.exitCode = 1;
    return result;
  }
  const receiptPath = values.receipt;
  if (!receiptPath) throw new Error('--receipt requires a file path');
  const writes = { ...options, receiptPath, approveSharedScope: values['approve-shared-scope'] };
  return cmd === 'apply-report-only'
    ? applyDeployedReportOnlyUpdate({ ...writes, expectedPlan: values['expected-plan'] })
    : rollbackDeployedReportOnlyUpdate(writes);
}

async function main(argv) {
  const [cmd, ...rest] = argv;
  if (Object.hasOwn(REPORT_ONLY_OPTIONS, cmd)) {
    console.log(JSON.stringify(await runReportOnly(cmd, rest)));
    return;
  }
  const opt = (n) => { const i = rest.indexOf(`--${n}`); return i < 0 ? undefined : rest[i + 1]; };
  const distributionId = opt('distribution');
  const dryRun = rest.includes('--dry-run');
  const paths = opt('paths')?.split(',').filter(Boolean);
  if (!['policy', 'apply', 'verify', 'rollback'].includes(cmd) || (cmd !== 'policy' && !distributionId)) {
    console.error(USAGE);
    process.exit(2);
  }
  // Loaded only for the commands that use it, after validation (a v3 policy needs CSP_CONNECT_ORIGINS).
  const policyName = opt('policy');
  if (rest.includes('--policy') && (!policyName || !POLICY_NAME_RE.test(policyName))) {
    throw new Error('--policy requires a valid policy name');
  }
  if (['policy', 'apply'].includes(cmd)) assertCandidateWriteAllowed(policyName, dryRun);
  const desired = cmd === 'rollback' ? undefined : loadSelected(policyName);
  if (cmd === 'policy') {
    console.log(JSON.stringify(policyEnvironment({ aws: cliAws, desired, dryRun })));
  } else if (cmd === 'apply') {
    const snapshotDir = resolve(opt('snapshot-dir') ?? 'cf-snapshots');
    console.log(JSON.stringify(applyEnvironment({ aws: cliAws, distributionId, snapshotDir, desired, paths, dryRun, replaceExisting: rest.includes('--replace-existing') })));
  } else if (cmd === 'verify') {
    const v = verifyEnvironment({ aws: cliAws, distributionId, desired, paths });
    console.log(JSON.stringify(v));
    if (!v.ok) process.exit(1);
  } else {
    const file = opt('snapshot');
    const dir = opt('snapshot-dir');
    if (!file && !dir) { console.error('--snapshot or --snapshot-dir required'); process.exit(2); }
    console.log(JSON.stringify(rollbackEnvironment({
      aws: cliAws, distributionId, snapshotFile: file && resolve(file), snapshotDir: dir && resolve(dir),
    })));
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => { console.error(error.message); process.exitCode = 1; });
}
