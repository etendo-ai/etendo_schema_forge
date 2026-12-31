   # CloudFront + ALB Routing for the SPA

> **Status:**
> - **Experimental:** APPLIED on 2026-04-10. Routing, login, and MCP discovery verified via curl. Browser smoke test still pending a live login.
> - **Staging:** NOT YET APPLIED. Replicate once experimental passes a full browser smoke test.
>
> **Last updated:** 2026-12-22
>
> **Backoffice login guard (ETP-6790): in the repository, NOT YET APPLIED to any environment.** Once applied, the public host answers `404` to `/etendo/security/*` and `/etendo/sws/login`, and `/etendo/*` carries the CloudFront Function. See "Backoffice login guard" below. The runbooks and checks dated April 2026 predate it.

## Why this document exists

The Schema Forge SPA (`tools/app-shell`) is a static Vite build deployed to S3 and served by CloudFront. At runtime it calls the Etendo backend using **relative paths** (`/etendo/sws/*`, `/etendo/meta/*`, `/etendo/security/Login`, `/etendo/org.openbravo.*`, etc.) — see `tools/app-shell/src/auth/api.js` and `tools/app-shell/.env.production`. For those calls to reach Tomcat we need CloudFront to forward everything under `/etendo/*` to the ALB while still serving the rest from S3.

This is **Option A: same-origin** from the design discussion. No CORS. No cookie hacks. No rebuild. No new DNS. No new ALB listener rules.

### Problem it solves

Before this change, requests like `GET /etendo/security/Login` or `GET /etendo/meta/Window/123` at `go.experimental.etendo.cloud` were falling into the **default behavior → S3**, where S3 responded `200 OK` with `index.html` (SPA fallback). The SPA then tried to parse HTML as JSON and blew up. Only three narrow sub-paths were routed to the ALB (`/etendo/sws/*`, `/etendo/etendo_sf/*`, `/etendo/webhooks/*`), which left login, metadata, OAuth2, MCP discovery, legacy assets, and REST datasources all silently broken.

### What we're doing

Replacing the three narrow behaviors with a **single catch-all `/etendo/*` behavior** that forwards Host to the origin so Tomcat builds correct redirect URLs and MCP OAuth2 `resource_metadata` URLs.

## Environment inventory

### Account and region

| Field | Value |
|---|---|
| AWS account | `278186107973` |
| Region | `eu-west-3` (Paris) |
| AWS CLI profile | `go` |

### Experimental

| Component | Identifier |
|---|---|
| Domain (viewer) | `go.experimental.etendo.cloud` |
| CloudFront distribution | `E2KW4F1IFBTHJY` (`dfdusgbqnsjdw.cloudfront.net`) |
| S3 bucket (SPA) | `etendo-go-experimental-ui` |
| S3 origin id in CF | `s3-etendo-go-experimental-ui` |
| ALB | `etendo-experimental-alb` (`etendo-experimental-alb-1991162365.eu-west-3.elb.amazonaws.com`) |
| ALB origin id in CF | `alb-etendo-experimental` |
| Target group | `etendo-core-experimental-tg` (HTTP :8080, 1 healthy target) |
| ECS cluster / service | `etendo-experimental` / `etendo-core-service` |
| ACM certificate (ALB :443) | `arn:aws:acm:eu-west-3:278186107973:certificate/9fddf9dd-6f23-4f41-aec0-c4bc08421cb6` (SANs: `*.experimental.etendo.cloud`, `experimental.etendo.cloud`) |

### Staging (for later replication)

| Component | Identifier |
|---|---|
| Domain (viewer) | `go.staging.etendo.cloud` |
| CloudFront distribution | `E2XAO6Y99940X9` (`d1tf1daccdjiyj.cloudfront.net`) |
| S3 bucket (SPA) | `etendo-go-staging-ui` |
| S3 origin id in CF | `s3-etendo-go-staging-ui` |
| ALB | `etendo-staging-alb` (`etendo-staging-alb-779214105.eu-west-3.elb.amazonaws.com`) |
| ALB SG | `sg-0c1e24e22774d861e` |
| ECS task SG | `sg-05dfda3d85b5f0179` |
| ALB origin id in CF | `alb-etendo-staging` |
| Target group (Etendo core) | `etendo-core-tg` |
| Target group (jsreport) | `jsreport-tg/ae70720099505ee8` |
| Target group (report-server) | `report-server-staging-tg/9e1663030944ad4f` |
| ECS cluster / service (report-server) | `etendo-staging` / `report-server-service` |
| Existing extra behavior | `/jsreport/*` → jsreport-tg (independent, leave alone) |

### CloudFront origins (pre-existing, both environments)

Both distributions already have two origins configured before any of this work:

1. **S3 origin** — serves the static SPA (`index.html`, hashed JS/CSS bundles, `manifest.webmanifest`, `sw.js`, `api/reports` manifest).
2. **ALB origin** — `OriginProtocolPolicy: http-only`, port 80. CloudFront→ALB is unencrypted HTTP inside eu-west-3. The ALB itself terminates TLS from viewers on :443, but CloudFront always hits the ALB on plain :80. The ALB listener on :80 has **no host-header rules**, only a default forward to the core target group, so any Host header CloudFront sends is fine.

### Managed policy IDs used

These are AWS-managed CloudFront policies — same ID in every account:

| Alias | ID |
|---|---|
| `Managed-CachingDisabled` | `4135ea2d-6df8-44a3-9df3-4b5a84be39ad` |
| `Managed-CachingOptimized` | `658327ea-f89d-4fab-a63d-7e88639e58f6` |
| `Managed-AllViewer` | `216adef6-5c7f-47e4-b989-5492eafa07d3` |
| `Managed-AllViewerExceptHostHeader` | `b689b0a8-53d0-40ab-baf2-68738e2966ac` |

## Design decisions and what we learned

### Decision 1 — Collapse to a single `/etendo/*` behavior

**Initial plan:** Add a catch-all `/etendo/*` behavior *on top* of the three pre-existing specific ones (`/etendo/etendo_sf/*`, `/etendo/sws/*`, `/etendo/webhooks/*`). Keep the specific ones for "clarity".

**What actually happened:** All four behaviors used the same origin, same cache policy, and (in the intended final state) the same origin request policy. The specific behaviors were pure noise — they matched a strict subset of paths already covered by the catch-all and contributed zero differential behavior. So we **deleted the three specific behaviors** and kept only `/etendo/*`.

**Why this is better:**
- Half as much config to audit.
- Single place to change policy. If `/etendo/sws/*` ever needs a different setting, re-add it as a more-specific behavior ordered above the catch-all.
- Host-forwarding applied uniformly (see Decision 2).

### Decision 2 — Use `AllViewer`, not `AllViewerExceptHostHeader`

