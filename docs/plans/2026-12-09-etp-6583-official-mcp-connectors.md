# ETP-6583 — Etendo GO MCP as an official connector in Claude and ChatGPT

Status: investigation (2026-12-09). Scope: publish the Etendo GO MCP server
(`https://app.etendo.ai/mcp`, `com.etendoerp.go`) in the Anthropic Connectors Directory
(claude.ai, Claude Desktop, mobile, Cowork) and the OpenAI plugin directory (ChatGPT, Codex).

Every vendor requirement below links its source. Every claim about our server cites the code or
a live probe against production made on 2026-12-09.

## 1. Summary

| Platform | Technical gap | Blocking item | Estimated effort |
|---|---|---|---|
| Claude (claude.ai, Desktop, mobile) | Small: OAuth discovery, DCR, PKCE, refresh rotation and tool annotations already work | Listing material (privacy policy, public docs, icon) and a demo tenant | ~1–2 weeks |
| Claude Desktop (local `.mcpb`) | Not applicable | Directory no longer accepts MCPB; Desktop uses the same remote connector | 0 |
| ChatGPT / Codex | Medium to large | Guideline 6.2.b forbids a generic executor driven by discovery; our tools take a `spec` argument | ~1 week to submit; +3–6 weeks if review requires per-operation tools |

Recommendation: submit to Claude first; prepare the ChatGPT package in parallel and let its
automated scan tell us whether the generic tool surface is accepted before building anything for it.

## 2. What we already have (verified)

| Requirement (MCP authorization spec 2025-11-25) | State | Evidence |
|---|---|---|
| Streamable HTTP, POST JSON-RPC, `GET` answers 405 | ✅ | `McpServlet.doGet`; protocol versions `2024-11-05` … `2025-11-25` plus `2026-07-28` (`McpProtocolVersion`) |
| `401` + `WWW-Authenticate: Bearer resource_metadata=…` | ✅ | Live: `POST /sws/mcp` without token → `401`, `resource_metadata="https://app.etendo.ai/mcp/.well-known/oauth-protected-resource"` |
| Protected resource metadata (RFC 9728), `resource` = `https://app.etendo.ai/mcp` | ✅ | Served at `/.well-known/oauth-protected-resource`, `/…/mcp` and `/mcp/.well-known/…` |
| Authorization server metadata (RFC 8414) | ✅ | `/.well-known/oauth-authorization-server[/etendo/oauth2]` → issuer `https://app.etendo.ai/etendo/oauth2` |
| Dynamic Client Registration (RFC 7591), public client | ✅ | `OAuth2Servlet.handleRegister`; live probe registered `https://claude.ai/api/mcp/auth_callback` → `201` |
| PKCE S256 mandatory, advertised | ✅ | `handleAuthorizeGet` rejects missing/non-S256 challenge |
| Refresh-token rotation, `invalid_grant` | ✅ | `handleRefreshTokenGrant` revokes the old pair (`OAuth2Servlet.java:1705`) |
| Token endpoint accepts form-urlencoded | ✅ | `OAuth2Servlet.java:436` (form and JSON) |
| Consent screen shows the redirect URI | ✅ | `AuthorizePage.jsx:206` (schema_forge_core) |
| Tool `title` + `readOnlyHint`/`destructiveHint`/`idempotentHint`/`openWorldHint` on every tool | ✅ | `McpToolAnnotations`, `McpToolTitles` |
| Read and write split into separate tools | ✅ | `etendo_list/get` vs `etendo_create/update/delete/action` |
| Multi-tenant over one URL | ✅ | One server; tenant/role come from the user that signs in → "Universal URL" in both portals |

## 3. Claude (claude.ai, Claude Desktop, mobile, Cowork)

### 3.1 Requirements

