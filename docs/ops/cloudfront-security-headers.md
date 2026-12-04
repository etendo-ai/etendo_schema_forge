# CloudFront security headers (ETP-4573)

Policy `etendo-go-security-headers-v1` is versioned in
`infra/cloudfront-response-headers/etendo-go-security-headers-v1.json` and applied by
`scripts/cloudfront-security-headers.mjs` through `.github/workflows/cloudfront-security-headers.yml`
(ADR-0002 D1/D4 in `com.etendoerp.go`).

The historical v1 template remains the default for the generic policy workflow. Use `plan-report-only`
to review additions to the [ETP-6444 production policy](#production-report-only-etp-6444).

Headers: HSTS `max-age=31536000; includeSubDomains; preload`, `X-Content-Type-Options: nosniff`,
`X-Frame-Options: SAMEORIGIN` (v3 uses `DENY`), `Referrer-Policy: strict-origin-when-cross-origin`,
`Permissions-Policy: camera=(), geolocation=(), microphone=()`. The v1 template configures neither CORS nor CSP.

## Why the policy step is separate

A Response Headers Policy is **account-global**: changing its contents changes every distribution that
uses it at once. If the three distributions share an AWS account (not yet confirmed), editing the policy
from "experimental" would change production immediately. So:

- `policy` creates/updates the policy. It **always runs under the `production-cloudfront` GitHub
  Environment (required reviewers), whatever environment is selected**, and the script refuses to run
  unless `GITHUB_ENVIRONMENT=production-cloudfront` (fails closed when unset).
- `apply` is attach-only per distribution. It never creates or updates the policy, and fails if the
  policy is missing or its stored content differs from the JSON ("drift"): run `policy` first.
- The enforcement candidates use new AWS policy names and require a separate attachment per environment.

## One-time repository setup

Create these GitHub Environments (Settings → Environments); this is not done by the PR:

| Environment | Reviewers | Used by |
|---|---|---|
| `production-cloudfront` | required | `policy`; production `apply` (non dry-run) and `rollback` |
| `production-cloudfront-readonly` | none | production `verify`, `verify-live`, `plan-report-only`, and `apply` dry-run |
| `staging-cloudfront`, `experimental-cloudfront` | none | their `apply`, `verify`, `rollback` |

Variables read: `CF_DISTRIBUTION_PRODUCTION|STAGING|EXPERIMENTAL`, `AWS_REGION`, and
`FRONT_RELEASE_ROLE_ARN` (or the static AWS keys), as in `deploy-staging.yml`. The job fails if a
distribution variable is empty.

## Procedure

Use this procedure only for a distribution explicitly approved for the historical v1 template. Before its first `apply`, read the live headers and confirm they match the JSON:
`curl -sI https://<host>/ | grep -i -E 'permissions-policy|x-frame-options|strict-transport|referrer-policy|x-content-type'`.
In particular the live `Permissions-Policy` value was never recorded; if it differs, ship the live value
or flag it as a new header. Also check that ETP-4572 is done (ticket dependency).

1. `policy` with `dry_run: true`, then `dry_run: false` (reviewed): creates the policy, or updates it only
   if it differs. Re-running on a matching policy is a no-op.
2. `verify` per environment — read-only; exits non-zero and lists the path patterns lacking the policy.
3. `apply` with `dry_run: true` — prints the attach plan, behaviors that already use another policy id
   (`conflicts`) and behaviors with viewer-response/origin-response Function or Lambda@Edge
   (`edgeHooks`). Writes nothing.
4. `apply` with `dry_run: false` — attaches the policy to the default and **every** cache behavior and
   re-reads to verify each one. A behavior with a different policy id blocks the run unless
   `replace_existing` is set. Re-running on a converged distribution calls no `update-distribution`.

An ETag conflict (concurrent change) fails the run: re-run it; nothing is retried blindly.

## Snapshot and rollback

Every `apply` writes the pre-change `DistributionConfig`, ETag and report to
`cf-snapshots/<id>-<ts>.json`, uploaded as artifact `cf-snapshot-<env>-<run_id>` (90 days).
**The run id is the number in the apply run's URL** (`.../actions/runs/<run_id>`).

Rollback: run the workflow with `action: rollback`, the same `environment`, and `snapshot_run_id` set to
that run id. The job downloads that artifact (no other path is accepted) and restores **only
`ResponseHeadersPolicyId` per behavior**; origins, behaviors and certificates changed since are kept. It
fails if the set of behaviors differs from the snapshot, or if the snapshot is for another distribution.
The policy stays in place, detached. Wait for the distribution to reach `Deployed`, invalidate if needed.

Manual equivalent: `node scripts/cloudfront-security-headers.mjs rollback --distribution <id> --snapshot <file>`.

## Evidence for the ticket

Attach the red-then-green test run, and real `policy --dry-run`, `apply --dry-run` and `verify` output
for each environment. The fake-AWS unit tests alone do not meet the acceptance criteria.

## Production Report-Only (ETP-6444)

The CloudFront default behavior for `app.etendo.ai` uses `etendo-go-security-headers-v2`.
The policy serves Report-Only with an explicit `script-src` for GTM, additional live origins and
the existing Datadog collector. The GO JSON records the common source baseline. Production owns
its deployment-specific directives, telemetry sources, headers and reporting configuration.

The manual workflow action `plan-report-only` uses the production read-only environment and finds
that exact AWS policy by name. It prints only the missing exact HTTPS origins for `img-src` and
`connect-src` and the current and proposed lengths. It retains existing sources, including
wildcards, and keeps the relative order of all directives and the exact collector value. Duplicate
or missing target directives, unexpected enforcement and an oversized candidate stop the plan.
The reviewed production plan adds two image origins and nine connection origins, increasing the
header from 1,346 to 1,694 characters (CloudFront custom header limit 1,783).
The CLI equivalent is `node scripts/cloudfront-security-headers.mjs plan-report-only`.

### Apply the reviewed Report-Only additions

For a separately authorized production change, use the production CloudFront write role in a
reviewed terminal. Read the policy again immediately before applying. The commands below keep the
collector and ETag in a protected local temporary directory. Keep this terminal open and the snapshot
available until the authorized verification and rollback decision are complete. The EXIT trap removes
the directory when the terminal closes. Exclude its contents from Git, logs and artifacts.

```bash
set -euo pipefail
umask 077
work_dir=$(mktemp -d)
trap 'rm -rf -- "$work_dir"' EXIT
policy_id=$(aws cloudfront list-response-headers-policies --type custom \
  --query "ResponseHeadersPolicyList.Items[?ResponseHeadersPolicy.ResponseHeadersPolicyConfig.Name=='etendo-go-security-headers-v2'].ResponseHeadersPolicy.Id" \
  --output json | jq -er 'if length == 1 then .[0] else error("Expected one production Report-Only policy") end')
aws cloudfront get-response-headers-policy --id "$policy_id" --output json > "$work_dir/current.json"

node --input-type=module - "$work_dir" <<'NODE'
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { planReportOnlyUpdate, writableReportOnlyConfig } from './scripts/cloudfront-security-headers.mjs';

const dir = process.argv[2];
const snapshot = JSON.parse(readFileSync(join(dir, 'current.json'), 'utf8'));
const current = snapshot.ResponseHeadersPolicy.ResponseHeadersPolicyConfig;
const { reportOnly, additions, previousLength, proposedLength } = planReportOnlyUpdate(current);
console.log(JSON.stringify({ additions, previousLength, proposedLength }));
if (Object.values(additions).every((origins) => origins.length === 0)) process.exit(0);
writeFileSync(join(dir, 'candidate.json'), JSON.stringify(reportOnly), { mode: 0o600, flag: 'wx' });
writeFileSync(join(dir, 'rollback.json'), JSON.stringify(writableReportOnlyConfig(current)), { mode: 0o600, flag: 'wx' });
NODE
```

Confirm the additions match the reviewed plan. Apply from the same terminal when authorized.

```bash
if [[ -f "$work_dir/candidate.json" ]]; then
  aws cloudfront update-response-headers-policy --id "$policy_id" \
    --if-match "$(jq -er '.ETag' "$work_dir/current.json")" \
    --response-headers-policy-config "file://$work_dir/candidate.json" >/dev/null
fi
```

Re-read the policy with `plan-report-only` and require empty additions. Verify the production
document still serves Report-Only, preserves the existing reporting destination and has no
enforced CSP. An ETag conflict means the policy changed after capture. Review a fresh plan before
retrying. To revert within the authorized window, confirm the current policy still matches
`candidate.json` and use the same update command with `rollback.json` and a fresh ETag. Both
writable payloads omit the optional empty native CSP object returned by the AWS read API.

## Enforcement candidates (ETP-4574, Delivery 3/3)

Both new AWS policy names were absent from the production account at review. The CLI blocks candidate
creation, updates and attachment unless the operation is a dry-run. Before lifting that gate, reconcile
the production Report-Only directives and reporting setup with this candidate and complete the
critical-journey soak. The candidate has no explicit GTM script permission.

| Policy | Attach to | Contents |
|---|---|---|
| `etendo-go-security-headers-enforced-v3` | `default` and the other document behaviors | **Enforced** `Content-Security-Policy` (the [GO Report-Only baseline](../../infra/cloudfront-response-headers/csp-report-only.json) plus `upgrade-insecure-requests` and validated deployment origins; reports to `/sws/go/csp-report`), HSTS unchanged, `nosniff`, `X-Frame-Options: DENY`, Referrer-Policy, Permissions-Policy, `Reporting-Endpoints`, `Cache-Control: no-cache, no-store, must-revalidate` |
| `etendo-go-assets-headers-enforced-v3` | the content-hashed asset behavior (e.g. `/assets/*`) | same hardening headers **and the same CSP**, but **no `Cache-Control` override** |

- Both enforcement candidates remove any origin Report-Only header during the explicit switch to enforced CSP.
- When the common CSP changes, update the local baseline copy together with `com.etendoerp.go/docs/security/csp-report-only.json`.
- **Asset caching and error responses (decision):** CloudFront applies the policy of the behavior matching the request path,
  also to the SPA fallback (custom error response 403/404 → `/index.html`) served for a missing `/assets/*` file. So the assets
  policy carries the CSP (that fallback is an HTML document) and does not set `Cache-Control`: real assets stay `immutable`
  through the origin object metadata (set at upload), and the fallback uses the error-response TTL, so a missing asset can never
  pin a stale shell. `verify-security-headers.mjs` asserts exactly this: a hashed asset is `immutable`, a missing asset has the CSP
  and is not `immutable`/long-lived.
- **`paths` is mandatory** for any policy other than v1 (`apply` and `verify` fail without it), and the assets policy is refused
  on `default`: an empty selection can no longer attach the wrong policy to the HTML behavior.
- `X-Frame-Options` goes `SAMEORIGIN` → `DENY`: the CSP already carries `frame-ancestors 'none'`, so modern browsers
  already refuse self-framing; DENY only aligns legacy browsers.
- HSTS keeps the live value (`max-age=31536000; includeSubDomains; preload`). **Do not widen or newly
  submit to the preload list** until the `*.etendo.cloud` HTTPS inventory is attached to the ticket (ADR-0002 D5).
- `connect-src` deployment origins (Sentry/GlitchTip host from `VITE_SENTRY_DSN`) come from the GitHub variable
  `CSP_CONNECT_ORIGINS` (space/comma separated https origins). The policy is account-global and shared by the
  three distributions, so the variable must hold **the union of the origins every environment needs and be set to the
  identical value in all four GitHub Environments** (`production-cloudfront`, `production-cloudfront-readonly`,
  `staging-cloudfront`, `experimental-cloudfront`). A different value anywhere renders a different policy and `apply`/`verify`
  fail with "drift". Missing or invalid values fail the run; the placeholder is never emitted.
- Mixpanel, if enabled, must be measured in the Report-Only soak and added to that variable first.

### HSTS gate for experimental

Production and staging already serve `max-age=31536000; includeSubDomains; preload`, so v3 widens nothing there. **Experimental
serves no HSTS today**: attaching v3 would introduce `includeSubDomains; preload` there for the first time. Do not attach v3
to experimental (and `verify-security-headers.mjs` skips it unless `--env experimental` is passed) until the HTTPS
inventory of `*.etendo.cloud` is attached to the ticket, or experimental gets an HSTS-scoped policy variant and the
approved scope is recorded. The workflow enforces this: a non-dry-run `apply` of a `-v3` policy on
`experimental` fails until the "Refuse v3 policies on experimental" step is removed. Whether `etendo.cloud` is on the HSTS preload list is an open question.

### Rollout order once the enforcement gate is lifted

Stage first, then promote to production. Experimental requires its separate HSTS gate.

1. Confirm the Report-Only soak (ETP-4572) shows no `UNEXPECTED` violations in the critical journeys.
2. `policy` with `policy=etendo-go-security-headers-enforced-v3`, then `policy=etendo-go-assets-headers-enforced-v3` (dry run first).
3. `apply` dry-run, then real, with `policy=etendo-go-assets-headers-enforced-v3 paths=/assets/*`, then with
   `policy=etendo-go-security-headers-enforced-v3 paths=<every other behavior from the dry-run plan>`
   (`replace_existing=true` when replacing a prior policy). Each run uploads its own snapshot artifact.
   **Error responses:** a missing `/assets/*` file is served by the SPA fallback under the assets policy (CSP present, no
   `Cache-Control` set); confirm the error response's error caching TTL is short, and that hashed files are uploaded with
   `Cache-Control: public, max-age=31536000, immutable`. Only really content-hashed files may match the asset path pattern; `sw.js`, the manifest and favicons must stay on the document policy.
4. `CSP_CONNECT_ORIGINS=<origins> node scripts/verify-security-headers.mjs --env <env> --asset /assets/<hashed file>`
   asserts exact values (each header exactly once) on the document, a hashed asset (must be `immutable`), an SPA error response and a **missing
   asset** (CSP present, must not be `immutable`/long-lived); default hosts are production and staging. The same check runs from
   the workflow with `action: verify-live`, an explicit v3 candidate policy name and `asset: /assets/<hashed file>`. The per-environment hosts are defaults in the script (`HOSTS`);
   confirm them against the distribution aliases before the first run, and pass `host` (`--host`, one environment) to override one.
5. Run the Playwright journeys (password login, Google SSO, telemetry, attachment download/preview, OCR, errors)
   and check the collector for new violations.

### Rollback drill (required before production)

A snapshot restores the policy id of **all** behaviors to their state when that apply ran. With two applies
(A = assets, B = HTML), roll back **the oldest snapshot alone (A), or the newest first (B, then A)**. Rolling back A and
then B leaves `/assets/*` on the assets policy (immutable caching) because B was taken after A. Confirm the snapshot policy IDs are restored and the previous response headers are served. Attach the staging drill output to the ticket.

### Evidence still to be produced (not possible from the repository)

Live `policy`/`apply` dry-run output, the rollback drill, the soak result and the HTTPS inventory
(including whether `etendo.cloud` is on the preload list) require AWS and deployed environments.
