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
| `production-cloudfront` | required | `policy`; production `apply` (non dry-run) and `rollback`; `apply-report-only` and `rollback-report-only` from `main` |
| `production-cloudfront-readonly` | none | Production `verify`, `verify-live` and `apply` dry-run; `plan-report-only` and `verify-report-only` |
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

Not covered yet (pentest PR291026.1 M5, ETP-6783): `demo.etendo.software` has no CSP or security headers from this repository (its distribution is not in the workflow inventory), and the backoffice Tomcat (`core.demo.etendo.software`) shows its version on error pages and sends no security headers. follow-up: Attach the edge security headers and CSP to the demo distribution. follow-up: Hide the Tomcat version and add security headers on the backoffice.

The account-global policy `etendo-go-security-headers-v2` is attached to the default behavior of
both the production distribution (`app.etendo.ai` and `app.etendo.software`) and the experimental
distribution (`go.experimental.etendo.cloud`). A policy update affects all three aliases.
The policy serves Report-Only with an explicit `script-src` for GTM, additional live origins and
the existing Datadog collector. The GO JSON records the common source baseline. Production owns
its deployment-specific directives, telemetry sources, headers and reporting configuration.

The [public edge template](../../infra/cloudfront-response-headers/etendo-go-report-only-template.json)
records the complete Report-Only directive order and source lists. The verifier resolves the
`{{REPORT_URI}}` placeholder from the existing collector in the fresh AWS policy, in memory. The
workflow compares the complete rendered header for the appropriate state against the AWS
configuration and, during a verification run, the public responses. Unexpected differences fail
closed. When an authorized change introduces legitimate drift, have the production owner review
the exact public directive changes in a PR that refreshes the template. Store only public
directive values and keep the collector placeholder. Raw headers carrying the collector and its
credential stay out of the repository, workflow logs and artifacts.

### Approved source additions

The plan uses the common [GO CSP baseline](../../infra/cloudfront-response-headers/csp-report-only.json)
and the versioned, edge-only `https://pagead2.googlesyndication.com` connection source.
ETP-6544 tracks the Google and HubSpot connections, ETP-6545 the exact image pixel and ETP-6551
the Analytics apex. The first read-only inspection of the reviewed policy found two pending image
origins and ten pending connection origins. The workflow computes the actual missing origins from
the current policy. It retains the existing directive order, sources, wildcard entries, and exact
reporting collector. Enforcement, new wildcards, and path scopes require separate review. The
48-hour production CSP observation remains pending.

The planner skips an origin that a wildcard already deployed in the same directive covers (CSP3 host
matching: same scheme, a subdomain at any depth, never the apex, a port the wildcard accepts). It
only removes redundant tokens, and it is needed because the header is capped at 1783 bytes.