Sources: [submission](https://claude.com/docs/connectors/building/submission),
[review criteria](https://claude.com/docs/connectors/building/review-criteria),
[authentication](https://claude.com/docs/connectors/building/authentication),
[Software Directory Policy](https://support.claude.com/en/articles/13145358-anthropic-software-directory-policy).

- **Who submits:** any paid Claude plan, at `claude.ai/directory/manage` → *MCP connector*.
- **Portal steps:** Connection (URL), Tools (synced, flagged if annotations are missing), Listing
  (name ≤100, one-liner ≤200, description ≤2000, 1–5 categories, docs URL, privacy policy URL,
  support contact, icon, permanent slug), Use cases, Company, Authentication, Data handling,
  Test & launch, 7 compliance acknowledgments.
- **Auth:** OAuth 2.0 via DCR (default), CIMD, or Anthropic-held confidential client. Callback
  `https://claude.ai/api/mcp/auth_callback`; Claude Code uses a loopback redirect on any port.
  `client_credentials` is not supported (only user-consented flows). Discovery/registration/token
  answer in ≤10 s, refresh ≤30 s. Traffic comes from `160.79.104.0/21` (WAF allowlist).
- **Tool rules:** title + read-only/destructive hint, names ≤64 chars, descriptions describe the
  tool and must not instruct the model how to behave, call unrequested tools, or pull instructions
  from external sources. Actionable errors, reasonably sized responses, no collection of
  conversation data beyond the tool's need.
- **Not accepted:** connectors that transfer money or financial assets.
- **Review:** automatic scan → listed as *Community*; may be escalated to *Verified*, where a
  reviewer emails for test access (populated demo account).
- **Desktop:** desktop-extension (MCPB) listings are deprecated; Claude Desktop, mobile and Cowork
  use the same remote connector. No `.mcpb` is needed.

### 3.2 Gaps

| # | Gap | Severity | Evidence / fix |
|---|---|---|---|
| C1 | Root `/.well-known/openid-configuration` contradicts the RFC 8414 document: issuer `https://app.etendo.ai`, `authorization_endpoint` `https://app.etendo.ai/authorize`, `token_endpoint` `/oauth2/token`, a `jwks_uri` | Medium | Static assets emitted by `tools/app-shell/vite.config.js` (`generateBundle`). A client that falls back to OIDC discovery sees an issuer that does not match the one in protected-resource metadata. Generate all `.well-known` files from one source, or drop `openid-configuration` (we are not an OIDC provider) |
| C2 | No CIMD (`client_id_metadata_document_supported`) | Low (DCR works) | Anthropic recommends CIMD or Anthropic-held creds for high-traffic listings because DCR creates one client row per fresh connection. Short term: create a confidential client for Claude (`oauth_anthropic_creds`). Medium term: CIMD |
| C3 | DCR hygiene: public, unauthenticated endpoint with no rate limit and no cleanup of unused clients | Medium | `handleRegister` inserts into `etgo_oauth2_client` on every call. Add rate limiting per IP, a cap on `client_name` length, and a job that deactivates DCR clients with no token after N days |
| C4 | Loopback redirects matched exactly, port included | Low | `OAuth2ClientPolicy.isRegisteredRedirectUri` uses `equals`. Works with DCR (Claude Code registers its port); breaks Claude Code with CIMD. RFC 8252 §7.3: ignore the port for `127.0.0.1`/`localhost` |
| C5 | No `offline_access` scope advertised | Info | We issue refresh tokens anyway, so this does not break; listed for awareness |
| C6 | Annotation review: `etendo_get_document_pdf` is marked read-only but may generate and store the PDF as an attachment; `etendo_feedback` asks the model to report its experience | Low | Confirm `get_document_pdf` side effects; reword `etendo_feedback` so it describes the tool and does not tell the model how to behave (review criterion "prompt-injection patterns") |
| C7 | Description audit of the 30 tools and `etendo_how_to` against "don't tell Claude how to behave" | Low–medium | Several descriptions contain imperatives ("Call X first", "Read the record first"). Referring to our own tools is fine; behavioural steering is not. One pass to rephrase as facts |
| C8 | Money-transfer policy | To confirm | Registering a payment in the ERP is bookkeeping, not a transfer. Verify no tool initiates a real bank transfer (bank connection, SEPA remittance submission). If one does, exclude it from the public connector |
| C9 | Listing material missing | Blocking | Public privacy policy covering what the MCP returns and the `ETGO_MCP_USAGE` telemetry; public setup doc (help-center article); support contact; square icon; company contact |
| C10 | Demo tenant for Verified review | Blocking for Verified | A tenant on `app.etendo.ai` with realistic data, a user with no MFA, stable credentials |
| C11 | Anthropic egress `160.79.104.0/21` must reach `/.well-known/*`, `/etendo/oauth2/*` and `/mcp` | To confirm | Check the WAF/CDN in front of `app.etendo.ai` |

## 4. ChatGPT and Codex (OpenAI plugin directory)

### 4.1 Requirements

Sources: [submit plugins](https://developers.openai.com/plugins/deploy/submission),
[MCP server review](https://developers.openai.com/plugins/deploy/app-review),
[plugin guidelines](https://developers.openai.com/plugins/plugin-guidelines).

- **Packaging:** what used to be "Apps / connectors" is now a **plugin**: a ZIP with `plugin.json`
  (listing, review cases, countries, translations), `mcp.json` with the remote server and
  `extensions["com.openai"].auth` (`type: oauth`, `authorizationUrl`, `tokenUrl`,
  `registrationUrl`, `client.mode: dcr` | `cimd` | `provided`), four icons, optional skills.
  One published plugin serves ChatGPT and Codex.
- **Identity:** OpenAI organization with **business verification** under the publishing name;
  `api.apps.write` permission. Projects with **EU data residency cannot submit** MCP plugins.
- **Domain verification:** serve the challenge token as plain text at
  `https://app.etendo.ai/.well-known/openai-apps-challenge`.
- **Review material:** demo account (no MFA, no email/SMS codes, reachable from the internet,
  sample data), **5 positive and 3 negative test cases**, **video walkthrough**, release notes,
  privacy policy, support contact.
- **Auth limits:** no API keys or fixed bearer tokens for public plugins.
- **Tool rules:** explicit `readOnlyHint`, `destructiveHint`, `openWorldHint` on every tool;
  any state change (including queued jobs, logs, uploads, emails) is `readOnlyHint:false`;
  irreversible sends are destructive. Responses must not leak unnecessary PII, internal ids,
  trace/session ids or secrets.
- **Guideline 6.2.b:** *"Expose each model-callable operation as a separate tool … Do not use
  discovery, operation selection, or schema fetching with a generic executor to enable operations
  not individually exposed for review."*
- **Lifecycle:** OpenAI rescans the server daily; new or changed tools go live only after automated
  checks; the server origin cannot change after publication.
- **Testing before submission:** custom MCP server in ChatGPT developer mode.

### 4.2 Gaps

All Claude gaps C1–C3, C6–C11 also apply. Specific to OpenAI:

| # | Gap | Severity | Notes |
|---|---|---|---|
| O1 | **Generic executor** (6.2.b): `etendo_create/update/list/action` take a `spec`/`action` found through `etendo_discover`/`etendo_schema` | **Blocking risk** | The core of our design. Options: (a) submit as is and appeal: each tool is one kind of operation with a fixed contract; (b) enumerate the allowed `spec` values in each tool's input schema so the reviewed surface is explicit; (c) a curated public toolset of per-operation tools (`list_sales_invoices`, `create_sales_order`, `complete_document`…) generated from the specs, served only to the plugin. Start with (b), keep (c) as fallback |
| O2 | Annotation strictness: `etendo_feedback`, `etendo_request_*_upload`, `etendo_create` are additive writes (OK), but anything that writes telemetry or queues a job must be `readOnlyHint:false`; `etendo_get_document_pdf` if it stores a PDF | Medium | Same audit as C6 under OpenAI's stricter wording |
| O3 | Response hygiene: ids, `updated` timestamps, user names and emails in records | Medium | Audit realistic calls; strip what the request does not need or disclose it in the privacy policy |
| O4 | Business verification of FUTIT SERVICES, S.L. on the OpenAI platform; a project without EU data residency | Blocking (admin) | Owner action on the OpenAI organization |
| O5 | `/.well-known/openai-apps-challenge` | Small | Same static-asset mechanism as the other `.well-known` files (or nginx) |
| O6 | Plugin package: `plugin.json`, `mcp.json`, icons, test cases, video | Small–medium | Can reuse `etendo_how_to` content as a skill |

## 5. Proposed follow-up tasks

| Task | Repo | Platform | Size |
|---|---|---|---|
| T1. Single source for all `.well-known` documents; remove or align `openid-configuration` (C1) | schema_forge (+ go) | both | S |
| T2. DCR rate limit, field limits, cleanup of unused DCR clients (C3) | com.etendoerp.go | both | S |
| T3. Port-agnostic loopback redirect match (C4) | com.etendoerp.go | Claude Code | XS |
| T4. Confidential OAuth client for Claude (`oauth_anthropic_creds`); CIMD later (C2) | com.etendoerp.go | Claude | S / M |
| T5. Tool description and annotation audit against both review policies (C6, C7, O2) | com.etendoerp.go | both | S |
| T6. Response PII/internal-id audit (O3) | com.etendoerp.go | both | M |
| T7. Confirm no tool executes real money transfers (C8) | — | both | XS |
| T8. Public privacy policy and help-center setup article for the connector (C9) | product / legal | both | M (non-dev) |
| T9. Demo tenant with sample data and no-MFA reviewer user (C10) | ops | both | S |
| T10. WAF allowlist check for Anthropic egress (C11) | ops | Claude | XS |
| T11. Submit to the Anthropic Connectors Directory | — | Claude | S |
| T12. OpenAI business verification + non-EU-residency project (O4) | admin | ChatGPT | — |
| T13. Domain challenge file (O5) and plugin ZIP with test cases and video (O6) | schema_forge | ChatGPT | S |
| T14. Enumerate `spec` values in tool schemas; upload and read the automated findings (O1-b) | com.etendoerp.go | ChatGPT | M |
| T15. Only if T14 is rejected: curated per-operation toolset for the public plugin (O1-c) | com.etendoerp.go | ChatGPT | L |

Order: T7, T1, T3, T5, T10 → T8, T9 → T11 (Claude). In parallel T12 → T13, T14 → submit to
OpenAI → T15 only on rejection.

## 6. Open questions

- Public listing name: "Etendo" (both vendors reject a name with "MCP" appended).
- Which scopes the public connector requests by default: `etendo:*` today; a narrower default
  (`etendo:read etendo:write etendo:process`) eases the permissions disclosure.
- Whether self-hosted or regional Etendo instances should be offered later. That needs a
  **URL pattern** listing, which Anthropic publishes only with the Verified label.

## 7. Side effect of this investigation

The DCR probe on 2026-12-09 registered one public client on production: `client_id`
`etgo-91ea320780405814`, name `probe-ETP-6583`. It has no tokens and can be deactivated.

## 8. Infrastructure change log (reversible)

Every change made outside the repositories, newest last, with how to undo it. Snapshots and
payloads live in `docs/plans/etp-6583-waf/`. AWS account `278186107973`, region `eu-west-3`,
CLI profile `go`.

### 8.1 Rate rule for dynamic client registration — `etendo-waf-non-prod` (2026-12-09)

- **Why.** `AllowOAuth2Endpoints` (an Allow on `/etendo/oauth2/`) ends evaluation, so nothing
  limits `POST /etendo/oauth2/register`. A rule must sit before it to count or block.
- **What.** New rule `RateLimitOAuth2Register`, priority 1, action **Count** (blocks nothing):
  rate-based, 100 requests / 300 s per `X-Forwarded-For` IP (fallback NO_MATCH), scoped to
  `UriPath STARTS_WITH /etendo/oauth2/register` AND method `POST`; metric
  `etendo-nonprod-oauth2-register-rate`. Every existing rule moves down one priority and is
  otherwise byte-identical (checked with a `jq` diff before applying). ACL-level fields
  (default action, description, visibility, `OnSourceDDoSProtectionConfig`) are copied from
  the snapshot.
- **Files.** `non-prod-before.json` (snapshot, `get-web-acl` output), `new-rule.json`,
  `non-prod-update.json` (the exact `update-web-acl` input).
- **Evidence that motivated the limit.** WAF logs, 30 days on production: peak 3 registrations
  per IP per 5 min (2 from Anthropic's egress `160.79.104.0/21`), 145 in total, 110 of them
  from claude.ai.
- **Rollback.** Re-apply the snapshot's rules with the current lock token:

  ```bash
  export AWS_PROFILE=go AWS_REGION=eu-west-3; cd docs/plans/etp-6583-waf
  TOKEN=$(aws wafv2 get-web-acl --scope REGIONAL --name etendo-waf-non-prod \
    --id 30be4ff1-38cd-48c4-bcbd-92b9791a306d --query LockToken --output text)
  jq --arg t "$TOKEN" '{Name: .WebACL.Name, Id: .WebACL.Id, Scope: "REGIONAL", LockToken: $t,
    DefaultAction: .WebACL.DefaultAction, Description: .WebACL.Description,
    VisibilityConfig: .WebACL.VisibilityConfig,
    OnSourceDDoSProtectionConfig: .WebACL.OnSourceDDoSProtectionConfig, Rules: .WebACL.Rules}
    | if .Description == "" then del(.Description) else . end' \
    non-prod-before.json > non-prod-rollback.json
  aws wafv2 update-web-acl --cli-input-json file://non-prod-rollback.json
  ```

  An empty `Description` must be dropped: `update-web-acl` rejects a zero-length one.
- **Apply.**

  ```bash
  export AWS_PROFILE=go AWS_REGION=eu-west-3; cd docs/plans/etp-6583-waf
  aws wafv2 update-web-acl --cli-input-json file://non-prod-update.json
  ```

  `non-prod-update.json` carries the lock token of the snapshot: if anyone changed the ACL since
  then, the call fails with `WAFOptimisticLockException` and nothing is applied. Take a new
  snapshot and rebuild the payload in that case. Rule `SearchString` values are base64 in CLI
  JSON.
- **Status (2026-12-09).** **Not applied.** Two attempts:
  1. `ParamValidation`: empty `Description`. Fixed in the payload (field dropped).
  2. `AccessDeniedException`: user `Valentin.Vivaldi` lacks `wafv2:UpdateWebACL` (and
     `wafv2:CheckCapacity`, `ListResourcesForWebACL`, `GetLoggingConfiguration`).

  Verified afterwards: the ACL is byte-identical to the snapshot and the lock token unchanged
  (`9ca41992-…`), so there is nothing to roll back. Needs someone with WAF write access to run the
  Apply command above, or that permission granted. Capacity is unchecked for the same reason:
  929 WCU today plus a rate rule with two byte matches (single digits), far below the limit.

### 8.2 Permission request to infra (2026-12-09)

Requested for IAM user `Valentin.Vivaldi` (account `278186107973`), scoped to the two GO web ACLs
in `eu-west-3`. `UpdateWebACL` and `CheckCapacity` also need the AWS managed rule groups the ACLs
reference (the denial named `regional/managedruleset/*/*`). Policy as sent: `etp-6583-waf/iam-request.json`.
Status: **sent by Valentin Vivaldi on 2026-12-09 — waiting for infra.**

## 9. Listing material

Drafts for the listing, the connector section of the privacy policy, the help-center article and
the review test cases: [`etp-6583-listing-drafts.md`](etp-6583-listing-drafts.md). Pending product
and legal review; open items are marked `[[…]]` there.

## 10. Reviewer account (plan step 9)

Both reviews sign in with a username and password and cannot receive a second factor; OpenAI
rejects accounts that need MFA, SMS/email codes or magic links. Etendo GO's local login has no
second factor, and email verification does not block login for local accounts
(`com.etendoerp.go/docs/onboarding-flow.md`, "Email verification is intentionally out of scope").

- **Identity.** Alias `mcp@etendo.ai` forwarding to Valentin Vivaldi's mailbox, so password resets
  and system emails reach a person without using a personal account. Alias requested on
  2026-12-09 — **waiting**.
- **Sign-in.** Local password, never Google SSO (a reviewer cannot pass Google sign-in).
- **The trial must not expire.** A demo lasts 14 days (`etendo.go.demo.trial.days`), and both
  directories come back later: OpenAI re-checks the tools daily and on every change. Set the
  client preference **`ETGO_DemoTrialFrozenDays`** on the demo's client, by hand in Classic
  (`com.etendoerp.go/docs/feature-flags-and-tenant-upgrade.md`, "Frozen demo trial (ETP-5847)").
  Its value is the number of days left the demo always shows (`14`). A frozen demo gets no trial
  notices; its fiscal periods are opened through the end the trial shows only while the *Demo
  Trial Notices* process is scheduled. Do not associate it with a productive environment
  (`ETGO_AssociatedProductiveClientId`): that blocks it regardless of the freeze. Owner: Valentin
  Vivaldi, once the alias exists.
- **KPIs.** An owner on an internal e-mail domain is flagged `internal` and left out of the
  product KPIs (`backend-observability.md`, `etendo.go.kpi.internal.email.domains`), so the
  reviewer tenant does not skew usage figures — confirm `etendo.ai` is in that list.
- **Data.** Sample data only: contacts whose email is `mcp@etendo.ai` (test case P5 sends a real
  email), products, an overdue sales invoice (P1), a supplier invoice (N1).
- **Credentials.** Only in the portals' private reviewer fields, never in this repository.

## 11. Status board

Hashes after rebasing every `feature/ETP-6583` branch on `origin/develop` (2026-12-09).

| Step | State |
|---|---|
| 1 PIS hidden from the MCP | Done (`com.etendoerp.go` `fe97472e8`, keyed by the DB column `EM_Psd2_Generate_Bank_Payment` in `5c511d876`, like the quotation). **Verified live** on the isolated environment: absent from `etendo_schema view:"actions"`, `etendo_action` answers 405 with the PIS reason |
| 2 Single discovery documents | Done (`schema_forge` `d78d36f16`); check after the next deploy |
| 3 Loopback redirect on any port | Done (`10044923a`) |
| 4 DCR validation, sweep, consent screen | Done (`51152c2e8`, core `b89915ee0`, `5386e07f2`) |
| 5 Tool descriptions and annotations | Done (`5fe8ffefb`; last feedback nudges in `etendo_how_to`, the email tool and its hint removed in `5c511d876`) |
| 6 Internal ids in results | Done (`e084f416a`) |
| 7 WAF | Logs reviewed (no blocks on MCP/OAuth, Anthropic allowed). Rate rule prepared (§8.1) — **waiting for infra permissions** (§8.2) |
| 8 Listing material | Drafts written (§9) — waiting for product and legal |
| 9 Reviewer account | **Waiting for the `mcp@etendo.ai` alias** (§10) |
| Java verification of steps 1–6 | **Done**: `./gradlew test --tests 'com.etendoerp.go.oauth2.*' --tests 'com.etendoerp.go.mcp.*'` green (2 973 tests) in `/Users/futit/Workspace/.worktrees/ETP-6583`. First run had 4 failures, all from this task (pinned hidden sets, three hints still naming `etendo_feedback`), fixed in `5c511d876`. Core: `oauthRedirectTrust` 4/4, `AuthorizePage` 48/48 |
| 10 Submit to Claude | After 7–9 |
| 11–14 ChatGPT | After 10 |