The three pre-existing behaviors used `Managed-AllViewerExceptHostHeader`, which forwards everything viewer sends *except* the `Host` header (replacing it with the origin's DNS name). That's usually the safe default for ALB origins because it lets ALB host-based routing work against the origin's internal DNS.

**Why it broke things here:** With Host stripped, Tomcat sees `Host: etendo-experimental-alb-1991162365.eu-west-3.elb.amazonaws.com` on every request. When Tomcat builds absolute URLs (302 `Location` headers, OAuth2 `resource_metadata` URLs, `www-authenticate` challenges), it uses that internal hostname. The browser then follows the redirect to the raw ALB DNS, which:
1. Is not served by CloudFront, so it bypasses our behaviors entirely.
2. Has no valid cert for that hostname (ACM cert is for `*.experimental.etendo.cloud`).
3. Breaks the MCP OAuth2 discovery flow because the `resource_metadata` URL is unreachable.

Concrete evidence observed during the rollout:

```
# Before the fix (/etendo/ 302):
location: https://etendo-experimental-alb-1991162365.eu-west-3.elb.amazonaws.com:443/etendo/security/Login

# After the fix:
location: https://go.experimental.etendo.cloud:443/etendo/security/Login
```

```
# Before on /etendo/sws/mcp:
www-authenticate: Bearer error="invalid_request",
  resource_metadata="https://etendo-experimental-alb-1991162365.eu-west-3.elb.amazonaws.com/etendo/sws/mcp/.well-known/oauth-protected-resource"

# After:
www-authenticate: Bearer error="invalid_request",
  resource_metadata="https://go.experimental.etendo.cloud/etendo/sws/mcp/.well-known/oauth-protected-resource"
```

**Why it's safe to forward Host here:**
- CloudFront talks to the ALB on HTTP :80.
- The ALB :80 listener has no host-header rules — only a default forward to `etendo-core-experimental-tg`. So no matter what Host arrives, the ALB routes to Tomcat.
- The ALB :443 listener (which *does* have host-header rules, including a `host=go.experimental.etendo.cloud → etendo-go-experimental-tg` rule pointing at an empty TG) is never reached by CloudFront.
- Health checks use the target group's configured path and the target's own address, not the viewer Host.

### Decision 3 — Cookies work without any extra configuration

Tomcat sets `JSESSIONID=...; Path=/etendo; Secure; HttpOnly` **without a `Domain=` attribute**. Omitting `Domain` scopes the cookie to exactly the host the browser sent the request to, which is `go.experimental.etendo.cloud`. Since the SPA and the backend are same-origin from the browser's perspective, the cookie round-trips correctly with zero hack.

No `SameSite=None` needed. No CORS needed. No `Access-Control-Allow-Credentials` needed.

### Decision 4 — `/etendo` (no trailing slash) still falls to S3

CloudFront path patterns use glob-style matching: `/etendo/*` matches `/etendo/` and deeper, but **not** literal `/etendo` without the trailing slash. A request to `GET /etendo` currently falls through to the default behavior and returns the SPA `index.html` with `server: AmazonS3`.

This is not a problem in practice because:
- The SPA never calls `/etendo` directly — it always uses `/etendo/sws/...`, `/etendo/meta/...`, etc.
- Users typing `/etendo` manually would get the SPA home page, which is arguably fine.

If it becomes a problem, add a second behavior with path pattern `/etendo` (exact, no trailing slash) pointing to the same ALB with the same policies. Not worth doing preemptively.

## Final configuration (experimental — applied 2026-04-10)

### Cache behaviors

| Order | Path pattern | Target origin | Cache policy | Origin request policy | Viewer function | Methods |
|---|---|---|---|---|---|---|
| 1 | `/mcp` | `alb-etendo-experimental` | `Managed-CachingDisabled` | `Managed-AllViewer` | `etendo-path-rewrite-experimental` | all |
| 2 | `/oauth2/*` | `alb-etendo-experimental` | `Managed-CachingDisabled` | `Managed-AllViewer` | `etendo-path-rewrite-experimental` | all |
| 3 | `/etendo/*` | `alb-etendo-experimental` | `Managed-CachingDisabled` | `Managed-AllViewer` | — | all |
| default | `*` | `s3-etendo-go-experimental-ui` | `Managed-CachingOptimized` | — | `etendo-go-spa-router` | GET, HEAD |

The `/mcp` and `/oauth2/*` behaviors attach a CloudFront Function (viewer-request) that rewrites the URI to the Etendo Tomcat context path before it reaches the ALB. See "Path rewrites (CloudFront Function)" below. `/authorize` is **not** a behavior — it is an SPA route served by the default S3 behavior and handled by React Router client-side (`tools/app-shell/src/pages/AuthorizePage.jsx`).

## Public API gateway (production)

The ETP-5345 NestJS gateway is deployed as an isolated ECS service behind the
production ALB and is exposed through the existing production
CloudFront distribution. The public documentation entrypoint does not require
an app session; data operations under `/api/v1/*` still require an API key.

| Component | Identifier |
|---|---|
| ECR repository | `etendo/public-api-gateway` |
| ECS cluster / service | `etendo-production` / `etendo-public-api-service` |
| Target group | `etendo-public-api-production-tg` (HTTP :4300) |
| CloudFront distribution | `EGLVB9A5GHHEQ` (`app.etendo.ai`) |
| ALB routes | `/api`, `/api/openapi.json`, `/api/v1/*` → public API target group |

Build and deploy of this service is manual: see [public-api-gateway-deploy.md](public-api-gateway-deploy.md).

The existing `/api/reports` and `/api/report-selectors` rules retain priority
over the general `/api/*` behavior and continue routing to report-server.

**Function naming convention:** the rewrite function is named per-environment — `etendo-path-rewrite-experimental` on `E2KW4F1IFBTHJY`, and `etendo-path-rewrite-staging` will be the name on `E2XAO6Y99940X9` when staging is replicated. CloudFront Functions don't support resource tags, so the environment is encoded in the name. The JS source is identical (`infra/cloudfront-functions/etendo-path-rewrite.js`) — only the deployed function name and the `Comment` field vary.

### What goes where at runtime

| Request | Behavior | Origin | Handled by |
|---|---|---|---|
| `GET /` | default | S3 | `index.html` (SPA shell) |
| `GET /sales-order`, `/dashboard`, etc. | default | S3 | `index.html` (SPA route, client-side) |
| `GET /authorize` | default | S3 | `AuthorizePage.jsx` (SPA consent screen) |
| `GET /.well-known/oauth-protected-resource` | default | S3 | Static JSON emitted at build (RFC 9728) |
| `GET /.well-known/oauth-authorization-server` | default | S3 | Static JSON emitted at build (RFC 8414) |
| `GET /.well-known/openid-configuration` | default | S3 | Static JSON emitted at build |
| `GET /assets/index.js`, `/assets/index.css` | default | S3 | Hashed static assets (long cache) |
| `GET /api/reports/...` | default | S3 | Reports manifest (generated at build) |
| `GET /mcp` | `/mcp` | ALB (rewritten to `/etendo/sws/mcp`) | MCP server (401 + OAuth2 discovery) |
| `POST /oauth2/token` | `/oauth2/*` | ALB (rewritten to `/etendo/oauth2/token`) | OAuth2 token endpoint |
| `POST /oauth2/register` | `/oauth2/*` | ALB (rewritten to `/etendo/oauth2/register`) | DCR endpoint |
| `GET /etendo/` | `/etendo/*` | ALB (no rewrite) | Tomcat redirect to `/etendo/security/Login`, which the guard refuses |
| `POST /etendo/sws/login` | `/etendo/*` | none | `404` from the CloudFront Function (backoffice host only) |
| `POST /etendo/sws/go/login` | `/etendo/*` | ALB (no rewrite) | SPA login |
| `GET /etendo/meta/Window/...` | `/etendo/*` | ALB (no rewrite) | Window metadata |
| `GET /etendo/org.openbravo.service.json.jsonrest/...` | `/etendo/*` | ALB (no rewrite) | REST datasource |
| `GET /etendo/web/...` | `/etendo/*` | ALB (no rewrite) | Legacy UI assets |
| `GET /etendo/security/*` | `/etendo/*` | none | `404` from the CloudFront Function (backoffice host only) |
| `GET /etendo/webhooks/...` | `/etendo/*` | ALB (no rewrite) | Webhook endpoints |

## Backoffice login guard (ETP-6790)

Pentest PR291026.1 L1: the public host served the backoffice login, outside the IP restriction of the backoffice host.

### What it refuses

`404` for `/etendo/security/*` and `/etendo/sws/login`, in any letter case, percent-encoded (also repeatedly), with `//`, `\`, `.`/`..` segments or `;` path parameters, including requests that enter through `/oauth2/*` or `/mcp` and climb back. Everything else is forwarded as before: `/etendo/sws/go/*` (SPA login and sessions), `/etendo/sws/neo/*`, `/mcp`, `/oauth2/*`.

### Why a CloudFront Function and not a Tomcat filter

The public/backoffice split **is** the distribution: the backoffice host does not go through it, so the function needs no host list and cannot affect the backoffice. A Tomcat filter would have to decide from the `Host` header, which misses the `*.cloudfront.net` name and any alias not in its list, and needs a `web.xml` regeneration and a backend deploy.

### Known limits

- `/etendo/*` is case sensitive and literal. `/ETENDO/sws/login` or `//etendo/sws/login` can fall to the default S3 behavior: Tomcat is never reached, a `GET` returns the SPA shell (`200`) and a `POST` is refused because that behavior only allows `GET`/`HEAD`. The same applies to an encoded slash (`/etendo%2Fsws%2Flogin`). If the owner wants `404` for these too, copy `isBackofficeLoginPath` and its three helpers into `etendo-go-spa-router` (not versioned in this repository) and return the same `404` at the top of its handler, keeping the rest of that function.
- Only the two paths named by the finding are refused. `/etendo/secureApp/LoginHandler.html` (Classic form POST) and `/etendo/ws/*` also check credentials and stay reachable until the owner decides otherwise.
- The guard does not cover requests that reach the ALB directly. Check that the ALB DNS name is covered by the backoffice IP restriction (the `:80` listener has no host-header rules).

### Callers that must move to the backoffice host

Anything calling `/sws/login` on a public host stops working: `scripts/run-sequence-generator-cloud.mjs` (targets `go.staging` and `go.experimental`), `scripts/neo-token-*.sh` and `tools/test-neo-api.sh` when pointed at a public URL, and any external app using `@etendo-ai/apps-sdk-bff` configured with a public `etendoUrl`. The SPA, MCP and OAuth2 do not call it.

### Environments

| Environment | Public host | Distribution | Function name | Backoffice host |
|---|---|---|---|---|
| experimental | `go.experimental.etendo.cloud` | `E2KW4F1IFBTHJY` | `etendo-path-rewrite-experimental` | to be confirmed by the owner |
| staging | `go.staging.etendo.cloud` | `E2XAO6Y99940X9` | `etendo-path-rewrite-staging` | `core.staging.etendo.cloud` |
| production | `app.etendo.ai`, `app.etendo.software` | `EGLVB9A5GHHEQ` | to be confirmed by the owner | to be confirmed by the owner |
| demo | `demo.etendo.software` | not documented; find it by alias | to be confirmed by the owner | `core.demo.etendo.software` |

Apply in that order, one environment at a time.

### Apply

Run the blocks in `bash`, from the repository root. Set the three values from the table first. Each block runs in a subshell that stops at the first error.

Rollback sources are kept in `$HOME/cf-guard/$DIST_ID`, one directory per distribution. A re-run never overwrites them, so after a partial failure run "Apply" again from the first block. Run "Rollback" from the same user account. After a completed rollback, rename that directory before applying again.

```bash
export AWS_PROFILE=go AWS_REGION=eu-west-3
DIST_ID=E2KW4F1IFBTHJY
FN=etendo-path-rewrite-experimental
BACKOFFICE_HOST=replace-me

(
set -euo pipefail
GUARD="$HOME/cf-guard/$DIST_ID"
mkdir -p "$GUARD" && cd "$GUARD"

# 1. Precondition: the backoffice host must NOT be served by this distribution.
aws cloudfront get-distribution --id "$DIST_ID" --query 'Distribution.DistributionConfig.Aliases.Items'
dig +short "$BACKOFFICE_HOST"    # must not be this distribution's *.cloudfront.net

# 2. Snapshot once (rollback source) and inspect the current behaviors.
if [ ! -f dist-before.json ]; then
  aws cloudfront get-distribution-config --id "$DIST_ID" > dist-before.tmp
  mv dist-before.tmp dist-before.json
fi
aws cloudfront get-distribution-config --id "$DIST_ID" > dist-current.json
jq '.DistributionConfig.CacheBehaviors.Items[] | {PathPattern, TargetOriginId, FunctionAssociations}' dist-current.json
)
```

Stop if `/etendo/*`, `/mcp`, `/oauth2/*` or another behavior under `/etendo/` already has a **different** viewer-request function (only one is allowed, so the two must be merged first), or if any of them uses a Lambda@Edge viewer-request. Stop too if another behavior reaches the core Tomcat.

```bash
(
set -euo pipefail
REPO="$(git rev-parse --show-toplevel)"
CODE="$REPO/infra/cloudfront-functions/etendo-path-rewrite.js"
[ -f "$CODE" ] || { echo "STOP: run from the repository root; $CODE not found" >&2; exit 1; }
cd "$HOME/cf-guard/$DIST_ID"

if aws cloudfront describe-function --name "$FN" > fn.json 2> fn.err; then
  EXISTS=yes
elif grep -q NoSuchFunctionExists fn.err; then
  EXISTS=no
else
  cat fn.err >&2
  exit 1
fi

# 3. First run only: record whether the function existed and keep its LIVE code.
if [ ! -f fn-state ]; then
  if [ "$EXISTS" = yes ]; then
    aws cloudfront get-function --name "$FN" --stage LIVE fn-before.tmp > /dev/null
    mv fn-before.tmp fn-before.js
    echo existed > fn-state
  else
    echo created > fn-state
  fi
fi

# Upload the code to the DEVELOPMENT stage.
if [ "$EXISTS" = yes ]; then
  aws cloudfront update-function --name "$FN" --if-match "$(jq -r .ETag fn.json)" \
    --function-config "$(jq -c .FunctionSummary.FunctionConfig fn.json)" \
    --function-code "fileb://$CODE" > fn-new.json
else
  aws cloudfront create-function --name "$FN" \
    --function-config Comment=ETP-6790,Runtime=cloudfront-js-2.0 \
    --function-code "fileb://$CODE" > fn-new.json
fi

# 4. Test in DEVELOPMENT. Stops before publishing unless the login path gets a 404 and the SPA login
# path is forwarded, both without a function error (test-function itself exits 0 on a failing function).
check_function() {   # $1 = URI, $2 = jq condition on the function output
  jq -n --arg uri "$1" '{version:"1.0",context:{eventType:"viewer-request"},viewer:{ip:"198.51.100.1"},
    request:{method:"POST",uri:$uri,headers:{},querystring:{},cookies:{}}}' > event.json
  aws cloudfront test-function --name "$FN" --if-match "$(jq -r .ETag fn-new.json)" \
    --stage DEVELOPMENT --event-object fileb://event.json > test.json
  jq -c '.TestResult | [.FunctionOutput, .ComputeUtilization, .FunctionErrorMessage]' test.json
  jq -e "(.TestResult.FunctionErrorMessage // \"\") == \"\" and (.TestResult.FunctionOutput | fromjson | $2)" \
    test.json > /dev/null || { echo "STOP: function test failed for $1; nothing was published" >&2; exit 1; }
}
check_function /etendo/sws/login '.response.statusCode == 404'
check_function /etendo/sws/go/login '.request.uri == "/etendo/sws/go/login"'

# 5. Publish. If the function is already attached to /mcp and /oauth2/*, this is live for them at once.
aws cloudfront publish-function --name "$FN" --if-match "$(jq -r .ETag fn-new.json)"
FN_ARN=$(aws cloudfront describe-function --name "$FN" --stage LIVE --query 'FunctionSummary.FunctionMetadata.FunctionARN' --output text)

# 6. Attach it to every behavior that reaches Tomcat, starting from the current config.
aws cloudfront get-distribution-config --id "$DIST_ID" > dist-current.json
jq --arg arn "$FN_ARN" '
  .DistributionConfig
  | .CacheBehaviors.Items |= map(
      if (.PathPattern == "/mcp" or .PathPattern == "/oauth2/*" or (.PathPattern | startswith("/etendo/")))
      then
        ([(.FunctionAssociations.Items // [])[] | select(.EventType != "viewer-request")]
          + [{EventType: "viewer-request", FunctionARN: $arn}]) as $items
        | .FunctionAssociations = {Quantity: ($items | length), Items: $items}
      else . end)
' dist-current.json > dist-after.json
# Only the viewer-request association changes; viewer-response associations are kept.
diff <(jq -S .DistributionConfig dist-current.json) <(jq -S . dist-after.json) || true

aws cloudfront update-distribution --id "$DIST_ID" --if-match "$(jq -r .ETag dist-current.json)" \
  --distribution-config file://dist-after.json > /dev/null
aws cloudfront wait distribution-deployed --id "$DIST_ID"
)
```

### Verify

```bash
HOST=go.experimental.etendo.cloud
# All must print 404.
for p in /etendo/security/Login /etendo/sws/login /etendo/SWS/Login /etendo/%73ws/login \
         /etendo//sws//login '/etendo/sws/login;x=1' /etendo/sws/go/../login '/oauth2/..;/security/Login'; do
  curl -s --path-as-is -o /dev/null -w "%{http_code} $p\n" -X POST "https://$HOST$p"
done
# Must print 403 or 404 (they may not match /etendo/*, see "Known limits").
curl -s --path-as-is -o /dev/null -w '%{http_code}\n' -X POST "https://$HOST//etendo/sws/login"
curl -s --path-as-is -o /dev/null -w '%{http_code}\n' -X POST "https://$HOST/ETENDO/sws/login"
# Unchanged: SPA login answers from Tomcat (not 404), MCP answers 401, OAuth2 answers a Tomcat 4xx.
curl -s -i -X POST "https://$HOST/etendo/sws/go/login" -H 'Content-Type: application/json' -d '{}' | head -1
curl -s -o /dev/null -w '%{http_code}\n' "https://$HOST/mcp"
curl -s -o /dev/null -w '%{http_code}\n' -X POST "https://$HOST/oauth2/token"
# Backoffice, from an allowed IP: 200. From any other IP it must stay refused.
curl -s -o /dev/null -w '%{http_code}\n' "https://$BACKOFFICE_HOST/etendo/security/Login"
```

Then, in a browser on the public host: log in, reload (the session persists), open a window, log out, log in again, and authorize one MCP client.

### Rollback

Set the values for the environment being rolled back. It restores only the function associations of the guarded behaviors, so later unrelated distribution changes are kept.

```bash
export AWS_PROFILE=go AWS_REGION=eu-west-3
DIST_ID=E2KW4F1IFBTHJY
FN=etendo-path-rewrite-experimental

(
set -euo pipefail
cd "$HOME/cf-guard/$DIST_ID"
[ -f dist-before.json ] || { echo "STOP: no snapshot in $PWD" >&2; exit 1; }

# Distribution: restore the previous associations onto the current config.
aws cloudfront get-distribution-config --id "$DIST_ID" > dist-current.json
jq --slurpfile before dist-before.json --arg fn "$FN" '
  ($before[0].DistributionConfig.CacheBehaviors.Items
    | map({key: .PathPattern, value: .FunctionAssociations}) | from_entries) as $old
  | .DistributionConfig
  | .CacheBehaviors.Items |= map(
      if (.PathPattern == "/mcp" or .PathPattern == "/oauth2/*" or (.PathPattern | startswith("/etendo/")))
      then
        if $old[.PathPattern] != null then .FunctionAssociations = $old[.PathPattern]
        else
          [(.FunctionAssociations.Items // [])[] | select(.FunctionARN | endswith("function/" + $fn) | not)] as $keep
          | .FunctionAssociations = {Quantity: ($keep | length), Items: $keep}
        end
      else . end)
' dist-current.json > dist-rollback.json
aws cloudfront update-distribution --id "$DIST_ID" --if-match "$(jq -r .ETag dist-current.json)" \
  --distribution-config file://dist-rollback.json > /dev/null
aws cloudfront wait distribution-deployed --id "$DIST_ID"

# Function: republish the previous code. A function created by "Apply" is left published and unattached.
if [ -f fn-state ] && [ "$(cat fn-state)" = existed ]; then
  aws cloudfront describe-function --name "$FN" > fn.json
  aws cloudfront update-function --name "$FN" --if-match "$(jq -r .ETag fn.json)" \
    --function-config "$(jq -c .FunctionSummary.FunctionConfig fn.json)" --function-code fileb://fn-before.js > fn-new.json
  aws cloudfront publish-function --name "$FN" --if-match "$(jq -r .ETag fn-new.json)"
fi
)
```

The April 2026 runbooks below set `FunctionAssociations` to zero on `/etendo/*`. Re-running them after this guard removes it: repeat "Apply" afterwards.

## Execution runbook

All commands use `AWS_PROFILE=go` and region `eu-west-3`. This is a copy-paste runbook — every step was executed in this order on experimental on 2026-04-10.

### 0. Pre-flight checks

```bash
export AWS_PROFILE=go
export AWS_REGION=eu-west-3

# Identity
aws sts get-caller-identity
# Expected: Account 278186107973

# Distribution exists and is currently Deployed
aws cloudfront get-distribution --id E2KW4F1IFBTHJY \
  --query 'Distribution.{Status:Status,Aliases:DistributionConfig.Aliases.Items}' \
  --output json
# Expected: Status=Deployed, Aliases=["go.experimental.etendo.cloud"]

# ALB target is healthy
aws elbv2 describe-target-health \
  --target-group-arn arn:aws:elasticloadbalancing:eu-west-3:278186107973:targetgroup/etendo-core-experimental-tg/2e057644c70b9d4d \
  --query 'TargetHealthDescriptions[*].TargetHealth.State' --output text
# Expected: healthy
```

### 1. Snapshot current distribution config

```bash
mkdir -p /tmp/cf-runbook

aws cloudfront get-distribution-config --id E2KW4F1IFBTHJY \
  > /tmp/cf-runbook/exp-before.json

jq -r '.ETag' /tmp/cf-runbook/exp-before.json > /tmp/cf-runbook/exp-etag.txt

# Save this file until the change is verified stable — it's the rollback source
```

### 2. Build the new distribution config

Replace the `CacheBehaviors.Items` array with a single `/etendo/*` behavior using `AllViewer`:

```bash
jq '
  .DistributionConfig.CacheBehaviors.Items = [{
    "PathPattern": "/etendo/*",
    "TargetOriginId": "alb-etendo-experimental",
    "TrustedSigners": { "Enabled": false, "Quantity": 0 },
    "TrustedKeyGroups": { "Enabled": false, "Quantity": 0 },
    "ViewerProtocolPolicy": "redirect-to-https",
    "AllowedMethods": {
      "Quantity": 7,
      "Items": ["HEAD","DELETE","POST","GET","OPTIONS","PUT","PATCH"],
      "CachedMethods": { "Quantity": 2, "Items": ["HEAD","GET"] }
    },
    "SmoothStreaming": false,
    "Compress": false,
    "LambdaFunctionAssociations": { "Quantity": 0 },
    "FunctionAssociations": { "Quantity": 0 },
    "FieldLevelEncryptionId": "",
    "CachePolicyId": "4135ea2d-6df8-44a3-9df3-4b5a84be39ad",
    "OriginRequestPolicyId": "216adef6-5c7f-47e4-b989-5492eafa07d3",
    "GrpcConfig": { "Enabled": false }
  }]
  | .DistributionConfig.CacheBehaviors.Quantity = 1
  | .DistributionConfig
' /tmp/cf-runbook/exp-before.json > /tmp/cf-runbook/exp-after.json

# Sanity: should print exactly /etendo/*
jq -r '.CacheBehaviors.Items[].PathPattern' /tmp/cf-runbook/exp-after.json

# Sanity: Quantity should be 1
jq -r '.CacheBehaviors.Quantity' /tmp/cf-runbook/exp-after.json
```

### 3. Apply the update

```bash
aws cloudfront update-distribution \
  --id E2KW4F1IFBTHJY \
  --if-match "$(cat /tmp/cf-runbook/exp-etag.txt)" \
  --distribution-config file:///tmp/cf-runbook/exp-after.json \
  > /tmp/cf-runbook/exp-update-result.json

jq -r '.Distribution.Status' /tmp/cf-runbook/exp-update-result.json
# Expected: InProgress
```

### 4. Wait for deployment

Typical propagation on experimental is ~20–60 seconds, occasionally longer.

```bash
while true; do
  st=$(aws cloudfront get-distribution --id E2KW4F1IFBTHJY --query 'Distribution.Status' --output text)
  echo "$(date +%H:%M:%S) status=$st"
  [ "$st" = "Deployed" ] && break
  sleep 20
done
```

### 5. Optional: invalidate cache

Because `/etendo/*` uses `CachingDisabled`, invalidation is cosmetic. Run it only if you suspect stale SPA responses were cached earlier by the default behavior for `/etendo/*` paths.

```bash
aws cloudfront create-invalidation \
  --distribution-id E2KW4F1IFBTHJY \
  --paths "/etendo/*"
```

## Verification checklist (executed on experimental 2026-04-10)

### Automated curl checks — PASSED ✅

Historical record. With the backoffice login guard applied, checks 3 (the redirect target), 4, 5 and 8 are expected to end in `404` on the public host; use "Backoffice login guard" → "Verify" instead.

| # | Check | Expected | Observed |
|---|---|---|---|
| 1 | `GET /` returns SPA from S3 | `200`, `server: AmazonS3` | `200`, `server: AmazonS3`, `x-cache: RefreshHit from cloudfront` ✅ |
| 2 | `GET /sales-order` returns SPA from S3 | `200`, `server: AmazonS3` | `200`, `server: AmazonS3`, `x-cache: RefreshHit from cloudfront` ✅ |
| 3 | `GET /etendo/` redirects to Tomcat login | `302`, `location` on viewer host | `302`, `location: https://go.experimental.etendo.cloud:443/etendo/security/Login` ✅ |
| 4 | `GET /etendo/security/Login` returns HTML from Tomcat | `200`, `content-type: text/html;charset=UTF-8`, no `server: AmazonS3` | `200`, `content-type: text/html;charset=UTF-8`, `x-cache: Miss from cloudfront` ✅ |
| 5 | `POST /etendo/sws/login` with bad creds returns JSON error | `200`, `application/json`, Etendo error body | `200`, `application/json;charset=ISO-8859-1`, `{"status":"error","message":"Invalid user name or password."}` ✅ |
| 6 | `GET /etendo/sws/mcp` returns 401 with correct `resource_metadata` URL | URL uses `go.experimental.etendo.cloud` | `www-authenticate: ... resource_metadata="https://go.experimental.etendo.cloud/etendo/sws/mcp/.well-known/oauth-protected-resource"` ✅ |
| 7 | `GET /etendo/org.openbravo.service.json.jsonrest/` returns 401 from Tomcat | `401`, not HTML from S3 | `401` (no `server: AmazonS3`) ✅ |
| 8 | `POST /etendo/sws/login` sets a session cookie scoped to the viewer host | `Set-Cookie: JSESSIONID=...; Path=/etendo; Secure; HttpOnly`, no `Domain` | `Set-Cookie: JSESSIONID=D208A3F32698AC29DF5FE8C4F3B14D80; Path=/etendo; Secure; HttpOnly` ✅ |
| 9 | `GET /etendo/webhooks/test` (no-op) returns Tomcat JSON, not S3 HTML | JSON 404 or similar from Tomcat | `404`, `content-type: application/json` ✅ |

### Browser smoke test — PENDING ⏳

Run these once a real Etendo user is available in the experimental env:

1. Open `https://go.experimental.etendo.cloud/` in an incognito / clean browser profile.
2. DevTools → Network tab → enable "Preserve log".
3. Log in with a valid user.
   - ✅ `POST /etendo/sws/go/login` → `200` with JSON body, sets the session cookie
   - ✅ No CORS errors in the Console
4. After login, navigate to at least three windows that hit different endpoints (e.g. Sales Order, Business Partner, Dashboard).
   - ✅ All `GET /etendo/meta/...` return 200 with JSON
   - ✅ All `GET /etendo/org.openbravo.*` or `/etendo/sws/neo/*` return 200 with data
   - ✅ No `server: AmazonS3` anywhere in the `/etendo/*` responses
   - ✅ Windows render data, not empty states
5. If the build exposes an MCP client, trigger it and confirm the OAuth2 discovery + SSE connection establish. Look for `GET /etendo/sws/mcp/.well-known/oauth-protected-resource` returning 200 with JSON (not HTML).
6. Refresh the browser. Session should persist (cookie round-trip works).
7. Sign out. Cookie should be cleared. Re-login should work.

## Rollback

If anything goes wrong, restore the snapshot from step 1.

```bash
# Get current ETag (it changed after the update)
aws cloudfront get-distribution-config --id E2KW4F1IFBTHJY \
  > /tmp/cf-runbook/exp-current.json
CURRENT_ETAG=$(jq -r '.ETag' /tmp/cf-runbook/exp-current.json)

# Extract the original DistributionConfig from the snapshot
jq '.DistributionConfig' /tmp/cf-runbook/exp-before.json \
  > /tmp/cf-runbook/exp-rollback.json

# Apply
aws cloudfront update-distribution \
  --id E2KW4F1IFBTHJY \
  --if-match "$CURRENT_ETAG" \
  --distribution-config file:///tmp/cf-runbook/exp-rollback.json

# Wait for Deployed
while true; do
  st=$(aws cloudfront get-distribution --id E2KW4F1IFBTHJY --query 'Distribution.Status' --output text)
  echo "$(date +%H:%M:%S) status=$st"
  [ "$st" = "Deployed" ] && break
  sleep 20
done
```

Rollback puts us back to the broken state (three narrow behaviors, everything else falling to S3). Only use if the new config causes a regression we can't quickly diagnose.

## Staging report-server (APPLIED 2026-04-16)

`/api/reports/*` and `/api/report-selectors/*` behaviors added to staging CF distribution `E2XAO6Y99940X9`.
ALB rules (priority 5/6 on :80 and :443) route those paths to `report-server-staging-tg`.
ECS service `report-server-service` running task def `report-server-staging:1` in `etendo-staging`.
SG inbound rule added: port 3001 from ALB SG `sg-0c1e24e22774d861e` to ECS SG `sg-05dfda3d85b5f0179`.

Verified: `GET /api/reports` → 9 reports, `POST /api/reports/report-order-not-shipped/render` → HTTP 200 HTML.

## report-server image builds (the April 2026 freeze)

That task definition — `report-server-staging:1`, revision **1** — was never
replaced. The image it runs bakes `artifacts/` in at build time, so every
server-rendered report kept emitting its April 2026 template for months.

It went unnoticed because the sidebar and the render are fed by two different
paths:

| What | Endpoint | Source | Refreshed |
|---|---|---|---|
| Report catalog + sidebar | `GET /api/reports` | static S3 object, regenerated by `sf-generate-reports-manifest` | every push |
| Rendered report | `POST /api/reports/:id/render` | ECS `report-server`, `artifacts/` baked into the image | never |
| Report data for the interactive view (ETP-6080) | `POST /api/reports/:id/query` | ECS `report-server`, same image and `/api/reports/*` behavior as the render | never |

So a new filter or section appeared on the server the same day it was merged,
while the report itself still rendered April's columns. Nothing errored.

Two traps to know about before touching this:

1. **`force-new-deployment` changes nothing.** It relaunches the same image. The
   task definition has to point at a new image, which is why the CI job below
   deploys by commit-SHA tag and registers a fresh revision.
2. **Neither repo can build the image alone.** Since the 2026-07-01 split,
   `tools/report-server/` lives in `schema_forge_core` while `artifacts/` stays
   in `etendo_schema_forge`; the core's own `artifacts/` holds two stray test
   fixtures and no templates. Building from the core alone yields a container
   that answers every render with a 500 (`ENOENT` on `template.hbs` — there is
   no generic fallback in that code path).

   Related: `server.js` gained a `../../cli/src/report-descriptor.js` import on
   2026-08-20 (ETP-4899) that the Dockerfile did not copy until now — that build
   would have crashed at startup with `ERR_MODULE_NOT_FOUND`.
   `scripts/assemble-report-server-context.sh` now scans `server.js` for
   relative imports and fails the build if one is missing from the context, so
   this pairing cannot drift silently again.

3. **The canonical helper module does not import the way this tree can
   resolve.** `templates/reports/helpers/report-html-helpers.js` lives in this
   repo (its copy wins the precedence above) and imports `report-i18n` from the
   published `@etendo-ai/schema-forge-cli` package — which this image does
   not install (`tools/report-server/package.json` has three deps). Since
   ETP-5013 (2026-08-28) every image built from this context therefore died on
   startup with `ERR_MODULE_NOT_FOUND: Cannot find package
   '@etendo-ai/schema-forge-cli'`, answering no request at all, and nothing
   caught it because the deploy job's steps are skipped while its AWS variables
   are unset (ETP-4910). The assembly now rewrites that single import to
   `../../../cli/src/report-i18n.js` — the mirror variant the cross-repo parity
   contract allows, resolvable because `cli/src` is in this context — and fails
   the assembly if any helper still names the package.

### Building and deploying

`deploy-report-server` in `.github/workflows/deploy-staging.yml` runs on the same
trigger as the SPA deploy: it checks out both repos, assembles the combined
context, builds, **boots the image in the runner and asserts every artifact in
it is byte-identical to the checkout**, then pushes to ECR and registers a new
task definition revision. The verification runs before the push, so a stale or
non-booting image never reaches ECR — and it needs no NEO credentials.

Locally, the same chain is `make report-server-verify` (also
`report-server-context` and `report-server-image`). `CORE_DIR` defaults to
`../schema_forge_core`.

**`templates/` precedence (do not reorder).** Both repos ship
`templates/reports/`, and they differ: this repo's `report-html-helpers.js`
carries the ETP-4898 `-0,00` guard and its `base.css` the tfoot padding and
numeric header alignment fixes. `server.js` imports the helpers and reads
`base.css` from the assembled tree, so this repo's copy must be copied last and
win. Taking the core's copy would silently reintroduce a fixed rendering bug.

### Configuration required

The job is inert until these are set, and warns on every run while they are
missing rather than failing the pipeline (the coordinates were never captured in
code — the service was stood up by hand in April 2026):

| Kind | Name |
|---|---|
| Variable | `ECR_REPOSITORY_REPORT_SERVER` |
| Variable | `ECS_CLUSTER_STAGING` / `ECS_CLUSTER_PRODUCTION` / `ECS_CLUSTER_EXPERIMENTAL` |
| Variable | `ECS_SERVICE_REPORT_SERVER` (staging: `report-server-service`) |
| Secret | `CORE_REPO_TOKEN` — read access to `etendosoftware/schema_forge_core` |

The existing `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` are reused, but were
only ever exercised against S3 and CloudFront — they also need `ecr:PutImage`,
`ecs:RegisterTaskDefinition`, `ecs:UpdateService` and `ecs:DescribeServices`.

Still open: **whether experimental has its own `report-server`.** The
experimental behaviors table above lists no `/api/reports/*` route to the ALB,
yet renders do reach a server there. Confirm from the console before enabling
the job for that environment.

## Staging /etendo/* replication (BLOCKED on full experimental browser smoke test)

**Do not run** until every item in the browser smoke test on experimental is ticked.

The change is identical except for a few substitutions. Nothing else varies — the managed policy IDs are the same across distributions.

### Substitutions

| Placeholder | Experimental value | Staging value |
|---|---|---|
| Distribution ID | `E2KW4F1IFBTHJY` | `E2XAO6Y99940X9` |
| Target origin id | `alb-etendo-experimental` | `alb-etendo-staging` |
| Target group (pre-flight check) | `etendo-core-experimental-tg` | `etendo-core-tg` |
| Viewer domain (verification) | `go.experimental.etendo.cloud` | `go.staging.etendo.cloud` |

### Staging-specific notes

1. **Staging has an extra `/jsreport/*` behavior** routing to `jsreport-tg`. It's independent of `/etendo/*` and must be preserved. The runbook below does that automatically by only replacing the `/etendo/*` behaviors.
2. **Staging ALB HTTP :80 listener** routes by default to `etendo-core-tg`. No host-header rules on :80. Behavior is symmetric with experimental.
3. **Staging ALB :443 listener** has a `host=reports.staging.etendo.cloud → jsreport-tg` rule and a default to `etendo-core-tg`. CloudFront talks to :80 not :443, so those rules don't interfere.

### Staging runbook (run after experimental is fully verified)

```bash
export AWS_PROFILE=go
export AWS_REGION=eu-west-3

# Pre-flight
aws elbv2 describe-target-health \
  --target-group-arn arn:aws:elasticloadbalancing:eu-west-3:278186107973:targetgroup/etendo-core-tg/06d412ceb0efa6ca \
  --query 'TargetHealthDescriptions[*].TargetHealth.State' --output text
# Expected: healthy

mkdir -p /tmp/cf-runbook
aws cloudfront get-distribution-config --id E2XAO6Y99940X9 \
  > /tmp/cf-runbook/stg-before.json
jq -r '.ETag' /tmp/cf-runbook/stg-before.json > /tmp/cf-runbook/stg-etag.txt

# Build new config: remove /etendo/etendo_sf/*, /etendo/sws/*, /etendo/webhooks/* — keep everything else (/jsreport/* stays) — add /etendo/* at the end.
jq '
  .DistributionConfig.CacheBehaviors.Items = (
    (.DistributionConfig.CacheBehaviors.Items
      | map(select(.PathPattern != "/etendo/etendo_sf/*"
                and .PathPattern != "/etendo/sws/*"
                and .PathPattern != "/etendo/webhooks/*")))
    + [{
        "PathPattern": "/etendo/*",
        "TargetOriginId": "alb-etendo-staging",
        "TrustedSigners": { "Enabled": false, "Quantity": 0 },
        "TrustedKeyGroups": { "Enabled": false, "Quantity": 0 },
        "ViewerProtocolPolicy": "redirect-to-https",
        "AllowedMethods": {
          "Quantity": 7,
          "Items": ["HEAD","DELETE","POST","GET","OPTIONS","PUT","PATCH"],
          "CachedMethods": { "Quantity": 2, "Items": ["HEAD","GET"] }
        },
        "SmoothStreaming": false,
        "Compress": false,
        "LambdaFunctionAssociations": { "Quantity": 0 },
        "FunctionAssociations": { "Quantity": 0 },
        "FieldLevelEncryptionId": "",
        "CachePolicyId": "4135ea2d-6df8-44a3-9df3-4b5a84be39ad",
        "OriginRequestPolicyId": "216adef6-5c7f-47e4-b989-5492eafa07d3",
        "GrpcConfig": { "Enabled": false }
      }])
  | .DistributionConfig.CacheBehaviors.Quantity = (.DistributionConfig.CacheBehaviors.Items | length)
  | .DistributionConfig
' /tmp/cf-runbook/stg-before.json > /tmp/cf-runbook/stg-after.json

# Sanity: should show /jsreport/* first (if present), then /etendo/* last
jq -r '.CacheBehaviors.Items[].PathPattern' /tmp/cf-runbook/stg-after.json

# Apply
aws cloudfront update-distribution \
  --id E2XAO6Y99940X9 \
  --if-match "$(cat /tmp/cf-runbook/stg-etag.txt)" \
  --distribution-config file:///tmp/cf-runbook/stg-after.json \
  > /tmp/cf-runbook/stg-update-result.json

jq -r '.Distribution.Status' /tmp/cf-runbook/stg-update-result.json

# Wait for Deployed
while true; do
  st=$(aws cloudfront get-distribution --id E2XAO6Y99940X9 --query 'Distribution.Status' --output text)
  echo "$(date +%H:%M:%S) status=$st"
  [ "$st" = "Deployed" ] && break
  sleep 20
done

# Re-run the same 9 curl checks from the experimental verification section,
# swapping the hostname to go.staging.etendo.cloud.
```

Rollback for staging uses the same pattern as experimental: restore `stg-before.json`'s `DistributionConfig` with the current ETag.

## OAuth2 / MCP discovery — root URLs, CloudFront path rewrites

### Goal

From a client's point of view (Claude Desktop, any MCP / OAuth2 client, a human reading the runbook), the URLs that matter live at the **host root** of the viewer domain:

```
https://go.experimental.etendo.cloud/mcp                                    # MCP endpoint — what the user pastes into the agent
https://go.experimental.etendo.cloud/authorize                              # SPA consent page (React Router)
https://go.experimental.etendo.cloud/oauth2/token                           # OAuth2 token endpoint
https://go.experimental.etendo.cloud/oauth2/register                        # OAuth2 DCR endpoint
https://go.experimental.etendo.cloud/.well-known/oauth-protected-resource   # RFC 9728
https://go.experimental.etendo.cloud/.well-known/oauth-authorization-server # RFC 8414
https://go.experimental.etendo.cloud/.well-known/openid-configuration
```

None of these reference the Tomcat context path `/etendo`. That prefix is **backend config** (configurable via `bbdd.context` in Etendo), can vary per deployment, and must never leak into anything static that ships with the SPA or the discovery documents. Baking it in would couple every deploy to the backend context name and break the moment someone changes it.

### Edge layout

1. **Static discovery assets** — the SPA build emits three JSON files to `dist/.well-known/` with absolute URLs built from `VITE_PUBLIC_ORIGIN`. S3 serves them via the default `*` behavior.
2. **SPA routes** — `/authorize` is a React Router route inside the SPA, served by the default S3 behavior that falls back to `index.html`.
3. **Backend endpoints** — `/mcp` and `/oauth2/*` are CloudFront behaviors pointed at the ALB. A CloudFront Function running at viewer-request rewrites the URI to the real Tomcat path *after* the behavior has matched, so the backend sees its native `/etendo/sws/mcp` and `/etendo/oauth2/*` paths.

### Path rewrites (CloudFront Function)

**File:** `infra/cloudfront-functions/etendo-path-rewrite.js` (the file is the source of truth; its test is `scripts/__tests__/cloudfront-path-rewrite.test.js`).

It rewrites `/mcp` → `/etendo/sws/mcp` and `/oauth2/*` → `/etendo/oauth2/*`, and refuses the backoffice login paths (see "Backoffice login guard"). It runs on viewer-request on the `/mcp`, `/oauth2/*` and `/etendo/*` behaviors. CloudFront Functions run in ~1ms with no cold start and cost ~$0.10 per million invocations — trivial compared to the alternatives (Lambda@Edge, an extra ALB listener rule per environment, or rebuilding the SPA with the backend context path baked in).

`/authorize` is **not** rewritten — it's an SPA route, served by the default behavior. React Router handles it client-side.

### Dev parity

In local dev the same mapping happens through Vite — `server.proxy` forwards `/oauth2` and `/sws` to `ETENDO_URL`, and the `mcp-retry-proxy` plugin handles `/mcp` → `/sws/mcp`. So the SPA can use the same root URLs everywhere without special-casing dev vs prod. `mcpWellKnownPlugin` uses the request `Host` header in dev middleware to build payloads against `http://localhost:3100`.

### `mcpWellKnownPlugin` → `buildWellKnownPayloads(base)`

Lives in `tools/app-shell/vite.config.js`. Single source of truth for the three discovery documents. Takes a `base` origin (e.g. `https://go.experimental.etendo.cloud`) and returns payloads where every URL is root-relative to that base. Used in two places:

- **Dev middleware** (`configureServer`) — answers `/.well-known/*` dynamically from the request `Host` header.
- **Build hook** (`generateBundle`) — emits static assets into `dist/.well-known/` using `process.env.VITE_PUBLIC_ORIGIN`. Fails the build with a clear error if `VITE_PUBLIC_ORIGIN` is not a valid absolute origin.

Key fields:

```jsonc
// oauth-protected-resource
{
  "resource":               "https://go.experimental.etendo.cloud/mcp",
  "authorization_servers": ["https://go.experimental.etendo.cloud"]
}

// oauth-authorization-server
{
  "issuer":                 "https://go.experimental.etendo.cloud",
  "authorization_endpoint": "https://go.experimental.etendo.cloud/authorize",  // SPA route
  "token_endpoint":         "https://go.experimental.etendo.cloud/oauth2/token",
  "registration_endpoint":  "https://go.experimental.etendo.cloud/oauth2/register"
}
```

### Deploy workflow

`.github/workflows/deploy-staging.yml` owns three things for discovery:

1. `target` step outputs `public_origin` per branch:
   - `develop` → `https://go.staging.etendo.cloud`
   - `epic/ETP-3504` → `https://go.experimental.etendo.cloud`
2. `Build app-shell` step exports `VITE_PUBLIC_ORIGIN` so the plugin can emit absolute URLs.
3. S3 sync now has a dedicated `.well-known/*` upload step:
   - The first `aws s3 sync` (immutable / long-cache) **excludes** `.well-known/*`. A rollback or endpoint change must not leave stale metadata pinned in edge caches for a year.
   - A third `aws s3 sync` uploads only `dist/.well-known/` to `s3://.../.well-known/` with `--cache-control "no-cache, no-store, must-revalidate"` and `--content-type "application/json"`. The content type is critical: these files have no extension, so without it S3 serves them as `application/octet-stream` and strict MCP / OAuth2 clients refuse to parse them.

### Codex adversarial review — findings resolved

An adversarial review of the first iteration (static assets + nested `/etendo/*` URLs in the payloads) flagged three issues. All three are resolved by the current design.

| # | Finding (first iteration) | Fix |
|---|---|---|
| 1 | [high] `authorization_endpoint` pointed to a non-existent backend path (`/etendo/oauth2/authorize`). Strict RFC 8414 clients would hit it and get whatever Tomcat decides, not the SPA consent screen. | `authorization_endpoint` now points to `/authorize`, which is a React Router route in the SPA (`AuthorizePage.jsx`) and served by the default S3 behavior. |
| 2 | [high] `.well-known/*` were covered by the long-cache `aws s3 sync` with `max-age=31536000, immutable`. Stale metadata would pin to CDN edges and clients for a year after any rollback. | First sync now `--exclude ".well-known/*"`. A dedicated third sync uploads them with `no-cache, no-store, must-revalidate` and explicit `application/json`. |
| 3 | [medium] Local dev discovery was broken — payloads advertised `/etendo/*` paths but Vite only proxies `/sws`, `/oauth2`, `/webhooks` at root (plus `mcp-retry-proxy` for `/mcp`). | Payloads now advertise root-relative URLs (`/mcp`, `/authorize`, `/oauth2/*`), which match the dev proxy exactly. Dev and prod use the same URL shape. |

### `oauth-discovery-war/` deleted

Removed the untracked Java WAR that was attempting to serve `.well-known/*` at Tomcat root context. Never committed, never deployed, and the static SPA asset path is simpler (no Tomcat, no extra CloudFront behavior, no Host-header gymnastics).

### Remaining backend follow-up

The `www-authenticate` header that the MCP server in `com.etendoerp.go` sends on 401 still points to the **nested** path (`resource_metadata="${base}/etendo/sws/mcp/.well-known/oauth-protected-resource"`). Per RFC 9728 it should point to the **root** URL now that we serve it there:

```
resource_metadata="${base}/.well-known/oauth-protected-resource"
```

Until that lands, clients that parse `resource_metadata` from the challenge will still hit the nested URL — which still works today because the backend also serves it at `/etendo/sws/mcp/.well-known/*`. So no client is broken, but strict RFC 9728 behavior is only achieved once the backend is updated.

### Verification after the SPA + CloudFront redeploy

```bash
# --- Root discovery assets: JSON from S3 with correct content type ---
curl -sI https://go.experimental.etendo.cloud/.well-known/oauth-protected-resource \
  | grep -iE 'HTTP|content-type|cache-control|server'
# Expected:
#   HTTP/2 200
#   content-type: application/json
#   cache-control: no-cache, no-store, must-revalidate
#   server: AmazonS3

curl -s https://go.experimental.etendo.cloud/.well-known/oauth-protected-resource | jq .
# Expected:
#   "resource": "https://go.experimental.etendo.cloud/mcp"
#   "authorization_servers": ["https://go.experimental.etendo.cloud"]

curl -s https://go.experimental.etendo.cloud/.well-known/oauth-authorization-server | jq .
# Expected:
#   "authorization_endpoint": "https://go.experimental.etendo.cloud/authorize"
#   "token_endpoint":         "https://go.experimental.etendo.cloud/oauth2/token"
#   "registration_endpoint":  "https://go.experimental.etendo.cloud/oauth2/register"

# --- Root MCP endpoint: routed through CloudFront Function to backend ---
curl -sI https://go.experimental.etendo.cloud/mcp \
  | grep -iE 'HTTP|www-authenticate|server'
# Expected: 401 from Tomcat (no server: AmazonS3), www-authenticate header present.

# --- Root OAuth2 endpoints: routed through CloudFront Function to backend ---
curl -sI https://go.experimental.etendo.cloud/oauth2/token | grep -iE 'HTTP|server'
# Expected: 4xx from Tomcat (method/params missing), no server: AmazonS3.

# --- SPA consent route still served from S3 ---
curl -sI https://go.experimental.etendo.cloud/authorize | grep -iE 'HTTP|content-type|server'
# Expected: 200, text/html, server: AmazonS3 (React Router picks it up client-side).
```

## Appendix A — Why Option A (same-origin), not Option B (cross-origin)

Option B was rejected because it required all of this extra work just to re-create same-origin semantics:

- A new DNS record for `etendo.experimental.etendo.cloud` (we don't have Route53 permissions on this profile).
- A new ALB listener rule with host-header match.
- A rebuild of the SPA with an absolute `VITE_API_BASE` (touching `.env.production` and `.github/workflows/deploy-staging.yml`, per-environment branching).
- A CORS filter in the Etendo Tomcat webapp with an explicit `Access-Control-Allow-Origin` (no wildcards, because the SPA uses `credentials: 'include'`).
- `SameSite=None; Secure` on `JSESSIONID` via Tomcat `context.xml` — requires a backend redeploy.
- Increased ALB idle timeout for MCP SSE streams.
- Preflight handling for every fetch with `Authorization` / `Content-Type: application/json`.

Option A as applied here needs: **one CloudFront behavior**. Zero backend changes. Zero SPA changes. Zero DNS changes. Zero CORS. Same-origin cookies.

## Appendix B — Files on disk after the rollout

Under `/tmp/cf-runbook/` on the machine that ran the change:

| File | Purpose |
|---|---|
| `exp-before.json` | Snapshot *before* any change — **rollback source** for experimental |
| `exp-etag.txt` | ETag at snapshot time |
| `exp-after.json` | Generated new `DistributionConfig` (single `/etendo/*` behavior) |
| `exp-update-result.json` | API response from the update call |

Equivalent `stg-*.json` files will exist after the staging replication.

## Change log

- **2026-04-10 14:42 UTC-3** — Applied to experimental `E2KW4F1IFBTHJY`. Initial plan was to add `/etendo/*` alongside the three existing behaviors. First iteration used `AllViewerExceptHostHeader` which exposed the Tomcat-absolute-URL issue (Location and MCP `resource_metadata` pointing to the ALB DNS). Switched the new behavior to `AllViewer` to forward Host — redirects fixed. Then collapsed the three pre-existing narrow behaviors into the single `/etendo/*` catch-all so Host forwarding applies uniformly — MCP `resource_metadata` URL now uses the correct viewer host. Automated curl checks green. Browser smoke test pending.
- **2026-04-10 (later)** — First iteration of root-level discovery: `mcpWellKnownPlugin` in `tools/app-shell/vite.config.js` got a `generateBundle` hook emitting static RFC 9728 / RFC 8414 docs to `dist/.well-known/` from `VITE_PUBLIC_ORIGIN`. Untracked `oauth-discovery-war/` deleted.
- **2026-04-10 (rework after Codex adversarial review)** — Three issues flagged and resolved:
  - Payloads reshaped to use **root URLs** with no `/etendo` prefix anywhere. The Tomcat context path is backend config and can change per deployment — it must never leak into static frontend files. `authorization_endpoint` now points to the SPA route `/authorize` (served by S3 + React Router), not a non-existent backend path.
  - New CloudFront Function `etendo-path-rewrite` at `infra/cloudfront-functions/etendo-path-rewrite.js` rewrites `/mcp` → `/etendo/sws/mcp` and `/oauth2/*` → `/etendo/oauth2/*` on viewer-request. Two new CloudFront behaviors (`/mcp`, `/oauth2/*`) attach it and point at the ALB. Same-origin mapping from dev (Vite proxy + `mcp-retry-proxy`) now matches prod exactly.
  - `.github/workflows/deploy-staging.yml`: the long-cache `aws s3 sync` now excludes `.well-known/*`, and a dedicated third sync uploads `.well-known/*` with `no-cache, no-store, must-revalidate` and `content-type: application/json`. Fixes both stale-metadata-pinning and the missing JSON content type on extensionless files.
  - Backend follow-up (not blocking this repo): `com.etendoerp.go` MCP server should eventually emit the root-level `resource_metadata` URL in `www-authenticate` challenges.
- **Staging replication:** blocked pending browser smoke test on experimental *and* the same CloudFront Function + new behaviors being applied there. See staging section for the updated command set.