**Script sources (ETP-6543).** `script-src` is managed like the other two directives, but only from
the edge-only [additions file](../../infra/cloudfront-response-headers/etendo-go-report-only-additions.json),
never from the shared GO baseline. It adds the four HubSpot origins that the marketing GTM container
(`GTM-N8JMRDH9`, ETP-6363) loads, taken from production RUM `script-src-elem` reports:
`js.hs-scripts.com`, `js.hs-analytics.net`, `js.hs-banner.com` and `js.hscollectedforms.net`. Only
plain `https://host` origins are accepted, plus the single keyword `'wasm-unsafe-eval'` (ETP-6636,
etendo-ai/etendo-ai#291: WebAssembly compilation observed in RUM, source not yet attributed), only in
`script-src` and matched exactly. It allows no JS `eval`, inline script or origin. No `'unsafe-inline'`,
`'unsafe-eval'`, `*`, `https:` or wildcard host. The keyword is proposed through the additions file, so
the reviewed template keeps recording the deployed state until the update is applied.
Every new script origin needs its own security review in its PR, and a tag added to the GTM
container obliges a review of this CSP. About 64 bytes of header budget remain after this change
(proposed header: 1719 of 1783 bytes); the planner fails closed rather than truncate. Inline scripts from GTM Custom HTML tags keep reporting:
follow-up: Remove inline scripts injected by the GTM container.

The `'wasm-unsafe-eval'` update and the HubSpot additions were applied to production on 2026-12-15
(header 1722 of 1783 bytes with the real collector). The reviewed template now records that deployed
header (ETP-6737), so the planner only proposes what is still pending.

**`blob:` in `connect-src` (ETP-6737).** The SPA reads back `blob:` URLs it created itself: the PDF
preview attached when a document is sent by email (`documentEmailSend.js`, `fetch(pdfBlobUrl)`) and
the pdf.js viewer that loads a `blob:` URL (`PdfViewer.jsx`, sales invoices and the invoice inbox).
RUM reported them as `blob:` blocked by `connect-src` (~147 per week). `blob:` is the second
non-origin source the planner accepts: only in `connect-src`, matched exactly, never `data:`,
`filesystem:` or a scheme like `https:`. It is safe because only a document of the same origin can
mint a `blob:` URL, and `img-src`, `frame-src`, `worker-src` and `media-src` already allow it. It is
in the shared GO baseline (so the enforced v3 candidates get it) and in the additions file (so the
Report-Only plan proposes it): 6 bytes, proposed header 1728 of 1783.

Two Report-Only groups from the same review are not fixed in this repository and keep reporting until
marketing acts on the GTM container `GTM-N8JMRDH9`:

- `'inline'` blocked by `script-src-elem`, from Custom HTML tags (see the follow-up above). Nonces or
  hashes are not an option with static edge headers, and `'unsafe-inline'` is never approvable.
- `https://www.google.<ccTLD>/ads/ga-audiences` blocked by `img-src`, the GA4 Google Signals /
  remarketing audience pixel. The host is per country (`google.com.ar`, `google.fr`…), there is no
  valid CSP wildcard for it and listing ccTLDs does not fit the header budget: follow-up: Decide
  with marketing whether to disable Google Signals in GA4 or accept these reports.

### Plan, apply and verify

Use the manual **CloudFront security headers** workflow with `environment: production`. These
actions pin the production anchor through `CF_DISTRIBUTION_PRODUCTION` and verify the exact
default-behavior attachment inventory on both distributions. They serialize with the account-global
policy writer and workflow-driven production and experimental attachment changes. Keep the
attachment scope stable during the change. The operation checks attachments before and after
the write because the policy ETag protects the policy revision itself. The existing read-only
role needs CloudFront `GetDistribution`, `ListDistributions` and `GetResponseHeadersPolicy`
permissions. The reviewed write role needs these permissions plus `UpdateResponseHeadersPolicy`.

1. Select `action: plan-report-only`. The read-only run shows the proposed exact additions, the
   current and proposed header lengths, and a `planFingerprint` for the live policy revision.
   Confirm that the additions and the two default-behavior attachments match the reviewed scope.
   Missing or ambiguous directives, unexpected attachments or enforcement, and an oversized
   candidate stop the plan.
2. From `main`, select `action: apply-report-only`, paste the reviewed fingerprint into
   `expected_report_only_plan`, and explicitly clear `dry_run`. Check `approve_shared_scope`
   only after the change is authorized for both distributions and all three aliases. The reviewed
   `production-cloudfront` environment gates the write. The operation checks the plan fingerprint
   against the current revision and attachment inventory and uses CloudFront's ETag. If a check
   fails, run and review a fresh plan before retrying.
3. Run `action: verify-report-only` from the production read-only environment after propagation.
   Require the live documents on all three aliases to match the complete rendered Report-Only
   expectation with no enforced CSP, and `pendingAdditions` to be empty after apply. Record the
   run URL and check production CSP reports during the 48-hour observation window.

An apply confirmed by the exact CloudFront acknowledgement or read-back uploads a sanitized
`cf-report-only-receipt-<run_id>` artifact (retained for 90 days). It contains the allowlisted
additions and hashes for the policy identity, revisions and attachment inventory. The collector,
raw header and raw ETag stay out of the receipt. If the write is acknowledged and the follow-up
read check raises a warning, keep the receipt and run `verify-report-only` before proceeding.
An unchanged apply produces no receipt. Keep the original apply run URL. If the write outcome is
uncertain and receipt upload did not complete, inspect production through the read-only actions and
reconcile the state with the production reviewer before another write.

### Roll back an applied Report-Only change

From `main`, set `environment: production`, `action: rollback-report-only`, and
`snapshot_run_id` to the run ID from the original successful `apply-report-only` URL.
Explicitly clear `dry_run` and check `approve_shared_scope` once rollback is authorized for both
distributions. Obtain the same production environment review. The workflow verifies
the source repository, workflow and branch, then checks that a successful apply attempt uploaded
the receipt before downloading the named artifact. A later unsuccessful or unchanged attempt
does not invalidate an earlier eligible receipt in that run. Rollback removes only the exact
additions recorded in the receipt.
It requires the applied policy revision and attachment inventory to match. If either has changed,
obtain a fresh read-only inspection and review the recovery instead of retrying blindly.
After propagation, run `verify-report-only` with the original `snapshot_run_id` to compare the
restored policy configuration with the receipt and confirm public response parity. Reverted origins
can appear as pending additions again.

## Enforcement candidates (ETP-4574, Delivery 3/3)

Both new AWS policy names were absent from the production account at review. The CLI blocks candidate
creation, updates and attachment unless the operation is a dry-run. Before lifting that gate, reconcile
the production Report-Only directives and reporting setup with this candidate and complete the
critical-journey soak. The candidate has an explicit `script-src 'self' 'wasm-unsafe-eval'` but still no GTM/HubSpot script origins (follow-up: Add script-src to the enforced v3 CSP before enforcement).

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
